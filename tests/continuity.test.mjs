import { test } from "node:test";
import assert from "node:assert/strict";
import { journeyPredecessor, journeySuccessor, shouldUseJourneyHandoff } from "@/lib/continuity/plan";

const ref = (name) => ({ filename: name, subfolder: "video", type: "output" });

function shot(id, index, sceneNumber, { clip = null, keyframe = null } = {}) {
  return { id, index, sceneNumber, clip, keyframe, label: id };
}

function project(shots) {
  return { shots, continuity: "off" };
}

// ── journeyPredecessor ────────────────────────────────────────────────────────

test("predecessor is the previous shot in the same scene with a clip", () => {
  const a = shot("a", 0, 1, { clip: ref("a.mp4") });
  const b = shot("b", 1, 1);
  const p = project([a, b]);
  assert.equal(journeyPredecessor(p, b)?.id, "a");
});

test("scene boundaries reset the chain (no cross-scene handoff)", () => {
  const a = shot("a", 0, 1, { clip: ref("a.mp4") });
  const b = shot("b", 1, 2);
  assert.equal(journeyPredecessor(project([a, b]), b), null);
});

test("first shot of the timeline has no predecessor", () => {
  const a = shot("a", 0, 1, { clip: ref("a.mp4") });
  assert.equal(journeyPredecessor(project([a]), a), null);
});

test("a predecessor without a rendered clip yields null (fall back to keyframe)", () => {
  const a = shot("a", 0, 1);
  const b = shot("b", 1, 1);
  assert.equal(journeyPredecessor(project([a, b]), b), null);
});

test("predecessor follows timeline order (index), not array order", () => {
  const b = shot("b", 1, 1);
  const a = shot("a", 0, 1, { clip: ref("a.mp4") });
  assert.equal(journeyPredecessor(project([b, a]), b)?.id, "a");
});

test("per-shot boundary mode can request a last-frame handoff without global journey", () => {
  const a = shot("a", 0, 1, { clip: ref("a.mp4") });
  const b = { ...shot("b", 1, 1), boundaryMode: "continue-from-last-frame" };
  assert.equal(shouldUseJourneyHandoff(project([a, b]), b), true);
});

test("hard and match cuts block handoff even when global journey is enabled", () => {
  const a = shot("a", 0, 1, { clip: ref("a.mp4") });
  const hard = { ...shot("b", 1, 1), boundaryMode: "hard-cut" };
  const match = { ...shot("c", 2, 1), boundaryMode: "match-cut" };
  assert.equal(shouldUseJourneyHandoff({ ...project([a, hard]), continuity: "journey" }, hard), false);
  assert.equal(shouldUseJourneyHandoff({ ...project([a, match]), continuity: "journey" }, match), false);
});

/*
 * The `joinPairs`, `classifyJoin`, `sceneAnchor`, `shouldReground` and
 * `injectColorMatch` suites were retired
 * on 2026-08-21 with the adaptive re-ground and the in-graph colour splice.
 *
 * They asserted real behaviour against numbers that were real - for WAN. The
 * blur ratio split a WAN 2.2 TI2V-5B population across an eight-hop last-frame
 * chain, and the colour method answered saturation creeping 15.3 -> 18.1 over
 * those eight hops. LTX 2.5 renders to its horizon in one take, so there is no
 * chain, no per-hop accumulation, and no measurement of a 2.5 last frame's
 * healthy blur band on this rig.
 *
 * A passing test over a threshold calibrated on a deleted engine is the most
 * expensive kind of green: it reads as evidence.
 *
 * Join QA went the same way on the same day, for a related reason and one of its
 * own. Its SSIM bands (0.8 / 0.55) and MAD band (0.1) came from the same WAN
 * 8-hop lab. And `joinPairs` was intent-blind: it selected on scene equality and
 * both clips existing, never once consulting `shotBoundaryMode` 26 lines above
 * it, so a producer's deliberate hard cut scored identically to a failed
 * continuation. On LTX 2.5 most boundaries are editorial, where adjacent frames
 * are SUPPOSED to differ.
 */

