/**
 * THE LAB FORK STAYS PRODUCTION'S GRAPH EXCEPT WHERE IT SAYS (lab plan step 6).
 *
 * The R&D Lab's LTX family (lib/comfy/ltx25-lab-packages.ts) forks
 * `ltx25-i2v-two-stage` once so its quality levers become Declared Slots. If
 * the fork drifted anywhere else, House would stop being the control and
 * every ladder rung would be measured against the wrong graph. So each fork is
 * COMPILED at its House values and diffed node by node, input by input,
 * against its production parent compiled at the same values, and the set of
 * differences must be exactly the enumerated one:
 *
 *   1001.codec / codec.encoding / codec.encoding.crf   the re-encode form of the save
 *   1111.sampler + node 1113                           stage 2's own sampler node
 *   1001.filename_prefix                               each Run's own prefix
 *
 * and at the Max values (CRF 12) the fork is the Phase 1 revision
 * `ltx25-i2v-two-stage-crf12` bar the prefix and the sampler node. Every lever
 * reaches exactly its own path, and the text-to-video fork differs from the
 * image fork only by the vendor's switch.
 *
 * Break-tested 2026-09-26: editing a non-slot literal in the INT8 fork
 * (VAEDecodeTiled#1030 overlap 64 -> 32) and re-pinning its hashes so it still
 * compiles fails the House, Max and text-to-video cases, each naming
 * `1030.overlap`; restored.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { readWorkflowCatalogSource } = await import("@/lib/comfy/workflow-catalog");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const lab = await import("@/lib/comfy/ltx25-lab-packages");
const { labPackageHouseValues } = await import("@/lib/lab/lab-package-bindings");

const entryOf = (id) => WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === id);
const revisionOf = (id) => `${id}@sha256:${entryOf(id).expectedRawSha256}`;

const GEOMETRY = { width: 1920, height: 1088, durationSeconds: 5, fps: 24 };
const PRODUCTION = {
  prompt: "a lamp in fog",
  negativePrompt: "",
  referenceImage: "start.png",
  seed: 424242,
  ...GEOMETRY,
  keyframeStrength: 0.7,
  inputCompression: 18,
  referenceLongestSide: 1920,
};
const HOUSE_LEVERS = {
  stage2Strength: 1,
  stage2Ladder: lab.LTX25_LAB_HOUSE_STAGE2_LADDER.sigmas,
  stage2Seed: 42,
  stage2Sampler: "euler_ancestral",
  saveCrf: 23,
  bitDepth: 8,
};

async function compile(packageId, values, outputPrefix) {
  const entry = entryOf(packageId);
  const all = { ...values, outputPrefix };
  const compiled = await compileWorkflowPackage({
    artifactId: packageId,
    expectedRevisionId: revisionOf(packageId),
    bindings: entry.declaredSlots.map((slot) => {
      assert.ok(Object.hasOwn(all, slot.id), `${packageId}: the test supplies ${slot.id}`);
      return { slotId: slot.id, value: all[slot.id] };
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

const SAVE_FORM = ["1001.codec", "1001.codec.encoding", "1001.codec.encoding.crf"];
const SAMPLER_NODE = ["1111.sampler", "node:1113"];

for (const [fork, parent] of [
  [lab.LTX25_LAB_I2V_PACKAGE_ID, "ltx25-i2v-two-stage"],
  [lab.LTX25_LAB_I2V_BF16_PACKAGE_ID, "ltx25-i2v-two-stage-bf16"],
]) {
  test(`${fork} at House values is ${parent} except the save form, stage 2's own sampler node and the prefix`, async () => {
    const production = await compile(parent, PRODUCTION, "video/production");
    const house = await compile(fork, { ...PRODUCTION, ...HOUSE_LEVERS }, "video/lab/house");
    assert.deepEqual(
      graphDifferences(production, house),
      [...SAVE_FORM, "1001.filename_prefix", ...SAMPLER_NODE].sort(),
    );
    /* The added node carries production's sampler, and feeds stage 2 alone. */
    assert.deepEqual(house["1113"], { class_type: "KSamplerSelect", inputs: { sampler_name: production["1024"].inputs.sampler_name } });
    assert.deepEqual(house["1111"].inputs.sampler, ["1113", 0]);
    assert.deepEqual(house["1023"].inputs.sampler, ["1024", 0], "stage 1 keeps production's sampler node");
    /* The fork's weights ARE its parent's: one manifest, byte for byte. */
    assert.deepEqual(entryOf(fork).modelManifest, entryOf(parent).modelManifest);
  });
}

test("the Lab fork at Max values is the Phase 1 CRF-12 revision bar the prefix and stage 2's sampler node", async () => {
  const phase1 = await compile("ltx25-i2v-two-stage-crf12", PRODUCTION, "video/production");
  const max = await compile(lab.LTX25_LAB_I2V_PACKAGE_ID, { ...PRODUCTION, ...HOUSE_LEVERS, saveCrf: 12 }, "video/lab/max");
  assert.deepEqual(graphDifferences(phase1, max), ["1001.filename_prefix", ...SAMPLER_NODE].sort());
});

