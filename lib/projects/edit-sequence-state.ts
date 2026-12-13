import { applyEditSequenceCommand, parseEditSequence, planEditSequence, type EditSequence, type EditSequenceCommand, type EditSequencePlan, type EditSource } from "./edit-sequence";
import type { AspectId, ComfyRef, Project } from "./types";

export interface EditHistoryEntry {
  readonly id: string;
  readonly parentId: string | null;
  readonly label: string;
  readonly createdAt: string;
  readonly sequence: EditSequence;
  readonly requestId?: string;
}
export interface EditSequenceExport {
  readonly id: string;
  readonly entryId: string;
  readonly sequenceSha256: string;
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
  readonly createdAt: string;
  readonly plan: EditSequencePlan;
}
/**
 * THE ARTIST'S VERDICT ON ONE MASTER (completion matrix P0 #7, 2026-11-23). A Run's verdict is the `human-verdict` link
 * of its Generation Receipt, but a master is an FFmpeg encode with no Run, and a receipt cannot exist without one; so
 * the verdict is kept by the export's own owner, the sequence history, in the receipt verdict's terms: the exact bytes
 * it judged (`artifactSha256`, the export's `sha256`), approved or rejected, who, when and an optional note. It also
 * names the export and the sequence it was cut from. Append-only: a later verdict on the same master supersedes an
 * earlier one, which stays. Only the artist's own press records one (`assertArtistExportVerdict`). An export, its
 * record and every earlier verdict are never changed by it, and a new export starts with none.
 */
export interface EditSequenceExportVerdict {
  readonly id: string;
  readonly exportId: string;
  readonly artifactSha256: string;
  readonly sequenceSha256: string;
  readonly verdict: "approved" | "rejected";
  readonly actor: "human";
  readonly note: string | null;
  readonly recordedAt: string;
  readonly requestId: string;
}
/** The exact master a verdict press names: what the artist was shown. */
export interface EditSequenceExportVerdictTarget {
  readonly exportId: string;
  readonly sha256: string;
  readonly sequenceSha256: string;
}
/** The route body of the artist's press. The shared manual/Director boundary (`executeEditSequenceCommand`) refuses it. */
export type EditSequenceExportVerdictInput = EditSequenceExportVerdictTarget & {
  readonly action: "export-verdict";
  readonly expected: string;
  readonly requestId: string;
  readonly verdict: "approved" | "rejected";
  readonly note?: string | null;
};
/** An edit-sequence operation refused for the artist: its message is written to be read (P0 #18). */
export class EditSequenceRefusalError extends Error {
  constructor(message: string) { super(message); this.name = "EditSequenceRefusalError"; }
}
/** A refused verdict, with the status the edit-sequence route answers. */
export class EditSequenceVerdictError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; this.name = "EditSequenceVerdictError"; }
}
/**
 * ONLY THE ARTIST'S OWN PRESS. The Director, an agent path or a batch may read a master and say what it sees; none of
 * them may approve or reject it. The route binds the actor (`human`) server-side; every other caller must name itself,
 * and anything but `human` is refused here, at the route's entry and again inside the sole history writer.
 */
export function assertArtistExportVerdict(actor: unknown): asserts actor is "human" {
  if (actor !== "human") throw new EditSequenceVerdictError("Only the artist's own press records a verdict on a master. The Director, an agent or a batch cannot approve or reject one; nothing was recorded.", 403);
}
/** The export a press names, only when its exact bytes and sequence are the ones recorded for it. */
export function editSequenceExportForVerdict(editor: Pick<ProjectEditor, "exports"> | null | undefined, target: EditSequenceExportVerdictTarget): EditSequenceExport {
  const record = editor?.exports.find(row => row.id === target.exportId);
  if (!record) throw new EditSequenceVerdictError("That master is not in this cut's history. Reload the cut; nothing was recorded.", 404);
  if (record.sha256 !== target.sha256 || record.sequenceSha256 !== target.sequenceSha256)
    throw new EditSequenceVerdictError("The master on screen is not this export's exact bytes. Reload the cut and watch the master again; nothing was recorded.", 409);
  return record;
}
/**
 * The artist's latest verdict on this exact master, or null. It is bound to the export's id, bytes and sequence, so a
 * verdict never reads as another export's; a cut saved before verdicts existed has none and reads as no verdict.
 */
