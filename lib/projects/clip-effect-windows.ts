/**
 * CLIP EFFECT WINDOWS (2026-09-14). One pass of a clip effect holds the whole
 * clip as its guide, and a clip larger than the measured ceiling ran the DGX
 * Spark out of memory. A long clip is therefore cut into overlapping windows,
 * each no longer than what fits in one pass at the chosen size. Each window is
 * its own guarded Run, admitted one at a time through the job ledger, and the
 * finished windows are joined back into one clip with a crossfade across each
 * overlap and the source clip's own audio.
 *
 * Every window is 8n+1 frames, the length the LTX latent reads exactly, and
 * consecutive windows overlap by at least `overlapFrames`. The last window
 * ends on the clip's last frame, so its overlap with the one before may be
 * longer.
 */

/** Frames two consecutive windows share and the join crossfades across (two thirds of a second at 24 fps). */
export const CLIP_EFFECT_WINDOW_OVERLAP_FRAMES = 16;
/** A window shorter than this (about two seconds) is refused rather than cut into many seams. */
export const CLIP_EFFECT_MIN_WINDOW_FRAMES = 49;

export interface ClipEffectWindowPlanEntry {
  readonly index: number;
  readonly startFrame: number;
  readonly frames: number;
}

function isLatentLength(frames: number): boolean {
  return Number.isSafeInteger(frames) && frames >= 1 && (frames - 1) % 8 === 0;
}

/** The windows a clip of `totalFrames` is cut into; one entry covering the whole clip when it already fits. */
export function planClipEffectWindows(input: {
  readonly totalFrames: number;
  readonly windowFrames: number;
  readonly overlapFrames?: number;
}): readonly ClipEffectWindowPlanEntry[] {
  const { totalFrames, windowFrames } = input;
  const overlapFrames = input.overlapFrames ?? CLIP_EFFECT_WINDOW_OVERLAP_FRAMES;
  if (!Number.isSafeInteger(totalFrames) || totalFrames < 1) throw new Error("A clip needs at least one frame.");
  if (!isLatentLength(windowFrames)) throw new Error("A window must be 8n+1 frames.");
  if (!Number.isSafeInteger(overlapFrames) || overlapFrames < 1 || overlapFrames >= windowFrames) {
    throw new Error("The overlap must be at least one frame and shorter than a window.");
  }
  if (totalFrames <= windowFrames) return Object.freeze([Object.freeze({ index: 0, startFrame: 0, frames: totalFrames })]);
  const step = windowFrames - overlapFrames;
  const starts: number[] = [];
  for (let start = 0; start + windowFrames < totalFrames; start += step) starts.push(start);
  starts.push(totalFrames - windowFrames);
  return Object.freeze(starts.map((startFrame, index) => Object.freeze({ index, startFrame, frames: windowFrames })));
}

/** Frames window `index` shares with the window before it; zero for the first. */
export function clipEffectWindowOverlap(plan: readonly ClipEffectWindowPlanEntry[], index: number): number {
  if (index <= 0) return 0;
  const previous = plan[index - 1];
  return previous.startFrame + previous.frames - plan[index].startFrame;
}

/**
 * THE MEASURED CEILING (2026-09-14, DGX Spark, INT8 weights). The whole clip is
 * one guide in one pass, and the sampler's memory grows with the latent it
 * denoises beside that guide. Measured: 145 frames at 1920x1088 read at 544
 * (a 19 x 17 x 30 latent, 9,690 positions) finished; 385 frames at the same
 * size (49 x 17 x 30, 24,990) took the Spark to 0 GB available and froze it.
 * Admission refuses anything larger than what finished until long clips are
 * split into windows by the orchestrator.
 */
export const SHOT_CLIP_EFFECT_MEASURED_MAX_LATENT_POSITIONS = 9_690;
/**
 * THE CEILING IN USE keeps 15% headroom under the measurement. Windows at
 * exactly the measured size finished, but the Spark dipped to 6 GB available
 * loading the third (2026-09-14). At 544 this is 121 frames, the length the
 * Creative Lab LoRAs were trained on.
 */
export const SHOT_CLIP_EFFECT_MAX_LATENT_POSITIONS = Math.floor(SHOT_CLIP_EFFECT_MEASURED_MAX_LATENT_POSITIONS * 0.85);

/** Latent positions the official graph denoises for a clip read at this size: the shorter side scaled, both sides floored to the VAE's 32, frames to its 8. */
export function shotClipEffectLatentPositions(clip: { readonly width: number; readonly height: number; readonly frames: number }, shortSide: number): number {
  const landscape = clip.width >= clip.height;
  const scaledLong = Math.round((landscape ? clip.width : clip.height) * shortSide / (landscape ? clip.height : clip.width));
  const frames = Math.floor((Math.max(1, clip.frames) - 1) / 8) + 1;
  return frames * Math.floor(shortSide / 32) * Math.floor(scaledLong / 32);
}

/** The longest clip, in frames, one pass at this size fits under the ceiling in use. */
export function shotClipEffectMaxFrames(clip: { readonly width: number; readonly height: number }, shortSide: number): number {
  const perFrame = shotClipEffectLatentPositions({ ...clip, frames: 1 }, shortSide);
  const latentFrames = Math.floor(SHOT_CLIP_EFFECT_MAX_LATENT_POSITIONS / Math.max(1, perFrame));
  return latentFrames < 1 ? 0 : (latentFrames - 1) * 8 + 1;
}
