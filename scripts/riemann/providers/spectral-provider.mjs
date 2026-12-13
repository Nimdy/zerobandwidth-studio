#!/usr/bin/env node
/**
 * THE RIEMANN SPECTRAL PROVIDER (P09, Part B): the fixed child program for the H-SPEC-1 experiment.
 *
 * Contract (mirrors arith-provider.mjs / bench-provider.mjs):
 *  - argv is fixed: `--attempt-dir <absolute dir>`. Nothing else travels on argv.
 *  - The job is read from `<attempt-dir>/spectral.json` (schema riemann-spectral-job/v1, exact keys, validated here).
 *    The grid, seeds, families, precision, entropy coder, selection, held-out and verdict rules are NOT descriptor
 *    inputs: they are frozen in lib/riemann/research/spectral/protocol.ts. The descriptor chooses only a subset of the
 *    frozen synthetic families, optional real PCM inputs (read-only copies placed in `<attempt-dir>/inputs/`), and a
 *    budget.
 *  - Order inside one run: development grid → selection on development only → ONE held-out pass → frozen verdict.
 *  - Writes, atomically (exclusive temp file, fsync, rename), only inside the attempt directory:
 *      trials.ndjson   one canonical JCS record per trial (exact restoration checked BEFORE sizes are recorded)
 *      report.json     summary, frozen hypothesis/protocol identity, ordinate table identity, real-input digests and
 *                      relative provenance (no paths), provider/host identity, canonical JCS
 *      result.json     LAST: {schema, ok, exitCode, code, reason, message, truncated, trialCount, reportSha256}
 *  - Stopping rule: stop at budget or at the first correctness failure (recorded, exit 0, outcome
 *    "stopped_on_failure"); budget truncation exits 5. A held-out LOSS is a result, not an error.
 *  - UNDER THE GOVERNED WORKER (as arith-provider.mjs / bench-provider.mjs): `launch.json` → `child.json` first, and
 *    result.json carries the launchToken. An optional `governed` descriptor block (riemann-governed-job/v1) names the
 *    purpose: a DEVELOPMENT run stops after selection on development (no held-out file is read and no verdict is
 *    made); a QUALIFICATION run follows the full frozen order. Its held-out ledger count sets
 *    `heldOutAccessedMoreThanOnce`; a test budget (a test only) narrows the files per split and is echoed. Without
 *    `governed` the run is the standalone full protocol, as before.
 *
 * Exit classes: 0 completed; 2 descriptor/usage invalid; 5 budget truncation or resource failure.
 */
