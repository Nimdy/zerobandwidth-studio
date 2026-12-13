/**
 * A CLIP EFFECT MUST NOT RETURN A NARROWER PICTURE THAN IT WAS GIVEN (2026-09-23).
 *
 * All seven Creative Lab IC-LoRA effects size themselves from the input video:
 * `ResizeImageMaskNode` (3003) scales the SHORTER dimension to an offered size,
 * `GetImageSize` (3004) reads the result, and `EmptyLTXVLatentVideo` (3030) is
 * built at those numbers. But a latent lives on a 32-pixel lattice, so the long
 * side gets floored — while the image handed to the guide kept the unfloored
 * width. The candidate comes back with the full field of view squeezed into a
 * narrower frame, and the master's geometry is not recoverable from it.
 *
 * ARITHMETIC, at this product's 1920x1088:
 *
 *     short  long  floored  squeeze
 *       448   790      768    2.86%   <- day-to-night's default
 *       544   960      960    clean
 *       576  1016      992    2.42%   <- clean-plate's default
 *       704  1242     1216    2.14%
 *      1088  1920     1920    clean
 *
 * Which is why the colorization and water-simulation results read clean and the
 * day-to-night and clean-plate ones did not.
 *
 * The vendor's own answer is `scale_to_multiple_cover`
 * (comfy_extras/nodes_post_processing.py): scale to COVER, then centre-crop to
 * exactly (w//m)*m x (h//m)*m. It CROPS a little where the floor STRETCHED, and
 * it is exposed here as `ResizeImageMaskNode`'s "scale to multiple" option.
 *
 * This asserts the WIRING, not the pixels: that every effect puts a
 * scale-to-multiple-32 between the short-side resize and the size read, so the
 * latent and the image can never disagree again. Whether a given effect looks
 * right is a craft question and is not testable here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const TEMPLATES = new URL("../templates/", import.meta.url);
const names = (await readdir(TEMPLATES)).filter((f) => f.startsWith("ltx25-ic-lora-") && f.endsWith(".json"));

test("there are seven Creative Lab effects and every one is checked", () => {
  /* Seven effects, each also shipped as its CRF-12 master encode (2026-09-26):
   * the same graph, so the same /32 wiring is checked on all fourteen. */
  assert.equal(names.length, 14, `expected the seven IC-LoRA effects and their CRF-12 revisions, found ${names.join(", ")}`);
  assert.equal(names.filter((name) => name.endsWith("-crf12.json")).length, 7);
});

for (const name of names) {
  test(`${name}: the size read comes from a /32 crop, not from the raw short-side resize`, async () => {
    const graph = JSON.parse(await readFile(new URL(name, TEMPLATES), "utf8"));
    const size = graph["3004"];
    assert.equal(size.class_type, "GetImageSize");

    const [cropId] = size.inputs.image;
    assert.notEqual(
      cropId,
      "3003",
      "reading the size straight off the short-side resize is what floored the long side and squeezed the frame",
    );
    const crop = graph[cropId];
    assert.equal(crop.class_type, "ResizeImageMaskNode");
    assert.equal(crop.inputs.resize_type, "scale to multiple");
    /* 32 because that is the lattice `EmptyLTXVLatentVideo` is built on. Any
     * other multiple leaves the same disagreement at a different size. */
    assert.equal(crop.inputs["resize_type.multiple"], 32);
    assert.deepEqual(crop.inputs.input, ["3003", 0], "the crop must consume the short-side resize");

    /* And the latent is still built from the size read, so image and latent
     * agree by construction rather than by coincidence. */
    const latent = graph["3030"];
    assert.equal(latent.class_type, "EmptyLTXVLatentVideo");
    assert.deepEqual(latent.inputs.width, ["3004", 0]);
    assert.deepEqual(latent.inputs.height, ["3004", 1]);
  });
}

test("the offered sizes that were clean are still clean, and the squeezed ones are the ones this fixes", async () => {
  /* A guard against "fixed" meaning "changed everything": at 544 and 1088 the
   * long side already landed on the lattice, so the crop must be a no-op there.
   * `scale_to_multiple_cover` returns its input unchanged when the target
   * equals the source, which is what makes this safe to apply to all seven. */
  const LONG_OVER_SHORT = 1920 / 1088;
  const floor32 = (n) => Math.floor(n / 32) * 32;
  for (const [short, clean] of [[448, false], [544, true], [576, false], [704, false], [1088, true]]) {
    const long = Math.floor(short * LONG_OVER_SHORT);
    assert.equal(floor32(long) === long, clean, `short side ${short}: expected clean=${clean}`);
  }
});
