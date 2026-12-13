/**
 * THE BENCH MODEL (Visualize plan, step 1): what a Lab Run's receipt says
 * about how it was made, read from the graph that ran by following its links.
 *
 * Held here, through real Lab admissions and their real receipts (placeholder
 * prompts; no owner words in Git):
 *   1. both noise ladders come back EXACTLY, found by the samplers' `sigmas`
 *      links, with the latent grids (8,160 and 32,640 positions for a
 *      1920x1088 five-second take), the keyframe locks and the seeds;
 *   2. a ManualSigmas node nothing links to is not a ladder, and a sampler
 *      relinked to a new node reads that node, not node 1027;
 *   3. the dev lane's stage 1 comes back as its LTXVScheduler PARAMETERS
 *      (computed in-graph), never as an invented ladder;
 *   4. the x2 upscaler's grid, which its graph learns at run time, comes from
 *      the output file: 57,120 positions for one 49-frame 4K window;
 *   5. the floor the page draws is the guardian's: the Lab adapter and the
 *      bench read one rule, so a BF16 Run's line moves to 32 GiB with it;
 *   6. the graph's own arithmetic is evaluated as ComfyUI does and anything
 *      outside it is refused, never guessed.
 *
 * Break-tested 2026-09-27, each mutation made and reverted by hand:
 *   - `ladderFor` taking the first ManualSigmas in the graph instead of the
 *     node the sigmas link names fails tests 1, 2 and 3 (stage 2 reads stage
 *     1's ladder; the relinked sampler reads node 1027; the dev lane's
 *     scheduler is replaced by stage 2's ladder);
 *   - returning `[1, 0]` for a non-ManualSigmas ladder fails test 3;
 *   - the Lab adapter's enginePreparation hard-coding
 *     SPARK_LTX_BF16_MIN_FREE_BYTES for every contract-2 Run fails test 5
 *     (the INT8 Run's preparation no longer matches the shared rule);
 *   - `Math.round` in place of Python's round, and `Math.floor` in place of
 *     `int()` for a negative, fail test 6.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const sharp = (await import("sharp")).default;
const { resetRuntimePolicyCache, SPARK_LTX_BF16_MIN_FREE_BYTES, SPARK_LTX_MIN_FREE_BYTES } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const packages = await import("@/lib/comfy/ltx25-lab-packages");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { readJobByIdReadOnly } = await import("@/lib/projects/workflow-package-job-read-store");
const { LAB_RUN_WORKFLOW_PACKAGE_RESOURCE_ADAPTER } = await import("@/lib/projects/workflow-package-resource-adapter");
const { labRunMinFreeBytesOverride } = await import("@/lib/lab/lab-admission-floors");
const { benchModelFromReceipt, parseSigmaLadder } = await import("@/lib/lab/viz/bench-model");
const { evaluateMathExpression, evaluateGraphInput } = await import("@/lib/lab/viz/graph-math");
const { stagePlan } = await import("@/lib/lab/viz/stage-plan");
const { benchSpecRows } = await import("@/lib/lab/viz/bench-line");
const { readLabBench } = await import("@/lib/lab/viz/bench-model-server");
const { labLatentPositions } = await import("@/lib/lab/lab-windows");
const { readFileSync } = await import("node:fs");

const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const GEOMETRY = { width: 1920, height: 1088, durationSeconds: 5, fps: 24 };
const revision = (id) => { const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === id); return `${entry.id}@sha256:${entry.expectedRawSha256}`; };

async function admit(packageId, seed, slotValues = GEOMETRY) {
  const bytes = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 30, g: 60, b: seed % 255 } } }).png().toBuffer();
  const start = await inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
  const [run] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId, expectedRevision: revision(packageId), prompt: "a placeholder prompt for a bench-model fixture", inputs: [start.sha256], slotValues, seeds: [seed],
  }), NO_KICK);
  return run.runId;
}

/** A receipt-shaped object around one graph, as the executed-graph evidence carries it. */
function receiptOf(graph) {
  return {
    status: "available", runId: "fixture", run: null, evidenceEpoch: null, history: [], artifacts: { inputs: [], outputs: [] }, unavailableReason: null, message: null,
    links: { "executed-graph": { state: "present", latestEvent: { payload: { graph, graphSha256: "f".repeat(64) } } } },
  };
}
const template = (name) => JSON.parse(readFileSync(`templates/${name}.json`, "utf8"));

const HOUSE_STAGE_1 = [1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0];
const HOUSE_STAGE_2 = [0.85, 0.725, 0.4219, 0.0];

