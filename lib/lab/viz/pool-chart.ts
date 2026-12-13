import { POOL_HOLD_MS, poolColumn, poolReadingsAt, type PoolColumn, type PoolColumnState, type PoolCounter, type PoolSegmentId, type PoolSeries } from "@/lib/system/pool-ledger";

/**
 * THE POOL CHART'S GEOMETRY (pure, client-safe).
 *
 * One column per second on a vertical scale that starts at 0 and reaches
 * MemTotal, or past it when the owners alone pass it. The owners stack up
 * from 0 as the ledger's partition says; MemAvailable HANGS DOWN FROM THE
 * MemTotal LINE in every second, so its lower edge is where the guardian's
 * floors (measured down from MemTotal) are read, in an ACCOUNTING OPEN second
 * as in any other. Where the two meet in an open second, the stretch both
 * claim is its own band (poolDrawnBands). Every band keeps the height it was
 * read at: nothing is clamped and nothing covers a band opaquely.
 *
 * The HEIGHT IS FIXED, whatever the width and whatever the data: every lane
 * has a constant height, so a narrower window never makes the chart taller
 * and the page cannot loop between a scrollbar and a relayout (the stage-fit
 * rule, which a new chart must not break).
 */

export const POOL_CHART = Object.freeze({
  left: 58,
  right: 14,
  pinTop: 4,
  pinHeight: 22,
  plotTop: 30,
  plotHeight: 230,
  stripGap: 4,
  stripHeight: 8,
  laneGap: 6,
  laneHeight: 13,
  lanes: 2,
  axisHeight: 16,
});

export const POOL_PLOT_BOTTOM = POOL_CHART.plotTop + POOL_CHART.plotHeight;
export const POOL_STRIP_TOP = POOL_PLOT_BOTTOM + POOL_CHART.stripGap;
export const POOL_LANES_TOP = POOL_STRIP_TOP + POOL_CHART.stripHeight + POOL_CHART.laneGap;
export const POOL_AXIS_TOP = POOL_LANES_TOP + POOL_CHART.lanes * (POOL_CHART.laneHeight + 3);
export const POOL_CHART_HEIGHT = POOL_AXIS_TOP + POOL_CHART.axisHeight;

const GIB = 1024;

/* ------------------------------------------------------------ the drawing */

export type PoolDrawnId = PoolSegmentId | "overlap";

export interface PoolDrawnBand {
  readonly id: PoolDrawnId;
  readonly fromMb: number;
  readonly toMb: number;
}

/**
 * ONE SECOND'S BANDS AS THE CHART DRAWS THEM (a depiction of the ledger's
 * column, never a different reading of it).
 *
 * The owners (torch active, torch cache, ComfyUI's VmRSS) stack up from 0,
 * each at the height it was read. MemAvailable hangs DOWN from the MemTotal
 * line, at the height it was read, in every second that has a total: in a
 * second that closes that is where the ledger's own stacking puts it anyway
 * (the remainder fills the gap between), and in an ACCOUNTING OPEN second it
 * is where the guardian's floors, measured down from MemTotal, can still be
 * compared with it. Stacked on top of the owners instead, an open second's
 * MemAvailable would sit `overlapMb` too high, and a floor it cleared would
 * read as one it did not (review 2026-09-27, the BF16 d0 Run's 363 open
 * seconds).
 *
 * In an open second the owners' top and MemAvailable's lower edge pass each
 * other: the stretch between them is claimed by both, exactly `overlapMb`
 * tall, and is drawn as its own band, OVER the two (the chart paints it
 * translucent, so both show through). With no MemTotal there is no line to
 * hang MemAvailable from and no floor is drawn: the ledger's stacking is drawn
 * as it is.
 */
export function poolDrawnBands(column: PoolColumn, totalMb: number | null): PoolDrawnBand[] {
  const segments = column.segments.map((segment): PoolDrawnBand => ({ id: segment.id, fromMb: segment.fromMb, toMb: segment.toMb }));
  if (totalMb === null || column.state !== "open") return segments;
  const owners = segments.filter((band) => band.id !== "available");
  const ownersTop = owners.at(-1)?.toMb ?? 0;
  const available = column.bands.available;
  const edge = totalMb - (available ?? 0);
  const out = [...owners];
  if (available !== null && available > 0) out.push({ id: "available", fromMb: edge, toMb: totalMb });
  out.push({ id: "overlap", fromMb: edge, toMb: ownersTop });
  return out;
}

