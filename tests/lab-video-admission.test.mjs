/**
 * THE VIDEO MODES THROUGH THE REAL SAGA (lab plan steps 5 and 6).
 *
 * Image to video and text to video are Lab modes like the Image tab: the same
 * closed intent, the same admission, the same receipts. What is new, and held
 * here against the real catalog, templates, input store, ledger and worker
 * (ComfyUI and the GPU stubbed at the worker's own seams):
 *
 *  - the prompt slot of the COMPILED clip graph receives the request's exact
 *    bytes, on the Lab fork and on text to video;
 *  - a lever is a named value: an unknown stage-2 ladder, CRF 0 or a bit depth
 *    CreateVideo does not offer is refused by name before any Run exists;
 *  - text to video takes no picture and compiles no LoadImage;
 *  - "change one thing" on a lever is one knob, labelled with that knob;
 *  - a Lab clip releases the planner AS A CLIP, loads through a clean handoff,
 *    hands the guardian its (BF16) manifest, and settles a video the recipe
 *    reads back from the executed graph, stage-2 seed and both samplers
 *    included;
 *  - a dev (guided) Run compiles the negative's exact bytes where stage 1's
 *    CFG makes it live, with the chosen scales, and hands the guardian the
 *    dev manifest (dev transformer + distilled LoRA) with the d0 floor.
 *
 * Break-tested 2026-09-26: accepting any string for an enum slot in
 * `ruleRefusal` (lib/lab/lab-modes.ts) admits the unknown ladder and fails the
 * second test; restored.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const sharp = (await import("sharp")).default;
const { resetRuntimePolicyCache, SPARK_LTX_BF16_MIN_FREE_BYTES } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const store = await import("@/lib/lab/lab-store");
const inputs = await import("@/lib/lab/lab-inputs-server");
const packages = await import("@/lib/comfy/ltx25-lab-packages");
const { labRecipeFromReceipt } = await import("@/lib/lab/lab-recipe");
const jobs = await import("@/lib/projects/gpu-job-store");
const worker = await import("@/lib/projects/workflow-package-job-server");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { listRunRelationshipsForRun } = await import("@/lib/receipts/run-relationship-store");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { manifestLoadsBf16LtxTransformer, manifestLoadsDevLtxWithDistilledLora } = await import("@/lib/lab/comfy-runtime-policy");

const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const PROMPT = "\tThe camera drifts past a neon sign; rain on the lens.\nNo cut.  ";
const GEOMETRY = { width: 1920, height: 1088, durationSeconds: 5, fps: 24 };

function revision(packageId) {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === packageId);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
}

async function picture(rgb) {
  const bytes = await sharp({ create: { width: 64, height: 36, channels: 3, background: rgb } }).png().toBuffer();
  return inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
}

function candidateGraph(runId) {
  return readGenerationReceipt(runId).links["submitted-graph"].latestEvent.payload.candidateGraph;
}

const vendorPython = packages.LTX25_LAB_STAGE2_LADDERS.find((ladder) => ladder.id === "vendor-python-4").sigmas;

test("the compiled clip graph carries the request's exact bytes, on the Lab fork and on text to video", async () => {
  const start = await picture({ r: 200, g: 120, b: 30 });
  const [fork] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v",
    packageId: packages.LTX25_LAB_I2V_PACKAGE_ID,
    expectedRevision: revision(packages.LTX25_LAB_I2V_PACKAGE_ID),
    prompt: PROMPT,
    inputs: [start.sha256],
    slotValues: { ...GEOMETRY, stage2Ladder: vendorPython, saveCrf: 12, bitDepth: 10 },
    seeds: [11],
  }), NO_KICK);
  const forkGraph = candidateGraph(fork.runId);
  assert.equal(sha(forkGraph["1007"].inputs.text), sha(PROMPT));
  assert.equal(forkGraph["1008"].inputs.text, "", "the negative defaults to empty");
  assert.equal(forkGraph["1108"].inputs.sigmas, vendorPython, "the ladder string is what binds");
  assert.equal(forkGraph["1001"].inputs["codec.encoding.crf"], 12);
  assert.equal(forkGraph["1029"].inputs.bit_depth, 10);
  assert.equal(forkGraph["1109"].inputs.noise_seed, 42, "a lever left out takes the package's House literal");
  assert.equal(forkGraph["1010"].inputs["resize_type.longer_size"], 1920, "the keyframe resize is derived from the render size");

  const [text] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "t2v",
    packageId: packages.LTX25_LAB_T2V_PACKAGE_ID,
    expectedRevision: revision(packages.LTX25_LAB_T2V_PACKAGE_ID),
    prompt: PROMPT,
    inputs: [],
    slotValues: GEOMETRY,
    seeds: [12],
  }), NO_KICK);
  const textGraph = candidateGraph(text.runId);
  assert.equal(sha(textGraph["1007"].inputs.text), sha(PROMPT));
  assert.equal(Object.values(textGraph).some((node) => node.class_type === "LoadImage"), false);
  assert.equal(readGenerationReceipt(text.runId).artifacts.inputs.length, 0);
  assert.equal(jobs.getJob(text.runId).payload.engine, "ltx", "a Lab clip is a clip to the guardian");
});

test("a lever is a named value: an unknown ladder, CRF 0 and a 12-bit save are refused by name, and no Run is created", async () => {
  const start = await picture({ r: 1, g: 1, b: 1 });
  const before = jobs.listActiveWorkflowPackageJobs().length;
  const attempt = (slotValues) => lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v",
    packageId: packages.LTX25_LAB_I2V_PACKAGE_ID,
    expectedRevision: revision(packages.LTX25_LAB_I2V_PACKAGE_ID),
    prompt: "x",
    inputs: [start.sha256],
    slotValues: { ...GEOMETRY, ...slotValues },
    seeds: [1],
  }), NO_KICK);
  await assert.rejects(attempt({ stage2Ladder: "0.99, 0.5, 0.0" }), /Stage-2 re-noise ladder must be one of: vendor-comfy-3, vendor-python-4, open-0.725, vendor-tdp-3/);
  await assert.rejects(attempt({ saveCrf: 0 }), /Save quality \(x264 CRF\) must be between 1 and 51/);
  await assert.rejects(attempt({ bitDepth: 12 }), /Bit depth must be one of: 8-bit, 10-bit/);
  await assert.rejects(attempt({ stage2Sampler: "dpmpp_2m" }), /Stage-2 sampler must be one of: euler_ancestral, euler/);
  await assert.rejects(attempt({ width: 2560, height: 1472 }), /Width must be between 256 and 1920/, "nothing above the measured budget");
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before);
});

test("text to video takes no picture, and a picture sent to it is refused", async () => {
  const start = await picture({ r: 3, g: 3, b: 3 });
  await assert.rejects(
    lab.admitLabRuns(contract.parseLabRunRequest({
      mode: "t2v",
      packageId: packages.LTX25_LAB_T2V_PACKAGE_ID,
      expectedRevision: revision(packages.LTX25_LAB_T2V_PACKAGE_ID),
      prompt: "x",
      inputs: [start.sha256],
      slotValues: GEOMETRY,
      seeds: [1],
    }), NO_KICK),
    /takes 0 picture/,
  );
});

test("change one thing on a lever is one knob, labelled with that knob; two levers at once are refused", async () => {
  const start = await picture({ r: 50, g: 60, b: 70 });
  const base = {
    mode: "i2v",
    packageId: packages.LTX25_LAB_I2V_PACKAGE_ID,
    expectedRevision: revision(packages.LTX25_LAB_I2V_PACKAGE_ID),
    prompt: "a gull lifts off the rail",
    inputs: [start.sha256],
    seeds: [77],
  };
  const [parent] = await lab.admitLabRuns(contract.parseLabRunRequest({ ...base, slotValues: GEOMETRY }), NO_KICK);
  await assert.rejects(
    lab.admitLabRuns(contract.parseLabRunRequest({
      ...base, slotValues: { ...GEOMETRY, stage2Ladder: vendorPython, stage2Sampler: "euler" }, parentRunId: parent.runId, variedKnob: "slot:stage2Ladder",
    }), NO_KICK),
    /changes 2 things/,
  );
  /* The parent left the ladder out, so it bound House; the variant names it. The source records House explicitly, so one knob differs. */
  const [variant] = await lab.admitLabRuns(contract.parseLabRunRequest({
    ...base, slotValues: { ...GEOMETRY, stage2Ladder: vendorPython }, parentRunId: parent.runId, variedKnob: "slot:stage2Ladder",
  }), NO_KICK);
  assert.equal(store.readLabRunForWorker(variant.runId).variedKnob, "slot:stage2Ladder");
  assert.deepEqual(listRunRelationshipsForRun(variant.runId).map((edge) => [edge.parentRunId, edge.relation]), [[parent.runId, "variant-of"]]);
  /* A stored source holding a ladder string parses back exactly. */
  const source = contract.parseLabRunSourceSnapshot(jobs.getJob(variant.runId).payload.resource.sourceSnapshot);
  assert.equal(source.slotValues.stage2Ladder, vendorPython);
});

