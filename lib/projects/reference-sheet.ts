import "server-only";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp, { type OverlayOptions } from "sharp";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { saveInputFile } from "@/lib/comfy/comfy-io";
import type { ComfyRef } from "./types";

/**
 * Composite a set of panel images into a single LTX Ingredients REFERENCE SHEET —
 * what the IC-LoRA reads in-context. The first panel is the identity anchor
 * (the character); the rest are context (wardrobe / props / location).
 *
 * LAYOUT — identity-first, not an equal grid:
 * - One panel → it fills the whole sheet (cleanest, highest-res reference; matches
 *   the official Ingredients workflow's single-image reference).
 * - Many panels → HERO layout: the anchor owns the top ~2/3 FULL WIDTH (cover-fit,
 *   so its FACE gets the most reference pixels), the rest share a bottom strip
 *   (contain-fit). The old equal grid shrank the character to a half-cell the moment
 *   a location panel was added → tiny face → muddled identity. This restores it.
 *
 * GEOMETRY — the sheet is composed at the OUTPUT LATENT'S OWN SIZE.
 *
 * `LTXAddVideoICLoRAGuide.encode` computes `target = latent_w*32 x latent_h*32`
 * and calls `common_upscale(..., "bilinear", crop)` with our pinned
 * `crop: "disabled"`, which means STRETCH TO FIT, not crop. So the guide resizes
 * whatever it is handed to exactly the latent size before the VAE sees it, and a
 * sheet larger than that is discarded — there is no second resolution budget.
 *
 * This previously read "1536x896 = 2x the 768x448 trained bucket, same aspect
 * (960x544 OOMs the sampler on a 32GB card)". Every clause of that was wrong by
 * 2026-08-19:
 *   - 768x448 is an LTX 2.3 statement. The adapter's own safetensors metadata
 *     declares model_version "2.3" and carries NO bucket metadata at all; the
 *     bucket lives only in that card's prose, as an out-of-distribution
 *     boundary. Lightricks' own 2.5 Ingredients blueprint contains no 768x448 —
 *     it scales the sheet's SHORTER SIDE to 544 (lanczos) and derives the output
 *     latent from the resized sheet, so sheet and clip share one geometry by
 *     construction. Its default latent widget is literally 960x544.
 *   - 1536x896 bought nothing: only 37.9% of it survived the downsample, and
 *     because 1536/896 = 1.7143 against the latent's 1.7647 every sheet was also
 *     STRETCHED ~2.94% horizontally on the way in.
 *   - The OOM clause is false and was resurrected by a blanket revert (55e1146
 *     un-did 49f4a0d the same day). Measured 2026-08-19: Ingredients at 960x544
 *     peaked 24,885 and 24,919 MB of 32,607, BELOW the plain i2v lane at the same
 *     geometry, while 768x448 runs peaked 25,893-31,061 MB. The "safe" bucket was
 *     the hungrier one. The 99.97% figure was one sample of twelve and is already
 *     retracted at docs/LTX_2_5_REFERENCE.md:461.
 *
 * Standard and open questions: docs/CHARACTER_SHEET_STANDARD.md.
 */
const BG = { r: 17, g: 17, b: 17, alpha: 1 }; // #111 — the card wants a plain dark bg
/**
 * The composed sheet's geometry is the CALLER'S — `ltxClipDims(...)` for the
 * shot being rendered — so the sheet and the output latent are the same shape by
 * construction. See the header: any other size is stretched and downsampled away
 * inside the guide node.
 */
export interface ReferenceSheetGeometry {
  readonly width: number;
  readonly height: number;
}
/**
 * Panels are separated only so the model reads them as distinct elements laid
 * side by side (the vendor's own phrasing). 8 preserves the previous proportion
 * (12/1536 = 0.78%, 8/960 = 0.83%); neither value has ever been measured.
 */
const GAP = 8;
/** The identity anchor (panel 0) owns this fraction of the sheet height, full-width. */
const HERO_FRAC = 0.66;

/**
 * A composed sheet, plus the identity of the bytes that were written.
 *
 * A superset of `ComfyRef` on purpose: every existing caller reads `filename` and
 * keeps working, while the guarded lane can record WHICH BYTES it conditioned on.
 * Before this, the sheet was a real Run input whose bytes were recorded nowhere —
 * only a deterministic filename that every run overwrote — so no receipt could say
 * which panels a past Ingredients run actually used, and arm A's sheet is already
 * unrecoverable.
 */
/**
 * One panel, identified by its BYTES as well as its name.
 *
 * A locator alone is not provenance: a library panel replaced after a Run still
 * resolves by name while being different bytes, so a receipt carrying only names
 * would quietly describe a sheet that can no longer be rebuilt.
 */
export interface ComposedReferenceSheetPanel {
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
}

