/**
 * H-CMP-2 v1 — the frozen arms and decision statistic (P07-T05/T06), fixed BEFORE any H-CMP-2 held-out run.
 *
 * The decision is computed from a benchmark run's trial records by `evaluateHCmp2`, so it is code, not a judgement:
 *   A_f = complete artifact bytes of CANDIDATE_ARM on file f, Z_f = those of BASELINE_ARM (zstd/v1@3), both from the
 *         run's timed, verified ("ok") trials; every repetition must report the same size (the codecs are
 *         deterministic), else the evaluation is invalid.
 *   (A) bytes-weighted aggregate:  Σ A_f ≤ 0.95 · Σ Z_f                   (≥ 5% smaller in aggregate)
 *   (B) per-file worst case:       A_f − Z_f ≤ max(⌈Z_f / 100⌉, 64)       for EVERY file (never more than 1% worse)
 *   Near-constant files (32 · Z_f ≤ input bytes, i.e. zstd already removes ≥ 96.875%) are INCLUDED in (A) and (B) and
 *   listed separately; the 64-byte absolute floor in (B) is the declared near-constant handling: it covers the fixed
 *   research framing (envelope, adapter/selector headers) that 1% of a few hundred bytes cannot.
 *   Supported iff (A) and (B) both hold over at least MIN_FILES files of the family in the evaluated split and every
 *   planned trial of the two arms on those files is ok. The report's paired bootstrap is descriptive only.
 */
import type { TrialRecord } from "./trial.ts";

export const H_CMP_2_RULE = Object.freeze({
  hypothesisId: "H-CMP-2",
  version: 1,
  family: "pcm-wav",
  split: "held_out",
  candidateArm: "research:adaptive.v1/pcm+zstd/v1@3",
  baselineArm: "zstd/v1@3",
  aggregateMaxPercent: 95,
  perFileRelativeDivisor: 100,
  perFileAbsoluteAllowanceBytes: 64,
  nearConstantDivisor: 32,
  minFiles: 4,
});

/**
 * The arms an H-CMP-2 experiment may name (its lane admits exactly these): the candidate, the baseline, the strongest
 * production control, and the matched ablations — each selectable candidate alone, the adapter alone, byte planes
 * alone, the lifting layout ablation, the modular map without the predictor, and the raw (format-blind) delta.
 */
export const H_CMP_2_ARMS: readonly string[] = [
  "raw/v1", "zstd/v1@1", "zstd/v1@3", "zstd/v1@9",
  "research:adaptive.v1/pcm+zstd/v1@3",
  "research:byte_shuffle.v1/w2+zstd/v1@3",
  "research:delta_mod.v1/u16le+zstd/v1@3",
  "research:wav.v1/identity+zstd/v1@3",
  "research:wav.v1/none/none/planes+zstd/v1@3",
  "research:wav.v1/none/delta/planes+zstd/v1@3",
  "research:wav.v1/none/lift53x4/planes+zstd/v1@3",
  "research:wav.v1/none/lift53x4/words+zstd/v1@3",
  "research:wav.v1/modmat/none/planes+zstd/v1@3",
  "research:wav.v1/modmat/delta/planes+zstd/v1@3",
];

export interface HCmp2File {
  fileId: string;
  inputBytes: number;
  baselineBytes: number;
  candidateBytes: number;
  excessBytes: number;
  allowanceBytes: number;
  ratio: number;
  nearConstant: boolean;
  withinWorstCase: boolean;
}

export interface HCmp2Evaluation {
  hypothesisId: "H-CMP-2";
  version: 1;
  split: string;
  family: string;
  /** "held_out" evaluations decide; any other split is development evidence only. */
  decides: boolean;
  verdict: "supported" | "not_supported" | "invalid";
  reasons: string[];
  files: HCmp2File[];
  aggregate: { baselineBytes: number; candidateBytes: number; ratio: number | null; holds: boolean };
  worstCase: { holds: boolean; worstFileId: string | null; worstExcessBytes: number | null };
  nearConstantFileIds: string[];
}

