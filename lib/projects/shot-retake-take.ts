import {
  LAB_RETAKE_FRAME_STRIDE,
  LAB_RETAKE_MIN_INPUT_FRAMES,
  LAB_RETAKE_SIZE_QUANTUM,
  labRetakeBoundaries,
  labRetakeClipRefusal,
  labRetakeSecondsAt,
  labRetakeSecondsWords,
  planLabRetake,
  type LabRetakeClip,
  type LabRetakePlan,
} from "@/lib/lab/lab-retake";
import { LTX25_RETAKE_MODE, LTX25_RETAKE_PACKAGE_ID } from "@/lib/comfy/ltx25-retake-package";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";

/**
 * RETAKE A STRETCH OF A SHOT'S TAKE, THE ARITHMETIC (2026-12-08). Client-safe and pure, so the shot's panel and the
 * admission door read the same function: what the panel offers is what the door admits.
 *
 * The method and its rules are the R&D Lab's Retake (lib/lab/lab-retake.ts): one stretch of the clip redrawn in one
 * full-size pass over the whole clip, the stretch on LTX's latent grid (each latent frame's first picture frame, and
 * the clip's end), at least 2 s, the clip 8n+1 frames on the 32-pixel grid and inside the Lab's one-pass ceiling.
 * A shot binds the PICTURES ONLY (lib/comfy/ltx25-retake-package.ts says why, measured): the take's own sound stays.
 *
 * TWO INTENTS, ONE LANE, read from what the Lab measured (2026-11-21, deploy 173):
 *  - "fix": a stretch strictly INSIDE the take, both ends held. The words did not change the action in 0 of 6 arms
 *    there: the stretch redraws the source's own path, which is what mending a flaw (a hand, a smeared face) wants. So
 *    the words are the shot's own motion words, not edited here; the door binds them only if they are exactly the
 *    shot's words as they stand.
 *  - "end": a stretch from a point in the take to its END, nothing held after it. There the words did change the
 *    action (a head turn 2 of 2), so the artist may write the new ending; they start as the shot's own.
 * In both, the take's opening is kept: a stretch never starts at the first frame (the whole take again is a new take
 * of the shot, a different press).
 *
 * Nothing is moved for the artist: an end that is not on the grid, or a stretch that does not fit, is refused by name.
 */

export type ShotRetakeIntent = "fix" | "end";
export const SHOT_RETAKE_INTENTS: readonly ShotRetakeIntent[] = Object.freeze(["fix", "end"]);

/** The words a shot's retake may carry; the Lab's instruction bound. */
export const SHOT_RETAKE_MAX_WORDS = 4000;

/**
 * About five minutes for a 5 s take at full size (121 frames at 1920x1088, 32,640 latent positions): the Lab's Retake
 * Runs on such a take settled 4 to 5 minutes apart back to back and the first of a batch in about 6.5 (2026-11-20/21,
 * deploys 167 and 173, Lab Runs 62c4ce0c..5e323f39 and 4b738516..0360dbcb; every Lab Run loads the models afresh).
 * The pass covers the whole clip, so the guide scales with the clip's latent positions, not the stretch. A rough guide
 * said as "about", not a promise.
 */
export const SHOT_RETAKE_POSITIONS_PER_MINUTE = 32_640 / 5;

export interface ShotRetakeClip extends LabRetakeClip {}

/** The stretch the door admits, as the Run records it. */
export interface ShotRetakeStretch {
  readonly intent: ShotRetakeIntent;
  /** Bound to the mask node as asked: both on the latent grid, so these are exactly the frames redrawn. */
  readonly startSeconds: number;
  readonly endSeconds: number;
  readonly firstFrame: number;
  /** Inclusive. */
  readonly lastFrame: number;
  readonly frames: number;
  readonly minutes: number;
}

const secondsWords = (seconds: number) => `${Number(seconds.toFixed(1))} s`;
const plural = (count: number, word: string) => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;

/** The machine first: only the DGX Spark retakes a stretch of a shot's take. Null where it does. */
export function shotRetakeHostRefusal(hardwareProfileId: string | null | undefined): string | null {
  return workflowPackagesHostRefusal("Retake a stretch", [LTX25_RETAKE_PACKAGE_ID], hardwareProfileId);
}

export function shotRetakeIntent(value: unknown): ShotRetakeIntent | null {
  return value === "fix" || value === "end" ? value : null;
}

