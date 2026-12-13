/**
 * H-CMP-3 v1 — the frozen arms and decision statistic of P16-T05 (fresh held-out performance trials), fixed BEFORE the
 * run (docs/riemann/research/P16-T05-preregistration-2026-12-01.md). Pure, browser-safe, no I/O.
 *
 * Two claims, each decided by code from a benchmark run's trial records:
 *
 *  SIZE (S): H-CMP-2 v1's rule, unchanged and applied by the same function (evaluateHCmp2), to the adaptive-pcm/v1
 *   arm (`research:adaptive.v1/pcm+zstd/v1@3`, TypeScript reference) against zstd/v1@3 on fresh held-out files:
 *     (S-A) Σ A_f ≤ 0.95 · Σ Z_f      (S-B) A_f − Z_f ≤ max(⌈Z_f/100⌉, 64) on every file.
 *
 *  LATENCY (L): the native sample kernel (`native:zbr_samples/abi1`) inside the same arm, whose every artifact must be
 *   byte-identical to the TypeScript reference's (the runner's conformance check fails any trial that differs):
 *     n_f, t_f = median encodeNs over the frozen timed repetitions of the kernel arm and the reference arm on file f;
 *     (L-A) R = Σ n_f / Σ t_f ≤ 0.50, decided on its 95% two-level bootstrap interval (files resampled, then each
 *           arm's repetitions resampled within each drawn file): supported when the interval's upper bound ≤ 0.50,
 *           not supported when its lower bound > 0.50, inconclusive when it straddles 0.50;
 *     (L-B) n_f < t_f on every file (a point condition on the medians; a failure is not_supported).
 *   Conformance (C): every planned timed trial of the kernel arm is a verified "ok" and reports the reference arm's
 *   size on that file. A conformance failure makes (L) not_supported; any other missing or failed trial makes it
 *   invalid.
 *
 *  Overall: invalid if either claim is invalid; else not_supported if either is not_supported; else inconclusive if
 *  either is inconclusive; else supported. Everything else the report carries (decode times, overhead over zstd,
 *  zstd levels, RSS) is descriptive and decides nothing.
 */
import { SeededRng } from "../datasets/prng.ts";
import { evaluateHCmp2, type HCmp2File } from "./h-cmp-2.ts";
import { H_CMP_3_RULE } from "./h-cmp-3-rule.ts";
import { median, nearestRank, round6 } from "./stats.ts";
import type { TrialRecord } from "./trial.ts";

// The frozen constants and arm set live in a browser-safe module (the Lab UI shows them); re-exported unchanged.
export { H_CMP_3_ARMS, H_CMP_3_KERNEL_ID, H_CMP_3_RULE } from "./h-cmp-3-rule.ts";

export type HCmp3Verdict = "supported" | "not_supported" | "inconclusive" | "invalid";

export interface HCmp3LatencyFile {
  fileId: string;
  kernelEncodeMedianNs: number;
  referenceEncodeMedianNs: number;
  baselineEncodeMedianNs: number;
  kernelDecodeMedianNs: number;
  referenceDecodeMedianNs: number;
  baselineDecodeMedianNs: number;
  /** n_f / t_f */
  ratio: number;
  kernelFaster: boolean;
}

export interface HCmp3Evaluation {
  hypothesisId: "H-CMP-3";
  version: 1;
  split: string;
  decides: boolean;
  verdict: HCmp3Verdict;
  size: {
    verdict: "supported" | "not_supported" | "invalid";
    reasons: string[];
    files: HCmp2File[];
    aggregate: { baselineBytes: number; candidateBytes: number; ratio: number | null; holds: boolean };
    worstCase: { holds: boolean; worstFileId: string | null; worstExcessBytes: number | null };
    nearConstantFileIds: string[];
  };
  conformance: { verdict: "passed" | "failed" | "incomplete"; reasons: string[]; kernelTrialsOk: number; kernelTrialsPlanned: number };
  latency: {
    verdict: HCmp3Verdict;
    reasons: string[];
    files: HCmp3LatencyFile[];
    aggregate: { kernelEncodeNs: number; referenceEncodeNs: number; ratio: number | null; low: number | null; high: number | null; threshold: number };
    everyFileFaster: boolean;
    /** Descriptive: the kernel's effect on the encode overhead above zstd/v1@3 (Σ medians). */
    overhead: { referenceOverZstdNs: number; kernelOverZstdNs: number; remainingShare: number | null };
  };
}