function sizeOf(trials: readonly TrialRecord[], fileId: string, armId: string): { bytes: number | null; problem: string | null } {
  const mine = trials.filter((t) => t.fileId === fileId && t.armId === armId && t.phase === "timed");
  if (mine.length === 0) return { bytes: null, problem: `${armId} has no timed trial on ${fileId}` };
  const bad = mine.find((t) => t.outcome !== "ok" || t.outputBytes === null || !t.restorationVerified || t.independentVerification !== "passed");
  if (bad) return { bytes: null, problem: `${armId} has a trial on ${fileId} that is not a verified ok (${bad.outcome})` };
  const sizes = new Set(mine.map((t) => t.outputBytes));
  if (sizes.size !== 1) return { bytes: null, problem: `${armId} reported different sizes across repetitions on ${fileId}` };
  return { bytes: Number(mine[0].outputBytes), problem: null };
}

/** Applies the frozen H-CMP-2 v1 rule to a run's trials for one split (default: the rule's held_out). */
export function evaluateHCmp2(trials: readonly TrialRecord[], split: string = H_CMP_2_RULE.split): HCmp2Evaluation {
  const r = H_CMP_2_RULE;
  const reasons: string[] = [];
  const fileIds = [...new Set(trials.filter((t) => t.family === r.family && t.split === split).map((t) => t.fileId))].sort();
  const files: HCmp2File[] = [];
  for (const fileId of fileIds) {
    const base = sizeOf(trials, fileId, r.baselineArm);
    const cand = sizeOf(trials, fileId, r.candidateArm);
    if (base.problem) reasons.push(base.problem);
    if (cand.problem) reasons.push(cand.problem);
    if (base.bytes === null || cand.bytes === null) continue;
    const inputBytes = Number((trials.find((t) => t.fileId === fileId) as TrialRecord).inputBytes);
    const excess = cand.bytes - base.bytes;
    const allowance = Math.max(Math.ceil(base.bytes / r.perFileRelativeDivisor), r.perFileAbsoluteAllowanceBytes);
    files.push({
      fileId, inputBytes, baselineBytes: base.bytes, candidateBytes: cand.bytes, excessBytes: excess, allowanceBytes: allowance,
      ratio: base.bytes > 0 ? cand.bytes / base.bytes : Infinity,
      nearConstant: r.nearConstantDivisor * base.bytes <= inputBytes,
      withinWorstCase: excess <= allowance,
    });
  }
  if (fileIds.length < r.minFiles) reasons.push(`${fileIds.length} ${r.family} files in ${split}; the rule needs at least ${r.minFiles}`);
  const sumBase = files.reduce((s, f) => s + f.baselineBytes, 0);
  const sumCand = files.reduce((s, f) => s + f.candidateBytes, 0);
  const aggregateHolds = files.length > 0 && 100 * sumCand <= r.aggregateMaxPercent * sumBase;
  const worst = files.reduce<HCmp2File | null>((w, f) => (w === null || f.excessBytes - f.allowanceBytes > w.excessBytes - w.allowanceBytes ? f : w), null);
  const worstHolds = files.length > 0 && files.every((f) => f.withinWorstCase);
  const invalid = reasons.length > 0;
  return {
    hypothesisId: "H-CMP-2", version: 1, split, family: r.family, decides: split === r.split,
    verdict: invalid ? "invalid" : aggregateHolds && worstHolds ? "supported" : "not_supported",
    reasons,
    files,
    aggregate: { baselineBytes: sumBase, candidateBytes: sumCand, ratio: sumBase > 0 ? sumCand / sumBase : null, holds: aggregateHolds },
    worstCase: { holds: worstHolds, worstFileId: worst ? worst.fileId : null, worstExcessBytes: worst ? worst.excessBytes : null },
    nearConstantFileIds: files.filter((f) => f.nearConstant).map((f) => f.fileId),
  };
}
