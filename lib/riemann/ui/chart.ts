/**
 * Riemann Lab chart geometry: pure, browser-safe axis and tick functions shared by the atlas and the Compare plots.
 *
 * Held here because each is a way a chart could mislead:
 *  - charts are laid out in CSS pixels at the width they are drawn (chartFrame), so a label is 11px at 390px and at
 *    1920px; a viewBox that scales with the page made axis text 30px tall and the chart taller than the screen;
 *  - values spanning orders of magnitude get a logarithmic axis with real decade ticks, so a 3 MB and a 1.5 GB result
 *    are both visible instead of one pinned to each corner;
 *  - every plotted point lands strictly inside the plot (an inset on each side), never on an axis line or off it.
 */

export interface ChartFrame {
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** The pixel width a chart assumes before it has been measured (server render, tests). */
export const DEFAULT_CHART_WIDTH = 720;

/**
 * A frame in CSS pixels for a container `width` px wide: bounded height (never taller than `maxHeight`, 520 by
 * default, so the chart and its labels stay inside one screen) and margins sized for 11–12px text.
 */
export function chartFrame(width: number, options: { readonly aspect?: number; readonly minHeight?: number; readonly maxHeight?: number; readonly left?: number; readonly bottom?: number } = {}): ChartFrame {
  const w = Number.isFinite(width) && width > 0 ? Math.round(width) : DEFAULT_CHART_WIDTH;
  const aspect = options.aspect ?? 0.55;
  const height = Math.round(Math.min(options.maxHeight ?? 520, Math.max(options.minHeight ?? 260, w * aspect)));
  return { width: w, height, left: options.left ?? 56, right: 16, top: 16, bottom: options.bottom ?? 44 };
}

export function scale(value: number, domainMin: number, domainMax: number, rangeMin: number, rangeMax: number): number {
  if (domainMax === domainMin) return (rangeMin + rangeMax) / 2;
  return rangeMin + ((value - domainMin) / (domainMax - domainMin)) * (rangeMax - rangeMin);
}

export interface Tick { readonly value: number; readonly label: string }

export interface Axis {
  readonly kind: "linear" | "log";
  /** Domain ends, in value units. */
  readonly min: number;
  readonly max: number;
  readonly ticks: readonly Tick[];
  /** Position of a value along the axis as a fraction 0…1 of the domain. */
  fraction(value: number): number;
}

const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";
export function superscriptInt(n: number): string {
  const digits = String(Math.abs(Math.trunc(n))).split("").map((d) => SUPERSCRIPT[Number(d)] ?? d).join("");
  return n < 0 ? `⁻${digits}` : digits;
}

/** Decade ticks covering [min, max] (both > 0): 10^floor(log min) … 10^ceil(log max); 2× and 5× within one decade. */
export function logTicks(min: number, max: number): number[] {
  if (!(min > 0) || !(max > 0)) return [];
  const lo = Math.floor(Math.log10(Math.min(min, max)) + 1e-12);
  let hi = Math.ceil(Math.log10(Math.max(min, max)) - 1e-12);
  if (hi <= lo) hi = lo + 1;
  const out: number[] = [];
  for (let k = lo; k <= hi; k += 1) {
    out.push(Number(`1e${k}`));
    if (hi - lo <= 1 && k < hi) out.push(Number(`2e${k}`), Number(`5e${k}`));
  }
  return out;
}

/** "Nice" linear ticks (steps of 1, 2 or 5 × 10^k) covering [min, max], about `count` of them. */
export function linearTicks(min: number, max: number, count = 5): number[] {
  let lo = Math.min(min, max);
  let hi = Math.max(min, max);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  if (lo === hi) { const pad = lo === 0 ? 1 : Math.abs(lo) * 0.1; lo -= pad; hi += pad; }
  const raw = (hi - lo) / Math.max(1, count);
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * power).find((candidate) => candidate >= raw) ?? 10 * power;
  const first = Math.floor(lo / step) * step;
  const last = Math.ceil(hi / step) * step;
  const out: number[] = [];
  for (let value = first; value <= last + step * 1e-9; value += step) out.push(Number(value.toPrecision(12)));
  return out;
}

/**
 * An axis for measured values: logarithmic when every value is positive and they span at least `logRatio` (20×),
 * linear otherwise. The domain is the tick span, so no value sits outside it.
 */