test("joinQa survives as a stored-value reader and refuses every new write", async () => {
  /*
   * Join QA was deleted on 2026-08-21, but `Shot.joinQa` and its snapshot parser
   * deliberately stayed. A producer's receipt written while join QA existed
   * still carries its verdict, and readers outlive writers on this project.
   *
   * This asserts the contract that replaced it, positively:
   *   the snapshot parser still accepts a full stored record, so no stored
   *     receipt re-hashes and no snapshot version bump was needed
   *   the patch surface accepts null and refuses anything else, so a shot reset
   *     can still clear a legacy value but nothing can mint a new one
   *   ShotPatch keeps "joinQa" for exactly that clearing path
   */
  const { validateShotPatch } = await import("@/lib/projects/validate");
  assert.equal(validateShotPatch({ joinQa: null }), null, "clearing a legacy value is allowed");

  const minted = validateShotPatch({
    joinQa: { pair: "a|b", ssim: 0.9, msad: 0.01, verdict: "continuous", at: "2026-08-21T00:00:00.000Z" },
  });
  assert.match(String(minted), /removed|only be cleared/i, "a new join verdict must be refused");
});

test("a shot that opens from the previous clip's final frame can reach Animate", async () => {
  /*
   * The closed loop, found on 2026-08-21 while validating the handoff end to
   * end: the lane was reachable through the API and UNREACHABLE through the UI.
   *
   * `shot-card.tsx` split its button row on `!shot.keyframe`, putting the
   * Animate control in the has-a-keyframe arm. A continuation shot legitimately
   * has no keyframe - the handoff supplies its start frame and WINS over a
   * keyframe when both exist - so the producer saw only "Generate planning
   * keyframe" and had to pay for a render they did not need, purely to unlock a
   * button.
   *
   * That is the same shape the file's own comment already describes for a cast
   * Shot: "no keyframe, therefore no Animate button, therefore no pin, therefore
   * no eligible Recipe, therefore no keyframe - a closed loop". This was its
   * second instance.
   *
   * Asserting the PLANNERS the component now asks, not the JSX: both are pure
   * and shared with `prepareJourneyReference`, so the button and the server
   * answer the same question.
   */
  const clip = ref("prev.mp4");
  const a = { id: "a", index: 1, sceneNumber: 1, clip };
  const b = { id: "b", index: 2, sceneNumber: 1, boundaryMode: "continue-from-last-frame" };

  const opens = (proj, shot) =>
    shouldUseJourneyHandoff(proj, shot) && journeyPredecessor(proj, shot) !== null;

  assert.equal(opens(project([a, b]), b), true, "predecessor has a clip: Animate must be offered");

  // And it must NOT be offered when the handoff cannot resolve - those shots
  // genuinely need a keyframe first, and offering Animate would 409 at admission.
  const noClip = { id: "a", index: 1, sceneNumber: 1 };
  assert.equal(opens(project([noClip, b]), b), false, "predecessor has no clip yet");

  const otherScene = { ...a, sceneNumber: 2 };
  assert.equal(opens(project([otherScene, b]), b), false, "a scene boundary resets the chain");

  const hardCut = { ...b, boundaryMode: "hard-cut" };
  assert.equal(opens(project([a, hardCut]), hardCut), false, "a hard cut opens on its own keyframe");
});

