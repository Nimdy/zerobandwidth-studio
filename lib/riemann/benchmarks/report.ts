/**
 * P03-T07 — comparable reports: raw trials + derived metrics + the exact recompute recipe.
 *
 * `recomputeReport(trials, recipe)` is the ONLY function that derives headline numbers; buildReport calls it and
 * verifyReport calls it again on the embedded trials and compares canonical bytes. A report therefore cannot carry a
 * number its own trials do not produce, cannot drop a planned file or cell (count and coverage equality are asserted
 * when building and when verifying), and cannot shrink artifact sizes (every size is the runner-measured complete
 * artifact length, re-proven against payload + framing per trial).
 *
 * Aggregation rule (no favourable subset): an arm is COMPLETE only if every one of its trials — warmup and timed — is
 * "ok". An incomplete arm gets no totals, no timing aggregate, no paired comparison and no rank; its outcome counts
 * and reason codes are reported instead.
 */
import { createHash } from "node:crypto";

import type { Count, Sha256 } from "../contracts.ts";
import { manifestSha256, type DatasetManifest } from "../datasets/manifest.ts";
import type { AccessPurpose, HeldOutSummary, Split, SplitAccessEvent } from "../datasets/splits.ts";
import { canonicalizeJcs, type JcsValue } from "../jcs.ts";
import type { ArmDescriptor } from "./arms.ts";
import type { Contention, HostFacts, ProviderIdentity } from "./provenance.ts";
import { median, nearestRank, pairedBootstrap, round6, DECIMALS } from "./stats.ts";
import { TRIAL_OUTCOMES, trialKey, trialsNdjson, trialsSha256, type TrialOutcome, type TrialRecord } from "./trial.ts";

export const REPORT_SCHEMA = "riemann-bench-report/v1" as const;
export const RECIPE_SCHEMA = "riemann-bench-recipe/v1" as const;

export interface ReportRecipe {
  schema: typeof RECIPE_SCHEMA;
  baselineArmId: string;
  bootstrapIterations: number;
  bootstrapSeed: string;
  confidence: number;
  decimals: number;
  rules: string[];
}

export const RECIPE_RULES: readonly string[] = [
  "Inputs: only the trial records embedded in the report (equal to trials.ndjson by SHA-256).",
  "An arm is complete iff every one of its trials (warmup and timed) has outcome ok; incomplete arms get no aggregates, no paired comparison and no rank.",
  "Aggregates use timed trials only; warmup trials are executed, recorded and counted but excluded from timing by the declared warmup policy.",
  "Per file and arm: outputBytes = the maximum outputBytes over its timed trials (sizeConstant reports whether all were equal); encode/decode/total ns = median over its timed trials.",
  "median: middle value, mean of the two middle values for an even count. p95: nearest rank ceil(0.95 n), no interpolation; tailReliable = n >= 100.",
  "sizeFraction = outputBytes / inputBytes, null when inputBytes is 0. bytesSavedSigned = inputBytes - outputBytes (negative means expansion).",
  "Paired ratios per file: candidate / baseline for outputBytes and for median totalNs. Headline = geometric mean over files; interval = seeded paired bootstrap resampling source groups (seed `${bootstrapSeed}/size/${armId}` and `${bootstrapSeed}/time/${armId}`), nearest-rank percentiles at (1-confidence)/2 and 1-(1-confidence)/2.",
  "Ranking: complete arms by total outputBytes ascending, then armId. This is a size ordering on this dataset revision, not a performance claim.",
  "All non-integer numbers are rounded to `decimals` places, half away from zero.",
];

export function defaultRecipe(baselineArmId: string, bootstrapSeed: string, bootstrapIterations = 2000): ReportRecipe {
  return { schema: RECIPE_SCHEMA, baselineArmId, bootstrapIterations, bootstrapSeed, confidence: 0.95, decimals: DECIMALS, rules: [...RECIPE_RULES] };
}

type OutcomeCounts = Record<TrialOutcome, number>;

