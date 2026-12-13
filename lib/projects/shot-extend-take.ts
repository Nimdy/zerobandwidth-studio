import {
  LAB_EXTEND_MAX_LATENT_POSITIONS,
  LAB_EXTEND_MIN_INPUT_FRAMES,
  labExtendClipRefusal,
  labExtendGrid,
  labExtendLargestContext,
  labExtendMinimumFrames,
  planLabExtend,
  type LabExtendClip,
  type LabExtendPlan,
} from "@/lib/lab/lab-extend";
import { LTX25_EXTEND_PACKAGE_ID } from "@/lib/comfy/ltx25-extend-package";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";

/**
 * MAKE A SHOT'S TAKE LONGER, THE ARITHMETIC (2026-12-06). Client-safe and pure, so the shot's panel, the editor's
 * popover and the admission door read the same function: what the panel offers is what the door admits.
 *
 * The method and its rules are the R&D Lab's Extend (lib/lab/lab-extend.ts): new seconds after the clip's last frame,
 * 2 s to 20 s in multiples of 8 frames, made in one pass that reads the clip's last seconds (the context) at the clip's
 * own size. The artist chooses only how many seconds to add, and the words. The context is "as much of the clip as
 * fits", the hosted API's default and the Lab's starting place (`labExtendLargestContext`), chosen at the door from the
 * clip's counted frames and recorded on the Run.
 *
 * ONE BOUND DIFFERS FROM THE LAB'S, AND WHY. The Lab holds the clip and its new seconds, held whole as pictures, to
 * the 385 frames at 1920x1088 the Spark's longest full-size Lab take had decoded and saved by 2026-11-20. That is a
 * bound on the frames one graph decodes and saves at full size, and on 2026-12-06 the Spark decoded and saved a 20 s
 * take, 481 frames at 1920x1088 (§8dw, Lab Run 0ad7fb92 on ltx25-i2v-two-stage), so a shot holds that measured number.
 * The one-pass ceiling (99,960 latent positions, a 16 s 1920x1088 window) is unchanged: it bounds the model's pass
 * over the context and the new seconds, a different quantity, and is kept until a longer extend pass is measured.
 */

/** The frames-at-size the Spark has decoded and saved in one graph: 481 frames at 1920x1088 (§8dw, 2026-12-06). */
export const SHOT_EXTEND_MAX_HELD_PIXEL_FRAMES = 481 * 1920 * 1088;
export const SHOT_EXTEND_MAX_LATENT_POSITIONS = LAB_EXTEND_MAX_LATENT_POSITIONS;
/** The words a shot's longer take may carry; the Lab's instruction bound. */
export const SHOT_EXTEND_MAX_WORDS = 4000;
/**
 * About two minutes of drawing per second added: the Lab's measured Extend Runs took 9 to 11 minutes for 5 s added
 * (2026-11-20, deploy 168, Lab Runs 4ee64fee, fb04e146, aaaf9770). A rough guide said as "about", not a promise.
 */
export const SHOT_EXTEND_MINUTES_PER_SECOND = 2;

export interface ShotExtendClip extends LabExtendClip {}

/** One length the panel offers: the seconds added, the context read beside them, and what the take becomes. */
export interface ShotExtendOption {
  readonly frames: number;
  readonly seconds: number;
  readonly contextFrames: number;
  readonly contextSeconds: number;
  /** The take's length once made: the clip's own seconds and the new ones. */
  readonly outputSeconds: number;
  readonly minutes: number;
}

const secondsWords = (seconds: number) => `${Number(seconds.toFixed(1))} s`;

/** The machine first: only the DGX Spark makes a longer take. Null where it does. */
export function shotExtendHostRefusal(hardwareProfileId: string | null | undefined): string | null {
  return workflowPackagesHostRefusal("Make this shot longer", [LTX25_EXTEND_PACKAGE_ID], hardwareProfileId);
}

export function shotExtendMinutes(seconds: number): number {
  return Math.max(1, Math.round(seconds * SHOT_EXTEND_MINUTES_PER_SECOND));
}

