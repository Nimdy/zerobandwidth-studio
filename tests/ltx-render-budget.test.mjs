import { test } from "node:test";
import assert from "node:assert/strict";

import { ltxClipDims } from "@/lib/comfy/clip-dims";
import { ASPECTS } from "@/lib/projects/presets";
import {
  LTX_DEFAULT_RENDER_BUDGET_ID,
  LTX_RENDER_BUDGETS,
  LTX_RENDER_BUDGET_IDS,
  LTX_OFFERED_RENDER_BUDGET_IDS,
  isLtxRenderBudgetId,
  resolveLtxRenderBudget,
  resolveLtxTargetPixels,
} from "@/lib/projects/ltx-render-budget";

/**
 * Render resolution as a project setting, per the producer's ask that the 2.5
 * default be "the settings with the options to change that". It is deliberately
 * NOT a rung on the quality ladder: the guarded LTX lane rejects any quality but
 * `draft`, because the other rungs change sampler steps and would break the
 * recipe binding the receipt rests on. Resolution moves the latent only.
 */

test("the default is the two-stage upscale budget, and Native stays selectable", () => {
  /*
   * MOVED 2026-08-25. Measured on shot 1b, geometry the only variable: a 70px
   * face at native against 452px here, identity_anchor 0.1463 -> 0.5501. VRAM
   * 82-84% of the card against ~25.5 GB at native, so stage 2 costs ~1.5 GB.
   *
   * `native` is NOT retired -- it is the geometry qualified at n=7 and remains
   * offered, which this asserts alongside the new default so a change that
   * removed it could not pass as a change that demoted it.
   */
  assert.equal(LTX_DEFAULT_RENDER_BUDGET_ID, "upscaled-2x");
  assert.ok(
    LTX_OFFERED_RENDER_BUDGET_IDS.includes("native"),
    "the validated geometry must stay selectable, not disappear behind the default",
  );
  assert.equal(resolveLtxRenderBudget({}).id, "upscaled-2x");
  assert.equal(LTX_RENDER_BUDGETS.native.targetPixels, 960 * 544);
  assert.equal(LTX_RENDER_BUDGETS["upscaled-2x"].targetPixels, 1920 * 1088);
  /*
   * THE DEFAULT MUST BE MEASURED. Unchanged as a rule, and it caught this change
   * mid-flight: `upscaled-2x` was added with `measured: false` and promoting it
   * to default would have shipped an unmeasured geometry to every new project.
   * It is measured now -- six renders, 27.0-27.7 GiB against a 32,607 MiB card --
   * so the flag moved on evidence rather than the rule bending.
   *
   * The "exactly one" clause is gone because the ladder has two rungs again, and
   * both have been run. What matters is that nothing UNmeasured is the default.
   */
  assert.equal(
    LTX_RENDER_BUDGETS[LTX_DEFAULT_RENDER_BUDGET_ID].measured,
    true,
    "shipping an unmeasured default is how a producer meets an OOM on first run",
  );
});

