"use client";

import { memo, type MouseEvent as ReactMouseEvent } from "react";
import { cn } from "@/lib/utils";
import { ACCENT_WASH, MEDIA_TILE } from "@/components/ui/primitives";
import { LAB_STATUS_TONE, labTakeLane, labTakeShortPackage } from "@/lib/lab/lab-take-lanes";
import { labTakeCaptionText, type LabTakeTerm } from "@/lib/lab/lab-take-query";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import { LabTakePoster, type LabPosterRest } from "@/components/rnd/lab/take-browser/take-poster";
import { LAB_TAKE_TONE_CHIP, LabTakeHighlighted, labAgeText, labDurationText } from "@/components/rnd/lab/take-browser/take-tile";

/**
 * ONE TAKE AS A 56 px ROW (the List density): a 96×54 poster, then its status,
 * id, tool, lane, engine, the seed it was asked for, its age and render time,
 * star and tags, and the prompt with the searched words marked. The poster is
 * the resting cell; nothing is drawn on it.
 */

export interface LabTakeListRowProps {
  readonly row: LabTakeRow | undefined;
  readonly focused: boolean;
  readonly selected: boolean;
  readonly open: boolean;
  readonly stale: boolean;
  readonly rest: LabPosterRest;
  readonly terms: readonly LabTakeTerm[];
  readonly now: number | null;
  readonly ineligible?: string | null;
  readonly onActivate: (runId: string, how: { readonly toggle: boolean; readonly range: boolean; readonly double: boolean }) => void;
  readonly onToggleSelect: (runId: string, range: boolean) => void;
}

function TakeListRow({ row, focused, selected, open, stale, rest, terms, now, ineligible = null, onActivate, onToggleSelect }: LabTakeListRowProps) {
  if (!row) return <div role="gridcell" aria-busy="true" data-take-skeleton className="flex h-[54px] items-center gap-2"><div className={cn("h-[54px] w-24 shrink-0", MEDIA_TILE)} /></div>;
  const lane = labTakeLane(row.mode, row.packageId);
  const picture = row.status === "succeeded" && row.output !== null;
  const rendered = row.startedAt && row.finishedAt ? labDurationText(Date.parse(row.finishedAt) - Date.parse(row.startedAt)) : null;
  const click = (event: ReactMouseEvent<HTMLDivElement>) => onActivate(row.runId, { toggle: event.metaKey || event.ctrlKey, range: event.shiftKey, double: event.detail >= 2 });
  return (
    <div
      role="gridcell"
      data-take-tile={row.runId}
      aria-selected={selected}
      tabIndex={focused ? 0 : -1}
      title={ineligible ?? undefined}
      onClick={click}
      className={cn(
        "flex h-[54px] min-w-0 cursor-pointer items-center gap-2 rounded-md pr-2",
        focused ? "outline-2 outline-offset-1 outline-accent" : "outline-none",
        selected && ACCENT_WASH,
        open && "border-l-2 border-accent",
        (stale || ineligible) && "opacity-50",
      )}
    >
      <div data-take-media className={cn("flex h-[54px] w-24 shrink-0 items-center justify-center overflow-hidden", MEDIA_TILE)}>
        {picture
          ? <LabTakePoster runId={row.runId} mode={row.mode} rest={rest} alt={`${row.mode} take ${row.runId.slice(0, 8)}`} />
          : <span className={cn("text-3xs uppercase tracking-wider", LAB_STATUS_TONE[row.status] ?? "text-muted")}>{row.status}</span>}
      </div>
      <button
        type="button"
        aria-pressed={selected}
        aria-label={selected ? `Unselect ${row.runId.slice(0, 8)}` : `Select ${row.runId.slice(0, 8)}`}
        onClick={(event) => { event.stopPropagation(); onToggleSelect(row.runId, event.shiftKey); }}
        className={cn("focusable inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm border text-[0.5rem] leading-none", selected ? "border-accent bg-accent text-bg" : "border-line-strong text-transparent hover:text-muted")}
      >
        ✓
      </button>
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-0.5">
        <p className="flex min-w-0 items-center gap-1.5 text-2xs text-muted">
          <span className={cn("shrink-0 uppercase tracking-wider", LAB_STATUS_TONE[row.status] ?? "text-muted")}>{row.status}</span>
          <span className="shrink-0 font-mono text-fg/80">{row.runId.slice(0, 8)}</span>
          <span className="shrink-0">{row.mode}</span>
          <span className={cn("shrink-0 truncate rounded border px-1 text-3xs font-semibold uppercase tracking-wider", LAB_TAKE_TONE_CHIP[lane.tone])}>{lane.chip}</span>
          <span className="min-w-0 shrink-[1000] truncate font-mono">{labTakeShortPackage(row.packageId)}</span>
          <span className="shrink-0 font-mono tabular-nums">seed {row.seed}</span>
          {now !== null && <span className="shrink-0 tabular-nums">{labAgeText(row.createdAt, now)}</span>}
          {rendered && <span className="shrink-0 tabular-nums">{rendered}</span>}
          {row.starred && <span className="shrink-0 text-warm">★</span>}
          {row.tags.slice(0, 3).map((tag) => <span key={tag} className="shrink-0 text-accent/90">#{tag}</span>)}
        </p>
        <p className="truncate text-meta text-fg/85">
          {stale ? <span className="text-warm">no longer matches · </span> : null}
          {(() => {
            const caption = labTakeCaptionText(row.promptPreview, terms);
            return <>{row.promptCut.start || caption.cutStart ? "…" : ""}<LabTakeHighlighted text={caption.text} terms={terms} /></>;
          })()}
        </p>
      </div>
    </div>
  );
}

export const LabTakeListRow = memo(TakeListRow);
