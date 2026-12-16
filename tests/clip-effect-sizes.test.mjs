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

/*
 * THE SIZE AN EFFECT STARTS AT (owner, 2026-12-16): "if there is a size it
 * should be selected by default so not to confuse users". Day to night started
 * at its trained 448, so a 1216x704 clip came back at 768x448 and read as blurry.
 */
const W = await import("@/lib/projects/clip-effect-windows");
const sizesOf = (id) => CLIP_EFFECTS.find((effect) => effect.id === id);
const startsAt = (id, width, height) => W.shotClipEffectDefaultSize(sizesOf(id), { width, height });

test("an effect starts at the clip's own size, not at the size it was trained at", () => {
  assert.equal(startsAt("day-to-night", 1216, 704), 704, "the owner's clip: 448 was the trained size");
  assert.equal(startsAt("deblur", 1216, 704), 704);
  assert.equal(startsAt("deblur", 704, 1216), 704, "a portrait clip is read by its shorter side");
  assert.equal(startsAt("deblur", 960, 544), 544);
  assert.equal(startsAt("day-to-night", 854, 480), 448, "the largest size that is no larger than the clip");
  assert.equal(startsAt("deblur", 640, 360), 544, "a clip below every size takes the smallest");
  assert.equal(startsAt("deblur", 1920, 1088), 704, "1088 holds only 25 frames under the production ceiling, so the closest that runs");
  assert.equal(W.shotClipEffectDefaultSize(sizesOf("deblur"), null), 544, "a clip that could not be read falls back to the trained size");
});

test("the size a clip starts at always runs, and 1080 counts as 1088 where the ceiling allows it", () => {
  const ample = () => true;
  assert.equal(W.clipEffectDefaultSize({ sizes: [544, 704, 1088], clip: { width: 1920, height: 1080 }, fits: ample }), 1088);
  assert.equal(W.clipEffectDefaultSize({ sizes: [544, 704, 1088], clip: { width: 1920, height: 1080 }, fits: (size) => size < 1088 }), 704);
  assert.equal(W.clipEffectDefaultSize({ sizes: [704, 1088], clip: { width: 960, height: 544 }, fits: () => false }), 704, "nothing runs: the smallest, whose refusal says why");
  assert.equal(W.clipEffectDefaultSize({ sizes: [], clip: { width: 960, height: 544 }, fits: ample }), null);
  for (const effect of CLIP_EFFECTS.filter((entry) => !entry.doubles)) {
    for (const [width, height] of [[1216, 704], [960, 544], [1920, 1088], [1280, 720], [704, 1216]]) {
      const size = W.shotClipEffectDefaultSize(effect, { width, height });
      assert.ok(effect.sizes.includes(size), `${effect.id} offers ${size}`);
      assert.ok(W.shotClipEffectMaxFrames({ width, height }, size) >= W.CLIP_EFFECT_MIN_WINDOW_FRAMES, `${effect.id} at ${size} runs for ${width}x${height}`);
    }
  }
});

test("the upscaler aims at twice the clip, on an even latent", () => {
  assert.equal(W.clipEffectDefaultSize({ sizes: [1088, 704], clip: { width: 960, height: 544 }, doubles: true, fits: () => true }), 1088);
  assert.equal(W.shotClipEffectDefaultSize(sizesOf("pixel-upscaler-x2"), { width: 1216, height: 704 }), 704, "1088 does not fit the production ceiling");
  assert.equal(W.clipEffectEvenLatent({ width: 1280, height: 720 }, 704), false, "39 latent cells wide");
});

test("the size line says what comes back and when it will be softer", () => {
  const clip = { width: 1216, height: 704 };
  const note = (size, from = clip) => W.clipEffectSizeNote(from, W.clipEffectResultSize(from, size));
  assert.deepEqual([note(448).softer, note(704).softer, note(1088).softer], [true, false, false]);
  assert.match(note(448).text, /768x448.*1216x704/);
  assert.equal(note(1088, { width: 1920, height: 1080 }).softer, false);
});

test("every size says how long it takes, from the measured passes, and a size that cannot run says so", () => {
  const clip = { width: 1216, height: 704, frames: 65 };
  const deblur = sizesOf("deblur");
  const passes = (size, from = clip) => W.shotClipEffectPasses(deblur, from, size);
  assert.deepEqual(passes(704), [7524], "the owner's clip is one pass");
  assert.equal(W.clipEffectTimeText([7524]), "about 2 to 5 min");
  assert.equal(W.clipEffectTimeText([32640]), "about 8 to 15 min");
  assert.equal(W.clipEffectTimeText([7524, 7524, 7524, 7524]), "about 7 to 17 min", "four passes ran 9 min on the Spark");
  assert.ok(passes(704, { ...clip, frames: 177 }).length > 1, "a longer clip takes several passes");
  assert.equal(passes(1088), null);
  assert.match(W.clipEffectSizeOption(clip, 704, passes(704)), /^704px · 1216x704 · about 2 to 5 min$/);
  assert.match(W.clipEffectSizeOption(clip, 1088, passes(1088)), /cannot run/);
  assert.equal(W.clipEffectSizeOption(null, 704, null), "704px");
});