test("the referenceImage slot is satisfied by a handoff, not only by a keyframe", async () => {
  /*
   * The third instance of one blind spot, all found in a single validation run:
   * the UI layer not knowing the handoff exists.
   *
   *   1. `prepareJourneyReference` was never inspectable  -> startFrameAuthority
   *   2. the Animate button was gated on `!shot.keyframe`  -> closed loop
   *   3. the declared-slot check bound `referenceImage` to `ready:
   *      input.keyframe !== null`, so a continuation shot reported an unfilled
   *      slot and the producer got "Complete every declared LTX slot before
   *      starting the Run" for a slot the LANE fills at admission.
   *
   * The precedent was already in the file: `reference-sheet` is a system source
   * documented as "composed by the lane when the render is admitted, not a value
   * any client holds". The handoff frame is the same shape, so it gets the same
   * treatment rather than a special case.
   */
  const { projectLtxShotConfiguration } = await import("@/lib/projects/ltx-shot-configuration");
  const { readLtxShotWorkflowPackages } = await import("@/lib/projects/ltx-shot-package-server");
  // The real package, read from the real template bytes on disk - so this test
  // fails if the declared-slot set ever stops carrying a referenceImage slot.
  const pkg = (await readLtxShotWorkflowPackages())["ltx25-i2v"];
  assert.ok(pkg, "the sovereign clip package must be readable");
  const base = {
    projectSlug: "p", shotLabel: "s", prompt: "a still glass of water on a table", seed: 1,
    ltx25: {
      renderWidth: 960, renderHeight: 544, canvasWidth: 1536, canvasHeight: 864,
      fps: 24, durationSeconds: 6, negativePrompt: "", keyframeStrength: 0.7,
      inputCompression: 0, referenceLongestSide: 1536,
    },
  };
  const slotOf = (cfg) => cfg.slots.find((s) => s.id === "referenceImage");

  const handoff = projectLtxShotConfiguration(pkg, { ...base, keyframe: null, opensFromPreviousClip: true });
  assert.equal(handoff.state, "ready");
  assert.equal(slotOf(handoff).binding.source, "previous-clip-final-frame");
  assert.equal(slotOf(handoff).binding.ready, true, "a handoff satisfies the start-frame slot");
  assert.equal(handoff.readyToQueue, true, "so the Run can start with no keyframe");

  // Without a handoff it still needs a keyframe: the fix must not make every
  // keyframeless shot look renderable.
  const neither = projectLtxShotConfiguration(pkg, { ...base, keyframe: null });
  assert.equal(slotOf(neither).binding.ready, false);
  assert.equal(neither.readyToQueue, false);

  // And a real keyframe still binds as the current keyframe, not the handoff.
  const kf = projectLtxShotConfiguration(pkg, {
    ...base, keyframe: { filename: "k.png", subfolder: "keyframe", type: "output" },
  });
  assert.equal(slotOf(kf).binding.source, "current-keyframe");
  assert.equal(slotOf(kf).binding.ready, true);
});

test("the two-stage lane refuses geometry it would silently render at another size", async () => {
  /*
   * Verified 2026-08-21, on a lane with ZERO runs in the ledger.
   *
   * `ltx25-i2v-two-stage` renders stage 1 at half size and upscales x2, so both
   * axes must be multiples of 64. Its own declared-slot descriptions say so.
   * Nothing enforced it, and `ltxClipDims` rounds onto /32 - so the default 16:9
   * canvas resolves to 960x544, and 544 is 17x32, an ODD multiple.
   *
   * Stage 1 then asks for 272 rows and ComfyUI allocates `height // 32`, FLOOR
   * division (comfy_extras/nodes_lt.py:82): 272 // 32 = 8 latent rows = 256 px,
   * x2 = 512. The file would be 960x512 while the declared bindings, the receipt
   * and the telemetry row all said 960x544.
   *
   * Graph parity could never have caught it: the submitted and executed graphs
   * really are identical. The wrong number is one the GRAPH derives.
   */
  const { ltxTwoStageGeometryRefusal, ltxClipDims } = await import("@/lib/comfy/clip-dims");
  const budget = await import("@/lib/projects/ltx-render-budget");
  const { LTX_RENDER_BUDGETS } = budget;

  // The exact geometry the default 16:9 canvas produces today.
  const native = ltxClipDims(1536, 864, LTX_RENDER_BUDGETS.native.targetPixels);
  assert.deepEqual(native, { width: 960, height: 544 }, "the single-stage geometry is unchanged");

  const refusal = ltxTwoStageGeometryRefusal(native.width, native.height);
  assert.ok(refusal, "960x544 must be refused on the two-stage lane");
  assert.match(refusal, /multiples of 64/);
  assert.match(refusal, /512/, "the message names the size it would really have produced");

  // A /64 geometry is fine, and 16:9 has an exact one.
  assert.equal(ltxTwoStageGeometryRefusal(1024, 576), null, "1024x576 is exactly 16:9 and /64");
  assert.equal(ltxTwoStageGeometryRefusal(960, 512), null);
  assert.equal(ltxTwoStageGeometryRefusal(704, 704), null);

  /*
   * The suggestion must keep the producer's SHAPE. Rounding each axis
   * independently gives 960x512 (1.875) and 960x576 (1.667) for a 16:9 shot -
   * both renderable, both a different frame than was asked for. A suggestion
   * that silently changes the aspect is the same unhelpfulness as the message
   * this replaced.
   */
  for (const [w, h, canvasW, canvasH, expected] of [
    [960, 544, 1536, 864, "1024x576"],
    [544, 960, 864, 1536, "576x1024"],
    [736, 736, 1024, 1024, "704x704"],
  ]) {
    const message = ltxTwoStageGeometryRefusal(w, h, { width: canvasW, height: canvasH });
    assert.match(message, new RegExp(`Nearest renderable size: ${expected}`), `${w}x${h}`);
    const [sw, sh] = expected.split("x").map(Number);
    assert.equal(sw % 64, 0, `${expected} width must be /64`);
    assert.equal(sh % 64, 0, `${expected} height must be /64`);
    assert.ok(
      Math.abs(sw / sh - canvasW / canvasH) / (canvasW / canvasH) < 0.005,
      `${expected} must keep the ${canvasW}x${canvasH} shape`,
    );
  }

  // And the single-stage lane is untouched by any of this.
  assert.equal(ltxClipDims(864, 1536, LTX_RENDER_BUDGETS.native.targetPixels).height, 960);
});

