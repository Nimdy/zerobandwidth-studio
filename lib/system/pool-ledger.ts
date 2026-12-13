/**
 * THE POOL: ONE LEDGER OF THE SPARK'S UNIFIED MEMORY, BY OWNER, SECOND BY
 * SECOND (pure, client-safe). Visualize v2 row 12, "The 128 GB Pool", merged
 * with "Who Holds the Box".
 *
 * On the GB10 the GPU and the CPU draw on ONE pool of DRAM (MemTotal, about
 * 121.7 GiB on this Spark). No single counter says who holds it: nvidia-smi
 * prints [N/A], the torch allocator knows only its own blocks, a process's
 * resident set knows only its own pages, and MemAvailable is the kernel's
 * estimate of what could be had. This module lays the counters the cockpit
 * RECORDED side by side on a one-second grid and stacks them into a column as
 * tall as MemTotal, by a partition rule written down here and printed on the
 * page:
 *
 *   bottom  torch active            ComfyUI's torch allocator, live tensors
 *           torch cache             reserved minus active: blocks the
 *                                   allocator holds and is not using
 *           ComfyUI resident pages  the ComfyUI process's VmRSS
 *           UNATTRIBUTED            MemTotal minus everything above and below
 *                                   it: held, but by no counter read here
 *   top     MemAvailable            what the kernel says could be had
 *
 * THE RESIDUAL IS COMPUTED, NEVER SPREAD. Where MemAvailable was read, the
 * remainder is UNATTRIBUTED and it is drawn as a band of its own: the kernel,
 * every process nobody sampled (the planner's and the helpers' llama-servers,
 * Next and its children), CUDA memory outside torch's allocator, page cache
 * nobody split. Where MemAvailable was NOT read, the remainder holds free
 * memory too, so it is drawn as NOT READ, never as unattributed. Where the
 * counters read add up to MORE than MemTotal, the column is ACCOUNTING OPEN:
 * two counters count some pages twice, the excess is at least how many, and
 * every counter keeps its read value, never clamped. (The segments below are
 * the ledger's arithmetic, stacked as they are added; the chart draws
 * MemAvailable hung from the MemTotal line instead, so the floors compare
 * with it in an open second too: lib/lab/viz/pool-chart.ts poolDrawnBands.)
 *
 * WHICH BANDS ARE DISJOINT, AND HOW WE KNOW:
 *   torch active inside torch reserved   by construction: one /system_stats
 *                                        reply, active = reserved - free
 *   torch reserved beside VmRSS          by assumption (no window on record
 *                                        holds both counters to test it)
 *   VmRSS beside MemAvailable            by assumption, and known to fail: a
 *                                        process's resident file pages are
 *                                        also page cache the kernel counts as
 *                                        available; where the sum passes
 *                                        MemTotal the column is open
 *   torch reserved beside MemAvailable   by assumption
 *
 * THE GRID: a column every second. Each counter's reading at a column is the
 * sample nearest to it within `holdMs` (1.5 s: the samplers tick every 2 s,
 * sometimes 3, so every column between two ticks finds one, and a missed tick
 * leaves a gap). Beyond that the counter is NOT READ at that column: a gap,
 * never an interpolation. A torch bucket that merged several samples stands
 * for its whole span and is drawn at its maxima (the column says so).
 *
 * THE CHECKS, and the self-test that proves they can fail:
 *   partition   every counter is counted exactly once: a counter read inside
 *               another (torch active inside reserved) nets to zero across
 *               the bands, every other counter to one. A partition that adds
 *               a counter twice fails it.
 *   closure     recomputed per column from the raw readings, not from the
 *               bands: the drawn segments are contiguous from 0, none is
 *               negative, the attributed ones sum to the top-level readings,
 *               and the whole column sums to MemTotal (closed, not read) or
 *               to the readings (open). A band that double-counts a counter
 *               fails it.
 */

export const POOL_COUNTERS = ["torchReservedMb", "torchActiveMb", "comfyRssMb", "memAvailableMb"] as const;
export type PoolCounter = (typeof POOL_COUNTERS)[number];

/** A counter read INSIDE another: its MiB are part of the parent's and must net to zero across the bands. */
export const POOL_NESTING: Readonly<Partial<Record<PoolCounter, PoolCounter>>> = Object.freeze({ torchActiveMb: "torchReservedMb" });

