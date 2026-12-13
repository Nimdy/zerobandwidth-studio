import "server-only";
import { assertGenerationReceiptPayloadContract } from "@/lib/receipts/contracts";
import { GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION } from "@/lib/receipts/types";
import { withProjectTimelineMutationMaintenance } from "./destructive-admission";
import { editSequenceDigest, projectEditSequenceExpected } from "./edit-sequence-authority";
import { editSequenceReadingOf } from "./edit-sequence-server";
import { assertArtistExportVerdict, assertArtistFilmCompletion, editSequenceExportForVerdict, EditSequenceVerdictError, type EditSequenceExportVerdictInput,
  type EditSequenceExportVerdictTarget, type EditSequenceFilmCompletionInput, type EditSequenceReading, type EditStateChange } from "./edit-sequence-state";
import { identifyLocalArtifact } from "./local-artifact-identity";
import { PROMPT_TEXT_MAX_LENGTH } from "./prompt-text";
import { commitProjectEditSequence, EditSequenceConflictError, getProjectReadOnly } from "./store";

const HASH = /^[a-f0-9]{64}$/, ID = /^[a-zA-Z0-9:_-]{8,160}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const FIELDS = ["action", "expected", "requestId", "exportId", "sha256", "sequenceSha256", "verdict", "note"];
const FILM_FIELDS = ["action", "expected", "requestId", "exportId", "sha256", "sequenceSha256", "decision", "note"];

/** True for the body of the artist's verdict press; the edit-sequence route sends it here and nowhere else. */
export function isEditSequenceExportVerdictRequest(value: unknown): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value) && (value as Record<string, unknown>).action === "export-verdict";
}
/** True for the body of the artist's film decision (Mark film complete, Reopen the film); the route sends it here alone. */
export function isEditSequenceFilmCompletionRequest(value: unknown): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value) && (value as Record<string, unknown>).action === "film-completion";
}

/** The fields every press on one master carries: the cut's identity, the request's, and the master on screen. */
function masterPress(row: Record<string, unknown> | null, action: string, fields: readonly string[]): row is Record<string, unknown> & EditSequenceExportVerdictTarget & { expected: string; requestId: string } {
  return !!row && row.action === action && Object.keys(row).every(key => fields.includes(key))
    && typeof row.expected === "string" && HASH.test(row.expected) && typeof row.requestId === "string" && ID.test(row.requestId)
    && typeof row.exportId === "string" && ID.test(row.exportId) && typeof row.sha256 === "string" && HASH.test(row.sha256)
    && typeof row.sequenceSha256 === "string" && HASH.test(row.sequenceSha256)
    && (row.note === undefined || row.note === null || typeof row.note === "string");
}
/* A blank note is no note, as on a take's approval: it must not read as "watched and had nothing to say". */
function pressNote(value: unknown): string | null {
  const note = typeof value === "string" && value.trim() ? value.trim() : null;
  if (note && (note.length > PROMPT_TEXT_MAX_LENGTH || CONTROL.test(note))) throw new EditSequenceVerdictError(`A note is plain text of at most ${PROMPT_TEXT_MAX_LENGTH} characters.`, 400);
  return note;
}
function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseVerdict(value: unknown): EditSequenceExportVerdictInput & { readonly note: string | null } {
  const row = object(value);
  if (!masterPress(row, "export-verdict", FIELDS) || (row.verdict !== "approved" && row.verdict !== "rejected"))
    throw new EditSequenceVerdictError("A verdict names the master on screen (its export id, SHA-256 and sequence SHA-256), approves or rejects it, and may carry a note.", 400);
  return { action: "export-verdict", expected: row.expected, requestId: row.requestId, exportId: row.exportId, sha256: row.sha256,
    sequenceSha256: row.sequenceSha256, verdict: row.verdict, note: pressNote(row.note) };
}
function parseFilmDecision(value: unknown): EditSequenceFilmCompletionInput & { readonly note: string | null } {
  const row = object(value);
  if (!masterPress(row, "film-completion", FILM_FIELDS) || (row.decision !== "complete" && row.decision !== "reopened"))
    throw new EditSequenceVerdictError("A film decision names the master on screen (its export id, SHA-256 and sequence SHA-256), marks the film complete with it or reopens the film, and may carry a note.", 400);
  return { action: "film-completion", expected: row.expected, requestId: row.requestId, exportId: row.exportId, sha256: row.sha256,
    sequenceSha256: row.sequenceSha256, decision: row.decision, note: pressNote(row.note) };
}

