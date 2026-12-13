"use client";
import { useState } from "react";
import { Badge, Button, CONTROL_SURFACE, Spinner } from "@/components/ui/primitives";
import { editSequenceExportVerdict, type EditSequenceExport, type ProjectEditor } from "@/lib/projects/edit-sequence-state";
import { PROMPT_TEXT_MAX_LENGTH } from "@/lib/projects/prompt-text";
import { cn } from "@/lib/utils";

/** The artist's press: the parent sends `export-verdict` for this exact master through the cut's own request owner. */
export type ExportVerdictPress = (record: EditSequenceExport, verdict: "approved" | "rejected", note: string) => Promise<unknown>;

/**
 * THE ARTIST'S VERDICT ON A MASTER (completion matrix P0 #7, 2026-11-23). Beside the master it judges: what is recorded
 * for these exact bytes and when, or that approval is pending, then a note and the two presses. A press sends this
 * master's export id, SHA-256 and sequence SHA-256, so the verdict binds what is on screen; a later press appends a new
 * verdict and the earlier one stays in the history. A new export starts with none.
 */
export function ExportVerdict({ editor, record, busy, onVerdict }: { editor: ProjectEditor; record: EditSequenceExport; busy: boolean; onVerdict?: ExportVerdictPress }) {
  const recorded = editSequenceExportVerdict(editor, record);
  const [note, setNote] = useState("");
  const [pressing, setPressing] = useState<"approved" | "rejected" | null>(null);
  const locked = busy || pressing !== null;
  async function press(verdict: "approved" | "rejected") {
    if (!onVerdict || pressing) return;
    setPressing(verdict);
    try { if (await onVerdict(record, verdict, note.trim())) setNote(""); }
    finally { setPressing(null); }
  }
  return <div data-export-verdict={recorded?.verdict ?? "pending"} className="space-y-1.5 pt-1">
    <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs">
      {recorded ? <><Badge tone={recorded.verdict === "approved" ? "good" : "danger"}>{recorded.verdict === "approved" ? "Approved" : "Rejected"}</Badge>
        <span className="text-muted">by the artist · {new Date(recorded.recordedAt).toLocaleString()}</span>
        {recorded.note && <span className="text-fg">{`“${recorded.note}”`}</span>}</>
        : <span className="text-muted">Artist approval pending. Watch this master, then approve or reject it.</span>}
    </p>
    {onVerdict && <div className="flex flex-wrap items-center gap-1.5">
      <input aria-label="Note on this master" placeholder="Note (optional)" maxLength={PROMPT_TEXT_MAX_LENGTH} className={cn(CONTROL_SURFACE, "min-w-0 flex-1 px-2 py-1 text-2xs")} value={note} disabled={locked} onChange={event => setNote(event.target.value)} />
      <Button size="xs" variant="primary" disabled={locked} onClick={() => void press("approved")}>{pressing === "approved" ? <Spinner /> : null}Approve this master</Button>
      <Button size="xs" variant="danger" disabled={locked} onClick={() => void press("rejected")}>{pressing === "rejected" ? <Spinner /> : null}Reject this master</Button>
    </div>}
    <p className="text-2xs text-muted">A verdict binds this master&apos;s exact bytes (SHA-256 {record.sha256.slice(0, 12)}…). A new export starts with none.</p>
  </div>;
}
