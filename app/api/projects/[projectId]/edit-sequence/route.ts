import type { NextRequest } from "next/server";
import { editSequenceResponse, executeEditSequenceCommand, getEditSequenceReading } from "@/lib/projects/edit-sequence-server";
import { isEditSequenceExportVerdictRequest, isEditSequenceFilmCompletionRequest, recordEditSequenceExportVerdict, recordEditSequenceFilmCompletion } from "@/lib/projects/edit-sequence-verdict-server";
export const dynamic = "force-dynamic";
export const maxDuration = 1800;
type Ctx = { params: Promise<{ projectId: string }> };
/**
 * Returns the project's edit sequence and the sources it can draw on.
 * Returns `{ editor, sequence, plan, expected, sources }`: the editor history, the current sequence,
 * its frame plan, the sequence identity a command must send as `expected`, and the project's source
 * bin. 404 when the project is missing; 422 when the saved history is invalid. Writes nothing.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  return editSequenceResponse(() => getEditSequenceReading(projectId));
}
/**
 * Applies one command to the project's edit sequence.
 * Body: `expected` (the current sequence identity), `requestId` (stable; resending it replays the first
 * answer) and `action`: `create` {from: "current-cut" | "empty", name?}, `import-source` {sourceKey},
 * `commands` {commands, label?, imports?}, `undo`, `redo`, `save-version` {name}, `restore-version`
 * {versionId}, `aspect-version` {aspect: "16:9" | "9:16" | "1:1", name}, `export`, `export-verdict` or
 * `film-completion`.
 * Every take the result plays is re-hashed before the write. `export` renders the master with FFmpeg
 * (CPU, no GPU job) into `export/<slug>/<exportId>/` under ComfyUI's output, then hands it to the
 * Director's quality-review hook.
 * `export-verdict` {exportId, sha256, sequenceSha256, verdict: "approved" | "rejected", note?} is the
 * artist's own press on one master: it names the export on screen by its id, SHA-256 and sequence
 * SHA-256, the master's file is hashed again, and the verdict is appended to the history as the
 * human's, with its time. This route is the only way to record one; the Director's in-process path
 * refuses it. A new export starts with no verdict, and no export or earlier verdict is changed.
 * `film-completion` {exportId, sha256, sequenceSha256, decision: "complete" | "reopened", note?} is the
 * artist's own decision about the film, named and checked the same way: "complete" marks that master,
 * whose latest verdict must be the artist's approval, as the finished film; "reopened" withdraws the
 * completion that stands on it. Each is appended as the human's, beside the verdicts, which it never
 * changes. A rejection of that master afterwards undoes the completion, and a newer master is never
 * part of it. This route is the only way to record one; the Director's in-process path refuses it.
 * Returns the reading with `project` and `replayed`. 400 when the body or a command is malformed; 404
 * when the project or the named master is missing; 409 while this project has active generation work,
 * when `expected` is stale, a take is unavailable, the named master's bytes are not the ones recorded,
 * the master is not approved or the film is already (or is not) complete with it, or the request id was
 * used for a different edit; 422 when a well-formed command cannot apply to this sequence (it names a
 * missing instance, track or source, collides with a neighbour, lacks the source handles an overlap
 * needs, or edits a locked track) or when an earlier export with this request id failed.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params, input = await request.json().catch(() => null);
  if (isEditSequenceExportVerdictRequest(input)) return editSequenceResponse(() => recordEditSequenceExportVerdict(projectId, input, "human"));
  if (isEditSequenceFilmCompletionRequest(input)) return editSequenceResponse(() => recordEditSequenceFilmCompletion(projectId, input, "human"));
  return editSequenceResponse(() => executeEditSequenceCommand(projectId, input));
}