export function chooseAxis(values: readonly number[], label: (value: number) => string, logRatio = 20): Axis {
  const finite = values.filter((value) => Number.isFinite(value));
  if (finite.length === 0) {
    const ticks = linearTicks(0, 1);
    return { kind: "linear", min: 0, max: 1, ticks: ticks.map((value) => ({ value, label: label(value) })), fraction: (value) => scale(value, 0, 1, 0, 1) };
  }
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  if (min > 0 && max / min >= logRatio) {
    const ticks = logTicks(min, max);
    const lo = Math.log10(ticks[0]);
    const hi = Math.log10(ticks[ticks.length - 1]);
    return { kind: "log", min: ticks[0], max: ticks[ticks.length - 1], ticks: ticks.map((value) => ({ value, label: label(value) })), fraction: (value) => scale(Math.log10(value), lo, hi, 0, 1) };
  }
  const ticks = linearTicks(min > 0 && min / max > 0.5 ? min : Math.min(0, min), max);
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  return { kind: "linear", min: lo, max: hi, ticks: ticks.map((value) => ({ value, label: label(value) })), fraction: (value) => scale(value, lo, hi, 0, 1) };
}

/** Pixel position inside a frame's plot area, inset so a point never sits on an axis or the frame's edge. */
export function plotX(frame: ChartFrame, fraction: number, inset = 14): number {
  return scale(Math.min(1, Math.max(0, fraction)), 0, 1, frame.left + inset, frame.width - frame.right - inset);
}
export function plotY(frame: ChartFrame, fraction: number, inset = 14): number {
  return scale(Math.min(1, Math.max(0, fraction)), 0, 1, frame.height - frame.bottom - inset, frame.top + inset);
}

function trimNumber(value: number): string {
  const text = value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2);
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

/** A tick label for a decimal byte quantity: "10 MB" (1 MB = 10⁶ bytes; the axis title says so). */
export function byteTickLabel(bytes: number): string {
  const units: ReadonlyArray<[number, string]> = [[1e15, "PB"], [1e12, "TB"], [1e9, "GB"], [1e6, "MB"], [1e3, "kB"]];
  for (const [size, unit] of units) if (Math.abs(bytes) >= size) return `${trimNumber(bytes / size)} ${unit}`;
  return `${trimNumber(bytes)} B`;
}

/** A tick label for a duration in milliseconds: "100 µs", "10 ms", "1 s". */
export function msTickLabel(ms: number): string {
  if (ms === 0) return "0";
  if (Math.abs(ms) >= 1000) return `${trimNumber(ms / 1000)} s`;
  if (Math.abs(ms) < 1) return `${trimNumber(ms * 1000)} µs`;
  return `${trimNumber(ms)} ms`;
}

/** An axis-aligned label box in SVG user units; `y` is the box's top edge. */
export interface LabelBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** A conservative width for `text` in the UI sans at `fontPx` (wide enough that a label measured with it does not collide). */
export function estimateTextWidth(text: string, fontPx = 10.5): number {
  return Math.ceil([...text].length * fontPx * 0.6);
}

/** `text`, cut with an ellipsis so its estimated width fits `maxPx`; the full text belongs in the mark's <title>. */
export function fitText(text: string, maxPx: number, fontPx = 10.5): string {
  if (estimateTextWidth(text, fontPx) <= maxPx) return text;
  const chars = [...text];
  const room = Math.max(1, Math.floor(maxPx / (fontPx * 0.6)) - 1);
  return room >= chars.length ? text : `${chars.slice(0, room).join("")}…`;
}

const overlaps = (a: LabelBox, b: LabelBox, pad: number) => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

/**
 * Greedy label placement. Items are placed in the order given (put the important ones first); each takes the first of
 * its candidate boxes that lies inside `bounds` and overlaps neither a `reserved` box nor an earlier label. An item none
 * of whose candidates fits gets null: its mark is drawn without a label (and keeps its <title>), never a label drawn over
 * another one or cut by the plot edge.
 */
export function placeLabels<T>(
  items: readonly T[],
  candidates: (item: T) => readonly LabelBox[],
  bounds: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number },
  reserved: readonly LabelBox[] = [],
  pad = 2,
): ({ box: LabelBox; candidate: number } | null)[] {
  const taken: LabelBox[] = [...reserved];
  return items.map((item) => {
    const options = candidates(item);
    for (let i = 0; i < options.length; i += 1) {
      const box = options[i];
      if (box.x < bounds.minX || box.x + box.w > bounds.maxX || box.y < bounds.minY || box.y + box.h > bounds.maxY) continue;
      if (taken.some((t) => overlaps(box, t, pad))) continue;
      taken.push(box);
      return { box, candidate: i };
    }
    return null;
  });
}