async function drainQueue() {
  for (const job of jobs.listActiveWorkflowPackageJobs()) jobs.failWorkflowPackageJobAdmission({ id: job.id, resourceType: job.resourceType, resourceId: job.resourceId }, "test drain");
  for (;;) {
    const name = `drain-${randomUUID()}`;
    const generation = jobs.bootWorkerGeneration(name);
    const stale = jobs.claimNextGpuJob({ workerName: name, owner: name, generation, leaseMs: 30_000 });
    if (!stale) break;
    jobs.updateJobStrict(stale.id, { status: "failed", lastError: "test drain", finishedAt: new Date().toISOString() }, { workerName: name, owner: name, generation });
  }
}

test("a Lab clip releases the planner as a clip, loads through a clean handoff with its BF16 manifest, and settles a video whose recipe is read from what executed", async () => {
  await drainQueue();
  const start = await picture({ r: 90, g: 10, b: 10 });
  const [admitted] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v",
    packageId: packages.LTX25_LAB_I2V_BF16_PACKAGE_ID,
    expectedRevision: revision(packages.LTX25_LAB_I2V_BF16_PACKAGE_ID),
    prompt: PROMPT,
    inputs: [start.sha256],
    slotValues: { ...GEOMETRY, stage2Sampler: "euler" },
    seeds: [31337],
  }), NO_KICK);
  const job = jobs.getJob(admitted.runId);
  const name = `lab-clip-${randomUUID()}`;
  const generation = jobs.bootWorkerGeneration(name);
  const claimed = jobs.claimNextGpuJob({ workerName: name, owner: name, generation, leaseMs: 30_000 });
  assert.equal(claimed?.id, job.id);
  const output = { filename: `${job.id}_00001_.mp4`, subfolder: `video/lab/${job.id}`, type: "output" };
  const prepareCalls = [];
  const outcome = await worker.runWorkflowPackageJob(
    claimed,
    { workerName: name, owner: name, generation, leaseMs: 30_000, heartbeatMs: 60_000, cleanupLeaseMs: 120_000, observationWaitMs: 0 },
    {
      reserveGpu: () => ({
        admitted: true,
        lease: { initialOwnerId: name, currentOwnerId: name, attachedPromptId: null, handoff() {}, accept() {}, abortUnaccepted() { return true; }, renew() { return true; }, release() {} },
      }),
      inspectQueue: async () => ({ safe: true }),
      verifyModels: async (manifest) => ({
        manifestSha256: manifest.manifestSha256,
        verifiedAt: "2026-09-26T12:00:00.000Z",
        artifacts: manifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({ role, locator, byteLength, sha256 })),
      }),
      prepare: async (...args) => {
        prepareCalls.push(args);
        return { coldStart: true, memoryPolicy: { id: "d0", argv: "--lowvram", source: "system-stats", detail: null, observedAt: "2026-09-26T12:00:00.000Z" } };
      },
      queue: async (_source, _compilation, options) => {
        await options.beforeSubmit?.();
        return { promptId: job.id, number: 1 };
      },
      observe: async () => ({ state: "terminal", status: { phase: "completed", output: null, error: null, queuePosition: -1 } }),
      history: async () => ({
        [job.id]: {
          prompt: [1, job.id, jobs.getJob(job.id).result.workflowPackageSubmission.candidateGraph],
          outputs: { "1001": { images: [output], animated: [true] } },
          status: { completed: true, status_str: "success", messages: [] },
        },
      }),
      identifyArtifact: async () => ({ sha256: "d".repeat(64), byteLength: 9_000_000 }),
      free: async () => undefined,
      recordAttempt: () => true,
      finalizeAttempt: () => undefined,
      recordExecutedWorkflow: () => undefined,
    },
  );
  assert.equal(outcome, "settled");
  assert.equal(jobs.getJob(job.id).status, "succeeded");
  const [engine, , , options] = prepareCalls[0];
  assert.equal(engine, "ltx");
  assert.deepEqual(options.render, { workload: "clip", runId: job.id, projectId: "__library__", shotId: null, packageId: job.payload.package.artifactId }, "the planner is released as for a clip");
  assert.equal(options.forceUnload, true, "every Lab load is a clean handoff");
  assert.ok(manifestLoadsBf16LtxTransformer(options.modelManifest), "the guardian is handed the BF16 manifest it refuses under --gpu-only");
  assert.ok(options.minFreeBytes > 0, "and the BF16 floor");

  const listing = store.readLabRun(job.id);
  assert.equal(listing.output.mediaKind, "video");
  assert.deepEqual(listing.output.ref, output);
  assert.equal(listing.memoryPolicy.id, "d0");
  const recipe = labRecipeFromReceipt(readGenerationReceipt(job.id), { comfyMemoryPolicy: listing.memoryPolicy });
  assert.equal(recipe.graphSource, "executed");
  assert.equal(recipe.prompt, PROMPT);
  assert.deepEqual(
    recipe.seeds.map((seed) => [seed.nodeId, seed.value]),
    [["1025", 31337], ["1109", 42]],
    "both noise seeds, the stage-2 one included, read from the executed graph",
  );
  const samplers = recipe.sampling.filter((fact) => fact.classType === "KSamplerSelect").map((fact) => [fact.nodeId, fact.literals.sampler_name]);
  assert.deepEqual(samplers, [["1024", "euler_ancestral"], ["1113", "euler"]]);
  assert.ok(recipe.weights.some((fact) => fact.literals.unet_name === "ltx-2.5-22b-distilled-transformer-bf16.safetensors"));
  assert.ok(recipe.bindings.some((binding) => binding.slot === "stage2Sampler" && binding.value === "euler" && binding.path.join(".") === "1113.inputs.sampler_name"));
});

