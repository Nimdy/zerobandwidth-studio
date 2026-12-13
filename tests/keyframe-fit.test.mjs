import test from "node:test";
import assert from "node:assert/strict";

const { keyframeFitPlan, keyframeFitNotice, keyframeFitIsQuantisationOnly, KEYFRAME_FIT_QUANTISATION_BAND } =
  await import("@/lib/comfy/keyframe-fit");
const { ltxClipDims } = await import("@/lib/comfy/clip-dims");

/**
 * Every number below was MEASURED on 2026-08-16 by replaying the graph's own
 * transform and scoring real renders, not derived from the formula this module
 * implements. If the formula changes, these must still hold.
 */

test("the measured decapitation: a 768x960 headshot into a 960x512 latent", () => {
  const plan = keyframeFitPlan({
    sourceWidth: 768,
    sourceHeight: 960,
    latentWidth: 960,
    latentHeight: 512,
  });
  assert.equal(plan.fits, false);
  assert.equal(plan.axis, "vertical");
  // 57.3% — and the kept band begins at the upper lip, which is why the render
  // held a mouth-and-chin band for all 121 frames.
  assert.equal(plan.discardedFraction.toFixed(3), "0.573");
  // 275/960 = 0.286 of the height skipped before the band starts — the same
  // fraction the live replay reported as crop(0,441) on the 1536-tall resize.
  assert.equal(plan.keptBox.y, 275);
  assert.equal(plan.keptBox.height, 410);
  assert.equal(keyframeFitIsQuantisationOnly(plan), false);
});

test("the anchor decides whether the head survives, and center is the node's own answer", () => {
  const input = { sourceWidth: 768, sourceHeight: 960, latentWidth: 960, latentHeight: 512 };
  assert.equal(keyframeFitPlan({ ...input }).keptBox.y, 275, "default matches common_upscale center");
  assert.equal(keyframeFitPlan({ ...input, anchor: "top" }).keptBox.y, 0, "top keeps head and shoulders");
  assert.equal(keyframeFitPlan({ ...input, anchor: "bottom" }).keptBox.y, 550);
  // The anchor is carried on the plan because it is a decision to record, not
  // an assumption to bury: top is right for a person and wrong for a wide plate.
  assert.equal(keyframeFitPlan({ ...input, anchor: "top" }).anchor, "top");
});

test("matching the latent aspect discards nothing — the 640x800 arm that held identity", () => {
  const plan = keyframeFitPlan({
    sourceWidth: 768,
    sourceHeight: 960,
    latentWidth: 640,
    latentHeight: 800,
  });
  assert.equal(plan.fits, true);
  assert.equal(plan.axis, "none");
  assert.equal(plan.discardedFraction, 0);
  assert.equal(keyframeFitNotice(plan), null);
});

test("a canvas-aspect keyframe only ever lands in the quantisation band", () => {
  // Every shipped budget, every canvas the wizard offers. A package-rendered
  // keyframe is shot.width x shot.height, so this is the whole reachable set
  // for the normal path — none of it may read as a producer error.
  const budgets = [768 * 432, 960 * 544, 1280 * 704];
  const canvases = [[1536, 864], [1080, 1920], [1024, 1024], [1536, 1152]];
  for (const budget of budgets) {
    for (const [width, height] of canvases) {
      const render = ltxClipDims(width, height, budget);
      const plan = keyframeFitPlan({
        sourceWidth: width,
        sourceHeight: height,
        latentWidth: render.width,
        latentHeight: render.height,
      });
      assert.ok(
        keyframeFitIsQuantisationOnly(plan),
        `${width}x${height} @ ${budget} lost ${(plan.discardedFraction * 100).toFixed(1)}% — `
          + "past the quantisation band, so the normal path would read as a producer error",
      );
    }
  }
});

test("the 16:9 default residual is 0.7%, down from the floor's 5.2%, and the band admits it", () => {
  const render = ltxClipDims(1536, 864, 960 * 544);
  assert.deepEqual(render, { width: 960, height: 544 }, "the vendor's own 0.5MP 16:9 geometry");
  const plan = keyframeFitPlan({
    sourceWidth: 1536,
    sourceHeight: 864,
    latentWidth: render.width,
    latentHeight: render.height,
  });
  // 0.007 under the vendor's rounding. Under the floor this same canvas rendered
  // 960x512 and discarded 0.052 — seven times more, taken off the TOP of the
  // frame, which is the band carrying the face. That is what the 2026-08-18
  // rounding change bought; see `lib/comfy/clip-dims.ts` for the telemetry.
  assert.equal(plan.discardedFraction.toFixed(3), "0.007");
  const floored = keyframeFitPlan({
    sourceWidth: 1536,
    sourceHeight: 864,
    latentWidth: 960,
    latentHeight: 512,
  });
  assert.equal(floored.discardedFraction.toFixed(3), "0.052", "the residual the floor cost");
  assert.ok(plan.discardedFraction < floored.discardedFraction);
  assert.ok(plan.discardedFraction < KEYFRAME_FIT_QUANTISATION_BAND);
  // Reported, never fitted away: a fit firing here would reframe every ordinary
  // render and hide the grid instead of showing it.
  const notice = keyframeFitNotice(plan);
  assert.match(notice, /32-pixel grid/);
  assert.match(notice, /otherwise unchanged/);
});

test("an off-aspect adopted keyframe is named as one, and says what to do", () => {
  const plan = keyframeFitPlan({
    sourceWidth: 768,
    sourceHeight: 1152,
    latentWidth: 960,
    latentHeight: 512,
  });
  const notice = keyframeFitNotice(plan);
  assert.match(notice, /discarded/);
  assert.match(notice, /loses its head/);
  assert.doesNotMatch(notice, /32-pixel grid/);
});

test("the horizontal case is symmetric — a landscape plate into a portrait latent", () => {
  const plan = keyframeFitPlan({
    sourceWidth: 1536,
    sourceHeight: 864,
    latentWidth: 512,
    latentHeight: 960,
  });
  assert.equal(plan.axis, "horizontal");
  assert.equal(plan.keptBox.height, 864, "the full height survives");
  assert.ok(plan.keptBox.width < 1536);
  assert.match(keyframeFitNotice(plan), /left and right/);
});

test("degenerate dimensions fail closed rather than returning a silent no-op fit", () => {
  for (const bad of [
    { sourceWidth: 0, sourceHeight: 960, latentWidth: 960, latentHeight: 512 },
    { sourceWidth: 768, sourceHeight: 960, latentWidth: 960, latentHeight: -1 },
    { sourceWidth: Number.NaN, sourceHeight: 960, latentWidth: 960, latentHeight: 512 },
  ]) {
    assert.throws(() => keyframeFitPlan(bad), /positive source and latent dimensions/);
  }
});