function countOutcomes(trials: readonly TrialRecord[]): OutcomeCounts {
  const c = { ok: 0, failed: 0, timeout: 0, cancelled: 0 } as OutcomeCounts;
  for (const t of trials) c[t.outcome]++;
  return c;
}

const big = (s: Count | null): bigint => BigInt(s as string);
const num = (s: Count | null): number => Number(s as string);
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function timingSummary(values: number[]) {
  return { median: round6(median(values)), p95: round6(nearestRank(values, 0.95)) };
}

export interface ArmDerived {
  armId: string;
  outcomes: { timed: OutcomeCounts; warmup: OutcomeCounts };
  complete: boolean;
  incompleteReasons: string[];
  totals: { inputBytes: Count; outputBytes: Count; payloadBytes: Count; framingBytes: Count; bytesSavedSigned: string; sizeFraction: number | null } | null;
  perFile: {
    fileId: string; family: string; sourceGroup: string; inputBytes: Count; outputBytes: Count; framingBytes: Count;
    sizeConstant: boolean; sizeFraction: number | null; encodeNsMedian: number; decodeNsMedian: number; totalNsMedian: number;
  }[] | null;
  perFamily: { family: string; files: number; inputBytes: Count; outputBytes: Count; framingBytes: Count; sizeFraction: number | null }[] | null;
  timing: { samples: number; tailReliable: boolean; encodeNs: { median: number; p95: number }; decodeNs: { median: number; p95: number }; totalNs: { median: number; p95: number } } | null;
}

export interface PairedDerived {
  armId: string;
  baselineArmId: string;
  status: "computed" | "not_computed";
  reason: string | null;
  files: number;
  size: { estimate: number; low: number; high: number; groups: number } | null;
  time: { estimate: number; low: number; high: number; groups: number } | null;
  timeReason: string | null;
  perFile: { fileId: string; sizeRatio: number; timeRatio: number | null }[] | null;
}

export interface DerivedMetrics {
  trialCount: number;
  outcomes: OutcomeCounts;
  phases: { warmup: number; timed: number };
  fileIds: string[];
  arms: ArmDerived[];
  paired: PairedDerived[];
  ranking: { bySize: string[]; notRanked: { armId: string; reasons: string[] }[] };
}