test("a dev (guided) Run compiles the negative's exact bytes and the chosen CFGs, and the guardian is handed the dev manifest with the d0 floor", async () => {
  await drainQueue();
  const start = await picture({ r: 30, g: 90, b: 150 });
  const negative = "pc game, console game, video game, cartoon, childish, ugly";
  const [admitted] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v",
    packageId: packages.LTX25_LAB_DEV_I2V_PACKAGE_ID,
    expectedRevision: revision(packages.LTX25_LAB_DEV_I2V_PACKAGE_ID),
    prompt: PROMPT,
    negativePrompt: negative,
    inputs: [start.sha256],
    slotValues: { ...GEOMETRY, stage1VideoCfg: 4, stage1AudioCfg: 7 },
    seeds: [2718],
  }), NO_KICK);
  const graph = candidateGraph(admitted.runId);
  assert.equal(sha(graph["1007"].inputs.text), sha(PROMPT), "the prompt's exact bytes");
  assert.equal(graph["1008"].inputs.text, negative, "the negative's exact bytes, live in stage 1");
  assert.equal(graph["1022"].class_type, "LTXVDualCFGGuider");
  assert.equal(graph["1022"].inputs.video_cfg, 4);
  assert.equal(graph["1022"].inputs.audio_cfg, 7);
  assert.equal(graph["1027"].inputs.steps, 20, "a lever left out takes the package's own (vendor) literal");
  assert.equal(graph["1114"].inputs.strength_model, 0.5);
  assert.equal(graph["1115"].inputs.scale, 0);
  assert.equal(graph["1002"].inputs.unet_name, "ltx-2.5-22b-dev-transformer-comfy-int8-convrot.safetensors");
  /* A dev lever outside its rule is refused by name before any Run exists. */
  await assert.rejects(lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId: packages.LTX25_LAB_DEV_I2V_PACKAGE_ID, expectedRevision: revision(packages.LTX25_LAB_DEV_I2V_PACKAGE_ID),
    prompt: "x", inputs: [start.sha256], slotValues: { ...GEOMETRY, stage1Steps: 4 }, seeds: [1],
  }), NO_KICK), /Stage-1 steps \(dev\) must be between 8 and 60/);
  /* And a dev lever sent to a distilled package binds nowhere, so it is refused. */
  await assert.rejects(lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId: packages.LTX25_LAB_I2V_PACKAGE_ID, expectedRevision: revision(packages.LTX25_LAB_I2V_PACKAGE_ID),
    prompt: "x", inputs: [start.sha256], slotValues: { ...GEOMETRY, stage1VideoCfg: 3 }, seeds: [1],
  }), NO_KICK), /declares no slot for stage1VideoCfg/);

  const job = jobs.getJob(admitted.runId);
  const name = `lab-dev-${randomUUID()}`;
  const generation = jobs.bootWorkerGeneration(name);
  const claimed = jobs.claimNextGpuJob({ workerName: name, owner: name, generation, leaseMs: 30_000 });
  assert.equal(claimed?.id, job.id);
  const prepareCalls = [];
  const outcome = await worker.runWorkflowPackageJob(
    claimed,
    { workerName: name, owner: name, generation, leaseMs: 30_000, heartbeatMs: 60_000, cleanupLeaseMs: 120_000, observationWaitMs: 0 },
    {
      reserveGpu: () => ({
        admitted: true,
        lease: { initialOwnerId: name, currentOwnerId: name, attachedPromptId: null, handoff() {}, accept() {}, abortUnaccepted() { return true; }, renew() { return true; }, release() {} },
      }),
      inspectQueue: async () => ({ safe: true }),
      verifyModels: async (manifest) => ({
        manifestSha256: manifest.manifestSha256,
        verifiedAt: "2026-09-26T12:00:00.000Z",
        artifacts: manifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({ role, locator, byteLength, sha256 })),
      }),
      prepare: async (...args) => {
        prepareCalls.push(args);
        /* The guardian refuses here (studio, not opted in): nothing is submitted. */
        throw new Error("refused for the test");
      },
      queue: async () => assert.fail("nothing is submitted when the guardian refuses"),
      observe: async () => assert.fail("no observation"),
      history: async () => ({}),
      identifyArtifact: async () => assert.fail("no artifact"),
      free: async () => undefined,
      recordAttempt: () => true,
      finalizeAttempt: () => undefined,
      recordExecutedWorkflow: () => undefined,
    },
  );
  assert.equal(outcome, "settled", "the refused Run is settled, as a failure");
  assert.equal(jobs.getJob(job.id).status, "failed");
  assert.match(jobs.getJob(job.id).lastError ?? "", /refused for the test/);
  const [engine, , , options] = prepareCalls[0];
  assert.equal(engine, "ltx");
  assert.ok(manifestLoadsDevLtxWithDistilledLora(options.modelManifest), "the guardian is handed the dev manifest its requirement row reads");
  assert.equal(options.modelManifest.manifestSha256, packages.LTX25_LAB_DEV_MODEL_MANIFEST_SHA256);
  assert.equal(options.minFreeBytes, SPARK_LTX_BF16_MIN_FREE_BYTES, "and the guardian's own d0 floor");
  assert.equal(options.forceUnload, true);
});

