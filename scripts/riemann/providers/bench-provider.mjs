#!/usr/bin/env node
/**
 * THE RIEMANN BENCHMARK PROVIDER (P03): the fixed child program a worker launches for operation "benchmark".
 * Never run by hand against runtime data.
 *
 * Contract:
 *  - argv is fixed: `--attempt-dir <absolute dir>`. Nothing else travels on argv.
 *  - The job is read from `<attempt-dir>/bench.json` (schema riemann-bench-job/v1, exact keys, validated here).
 *  - Inputs: a synthetic manifest entry is regenerated from its recorded generator id/version/seed/length; a
 *    registered entry is read ONLY from `<attempt-dir>/inputs/<sha256>` (a regular file, never a symlink), so the
 *    descriptor cannot name a path. Every in-scope entry is drift-checked by the runner before any trial.
 *  - Under the worker (lib/riemann/process-server.ts) the executor also writes `<attempt-dir>/launch.json`
 *    ({schema: "riemann-provider-launch/v1", attemptId, launchToken}, exact keys). When it is present the FIRST act is
 *    `child.json` = {pid, launchToken}, written atomically: the executor confirms the launch only when it names the pid
 *    it spawned, and accepts result.json only when it carries the same launchToken. Without it (a standalone run) no
 *    child.json is written and result.launchToken is null.
 *  - Writes, atomically (exclusive temp file, fsync, rename) and only inside the attempt directory:
 *      child.json      only with a launch record, before anything else
 *      trials.ndjson   every planned trial record, canonical JCS, one per line
 *      report.json     the report (raw trials + derived metrics + recipe), canonical JCS
 *      result.json     LAST: {schema, ok, exitCode, code, reason, message, truncated, trialCount, reportSha256, launchToken}
 *    Nothing else is created, read or modified, except that a job naming a kernel arm (P16-T05) loads the native
 *    kernel from the application's fixed build path (arms.ts KERNEL_ARM_BUILD_PATH).
 *  - Wall-clock and output-bytes budgets come from the descriptor; cells past a budget are recorded as cancelled.
 *  - SIGTERM/SIGINT stop at the next trial boundary; the remaining cells are recorded as cancelled.
 *
 * Exit classes (06 §6): 0 every planned cell ran (arm failures are honest results, not provider failures);
 * 2 descriptor/usage invalid; 3 capability missing (no Zstd); 4 manifest drift / integrity; 5 budget truncation or
 * resource failure; 6 cancelled. result.json is written for every class except a refused attempt directory.
 */
import { createHash } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  collectHostFacts,
  collectProviderIdentity,
  createArm,
  createKernelArm,
  KERNEL_ARM_BUILD_PATH,
  parseKernelArmId,
  runBenchmark,
  trialsNdjson,
  verifyReport,
} from "../../../lib/riemann/benchmarks/index.ts";
import { loadNativeSampleKernel } from "../../../lib/riemann/native-samples-server.ts";
import { RiemannContractError, isCount } from "../../../lib/riemann/contracts.ts";
import { zstdAvailable } from "../../../lib/riemann/container/index.ts";
import { SplitAccessLedger, manifestSha256, regenerateSyntheticEntry, validateManifest } from "../../../lib/riemann/datasets/index.ts";
import { canonicalizeJcs } from "../../../lib/riemann/jcs.ts";
import { BASELINE_PROFILE } from "../../../lib/riemann/limits.ts";

export const JOB_SCHEMA = "riemann-bench-job/v1";
export const RESULT_SCHEMA = "riemann-bench-result/v1";
const OUTPUTS = ["child.json", "trials.ndjson", "report.json", "result.json"];
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../..");
const LAUNCH_SCHEMA = "riemann-provider-launch/v1";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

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
const JOB_KEYS = [
  "arms", "baselineArmId", "bootstrapIterations", "budget", "chunkRawBytes", "contention", "datasetManifest",
  "implementationCommit", "priorAccessEvents", "purpose", "repetitions", "runLabel", "schema", "seed", "splits", "warmup",
].join(",");
const MAX_OUTPUT_BYTES = BigInt(4) * BigInt(1024 * 1024 * 1024);

class JobError extends Error {
  constructor(exitCode, code, reason, message) {
    super(message);
    this.exitCode = exitCode;
    this.code = code;
    this.reason = reason;
  }
}
const usage = (reason, message) => new JobError(2, "SPEC_INVALID", reason, message);

