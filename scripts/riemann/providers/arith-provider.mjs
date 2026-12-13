#!/usr/bin/env node
/**
 * THE RIEMANN ARITHMETIC PROVIDER (P08): the fixed child program for the H-ARITH-1 and H-PRIM-1 experiments and the
 * P08 follow-on experiments H-NQR-1, H-GAP-1 and H-APR-1 (lib/riemann/research/consequences/).
 *
 * Contract (mirrors bench-provider.mjs):
 *  - argv is fixed: `--attempt-dir <absolute dir>`. Nothing else travels on argv.
 *  - The job is read from `<attempt-dir>/arith.json` (schema riemann-arith-job/v1, exact keys, validated here; the
 *    follow-on experiments use schema riemann-conseq-job/v1 with a `consequence` scope block instead of arith/primality,
 *    and write riemann-conseq-report/v1 with riemann-conseq-trial/v1 records).
 *    Grids, samples, bands and seeds of the frozen protocols are NOT descriptor inputs: the descriptor chooses the
 *    hypothesis, the split, a budget and (for H-PRIM-1) which frozen bands of that split to run.
 *  - Writes, atomically (exclusive temp file, fsync, rename), only inside the attempt directory:
 *      trials.ndjson   one canonical JCS record per trial, correctness fields before cost fields
 *      report.json     summary + frozen hypothesis/protocol/card identity + provider/host identity, canonical JCS
 *      result.json     LAST: {schema, ok, exitCode, code, reason, message, truncated, trialCount, reportSha256}
 *  - Stopping rule (frozen in the hypotheses): stop at budget or at the first correctness failure. A correctness
 *    failure is an honest RESULT (exit 0, report.outcome = "stopped_on_failure"); budget truncation exits 5.
 *  - Single-threaded. The RSS budget is self-monitored between segments/trials; the governing hard limit belongs
 *    to the launcher (systemd scope / worker cgroup).
 *  - UNDER THE GOVERNED WORKER (lib/riemann/execution-server.ts, as bench-provider.mjs): the executor also writes
 *    `<attempt-dir>/launch.json` ({schema: "riemann-provider-launch/v1", attemptId, launchToken}, exact keys). When it is
 *    present the FIRST act is `child.json` = {pid, launchToken}; result.json then carries the same launchToken (null
 *    for a standalone run). The descriptor may carry `governed` (schema riemann-governed-job/v1: purpose, the frozen
 *    experiment revision and configuration identity, the held-out ledger's prior granted accesses, and an optional
 *    test budget the server only ever sets from a test): it is echoed in the report, decides the banner, and on a
 *    qualification run sets `heldOutAccessedMoreThanOnce`. `progress.json` ({processed, unit: "trials"}) is written
 *    at most every 500 ms. None of this changes a grid, sample, seed, band or verdict of the frozen protocols.
 *
 * Exit classes: 0 completed (including a recorded correctness failure); 2 descriptor/usage invalid; 5 budget
 * truncation or resource failure. The experiment loop is synchronous, so SIGTERM/SIGINT keep their default action
 * (immediate termination): no result.json is written and nothing partial is renamed into place.
 */