/** Reproduces every derived number from trial records alone. Pure and deterministic. */
export function recomputeReport(trials: readonly TrialRecord[], recipe: ReportRecipe): DerivedMetrics {
  const fileIds = [...new Set(trials.map((t) => t.fileId))].sort(cmp);
  const armIds = [...new Set(trials.map((t) => t.armId))].sort(cmp);
  const fileMeta = new Map<string, { family: string; sourceGroup: string; inputBytes: Count }>();
  for (const t of trials) if (!fileMeta.has(t.fileId)) fileMeta.set(t.fileId, { family: t.family, sourceGroup: t.sourceGroup, inputBytes: t.inputBytes });

  const arms: ArmDerived[] = armIds.map((armId) => {
    const all = trials.filter((t) => t.armId === armId);
    const timed = all.filter((t) => t.phase === "timed");
    const warm = all.filter((t) => t.phase === "warmup");
    const notOk = all.filter((t) => t.outcome !== "ok");
    const incompleteReasons = [...new Set(notOk.map((t) => `${t.outcome}:${t.reason?.code ?? "unknown"}`))].sort(cmp);
    const complete = notOk.length === 0 && timed.length > 0;
    const base: ArmDerived = {
      armId, outcomes: { timed: countOutcomes(timed), warmup: countOutcomes(warm) }, complete, incompleteReasons,
      totals: null, perFile: null, perFamily: null, timing: null,
    };
    if (!complete) return base;
    const perFile = fileIds.map((fileId) => {
      const ts = timed.filter((t) => t.fileId === fileId);
      const meta = fileMeta.get(fileId) as { family: string; sourceGroup: string; inputBytes: Count };
      if (ts.length === 0) {
        return {
          fileId, family: meta.family, sourceGroup: meta.sourceGroup, inputBytes: meta.inputBytes, outputBytes: "0", framingBytes: "0",
          sizeConstant: false, sizeFraction: null, encodeNsMedian: 0, decodeNsMedian: 0, totalNsMedian: 0, missing: true,
        };
      }
      let maxT = ts[0];
      for (const t of ts) if (big(t.outputBytes) > big(maxT.outputBytes)) maxT = t;
      const sizes = new Set(ts.map((t) => t.outputBytes));
      const input = big(meta.inputBytes);
      return {
        fileId, family: meta.family, sourceGroup: meta.sourceGroup, inputBytes: meta.inputBytes,
        outputBytes: maxT.outputBytes as Count, framingBytes: maxT.framingBytes as Count, sizeConstant: sizes.size === 1,
        sizeFraction: input === BigInt(0) ? null : round6(num(maxT.outputBytes) / Number(input)),
        encodeNsMedian: round6(median(ts.map((t) => num(t.encodeNs)))),
        decodeNsMedian: round6(median(ts.map((t) => num(t.decodeNs)))),
        totalNsMedian: round6(median(ts.map((t) => num(t.totalNs)))),
        missing: false,
      };
    });
    if (perFile.some((f) => f.missing)) {
      return { ...base, complete: false, incompleteReasons: [...incompleteReasons, "missing:timed_trials_for_file"] };
    }
    const sum = (xs: Count[]) => xs.reduce((s, x) => s + BigInt(x), BigInt(0));
    const inTotal = sum(perFile.map((f) => f.inputBytes));
    const outTotal = sum(perFile.map((f) => f.outputBytes));
    const frTotal = sum(perFile.map((f) => f.framingBytes));
    const families = [...new Set(perFile.map((f) => f.family))].sort(cmp).map((family) => {
      const fs = perFile.filter((f) => f.family === family);
      const i = sum(fs.map((f) => f.inputBytes));
      const o = sum(fs.map((f) => f.outputBytes));
      return {
        family, files: fs.length, inputBytes: i.toString(), outputBytes: o.toString(), framingBytes: sum(fs.map((f) => f.framingBytes)).toString(),
        sizeFraction: i === BigInt(0) ? null : round6(Number(o) / Number(i)),
      };
    });
    return {
      ...base,
      totals: {
        inputBytes: inTotal.toString(), outputBytes: outTotal.toString(), payloadBytes: (outTotal - frTotal).toString(),
        framingBytes: frTotal.toString(), bytesSavedSigned: (inTotal - outTotal).toString(),
        sizeFraction: inTotal === BigInt(0) ? null : round6(Number(outTotal) / Number(inTotal)),
      },
      perFile: perFile.map(({ missing: _m, ...f }) => f),
      perFamily: families,
      timing: {
        samples: timed.length,
        tailReliable: timed.length >= 100,
        encodeNs: timingSummary(timed.map((t) => num(t.encodeNs))),
        decodeNs: timingSummary(timed.map((t) => num(t.decodeNs))),
        totalNs: timingSummary(timed.map((t) => num(t.totalNs))),
      },
    };
  });

  const baseline = arms.find((a) => a.armId === recipe.baselineArmId) ?? null;
  const paired: PairedDerived[] = arms.filter((a) => a.armId !== recipe.baselineArmId).map((a) => {
    const shell: PairedDerived = {
      armId: a.armId, baselineArmId: recipe.baselineArmId, status: "not_computed", reason: null, files: 0,
      size: null, time: null, timeReason: null, perFile: null,
    };
    if (!baseline) return { ...shell, reason: "baseline_absent" };
    if (!baseline.complete || !baseline.perFile) return { ...shell, reason: "baseline_incomplete" };
    if (!a.complete || !a.perFile) return { ...shell, reason: "arm_incomplete" };
    const bFiles = new Map(baseline.perFile.map((f) => [f.fileId, f]));
    const rows = a.perFile.map((f) => {
      const b = bFiles.get(f.fileId);
      if (!b) throw new Error("paired file missing from baseline");
      const sizeRatio = Number(f.outputBytes) / Number(b.outputBytes);
      const timeRatio = f.totalNsMedian > 0 && b.totalNsMedian > 0 ? f.totalNsMedian / b.totalNsMedian : null;
      return { fileId: f.fileId, group: f.sourceGroup, sizeRatio, timeRatio };
    });
    const sizeCi = pairedBootstrap(rows.map((r) => ({ group: r.group, ratio: r.sizeRatio })), `${recipe.bootstrapSeed}/size/${a.armId}`, recipe.bootstrapIterations, recipe.confidence);
    const timeOk = rows.every((r) => r.timeRatio !== null);
    const timeCi = timeOk
      ? pairedBootstrap(rows.map((r) => ({ group: r.group, ratio: r.timeRatio as number })), `${recipe.bootstrapSeed}/time/${a.armId}`, recipe.bootstrapIterations, recipe.confidence)
      : null;
    return {
      ...shell,
      status: "computed",
      files: rows.length,
      size: { estimate: sizeCi.estimate, low: sizeCi.low, high: sizeCi.high, groups: sizeCi.groups },
      time: timeCi ? { estimate: timeCi.estimate, low: timeCi.low, high: timeCi.high, groups: timeCi.groups } : null,
      timeReason: timeOk ? null : "zero_duration_median",
      perFile: rows.map((r) => ({ fileId: r.fileId, sizeRatio: round6(r.sizeRatio), timeRatio: r.timeRatio === null ? null : round6(r.timeRatio) })),
    };
  });

  const ranked = arms.filter((a) => a.complete && a.totals)
    .sort((x, y) => {
      const d = BigInt((x.totals as { outputBytes: Count }).outputBytes) - BigInt((y.totals as { outputBytes: Count }).outputBytes);
      return d < BigInt(0) ? -1 : d > BigInt(0) ? 1 : cmp(x.armId, y.armId);
    })
    .map((a) => a.armId);
  return {
    trialCount: trials.length,
    outcomes: countOutcomes(trials),
    phases: { warmup: trials.filter((t) => t.phase === "warmup").length, timed: trials.filter((t) => t.phase === "timed").length },
    fileIds,
    arms,
    paired,
    ranking: { bySize: ranked, notRanked: arms.filter((a) => !a.complete).map((a) => ({ armId: a.armId, reasons: a.incompleteReasons })) },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The report

export interface ReportPlan {
  fileIds: string[];
  armIds: string[];
  arms: ArmDescriptor[];
  repetitions: number;
  warmup: number;
  plannedTrials: number;
  seed: string;
  orderPolicy: string;
  warmupPolicy: string;
  chunkRawBytes: number;
  threads: number;
  ioBoundary: string;
}

export interface BenchReport {
  schema: typeof REPORT_SCHEMA;
  runLabel: string;
  dataset: {
    datasetId: string;
    manifestSha256: Sha256;
    driftCheck: "passed";
    splits: Split[];
    purpose: AccessPurpose;
    heldOut: HeldOutSummary;
    accessEvents: SplitAccessEvent[];
  };
  plan: ReportPlan;
  budget: { maxWallNs: Count | null; maxOutputBytes: Count | null; trialTimeoutNs: Count | null };
  truncated: boolean;
  truncation: { code: string; atTrialIndex: number } | null;
  provider: ProviderIdentity;
  host: HostFacts;
  contention: Contention;
  timingScope: string;
  unavailableBaselines: { armId: string; status: "not_run"; reason: string }[];
  trialCount: number;
  trialsSha256: Sha256;
  trials: TrialRecord[];
  recipe: ReportRecipe;
  derived: DerivedMetrics;
  limitations: string[];
  claims: { performance: "none"; promotion: "disabled_until_held_out_qualification"; note: string };
}

/** Baselines 03 §6.2 names that this instrument cannot run yet: recorded as not_run, never as zero or a win. */
export const UNAVAILABLE_BASELINES: readonly { armId: string; status: "not_run"; reason: string }[] = [
  { armId: "lz4-frame", status: "not_run", reason: "unavailable_dependency" },
  { armId: "research:bit_shuffle+zstd/v1", status: "not_run", reason: "not_implemented_in_p03" },
];

export class ReportIntegrityError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = "ReportIntegrityError";
    this.reason = reason;
  }
}

