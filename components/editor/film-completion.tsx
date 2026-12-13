"use client";
import { useEffect, useState } from "react";
import { Badge, Button, CONTROL_SURFACE, Spinner, WELL } from "@/components/ui/primitives";
import { viewUrl } from "@/lib/api-client";
import { editSequenceExportVerdict, editSequenceFilmCompletion, type EditSequenceExport, type ProjectEditor } from "@/lib/projects/edit-sequence-state";
import { PROMPT_TEXT_MAX_LENGTH } from "@/lib/projects/prompt-text";
import { cn } from "@/lib/utils";

/** The artist's film decision: the parent sends `film-completion` for this exact master through the cut's own request owner. */
export type FilmCompletionPress = (record: EditSequenceExport, decision: "complete" | "reopened", note: string) => Promise<unknown>;

const when = (iso: string) => new Date(iso).toLocaleString();
const bytes = (record: EditSequenceExport) => `SHA-256 ${record.sha256.slice(0, 12)}…`;

/**
 * THE FINISHED FILM, BESIDE THE MASTER (owner decision D, 2026-11-23). Approving a master and finishing the film are two
 * presses. This one says what the film's decision is (complete, with which master and when; or that a rejection of that
 * master undid it) and offers the two decisions: "Mark film complete…" only on a master whose latest verdict is the
 * artist's approval, confirmed with that master named, and "Reopen the film" while it is complete. A press sends the
 * master's export id, SHA-256 and sequence SHA-256, so the decision binds what is named on screen; every earlier
 * decision stays in the history. A newer master is never the film until it is approved and marked itself.
 */
export function FilmCompletion({ editor, record, busy, onFilmCompletion }: { editor: ProjectEditor; record: EditSequenceExport | null; busy: boolean; onFilmCompletion?: FilmCompletionPress }) {
  const film = editSequenceFilmCompletion(editor);
  const verdict = record ? editSequenceExportVerdict(editor, record) : null;
  const finishedHere = !!record && film.complete && film.master?.id === record.id;
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState("");
  const [pressing, setPressing] = useState<"complete" | "reopened" | null>(null);
  /* Another master on screen starts unconfirmed: a confirmation names one master and never carries to the next. */
  useEffect(() => { setConfirming(false); setNote(""); }, [record?.id]);
  const locked = busy || pressing !== null;
  async function press(decision: "complete" | "reopened", target: EditSequenceExport) {
    if (!onFilmCompletion || pressing) return;
    setPressing(decision);
    try { if (await onFilmCompletion(target, decision, decision === "complete" ? note.trim() : "")) { setConfirming(false); setNote(""); } }
    finally { setPressing(null); }
  }
  const offer = !!record && verdict?.verdict === "approved" && !finishedHere && !!onFilmCompletion;
  if (!film.completion && !offer) return null;
  const finished = film.master, shown = record;
  return <div data-film-completion={film.complete ? "complete" : film.completion ? "undone" : "open"} className="space-y-1.5 border-t border-line pt-1.5">
    {film.completion && <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs">
      {film.complete && finished ? <><Badge tone="good">✓ Film complete</Badge>
        <span className="text-muted">{finishedHere ? "This master is the finished film" : `The finished film is the master exported ${when(finished.createdAt)} (${bytes(finished)})`} · marked by the artist {when(film.completion.recordedAt)}</span>
        {film.completion.note && <span className="text-fg">{`“${film.completion.note}”`}</span>}</>
        : <span className="text-warm">{film.rejection
          ? `The film is not complete. It was marked complete with the master exported ${finished ? when(finished.createdAt) : "earlier"}, and the artist rejected that master on ${when(film.rejection.recordedAt)}.`
          : "The film's completion names a master this cut no longer lists whole, so the film is not complete. Its record is kept."}</span>}
    </p>}
    {film.complete && finished && <div className="flex flex-wrap items-center gap-2">
      {!finishedHere && <a className="focusable text-2xs text-accent" href={viewUrl(finished.ref)} target="_blank" rel="noreferrer">Play the finished film</a>}
      {onFilmCompletion && <Button size="xs" variant="ghost" disabled={locked} onClick={() => void press("reopened", finished)}>{pressing === "reopened" ? <Spinner /> : null}Reopen the film</Button>}
      {film.newer.length > 0 && <span className="text-2xs text-muted">{film.newer.length === 1 ? "A newer master has been exported since. It is not the film until you approve it and mark it complete."
        : `${film.newer.length} newer masters have been exported since. None is the film until you approve one and mark it complete.`}</span>}
    </div>}
    {offer && shown && (!confirming
      ? <Button size="xs" variant="primary" disabled={locked} onClick={() => setConfirming(true)}>Mark film complete…</Button>
      : <div role="group" aria-label="Confirm the finished film" data-film-completion-confirm={shown.id} className={cn(WELL, "space-y-1.5 p-2 text-2xs")}>
        <p className="text-fg">{`Mark the film complete with this master, exported ${when(shown.createdAt)} (${bytes(shown)})?`}</p>
        <p className="text-muted">{film.complete && finished ? `It replaces the finished film, the master exported ${when(finished.createdAt)}; that decision stays in the history. ` : ""}Approving a master does not finish the film; this does. You can reopen the film later, and every record is kept.</p>
        <input aria-label="Note on finishing the film" placeholder="Note (optional)" maxLength={PROMPT_TEXT_MAX_LENGTH} className={cn(CONTROL_SURFACE, "w-full px-2 py-1 text-2xs")} value={note} disabled={locked} onChange={event => setNote(event.target.value)} />
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="xs" variant="primary" disabled={locked} onClick={() => void press("complete", shown)}>{pressing === "complete" ? <Spinner /> : null}Mark the film complete with this master</Button>
          <Button size="xs" variant="ghost" disabled={locked} onClick={() => { setConfirming(false); setNote(""); }}>Cancel</Button>
        </div>
      </div>)}
  </div>;
}