test("precedence still resolves, and every retired id parses instead of blocking", () => {
  /*
   * The precedence chain (shot pin, then project setting, then default) is
   * unchanged, but it can no longer be demonstrated with two DIFFERENT ids: the
   * ladder collapsed to `native` on 2026-08-18. `draft` and `wide` were never
   * selectable and `wide` was never measured; `trained-bucket` lost the identity
   * comparison it existed to run (0.699 at 960x544 vs 0.661 at 768x448) and
   * produced the same geometry as `draft` under /32 rounding.
   *
   * So what matters now is the tolerance, and that is what is asserted: a stored
   * value written before the collapse must resolve rather than block a render.
   * A producer's project should not fail to render because its saved budget id
   * was retired.
   *
   * The ladder has two rungs again since 2026-08-25, and the fallback target
   * moved with the DEFAULT rather than staying pinned to `native`. That is the
   * point of a fallback: an unrecognised id resolves to whatever the default is
   * now, not to whatever it was when the id was retired.
   */
  // A pin still wins, and BOTH live ids resolve to themselves -- so precedence
  // is demonstrable with two different values again.
  assert.equal(resolveLtxRenderBudget({ pinnedBudgetId: "native" }).id, "native");
  assert.equal(resolveLtxRenderBudget({ projectBudgetId: "native" }).id, "native");
  assert.equal(resolveLtxRenderBudget({ pinnedBudgetId: "upscaled-2x" }).id, "upscaled-2x");
  assert.equal(
    resolveLtxRenderBudget({ pinnedBudgetId: "native", projectBudgetId: "upscaled-2x" }).id,
    "native",
    "the shot pin must beat the project setting",
  );
  for (const retired of ["draft", "trained-bucket", "wide"]) {
    assert.equal(resolveLtxRenderBudget({ pinnedBudgetId: retired }).id, LTX_DEFAULT_RENDER_BUDGET_ID, retired);
    assert.equal(resolveLtxRenderBudget({ projectBudgetId: retired }).id, LTX_DEFAULT_RENDER_BUDGET_ID, retired);
    assert.equal(isLtxRenderBudgetId(retired), false, retired);
  }
  // A stored value from a future or corrupted write must not block a render.
  assert.equal(resolveLtxRenderBudget({ projectBudgetId: "enormous" }).id, LTX_DEFAULT_RENDER_BUDGET_ID);
  assert.equal(resolveLtxRenderBudget({ pinnedBudgetId: null }).id, LTX_DEFAULT_RENDER_BUDGET_ID);
  assert.equal(isLtxRenderBudgetId("native"), true);
  assert.equal(isLtxRenderBudgetId("Native"), false);
});

test("every budget yields /32 dimensions on every shipped aspect", () => {
  // The latent requires multiples of 32. A budget that produced an off-grid size
  // on some aspect would fail at sampling time, not at selection time.
  for (const id of LTX_RENDER_BUDGET_IDS) {
    for (const [aspect, canvas] of Object.entries(ASPECTS)) {
      const dims = ltxClipDims(canvas.width, canvas.height, LTX_RENDER_BUDGETS[id].targetPixels);
      assert.equal(dims.width % 32, 0, `${id} @ ${aspect}: width ${dims.width} is off-grid`);
      assert.equal(dims.height % 32, 0, `${id} @ ${aspect}: height ${dims.height} is off-grid`);
      assert.ok(dims.width >= 32 && dims.height >= 32, `${id} @ ${aspect}: degenerate size`);
      // ROUND, matching the vendor's `ResolutionSelector`. Assert the law itself
      // rather than a ceiling: each axis is the /32 grid point NEAREST the exact
      // scaled value. Rounding can therefore land just above the budget, which is
      // why the old "never exceeds its own budget" assertion is gone — it encoded
      // the floor, not a VRAM limit. See `lib/comfy/clip-dims.ts` for the
      // telemetry across all 44 sampled renders that retired the floor.
      const scale = Math.sqrt(LTX_RENDER_BUDGETS[id].targetPixels / (canvas.width * canvas.height));
      assert.equal(
        dims.width,
        Math.max(32, Math.round((canvas.width * scale) / 32) * 32),
        `${id} @ ${aspect}: width is not the nearest grid point`,
      );
      assert.equal(
        dims.height,
        Math.max(32, Math.round((canvas.height * scale) / 32) * 32),
        `${id} @ ${aspect}: height is not the nearest grid point`,
      );
      // A grid step is at most one step away per axis, so the area stays close to
      // the budget in BOTH directions. Measured worst overshoot across the
      // shipped grid is +3.73% (a 1:1 canvas at Native rounding up to 736
      // squared); this bound is deliberately looser than that single number so it
      // fails on a real regression rather than on a new aspect.
      const ratio = (dims.width * dims.height) / LTX_RENDER_BUDGETS[id].targetPixels;
      assert.ok(
        ratio > 0.9 && ratio < 1.05,
        `${id} @ ${aspect}: ${dims.width}x${dims.height} is ${ratio.toFixed(3)}x its budget`,
      );
    }
  }
});

