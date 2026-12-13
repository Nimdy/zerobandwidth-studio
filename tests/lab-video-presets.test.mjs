/**
 * HOUSE IS WHAT A SHOT WOULD RENDER HERE, AND MAX IS HOUSE PLUS PROMOTED RUNGS.
 *
 * `labVideoRoute` turns the page's lane / precision / preset into one engine
 * of the Lab's mode registry. House must name the package production's own
 * resolver picks for a shot on this machine (`ltxPackageForHost`), with the
 * Spark's encode switch off AND on: while the switch is on, a lane with a
 * Phase 1 CRF-12 revision renders that revision in production, so House must
 * too. Checked against the real offer the server builds for the DGX Spark, so
 * every route names an engine that exists and has a graph for its pictures.
 *
 * Break-tested 2026-09-26: dropping the switch branch for House (always the
 * CRF-23 lane) fails the "crf12" half of the first test; putting the
 * unpromoted CRF-12 rung back in LAB_MAX_RUNGS fails the Max test; restored.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const { ltxPackageForHost } = await import("@/lib/comfy/ltx-package-selection");
const { LTX25_MASTER_ENCODE_CRF } = await import("@/lib/comfy/ltx25-master-encode-packages");
const presets = await import("@/lib/lab/lab-video-presets");

const OFFERS = labModeOffers("dgx-spark");
const offerOf = (mode) => OFFERS.find((offer) => offer.mode === mode);

function packageFor(choice) {
  const route = presets.labVideoRoute(choice);
  assert.ok(!("refusal" in route), `${JSON.stringify(choice)}: ${route.refusal}`);
  const engine = offerOf(choice.mode).engines.find((entry) => entry.id === route.engineId);
  assert.ok(engine, `${route.engineId} is an engine the ${choice.mode} offer carries`);
  assert.ok(engine.offeredHere, `${route.engineId} runs on the Spark`);
  const target = engine.packages[route.inputCount];
  assert.ok(target, `${route.engineId} has a graph for ${route.inputCount} picture(s)`);
  return { route, packageId: target.packageId, target };
}

const PRODUCTION_LANES = [
  { lane: "two-stage", precision: "int8", inputCount: 1, production: "ltx25-i2v-two-stage" },
  { lane: "two-stage", precision: "int8", inputCount: 2, production: "ltx25-i2v-bridge" },
  { lane: "two-stage", precision: "bf16", inputCount: 1, production: "ltx25-i2v-two-stage-bf16" },
  { lane: "native", precision: "int8", inputCount: 1, production: "ltx25-i2v" },
  { lane: "temporal", precision: "int8", inputCount: 1, production: "ltx25-i2v-two-stage-temporal" },
  { lane: "cinemagraph", precision: "int8", inputCount: 1, production: "ltx25-i2v-cinemagraph" },
  { lane: "speed", precision: "int8", inputCount: 1, production: "ltx25-i2v-speed" },
];

test("House runs the package production's resolver picks for a shot on the Spark, with the encode switch off and on", () => {
  for (const masterEncode of ["codec-default", "crf12"]) {
    for (const entry of PRODUCTION_LANES) {
      const { packageId, route } = packageFor({ mode: "i2v", lane: entry.lane, precision: entry.precision, preset: "house", inputCount: entry.inputCount, masterEncode });
      assert.equal(packageId, ltxPackageForHost(entry.production, "dgx-spark", masterEncode), `${entry.lane}/${entry.precision}/${entry.inputCount} with ${masterEncode}`);
      assert.deepEqual(route.presetValues, {}, "House sets nothing over the package's own literals");
    }
  }
});

test("Max carries no rung the owner has not promoted, so it is House route for route; Custom opens the fork's levers", () => {
  /*
   * A rung enters Max only when it wins on both seeds of a ladder by the
   * owner's eye. None has: CRF 12 is the owner's quality ladder's R1a rung,
   * unrun, and must not be applied as Max's answer before it runs.
   */
  assert.deepEqual(presets.LAB_MAX_RUNGS, [], "no unpromoted rung is a Max rung");
  for (const masterEncode of ["codec-default", "crf12"]) {
    for (const entry of PRODUCTION_LANES) {
      const choice = { mode: "i2v", lane: entry.lane, precision: entry.precision, inputCount: entry.inputCount, masterEncode };
      const max = packageFor({ ...choice, preset: "max" });
      const house = packageFor({ ...choice, preset: "house" });
      assert.equal(max.packageId, house.packageId, `${entry.lane}/${entry.precision}/${entry.inputCount} with ${masterEncode}: Max runs House's package`);
      assert.deepEqual(max.route.presetValues, house.route.presetValues, "and House's values");
      assert.equal(max.route.editable, house.route.editable);
    }
    for (const precision of ["int8", "bf16"]) {
      const choice = { mode: "t2v", lane: "two-stage", precision, inputCount: 0, masterEncode };
      assert.deepEqual(packageFor({ ...choice, preset: "max" }).route.presetValues, packageFor({ ...choice, preset: "house" }).route.presetValues);
    }
  }
  assert.match(presets.labVideoRoute({ mode: "i2v", lane: "two-stage", precision: "int8", preset: "max", inputCount: 1 }).note, /No rung has been promoted yet, so Max is House/);
  /* Once the owner promotes a rung, Max is the Lab fork at House plus that rung (and only on a lane the fork has). */
  const promoted = [{ slotId: "saveCrf", value: LTX25_MASTER_ENCODE_CRF, evidence: "a two-seed ladder and the owner's stored verdict" }];
  for (const precision of ["int8", "bf16"]) {
    const route = presets.labVideoRoute({ mode: "i2v", lane: "two-stage", precision, preset: "max", inputCount: 1 }, promoted);
    assert.equal(route.engineId, precision === "int8" ? "ltx-lab" : "ltx-lab-bf16");
    assert.deepEqual(route.presetValues, { saveCrf: LTX25_MASTER_ENCODE_CRF });
    const custom = packageFor({ mode: "i2v", lane: "two-stage", precision, preset: "custom", inputCount: 1 });
    assert.equal(custom.packageId, precision === "int8" ? "ltx25-lab-i2v-two-stage" : "ltx25-lab-i2v-two-stage-bf16");
    assert.equal(custom.route.editable, true);
    assert.ok(custom.target.slots.some((slot) => slot.id === "stage2Ladder"), "Custom offers the fork's levers");
  }
  assert.equal(presets.labVideoRoute({ mode: "i2v", lane: "two-stage", precision: "int8", preset: "max", inputCount: 2 }, promoted).engineId, "ltx-two-stage", "no fork graph for first-and-last: no rung can be set on it");
  /* Custom first-and-last edits the bridge's own slots. */
  assert.equal(packageFor({ mode: "i2v", lane: "two-stage", precision: "int8", preset: "custom", inputCount: 2 }).packageId, "ltx25-i2v-bridge");
  assert.match(presets.labVideoRoute({ mode: "i2v", lane: "two-stage", precision: "bf16", preset: "house", inputCount: 2 }).refusal, /no BF16 first-and-last graph/);
  assert.match(presets.labVideoRoute({ mode: "i2v", lane: "native", precision: "bf16", preset: "house", inputCount: 1 }).refusal, /Only the two-stage lane has a BF16 package/);
  assert.match(presets.labVideoRoute({ mode: "i2v", lane: "temporal", precision: "int8", preset: "house", inputCount: 2 }).refusal, /First-and-last runs on the two-stage lane only/);
});

