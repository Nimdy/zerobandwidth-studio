#!/usr/bin/env node
/**
 * THE RIEMANN ZETA-ZERO PROVIDER (P09, Part A): the fixed child program that computes zeros of ζ on the critical line
 * in [t0, t1] and counts them against the Riemann–von Mangoldt formula. Feeds the atlas's "computed" layer.
 *
 * Contract (mirrors arith-provider.mjs / bench-provider.mjs):
 *  - argv is fixed: `--attempt-dir <absolute dir>`. Nothing else travels on argv.
 *  - The job is read from `<attempt-dir>/zeta.json` (schema riemann-zeta-job/v1, exact keys, validated here).
 *  - Writes, atomically (exclusive temp file, fsync, rename), only inside the attempt directory:
 *      zeros.ndjson  one canonical JCS record per zero: index, t, separating interval, uncertainty, method, the
 *                    signs and error estimates at the interval ends, the Gram-interval check, the independent check
 *      report.json   method, the error bound relied on (with its citation status), counts and every count check,
 *                    mismatches (never adjusted), timings, provider/host identity, canonical JCS
 *      result.json   LAST: {schema, ok, exitCode, code, reason, message, truncated, zeroCount, reportSha256}
 *  - A count mismatch is an honest RESULT (exit 0, report.outcome = "completed_with_mismatch"); budget truncation exits 5.
 *  - Single-threaded; the governing hard limits belong to the launcher (systemd scope / worker cgroup).
 *  - UNDER THE GOVERNED WORKER (as bench-provider.mjs): `launch.json` → `child.json` first; result.json carries the
 *    launchToken (null standalone). An optional `governed` descriptor block (riemann-governed-job/v1, purpose
 *    "computation", the frozen computation configuration's SHA-256) is echoed in the report. Nothing else changes.
 *
 * ATLAS COMPUTATIONS (2026-12-01, additive): the same child also runs the three atlas computations whose descriptor
 * (still `zeta.json`) carries one of the schemas riemann-zeta-domain-job/v1, riemann-hardy-z-job/v1 or
 * riemann-prime-counting-job/v1 (exact keys, validated here): ζ on a grid (research/atlas/domain.ts), Hardy's Z(t)
 * samples and refined sign-change brackets (research/atlas/hardy-scan.ts), and π(x)/ψ(x)/Schoenfeld/li/R at log-spaced
 * x (research/atlas/prime-counting.ts). Each writes its records file (domain.ndjson, samples.ndjson or
 * counts.ndjson: one canonical JCS record per grid row, sample or point), report.json and result.json last, with
 * progress.json ({processed, unit}) at most every 500 ms. Budget truncation is outcome "truncated", exit 5.
 *
 * KEY-SPACE COMPUTATIONS (H-CRYPTO-2 / H-ZK-4, 2026-12-03, additive): riemann-key-space-certificate-job/v1 (the exact
 * injectivity certificate W(K) of one published parameter set from the committed registry, records = one per 2-adic
 * level, levels.ndjson) and riemann-key-space-toy-job/v1 (one panel-T toy set placed on its classes by reduced forms of
 * discriminant −4p, records = the classes two or more keys share, collisions.ndjson). Exact integer arithmetic
 * (research/atlas/key-space.ts); not a hardness or post-quantum security statement.
 *
 * Exit classes: 0 completed (including a recorded mismatch); 2 descriptor/usage invalid; 5 budget truncation or
 * resource failure. SIGTERM/SIGINT keep their default action: no result.json, nothing partial renamed into place.
 */