export function plannedKeys(plan: Pick<ReportPlan, "fileIds" | "armIds" | "repetitions" | "warmup">): Set<string> {
  const keys = new Set<string>();
  for (const fileId of plan.fileIds) for (const armId of plan.armIds) {
    for (let r = 0; r < plan.warmup; r++) keys.add(trialKey({ fileId, armId, phase: "warmup", repetition: r }));
    for (let r = 0; r < plan.repetitions; r++) keys.add(trialKey({ fileId, armId, phase: "timed", repetition: r }));
  }
  return keys;
}

function coverageProblems(trials: readonly TrialRecord[], plan: ReportPlan): string[] {
  const problems: string[] = [];
  const expected = plannedKeys(plan);
  if (expected.size !== plan.plannedTrials) problems.push(`plan arithmetic: ${expected.size} cells vs plannedTrials ${plan.plannedTrials}`);
  if (trials.length !== plan.plannedTrials) problems.push(`trial count ${trials.length} != planned ${plan.plannedTrials}`);
  const seen = new Set<string>();
  for (const t of trials) {
    const k = trialKey(t);
    if (!expected.has(k)) problems.push(`unplanned trial ${t.fileId} ${t.armId} ${t.phase}#${t.repetition}`);
    else if (seen.has(k)) problems.push(`duplicate trial ${t.fileId} ${t.armId} ${t.phase}#${t.repetition}`);
    seen.add(k);
  }
  for (const k of expected) if (!seen.has(k)) problems.push(`missing trial ${k.split("\u0000").join(" ")}`);
  const trialFiles = new Set(trials.map((t) => t.fileId));
  for (const f of plan.fileIds) if (!trialFiles.has(f)) problems.push(`planned file ${f} has no trials`);
  return problems;
}

