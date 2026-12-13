"use client";

import type { ReactNode } from "react";
import { LAB_TAKE_GAP, type LabTakeLayout } from "@/lib/lab/lab-take-layout";

/**
 * THE VIRTUAL GRID: only the rows in (or near) the view are mounted, each at
 * its computed offset, inside a box as tall as the whole result, so the
 * scrollbar covers every take from the first paint and nothing is measured.
 * A row of tiles is a CSS grid of `columns` equal tracks; a day's header is a
 * 32 px row of its own, and the day the view is in is also held at the top of
 * the scroller (opaque: tiles scroll under it). `role="grid"` with the whole
 * result's row count, rows and cells, a roving tab stop (one tile is tabbable:
 * the focused one) and a polite live region for what the keys did.
 */

export function LabTakeGrid({
  layout,
  range,
  label,
  renderTile,
  renderHeader,
  stickySection,
  announce,
  windowScroll,
}: {
  layout: LabTakeLayout;
  range: { readonly first: number; readonly last: number };
  label: string;
  renderTile: (section: number, index: number) => ReactNode;
  renderHeader: (section: number, sticky: boolean) => ReactNode;
  /** The section the view's top is in, held at the top of the scroller; null at the very top. */
  stickySection: number | null;
  /** What the last key did, said to assistive tech. */
  announce: string;
  /** Below stage-fit the page scrolls, so the held header sits under the app's header. */
  windowScroll: boolean;
}) {
  const rows: ReactNode[] = [];
  for (let at = range.first; at <= range.last; at += 1) {
    const entry = layout.rows[at];
    if (!entry) continue;
    const top = layout.offsets[at];
    if (entry.kind === "header") {
      rows.push(
        <div key={`h:${layout.sections[entry.section]?.day}`} role="row" aria-rowindex={at + 1} className="absolute inset-x-0" style={{ top, height: layout.headerH }}>
          {renderHeader(entry.section, false)}
        </div>,
      );
      continue;
    }
    rows.push(
      <div
        key={`r:${layout.sections[entry.section]?.day}:${entry.first}`}
        role="row"
        aria-rowindex={at + 1}
        className="absolute inset-x-0 grid"
        style={{ top, height: layout.pitch - LAB_TAKE_GAP, gap: LAB_TAKE_GAP, gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: entry.count }, (_, column) => <div key={entry.first + column} className="min-w-0">{renderTile(entry.section, entry.first + column)}</div>)}
      </div>,
    );
  }
  return (
    <>
      {stickySection !== null && (
        <div className={windowScroll ? "sticky top-(--header-h) z-10 h-0" : "sticky top-0 z-10 h-0"}>
          <div data-take-day-held className="absolute inset-x-0 top-0 bg-bg" style={{ height: layout.headerH }}>
            {renderHeader(stickySection, true)}
          </div>
        </div>
      )}
      <div role="grid" aria-label={label} aria-rowcount={layout.rows.length} aria-colcount={layout.columns} className="relative" style={{ height: layout.total }}>
        {rows}
      </div>
      <p aria-live="polite" className="sr-only">{announce}</p>
    </>
  );
}