/**
 * ONE PRESS ON ONE MASTER, WRITTEN ONCE. The press names the master it was shown (export id, SHA-256, sequence
 * SHA-256); the master's file is hashed again and must still be those bytes; the record is one entry in the sequence
 * history's single writer (`commitProjectEditSequence`), under its lock, its `expected` identity and its request replay,
 * and behind the same project fence every Editor write takes. What the press may record is decided there, by the
 * history owner (`changeProjectEditor`), against the cut as it is under the lock.
 */
function recordMasterPress(projectId: string, press: { readonly expected: string; readonly requestId: string; readonly payloadSha256: string;
  readonly target: EditSequenceExportVerdictTarget; readonly change: EditStateChange }): Promise<EditSequenceReading> {
  const { expected, requestId, payloadSha256 } = press;
  return withProjectTimelineMutationMaintenance(projectId, async () => {
    const project = await getProjectReadOnly(projectId);
    if (!project) throw new EditSequenceVerdictError("Project not found.", 404);
    const previous = project.editor?.requests.find(row => row.id === requestId);
    if (previous) {
      if (previous.payloadSha256 !== payloadSha256) throw new EditSequenceConflictError("That request identity was already used for a different edit.");
      return { ...await editSequenceReadingOf(project, true), replayed: true };
    }
    if (projectEditSequenceExpected(project) !== expected) throw new EditSequenceConflictError("The cut changed since it was read. Reload it and watch the master again; nothing was recorded.");
    const record = editSequenceExportForVerdict(project.editor, press.target);
    const sameBytes = async () => {
      const identity = await identifyLocalArtifact(record.ref).catch(() => null);
      if (identity?.sha256 !== record.sha256 || identity.byteLength !== record.byteLength)
        throw new EditSequenceVerdictError("This master's file no longer matches the bytes recorded for it. Nothing was recorded; export the cut again to judge it.", 409);
    };
    await sameBytes();
    const committed = await commitProjectEditSequence({ projectId, expected, requestId, payloadSha256, recheckBytes: sameBytes, change: press.change });
    return { ...await editSequenceReadingOf(committed.project, true), replayed: committed.replayed };
  });
}

/**
 * RECORD THE ARTIST'S VERDICT ON ONE MASTER (`recordMasterPress`). The verdict is the Generation Receipt's
 * `human-verdict` payload in kind (checked by the receipt's own contract), kept with the export because a master has no Run.
 *
 * `actor` is bound by the caller and must be `human`: the edit-sequence route is the artist's press and passes it; the
 * Director's and every other in-process path's boundary (`executeEditSequenceCommand`) refuses this action, and no other
 * module calls this one (tests/edit-sequence-export-verdict.test.mjs reads the tree for that).
 */
export async function recordEditSequenceExportVerdict(projectId: string, value: unknown, actor: "human" | "agent"): Promise<EditSequenceReading> {
  assertArtistExportVerdict(actor);
  const input = parseVerdict(value), { expected, requestId, ...payload } = input;
  assertGenerationReceiptPayloadContract("human-verdict", "present", { contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
    artifactSha256: input.sha256, verdict: input.verdict, actor, note: input.note });
  return recordMasterPress(projectId, { expected, requestId, payloadSha256: editSequenceDigest(payload), target: input,
    change: { action: "export-verdict", actor, exportId: input.exportId, sha256: input.sha256, sequenceSha256: input.sequenceSha256, verdict: input.verdict, note: input.note } });
}

/**
 * RECORD THE ARTIST'S DECISION ABOUT THE FILM (owner decision D): "complete" says the named master, whose latest verdict
 * must be the artist's approval, is the finished film; "reopened" withdraws the completion that stands on it. Written
 * through the same press as a verdict (`recordMasterPress`), in the receipt verdict's terms (`film-complete` or
 * `film-reopened` on those exact bytes), and appended beside the verdicts: no verdict, export or earlier decision moves.
 *
 * `actor` is bound by the caller and must be `human`; it is refused here before anything is read, and again by the
 * history owner. The edit-sequence route is the only caller, and the Director has no command that reaches it
 * (tests/edit-sequence-film-completion.test.mjs reads the tree for both).
 */
export async function recordEditSequenceFilmCompletion(projectId: string, value: unknown, actor: "human" | "agent"): Promise<EditSequenceReading> {
  assertArtistFilmCompletion(actor);
  const input = parseFilmDecision(value), { expected, requestId, ...payload } = input;
  assertGenerationReceiptPayloadContract("human-verdict", "present", { contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
    artifactSha256: input.sha256, verdict: input.decision === "complete" ? "film-complete" : "film-reopened", actor, note: input.note });
  return recordMasterPress(projectId, { expected, requestId, payloadSha256: editSequenceDigest(payload), target: input,
    change: { action: "film-completion", actor, exportId: input.exportId, sha256: input.sha256, sequenceSha256: input.sequenceSha256, decision: input.decision, note: input.note } });
}
