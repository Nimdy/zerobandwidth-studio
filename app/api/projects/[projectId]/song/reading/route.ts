import {
  getProjectSongReading,
  patchProjectSongReading,
  readProjectSong,
  songReadingResponse,
} from "@/lib/projects/song-reading-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * THE SONG READING: what `lib/qa/song_reader.py` measured in the attached
 * song, and the artist's corrections on top.
 *
 * A delegate, like `song/beats/route.ts`: the policy, the refusals and the
 * wording live in `song-reading-server`, so there is one place to read.
 *
 * GET returns the EFFECTIVE map — the reading with the overrides applied —
 * or `reading: null` when the song has not been read.
 */
export async function GET(_request: Request, { params }: Ctx) {
  const { projectId } = await params;
  return songReadingResponse(() => getProjectSongReading(projectId));
}

/**
 * Reads the attached song with `lib/qa/song_reader.py` (CPU, seconds) and stores the measurement.
 * Idempotent per audio: the same bytes return the stored reading without running anything, unless
 * `?force=1`. Refused without a song, while the file is missing, and while the reading is locked.
 * Returns the effective reading with `reused` and `project`. 404 when the project is missing; 409 without
 * a song, with its file missing, while locked, when the song was swapped during the read, or while this project
 * has active generation work (checked before the reader runs and again at the write; a reused reading writes
 * nothing and is not refused); 422 when the reader's answer is unusable; 502 when the reader fails; 503 without
 * the cockpit audio venv.
 */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId } = await params;
  const force = new URL(request.url).searchParams.get("force") === "1";
  return songReadingResponse(() => readProjectSong(projectId, { force }));
}

/**
 * Sets the artist's corrections on the song reading and which beats the cut follows.
 * PATCH `{ overrides?, beatSource? }`: `overrides` replaces the artist's layer
 * (moves, splits, merges, labels, the tempo octave, the downbeat, the lock;
 * `null` clears it); `beatSource` names which beats the cut follows ("reading",
 * "measured", "typed"; `null` restores the default precedence). Neither writes
 * a shot.
 * `{ overrides: { locked } }` alone locks or unlocks the corrections already there; a locked layer
 * accepts only `{ locked: false }`. 400 on an unknown or invalid field, or neither field; 409 without a
 * song, before the song is read, while the reading is locked, when the song changed, or while this project
 * has active generation work.
 */
export async function PATCH(request: Request, { params }: Ctx) {
  const { projectId } = await params;
  const body = await request.json().catch(() => undefined);
  return songReadingResponse(() => patchProjectSongReading(projectId, body));
}