test("a package a producer can select is a package that can render", async () => {
  /*
   * `ltx25-i2v-two-stage` was de-offered on 2026-08-23. It cannot render ANY
   * canvas this app provides: it samples stage 1 at half size and upscales x2, so
   * both axes must be /64 - its own declared slots say so - while `ltxClipDims`
   * rounds onto /32 and yields 960x544, 544x960 and 736x736.
   *
   * This asserts the PROPERTY rather than the membership, so it also catches a
   * future package added with an unrenderable geometry: everything offered must
   * survive the geometry rule at every aspect the app ships.
   *
   * It stays in LTX_PACKAGE_IDS deliberately - a stored pin must still parse and
   * historical Runs must still re-read - so this also pins the split itself.
   */
  const sel = await import("@/lib/comfy/ltx-package-selection");
  const { ltxClipDims, ltxTwoStageGeometryRefusal } = await import("@/lib/comfy/clip-dims");
  const budget = await import("@/lib/projects/ltx-render-budget");
  const { LTX_RENDER_BUDGETS } = budget;
  const { ASPECTS } = await import("@/lib/projects/presets");

  assert.ok(
    sel.LTX_PACKAGE_IDS.includes(sel.LTX_TWO_STAGE_PACKAGE_ID),
    "the id must stay parseable for stored pins and historical receipts",
  );
  /*
   * INVERTED 2026-08-24. This asserted two-stage must NOT be offered, which was
   * right while no offered budget produced a geometry it could render.
   *
   * `upscaled-2x` (1920x1088) now does: /64 on both axes, the same 1.7647 aspect
   * a 16:9 canvas already renders, and stage 1 lands on 960x544 -- the geometry
   * qualified at n=7. So the property under test changes rather than relaxes.
   *
   * THE STRONGER PROPERTY. "Renders at every aspect" was never quite the promise
   * that mattered, and two-stage cannot satisfy it literally: a 1:1 canvas at the
   * new budget gives 1440x1440, which is not /64. What a producer actually needs
   * is that no offered combination silently writes a geometry other than the one
   * every surface reports -- the defect that existed before
   * `ltxTwoStageGeometryRefusal` was written, when the lane would emit 960x512
   * while the panel said 960x544.
   *
   * So: every offered package, at every offered budget, at every aspect, must
   * either render OR refuse with a message naming a way out. Silence is the
   * failure. That covers the single-stage lanes exactly as before and admits
   * two-stage only where it is honest about what it cannot do.
   */
  for (const packageId of sel.LTX_OFFERED_PACKAGE_IDS) {
    for (const budgetId of budget.LTX_OFFERED_RENDER_BUDGET_IDS) {
      const target = LTX_RENDER_BUDGETS[budgetId].targetPixels;
      for (const aspect of Object.values(ASPECTS)) {
        const d = ltxClipDims(aspect.width, aspect.height, target);
        const refusal = packageId === sel.LTX_TWO_STAGE_PACKAGE_ID
          ? ltxTwoStageGeometryRefusal(d.width, d.height, { width: aspect.width, height: aspect.height })
          : null;
        if (refusal === null) continue;
        assert.ok(
          refusal.length > 40,
          `${packageId} at ${budgetId}/${aspect.width}x${aspect.height} must name a way out, not just decline`,
        );
      }
    }
  }

  /*
   * WIRED, not merely defined. Added 2026-08-25 after the guard below was found
   * to be called by nothing: written, unit-tested, documented as protection, and
   * never reachable from a render. A Shot with the budget and no package pin was
   * admitted at 1920x1088 on the single-stage sheet lane and had to be
   * interrupted by hand.
   */
  const { readFile } = await import("node:fs/promises");
  const stageServer = (await readFile("lib/projects/render-stage-server.ts", "utf8"))
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  /*
   * Asserts the call AND the throw together, because they are separable and the
   * separation is silent. Mutation-checked: replacing the throw with
   * `void budgetRefusal;` left an assertion that only matched the CALL green,
   * which is the same shape as the original defect -- a guard that exists and
   * does nothing.
   *
   * Comments are stripped first: this file documents the refusal in prose, and a
   * source scanner that reads its own explanation as evidence is a defect this
   * repo has hit five times.
   *
   * A source check, and stated as one. The admission path needs a live project
   * store, a durable snapshot and a claimed Run to enter, so exercising it here
   * would assert more about the fixture than the guard. What this pins is that
   * the guard is REACHED and that its result is fatal.
   */
  assert.match(
    stageServer,
    /const budgetRefusal = ltxSingleStageBudgetRefusal\([\s\S]{0,200}?if \(budgetRefusal\) throw new RenderStageError\(budgetRefusal, 409\);/,
    "admission must call the refusal AND throw on it -- computing it and dropping "
      + "the result is the defect this guard was written for",
  );

  // The upscale budget must never be selectable on a lane with no upscale stage:
  // there it is the SAMPLED size, 4x the validated pixels, and this codebase has
  // no in-render VRAM abort.
  for (const packageId of sel.LTX_OFFERED_PACKAGE_IDS) {
    const refusal = budget.ltxSingleStageBudgetRefusal(
      LTX_RENDER_BUDGETS["upscaled-2x"].targetPixels,
      packageId,
    );
    /*
     * Asked as a PROPERTY, not against one id. The guard compared against
     * `ltx25-i2v-two-stage` literally and so refused the two-stage MSR lane at
     * the very budget it was forked to accept -- right guard, wrong question.
     * Any lane that upsamples is safe here whatever it is called.
     */
    if (sel.ltxPackageIsTwoStage(packageId)) {
      assert.equal(refusal, null, "a two-stage lane is what this budget is FOR");
    } else {
      assert.ok(refusal && refusal.length > 40, `${packageId} must refuse the upscale budget`);
    }
  }

  /*
   * At NATIVE, every SINGLE-STAGE lane must render every aspect, and two-stage
   * must still refuse — which is why it needed its own budget rather than a
   * relaxation of this one.
   *
   * Kept as a separate, explicit pass rather than folded into the loop above.
   * That loop proves "renders or refuses honestly"; this one proves the split is
   * where it should be, so a future change that made two-stage silently pass at
   * native — or a single-stage lane start refusing — is caught by name.
   */
  const px = LTX_RENDER_BUDGETS.native.targetPixels;
  for (const aspect of Object.values(ASPECTS)) {
    const dims = ltxClipDims(aspect.width, aspect.height, px);
    /*
     * A single-stage lane's renderability IS the /32 grid — it has no second
     * stage to impose /64. Asserted directly, because the version of this loop
     * that stood here passed `null` for every non-two-stage package and then
     * asserted `null === null`: vacuous for two of the three lanes it named.
     */
    for (const id of sel.LTX_OFFERED_PACKAGE_IDS) {
      if (id === sel.LTX_TWO_STAGE_PACKAGE_ID) continue;
      assert.ok(
        dims.width % 32 === 0 && dims.height % 32 === 0 && dims.width >= 32 && dims.height >= 32,
        `${id} cannot render ${aspect.width}x${aspect.height} at native: ${dims.width}x${dims.height} is off the /32 latent grid`,
      );
    }
    assert.ok(
      ltxTwoStageGeometryRefusal(dims.width, dims.height, aspect),
      `two-stage must still refuse native at ${dims.width}x${dims.height}; the `
        + "upscaled-2x budget is what makes it renderable, not a change to this one",
    );
  }

  /*
   * And the new budget delivers what it was added for, at the aspects that
   * matter. 1:1 is deliberately absent: it rounds to 1440x1440, which is not
   * /64, and the refusal above is what a producer gets there.
   */
  /*
   * The budget must be OFFERED, not merely defined. Caught by mutation: deleting
   * it from LTX_OFFERED_RENDER_BUDGET_IDS left every other assertion here green
   * while making two-stage unselectable again — the exact state this whole change
   * exists to leave behind, reachable by a one-line edit nothing objected to.
   */
  assert.ok(
    budget.LTX_OFFERED_RENDER_BUDGET_IDS.includes("upscaled-2x"),
    "upscaled-2x must be selectable, or the two-stage lane it exists for cannot be reached",
  );
  const up = LTX_RENDER_BUDGETS["upscaled-2x"].targetPixels;
  for (const aspect of [{ width: 1536, height: 864 }, { width: 864, height: 1536 }]) {
    const dims = ltxClipDims(aspect.width, aspect.height, up);
    assert.equal(
      ltxTwoStageGeometryRefusal(dims.width, dims.height, aspect),
      null,
      `two-stage must render ${dims.width}x${dims.height} at the upscale budget`,
    );
    // Stage 1 must be the geometry already qualified, not a smaller one.
    assert.equal(dims.width / 2 * (dims.height / 2), 960 * 544,
      "stage 1 must land on the validated 960x544 latent area");
  }
});

// ── journeySuccessor ──────────────────────────────────────────────────────────
//
// The end-frame source the bridge lane (#172) was missing. §8at measured
// first-and-last-frame conditioning hitting both endpoints inside 6% and then
// recorded the blocker: "the product has nowhere to GET an end frame yet".

test("successor is the next shot in the same scene, and needs only a KEYFRAME", () => {
  /*
   * ASYMMETRIC WITH THE PREDECESSOR, DELIBERATELY. A predecessor must have a
   * finished CLIP to hand over its last frame. A successor needs only a
   * keyframe — that is the picture the bridge aims at, and it exists long
   * before that shot renders. Requiring a clip would force shots to be
   * rendered backwards.
   */
  const a = shot("a", 0, 1);
  const b = shot("b", 1, 1, { keyframe: ref("b.png") });
  assert.equal(journeySuccessor(project([a, b]), a)?.id, "b");

  const noKeyframe = shot("c", 1, 1);
  assert.equal(journeySuccessor(project([a, noKeyframe]), a), null,
    "a successor with no keyframe is no end frame");
});

test("a scene boundary is a hard cut, so nothing bridges across it", () => {
  /*
   * Bridging across a scene boundary would dissolve the very break the
   * boundary exists to make. Same rule the predecessor applies, same reason.
   */
  const a = shot("a", 0, 1);
  const b = shot("b", 1, 2, { keyframe: ref("b.png") });
  assert.equal(journeySuccessor(project([a, b]), a), null);
});

test("the last shot of the timeline has no successor", () => {
  const a = shot("a", 0, 1, { keyframe: ref("a.png") });
  assert.equal(journeySuccessor(project([a]), a), null);
});

test("predecessor and successor are mirrors across the same pair", () => {
  const a = shot("a", 0, 1, { clip: ref("a.mp4"), keyframe: ref("a.png") });
  const b = shot("b", 1, 1, { keyframe: ref("b.png") });
  const p = project([a, b]);
  assert.equal(journeySuccessor(p, a)?.id, "b");
  assert.equal(journeyPredecessor(p, b)?.id, "a");
  assert.equal(journeySuccessor(p, b), null);
  assert.equal(journeyPredecessor(p, a), null);
});