/** The clip's latent positions, which the one pass holds. */
export function shotRetakePositions(clip: Pick<ShotRetakeClip, "width" | "height" | "frames">): number {
  return (clip.width / LAB_RETAKE_SIZE_QUANTUM) * (clip.height / LAB_RETAKE_SIZE_QUANTUM) * (Math.floor((Math.max(1, clip.frames) - 1) / LAB_RETAKE_FRAME_STRIDE) + 1);
}

export function shotRetakeMinutes(clip: Pick<ShotRetakeClip, "width" | "height" | "frames">): number {
  return Math.max(1, Math.round(shotRetakePositions(clip) / SHOT_RETAKE_POSITIONS_PER_MINUTE));
}

/** The take's end as the mask node reads it: the last latent boundary, in the seconds the page binds. */
export function shotRetakeClipEnd(clip: Pick<ShotRetakeClip, "frames" | "fps">): number {
  return labRetakeSecondsAt(clip.frames, clip.fps);
}

/** Why this take's stretches cannot be retaken at all, in the artist's words, or null. */
export function shotRetakeClipRefusal(clip: ShotRetakeClip): string | null {
  if (!(Number.isFinite(clip.fps) && clip.fps > 0)) return "This take's frame rate could not be read, so no stretch of it can be placed in time.";
  if (!Number.isSafeInteger(clip.frames) || clip.frames < LAB_RETAKE_MIN_INPUT_FRAMES) {
    return `This take is ${secondsWords(clip.frames / clip.fps)}; a stretch can be retaken in a take of at least ${secondsWords(LAB_RETAKE_MIN_INPUT_FRAMES / clip.fps)} (${LAB_RETAKE_MIN_INPUT_FRAMES} frames), as Lightricks' own Retake asks.`;
  }
  if ((clip.frames - 1) % LAB_RETAKE_FRAME_STRIDE !== 0) {
    return `This take has ${plural(clip.frames, "frame")}. LTX retakes a clip of 8n+1 frames, and this one is not (it was cut or joined after it was made), so a stretch of it cannot be retaken. A new take of the shot can be.`;
  }
  if (clip.width % LAB_RETAKE_SIZE_QUANTUM !== 0 || clip.height % LAB_RETAKE_SIZE_QUANTUM !== 0) {
    return `This take is ${clip.width}x${clip.height}. LTX retakes pictures on a 32-pixel grid and this size is not on it, so a stretch of it cannot be retaken. A new take of the shot can be.`;
  }
  /* The size, length and one-pass rules are the Lab's, said there in full. */
  return labRetakeClipRefusal(clip);
}

/** Is `value` one of the grid's seconds (a handle's place)? Returns the grid value, or null. */
function onGrid(clip: ShotRetakeClip, value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return labRetakeBoundaries(clip).find((boundary) => Math.abs(boundary - value) < 1e-6) ?? null;
}

/**
 * THE DOOR: one stretch, read against the clip's counted frames. For "end" the stretch runs to the clip's end (an
 * `endSeconds` that is given must be exactly that end); for "fix" both ends sit inside the take. Returns the stretch and
 * the Lab's plan, or the reason in the artist's words.
 */
export function planShotRetake(
  clip: ShotRetakeClip,
  ask: { readonly intent: unknown; readonly startSeconds: unknown; readonly endSeconds?: unknown },
): { readonly stretch: ShotRetakeStretch; readonly plan: LabRetakePlan } | { readonly refusal: string } {
  const clipRefusal = shotRetakeClipRefusal(clip);
  if (clipRefusal) return { refusal: clipRefusal };
  const intent = shotRetakeIntent(ask.intent);
  if (!intent) return { refusal: "Choose to fix a stretch inside the take or to redo its end." };
  const clipEnd = shotRetakeClipEnd(clip);
  const start = onGrid(clip, ask.startSeconds);
  if (start === null) return { refusal: "Choose where the stretch starts from the take's frame grid (LTX redraws pictures eight frames at a time)." };
  if (start <= 0) return { refusal: "The take's opening is kept: a stretch starts after its first frame. The whole take again is a new take of the shot." };
  let end: number | null;
  if (intent === "end") {
    end = ask.endSeconds === undefined || ask.endSeconds === null ? clipEnd : onGrid(clip, ask.endSeconds);
    if (end !== clipEnd) return { refusal: `Redoing the end runs the stretch to the take's end, ${labRetakeSecondsWords(clipEnd)}.` };
  } else {
    end = onGrid(clip, ask.endSeconds);
    if (end === null) return { refusal: "Choose where the stretch ends from the take's frame grid (LTX redraws pictures eight frames at a time)." };
    if (end >= clipEnd) return { refusal: "A fixed stretch ends before the take does, so both its ends hold the action; to redraw the ending, redo the end instead." };
  }
  const planned = planLabRetake(clip, { startSeconds: start, endSeconds: end, mode: LTX25_RETAKE_MODE });
  if ("refusal" in planned) return planned;
  const video = planned.plan.video;
  /* Both ends sit on the grid, so the mask redraws exactly what is asked; anything else is a fault, refused rather than moved. */
  if (!video || !planned.plan.onGrid || planned.plan.audio) return { refusal: "This stretch does not sit on the take's frame grid; choose its ends again." };
  return {
    plan: planned.plan,
    stretch: Object.freeze({
      intent,
      startSeconds: start,
      endSeconds: end,
      firstFrame: video.firstFrame,
      lastFrame: video.lastFrame,
      frames: video.frames,
      minutes: shotRetakeMinutes(clip),
    }),
  };
}