export const POOL_HOLD_MS = 1_500;
export const POOL_STEP_MS = 1_000;

export type PoolBandId = "torch-active" | "torch-cache" | "comfy-rss" | "available";
export type PoolResidualKind = "unattributed" | "not-read";
export type PoolSegmentId = PoolBandId | PoolResidualKind;

export interface PoolBandRule {
  readonly id: PoolBandId;
  /** Each counter the band is made of, with its sign. */
  readonly counters: Readonly<Partial<Record<PoolCounter, 1 | -1>>>;
}

/** Bottom to top; the residual is drawn between the last attributed band and MemAvailable. */
export const POOL_PARTITION: readonly PoolBandRule[] = Object.freeze([
  { id: "torch-active", counters: { torchActiveMb: 1 } },
  { id: "torch-cache", counters: { torchReservedMb: 1, torchActiveMb: -1 } },
  { id: "comfy-rss", counters: { comfyRssMb: 1 } },
  { id: "available", counters: { memAvailableMb: 1 } },
]);

export interface PoolCounterFacts {
  readonly label: string;
  readonly owner: string;
  readonly writer: "flight" | "memwatch";
  readonly scope: string;
}

export const POOL_COUNTER_FACTS: Readonly<Record<PoolCounter, PoolCounterFacts>> = Object.freeze({
  torchReservedMb: { label: "torch reserved", owner: "ComfyUI (torch allocator)", writer: "flight", scope: "ComfyUI /system_stats torch_vram_total: what the caching allocator holds; current values at the status polls (every 1.5 s at most), sealed with each prompt's flight record" },
  torchActiveMb: { label: "torch active", owner: "ComfyUI (torch allocator)", writer: "flight", scope: "torch_vram_total minus torch_vram_free from the same reply: what live tensors use, inside reserved" },
  comfyRssMb: { label: "ComfyUI resident (VmRSS)", owner: "ComfyUI (the process)", writer: "memwatch", scope: "the hand-run memwatch sampler: zb-comfy's MainPID and that process's VmRSS every 2 s (its file pages included)" },
  memAvailableMb: { label: "MemAvailable", owner: "the kernel's estimate of what could be had", writer: "memwatch", scope: "/proc/meminfo MemAvailable, read by the hand-run memwatch sampler every 2 s" },
});

export const POOL_DISJOINT: readonly { readonly pair: string; readonly basis: "construction" | "assumption"; readonly note: string }[] = Object.freeze([
  { pair: "torch active inside torch reserved", basis: "construction", note: "one /system_stats reply: active = reserved minus free" },
  { pair: "torch reserved beside ComfyUI's VmRSS", basis: "assumption", note: "no window on record holds both counters, so it is not tested; if the allocator's pages are in the resident set, a column with both reads open" },
  { pair: "ComfyUI's VmRSS beside MemAvailable", basis: "assumption", note: "known to fail: resident file pages are also page cache the kernel counts as available; where the two pass MemTotal the column is ACCOUNTING OPEN" },
  { pair: "torch reserved beside MemAvailable", basis: "assumption", note: "not tested on record" },
]);

/* -------------------------------------------------------------------- series */

export interface PoolPoint {
  /** First and last sample instant the point stands for (equal for one sample). */
  readonly tMs: number;
  readonly t1Ms: number;
  readonly samples: number;
  /** One value per counter the series reads; null where that sample did not read it. */
  readonly values: Readonly<Partial<Record<PoolCounter, number | null>>>;
}

export interface PoolSeries {
  readonly writer: "flight" | "memwatch";
  /** The prompt id (a flight seal) or the log's file name (memwatch). */
  readonly sourceName: string;
  readonly counters: readonly PoolCounter[];
  readonly holdMs: number;
  /** Sorted by tMs. */
  readonly points: readonly PoolPoint[];
}

export interface PoolReading {
  readonly mb: number;
  readonly writer: "flight" | "memwatch";
  readonly sourceName: string;
  /** Point time minus column time (0 inside a merged bucket's span). */
  readonly dtMs: number;
  /** More than one sample merged into the point (a halved torch bucket): the value is their maximum. */
  readonly bucketed: boolean;
}

