import "server-only";
import { NextResponse } from "next/server.js";
import { getProject, remapShotsToSlots } from "./store";
import { logActivity } from "./activity";
import {
  DestructiveMaintenanceBusyError,
  withProjectTimelineMutationMaintenance,
} from "./destructive-admission";
import {
  planBeatAlignedCut,
  projectAudioBed,
  projectBeatTimes,
  projectSongBeatSource,
  type BeatAlignedCutPlan,
} from "./project-song";
import { effectiveSongReading, type SongBeatSource } from "./song-reading";
import type { Project } from "./types";

/**
 * SNAP THE CUT TO THE SONG'S BEAT — preview, then apply.
 *
 * 8br measured that the model does not read the music's timing: handed the song
 * as a real conditioning input it reproduces the audio exactly and ignores
 * where the beats are. So a cut that follows the song has to be EDITED to
 * follow it, which is what this does.
 *
 * ## Why there is a preview at all
 *
 * Because applying is not a small thing. It rewrites every shot's index, audio
 * range and `durationSeconds`, and `durationSeconds` reaches further than its
 * name suggests: it is inside the hashed keyframe snapshot, so a remap while a
 * keyframe Run is in flight makes that Run fail adoption with "the Project or
 * Shot changed" and throws away an image the GPU already made. It also reaches
 * the export, where a clip whose native length no longer matches its slot is
 * speed-ramped to fit.
 *
 * `withProjectTimelineMutationMaintenance` refuses while any job of this
 * project is admitted, which covers the in-flight case (P3: it is the project's
 * own fence, so a render of another project no longer refuses the snap). The preview covers the rest: a producer sees
 * the seconds before anything moves.
 *
 * ## What the undo is, and what it is not
 *
 * `remapShotsToSlots` now snapshots `originalShotOrder` the way every other
 * index writer does, so **Restore order** brings the ORDER back. There is no
 * timing undo — nothing in this tree stores a previous set of audio ranges — so
 * the preview says so rather than letting a producer assume one.
 */

export class BeatCutError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface BeatCutPreview {
  readonly projectId: string;
  readonly songName: string;
  readonly songDurationSeconds: number;
  /** Median tempo, measured or typed. Display only — the cut uses the beat TIMES. */
  readonly bpm: number;
  /** Where the beats came from, because the two are not equally trustworthy. */
  readonly beatSource: SongBeatSource;
  readonly everyNBeats: number;
  readonly plan: BeatAlignedCutPlan;
  readonly rows: readonly {
    readonly shotId: string;
    readonly label: string;
    readonly fromSeconds: number | null;
    readonly toStart: number;
    readonly toEnd: number;
    readonly durationSeconds: number;
    readonly movedBySeconds: number | null;
  }[];
  /** Stated, not implied: order comes back, timing does not. */
  readonly undo: string;
}

/**
 * The tempo to SHOW. A measured song may not have one constant tempo at all —
 * this is the median for a producer to read, never what the cut is planned on.
 */
function songBeatBpm(track: Project["song"] & {}): number {
  const source = projectSongBeatSource(track);
  if (source === "reading") return effectiveSongReading(track)?.bpm ?? 0;
  if (source === "typed") return track.beatGrid?.bpm ?? 0;
  return track.measuredBeats?.bpm ?? track.beatGrid?.bpm ?? 0;
}

/** Beats per cut candidate. 1 is every beat; 4 is every bar in common time. */
function resolveEveryNBeats(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(n) && n >= 1 && n <= 64 ? n : 1;
}

function requireProjectForBeatCut(project: Project | null): Project {
  if (!project) throw new BeatCutError("Project not found.", 404);
  const bed = projectAudioBed(project);
  if (!bed || bed.slot !== "song") {
    throw new BeatCutError(
      "This project has no song to cut against. Attach one on the timeline first.",
      409,
    );
  }
  /*
   * EITHER SOURCE OF BEATS WILL DO, and checking only for the typed grid made
   * the measured lane dead on arrival: a song with 596 measured beats and no
   * typed tempo was refused here with "type a tempo", while `projectBeatTimes`
   * three lines down would have returned every one of them. Caught by driving
   * the real route rather than by any test — the guard was correct for the
   * world it was written in and silently wrong once there were two ways to have
   * a beat.
   *
   * So the question is the one the planner actually asks: are there beats?
   */
  if (!projectBeatTimes(project).length) {
    throw new BeatCutError(
      "This song has no beats to cut against. Measure them on the timeline, or type a tempo and first beat.",
      409,
    );
  }
  if (!project.shots.length) throw new BeatCutError("Add a shot before snapping the cut.", 409);
  return project;
}

/**
 * ONE construction of the plan, called by both verbs.
 *
 * The preview and the apply each built this themselves, and they had already
 * drifted: threading the shot's `fps` through reached one and not the other, so
 * a producer could accept a previewed cut and be given a different one. tsc
 * caught that instance; the next would have been a value it could not see.
 */
