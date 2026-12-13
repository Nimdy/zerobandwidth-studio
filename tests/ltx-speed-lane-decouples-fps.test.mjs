/**
 * THE SPEED LANE'S WHOLE VALUE IS THAT ONE FPS BECAME TWO.
 *
 * Everything this repo has measured says the model obeys a CATEGORY and ignores
 * an AMOUNT: a camera move's direction lands and its magnitude does not (§8r,
 * §8v), a multishot's order lands and its timing does not (§8bi). §8at broke the
 * camera case by handing the quantity over as a PICTURE instead of as words.
 * Slow Motion Control is the same trick with a NUMBER — Lightricks trained a
 * speed value in, so the amount is conditioning rather than prose.
 *
 * It only works if the two frame rates are separated. The card is blunt about
 * it: "with a generic loader that ignores the speed value you get a plain LoRA
 * and none of the intended motion control."
 *
 *   model motion rate   fps / speed   -> LTXVConditioning ONLY
 *   playback rate       fps           -> CreateVideo, the audio latent, and the
 *                                        frame-count expression
 *
 * If a later edit collapses those back onto one node the graph still renders,
 * still hashes, still passes every other test — and silently becomes the plain
 * two-stage lane carrying a LoRA that does nothing. That is what this file is
 * here to prevent, so it asserts the WIRING and not the prose.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const graph = JSON.parse(readFileSync(new URL("../templates/ltx25-i2v-speed.json", import.meta.url), "utf8"));
const { LTX25_I2V_SPEED_DECLARED_SLOTS, LTX25_I2V_SPEED_MODEL_DEPENDENCIES } =
  await import("@/lib/comfy/ltx25-i2v-speed-package");

/** The one float a producer turns. */
const SPEED = "2202";
/** fps / speed. */
const MOTION_RATE = "2203";
/** The real frame rate: playback, audio and the frame count all stay here. */
const PLAYBACK_FPS = "1011";

const consumersOf = (nodeId) => {
  const out = [];
  for (const [id, node] of Object.entries(graph)) {
    for (const [input, value] of Object.entries(node.inputs ?? {})) {
      if (Array.isArray(value) && value[0] === nodeId) out.push(`${id}.${input}`);
    }
  }
  return out.sort();
};

test("the model's motion rate is fps divided by speed, and nothing else computes it", () => {
  const expr = graph[MOTION_RATE];
  assert.equal(expr.class_type, "ComfyMathExpression");
  assert.equal(expr.inputs.expression, "a / b");
  assert.deepEqual(expr.inputs["values.a"], [PLAYBACK_FPS, 0], "a must be the real fps");
  assert.deepEqual(expr.inputs["values.b"], [SPEED, 0], "b must be the speed knob");
});

test("ONLY the conditioning sees the motion rate", () => {
  /*
   * The asymmetry IS the feature. If CreateVideo ever took the motion rate the
   * clip would play back at 120fps instead of rendering slow motion at 24.
   */
  assert.deepEqual(consumersOf(MOTION_RATE), ["1006.frame_rate"]);
  assert.equal(graph["1006"].class_type, "LTXVConditioning");
});

test("playback, audio and the frame count stay on the REAL fps", () => {
  const onPlayback = consumersOf(PLAYBACK_FPS);
  /*
   * Four, not three. The motion-rate expression takes the real fps as its
   * NUMERATOR — that is the whole `fps / speed` relationship — so 2203 reading
   * 1011 is correct and required. The first version of this test listed only
   * three and failed against a correct graph.
   */
  assert.deepEqual(onPlayback, ["1013.values.a", "1021.a", "1029.fps", "2203.values.a"].sort());
  assert.equal(graph["1029"].class_type, "CreateVideo", "1029.fps is the playback rate");
  assert.equal(graph["1013"].class_type, "ComfyMathExpression", "1013 derives the frame count");
  assert.ok(
    !onPlayback.includes("1006.frame_rate"),
    "conditioning must NOT be on the real fps, or the speed knob does nothing",
  );
});

test("the speed knob reaches the graph and is a producer control", () => {
  const slot = LTX25_I2V_SPEED_DECLARED_SLOTS.find((s) => s.id === "speed");
  assert.ok(slot, "the lane must declare a speed slot");
  assert.deepEqual([...slot.path], [SPEED, "inputs", "value"]);
  assert.equal(slot.valueKind, "number");
  assert.equal(graph[SPEED].class_type, "PrimitiveFloat");
});