function distance(point: PoolPoint, tMs: number): number {
  if (tMs < point.tMs) return point.tMs - tMs;
  if (tMs > point.t1Ms) return tMs - point.t1Ms;
  return 0;
}

/** The index of the last point whose tMs is at or before t (or -1). */
function lastAtOrBefore(points: readonly PoolPoint[], tMs: number): number {
  let lo = 0;
  let hi = points.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].tMs <= tMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** The series' point nearest to t within its hold, or null. */
export function nearestPoolPoint(series: PoolSeries, tMs: number): PoolPoint | null {
  const index = lastAtOrBefore(series.points, tMs);
  let best: PoolPoint | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of [series.points[index], series.points[index + 1], series.points[index - 1]]) {
    if (!candidate) continue;
    const gap = distance(candidate, tMs);
    if (gap <= series.holdMs && gap < bestDistance) {
      best = candidate;
      bestDistance = gap;
    }
  }
  return best;
}

/* ------------------------------------------------------------------- columns */

export interface PoolSegment {
  readonly id: PoolSegmentId;
  readonly fromMb: number;
  readonly toMb: number;
}

export type PoolColumnState =
  /** Everything read adds up to MemTotal with an unattributed remainder. */
  | "closed"
  /** The readings add up to MORE than MemTotal: two counters count some pages twice. */
  | "open"
  /** MemAvailable was not read: the remainder holds free memory too. */
  | "not-read"
  /** No MemTotal to close against. */
  | "no-total"
  /** No counter read at this second. */
  | "empty";

export interface PoolColumn {
  readonly tMs: number;
  readonly readings: Readonly<Record<PoolCounter, PoolReading | null>>;
  /** Each band's MiB, or null where a counter it needs was not read. */
  readonly bands: Readonly<Record<PoolBandId, number | null>>;
  /** Bottom to top, as the ledger adds them (the chart hangs MemAvailable from MemTotal: poolDrawnBands). */
  readonly segments: readonly PoolSegment[];
  /** The sum of the bands read. */
  readonly attributedMb: number;
  /** MemTotal minus the attributed sum; negative when open; null without a total. */
  readonly residualMb: number | null;
  readonly state: PoolColumnState;
  /** Open only: how far the readings pass MemTotal (at least that many MiB are counted twice). */
  readonly overlapMb: number | null;
  /** The counters with no reading at this second. */
  readonly unread: readonly PoolCounter[];
  /** A torch bucket that merged several samples stands for this second. */
  readonly bucketed: boolean;
}

function emptyReadings(): Record<PoolCounter, PoolReading | null> {
  return { torchReservedMb: null, torchActiveMb: null, comfyRssMb: null, memAvailableMb: null };
}

/** Each counter's reading at one instant: the nearest point of any series that reads it, within that series' hold. */
export function poolReadingsAt(series: readonly PoolSeries[], tMs: number): Record<PoolCounter, PoolReading | null> {
  const readings = emptyReadings();
  const best: Partial<Record<PoolCounter, number>> = {};
  for (const entry of series) {
    const point = nearestPoolPoint(entry, tMs);
    if (!point) continue;
    const gap = distance(point, tMs);
    for (const counter of entry.counters) {
      const value = point.values[counter];
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      if (best[counter] !== undefined && best[counter]! <= gap) continue;
      best[counter] = gap;
      readings[counter] = {
        mb: value,
        writer: entry.writer,
        sourceName: entry.sourceName,
        dtMs: point.tMs <= tMs && tMs <= point.t1Ms ? 0 : point.tMs - tMs,
        bucketed: point.samples > 1,
      };
    }
  }
  return readings;
}

function bandValue(rule: PoolBandRule, readings: Readonly<Record<PoolCounter, PoolReading | null>>): number | null {
  let sum = 0;
  for (const [counter, sign] of Object.entries(rule.counters) as [PoolCounter, 1 | -1][]) {
    const reading = readings[counter];
    if (!reading) return null;
    sum += sign * reading.mb;
  }
  return sum;
}

