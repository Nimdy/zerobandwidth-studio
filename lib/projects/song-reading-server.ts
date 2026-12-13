import "server-only";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { execCockpitPython, cockpitPythonExists, cockpitPythonBin } from "@/lib/qa/cockpit-python";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { getProject, updateProjectSongIfCurrent } from "./store";
import { logActivity } from "./activity";
import { projectAudioBed } from "./project-song";
import { DestructiveMaintenanceBusyError, withProjectTimelineMutationMaintenance } from "./destructive-admission";
import {
  SONG_READER_ANALYSER_VERSION,
  buildSongReading,
  effectiveSongReading,
  parseSongBeatSource,
  parseSongReading,
  parseSongReadingOverrides,
  validateSongReadingOverrides,
  type EffectiveSongReading,
  type SongReadingV1,
} from "./song-reading";
import type { Project, ProjectSong } from "./types";
import { refusalText } from "@/lib/server/refusal-text";

/**
 * READ THE SONG: run `lib/qa/song_reader.py` on the attached file and store
 * what it measured on `Project.song.reading`.
 *
 * Built like `beat-measure-server` on purpose — same interpreter, same GPU
 * hiding, same "the song must still be the song that was measured" refusal —
 * and for the same reasons, which that file sets out.
 *
 * ## Why it waits for this project's admitted work
 *
 * Neither verb here changes a shot, a keyframe, a clip or any hashed source:
 * the song is in no snapshot, so a reading marks nothing stale and supersedes
 * no Run. But the reading, its corrections and `beatSource` decide the beats
 * `projectBeatTimes` returns, and a queued Scene Builder shot plan reads those
 * when the worker reaches it. So both writes take the project's own fence
 * (`withProjectTimelineMutationMaintenance`), as `beat-measure-server` and the
 * typed grid do: another project's render refuses nothing, and a reading
 * answered from the stored record writes nothing and is never refused. A read
 * that runs the analyser is refused before it runs and checked again at the
 * write. The analysis is CPU-only by construction (`execCockpitPython` empties
 * `CUDA_VISIBLE_DEVICES`).
 *
 * ## Idempotent per audio
 *
 * A reading is keyed by the sha256 of the bytes it read and the analyser
 * version. Asking again for the same bytes returns the stored reading without
 * running anything; `force` re-reads anyway. A newer analyser re-reads by
 * itself, because a stale measurement is exactly what the version exists to
 * retire.
 *
 * ## Not yet automatic
 *
 * Owner decision D3 is that the reader runs automatically on attach. §5.9 of
 * the design gates that on H15 — five shelf songs labelled with the
 * spectrogram open, two checked by ear, boundary recall of at least 0.9
 * within one bar with at most one spurious boundary per song, and the correct
 * octave on all five. Until H15 has passed, `SONG_READER_RUNS_ON_ATTACH` stays
 * false and the artist asks with "Read the song". The attach path already
 * calls `readSongAfterAttach`, so switching it on is this one constant.
 */
export const SONG_READER_RUNS_ON_ATTACH = false;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export class SongReadingError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function requireSong(project: Project | null): ProjectSong {
  if (!project) throw new SongReadingError("Project not found.", 404);
  const bed = projectAudioBed(project);
  if (!bed || bed.slot !== "song") {
    throw new SongReadingError("Attach a song before reading it.", 409);
  }
  return bed.track;
}

/** What the routes return: the stored record's effective map, or null when unread. */
export interface SongReadingView {
  readonly projectId: string;
  readonly songName: string;
  readonly reading: EffectiveSongReading | null;
  readonly beatSource: ProjectSong["beatSource"] | null;
  readonly readerRunsOnAttach: boolean;
}

function view(project: Project): SongReadingView {
  const song = project.song ?? null;
  return {
    projectId: project.id,
    songName: song?.name ?? "",
    reading: effectiveSongReading(song),
    beatSource: parseSongBeatSource(song?.beatSource),
    readerRunsOnAttach: SONG_READER_RUNS_ON_ATTACH,
  };
}

export async function getProjectSongReading(projectId: string): Promise<SongReadingView> {
  const project = await getProject(projectId);
  requireSong(project);
  return view(project!);
}