/** The instant MemAvailable's lower edge stands at, in MiB up the scale: MemTotal minus MemAvailable; null without either. */
export function poolAvailableEdgeMb(column: PoolColumn, totalMb: number | null): number | null {
  const available = column.bands.available;
  return totalMb === null || available === null ? null : totalMb - available;
}

export interface PoolDrawnSelftest {
  readonly ok: boolean;
  readonly checks: readonly { readonly name: string; readonly ok: boolean; readonly detail: string }[];
}

/** Every drawing check's name starts with this, so the page can say how many of the known answers are the drawing's. */
export const POOL_DRAWN_CHECK_PREFIX = "the drawing: ";

function fixtureColumn(values: Partial<Record<PoolCounter, number>>, totalMb: number): PoolColumn {
  const counters = Object.keys(values) as PoolCounter[];
  const series: PoolSeries = { writer: "memwatch", sourceName: "fixture.log", counters, holdMs: POOL_HOLD_MS, points: [{ tMs: 0, t1Ms: 0, samples: 1, values }] };
  return poolColumn(0, poolReadingsAt([series], 0), totalMb);
}

/**
 * THE DRAWING'S OWN KNOWN ANSWERS (invented numbers), run where the view is
 * built beside the ledger's and reported in the same self-test, so the page
 * draws a column only when the depiction still compares MemAvailable with
 * the floors the way its legend says. The open case is the
 * one that went wrong: MemAvailable at 40,000 of 100,000 MiB clears a 32 GiB
 * floor, and its lower edge must reach below that floor's line although the
 * owners reach above it.
 */
export function poolDrawnSelftest(): PoolDrawnSelftest {
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  const check = (name: string, got: unknown, want: unknown) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    checks.push({ name: `${POOL_DRAWN_CHECK_PREFIX}${name}`, ok, detail: ok ? "as expected" : `read ${JSON.stringify(got)}, expected ${JSON.stringify(want)}` });
  };
  const total = 100_000;
  const floorMb = 32 * GIB;
  const band = (bands: readonly PoolDrawnBand[], id: PoolDrawnId) => {
    const found = bands.find((entry) => entry.id === id);
    return found ? [found.fromMb, found.toMb] : null;
  };

  const closed = fixtureColumn({ comfyRssMb: 30_000, memAvailableMb: 50_000 }, total);
  check("a second that closes: MemAvailable hangs from MemTotal, as the ledger stacks it", [closed.state, band(poolDrawnBands(closed, total), "available")], ["closed", [50_000, 100_000]]);

  const open = fixtureColumn({ comfyRssMb: 80_000, memAvailableMb: 40_000 }, total);
  const drawn = poolDrawnBands(open, total);
  check("an open second: the owners from 0, MemAvailable hung from MemTotal at its read height, the stretch both claim as its own band",
    [open.state, band(drawn, "comfy-rss"), band(drawn, "available"), band(drawn, "overlap")],
    ["open", [0, 80_000], [60_000, 100_000], [60_000, 80_000]]);
  const overlap = drawn.find((entry) => entry.id === "overlap");
  check("the stretch both claim is exactly the overlap the ledger computed", overlap ? overlap.toMb - overlap.fromMb : null, open.overlapMb);
  const availableBand = drawn.find((entry) => entry.id === "available");
  check("MemAvailable (40,000 MiB) clears a 32 GiB floor, so its lower edge reaches below the floor's line although the owners reach above it",
    [availableBand !== undefined && availableBand.fromMb < total - floorMb, 80_000 > total - floorMb],
    [true, true]);

  const tight = fixtureColumn({ comfyRssMb: 90_000, memAvailableMb: 20_000 }, total);
  const tightBand = poolDrawnBands(tight, total).find((entry) => entry.id === "available");
  check("and one that does not clear it (20,000 MiB) stays above the line", [tight.state, tightBand !== undefined && tightBand.fromMb < total - floorMb], ["open", false]);

  return { ok: checks.every((entry) => entry.ok), checks };
}

/** The scale's top in MiB: MemTotal, or the tallest band as drawn when one passes it, rounded up to 16 GiB; 128 GiB with neither. */
export function poolScaleTopMb(columns: readonly PoolColumn[], totalMb: number | null): number {
  let top = totalMb ?? 0;
  for (const column of columns) {
    for (const band of poolDrawnBands(column, totalMb)) if (band.toMb > top) top = band.toMb;
  }
  if (top <= 0) top = 128 * GIB;
  return Math.ceil(top / (16 * GIB)) * 16 * GIB;
}