/** One column from its readings, by a partition (POOL_PARTITION unless a test hands another). */
export function poolColumn(tMs: number, readings: Readonly<Record<PoolCounter, PoolReading | null>>, totalMb: number | null, partition: readonly PoolBandRule[] = POOL_PARTITION): PoolColumn {
  const bands = { "torch-active": null, "torch-cache": null, "comfy-rss": null, available: null } as Record<PoolBandId, number | null>;
  for (const rule of partition) bands[rule.id] = bandValue(rule, readings);
  const unread = POOL_COUNTERS.filter((counter) => readings[counter] === null);
  const attributed = partition.reduce((sum, rule) => sum + (bands[rule.id] ?? 0), 0);
  const bucketed = POOL_COUNTERS.some((counter) => readings[counter]?.bucketed === true);
  const anyRead = unread.length < POOL_COUNTERS.length;
  const availableRead = readings.memAvailableMb !== null;

  const segments: PoolSegment[] = [];
  let level = 0;
  const push = (id: PoolSegmentId, mb: number | null) => {
    if (mb === null || mb === 0) return;
    segments.push({ id, fromMb: level, toMb: level + mb });
    level += mb;
  };
  for (const rule of partition) if (rule.id !== "available") push(rule.id, bands[rule.id]);

  let state: PoolColumnState;
  let residual: number | null = null;
  let overlap: number | null = null;
  if (!anyRead) {
    state = "empty";
  } else if (totalMb === null) {
    state = "no-total";
  } else {
    residual = totalMb - attributed;
    if (residual < 0) {
      state = "open";
      overlap = -residual;
    } else {
      state = availableRead ? "closed" : "not-read";
      push(availableRead ? "unattributed" : "not-read", residual);
    }
  }
  if (partition.some((rule) => rule.id === "available")) push("available", bands.available);
  return { tMs, readings, bands, segments, attributedMb: attributed, residualMb: residual, state, overlapMb: overlap, unread, bucketed };
}

/** Column instants: every whole second from the window's start to its end. */
export function poolGrid(startMs: number, endMs: number, stepMs: number = POOL_STEP_MS): number[] {
  const out: number[] = [];
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return out;
  for (let t = Math.ceil(startMs / stepMs) * stepMs; t <= endMs; t += stepMs) out.push(t);
  return out;
}

export function poolColumns(series: readonly PoolSeries[], startMs: number, endMs: number, totalMb: number | null, partition: readonly PoolBandRule[] = POOL_PARTITION): PoolColumn[] {
  return poolGrid(startMs, endMs).map((tMs) => poolColumn(tMs, poolReadingsAt(series, tMs), totalMb, partition));
}

/* -------------------------------------------------------------------- checks */

export interface PoolCheck {
  readonly ok: boolean;
  readonly detail: string;
}

/**
 * THE PARTITION CHECK: every counter counted exactly once. Across the bands a
 * counter's signs must add up to 1, or to 0 for a counter read inside another
 * (its MiB are already its parent's).
 */
export function poolPartitionCheck(partition: readonly PoolBandRule[] = POOL_PARTITION): PoolCheck {
  const problems: string[] = [];
  for (const counter of POOL_COUNTERS) {
    const net = partition.reduce((sum, rule) => sum + (rule.counters[counter] ?? 0), 0);
    const want = POOL_NESTING[counter] ? 0 : 1;
    if (net !== want) problems.push(`${counter} is counted ${net} time(s) across the bands where it must net to ${want}${POOL_NESTING[counter] ? ` (it is read inside ${POOL_NESTING[counter]})` : ""}`);
  }
  return problems.length === 0 ? { ok: true, detail: "every counter counted exactly once" } : { ok: false, detail: problems.join("; ") };
}

const EPSILON = 1e-6;

/**
 * THE CLOSURE CHECK for one column, recomputed from the raw readings (not
 * from the bands): the drawn segments are contiguous from 0 and none is
 * negative, the attributed ones sum to the top-level readings, and the column
 * sums to MemTotal (closed, not read) or to the readings (open).
 */
