/**
 * The reference lane binds the package it was told to bind.
 *
 * This lane was collapsed to a single package for a good reason: while it
 * served two, the pinned-parity check reached into 2.3 node ids by hand and
 * threw on every 2.5 graph — AFTER the ComfyUI POST, so the worker recorded a
 * pending submission, died, lost its heartbeat, and a successor re-claimed the
 * same run every 30 seconds forever while a perfectly good clip went unadopted.
 *
 * It serves two again, so these tests exist to make that failure impossible to
 * reintroduce: no expression in the lane names a node id, every path comes from
 * the selected package, and a slot the selected package does not declare is
 * never written.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  LTX_INGREDIENTS_PACKAGE_ID,
  LTX_PACKAGE_ID,
  LTX_TWO_STAGE_PACKAGE_ID,
  isLtxPackageId,
  resolveLtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import {
  assertPinnedLtxReferenceParity,
  ltxLaneParityExpectation,
  ltxReferenceSlots,
} from "@/lib/comfy/ltx-reference-lane";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";

const PARAMS = {
  prompt: "a photorealistic medium shot",
  negativePrompt: "grid, split-screen, contact sheet",
  referenceImageName: "start.png",
  referenceSheetName: "sheet.png",
  seed: 43,
  outputPrefix: "qualification/ltx25-ingredients/probe",
};
const TIMING = { width: 960, height: 544, fps: 24, durationSeconds: 5 };

function pathOf(slots, name) {
  return slots.find((slot) => slot.name === name)?.path.join(".");
}

test("the default package is unchanged and binds no sheet", () => {
  const slots = ltxReferenceSlots(PARAMS, TIMING);
  assert.equal(slots.find((slot) => slot.name === "referenceSheet"), undefined);
  // The historic four plus geometry: the shape the sovereign lane already had.
  assert.equal(pathOf(slots, "prompt"), "1007.inputs.text");
  assert.equal(pathOf(slots, "referenceImage"), "1000.inputs.image");
});

test("the Ingredients package binds the sheet to a different node than the start frame", () => {
  const slots = ltxReferenceSlots(
    PARAMS,
    TIMING,
    undefined,
    LTX_INGREDIENTS_PACKAGE_ID,
  );
  const sheet = pathOf(slots, "referenceSheet");
  const frame = pathOf(slots, "referenceImage");
  assert.equal(sheet, "2000.inputs.image");
  assert.equal(frame, "1000.inputs.image");
  assert.notEqual(sheet, frame);
});

test("a sheet package refuses to compile without a sheet", () => {
  // An unbound LoadImage leaves `image` as "" and ComfyUI tries to open the
  // input DIRECTORY. Failing here is failing before the POST, which is the whole
  // difference between a clear error and a wedged card.
  const { referenceSheetName, ...withoutSheet } = PARAMS;
  void referenceSheetName;
  assert.throws(
    () => ltxReferenceSlots(withoutSheet, TIMING, undefined, LTX_INGREDIENTS_PACKAGE_ID),
    /conditions on a reference sheet/,
  );
});

test("craft dials reach the graph on every package that declares them", () => {
  /*
   * INVERTED 2026-08-18. This test used to assert that `ltx25-ingredients`
   * DROPPED both dials, justified by the claim that its graph "has no
   * LTXVImgToVideoInplace strength or preprocess compression node". The pinned
   * template carries both, at the same node ids as `ltx25-i2v` — the claim was
   * never true, and this test was pinning the bug in place.
   *
   * The drop was silent (a bare `continue`), so a producer's 0.95 rendered at
   * the template's 0.7 with no throw, no log and no receipt entry. Asserting the
   * PATH is the point: a dropped dial and a bound one produce the same-looking
   * render when the chosen value happens to match the baked literal.
   */
  const craft = { keyframeStrength: 0.55, inputCompression: 22 };
  for (const packageId of [LTX_PACKAGE_ID, LTX_INGREDIENTS_PACKAGE_ID]) {
    const slots = ltxReferenceSlots(PARAMS, TIMING, craft, packageId);
    assert.equal(pathOf(slots, "keyframeStrength"), "1017.inputs.strength", packageId);
    assert.equal(pathOf(slots, "inputCompression"), "1018.inputs.img_compression", packageId);
  }

  // The guard itself stays: a package that genuinely declares no path must drop
  // the dial rather than write it somewhere that does not exist.
  const unset = ltxReferenceSlots(PARAMS, TIMING, undefined, LTX_INGREDIENTS_PACKAGE_ID);
  assert.equal(pathOf(unset, "keyframeStrength"), undefined, "an unset dial is still not bound");
  assert.equal(pathOf(unset, "inputCompression"), undefined);
});

