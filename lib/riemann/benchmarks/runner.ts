/**
 * P03-T04/T05/T08 — the matched, honestly timed benchmark runner.
 *
 * Order of work for one run:
 *  1. Validate the plan; refuse an arm whose descriptor does not match the shared conditions (chunk size, threads,
 *     I/O boundary) — matched baselines are enforced, not assumed.
 *  2. Drift-check every in-scope manifest entry against the bytes offered (T01). Any drift invalidates the run before
 *     a single trial, and the error names the entry.
 *  3. Request split access through the ledger (T03): held_out opens only for qualification and is recorded.
 *  4. Plan every cell: files (by fileId) x [warmup blocks, then timed blocks]; inside each block the arm order is a
 *     seeded shuffle (paired randomized order). Every planned cell yields exactly one trial record.
 *  5. Execute each cell (below) or, once the wall-clock/output budget is spent or a stop is requested, record the
 *     remaining cells as "cancelled" with the reason. Nothing is dropped.
 *
 * One cell: fresh copy of the verified input -> [clock] arm.encode [clock] -> checks (reported size == artifact
 * length; declared stages present, unique and inside the window; clock monotonic; input unmodified) -> [clock]
 * arm.decode [clock] -> decode-stage checks -> SHA-256 of the restored bytes == manifest SHA-256 -> independent
 * trusted re-verification of the artifact with its exact framing ledger -> optional per-trial time limit. Only then
 * is the trial "ok" and its complete artifact length recorded as its size.
 */
import { createHash } from "node:crypto";
import process from "node:process";

import { RiemannContractError, toCount } from "../contracts.ts";
import { assertNoDrift, checkDrift, manifestSha256, type DatasetManifest } from "../datasets/manifest.ts";
import { SeededRng } from "../datasets/prng.ts";
import type { AccessPurpose, Split, SplitAccessLedger } from "../datasets/splits.ts";
import { BASELINE_PROFILE } from "../limits.ts";
import { ArtifactCheckError, verifyArtifact } from "./artifacts.ts";
import { ARM_THREADS, IO_BOUNDARY, type BenchArm, type StageStamp } from "./arms.ts";
import { TIMING_SCOPE, type Contention, type HostFacts, type ProviderIdentity } from "./provenance.ts";
import { buildReport, defaultRecipe, type BenchReport } from "./report.ts";
import { TRIAL_SCHEMA, type TrialReason, type TrialRecord, type TrialStage } from "./trial.ts";

export const ORDER_POLICY = "Per (file, phase, repetition) block, arms run in a SeededRng('riemann-bench-order/v1', seed) Fisher-Yates order; blocks run file by file, warmup blocks before timed blocks.";
export const WARMUP_POLICY = "Each file runs `warmup` full blocks of every arm before its timed blocks; warmup trials are executed, verified and recorded, and excluded from timing aggregates by this declared rule.";

export interface BenchmarkBudget {
  maxWallNs: bigint | null;
  maxOutputBytes: bigint | null;
  trialTimeoutNs: bigint | null;
}

export interface BenchmarkConfig {
  runLabel: string;
  manifest: DatasetManifest;
  files: ReadonlyMap<string, Uint8Array>;
  splits: Split[];
  purpose: AccessPurpose;
  ledger: SplitAccessLedger;
  arms: BenchArm[];
  baselineArmId: string;
  repetitions: number;
  warmup: number;
  seed: string;
  chunkRawBytes: number;
  contention: Contention;
  provider: ProviderIdentity;
  host: HostFacts;
  budget: BenchmarkBudget;
  bootstrapIterations?: number;
  /** Monotonic nanosecond clock. Default process.hrtime.bigint. */
  clock?: () => bigint;
  /** Resident set size probe. Default process.memoryUsage.rss. */
  rss?: () => number;
  signal?: AbortSignal;
}

export interface BenchmarkResult {
  trials: TrialRecord[];
  report: BenchReport;
}

