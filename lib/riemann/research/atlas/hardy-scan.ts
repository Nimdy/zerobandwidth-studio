/**
 * The atlas's HARDY Z layer: Hardy's Z(t) sampled on an evenly spaced grid of [t0, t1] ⊂ [0, 10^4] with the existing
 * evaluators (zeta/hardy.ts: Euler–Maclaurin below t = 200, Riemann–Siegel C0..C4 at and above), every sign change
 * between adjacent samples refined with the zero search's own routine (zeta/zeros.ts `refine`).
 *
 * Each sample: t, Z(t), err (truncation bound + rounding estimate + the imaginary residue for Euler–Maclaurin — the
 * same per-evaluation estimate the zero search relies on; an ESTIMATE, not interval arithmetic) and the method. At
 * t = 0, θ(0) = 0 on the continuous branch, so Z(0) = ζ(½) from Euler–Maclaurin directly.
 *
 * Brackets are what the SAMPLES show: two zeros closer than the sample spacing produce no sign change and are not
 * bracketed. The scan therefore also states the Riemann–von Mangoldt count N(t1) − N(t0) for comparison; a shortfall
 * is reported, never adjusted.
 */
import { performance } from "node:perf_hooks";

import { zetaEM } from "../zeta/euler-maclaurin.ts";
import { hardyZ, type HardyEval } from "../zeta/hardy.ts";
import { countZerosUpTo, refine, type CountResult } from "../zeta/zeros.ts";
import { gridCoordinate } from "./domain.ts";

export const HARDY_LIMITS = { tMin: 0, tMax: 10000, minSamples: 64, maxSamples: 20000 } as const;

export interface HardySample { index: number; t: number; z: number; err: number; method: HardyEval["method"] }
export interface HardyBracket { index: number; lo: number; hi: number; t: number; separated: boolean }

/** Z(t) with its error estimate; t = 0 handled through ζ(½) (θ(0) = 0). */
export function hardyAt(t: number): HardyEval {
  if (t === 0) {
    const v = zetaEM(0.5, 0);
    return { t: 0, z: v.re, errorEstimate: v.truncationBound + v.roundingEstimate + Math.abs(v.im), method: "euler-maclaurin" };
  }
  return hardyZ(t);
}

export function hardyRequestProblem(t: unknown, samples: unknown): string | null {
  if (!Array.isArray(t) || t.length !== 2 || !t.every((x) => typeof x === "number" && Number.isFinite(x))) return "t";
  const [t0, t1] = t as number[];
  if (!(t0 >= HARDY_LIMITS.tMin && t0 < t1 && t1 <= HARDY_LIMITS.tMax)) return "t_range";
  if (!Number.isInteger(samples) || (samples as number) < HARDY_LIMITS.minSamples || (samples as number) > HARDY_LIMITS.maxSamples) return "samples";
  return null;
}

export interface HardyScanResult {
  samples: HardySample[];
  zeros: HardyBracket[];
  unseparated: number;
  unresolvedSamples: number;
  expected: { N0: CountResult | null; N1: CountResult; count: number; unresolved: boolean } | null;
  stoppedBy: "range_end" | "deadline";
  evaluations: number;
  timing: { sampleMs: number; refineMs: number; countMs: number };
}

function sgn(x: number): number { return x > 0 ? 1 : x < 0 ? -1 : 0; }

export function scanHardy(input: { t0: number; t1: number; samples: number; deadlineMs?: number; onProgress?: (done: number) => void }): HardyScanResult {
  const problem = hardyRequestProblem([input.t0, input.t1], input.samples);
  if (problem) throw new RangeError(`scanHardy: ${problem}`);
  let evaluations = 0;
  const Z = (t: number): HardyEval => { evaluations++; return hardyAt(t); };
  const samples: HardySample[] = [];
  const evals: HardyEval[] = [];
  const zeros: HardyBracket[] = [];
  let stoppedBy: HardyScanResult["stoppedBy"] = "range_end";
  const s0 = performance.now();
  let refineMs = 0;
  for (let i = 0; i < input.samples; i++) {
    if (input.deadlineMs !== undefined && performance.now() > input.deadlineMs) { stoppedBy = "deadline"; break; }
    const t = gridCoordinate(input.t0, input.t1, input.samples, i);
    const v = Z(t);
    if (!Number.isFinite(v.z) || !Number.isFinite(v.errorEstimate)) throw new RangeError(`Z(t) is not finite at t=${t}`);
    samples.push({ index: i, t, z: v.z, err: v.errorEstimate, method: v.method });
    evals.push(v);
    if (i > 0) {
      const a = evals[i - 1];
      if (sgn(a.z) !== 0 && sgn(v.z) !== 0 && sgn(a.z) !== sgn(v.z)) {
        const r0 = performance.now();
        const r = refine(a.t, v.t, a, v, Z);
        refineMs += performance.now() - r0;
        zeros.push({ index: zeros.length, lo: r.lo, hi: r.hi, t: r.t, separated: r.separated });
      }
    }
    if (input.onProgress) input.onProgress(i + 1);
  }
  const sampleMs = performance.now() - s0 - refineMs;
  const c0 = performance.now();
  let expected: HardyScanResult["expected"] = null;
  if (stoppedBy === "range_end") {
    // N is non-decreasing and N(T) = 0 below the first zero; the formula needs T ≥ 1.
    const N1 = countZerosUpTo(Math.max(1, input.t1));
    const N0 = input.t0 >= 1 ? countZerosUpTo(input.t0) : null;
    expected = { N0, N1, count: N1.N - (N0 ? N0.N : 0), unresolved: N1.unresolved || Boolean(N0 && N0.unresolved) };
  }
  return {
    samples,
    zeros,
    unseparated: zeros.filter((z) => !z.separated).length,
    unresolvedSamples: samples.filter((s) => Math.abs(s.z) <= s.err).length,
    expected,
    stoppedBy,
    evaluations,
    timing: { sampleMs, refineMs, countMs: performance.now() - c0 },
  };
}