export function editSequenceExportVerdict(editor: Pick<ProjectEditor, "exportVerdicts"> | null | undefined,
  record: Pick<EditSequenceExport, "id" | "sha256" | "sequenceSha256">): EditSequenceExportVerdict | null {
  const stored: unknown = editor?.exportVerdicts;
  const rows: readonly EditSequenceExportVerdict[] = Array.isArray(stored) ? stored : [];
  return rows.findLast(row => row?.exportId === record.id && row.artifactSha256 === record.sha256
    && row.sequenceSha256 === record.sequenceSha256 && row.actor === "human" && (row.verdict === "approved" || row.verdict === "rejected")) ?? null;
}
/** What a master's verdict says wherever the master is listed: the verdict and when, or that approval is pending. */
export function editSequenceExportVerdictWords(verdict: EditSequenceExportVerdict | null): string {
  if (!verdict) return "Artist approval pending";
  return `${verdict.verdict === "approved" ? "Approved" : "Rejected"} by the artist · ${new Date(verdict.recordedAt).toLocaleString()}`;
}
/**
 * THE ARTIST'S DECISION THAT THE FILM IS FINISHED (owner decision D, 2026-11-23: "Approving a master means I approve
 * that exact exported artifact. It does not automatically mean the entire project is finished forever."). So the
 * finished film is its own record, made by its own press, kept beside the verdicts and never inside them. "Mark film
 * complete" names one master whose latest verdict is the artist's approval (its export id, exact bytes and sequence)
 * and says that master is the finished film; "Reopen the film" withdraws that. Append-only: every decision stays, and
 * the latest is the film's state. A completion stands only while every verdict on its master since the approval it was
 * made on is still an approval: rejecting that master undoes it, and approving it again does not quietly finish the
 * film again (the artist marks it complete again). A newer master never inherits it. Only the artist's own press
 * records one (`assertArtistFilmCompletion`). The legacy `finalCutApproved`, shot approvals and receipts are separate.
 */
interface EditSequenceFilmDecision {
  readonly id: string;
  /** The finished master: the export, its exact bytes, the sequence it was cut from and that sequence's history entry. */
  readonly exportId: string;
  readonly artifactSha256: string;
  readonly sequenceSha256: string;
  readonly entryId: string;
  /** The artist's latest verdict on that master when the decision was made: for "complete", the approval it stands on. */
  readonly verdictId: string;
  readonly actor: "human";
  readonly note: string | null;
  readonly recordedAt: string;
  readonly requestId: string;
}
export type EditSequenceFilmCompletion = EditSequenceFilmDecision & (
  | { readonly decision: "complete" }
  /** Withdraws `completionId`, the completion that stood. */
  | { readonly decision: "reopened"; readonly completionId: string });
/** The route body of the artist's film decision. The shared manual/Director boundary (`executeEditSequenceCommand`) refuses it. */
export type EditSequenceFilmCompletionInput = EditSequenceExportVerdictTarget & {
  readonly action: "film-completion";
  readonly expected: string;
  readonly requestId: string;
  readonly decision: "complete" | "reopened";
  readonly note?: string | null;
};
/**
 * ONLY THE ARTIST'S OWN PRESS FINISHES OR REOPENS THE FILM. The route binds the actor (`human`) server-side; anything
 * else is refused here, at the writer's entry and again inside the sole history writer.
 */
