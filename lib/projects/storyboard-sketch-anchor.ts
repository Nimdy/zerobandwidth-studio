import "server-only";
import sharp from "sharp";

/**
 * THE ANCHOR IS LETTERBOXED TO THE FRAME (2026-09-04). The edit model keeps
 * the reference's aspect: a 269 by 297 crop of the owner's sheet drew a
 * 16:9 sketch with black bars top and bottom, and a 392 by 304 crop did it
 * again. The anchor is laid on a canvas of the project's aspect at upload,
 * its own pixels untouched (never scaled; the strokes are the style), and
 * the model sees a reference the shape of the frame it is asked to fill.
 *
 * MIRRORED, NOT BLACK (the fourth draw, 2026-09-04): black bands added to
 * the reference came back as thin black bands on the sketch, because the
 * model reads the whole reference as style, bands included. The added
 * canvas mirrors the crop's own edges instead, so the reference is all
 * drawing and the strokes run to every edge of the frame.
 */
export async function letterboxSketchAnchor(
  bytes: Uint8Array,
  aspect: { readonly width: number; readonly height: number },
): Promise<{ readonly bytes: Buffer; readonly width: number; readonly height: number }> {
  const meta = await sharp(bytes).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (w <= 0 || h <= 0) throw new Error("That file could not be read as an image.");
  const target = aspect.width / aspect.height;
  let canvasW = w;
  let canvasH = h;
  if (w / h < target) canvasW = Math.max(w, Math.round(h * target));
  else canvasH = Math.max(h, Math.round(w / target));
  /* even dimensions keep every encoder happy; one pixel of black is nothing on a sheet */
  canvasW += canvasW % 2;
  canvasH += canvasH % 2;
  const out = await sharp(bytes)
    .png()
    .extend({
      top: Math.floor((canvasH - h) / 2),
      bottom: Math.ceil((canvasH - h) / 2),
      left: Math.floor((canvasW - w) / 2),
      right: Math.ceil((canvasW - w) / 2),
      extendWith: "mirror",
    })
    .png()
    .toBuffer();
  return { bytes: out, width: canvasW, height: canvasH };
}
