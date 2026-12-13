/**
 * THE TAKE GRID'S GEOMETRY, AS ARITHMETIC (pure, client-safe).
 *
 * Nothing about a tile is measured: its size follows from the scroller's width,
 * the density and the column count, so a thousand tiles cost one ResizeObserver
 * and a binary search, and nothing reflows while posters load. The column count
 * moves only 24 px past a threshold (hysteresis), so a scrollbar appearing, or a
 * pane settling by a few pixels, never flips it back and forth. Sections are the
 * local days the facets counted, so the scrollbar covers the whole result from
 * the first paint and an unloaded day is exact skeletons, not a guess.
 */

export type LabTakeDensity = "S" | "M" | "L" | "List";

export const LAB_TAKE_GAP = 8;
export const LAB_TAKE_HEADER_H = 32;
export const LAB_TAKE_LIST_ROW_H = 56;
export const LAB_TAKE_HYSTERESIS = 24;
const MIN_TILE: Readonly<Record<Exclude<LabTakeDensity, "List">, number>> = { S: 160, M: 220, L: 320 };
/**
 * The caption under a poster: row 1 at S, rows 1–2 at M, rows 1–3 at L. 2 px
 * above, a 16 px facts row, 2 px, two 12 px lines of prompt, 2 px, a 16 px
 * marks row: S 18 of 24, M 44, L 62, exactly (the lines never clip).
 */
export const LAB_TAKE_CAPTION_H: Readonly<Record<Exclude<LabTakeDensity, "List">, number>> = { S: 24, M: 44, L: 62 };

/** How many columns fit `width` at `density` with every tile at least its minimum. */
function fit(width: number, min: number): number {
  return Math.max(1, Math.floor((width + LAB_TAKE_GAP) / (min + LAB_TAKE_GAP)));
}

/**
 * Columns for a width, holding `prev` until the width is 24 px past the
 * threshold that would change it (either way).
 */
export function columnsFor(width: number, density: LabTakeDensity, prev: number | null = null): number {
  if (density === "List") return 1;
  const min = MIN_TILE[density];
  /* A phone (under 640 px) always shows two columns at S and M: one take a screen is not browsing. */
  if (width < 640 && density !== "L" && width >= 2 * 140 + LAB_TAKE_GAP) return Math.max(2, fit(width, min));
  const exact = fit(width, min);
  if (prev === null || prev === exact || prev < 1) return exact;
  /* The width at which `prev` columns would exactly fit at the minimum. */
  const needed = (columns: number) => columns * min + (columns - 1) * LAB_TAKE_GAP;
  if (exact > prev) return width >= needed(exact) + LAB_TAKE_HYSTERESIS ? exact : Math.max(prev, fit(width - LAB_TAKE_HYSTERESIS, min));
  return width < needed(prev) - LAB_TAKE_HYSTERESIS ? exact : prev;
}

export function tileWidth(width: number, columns: number): number {
  return Math.max(1, (width - (columns - 1) * LAB_TAKE_GAP) / columns);
}

/** One row of tiles: the 16:9 media, its caption and the gap under it. A List row is 56 px. */
export function rowPitch(width: number, columns: number, density: LabTakeDensity): number {
  if (density === "List") return LAB_TAKE_LIST_ROW_H;
  return Math.round(tileWidth(width, columns) * 9 / 16) + LAB_TAKE_CAPTION_H[density] + LAB_TAKE_GAP;
}

export interface LabTakeSectionInput {
  readonly day: string;
  readonly count: number;
}

export interface LabTakeLayoutRow {
  readonly kind: "header" | "tiles";
  readonly section: number;
  /** For tiles: the index in the section of the row's first tile. */
  readonly first: number;
  /** For tiles: how many tiles the row holds. */
  readonly count: number;
}

export interface LabTakeLayout {
  readonly rows: readonly LabTakeLayoutRow[];
  /** offsets[i] is where row i starts; offsets[rows.length] is the total height. */
  readonly offsets: Float64Array;
  readonly total: number;
  readonly columns: number;
  readonly pitch: number;
  readonly headerH: number;
  /** The row each section's header is. */
  readonly sectionRow: readonly number[];
  readonly sections: readonly LabTakeSectionInput[];
}

export function layoutSections({ days, cols, pitch, headerH = LAB_TAKE_HEADER_H }: { days: readonly LabTakeSectionInput[]; cols: number; pitch: number; headerH?: number }): LabTakeLayout {
  const rows: LabTakeLayoutRow[] = [];
  const sectionRow: number[] = [];
  days.forEach((section, index) => {
    sectionRow.push(rows.length);
    rows.push({ kind: "header", section: index, first: 0, count: 0 });
    for (let first = 0; first < section.count; first += cols) rows.push({ kind: "tiles", section: index, first, count: Math.min(cols, section.count - first) });
  });
  const offsets = new Float64Array(rows.length + 1);
  let at = 0;
  rows.forEach((row, index) => {
    offsets[index] = at;
    at += row.kind === "header" ? headerH : pitch;
  });
  offsets[rows.length] = at;
  return { rows, offsets, total: at, columns: cols, pitch, headerH, sectionRow, sections: days };
}

