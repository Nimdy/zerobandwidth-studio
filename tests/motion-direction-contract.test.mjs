/**
 * The motion-direction contract, on the lane that renders.
 *
 * ## Why this file exists separately
 *
 * These assertions lived in `tests/quality-tiers.test.mjs`, which was deleted on
 * 2026-08-18 with the five-rung QUALITY ladder. The ladder deserved to go — every
 * field on every rung configured WAN — but this block had nothing to do with it
 * and rode along by accident of filing. Losing it would have been a real
 * regression: nothing else in the suite guards `motion-no-direction`.
 *
 * Two things changed in the rescue, both deliberate:
 *
 *  1. The subject is `ltx-motion`, not `wan-motion`. WAN is deleted, so asserting
 *     the rule on that contract would have proved it still works on a lane that
 *     cannot render. The rule was added to `ltx-motion` when `MOTION_NO_DIRECTION`
 *     was extracted, and this is what pins it there.
 *  2. "ping-pong" is no longer asserted in the negative. `ltx-motion` ships
 *     "reversed motion" and "boomerang"; the third term was WAN's. Asserting a
 *     term this contract does not carry would have failed for the right reason
 *     and been "fixed" by adding a word to a vendor negative nobody measured.
 *
 * ## What the rule is for
 *
 * A prompt that describes movement without a direction lets the sampler pick one,
 * and the classic failure is a take that reverses or loops back on itself. The
 * lint is advisory — it warns the producer, it does not refuse the render.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { contractNegative, lintPrompt } from "@/lib/comfy/prompt-contracts";

describe("motion direction contract", () => {
  it("warns on movement with no stated direction", () => {
    const { violations } = lintPrompt(
      "a vintage car driving through a rainy neon city street",
      "ltx-motion",
    );
    assert.ok(violations.some((v) => v.ruleId === "motion-no-direction"));
  });

  it("stays quiet when a direction or camera move is named", () => {
    for (const prompt of [
      "a vintage car drives forward past camera, slow tracking shot",
      "she walks toward the lighthouse, gentle push-in",
      "car cruising down the highway at dusk",
    ]) {
      const { violations } = lintPrompt(prompt, "ltx-motion");
      assert.ok(
        !violations.some((v) => v.ruleId === "motion-no-direction"),
        `false positive on: ${prompt}`,
      );
    }
  });

  it("stays quiet when nothing moves", () => {
    const { violations } = lintPrompt(
      "rain on a window pane, city bokeh beyond, melancholy stillness",
      "ltx-motion",
    );
    assert.ok(!violations.some((v) => v.ruleId === "motion-no-direction"));
  });

  it("ships anti-reverse negatives on the lane that renders", () => {
    const negative = contractNegative("ltx-motion");
    for (const term of ["reversed motion", "boomerang"]) {
      assert.ok(negative.includes(term), `missing ${term}`);
    }
  });
});