export type BuildReportInput = Omit<BenchReport, "schema" | "trialCount" | "trialsSha256" | "derived" | "unavailableBaselines" | "claims">;

/** Builds the report; throws ReportIntegrityError if the trials do not cover the plan exactly (no dropped files). */
export function buildReport(input: BuildReportInput): BenchReport {
  const problems = coverageProblems(input.trials, input.plan);
  if (problems.length > 0) throw new ReportIntegrityError("plan_coverage", `Report refused: ${problems[0]}`);
  return {
    schema: REPORT_SCHEMA,
    ...input,
    unavailableBaselines: UNAVAILABLE_BASELINES.map((b) => ({ ...b })),
    trialCount: input.trials.length,
    trialsSha256: trialsSha256(input.trials),
    derived: recomputeReport(input.trials, input.recipe),
    claims: {
      performance: "none",
      promotion: "disabled_until_held_out_qualification",
      note: "Instrument output on the stated dataset revision, host and contention state. Not a speedup or size claim; promotion requires the held-out qualification protocol (03 §6.5).",
    },
  };
}

export interface ReportProblem {
  code: string;
  detail: string;
}

function jcsBytes(value: unknown): Uint8Array {
  return canonicalizeJcs(value as JcsValue);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Independently re-checks a report: counts and plan coverage, the trials digest (and optionally the ndjson file's
 * bytes), every ok trial's byte ledger, a full recompute of `derived`, and (optionally) the manifest scope.
 */
export function verifyReport(report: BenchReport, options: { manifest?: DatasetManifest; ndjson?: Uint8Array } = {}): { ok: boolean; problems: ReportProblem[] } {
  const problems: ReportProblem[] = [];
  if (report.schema !== REPORT_SCHEMA) problems.push({ code: "schema", detail: "unknown report schema" });
  if (report.trialCount !== report.trials.length) problems.push({ code: "count_mismatch", detail: `trialCount ${report.trialCount} != ${report.trials.length} embedded trials` });
  for (const p of coverageProblems(report.trials, report.plan)) problems.push({ code: "plan_coverage", detail: p });
  if (trialsSha256(report.trials) !== report.trialsSha256) problems.push({ code: "trials_sha256", detail: "embedded trials do not match trialsSha256" });
  if (options.ndjson) {
    const h = createHash("sha256").update(options.ndjson).digest("hex");
    if (h !== report.trialsSha256) problems.push({ code: "ndjson_sha256", detail: "trials.ndjson does not match trialsSha256" });
    if (!sameBytes(options.ndjson, trialsNdjson(report.trials))) problems.push({ code: "ndjson_content", detail: "trials.ndjson differs from the embedded trials" });
  }
  for (const t of report.trials) {
    if (!(TRIAL_OUTCOMES as readonly string[]).includes(t.outcome)) problems.push({ code: "trial_outcome", detail: `trial ${t.trialIndex} has an unknown outcome` });
    if (t.outcome !== "ok") continue;
    const ledgerOk = t.outputBytes !== null && t.payloadBytes !== null && t.framingBytes !== null
      && big(t.outputBytes) === big(t.payloadBytes) + big(t.framingBytes) && t.reportedBytes === t.outputBytes;
    if (!ledgerOk) problems.push({ code: "byte_ledger", detail: `trial ${t.trialIndex} sizes do not add up to the complete artifact` });
    if (!t.restorationVerified || t.independentVerification !== "passed") problems.push({ code: "restoration", detail: `trial ${t.trialIndex} is ok without verified restoration` });
    if (t.encodeNs === null || t.decodeNs === null || t.totalNs === null || big(t.totalNs) !== big(t.encodeNs) + big(t.decodeNs)) {
      problems.push({ code: "timing_ledger", detail: `trial ${t.trialIndex} totalNs is not encodeNs + decodeNs` });
    }
  }
  let recomputed: DerivedMetrics | null = null;
  try {
    recomputed = recomputeReport(report.trials, report.recipe);
  } catch (error) {
    problems.push({ code: "recompute_failed", detail: error instanceof Error ? error.message : "recompute threw" });
  }
  if (recomputed && !sameBytes(jcsBytes(recomputed), jcsBytes(report.derived))) {
    const diffs: string[] = [];
    for (const key of Object.keys(recomputed) as (keyof DerivedMetrics)[]) {
      if (key === "arms" || key === "paired") {
        const mine = recomputed[key] as { armId: string }[];
        const theirs = (report.derived?.[key] ?? []) as { armId: string }[];
        const ids = [...new Set([...mine.map((a) => a.armId), ...theirs.map((a) => a.armId)])].sort(cmp);
        for (const id of ids) {
          const a = mine.find((x) => x.armId === id);
          const b = theirs.find((x) => x.armId === id);
          if (!a || !b || !sameBytes(jcsBytes(a), jcsBytes(b))) diffs.push(`${key}[${id}]`);
        }
      } else if (!sameBytes(jcsBytes(recomputed[key]), jcsBytes(report.derived?.[key] ?? null))) diffs.push(key);
    }
    problems.push({ code: "recompute_mismatch", detail: `derived differs from a recompute of the embedded trials at: ${diffs.join(", ") || "(structure)"}` });
  }
  if (options.manifest) {
    const sha = manifestSha256(options.manifest);
    if (sha !== report.dataset.manifestSha256) problems.push({ code: "manifest_sha256", detail: "report names a different manifest revision" });
    const inScope = options.manifest.entries.filter((e) => report.dataset.splits.includes(e.split)).map((e) => e.fileId).sort(cmp);
    const planned = [...report.plan.fileIds].sort(cmp);
    if (inScope.length !== planned.length || inScope.some((f, i) => f !== planned[i])) {
      const dropped = inScope.filter((f) => !planned.includes(f));
      problems.push({ code: "manifest_scope", detail: `plan files differ from the manifest's in-scope files${dropped.length ? `; dropped: ${dropped.join(", ")}` : ""}` });
    }
  }
  if (report.claims?.performance !== "none") problems.push({ code: "claims", detail: "an instrument report cannot carry a performance claim" });
  return { ok: problems.length === 0, problems };
}
