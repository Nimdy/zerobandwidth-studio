import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { probeAudioSeconds } from "@/lib/comfy/ffmpeg";
import { DestructiveMaintenanceBusyError, withProjectTimelineMutationMaintenance } from "./destructive-admission";
import { PROJECT_SONG_EXTENSIONS, PROJECT_SONG_MAX_BYTES, projectSongDisplayName, projectSongExtension } from "./project-song";
import { addProjectEditorAudio, getProjectReadOnly } from "./store";
import { resolveRadioTrack } from "./radio-shelf";
import type { ComfyRef, Project, ProjectEditorAudio } from "./types";

/**
 * A SOUND FOR THE CUT (P6, spec §4.5 "A4 SFX"): `POST /api/projects/[id]/edit-sequence/audio`, a multipart `audio` file.
 *
 * The bytes are stored EXACTLY as they arrived, once, at `audio/edit-sfx/<projectId>/<sha256>.<ext>` in the output tree:
 * the name is the content's own SHA-256 and the file is opened for exclusive creation, so nothing can ever write different
 * bytes under it; the same file imported twice is the same record. It is decoded once to prove it is sound and to measure
 * it (CPU, ffmpeg), never transcoded, normalised or trimmed. Only then is it listed in `Project.editorAudio`, which puts it
 * in the edit's source bin; the cut freezes it (by the same SHA-256) only when the artist imports it into a sequence.
 *
 * Under the project-scoped timeline fence the cut's own edits use, so it waits for an edit in flight and refuses while a
 * shot of this project is being changed by its owner. It queues no GPU work.
 */
export const EDIT_AUDIO_SUBFOLDER = "audio/edit-sfx";

export class EditAudioImportError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function editAudioRef(projectId: string, sha256: string, ext: string): ComfyRef {
  return { filename: `${sha256}.${ext}`, subfolder: `${EDIT_AUDIO_SUBFOLDER}/${projectId}`, type: "output" };
}

export interface EditAudioImportDependencies {
  measureSeconds(file: string): Promise<number>;
  now(): string;
  newId(): string;
}
const DEFAULTS: EditAudioImportDependencies = { measureSeconds: probeAudioSeconds, now: () => new Date().toISOString(), newId: () => randomUUID() };

export async function importEditorAudio(projectId: string, file: { readonly name: string; readonly bytes: Uint8Array }, deps: EditAudioImportDependencies = DEFAULTS): Promise<{ project: Project; sound: ProjectEditorAudio; existed: boolean }> {
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(projectId)) throw new EditAudioImportError(400, "Name the project by its id.");
  const ext = projectSongExtension(file.name);
  if (!ext) throw new EditAudioImportError(400, `A sound must be a ${PROJECT_SONG_EXTENSIONS.join(", ")} file.`);
  if (!file.bytes.byteLength) throw new EditAudioImportError(400, "That file is empty.");
  if (file.bytes.byteLength > PROJECT_SONG_MAX_BYTES) throw new EditAudioImportError(413, `A sound must be under ${PROJECT_SONG_MAX_BYTES / (1024 * 1024)} MB.`);
  if (!await getProjectReadOnly(projectId)) throw new EditAudioImportError(404, "Project not found.");
  const sha256 = createHash("sha256").update(file.bytes).digest("hex"), ref = editAudioRef(projectId, sha256, ext);
  const target = path.join(OUTPUT_DIR, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(target), { recursive: true });
  let created = false;
  try { await fs.writeFile(target, file.bytes, { flag: "wx", mode: 0o644 }); created = true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    /* Already here under its own digest: it must still be exactly those bytes. */
    const there = await fs.readFile(target);
    if (createHash("sha256").update(there).digest("hex") !== sha256) throw new EditAudioImportError(409, "A different file sits under this sound's name; nothing was replaced.");
  }
  const seconds = await deps.measureSeconds(target).catch(() => 0);
  if (!(seconds > 0)) {
    /* Only a file this call created, and that no record lists, is removed again. */
    if (created && !(await getProjectReadOnly(projectId))?.editorAudio?.some(row => row.sha256 === sha256)) await fs.rm(target, { force: true });
    throw new EditAudioImportError(422, "That file did not decode as sound.");
  }
  const saved = await addProjectEditorAudio(projectId, { id: deps.newId(), name: projectSongDisplayName(file.name) || "Untitled sound", ref, sha256,
    byteLength: file.bytes.byteLength, durationSeconds: Math.round(seconds * 1000) / 1000, importedAt: deps.now() });
  if (!saved) throw new EditAudioImportError(404, "Project not found.");
  return saved;
}

/**
 * The route body: a multipart `audio` file (music, a voice recording, an effect: any sound the artist has), or JSON
 * `{ radio: "<file>" }` for a track on the local ZB Radio shelf, whose bytes are imported exactly as an upload's are. Either
 * way the project and the sound's record come out; the project's song is never set, so a Film stays a Film.
 */
export async function editAudioImportResponse(request: Request, projectId: string): Promise<Response> {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = await request.json().catch(() => null) as { radio?: unknown } | null;
    if (!body || typeof body !== "object" || Object.keys(body).join() !== "radio" || typeof body.radio !== "string") return Response.json({ error: "Send JSON { radio: \"<file on the radio shelf>\" }." }, { status: 400 });
    const track = await resolveRadioTrack(body.radio);
    if (!track) return Response.json({ error: "That track is not on the radio shelf." }, { status: 404 });
    const bytes = new Uint8Array(await fs.readFile(track.path));
    return importResponse(projectId, { name: track.file, bytes });
  }
  if (!type.includes("multipart/form-data")) return Response.json({ error: "Send a multipart \"audio\" file, or JSON { radio: \"<file on the radio shelf>\" }." }, { status: 400 });
  if (Number(request.headers.get("content-length") ?? 0) > PROJECT_SONG_MAX_BYTES + 64 * 1024) return Response.json({ error: `A sound must be under ${PROJECT_SONG_MAX_BYTES / (1024 * 1024)} MB.` }, { status: 413 });
  const form = await request.formData().catch(() => null), file = form?.get("audio");
  if (!(file instanceof File)) return Response.json({ error: "No audio uploaded." }, { status: 400 });
  if (file.size > PROJECT_SONG_MAX_BYTES) return Response.json({ error: `A sound must be under ${PROJECT_SONG_MAX_BYTES / (1024 * 1024)} MB.` }, { status: 413 });
  return importResponse(projectId, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
}

async function importResponse(projectId: string, file: { readonly name: string; readonly bytes: Uint8Array }): Promise<Response> {
  try {
    const result = await withProjectTimelineMutationMaintenance(projectId, () => importEditorAudio(projectId, file));
    return Response.json(result, { status: result.existed ? 200 : 201 });
  } catch (error) {
    if (error instanceof EditAudioImportError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof DestructiveMaintenanceBusyError) return Response.json({ error: error.message }, { status: 409 });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Importing an Editor sound failed", error);
    return Response.json({ error: "The sound could not be imported." }, { status: 422 });
  }
}
