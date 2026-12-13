/**
 * P03-T05 statistics — every method named here is the one the report recipe declares, so an external reader can
 * reproduce each number from the saved trial records.
 *
 *  - median: middle value; for an even count the mean of the two middle values.
 *  - p95: nearest-rank, the value at rank ceil(0.95 n) of the ascending sample (no interpolation).
 *  - geometric mean of positive ratios: exp(mean(ln r)).
 *  - paired bootstrap: resample SOURCE GROUPS with replacement (files of one group travel together, 03 §6.4 item 7),
 *    recompute the geometric mean of the per-file paired ratios, and take nearest-rank 2.5% / 97.5% percentiles of the
 *    resampled statistic. The resampling stream is SeededRng("riemann-bootstrap/v1", seed).
 *  - all reported floats are rounded to 6 decimal places (round half away from zero on the scaled value) so a
 *    recomputation in another language agrees despite last-bit differences in ln/exp.
 */
import { SeededRng } from "../datasets/prng.ts";

export const DECIMALS = 6;

export function round6(x: number): number {
  if (!Number.isFinite(x)) throw new RangeError("round6 needs a finite number");
  const scaled = Math.abs(x) * 1e6;
  const r = Math.round(scaled) / 1e6;
  return x < 0 ? -r : r;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError("median of an empty sample");
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Nearest-rank quantile q in (0, 1]: the value at rank ceil(q n). */
export function nearestRank(values: readonly number[], q: number): number {
  if (values.length === 0) throw new RangeError("quantile of an empty sample");
  if (!(q > 0 && q <= 1)) throw new RangeError("quantile must be in (0, 1]");
  const s = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(q * s.length));
  return s[rank - 1];
}

export function geometricMean(ratios: readonly number[]): number {
  if (ratios.length === 0) throw new RangeError("geometric mean of an empty sample");
  let sum = 0;
  for (const r of ratios) {
    if (!(r > 0) || !Number.isFinite(r)) throw new RangeError("geometric mean needs positive finite ratios");
    sum += Math.log(r);
  }
  return Math.exp(sum / ratios.length);
}

export interface PairedObservation {
  group: string;
  ratio: number;
}

export interface BootstrapInterval {
  estimate: number;
  low: number;
  high: number;
  iterations: number;
  groups: number;
  confidence: number;
}

/**
 * Seeded paired bootstrap of the geometric-mean ratio, resampling groups. Deterministic for (observations, seed,
 * iterations). Observations are processed in ascending (group, ratio) order so input order cannot change the result.
 */
export function pairedBootstrap(observations: readonly PairedObservation[], seed: string, iterations: number, confidence = 0.95): BootstrapInterval {
  if (observations.length === 0) throw new RangeError("bootstrap of an empty sample");
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 100000) throw new RangeError("bootstrap iterations out of range");
  const sorted = [...observations].sort((a, b) => (a.group < b.group ? -1 : a.group > b.group ? 1 : a.ratio - b.ratio));
  const groups = new Map<string, number[]>();
  for (const o of sorted) {
    if (!groups.has(o.group)) groups.set(o.group, []);
    (groups.get(o.group) as number[]).push(Math.log(o.ratio));
  }
  for (const o of sorted) if (!(o.ratio > 0) || !Number.isFinite(o.ratio)) throw new RangeError("bootstrap needs positive finite ratios");
  const groupLogs = [...groups.values()];
  const rng = new SeededRng("riemann-bootstrap/v1", seed);
  const stats: number[] = [];
  for (let b = 0; b < iterations; b++) {
    let sum = 0;
    let n = 0;
    for (let g = 0; g < groupLogs.length; g++) {
      const pick = groupLogs[rng.nextInt(groupLogs.length)];
      for (const v of pick) { sum += v; n++; }
    }
    stats.push(Math.exp(sum / n));
  }
  const alpha = (1 - confidence) / 2;
  return {
    estimate: round6(geometricMean(sorted.map((o) => o.ratio))),
    low: round6(nearestRank(stats, alpha)),
    high: round6(nearestRank(stats, 1 - alpha)),
    iterations,
    groups: groupLogs.length,
    confidence,
  };
}
