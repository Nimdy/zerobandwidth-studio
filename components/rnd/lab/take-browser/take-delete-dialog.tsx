"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/overlay";
import { buttonClass } from "@/components/ui/primitives";
import { labBytesText } from "@/lib/lab/lab-delete-view";
import type { LabDeleteDialogState } from "@/components/rnd/lab/take-browser/use-take-delete";

/**
 * THE DELETE DIALOG: what a Delete, a Delete permanently or an Empty Trash
 * will do, read from the server's manifest before anything moves.
 *
 *  - Delete (to the Trash): how many takes, that nothing is removed until the
 *    Trash is emptied, and what emptying it would then free.
 *  - Delete permanently: the files by kind and their size, the records by
 *    table, and what is kept and why (the receipt and ledger row the database
 *    will not delete, a start picture other takes use, …), under "What goes
 *    and what stays".
 *  - Takes that cannot take the action now are listed with their reason and
 *    left out; the button counts only the others.
 *  - A take the repository cites (a parity verdict, the measured reference)
 *    is named with its citing lines, and a permanent delete waits for one more
 *    tick: "I have read what cites them". Never silent, never impossible.
 *
 * Its words are the server's where the server has them (a refusal, the
 * fence's "wait until nothing renders"), and nothing is retried by itself.
 *
 * After a permanent delete, a file that could not be removed (a permission,
 * bytes that are not the receipt's) keeps the dialog open on it: its path
 * and the reason, and "Try again", which reads the takes' manifests again
 * (a deleted take's manifest lists what it left) and sweeps what is left.
 * "Finish deleting" in the Trash opens the same dialog on every deleted take
 * that still has something on disk.
 */