export function poolColumnCheck(column: PoolColumn, totalMb: number | null): PoolCheck {
  const problems: string[] = [];
  let level = 0;
  for (const segment of column.segments) {
    if (Math.abs(segment.fromMb - level) > EPSILON) problems.push(`${segment.id} starts at ${segment.fromMb}, not where the segment below ends (${level})`);
    if (segment.toMb < segment.fromMb - EPSILON) problems.push(`${segment.id} is negative`);
    level = segment.toMb;
  }
  /* The top-level readings: each counter read and not nested inside another, once. A nested counter read without its parent is not attributable. */
  const topLevel = POOL_COUNTERS.reduce((sum, counter) => {
    const reading = column.readings[counter];
    if (!reading || POOL_NESTING[counter]) return sum;
    return sum + reading.mb;
  }, 0);
  const drawnAttributed = column.segments.filter((segment) => segment.id !== "unattributed" && segment.id !== "not-read").reduce((sum, segment) => sum + (segment.toMb - segment.fromMb), 0);
  if (column.state !== "empty" && Math.abs(drawnAttributed - topLevel) > EPSILON) problems.push(`the attributed segments sum to ${drawnAttributed} MiB where the top-level readings are ${topLevel} MiB`);
  if (column.state === "closed" || column.state === "not-read") {
    if (totalMb === null) problems.push("closed without a total");
    else if (Math.abs(level - totalMb) > EPSILON) problems.push(`the column sums to ${level} MiB, not MemTotal ${totalMb} MiB`);
    else if (column.residualMb === null || Math.abs(column.residualMb - (totalMb - topLevel)) > EPSILON) problems.push(`the residual reads ${column.residualMb} where MemTotal minus the readings is ${totalMb - topLevel}`);
  }
  if (column.state === "open") {
    if (totalMb === null || topLevel <= totalMb) problems.push(`open, but the readings (${topLevel} MiB) do not pass MemTotal (${totalMb})`);
    else if (column.overlapMb === null || Math.abs(column.overlapMb - (topLevel - totalMb)) > EPSILON) problems.push(`the overlap reads ${column.overlapMb} where the readings pass MemTotal by ${topLevel - totalMb}`);
  }
  return problems.length === 0 ? { ok: true, detail: "adds up" } : { ok: false, detail: problems.join("; ") };
}

export interface PoolClosureSummary {
  readonly columns: number;
  readonly closed: number;
  readonly open: number;
  readonly notRead: number;
  readonly noTotal: number;
  readonly empty: number;
  /** Columns whose closure check failed (never expected; the page withholds the chart if any does). */
  readonly failed: number;
  readonly firstFailure: string | null;
  readonly maxOverlapMb: number | null;
}

export function poolClosureSummary(columns: readonly PoolColumn[], totalMb: number | null): PoolClosureSummary {
  let failed = 0;
  let firstFailure: string | null = null;
  let maxOverlap: number | null = null;
  const count = { closed: 0, open: 0, "not-read": 0, "no-total": 0, empty: 0 } as Record<PoolColumnState, number>;
  for (const column of columns) {
    count[column.state] += 1;
    if (column.overlapMb !== null) maxOverlap = Math.max(maxOverlap ?? 0, column.overlapMb);
    const check = poolColumnCheck(column, totalMb);
    if (!check.ok) {
      failed += 1;
      firstFailure ??= `${new Date(column.tMs).toISOString()}: ${check.detail}`;
    }
  }
  return { columns: columns.length, closed: count.closed, open: count.open, notRead: count["not-read"], noTotal: count["no-total"], empty: count.empty, failed, firstFailure, maxOverlapMb: maxOverlap };
}

/* ---------------------------------------------------------- pixel reduction */

const STATE_RANK: Readonly<Record<PoolColumnState, number>> = Object.freeze({ open: 4, "not-read": 2, closed: 1, "no-total": 1, empty: 0 });

/**
 * More seconds than pixels: each pixel shows ONE of its seconds, never an
 * average: an open second first (the largest overlap), otherwise the second
 * with the least MemAvailable (the worst moment it holds), otherwise the one
 * with the most attributed. Returns one column index per pixel (-1: none).
 */
