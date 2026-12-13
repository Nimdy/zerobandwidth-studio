/**
 * THE LOSS, SMOOTHED HONESTLY (Training Studio §5.5, issue #181). Client-safe
 * and pure.
 *
 * Every raw step is always drawn; the smoothed line is drawn OVER it, never
 * instead of it. The smoothing is a trailing, debiased, time-weighted EMA
 * (Weights & Biases' TWEMA form): each step's weight halves every `halfLife`
 * steps of distance, and the value is the weighted mean of what came BEFORE
 * and at the step, so a drawn point never moves when a later step lands. It is
 * never centred. The band is p10-p90 over the trailing window, also causal.
 *
 * A set of stills and clips trains two very different step times (G0: 4.06 s
 * at one frame, 39.8 s at 121). ai-toolkit does not log which bucket a step
 * drew, so `inferStepClusters` splits the run's own step durations into two
 * clusters when they are clearly apart, and says it could not when they are
 * not: an INFERENCE from time, labelled as an estimate wherever it is drawn.
 */

export interface LossPoint {
  readonly step: number;
  readonly loss: number;
}

export const SMOOTHING_HALF_LIVES = [10, 25, 50, 100, null] as const;
export type SmoothingHalfLife = (typeof SMOOTHING_HALF_LIVES)[number];
export const DEFAULT_HALF_LIFE: SmoothingHalfLife = 25;

/** The next half-life in the S cycle (10, 25, 50, 100, off). */
export function nextHalfLife(current: SmoothingHalfLife): SmoothingHalfLife {
  const index = SMOOTHING_HALF_LIVES.indexOf(current);
  return SMOOTHING_HALF_LIVES[(index + 1) % SMOOTHING_HALF_LIVES.length];
}

/**
 * The trailing debiased EMA at every point, in step order: s(n) = sum(w x) /
 * sum(w) over the points at or before n, w = 0.5^((n - step) / halfLife).
 * Computed recursively, so the value at a point depends only on it and the
 * points before it. `halfLife` null returns the raw values.
 */
export function causalEma(points: readonly LossPoint[], halfLife: SmoothingHalfLife): number[] {
  if (halfLife === null) return points.map((point) => point.loss);
  const out: number[] = [];
  let numerator = 0;
  let denominator = 0;
  let previous: number | null = null;
  for (const point of points) {
    const decay = previous === null ? 0 : Math.pow(0.5, Math.max(0, point.step - previous) / halfLife);
    numerator = numerator * decay + point.loss;
    denominator = denominator * decay + 1;
    out.push(numerator / denominator);
    previous = point.step;
  }
  return out;
}

function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return NaN;
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
}

/** p10 and p90 of the points in the trailing `window` steps at or before each point (causal). */
export function trailingBand(points: readonly LossPoint[], window = 50): { readonly low: number; readonly high: number }[] {
  return points.map((point, index) => {
    const values: number[] = [];
    for (let back = index; back >= 0 && point.step - points[back].step < window; back -= 1) values.push(points[back].loss);
    values.sort((a, b) => a - b);
    return { low: quantile(values, 0.1), high: quantile(values, 0.9) };
  });
}

export interface StepClusters {
  /** True when the durations fall into two clearly separate groups. */
  readonly split: boolean;
  /** Per duration: 0 (the faster group) or 1 (the slower); all 0 when not split. */
  readonly labels: readonly (0 | 1)[];
  /** The groups' median seconds, fast then slow (one entry when not split). */
  readonly centres: readonly number[];
  /** Why it did or did not split, in words. */
  readonly note: string;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Two clusters of step time, on a log scale (1-D two-means), accepted only
 * when the slower group's fastest step is slower than the faster group's
 * slowest (no overlap) and the medians are at least 2.5x apart. Otherwise one
 * group, and the note says the clusters overlap.
 */
export function inferStepClusters(durations: readonly number[]): StepClusters {
  const values = durations.filter((value) => Number.isFinite(value) && value > 0);
  const one = (note: string): StepClusters => ({ split: false, labels: durations.map(() => 0 as const), centres: values.length ? [median(values)] : [], note });
  if (values.length < 4) return one("too few steps to tell buckets apart");
  const logs = values.map((value) => Math.log(value));
  let low = Math.min(...logs);
  let high = Math.max(...logs);
  if (high - low < Math.log(2.5)) return one("one bucket: every step took about the same time");
  for (let pass = 0; pass < 30; pass += 1) {
    const cut = (low + high) / 2;
    const a = logs.filter((value) => value <= cut);
    const b = logs.filter((value) => value > cut);
    if (!a.length || !b.length) break;
    const nextLow = a.reduce((sum, value) => sum + value, 0) / a.length;
    const nextHigh = b.reduce((sum, value) => sum + value, 0) / b.length;
    if (nextLow === low && nextHigh === high) break;
    low = nextLow;
    high = nextHigh;
  }
  const cut = (low + high) / 2;
  const fast = values.filter((value) => Math.log(value) <= cut);
  const slow = values.filter((value) => Math.log(value) > cut);
  if (!fast.length || !slow.length) return one("one bucket");
  const fastMedian = median(fast);
  const slowMedian = median(slow);
  if (Math.min(...slow) <= Math.max(...fast) || slowMedian / fastMedian < 2.5) return one("the step times overlap, so the buckets cannot be told apart: one line");
  return {
    split: true,
    labels: durations.map((value) => (Number.isFinite(value) && value > 0 && Math.log(value) > cut ? 1 : 0)),
    centres: [fastMedian, slowMedian],
    note: `two step times, about ${fastMedian.toFixed(1)} s and ${slowMedian.toFixed(1)} s: inferred from step time; ai-toolkit does not log which bucket a step drew`,
  };
}
