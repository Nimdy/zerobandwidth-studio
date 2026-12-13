/**
 * NO CLIP EFFECT MAY OFFER A SIZE THAT CANNOT RUN.
 *
 * `pixel-upscaler-x2` offered 544 and crashed inside the model every time it
 * was chosen (measured 2026-09-21):
 *
 *   Error while processing rearrange-reduction pattern
 *   "b c (d p1) (h p2) (w p3) -> b (c p1 p2 p3) d h w"
 *   Input tensor shape: torch.Size([1, 1024, 2, 17, 30])
 *
 * The x2 rearrange halves each spatial latent dimension, so both have to be
 * EVEN. LTX's latent grid is /32, and 544/32 = 17. It was a menu entry that
 * could only ever fail, sitting beside two that work — the producer's only
 * signal being a crash after several minutes of GPU.
 *
 * The arithmetic was checked against a render rather than trusted: 704/32 = 22
 * is even and completed in 640s.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { CLIP_EFFECTS } = await import("@/lib/projects/clip-effects");

/** LTX's spatial latent grid: a pixel size becomes size/32 latent cells. */
const LATENT_DIVISOR = 32;

/** Adapters that rearrange the latent spatially and therefore need even cells. */
const NEEDS_EVEN_LATENT = new Set(["pixel-upscaler-x2"]);

test("every offered size lands on LTX's latent grid", () => {
  for (const effect of CLIP_EFFECTS) {
    for (const size of effect.sizes) {
      assert.equal(
        size % LATENT_DIVISOR,
        0,
        `${effect.id} offers ${size}, which is not a multiple of ${LATENT_DIVISOR}`,
      );
    }
  }
});

test("an adapter that halves the latent never offers an odd one", () => {
  for (const effect of CLIP_EFFECTS) {
    if (!NEEDS_EVEN_LATENT.has(effect.id)) continue;
    for (const size of effect.sizes) {
      const cells = size / LATENT_DIVISOR;
      assert.equal(
        cells % 2,
        0,
        `${effect.id} offers ${size}: ${size}/${LATENT_DIVISOR} = ${cells}, which is odd, `
        + "so the x2 rearrange cannot halve it and the render crashes inside the model",
      );
    }
  }
});

test("the upscaler still offers the two sizes that were measured to work", () => {
  /*
   * Pinned so that "fix the crash" cannot quietly become "remove the feature".
   * 704 was rendered end to end; 1088 shares its even-latent property.
   */
  const upscaler = CLIP_EFFECTS.find((effect) => effect.id === "pixel-upscaler-x2");
  assert.ok(upscaler, "the x2 upscaler must still exist");
  assert.deepEqual([...upscaler.sizes].sort((a, b) => a - b), [704, 1088]);
});

test("every effect still offers at least one size", () => {
  for (const effect of CLIP_EFFECTS) {
    assert.ok(effect.sizes.length > 0, `${effect.id} offers no size at all`);
  }
});