export interface ComposedReferenceSheet extends ComfyRef {
  readonly sha256: string;
  readonly byteLength: number;
  /** The exact panel images composited in, in sheet order. */
  readonly panels: readonly ComposedReferenceSheetPanel[];
}

/**
 * Read a panel ONCE and hash the same bytes that get composited.
 *
 * Hashing separately from the read sharp performs would leave a window where the
 * file changes between the two, and the digest would then describe bytes this
 * sheet does not contain.
 */
async function readPanel(ref: ComfyRef): Promise<{
  buffer: Buffer;
  panel: ComposedReferenceSheetPanel;
}> {
  const buffer = await readFile(refToPath(ref));
  return {
    buffer,
    panel: {
      ref: { ...ref },
      sha256: createHash("sha256").update(buffer).digest("hex"),
      byteLength: buffer.byteLength,
    },
  };
}

export async function composeReferenceSheet(
  panels: ComfyRef[],
  outName: string,
  geometry: ReferenceSheetGeometry,
): Promise<ComposedReferenceSheet> {
  if (!panels.length) throw new Error("A reference sheet needs at least one panel image.");
  const SHEET_W = geometry.width;
  const SHEET_H = geometry.height;

  const composites: OverlayOptions[] = [];
  // Filled in composition order, so the receipt's panel list matches the sheet.
  const recorded: ComposedReferenceSheetPanel[] = [];
  if (panels.length === 1) {
    // Single subject → fill the whole sheet: the cleanest, highest-res reference.
    // position:"top" so a PORTRAIT ref keeps its FACE — plain cover-center crops a tall
    // photo to its middle (torso/neck) and slices the face off (the Ingredients bug where
    // the character vanished from the composed clip).
    //
    // THIS IS ONE LAW, NOT TWO COINCIDENCES. The identical failure was rediscovered
    // independently on the CLIP lane on 2026-08-16 — `LTXVImgToVideoInplace` center-crops
    // the start frame to the latent's aspect and removed 57.3% of a portrait headshot,
    // beginning every frame at the subject's upper lip. Measured: 0.9963 face similarity
    // when the shapes match, 0.4581 when they do not. See `lib/comfy/keyframe-fit.ts`,
    // which owns the geometry, and `assertLtxReferenceStartFrameShape`, which now refuses
    // the mismatch outright. If you are reading this because a character "vanished"
    // somewhere new, check the aspect BEFORE the model.
    const hero = await readPanel(panels[0]);
    recorded.push(hero.panel);
    const buf = await sharp(hero.buffer)
      .resize(SHEET_W, SHEET_H, { fit: "cover", position: "top", background: BG })
      .toBuffer();
    composites.push({ input: buf, left: 0, top: 0 });
  } else {
    // HERO layout: the character (panel 0) owns the top HERO_FRAC full-width; the rest
    // share a bottom strip (contain-fit) for context. position:"top" is CRITICAL — the
    // hero region is a ~2.5:1 banner, and plain cover-CENTER crops a portrait ref to its
    // middle (neck/torso), slicing the FACE off → the IC-LoRA has no face to anchor and
    // the character vanishes from the composed clip. Top-anchoring keeps head+shoulders.
    const heroH = Math.floor((SHEET_H - GAP * 3) * HERO_FRAC);
    const stripH = SHEET_H - heroH - GAP * 3;
    const heroW = SHEET_W - GAP * 2;
    const rest = panels.slice(1);
    const cellW = Math.floor((SHEET_W - GAP * (rest.length + 1)) / rest.length);
    const hero = await readPanel(panels[0]);
    recorded.push(hero.panel);
    composites.push({
      input: await sharp(hero.buffer)
        .resize(heroW, heroH, { fit: "cover", position: "top", background: BG })
        .toBuffer(),
      left: GAP,
      top: GAP,
    });
    for (let i = 0; i < rest.length; i++) {
      const panel = await readPanel(rest[i]);
      recorded.push(panel.panel);
      composites.push({
        input: await sharp(panel.buffer)
          .resize(cellW, stripH, { fit: "contain", background: BG })
          .toBuffer(),
        left: GAP + i * (cellW + GAP),
        top: GAP + heroH + GAP,
      });
    }
  }

  const png = await sharp({
    create: { width: SHEET_W, height: SHEET_H, channels: 3, background: BG },
  })
    .composite(composites)
    .png()
    .toBuffer();

  const ref = await saveInputFile(outName, png);
  return {
    ...ref,
    // Hashed from the buffer that was just written, not re-read from disk: the
    // filename is deterministic and reused across runs, so a later read could
    // return a DIFFERENT run's sheet.
    sha256: createHash("sha256").update(png).digest("hex"),
    byteLength: png.byteLength,
    panels: recorded,
  };
}