export function assertArtistFilmCompletion(actor: unknown): asserts actor is "human" {
  if (actor !== "human") throw new EditSequenceVerdictError("Only the artist's own press marks the film complete or reopens it. The Director, an agent or a batch cannot; nothing was recorded.", 403);
}
/** The film's state, read from its decisions, its master's verdicts and the cut's exports. */
export interface EditSequenceFilmCompletionReading {
  /** The latest decision when it marked the film complete, standing or not; null when there is none or it was reopened. */
  readonly completion: Extract<EditSequenceFilmCompletion, { readonly decision: "complete" }> | null;
  /** True only while that completion stands: the film is complete. */
  readonly complete: boolean;
  /** The master it names, as the cut records it (null when the cut does not list those exact bytes). */
  readonly master: EditSequenceExport | null;
  /** The artist's rejection of that master, made after it, that undid the completion. */
  readonly rejection: EditSequenceExportVerdict | null;
  /** Masters exported after it. None of them is the film until the artist approves it and marks it complete. */
  readonly newer: readonly EditSequenceExport[];
}
const NO_FILM_COMPLETION: EditSequenceFilmCompletionReading = Object.freeze({ completion: null, complete: false, master: null, rejection: null, newer: Object.freeze([]) });
/** The film's completion as it stands now. A cut saved before completions existed, or a malformed record, reads as none. */
export function editSequenceFilmCompletion(editor: Pick<ProjectEditor, "exports" | "exportVerdicts" | "filmCompletions"> | null | undefined): EditSequenceFilmCompletionReading {
  const stored: unknown = editor?.filmCompletions;
  const rows: readonly EditSequenceFilmCompletion[] = Array.isArray(stored) ? stored : [];
  const latest = rows.findLast(row => row?.actor === "human" && (row.decision === "complete" || row.decision === "reopened"));
  if (!latest || latest.decision !== "complete") return NO_FILM_COMPLETION;
  const exports: readonly EditSequenceExport[] = editor && Array.isArray(editor.exports) ? editor.exports : [];
  const at = exports.findIndex(record => record.id === latest.exportId && record.sha256 === latest.artifactSha256 && record.sequenceSha256 === latest.sequenceSha256);
  const storedVerdicts: unknown = editor?.exportVerdicts;
  const verdicts: readonly EditSequenceExportVerdict[] = Array.isArray(storedVerdicts) ? storedVerdicts : [];
  const own = (row: EditSequenceExportVerdict | undefined) => row?.exportId === latest.exportId && row.artifactSha256 === latest.artifactSha256
    && row.sequenceSha256 === latest.sequenceSha256 && row.actor === "human";
  const from = verdicts.findIndex(row => row?.id === latest.verdictId);
  const rejection = from < 0 ? null : verdicts.slice(from + 1).find(row => own(row) && row.verdict === "rejected") ?? null;
  const complete = at >= 0 && own(verdicts[from]) && verdicts[from].verdict === "approved" && !rejection;
  return { completion: latest, complete, master: at < 0 ? null : exports[at], rejection, newer: at < 0 ? [] : exports.slice(at + 1) };
}
/** What the film's completion says beside a master wherever masters are listed; null beside every other master. */
export function editSequenceFilmCompletionWords(film: EditSequenceFilmCompletionReading, record: Pick<EditSequenceExport, "id">): string | null {
  if (!film.completion || film.master?.id !== record.id) return null;
  return film.complete ? `✓ The finished film · marked by the artist ${new Date(film.completion.recordedAt).toLocaleString()}`
    : "Was marked as the finished film; the artist has since rejected it, so the film is not complete";
}
/** The film's completion in a reader's terms (the Director's, the project's home): which master, whether it stands. */
export interface EditSequenceFilmCompletionSummary {
  readonly exportId: string;
  readonly sha256: string;
  readonly sequenceSha256: string;
  readonly entryId: string;
  readonly recordedAt: string;
  /** False when the artist rejected that master after marking it: the film is not complete. */
  readonly standing: boolean;
  /** Masters exported after it; none of them is the film. */
  readonly newerMasters: number;
}
export function editSequenceFilmCompletionSummary(editor: Pick<ProjectEditor, "exports" | "exportVerdicts" | "filmCompletions"> | null | undefined): EditSequenceFilmCompletionSummary | null {
  const film = editSequenceFilmCompletion(editor), row = film.completion;
  return row ? { exportId: row.exportId, sha256: row.artifactSha256, sequenceSha256: row.sequenceSha256, entryId: row.entryId,
    recordedAt: row.recordedAt, standing: film.complete, newerMasters: film.newer.length } : null;
}
export interface EditSequenceRequest {
  readonly id: string;
  readonly payloadSha256: string;
  readonly action: string;
  readonly status: "applied" | "exporting" | "failed";
  readonly entryId?: string;
  readonly importedSourceId?: string;
  readonly exportId?: string;
  readonly error?: string;
}
/** Additive project state. Every branch and export retains its exact source identities. */
export interface ProjectEditor {
  readonly version: 1;
  readonly revision: number;
  readonly history: readonly EditHistoryEntry[];
  readonly cursor: string;
  readonly redoIds: readonly string[];
  readonly versions: readonly { readonly id: string; readonly name: string; readonly entryId: string; readonly createdAt: string }[];
  readonly exports: readonly EditSequenceExport[];
  readonly requests: readonly EditSequenceRequest[];
  /** The artist's verdicts on masters, oldest first (2026-11-23). Absent on a cut saved before them: no verdict. */
  readonly exportVerdicts?: readonly EditSequenceExportVerdict[];
  /** The artist's film decisions, oldest first (owner decision D, 2026-11-23). Absent on a cut saved before them: not complete. */
  readonly filmCompletions?: readonly EditSequenceFilmCompletion[];
}
export interface EditSourceCandidate {
  readonly key: string;
  readonly label: string;
  readonly kind: "video" | "audio";
  readonly shotId: string | null;
  readonly takeRunId: string | null;
  readonly ref: ComfyRef;
  readonly durationSeconds?: number;
  /**
   * A take already cut to its shot (a multi-shot piece, 2026-12-10): it starts past its still's lead, so it enters the
   * cut whole, from its first frame, not at the In of the take it replaces. Written only when true, and never part of the
   * cut's `expected` identity, so no existing reading moves.
   */
  readonly wholeTake?: true;
}
export interface EditSequenceReading {
  readonly editor: ProjectEditor | null;
  readonly sequence: EditSequence | null;
  readonly plan: EditSequencePlan | null;
  readonly expected: string;
  readonly sources: readonly EditSourceCandidate[];
  readonly project?: Project;
  readonly importedSourceId?: string;
  readonly replayed?: boolean;
}
type RequestIdentity = { readonly expected: string; readonly requestId: string };
/**
 * A take brought into the sequence by the same edit that uses it (P5: "Use in the cut", the newer-take and plan-moved
 * batches), so the import and the swap are one history entry and one undo. `sourceKey` is the source bin's candidate;
 * `sourceId` the new frozen identity the edit's commands name. The server probes the exact bytes, as `import-source` does.
 */