test("both noise ladders come back exactly, by the samplers' sigmas links, with grids, locks and seeds", async () => {
  const runId = await admit(packages.LTX25_LAB_I2V_PACKAGE_ID, 424242);
  const model = benchModelFromReceipt(readGenerationReceipt(runId));
  assert.equal(model.graphSource, "submitted", "an admitted Run has not executed: its compiled graph is read and says so");
  assert.equal(model.stages.length, 2);
  const [one, two] = model.stages;
  assert.equal(one.ladder.kind, "literal");
  assert.deepEqual(one.ladder.sigmas, HOUSE_STAGE_1);
  assert.equal(one.ladder.nodeId, "1027");
  assert.equal(one.steps, 8);
  assert.deepEqual(two.ladder.sigmas, HOUSE_STAGE_2);
  assert.equal(two.ladder.nodeId, "1108");
  assert.equal(two.steps, 3);
  assert.equal(two.after, one.samplerNodeId, "stage 2's latent comes from stage 1");
  assert.deepEqual([one.grid.width, one.grid.height, one.grid.latentFrames, one.grid.positions], [30, 17, 16, 8_160]);
  assert.deepEqual([two.grid.width, two.grid.height, two.grid.latentFrames, two.grid.positions], [60, 34, 16, 32_640]);
  assert.equal(two.grid.source, "upsampled");
  assert.equal(two.upsampler.factor, 2);
  assert.equal(one.grid.positions, labLatentPositions({ width: 960, height: 544, frames: 121 }, 544), "the Lab's own count for stage 1");
  assert.equal(two.grid.positions, labLatentPositions({ width: 1920, height: 1088, frames: 121 }, 1088), "and for stage 2");
  assert.equal(model.frames, 121, "1 + floor(24 x 5 / 8) x 8, evaluated from the graph's own nodes");
  assert.deepEqual([one.keyframe.strength, Number(one.keyframe.slab0Mask.toFixed(6)), one.keyframe.bypass], [0.7, 0.3, false], "slab 0 keeps 1 - 0.7 of its noise in stage 1");
  assert.deepEqual([two.keyframe.strength, two.keyframe.slab0Mask], [1, 0], "and none in stage 2");
  assert.deepEqual(one.seed, { nodeId: "1025", value: 424242 }, "the executed stage-1 seed is the Run's");
  assert.deepEqual(two.seed, { nodeId: "1109", value: 42 }, "stage 2's noise is the graph's own 42, whatever the Run asked for");
  assert.equal(model.prompt.text, "a placeholder prompt for a bench-model fixture", "the prompt slot's bytes, exactly");
});

test("a ManualSigmas nothing links to is not a ladder, and a relinked sampler reads its new node", () => {
  const graph = template("ltx25-lab-i2v-two-stage");
  graph["9001"] = { class_type: "ManualSigmas", inputs: { sigmas: "0.5, 0.25, 0.0" } };
  const orphan = benchModelFromReceipt(receiptOf(graph));
  assert.deepEqual(orphan.stages.map((stage) => stage.ladder.sigmas), [HOUSE_STAGE_1, HOUSE_STAGE_2], "an unlinked ladder changes nothing");

  graph["2000"] = { class_type: "ManualSigmas", inputs: { sigmas: "1.0, 0.5, 0.0" } };
  graph["1023"].inputs.sigmas = ["2000", 0];
  const relinked = benchModelFromReceipt(receiptOf(graph));
  assert.deepEqual(relinked.stages[0].ladder.sigmas, [1, 0.5, 0], "stage 1 reads the node its link names");
  assert.equal(relinked.stages[0].ladder.nodeId, "2000");
  assert.equal(relinked.stages[0].steps, 2);
  assert.deepEqual(relinked.stages[1].ladder.sigmas, HOUSE_STAGE_2);
  assert.equal(parseSigmaLadder("1.0, nope, 0"), null, "a ladder with a word in it is not a ladder");
});

test("the dev lane's stage 1 is its LTXVScheduler's parameters: computed in-graph, never an invented ladder", () => {
  const model = benchModelFromReceipt(receiptOf(template("ltx25-lab-dev-i2v-two-stage")));
  const [one, two] = model.stages;
  assert.equal(one.ladder.kind, "computed");
  assert.equal(one.ladder.classType, "LTXVScheduler");
  assert.equal(one.ladder.params.steps, 20);
  assert.equal(one.ladder.params.max_shift, 2.05);
  assert.equal("sigmas" in one.ladder, false, "no σ values are made up for it");
  assert.equal(one.steps, 20);
  assert.equal(two.ladder.kind, "literal");
  assert.deepEqual(two.ladder.sigmas, HOUSE_STAGE_2);
  const spec = benchSpecRows({ ...fixtureBench(model), model });
  assert.match(spec.find((row) => row.label === "Stage 1").value, /computed in-graph by LTXVScheduler \(not recorded\)/);
});

function fixtureBench(model, overrides = {}) {
  return {
    runId: "fixture", mode: "i2v", packageId: "p", revisionId: null, status: "succeeded", runSeed: 1, createdAt: "", startedAt: null, finishedAt: null,
    model, manifest: { sha256: null, artifacts: [], totalBytes: null }, output: null,
    telemetry: { memory: null, engine: null, source: "fixture" }, floors: null, memoryPolicy: null, receiptWindow: null, ...overrides,
  };
}