export function poolPixelPicks(columns: readonly PoolColumn[], pixels: number): number[] {
  const out: number[] = [];
  const n = columns.length;
  if (n === 0 || pixels <= 0) return out;
  for (let px = 0; px < pixels; px += 1) {
    const from = Math.floor((px * n) / pixels);
    const to = Math.max(from + 1, Math.floor(((px + 1) * n) / pixels));
    let pick = -1;
    for (let index = from; index < Math.min(n, to); index += 1) {
      const column = columns[index];
      if (pick === -1) { pick = index; continue; }
      const current = columns[pick];
      const rank = STATE_RANK[column.state] - STATE_RANK[current.state];
      if (rank > 0) { pick = index; continue; }
      if (rank < 0) continue;
      if (column.state === "open") { if ((column.overlapMb ?? 0) > (current.overlapMb ?? 0)) pick = index; continue; }
      const a = column.readings.memAvailableMb?.mb;
      const b = current.readings.memAvailableMb?.mb;
      if (a !== undefined && b !== undefined) { if (a < b) pick = index; continue; }
      if (a !== undefined && b === undefined) { pick = index; continue; }
      if (a === undefined && b === undefined && column.attributedMb > current.attributedMb) pick = index;
    }
    out.push(pick);
  }
  return out;
}

/* ------------------------------------------------------------------- deltas */

/**
 * How far a counter moved across an instant, BY TIME: the nearest reading at
 * or before `beforeMs` and the nearest at or after `afterMs`, each within
 * `withinMs`. Null when either side has no reading.
 */
export function poolCounterDelta(series: readonly PoolSeries[], counter: PoolCounter, beforeMs: number, afterMs: number, withinMs = 6_000): { readonly beforeMb: number; readonly afterMb: number; readonly deltaMb: number; readonly beforeAtMs: number; readonly afterAtMs: number } | null {
  let before: { mb: number; at: number } | null = null;
  let after: { mb: number; at: number } | null = null;
  for (const entry of series) {
    if (!entry.counters.includes(counter)) continue;
    for (const point of entry.points) {
      const value = point.values[counter];
      if (typeof value !== "number") continue;
      if (point.t1Ms <= beforeMs && beforeMs - point.t1Ms <= withinMs && (!before || point.t1Ms > before.at)) before = { mb: value, at: point.t1Ms };
      if (point.tMs >= afterMs && point.tMs - afterMs <= withinMs && (!after || point.tMs < after.at)) after = { mb: value, at: point.tMs };
    }
  }
  if (!before || !after) return null;
  return { beforeMb: before.mb, afterMb: after.mb, deltaMb: after.mb - before.mb, beforeAtMs: before.at, afterAtMs: after.at };
}

/* --------------------------------------------------------------------- pins */

export type PoolPinKind = "load" | "unload" | "models-unloaded" | "sampler" | "executed";

export interface PoolLogLine {
  readonly tMs: number;
  readonly kind: string;
  readonly line: string;
}

export interface PoolPin {
  readonly kind: PoolPinKind;
  readonly tMs: number;
  /** For a load: when ComfyUI logged the request (the load runs from here to tMs). */
  readonly requestedMs: number | null;
  /** The class ComfyUI named (LTXAV, LTXAVTEModel_, CausalDiffusionVAE, ...). */
  readonly model: string | null;
  /** ComfyUI's own figure: MB loaded, MB freed, or seconds; null when the line carries none in the known shape. */
  readonly mb: number | null;
  readonly fullLoad: boolean | null;
  readonly steps: string | null;
  readonly secondsPerStep: number | null;
  readonly seconds: number | null;
  /** The prompt whose seal kept the line. */
  readonly sourceName: string;
}

