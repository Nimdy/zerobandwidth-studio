"use client";

import { useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import { PINNED_2, buttonClass } from "@/components/ui/primitives";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import { LabTakePoster } from "@/components/rnd/lab/take-browser/take-poster";

/**
 * THE SELECTION TRAY, docked at the foot of the grid (above the radio bar on
 * a phone): how many are chosen, how many of them the search now hides, a
 * mini poster of each, and what can be done with them. Compare takes two to
 * four; Ladder one to four finished takes on one package, and says the
 * mismatch otherwise; Star, Unstar and Tag… write one PATCH per take, in
 * order, with progress, and stop at the first refusal, which is shown word for
 * word with its Run (Tag… first reads every selected take's own tags, so a
 * take this page never loaded keeps them). Nothing is retried. Clear empties
 * the selection.
 *
 * Delete… opens the delete dialog for the selection (the Trash: nothing is
 * removed until it is emptied). In the Trash the tray offers Restore (at once,
 * nothing was removed) and Delete permanently… (the dialog again, with what
 * goes and what stays), and leaves ladders, stars and tags to the live takes.
 */

export const LAB_TAKE_COMPARE_MAX = 4;
export const LAB_TAKE_LADDER_MAX = 4;

export function labCompareRefusal(count: number): string | null {
  if (count < 2) return "Compare needs two to four takes.";
  if (count > LAB_TAKE_COMPARE_MAX) return `Compare shows at most ${LAB_TAKE_COMPARE_MAX} takes; ${count} are selected.`;
  return null;
}

export function labLadderRefusal(rows: readonly (LabTakeRow | undefined)[], max = LAB_TAKE_LADDER_MAX): string | null {
  if (rows.length < 1) return "A ladder starts from one to four finished takes.";
  if (rows.length > max) return `A ladder starts from at most ${max} takes; ${rows.length} are selected.`;
  if (rows.some((row) => !row)) return "Some selected takes are not loaded; open their day to read them first.";
  const unfinished = rows.filter((row) => row!.status !== "succeeded");
  if (unfinished.length) return `${unfinished.map((row) => row!.runId.slice(0, 8)).join(", ")} ${unfinished.length === 1 ? "is" : "are"} not a finished take.`;
  const packages = [...new Set(rows.map((row) => row!.packageId))];
  if (packages.length > 1) return `A ladder steps one package's levers; these ran ${packages.join(" and ")}.`;
  return null;
}

export function LabTakeTray({
  ids,
  rowOf,
  hidden,
  unknown = 0,
  progress,
  message,
  onCompare,
  onLadder,
  onStar,
  onTag,
  onClear,
  trash = false,
  onDelete,
  onRestore,
  onPurge,
  className,
}: {
  ids: readonly string[];
  rowOf: (runId: string) => LabTakeRow | undefined;
  hidden: number;
  /** Selected takes whose rows are not read yet (they are being read; Tag… reads every one fresh anyway). */
  unknown?: number;
  progress: string | null;
  message: string | null;
  onCompare?: (ids: readonly string[]) => void;
  onLadder?: (ids: readonly string[]) => void;
  onStar?: (starred: boolean) => void;
  onTag?: (tag: string) => void;
  onClear: () => void;
  /** The Trash is what is listed: Restore and Delete permanently instead of Delete, no ladder, star or tag. */
  trash?: boolean;
  onDelete?: (ids: readonly string[]) => void;
  onRestore?: (ids: readonly string[]) => void;
  onPurge?: (ids: readonly string[]) => void;
  className?: string;
}) {
  const [tagging, setTagging] = useState(false);
  const [tag, setTag] = useState("");
  if (!ids.length) return null;
  const rows = ids.map(rowOf);
  const compareRefusal = labCompareRefusal(ids.length);
  const ladderRefusal = labLadderRefusal(rows);
  const busy = progress !== null;
  const allStarred = rows.every((row) => row?.starred);
  const submitTag = () => {
    const value = tag.trim();
    if (!value || !onTag) return;
    onTag(value);
    setTag("");
    setTagging(false);
  };
  const tagKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") { event.preventDefault(); submitTag(); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setTagging(false); }
  };
  return (
    <div role="region" aria-label="Selected takes" data-take-tray className={cn(PINNED_2, "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 shadow-2xl", className)}>
      <span className="text-meta font-semibold text-fg">{ids.length} selected</span>
      {hidden > 0 && <span className="text-2xs text-warm">{hidden} hidden by the search</span>}
      {unknown > 0 && <span className="text-2xs text-muted">{unknown} not read yet</span>}
      <span className="flex min-w-0 items-center gap-0.5 overflow-hidden">
        {ids.slice(0, 6).map((runId, index) => {
          const row = rows[index];
          return (
            <span key={runId} title={runId.slice(0, 8)} className="flex h-6 w-10 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-bg ring-1 ring-inset ring-line">
              {row && row.status === "succeeded" && row.output ? <LabTakePoster runId={runId} mode={row.mode} alt="" /> : <span className="font-mono text-3xs text-muted">{runId.slice(0, 4)}</span>}
            </span>
          );
        })}
        {ids.length > 6 && <span className="text-2xs text-muted">+{ids.length - 6}</span>}
      </span>
      <span className="ml-auto flex flex-wrap items-center gap-1">
        {onCompare && <button type="button" onClick={() => onCompare(ids)} disabled={busy || compareRefusal !== null} title={compareRefusal ?? "Open these in Compare"} className={buttonClass("subtle", "xs")}>Compare</button>}
        {onLadder && !trash && <button type="button" onClick={() => onLadder(ids)} disabled={busy || ladderRefusal !== null} title={ladderRefusal ?? "Start a ladder from these"} className={buttonClass("subtle", "xs")}>Ladder</button>}
        {onStar && !trash && <button type="button" onClick={() => onStar(!allStarred)} disabled={busy} className={buttonClass("ghost", "xs")}>{allStarred ? "☆ Unstar" : "★ Star"}</button>}
        {onTag && !trash && (tagging ? (
          <input autoFocus aria-label="Tag to add to every selected take" value={tag} maxLength={40} onChange={(event) => setTag(event.target.value)} onKeyDown={tagKey} onBlur={() => { if (!tag.trim()) setTagging(false); }} placeholder="tag, then Enter" className="focusable h-6 w-28 rounded border border-line bg-panel-2 px-1.5 text-2xs text-fg placeholder:text-muted" />
        ) : (
          <button type="button" onClick={() => setTagging(true)} disabled={busy} className={buttonClass("ghost", "xs")}>Tag…</button>
        ))}
        {trash && onRestore && <button type="button" data-take-tray-restore onClick={() => onRestore(ids)} disabled={busy} title="Put these back where they were (nothing was removed)" className={buttonClass("subtle", "xs")}>Restore</button>}
        {trash && onPurge && <button type="button" data-take-tray-purge onClick={() => onPurge(ids)} disabled={busy} title="Delete these and everything that goes with them, for good (the dialog says what)" className={buttonClass("danger", "xs")}>Delete permanently…</button>}
        {!trash && onDelete && <button type="button" data-take-tray-delete onClick={() => onDelete(ids)} disabled={busy} title="Move these to the Trash (Delete key); nothing is removed until the Trash is emptied" className={buttonClass("danger", "xs")}>Delete…</button>}
        <button type="button" onClick={onClear} disabled={busy} className={buttonClass("ghost", "xs")}>Clear</button>
      </span>
      {(compareRefusal && ids.length > LAB_TAKE_COMPARE_MAX) || progress || message ? (
        <p className="w-full text-2xs">
          {progress && <span className="text-muted">{progress}</span>}
          {message && <span className="whitespace-pre-wrap text-danger">{progress ? " · " : ""}{message}</span>}
          {!progress && !message && compareRefusal && <span className="text-muted">{compareRefusal}</span>}
        </p>
      ) : null}
    </div>
  );
}
