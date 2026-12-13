/**
 * HOUSE IS PRODUCTION: a Lab Run on a production clip package compiles the
 * graph the shot lane would submit (lab plan step 5).
 *
 * The Image → Video tab's House preset (and its production controls) bind the
 * UNCHANGED production packages through their own Declared Slots, in library
 * scope, through the ordinary saga. For that to be a control and not a
 * lookalike, the graph a Lab Run compiles must be the graph the shot
 * reference lane (lib/comfy/ltx-reference-lane.ts `buildLtxReference`) builds
 * for the same picture bytes, words, seed and size, bar the output prefix.
 *
 * Driven through the real admission (`admitLabRuns`) on the DGX Spark profile
 * with the real catalog, templates, input store and receipts: the Lab graph is
 * read back from the Run's receipt (its submitted candidate graph), and the
 * shot graph is compiled by the shot lane's own builder from the same pinned
 * template bytes. The request sends only the geometry, so every knob is the
 * package's own House literal, filled in by the saga.
 *
 * Break-tested 2026-09-26 by changing the Lab's keyframe-resize derivation in
 * lib/lab/lab-modes.ts: dropping the 1536 floor fails the first size below it
 * (the temporal lane at 1280x704), and a constant 1536 fails the 1920 cases
 * and the bridge's bound resize. Both turned this file red; restored.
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
const jobs = await import("@/lib/projects/gpu-job-store");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { readWorkflowCatalogSource } = await import("@/lib/comfy/workflow-catalog");
const { buildLtxReference } = await import("@/lib/comfy/ltx-reference-lane");

const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const PROMPT = "  She turns toward the window;\nthe neon hum rises, café light on wet glass.  ";

function revision(packageId) {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === packageId);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
}

async function picture(rgb, width = 96, height = 54) {
  const bytes = await sharp({ create: { width, height, channels: 3, background: rgb } }).png().toBuffer();
  return inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
}

const CASES = [
  { packageId: "ltx25-i2v-two-stage", width: 1920, height: 1088, pictures: 1 },
  { packageId: "ltx25-i2v-two-stage-bf16", width: 1920, height: 1088, pictures: 1 },
  { packageId: "ltx25-i2v-two-stage-crf12", width: 1920, height: 1088, pictures: 1 },
  { packageId: "ltx25-i2v-two-stage-temporal", width: 1280, height: 704, pictures: 1 },
  { packageId: "ltx25-i2v", width: 960, height: 544, pictures: 1 },
  { packageId: "ltx25-i2v-cinemagraph", width: 960, height: 544, pictures: 1 },
  { packageId: "ltx25-i2v-speed", width: 1920, height: 1088, pictures: 1 },
  { packageId: "ltx25-i2v-bridge", width: 1920, height: 1088, pictures: 2 },
  { packageId: "ltx25-i2v-bridge-crf12", width: 1088, height: 1920, pictures: 2 },
  /* The controls' CRF-12 revisions, which House runs while the Spark's encode switch is on. */
  { packageId: "ltx25-i2v-two-stage-temporal-crf12", width: 1280, height: 704, pictures: 1 },
  { packageId: "ltx25-i2v-cinemagraph-crf12", width: 960, height: 544, pictures: 1 },
  { packageId: "ltx25-i2v-speed-crf12", width: 1920, height: 1088, pictures: 1 },
];

test("a House Lab Run compiles the shot lane's own graph for every production clip package the Lab offers", async () => {
  const start = await picture({ r: 180, g: 40, b: 20 });
  const end = await picture({ r: 20, g: 40, b: 180 });
  for (const entry of CASES) {
    const shas = [start.sha256, end.sha256].slice(0, entry.pictures);
    const [admitted] = await lab.admitLabRuns(contract.parseLabRunRequest({
      mode: "i2v",
      packageId: entry.packageId,
      expectedRevision: revision(entry.packageId),
      prompt: PROMPT,
      inputs: shas,
      slotValues: { width: entry.width, height: entry.height, durationSeconds: 5, fps: 24 },
      seeds: [70707],
    }), NO_KICK);
    assert.equal(jobs.getJob(admitted.runId).status, "queued", entry.packageId);
    const labGraph = structuredClone(readGenerationReceipt(admitted.runId).links["submitted-graph"].latestEvent.payload.candidateGraph);

    const source = await readWorkflowCatalogSource(entry.packageId);
    const shot = buildLtxReference(
      source.parsed,
      source.rawSha256,
      {
        prompt: PROMPT,
        negativePrompt: "",
        referenceImageName: labGraph["1000"].inputs.image,
        ...(entry.pictures === 2 ? { endImageName: labGraph["1200"].inputs.image } : {}),
        seed: 70707,
        outputPrefix: "video/shot/lane",
      },
      { width: entry.width, height: entry.height, fps: 24, durationSeconds: 5 },
      undefined,
      entry.packageId,
    ).workflow;

    assert.match(labGraph["1001"].inputs.filename_prefix, new RegExp(`^video/lab/${admitted.runId}$`), `${entry.packageId}: a Lab clip saves under video/lab/<runId>`);
    labGraph["1001"].inputs.filename_prefix = "PREFIX";
    shot["1001"].inputs.filename_prefix = "PREFIX";
    assert.deepEqual(labGraph, shot, `${entry.packageId} at ${entry.width}x${entry.height}: the Lab's House graph is the shot lane's graph`);
  }
});

