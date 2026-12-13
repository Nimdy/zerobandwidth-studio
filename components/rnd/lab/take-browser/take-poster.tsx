"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { useLabPoster } from "@/components/rnd/lab/take-browser/use-lab-poster";

/**
 * A TAKE'S POSTER IN A 16:9 BOX: one cell of its nine-cell sprite (a clip) or
 * the picture (a still), and nothing drawn on it. The cell shown is moved by a
 * transform on the one image (the compositor's work, no request), so hover
 * scrub and `,` `.` cost nothing. At rest an i2v take shows its LAST frame
 * (frame 0 is only the start picture it was given) and every other clip its
 * middle; the Runs toolbar can rest every clip on its first, middle or last.
 * A poster that could not be drawn says why in words, in the box: "file gone"
 * (410) keeps the receipt's promise, and an error is the route's own sentence.
 *
 * A poster still being drawn is DRAWN AS DRAWING (review, 2026-09-28: a first
 * skim of history was screens of blank boxes, the same empty box as a day not
 * read yet, so it read as broken): a soft pulse (still under reduced motion)
 * with the take's kind, ▶ or ▣, faint in its middle. A tile outside the view
 * (the rows mounted either side of it) waits (`wait`) until the scroll rests,
 * so the posters in view are asked for, and decoded, first; once asked, a
 * poster is never dropped by the next scroll (only by its tile leaving).
 */

export type LabPosterRest = "auto" | "first" | "mid" | "last";

export function labRestingCell(mode: string, rest: LabPosterRest): number {
  if (rest === "first") return 0;
  if (rest === "mid") return 4;
  if (rest === "last") return 8;
  return mode === "i2v" ? 8 : 4;
}

export function LabTakePoster({
  runId,
  mode,
  width = 320,
  rest = "auto",
  cell = null,
  alt,
  className,
  wait = false,
}: {
  runId: string;
  mode: string;
  width?: 320 | 640;
  rest?: LabPosterRest;
  /** A cell to show instead of the resting one (hover scrub, `,` `.`). */
  cell?: number | null;
  alt: string;
  className?: string;
  /** Not asked for yet (a tile outside the view while the grid scrolls); one already held is still shown. */
  wait?: boolean;
}) {
  /* `wait` only delays the first ask: once a tile has asked, a scroll that starts again never aborts its answer. */
  const [askedFor, setAskedFor] = useState<string | null>(wait ? null : runId);
  useEffect(() => { if (!wait) setAskedFor(runId); }, [wait, runId]);
  const poster = useLabPoster(runId, width, askedFor === runId || !wait);
  if (poster.state === "ready" && poster.src) {
    if (poster.cells > 1) {
      const shown = Math.max(0, Math.min(poster.cells - 1, cell ?? labRestingCell(mode, rest)));
      return (
        <span data-take-poster="sprite" data-cell={shown} className={cn("relative block h-full w-full overflow-hidden", className)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={poster.src} alt={alt} draggable={false} className="absolute left-0 top-0 h-full w-[900%] max-w-none select-none" style={{ transform: `translateX(-${(shown * 100) / poster.cells}%)` }} />
        </span>
      );
    }
    // eslint-disable-next-line @next/next/no-img-element
    return <img data-take-poster="still" src={poster.src} alt={alt} draggable={false} className={cn("h-full w-full object-contain", className)} />;
  }
  if (poster.state === "gone") return <span data-take-poster="gone" className="px-2 text-center text-2xs uppercase tracking-wider text-muted">file gone · receipt kept</span>;
  if (poster.state === "error") return <span data-take-poster="error" title={poster.error ?? undefined} className="line-clamp-2 px-2 text-center text-2xs text-danger">{poster.error}</span>;
  return (
    <span data-take-poster={wait ? "waiting" : "loading"} aria-hidden className="pointer-events-none flex h-full w-full items-center justify-center bg-panel-2 motion-safe:animate-pulse">
      <span className="text-sm leading-none text-muted/50">{mode === "image" ? "▣" : "▶"}</span>
    </span>
  );
}