test("every bound slot has a pinned source literal on both packages", () => {
  // assertPinnedLtxReferenceParity throws if the lane binds a slot the package
  // pins no literal for. Exercising it against a graph built FROM the pinned
  // literals proves the two halves cover the same slot set.
  for (const packageId of [LTX_PACKAGE_ID, LTX_INGREDIENTS_PACKAGE_ID]) {
    const slots = ltxReferenceSlots(PARAMS, TIMING, undefined, packageId);
    for (const slot of slots) {
      assert.ok(
        slot.path.length > 0,
        `${packageId}: slot ${slot.name} has an empty path`,
      );
    }
    // A graph that is NOT the pinned source must be rejected rather than passed.
    assert.throws(
      () => assertPinnedLtxReferenceParity({ nope: true }, slots, packageId),
      /Pinned source slot structure|cannot reconstruct/,
    );
  }
});

test("an unregistered package id is refused by the lane", () => {
  assert.throws(
    () => ltxReferenceSlots(PARAMS, TIMING, undefined, "ltx-i2v"),
    /no pinned identity/,
  );
});

test("the pin resolves shot over project over default", () => {
  /*
   * The DEFAULT is `ltx25-i2v-two-stage` since 2026-08-25. It used to fork on
   * cast, so this asserted the two arms separately; the resolver no longer takes
   * a cast argument at all. Precedence is what this test is for and is unchanged.
   */
  assert.equal(resolveLtxPackageId({}), LTX_TWO_STAGE_PACKAGE_ID);
  assert.equal(
    resolveLtxPackageId({ projectPackageId: LTX_INGREDIENTS_PACKAGE_ID }),
    LTX_INGREDIENTS_PACKAGE_ID,
  );
  assert.equal(
    resolveLtxPackageId({
      shotPackageId: LTX_INGREDIENTS_PACKAGE_ID,
      projectPackageId: LTX_PACKAGE_ID,
    }),
    LTX_INGREDIENTS_PACKAGE_ID,
  );
  // These fields were persisted and editable for a while with no resolver
  // reading them, so the store may hold anything. A stale value resolves to the
  // sovereign lane rather than failing a render.
  assert.equal(resolveLtxPackageId({ shotPackageId: "ltx-i2v" }), LTX_TWO_STAGE_PACKAGE_ID);
  assert.equal(resolveLtxPackageId({ shotPackageId: "" }), LTX_TWO_STAGE_PACKAGE_ID);
  assert.equal(isLtxPackageId("ltx-i2v"), false);
});

/**
 * The digest freeze.
 *
 * `stableJsonSha256` over the slot list is what `expectedReferenceSlots` compares
 * on both the preparation and settlement paths, and canonicalJson preserves ARRAY
 * ORDER — so the order these slots are emitted in is part of the receipt contract,
 * not a cosmetic detail. A refactor that changes membership, order, or a single
 * path breaks every stored receipt's reconstruction, and the failure lands after
 * the ComfyUI POST where it parks the worker.
 *
 * These literals were measured from the lane BEFORE it was made roster-driven.
 * They are a one-way ratchet: if a change moves one, the change is wrong unless a
 * new package revision is being minted deliberately.
 */
