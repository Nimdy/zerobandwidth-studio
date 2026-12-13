import test from "node:test";
import assert from "node:assert/strict";
/*
 * A FILM SHOT RUNS TO THE MODEL'S 20 S ON THE BOARD TOO (owner, 2026-12-06). Since #429 a Film timing and a plan draft
 * hold a shot up to 20 s (`LTX25_MAX_SECONDS`, measured on the Spark, §8dw), but the board still refused any panel over
 * the 5090's 16.04 s: a Director shot of 18 s was refused when its words were composed, and an artist's draft that
 * merged two shots past 16 s could not be projected. A music board's bars keep the 16.04 s.
 */
const { validateStoryboardPanelHoldSeconds } = await import("@/lib/projects/storyboard-board-contracts");
const { validateStoryboardPanelInput } = await import("@/lib/projects/storyboard-panel-contract");
const { LTX25_MAX_SECONDS, LTX25_MEASURED_SAFE_SECONDS } = await import("@/lib/comfy/ltx-timing");

test("a Film panel holds up to 20 s; a music panel keeps the 16.04 s measured", () => {
  assert.equal(LTX25_MAX_SECONDS, 20);
  assert.equal(validateStoryboardPanelHoldSeconds(18.12, true), null, "a Film shot of 18.12 s is a take");
  assert.equal(validateStoryboardPanelHoldSeconds(20, true), null);
  assert.match(validateStoryboardPanelHoldSeconds(20.04, true), /longer than the longest take LTX 2\.5 makes \(20s\)/);
  assert.match(validateStoryboardPanelHoldSeconds(18.12), new RegExp(`longest take measured on this rig \\(${LTX25_MEASURED_SAFE_SECONDS}s\\)`), "a music panel still stops at 16.04 s");
  assert.equal(validateStoryboardPanelHoldSeconds(LTX25_MEASURED_SAFE_SECONDS), null);
});

test("the panel writer reads a Film panel by its film record or its frame timing", () => {
  const panel = { beat: "He waits.", sketchPrompt: "A man stands beside the steel door.", holdSeconds: 18.12 };
  assert.equal(validateStoryboardPanelInput({ ...panel, film: {} }, { require: true }), null);
  assert.equal(validateStoryboardPanelInput({ ...panel, plan: { timing: "frames" } }, { require: true }), null);
  assert.match(validateStoryboardPanelInput(panel, { require: true }), /longest take measured on this rig/);
  assert.match(validateStoryboardPanelInput({ ...panel, plan: { timing: "bars" } }, { require: true }), /longest take measured on this rig/);
});
