/**
 * What the clip lane's latent actually keeps of a conditioning image.
 *
 * `LTXVImgToVideoInplace` (ComfyUI `comfy_extras/nodes_lt.py`) resizes the
 * conditioning image to the latent with
 * `comfy.utils.common_upscale(..., "bilinear", "center")` — a CENTER CROP to the
 * latent's aspect, performed inside the node where the cockpit cannot see it.
 * Nothing in this app told the producer that, and the loss is not academic:
 *
 *   measured 2026-08-16, one 768x960 headshot, one clip lane
 *     latent 960x512 (16:9 canvas)   57.3% of the height discarded
 *                                    -> the kept band starts at the upper lip
 *                                    -> 0.4581 face similarity to its own source
 *     latent 640x800 (aspect match)   0.0% discarded
 *                                    -> 0.9963 to the same source
 *
 * The same take rendered from the uncropped conditioning held identity to the
 * last frame (0.581) where the cropped one collapsed (0.083) — at the SAME
 * `ltxKeyframeStrength` of 0.7. Identity across a take was a geometry problem,
 * not a sampler one.
 *
 * `lib/projects/reference-sheet.ts` already carries this lesson for the
 * Ingredients sheet ("plain cover-CENTER crops a portrait ref to its middle …
 * slicing the FACE off"). This module is that knowledge for the clip lane,
 * where the start frame is the SOLE identity channel.
 *
 * Pure geometry, no I/O: both the server and the producer-facing notice need
 * the same answer, and a second copy of the formula would drift.
 */

/**
 * Where the kept band sits when the source is taller than the latent's aspect.
 *
 * `center` is what the node does unaided. It is the wrong default for a person:
 * heads live in the top half, so center-anchoring is precisely what removes
 * them. `top` keeps head and shoulders, which is why the sheet composer uses
 * it — but it is NOT universally right, and a wide establishing plate
 * top-anchored loses its floor. The anchor is therefore a decision to record,
 * never an assumption to bury.
 */
export type KeyframeFitAnchor = "center" | "top" | "bottom";

export interface KeyframeFitPlan {
  /** True when the source already matches the latent's aspect — nothing is discarded. */
  readonly fits: boolean;
  /** Which axis loses pixels. `none` when `fits`. */
  readonly axis: "none" | "vertical" | "horizontal";
  /** Fraction of the losing axis the node discards, 0..1. */
  readonly discardedFraction: number;
  /** The anchor this plan was resolved with — receipt-worthy, never implicit. */
  readonly anchor: KeyframeFitAnchor;
  /** The source-pixel box the latent keeps, with the anchor applied. */
  readonly keptBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

/**
 * Anything at or below this is the /32 quantisation residual, not a producer
 * error: `ltxClipDims` floors BOTH axes to the 32-pixel grid independently, so
 * a canvas-aspect keyframe still misses the latent's aspect slightly. Measured
 * worst case across the shipped budgets is 5.2% (a 1536x864 canvas rendering
 * 960x512). Exact aspect preservation is not reachable — the nearest exact 16:9
 * steps on a /32 grid are 512x288 and 1024x576, one far under the native pixel
 * budget and one over it.
 *
 * So: report this band, never "fix" it. A fit that fires here would silently
 * reframe every ordinary render and hide the quantisation instead of showing it.
 */
export const KEYFRAME_FIT_QUANTISATION_BAND = 0.06;

/** A fit this large has reframed the producer's chosen image, not nudged it. */

export function keyframeFitPlan(input: {
  sourceWidth: number;
  sourceHeight: number;
  latentWidth: number;
  latentHeight: number;
  anchor?: KeyframeFitAnchor;
}): KeyframeFitPlan {
  const { sourceWidth, sourceHeight, latentWidth, latentHeight } = input;
  if (
    !Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight)
    || !Number.isFinite(latentWidth) || !Number.isFinite(latentHeight)
    || sourceWidth <= 0 || sourceHeight <= 0 || latentWidth <= 0 || latentHeight <= 0
  ) {
    throw new Error("A keyframe fit plan needs positive source and latent dimensions.");
  }
  const anchor = input.anchor ?? "center";
  const sourceAspect = sourceWidth / sourceHeight;
  const latentAspect = latentWidth / latentHeight;

  // Mirrors comfy.utils.common_upscale's "center" branch exactly, including its
  // rounding, so the reported box is the box the node keeps.
  if (sourceAspect > latentAspect) {
    const keptWidth = Math.round(sourceWidth * (latentAspect / sourceAspect));
    const x = Math.round((sourceWidth - keptWidth) / 2);
    return {
      fits: false,
      axis: "horizontal",
      discardedFraction: 1 - latentAspect / sourceAspect,
      anchor,
      keptBox: { x, y: 0, width: keptWidth, height: sourceHeight },
    };
  }
  if (sourceAspect < latentAspect) {
    const keptHeight = Math.round(sourceHeight * (sourceAspect / latentAspect));
    const y = anchor === "top"
      ? 0
      : anchor === "bottom"
        ? sourceHeight - keptHeight
        : Math.round((sourceHeight - keptHeight) / 2);
    return {
      fits: false,
      axis: "vertical",
      discardedFraction: 1 - sourceAspect / latentAspect,
      anchor,
      keptBox: { x: 0, y, width: sourceWidth, height: keptHeight },
    };
  }
  return {
    fits: true,
    axis: "none",
    discardedFraction: 0,
    anchor,
    keptBox: { x: 0, y: 0, width: sourceWidth, height: sourceHeight },
  };
}

/**
 * Is this loss the grid's fault or the producer's choice?
 *
 * A keyframe rendered by the sovereign package is at `shot.width x shot.height`
 * by construction, so a canvas-aspect source can only ever land in the
 * quantisation band. Anything past it came from adopting an off-aspect image —
 * which is the case worth naming, because that is where faces disappear.
 */
export function keyframeFitIsQuantisationOnly(plan: KeyframeFitPlan): boolean {
  return plan.discardedFraction <= KEYFRAME_FIT_QUANTISATION_BAND;
}

/** One producer-readable sentence, or null when there is nothing worth saying. */
export function keyframeFitNotice(plan: KeyframeFitPlan): string | null {
  if (plan.fits) return null;
  const percent = (plan.discardedFraction * 100).toFixed(1);
  const edges = plan.axis === "vertical" ? "top and bottom" : "left and right";
  if (keyframeFitIsQuantisationOnly(plan)) {
    return (
      `The render geometry sits on a 32-pixel grid, so ${percent}% of the start frame's `
      + `${edges} falls outside it. Your framing is otherwise unchanged.`
    );
  }
  return (
    `${percent}% of the start frame is discarded from its ${edges}: it does not share the `
    + "render's shape. A portrait reference loses its head this way. Render or adopt a start "
    + "frame at the shot's own proportions."
  );
}
