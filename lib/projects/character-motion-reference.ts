import "server-only";
import sharp, { type OverlayOptions } from "sharp";

/*
 * A CHARACTER'S MOTION REFERENCE (2026-09-15): one image per character, at the
 * clip's own shape, built from the views the artist already reviewed, for a
 * reference lane (MSR) to read. The owner: "image sheets never were really
 * fleshed out... sizes end up looking bad".
 *
 * What the sources and the rig agree on:
 * - The Licon MSR node resizes every reference to the render canvas, and a
 *   portrait reference in a landscape render is shrunk whole onto white (read
 *   in the installed node, `_resize_reference`): a 1216x1632 Full Body fills 42%
 *   of a 960x544 canvas.
 * - The adapter author's own validation references are one character per
 *   image, landscape at the output's shape, full-body front, a large face
 *   close-up at full height, full-body back, on a plain light backdrop, no text.
 * - Lightricks' Ingredients card: "Bigger panels carry over better", and a
 *   clean black canvas with no text.
 * - Measured here: face size decides identity (65 px 0.14, 226 px 0.92).
 *
 * So: the Full Body, the Headshot and the Back side by side, the Headshot's
 * panel the widest, each view trimmed of its plain border so the figure fills
 * its panel's height, no text. Pure CPU, deterministic: the same views give the
 * same bytes. Which backdrop reads best is a measured question, so both are
 * offered: "own" extends each view's own plain background (the adapter
 * author's look), "black" lays the views on black (the Ingredients card's).
 */

export const MOTION_REFERENCE_WIDTH = 1920;
export const MOTION_REFERENCE_HEIGHT = 1088;
export const MOTION_REFERENCE_MARGIN = 16;
export type MotionReferenceBackdrop = "own" | "black";
export type MotionReferenceView = "body" | "headshot" | "back";

/** The share of the width each panel takes, by the views present, in order body, headshot, back. */
const SHARES: Record<string, readonly number[]> = {
  "body,headshot,back": [0.29, 0.42, 0.29],
  "body,headshot": [0.4, 0.6],
  "headshot,back": [0.6, 0.4],
  "body,back": [0.5, 0.5],
  body: [1],
  headshot: [1],
  back: [1],
};

