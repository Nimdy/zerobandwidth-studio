import { LTX25_MAX_SECONDS, ltx25Frames } from "@/lib/comfy/ltx-timing";
import type { Shot } from "./types";

/**
 * A FILM CLIP IS RENDERED LONGER THAN ITS SLOT (owner, 2026-11-20: "most videos need .5 seconds added for continuous
 * looking motions... and not stop to movement"; "in other editors with AI clips they normally allow shots to overlap").
 * An LTX take settles toward stillness at its end, and a take is a whole number of 8-frame steps plus one, rounded DOWN
 * from the seconds asked: take 3's 5.5 s slots rendered 129 frames, 5.375 s, and the cut froze each one's last frame
 * for the 3 frames it lacked. So a Film shot's clip is asked for its slot plus at least half a second, rounded UP to the
 * next frame count the graph makes: the cut plays the slot and the next shot covers the rest, which is never seen
 * (the stopping tail is trimmed, nothing freezes), and a scene change has spare opening frames to dissolve from.
 *
 * The shot's `durationSeconds` stays its slot: the cut, the film's length and every reading of it are unchanged. Only
 * what is asked of the graph (the Run's snapshot, its receipt and the Motion proposal) carries the handle. A shot with no
 * Film metadata is asked for exactly its duration, as before.
 */
export const FILM_CLIP_HANDLE_SECONDS = 0.5;

/**
 * THE STILL MOMENT BEFORE ANYTHING MOVES (owner, 2026-12-06: "there is always about .6 seconds before motion of a char...
 * or anything in all the shots ... if you do not, [it] looks dumb like somebody recording and you see a char standing and
 * then they say action ... this is why we add .6 seconds to any shot"). A Film shot's clip is asked for 0.6 s BEFORE its
 * slot as well as the handle after it, and the cut starts the clip 0.6 s in, so the shot plays its slot already moving.
 * The shot's hold on screen (`durationSeconds`) is unchanged; only a clip rendered with the lead is started past it
 * (`Shot.clipLeads`, recorded at adoption), so a clip rendered before plays from its first frame as it always did.
 */
export const FILM_CLIP_LEAD_SECONDS = 0.6;

type ClipShot = Pick<Shot, "durationSeconds" | "fps"> & { readonly film?: unknown };

/** The 8-frame steps of a take of exactly `steps`, said in seconds the graph floors back to it; null when none does. */
function stepSeconds(steps: number, fps: number): number | null {
  const frames = 8 * steps + 1;
  /* Exact when the step lands on a whole second count (20 s at 24 fps, the model's 481 frames)... */
  const exact = Math.round(((8 * steps) / fps) * 1e6) / 1e6;
  if (ltx25Frames(exact, fps) === frames) return exact;
  /* ...else half a frame past it, so the graph's floor lands on it: 1 + floor(fps * s / 8) * 8 = 8 * steps + 1. */
  const half = Math.round(((8 * steps + 0.5) / fps) * 1e6) / 1e6;
  return ltx25Frames(half, fps) === frames ? half : null;
}

/** The longest take the model makes at `fps`, in 8-frame steps whose seconds stay within `LTX25_MAX_SECONDS`. */
function maxSteps(fps: number): number {
  let steps = Math.floor((fps * LTX25_MAX_SECONDS) / 8);
  while (steps > 0) {
    const seconds = stepSeconds(steps, fps);
    if (seconds !== null && seconds <= LTX25_MAX_SECONDS) return steps;
    steps -= 1;
  }
  return 0;
}

/**
 * The lead a NEW clip of this shot is rendered with: 0.6 s for a Film shot whose lead and slot fit the longest take the
 * model makes (the tail handle shrinks first, then goes); 0 for any other shot, and for a Film slot so long that even the
 * lead does not fit beside it, which is asked for as before (slot and handle), started at its first frame.
 */
export function filmClipLeadSeconds(shot: ClipShot): number {
  if (!shot.film || !(shot.durationSeconds > 0) || !(shot.fps > 0)) return 0;
  const needed = Math.ceil(shot.fps * (FILM_CLIP_LEAD_SECONDS + shot.durationSeconds) - 1e-9);
  return 8 * maxSteps(shot.fps) + 1 >= needed ? FILM_CLIP_LEAD_SECONDS : 0;
}

/**
 * The seconds a shot's clip is asked for: a Film shot's lead, slot and handle on the graph's frame grid, at most the
 * longest take the model makes (the handle is what gives way); otherwise its own duration.
 */