export interface EditSourceImport { readonly sourceKey: string; readonly sourceId: string }
export type EditSequencePostInput = RequestIdentity & (
  | { readonly action: "create"; readonly from: "current-cut" | "empty"; readonly name?: string }
  | { readonly action: "import-source"; readonly sourceKey: string }
  | { readonly action: "commands"; readonly label?: string; readonly commands: readonly EditSequenceCommand[]; readonly imports?: readonly EditSourceImport[] }
  | { readonly action: "undo" | "redo" | "export" }
  | { readonly action: "save-version"; readonly name: string }
  | { readonly action: "restore-version"; readonly versionId: string }
  /** P8: the same takes reframed for another aspect, kept as a new named version (spec §4.8 "Aspect"). Nothing renders. */
  | { readonly action: "aspect-version"; readonly aspect: AspectId; readonly name: string }
);

export function currentEditSequence(editor: ProjectEditor | null | undefined): EditSequence | null {
  return editor?.history.find(entry => entry.id === editor.cursor)?.sequence ?? null;
}
export function editSequenceReferences(editor: ProjectEditor | null | undefined, ref: ComfyRef): boolean {
  const same = (source: ComfyRef) => source.filename === ref.filename && source.subfolder === ref.subfolder && source.type === ref.type;
  return Boolean(editor?.history.some(entry => entry.sequence.sources.some(source => same(source.ref)))
    || editor?.exports.some(record => record.plan.tracks.some(track => track.entries.some(entry => same(entry.source.ref)))));
}

/** Store-only inputs: media metadata and identities are admitted by the server, never a browser. */
export type EditStateChange =
  | { readonly action: "create"; readonly sequence: EditSequence }
  | { readonly action: "import-source"; readonly source: EditSource }
  | { readonly action: "commands"; readonly commands: readonly EditSequenceCommand[]; readonly label?: string; readonly sources?: readonly EditSource[] }
  | { readonly action: "undo" | "redo" }
  | { readonly action: "save-version"; readonly name: string }
  | { readonly action: "restore-version"; readonly versionId: string }
  | { readonly action: "reserve-export"; readonly exportId: string }
  /**
   * P8: the reframed sequence (`editReframeSequence`, made by the server) appended as one history entry and named; when no
   * named version points at the cut it was made from, that one is named too (`before`), so both aspects can be restored.
   */
  | { readonly action: "aspect-version"; readonly sequence: EditSequence; readonly label: string; readonly name: string; readonly before?: string }
  /** The artist's verdict on one exact master (`EditSequenceExportVerdict`). Nothing else in the history moves. */
  | ({ readonly action: "export-verdict"; readonly actor: "human" | "agent"; readonly verdict: "approved" | "rejected"; readonly note: string | null } & EditSequenceExportVerdictTarget)
  /** The artist's film decision on one exact master (`EditSequenceFilmCompletion`). Nothing else in the history moves. */
  | ({ readonly action: "film-completion"; readonly actor: "human" | "agent"; readonly decision: "complete" | "reopened"; readonly note: string | null } & EditSequenceExportVerdictTarget);

