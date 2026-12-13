import { NextResponse, type NextRequest } from "next/server";
import {
  LAB_AUDIO_EXTENSIONS,
  LAB_AUDIO_INPUT_MAX_BYTES,
  LAB_INPUT_MAX_BYTES,
  LAB_VIDEO_EXTENSIONS,
  LAB_VIDEO_INPUT_MAX_BYTES,
  LabInputError,
  storeLabImageBytes,
  storeLabImageFromRef,
  storeLabImageFromShotKeyframe,
  storeLabAudioStream,
  storeLabVideoStream,
} from "@/lib/lab/lab-inputs-server";
import { readLabRun } from "@/lib/lab/lab-store";
import { getProjectReadOnly } from "@/lib/projects/store";
import { LabTakeFrameError, saveLabTakeFrame } from "@/lib/lab/lab-take-frame-server";
import { recordLabInputOrigin } from "@/lib/lab/lab-input-origins-store";
import { listLabSavedInputs } from "@/lib/lab/lab-saved-inputs-server";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

/**
 * GET `?kind=take-frame` (the default) or `?kind=character-reference`: the
 * inputs the Lab made itself, newest first, each with where it came from (a
 * take's Run and frame, or a character's adopted picture) and whether its
 * file is still in the store. A read: nothing is created, copied or migrated.
 */
export async function GET(request: NextRequest) {
  const refused = refuseBrowserRequest(request, { everyRequest: true });
  if (refused) return refused;
  const params = new URL(request.url).searchParams;
  const kind = params.get("kind") ?? "take-frame";
  if (kind !== "take-frame" && kind !== "character-reference") {
    return NextResponse.json({ error: "kind is take-frame or character-reference." }, { status: 400 });
  }
  const limit = Number(params.get("limit") ?? 40);
  return NextResponse.json(
    { inputs: await listLabSavedInputs(kind, Number.isFinite(limit) ? limit : 40) },
    { headers: { "cache-control": "no-store" } },
  );
}

/**
 * POST: put a picture or a clip into the Lab's content-addressed input store
 * and get back its SHA-256, which is all a Lab request ever carries.
 *
 * Multipart `file` uploads a picture. A raw body whose Content-Type is a video
 * type (video/mp4, video/quicktime, video/x-matroska, video/webm,
 * video/x-m4v) uploads a clip, STREAMED to disk while it is hashed, so a whole
 * film never sits in memory. A raw body whose Content-Type is an audio type
 * (audio/mpeg, audio/wav, audio/flac, audio/mp4, audio/aac, audio/ogg)
 * uploads a SONG the same way, for the audio-to-video lanes; it is kept only
 * when ffmpeg decodes it. JSON `{ "fromRunId": "<Lab Run>" }` copies that
 * Run's own output (picture or clip), checked against its recorded digest, so
 * "use as input" is by digest exactly like an upload, and records the copy's
 * origin (`take-output`, the Run) so deleting that take permanently can tell
 * whether anything else still uses the copy. JSON
 * `{ "fromShot": { "projectId", "shotId" } }` copies a shot's current
 * keyframe picture, read only: the project is never written and nothing
 * about the shot but its pixels comes along. CPU only: no ComfyUI prompt, no
 * GPU slot, no project write.
 *
 * `{ "fromTakeFrame": { "runId", "frame" } }` ("Use this frame")
 * decodes frame `frame` (an index) of that Lab take with ffmpeg, from the
 * take's own file after it is re-hashed against its receipt, stores it as a
 * lossless full-size PNG and records where it came from
 * (lib/lab/lab-take-frame-server.ts, lib/lab/lab-input-origins-store.ts).
 * A character's adopted picture reaches this store from the character side
 * (`POST /api/characters/[id]/lab-input`): the Lab never reads the library.
 */