export function shotClipRequestSeconds(shot: ClipShot): number {
  if (!shot.film || !(shot.durationSeconds > 0) || !(shot.fps > 0)) return shot.durationSeconds;
  const lead = filmClipLeadSeconds(shot);
  const needed = Math.ceil(shot.fps * (lead + shot.durationSeconds + FILM_CLIP_HANDLE_SECONDS) - 1e-9);
  const steps = Math.min(Math.ceil(needed / 8), lead > 0 ? maxSteps(shot.fps) : Number.POSITIVE_INFINITY);
  return stepSeconds(steps, shot.fps) ?? shot.durationSeconds;
}

/**
 * Where the cut starts a shot's current clip: the artist's own slip, plus the lead its clip was rendered with (recorded
 * by Run at adoption, so a take kept from before, or one put back, starts where its own render puts it).
 */
export function shotClipLeadSeconds(shot: Pick<Shot, "clipRunId"> & { readonly clipLeads?: Readonly<Record<string, number>> | null }): number {
  const run = shot.clipRunId ?? null, lead = run ? shot.clipLeads?.[run] : undefined;
  return typeof lead === "number" && Number.isFinite(lead) && lead > 0 ? lead : 0;
}
export function shotClipInSeconds(shot: Pick<Shot, "clipRunId" | "clipStartSeconds"> & { readonly clipLeads?: Readonly<Record<string, number>> | null }): number {
  const slip = typeof shot.clipStartSeconds === "number" && Number.isFinite(shot.clipStartSeconds) && shot.clipStartSeconds > 0 ? shot.clipStartSeconds : 0;
  return Math.round((slip + shotClipLeadSeconds(shot)) * 1e6) / 1e6;
}

/**
 * WHERE A CLIP SITS IN A CUT STARTED FROM THE PLAN (owner's choice, 2026-11-20: "hard cuts in a scene, dissolves between
 * scenes"). It plays its slot from its first frame; the frames past the slot stay in the take, covered by the next shot,
 * so a handle-length clip is trimmed rather than held. A clip shorter than its slot (one rendered before the handle)
 * still holds its last frame for the rest, as before. At a scene change the incoming clip dissolves in over
 * FILM_SCENE_DISSOLVE_FRAMES taken from its own opening (the still settling into motion), when its take is long enough
 * to give them and still fill its slot; otherwise the join is a hard cut.
 */
export const FILM_SCENE_DISSOLVE_FRAMES = 8;
export interface CutPlacement { readonly inFrame: number; readonly outFrame: number; readonly holdFrames: number; readonly overlapFrames: number }
export function filmCutPlacement(input: {
  readonly source: { readonly frameCount: number; readonly fpsNumerator: number; readonly fpsDenominator: number };
  /** The cut's frame rate. */
  readonly fps: number;
  /** The slot the shot fills, or null to play the whole take. */
  readonly slotSeconds: number | null;
  /** Where the take starts in the cut, in seconds: a slip, and a Film clip's lead (`shotClipInSeconds`). */
  readonly startSeconds?: number;
  /** The shot opens a different scene from the shot before it. */
  readonly sceneChange: boolean;
}): CutPlacement {
  const { source, fps } = input;
  const toSource = (frames: number) => Math.ceil(frames * source.fpsNumerator / (fps * source.fpsDenominator));
  const toOutput = (frames: number) => Math.ceil(frames * source.fpsDenominator * fps / source.fpsNumerator);
  const desired = input.slotSeconds ? Math.max(1, Math.round(input.slotSeconds * fps)) : null;
  const preroll = toSource(FILM_SCENE_DISSOLVE_FRAMES);
  const start = Math.round((input.startSeconds ?? 0) * source.fpsNumerator / source.fpsDenominator);
  /* A dissolve's frames come from before the in-point: inside a clip's lead when it has one, else from its opening. */
  const dissolveIn = Math.max(preroll, start);
  const dissolve = input.sceneChange && desired !== null && dissolveIn + toSource(desired) <= source.frameCount;
  const inFrame = dissolve ? dissolveIn : start;
  const outFrame = desired === null ? source.frameCount : Math.min(source.frameCount, inFrame + toSource(desired));
  const holdFrames = desired === null ? 0 : Math.max(0, desired - toOutput(outFrame - inFrame));
  return { inFrame, outFrame, holdFrames, overlapFrames: dissolve ? FILM_SCENE_DISSOLVE_FRAMES : 0 };
}
