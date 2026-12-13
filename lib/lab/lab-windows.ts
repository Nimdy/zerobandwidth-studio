import {
  CLIP_EFFECT_MIN_WINDOW_FRAMES,
  CLIP_EFFECT_WINDOW_OVERLAP_FRAMES,
  SHOT_CLIP_EFFECT_MAX_LATENT_POSITIONS,
  planClipEffectWindows,
  shotClipEffectLatentPositions,
  type ClipEffectWindowPlanEntry,
} from "@/lib/projects/clip-effect-windows";

/**
 * THE LAB'S WINDOW ARITHMETIC: how many frames of a clip one LTX pass may hold
 * at a size, and the windows a longer clip is cut into. Client-safe and pure,
 * so the page's pre-render line and the admission that enforces it are the
 * same function.
 *
 * The positions are the production clip effects' own count
 * (`shotClipEffectLatentPositions`: the shorter side scaled to the generation
 * size, both sides floored to the VAE's 32, frames to its 8), and the windows
 * are the production planner's (`planClipEffectWindows`: 8n+1 frames, a
 * 16-frame crossfade). Only the CEILING differs by engine.
 */

/**
 * THE VIDEO → VIDEO CEILING, ITS OWN SINCE 2026-12-09. It was the production clip effects' (9,690 positions finished
 * at 544 on INT8 and 24,990 froze the Spark, 2026-09-14; 8,236 with 15% headroom), which holds only 25 frames at 1088:
 * every 1088 size the effects offer was refused for any real clip, and Upscale x2 on a 16:9 clip had no size at all
 * (704 gives it an odd latent side). That freeze predates the studio's --gpu-only policy and the residency guardian,
 * and the x2 upscaler of the same INT8 IC-LoRA family has since finished 57,120 positions in one watched window.
 *
 * 32,640 positions is ONE 121-frame window at 1088 on a 16:9 clip (16 latent frames x 34 x 60), the length the
 * effects were trained on. Set UNMEASURED until the lead watches that one window render (owner, 2026-12-09: "go ahead
 * and measure the 1088 window"); while unmeasured only a first-window-only job is admitted (lab-v2v-server.ts here, and
 * `refuseUnmeasuredCeiling` at the Lab's door). The production shot clip effects keep their own measured ceiling.
 *
 * MEASURED 2026-12-09, two watched first windows at 32,640 positions on the Spark (INT8, studio flags), each one
 * Run of a chain over the same 177-frame 1920x1088 Last Relay clip, MemAvailable sampled every second with Stop armed
 * at 12 GiB: Deblur (chain c40d3c09, Run ef5bdb90) 14 min 13 s, lowest 20.7 GiB; Upscale x2 at 1088 (chain 9b5e6a16,
 * Run 133b6b01) 7 min 42 s, lowest 15.7 GiB. Both delivered 121 frames at 1920x1088, faithful to the source; Stop was
 * never pressed. A chain renders its windows one at a time, so the per-window peak is what a longer clip meets.
 */
export const LAB_V2V_MAX_LATENT_POSITIONS = 32_640;
export const LAB_V2V_CEILING_STATUS: "measured" | "unmeasured" = "measured";
/** The production ceiling Video → Video used before its own; kept so the history above reads against a value. */
export const LAB_V2V_PREVIOUS_MAX_LATENT_POSITIONS = SHOT_CLIP_EFFECT_MAX_LATENT_POSITIONS;

/** The 4K output short side the x2 upscaler reads at 1088: both latent sides even (68), which its rearrange needs. */
export const LAB_UPSCALE_4K_SHORT_SIDE = 2176;
/** The Lab upscaler's largest output short side. */
export const LAB_UPSCALE_MAX_SHORT_SIDE = LAB_UPSCALE_4K_SHORT_SIDE;
/** The smallest output short side offered: the x2 reads at half, and below 704 the output is smaller than a draft. */
export const LAB_UPSCALE_MIN_SHORT_SIDE = 704;
/** The first window the lead watches (2 s at 24 fps). */
export const LAB_UPSCALE_WATCHED_WINDOW_FRAMES = 49;