function numberOrNull(text: string | undefined): number | null {
  if (text === undefined) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * ComfyUI's own log lines, as a seal kept them, into pins: a load is its
 * `Requested to load X` line paired with the `loaded ...` line after it; a
 * figure the line does not carry in the known shape reads null.
 */
export function poolPinsFromLog(lines: readonly PoolLogLine[], sourceName: string): PoolPin[] {
  const pins: PoolPin[] = [];
  let pending: { model: string; tMs: number } | null = null;
  const blank = { requestedMs: null, model: null, mb: null, fullLoad: null, steps: null, secondsPerStep: null, seconds: null, sourceName };
  for (const entry of [...lines].sort((a, b) => a.tMs - b.tMs)) {
    if (entry.kind === "load-requested") {
      const match = /^Requested to load ([A-Za-z0-9_.]+)$/.exec(entry.line);
      pending = match ? { model: match[1], tMs: entry.tMs } : null;
      continue;
    }
    if (entry.kind === "loaded") {
      const mb = /(\d+(?:\.\d+)?) MB loaded/.exec(entry.line)?.[1];
      const full = /full load: (True|False)/.exec(entry.line)?.[1];
      pins.push({ ...blank, kind: "load", tMs: entry.tMs, requestedMs: pending?.tMs ?? null, model: pending?.model ?? null, mb: numberOrNull(mb), fullLoad: full === undefined ? null : full === "True" });
      pending = null;
      continue;
    }
    if (entry.kind === "unloaded") {
      pins.push({ ...blank, kind: "unload", tMs: entry.tMs, mb: numberOrNull(/^Unloaded partially: (\d+(?:\.\d+)?) MB freed/.exec(entry.line)?.[1]) });
      continue;
    }
    if (entry.kind === "models-unloaded") {
      pins.push({ ...blank, kind: "models-unloaded", tMs: entry.tMs, steps: /^(\d+) models unloaded\.$/.exec(entry.line)?.[1] ?? null });
      continue;
    }
    if (entry.kind === "progress-complete") {
      const match = /\| (\d+\/\d+) \[[0-9:<>,. ]*?(\d+(?:\.\d+)?)(s\/it|it\/s)\]$/.exec(entry.line);
      const rate = numberOrNull(match?.[2]);
      pins.push({ ...blank, kind: "sampler", tMs: entry.tMs, steps: match?.[1] ?? null, secondsPerStep: rate === null ? null : match?.[3] === "s/it" ? rate : rate > 0 ? 1 / rate : null });
      continue;
    }
    if (entry.kind === "prompt-executed") {
      const match = /^Prompt executed in (?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$|^Prompt executed in (\d+(?:\.\d+)?) seconds$/.exec(entry.line);
      const seconds = match
        ? match[4] !== undefined ? Number(match[4]) : (Number(match[1] ?? 0) * 3_600 + Number(match[2]) * 60 + Number(match[3]))
        : null;
      pins.push({ ...blank, kind: "executed", tMs: entry.tMs, seconds: seconds !== null && Number.isFinite(seconds) ? seconds : null });
    }
  }
  /* The sampler's bar is printed twice at its end (tqdm's refresh and close): keep one pin per instant. */
  return pins.filter((pin, index) => !(pin.kind === "sampler" && pins.slice(0, index).some((other) => other.kind === "sampler" && other.tMs === pin.tMs && other.steps === pin.steps)));
}

/* ----------------------------------------------------------------- selftest */

export interface PoolSelftestCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface PoolSelftest {
  readonly ok: boolean;
  readonly checks: readonly PoolSelftestCheck[];
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function fixtureSeries(writer: "flight" | "memwatch", sourceName: string, counters: readonly PoolCounter[], points: readonly [number, Partial<Record<PoolCounter, number | null>>, number?, number?][]): PoolSeries {
  return {
    writer,
    sourceName,
    counters,
    holdMs: POOL_HOLD_MS,
    points: points.map(([tMs, values, t1Ms, samples]) => ({ tMs, t1Ms: t1Ms ?? tMs, samples: samples ?? 1, values })),
  };
}

/**
 * THE LEDGER'S OWN KNOWN ANSWERS, run where the view is built so the page can
 * say the arithmetic passed before it draws a column. Invented numbers. The
 * last two prove the checks CAN fail: a partition that counts torch active
 * twice must be refused by both.
 */
export function poolLedgerSelftest(): PoolSelftest {
  const checks: PoolSelftestCheck[] = [];
  const check = (name: string, got: unknown, want: unknown) => checks.push({ name, ok: same(got, want), detail: same(got, want) ? "as expected" : `read ${JSON.stringify(got)}, expected ${JSON.stringify(want)}` });
  const total = 100_000;
  const torch = fixtureSeries("flight", "fixture-prompt", ["torchReservedMb", "torchActiveMb"], [[10_000, { torchReservedMb: 40_000, torchActiveMb: 30_000 }]]);
  const watch = fixtureSeries("memwatch", "fixture.log", ["memAvailableMb", "comfyRssMb"], [[10_000, { memAvailableMb: 30_000, comfyRssMb: 20_000 }]]);

  const closed = poolColumn(10_000, poolReadingsAt([torch, watch], 10_000), total);
  check("a column with every counter closes on MemTotal with the remainder unattributed",
    [closed.state, closed.segments.map((segment) => [segment.id, segment.fromMb, segment.toMb]), closed.residualMb],
    ["closed", [["torch-active", 0, 30_000], ["torch-cache", 30_000, 40_000], ["comfy-rss", 40_000, 60_000], ["unattributed", 60_000, 70_000], ["available", 70_000, 100_000]], 10_000]);
  check("that column passes the closure check", poolColumnCheck(closed, total).ok, true);

  const overlapping = fixtureSeries("memwatch", "fixture.log", ["memAvailableMb", "comfyRssMb"], [[10_000, { memAvailableMb: 50_000, comfyRssMb: 60_000 }]]);
  const open = poolColumn(10_000, poolReadingsAt([overlapping], 10_000), total);
  check("readings past MemTotal are ACCOUNTING OPEN, added as read and never clamped",
    [open.state, open.overlapMb, open.segments.map((segment) => [segment.id, segment.fromMb, segment.toMb]), open.unread],
    ["open", 10_000, [["comfy-rss", 0, 60_000], ["available", 60_000, 110_000]], ["torchReservedMb", "torchActiveMb"]]);
  check("the open column passes its own closure check", poolColumnCheck(open, total).ok, true);

  const torchOnly = poolColumn(10_000, poolReadingsAt([torch], 10_000), total);
  check("without MemAvailable the remainder is NOT READ, never unattributed",
    [torchOnly.state, torchOnly.segments.at(-1), torchOnly.unread],
    ["not-read", { id: "not-read", fromMb: 40_000, toMb: 100_000 }, ["comfyRssMb", "memAvailableMb"]]);

  const held = fixtureSeries("memwatch", "fixture.log", ["memAvailableMb", "comfyRssMb"], [[10_000, { memAvailableMb: 30_000, comfyRssMb: 20_000 }]]);
  check("a reading stands for the seconds within 1.5 s of it, and no further",
    [poolReadingsAt([held], 11_500).memAvailableMb?.mb ?? null, poolReadingsAt([held], 11_600).memAvailableMb, poolReadingsAt([held], 8_500).memAvailableMb?.dtMs ?? null],
    [30_000, null, 1_500]);

  const gone = fixtureSeries("memwatch", "fixture.log", ["memAvailableMb", "comfyRssMb"], [[10_000, { memAvailableMb: 70_000, comfyRssMb: null }]]);
  const goneColumn = poolColumn(10_000, poolReadingsAt([gone], 10_000), total);
  check("a sample whose process was gone leaves ComfyUI unread and the rest closed", [goneColumn.state, goneColumn.bands["comfy-rss"], goneColumn.residualMb], ["closed", null, 30_000]);

  const bucket = fixtureSeries("flight", "fixture-prompt", ["torchReservedMb", "torchActiveMb"], [[10_000, { torchReservedMb: 50_000, torchActiveMb: 45_000 }, 20_000, 6]]);
  const inside = poolReadingsAt([bucket], 15_000).torchReservedMb;
  check("a merged torch bucket stands for its whole span and says so", inside && [inside.mb, inside.dtMs, inside.bucketed], [50_000, 0, true]);

  check("no MemTotal: nothing closes", poolColumn(10_000, poolReadingsAt([torch, watch], 10_000), null).state, "no-total");
  check("no reading: an empty second", poolColumn(99_000, poolReadingsAt([torch, watch], 99_000), total).state, "empty");

  check("the partition in use counts every counter exactly once", poolPartitionCheck().ok, true);
  const doubled: PoolBandRule[] = POOL_PARTITION.map((rule) => (rule.id === "torch-cache" ? { id: rule.id, counters: { torchReservedMb: 1 } } : rule));
  check("a partition that counts torch active twice is REFUSED by the partition check", poolPartitionCheck(doubled).ok, false);
  const doubledColumn = poolColumn(10_000, poolReadingsAt([torch, watch], 10_000), total, doubled);
  check("and the same double count FAILS the closure check on the known column", poolColumnCheck(doubledColumn, total).ok, false);

  return { ok: checks.every((entry) => entry.ok), checks };
}
