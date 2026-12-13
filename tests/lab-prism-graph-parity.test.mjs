/**
 * A HOUSE PRISM TAKE IS ITS PARENT'S TAKE WITH OBSERVERS ATTACHED
 * (2026-09-27, Visualize v2 #1).
 *
 * The Counterfactual Prism's packages (lib/comfy/ltx25-lab-prism-packages.ts)
 * are their pinned parents with ONE surgery, written by
 * scripts/derive-lab-prism-templates.mjs. If a prism graph drifted anywhere
 * else, the parity gate would compare a tapped take against a twin that is
 * not its twin, and a pass would mean nothing. So each prism is COMPILED at
 * its parent's values and diffed node by node, input by input, against its
 * parent compiled at the same values, and the set of differences must be
 * exactly the surgery:
 *
 *   class:1022, class:1110            CFGGuider -> CockpitObservingGuider, with
 *                                     the same model, positive, negative, cfg
 *   1022.<observer widgets>, 1110.…   label, the five arm links, probe blocks,
 *                                     record_real, real_pass, unprompted
 *   1023.guider, 1111.guider          the samplers take the LatentTap
 *   node:1201,1202                    the two LatentTaps
 *   node:1210..1219                   the five switches and their BOOLs
 *   node:1220,1221                    the empty-text conditioning
 *   node:1230                         the manifest
 *
 * and nothing else; each lane's break-test differs from that lane's prism
 * only by both guiders' real_pass and the NEGATIVE switch; every arm slot reaches exactly
 * its own switch; the committed templates are byte for byte their derivation.
 *
 * Break-tested 2026-09-27: editing a non-surgery literal in the derived i2v
 * template (VAEDecodeTiled#1030 overlap 64 -> 32) and re-pinning its hashes
 * fails the first test naming `1030.overlap` and the derivation test naming
 * the file; wiring stage 2's guider straight to 1110 (skipping the tap) fails
 * the first test naming `1111.guider` and `node:1202`; restored.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const prism = await import("@/lib/comfy/ltx25-lab-prism-packages");
const lab = await import("@/lib/comfy/ltx25-lab-packages");
const derive = await import("../scripts/derive-lab-prism-templates.mjs");

const entryOf = (id) => WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === id);
const revisionOf = (id) => `${id}@sha256:${entryOf(id).expectedRawSha256}`;

const GEOMETRY = { width: 1920, height: 1088, durationSeconds: 5, fps: 24 };
const COMMON = {
  prompt: "a lamp in fog",
  negativePrompt: "",
  referenceImage: "start.png",
  seed: 424242,
  ...GEOMETRY,
  keyframeStrength: 0.7,
  inputCompression: 18,
  referenceLongestSide: 1920,
  outputPrefix: "video/lab/same",
};
const FORK_HOUSE = {
  ...COMMON,
  stage2Strength: 1,
  stage2Ladder: lab.LTX25_LAB_HOUSE_STAGE2_LADDER.sigmas,
  stage2Seed: 42,
  stage2Sampler: "euler_ancestral",
  saveCrf: 23,
  bitDepth: 8,
};
const A2V = { ...COMMON, audioReference: "song.wav", audioStartSeconds: 12.5 };
const ARMS_OFF = Object.fromEntries(prism.LAB_PRISM_ARM_SLOT_IDS.map((id) => [id, 0]));

async function compile(packageId, values) {
  const entry = entryOf(packageId);
  const compiled = await compileWorkflowPackage({
    artifactId: packageId,
    expectedRevisionId: revisionOf(packageId),
    bindings: entry.declaredSlots.map((slot) => {
      assert.ok(Object.hasOwn(values, slot.id), `${packageId}: the test supplies ${slot.id}`);
      return { slotId: slot.id, value: values[slot.id] };
    }),
  });
  return compiled.workflow;
}

/** Every node and input that differs between two API graphs, as `node:<id>`, `class:<id>` or `<id>.<input>`. */
function graphDifferences(left, right) {
  const found = [];
  for (const id of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
    if (!left[id] || !right[id]) { found.push(`node:${id}`); continue; }
    if (left[id].class_type !== right[id].class_type) found.push(`class:${id}`);
    const inputs = new Set([...Object.keys(left[id].inputs ?? {}), ...Object.keys(right[id].inputs ?? {})]);
    for (const key of [...inputs].sort()) {
      if (JSON.stringify(left[id].inputs?.[key]) !== JSON.stringify(right[id].inputs?.[key])) found.push(`${id}.${key}`);
    }
  }
  return found;
}

