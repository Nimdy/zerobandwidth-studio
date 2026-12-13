import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { refToPath } from "@/lib/comfy/ffmpeg";
import type { ComfyRef } from "@/lib/projects/types";

/**
 * A SKETCH IS ADOPTED WITHOUT ITS PAPER (2026-09-25). The sketch lane asks for
 * "a ... pencil drawing on white paper ... filling the whole image edge to
 * edge", and the model draws the paper anyway: on Love Has a Shape 28 of 43
 * panels came back as a print with an off-white margin on all four sides. The
 * Director's still binds the drawing as Image 1, and on five of those 28 the
 * still kept the margin as a white frame round a photograph, which the clip
 * then carried for its whole length. "Edge to edge" was already in the words;
 * wording does not remove it, so the adopted drawing is the drawing alone.
 *
 * Only a FRAME is trimmed: paper on all four sides. A bright wall, window or
 * floor that runs to one edge is part of the picture and stays.
 */
const PAPER_LEVEL = 200;
const PAPER_LINE_SHARE = 0.97;
/** A "margin" deeper than this share of its side is a light picture, not paper. */
const MAX_MARGIN_SHARE = 0.2;
/** The print's own soft edge, a couple of pixels inside the paper. */
const EDGE_INSET = 3;

export interface PaperMarginBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

function paperLine(gray: Uint8Array, width: number, height: number, side: "top" | "bottom" | "left" | "right", k: number): boolean {
  const along = side === "top" || side === "bottom" ? width : height;
  let paper = 0;
  for (let i = 0; i < along; i += 1) {
    const x = side === "left" ? k : side === "right" ? width - 1 - k : i;
    const y = side === "top" ? k : side === "bottom" ? height - 1 - k : i;
    if (gray[y * width + x] >= PAPER_LEVEL) paper += 1;
  }
  return paper >= along * PAPER_LINE_SHARE;
}

/** The drawing inside a paper frame, or null when the picture has no frame on every side. */
export function paperMarginBox(gray: Uint8Array, width: number, height: number): PaperMarginBox | null {
  if (gray.length !== width * height) throw new Error("The greyscale buffer does not match its dimensions.");
  const depth = { top: 0, bottom: 0, left: 0, right: 0 };
  for (const side of ["top", "bottom", "left", "right"] as const) {
    const cap = Math.floor((side === "top" || side === "bottom" ? height : width) * MAX_MARGIN_SHARE);
    while (depth[side] < cap && paperLine(gray, width, height, side, depth[side])) depth[side] += 1;
    if (depth[side] === 0 || depth[side] >= cap) return null;
  }
  const left = depth.left + EDGE_INSET;
  const top = depth.top + EDGE_INSET;
  return { left, top, width: width - depth.right - EDGE_INSET - left, height: height - depth.bottom - EDGE_INSET - top };
}

/** The drawing without its paper, filled back to the frame's own size; null when there is no paper frame. */
export async function withoutPaperMargin(bytes: Uint8Array): Promise<Buffer | null> {
  const { data, info } = await sharp(bytes).greyscale().raw().toBuffer({ resolveWithObject: true });
  const box = paperMarginBox(new Uint8Array(data.buffer, data.byteOffset, data.length), info.width, info.height);
  if (!box) return null;
  return sharp(bytes).extract(box).resize(info.width, info.height, { fit: "cover" }).png().toBuffer();
}

/**
 * The ref a settled sketch is adopted under: the output itself, or a
 * `_framed` copy beside it with the paper removed. The ComfyUI output is never
 * rewritten, so the Run's own receipt still names bytes that exist; the copy's
 * name is derived from the output's, so a retried adoption lands on the same
 * ref. An output that cannot be read is adopted as it is.
 */
export async function sketchRefWithoutPaper(output: ComfyRef): Promise<ComfyRef> {
  if (!/\.png$/i.test(output.filename)) return output;
  const source = refToPath(output);
  let framed: Buffer | null;
  try {
    framed = await withoutPaperMargin(await fs.readFile(source));
  } catch {
    return output;
  }
  if (!framed) return output;
  const filename = output.filename.replace(/\.png$/i, "_framed.png");
  const dest = path.join(path.dirname(source), filename);
  const partial = `${dest}.${process.pid}.partial`;
  await fs.writeFile(partial, framed);
  await fs.rename(partial, dest);
  return { ...output, filename };
}
