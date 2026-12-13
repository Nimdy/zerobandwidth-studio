"use client";

import { memo, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/lib/utils";
import { ACCENT_WASH, MEDIA_TILE } from "@/components/ui/primitives";
import { isLabTerminal } from "@/lib/lab/lab-view";
import { LAB_STATUS_TONE, labTakeLane, labTakeTilePackage } from "@/lib/lab/lab-take-lanes";
import { labTakeCaptionText, labTakeHighlight, type LabTakeTerm } from "@/lib/lab/lab-take-query";
import type { LabTakeDensity } from "@/lib/lab/lab-take-layout";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import { LabTakePoster, type LabPosterRest } from "@/components/rnd/lab/take-browser/take-poster";
import { LabTileLive } from "@/components/rnd/lab/lab-run-live";

/**
 * ONE TAKE IN THE RUNS BROWSER: its poster, and under it a caption of fixed
 * rows. NOTHING IS DRAWN ON THE PICTURE: status, lane, seed, star and the
 * select box are in the caption, because the corners and edges are where extra
 * figures hide (AGENTS.md). Its size is arithmetic (the grid gives it), so a
 * poster arriving never moves anything, and it never holds a <video>: a take
 * plays only once it is opened (the inspector, Quick look).
 *
 * The pointer's x picks a cell of the sprite (only with a fine pointer), so a
 * clip scrubs under the cursor with no request; `,` and `.` do the same for
 * the focused tile. A take is honest about where it is: queued, running (with
 * its time, counted after mount), FAILED with its first two lines, STOPPED,
 * succeeded with no output, its file gone, a break-test that is never a
 * result, or no longer matching the search.
 */

export const LAB_TAKE_TONE_CHIP: Readonly<Record<string, string>> = Object.freeze({
  danger: "border-danger/50 bg-danger/10 text-danger",
  warm: "border-warm/50 bg-warm/10 text-warm",
  accent: "border-accent/40 bg-accent/10 text-accent",
  violet: "border-brand-violet/50 bg-brand-violet/15 text-fg",
  muted: "border-line text-muted",
  good: "border-good/40 bg-good/10 text-good",
});

/** "2m 14s", "1h 3m", "38s". */
export function labDurationText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** How long ago, coarsely: "5m", "3h", "2d". */
export function labAgeText(fromIso: string, now: number): string {
  const ms = Math.max(0, now - Date.parse(fromIso));
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function LabTakeHighlighted({ text, terms, className }: { text: string; terms: readonly LabTakeTerm[]; className?: string }) {
  return (
    <span className={className}>
      {labTakeHighlight(text, terms).map((segment, index) => (segment.hit
        ? <mark key={index} className="rounded-sm bg-accent/25 px-0.5 text-fg">{segment.text}</mark>
        : <span key={index}>{segment.text}</span>))}
    </span>
  );
}

export interface LabTakeTileProps {
  readonly row: LabTakeRow | undefined;
  readonly density: Exclude<LabTakeDensity, "List">;
  readonly mediaH: number;
  readonly captionH: number;
  readonly focused: boolean;
  readonly selected: boolean;
  readonly open: boolean;
  readonly stale: boolean;
  readonly rest: LabPosterRest;
  /** The focused tile's keyboard scrub (`,` `.`), or null. */
  readonly cell: number | null;
  readonly terms: readonly LabTakeTerm[];
  /** For a running take's time and the L caption's age: null before mount. */
  readonly now: number | null;
  /** A picker's reason this take cannot be chosen, or null. */
  readonly ineligible?: string | null;
  readonly scrub: boolean;
  /** Outside the view while the grid scrolls: its poster is asked for once the scroll rests (the view's first). */
  readonly waitPoster?: boolean;
  readonly onActivate: (runId: string, how: { readonly toggle: boolean; readonly range: boolean; readonly double: boolean }) => void;
  readonly onToggleSelect: (runId: string, range: boolean) => void;
}

function MediaState({ row, now }: { row: LabTakeRow; now: number | null }) {
  const tone = LAB_STATUS_TONE[row.status] ?? "text-muted";
  if (!isLabTerminal(row.status)) {
    if (row.status === "running") {
      /* What it is doing, as it goes (owner, 2026-12-06): the running tile no longer reads as a dead box. */
      return now === null ? <span className={cn("text-2xs uppercase tracking-wider", tone)}>running</span> : <LabTileLive runId={row.runId} startedAt={row.startedAt} />;
    }
    return <span className={cn("text-2xs uppercase tracking-wider", tone)}>{row.status}…</span>;
  }
  if (row.status === "failed") {
    const lines = (row.lastError ?? "no error recorded").split("\n").slice(0, 2).join(" ");
    return (
      <span className="flex max-w-full flex-col items-center gap-0.5 px-2 text-center" title={row.lastError ?? undefined}>
        <span className="text-2xs font-semibold uppercase tracking-wider text-danger">FAILED</span>
        <span className="line-clamp-2 text-2xs leading-snug text-danger/90">{lines}</span>
      </span>
    );
  }
  if (row.status === "stopped") return <span className="text-2xs uppercase tracking-wider text-muted">STOPPED · no picture</span>;
  return <span className="text-2xs uppercase tracking-wider text-warm">succeeded · no output</span>;
}

function TakeTile({
  row, density, mediaH, captionH, focused, selected, open, stale, rest, cell, terms, now, ineligible = null, scrub, waitPoster = false, onActivate, onToggleSelect,
}: LabTakeTileProps) {
  const [hoverCell, setHoverCell] = useState<number | null>(null);
  if (!row) {
    return (
      <div role="gridcell" aria-busy="true" data-take-skeleton className="min-w-0">
        <div className={MEDIA_TILE} style={{ height: mediaH }} />
        <div style={{ height: captionH }} />
      </div>
    );
  }
  const lane = labTakeLane(row.mode, row.packageId);
  const caption = labTakeCaptionText(row.promptPreview, terms);
  const clip = row.status === "succeeded" && row.output?.mediaKind === "video";
  const picture = row.status === "succeeded" && row.output !== null;
  const shownCell = hoverCell ?? cell;
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!scrub || !clip || event.pointerType !== "mouse") return;
    const box = event.currentTarget.getBoundingClientRect();
    const next = Math.max(0, Math.min(8, Math.floor(((event.clientX - box.left) / Math.max(1, box.width)) * 9)));
    if (next !== hoverCell) setHoverCell(next);
  };
  const click = (event: ReactMouseEvent<HTMLDivElement>) => onActivate(row.runId, { toggle: event.metaKey || event.ctrlKey, range: event.shiftKey, double: event.detail >= 2 });
  const id8 = row.runId.slice(0, 8);
  return (
    <div
      role="gridcell"
      data-take-tile={row.runId}
      aria-selected={selected}
      aria-label={`${row.mode} take ${id8}, ${row.status}${row.starred ? ", starred" : ""}`}
      tabIndex={focused ? 0 : -1}
      title={ineligible ?? undefined}
      onClick={click}
      className={cn(
        "group/tile min-w-0 cursor-pointer rounded-md",
        focused ? "outline-2 outline-offset-2 outline-accent" : "outline-none",
        (stale || ineligible) && "opacity-50",
      )}
    >
      <div
        data-take-media
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHoverCell(null)}
        className={cn("relative flex items-center justify-center overflow-hidden", MEDIA_TILE)}
        style={{ height: mediaH }}
      >
        {picture
          ? <LabTakePoster runId={row.runId} mode={row.mode} rest={rest} cell={clip ? shownCell : null} wait={waitPoster} alt={`${row.mode} take ${id8}`} className="h-full w-full" />
          : <MediaState row={row} now={now} />}
      </div>
      <div
        data-take-caption
        className={cn("flex min-w-0 flex-col gap-0.5 overflow-hidden rounded-b-md px-1 pt-0.5", selected && ACCENT_WASH, open && "border-l-2 border-accent pl-1.5")}
        style={{ height: captionH }}
      >
        <div className="flex h-4 min-w-0 shrink-0 items-center gap-1 text-2xs leading-4 text-muted">
          <button
            type="button"
            aria-pressed={selected}
            aria-label={selected ? `Unselect ${id8}` : `Select ${id8}`}
            onClick={(event) => { event.stopPropagation(); onToggleSelect(row.runId, event.shiftKey); }}
            className={cn("focusable inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm border text-[0.5rem] leading-none", selected ? "border-accent bg-accent text-bg" : "border-line-strong text-transparent hover:text-muted")}
          >
            ✓
          </button>
          {row.status !== "succeeded" && <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full bg-current", LAB_STATUS_TONE[row.status] ?? "text-muted")} />}
          <span title={row.packageId} className={cn("min-w-8 shrink truncate rounded border px-1 text-3xs font-semibold uppercase leading-3.5 tracking-wider", LAB_TAKE_TONE_CHIP[lane.tone], lane.lane === "breaktest" ? "max-w-[11rem]" : "max-w-[7rem]")}>{lane.chip}</span>
          {/* An image engine's chip already says it is a still, so its tool is not repeated; its package
              slot says which graph ran (words, or an edit of 1-3 pictures), every other lane its package.
              The package only takes the room left (basis 0) and the chip shrinks only when that is gone,
              so the seed is never cut: a clipped 1300866729 reads as another whole number. (Shrink
              factors alone put an ellipsis on "i2v" for a subpixel share.) */}
          {lane.lane !== "image" && <span className="shrink-0">{row.mode}</span>}
          <span title={row.packageId} className="min-w-0 flex-1 truncate font-mono">{labTakeTilePackage(row.mode, row.packageId)}</span>
          <span className="ml-auto shrink-0 font-mono tabular-nums" title="the seed the Run was asked for; the receipt holds the one that ran">{row.seed}</span>
          {row.starred && <span className="shrink-0 text-warm" aria-label="starred">★</span>}
        </div>
        {density !== "S" && (
          <p className="line-clamp-2 min-w-0 shrink-0 break-words text-meta leading-3 text-fg/85">
            {stale ? <span className="text-warm">no longer matches · </span> : null}
            {row.promptCut.start || caption.cutStart ? "…" : ""}
            <LabTakeHighlighted text={caption.text} terms={terms} />
            {row.promptCut.end ? "…" : ""}
          </p>
        )}
        {density === "L" && (
          <p className="flex h-4 min-w-0 shrink-0 items-center gap-1.5 truncate text-2xs leading-4 text-muted">
            {row.tags.slice(0, 3).map((tag) => <span key={tag} className="truncate text-accent/90">#{tag}</span>)}
            {row.hasNote && <span title="has a note">✎</span>}
            {row.relation && <span>{row.relation === "retry-of" ? "reproduction" : `varied ${row.variedKnob ?? "one knob"}`}</span>}
            {row.children > 0 && <span>{row.children} variant{row.children === 1 ? "" : "s"}</span>}
            {row.verdicts > 0 && <span>{row.verdicts} verdict{row.verdicts === 1 ? "" : "s"}</span>}
            {now !== null && <span className="ml-auto shrink-0 tabular-nums">{labAgeText(row.createdAt, now)}</span>}
          </p>
        )}
      </div>
    </div>
  );
}

export const LabTakeTile = memo(TakeTile);