test("the LoRA patches BOTH samplers, because stage 2 re-noises the whole clip", () => {
  /*
   * Cinemagraph patches one guider because it HAS one. This graph has two, and
   * stage 2 re-noises from sigma 0.85 across every frame, so a LoRA on stage 1
   * alone would have its motion re-sampled away.
   */
  const guiders = Object.entries(graph)
    .filter(([, n]) => n.class_type === "CFGGuider")
    .map(([id]) => id)
    .sort();
  assert.deepEqual(guiders, ["1022", "1110"]);
  for (const id of guiders) {
    assert.deepEqual(graph[id].inputs.model, ["2201", 0], `guider ${id} must run the LoRA'd model`);
  }
  assert.equal(graph["2201"].class_type, "LoraLoaderModelOnly");
  assert.equal(graph["2201"].inputs.lora_name, "ltx-2.5-22b-lora-slow-motion-control-1.0.safetensors");
  assert.deepEqual(graph["2201"].inputs.model, ["1002", 0], "the LoRA wraps the base transformer");
});

test("the LoRA is a declared model dependency, so a missing weight fails loudly", () => {
  const lora = LTX25_I2V_SPEED_MODEL_DEPENDENCIES.find((a) => a.role === "lora");
  assert.ok(lora, "the speed LoRA must be declared");
  assert.equal(lora.locator, "loras/ltx-2.5-22b-lora-slow-motion-control-1.0.safetensors");
  assert.equal(lora.byteLength, 654_474_448);
  assert.equal(lora.sha256, "59d2b02bec69cdaf7d06ae297b9408c6a210919de0020938fa455e8df49cfad3");
  assert.deepEqual(lora.uses.map((u) => u.nodeId), ["2201"]);
});

test("the lane is otherwise the two-stage graph, so nothing else silently forked", () => {
  /*
   * The value of a fork is knowing exactly what it changed. Four nodes were
   * added (the LoRA, the speed float, the divide, and nothing else) and one
   * link moved. If this drifts, the diff below says so before a render does.
   */
  const twoStage = JSON.parse(readFileSync(new URL("../templates/ltx25-i2v-two-stage.json", import.meta.url), "utf8"));
  const added = Object.keys(graph).filter((id) => !(id in twoStage)).sort();
  assert.deepEqual(added, ["2201", "2202", "2203"]);
  assert.equal(Object.keys(graph).length, Object.keys(twoStage).length + 3);

  const rewired = Object.keys(twoStage).filter(
    (id) => JSON.stringify(twoStage[id]) !== JSON.stringify(graph[id]),
  ).sort();
  assert.deepEqual(rewired, ["1006", "1022", "1110"], "only the conditioning rate and the two guiders change");
});

/*
 * THE KNOB HAS TO REACH THE GRAPH, AND ONLY THIS GRAPH.
 *
 * `speed` was a Declared Slot from the day the lane shipped and was ABSENT from
 * the lane's slotPaths map until 2026-09-22, so `laneSlotPath` returned null and
 * every render used the template's own 0.2 no matter what a producer asked for.
 * A declared slot with no lane path is the quietest kind of dead control: it
 * appears in the manifest, it appears in the panel, and it moves nothing.
 *
 * The second half matters as much. The craft GROUP is shared by every package,
 * and `ltxLaneParityExpectation` derives its `optional` list from that group
 * filtered by each package's own declared paths. That is what makes adding a
 * craft slot safe: the receipt ceiling rises by exactly the one slot a
 * submission can now carry, for the one package that declares it. If a later
 * edit gave another package a `speed` path, its ceiling would move and its
 * receipts would start failing parity after the GPU had already run.
 */
test("the speed knob binds the SHOT's value and no other package gains a slot", async () => {
  const { ltxReferenceSlots, ltxLaneParityExpectation } =
    await import("@/lib/comfy/ltx-reference-lane");
  const { LTX_PACKAGE_IDS } = await import("@/lib/comfy/ltx-package-selection");

  const params = {
    prompt: "p", negativePrompt: "", referenceImageName: "k.png",
    seed: 1, outputPrefix: "o",
  };
  const timing = { width: 1920, height: 1088, fps: 24, durationSeconds: 5 };

  const bound = ltxReferenceSlots(params, timing, { speed: 0.5 }, "ltx25-i2v-speed");
  const speed = bound.find((s) => s.name === "speed");
  assert.ok(speed, "the speed lane must bind a speed slot when the shot sets one");
  assert.equal(speed.expected, 0.5, "it must bind the SHOT's value, not the template's 0.2");
  assert.deepEqual([...speed.path], ["2202", "inputs", "value"]);

  // Unset leaves the template's own literal alone rather than binding a default.
  const unset = ltxReferenceSlots(params, timing, {}, "ltx25-i2v-speed");
  assert.equal(unset.find((s) => s.name === "speed"), undefined,
    "an unset speed must bind nothing, leaving the package literal in place");

  // Every other package declares no speed path, so the slot is dropped for them.
  // Asked through the parity expectation rather than by compiling each lane:
  // the sheet and MSR packages demand inputs this fixture has no business
  // inventing, and the question here is which packages DECLARE a speed path.
  /* The speed lane's CRF-12 master-encode revision IS the speed lane: it keeps the knob. */
  const { ltxPackageLane } = await import("@/lib/comfy/ltx-package-selection");
  assert.deepEqual([...ltxReferenceSlots(params, timing, { speed: 0.5 }, "ltx25-i2v-speed-crf12").find((s) => s.name === "speed").path], ["2202", "inputs", "value"]);
  for (const packageId of LTX_PACKAGE_IDS) {
    if (ltxPackageLane(packageId) === "ltx25-i2v-speed") continue;
    const exp = ltxLaneParityExpectation(packageId);
    assert.equal(exp.optional.find((s) => s.name === "speed"), undefined,
      `${packageId} must not gain a speed slot`);
  }

  // The ceiling moved for exactly one package, and by exactly one.
  const speedExp = ltxLaneParityExpectation("ltx25-i2v-speed");
  assert.equal(speedExp.optional.length, 3, "speed joins the two craft dials");
  assert.equal(speedExp.required.length + speedExp.optional.length, 13);
  const twoStage = ltxLaneParityExpectation("ltx25-i2v-two-stage");
  assert.equal(twoStage.required.length + twoStage.optional.length, 12,
    "the parent lane's ceiling must not move");
});