export interface PoolAxes {
  readonly width: number;
  readonly plotLeft: number;
  readonly plotRight: number;
  readonly plotWidth: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly topMb: number;
  x(ms: number): number;
  y(mb: number): number;
  /** The column index under an x (CSS px), clamped; -1 with no columns. */
  columnAt(x: number, columns: number): number;
}

export function poolAxes(width: number, startMs: number, endMs: number, topMb: number): PoolAxes {
  const plotLeft = POOL_CHART.left;
  const plotRight = Math.max(plotLeft + 1, width - POOL_CHART.right);
  const plotWidth = plotRight - plotLeft;
  const span = Math.max(1, endMs - startMs);
  return {
    width,
    plotLeft,
    plotRight,
    plotWidth,
    startMs,
    endMs,
    topMb,
    x: (ms: number) => plotLeft + ((Math.min(endMs, Math.max(startMs, ms)) - startMs) / span) * plotWidth,
    y: (mb: number) => POOL_PLOT_BOTTOM - (Math.max(0, Math.min(topMb, mb)) / topMb) * POOL_CHART.plotHeight,
    columnAt: (x: number, columns: number) => (columns <= 0 ? -1 : Math.max(0, Math.min(columns - 1, Math.floor(((x - plotLeft) / plotWidth) * columns)))),
  };
}

/** Gridlines every 16 GiB (32 when the scale passes 128 GiB), with their labels. */
export function poolTicks(topMb: number): { readonly mb: number; readonly label: string }[] {
  const step = (topMb > 128 * GIB ? 32 : 16) * GIB;
  const out: { mb: number; label: string }[] = [];
  for (let mb = 0; mb <= topMb + 1; mb += step) out.push({ mb, label: mb === 0 ? "0" : `${mb / GIB} GiB` });
  return out;
}

/** The theme token and fill each segment is drawn with. `hatch` segments are striped. */
export const POOL_SEGMENT_STYLE: Readonly<Record<PoolSegmentId, { readonly token: string; readonly alpha: number; readonly hatch: boolean; readonly label: string }>> = Object.freeze({
  "torch-active": { token: "--color-accent", alpha: 0.85, hatch: false, label: "torch active" },
  "torch-cache": { token: "--color-accent", alpha: 0.38, hatch: false, label: "torch cache (reserved, not active)" },
  "comfy-rss": { token: "--color-brand-violet", alpha: 0.7, hatch: false, label: "ComfyUI resident (VmRSS)" },
  unattributed: { token: "--color-warm", alpha: 0.85, hatch: true, label: "UNATTRIBUTED" },
  "not-read": { token: "--color-muted", alpha: 0.45, hatch: true, label: "not read" },
  available: { token: "--color-good", alpha: 0.32, hatch: false, label: "MemAvailable" },
});

/** The closure strip's colour for each state. */
export const POOL_STATE_STYLE: Readonly<Record<PoolColumnState, { readonly token: string; readonly alpha: number; readonly label: string }>> = Object.freeze({
  closed: { token: "--color-good", alpha: 0.75, label: "closes on MemTotal" },
  open: { token: "--color-danger", alpha: 0.95, label: "ACCOUNTING OPEN" },
  "not-read": { token: "--color-muted", alpha: 0.5, label: "MemAvailable not read" },
  "no-total": { token: "--color-line-strong", alpha: 0.6, label: "no MemTotal" },
  empty: { token: "--color-line", alpha: 0.35, label: "nothing read" },
});

/**
 * Time labels along the axis: at most one per `minGapPx`, on round steps
 * (10 s up to 1 h), so a label never overlaps its neighbour.
 */
export function poolTimeTicks(startMs: number, endMs: number, plotWidth: number, minGapPx = 84): number[] {
  const span = Math.max(1, endMs - startMs);
  const steps = [10, 15, 30, 60, 120, 300, 600, 900, 1_800, 3_600, 7_200].map((seconds) => seconds * 1000);
  const step = steps.find((candidate) => (candidate / span) * plotWidth >= minGapPx) ?? steps.at(-1)!;
  const out: number[] = [];
  for (let t = Math.ceil(startMs / step) * step; t <= endMs; t += step) out.push(t);
  return out;
}

/**
 * The second the readout opens on: the first open second with the largest
 * overlap, otherwise the second with the least MemAvailable, otherwise the
 * one with the most attributed. -1 with no columns.
 */