function timedOf(trials: readonly TrialRecord[], fileId: string, armId: string): TrialRecord[] {
  return trials.filter((t) => t.fileId === fileId && t.armId === armId && t.phase === "timed");
}

function okTimes(rows: readonly TrialRecord[], key: "encodeNs" | "decodeNs"): number[] | null {
  if (rows.some((t) => t.outcome !== "ok" || t[key] === null)) return null;
  return rows.map((t) => Number(t[key]));
}

/** Applies the frozen H-CMP-3 v1 rule to a run's trials for one split (default: held_out). */
export function evaluateHCmp3(trials: readonly TrialRecord[], split: string = H_CMP_3_RULE.split): HCmp3Evaluation {
  const r = H_CMP_3_RULE;
  // (S): H-CMP-2 v1's frozen rule, unchanged; its candidate and baseline arms are H-CMP-3's.
  const s = evaluateHCmp2(trials, split);
  const fileIds = [...new Set(trials.filter((t) => t.family === r.family && t.split === split).map((t) => t.fileId))].sort();

  // (C) conformance of the kernel arm.
  const cReasons: string[] = [];
  let kernelOk = 0;
  let kernelPlanned = 0;
  let conformanceFailed = false;
  for (const fileId of fileIds) {
    const kernel = timedOf(trials, fileId, r.kernelArm);
    const reference = timedOf(trials, fileId, r.candidateArm).filter((t) => t.outcome === "ok");
    kernelPlanned += kernel.length;
    if (kernel.length !== r.repetitions) cReasons.push(`${r.kernelArm} has ${kernel.length} timed trials on ${fileId}; the rule needs ${r.repetitions}`);
    for (const t of kernel) {
      if (t.outcome === "ok" && t.restorationVerified && t.independentVerification === "passed") kernelOk++;
      else {
        if (t.reason?.code === "reference_conformance") conformanceFailed = true;
        cReasons.push(`${r.kernelArm} trial ${t.trialIndex} on ${fileId} is ${t.outcome}${t.reason ? ` (${t.reason.code})` : ""}`);
      }
    }
    const refSizes = new Set(reference.map((t) => t.outputBytes));
    const kerSizes = new Set(kernel.filter((t) => t.outcome === "ok").map((t) => t.outputBytes));
    if (refSizes.size === 1 && kerSizes.size >= 1 && (kerSizes.size !== 1 || [...kerSizes][0] !== [...refSizes][0])) {
      conformanceFailed = true;
      cReasons.push(`${r.kernelArm} sizes on ${fileId} differ from the reference arm's`);
    }
  }
  const conformance = {
    verdict: (conformanceFailed ? "failed" : cReasons.length > 0 || fileIds.length === 0 ? "incomplete" : "passed") as "passed" | "failed" | "incomplete",
    reasons: cReasons, kernelTrialsOk: kernelOk, kernelTrialsPlanned: kernelPlanned,
  };

  // (L) latency, from per-file medians of verified timed trials.
  const lReasons: string[] = [];
  const files: HCmp3LatencyFile[] = [];
  const samples: { n: number[]; t: number[] }[] = [];
  for (const fileId of fileIds) {
    const k = timedOf(trials, fileId, r.kernelArm);
    const t = timedOf(trials, fileId, r.candidateArm);
    const z = timedOf(trials, fileId, r.baselineArm);
    const kn = okTimes(k, "encodeNs"); const tn = okTimes(t, "encodeNs"); const zn = okTimes(z, "encodeNs");
    const kd = okTimes(k, "decodeNs"); const td = okTimes(t, "decodeNs"); const zd = okTimes(z, "decodeNs");
    for (const [armId, rows] of [[r.kernelArm, k], [r.candidateArm, t], [r.baselineArm, z]] as const) {
      if (rows.length !== r.repetitions) lReasons.push(`${armId} has ${rows.length} timed trials on ${fileId}; the rule needs ${r.repetitions}`);
    }
    if (!kn || !tn || !zn || !kd || !td || !zd) { lReasons.push(`a latency arm has a timed trial on ${fileId} that is not ok`); continue; }
    if (kn.length === 0 || tn.length === 0 || zn.length === 0) continue;
    const n = median(kn); const tt = median(tn);
    files.push({
      fileId, kernelEncodeMedianNs: n, referenceEncodeMedianNs: tt, baselineEncodeMedianNs: median(zn),
      kernelDecodeMedianNs: median(kd), referenceDecodeMedianNs: median(td), baselineDecodeMedianNs: median(zd),
      ratio: round6(n / tt), kernelFaster: n < tt,
    });
    samples.push({ n: kn, t: tn });
  }
  if (fileIds.length < r.minFiles) lReasons.push(`${fileIds.length} ${r.family} files in ${split}; the rule needs at least ${r.minFiles}`);
  const sumN = files.reduce((a, f) => a + f.kernelEncodeMedianNs, 0);
  const sumT = files.reduce((a, f) => a + f.referenceEncodeMedianNs, 0);
  const sumZ = files.reduce((a, f) => a + f.baselineEncodeMedianNs, 0);
  const threshold = r.latencyAggregateMaxPercent / 100;
  let low: number | null = null;
  let high: number | null = null;
  if (samples.length > 0 && sumT > 0) {
    const rng = new SeededRng("riemann-h-cmp-3/v1", r.bootstrapSeed);
    const stats: number[] = [];
    const draw = (xs: readonly number[]) => { const out = new Array<number>(xs.length); for (let i = 0; i < xs.length; i++) out[i] = xs[rng.nextInt(xs.length)]; return out; };
    for (let b = 0; b < r.bootstrapIterations; b++) {
      let a = 0; let c = 0;
      for (let i = 0; i < samples.length; i++) {
        const pick = samples[rng.nextInt(samples.length)];
        a += median(draw(pick.n)); c += median(draw(pick.t));
      }
      stats.push(a / c);
    }
    const alpha = (1 - r.confidence) / 2;
    low = round6(nearestRank(stats, alpha));
    high = round6(nearestRank(stats, 1 - alpha));
  }
  const everyFileFaster = files.length > 0 && files.every((f) => f.kernelFaster);
  let latencyVerdict: HCmp3Verdict;
  if (conformance.verdict === "failed") latencyVerdict = "not_supported";
  else if (conformance.verdict !== "passed" || lReasons.length > 0 || low === null || high === null) latencyVerdict = "invalid";
  else if (!everyFileFaster || low > threshold) latencyVerdict = "not_supported";
  else if (high <= threshold) latencyVerdict = "supported";
  else latencyVerdict = "inconclusive";

  const verdicts = [s.verdict as HCmp3Verdict, latencyVerdict];
  const verdict: HCmp3Verdict = verdicts.includes("invalid") ? "invalid"
    : verdicts.includes("not_supported") ? "not_supported"
      : verdicts.includes("inconclusive") ? "inconclusive" : "supported";
  return {
    hypothesisId: "H-CMP-3", version: 1, split, decides: split === r.split, verdict,
    size: { verdict: s.verdict, reasons: s.reasons, files: s.files, aggregate: s.aggregate, worstCase: s.worstCase, nearConstantFileIds: s.nearConstantFileIds },
    conformance,
    latency: {
      verdict: latencyVerdict,
      reasons: lReasons,
      files,
      aggregate: { kernelEncodeNs: sumN, referenceEncodeNs: sumT, ratio: sumT > 0 ? round6(sumN / sumT) : null, low, high, threshold },
      everyFileFaster,
      overhead: { referenceOverZstdNs: sumT - sumZ, kernelOverZstdNs: sumN - sumZ, remainingShare: sumT - sumZ > 0 ? round6((sumN - sumZ) / (sumT - sumZ)) : null },
    },
  };
}