test("the budgets are ordered, and the 16:9 default reproduces the validated render", () => {
  const px = LTX_RENDER_BUDGET_IDS.map((id) => LTX_RENDER_BUDGETS[id].targetPixels);
  assert.deepEqual([...px].sort((a, b) => a - b), px, "declare budgets smallest-first");

  // The 16:9 default renders the vendor's own geometry: 960x544, which is both
  // ComfyUI's published 0.5MP 16:9 `ResolutionSelector` entry and the number
  // `LTX25_GRAPH_CONTRACT` declares. Adopted 2026-08-18.
  //
  // This REPLACED a floored 960x512. The floor existed as VRAM protection, and
  // the earlier revision of this comment defended it with one sample per arm
  // (960x512 -> 24,467 MB / 75.0%; 960x544 -> 29,888 MB / 91.7%). It also carried
  // an explicit instruction: query the telemetry across several runs per arm
  // before revisiting. Carried out across all 44 GPU-sampled clip renders
  // (`telemetry_render_attempts.context_json.gpu`, card 32,607 MB):
  //
  //     960x512  491,520 px  n=24  peak 32,311 MB (99.1%)
  //     960x544  522,240 px  n= 7  peak 32,598 MB (100.0%)
  //     640x800  512,000 px  n= 5  peak 31,588 MB (96.9%)
  //     768x448  344,064 px  n= 4  peak 31,061 MB (95.3%)
  //     768x416  319,488 px  n= 2  peak 32,273 MB (99.0%)
  //
  // Every arm saturates, including the SMALLEST latent on the ladder, and the
  // two single samples quoted above sit near the bottom of their own
  // distributions. Peak tracks allocator and residency state, not latent rows,
  // so the ~6% pixel step between the arms was never the VRAM decision it was
  // taken for. No render on this rig has failed with an out-of-memory error.
  //
  // What the floor did cost is measurable: it discarded 5.2% of every start
  // frame off the TOP, where the face is. Rounding drops that to 0.7%.
  //
  // BOTH SIDES MOVED 2026-08-25 and the arithmetic still meets in the middle.
  // The 16:9 canvas is now 1920x1088 and the default budget is `upscaled-2x`, so
  // the default render is 1920x1088 -- the canvas rendering at its own size, with
  // nothing resampled between keyframe and clip. Asserted at BOTH budgets,
  // because the validated 960x544 must still be reachable by choosing it.
  const atDefault = ltxClipDims(ASPECTS["16:9"].width, ASPECTS["16:9"].height, resolveLtxTargetPixels({}));
  assert.deepEqual(atDefault, { width: 1920, height: 1088 });

  const atNative = ltxClipDims(
    ASPECTS["16:9"].width,
    ASPECTS["16:9"].height,
    resolveLtxTargetPixels({ pinnedBudgetId: "native" }),
  );
  assert.deepEqual(
    atNative,
    { width: 960, height: 544 },
    "the vendor's own 0.5MP entry must still be what Native renders",
  );
});

test("the budget and the Recipe move together in BOTH directions", async () => {
  /*
   * The Shot panel's picker had only an UPGRADE arm: choosing an upscale budget
   * switched the Recipe to two-stage. The reverse was missing, so on the default
   * two-stage lane a producer choosing "Native" kept the two-stage Recipe and
   * got 960x544 -- which that lane refuses, because it samples at half size and
   * upsamples, so both axes must be multiples of 64 and 544/64 = 8.5. A legal,
   * offered choice put the shot in a state admission would not honour.
   *
   * This pins the PAIR the panel now maintains, from the same pure functions the
   * panel and the server both call, so the two cannot disagree.
   */
  const { LTX_RENDER_BUDGETS, ltxSingleStageBudgetRefusal } =
    await import("@/lib/projects/ltx-render-budget");
  const { ltxClipDims, ltxTwoStageGeometryRefusal } = await import("@/lib/comfy/clip-dims");
  const { LTX_PACKAGE_ID, LTX_TWO_STAGE_PACKAGE_ID } =
    await import("@/lib/comfy/ltx-package-selection");

  const canvas = { width: 1920, height: 1088 };
  for (const [budgetId, expected] of [["native", LTX_PACKAGE_ID], ["upscaled-2x", LTX_TWO_STAGE_PACKAGE_ID]]) {
    const budget = LTX_RENDER_BUDGETS[budgetId];
    // Which Recipe does this budget belong on?
    const chosen = ltxSingleStageBudgetRefusal(budget.targetPixels, LTX_PACKAGE_ID)
      ? LTX_TWO_STAGE_PACKAGE_ID
      : LTX_PACKAGE_ID;
    assert.equal(chosen, expected, `${budgetId} must select ${expected}`);

    // And the pair must actually be renderable: neither refusal may fire.
    const dims = ltxClipDims(canvas.width, canvas.height, budget.targetPixels);
    if (chosen === LTX_TWO_STAGE_PACKAGE_ID) {
      assert.equal(
        ltxTwoStageGeometryRefusal(dims.width, dims.height, canvas),
        null,
        `${budgetId} on the two-stage lane must produce a /64 geometry`,
      );
    } else {
      assert.equal(
        ltxSingleStageBudgetRefusal(budget.targetPixels, LTX_PACKAGE_ID),
        null,
        `${budgetId} on the single-stage lane must not exceed the validated pixels`,
      );
    }
  }

  // The pairing the panel used to leave behind: native on two-stage is refused,
  // which is exactly why the downgrade arm has to exist.
  const nativeDims = ltxClipDims(canvas.width, canvas.height, LTX_RENDER_BUDGETS.native.targetPixels);
  assert.ok(
    ltxTwoStageGeometryRefusal(nativeDims.width, nativeDims.height, canvas),
    "native geometry on the two-stage lane must still be refused, or this test proves nothing",
  );
});