/** Why this clip cannot be made longer at all, in the artist's words, or null. */
export function shotExtendClipRefusal(clip: ShotExtendClip): string | null {
  if (!(Number.isFinite(clip.fps) && clip.fps > 0)) return "This clip's frame rate could not be read, so it cannot be made longer.";
  if (!Number.isSafeInteger(clip.frames) || clip.frames < LAB_EXTEND_MIN_INPUT_FRAMES) {
    return `This clip is ${secondsWords(clip.frames / clip.fps)}; a take can be carried on from a clip of at least ${secondsWords(LAB_EXTEND_MIN_INPUT_FRAMES / clip.fps)} (${LAB_EXTEND_MIN_INPUT_FRAMES} frames).`;
  }
  /* The grid and size rules are the Lab's, said there in full; a shot's clip is made on that grid, so these are rare. */
  const lab = labExtendClipRefusal(clip, Number.POSITIVE_INFINITY);
  if (lab) return lab;
  if ((clip.frames + labExtendMinimumFrames(clip.fps)) * clip.width * clip.height > SHOT_EXTEND_MAX_HELD_PIXEL_FRAMES) {
    return `This take is already ${secondsWords(clip.frames / clip.fps)} at ${clip.width}x${clip.height}. Even 2 s more would pass the longest clip the Spark has made at full size (20 s at 1920x1088), so it cannot be made longer. A new take of the next shot can carry on from it instead.`;
  }
  return null;
}

/** Can the Spark hold this clip and these new frames? The Lab's plan with the shot's held bound. */
function planWithin(clip: ShotExtendClip, contextSeconds: number, extendSeconds: number): LabExtendPlan | null {
  const planned = planLabExtend(clip, { contextSeconds, extendSeconds }, SHOT_EXTEND_MAX_LATENT_POSITIONS, SHOT_EXTEND_MAX_HELD_PIXEL_FRAMES);
  return "plan" in planned ? planned.plan : null;
}

/** One grid length with the largest context that fits beside it, or null when none does. */
function optionFor(clip: ShotExtendClip, stop: { readonly frames: number; readonly seconds: number }): { readonly option: ShotExtendOption; readonly plan: LabExtendPlan } | null {
  const context = labExtendLargestContext(clip, stop.frames, SHOT_EXTEND_MAX_LATENT_POSITIONS, SHOT_EXTEND_MAX_HELD_PIXEL_FRAMES);
  if (!context) return null;
  const plan = planWithin(clip, context.seconds, stop.seconds);
  if (!plan) return null;
  return {
    plan,
    option: Object.freeze({
      frames: stop.frames,
      seconds: stop.seconds,
      contextFrames: context.frames,
      contextSeconds: context.seconds,
      outputSeconds: plan.output.seconds,
      minutes: shotExtendMinutes(plan.added.seconds),
    }),
  };
}

/** Every length this clip can be made longer by, shortest first, each with the context read beside it. */
export function shotExtendOptions(clip: ShotExtendClip): readonly ShotExtendOption[] {
  if (shotExtendClipRefusal(clip)) return [];
  return Object.freeze(labExtendGrid(clip).extensions.flatMap((stop) => {
    const found = optionFor(clip, stop);
    return found ? [found.option] : [];
  }));
}

/** The option nearest a wish, for a panel's first choice: about five seconds, or the longest the clip allows. */
export function shotExtendDefaultOption(options: readonly ShotExtendOption[], wish = 5): ShotExtendOption | null {
  let best: ShotExtendOption | null = null;
  for (const option of options) if (!best || Math.abs(option.seconds - wish) < Math.abs(best.seconds - wish)) best = option;
  return best;
}

/**
 * THE DOOR: exactly one offered length, read again against the clip's counted frames. Returns the option (with its
 * context) or the reason, in the artist's words. Nothing is moved to the nearest length for the artist.
 */
export function planShotExtend(clip: ShotExtendClip, extendSeconds: unknown): { readonly option: ShotExtendOption; readonly plan: LabExtendPlan } | { readonly refusal: string } {
  const clipRefusal = shotExtendClipRefusal(clip);
  if (clipRefusal) return { refusal: clipRefusal };
  if (typeof extendSeconds !== "number" || !Number.isFinite(extendSeconds)) return { refusal: "Choose how many seconds to add." };
  const stop = labExtendGrid(clip).extensions.find((row) => Math.abs(row.seconds - extendSeconds) < 1e-6);
  const found = stop ? optionFor(clip, stop) : null;
  if (!found) {
    const options = shotExtendOptions(clip);
    const range = options.length ? ` On this clip it can add ${secondsWords(options[0].seconds)} to ${secondsWords(options.at(-1)!.seconds)}.` : "";
    return { refusal: `${secondsWords(extendSeconds)} is not a length this clip can be carried on by: LTX adds pictures eight frames at a time, 2 s to 20 s, and the clip and its new seconds must fit what the Spark has made.${range}` };
  }
  return found;
}

/** One sentence for the press: what it adds, from where, and the rough time. */
export function shotExtendWords(option: ShotExtendOption): string {
  return `Adds ${secondsWords(option.seconds)} that carry on from the end of this clip, so the take becomes ${secondsWords(option.outputSeconds)}. About ${option.minutes} min to render.`;
}
