import { NextResponse, type NextRequest } from "next/server";
import { filmSoundtrackKind } from "@/lib/film/soundtrack-model";
import { requestFilmSoundtrackPass } from "@/lib/film/soundtrack-runner-server";
import {
  filmShotOnsets,
  filmSoundtrackView,
  filmSpectrogramFile,
  filmTrackStream,
  readSpectrogramBytes,
} from "@/lib/film/soundtrack-view-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * GET ?kind=sync|onsets|spectrogram|track — Film mode's reads (Visualize v2, #2).
 *
 *   sync          the film on song time: cuts, beats, sections, every clip's
 *                 own-track facts, the needles and the verdict line
 *   onsets        &shot=<id>: one shot's motion, its track's onsets and the
 *                 song's under it, for the drill-down
 *   spectrogram   &shot=<id> or &of=song: an 8-bit PNG whose grey is absolute
 *                 dBFS (x-spectrogram-db), immutable under its sha ETag
 *   track         &shot=<id>: the clip's own AAC frames, stream-copied to ADTS
 *                 for the browser to decode; nothing is mixed or re-encoded
 *
 * A read: nothing is written.
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const search = request.nextUrl.searchParams;
  const kind = filmSoundtrackKind(search.get("kind") ?? "sync");
  if (!kind) return NextResponse.json({ error: "kind is sync, onsets, spectrogram or track." }, { status: 400 });
  const shotId = search.get("shot");

  if (kind === "sync") {
    const view = await filmSoundtrackView(projectId);
    if (!view) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    return NextResponse.json(view, { headers: { "cache-control": "no-store" } });
  }
  if (kind === "onsets") {
    if (!shotId) return NextResponse.json({ error: "shot is required." }, { status: 400 });
    const onsets = await filmShotOnsets(projectId, shotId);
    if ("error" in onsets) return NextResponse.json({ error: onsets.error }, { status: onsets.status });
    return NextResponse.json(onsets, { headers: { "cache-control": "no-store" } });
  }
  if (kind === "spectrogram") {
    const target = search.get("of") === "song" ? { song: true as const } : shotId ? { shotId } : null;
    if (!target) return NextResponse.json({ error: "shot or of=song is required." }, { status: 400 });
    const found = await filmSpectrogramFile(projectId, target);
    if ("error" in found) return NextResponse.json({ error: found.error }, { status: found.status });
    if (request.headers.get("if-none-match") === found.etag) return new Response(null, { status: 304, headers: { etag: found.etag } });
    const bytes = await readSpectrogramBytes(found.file);
    if (!bytes) return NextResponse.json({ error: "The spectrogram file is missing." }, { status: 404 });
    return new Response(new Uint8Array(bytes), {
      headers: { "content-type": "image/png", etag: found.etag, "cache-control": "private, max-age=31536000, immutable", ...found.meta },
    });
  }
  if (!shotId) return NextResponse.json({ error: "shot is required." }, { status: 400 });
  const track = await filmTrackStream(projectId, shotId);
  if ("error" in track) return NextResponse.json({ error: track.error }, { status: track.status });
  return new Response(track.stream, { headers: { "content-type": "audio/aac", etag: track.etag, "cache-control": "private, no-cache" } });
}

/**
 * Starts a soundtrack measuring pass over this film in the background.
 * POST { action: "measure" } asks the CPU runner for a pass over this film
 * (lib/film/soundtrack-runner-server.ts): each rendered clip, the arrival maps, the song and the
 * needles, one clip at a time. No GPU job, no Run, and it waits whenever the queue has GPU work.
 * Returns 202 `{ accepted: true, status }`. 400 on any other body or when the film has no rendered
 * clip; 404 when the project is missing; 409 while a soundtrack pass is already running (one at a time).
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (body?.action !== "measure") return NextResponse.json({ error: "Send JSON { action: \"measure\" }." }, { status: 400 });
  const requested = await requestFilmSoundtrackPass(projectId);
  if (!requested.accepted) {
    const status = requested.reason === "Project not found." ? 404 : requested.reason?.startsWith("A soundtrack pass is already running") ? 409 : 400;
    return NextResponse.json({ error: requested.reason, status: requested.status }, { status });
  }
  return NextResponse.json({ accepted: true, status: requested.status }, { status: 202 });
}