/** The most operations one `commands` request may carry: one request, one history entry, one undo. */
export const EDIT_SEQUENCE_COMMAND_LIMIT = 100;

/** Pure history transition. New edits branch without removing redo history or named versions. */
export function changeProjectEditor(editor: ProjectEditor | undefined, change: EditStateChange, identity: {
  readonly requestId: string; readonly payloadSha256: string; readonly id: string; readonly createdAt: string;
}): ProjectEditor {
  const request: EditSequenceRequest = { id: identity.requestId, payloadSha256: identity.payloadSha256, action: change.action,
    status: change.action === "reserve-export" ? "exporting" : "applied" };
  const entry = (sequence: EditSequence, parentId: string | null, label: string): EditHistoryEntry => {
    const parsed = parseEditSequence(sequence);
    if (!parsed) throw new EditSequenceRefusalError("The edit sequence is invalid.");
    planEditSequence(parsed);
    return { id: identity.id, parentId, label, sequence: parsed, createdAt: identity.createdAt, requestId: identity.requestId };
  };
  if (change.action === "create") {
    if (editor) throw new EditSequenceRefusalError("An edit sequence already exists. Open it to continue editing.");
    return { version: 1, revision: 1, cursor: identity.id, history: [entry(change.sequence, null, "Start sequence")], redoIds: [], versions: [], exports: [], requests: [request] };
  }
  const sequence = currentEditSequence(editor);
  if (!editor || !sequence) throw new EditSequenceRefusalError("Start an edit sequence first.");
  let next: ProjectEditor = { ...editor, revision: editor.revision + 1 };
  function append(value: EditSequence, label: string) {
    next = { ...next, history: [...next.history, entry(value, editor!.cursor, label)], cursor: identity.id, redoIds: [] };
  }
  if (change.action === "commands") {
    if (!change.commands.length || change.commands.length > EDIT_SEQUENCE_COMMAND_LIMIT) throw new EditSequenceRefusalError(`Apply between one and ${EDIT_SEQUENCE_COMMAND_LIMIT} edit operations.`);
    let value = sequence;
    if (change.sources?.length) {
      if (change.sources.some(source => sequence.sources.some(row => row.id === source.id)) || new Set(change.sources.map(source => source.id)).size !== change.sources.length)
        throw new EditSequenceRefusalError("A frozen source identity cannot be replaced.");
      value = { ...sequence, sources: [...sequence.sources, ...change.sources] };
    }
    for (const command of change.commands) {
      if (command.kind === "insert" && command.source) throw new EditSequenceRefusalError("Import a project source before inserting it.");
      value = applyEditSequenceCommand(value, command);
    }
    append(value, change.label?.trim().slice(0, 160) || "Edit sequence");
  } else if (change.action === "import-source") {
    const existing = sequence.sources.find(source => source.id === change.source.id);
    if (existing && JSON.stringify(existing) !== JSON.stringify(change.source)) throw new EditSequenceRefusalError("A frozen source identity cannot be replaced.");
    append({ ...sequence, sources: existing ? sequence.sources : [...sequence.sources, change.source] }, `Import ${change.source.label}`);
  } else if (change.action === "undo") {
    const current = editor.history.find(row => row.id === editor.cursor)!;
    if (!current.parentId) throw new EditSequenceRefusalError("There is no earlier edit to undo.");
    next = { ...next, cursor: current.parentId, redoIds: [current.id, ...editor.redoIds] };
  } else if (change.action === "redo") {
    const id = editor.redoIds[0], target = editor.history.find(row => row.id === id);
    if (!target || target.parentId !== editor.cursor) throw new EditSequenceRefusalError("There is no edit to redo on this branch.");
    next = { ...next, cursor: id, redoIds: editor.redoIds.slice(1) };
  } else if (change.action === "save-version") {
    const name = change.name.trim().slice(0, 120);
    if (!name) throw new EditSequenceRefusalError("Name this edit version.");
    next = { ...next, versions: [...editor.versions, { id: identity.id, name, entryId: editor.cursor, createdAt: identity.createdAt }] };
  } else if (change.action === "restore-version") {
    const version = editor.versions.find(row => row.id === change.versionId), saved = version && editor.history.find(row => row.id === version.entryId);
    if (!saved) throw new EditSequenceRefusalError("That saved version is unavailable.");
    append(saved.sequence, `Restore ${version!.name}`);
  } else if (change.action === "aspect-version") {
    const name = change.name.trim().slice(0, 120), before = change.before?.trim().slice(0, 120);
    if (!name) throw new EditSequenceRefusalError("Name the new version.");
    const from = editor.cursor;
    append(change.sequence, change.label.trim().slice(0, 160) || "Reframe");
    next = { ...next, versions: [...next.versions,
      ...(before && !editor.versions.some(row => row.entryId === from) ? [{ id: `${identity.id}:before`, name: before, entryId: from, createdAt: identity.createdAt }] : []),
      { id: identity.id, name, entryId: identity.id, createdAt: identity.createdAt }] };
  } else if (change.action === "reserve-export") {
    if (!planEditSequence(sequence).durationFrames) throw new EditSequenceRefusalError("Place footage on the sequence before exporting.");
  } else if (change.action === "export-verdict") {
    const actor = change.actor;
    assertArtistExportVerdict(actor);
    if ((change.verdict !== "approved" && change.verdict !== "rejected") || (change.note !== null && typeof change.note !== "string"))
      throw new EditSequenceVerdictError("A verdict approves or rejects the master, with an optional note.", 400);
    const record = editSequenceExportForVerdict(editor, change);
    const prior: unknown = editor.exportVerdicts;
    if (prior !== undefined && !Array.isArray(prior)) throw new EditSequenceVerdictError("The cut's saved verdicts cannot be read. They are preserved; nothing was recorded.", 409);
    next = { ...next, exportVerdicts: [...(prior ?? []) as readonly EditSequenceExportVerdict[], { id: identity.id, exportId: record.id,
      artifactSha256: record.sha256, sequenceSha256: record.sequenceSha256, verdict: change.verdict, actor, note: change.note,
      recordedAt: identity.createdAt, requestId: identity.requestId }] };
  } else if (change.action === "film-completion") {
    const actor = change.actor;
    assertArtistFilmCompletion(actor);
    if ((change.decision !== "complete" && change.decision !== "reopened") || (change.note !== null && typeof change.note !== "string"))
      throw new EditSequenceVerdictError("A film decision marks the film complete with one approved master, or reopens it, with an optional note.", 400);
    const record = editSequenceExportForVerdict(editor, change);
    const prior: unknown = editor.filmCompletions;
    if (prior !== undefined && !Array.isArray(prior)) throw new EditSequenceVerdictError("The cut's saved film decisions cannot be read. They are preserved; nothing was recorded.", 409);
    /* The verdict that decides it is the master's latest, read here under the store lock, never the one the press saw. */
    const verdict = editSequenceExportVerdict(editor, record), film = editSequenceFilmCompletion(editor);
    const finishedHere = film.complete && film.master?.id === record.id;
    const base = { id: identity.id, exportId: record.id, artifactSha256: record.sha256, sequenceSha256: record.sequenceSha256, entryId: record.entryId };
    const said = { actor, note: change.note, recordedAt: identity.createdAt, requestId: identity.requestId };
    let row: EditSequenceFilmCompletion;
    if (change.decision === "complete") {
      if (verdict?.verdict !== "approved")
        throw new EditSequenceVerdictError("Only a master the artist has approved can be the finished film. Approve this exact master first; nothing was recorded.", 409);
      if (finishedHere) throw new EditSequenceVerdictError("The film is already complete with this master; nothing was recorded.", 409);
      row = { ...base, decision: "complete", verdictId: verdict.id, ...said };
    } else {
      if (!finishedHere || !film.completion || !verdict)
        throw new EditSequenceVerdictError("The film is not complete with this master, so there is nothing to reopen; nothing was recorded.", 409);
      row = { ...base, decision: "reopened", verdictId: verdict.id, completionId: film.completion.id, ...said };
    }
    next = { ...next, filmCompletions: [...(prior ?? []) as readonly EditSequenceFilmCompletion[], row] };
  }
  return { ...next, requests: [...editor.requests, { ...request, entryId: next.cursor,
    ...(change.action === "import-source" ? { importedSourceId: change.source.id } : {}),
    ...(change.action === "reserve-export" ? { exportId: change.exportId } : {}) }] };
}
