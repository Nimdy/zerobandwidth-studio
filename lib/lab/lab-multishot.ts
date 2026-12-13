/**
 * NATIVE MULTI-SHOT, PLANNED (2026-12-09, phase 1: the Generation Lab only).
 *
 * One LTX 2.5 generation carrying 2 to 4 shots, each shot's still conditioned at
 * the frame where that shot begins (lib/comfy/ltx25-lab-multishot-packages.ts).
 * LTXVImgToVideoInplaceKJ writes an image at latent frame `index // 8`, so a
 * shot's start is a PIXEL frame index on the 8-frame grid: a multiple of 8
 * names its latent frame exactly, and nothing else is admitted, so what the
 * artist chose is where the picture lands (no silent rounding).
 *
 * Shot 1 always begins at frame 0 (its still is the take's first frame). Each
 * later start is after the one before it, and the last one leaves at least one
 * whole latent frame (8 frames) after it, so every shot owns frames of its own
 * and no two stills share a latent frame. The clip's frame count is the graph's
 * own: 1 + floor(fps x seconds / 8) x 8 (labLtxFrameCount).
 *
 * Pure and client-safe: the Lab's admission door asks it (lib/lab/lab-run-server.ts),
 * and a page that offers the lane asks the same function.
 */

export const LAB_MULTISHOT_MIN_SHOTS = 2;
export const LAB_MULTISHOT_MAX_SHOTS = 4;
/** The video VAE's time scale: one latent frame per 8 pixel frames after the first. */
export const LAB_MULTISHOT_FRAME_GRID = 8;

/** The artist's start frame for shot k (k >= 2), bound to the stage-1 insert's index_k. */
export const labMultishotStartSlotId = (shot: number): string => `shot${shot}StartFrame`;
/** The same frame on the stage-2 insert, derived from the artist's: never set by hand. */
export const labMultishotStage2SlotId = (shot: number): string => `shot${shot}StartFrameStage2`;
/** Shot k's still (k >= 2); shot 1's is the parent's `referenceImage`. */
export const labMultishotImageSlotId = (shot: number): string => `shot${shot}Image`;
/** Shot k's still resize (k >= 2), derived like the start picture's. */
export const labMultishotResizeSlotId = (shot: number): string => `shot${shot}ReferenceLongestSide`;
/** The run-input role shot k's still is staged as. */
export const labMultishotImageRole = (shot: number): string => (shot === 1 ? "start-image" : `shot-${shot}-image`);

/** Shots 2..4, the ones with a start of their own. */
export const LAB_MULTISHOT_LATER_SHOTS: readonly number[] = Object.freeze([2, 3, 4]);

export interface LabMultishotShot {
  readonly shot: number;
  readonly startFrame: number;
  readonly latentIndex: number;
  readonly startSeconds: number;
  readonly frames: number;
}
export interface LabMultishotPlan {
  readonly frames: number;
  readonly fps: number;
  readonly shots: readonly LabMultishotShot[];
}

/**
 * Where each shot begins in one multi-shot take, or a refusal that names the
 * shot. `startFrames` are shots 2..N's, in order.
 */
export function planLabMultishot(
  input: { readonly durationSeconds: unknown; readonly fps: unknown; readonly startFrames: readonly unknown[] },
  shots: number,
): LabMultishotPlan | { readonly refusal: string } {
  if (!Number.isInteger(shots) || shots < LAB_MULTISHOT_MIN_SHOTS || shots > LAB_MULTISHOT_MAX_SHOTS) {
    return { refusal: `A multi-shot take carries ${LAB_MULTISHOT_MIN_SHOTS} to ${LAB_MULTISHOT_MAX_SHOTS} shots, one still each; ${String(shots)} were given.` };
  }
  const { durationSeconds, fps } = input;
  if (typeof durationSeconds !== "number" || !(durationSeconds > 0) || typeof fps !== "number" || !Number.isInteger(fps) || fps <= 0) {
    return { refusal: "A multi-shot take needs its length and a whole-number frame rate." };
  }
  if (input.startFrames.length !== shots - 1) {
    return { refusal: `${shots} shots need ${shots - 1} start frames (shots 2 to ${shots}); ${input.startFrames.length} were given.` };
  }
  const frames = 1 + Math.floor((fps * durationSeconds) / LAB_MULTISHOT_FRAME_GRID) * LAB_MULTISHOT_FRAME_GRID;
  const lastLatent = (frames - 1) / LAB_MULTISHOT_FRAME_GRID;
  const starts = [0];
  for (const [offset, raw] of input.startFrames.entries()) {
    const shot = offset + 2;
    if (typeof raw !== "number" || !Number.isSafeInteger(raw)) return { refusal: `Shot ${shot}'s start must be a whole frame number.` };
    if (raw % LAB_MULTISHOT_FRAME_GRID !== 0) {
      const below = raw - (raw % LAB_MULTISHOT_FRAME_GRID);
      return { refusal: `Shot ${shot} starts at frame ${raw}, which is not on the model's 8-frame grid (its still would land at frame ${below}). Choose ${below} or ${below + LAB_MULTISHOT_FRAME_GRID}.` };
    }
    const before = starts[starts.length - 1];
    if (raw <= before) return { refusal: `Shot ${shot} starts at frame ${raw}, not after shot ${shot - 1}'s start (frame ${before}).` };
    if (raw / LAB_MULTISHOT_FRAME_GRID > lastLatent - 1) {
      return { refusal: `Shot ${shot} starts at frame ${raw}, too late for a ${frames}-frame take: the last start that leaves the shot frames of its own is frame ${(lastLatent - 1) * LAB_MULTISHOT_FRAME_GRID}.` };
    }
    starts.push(raw);
  }
  return Object.freeze({
    frames,
    fps,
    shots: Object.freeze(starts.map((startFrame, index) => Object.freeze({
      shot: index + 1,
      startFrame,
      latentIndex: startFrame / LAB_MULTISHOT_FRAME_GRID,
      startSeconds: startFrame / fps,
      frames: (starts[index + 1] ?? frames) - startFrame,
    }))),
  });
}
