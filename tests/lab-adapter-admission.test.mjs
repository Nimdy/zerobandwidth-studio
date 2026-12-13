/**
 * AN ADAPTER IN A LAB RUN, THROUGH THE REAL SAGA (2026-09-28, #181 Phase 3).
 *
 * Against the real catalog, templates, adapter registry, ledger, receipts and
 * worker (ComfyUI and the GPU stubbed at the worker's own seams):
 *
 * - a Run naming a registered adapter compiles the adapter fork with its
 *   content-addressed name at node 2201, and the payload, the compilation and
 *   the receipt all carry ONE composed manifest: the catalog's rows plus the
 *   adapter's; the worker verifies that manifest's bytes and hands it to the
 *   guardian; the recipe reads the adapter back from what executed;
 * - the trigger is REFUSED, never appended: words without it (or with it in
 *   another case, or inside another word) are a 400 and no Run exists;
 * - a retired, revoked or unregistered adapter admits no new Run, and a
 *   Reproduce of a Run whose adapter was retired refuses by name;
 * - Change one thing on the strength is one knob, and Compare names it;
 * - the INT8 and BF16 adapter forks are precision twins whose compiled graphs
 *   differ only in their weight loaders;
 * - an adapter cannot be revoked under a Run that names it (the worker could
 *   not rebuild that Run after a restart): it is retired first;
 * - a ladder steps the strength, the adapter and the precision twin, each one
 *   knob, and refuses before any Run an arm or base a new Run could not use.
 *
 * Break-tested 2026-09-28, each restored: making labAdapterAdmissionRefusal
 * answer null admits the Run without its trigger (and the retired one);
 * returning the catalog's manifest from labRunModelManifest makes admission
 * refuse the payload against the compiled manifest, failing every test that
 * admits an adapter Run;
 * comparing Reproduce against the catalog's manifest refuses every adapter
 * Reproduce ("the weights ... are not the weights this Run loaded"); dropping
 * the active-Run check lets an adapter be revoked under its queued Run;
 * dropping the ladder planner's two adapter checks plans a ladder whose arm
 * names an adapter the base's words do not call, and one on a retired base.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const jobs = await import("@/lib/projects/gpu-job-store");
const worker = await import("@/lib/projects/workflow-package-job-server");
const adapterStore = await import("@/lib/adapters/adapter-store");
const { adapterLocator, adapterLoraName } = await import("@/lib/adapters/adapter-registry");
const adapterPackages = await import("@/lib/comfy/ltx25-lab-adapter-packages");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { labRecipeFromReceipt } = await import("@/lib/lab/lab-recipe");
const { compareLabRecipes } = await import("@/lib/lab/lab-compare");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { labLadderGraphDifferences, labLadderArmRefusal, labPrecisionTwin, LAB_LADDER_PACKAGE_KNOB } = await import("@/lib/lab/lab-ladder-plan");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { manifestLoadsBf16LtxTransformer, manifestLoadsDevLtxWithDistilledLora } = await import("@/lib/lab/comfy-runtime-policy");
const { labPackageBinding } = await import("@/lib/lab/lab-package-bindings");
const { changeAdapterState } = await import("@/lib/adapters/adapter-state-server");
const ladders = await import("@/lib/lab/lab-ladder-server");

const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const GEOMETRY = { width: 1280, height: 704, durationSeconds: 5, fps: 24 };
const T2V = adapterPackages.LTX25_LAB_T2V_ADAPTER_PACKAGE_ID;
const revision = (packageId) => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === packageId);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
};

let fill = 0;
function registerAdapter(overrides = {}) {
  fill += 1;
  const sha256 = fill.toString(16).padStart(2, "0").repeat(32);
  const at = "2026-09-28T12:00:00.000Z";
  return adapterStore.insertAdapter({
    sha256,
    byteLength: 327_287_760,
    locator: adapterLocator(sha256),
    subject: "Bandwidth",
    engineFamily: "ltx25-22b",
    baseSha256: "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b",
    trigger: "bndwdth",
    licence: "ltx-2.x-community",
    state: "candidate",
    stateReason: "imported",
    stateChangedAt: at,
    provenance: { path: "ai-toolkit/runs/smoke-int8convrot-f1/smoke-int8convrot-f1.safetensors", trainingRunId: "smoke-int8convrot-f1", checkpointStep: 30, datasetSha256: null, recipeSha256: null },
    header: { headerLength: 132040, tensors: 960, ranks: [32], dtypes: ["BF16"], targets: 480, audioTargets: 0, metadata: {} },
    keyMap: { source: "test", bases: [] },
    importedAt: at,
    ...overrides,
  });
}

const request = (adapter, extra = {}) => contract.parseLabRunRequest({
  mode: "t2v",
  packageId: T2V,
  expectedRevision: revision(T2V),
  prompt: "bndwdth walks through the rain under a neon sign",
  inputs: [],
  slotValues: { ...GEOMETRY, adapter: adapterLoraName(adapter.sha256), adapterStrength: 1 },
  seeds: [101],
  ...extra,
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

test("an adapter Run carries one composed manifest from admission to the worker, the guardian and the receipt", async () => {
  await drainQueue();
  const adapter = registerAdapter();
  const [admitted] = await lab.admitLabRuns(request(adapter), NO_KICK);
  const job = jobs.getJob(admitted.runId);
  const base = WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === T2V).modelManifest;
  const composed = job.payload.modelManifest;
  assert.deepEqual(composed.artifacts.slice(0, -1), base.artifacts, "the catalog's rows, unchanged");
  assert.deepEqual(composed.artifacts.at(-1), {
    role: "subject-adapter",
    locator: `loras/cockpit/${adapter.sha256}.safetensors`,
    byteLength: 327_287_760,
    sha256: adapter.sha256,
    uses: [{ nodeId: "2201", classType: "LoraLoaderModelOnly", input: "lora_name" }],
  });
  assert.equal(composed.manifestSha256, stableJsonSha256({ version: 1, artifacts: composed.artifacts }));
  const receipt = readGenerationReceipt(job.id);
  assert.deepEqual(receipt.links["workflow-package"].latestEvent.payload.modelManifest, composed, "the receipt records the composed manifest");
  const graph = receipt.links["submitted-graph"].latestEvent.payload.candidateGraph;
  assert.equal(graph["2201"].inputs.lora_name, `cockpit/${adapter.sha256}.safetensors`);
  assert.equal(graph["2201"].inputs.strength_model, 1);
  assert.equal(graph["1007"].inputs.text, "bndwdth walks through the rain under a neon sign", "the words, exactly as typed: nothing added");

  const name = `lab-adapter-${randomUUID()}`;
  const generation = jobs.bootWorkerGeneration(name);
  const claimed = jobs.claimNextGpuJob({ workerName: name, owner: name, generation, leaseMs: 30_000 });
  assert.equal(claimed?.id, job.id);
  const verified = [];
  const prepareCalls = [];
  const output = { filename: `${job.id}_00001_.mp4`, subfolder: `video/lab/${job.id}`, type: "output" };
  const outcome = await worker.runWorkflowPackageJob(
    claimed,
    { workerName: name, owner: name, generation, leaseMs: 30_000, heartbeatMs: 60_000, cleanupLeaseMs: 120_000, observationWaitMs: 0 },
    {
      reserveGpu: () => ({
        admitted: true,
        lease: { initialOwnerId: name, currentOwnerId: name, attachedPromptId: null, handoff() {}, accept() {}, abortUnaccepted() { return true; }, renew() { return true; }, release() {} },
      }),
      inspectQueue: async () => ({ safe: true }),
      verifyModels: async (manifest) => {
        verified.push(manifest);
        return {
          manifestSha256: manifest.manifestSha256,
          verifiedAt: "2026-09-28T12:00:00.000Z",
          artifacts: manifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({ role, locator, byteLength, sha256 })),
        };
      },
      prepare: async (...args) => {
        prepareCalls.push(args);
        return { coldStart: true, memoryPolicy: { id: "studio", argv: "--gpu-only", source: "system-stats", detail: null, observedAt: "2026-09-28T12:00:00.000Z" } };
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
      identifyArtifact: async () => ({ sha256: "e".repeat(64), byteLength: 9_000_000 }),
      free: async () => undefined,
      recordAttempt: () => true,
      finalizeAttempt: () => undefined,
      recordExecutedWorkflow: () => undefined,
    },
  );
  assert.equal(outcome, "settled");
  assert.equal(jobs.getJob(job.id).status, "succeeded");
  assert.ok(verified.length >= 1, "the worker verifies the model bytes before it prepares the engine (and again before it submits)");
  for (const manifest of verified) assert.deepEqual(manifest, composed, "the worker re-hashes the adapter with every other model file");
  assert.deepEqual(prepareCalls[0][3].modelManifest, composed, "and the guardian is handed the manifest the Run loads");
  assert.equal(manifestLoadsBf16LtxTransformer(composed), false, "an INT8 adapter Run is not a BF16 load to the guardian");
  assert.equal(manifestLoadsDevLtxWithDistilledLora(composed), false, "nor a dev one: the adapter's role is its own");
  const bf16 = contract.labRunModelManifest(
    { slotValues: { adapter: adapterLoraName(adapter.sha256) } },
    labPackageBinding("t2v", adapterPackages.LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID).binding,
  );
  assert.equal(manifestLoadsBf16LtxTransformer(bf16), true, "its BF16 twin's composed manifest still reads as BF16, so the guardian moves ComfyUI to d0 for it");
  const recipe = labRecipeFromReceipt(readGenerationReceipt(job.id));
  assert.equal(recipe.graphSource, "executed");
  assert.ok(recipe.weights.some((fact) => fact.classType === "LoraLoaderModelOnly" && fact.literals.lora_name === `cockpit/${adapter.sha256}.safetensors` && fact.literals.strength_model === 1));
  assert.ok(recipe.bindings.some((binding) => binding.slot === "adapter" && binding.value === `cockpit/${adapter.sha256}.safetensors` && binding.path.join(".") === "2201.inputs.lora_name"));
});

test("the trigger is refused, never appended: missing, in another case or inside a word, and no Run exists", async () => {
  const adapter = registerAdapter();
  const before = jobs.listActiveWorkflowPackageJobs().length;
  for (const prompt of ["a woman walks through the rain", "Bndwdth walks through the rain", "bndwdthx walks through the rain"]) {
    await assert.rejects(lab.admitLabRuns(request(adapter, { prompt, seeds: [1, 2] }), NO_KICK), (error) => {
      assert.equal(error.status, 400, prompt);
      assert.match(error.message, /answers to "bndwdth"/);
      assert.match(error.message, /never adds it/);
      return true;
    });
  }
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "no Run behind any refusal");
  const [ok] = await lab.admitLabRuns(request(adapter, { prompt: "rain on the glass; bndwdth's reflection", seeds: [3] }), NO_KICK);
  assert.equal(jobs.getJob(ok.runId).payload.bindings.find((binding) => binding.slotId === "prompt").value, "rain on the glass; bndwdth's reflection");
});

test("a retired, revoked or unregistered adapter admits no new Run; Reproduce of a Run whose adapter retired refuses by name", async () => {
  const kept = registerAdapter();
  const [parent] = await lab.admitLabRuns(request(kept, { seeds: [55] }), NO_KICK);
  const child = await lab.reproduceLabRun(parent.runId, NO_KICK);
  assert.deepEqual(jobs.getJob(child.runId).payload.modelManifest, jobs.getJob(parent.runId).payload.modelManifest, "Reproduce loads the same composed manifest");

  adapterStore.setAdapterState(kept.sha256, "retired", "superseded by v2");
  await assert.rejects(lab.admitLabRuns(request(kept, { seeds: [56] }), NO_KICK), (error) => {
    assert.equal(error.status, 409);
    assert.match(error.message, /is retired \(superseded by v2\); a new Run may name only a candidate or available adapter/);
    return true;
  });
  await assert.rejects(lab.reproduceLabRun(parent.runId, NO_KICK), /retired/);

  const revoked = registerAdapter();
  adapterStore.setAdapterState(revoked.sha256, "revoked", "trained on the wrong set");
  await assert.rejects(lab.admitLabRuns(request(revoked), NO_KICK), /is revoked/);
  await assert.rejects(lab.admitLabRuns(request({ sha256: "f".repeat(64) }), NO_KICK), /No adapter ffffffffffff is registered/);
  await assert.rejects(
    lab.admitLabRuns(contract.parseLabRunRequest({
      mode: "t2v", packageId: T2V, expectedRevision: revision(T2V), prompt: "bndwdth", inputs: [],
      slotValues: GEOMETRY, seeds: [1],
    }), NO_KICK),
    /choose a registered adapter/,
    "an adapter fork without an adapter is refused by its own rule",
  );
});

test("Change one thing on the strength is one knob, and Compare names it", async () => {
  const adapter = registerAdapter();
  const [parent] = await lab.admitLabRuns(request(adapter, { seeds: [77] }), NO_KICK);
  const [variant] = await lab.admitLabRuns(request(adapter, {
    seeds: [77],
    slotValues: { ...GEOMETRY, adapter: adapterLoraName(adapter.sha256), adapterStrength: 0.5 },
    parentRunId: parent.runId,
    variedKnob: "slot:adapterStrength",
  }), NO_KICK);
  const recipe = (runId) => labRecipeFromReceipt(readGenerationReceipt(runId));
  const comparison = compareLabRecipes(recipe(parent.runId), recipe(variant.runId));
  assert.equal(comparison.verdict, "controlled", comparison.label);
  assert.deepEqual(comparison.differences.map((difference) => [difference.knob, difference.a, difference.b]), [["slot:adapterStrength", "1", "0.5"]]);
  const other = registerAdapter({ subject: "Zero", trigger: "bndwdth" });
  const [swapped] = await lab.admitLabRuns(request(other, { seeds: [77] }), NO_KICK);
  const swap = compareLabRecipes(recipe(parent.runId), recipe(swapped.runId));
  assert.equal(swap.verdict, "controlled", swap.label);
  assert.deepEqual(swap.differences.map((difference) => difference.knob), ["slot:adapter"], "a different adapter is one knob, named");
});

test("the INT8 and BF16 adapter forks are precision twins whose graphs differ only in their weight loaders", async () => {
  for (const [int8, bf16] of [
    [adapterPackages.LTX25_LAB_T2V_ADAPTER_PACKAGE_ID, adapterPackages.LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID],
    [adapterPackages.LTX25_LAB_I2V_ADAPTER_PACKAGE_ID, adapterPackages.LTX25_LAB_I2V_BF16_ADAPTER_PACKAGE_ID],
  ]) {
    assert.equal(labPrecisionTwin(int8), bf16);
    assert.equal(labPrecisionTwin(bf16), int8);
    const resolver = (sha256) => ({ sha256, byteLength: 1, state: "available", engineFamily: "ltx25-22b" });
    const graphs = [];
    for (const id of [int8, bf16]) {
      const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === id);
      const bindings = entry.declaredSlots.map((slot) => ({
        slotId: slot.id,
        value: slot.id === "adapter" ? `cockpit/${"a".repeat(64)}.safetensors` : slot.valueKind === "text" ? "t" : slot.valueKind === "number" ? 0.5 : 512,
      }));
      graphs.push({ graph: (await compileWorkflowPackage({ artifactId: id, expectedRevisionId: revision(id), bindings }, { adapterResolver: resolver })).workflow, slots: entry.declaredSlots });
    }
    const differences = labLadderGraphDifferences(graphs[0], graphs[1], new Set(["outputPrefix"]));
    assert.deepEqual(differences, ["graph:1002.unet_name", "graph:1005.clip_name"], `${int8}: only the transformer and the text encoder`);
    assert.equal(labLadderArmRefusal({
      arm: { knob: LAB_LADDER_PACKAGE_KNOB, label: "BF16" },
      differences,
      derivedSlotIds: new Set(),
      classOf: (nodeId) => graphs[0].graph[nodeId]?.class_type ?? null,
    }), null, "a ladder's precision arm admits it");
  }
});

test("revoking is refused while a Run that names the adapter is active; retire it, let the Run settle, then revoke", async () => {
  await drainQueue();
  const adapter = registerAdapter();
  const [admitted] = await lab.admitLabRuns(request(adapter, { seeds: [909] }), NO_KICK);
  assert.throws(() => changeAdapterState(adapter.sha256, "revoked", "bad data"), (error) => {
    assert.equal(error.status, 409);
    assert.match(error.message, new RegExp(`still active \\(${admitted.runId.slice(0, 8)}\\)`));
    assert.match(error.message, /Retire it now/);
    return true;
  });
  assert.equal(adapterStore.readAdapter(adapter.sha256).state, "candidate", "nothing changed");
  assert.equal(changeAdapterState(adapter.sha256, "retired", "bad data; its queued Run may finish").state, "retired");
  await drainQueue();
  assert.equal(changeAdapterState(adapter.sha256, "revoked", "bad data").state, "revoked", "revoked once no Run names it");
});

test("a ladder steps the adapter's strength and its precision twin, and refuses an adapter arm or base a new Run could not use", async () => {
  await drainQueue();
  const adapter = registerAdapter();
  const [base] = await lab.admitLabRuns(request(adapter, { seeds: [4242] }), NO_KICK);
  /* A finished base, as the planner requires (only the status is read as finished; the recipe is the admitted one). */
  const finished = (id) => (id === base.runId ? { ...jobs.getJob(id), status: "succeeded" } : jobs.getJob(id));
  const plan = (arms, extra = {}) => ladders.planLabLadder(ladders.parseLabLadderRequest({ baseRunIds: [base.runId], arms, extraSeeds: [] }), { getJob: finished, ...extra });
  const spec = await plan([
    { knob: "slot:adapterStrength", value: 0.5 },
    { knob: "package", value: adapterPackages.LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID },
  ]);
  assert.deepEqual(spec.verification.map((entry) => [entry.arm, entry.differences]), [
    [1, ["slot:adapterStrength"]],
    [2, ["graph:1002.unet_name", "graph:1005.clip_name"]],
  ]);

  const other = registerAdapter({ subject: "Zero", trigger: "zr0" });
  await assert.rejects(plan([{ knob: "slot:adapter", value: adapterLoraName(other.sha256) }]), /answers to "zr0"/, "the base's words do not carry the other adapter's trigger");
  const sameWord = registerAdapter({ subject: "Bandwidth v2", trigger: "bndwdth" });
  const swap = await plan([{ knob: "slot:adapter", value: adapterLoraName(sameWord.sha256) }]);
  assert.deepEqual(swap.verification.map((entry) => entry.differences), [["slot:adapter"]], "one adapter for another is one knob");
  /* 2026-11-15: an adapter arm is named by who and which save point, never by its file path (the Ladders page's "Which save point looks best?"). */
  assert.equal(swap.arms[1].label, "Bandwidth v2 · step 30 of run smoke-int8convrot-f1");

  changeAdapterState(adapter.sha256, "retired", "superseded");
  await assert.rejects(plan([{ knob: "slot:adapterStrength", value: 0.5 }]), /is retired/);
  await drainQueue();
});