test("text to video: House is production's values on the fork, at CRF 12 while the switch is on", () => {
  const off = packageFor({ mode: "t2v", lane: "two-stage", precision: "int8", preset: "house", inputCount: 0 });
  assert.equal(off.packageId, "ltx25-lab-t2v-two-stage");
  assert.deepEqual(off.route.presetValues, {});
  const on = packageFor({ mode: "t2v", lane: "two-stage", precision: "bf16", preset: "house", inputCount: 0, masterEncode: "crf12" });
  assert.equal(on.packageId, "ltx25-lab-t2v-two-stage-bf16");
  assert.deepEqual(on.route.presetValues, { saveCrf: LTX25_MASTER_ENCODE_CRF });
  assert.match(presets.labVideoRoute({ mode: "t2v", lane: "two-stage", precision: "int8", preset: "house", inputCount: 1 }).refusal, /takes no picture/);
});

/*
 * THE DEV (GUIDED) LANE (2026-09-26). House is still the distilled production
 * lane, exactly as the two-stage lane's House routes it (the control a dev
 * take is judged against); the vendor presets run the dev packages; Max and
 * BF16 do not exist there. Break-tested 2026-09-26: routing the dev lane's
 * House to `ltx-lab-dev` fails "the dev lane's House"; restored.
 */
test("the dev lane's House is the two-stage lane's House route, exactly, with the note that it is the distilled control", () => {
  for (const masterEncode of ["codec-default", "crf12"]) {
    for (const [mode, inputCount] of [["i2v", 1], ["t2v", 0]]) {
      const choice = { mode, precision: "int8", preset: "house", inputCount, masterEncode };
      const dev = packageFor({ ...choice, lane: "dev" });
      const twoStage = packageFor({ ...choice, lane: "two-stage" });
      assert.equal(dev.packageId, twoStage.packageId, `${mode} ${masterEncode}: the same package`);
      assert.deepEqual(
        { engineId: dev.route.engineId, inputCount: dev.route.inputCount, editable: dev.route.editable, presetValues: dev.route.presetValues },
        { engineId: twoStage.route.engineId, inputCount: twoStage.route.inputCount, editable: twoStage.route.editable, presetValues: twoStage.route.presetValues },
        `${mode} ${masterEncode}: the same route`,
      );
      assert.ok(dev.route.note.startsWith(presets.LAB_DEV_HOUSE_NOTE), "and it says it is the distilled control");
      assert.doesNotMatch(dev.packageId, /dev/, "House never runs a dev package");
    }
  }
  assert.equal(packageFor({ mode: "i2v", lane: "dev", precision: "int8", preset: "house", inputCount: 1 }).packageId, "ltx25-i2v-two-stage");
  assert.equal(packageFor({ mode: "i2v", lane: "dev", precision: "int8", preset: "house", inputCount: 1, masterEncode: "crf12" }).packageId, "ltx25-i2v-two-stage-crf12");
});