import { createHash } from "node:crypto";
import { constants, promises as fs, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { canonicalizeJcs } from "../../../lib/riemann/jcs.ts";
import { hypothesis } from "../../../lib/riemann/research/hypotheses.ts";
import { H_SPEC_1_PROTOCOL } from "../../../lib/riemann/research/spectral/protocol.ts";
import { runSpectralExperiment } from "../../../lib/riemann/research/spectral/experiment.ts";
import { realFiles } from "../../../lib/riemann/research/spectral/signals.ts";
import { quarterTableSha256 } from "../../../lib/riemann/research/spectral/cosine.ts";

export const JOB_SCHEMA = "riemann-spectral-job/v1";
export const RESULT_SCHEMA = "riemann-spectral-result/v1";
export const REPORT_SCHEMA = "riemann-spectral-report/v1";
const OUTPUTS = ["child.json", "trials.ndjson", "report.json", "result.json"];
const JOB_KEYS = "budget,families,implementationCommit,realInputs,runLabel,schema";
const GOVERNED_JOB_KEYS = "budget,families,governed,implementationCommit,realInputs,runLabel,schema";
const LAUNCH_SCHEMA = "riemann-provider-launch/v1";
const GOVERNED_SCHEMA = "riemann-governed-job/v1";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_WALL_SECONDS = 1800;
const MAX_RSS_BYTES = 512 * 1024 * 1024;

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

function parseGoverned(job) {
  const g = job.governed;
  if (!g || typeof g !== "object" || Array.isArray(g) || Object.keys(g).sort().join(",") !== "configSha256,experimentRevisionId,priorHeldOutAccesses,purpose,schema,testBudget") throw usage("descriptor_governed", "governed has missing or unknown fields.");
  if (g.schema !== GOVERNED_SCHEMA) throw usage("descriptor_governed", "governed has an unknown schema.");
  if (g.purpose !== "development" && g.purpose !== "qualification") throw usage("descriptor_governed", "governed.purpose must be development or qualification.");
  if (typeof g.configSha256 !== "string" || !/^[0-9a-f]{64}$/.test(g.configSha256)) throw usage("descriptor_governed", "governed.configSha256 must be lowercase SHA-256 hex.");
  if (typeof g.experimentRevisionId !== "string" || !UUID_V4.test(g.experimentRevisionId)) throw usage("descriptor_governed", "governed.experimentRevisionId must be a UUID v4.");
  if (g.purpose === "qualification" ? !isInt(g.priorHeldOutAccesses, 0, 1_000_000) : g.priorHeldOutAccesses !== null) throw usage("descriptor_governed", "priorHeldOutAccesses is a count on a qualification run and null otherwise.");
  if (job.realInputs !== null) throw usage("descriptor_governed", "a governed run reads only the frozen synthetic families.");
  if (g.testBudget !== null) {
    const t = g.testBudget;
    if (!t || typeof t !== "object" || Array.isArray(t) || Object.keys(t).sort().join(",") !== "families,filesPerSplit"
      || JSON.stringify(t.families) !== JSON.stringify(job.families) || !isInt(t.filesPerSplit, 1, H_SPEC_1_PROTOCOL.filesPerSplit)) {
      throw usage("descriptor_test_budget", "an H-SPEC-1 test budget is {families (the descriptor's), filesPerSplit 1..frozen}.");
    }
  }
  return g;
}

function parseJob(raw) {
  let job;
  try { job = JSON.parse(raw); } catch { throw usage("descriptor_json", "spectral.json is not JSON."); }
  const keys = job && typeof job === "object" && !Array.isArray(job) ? Object.keys(job).sort().join(",") : "";
  if (keys !== JOB_KEYS && keys !== GOVERNED_JOB_KEYS) throw usage("descriptor_shape", "spectral.json has missing or unknown fields.");
  if (job.schema !== JOB_SCHEMA) throw usage("descriptor_schema", "spectral.json has an unknown schema.");
  if (typeof job.runLabel !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(job.runLabel)) throw usage("descriptor_label", "runLabel must be 1–64 lowercase letters, digits or dashes.");
  if (job.implementationCommit !== null && (typeof job.implementationCommit !== "string" || !/^[0-9a-f]{7,64}$/.test(job.implementationCommit))) throw usage("descriptor_commit", "implementationCommit must be null or lowercase hex.");
  if (job.families !== null && (!Array.isArray(job.families) || job.families.length < 1 || new Set(job.families).size !== job.families.length || !job.families.every((f) => H_SPEC_1_PROTOCOL.syntheticFamilies.includes(f)))) throw usage("descriptor_families", "families must be null or distinct members of the frozen synthetic families.");
  if (job.realInputs !== null) {
    if (!Array.isArray(job.realInputs) || job.realInputs.length > 64) throw usage("descriptor_real", "realInputs must be null or up to 64 entries.");
    for (const r of job.realInputs) {
      if (!r || typeof r !== "object" || Object.keys(r).sort().join(",") !== "file,provenance") throw usage("descriptor_real", "each real input is {file, provenance}.");
      if (typeof r.file !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}\.wav$/.test(r.file)) throw usage("descriptor_real", "file must be a plain lowercase *.wav name inside inputs/.");
      if (typeof r.provenance !== "string" || !/^[a-z0-9][a-z0-9/_-]{0,79}$/.test(r.provenance)) throw usage("descriptor_real", "provenance must be a short relative class label (no absolute path).");
    }
  }
  const b = job.budget;
  if (!b || typeof b !== "object" || Object.keys(b).sort().join(",") !== "maxOutputBytes,maxRssBytes,maxWallSeconds") throw usage("descriptor_budget", "budget has missing or unknown fields.");
  if (typeof b.maxWallSeconds !== "number" || !(b.maxWallSeconds > 0) || b.maxWallSeconds > MAX_WALL_SECONDS) throw usage("descriptor_budget", "maxWallSeconds must be in (0, 1800].");
  if (!isInt(b.maxRssBytes, 64 * 1024 * 1024, MAX_RSS_BYTES)) throw usage("descriptor_budget", "maxRssBytes must be 64 MiB – 512 MiB.");
  if (!isInt(b.maxOutputBytes, 1024, 1024 * 1024 * 1024)) throw usage("descriptor_budget", "maxOutputBytes must be 1 KiB – 1 GiB.");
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

function providerIdentity(implementationCommit) {
  const here = fileURLToPath(import.meta.url);
  const root = path.resolve(path.dirname(here), "../../..");
  const files = [path.relative(root, here)];
  for (const dir of ["lib/riemann/research/spectral", "lib/riemann/research/zeta"]) {
    for (const f of readdirSync(path.join(root, dir)).sort()) if (f.endsWith(".ts")) files.push(`${dir}/${f}`);
  }
  files.push("lib/riemann/datasets/prng.ts", "lib/riemann/research/hypotheses.ts", "lib/riemann/sources/reference-data.ts");
  const sources = {};
  for (const f of files) sources[f] = sha256(readFileSync(path.join(root, f)));
  const combined = sha256(Object.entries(sources).map(([k, v]) => `${k}\0${v}`).join("\n"));
  const versions = process.versions;
  return { provider: "riemann-spectral-provider/1.0.0", node: process.version, v8: versions.v8 ?? null, zstdLibrary: versions.zstd ?? null, implementationCommit, sourcesSha256: combined, sources, cosineTableSha256: quarterTableSha256() };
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
      process.stderr.write(`spectral-provider: ${name} already exists; the attempt directory is not fresh\n`);
      return 2;
    }
  }
  let launch;
  try { launch = await readLaunch(dir); } catch {
    process.stderr.write("spectral-provider: launch.json is malformed\n");
    return 2;
  }
  if (launch) await writeAtomic(dir, "child.json", `${JSON.stringify({ pid: process.pid, launchToken: launch.launchToken })}\n`);
  const result = { schema: RESULT_SCHEMA, ok: false, exitCode: 5, code: null, reason: null, message: "", truncated: false, trialCount: 0, reportSha256: null, launchToken: launch?.launchToken ?? null };
  try {
    const job = parseJob(await fs.readFile(path.join(dir, "spectral.json"), "utf8"));
    const governed = job.governed ?? null;
    // A governed development run stops after selection on development; everything else runs the full frozen order.
    const heldOutPass = governed ? governed.purpose === "qualification" : true;
    const progress = progressWriter(dir);
    const startedAt = new Date().toISOString();
    const cpu0 = process.cpuUsage();
    const deadlineMs = performance.now() + job.budget.maxWallSeconds * 1000;
    let real = { files: [], records: [] };
    if (job.realInputs && job.realInputs.length) {
      const inputs = [];
      for (const r of job.realInputs) {
        const p = path.join(dir, "inputs", r.file);
        const st = await fs.lstat(p).catch(() => null);
        if (!st || !st.isFile()) throw usage("descriptor_real", `inputs/${r.file} is missing or not a regular file.`);
        if (st.size > H_SPEC_1_PROTOCOL.real.maxFileBytes) throw usage("descriptor_real", `inputs/${r.file} exceeds the protocol's file cap.`);
        inputs.push({ label: r.file.replace(/\.wav$/, ""), provenance: r.provenance, bytes: new Uint8Array(await fs.readFile(p)) });
      }
      real = realFiles(inputs);
    }
    const lines = [];
    let outBytes = 0;
    let outputCapHit = false;
    const summary = runSpectralExperiment({
      families: job.families ?? undefined,
      real: real.files,
      deadlineMs,
      maxRssBytes: job.budget.maxRssBytes,
      heldOutPass,
      ...(governed?.testBudget ? { filesPerSplit: governed.testBudget.filesPerSplit } : {}),
      onTrial: (trial) => {
        const line = Buffer.from(canonicalizeJcs(plain(trial)));
        outBytes += line.length + 1;
        if (outBytes > job.budget.maxOutputBytes) { outputCapHit = true; return; }
        lines.push(line);
        progress(lines.length);
      },
    });
    progress(lines.length, true);
    const cpu = process.cpuUsage(cpu0);
    const ndjson = Buffer.concat(lines.flatMap((l) => [l, Buffer.from("\n")]));
    const truncatedBy = outputCapHit ? "output_budget" : summary.stoppedBy === "wall_budget" || summary.stoppedBy === "rss_budget" ? summary.stoppedBy : null;
    const failed = summary.stoppedBy === "first_correctness_failure";
    const h = hypothesis("H-SPEC-1");
    const qualification = governed?.purpose === "qualification";
    const priorAccesses = qualification ? governed.priorHeldOutAccesses : null;
    const banner = governed
      ? `${governed.testBudget ? "TEST BUDGET (narrowed by a test; not the frozen run) — " : ""}${qualification
        ? "QUALIFICATION RUN — the frozen order (development grid, selection on development, ONE held-out pass, frozen verdict), run by the governed worker with its recorded held-out access event; synthetic families only."
        : "DEVELOPMENT MEASUREMENT — not qualification. Run by the governed worker: development grid and selection only; no held-out file was read and no verdict was made."}`
      : "DEVELOPMENT MEASUREMENT — not qualification. Run directly (not through the governed worker); synthetic families plus a tiny real-PCM set; no extrapolation beyond the tested families.";
    const report = plain({
      schema: REPORT_SCHEMA,
      banner,
      runLabel: job.runLabel,
      hypothesis: { id: h.hypothesisId, version: h.version, frozenAt: h.frozenAt, statement: h.statement, derivation: h.derivation, stoppingRule: h.stoppingRule, notAClaimOf: h.notAClaimOf },
      descriptor: job,
      realInputs: real.records,
      provider: providerIdentity(job.implementationCommit),
      host: hostFacts(),
      startedAt,
      finishedAt: new Date().toISOString(),
      cpuUserMicros: cpu.user,
      cpuSystemMicros: cpu.system,
      peakRssBytes: process.memoryUsage().rss,
      outcome: failed ? "stopped_on_failure" : truncatedBy ? "truncated" : "completed",
      truncatedBy,
      heldOutAccess: heldOutPass ? { note: "The held-out files were read exactly once, after selection on development; no parameter was chosen from them." } : null,
      governed,
      heldOut: qualification ? { grantedHeldOutAccesses: priorAccesses + 1, priorGrantedAccesses: priorAccesses, heldOutAccessedMoreThanOnce: priorAccesses > 0 } : null,
      heldOutAccessedMoreThanOnce: qualification ? priorAccesses > 0 : false,
      summary,
      trials: { count: lines.length, ndjsonSha256: sha256(ndjson), droppedForOutputBudget: outputCapHit },
      claims: { performance: "none", promotion: "disabled_until_held_out_qualification", attribution: "rh_inspired_heuristic (zero locations do not imply predictive value)" },
    });
    const reportBytes = canonicalizeJcs(report);
    await writeAtomic(dir, "trials.ndjson", ndjson);
    await writeAtomic(dir, "report.json", reportBytes);
    result.trialCount = lines.length;
    result.reportSha256 = sha256(reportBytes);
    result.truncated = truncatedBy !== null;
    if (truncatedBy) Object.assign(result, { exitCode: 5, code: "RESOURCE_UNAVAILABLE", reason: truncatedBy, message: "The budget ran out; the report records how far the run got." });
    else Object.assign(result, { ok: true, exitCode: 0, message: failed ? "Stopped at the first correctness failure; see report.json." : heldOutPass ? "Development grid, selection and the single held-out pass ran; see report.json." : "Development grid and selection ran (no held-out pass); see report.json." });
  } catch (error) {
    if (error instanceof JobError) Object.assign(result, { exitCode: error.exitCode, code: error.code, reason: error.reason, message: error.message });
    else Object.assign(result, { exitCode: 5, code: "RESOURCE_UNAVAILABLE", reason: "provider_error", message: `The spectral provider failed unexpectedly (${String(error && error.message || error).slice(0, 300)}).` });
  }
  await writeAtomic(dir, "result.json", `${JSON.stringify(result)}\n`);
  return result.exitCode;
}

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--attempt-dir" || !path.isAbsolute(args[1])) {
  process.stderr.write("usage: spectral-provider.mjs --attempt-dir <absolute dir>\n");
  process.exit(2);
}
main(args[1]).then(
  (code) => process.exit(code),
  () => { process.stderr.write("spectral-provider: unrecoverable error\n"); process.exit(5); },
);
