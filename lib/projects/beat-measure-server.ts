import "server-only";
import path from "node:path";
import { NextResponse } from "next/server";
import { execCockpitPython, cockpitPythonExists, cockpitPythonBin } from "@/lib/qa/cockpit-python";
import { getProject, setProjectSong } from "./store";
import { logActivity } from "./activity";
import { cleanBeatTimes, projectAudioBed } from "./project-song";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { DestructiveMaintenanceBusyError, withProjectTimelineMutationMaintenance } from "./destructive-admission";
import type { Project, ProjectSong } from "./types";

/**
 * MEASURE THE BEATS OFF THE SONG FILE.
 *
 * ## Why this is not a tempo detector
 *
 * The obvious build here was "detect the BPM so the artist does not have to
 * type it", and it was the wrong one. Measured across the radio shelf
 * 2026-09-22 (MEASURED_REFERENCE 8bt), ELEVEN of twenty-four tracks have no
 * single tempo to detect: Reality Bends accelerates 124.5 -> 129.0 BPM over its
 * length and Wild Free steps 120 -> 150 at 0:30. For those, the best possible
 * constant grid is 1.07 s and 4.51 s out at its worst, where a frame at 24 fps
 * is 0.042 s. A more precise BPM does not help a song that has more than one.
 *
 * So `lib/qa/beat_track.py` returns the beat TIMES, `projectBeatTimes` prefers
 * them, and every planner downstream already took an array of seconds.
 *
 * ## Why it runs on the CPU
 *
 * Through `execCockpitPython`, which hides the GPU from its child. The analysis
 * is FFTs and a dynamic programme; it has no business near the card.
 *
 * ## Why it waits for this project's admitted work
 *
 * The beats are not in any render snapshot, but a queued Scene Builder shot
 * plan reads them (`projectBeatTimes`) when the worker reaches it, so a
 * measurement stored under it would move the cuts it plans. Both verbs take
 * the project's own fence (`withProjectTimelineMutationMaintenance`), the one
 * the beat cut and the typed grid take: another project's render refuses
 * nothing. A measurement is refused before the analyser runs, so a stem pass
 * is not spent on a write that cannot land, and again at the write, because a
 * job admitted during a long analysis is just as active.
 *
 * ## What it does not do
 *
 * It does not write `beatGrid`. The typed grid is the artist's own number and
 * this never overwrites it — `projectBeatTimes` prefers the measurement, and
 * clearing the measurement is how an artist says they want their grid back.
 * Nor does it auto-run on attach: measuring takes tens of seconds and the
 * artist should be the one who asks.
 */

export class BeatMeasureError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Shape `beat_track.py` prints. Validated rather than trusted — it is a subprocess. */
interface TrackerResult {
  ok?: boolean;
  error?: string;
  bpm?: number;
  steady?: boolean;
  offsetSeconds?: number | null;
  confidence?: number;
  constantGridWorstErrorSeconds?: number;
  trackedFrom?: string;
  beats?: unknown;
  tempo?: { start?: number; end?: number; min?: number; max?: number; spread?: number };
  alternates?: { bpm?: number; label?: string }[];
}

function requireSong(project: Project | null): ProjectSong {
  if (!project) throw new BeatMeasureError("Project not found.", 404);
  const bed = projectAudioBed(project);
  if (!bed || bed.slot !== "song") {
    throw new BeatMeasureError("Attach a song before measuring its beats.", 409);
  }
  return bed.track;
}

export interface BeatMeasurement {
  readonly projectId: string;
  readonly songName: string;
  readonly bpm: number;
  readonly steady: boolean;
  readonly beatCount: number;
  readonly confidence: number;
  readonly constantGridWorstErrorSeconds: number;
  readonly trackedFrom: string;
  /**
   * The exact grid a STEADY song could be typed with, or null when there is no
   * grid to type. Reported rather than written: the artist's manual grid is
   * theirs, and this is the arithmetic done for them if they want it.
   */
  readonly typeableOffsetSeconds: number | null;
  readonly tempo: { start: number; end: number; min: number; max: number; spread: number };
  readonly alternates: readonly { bpm: number; label: string }[];
  /** Plain words for the panel, because the numbers alone do not say what to do. */
  readonly verdict: string;
}