/** The last row whose start is at or before `y` (binary search). */
export function rowAt(offsets: Float64Array, rowCount: number, y: number): number {
  let low = 0;
  let high = rowCount - 1;
  if (high < 0) return -1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (offsets[middle] <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The rows to mount for a viewport: the visible ones and `overscan` rows either side. */
export function visibleRange(layout: LabTakeLayout, scrollTop: number, viewportH: number, overscan = 2): { first: number; last: number } {
  const count = layout.rows.length;
  if (!count) return { first: 0, last: -1 };
  const top = Math.max(0, scrollTop);
  const first = rowAt(layout.offsets, count, top);
  const last = rowAt(layout.offsets, count, top + Math.max(0, viewportH) - 1);
  return { first: Math.max(0, first - overscan), last: Math.min(count - 1, last + overscan) };
}

/**
 * The rows the grid mounts: the visible ones and two either side (one at S,
 * where eight columns of overscan would pass the 80-tile budget at 1840x920).
 */
export function mountedRange(layout: LabTakeLayout, scrollTop: number, viewportH: number, density: LabTakeDensity): { first: number; last: number } {
  return visibleRange(layout, scrollTop, viewportH, density === "S" ? 1 : 2);
}

/** Where a take sits: its section and index there, or null. */
export interface LabTakeAnchor {
  readonly section: number;
  readonly index: number;
  /** How far the anchor's row start was below the viewport's top (px, may be negative). */
  readonly delta: number;
}

export function sectionIndexOf(layout: LabTakeLayout, day: string): number {
  return layout.sections.findIndex((section) => section.day === day);
}

/** The row of a tile. */
export function rowOfTile(layout: LabTakeLayout, section: number, index: number): number {
  const header = layout.sectionRow[section];
  if (header === undefined) return -1;
  return header + 1 + Math.floor(index / layout.columns);
}

/** The tile at a row and column, or null. */
export function tileAt(layout: LabTakeLayout, row: number, column: number): { section: number; index: number } | null {
  const entry = layout.rows[row];
  if (!entry || entry.kind !== "tiles" || column < 0 || column >= entry.count) return null;
  return { section: entry.section, index: entry.first + column };
}

/** The first tile row at or below the viewport's top, as an anchor to hold in place across a relayout. */
export function anchorOf(layout: LabTakeLayout, scrollTop: number): LabTakeAnchor | null {
  const count = layout.rows.length;
  if (!count) return null;
  let row = rowAt(layout.offsets, count, Math.max(0, scrollTop));
  while (row < count && layout.rows[row].kind !== "tiles") row += 1;
  if (row >= count) return null;
  const entry = layout.rows[row];
  return { section: entry.section, index: entry.first, delta: layout.offsets[row] - scrollTop };
}

/**
 * The scrollTop that keeps `anchor` (a tile of the previous layout, found in the
 * next one by `locate`) exactly where it was in the viewport. Used for column
 * changes, facet re-reads, a section whose loaded count disagrees with its facet
 * count, and new takes merged above. Null anchor (the top): 0.
 */
export function anchorScroll(prev: LabTakeLayout, next: LabTakeLayout, anchor: LabTakeAnchor | null, locate: (section: number, index: number) => { section: number; index: number } | null = (section, index) => ({ section: sectionIndexOf(next, prev.sections[section]?.day ?? "") , index })): number {
  if (!anchor) return 0;
  const found = locate(anchor.section, anchor.index);
  if (!found || found.section < 0) return 0;
  const row = rowOfTile(next, found.section, Math.min(found.index, Math.max(0, (next.sections[found.section]?.count ?? 1) - 1)));
  if (row < 0) return 0;
  return Math.max(0, Math.min(next.offsets[row] - anchor.delta, Math.max(0, next.total)));
}

export interface LabTakeDayTick {
  readonly day: string;
  readonly section: number;
  /** 0..1 down the rail. */
  readonly position: number;
  readonly count: number;
}

/** One tick per section on the day rail, at its header's share of the total height. */
export function dayRailTicks(layout: LabTakeLayout): LabTakeDayTick[] {
  if (!layout.total) return [];
  return layout.sections.map((section, index) => ({ day: section.day, section: index, count: section.count, position: layout.offsets[layout.sectionRow[index]] / layout.total }));
}

/** Where a flat index (the whole result, in order) sits: its section and index there. */
export function locateFlat(layout: LabTakeLayout, flat: number): { section: number; index: number } | null {
  let left = flat;
  for (let section = 0; section < layout.sections.length; section += 1) {
    if (left < layout.sections[section].count) return { section, index: left };
    left -= layout.sections[section].count;
  }
  return null;
}

/** The flat index of a tile. */
export function flatIndexOf(layout: LabTakeLayout, section: number, index: number): number {
  let flat = index;
  for (let at = 0; at < section; at += 1) flat += layout.sections[at].count;
  return flat;
}