export async function readProjectSong(
  projectId: string,
  options: { force?: boolean } = {},
): Promise<SongReadingView & { reused: boolean; project: Project }> {
  const project = await getProject(projectId);
  const song = requireSong(project);

  const file = refToPath(song.ref);
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(file);
  } catch {
    throw new SongReadingError(`The file for “${song.name}” is missing, so it cannot be read.`, 409);
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  const stored = parseSongReading(song.reading);
  const overrides = parseSongReadingOverrides(song.readingOverrides);
  /* Reuse FIRST: asking again for the same bytes runs nothing, so a lock has
   * nothing to refuse — and "Read the song" on a locked song used to answer
   * with an error the panel offered no way out of. */
  if (!options.force && stored && stored.identity.sha256 === sha256
    && stored.analyser.version === SONG_READER_ANALYSER_VERSION) {
    return { ...view(project!), reused: true, project: project! };
  }
  /*
   * A lock freezes a MEASUREMENT. When the stored record can no longer be read
   * (a record-version bump makes every older one unreadable; so does any
   * record the validator rejects) there is nothing left to freeze, and
   * honouring the lock would leave the song with no route out: POST refused
   * as locked, PATCH refused for want of a reading, the panel showing only a
   * button that fails. So the lock only holds over a readable reading.
   */
  if (stored && overrides?.locked && overrides.forSha256 === sha256) {
    throw new SongReadingError(
      "This song's reading is locked. Unlock it before reading the song again.", 409,
    );
  }
  /* Refused before the reader runs, while this project has admitted work; the write below checks again. */
  await withProjectTimelineMutationMaintenance(projectId, async () => undefined);

  if (!cockpitPythonExists()) {
    throw new SongReadingError(
      `Reading the song needs the cockpit audio venv (${cockpitPythonBin()}), which this host does not have.`,
      503,
    );
  }

  const script = path.join(process.cwd(), "lib", "qa", "song_reader.py");
  let output: unknown;
  try {
    /* Seconds for a mix (2-5 s measured on the radio shelf); generous so a
     * slow host is never mistaken for a broken reader. */
    const { stdout } = await execCockpitPython([script, file, "--json"], { timeout: 180_000 });
    output = JSON.parse(stdout.trim().split("\n").pop() ?? "{}");
  } catch (cause) {
    /* A refusal ("this audio is silent") exits 1 with its JSON on stdout. */
    const stdout = (cause as { stdout?: string })?.stdout;
    try {
      output = stdout ? JSON.parse(stdout.trim().split("\n").pop() ?? "{}") : null;
    } catch {
      output = null;
    }
    if (!output) {
      /* The reader's own failure names its command line and host paths; it goes to the server log (P0 #18). */
      console.error(`The song reader could not read the song ${song.name}`, cause);
      throw new SongReadingError(`The song reader could not read “${song.name}”. The server log has the detail.`, 502);
    }
  }

  const built = buildSongReading(
    output,
    { ref: song.ref, attachedAt: song.attachedAt, sha256, byteLength: bytes.byteLength },
    new Date().toISOString(),
  );
  if (!built.ok) throw new SongReadingError(built.reason, 422);

  /* The song must still be the song that was read — compared and written
   * under one lock (`updateProjectSongIfCurrent`), after the project's fence
   * again, since a job may have been admitted while the reader ran. */
  const saved = await withProjectTimelineMutationMaintenance(projectId, () => updateProjectSongIfCurrent(
    projectId,
    { ref: song.ref, attachedAt: song.attachedAt },
    (current) => ({ ...current, reading: built.reading }),
  ));
  if (saved.outcome === "missing") throw new SongReadingError("Project not found.", 404);
  if (saved.outcome === "stale") {
    throw new SongReadingError(
      `The song changed while “${song.name}” was being read, so that reading was not saved. `
      + "Read the song that is attached now.",
      409,
    );
  }

  const reading: SongReadingV1 = built.reading;
  await logActivity(
    projectId,
    "scene",
    `Read “${song.name}”: ${reading.tempo.bpm.toFixed(2)} BPM `
    + `(${reading.tempo.steady ? "one grid" : "drifting, beat list"}, octave by ${reading.tempo.decidedBy}`
    + `${reading.tempo.margin < 1.2 ? `, margin ${reading.tempo.margin.toFixed(2)} — choose it by ear` : ""}), `
    + `${reading.sections.length} section${reading.sections.length === 1 ? "" : "s"}, `
    + `tag ${reading.tag.present ? `with ${reading.tag.sections.length} headers` : "absent"}`,
    "good",
  );
  return { ...view(saved.project), reused: false, project: saved.project };
}

/**
 * The artist's layer and the beat source, set through one PATCH.
 *
 * `overrides: null` clears the layer; an object REPLACES it (the client sends
 * the whole layer it wants, which keeps a PATCH idempotent) — EXCEPT
 * `{ locked }` alone, which locks or unlocks the corrections already there
 * and keeps them. (Locking by replacement threw away every move, split and
 * label the lock was meant to freeze.) A locked layer accepts only
 * `{ locked: false }`. `beatSource: null` goes back to the default precedence.
 *
 * Without a readable reading only the two ways OUT are accepted — clearing
 * the layer, or unlocking it — so an unreadable record never strands a lock.
 */