const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function invalid(reason: string, message: string, details: Record<string, string | number | boolean | null> = {}): never {
  throw new RiemannContractError("SPEC_INVALID", message, { reason, ...details });
}

function validate(config: BenchmarkConfig): void {
  if (!LABEL.test(config.runLabel)) invalid("run_label", "runLabel must be a short label.");
  if (!Number.isInteger(config.repetitions) || config.repetitions < 1 || config.repetitions > 1000) invalid("repetitions", "repetitions must be 1–1000.");
  if (!Number.isInteger(config.warmup) || config.warmup < 0 || config.warmup > 100) invalid("warmup", "warmup must be 0–100.");
  if (typeof config.seed !== "string" || config.seed.length < 1 || config.seed.length > 200) invalid("seed", "seed must be a 1–200 character string.");
  if (!["idle", "contended"].includes(config.contention)) invalid("contention", "contention must be declared idle or contended.");
  if (config.arms.length < 1 || config.arms.length > 32) invalid("arms", "A run needs 1–32 arms.");
  const ids = config.arms.map((a) => a.descriptor.armId);
  if (new Set(ids).size !== ids.length) invalid("arms", "Arm ids must be unique.");
  if (!ids.includes(config.baselineArmId)) invalid("baseline", "The baseline arm must be one of the arms.");
  for (const a of config.arms) {
    const d = a.descriptor;
    if (d.chunkRawBytes !== config.chunkRawBytes || d.threads !== ARM_THREADS || d.ioBoundary !== IO_BOUNDARY) {
      invalid("unmatched_arm", "Every arm must run with the same chunk size, thread budget and I/O boundary.", { armId: d.armId });
    }
    if (!Array.isArray(d.encodeStages) || d.encodeStages.length < 1 || !Array.isArray(d.decodeStages) || d.decodeStages.length < 1) {
      invalid("arm_stages", "Every arm must declare its encode and decode stages.", { armId: d.armId });
    }
    // A transform is preprocessing: an arm that has one must time it, on both sides, inside its windows.
    if (d.transformId !== null && (!d.encodeStages.includes("transform") || !d.decodeStages.includes("inverse_transform"))) {
      invalid("arm_stages", "A transform arm must declare transform and inverse_transform as timed stages.", { armId: d.armId });
    }
  }
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Every declared stage exactly once, nothing undeclared, each inside [start, end] of its window. */
function stageProblem(declared: readonly string[], stamps: readonly StageStamp[] | undefined, start: bigint, end: bigint): string | null {
  if (!Array.isArray(stamps)) return "no stage stamps were reported";
  const seen = new Set<string>();
  for (const s of stamps) {
    if (!declared.includes(s.stage)) return `undeclared stage ${s.stage}`;
    if (seen.has(s.stage)) return `stage ${s.stage} reported twice`;
    seen.add(s.stage);
    if (typeof s.startNs !== "bigint" || typeof s.endNs !== "bigint" || s.endNs < s.startNs) return `stage ${s.stage} has an invalid interval`;
    if (s.startNs < start || s.endNs > end) return `stage ${s.stage} lies outside the timed window`;
  }
  for (const d of declared) if (!seen.has(d)) return `declared stage ${d} was not timed`;
  return null;
}

interface PlannedCell {
  fileId: string;
  armIndex: number;
  phase: "warmup" | "timed";
  repetition: number;
  blockOrder: number;
}

export async function runBenchmark(config: BenchmarkConfig): Promise<BenchmarkResult> {
  validate(config);
  const clock = config.clock ?? (() => process.hrtime.bigint());
  const rss = config.rss ?? (() => process.memoryUsage.rss());
  const manifestSha = manifestSha256(config.manifest);
  const splits = [...new Set(config.splits)].sort();
  const entries = config.manifest.entries.filter((e) => splits.includes(e.split));
  if (entries.length === 0) invalid("empty_scope", "No manifest entries are in the requested splits.");

  // T01: drift invalidates the run before any trial.
  const offered = new Map<string, Uint8Array>();
  for (const e of entries) { const b = config.files.get(e.fileId); if (b) offered.set(e.fileId, b); }
  assertNoDrift(checkDrift(config.manifest, offered, entries.map((e) => e.fileId)));

  // T03: held-out access goes through the ledger (refusal throws and is recorded).
  config.ledger.request(config.purpose, splits, config.runLabel);

  // Plan.
  const order = new SeededRng("riemann-bench-order/v1", config.seed);
  const cells: PlannedCell[] = [];
  for (const e of entries) {
    const blocks: { phase: "warmup" | "timed"; repetition: number }[] = [];
    for (let r = 0; r < config.warmup; r++) blocks.push({ phase: "warmup", repetition: r });
    for (let r = 0; r < config.repetitions; r++) blocks.push({ phase: "timed", repetition: r });
    for (const b of blocks) {
      const perm = order.shuffle(config.arms.map((_a, i) => i));
      perm.forEach((armIndex, blockOrder) => cells.push({ fileId: e.fileId, armIndex, phase: b.phase, repetition: b.repetition, blockOrder }));
    }
  }

  const entryById = new Map(entries.map((e) => [e.fileId, e]));
  const maxOriginal = BASELINE_PROFILE.maxExpandedBytes;
  const trials: TrialRecord[] = [];
  const runStart = clock();
  let outputSoFar = BigInt(0);
  let stop: { code: string; atTrialIndex: number } | null = null;

  for (let index = 0; index < cells.length; index++) {
    const cell = cells[index];
    const arm = config.arms[cell.armIndex];
    const e = entryById.get(cell.fileId) as (typeof entries)[number];
    const base: TrialRecord = {
      schema: TRIAL_SCHEMA, runLabel: config.runLabel, trialIndex: index,
      fileId: e.fileId, family: e.family, sourceGroup: e.sourceGroup, split: e.split,
      armId: arm.descriptor.armId, phase: cell.phase, repetition: cell.repetition, blockOrder: cell.blockOrder,
      inputBytes: e.byteLength, inputSha256: e.sha256,
      outcome: "cancelled", reason: null,
      outputBytes: null, reportedBytes: null, payloadBytes: null, framingBytes: null,
      encodeNs: null, decodeNs: null, totalNs: null, stages: [],
      restorationVerified: false, independentVerification: "not_run", rssBytesAfter: null,
      timingScope: TIMING_SCOPE, contention: config.contention, provider: config.provider, host: config.host,
    };
    if (!stop) {
      if (config.signal?.aborted) stop = { code: "cancel_requested", atTrialIndex: index };
      else if (config.budget.maxWallNs !== null && clock() - runStart > config.budget.maxWallNs) stop = { code: "budget_wall_clock", atTrialIndex: index };
      else if (config.budget.maxOutputBytes !== null && outputSoFar > config.budget.maxOutputBytes) stop = { code: "budget_output_bytes", atTrialIndex: index };
    }
    if (stop) {
      trials.push({ ...base, reason: { code: stop.code, detail: "The cell was planned and never started." } });
      continue;
    }
    const trial = await runCell(base, arm, config.files.get(e.fileId) as Uint8Array, e.sha256, clock, maxOriginal, config.budget.trialTimeoutNs);
    let rssNow: number | null = null;
    try { rssNow = rss(); } catch { rssNow = null; }
    trial.rssBytesAfter = rssNow === null || !Number.isSafeInteger(rssNow) || rssNow < 0 ? null : toCount(rssNow);
    if (trial.outputBytes !== null) outputSoFar += BigInt(trial.outputBytes);
    trials.push(trial);
  }

  const recipe = defaultRecipe(config.baselineArmId, config.seed, config.bootstrapIterations ?? 2000);
  const limitations: string[] = [
    "Warm in-process measurements only; cold-cache behaviour is not controlled or measured.",
    "CPU frequency, power and thermal state are not recorded by this instrument.",
    "rssBytesAfter is the process RSS after each trial, not a per-trial peak.",
    `Contention was declared ${config.contention} by the caller; idle and contended runs must not be pooled.`,
  ];
  if (config.repetitions < 10 || config.warmup < 3) limitations.push("Below the exploratory protocol minimum of 3 warmups and 10 timed repetitions (03 §6.4 item 5).");
  const perFamily = new Map<string, number>();
  for (const e of entries) perFamily.set(e.family, (perFamily.get(e.family) ?? 0) + 1);
  if ([...perFamily.values()].some((n) => n < 30)) limitations.push("Fewer than 30 independent assets in at least one family: exploratory only (03 §6.4 item 8).");
  if (stop) limitations.push(`Run truncated (${stop.code}) at trial ${stop.atTrialIndex}; later cells are recorded as cancelled and every affected arm is incomplete.`);

  const report = buildReport({
    runLabel: config.runLabel,
    dataset: {
      datasetId: config.manifest.datasetId, manifestSha256: manifestSha, driftCheck: "passed", splits,
      purpose: config.purpose, heldOut: config.ledger.summary(), accessEvents: config.ledger.events(),
    },
    plan: {
      fileIds: entries.map((e) => e.fileId), armIds: config.arms.map((a) => a.descriptor.armId).sort(),
      arms: config.arms.map((a) => ({ ...a.descriptor, encodeStages: [...a.descriptor.encodeStages], decodeStages: [...a.descriptor.decodeStages] }))
        .sort((x, y) => (x.armId < y.armId ? -1 : x.armId > y.armId ? 1 : 0)),
      repetitions: config.repetitions, warmup: config.warmup, plannedTrials: cells.length, seed: config.seed,
      orderPolicy: ORDER_POLICY, warmupPolicy: WARMUP_POLICY, chunkRawBytes: config.chunkRawBytes, threads: ARM_THREADS, ioBoundary: IO_BOUNDARY,
    },
    budget: {
      maxWallNs: config.budget.maxWallNs === null ? null : toCount(config.budget.maxWallNs),
      maxOutputBytes: config.budget.maxOutputBytes === null ? null : toCount(config.budget.maxOutputBytes),
      trialTimeoutNs: config.budget.trialTimeoutNs === null ? null : toCount(config.budget.trialTimeoutNs),
    },
    truncated: stop !== null,
    truncation: stop,
    provider: config.provider, host: config.host, contention: config.contention, timingScope: TIMING_SCOPE,
    trials, recipe, limitations,
  });
  return { trials, report };
}

async function runCell(
  base: TrialRecord, arm: BenchArm, source: Uint8Array, expectedSha: string, clock: () => bigint,
  maxOriginal: bigint, trialTimeoutNs: bigint | null,
): Promise<TrialRecord> {
  const t: TrialRecord = { ...base, outcome: "failed" };
  const fail = (code: string, detail: string): TrialRecord => { t.outcome = "failed"; t.reason = { code, detail } as TrialReason; return t; };
  const d = arm.descriptor;
  const ctx = { now: clock };
  const stages: TrialStage[] = [];
  const pushStages = (side: "encode" | "decode", stamps: readonly StageStamp[]) => {
    for (const s of stamps) stages.push({ side, stage: s.stage, durationNs: toCount(s.endNs - s.startNs) });
    t.stages = stages;
  };

  const input = source.slice();
  let enc;
  const e0 = clock();
  try {
    enc = await arm.encode(input, ctx);
  } catch (error) {
    const eErr = clock();
    t.encodeNs = eErr >= e0 ? toCount(eErr - e0) : null;
    return fail("encode_error", error instanceof RiemannContractError ? `${error.code}: ${error.message}` : "The arm's encode threw.");
  }
  const e1 = clock();
  if (e1 < e0) return fail("clock_nonmonotonic", "The clock went backwards across the encode window.");
  t.encodeNs = toCount(e1 - e0);
  if (!enc || !(enc.artifact instanceof Uint8Array)) return fail("encode_error", "The arm returned no artifact.");
  t.outputBytes = toCount(enc.artifact.length);
  t.reportedBytes = Number.isSafeInteger(enc.reportedBytes) && enc.reportedBytes >= 0 ? toCount(enc.reportedBytes) : null;
  if (enc.reportedBytes !== enc.artifact.length) {
    return fail("size_invariant", `The arm reported ${String(enc.reportedBytes)} bytes for a ${enc.artifact.length}-byte artifact (overhead missing from its claim).`);
  }
  const encStageProblem = stageProblem(d.encodeStages, enc.stages, e0, e1);
  if (Array.isArray(enc.stages) && !encStageProblem) pushStages("encode", enc.stages);
  if (encStageProblem) return fail("timing_boundary", `Encode: ${encStageProblem}.`);
  if (sha256Hex(input) !== expectedSha) return fail("input_mutated", "The arm modified the input buffer it was given.");

  let dec;
  const artifact = enc.artifact.slice();
  const d0 = clock();
  try {
    dec = await arm.decode(enc.artifact, ctx);
  } catch (error) {
    return fail("decode_error", error instanceof RiemannContractError ? `${error.code}: ${error.message}` : "The arm's decode threw.");
  }
  const d1 = clock();
  if (d1 < d0) return fail("clock_nonmonotonic", "The clock went backwards across the decode window.");
  t.decodeNs = toCount(d1 - d0);
  t.totalNs = toCount(e1 - e0 + (d1 - d0));
  const decStageProblem = stageProblem(d.decodeStages, dec?.stages, d0, d1);
  if (decStageProblem) return fail("timing_boundary", `Decode: ${decStageProblem}.`);
  pushStages("decode", dec.stages);
  if (!(dec.restored instanceof Uint8Array) || dec.restored.length !== source.length || sha256Hex(dec.restored) !== expectedSha) {
    return fail("restoration_mismatch", "The arm's decode did not reproduce the original bytes (SHA-256 mismatch).");
  }
  t.restorationVerified = true;

  try {
    const v = await verifyArtifact(d.artifactFormat, artifact, maxOriginal);
    if (sha256Hex(v.restored) !== expectedSha) throw new ArtifactCheckError("independent_restore", "Trusted restoration differs from the original.");
    if (v.artifactBytes !== artifact.length) throw new ArtifactCheckError("artifact_length", "Trusted ledger length differs.");
    t.payloadBytes = toCount(v.payloadBytes);
    t.framingBytes = toCount(v.framingBytes);
    t.independentVerification = "passed";
  } catch (error) {
    t.independentVerification = "failed";
    const why = error instanceof ArtifactCheckError ? error.reason : error instanceof RiemannContractError ? String(error.details.reason ?? error.code) : "verifier_error";
    return fail("independent_verification", `The trusted decoder refused the artifact (${why}).`);
  }

  // P16-T05: an arm that implements another arm's exact bytes (e.g. with a native kernel) is checked against that
  // reference here, outside both timed windows; any difference fails the trial.
  if (typeof arm.conformance === "function") {
    let problem: string | null;
    try { problem = await arm.conformance(source.slice(), artifact); } catch { problem = "The arm's reference conformance check threw."; }
    if (problem !== null) return fail("reference_conformance", String(problem).slice(0, 300));
  }

  if (trialTimeoutNs !== null && e1 - e0 + (d1 - d0) > trialTimeoutNs) {
    t.outcome = "timeout";
    t.reason = { code: "trial_time_limit", detail: "encodeNs + decodeNs exceeded the declared per-trial limit." };
    return t;
  }
  t.outcome = "ok";
  t.reason = null;
  return t;
}