test("House is the package's own template literal at every knob, and an explicit House value compiles the same graph", async () => {
  const start = await picture({ r: 10, g: 200, b: 90 });
  const request = (slotValues) => contract.parseLabRunRequest({
    mode: "i2v",
    packageId: "ltx25-i2v-bridge",
    expectedRevision: revision("ltx25-i2v-bridge"),
    prompt: "a door opens",
    inputs: [start.sha256, start.sha256],
    slotValues,
    seeds: [5],
  });
  const [defaulted] = await lab.admitLabRuns(request({ width: 1920, height: 1088, durationSeconds: 5, fps: 24 }), NO_KICK);
  const bound = Object.fromEntries(jobs.getJob(defaulted.runId).payload.bindings.map((binding) => [binding.slotId, binding.value]));
  /* The bridge's own literals: the vendor's flf2v 0.8 on both frames, not the single-image 0.7. */
  assert.equal(bound.keyframeStrength, 0.8);
  assert.equal(bound.endFrameStrength, 0.8);
  assert.equal(bound.inputCompression, 18);
  assert.equal(bound.referenceLongestSide, 1920);
  assert.equal(bound.endReferenceLongestSide, 1920);
  assert.equal(bound.negativePrompt, "", "the negative defaults to empty");

  const [explicit] = await lab.admitLabRuns(request({ width: 1920, height: 1088, durationSeconds: 5, fps: 24, keyframeStrength: 0.8, endFrameStrength: 0.8, inputCompression: 18 }), NO_KICK);
  const graph = (runId) => {
    const value = structuredClone(readGenerationReceipt(runId).links["submitted-graph"].latestEvent.payload.candidateGraph);
    value["1001"].inputs.filename_prefix = "PREFIX";
    for (const id of ["1000", "1200"]) value[id].inputs.image = "INPUT";
    return value;
  };
  assert.deepEqual(graph(explicit.runId), graph(defaulted.runId));
});

test("a knob the package does not declare is refused by name, and a derived slot cannot be set by hand", async () => {
  const start = await picture({ r: 90, g: 90, b: 90 });
  const base = {
    mode: "i2v",
    packageId: "ltx25-i2v-two-stage",
    expectedRevision: revision("ltx25-i2v-two-stage"),
    prompt: "rain",
    inputs: [start.sha256],
    seeds: [1],
  };
  await assert.rejects(
    lab.admitLabRuns(contract.parseLabRunRequest({ ...base, slotValues: { width: 1920, height: 1088, stage2Ladder: "0.909375, 0.725, 0.421875, 0.0" } }), NO_KICK),
    /declares no slot for stage2Ladder, so it would bind nowhere/,
  );
  await assert.rejects(
    lab.admitLabRuns(contract.parseLabRunRequest({ ...base, slotValues: { width: 1920, height: 1088, referenceLongestSide: 4096 } }), NO_KICK),
    /does not let the artist set referenceLongestSide/,
  );
  await assert.rejects(
    lab.admitLabRuns(contract.parseLabRunRequest({ ...base, slotValues: { width: 1920, height: 1080 } }), NO_KICK),
    /Height must be a multiple of 64/,
    "the two-stage lane refuses a size stage 1 would floor",
  );
  await assert.rejects(
    lab.admitLabRuns(contract.parseLabRunRequest({ ...base, inputs: [], slotValues: { width: 1920, height: 1088 } }), NO_KICK),
    /takes 1 picture/,
  );
});
