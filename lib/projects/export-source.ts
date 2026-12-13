import { cutFrameRate } from "./clip-frame-rate";
import { planEditedTimeline } from "./timeline-edit";
import { shotClipInSeconds } from "./film-clip-handle";
import { projectSongAmbienceGain, projectSongRef, projectVoiceoverRef } from "@/lib/projects/project-song";
import type { AspectId, ComfyRef, Project } from "@/lib/projects/types";
import { shotClipSpeaksLine } from "@/lib/projects/voice-line";

/** Default and maximum CPU finishing frame rates. */
export const ENHANCE_FPS = 32;
export const ENHANCE_FPS_MAX = 60;

export interface ExportOptions {
  aspect?: AspectId;
  crossfade?: number;
  /** Interpolate at the clip's native resolution before stitching. CPU only. */
  enhance?: boolean;
  enhanceFps?: number;
}

function copyRef(ref: ComfyRef | null): ComfyRef | null {
  return ref ? { filename: ref.filename, subfolder: ref.subfolder ?? "", type: ref.type ?? "output" } : null;
}

/**
 * The effective cut read by export and rechecked under the store lock at
 * publication. Ephemeral only: no new stored schema, receipt or hash version.
 * Labels, prompts and timestamps do not change an existing clip's export.
 */
/** A cut this export source refuses; its message is written for the artist (P0 #18). Client-safe. */
export class ExportSourceError extends Error {
  constructor(message: string) { super(message); this.name = "ExportSourceError"; }
}

export function projectExportSource(project: Project, options: ExportOptions = {}) {
  const opts = { ...options };
  const enhanced = opts.enhance === true;
  if (project.timelineEditMode && (opts.crossfade ?? 0) > 0) throw new ExportSourceError("Frame-edited cuts use their saved per-join frame overlaps. Set global crossfade to zero.");
  if (project.timelineEditMode && enhanced) throw new ExportSourceError("Frame-edited cuts currently export without motion interpolation.");
  const edited = project.timelineEditMode ? planEditedTimeline([...project.shots].sort((a,b) => a.index-b.index), project.timelineEditMode) : null;
  const editByShot = new Map(edited?.map(entry => [entry.shotId, entry]));
  /*
   * THE CUT IS ASSEMBLED AT THE HIGHEST RATE ITS CLIPS CARRY, not the project's
   * declared one. `shot.fps` is what the sampler was ASKED for; the temporal
   * package doubles it in-graph, so a 24 fps shot on that lane writes a 48 fps
   * file. Taking `project.fps` here stitched those clips back down to 24 and
   * discarded frames the GPU had already produced — measured 2026-09-19, where
   * temporal delivered 48 fps in LESS time than standard delivered 24.
   *
   * Frame-edited cuts keep `timelineEditMode.fps` untouched: its trims and holds
   * are counted in FRAMES against that rate, so changing it would move every cut
   * point. Enhanced exports keep their own interpolation target for the same
   * reason — it is the rate being interpolated TO.
   */
  const fps = enhanced
    ? Math.min(ENHANCE_FPS_MAX, Math.max(24, Math.round(opts.enhanceFps ?? ENHANCE_FPS)))
    : project.timelineEditMode?.fps
      ?? Math.min(60, Math.max(1, cutFrameRate(project, project.shots) ?? (Math.round(project.fps) || 24)));
  const audio = copyRef(projectSongRef(project));
  const gain = audio ? projectSongAmbienceGain(project.song) : 0;
  const clips = [...project.shots].sort((a, b) => a.index - b.index)
    .filter(shot => shot.clip)
    .map(shot => ({
      shotId: shot.id,
      ref: copyRef(shot.clip!)!,
      clipRunId: shot.clipRunId ?? null,
      // Without a song every clip already keeps its audio. A zero-gain bed
      // likewise ignores opt-in; changing either inactive control is harmless.
      keepAudio: audio !== null && gain > 0 && shot.keepAmbience === true,
      /*
       * The clip spoke this shot's line (§8ck): only a clip from a Run admitted
       * with the line, never one rendered before it, whose audio the model
       * invented. Written only when true, so a film with no lines produces a
       * publication record byte-identical to before.
       */
      ...(shotClipSpeaksLine(shot) ? { speaks: true } : {}),
      ...(editByShot.has(shot.id) ? { edit: editByShot.get(shot.id)!.edit } : {}),
      seconds: editByShot.get(shot.id)?.seconds ?? (shot.audioStart != null && shot.audioEnd != null && shot.audioEnd > shot.audioStart
        ? shot.audioEnd - shot.audioStart
        : shot.durationSeconds || null),
      /*
       * The slip is written only when it is set, so a project that never used
       * one produces a publication record byte-identical to before. It is
       * deliberately NOT applied in edit mode: a frame-exact cut already names
       * its in and out frames, and a second in-point would silently move a
       * take the producer verified frame by frame.
       */
      /*
       * A Film clip rendered with its lead (`film-clip-handle`, owner 2026-12-06) starts past the still moment before
       * anything moves: its lead joins the slip. A clip rendered before records none, so its record is as before.
       */
      ...(!editByShot.has(shot.id) && shotClipInSeconds(shot) > 0
        ? { startSeconds: shotClipInSeconds(shot) }
        : {}),
      /*
       * Written only when set, so a film of hard cuts produces a publication
       * record byte-identical to before this existed. Excluded in frame-edit
       * mode for the same reason the slip is: a verified frame map already
       * names every boundary and its independent frame-based overlaps.
       */
      ...(!editByShot.has(shot.id) && typeof shot.transitionInSeconds === "number" && shot.transitionInSeconds > 0
        ? { transitionInSeconds: shot.transitionInSeconds }
        : {}),
    }));
  return {
    options: opts,
    plan: {
      ...(project.timelineEditMode ? { editMode: project.timelineEditMode } : {}),
      clips,
      audio,
      voiceover: copyRef(projectVoiceoverRef(project)),
      ambienceGain: clips.some(clip => clip.keepAudio) ? gain : 0,
      aspect: opts.aspect ?? project.aspect,
      fps,
      crossfade: Math.max(0, opts.crossfade ?? 0),
      enhanced,
    },
    // Keep historical optional fields exactly as read. This is a publication
    // comparison, not a migration of an older master or its approval.
    priorFinalCut: structuredClone(project.finalCut ?? null),
    priorFinalCutApproved: project.finalCutApproved === true,
  };
}

export type ProjectExportSource = ReturnType<typeof projectExportSource>;

export function projectExportSourceMatches(project: Project, expected: ProjectExportSource): boolean {
  try { return JSON.stringify(projectExportSource(project, expected.options)) === JSON.stringify(expected); }
  catch { return false; }
}