export function poolWorstColumn(columns: readonly PoolColumn[]): number {
  let best = -1;
  for (let index = 0; index < columns.length; index += 1) {
    const column = columns[index];
    if (column.state === "empty") continue;
    if (best === -1) { best = index; continue; }
    const current = columns[best];
    if (column.state === "open" || current.state === "open") {
      if (column.state === "open" && (current.state !== "open" || (column.overlapMb ?? 0) > (current.overlapMb ?? 0))) best = index;
      continue;
    }
    const a = column.readings.memAvailableMb?.mb;
    const b = current.readings.memAvailableMb?.mb;
    if (a !== undefined && (b === undefined || a < b)) { best = index; continue; }
    if (a === undefined && b === undefined && column.attributedMb > current.attributedMb) best = index;
  }
  return best;
}

/* ------------------------------------------------------------------ readout */

export interface PoolReadoutRow {
  readonly id: PoolSegmentId | "overlap";
  readonly label: string;
  /** MiB, or null: not read at this second. */
  readonly mb: number | null;
  readonly writer: "flight" | "memwatch" | "arithmetic" | null;
  readonly source: string | null;
  readonly note: string;
}

function timing(reading: { readonly dtMs: number; readonly bucketed: boolean } | null): string {
  if (!reading) return "not read at this second";
  if (reading.bucketed) return "a merged bucket of samples: its maximum";
  if (reading.dtMs === 0) return "sampled at this second";
  const seconds = Math.abs(reading.dtMs) / 1000;
  return `sampled ${seconds.toFixed(1)} s ${reading.dtMs < 0 ? "before" : "after"}`;
}

const COUNTER_WORDS: Readonly<Record<string, string>> = Object.freeze({
  torchReservedMb: "torch reserved",
  torchActiveMb: "torch active",
  comfyRssMb: "ComfyUI's VmRSS",
  memAvailableMb: "MemAvailable",
});

/**
 * The readout's five rows for one second, ALWAYS five (so the readout never
 * changes height): the three attributed owners, the remainder (unattributed,
 * not read, or the overlap of an open second) and MemAvailable, each with the
 * writer and source it came from.
 */
export function poolReadoutRows(column: PoolColumn): PoolReadoutRow[] {
  const torch = column.readings.torchReservedMb;
  const active = column.readings.torchActiveMb;
  const rss = column.readings.comfyRssMb;
  const available = column.readings.memAvailableMb;
  const unread = column.unread.map((counter) => COUNTER_WORDS[counter] ?? counter);
  const remainder: PoolReadoutRow = column.state === "closed"
    ? { id: "unattributed", label: "UNATTRIBUTED", mb: column.residualMb, writer: "arithmetic", source: null, note: `MemTotal minus every counter read${unread.length > 0 ? `; it includes what was not read here (${unread.join(", ")})` : ""}, the kernel, and every process no sampler read` }
    : column.state === "not-read"
      ? { id: "not-read", label: "not read", mb: column.residualMb, writer: "arithmetic", source: null, note: `MemTotal minus the counters read; MemAvailable was not read, so free memory is in here too (not read: ${unread.join(", ")})` }
      : column.state === "open"
        ? { id: "overlap", label: "ACCOUNTING OPEN", mb: column.overlapMb, writer: "arithmetic", source: null, note: "the counters read pass MemTotal by this much: at least this many MiB are counted by two counters at once" }
        : { id: "unattributed", label: "remainder", mb: null, writer: null, source: null, note: column.state === "no-total" ? "no MemTotal to close against" : "nothing was read at this second" };
  return [
    { id: "torch-active", label: "torch active", mb: column.bands["torch-active"], writer: active ? "flight" : null, source: active?.sourceName ?? null, note: timing(active) },
    { id: "torch-cache", label: "torch cache", mb: column.bands["torch-cache"], writer: torch ? "flight" : null, source: torch?.sourceName ?? null, note: torch ? `reserved ${Math.round(torch.mb).toLocaleString("en-US")} MiB minus active; ${timing(torch)}` : timing(null) },
    { id: "comfy-rss", label: "ComfyUI VmRSS", mb: column.bands["comfy-rss"], writer: rss ? "memwatch" : null, source: rss?.sourceName ?? null, note: timing(rss) },
    remainder,
    { id: "available", label: "MemAvailable", mb: column.bands.available, writer: available ? "memwatch" : null, source: available?.sourceName ?? null, note: timing(available) },
  ];
}