const OBSERVER_WIDGETS = ["arm_deaf", "arm_mute", "arm_negative", "arm_probe", "arm_unprompted", "label", "probe_blocks", "real_pass", "record_real", "unprompted"];
const SURGERY = [
  "class:1022", "class:1110",
  ...OBSERVER_WIDGETS.map((key) => `1022.${key}`),
  ...OBSERVER_WIDGETS.map((key) => `1110.${key}`),
  "1023.guider", "1111.guider",
  "node:1201", "node:1202",
  ...["1210", "1211", "1212", "1213", "1214", "1215", "1216", "1217", "1218", "1219"].map((id) => `node:${id}`),
  "node:1220", "node:1221", "node:1230",
].sort();

function assertObserverKeepsTheGuidersInputs(parent, observed) {
  for (const id of ["1022", "1110"]) {
    assert.equal(parent[id].class_type, "CFGGuider");
    assert.equal(observed[id].class_type, "CockpitObservingGuider");
    for (const key of ["model", "positive", "negative", "cfg"]) {
      assert.deepEqual(observed[id].inputs[key], parent[id].inputs[key], `${id}.${key} is the production guider's`);
    }
  }
  assert.deepEqual(observed["1023"].inputs.guider, ["1201", 0]);
  assert.deepEqual(observed["1111"].inputs.guider, ["1202", 0]);
  assert.deepEqual(observed["1201"], { class_type: "CockpitLatentTap", inputs: { guider: ["1022", 0], label: "stage1" } });
  assert.deepEqual(observed["1202"], { class_type: "CockpitLatentTap", inputs: { guider: ["1110", 0], label: "stage2" } });
  assert.deepEqual(observed["1230"], { class_type: "CockpitTapManifest", inputs: { samples: ["1111", 0] } });
}

test("the image-to-video prism at its parent's values is the Lab fork plus exactly the observer surgery", async () => {
  const fork = await compile(lab.LTX25_LAB_I2V_PACKAGE_ID, FORK_HOUSE);
  const observed = await compile(prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID, { ...FORK_HOUSE, ...ARMS_OFF });
  assert.deepEqual(graphDifferences(fork, observed).sort(), SURGERY);
  assertObserverKeepsTheGuidersInputs(fork, observed);
  for (const id of ["1022", "1110"]) {
    assert.equal(observed[id].inputs.real_pass, "alone", "the real pass runs alone");
    assert.equal(observed[id].inputs.record_real, true);
  }
  assert.deepEqual(entryOf(prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID).modelManifest, entryOf(lab.LTX25_LAB_I2V_PACKAGE_ID).modelManifest, "the same weights, byte for byte");
});

test("the audio-to-video prism at its parent's values is ltx25-a2v plus exactly the observer surgery", async () => {
  const parent = await compile("ltx25-a2v", A2V);
  const observed = await compile(prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID, { ...A2V, ...ARMS_OFF });
  assert.deepEqual(graphDifferences(parent, observed).sort(), SURGERY);
  assertObserverKeepsTheGuidersInputs(parent, observed);
  assert.equal(observed["1300"].inputs.audio, "song.wav", "the song still reaches LoadAudio");
  assert.equal(observed["1301"].inputs.start_index, 12.5, "and the slice still starts where it was asked to");
  assert.deepEqual(entryOf(prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID).modelManifest, entryOf("ltx25-a2v").modelManifest);
});