function parseJob(raw) {
  let job;
  try { job = JSON.parse(raw); } catch { throw usage("descriptor_json", "bench.json is not JSON."); }
  if (!job || typeof job !== "object" || Array.isArray(job) || Object.keys(job).sort().join(",") !== JOB_KEYS) throw usage("descriptor_shape", "bench.json has missing or unknown fields.");
  if (job.schema !== JOB_SCHEMA) throw usage("descriptor_schema", "bench.json has an unknown schema.");
  if (!Array.isArray(job.arms) || job.arms.length < 1 || job.arms.length > 32 || !job.arms.every((a) => typeof a === "string")) throw usage("descriptor_arms", "arms must be 1–32 arm ids.");
  if (!Array.isArray(job.splits) || !Array.isArray(job.priorAccessEvents)) throw usage("descriptor_splits", "splits and priorAccessEvents must be arrays.");
  const b = job.budget;
  if (!b || typeof b !== "object" || Object.keys(b).sort().join(",") !== "maxOutputBytes,maxWallSeconds,trialTimeoutSeconds") throw usage("descriptor_budget", "budget has missing or unknown fields.");
  if (typeof b.maxWallSeconds !== "number" || !(b.maxWallSeconds > 0) || b.maxWallSeconds > BASELINE_PROFILE.maxElapsedSeconds) throw usage("descriptor_budget", "maxWallSeconds is out of range.");
  if (!isCount(b.maxOutputBytes) || BigInt(b.maxOutputBytes) > MAX_OUTPUT_BYTES) throw usage("descriptor_budget", "maxOutputBytes must be a Count up to 4 GiB.");
  if (b.trialTimeoutSeconds !== null && (typeof b.trialTimeoutSeconds !== "number" || !(b.trialTimeoutSeconds > 0) || b.trialTimeoutSeconds > b.maxWallSeconds)) {
    throw usage("descriptor_budget", "trialTimeoutSeconds must be null or within the wall budget.");
  }
  if (!Number.isInteger(job.bootstrapIterations) || job.bootstrapIterations < 1 || job.bootstrapIterations > 20000) throw usage("descriptor_bootstrap", "bootstrapIterations must be 1–20000.");
  try {
    validateManifest(job.datasetManifest);
  } catch (error) {
    throw usage("descriptor_manifest", `datasetManifest is invalid (${error instanceof RiemannContractError ? error.details.reason ?? error.code : "shape"}).`);
  }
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

async function readRegistered(dir, entry) {
  const file = path.join(dir, "inputs", entry.sha256);
  let st;
  try { st = await fs.lstat(file, { bigint: true }); } catch { throw new JobError(4, "SOURCE_CHANGED", "input_missing", `Registered input for ${entry.fileId} is absent.`); }
  if (!st.isFile() || st.isSymbolicLink()) throw new JobError(4, "SOURCE_CHANGED", "input_not_regular", `Registered input for ${entry.fileId} is not a regular file.`);
  if (st.size > BASELINE_PROFILE.maxExpandedBytes) throw new JobError(5, "PAYLOAD_LIMIT", "input_too_large", `Registered input for ${entry.fileId} exceeds the job quota.`);
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { return new Uint8Array(await handle.readFile()); } finally { await handle.close(); }
}

async function main(dir) {
  for (const name of OUTPUTS) {
    const exists = await fs.lstat(path.join(dir, name)).then(() => true, () => false);
    if (exists) {
      process.stderr.write(`bench-provider: ${name} already exists; the attempt directory is not fresh\n`);
      return 2;
    }
  }
  const abort = new AbortController();
  process.on("SIGTERM", () => abort.abort());
  process.on("SIGINT", () => abort.abort());

  let launch;
  try { launch = await readLaunch(dir); } catch {
    process.stderr.write("bench-provider: launch.json is malformed\n");
    return 2;
  }
  // The confirmation the executor waits for: this pid, this launch.
  if (launch) await writeAtomic(dir, "child.json", `${JSON.stringify({ pid: process.pid, launchToken: launch.launchToken })}\n`);

  const result = { schema: RESULT_SCHEMA, ok: false, exitCode: 5, code: null, reason: null, message: "", truncated: false, trialCount: 0, reportSha256: null, launchToken: launch?.launchToken ?? null };
  try {
    const job = parseJob(await fs.readFile(path.join(dir, "bench.json"), "utf8"));
    if (!zstdAvailable()) throw new JobError(3, "PROVIDER_UNAVAILABLE", "zstd_unavailable", "This Node runtime has no zlib Zstd support.");
    const manifest = job.datasetManifest;
    const scope = manifest.entries.filter((e) => job.splits.includes(e.split));
    let totalBytes = BigInt(0);
    for (const e of scope) totalBytes += BigInt(e.byteLength);
    if (totalBytes > BASELINE_PROFILE.maxExpandedBytes) throw new JobError(5, "PAYLOAD_LIMIT", "dataset_too_large", "The in-scope dataset exceeds the job quota.");
    const files = new Map();
    for (const e of scope) {
      try {
        files.set(e.fileId, e.provenance.kind === "synthetic" ? regenerateSyntheticEntry(e) : await readRegistered(dir, e));
      } catch (error) {
        if (error instanceof JobError) throw error;
        if (error instanceof RiemannContractError && error.code === "PROVIDER_UNAVAILABLE") throw new JobError(3, error.code, "provider_unavailable", "A fixture generator needs a missing provider.");
        throw new JobError(4, "SOURCE_CHANGED", "input_unavailable", `Input for ${e.fileId} could not be produced.`);
      }
    }
    // P16-T05: a kernel arm (`<research arm>+native:zbr_samples/abi1`) needs the native kernel built at the fixed
    // application path and admitted by its loader (platform, ABI, conformance self-test). It is never a fallback: a
    // kernel that cannot load refuses the run (exit 3) rather than timing the TypeScript reference under its name.
    let kernel = null;
    if (job.arms.some((id) => parseKernelArmId(id))) {
      const loaded = loadNativeSampleKernel({ path: path.join(ROOT, KERNEL_ARM_BUILD_PATH) });
      if (!loaded.ok) throw new JobError(3, "PROVIDER_UNAVAILABLE", `native_${loaded.reason}`, `The native sample kernel is not admitted (${loaded.reason}).`);
      kernel = loaded.kernel;
      process.stderr.write(`bench-provider: kernel ${kernel.kernelId} build "${kernel.build}" sha256 ${kernel.sha256}\n`);
    }
    let arms;
    try {
      arms = job.arms.map((id) => (parseKernelArmId(id) ? createKernelArm(id, { chunkRawBytes: job.chunkRawBytes }, kernel) : createArm(id, { chunkRawBytes: job.chunkRawBytes })));
    } catch (error) {
      throw usage("descriptor_arms", `An arm is not runnable (${error instanceof RiemannContractError ? error.details.reason ?? error.code : "arm"}).`);
    }
    const ledger = new SplitAccessLedger(manifestSha256(manifest), job.priorAccessEvents);
    const wallNs = BigInt(Math.round(job.budget.maxWallSeconds * 1e9));
    let run;
    try {
      run = await runBenchmark({
        runLabel: job.runLabel, manifest, files, splits: job.splits, purpose: job.purpose, ledger, arms,
        baselineArmId: job.baselineArmId, repetitions: job.repetitions, warmup: job.warmup, seed: job.seed,
        chunkRawBytes: job.chunkRawBytes, contention: job.contention,
        provider: collectProviderIdentity(job.implementationCommit), host: collectHostFacts(),
        budget: {
          maxWallNs: wallNs,
          maxOutputBytes: BigInt(job.budget.maxOutputBytes),
          trialTimeoutNs: job.budget.trialTimeoutSeconds === null ? null : BigInt(Math.round(job.budget.trialTimeoutSeconds * 1e9)),
        },
        bootstrapIterations: job.bootstrapIterations,
        signal: abort.signal,
      });
    } catch (error) {
      if (error instanceof RiemannContractError) {
        const reason = String(error.details.reason ?? error.code);
        if (error.code === "SOURCE_CHANGED") throw new JobError(4, error.code, reason, error.message);
        if (error.code === "PROVIDER_UNAVAILABLE") throw new JobError(3, error.code, reason, error.message);
        throw usage(reason, error.message);
      }
      throw error;
    }
    const ndjson = trialsNdjson(run.trials);
    const reportBytes = canonicalizeJcs(run.report);
    const check = verifyReport(run.report, { manifest, ndjson });
    if (!check.ok) throw new JobError(5, "OUTPUT_ADOPTION_FAILED", "report_self_check", "The report failed its own recompute check.");
    await writeAtomic(dir, "trials.ndjson", ndjson);
    await writeAtomic(dir, "report.json", reportBytes);
    result.trialCount = run.trials.length;
    result.truncated = run.report.truncated;
    result.reportSha256 = createHash("sha256").update(reportBytes).digest("hex");
    if (run.report.truncation?.code === "cancel_requested") {
      Object.assign(result, { exitCode: 6, code: "CANCELLED", reason: "cancel_requested", message: "Stopped on request; remaining cells are recorded as cancelled." });
    } else if (run.report.truncated) {
      Object.assign(result, { exitCode: 5, code: "RESOURCE_UNAVAILABLE", reason: run.report.truncation.code, message: "The budget ran out; remaining cells are recorded as cancelled." });
    } else {
      Object.assign(result, { ok: true, exitCode: 0, code: null, reason: null, message: "Every planned cell ran; see report.json for per-arm outcomes." });
    }
  } catch (error) {
    if (error instanceof JobError) Object.assign(result, { exitCode: error.exitCode, code: error.code, reason: error.reason, message: error.message });
    else Object.assign(result, { exitCode: 5, code: "RESOURCE_UNAVAILABLE", reason: "provider_error", message: "The benchmark provider failed unexpectedly." });
  }
  await writeAtomic(dir, "result.json", `${JSON.stringify(result)}\n`);
  return result.exitCode;
}

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--attempt-dir" || !path.isAbsolute(args[1])) {
  process.stderr.write("usage: bench-provider.mjs --attempt-dir <absolute dir>\n");
  process.exit(2);
}
main(args[1]).then(
  (code) => process.exit(code),
  () => { process.stderr.write("bench-provider: unrecoverable error\n"); process.exit(5); },
);