// ── budget <-> Recipe pairing, the rule three controls need ─────────────────

/*
 * An upscale budget is a FINAL size only on the two-stage lane; anywhere else it
 * is what the sampler is handed and admission refuses it. A native budget is the
 * reverse: two-stage samples at half size and upsamples, so both axes must be
 * /64 and 544/64 = 8.5.
 *
 * That rule was implemented once and needed three times. All three gaps were
 * producer-reachable dead ends from an OFFERED option, found 2026-08-30:
 *
 *  - the per-shot budget picker had it and got the downgrade arm wrong, testing
 *    the raw PIN where the lane comes from `resolveLtxPackageId`. Every
 *    storyboard-built shot is unpinned, so the arm was dead on all ten stored
 *    shots and picking "Native" disabled Start render;
 *  - the Recipe picker had no coupling, so pinning "LTX 2.5" beside the default
 *    upscale budget left Run enabled on a combination the worker 409s -- after
 *    freezing the keyframe and claiming the GPU slot;
 *  - the project-level default-size picker had neither, so one click disabled
 *    Run on every unpinned shot at once.
 */

const {
  ltxPackageForBudget,
  ltxBudgetForPackage,
  LTX_RENDER_BUDGETS: BUDGETS,
  LTX_OFFERED_RENDER_BUDGET_IDS: OFFERED,
} = await import("@/lib/projects/ltx-render-budget");
const { LTX_PACKAGE_ID: SINGLE, LTX_TWO_STAGE_PACKAGE_ID: TWO_STAGE, resolveLtxPackageId } =
  await import("@/lib/comfy/ltx-package-selection");
const px = (id) => BUDGETS[id].targetPixels;

test("an upscale budget pulls an unpinned shot onto the two-stage lane", () => {
  // The case the fix exists for: UNPINNED, so the raw pin is null while the
  // resolved lane is two-stage. Testing the pin instead of the lane is what made
  // the old arm dead on every stored shot.
  assert.equal(
    ltxPackageForBudget({
      budgetTargetPixels: px("upscaled-2x"),
      resolvedPackageId: resolveLtxPackageId({}),
    }),
    null,
    "an unpinned shot already resolves to two-stage, so nothing needs to move",
  );
  assert.equal(
    ltxPackageForBudget({ budgetTargetPixels: px("upscaled-2x"), resolvedPackageId: SINGLE }),
    TWO_STAGE,
  );
});

test("a native budget moves an UNPINNED shot off two-stage, which is the arm that was dead", () => {
  assert.equal(
    ltxPackageForBudget({
      budgetTargetPixels: px("native"),
      resolvedPackageId: resolveLtxPackageId({}),
    }),
    SINGLE,
    "an unpinned shot resolves to two-stage, which refuses 960x544 -- it must be moved",
  );
  assert.equal(
    ltxPackageForBudget({ budgetTargetPixels: px("native"), resolvedPackageId: SINGLE }),
    null,
    "already on the lane that fits",
  );
});

