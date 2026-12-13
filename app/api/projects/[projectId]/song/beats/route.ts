import {
  beatMeasureResponse,
  clearProjectSongBeats,
  measureProjectSongBeats,
} from "@/lib/projects/beat-measure-server";

/**
 * MEASURE THE SONG'S BEATS, or throw the measurement away.
 *
 * A delegate, like `beat-cut/route.ts`: the policy, the refusals and the
 * wording all live in `beat-measure-server`, so there is one place to read.
 *
 * POST measures and stores. It does not touch `Project.song.beatGrid` — the
 * typed tempo is the artist's and survives; `projectBeatTimes` simply prefers
 * the measurement while it exists.
 *
 * `?stem=1` separates drums with Demucs first and tracks those. It lifted the
 * per-window comb contrast 15-35% on Reality Bends, and it costs minutes of
 * CPU, so it is asked for rather than assumed.
 *
 * Refused (409, with `activeShotIds`) while this project has active generation
 * work, before the analyser runs and again at the write, because a queued
 * Scene Builder shot plan reads the beats.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await params;
  const stem = new URL(request.url).searchParams.get("stem") === "1";
  return beatMeasureResponse(() => measureProjectSongBeats(projectId, { stem }));
}

/**
 * Deletes the song's measured beats, which is how an artist asks for their typed grid back:
 * the typed `beatGrid` is untouched. Logs the change.
 * Returns `{ project }`; 404 when the project is missing; 409 when no song is attached, or while this project has
 * active generation work.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await params;
  return beatMeasureResponse(async () => ({ project: await clearProjectSongBeats(projectId) }));
}