import { createHash } from "node:crypto";
import { constants, promises as fs, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { canonicalizeJcs } from "../../../lib/riemann/jcs.ts";
import { findZeros } from "../../../lib/riemann/research/zeta/zeros.ts";
import { GABCKE_SOURCE, RS_MIN_T, RS_TERMS } from "../../../lib/riemann/research/zeta/riemann-siegel.ts";
import { ZETA_ZERO_ORDINATES } from "../../../lib/riemann/sources/reference-data.ts";
import { DOMAIN_ERROR_THRESHOLD, domainRequestProblem, domainRow, gridCoordinate } from "../../../lib/riemann/research/atlas/domain.ts";
import { hardyRequestProblem, scanHardy } from "../../../lib/riemann/research/atlas/hardy-scan.ts";
import { primeCountingRequestProblem, sweepPrimeCounts } from "../../../lib/riemann/research/atlas/prime-counting.ts";
import { TOY_MAX_KEYS, classNumber, toyKeySpace, toyKeySpaceRequestProblem } from "../../../lib/riemann/research/atlas/key-space.ts";
import { keySpaceCertificateRequestProblem, publishedCertificate } from "../../../lib/riemann/research/atlas/key-space-published.ts";

export const JOB_SCHEMA = "riemann-zeta-job/v1";
export const RESULT_SCHEMA = "riemann-zeta-result/v1";
export const REPORT_SCHEMA = "riemann-zeta-report/v1";
export const ZERO_SCHEMA = "riemann-zeta-zero/v1";
const OUTPUTS = ["child.json", "zeros.ndjson", "domain.ndjson", "samples.ndjson", "counts.ndjson", "report.json", "result.json"];
const JOB_KEYS = "budget,checkHeights,gridPerGram,implementationCommit,maxZeros,runLabel,schema,t0,t1";
const GOVERNED_JOB_KEYS = "budget,checkHeights,governed,gridPerGram,implementationCommit,maxZeros,runLabel,schema,t0,t1";
const LAUNCH_SCHEMA = "riemann-provider-launch/v1";
const GOVERNED_SCHEMA = "riemann-governed-job/v1";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_WALL_SECONDS = 1800;
const MAX_RSS_BYTES = 512 * 1024 * 1024;
const MAX_T = 10000; // the regime the error analysis is stated for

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

function parseJob(raw) {
  let job;
  try { job = JSON.parse(raw); } catch { throw usage("descriptor_json", "zeta.json is not JSON."); }
  const keys = job && typeof job === "object" && !Array.isArray(job) ? Object.keys(job).sort().join(",") : "";
  if (keys !== JOB_KEYS && keys !== GOVERNED_JOB_KEYS) throw usage("descriptor_shape", "zeta.json has missing or unknown fields.");
  if ("governed" in job) {
    const g = job.governed;
    if (!g || typeof g !== "object" || Array.isArray(g) || Object.keys(g).sort().join(",") !== "configSha256,purpose,schema"
      || g.schema !== GOVERNED_SCHEMA || g.purpose !== "computation" || typeof g.configSha256 !== "string" || !/^[0-9a-f]{64}$/.test(g.configSha256)) {
      throw usage("descriptor_governed", "governed is {schema, purpose: computation, configSha256}.");
    }
  }
  if (job.schema !== JOB_SCHEMA) throw usage("descriptor_schema", "zeta.json has an unknown schema.");
  if (typeof job.runLabel !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(job.runLabel)) throw usage("descriptor_label", "runLabel must be 1–64 lowercase letters, digits or dashes.");
  if (job.implementationCommit !== null && (typeof job.implementationCommit !== "string" || !/^[0-9a-f]{7,64}$/.test(job.implementationCommit))) throw usage("descriptor_commit", "implementationCommit must be null or lowercase hex.");
  if (typeof job.t0 !== "number" || typeof job.t1 !== "number" || !(job.t0 >= 10) || !(job.t1 > job.t0) || job.t1 > MAX_T) throw usage("descriptor_range", `need 10 ≤ t0 < t1 ≤ ${MAX_T}.`);
  if (job.maxZeros !== null && !isInt(job.maxZeros, 1, 100000)) throw usage("descriptor_max", "maxZeros must be null or 1–100000.");
  if (!isInt(job.gridPerGram, 4, 256)) throw usage("descriptor_grid", "gridPerGram must be 4–256.");
  if (!Array.isArray(job.checkHeights) || job.checkHeights.length > 64 || !job.checkHeights.every((h) => typeof h === "number" && h > job.t0 && h < job.t1)) throw usage("descriptor_checks", "checkHeights: up to 64 numbers inside (t0, t1).");
  const b = job.budget;
  if (!b || typeof b !== "object" || Object.keys(b).sort().join(",") !== "maxOutputBytes,maxRssBytes,maxWallSeconds") throw usage("descriptor_budget", "budget has missing or unknown fields.");
  if (typeof b.maxWallSeconds !== "number" || !(b.maxWallSeconds > 0) || b.maxWallSeconds > MAX_WALL_SECONDS) throw usage("descriptor_budget", "maxWallSeconds must be in (0, 1800].");
  if (!isInt(b.maxRssBytes, 64 * 1024 * 1024, MAX_RSS_BYTES)) throw usage("descriptor_budget", "maxRssBytes must be 64 MiB – 512 MiB.");
  if (!isInt(b.maxOutputBytes, 1024, 1024 * 1024 * 1024)) throw usage("descriptor_budget", "maxOutputBytes must be 1 KiB – 1 GiB.");
  return job;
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
  for (const dir of ["lib/riemann/research/zeta", "lib/riemann/research/atlas", "lib/riemann/research/arith"]) {
    for (const f of readdirSync(path.join(root, dir)).sort()) if (f.endsWith(".ts")) files.push(`${dir}/${f}`);
  }
  files.push("lib/riemann/sources/reference-data.ts");
  const sources = {};
  for (const f of files) sources[f] = sha256(readFileSync(path.join(root, f)));
  const combined = sha256(Object.entries(sources).map(([k, v]) => `${k}\0${v}`).join("\n"));
  return { provider: "riemann-zeta-provider/1.0.0", node: process.version, v8: process.versions.v8 ?? null, implementationCommit, sourcesSha256: combined, sources };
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

/** Compare the computed first ordinates with the published 12-decimal truncations. */
function referenceComparison(zeros) {
  const rows = [];
  for (const r of ZETA_ZERO_ORDINATES.values) {
    const z = zeros.find((x) => x.index === r.index);
    if (!z) continue;
    const ref = Number(r.ordinate);
    const agrees = z.hi >= ref && z.lo < ref + 1e-12;
    rows.push({ index: r.index, reference: r.ordinate, computed: z.t, lo: z.lo, hi: z.hi, uncertainty: z.uncertainty, agrees });
  }
  return { table: ZETA_ZERO_ORDINATES.tableId, rows, agree: rows.filter((r) => r.agrees).length, compared: rows.length };
}

async function main(dir) {
  for (const name of OUTPUTS) {
    if (await fs.lstat(path.join(dir, name)).then(() => true, () => false)) {
      process.stderr.write(`zeta-provider: ${name} already exists; the attempt directory is not fresh\n`);
      return 2;
    }
  }
  let launch;
  try { launch = await readLaunch(dir); } catch {
    process.stderr.write("zeta-provider: launch.json is malformed\n");
    return 2;
  }
  if (launch) await writeAtomic(dir, "child.json", `${JSON.stringify({ pid: process.pid, launchToken: launch.launchToken })}\n`);
  const result = { schema: RESULT_SCHEMA, ok: false, exitCode: 5, code: null, reason: null, message: "", truncated: false, zeroCount: 0, reportSha256: null, launchToken: launch?.launchToken ?? null };
  try {
    const raw = await fs.readFile(path.join(dir, "zeta.json"), "utf8");
    let peek = null;
    try { peek = JSON.parse(raw); } catch { /* parseJob reports it */ }
    if (peek && typeof peek === "object" && ATLAS_SCHEMAS.has(peek.schema)) {
      await runAtlas(dir, parseAtlasJob(peek), result);
      await writeAtomic(dir, "result.json", `${JSON.stringify(result)}\n`);
      return result.exitCode;
    }
    const job = parseJob(raw);
    const startedAt = new Date().toISOString();
    const cpu0 = process.cpuUsage();
    const deadlineMs = performance.now() + job.budget.maxWallSeconds * 1000;
    const res = findZeros({
      t0: job.t0,
      t1: job.t1,
      gridPerGram: job.gridPerGram,
      maxZeros: job.maxZeros ?? undefined,
      checkHeights: job.checkHeights,
      checkEvery: 100,
      independentCheck: true,
      deadlineMs,
    });
    const cpu = process.cpuUsage(cpu0);
    const rss = process.memoryUsage().rss;
    const lines = [];
    let outBytes = 0;
    let outputCapHit = false;
    for (const z of res.zeros) {
      const line = Buffer.from(canonicalizeJcs(plain({ schema: ZERO_SCHEMA, ...z })));
      outBytes += line.length + 1;
      if (outBytes > job.budget.maxOutputBytes) { outputCapHit = true; break; }
      lines.push(line);
    }
    const ndjson = Buffer.concat(lines.flatMap((l) => [l, Buffer.from("\n")]));
    const rssHit = rss > job.budget.maxRssBytes;
    const truncatedBy = outputCapHit ? "output_budget" : res.stoppedBy === "deadline" ? "wall_budget" : rssHit ? "rss_budget" : null;
    const uncertainties = res.zeros.map((z) => z.uncertainty).sort((a, b) => a - b);
    const q = (p) => (uncertainties.length ? uncertainties[Math.min(uncertainties.length - 1, Math.floor(p * uncertainties.length))] : null);
    const report = plain({
      schema: REPORT_SCHEMA,
      banner: "DEVELOPMENT COMPUTATION — careful double-precision numerics with stated truncation bounds and ESTIMATED rounding errors; not interval arithmetic, not a verification of RH.",
      runLabel: job.runLabel,
      descriptor: job,
      governed: job.governed ?? null,
      method: {
        locate: `sign changes of Hardy's Z(t) on a grid of ${job.gridPerGram} points per Gram interval, Illinois regula falsi to a few ulps, then a symmetric interval widened until both ends have |Z| above their error estimate`,
        evaluatorBelow200: "Euler–Maclaurin ζ(½+it) with Edwards §6.4 remainder bound (restated from memory: unverified citation), θ by shifted Stirling series",
        evaluatorFrom200: `Riemann–Siegel with C0..C${RS_TERMS}, θ by its asymptotic series (t ≥ ${RS_MIN_T})`,
        errorBound: GABCKE_SOURCE,
        rounding: "per-evaluation worst-case rounding ESTIMATE (sum of term phase errors); Math.cos/log are faithfully rounded at best",
        independentCheck: "every Riemann–Siegel separation re-evaluated at both interval ends with Euler–Maclaurin",
        count: "N(T) = θ(T)/π + 1 + S(T), S by continuous argument variation from 2+iT to ½+iT with adaptive steps (|Δarg| < π/4); compared with the zeros found below T at gap midpoints",
      },
      counts: {
        zerosReported: res.zeros.length,
        indexOffset: res.indexOffset,
        checks: res.checks,
        mismatches: res.mismatches,
        unseparated: res.unseparated,
        gramFailures: res.gramFailures,
        independentDisagreements: res.independentDisagreements,
        independentInconclusive: res.zeros.filter((z) => z.independentCheck === "inconclusive").length,
        evaluations: res.evaluations,
      },
      accuracy: {
        uncertaintyMedian: q(0.5),
        uncertaintyP90: q(0.9),
        uncertaintyMax: uncertainties.length ? uncertainties[uncertainties.length - 1] : null,
        reference: referenceComparison(res.zeros),
        lastZero: res.zeros.length ? res.zeros[res.zeros.length - 1] : null,
      },
      provider: providerIdentity(job.implementationCommit),
      host: hostFacts(),
      startedAt,
      finishedAt: new Date().toISOString(),
      timing: { ...res.timing, cpuUserMicros: cpu.user, cpuSystemMicros: cpu.system, rssBytes: rss },
      stoppedBy: res.stoppedBy,
      outcome: truncatedBy ? "truncated" : res.mismatches.length ? "completed_with_mismatch" : "completed",
      truncatedBy,
      zeros: { count: lines.length, ndjsonSha256: sha256(ndjson), droppedForOutputBudget: outputCapHit },
    });
    const reportBytes = canonicalizeJcs(report);
    await writeAtomic(dir, "zeros.ndjson", ndjson);
    await writeAtomic(dir, "report.json", reportBytes);
    result.zeroCount = lines.length;
    result.reportSha256 = sha256(reportBytes);
    result.truncated = truncatedBy !== null;
    if (truncatedBy) Object.assign(result, { exitCode: 5, code: "RESOURCE_UNAVAILABLE", reason: truncatedBy, message: "The budget ran out; the report records how far the run got." });
    else Object.assign(result, { ok: true, exitCode: 0, message: res.mismatches.length ? "Completed with a recorded count mismatch; see report.json." : "Every count check matched; see report.json." });
  } catch (error) {
    if (error instanceof JobError) Object.assign(result, { exitCode: error.exitCode, code: error.code, reason: error.reason, message: error.message });
    else Object.assign(result, { exitCode: 5, code: "RESOURCE_UNAVAILABLE", reason: "provider_error", message: `The zeta provider failed unexpectedly (${String(error && error.message || error).slice(0, 300)}).` });
  }
  await writeAtomic(dir, "result.json", `${JSON.stringify(result)}\n`);
  return result.exitCode;
}

// ---------------------------------------------------------------------------------------------------------------
// Atlas computations

const ATLAS = {
  "riemann-zeta-domain-job/v1": { lane: "zeta-domain", keys: "budget,errorThreshold,governed,height,implementationCommit,runLabel,schema,sigma,t,width", records: "domain.ndjson", report: "riemann-zeta-domain-report/v1", record: "riemann-zeta-domain-row/v1", unit: "grid-rows" },
  "riemann-hardy-z-job/v1": { lane: "hardy-z", keys: "budget,governed,implementationCommit,runLabel,samples,schema,t", records: "samples.ndjson", report: "riemann-hardy-z-report/v1", record: "riemann-hardy-z-sample/v1", unit: "samples" },
  "riemann-prime-counting-job/v1": { lane: "prime-counting", keys: "budget,governed,implementationCommit,runLabel,samples,schema,xMax", records: "counts.ndjson", report: "riemann-prime-counting-report/v1", record: "riemann-prime-count/v1", unit: "points" },
  "riemann-key-space-certificate-job/v1": { lane: "key-space-certificate", keys: "budget,governed,implementationCommit,runLabel,schema,setId", records: "levels.ndjson", report: "riemann-key-space-certificate-report/v1", record: "riemann-key-space-level/v1", unit: "levels" },
  "riemann-key-space-toy-job/v1": { lane: "key-space-toy", keys: "budget,family,governed,implementationCommit,maxKeys,p,runLabel,schema", records: "collisions.ndjson", report: "riemann-key-space-toy-report/v1", record: "riemann-key-space-collision/v1", unit: "keys" },
};
const ATLAS_SCHEMAS = new Set(Object.keys(ATLAS));

function parseCommon(job, keys) {
  if (Object.keys(job).sort().join(",") !== keys) throw usage("descriptor_shape", "zeta.json has missing or unknown fields.");
  const g = job.governed;
  if (!g || typeof g !== "object" || Array.isArray(g) || Object.keys(g).sort().join(",") !== "configSha256,purpose,schema"
    || g.schema !== GOVERNED_SCHEMA || g.purpose !== "computation" || typeof g.configSha256 !== "string" || !/^[0-9a-f]{64}$/.test(g.configSha256)) {
    throw usage("descriptor_governed", "governed is {schema, purpose: computation, configSha256}.");
  }
  if (typeof job.runLabel !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(job.runLabel)) throw usage("descriptor_label", "runLabel must be 1–64 lowercase letters, digits or dashes.");
  if (job.implementationCommit !== null && (typeof job.implementationCommit !== "string" || !/^[0-9a-f]{7,64}$/.test(job.implementationCommit))) throw usage("descriptor_commit", "implementationCommit must be null or lowercase hex.");
  const b = job.budget;
  if (!b || typeof b !== "object" || Object.keys(b).sort().join(",") !== "maxOutputBytes,maxRssBytes,maxWallSeconds") throw usage("descriptor_budget", "budget has missing or unknown fields.");
  if (typeof b.maxWallSeconds !== "number" || !(b.maxWallSeconds > 0) || b.maxWallSeconds > MAX_WALL_SECONDS) throw usage("descriptor_budget", "maxWallSeconds must be in (0, 1800].");
  if (!isInt(b.maxRssBytes, 64 * 1024 * 1024, MAX_RSS_BYTES)) throw usage("descriptor_budget", "maxRssBytes must be 64 MiB – 512 MiB.");
  if (!isInt(b.maxOutputBytes, 1024, 1024 * 1024 * 1024)) throw usage("descriptor_budget", "maxOutputBytes must be 1 KiB – 1 GiB.");
}

/** Validate an atlas descriptor with the same bounds the server admitted it under (research/atlas/*). */
function parseAtlasJob(job) {
  const spec = ATLAS[job.schema];
  parseCommon(job, spec.keys);
  let problem = null;
  if (spec.lane === "zeta-domain") {
    problem = domainRequestProblem(job.sigma, job.t, job.width, job.height);
    if (!problem && job.errorThreshold !== DOMAIN_ERROR_THRESHOLD) problem = "error_threshold";
  } else if (spec.lane === "hardy-z") problem = hardyRequestProblem(job.t, job.samples);
  else if (spec.lane === "key-space-certificate") problem = keySpaceCertificateRequestProblem(job.setId);
  else if (spec.lane === "key-space-toy") problem = job.maxKeys !== TOY_MAX_KEYS ? "toy_max_keys" : toyKeySpaceRequestProblem(job.p, job.family);
  else problem = primeCountingRequestProblem(job.xMax, job.samples);
  if (problem) throw usage(`descriptor_${problem}`, `zeta.json is outside the ${spec.lane} bounds (${problem}).`);
  return job;
}

function atlasProgress(dir, unit) {
  let last = 0;
  return (processed, force = false) => {
    const t = Date.now();
    if (!force && t - last < 500) return;
    last = t;
    try {
      const tmp = path.join(dir, `.progress.json.${process.pid}.tmp`);
      writeFileSync(tmp, `${JSON.stringify({ processed: String(processed), unit, at: new Date(t).toISOString() })}\n`, { mode: 0o600 });
      renameSync(tmp, path.join(dir, "progress.json"));
    } catch { /* progress is advisory */ }
  };
}

const ATLAS_METHODS = {
  "zeta-domain": {
    evaluator: "Euler–Maclaurin ζ(σ+it) (lib/riemann/research/zeta/euler-maclaurin.ts) at every grid point, endpoints included, row 0 = t.min",
    errorBound: "per cell: Edwards §6.4 Euler–Maclaurin remainder bound (restated from memory: unverified citation) + a floating-point rounding ESTIMATE; not interval arithmetic",
    pole: "the cell exactly at s = 1, if the grid contains it, has no value (null)",
    functionalEquation: "not used: σ < 0 is not offered",
  },
  "hardy-z": {
    evaluator: "Hardy's Z(t): Euler–Maclaurin below t = 200, Riemann–Siegel C0..C4 at and above (Gabcke bound, unverified citation); Z(0) = ζ(½)",
    errorBound: "per sample: truncation bound + rounding estimate (+ the imaginary residue for Euler–Maclaurin); an estimate, not interval arithmetic",
    brackets: "each sign change between adjacent samples refined by Illinois regula falsi and widened until both ends exceed their error estimate (separated), as the zero search does",
    count: "Riemann–von Mangoldt N(t1) − N(t0) for comparison; zeros closer than the sample spacing are not bracketed, and a shortfall is reported, never adjusted",
  },
  "prime-counting": {
    pi: "exact, segmented sieve of Eratosthenes (lib/riemann/research/arith/psi.ts)",
    psi: "certified 64-bit dyadic enclosure from the same sweep (directed rounding), converted to doubles outward",
    schoenfeld: "band [x − B, x + B], B = √x·ln²x/(8π) for x ≥ 73.2 (externally reported theorem, not locally verified), B's enclosure upper end converted outward; containment of the ψ enclosure MEASURED per point",
    li: "Ramanujan's series in double precision (estimate: first omitted term + rounding estimate; unverified citation)",
    r: "Gram's series R(x) = 1 + Σ (ln x)^k/(k·k!·ζ(k+1)) in double precision (estimate: geometric tail bound + rounding estimate; unverified citation)",
  },
  "key-space-certificate": {
    theorem: "Theorem T (H-ZK-4 results §1): if a key difference v ≠ 0 is principal then N(u(v)) ≥ p + 4; W(K) < p + 4 certifies that distinct keys give distinct floor curves",
    certificate: "W(K) by closed forms per block (perprime S, CTIDH 1-norm ball, WOMBat support ≤ M or = M) at every 2-adic level, exact big integers (port of injcert-closed.gp)",
    record: "the set's blocks from the committed registry generated from the frozen parameter file; the recorded offline run's W compared by SHA-256",
    scope: "injectivity of the key-to-public-curve map only: not hardness, not uniform sampling, not a post-quantum security level",
  },
  "key-space-toy": {
    classes: "every key placed by depth-first search carrying the partial product of prime forms; reduced primitive forms of discriminant −4p are the class representatives (port of injcert-toy.gp)",
    collisions: "keys sharing a reduced form collide; every colliding pair's N(u(e − e′)) is computed exactly and compared with p + 4",
    certificate: "W(K) by the same closed forms, exactly",
    scope: "toy panel-T primes only (|K| ≤ 20,000): sharpness of the certificate at small sizes, not a statement about published sizes",
  },
};

/** Exact key-space computations (H-ZK-4): records and summary for one job, as plain JSON (BigInt as decimal strings). */
function runKeySpace(spec, job, deadlineMs, progress) {
  if (spec.lane === "key-space-certificate") {
    const c = publishedCertificate(job.setId);
    const records = c.levels.map((lv) => ({ schema: spec.record, level: lv.level, value: lv.value === null ? null : lv.value.toString(), block: lv.block }));
    progress(records.length);
    const summary = {
      setId: c.setId, scheme: c.scheme, family: c.family, variant: c.variant, p: c.p, pBits: c.pBits, pMod8: c.pMod8, nKeyed: c.nKeyed, keyCount: c.keyCount,
      log2Keys: c.log2Keys, W: c.W, log2W: c.log2W, log2Bound: c.log2Bound, marginBits: c.marginBits, certified: c.certified, level: c.level, block: c.block,
      recorded: c.recorded, recordedRun: c.recorded.run, agreesWithRecord: c.agreesWithRecord,
    };
    return { records, summary, stoppedBy: "range_end" };
  }
  const r = toyKeySpace(job.p, job.family, { maxKeys: job.maxKeys, deadlineMs, now: () => performance.now(), onProgress: (n) => progress(n) });
  const records = r.colliding.map((cls, index) => ({
    schema: spec.record, index, form: [Number(cls.form.a), Number(cls.form.b), Number(cls.form.c)], members: cls.members.map((m) => [...m]),
    pairs: cls.pairs, minPairNorm: cls.minPairNorm === null ? null : cls.minPairNorm.toString(), violations: cls.violations,
  }));
  const summary = {
    p: r.p, family: r.family, ells: [...r.ells], keys: r.keys, keysPlaced: r.keysPlaced, classes: r.classes,
    classNumber: r.stoppedBy === "deadline" ? null : classNumber(r.p), collidingPairs: r.collidingPairs, pairsCompared: r.pairsCompared, violations: r.violations,
    minCollisionN: r.minCollisionN === null ? null : r.minCollisionN.toString(), bound: r.margin.bound.toString(), W: r.certificate.W.toString(),
    log2W: r.margin.log2W, log2Bound: r.margin.log2Bound, marginBits: r.margin.marginBits, certified: r.margin.certified, level: r.certificate.level, stoppedBy: r.stoppedBy,
  };
  return { records, summary, stoppedBy: r.stoppedBy === "deadline" ? "deadline" : "range_end" };
}

async function runAtlas(dir, job, result) {
  const spec = ATLAS[job.schema];
  const startedAt = new Date().toISOString();
  const cpu0 = process.cpuUsage();
  const t0 = performance.now();
  const deadlineMs = t0 + job.budget.maxWallSeconds * 1000;
  const progress = atlasProgress(dir, spec.unit);
  const records = [];
  let summary;
  let extra = {};
  let stoppedBy = "range_end";
  // The progress counter's final value: records written, except for a toy key space, which counts keys placed.
  let processed = null;
  if (spec.lane === "zeta-domain") {
    let maxError = 0;
    let over = 0;
    let pole = null;
    let maxN = 0;
    let maxM = 0;
    let cells = 0;
    for (let j = 0; j < job.height; j++) {
      if (performance.now() > deadlineMs) { stoppedBy = "deadline"; break; }
      const t = gridCoordinate(job.t[0], job.t[1], job.height, j);
      const row = domainRow(job.sigma, job.width, t, j);
      for (let i = 0; i < job.width; i++) {
        const e = row.err[i];
        if (e === null) { pole = j * job.width + i; continue; }
        cells++;
        if (e > maxError) maxError = e;
        if (e > job.errorThreshold) over++;
      }
      if (row.maxN > maxN) maxN = row.maxN;
      if (row.maxM > maxM) maxM = row.maxM;
      records.push({ schema: spec.record, row: j, t, re: row.re, im: row.im, err: row.err });
      progress(records.length);
    }
    summary = { rowsComputed: records.length, cellsComputed: cells, maxError, errorThreshold: job.errorThreshold, cellsOverErrorThreshold: over, poleIndex: pole, maxEulerMaclaurinN: maxN, maxCorrectionTerms: maxM };
  } else if (spec.lane === "hardy-z") {
    const res = scanHardy({ t0: job.t[0], t1: job.t[1], samples: job.samples, deadlineMs, onProgress: (n) => progress(n) });
    stoppedBy = res.stoppedBy;
    for (const s of res.samples) records.push({ schema: spec.record, ...s });
    let maxError = 0;
    let em = 0;
    for (const s of res.samples) { if (s.err > maxError) maxError = s.err; if (s.method === "euler-maclaurin") em++; }
    summary = {
      samples: res.samples.length, zerosFound: res.zeros.length, unseparated: res.unseparated, unresolvedSamples: res.unresolvedSamples, maxError,
      methods: { eulerMaclaurin: em, riemannSiegel: res.samples.length - em },
      expected: res.expected ? { count: res.expected.count, unresolved: res.expected.unresolved, N0: res.expected.N0, N1: res.expected.N1, shortfall: res.expected.count - res.zeros.length } : null,
      evaluations: res.evaluations,
    };
    extra = { zeros: res.zeros, timingDetail: res.timing };
  } else if (spec.lane === "key-space-certificate" || spec.lane === "key-space-toy") {
    const res = runKeySpace(spec, job, deadlineMs, (n) => { processed = n; progress(n); });
    stoppedBy = res.stoppedBy;
    for (const r of res.records) records.push(r);
    summary = res.summary;
  } else {
    const res = sweepPrimeCounts({ xMax: job.xMax, samples: job.samples, deadlineMs, onProgress: (n) => progress(n) });
    stoppedBy = res.stoppedBy;
    for (const r of res.rows) records.push({ schema: spec.record, ...r });
    const sch = { contained: 0, violated: 0, indeterminate: 0, outOfScope: 0 };
    let maxLi = 0; let maxR = 0; let maxLiErr = 0; let maxRErr = 0;
    for (const r of res.rows) {
      if (r.schoenfeld === "out_of_scope") sch.outOfScope++; else sch[r.schoenfeld]++;
      maxLi = Math.max(maxLi, Math.abs(r.piMinusLi)); maxR = Math.max(maxR, Math.abs(r.piMinusR));
      maxLiErr = Math.max(maxLiErr, r.liErr); maxRErr = Math.max(maxRErr, r.rErr);
    }
    const last = res.rows[res.rows.length - 1];
    summary = {
      rows: res.rows.length, pointsPlanned: res.points, xMax: job.xMax, reached: res.reached, piAtXMax: last && last.x === job.xMax ? last.pi : null,
      maxAbsPiMinusLi: maxLi, maxAbsPiMinusR: maxR, maxLiError: maxLiErr, maxRError: maxRErr, schoenfeld: sch, logEvaluations: res.logEvaluations,
    };
    extra = { timingDetail: res.timing };
  }
  progress(spec.lane === "key-space-toy" && processed !== null ? processed : records.length, true);
  const cpu = process.cpuUsage(cpu0);
  const rss = process.memoryUsage().rss;
  const lines = [];
  let outBytes = 0;
  let outputCapHit = false;
  for (const r of records) {
    const line = Buffer.from(canonicalizeJcs(r));
    outBytes += line.length + 1;
    if (outBytes > job.budget.maxOutputBytes) { outputCapHit = true; break; }
    lines.push(line);
  }
  const ndjson = Buffer.concat(lines.flatMap((l) => [l, Buffer.from("\n")]));
  const rssHit = rss > job.budget.maxRssBytes;
  const truncatedBy = outputCapHit ? "output_budget" : stoppedBy === "deadline" ? "wall_budget" : rssHit ? "rss_budget" : null;
  const report = plain({
    schema: spec.report,
    banner: spec.lane.startsWith("key-space-")
      ? "KEY-SPACE COMPUTATION — exact integer arithmetic (H-ZK-4's injectivity certificate and toy class groups); not a hardness, uniformity or post-quantum security claim."
      : "ATLAS COMPUTATION — double-precision numerics with stated truncation bounds and ESTIMATED rounding errors (ψ(x) is a certified enclosure); not a verification of RH.",
    runLabel: job.runLabel,
    descriptor: job,
    governed: job.governed,
    method: ATLAS_METHODS[spec.lane],
    summary,
    ...extra,
    provider: providerIdentity(job.implementationCommit),
    host: hostFacts(),
    startedAt,
    finishedAt: new Date().toISOString(),
    timing: { wallMs: performance.now() - t0, cpuUserMicros: cpu.user, cpuSystemMicros: cpu.system, rssBytes: rss },
    outcome: truncatedBy ? "truncated" : "completed",
    truncatedBy,
    records: { count: lines.length, ndjsonSha256: sha256(ndjson), droppedForOutputBudget: outputCapHit },
  });
  const reportBytes = canonicalizeJcs(report);
  await writeAtomic(dir, spec.records, ndjson);
  await writeAtomic(dir, "report.json", reportBytes);
  result.zeroCount = 0;
  result.recordCount = lines.length;
  result.reportSha256 = sha256(reportBytes);
  result.truncated = truncatedBy !== null;
  if (truncatedBy) Object.assign(result, { exitCode: 5, code: "RESOURCE_UNAVAILABLE", reason: truncatedBy, message: "The budget ran out; the report records how far the run got." });
  else Object.assign(result, { ok: true, exitCode: 0, message: "Completed; see report.json." });
}

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--attempt-dir" || !path.isAbsolute(args[1])) {
  process.stderr.write("usage: zeta-provider.mjs --attempt-dir <absolute dir>\n");
  process.exit(2);
}
main(args[1]).then(
  (code) => process.exit(code),
  () => { process.stderr.write("zeta-provider: unrecoverable error\n"); process.exit(5); },
);