test("the dev lane's vendor presets run the dev packages at the vendor values, Custom opens them, and Max, BF16 and an end picture are refused by name", () => {
  for (const [mode, inputCount, packageId] of [["i2v", 1, "ltx25-lab-dev-i2v-two-stage"], ["t2v", 0, "ltx25-lab-dev-t2v-two-stage"]]) {
    const choice = { mode, lane: "dev", precision: "int8", inputCount };
    const comfy = packageFor({ ...choice, preset: "dev-comfy" });
    assert.equal(comfy.packageId, packageId);
    assert.deepEqual(comfy.route.presetValues, {}, "Vendor Comfy is the template's own literals");
    assert.equal(comfy.route.editable, false);
    assert.equal(comfy.target.slots.find((slot) => slot.id === "stage1Steps").house, 20);
    assert.equal(comfy.target.slots.find((slot) => slot.id === "stage1VideoCfg").house, 3);
    assert.equal(comfy.target.slots.find((slot) => slot.id === "stage2LoraStrength").house, 0.5);
    assert.equal(comfy.target.slots.find((slot) => slot.id === "stage1StgScale").house, 0);
    const python = packageFor({ ...choice, preset: "dev-python" });
    assert.equal(python.packageId, packageId);
    assert.deepEqual(python.route.presetValues, { stage1Steps: 30, stage1VideoCfg: 3, stage1AudioCfg: 3 });
    const custom = packageFor({ ...choice, preset: "custom" });
    assert.equal(custom.packageId, packageId);
    assert.equal(custom.route.editable, true);
    /* With the encode switch on, both vendor presets save as House does. */
    assert.deepEqual(packageFor({ ...choice, preset: "dev-comfy", masterEncode: "crf12" }).route.presetValues, { saveCrf: LTX25_MASTER_ENCODE_CRF });
    assert.deepEqual(packageFor({ ...choice, preset: "dev-python", masterEncode: "crf12" }).route.presetValues, { saveCrf: LTX25_MASTER_ENCODE_CRF, stage1Steps: 30, stage1VideoCfg: 3, stage1AudioCfg: 3 });
    assert.match(presets.labVideoRoute({ ...choice, preset: "max" }).refusal, /Max belongs to the distilled two-stage lane/);
    assert.match(presets.labVideoRoute({ ...choice, precision: "bf16", preset: "dev-comfy" }).refusal, /installed as INT8 only/);
  }
  assert.match(presets.labVideoRoute({ mode: "i2v", lane: "dev", precision: "int8", preset: "dev-comfy", inputCount: 2 }).refusal, /no first-and-last graph/);
  assert.match(presets.labVideoRoute({ mode: "t2v", lane: "dev", precision: "int8", preset: "dev-comfy", inputCount: 1 }).refusal, /takes no picture/);
  assert.match(presets.labVideoRoute({ mode: "i2v", lane: "two-stage", precision: "int8", preset: "dev-comfy", inputCount: 1 }).refusal, /belong to the dev \(guided\) lane/);
  /* The lanes say which presets and modes they have. */
  const lane = (id) => presets.LAB_VIDEO_LANES.find((entry) => entry.id === id);
  assert.deepEqual(lane("dev").presetIds, ["house", "dev-comfy", "dev-python", "custom"]);
  assert.deepEqual(lane("two-stage").presetIds, ["house", "max", "custom"]);
  assert.equal(lane("dev").bf16, false);
  assert.equal(lane("dev").maxInputs, 1);
  assert.deepEqual(presets.LAB_VIDEO_LANES.filter((entry) => entry.t2v).map((entry) => entry.id), ["two-stage", "observed", "dev", "attention"]);
  assert.match(presets.LAB_VIDEO_PRESETS.find((entry) => entry.id === "dev-python").blurb, /does NOT carry .*audio CFG 7, STG 1\.0 on block 28, rescale 0\.7, modality guidance 3/);
});