/**
 * THE LAB x2 UPSCALER'S CEILING IS MEASURED, AT EXACTLY ONE WINDOW (2026-09-26).
 *
 * 57,120 positions is ONE 49-frame window at a 16:9 4K output: 7 latent
 * frames x 68 x 120. It was never inferred from the 9,690-position clip-effect
 * ceiling (measured once, at 544, on INT8), and 24,990 positions had frozen
 * the Spark on the same INT8 IC-LoRA family, so the lead rendered that one
 * window alone, watching host memory, before anything else was admitted.
 *
 * Measured on the DGX Spark, build f6a8f67a: Lab chain c9fa44bd (engine
 * ltx-pixel-x2, package ltx25-lab-pixel-upscaler-x2, target 4k, first window
 * only) on Lab Run 7de6ba7b, a 1920x1088 121-frame House INT8 i2v clip.
 * Window Run 168425e3: 49 frames at 3840x2176 = 57,120 positions, ComfyUI
 * "Prompt executed in 00:15:29" under the studio policy (--gpu-only). Host
 * MemAvailable, sampled every 2 s, bottomed at 22.0 GiB while the 30 GB LTX dev
 * weight download was filling the page cache; no OOM, and a watchdog set to
 * SIGKILL ComfyUI below 8 GiB never tripped. Output: H.264 High 10, yuv420p10le,
 * 3840x2176, 49 frames, and its 8-bit proxy (the first 10-bit save on this
 * ComfyUI v0.34.0). Opened at 100% against the source upscaled x2 with
 * lanczos: real added detail (concrete pits, scratches, stains, a sharper
 * figure, defined wet-floor highlights), and on a static wall patch the
 * frame-to-frame mean abs diff had median 0.71 against lanczos's 0.59 (max
 * 3.43 against 7.11) while spatial detail doubled (mean |dx| 1.27 against
 * 0.60): the added texture does not boil.
 *
 * THE CEILING IS TWO BOUNDS, AND BOTH ARE THE WATCHED WINDOW'S (2026-09-26).
 * A position count alone is not that window: under 57,120 positions a 720p
 * clip at 2x (2496x1408, 44 x 78 per latent frame) fits 121 frames, 16 latent
 * frames in ONE pass and one temporal decode tile (the template's
 * VAEDecodeTiled holds 128 frames), with 3.9% more decoded pixels than the
 * window that was watched. So a window is also held to the watched window's
 * LENGTH, 49 frames (7 latent frames, `LAB_PIXEL_UPSCALE_MAX_WINDOW_FRAMES`).
 * Together the two keep every window's decoded volume at or under the watched
 * 3840 x 2176 x 49 = 409,436,160 pixels: a window of L <= 7 latent frames
 * decodes (8L - 7) frames of 1,024 pixels per latent position, at most
 * (8 - 7/L) x 1,024 x 57,120, which is largest at L = 7. What these bounds do
 * NOT match is the frame's SHAPE: only 16:9 was watched, so a frame wider
 * than 16:9 at 4K is larger per frame than anything watched, though its
 * window is shorter and its volume smaller.
 *
 * The values stay at that one window. A LONGER OR LARGER WINDOW IS UNMEASURED
 * and is not admitted; a longer clip is cut into windows that each fit. What
 * was watched is one window, not a chain of them (production dipped to 6 GB
 * loading its THIRD window at its measured size), so watch the first
 * multi-window chain. Raising either number needs its own watched window at
 * the new size.
 */
export const LAB_PIXEL_UPSCALE_MAX_LATENT_POSITIONS = 57_120;
/** The watched window's length: no x2 window holds more than 49 frames (7 latent frames). */
export const LAB_PIXEL_UPSCALE_MAX_WINDOW_FRAMES = LAB_UPSCALE_WATCHED_WINDOW_FRAMES;
export const LAB_PIXEL_UPSCALE_CEILING_STATUS: "measured" | "unmeasured" = "measured";

/** The shortest clip an LTX pass takes here: two latent frames and more than the 16-frame crossfade. */
export const LAB_MIN_CLIP_FRAMES = 17;

function isLatentLength(frames: number): boolean {
  return Number.isSafeInteger(frames) && frames >= 1 && (frames - 1) % 8 === 0;
}

export interface LabClipDimensions {
  readonly width: number;
  readonly height: number;
}