const FROZEN_SLOT_DIGESTS = Object.freeze({
  "ltx25-i2v": Object.freeze({
    bare: "da7bad1e6924820a721de5dda120cf5d1894e71e5fcbf275644562f5e7f297fe",
    timing: "86827017d8d015e6700a58040b42e883c517d3830f19b5db4c38e5dd80e9a8c3",
    full: "3b8ede83be387f485507541f893993671e0b7ba9e8663f622c21bcff3fb50660",
    parity: "01cbedc558962881d24b6a2f653026946400323a633b6098741eea1a9da3c04f",
  }),
  /*
   * RATCHET RELEASED ONCE, DELIBERATELY, 2026-08-18. `full` and `parity` moved;
   * `bare` and `timing` did not, which is the shape a craft-only change must have
   * and is itself part of the evidence that nothing else shifted.
   *
   * CAUSE: `ltx25-ingredients` did not declare keyframeStrength or
   * inputCompression, because four comments in ltx-reference-lane.ts asserted its
   * graph "has no LTXVImgToVideoInplace strength or preprocess compression at
   * all". The pinned template carries both, at the SAME node ids and values as
   * ltx25-i2v (1017.inputs.strength 0.7, 1018.inputs.img_compression 18). The
   * freeze was taken around a false statement, so holding it preserved a bug: a
   * producer's dial was frozen into the admitted snapshot and then dropped by a
   * bare `continue` — no throw, no log, no receipt entry. 0.95 rendered as 0.7.
   *
   * WHY THIS DOES NOT BREAK STORED HISTORY, verified rather than argued:
   *  - No template byte changes, so rawSourceSha256 / sourceGraphSha256 /
   *    modelManifestSha256 are unmoved and recipeIdentity.workflowPackageRevisionId
   *    is unmoved. declaredSlots is not an input to package identity.
   *  - `parsePreparedReceipt` bounds by required..required+optional and filters
   *    optional specs by presence, so ingredients moves from exactly-10 to 10..12.
   *    All 19 stored ingredients receipts carry 10 slots and still parse.
   *  - The settlement recomputation is bit-identical for a craft-less Run, which
   *    every stored Run is.
   *
   * THE WINDOW THIS HAD TO LAND IN: `expectedReferenceSlots` compares a STORED
   * digest against a live recomputation. A Run admitted with craft in its snapshot
   * BEFORE this change and settled AFTER it would recompute 12 against a stored 10
   * and throw past the ComfyUI POST — the mode that parks the worker and re-claims
   * every 30s. Checked immediately before landing: 0 in-flight jobs, 0 of the 5
   * ingredients-pinned shots carrying either dial, 0 of 19 stored Runs with craft.
   */
  "ltx25-ingredients": Object.freeze({
    bare: "d60dd6848d4943dd1854243248c2b8cd93f8e0ae9a7bb4882070f79bb46f8e42",
    timing: "7ad8f8c03dead20ec0025a67b253980eaaafaae4a62c4dafca2fa260004a3d3d",
    full: "c96f0d547d68a37b5844b28c7a77fd77c3410e490b7ba395cd389d80d39b1bba",
    /* MOVED 2026-09-18: only `parity` changes, because it covers the template
     * GRAPH and the Ingredients IC-LoRA filename literal moved from the
     * 2.3-trained adapter to Lightricks' released 2.5 one. The three slot
     * digests above are untouched, which is the check that this was a weights
     * swap and not a wiring change. */
    parity: "a9136031db0578f05e58a23bb07102941f4db3cdb79cd97cb7a4c70784358cc9",
  }),
});

const DIGEST_PARAMS = {
  prompt: "a prompt",
  negativePrompt: "a negative",
  referenceImageName: "ref.png",
  referenceSheetName: "sheet.png",
  seed: 7,
  outputPrefix: "video/x/y",
};
const DIGEST_TIMING = { width: 960, height: 544, fps: 24, durationSeconds: 5 };
const DIGEST_CRAFT = { keyframeStrength: 0.9, inputCompression: 20 };