test("the size follows the picture's shape on the lane's grid and within its budget", () => {
  const twoStage = presets.labVideoSizeBudget(64);
  assert.deepEqual(presets.labVideoSizeForPicture({ width: 1920, height: 1080 }, twoStage), { width: 1920, height: 1088 });
  assert.deepEqual(presets.labVideoSizeForPicture({ width: 1080, height: 1920 }, twoStage), { width: 1088, height: 1920 });
  assert.deepEqual(presets.labVideoSizeForPicture({ width: 1024, height: 1024 }, twoStage), { width: 1408, height: 1408 });
  assert.deepEqual(presets.labVideoSizeForPicture({ width: 4000, height: 3000 }, twoStage), { width: 1536, height: 1152 });
  const native = presets.labVideoSizeBudget(32);
  assert.deepEqual(presets.labVideoSizeForPicture({ width: 1920, height: 1080 }, native), { width: 960, height: 544 }, "a native lane matches inside its qualified budget");
  assert.ok(presets.labVideoShapeMismatch({ width: 1024, height: 1024 }, { width: 1920, height: 1088 }) > 0.4);
  assert.ok(presets.labVideoShapeMismatch({ width: 1920, height: 1080 }, { width: 1920, height: 1088 }) < 0.01);
});


test("attention research routes only explicit INT8 text-to-video adapter choices, without changing production defaults", () => {
  const choice = { mode: "t2v", lane: "attention", precision: "int8", preset: "custom", inputCount: 0, adapter: true };
  const actual = packageFor(choice);
  /* 2026-11-11: the Spark runs ComfyUI v0.45.0, so the lane routes to v4's v0.45.0 runtime revision. */
  assert.equal(actual.packageId, "ltx25-lab-prism-attention-t2v-adapter-v4-comfy-v045");
  assert.equal(actual.route.editable, true);
  assert.deepEqual(actual.route.presetValues, {});
  assert.deepEqual(actual.target.slots.filter((slot) => slot.rule.group === "selection").map((slot) => slot.id), [
    "attentionSpans", "attentionStage1Block", "attentionStage1Callback", "attentionStage1Rows",
    "attentionStage2Block", "attentionStage2Callback", "attentionStage2Rows",
  ]);
  assert.match(presets.labVideoRoute({ ...choice, mode: "i2v", inputCount: 1 }).refusal, /text to video with no picture/);
  assert.match(presets.labVideoRoute({ ...choice, inputCount: 1 }).refusal, /no picture/);
  assert.match(presets.labVideoRoute({ ...choice, adapter: false }).refusal, /registered adapter/);
  assert.match(presets.labVideoRoute({ ...choice, precision: "bf16" }).refusal, /requires INT8/);
  assert.equal(packageFor({ ...choice, lane: "two-stage", preset: "house" }).packageId, "ltx25-lab-t2v-two-stage-adapter");
});

/*
 * AN ADAPTER ON THE DEV LANE (2026-11-13). An adapter trained on the dev
 * transformer is judged on it, so the dev lane's text to video has an adapter
 * graph: every dev preset reaches the dev adapter fork, and House stays the
 * dev lane's control, the distilled lane, here its adapter fork. Dev image to
 * video has no adapter graph and is refused by name, never run without it.
 */
test("an adapter on the dev lane routes text to video to the dev adapter fork, House to the distilled adapter fork", () => {
  const choice = { mode: "t2v", lane: "dev", precision: "int8", inputCount: 0, adapter: true };
  for (const preset of ["dev-comfy", "dev-python", "custom"]) {
    const actual = packageFor({ ...choice, preset });
    assert.equal(actual.packageId, "ltx25-lab-dev-t2v-two-stage-adapter", preset);
    assert.deepEqual(actual.target.slots.filter((slot) => slot.rule.group === "subject").map((slot) => slot.id), ["adapter", "adapterStrength"], preset);
  }
  assert.deepEqual(packageFor({ ...choice, preset: "dev-python" }).route.presetValues, packageFor({ ...choice, adapter: false, preset: "dev-python" }).route.presetValues, "the same vendor values as the dev lane without an adapter");
  const house = packageFor({ ...choice, preset: "house" });
  assert.equal(house.packageId, "ltx25-lab-t2v-two-stage-adapter");
  assert.match(house.route.note, /House is the production distilled lane/);
  assert.match(presets.labVideoRoute({ ...choice, preset: "max" }).refusal, /Max belongs to the distilled two-stage lane/);
  assert.match(presets.labVideoRoute({ ...choice, precision: "bf16", preset: "dev-comfy" }).refusal, /installed as INT8 only/);
  assert.match(presets.labVideoRoute({ ...choice, mode: "i2v", inputCount: 1, preset: "dev-comfy" }).refusal, /adapter graph is text to video only/);
  assert.match(presets.labVideoRoute({ ...choice, lane: "two-stage", preset: "dev-comfy" }).refusal, /belong to the dev \(guided\) lane/);
});
