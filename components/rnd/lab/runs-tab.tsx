"use client";

import type { LabInputView } from "@/components/rnd/lab/run-card";
import type { LabSourceChoice } from "@/components/rnd/lab/source-picker";
import { LabTakeBrowser } from "@/components/rnd/lab/take-browser/take-browser";

/**
 * RUNS: everything the Lab ever made, queued, running, finished or failed,
 * as the take browser (take-browser/take-browser.tsx): one search language
 * (words, `mode:i2v`, `starred`, `-status:failed`, dates…) that the facet rail
 * and the address bar edit too, a virtual grid of local-day sections read a
 * page at a time where the viewer looks, posters read from each take's own
 * file, and the open take docked beside the grid with its frames, its recipe
 * read from its receipt, its lineage and the artist's star, tags and note.
 *
 * An Upscale or Video → Video job is one take here too (owner, 2026-12-09: "it should be listed with all the other
 * files"): its first window stands for it in its day and under its tool, and opens the job with its before/after wipe
 * (take-browser/take-chain-job.tsx); its later windows are parts of one clip and stay out of the list.
 *
 * It used to be the newest 120 cards, each a `<video>` of the playable view
 * (58 players and 11 MB before anything was chosen), with "Older runs" paging
 * by `before=<createdAt>` (which skips every Run sharing an instant) while the
 * first page was re-read every 5 s and pushed the older pages' rows out.
 *
 * One sentence above it says what the tab is for and what to do first (owner, 2026-11-15: brand-new users must be
 * able to do everything here); it is static text, so the first paint is the server's (tests/lab-hydration-markup).
 */
export const LAB_RUNS_INTRO = "Everything you have made in the Lab, newest first: search or filter it, click a take to open it with the recipe that made it, and tick two to four takes to compare them side by side.";

export function LabRunsTab({
  query,
  onQueryChange,
  take,
  onTakeChange,
  onUseAsInput,
  onSendToVideo,
  onCompare,
  onCompareMany,
  onLadderMany,
  onSendClip,
  onVisualize,
}: {
  /** The search (`?q=`), held by the shell so a hand-off or Back keeps it. */
  query: string;
  onQueryChange: (query: string, commit: boolean) => void;
  /** The take open in the inspector (`?take=`). */
  take: string | null;
  onTakeChange: (runId: string | null, commit: boolean) => void;
  onUseAsInput: (input: LabInputView) => void;
  onSendToVideo?: (input: LabInputView) => void;
  /** Opens Compare with the Run this one varies or reproduces (A) and this one (B). */
  onCompare?: (a: string | null, b: string) => void;
  /** Opens Compare with two to four selected takes. */
  onCompareMany?: (runIds: readonly string[]) => void;
  /** Opens Ladders with one to four selected finished takes as its bases. */
  onLadderMany?: (runIds: readonly string[]) => void;
  /** A clip result sent to Upscale or Video → Video as its source. */
  onSendClip?: (tool: "upscale" | "v2v" | "retake" | "extend", choice: LabSourceChoice) => void;
  /** A finished take opened in Visualize. */
  onVisualize?: (runId: string) => void;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <p data-lab-intro="runs" className="max-w-4xl text-meta leading-relaxed text-fg/90">{LAB_RUNS_INTRO}</p>
      <LabTakeBrowser
        variant="library"
        syncUrl
        query={query}
        onQueryChange={onQueryChange}
        openTake={take}
        onOpenTake={onTakeChange}
        onUseAsInput={onUseAsInput}
        onSendToVideo={onSendToVideo}
        onCompare={onCompare}
        onCompareMany={onCompareMany}
        onLadderMany={onLadderMany}
        onSendClip={onSendClip}
        onVisualize={onVisualize}
      />
    </div>
  );
}