export async function patchProjectSongReading(
  projectId: string,
  body: unknown,
): Promise<SongReadingView & { project: Project }> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new SongReadingError("Send JSON { overrides?, beatSource? }.", 400);
  }
  const input = body as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (key !== "overrides" && key !== "beatSource") {
      throw new SongReadingError(`Unknown field "${key}". Send { overrides?, beatSource? }.`, 400);
    }
  }
  if (!("overrides" in input) && !("beatSource" in input)) {
    throw new SongReadingError("Send at least one of overrides or beatSource.", 400);
  }
  const project = await getProject(projectId);
  const song = requireSong(project);

  let beatSource: ProjectSong["beatSource"] | null | undefined;
  if ("beatSource" in input) {
    if (input.beatSource === null) beatSource = null;
    else {
      const parsed = parseSongBeatSource(input.beatSource);
      if (!parsed) throw new SongReadingError('beatSource must be "reading", "measured", "typed" or null.', 400);
      beatSource = parsed;
    }
  }

  const reading = parseSongReading(song.reading);
  let overrides: ProjectSong["readingOverrides"] | null | undefined;
  const lockOnly = isRecord(input.overrides) && Object.keys(input.overrides).length === 1
    && typeof input.overrides.locked === "boolean";
  if ("overrides" in input && !reading) {
    const current = parseSongReadingOverrides(song.readingOverrides);
    if (input.overrides === null) overrides = null;
    else if (lockOnly && (input.overrides as { locked: boolean }).locked === false) {
      overrides = current ? { ...current, locked: false, updatedAt: new Date().toISOString() } : null;
    } else {
      throw new SongReadingError("Read the song before correcting its reading.", 409);
    }
  } else if ("overrides" in input && reading) {
    const current = parseSongReadingOverrides(song.readingOverrides);
    const mine = current && current.forSha256 === reading.identity.sha256 ? current : null;
    const locked = mine?.locked === true;
    if (input.overrides === null) {
      if (locked) throw new SongReadingError("This reading is locked. Unlock it before clearing it.", 409);
      overrides = null;
    } else {
      const now = new Date().toISOString();
      const validated = validateSongReadingOverrides(input.overrides, reading, now);
      if (!validated.ok) throw new SongReadingError(validated.reason, 400);
      if (locked && !(lockOnly && validated.overrides.locked === false)) {
        throw new SongReadingError("This reading is locked. Send { locked: false } to unlock it first.", 409);
      }
      /* `{ locked }` alone keeps every correction and only moves the lock. */
      overrides = lockOnly && mine
        ? { ...mine, locked: validated.overrides.locked === true, updatedAt: now }
        : validated.overrides;
    }
  }
  if (beatSource === "reading" && !reading) {
    throw new SongReadingError("Read the song before cutting to its reading.", 409);
  }

  const saved = await withProjectTimelineMutationMaintenance(projectId, () => updateProjectSongIfCurrent(
    projectId,
    { ref: song.ref, attachedAt: song.attachedAt },
    (current) => {
      const next: ProjectSong = { ...current };
      if (overrides === null) delete next.readingOverrides;
      else if (overrides) next.readingOverrides = overrides;
      if (beatSource === null) delete next.beatSource;
      else if (beatSource) next.beatSource = beatSource;
      return next;
    },
  ));
  if (saved.outcome === "missing") throw new SongReadingError("Project not found.", 404);
  if (saved.outcome === "stale") {
    throw new SongReadingError("The song changed; reload before correcting its reading.", 409);
  }
  return { ...view(saved.project), project: saved.project };
}

/**
 * Called by the attach path after a song is stored. Does nothing until H15
 * has passed and `SONG_READER_RUNS_ON_ATTACH` is switched on; then it reads in
 * the background through the SAME function "Read the song" calls, logging a
 * failure rather than failing the attach.
 */
export function readSongAfterAttach(projectId: string): void {
  if (!SONG_READER_RUNS_ON_ATTACH) return;
  void readProjectSong(projectId).catch(async (error) => {
    await logActivity(
      projectId,
      "scene",
      `The song could not be read on attach: ${refusalText(error, "the reader failed; the server log has the detail", "Reading a song on attach failed")}`,
      "warn",
    ).catch(() => undefined);
  });
}

/**
 * One response shape for every verb, so the route file stays a delegate.
 *
 * Plain `Response.json` rather than `NextResponse`: the attach path imports
 * this module (`readSongAfterAttach`), and pulling `next/server` into the song
 * attach broke every caller that loads it outside Next — the attach's own
 * tests first among them.
 */
export async function songReadingResponse(run: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await run());
  } catch (error) {
    if (error instanceof SongReadingError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof DestructiveMaintenanceBusyError) {
      return Response.json({ error: error.message, activeShotIds: error.activeShotIds }, { status: 409 });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Reading a song failed", error);
    return Response.json({ error: "The song could not be read." }, { status: 422 });
  }
}
