/** THE ANCHOR IS LETTERBOXED TO THE FRAME (2026-09-04): a near-square sheet crop comes back on a canvas of the project's aspect that MIRRORS its edges, its own pixels untouched; black bands came back on the sketch as style. */
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { letterboxSketchAnchor } from "@/lib/projects/storyboard-sketch-anchor";

test("a portrait crop is laid on a 16:9 canvas without scaling, its edges mirrored rather than black, and a wide one is padded tall", async () => {
  const portrait = await sharp({ create: { width: 269, height: 297, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
  const boxed = await letterboxSketchAnchor(new Uint8Array(portrait), { width: 1920, height: 1088 });
  assert.equal(boxed.height, 298, "the height stays (made even), never scaled");
  assert.equal(boxed.width, Math.round(297 * 1920 / 1088) + (Math.round(297 * 1920 / 1088) % 2));
  const meta = await sharp(boxed.bytes).metadata();
  assert.equal(meta.width, boxed.width);
  const { data } = await sharp(boxed.bytes).raw().toBuffer({ resolveWithObject: true });
  assert.equal(data[0], 255, "the added canvas mirrors the crop's own edge (white here), never a black band the model would copy");
  const centre = ((Math.floor(boxed.height / 2) * boxed.width) + Math.floor(boxed.width / 2)) * 3;
  assert.equal(data[centre], 255, "the crop's own pixels sit in the middle, untouched");
  const wide = await sharp({ create: { width: 800, height: 200, channels: 3, background: { r: 10, g: 10, b: 10 } } }).png().toBuffer();
  const tall = await letterboxSketchAnchor(new Uint8Array(wide), { width: 1920, height: 1088 });
  assert.equal(tall.width, 800);
  assert.equal(tall.height, Math.round(800 * 1088 / 1920) + (Math.round(800 * 1088 / 1920) % 2));
});