export function LabTakeDeleteDialog({
  state,
  onConfirm,
  onClose,
  onRetry,
}: {
  state: LabDeleteDialogState | null;
  onConfirm: () => void;
  onClose: () => void;
  /** Delete permanently again what a purge left of these takes. */
  onRetry?: (runIds: readonly string[]) => void;
}) {
  const [evidenceRead, setEvidenceRead] = useState(false);
  const [details, setDetails] = useState(false);
  const key = state ? `${state.action}:${state.emptyTrash}:${state.chunks.map((chunk) => chunk.manifestSha256).join(",")}` : "";
  useEffect(() => { setEvidenceRead(false); }, [key]);
  const summary = state?.summary ?? null;
  const purge = state?.action === "purge";
  const cited = summary?.cited ?? [];
  const needsEvidence = purge && cited.length > 0;
  const working = state?.phase === "working";
  const count = summary?.takes ?? 0;
  const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
  /* Every take this acts on was deleted before: this sweeps what their purges left. */
  const finishing = purge && count > 0 && summary?.leftovers === count;
  const result = state?.result ?? null;
  const done = state?.phase === "done";
  const title = !state ? "" : done ? "Deleted permanently, but not every file" : state.emptyTrash ? "Empty the Trash" : finishing ? "Finish deleting" : purge ? "Delete permanently" : "Move to the Trash";
  const confirmLabel = !summary ? "…" : state?.emptyTrash ? `Empty the Trash (${plural(count, "take")})` : finishing ? `Delete what is left of ${plural(count, "take")}` : purge ? `Delete ${plural(count, "take")} permanently` : `Move ${plural(count, "take")} to the Trash`;
  const keptTakes = result ? [...new Set(result.kept.map((file) => file.runId))] : [];

  return (
    <Modal open={state !== null} onClose={() => { if (!working) onClose(); }} labelledBy="take-delete-title" className="max-w-xl!">
      {state && (
        <div data-take-delete-dialog={state.action} className="max-h-[85vh] space-y-3 overflow-y-auto p-5">
          <h2 id="take-delete-title" className="text-sm font-semibold text-fg">{title}</h2>
          {state.phase === "reading" && <p className="text-xs text-muted">Reading what {state.emptyTrash ? "the Trash holds" : "these takes hold"}…</p>}

          {result && result.kept.length > 0 && (
            <div data-take-delete-kept className="space-y-1 rounded-md border border-warm/40 bg-warm/10 p-2 text-xs">
              <p className="font-semibold text-warm">
                {plural(result.purged, "take")} deleted permanently. {plural(result.kept.length, "file")} could not be removed and {result.kept.length === 1 ? "is" : "are"} still on disk:
              </p>
              <ul className="space-y-0.5 text-2xs text-fg/85">
                {result.kept.slice(0, 8).map((file) => (
                  <li key={`${file.runId}:${file.kind}:${file.path}`}>
                    <span className="font-mono">{file.path}</span> <span className="text-muted">({file.runId.slice(0, 8)})</span> — {file.reason ?? "kept"}
                  </li>
                ))}
                {result.kept.length > 8 && <li className="text-muted">and {result.kept.length - 8} more</li>}
              </ul>
              <p className="text-2xs text-muted">{keptTakes.length === 1 ? "That take stays" : "Those takes stay"} deleted; what is left is still listed, and Try again (or Finish deleting in the Trash) removes it once the reason is gone.</p>
            </div>
          )}

          {summary && !done && (
            <div className="space-y-2 text-xs leading-relaxed text-fg/90">
              {count === 0 && !summary.refused.length && <p className="text-muted">{state.emptyTrash ? "The Trash is empty." : "Nothing to delete."}</p>}
              {count > 0 && !purge && (
                <p>
                  {plural(count, "take")} leave{count === 1 ? "s" : ""} every listing and picker. Nothing is removed: <span className="text-fg">Restore</span> in the Trash puts {count === 1 ? "it" : "them"} back exactly.
                  {summary.bytes > 0 && <> Emptying the Trash would then free <span className="font-semibold tabular-nums text-fg">{labBytesText(summary.bytes)}</span> ({plural(summary.files, "file")}, {plural(summary.rows, "record")}).</>}
                </p>
              )}
              {count > 0 && finishing && (
                <p data-take-delete-finishing>
                  What is left of {plural(count, "take")} deleted before: <span className="font-semibold tabular-nums text-fg">{labBytesText(summary.bytes)}</span> in {plural(summary.files, "file")}{summary.rows ? `, and ${plural(summary.rows, "record")}` : ""}. <span className="text-danger">This cannot be undone.</span>
                </p>
              )}
              {count > 0 && purge && !finishing && (
                <p>
                  {plural(count, "take")} and everything that goes with {count === 1 ? "it" : "them"}: <span className="font-semibold tabular-nums text-fg">{labBytesText(summary.bytes)}</span> in {plural(summary.files, "file")}, and {plural(summary.rows, "record")} of telemetry, flight record and trace. <span className="text-danger">This cannot be undone.</span>
                </p>
              )}

              {summary.refused.length > 0 && (
                <div data-take-delete-refused className="space-y-0.5 rounded-md border border-warm/40 bg-warm/10 p-2">
                  <p className="font-semibold text-warm">{plural(summary.refused.length, "take")} cannot be {purge ? "deleted" : "moved"} now, and {summary.refused.length === 1 ? "is" : "are"} left out:</p>
                  <ul className="space-y-0.5 text-2xs text-fg/85">
                    {summary.refused.slice(0, 8).map((entry) => <li key={entry.runId}>{entry.message}</li>)}
                    {summary.refused.length > 8 && <li className="text-muted">and {summary.refused.length - 8} more</li>}
                  </ul>
                </div>
              )}

              {cited.length > 0 && (
                <div data-take-delete-evidence className="space-y-1 rounded-md border border-danger/40 bg-danger/5 p-2">
                  <p className="font-semibold text-danger">{plural(cited.length, "take is", "takes are")} cited as evidence in the repository:</p>
                  <ul className="space-y-1 text-2xs">
                    {cited.slice(0, 6).map((entry) => (
                      <li key={entry.runId}>
                        <span className="font-mono text-fg">{entry.runId.slice(0, 8)}</span>
                        {entry.evidence.slice(0, 3).map((citation) => (
                          <span key={`${citation.source}:${citation.line}`} className="block pl-3 text-muted">
                            <span className="font-mono">{citation.source}:{citation.line}</span> — {citation.text}
                          </span>
                        ))}
                      </li>
                    ))}
                    {cited.length > 6 && <li className="text-muted">and {cited.length - 6} more</li>}
                  </ul>
                  {purge ? (
                    <label className="flex items-center gap-2 text-2xs text-fg">
                      <input type="checkbox" checked={evidenceRead} onChange={(event) => setEvidenceRead(event.target.checked)} className="focusable" />
                      I have read what cites {cited.length === 1 ? "it" : "them"}, and {cited.length === 1 ? "it goes" : "they go"} anyway.
                    </label>
                  ) : (
                    <p className="text-2xs text-muted">A Trash keeps them; deleting them permanently later asks once more.</p>
                  )}
                </div>
              )}

              {count > 0 && (
                <div className="rounded-md border border-line/70">
                  <button type="button" aria-expanded={details} onClick={() => setDetails((value) => !value)} className="focusable flex w-full items-center justify-between px-2 py-1.5 text-left text-2xs text-muted hover:text-fg">
                    <span>What goes and what stays</span><span aria-hidden>{details ? "▾" : "▸"}</span>
                  </button>
                  {details && (
                    <div data-take-delete-details className="space-y-2 border-t border-line/60 px-2 py-2 text-2xs">
                      <div>
                        <p className="font-semibold uppercase tracking-wider text-muted">{purge ? "Goes" : "Would go, when the Trash is emptied"}</p>
                        <ul className="mt-0.5 space-y-0.5">
                          {summary.filesByKind.map((entry) => <li key={entry.kind}>{plural(entry.files, entry.words[0], entry.words[1])} · <span className="tabular-nums">{labBytesText(entry.bytes)}</span></li>)}
                          {summary.rowsByStore.map((entry) => <li key={entry.store}>{entry.what} · <span className="tabular-nums">{entry.count.toLocaleString("en-US")}</span> <span className="font-mono text-muted">{entry.store}</span></li>)}
                          {!summary.filesByKind.length && !summary.rowsByStore.length && <li className="text-muted">nothing beyond the take's own row</li>}
                        </ul>
                      </div>
                      <div>
                        <p className="font-semibold uppercase tracking-wider text-muted">Stays</p>
                        <ul className="mt-0.5 space-y-1">
                          {summary.kept.map((entry) => (
                            <li key={`${entry.store}:${entry.why}`}>
                              <span className="text-fg/90">{entry.what}</span>{entry.takes > 1 ? <span className="text-muted"> (and {plural(entry.takes - 1, "more take")})</span> : null}
                              <span className="block pl-3 text-muted">{entry.why}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {state.error && <p data-take-delete-error className="whitespace-pre-wrap text-xs text-danger">{state.error}</p>}
          {state.progress && <p className="text-xs text-muted" aria-live="polite">{state.progress}</p>}

          <div className="flex justify-end gap-2 pt-1">
            {done ? (
              <>
                <button type="button" onClick={onClose} className={buttonClass("ghost", "sm")}>Close</button>
                {onRetry && <button type="button" data-take-delete-retry onClick={() => onRetry(keptTakes)} className={buttonClass("danger", "sm")}>Try again</button>}
              </>
            ) : (
            <>
            <button type="button" onClick={onClose} disabled={working} className={buttonClass("ghost", "sm")}>Cancel</button>
            <button
              type="button"
              data-take-delete-confirm
              onClick={onConfirm}
              disabled={working || state.phase !== "ready" || count === 0 || (needsEvidence && !evidenceRead)}
              title={needsEvidence && !evidenceRead ? "Tick that you have read what cites these takes" : undefined}
              className={buttonClass(purge ? "danger" : "primary", "sm")}
            >
              {working ? (purge ? "Deleting…" : "Moving…") : confirmLabel}
            </button>
            </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
