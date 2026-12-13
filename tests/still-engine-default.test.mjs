/**
 * A NEW SHOT IS BORN WITH THIS MACHINE'S STILL ENGINE (2026-09-19).
 *
 * `stillEngine` lives on the Shot and had no project or machine default, so every
 * shot fell through to Qwen-Image-Edit even on the Spark, where klein is
 * installed and measurably better. Thirty-odd keyframes across five arms were
 * rendered on Qwen before anyone noticed which engine was drawing them.
 *
 * Measured on the Spark, same shot, same accepted direction, same location
 * binding: Qwen 13.2 min a keyframe (from a 65.9-minute five-shot batch) against
 * klein base 4m21s.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { defaultStillEngineOn, stillEnginesOn, isStillEngine } = await import("@/lib/projects/still-engine");

test("the Spark is born on klein base; machines without the weights stay on the default", () => {
  assert.equal(defaultStillEngineOn("dgx-spark"), "flux2-klein-base");
  /* Null is the historical default -- Qwen with images, Z-Image for words only --
   * and the ONLY correct answer off the Spark, because the klein weights are not
   * installed there and the packages are refused at save, admission and GPU prep. */
  assert.equal(defaultStillEngineOn("rtx5090"), null);
  assert.equal(defaultStillEngineOn("generic-nvidia"), null);
  assert.equal(defaultStillEngineOn(null), null);
  assert.equal(defaultStillEngineOn(undefined), null);
});

test("the default is always an engine the machine actually offers", () => {
  /* Derived from `stillEnginesOn` rather than hard-coded, so a machine that loses
   * the klein weights stops defaulting to them instead of defaulting to a refusal. */
  for (const profile of ["dgx-spark", "rtx5090", "generic-nvidia"]) {
    const chosen = defaultStillEngineOn(profile);
    if (chosen === null) continue;
    assert.ok(isStillEngine(chosen), `${profile} default is a real engine`);
    assert.ok(stillEnginesOn(profile).includes(chosen), `${profile} offers its own default`);
  }
});