/**
 * A WINDOW CEILING: the latent positions one pass may denoise and, where only
 * one window length was watched, the longest window it may hold. A mode's
 * `LabLatentCeiling` (lib/lab/lab-modes.ts) is one, so a caller hands the
 * whole ceiling over and cannot drop the length by passing only the count.
 */
export interface LabWindowCeiling {
  readonly positions: number;
  /** The longest window one pass may hold, in frames (8n+1); absent when the positions alone bound it. */
  readonly frames?: number;
}

/** The latent frames LTX gives `frames` frames: 1 + floor((frames - 1) / 8), as the positions count them. */
export function labLatentFrames(frames: number): number {
  return Math.floor((Math.max(1, frames) - 1) / 8) + 1;
}

/** The latent positions one pass denoises for `frames` frames of a clip generated at `shortSide`. */
export function labLatentPositions(clip: LabClipDimensions & { readonly frames: number }, shortSide: number): number {
  return shotClipEffectLatentPositions(clip, shortSide);
}

/** True when one pass over `frames` frames at `shortSide` fits the ceiling: its positions, and its length where it has one. */
export function labWindowFits(clip: LabClipDimensions & { readonly frames: number }, shortSide: number, ceiling: LabWindowCeiling): boolean {
  if (labLatentPositions(clip, shortSide) > ceiling.positions) return false;
  return ceiling.frames === undefined || labLatentFrames(clip.frames) <= labLatentFrames(ceiling.frames);
}

/** The longest window, in frames (8n+1), one pass at `shortSide` holds under `ceiling`; 0 when not even one latent frame fits. */
export function labMaxWindowFrames(clip: LabClipDimensions, shortSide: number, ceiling: LabWindowCeiling): number {
  const perFrame = labLatentPositions({ ...clip, frames: 1 }, shortSide);
  const byPositions = Math.floor(ceiling.positions / Math.max(1, perFrame));
  const latentFrames = ceiling.frames === undefined ? byPositions : Math.min(byPositions, labLatentFrames(ceiling.frames));
  return latentFrames < 1 ? 0 : (latentFrames - 1) * 8 + 1;
}

/** The shorter side of a clip generated at `shortSide`, and its longer side as the graph's resize floors it. */
export function labGenerationSize(clip: LabClipDimensions, shortSide: number): { readonly width: number; readonly height: number } {
  const landscape = clip.width >= clip.height;
  const scaledLong = Math.round((landscape ? clip.width : clip.height) * shortSide / (landscape ? clip.height : clip.width));
  const long = Math.floor(scaledLong / 32) * 32;
  const short = Math.floor(shortSide / 32) * 32;
  return landscape ? { width: long, height: short } : { width: short, height: long };
}

/**
 * THE x2 REARRANGE NEEDS BOTH LATENT SIDES EVEN (measured 2026-09-21: 544
 * crashes with "rearrange-reduction pattern ... [1, 1024, 2, 17, 30]"). True
 * when a clip generated at `shortSide` gives an even latent on both sides.
 */
export function labEvenLatent(clip: LabClipDimensions, shortSide: number): boolean {
  const size = labGenerationSize(clip, shortSide);
  return (size.width / 32) % 2 === 0 && (size.height / 32) % 2 === 0;
}

export type LabUpscaleTarget = "2x" | "4k";

/**
 * THE x2 UPSCALER'S OUTPUT SHORT SIDE FOR A TARGET. 4K is 2176 (read at
 * 1088), cropped to 2160 by the master. 2x is twice the clip's shorter side,
 * capped at 2176: the largest multiple of 64 at or under it whose latent is
 * even on BOTH sides, so it never asks the rearrange for an odd side. Null
 * when no size between 704 and the cap works.
 */
export function labPixelUpscaleShortSide(clip: LabClipDimensions, target: LabUpscaleTarget): number | null {
  const want = target === "4k" ? LAB_UPSCALE_4K_SHORT_SIDE : Math.min(LAB_UPSCALE_MAX_SHORT_SIDE, 2 * Math.min(clip.width, clip.height));
  for (let side = Math.floor(want / 64) * 64; side >= LAB_UPSCALE_MIN_SHORT_SIDE; side -= 64) {
    if (labEvenLatent(clip, side)) return side;
  }
  return null;
}