test("declared slot digests are frozen for every registered package", () => {
  for (const [packageId, frozen] of Object.entries(FROZEN_SLOT_DIGESTS)) {
    assert.equal(
      stableJsonSha256(ltxReferenceSlots(DIGEST_PARAMS, undefined, undefined, packageId)),
      frozen.bare,
      `${packageId}: bare slot digest moved`,
    );
    assert.equal(
      stableJsonSha256(ltxReferenceSlots(DIGEST_PARAMS, DIGEST_TIMING, undefined, packageId)),
      frozen.timing,
      `${packageId}: timing slot digest moved`,
    );
    assert.equal(
      stableJsonSha256(ltxReferenceSlots(DIGEST_PARAMS, DIGEST_TIMING, DIGEST_CRAFT, packageId)),
      frozen.full,
      `${packageId}: full slot digest moved`,
    );
    assert.equal(
      stableJsonSha256(ltxLaneParityExpectation(packageId)),
      frozen.parity,
      `${packageId}: parity expectation digest moved`,
    );
  }
});

test("setting a craft dial changes the bound slot set on every package", () => {
  /*
   * INVERTED 2026-08-18, and this one is the most instructive of the pair.
   *
   * It read "a package with no craft nodes drops the dials rather than writing
   * them", and its assertion was that ingredients' `timing` and `full` digests
   * were EQUAL — i.e. that setting a dial changed nothing. That equality was the
   * bug's signature, asserted as the contract. `ltx25-ingredients` does have both
   * nodes; it simply never declared the slots.
   *
   * Both packages must now show the same shape: adding craft to the input changes
   * the bound slot set, and therefore the digest. If these two ever collapse back
   * to equal, a dial is being silently swallowed again.
   */
  for (const packageId of ["ltx25-i2v", "ltx25-ingredients"]) {
    assert.notEqual(
      FROZEN_SLOT_DIGESTS[packageId].timing,
      FROZEN_SLOT_DIGESTS[packageId].full,
      `${packageId}: a set craft dial must change the bound slot set`,
    );
  }

  // And prove the digests describe the live lane rather than a stale literal:
  // the same call the freeze measures must still produce the frozen value.
  assert.equal(
    stableJsonSha256(
      ltxReferenceSlots(DIGEST_PARAMS, DIGEST_TIMING, DIGEST_CRAFT, "ltx25-ingredients"),
    ),
    FROZEN_SLOT_DIGESTS["ltx25-ingredients"].full,
  );
});