test("the House values the Lab offers are the fork's own template literals, and they are production's", () => {
  const house = labPackageHouseValues("i2v", lab.LTX25_LAB_I2V_PACKAGE_ID);
  assert.deepEqual(house, { keyframeStrength: 0.7, inputCompression: 18, ...HOUSE_LEVERS });
  assert.deepEqual(labPackageHouseValues("i2v", lab.LTX25_LAB_I2V_BF16_PACKAGE_ID), house);
  const { stage2Strength: _bypassed, ...textLevers } = HOUSE_LEVERS;
  assert.deepEqual(labPackageHouseValues("t2v", lab.LTX25_LAB_T2V_PACKAGE_ID), textLevers, "no stage-2 hold behind bypass");
  assert.deepEqual(labPackageHouseValues("i2v", "ltx25-i2v-two-stage"), { keyframeStrength: 0.7, inputCompression: 18 });
});

test("each lever reaches exactly its own node input and nothing else", async () => {
  const house = await compile(lab.LTX25_LAB_I2V_PACKAGE_ID, { ...PRODUCTION, ...HOUSE_LEVERS }, "video/lab/x");
  const levers = [
    ["stage2Ladder", lab.LTX25_LAB_STAGE2_LADDERS.find((ladder) => ladder.id === "vendor-python-4").sigmas, "1108.sigmas"],
    ["stage2Seed", 7, "1109.noise_seed"],
    ["stage2Sampler", "euler", "1113.sampler_name"],
    ["stage2Strength", 0.9, "1106.strength"],
    ["keyframeStrength", 0.8, "1017.strength"],
    ["inputCompression", 0, "1018.img_compression"],
    ["saveCrf", 16, "1001.codec.encoding.crf"],
    ["bitDepth", 10, "1029.bit_depth"],
  ];
  for (const [slot, value, path] of levers) {
    const moved = await compile(lab.LTX25_LAB_I2V_PACKAGE_ID, { ...PRODUCTION, ...HOUSE_LEVERS, [slot]: value }, "video/lab/x");
    assert.deepEqual(graphDifferences(house, moved), [path], `${slot} reaches ${path} alone`);
  }
});

test("text to video is the image fork with the vendor's switch and nothing else", async () => {
  for (const [t2v, i2v] of [
    [lab.LTX25_LAB_T2V_PACKAGE_ID, lab.LTX25_LAB_I2V_PACKAGE_ID],
    [lab.LTX25_LAB_T2V_BF16_PACKAGE_ID, lab.LTX25_LAB_I2V_BF16_PACKAGE_ID],
  ]) {
    const [textSource, imageSource] = await Promise.all([readWorkflowCatalogSource(t2v), readWorkflowCatalogSource(i2v)]);
    assert.deepEqual(
      graphDifferences(imageSource.parsed, textSource.parsed),
      ["class:1000", "1000.batch_size", "1000.color", "1000.height", "1000.image", "1000.width", "1017.bypass", "1106.bypass"],
      `${t2v} differs from ${i2v} only by the switch`,
    );
    const compiled = await compile(t2v, { prompt: "a lighthouse at dusk", negativePrompt: "", seed: 3, ...GEOMETRY, ...HOUSE_LEVERS }, "video/lab/t2v");
    assert.equal(Object.values(compiled).filter((node) => node.class_type === "LoadImage").length, 0, "no LoadImage: nothing to upload");
    assert.equal(compiled["1000"].class_type, "EmptyImage");
    assert.equal(compiled["1017"].inputs.bypass, true);
    assert.equal(compiled["1106"].inputs.bypass, true);
    /* The bypassed nodes' required image input is still satisfied, through the resize and preprocess path. */
    assert.deepEqual(compiled["1017"].inputs.image, ["1018", 0]);
    assert.deepEqual(compiled["1018"].inputs.image, ["1010", 0]);
    assert.deepEqual(compiled["1010"].inputs.input, ["1000", 0]);
    assert.deepEqual(entryOf(t2v).declaredArtifacts.filter((artifact) => artifact.direction === "input"), [], "text to video declares no input");
    for (const dead of ["referenceImage", "keyframeStrength", "stage2Strength", "inputCompression", "referenceLongestSide"]) {
      assert.ok(!entryOf(t2v).declaredSlots.some((slot) => slot.id === dead), `${t2v} declares no ${dead}: it would be a dead knob behind bypass`);
    }
  }
});

test("every stage-2 ladder is a valid ManualSigmas ladder, House is production's, and the vendor's openings sit on the trained ladder", async () => {
  const production = (await readWorkflowCatalogSource("ltx25-i2v-two-stage")).parsed;
  for (const ladder of lab.LTX25_LAB_STAGE2_LADDERS) {
    assert.equal(lab.ltxSigmaLadderRefusal(ladder.sigmas), null, ladder.id);
  }
  assert.equal(lab.LTX25_LAB_HOUSE_STAGE2_LADDER.sigmas, production["1108"].inputs.sigmas, "House is the production literal, byte for byte");
  /* Production's stage-1 ladder is the trained distilled ladder (ltx-pipelines DISTILLED_SIGMA_VALUES). */
  const trained = production["1027"].inputs.sigmas.split(",").map(Number);
  const numbers = (id) => lab.LTX25_LAB_STAGE2_LADDERS.find((ladder) => ladder.id === id).sigmas.split(",").map(Number);
  assert.deepEqual(numbers("vendor-python-4"), trained.slice(trained.indexOf(0.909375)), "the Python stage 2 IS the trained ladder opened at 0.909375");
  assert.deepEqual(numbers("open-0.725"), trained.slice(trained.indexOf(0.725)));
  for (const bad of ["0.85", "0.5, 0.7, 0.0", "0.9, 0.4", "1.2, 0.5, 0.0", ""]) {
    assert.notEqual(lab.ltxSigmaLadderRefusal(bad), null, JSON.stringify(bad));
  }
});