export interface LabWindowing {
  readonly totalFrames: number;
  readonly shortSide: number;
  /** The ceiling's latent positions. */
  readonly ceiling: number;
  /** The ceiling's longest window in frames, or null when the positions alone bound it. */
  readonly ceilingFrames: number | null;
  /** Positions of the whole clip in one pass. */
  readonly wholeClipPositions: number;
  /** The longest window at this size under the ceiling; 0 when not one latent frame fits. */
  readonly maxWindowFrames: number;
  /** Null when the clip cannot be cut into windows of at least the minimum length. */
  readonly plan: readonly ClipEffectWindowPlanEntry[] | null;
  /** The largest window's positions, which is what the ceiling is checked against. */
  readonly largestWindowPositions: number;
  readonly refusal: string | null;
}

/**
 * The windows a clip is cut into at this size and ceiling: one window when the
 * whole clip fits (its positions AND, where the ceiling has one, its length),
 * otherwise overlapping 8n+1 windows of the longest length that fits, and a
 * refusal (never a smaller window) when even the two-second minimum does not
 * fit.
 */
export function labWindowing(
  clip: LabClipDimensions & { readonly frames: number },
  shortSide: number,
  windowCeiling: LabWindowCeiling,
): LabWindowing {
  const ceiling = windowCeiling.positions;
  const ceilingFrames = windowCeiling.frames ?? null;
  const wholeClipPositions = labLatentPositions(clip, shortSide);
  const maxWindowFrames = labMaxWindowFrames(clip, shortSide, windowCeiling);
  if (clip.frames < LAB_MIN_CLIP_FRAMES) {
    return {
      totalFrames: clip.frames, shortSide, ceiling, ceilingFrames, wholeClipPositions, maxWindowFrames, plan: null, largestWindowPositions: 0,
      refusal: `The clip is ${clip.frames} frames; an LTX pass needs at least ${LAB_MIN_CLIP_FRAMES}.`,
    };
  }
  if (labWindowFits(clip, shortSide, windowCeiling)) {
    /*
     * THE WHOLE CLIP FITS. A clip of 8n+1 frames is one pass. Any other length
     * would come back SHORTER (LTX keeps floor((n-1)/8)*8+1 frames), so it is
     * covered by the two longest 8n+1 windows instead, one from each end,
     * crossfaded: every source frame is regenerated and the result keeps the
     * clip's length, at the cost of a second pass.
     */
    const plan = isLatentLength(clip.frames)
      ? Object.freeze([Object.freeze({ index: 0, startFrame: 0, frames: clip.frames })])
      : planClipEffectWindows({ totalFrames: clip.frames, windowFrames: Math.floor((clip.frames - 1) / 8) * 8 + 1, overlapFrames: CLIP_EFFECT_WINDOW_OVERLAP_FRAMES });
    return {
      totalFrames: clip.frames, shortSide, ceiling, ceilingFrames, wholeClipPositions, maxWindowFrames, plan,
      largestWindowPositions: Math.max(...plan.map((entry) => labLatentPositions({ ...clip, frames: entry.frames }, shortSide))),
      refusal: null,
    };
  }
  if (maxWindowFrames < CLIP_EFFECT_MIN_WINDOW_FRAMES) {
    const byPositions = labMaxWindowFrames(clip, shortSide, { positions: ceiling }) === maxWindowFrames;
    return {
      totalFrames: clip.frames, shortSide, ceiling, ceilingFrames, wholeClipPositions, maxWindowFrames, plan: null, largestWindowPositions: 0,
      refusal: `At ${shortSide}px one pass holds only ${maxWindowFrames} frames under the ${byPositions ? `${ceiling.toLocaleString("en-US")}-position ceiling` : `ceiling's ${ceilingFrames}-frame window`}, too short to cut into ${CLIP_EFFECT_MIN_WINDOW_FRAMES}-frame windows.`,
    };
  }
  const plan = planClipEffectWindows({ totalFrames: clip.frames, windowFrames: maxWindowFrames, overlapFrames: CLIP_EFFECT_WINDOW_OVERLAP_FRAMES });
  const largestWindowPositions = Math.max(...plan.map((entry) => labLatentPositions({ ...clip, frames: entry.frames }, shortSide)));
  return { totalFrames: clip.frames, shortSide, ceiling, ceilingFrames, wholeClipPositions, maxWindowFrames, plan, largestWindowPositions, refusal: null };
}