export async function measureProjectSongBeats(
  projectId: string,
  options: { stem?: boolean } = {},
): Promise<{ measurement: BeatMeasurement; project: Project }> {
  const project = await getProject(projectId);
  const song = requireSong(project);
  /* Refused before the analyser runs, while this project has admitted work; the write below checks again. */
  await withProjectTimelineMutationMaintenance(projectId, async () => undefined);

  if (!cockpitPythonExists()) {
    throw new BeatMeasureError(
      `Measuring beats needs the cockpit audio venv (${cockpitPythonBin()}), which this host does not have. `
      + "Type a tempo on the timeline instead.",
      503,
    );
  }

  const script = path.join(process.cwd(), "lib", "qa", "beat_track.py");
  const args = [script, refToPath(song.ref), "--json"];
  if (options.stem) args.push("--stem");

  let parsed: TrackerResult;
  try {
    /*
     * Generous, and deliberately so: the analysis is a few seconds for a mix
     * and several MINUTES when `--stem` runs Demucs over a five-minute track on
     * CPU. A timeout that killed the stem path would look exactly like a broken
     * analyser.
     */
    const { stdout } = await execCockpitPython(args, { timeout: options.stem ? 1_800_000 : 180_000 });
    parsed = JSON.parse(stdout.trim().split("\n").pop() ?? "{}") as TrackerResult;
  } catch (cause) {
    /* The analyser's own failure names its command line and host paths; it goes to the server log (P0 #18). */
    console.error(`The beat analyser could not read the song ${song.name}`, cause);
    throw new BeatMeasureError(`The beat analyser could not read “${song.name}”. The server log has the detail.`, 502);
  }

  if (!parsed.ok) {
    throw new BeatMeasureError(parsed.error ?? "The beat analyser found no beat in this song.", 422);
  }

  const times = cleanBeatTimes(parsed.beats, song.durationSeconds);
  if (times.length < 4) {
    throw new BeatMeasureError(
      "The analyser returned too few usable beats to cut against.", 422,
    );
  }

  /*
   * THE SONG MUST STILL BE THE SONG THAT WAS MEASURED.
   *
   * This is the same check `commitProjectBeatGrid` makes for a typed tempo, and
   * it matters more here because the analysis is not instant: seconds for a
   * mix, and up to THIRTY MINUTES when `--stem` runs Demucs over a full track.
   * An artist can easily swap the track inside that window.
   *
   * Without it, two things happen and the second is worse than the first. The
   * new song silently inherits the old song's beats, so every cut lands on
   * nothing. And because the write is `{...song}` — a SNAPSHOT taken before the
   * analysis — it would put the OLD song back, undoing the swap and pointing
   * the project at a file the artist may have already replaced.
   *
   * So it refuses and says what happened, rather than writing either.
   *
   * The write waits for this project's admitted work again here: the check
   * before the analysis cannot see a job admitted while it ran.
   */
  const bpm = Number(parsed.bpm);
  const steady = parsed.steady === true;
  const worst = Number(parsed.constantGridWorstErrorSeconds ?? 0);
  const updated = await withProjectTimelineMutationMaintenance(projectId, async () => {
    const current = await getProject(projectId);
    const nowSong = current?.song;
    if (!nowSong || nowSong.attachedAt !== song.attachedAt
        || nowSong.ref.filename !== song.ref.filename
        || (nowSong.ref.subfolder ?? "") !== (song.ref.subfolder ?? "")) {
      throw new BeatMeasureError(
        `The song changed while “${song.name}” was being measured, so those beats were not saved. `
        + "Measure the song that is attached now.",
        409,
      );
    }
    if (!Number.isFinite(bpm) || bpm <= 0) {
      throw new BeatMeasureError("The analyser returned no usable tempo for this song.", 422);
    }
    return setProjectSong(projectId, {
      ...nowSong,
      measuredBeats: {
        version: 1,
        times,
        bpm,
        steady,
        constantGridWorstErrorSeconds: Number.isFinite(worst) ? worst : 0,
        confidence: Number(parsed.confidence) || 0,
        trackedFrom: typeof parsed.trackedFrom === "string" ? parsed.trackedFrom : "full mix",
        measuredAt: new Date().toISOString(),
      },
    });
  });
  if (updated.outcome === "missing") throw new BeatMeasureError("Project not found.", 404);

  const tempo = {
    start: Number(parsed.tempo?.start) || bpm,
    end: Number(parsed.tempo?.end) || bpm,
    min: Number(parsed.tempo?.min) || bpm,
    max: Number(parsed.tempo?.max) || bpm,
    spread: Number(parsed.tempo?.spread) || 0,
  };

  const verdict = steady
    ? `This song holds one tempo. A typed grid would have worked too — `
      + `${bpm.toFixed(2)} BPM with its first beat at `
      + `${Number(parsed.offsetSeconds ?? 0).toFixed(3)} s, whose worst cut lands `
      + `${(worst * 1000).toFixed(0)} ms from the beat.`
    : `This song does not hold one tempo (${tempo.start.toFixed(1)} to ${tempo.end.toFixed(1)} BPM). `
      + `A typed grid would put a cut ${worst.toFixed(2)} s from the beat at its worst, `
      + `so the cut follows these ${times.length} measured beats instead.`;

  await logActivity(
    projectId,
    "scene",
    `Measured ${times.length} beats in “${song.name}” — ${bpm.toFixed(2)} BPM, `
    + `${steady ? "steady" : `drifting ${tempo.start.toFixed(1)}→${tempo.end.toFixed(1)} BPM`}`
    + ` (confidence ${(Number(parsed.confidence) || 0).toFixed(1)}, read off the ${parsed.trackedFrom})`,
    "good",
  );

  return {
    project: updated.project,
    measurement: {
      projectId,
      songName: song.name,
      bpm,
      steady,
      beatCount: times.length,
      confidence: Number(parsed.confidence) || 0,
      constantGridWorstErrorSeconds: worst,
      trackedFrom: typeof parsed.trackedFrom === "string" ? parsed.trackedFrom : "full mix",
      typeableOffsetSeconds: steady && Number.isFinite(Number(parsed.offsetSeconds))
        ? Number(parsed.offsetSeconds)
        : null,
      tempo,
      alternates: (parsed.alternates ?? [])
        .filter((a) => Number.isFinite(Number(a?.bpm)))
        .map((a) => ({ bpm: Number(a.bpm), label: String(a.label ?? "") })),
      verdict,
    },
  };
}

/** Drop the measurement, which is how an artist says "use my typed grid". */
export async function clearProjectSongBeats(projectId: string): Promise<Project> {
  const { song, updated } = await withProjectTimelineMutationMaintenance(projectId, async () => {
    const project = await getProject(projectId);
    const song = requireSong(project);
    const { measuredBeats: _dropped, ...without } = song;
    return { song, updated: await setProjectSong(projectId, without) };
  });
  if (updated.outcome === "missing") throw new BeatMeasureError("Project not found.", 404);
  await logActivity(projectId, "scene", `Cleared the measured beats for “${song.name}”`, "info");
  return updated.project;
}

/** One response shape for both verbs, so the route file stays a delegate. */
export async function beatMeasureResponse(run: () => Promise<unknown>): Promise<Response> {
  try {
    return NextResponse.json(await run());
  } catch (error) {
    if (error instanceof BeatMeasureError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json({ error: error.message, activeShotIds: error.activeShotIds }, { status: 409 });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Measuring a song's beats failed", error);
    return NextResponse.json({ error: "The beats could not be measured." }, { status: 422 });
  }
}