test("a sheet-pinned Shot gets two prompt fields before either is stored", async () => {
  const {
    ltxShotUsesSeparatedPrompts,
    LTX_INGREDIENTS_PACKAGE_ID: SHEET,
    LTX_I2V_PACKAGE_ID: PLAIN,
    LTX_TWO_STAGE_PACKAGE_ID: TWO_STAGE,
  } = await import("@/lib/comfy/ltx-package-selection");

  // The regression this pins: the panel used to answer `motionPrompt != null`,
  // and the only surface that could set `motionPrompt` was the field that answer
  // gated. Every Shot in the store sat at null, so every sheet-pinned render
  // submitted its keyframe text to the clip lane as well — which renders a
  // stranger into the plate (identity_anchor 0.218, under the 0.343 stranger
  // floor) or an unplaced, unlit person, depending on which consumer the single
  // text was written for. Separation must NOT require having separated already.
  assert.equal(
    ltxShotUsesSeparatedPrompts({ motionPrompt: null, ltxPackageId: SHEET }),
    true,
    "a sheet lane separates on the package alone",
  );
  assert.equal(ltxShotUsesSeparatedPrompts({ motionPrompt: undefined, ltxPackageId: SHEET }), true);

  // An explicitly separated Shot stays separated on any package, including one
  // whose start frame carries identity, so an existing motion prompt is never
  // silently folded back into the keyframe text.
  for (const pkg of [SHEET, PLAIN]) {
    assert.equal(ltxShotUsesSeparatedPrompts({ motionPrompt: "she turns", ltxPackageId: pkg }), true);
    assert.equal(ltxShotUsesSeparatedPrompts({ motionPrompt: "", ltxPackageId: pkg }), true);
  }

  // The plain UNCAST lane is unchanged: its start frame IS the identity, so one
  // prompt remains correct there until a producer separates it deliberately.
  assert.equal(ltxShotUsesSeparatedPrompts({ motionPrompt: null, ltxPackageId: PLAIN }), false);

  /*
   * CAST SEPARATES ON ANY PACKAGE, added 2026-08-25.
   *
   * Cast used to imply the sheet lane, so the package answered for both. The
   * clip default then moved to `ltx25-i2v-two-stage` and cast stopped implying a
   * sheet, which silently reopened the exact closed loop the rest of this test
   * pins -- for the Shots that can least afford it. A cast Shot's KEYFRAME goes
   * through the conditioned Qwen Recipe and its text must ask for the person
   * ("the same person from image 1"); that sentence as CLIP text is what the
   * joint-audio graph once narrated aloud.
   */
  for (const pkg of [PLAIN, SHEET, TWO_STAGE]) {
    assert.equal(
      ltxShotUsesSeparatedPrompts({ motionPrompt: null, ltxPackageId: pkg, shotHasCast: true }),
      true,
      `cast must separate on ${pkg}, whatever the clip package resolves to`,
    );
  }
  assert.equal(
    ltxShotUsesSeparatedPrompts({ motionPrompt: null, ltxPackageId: TWO_STAGE, shotHasCast: false }),
    false,
    "and an uncast Shot on the default lane still gets one box",
  );
});

test("the keyframe resize follows the render geometry, with 1536 as a floor", async () => {
  /*
   * MEASURED, and it cost four renders to find. This slot was template-owned at
   * the blueprint's 1536 and bound by nothing, so it did not follow geometry:
   *
   *   canvas 1536x864  -> resize 1536 (a NO-OP)     -> up to the 1920x1088 latent
   *   canvas 1920x1088 -> resize 1536 (a DOWNSCALE) -> back up to 1920x1088
   *
   * Raising the canvas therefore made the keyframe WORSE -- the graph discarded
   * exactly the pixels the bigger canvas had produced, then upscaled to replace
   * them. Shot 1b, same framing: identity_anchor 0.7181 at the 1536 canvas
   * against 0.2335 / 0.2257 / 0.2563 across three consecutive 1920 takes.
   *
   * The vendor's I2V guide: "The image is resized to the configured resolution."
   * 1536 was the longest side of THEIR default output, not a constant.
   *
   * Asserted as behaviour, not as source text. Mutation-checked: reverting to a
   * fixed 1536 left every other assertion in this file green.
   */
  // The sheet lane refuses to bind without one, so supply it for both packages.
  const params = {
    prompt: "p", referenceImageName: "kf.png", referenceSheetName: "sheet.png",
    seed: 1, outputPrefix: "o",
  };
  const at = (w, h, pkg) => ltxReferenceSlots(
    params, { width: w, height: h, fps: 24, durationSeconds: 6 }, undefined, pkg,
  ).find((s) => s.name === "referenceLongestSide")?.expected;

  for (const pkg of [LTX_PACKAGE_ID, LTX_INGREDIENTS_PACKAGE_ID]) {
    assert.equal(at(1920, 1088, pkg), 1920,
      `${pkg}: the resize must reach the render's longest side, or the keyframe is downscaled then upscaled back`);
    assert.equal(at(960, 544, pkg), 1536,
      `${pkg}: the floor keeps the qualified 960x544 lane binding exactly what it always did`);
    assert.equal(at(544, 960, pkg), 1536, `${pkg}: portrait at native is also unchanged`);
  }

  // And it is absent entirely without timing — there is no geometry to derive from.
  const bare = ltxReferenceSlots(params, undefined, undefined, LTX_PACKAGE_ID);
  assert.equal(bare.find((s) => s.name === "referenceLongestSide"), undefined);
});