test("each lane's break-test is that lane's prism with the real pass batched and the NEGATIVE arm on, and nothing else", async () => {
  const house = Object.fromEntries(prism.LAB_PRISM_ARM_SLOT_IDS.map((id) => [id, id === "prismArmNegative" ? 1 : 0]));
  for (const [observedId, brokenId, values] of [
    [prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID, prism.LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID, FORK_HOUSE],
    [prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID, prism.LTX25_LAB_PRISM_A2V_BREAKTEST_PACKAGE_ID, A2V],
  ]) {
    const observed = await compile(observedId, { ...values, ...ARMS_OFF });
    const broken = await compile(brokenId, { ...values, ...house });
    assert.deepEqual(graphDifferences(observed, broken), ["1022.real_pass", "1110.real_pass", "1213.value"], brokenId);
    assert.equal(broken["1022"].inputs.real_pass, derive.PRISM_REAL_PASS_BREAK_TEST);
    assert.equal(broken["1110"].inputs.real_pass, derive.PRISM_REAL_PASS_BREAK_TEST);
    const template = JSON.parse(readFileSync(path.join("templates", `${brokenId}.json`), "utf8"));
    assert.equal(template["1213"].inputs.value, 1, `${brokenId}: its own House has the NEGATIVE arm on, so it batches without a knob`);
    assert.deepEqual(entryOf(brokenId).modelManifest, entryOf(observedId).modelManifest, `${brokenId} loads its lane's weights`);
  }
});

test("each arm slot reaches exactly its own switch, and its switch reaches that arm on both guiders", async () => {
  const off = await compile(prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID, { ...FORK_HOUSE, ...ARMS_OFF });
  for (const arm of prism.LAB_PRISM_ARMS) {
    const on = await compile(prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID, { ...FORK_HOUSE, ...ARMS_OFF, [arm.slotId]: 1 });
    assert.deepEqual(graphDifferences(off, on), [`${arm.switchNodeId}.value`], arm.slotId);
    const switchEntry = derive.PRISM_ARM_SWITCHES.find((entry) => entry.slotId === arm.slotId);
    assert.ok(switchEntry, `${arm.slotId} is one of the derivation's switches`);
    assert.equal(switchEntry.value, arm.switchNodeId, `${arm.slotId}: the package and the derivation name the same switch node`);
    assert.deepEqual(on[switchEntry.bool], { class_type: "ComfyMathExpression", inputs: { expression: "a", "values.a": [arm.switchNodeId, 0] } });
    for (const guider of ["1022", "1110"]) {
      assert.deepEqual(on[guider].inputs[switchEntry.widget], [switchEntry.bool, 2], `${guider}.${switchEntry.widget} reads the BOOL output`);
    }
  }
  assert.equal(new Set(prism.LAB_PRISM_ARMS.map((arm) => arm.arm)).size, 5);
  assert.deepEqual(prism.LAB_PRISM_ARMS.map((arm) => arm.arm), derive.PRISM_ARM_SWITCHES.map((entry) => entry.arm), "cockpit-taps' own arm order");
});

test("every committed prism template is byte for byte its derivation from its pinned parent", () => {
  for (const template of derive.PRISM_TEMPLATES) {
    const parent = readFileSync(path.join("templates", template.parent), "utf8");
    const committed = readFileSync(path.join("templates", template.file), "utf8");
    assert.equal(committed, derive.derivePrismTemplateText(parent, template), `${template.file} drifted from its derivation`);
  }
  const packaged = prism.LTX25_LAB_PRISM_PACKAGES.map((entry) => entry.relativePath).sort();
  assert.deepEqual(packaged, derive.PRISM_TEMPLATES.map((template) => template.file).sort(), "the catalog pins exactly the derived templates");
});

test("the derivation refuses a parent that is not the shape it was written for", () => {
  const parent = JSON.parse(readFileSync(path.join("templates", "ltx25-lab-i2v-two-stage.json"), "utf8"));
  const guided = structuredClone(parent);
  guided["1022"].inputs.cfg = 3;
  assert.throws(() => derive.derivePrismGraph(guided, { breakTest: false }), /runs cfg 3/);
  const renamed = structuredClone(parent);
  renamed["1110"].class_type = "LTXVDualCFGGuider";
  assert.throws(() => derive.derivePrismGraph(renamed, { breakTest: false }), /1110 is LTXVDualCFGGuider, not a CFGGuider/);
  const crowded = structuredClone(parent);
  crowded["1230"] = { class_type: "PrimitiveInt", inputs: { value: 0 } };
  assert.throws(() => derive.derivePrismGraph(crowded, { breakTest: false }), /already has a node 1230/);
});
