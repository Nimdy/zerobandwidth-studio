/**
 * IS A COMPARISON CONTROLLED? Measured from what ran (lab plan step 5).
 *
 * `compareLabRecipes` says whether two results are a controlled comparison
 * from their Generation Receipts alone. Held here against real receipts: Runs
 * admitted through the real saga, recipes read back with
 * `labRecipeFromReceipt`. (Whether a reproduced CLIP reproduced is held in
 * tests/lab-reproduction-clips.test.mjs.)
 *
 * Break-tested 2026-09-26: counting derived slots in `compareLabRecipes`
 * makes a width change read "not controlled: 2 differences" and fails here;
 * restored.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const sharp = (await import("sharp")).default;
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const packages = await import("@/lib/comfy/ltx25-lab-packages");
const { labRecipeFromReceipt } = await import("@/lib/lab/lab-recipe");
const { compareLabRecipes } = await import("@/lib/lab/lab-compare");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");

const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const GEOMETRY = { width: 1920, height: 1088, durationSeconds: 5, fps: 24 };
const revision = (packageId) => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === packageId);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
};
const recipe = (runId) => labRecipeFromReceipt(readGenerationReceipt(runId));

test("a comparison is controlled only when one binding differs, and every other difference is counted", async () => {
  const bytes = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer();
  const start = await inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
  const admit = async (packageId, slotValues, extra = {}) => (await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId, expectedRevision: revision(packageId), prompt: "a door", inputs: [start.sha256], slotValues, seeds: [9], ...extra,
  }), NO_KICK))[0].runId;

  const base = await admit(packages.LTX25_LAB_I2V_PACKAGE_ID, GEOMETRY);
  const seed = await admit(packages.LTX25_LAB_I2V_PACKAGE_ID, GEOMETRY, { seeds: [10], parentRunId: base, variedKnob: "seed" });
  const smaller = await admit(packages.LTX25_LAB_I2V_PACKAGE_ID, { ...GEOMETRY, width: 1408, height: 1024 });
  const house = await admit("ltx25-i2v-two-stage", GEOMETRY);
  const reproduction = (await lab.reproduceLabRun(base, NO_KICK)).runId;

  const seedOnly = compareLabRecipes(recipe(base), recipe(seed));
  assert.equal(seedOnly.verdict, "controlled");
  assert.deepEqual(seedOnly.differences.map((difference) => difference.knob), ["slot:seed"]);
  assert.match(seedOnly.seeds.a, /1025\.noise_seed=9/);
  assert.match(seedOnly.seeds.b, /1025\.noise_seed=10/);
  assert.match(seedOnly.seeds.b, /1109\.noise_seed=42/, "the fixed stage-2 seed is read from the graph too");

  const same = compareLabRecipes(recipe(base), recipe(reproduction));
  assert.equal(same.verdict, "same-recipe");
  assert.deepEqual(same.differences, []);

  /* Width and height both move here: two choices, and the derived resize (1920 -> 1536) is listed, not counted. */
  const size = compareLabRecipes(recipe(base), recipe(smaller));
  assert.equal(size.verdict, "not-controlled");
  assert.deepEqual(size.differences.filter((difference) => difference.counted).map((difference) => difference.knob), ["slot:height", "slot:width"]);
  assert.deepEqual(size.differences.filter((difference) => !difference.counted).map((difference) => difference.knob), ["slot:referenceLongestSide"]);

  const widthOnly = compareLabRecipes(recipe(smaller), recipe(await admit(packages.LTX25_LAB_I2V_PACKAGE_ID, { ...GEOMETRY, width: 1920, height: 1024 })));
  assert.equal(widthOnly.verdict, "controlled", widthOnly.label);
  assert.deepEqual(widthOnly.differences.map((difference) => [difference.knob, difference.counted]), [["slot:referenceLongestSide", false], ["slot:width", true]]);

  /* Production against the fork: the package, the save form and stage 2's own sampler node are all counted. */
  const fork = compareLabRecipes(recipe(house), recipe(base));
  assert.equal(fork.verdict, "not-controlled");
  const knobs = fork.differences.filter((difference) => difference.counted).map((difference) => difference.knob);
  for (const expected of ["package", "slot:saveCrf", "slot:stage2Ladder", "slot:stage2Sampler", "slot:stage2Seed", "slot:stage2Strength", "slot:bitDepth", "graph:1113", "graph:1001.codec"]) {
    assert.ok(knobs.includes(expected), `${expected} in ${knobs.join(", ")}`);
  }
});

test("a derived slot that differs while the slots it follows are equal is counted: the derivation moved, not a choice", async () => {
  const bytes = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 4, g: 5, b: 6 } } }).png().toBuffer();
  const start = await inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
  const [admitted] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId: "ltx25-i2v-two-stage", expectedRevision: revision("ltx25-i2v-two-stage"), prompt: "a door", inputs: [start.sha256], slotValues: GEOMETRY, seeds: [9],
  }), NO_KICK);
  const today = recipe(admitted.runId);
  assert.equal(today.bindings.find((binding) => binding.slot === "referenceLongestSide").value, 1920);
  /* The same recipe as a Run admitted under an earlier derivation bound it: the resize at 1536, at the same width and height. */
  const earlier = structuredClone(today);
  earlier.runId = "00000000-0000-4000-8000-000000000000";
  earlier.bindings.find((binding) => binding.slot === "referenceLongestSide").value = 1536;
  const comparison = compareLabRecipes(earlier, today);
  assert.notEqual(comparison.verdict, "same-recipe", comparison.label);
  assert.equal(comparison.verdict, "controlled");
  assert.deepEqual(comparison.differences.map((difference) => [difference.knob, difference.a, difference.b, difference.counted]), [["slot:referenceLongestSide", "1536", "1920", true]]);
  assert.doesNotMatch(comparison.label, /reproduction/);
});