export interface MotionReferencePanel {
  readonly view: MotionReferenceView;
  readonly left: number;
  readonly width: number;
  /** Where the trimmed view sits inside the reference, and its size there. */
  readonly placed: { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
  /** The figure's box in the source view, the part that was fitted. */
  readonly trimmed: { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
}

export class MotionReferenceError extends Error {}

/**
 * The figure's box in a view on a plain background: each row's background is
 * read from its own left and right edges (a studio floor darkens down the
 * frame, so one colour for the whole image would keep the floor), and a pixel
 * belongs to the figure when it differs from its row's background by more than
 * the threshold in any channel. A little air is kept around the figure.
 */
async function figureBox(bytes: Uint8Array): Promise<{ left: number; top: number; width: number; height: number; imageWidth: number; imageHeight: number }> {
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const edge = Math.max(2, Math.round(width * 0.02));
  const THRESHOLD = 36;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 3;
    const bg = [0, 0, 0];
    for (let x = 0; x < edge; x += 1) {
      for (let c = 0; c < 3; c += 1) bg[c] += data[row + x * 3 + c] + data[row + (width - 1 - x) * 3 + c];
    }
    for (let c = 0; c < 3; c += 1) bg[c] /= 2 * edge;
    for (let x = edge; x < width - edge; x += 1) {
      const at = row + x * 3;
      if (Math.abs(data[at] - bg[0]) > THRESHOLD || Math.abs(data[at + 1] - bg[1]) > THRESHOLD || Math.abs(data[at + 2] - bg[2]) > THRESHOLD) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return { left: 0, top: 0, width, height, imageWidth: width, imageHeight: height };
  const air = Math.round(Math.max(maxX - minX, maxY - minY) * 0.03);
  const left = Math.max(0, minX - air);
  const top = Math.max(0, minY - air);
  const right = Math.min(width - 1, maxX + air);
  const bottom = Math.min(height - 1, maxY + air);
  return { left, top, width: right - left + 1, height: bottom - top + 1, imageWidth: width, imageHeight: height };
}

/**
 * Compose one motion reference from a character's views. Views are given in
 * any order; they are laid out body, headshot, back. At least one is needed.
 */
export async function composeMotionReference(
  views: readonly { readonly view: MotionReferenceView; readonly bytes: Uint8Array }[],
  options: { readonly backdrop: MotionReferenceBackdrop; readonly width?: number; readonly height?: number },
): Promise<{ readonly png: Buffer; readonly width: number; readonly height: number; readonly panels: readonly MotionReferencePanel[] }> {
  const width = options.width ?? MOTION_REFERENCE_WIDTH;
  const height = options.height ?? MOTION_REFERENCE_HEIGHT;
  if (width % 32 !== 0 || height % 32 !== 0) throw new MotionReferenceError(`A motion reference is ${width}x${height}; both sides must be divisible by 32.`);
  const order: MotionReferenceView[] = ["body", "headshot", "back"];
  const present = order.filter((view) => views.some((entry) => entry.view === view));
  if (present.length === 0) throw new MotionReferenceError("A motion reference needs at least one view.");
  if (new Set(views.map((entry) => entry.view)).size !== views.length) throw new MotionReferenceError("Each view is given once.");
  const shares = SHARES[present.join(",")];

  const composites: OverlayOptions[] = [];
  const panels: MotionReferencePanel[] = [];
  let left = 0;
  for (const [index, view] of present.entries()) {
    const panelWidth = index === present.length - 1 ? width - left : Math.round(width * shares[index]);
    const source = views.find((entry) => entry.view === view)!.bytes;
    /* The figure alone, so it fills its panel; its own background is kept around it. */
    const box = await figureBox(source);
    const boxWidth = panelWidth - 2 * MOTION_REFERENCE_MARGIN;
    const boxHeight = height - 2 * MOTION_REFERENCE_MARGIN;
    const scale = Math.min(boxWidth / box.width, boxHeight / box.height);
    const fittedWidth = Math.max(1, Math.min(boxWidth, Math.round(box.width * scale)));
    const fittedHeight = Math.max(1, Math.min(boxHeight, Math.round(box.height * scale)));
    const fitted = sharp(source).removeAlpha()
      .extract({ left: box.left, top: box.top, width: box.width, height: box.height })
      .resize(fittedWidth, fittedHeight, { kernel: "lanczos3", fit: "fill" });
    /*
     * A view the frame cuts (a headshot ends at the chest) sits against that
     * edge of its panel: carrying its cut edge outward would smear the
     * clothing into stripes.
     */
    const touches = { left: box.left === 0, right: box.left + box.width === box.imageWidth, top: box.top === 0, bottom: box.top + box.height === box.imageHeight };
    const align = (before: boolean, after: boolean, free: number) => (after && !before ? free : before && !after ? 0 : Math.floor(free / 2));
    const padLeft = align(touches.left, touches.right, panelWidth - fittedWidth);
    const padTop = align(touches.top, touches.bottom, height - fittedHeight);
    const padding = { left: padLeft, right: panelWidth - fittedWidth - padLeft, top: padTop, bottom: height - fittedHeight - padTop };
    /* "own": the view's own edge pixels carry outward, so a studio floor or gradient continues with no rectangle; "black": the view sits on black. */
    const panel = await sharp(await fitted.png().toBuffer())
      .extend(options.backdrop === "black" ? { ...padding, background: { r: 0, g: 0, b: 0 } } : { ...padding, extendWith: "copy" })
      .png()
      .toBuffer();
    composites.push({ input: panel, left, top: 0 });
    panels.push({
      view,
      left,
      width: panelWidth,
      placed: { left: left + padLeft, top: padTop, width: fittedWidth, height: fittedHeight },
      trimmed: { left: box.left, top: box.top, width: box.width, height: box.height },
    });
    left += panelWidth;
  }
  const png = await sharp({ create: { width, height, channels: 3, background: { r: 0, g: 0, b: 0 } } })
    .composite(composites)
    .png({ compressionLevel: 9 })
    .toBuffer();
  return { png, width, height, panels };
}