import { createHash } from "node:crypto";
import { constants, promises as fs, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { canonicalizeJcs } from "../../../lib/riemann/jcs.ts";
import { hypothesis } from "../../../lib/riemann/research/hypotheses.ts";
import { card } from "../../../lib/riemann/research/cards.ts";
import { H_ARITH_1_PROTOCOL } from "../../../lib/riemann/research/arith/protocol.ts";
import { runArithExperiment } from "../../../lib/riemann/research/arith/experiment.ts";
import { H_PRIM_1_PROTOCOL } from "../../../lib/riemann/research/primality/protocol.ts";
import { runPrimalityExperiment } from "../../../lib/riemann/research/primality/experiment.ts";
import { consequenceProtocol, isConsequenceHypothesis, scopeWithinFrozen } from "../../../lib/riemann/research/consequences/protocol.ts";
import { CONSEQUENCE_CARDS, runConsequenceExperiment } from "../../../lib/riemann/research/consequences/experiment.ts";

export const JOB_SCHEMA = "riemann-arith-job/v1";
export const RESULT_SCHEMA = "riemann-arith-result/v1";
export const REPORT_SCHEMA = "riemann-arith-report/v1";
export const CONSEQ_JOB_SCHEMA = "riemann-conseq-job/v1";
export const CONSEQ_REPORT_SCHEMA = "riemann-conseq-report/v1";
const CONSEQ_JOB_KEYS = "budget,consequence,hypothesisId,implementationCommit,runLabel,schema,seed,split";
const CONSEQ_GOVERNED_JOB_KEYS = "budget,consequence,governed,hypothesisId,implementationCommit,runLabel,schema,seed,split";
const OUTPUTS = ["child.json", "trials.ndjson", "report.json", "result.json"];
const JOB_KEYS = "arith,budget,hypothesisId,implementationCommit,primality,runLabel,schema,seed,split";
const GOVERNED_JOB_KEYS = "arith,budget,governed,hypothesisId,implementationCommit,primality,runLabel,schema,seed,split";
const LAUNCH_SCHEMA = "riemann-provider-launch/v1";
const GOVERNED_SCHEMA = "riemann-governed-job/v1";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_WALL_SECONDS = 1800; // baseline-cpu/v1
const MAX_RSS_BYTES = 512 * 1024 * 1024; // baseline-cpu/v1

class JobError extends Error {
  constructor(exitCode, code, reason, message) {
    super(message);
    this.exitCode = exitCode;
    this.code = code;
    this.reason = reason;
  }
}
const usage = (reason, message) => new JobError(2, "SPEC_INVALID", reason, message);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/** The optional launch record: absent (standalone) or exactly {schema, attemptId, launchToken}. Anything else refuses. */
async function readLaunch(dir) {
  let raw;
  try { raw = await fs.readFile(path.join(dir, "launch.json"), "utf8"); } catch (error) { if (error?.code === "ENOENT") return null; throw error; }
  const launch = JSON.parse(raw);
  if (!launch || typeof launch !== "object" || Array.isArray(launch) || Object.keys(launch).sort().join(",") !== "attemptId,launchToken,schema"
    || launch.schema !== LAUNCH_SCHEMA || !UUID_V4.test(launch.attemptId) || !UUID_V4.test(launch.launchToken)) {
    throw new Error("launch record shape");
  }
  return launch;
}

/** The governed block (exact keys); a test budget may only narrow the frozen run, and is echoed in the report. */
function parseGoverned(job) {
  const g = job.governed;
  if (!g || typeof g !== "object" || Array.isArray(g) || Object.keys(g).sort().join(",") !== "configSha256,experimentRevisionId,priorHeldOutAccesses,purpose,schema,testBudget") throw usage("descriptor_governed", "governed has missing or unknown fields.");
  if (g.schema !== GOVERNED_SCHEMA) throw usage("descriptor_governed", "governed has an unknown schema.");
  if (g.purpose !== "development" && g.purpose !== "qualification") throw usage("descriptor_governed", "governed.purpose must be development or qualification.");
  if ((g.purpose === "qualification") !== (job.split === "held-out")) throw usage("descriptor_governed", "a qualification run reads the held-out split and a development run never does.");
  if (typeof g.configSha256 !== "string" || !/^[0-9a-f]{64}$/.test(g.configSha256)) throw usage("descriptor_governed", "governed.configSha256 must be lowercase SHA-256 hex.");
  if (typeof g.experimentRevisionId !== "string" || !UUID_V4.test(g.experimentRevisionId)) throw usage("descriptor_governed", "governed.experimentRevisionId must be a UUID v4.");
  if (g.purpose === "qualification" ? !isInt(g.priorHeldOutAccesses, 0, 1_000_000) : g.priorHeldOutAccesses !== null) throw usage("descriptor_governed", "priorHeldOutAccesses is a count on a qualification run and null otherwise.");
  if (g.testBudget !== null) {
    const t = g.testBudget;
    if (!t || typeof t !== "object" || Array.isArray(t)) throw usage("descriptor_test_budget", "testBudget must be null or an object.");
    if (isConsequenceHypothesis(job.hypothesisId)) {
      if (Object.keys(t).sort().join(",") !== "exhaustiveLimit,samplesPerGroup" || t.exhaustiveLimit !== job.consequence.exhaustiveLimit || t.samplesPerGroup !== job.consequence.samplesPerGroup) {
        throw usage("descriptor_test_budget", "a follow-on test budget restates the narrowed scope of the descriptor.");
      }
    } else if (job.hypothesisId === "H-ARITH-1") {
      if (Object.keys(t).sort().join(",") !== "checkpoints" || !Array.isArray(t.checkpoints) || t.checkpoints.length < 1 || t.checkpoints.length > 64) throw usage("descriptor_test_budget", "an H-ARITH-1 test budget is {checkpoints: 1–64 integers}.");
      const [lo, hi] = job.split === "development" ? [2, H_ARITH_1_PROTOCOL.developmentMax] : [H_ARITH_1_PROTOCOL.heldOutMinExclusive + 1, H_ARITH_1_PROTOCOL.heldOutMax];
      const sorted = [...t.checkpoints].sort((a, b) => a - b);
      if (!t.checkpoints.every((x, i) => isInt(x, lo, hi) && x === sorted[i]) || new Set(t.checkpoints).size !== t.checkpoints.length) throw usage("descriptor_test_budget", "checkpoints must be ascending distinct integers inside the split's frozen range.");
    } else if (Object.keys(t).sort().join(",") !== "bands,perClassPerBand" || JSON.stringify(t.bands) !== JSON.stringify(job.primality.bands) || t.perClassPerBand !== job.primality.perClassPerBand) {
      throw usage("descriptor_test_budget", "an H-PRIM-1 test budget restates the narrowed bands and perClassPerBand of the descriptor.");
    }
  }
  return g;
}

function parseJob(raw) {
  let job;
  try { job = JSON.parse(raw); } catch { throw usage("descriptor_json", "arith.json is not JSON."); }
  const keys = job && typeof job === "object" && !Array.isArray(job) ? Object.keys(job).sort().join(",") : "";
  const conseq = Boolean(job) && job.schema === CONSEQ_JOB_SCHEMA;
  if (conseq ? keys !== CONSEQ_JOB_KEYS && keys !== CONSEQ_GOVERNED_JOB_KEYS : keys !== JOB_KEYS && keys !== GOVERNED_JOB_KEYS) throw usage("descriptor_shape", "arith.json has missing or unknown fields.");
  if (job.schema !== JOB_SCHEMA && !conseq) throw usage("descriptor_schema", "arith.json has an unknown schema.");
  if (conseq ? !isConsequenceHypothesis(job.hypothesisId) : job.hypothesisId !== "H-ARITH-1" && job.hypothesisId !== "H-PRIM-1") throw usage("descriptor_hypothesis", "hypothesisId must be H-ARITH-1 or H-PRIM-1 (riemann-arith-job/v1), or H-NQR-1, H-GAP-1 or H-APR-1 (riemann-conseq-job/v1).");
  if (job.split !== "development" && job.split !== "held-out") throw usage("descriptor_split", "split must be development or held-out.");
  if (typeof job.runLabel !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(job.runLabel)) throw usage("descriptor_label", "runLabel must be 1–64 lowercase letters, digits or dashes.");
  if (typeof job.seed !== "string" || job.seed.length < 1 || job.seed.length > 128) throw usage("descriptor_seed", "seed must be a 1–128 character string.");
  if (job.implementationCommit !== null && (typeof job.implementationCommit !== "string" || !/^[0-9a-f]{7,64}$/.test(job.implementationCommit))) throw usage("descriptor_commit", "implementationCommit must be null or lowercase hex.");
  const b = job.budget;
  if (!b || typeof b !== "object" || Object.keys(b).sort().join(",") !== "maxOutputBytes,maxRssBytes,maxWallSeconds") throw usage("descriptor_budget", "budget has missing or unknown fields.");
  if (typeof b.maxWallSeconds !== "number" || !(b.maxWallSeconds > 0) || b.maxWallSeconds > MAX_WALL_SECONDS) throw usage("descriptor_budget", "maxWallSeconds must be in (0, 1800].");
  if (!isInt(b.maxRssBytes, 64 * 1024 * 1024, MAX_RSS_BYTES)) throw usage("descriptor_budget", "maxRssBytes must be 64 MiB – 512 MiB.");
  if (!isInt(b.maxOutputBytes, 1024, 1024 * 1024 * 1024)) throw usage("descriptor_budget", "maxOutputBytes must be 1 KiB – 1 GiB.");
  if (conseq) {
    const c = job.consequence;
    if (!c || typeof c !== "object" || Array.isArray(c) || Object.keys(c).sort().join(",") !== "exhaustiveLimit,samplesPerGroup") throw usage("descriptor_consequence", "consequence has missing or unknown fields.");
    if (!scopeWithinFrozen(job.hypothesisId, job.split, c)) throw usage("descriptor_consequence", "consequence must lie within the frozen scope of the split.");
  } else if (job.hypothesisId === "H-ARITH-1") {
    if (job.primality !== null) throw usage("descriptor_shape", "primality must be null for H-ARITH-1.");
    const a = job.arith;
    if (!a || typeof a !== "object" || Object.keys(a).sort().join(",") !== "chunkBits,heldOutCount,prec,segmentSize") throw usage("descriptor_arith", "arith has missing or unknown fields.");
    if (!isInt(a.prec, 32, 256) || !isInt(a.segmentSize, 1 << 12, 1 << 24) || !isInt(a.chunkBits, 64, 1 << 16)) throw usage("descriptor_arith", "prec 32–256, segmentSize 4 KiB–16 MiB, chunkBits 64–65536.");
    if (!isInt(a.heldOutCount, 0, H_ARITH_1_PROTOCOL.heldOutSampleSize)) throw usage("descriptor_arith", "heldOutCount must be within the frozen sample size.");
  } else {
    if (job.arith !== null) throw usage("descriptor_shape", "arith must be null for H-PRIM-1.");
    const p = job.primality;
    if (!p || typeof p !== "object" || Object.keys(p).sort().join(",") !== "bands,perClassPerBand") throw usage("descriptor_primality", "primality has missing or unknown fields.");
    const frozen = job.split === "development" ? H_PRIM_1_PROTOCOL.developmentBands : H_PRIM_1_PROTOCOL.heldOutBands;
    if (!Array.isArray(p.bands) || p.bands.length < 1 || !p.bands.every((x) => frozen.includes(x)) || new Set(p.bands).size !== p.bands.length) throw usage("descriptor_primality", `bands must be distinct members of the frozen ${job.split} bands.`);
    if (!isInt(p.perClassPerBand, 1, 1000)) throw usage("descriptor_primality", "perClassPerBand must be 1–1000.");
  }
  if ("governed" in job) parseGoverned(job);
  return job;
}

/** progress.json, atomically, at most every 500 ms: how many trials the run has recorded. */
function progressWriter(dir) {
  let last = 0;
  return (processed, force = false) => {
    const t = Date.now();
    if (!force && t - last < 500) return;
    last = t;
    try {
      const tmp = path.join(dir, `.progress.json.${process.pid}.tmp`);
      writeFileSync(tmp, `${JSON.stringify({ processed: String(processed), unit: "trials", at: new Date(t).toISOString() })}\n`, { mode: 0o600 });
      renameSync(tmp, path.join(dir, "progress.json"));
    } catch { /* progress is advisory */ }
  };
}

async function writeAtomic(dir, name, bytes) {
  const tmp = path.join(dir, `.${name}.${process.pid}.tmp`);
  const handle = await fs.open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(tmp, path.join(dir, name));
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Identity of the code that ran: sha256 of this file and of every research source it loads. */
function providerIdentity(implementationCommit) {
  const here = fileURLToPath(import.meta.url);
  const root = path.resolve(path.dirname(here), "../../..");
  const files = [path.relative(root, here)];
  for (const dir of ["lib/riemann/research/arith", "lib/riemann/research/primality", "lib/riemann/research/consequences"]) {
    for (const f of readdirSync(path.join(root, dir)).sort()) if (f.endsWith(".ts")) files.push(`${dir}/${f}`);
  }
  files.push("lib/riemann/research/cards.ts", "lib/riemann/research/hypotheses.ts");
  const sources = {};
  for (const f of files) sources[f] = sha256(readFileSync(path.join(root, f)));
  const combined = sha256(Object.entries(sources).map(([k, v]) => `${k}\0${v}`).join("\n"));
  return { provider: "riemann-arith-provider/1.0.0", node: process.version, v8: process.versions.v8 ?? null, implementationCommit, sourcesSha256: combined, sources };
}

function hostFacts() {
  const cpus = os.cpus();
  return {
    cpuModel: (cpus[0]?.model ?? "unknown").trim().slice(0, 200) || "unknown",
    logicalCores: cpus.length,
    totalMemoryBytes: String(os.totalmem()),
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release().slice(0, 200),
    hostname: os.hostname().slice(0, 100),
  };
}

/** JCS needs plain JSON values: drop undefined, reject non-finite numbers. */
function plain(value) {
  return JSON.parse(JSON.stringify(value, (_k, v) => {
    if (typeof v === "bigint") return v.toString();
    if (typeof v === "number" && !Number.isFinite(v)) return null;
    return v;
  }));
}

async function main(dir) {
  for (const name of OUTPUTS) {
    if (await fs.lstat(path.join(dir, name)).then(() => true, () => false)) {
      process.stderr.write(`arith-provider: ${name} already exists; the attempt directory is not fresh\n`);
      return 2;
    }
  }
  let launch;
  try { launch = await readLaunch(dir); } catch {
    process.stderr.write("arith-provider: launch.json is malformed\n");
    return 2;
  }
  // The confirmation the executor waits for: this pid, this launch.
  if (launch) await writeAtomic(dir, "child.json", `${JSON.stringify({ pid: process.pid, launchToken: launch.launchToken })}\n`);
  const result = { schema: RESULT_SCHEMA, ok: false, exitCode: 5, code: null, reason: null, message: "", truncated: false, trialCount: 0, reportSha256: null, launchToken: launch?.launchToken ?? null };
  try {
    const job = parseJob(await fs.readFile(path.join(dir, "arith.json"), "utf8"));
    const governed = job.governed ?? null;
    const progress = progressWriter(dir);
    const startedAt = new Date().toISOString();
    const t0 = process.hrtime.bigint();
    const cpu0 = process.cpuUsage();
    const deadlineNs = t0 + BigInt(Math.round(job.budget.maxWallSeconds * 1e9));
    const lines = [];
    let outBytes = 0;
    let outputCapHit = false;
    const onTrial = (trial) => {
      const line = Buffer.from(canonicalizeJcs(plain(trial)));
      outBytes += line.length + 1;
      if (outBytes > job.budget.maxOutputBytes) { outputCapHit = true; return; }
      lines.push(line);
      progress(lines.length);
    };
    let summary;
    const conseq = isConsequenceHypothesis(job.hypothesisId);
    if (conseq) {
      summary = runConsequenceExperiment(job.hypothesisId, {
        split: job.split,
        scope: job.consequence,
        seed: job.seed,
        deadlineNs,
        maxRssBytes: job.budget.maxRssBytes,
        onTrial,
      });
      // The frozen verdict rule also needs what only the governed block knows: a test budget never supports, and a
      // held-out split read before is no longer untouched.
      if (summary.hypothesisResult === "supported" && (!governed || governed.testBudget !== null || governed.priorHeldOutAccesses !== 0)) {
        summary = { ...summary, hypothesisResult: "inconclusive" };
      }
    } else if (job.hypothesisId === "H-ARITH-1") {
      summary = runArithExperiment({
        split: job.split,
        heldOutCount: job.arith.heldOutCount,
        prec: job.arith.prec,
        segmentSize: job.arith.segmentSize,
        chunkBits: job.arith.chunkBits,
        ...(governed?.testBudget ? { pointsOverride: governed.testBudget.checkpoints } : {}),
        deadlineNs,
        maxRssBytes: job.budget.maxRssBytes,
        onTrial,
      });
    } else {
      summary = runPrimalityExperiment({
        split: job.split,
        bands: job.primality.bands,
        perClassPerBand: job.primality.perClassPerBand,
        seed: job.seed,
        deadlineNs,
        maxRssBytes: job.budget.maxRssBytes,
        onTrial,
      });
    }
    progress(lines.length, true);
    const wallNs = process.hrtime.bigint() - t0;
    const cpu = process.cpuUsage(cpu0);
    const ndjson = Buffer.concat(lines.flatMap((l) => [l, Buffer.from("\n")]));
    const failed = summary.stoppedBy === "first_enclosure_failure" || summary.stoppedBy === "first_disagreement" || summary.stoppedBy === "first_failure";
    const truncatedBy = outputCapHit ? "output_budget" : (summary.stoppedBy === "wall_budget" || summary.stoppedBy === "rss_budget") ? summary.stoppedBy : null;
    const h = hypothesis(job.hypothesisId);
    const cardId = conseq ? CONSEQUENCE_CARDS[job.hypothesisId] : job.hypothesisId === "H-ARITH-1" ? "CARD-SCHOENFELD-INTERVAL" : "CARD-MILLER-BACH";
    const c = card(cardId);
    const qualification = governed?.purpose === "qualification";
    const priorAccesses = qualification ? governed.priorHeldOutAccesses : null;
    const banner = governed
      ? `${governed.testBudget ? "TEST BUDGET (narrowed by a test; not the frozen run) — " : ""}${qualification
        ? "QUALIFICATION RUN — the held-out split, read by the governed worker with its recorded access event; no parameter may be chosen from it afterwards."
        : "DEVELOPMENT MEASUREMENT — not qualification. Run by the governed worker; raw results for engineering; no extrapolation beyond the tested range."}`
      : job.split === "development"
        ? "DEVELOPMENT MEASUREMENT — not qualification. Raw results for engineering; no extrapolation beyond the tested range."
        : "HELD-OUT SPLIT RUN — qualification only when launched by the governed worker with its recorded access event.";
    const report = plain({
      schema: conseq ? CONSEQ_REPORT_SCHEMA : REPORT_SCHEMA,
      banner,
      runLabel: job.runLabel,
      hypothesis: { id: h.hypothesisId, version: h.version, frozenAt: h.frozenAt, statement: h.statement, stoppingRule: h.stoppingRule, notAClaimOf: h.notAClaimOf },
      protocol: conseq ? consequenceProtocol(job.hypothesisId) : job.hypothesisId === "H-ARITH-1" ? H_ARITH_1_PROTOCOL : H_PRIM_1_PROTOCOL,
      card: { cardId, decision: c.decision, decisionStatus: c.decisionStatus },
      descriptor: job,
      provider: providerIdentity(job.implementationCommit),
      host: hostFacts(),
      startedAt,
      finishedAt: new Date().toISOString(),
      wallNs: Number(wallNs),
      cpuUserMicros: cpu.user,
      cpuSystemMicros: cpu.system,
      outcome: failed ? "stopped_on_failure" : truncatedBy ? "truncated" : "completed",
      truncatedBy,
      heldOutAccess: job.split === "held-out" ? { accessedAt: startedAt, note: "Held-out split read by this run; no parameter may be chosen from it afterwards." } : null,
      governed,
      heldOut: qualification ? { grantedHeldOutAccesses: priorAccesses + 1, priorGrantedAccesses: priorAccesses, heldOutAccessedMoreThanOnce: priorAccesses > 0 } : null,
      heldOutAccessedMoreThanOnce: qualification ? priorAccesses > 0 : false,
      summary,
      trials: { count: lines.length, ndjsonSha256: sha256(ndjson), droppedForOutputBudget: outputCapHit },
      claims: conseq
        ? { performance: "none", promotion: "none_defined", note: "A certified stop, not a speedup: the bounded and unbounded searches stop at the same place. No performance claim and no evidence about RH or GRH follows from this report." }
        : { performance: "none", promotion: "none_defined", note: "Correctness first; no performance, speedup or RH claim follows from this report." },
    });
    const reportBytes = canonicalizeJcs(report);
    await writeAtomic(dir, "trials.ndjson", ndjson);
    await writeAtomic(dir, "report.json", reportBytes);
    result.trialCount = lines.length;
    result.reportSha256 = sha256(reportBytes);
    result.truncated = truncatedBy !== null;
    if (truncatedBy) Object.assign(result, { exitCode: 5, code: "RESOURCE_UNAVAILABLE", reason: truncatedBy, message: "The budget ran out; the report records how far the run got." });
    else Object.assign(result, { ok: true, exitCode: 0, message: failed ? "Stopped at the first correctness failure (frozen stopping rule); see report.json." : "Every planned trial ran; see report.json." });
  } catch (error) {
    if (error instanceof JobError) Object.assign(result, { exitCode: error.exitCode, code: error.code, reason: error.reason, message: error.message });
    else Object.assign(result, { exitCode: 5, code: "RESOURCE_UNAVAILABLE", reason: "provider_error", message: `The arithmetic provider failed unexpectedly (${String(error && error.message || error).slice(0, 300)}).` });
  }
  await writeAtomic(dir, "result.json", `${JSON.stringify(result)}\n`);
  return result.exitCode;
}

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--attempt-dir" || !path.isAbsolute(args[1])) {
  process.stderr.write("usage: arith-provider.mjs --attempt-dir <absolute dir>\n");
  process.exit(2);
}
main(args[1]).then(
  (code) => process.exit(code),
  () => { process.stderr.write("arith-provider: unrecoverable error\n"); process.exit(5); },
);