export async function POST(request: NextRequest) {
  /* Not behind proxy.ts (a clip is up to 8 GiB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["application/json", "multipart/form-data", "video/*", "audio/*"] });
  if (refused) return refused;
  try {
    const contentType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (contentType === "application/json") {
      const body = (await request.json().catch(() => null)) as { fromRunId?: unknown; fromShot?: unknown; fromTakeFrame?: unknown } | null;
      const keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : [];
      const takeFrame = keys.length === 1 && body?.fromTakeFrame && typeof body.fromTakeFrame === "object" && !Array.isArray(body.fromTakeFrame)
        ? body.fromTakeFrame as { runId?: unknown; frame?: unknown }
        : null;
      if (takeFrame) {
        if (Object.keys(takeFrame).length !== 2 || typeof takeFrame.runId !== "string" || !Object.hasOwn(takeFrame, "frame")) {
          return NextResponse.json({ error: "A take's frame is { fromTakeFrame: { runId, frame } } and nothing else." }, { status: 400 });
        }
        const saved = await saveLabTakeFrame(takeFrame.runId, takeFrame.frame);
        return NextResponse.json({ input: saved.input, origin: saved.origin });
      }
      if (keys.length === 1 && typeof body?.fromRunId === "string") {
        const run = readLabRun(body.fromRunId);
        if (!run) return NextResponse.json({ error: "No such Lab Run." }, { status: 404 });
        if (run.status !== "succeeded" || !run.output) {
          return NextResponse.json({ error: "That Run has no settled output to use." }, { status: 409 });
        }
        const input = await storeLabImageFromRef(run.output.ref, { sha256: run.output.sha256 });
        /* Where the copy came from, so a permanent delete of the take can count who else uses it (lab-delete-server). */
        recordLabInputOrigin(input.sha256, { kind: "take-output", runId: run.runId, takeSha256: run.output.sha256 });
        return NextResponse.json({ input });
      }
      const shot = keys.length === 1 && body?.fromShot && typeof body.fromShot === "object" && !Array.isArray(body.fromShot)
        ? body.fromShot as { projectId?: unknown; shotId?: unknown }
        : null;
      if (shot && Object.keys(shot).length === 2 && typeof shot.projectId === "string" && typeof shot.shotId === "string") {
        const project = await getProjectReadOnly(shot.projectId);
        const found = project?.shots.find((candidate) => candidate.id === shot.shotId) ?? null;
        if (!found) return NextResponse.json({ error: "No such shot." }, { status: 404 });
        if (!found.keyframe) return NextResponse.json({ error: "That shot has no keyframe yet." }, { status: 409 });
        const input = await storeLabImageFromShotKeyframe(found.keyframe);
        return NextResponse.json({ input });
      }
      return NextResponse.json(
        { error: "Send { fromRunId } to use a Lab Run's output, { fromShot: { projectId, shotId } } to use a shot's keyframe, or { fromTakeFrame: { runId, frame } } to save a frame of a take." },
        { status: 400 },
      );
    }
    if (Object.hasOwn(LAB_VIDEO_EXTENSIONS, contentType)) {
      const declaredClip = Number(request.headers.get("content-length") ?? 0);
      if (declaredClip > LAB_VIDEO_INPUT_MAX_BYTES) {
        return NextResponse.json({ error: "Clip too large (max 8 GB)." }, { status: 413 });
      }
      if (!request.body) return NextResponse.json({ error: "The clip's bytes are missing." }, { status: 400 });
      const input = await storeLabVideoStream(request.body, contentType);
      return NextResponse.json({ input });
    }
    if (Object.hasOwn(LAB_AUDIO_EXTENSIONS, contentType)) {
      const declaredSong = Number(request.headers.get("content-length") ?? 0);
      if (declaredSong > LAB_AUDIO_INPUT_MAX_BYTES) {
        return NextResponse.json({ error: "Song too large (max 1 GB)." }, { status: 413 });
      }
      if (!request.body) return NextResponse.json({ error: "The song's bytes are missing." }, { status: 400 });
      const input = await storeLabAudioStream(request.body, contentType);
      return NextResponse.json({ input });
    }
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > LAB_INPUT_MAX_BYTES + 64 * 1024) {
      return NextResponse.json({ error: "Image too large (max 20 MB)." }, { status: 413 });
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "A picture file is required." }, { status: 400 });
    const input = await storeLabImageBytes(new Uint8Array(await file.arrayBuffer()), file.type);
    return NextResponse.json({ input });
  } catch (error) {
    if (error instanceof LabInputError || error instanceof LabTakeFrameError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Storing a Lab input failed", error);
    return NextResponse.json({ error: "The input could not be stored." }, { status: 500 });
  }
}