test("the x2 upscaler's grid comes from the output file, 57,120 positions for one 49-frame 4K window", () => {
  const model = benchModelFromReceipt(receiptOf(template("ltx25-lab-pixel-upscaler-x2")));
  assert.equal(model.stages.length, 1);
  assert.equal(model.stages[0].grid, null, "its graph reads the size off the source clip at run time");
  const probe = { width: 3840, height: 2176, frames: 49, fps: 24, videoCodec: "h264", pixelFormat: "yuv420p10le", audioCodec: null };
  const plan = stagePlan(fixtureBench(model, { output: { sha256: "a".repeat(64), byteLength: 1, mediaKind: "video", probe, probeError: null } }));
  assert.equal(plan.gridSource, "output file");
  assert.deepEqual(plan.grid, { width: 120, height: 68, latentFrames: 7 });
  assert.equal(plan.grid.width * plan.grid.height * plan.grid.latentFrames, 57_120);
  assert.equal(plan.positions, 57_120);
  assert.equal(plan.parent, null, "one stage, no split");

  const house = benchModelFromReceipt(receiptOf(Object.assign(template("ltx25-lab-i2v-two-stage"), {})));
  const housePlan = stagePlan(fixtureBench(house, { output: { sha256: "b".repeat(64), byteLength: 1, mediaKind: "video", probe: { ...probe, width: 960, height: 512, frames: 121 }, probeError: null } }));
  assert.deepEqual(housePlan.parent, { width: 15, height: 8, factor: 2 }, "the template's own 960x512 at half, split x2");
  assert.equal(housePlan.parentPositions * 4, housePlan.grid.width * housePlan.grid.height * housePlan.grid.latentFrames);
});

test("the floor the page draws is the guardian's: one rule for the Lab adapter and the bench", async () => {
  const int8 = await admit(packages.LTX25_LAB_I2V_PACKAGE_ID, 7001);
  const bf16 = await admit(packages.LTX25_LAB_I2V_BF16_PACKAGE_ID, 7002);
  for (const [runId, expected] of [[int8, undefined], [bf16, SPARK_LTX_BF16_MIN_FREE_BYTES]]) {
    const payload = readJobByIdReadOnly(runId).job.payload;
    assert.equal(labRunMinFreeBytesOverride(payload), expected);
    assert.equal(LAB_RUN_WORKFLOW_PACKAGE_RESOURCE_ADAPTER.enginePreparation(payload).minFreeBytes, expected, "the adapter prepares with exactly the shared rule");
  }
  const [benchInt8, benchBf16] = await Promise.all([readLabBench(int8), readLabBench(bf16)]);
  assert.equal(benchInt8.floors.engineMinFreeBytes, SPARK_LTX_MIN_FREE_BYTES, "INT8: the Spark profile's LTX floor");
  assert.equal(benchBf16.floors.engineMinFreeBytes, SPARK_LTX_BF16_MIN_FREE_BYTES, "BF16: the override moves the line");
  assert.notEqual(SPARK_LTX_MIN_FREE_BYTES, SPARK_LTX_BF16_MIN_FREE_BYTES);
  const loadFloor = (bench) => benchSpecRows(bench).find((row) => row.label === "Load floor").value;
  assert.match(loadFloor(benchInt8), /^24\.0 GiB/);
  assert.match(loadFloor(benchBf16), /^32\.0 GiB/);
  assert.equal(benchInt8.floors.hostMinAvailableGb, 12);
  assert.equal(benchInt8.mode, "i2v", "the mode is lab_runs' own");
  assert.equal(benchInt8.telemetry.memory, null, "no telemetry row: nothing is filled in");
  assert.equal(benchSpecRows(benchInt8).find((row) => row.label === "MemAvailable").value, "not recorded");
});

test("the graph's own arithmetic is evaluated as ComfyUI does, and anything else is refused", () => {
  assert.equal(evaluateMathExpression("1 + floor(a*b/8)*8", { a: 24, b: 5 }), 121);
  assert.equal(evaluateMathExpression("a/2", { a: 1088 }), 544);
  assert.equal(evaluateMathExpression("round(a)", { a: 2.5 }), 2, "Python rounds half to even");
  assert.equal(evaluateMathExpression("round(a)", { a: 3.5 }), 4);
  assert.equal(evaluateMathExpression("a // 8 + a % 8", { a: 21 }), 7);
  assert.equal(evaluateMathExpression("-a ** 2", { a: 3 }), -9, "** binds tighter than unary minus");
  for (const refused of ["a.__class__", "import os", "a if a else 1", "open('x')", "b + 1", ""]) {
    assert.equal(evaluateMathExpression(refused, { a: 1 }), null, `refused: ${JSON.stringify(refused)}`);
  }
  const graph = {
    "1": { class_type: "PrimitiveFloat", inputs: { value: -2.5 } },
    "2": { class_type: "ComfyMathExpression", inputs: { expression: "a", "values.a": ["1", 0] } },
    "3": { class_type: "GetImageSize", inputs: {} },
  };
  assert.equal(evaluateGraphInput(graph, ["2", 1]), -2, "INT is int(): toward zero");
  assert.equal(evaluateGraphInput(graph, ["2", 0]), -2.5);
  assert.equal(evaluateGraphInput(graph, ["3", 0]), null, "a size known only at run time is not guessed");
});