test("clearing the budget to inherit is not a statement about the lane", () => {
  for (const resolved of [SINGLE, TWO_STAGE])
    assert.equal(ltxPackageForBudget({ budgetTargetPixels: null, resolvedPackageId: resolved }), null);
});

test("a deliberately pinned non-default lane is left alone by a native budget", () => {
  // Ingredients keeps its existing native policy. MSR has a separate pair of
  // geometries, covered below, and a size change must retain that family.
  assert.equal(
    ltxPackageForBudget({ budgetTargetPixels: px("native"), resolvedPackageId: "ltx25-ingredients" }),
    null,
  );
});

test("an unsupported reference-sheet size refuses without changing the selected capability", () => {
  assert.throws(
    () => ltxPackageForBudget({ budgetTargetPixels: px("upscaled-2x"), resolvedPackageId: "ltx25-ingredients" }),
    /Reference sheet.*Native/i,
  );
});

test("MSR size choices preserve the subject-reference family in both directions", () => {
  const single = "ltx25-msr-i2v";
  const two = "ltx25-msr-two-stage";
  for (const current of [single, two]) {
    for (const [budgetId, required] of [["native", single], ["upscaled-2x", two]]) {
      const next = ltxPackageForBudget({ budgetTargetPixels: px(budgetId), resolvedPackageId: current });
      assert.equal(next, current === required ? null : required, `${current} at ${budgetId}`);
      assert.equal(ltxBudgetForPackage(next ?? current), budgetId, "the chosen recipe and size converge");
    }
  }
});

test("MSR inherit remains an explicit absence of a package decision", () => {
  for (const current of ["ltx25-msr-i2v", "ltx25-msr-two-stage"])
    assert.equal(ltxPackageForBudget({ budgetTargetPixels: null, resolvedPackageId: current }), null);
});

test("temporal 2x survives a size selection and refuses an unsupported native downgrade", () => {
  const temporal = "ltx25-i2v-two-stage-temporal";
  assert.equal(ltxPackageForBudget({ budgetTargetPixels: null, resolvedPackageId: temporal }), null);
  assert.equal(ltxPackageForBudget({ budgetTargetPixels: px("upscaled-2x"), resolvedPackageId: temporal }), null);
  assert.throws(
    () => ltxPackageForBudget({ budgetTargetPixels: px("native"), resolvedPackageId: temporal }),
    /Temporal 2x requires Upscaled/,
  );
});

test("the replacement budget is derived from the lane, never the literal native", () => {
  assert.equal(ltxBudgetForPackage(TWO_STAGE), "upscaled-2x", "the largest rung two-stage accepts");
  assert.equal(ltxBudgetForPackage(SINGLE), "native", "the largest rung single-stage accepts");
  // Whatever it returns must be OFFERED and must actually fit, or a picker sends
  // the producer straight back into the state this rule prevents.
  for (const pkg of [SINGLE, TWO_STAGE]) {
    const id = ltxBudgetForPackage(pkg);
    assert.ok(OFFERED.includes(id), `${pkg} -> ${id}, which is not offered`);
    assert.equal(
      ltxPackageForBudget({ budgetTargetPixels: px(id), resolvedPackageId: pkg }),
      null,
      `${pkg} -> ${id} does not fit its own lane`,
    );
  }
});

test("every offered budget has a lane, and every lane a budget: no unreachable pairing", () => {
  // The closed-set form. A rung added above native, or a lane added beside
  // two-stage, must not create a combination a producer can select and the
  // worker refuses.
  for (const budgetId of OFFERED) {
    const required = ltxPackageForBudget({ budgetTargetPixels: px(budgetId), resolvedPackageId: SINGLE });
    const lane = required ?? SINGLE;
    assert.equal(
      ltxPackageForBudget({ budgetTargetPixels: px(budgetId), resolvedPackageId: lane }),
      null,
      `${budgetId} pairs to ${lane}, which it then does not fit -- the pairing does not converge`,
    );
  }
});