/*
 * THE BRIDGE'S END FRAME MUST REACH THE GRAPH, AND REFUSE WHEN IT CANNOT.
 *
 * Put here beside the speed lane's wiring tests because it is the same class of
 * defect and this session produced FOUR of them: a slot declared, shown in a
 * panel, and bound by nothing. `endImage` had a slot PATH and no LANE_SLOTS
 * entry for several commits, which would have submitted LoadImage#1200 with an
 * empty filename — and ComfyUI answers an empty filename by trying to open the
 * input DIRECTORY.
 *
 * So `endImage` sits in its own lane group gated on `bindsEndImage`, exactly as
 * the sheet and MSR slots are gated on theirs. A craft-group slot would have
 * been wrong: craft slots are DROPPED silently when unset, and an unset end
 * frame must refuse.
 */
test("the bridge binds its end frame, and no other lane gains one", async () => {
  const { ltxReferenceSlots, ltxLaneParityExpectation } =
    await import("@/lib/comfy/ltx-reference-lane");
  const { LTX_PACKAGE_IDS } = await import("@/lib/comfy/ltx-package-selection");

  const params = {
    prompt: "p", negativePrompt: "", referenceImageName: "start.png",
    endImageName: "end.png", seed: 1, outputPrefix: "o",
  };
  const timing = { width: 1920, height: 1088, fps: 24, durationSeconds: 5 };

  const bound = ltxReferenceSlots(params, timing, {}, "ltx25-i2v-bridge");
  const end = bound.find((s) => s.name === "endImage");
  assert.ok(end, "the bridge must bind an end frame");
  assert.equal(end.expected, "end.png");
  assert.deepEqual([...end.path], ["1200", "inputs", "image"]);

  /* The opening frame moves path on this lane: the KJ node takes two images. */
  const strength = ltxReferenceSlots(params, timing, { keyframeStrength: 0.8 }, "ltx25-i2v-bridge")
    .find((s) => s.name === "keyframeStrength");
  assert.deepEqual([...strength.path], ["1017", "inputs", "num_images.strength_1"]);

  /*
   * A MISSING END FRAME REFUSES. This is the half that matters: submitting the
   * template's empty LoadImage would fail on the card after the GPU was claimed.
   */
  assert.throws(
    () => ltxReferenceSlots(
      { prompt: "p", negativePrompt: "", referenceImageName: "start.png", seed: 1, outputPrefix: "o" },
      timing, {}, "ltx25-i2v-bridge",
    ),
    /endImage|end frame|requires slot/i,
    "a bridge with no end frame must refuse at bind time, not submit an empty LoadImage",
  );

  /* Every other lane declares no end-frame path, so the slot is dropped. The
   * bridge's CRF-12 master-encode revision IS the bridge lane, and must bind it. */
  const { ltxPackageLane } = await import("@/lib/comfy/ltx-package-selection");
  assert.ok(ltxLaneParityExpectation("ltx25-i2v-bridge-crf12").required.some((s) => s.name === "endImage"));
  for (const packageId of LTX_PACKAGE_IDS) {
    if (ltxPackageLane(packageId) === "ltx25-i2v-bridge") continue;
    const exp = ltxLaneParityExpectation(packageId);
    assert.equal(exp.required.find((s) => s.name === "endImage"), undefined,
      `${packageId} must not gain an end-frame slot`);
  }
  /* And it is REQUIRED on the bridge, not optional — that is the refusal above. */
  const bridgeExp = ltxLaneParityExpectation("ltx25-i2v-bridge");
  assert.ok(bridgeExp.required.some((s) => s.name === "endImage"),
    "endImage belongs in the required list, or a missing one would be dropped silently");
});