function planFor(project: Project, everyNBeats: number): BeatAlignedCutPlan {
  const bed = projectAudioBed(project)!;
  return planBeatAlignedCut({
    shots: [...project.shots].sort((a, b) => a.index - b.index).map((shot) => ({
      id: shot.id,
      label: shot.label,
      durationSeconds: shot.durationSeconds,
      sceneNumber: shot.sceneNumber ?? null,
      fps: shot.fps,
    })),
    beats: projectBeatTimes(project, everyNBeats),
    songDurationSeconds: bed.track.durationSeconds,
  });
}

export async function previewProjectBeatCut(
  projectId: string,
  everyNBeatsInput?: unknown,
): Promise<BeatCutPreview> {
  const project = requireProjectForBeatCut(await getProject(projectId));
  const bed = projectAudioBed(project)!;
  const everyNBeats = resolveEveryNBeats(everyNBeatsInput);
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);
  const plan = planFor(project, everyNBeats);

  /*
   * The rows are the POINT of the preview: what each shot is today and where it
   * lands. `fromSeconds` is the shot's own length rather than its current
   * position, because today it has no position — `audioStart` is null on every
   * shot until the first time this runs.
   */
  const bySlot = plan.ok ? new Map(plan.slots.map((slot) => [slot.shotId, slot])) : new Map();
  return {
    projectId,
    songName: bed.track.name,
    songDurationSeconds: bed.track.durationSeconds,
    bpm: songBeatBpm(bed.track),
    /* What `projectBeatTimes` actually used — a presence check of its own
     * would name the wrong source once an artist chooses one. */
    beatSource: projectSongBeatSource(bed.track) ?? "typed",
    everyNBeats,
    plan,
    rows: ordered.map((shot) => {
      const slot = bySlot.get(shot.id);
      return {
        shotId: shot.id,
        label: shot.label,
        fromSeconds: shot.audioStart,
        toStart: slot?.start ?? 0,
        toEnd: slot?.end ?? 0,
        durationSeconds: slot ? Math.round((slot.end - slot.start) * 100) / 100 : shot.durationSeconds,
        movedBySeconds: slot && shot.audioStart !== null
          ? Math.round((slot.start - shot.audioStart) * 100) / 100
          : null,
      };
    }),
    undo: "Restore order brings the shot ORDER back. It does not restore the previous timing — nothing here stores it.",
  };
}

export async function applyProjectBeatCut(
  projectId: string,
  everyNBeatsInput?: unknown,
): Promise<Project> {
  /*
   * The whole apply sits inside the maintenance fence, INCLUDING the re-plan.
   * Planning outside it and writing inside would let a shot's duration change
   * between the two, so the producer would accept one cut and get another.
   */
  return withProjectTimelineMutationMaintenance(projectId, async () => {
    const project = requireProjectForBeatCut(await getProject(projectId));
    const bed = projectAudioBed(project)!;
    const everyNBeats = resolveEveryNBeats(everyNBeatsInput);
    const plan = planFor(project, everyNBeats);
    if (!plan.ok) throw new BeatCutError(plan.reason, 409);

    const updated = await remapShotsToSlots(
      projectId,
      plan.slots.map((slot) => ({
        shotId: slot.shotId,
        start: slot.start,
        end: slot.end,
        scene: slot.scene,
      })),
    );
    if (!updated) throw new BeatCutError("Project not found.", 404);

    /*
     * Logged with the numbers, like the bridge's landing frame and the audio
     * lane's slice: a producer reading the ledger should see what the cut
     * became without opening anything.
     */
    await logActivity(
      projectId,
      "scene",
      `Snapped ${plan.slots.length} cut${plan.slots.length === 1 ? "" : "s"} to the beat of `
      + `“${bed.track.name}” at ${songBeatBpm(bed.track).toFixed(2)} BPM`
      + ` (${projectSongBeatSource(bed.track) ?? "typed"})`
      + `${everyNBeats > 1 ? `, every ${everyNBeats} beats` : ""} `
      + `· the cut now runs ${plan.endsAt.toFixed(2)}s`,
      "good",
    );
    return updated;
  });
}

/** One response shape for both verbs, so a route file stays a delegate. */
export async function beatCutResponse(run: () => Promise<unknown>): Promise<Response> {
  try {
    return NextResponse.json(await run());
  } catch (error) {
    if (error instanceof BeatCutError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof DestructiveMaintenanceBusyError) {
      return NextResponse.json(
        { error: error.message, activeShotIds: error.activeShotIds },
        { status: 409 },
      );
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Snapping the cut to the beat failed", error);
    return NextResponse.json({ error: "The cut could not be snapped to the beat." }, { status: 422 });
  }
}
