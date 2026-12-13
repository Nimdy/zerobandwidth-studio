import "server-only";
import sharp from "sharp";
/*
 * The arithmetic lives in a client-safe sibling so the UI can state the
 * requirement it is about to enforce. This module keeps the part that genuinely
 * needs a server: decoding real bytes.
 */
import {
  CHARACTER_SOURCE_MIN_EDGE,
  CHARACTER_SOURCE_MIN_PIXELS,
  CHARACTER_SOURCE_PREFERRED_PIXELS,
  CHARACTER_SOURCE_MAX_CROP_LOSS,
  judgeCharacterSourceDimensions,
  type CharacterSourceQuality,
} from "./character-source-spec";

export * from "./character-source-spec";

/**
 * What a character reference upload must be, and WHY those numbers.
 *
 * Measured 2026-08-26. Two characters, identical lane, identical prompts,
 * identical raster, differing only in the resolution of their Source Artifact:
 *
 *   Zero       817x1087 (0.89 MP)  ->  0.6399 / 0.6796 / 0.6597
 *   Bandwidth  670x910  (0.61 MP)  ->  0.5127 / 0.3902
 *
 * Same frame, same light, same second-slot conditioning. The lower-resolution
 * anchor scored lower every single time, and no lane change lifts that ceiling:
 * a take can only be as specific about a face as the artifact it conditions on.
 *
 * ## Where the floor comes from
 *
 * The character reference packages declare four slots -- referenceImage, prompt,
 * seed, outputPrefix -- and NO width or height. The output raster is chosen by
 * `FluxKontextImageScale`, which snaps the input to the nearest-aspect entry in
 * ComfyUI's `PREFERRED_KONTEXT_RESOLUTIONS`. Every one of those buckets is
 * ~1.05 MP (672x1568, 880x1184, 1024x1024, ...). So an upload below about a
 * megapixel is UPSCALED into the bucket before the model ever sees it, and the
 * detail that upscale invents is exactly the detail identity depends on.
 *
 * Both current anchors are upscaled. That is the defect this guard exists to
 * stop a producer walking into at creation time, when it is cheap to fix,
 * instead of discovering it in a clip six renders later.
 *
 * ## Two thresholds, not one
 *
 * A hard REFUSAL only where the image cannot do the job at all, and a non-
 * blocking WARNING in the band where it works but will be upscaled. A guard that
 * refuses everything imperfect gets worked around; a guard that explains gets
 * followed. This mirrors the blocker/advisory split the keyframe policies use.
 */

/**
 * Read the real pixel dimensions and judge them.
 *
 * Dimensions come from the DECODED header rather than the declared content type,
 * so a renamed or mislabelled file cannot claim a size it does not have. The
 * JUDGEMENT is shared with the browser (`character-source-spec.ts`); only the
 * decode needs a server.
 */
export async function inspectCharacterSourceQuality(
  bytes: Uint8Array,
): Promise<CharacterSourceQuality> {
  try {
    const meta = await sharp(bytes).metadata();
    return judgeCharacterSourceDimensions(meta.width ?? 0, meta.height ?? 0);
  } catch {
    return {
      width: 0,
      height: 0,
      pixels: 0,
      fit: null,
      blocker: "That file could not be read as an image. Upload a PNG, JPEG or WebP.",
      advisory: null,
    };
  }
}