/** Where a stretch may start for this intent: every grid place that has at least one admissible end. */
export function shotRetakeStartOptions(clip: ShotRetakeClip, intent: ShotRetakeIntent): readonly number[] {
  if (shotRetakeClipRefusal(clip)) return [];
  return Object.freeze(labRetakeBoundaries(clip).filter((start) => shotRetakeEndOptions(clip, intent, start).length > 0));
}

/** Where a stretch that starts at `start` may end: for "end" only the take's end; for "fix" every admissible inner place. */
export function shotRetakeEndOptions(clip: ShotRetakeClip, intent: ShotRetakeIntent, start: number): readonly number[] {
  if (shotRetakeClipRefusal(clip)) return [];
  const ends = intent === "end" ? [shotRetakeClipEnd(clip)] : labRetakeBoundaries(clip).filter((end) => end > start);
  return Object.freeze(ends.filter((end) => !("refusal" in planShotRetake(clip, { intent, startSeconds: start, endSeconds: end }))));
}

/**
 * WHERE TO RETAKE, FROM THE PICTURE (owner, 2026-12-08: "help users know where they should retake ... and not guess").
 * The artist pauses the take where it goes wrong; the stretch starts at the last grid place AT OR BEFORE that moment,
 * because everything before the start is kept as it is: a hand already in the moss at the start stays in the moss
 * (shot 12 of The Last Relay, 2026-12-08: four retakes from 7.4 s kept the hand the take put in the moss at 3.3 s;
 * starting at 2.7 s, before she reached the stone, cleared it). Null when the take offers no start.
 */
export function shotRetakeStartAtOrBefore(starts: readonly number[], seconds: number): number | null {
  if (!starts.length) return null;
  const before = starts.filter((start) => start <= seconds + 1e-6);
  return before.length ? before[before.length - 1] : starts[0];
}

/** A "fix" stretch's end for a moment the trouble is over: the first admissible end AT OR AFTER it, else the last one. */
export function shotRetakeEndAtOrAfter(ends: readonly number[], seconds: number): number | null {
  if (!ends.length) return null;
  return ends.find((end) => end >= seconds - 1e-6) ?? ends[ends.length - 1];
}

/**
 * A panel's first stretch: for "fix" the shortest admissible stretch (2 s) about the middle of the take; for "end" the
 * last third or so of the take, at least 2 s. Null when the take offers none.
 */
export function shotRetakeDefaultStretch(clip: ShotRetakeClip, intent: ShotRetakeIntent): { readonly startSeconds: number; readonly endSeconds: number } | null {
  const starts = shotRetakeStartOptions(clip, intent);
  if (!starts.length) return null;
  const seconds = clip.frames / clip.fps;
  const wish = intent === "fix" ? seconds / 2 - 1 : seconds * (2 / 3);
  const start = starts.reduce((best, candidate) => Math.abs(candidate - wish) < Math.abs(best - wish) ? candidate : best, starts[0]);
  const ends = shotRetakeEndOptions(clip, intent, start);
  return { startSeconds: start, endSeconds: ends[0] };
}

/** One sentence for the press: what is redrawn, what is kept, and the rough time. */
export function shotRetakeWords(stretch: ShotRetakeStretch): string {
  const span = stretch.intent === "end"
    ? `from ${labRetakeSecondsWords(stretch.startSeconds)} to the end`
    : `from ${labRetakeSecondsWords(stretch.startSeconds)} to ${labRetakeSecondsWords(stretch.endSeconds)}`;
  const how = stretch.intent === "end"
    ? "following these words; what comes before it is kept"
    : "with the shot's own words, keeping its action; what comes before and after is kept";
  return `Redraws the pictures ${span} (frames ${stretch.firstFrame}-${stretch.lastFrame}) ${how}, and the sound stays the take's own. About ${stretch.minutes} min to render.`;
}
