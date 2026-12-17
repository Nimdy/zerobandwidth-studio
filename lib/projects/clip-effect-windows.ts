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

/** The clip a size is read against: its pixels, as decoded. */
export interface ClipEffectClipSize {
  readonly width: number;
  readonly height: number;
}

/** The picture a clip comes back at when generated at `shortSide`: the longer side scaled with it, both sides floored to the VAE's 32. */
export function clipEffectResultSize(clip: ClipEffectClipSize, shortSide: number): ClipEffectClipSize {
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
export function clipEffectEvenLatent(clip: ClipEffectClipSize, shortSide: number): boolean {
  const size = clipEffectResultSize(clip, shortSide);
  return (size.width / 32) % 2 === 0 && (size.height / 32) % 2 === 0;
}

/**
 * THE SIZE AN EFFECT STARTS AT (owner, 2026-12-16): the clip's own, so a result
 * is as sharp as what went in. The size an effect generates at is also the size
 * it comes back at, and the first size on an effect's list is the one its model
 * card trained on: Day to night started at 448, and a 1216x704 clip came back
 * at 768x448, soft beside its source.
 *
 * The largest size offered that is no larger than the clip and that can run
 * (`fits`), else the smallest that can run. The clip's shorter side counts up
 * to the next 32, so 1080 takes 1088. An effect that doubles the clip (Upscale
 * x2) aims at twice the clip. With no size that can run it answers the
 * smallest, whose refusal says why. The artist's own choice always wins over
 * this one.
 */
export function clipEffectDefaultSize(input: {
  readonly sizes: readonly number[];
  readonly clip: ClipEffectClipSize;
  readonly doubles?: boolean;
  readonly fits: (shortSide: number) => boolean;
}): number | null {
  if (input.sizes.length === 0) return null;
  const aim = Math.ceil(Math.min(input.clip.width, input.clip.height) * (input.doubles ? 2 : 1) / 32) * 32;
  const running = input.sizes.filter((size) => input.fits(size));
  const within = running.filter((size) => size <= aim);
  if (within.length > 0) return Math.max(...within);
  return Math.min(...(running.length > 0 ? running : input.sizes));
}

/**
 * The latent positions of each pass a shot's clip takes at this size under the production ceiling, as admission cuts
 * it; null when the size cannot run. With the clip's length unknown it answers one full pass.
 */
export function shotClipEffectPasses(
  effect: { readonly doubles?: boolean },
  clip: ClipEffectClipSize & { readonly frames?: number },
  shortSide: number,
): readonly number[] | null {
  if (effect.doubles && !clipEffectEvenLatent(clip, shortSide)) return null;
  const longest = shotClipEffectMaxFrames(clip, shortSide);
  const positions = (frames: number) => shotClipEffectLatentPositions({ ...clip, frames }, shortSide);
  if (clip.frames !== undefined && positions(clip.frames) <= SHOT_CLIP_EFFECT_MAX_LATENT_POSITIONS) return [positions(clip.frames)];
  if (longest < CLIP_EFFECT_MIN_WINDOW_FRAMES) return null;
  if (clip.frames === undefined) return [positions(longest)];
  return planClipEffectWindows({ totalFrames: clip.frames, windowFrames: longest }).map((entry) => positions(entry.frames));
}

/**
 * HOW LONG A PASS TAKES ON THE DGX SPARK, the one machine these effects run on (12 finished Lab chains, 2026-12-09 to
 * 2026-12-16, admission to settled, INT8). Passes of 3,024 to 9,690 positions took 107 s to 246 s each, the long ones
 * loading the models first, so under about 7,500 positions a smaller picture saves little. Passes of 32,640 positions
 * (1088, 121 frames) took 469 s and 861 s. Between the two the range is drawn straight.
 */
const CLIP_EFFECT_PASS_TIMES = { small: { positions: 7_524, low: 107, high: 246 }, large: { positions: 32_640, low: 469, high: 861 } } as const;

/** How long these passes take together, one after another: "about 2 to 5 min". An estimate from the measured range; it leaves out any wait in the queue. */
export function clipEffectTimeText(passes: readonly number[]): string {
  const { small, large } = CLIP_EFFECT_PASS_TIMES;
  let low = 0, high = 0;
  for (const positions of passes) {
    const along = Math.max(0, (positions - small.positions) / (large.positions - small.positions));
    low += small.low + along * (large.low - small.low);
    high += small.high + along * (large.high - small.high);
  }
  return `about ${Math.max(1, Math.round(low / 60))} to ${Math.ceil(high / 60)} min`;
}

/** One size in a menu: the size, what comes back and how long it takes, or that this clip cannot run at it. */
export function clipEffectSizeOption(clip: ClipEffectClipSize | null, shortSide: number, passes: readonly number[] | null): string {
  if (!clip) return `${shortSide}px`;
  if (!passes) return `${shortSide}px · cannot run for this clip`;
  const result = clipEffectResultSize(clip, shortSide);
  return `${shortSide}px · ${result.width}x${result.height} · ${clipEffectTimeText(passes)}`;
}

/** The size a shot's clip effect starts at: `clipEffectDefaultSize` under the production ceiling, or the effect's first size while the clip's pixels are unknown. */
export function shotClipEffectDefaultSize(
  effect: { readonly sizes: readonly number[]; readonly doubles?: boolean },
  clip: (ClipEffectClipSize & { readonly frames?: number }) | null | undefined,
): number {
  if (!clip) return effect.sizes[0];
  return clipEffectDefaultSize({
    sizes: effect.sizes,
    clip,
    doubles: effect.doubles,
    fits: (size) => shotClipEffectPasses(effect, clip, size) !== null,
  }) ?? effect.sizes[0];
}

/** What a result's size means beside its clip, in plain words; `softer` when it comes back smaller than the clip. */
export function clipEffectSizeNote(clip: ClipEffectClipSize, result: ClipEffectClipSize): { readonly softer: boolean; readonly text: string } {
  const clipShort = Math.min(clip.width, clip.height);
  const resultShort = Math.min(result.width, result.height);
  const made = `The result is ${result.width}x${result.height}`;
  const was = `${clip.width}x${clip.height}`;
  if (resultShort < Math.floor(clipShort / 32) * 32) return { softer: true, text: `${made}, smaller than the clip's ${was}, so it will look softer.` };
  if (resultShort > Math.ceil(clipShort / 32) * 32) return { softer: false, text: `${made}, larger than the clip's ${was}.` };
  return { softer: false, text: `${made}, the clip's own size.` };
}