test("Reproduce and Change one thing refuse by name when today's code would bind the parent's own recipe differently", async () => {
  const start = await picture({ r: 90, g: 40, b: 10 });
  const request = (extra = {}) => contract.parseLabRunRequest({
    mode: "i2v",
    packageId: "ltx25-i2v-two-stage",
    expectedRevision: revision("ltx25-i2v-two-stage"),
    prompt: "a door opens",
    inputs: [start.sha256],
    slotValues: GEOMETRY,
    seeds: [5],
    ...extra,
  });
  const [parent] = await lab.admitLabRuns(request(), NO_KICK);
  const stored = jobs.getJob(parent.runId);
  assert.equal(stored.payload.bindings.find((binding) => binding.slotId === "referenceLongestSide").value, 1920);
  /* The same Run as it would read had it been admitted under an earlier derivation of the keyframe resize. */
  const earlier = structuredClone(stored);
  earlier.payload.bindings.find((binding) => binding.slotId === "referenceLongestSide").value = 1536;
  const getJob = (id) => (id === parent.runId ? earlier : jobs.getJob(id));
  const before = jobs.listActiveWorkflowPackageJobs().length;
  await assert.rejects(lab.reproduceLabRun(parent.runId, { ...NO_KICK, getJob }), (error) => {
    assert.equal(error.status, 409);
    assert.match(error.message, /^Reproduce refuses: referenceLongestSide was 1536, would now bind 1920\./);
    assert.match(error.message, /never substitutes a setting/);
    return true;
  });
  await assert.rejects(
    lab.admitLabRuns(request({ seeds: [6], parentRunId: parent.runId, variedKnob: "seed" }), { ...NO_KICK, getJob }),
    /Change one thing refuses: referenceLongestSide was 1536, would now bind 1920\./,
  );
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "a refused Reproduce or variant leaves no Run behind");
  /* The Run as it really was stored reproduces, and varies, exactly. */
  const child = await lab.reproduceLabRun(parent.runId, NO_KICK);
  assert.equal(jobs.getJob(child.runId).payload.bindings.find((binding) => binding.slotId === "referenceLongestSide").value, 1920);
  const [variant] = await lab.admitLabRuns(request({ seeds: [6], parentRunId: parent.runId, variedKnob: "seed" }), NO_KICK);
  assert.ok(variant.runId);
});
