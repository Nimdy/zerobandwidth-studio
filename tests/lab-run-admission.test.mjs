/**
 * THE R&D LAB'S SPINE: pure, closed, receipted, reproducible.
 *
 * Driven through the real admission saga (`admitLabRuns`, `reproduceLabRun`),
 * the real catalog and templates, real receipts, a real input store and the
 * real ledger in the isolated database tests/setup.mjs gives every file. The
 * worker kick is a no-op here (no real worker runs), and the one Run taken
 * through the worker has its ComfyUI POST, history and guardian supplied.
 * Nothing reaches ComfyUI or a GPU.
 *
 * What each test holds, and what it was break-tested against (2026-09-26):
 *  - the prompt slot of the COMPILED GRAPH receives the request's exact bytes,
 *    for every image-mode package shape (words only, and an edit of pictures);
 *  - a request carrying characterId, projectId or styleContract is a 400 that
 *    names it (break: accept unknown keys, and the route admits);
 *  - a Lab Run is library-scoped and is its own resource;
 *  - Reproduce refuses a retired revision, drifted weights and a missing input
 *    by name and admits nothing (break: delete the revision check);
 *  - "change one thing" admits exactly one differing knob;
 *  - a Lab still releases the planner as a still (break: revert the
 *    `stillRender` line in the worker).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { register } from "node:module";

// The Lab routes import "next/server", which Node resolves only with its extension.
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith("http://127.0.0.1:9/")) throw new Error(`no ComfyUI in this test: ${url}`);
  return realFetch(url, init);
};
after(() => {
  globalThis.fetch = realFetch;
  process.env.COCKPIT_HARDWARE_PROFILE = previousProfile;
});

const sharp = (await import("sharp")).default;
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const bindings = await import("@/lib/lab/lab-package-bindings");
const store = await import("@/lib/lab/lab-store");
const inputs = await import("@/lib/lab/lab-inputs-server");
const { labRecipeFromReceipt } = await import("@/lib/lab/lab-recipe");
const jobs = await import("@/lib/projects/gpu-job-store");
const worker = await import("@/lib/projects/workflow-package-job-server");
const adapters = await import("@/lib/projects/workflow-package-resource-adapter");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { listRunRelationshipsForRun } = await import("@/lib/receipts/run-relationship-store");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const runsRoute = await import("@/app/api/lab/runs/route");

const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");

/* Deliberately awkward bytes: edges of whitespace, a newline, non-ASCII and words a composer would "fix". */
const PROMPT = "  A lamp flickers in an empty room;\nUse Image 1 as nothing — café neon, 夜.  ";

function revision(packageId) {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === packageId);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
}

function request(packageId, overrides = {}) {
  return {
    mode: "image",
    packageId,
    expectedRevision: revision(packageId),
    prompt: PROMPT,
    inputs: [],
    slotValues: { width: 1024, height: 576 },
    seeds: [424242],
    ...overrides,
  };
}

async function picture(rgb) {
  const bytes = await sharp({ create: { width: 64, height: 48, channels: 3, background: rgb } }).png().toBuffer();
  return inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
}

/** The prompt text the COMPILED graph carries, found through the package's own declared prompt slot. */
function boundPromptInCandidateGraph(runId, packageId) {
  const receipt = readGenerationReceipt(runId);
  const graph = receipt.links["submitted-graph"].latestEvent.payload.candidateGraph;
  const slot = WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === packageId).declaredSlots.find((candidate) => candidate.id === "prompt");
  let value = graph;
  for (const segment of slot.path) value = value[segment];
  return value;
}

test("the prompt slot of the compiled graph receives the request's exact bytes, words only and as an edit", async () => {
  const cases = [
    { packageId: "z-image-turbo", inputs: [] },
    { packageId: "flux2-klein-base-4b-card", inputs: [] },
    { packageId: "flux2-klein-base-4b-card-edit-two-reference", inputs: [(await picture({ r: 200, g: 10, b: 10 })).sha256, (await picture({ r: 10, g: 200, b: 10 })).sha256] },
    { packageId: "flux2-klein-4b-edit", inputs: [(await picture({ r: 10, g: 10, b: 200 })).sha256] },
  ];
  for (const entry of cases) {
    const [admitted] = await lab.admitLabRuns(contract.parseLabRunRequest(request(entry.packageId, { inputs: entry.inputs })), NO_KICK);
    const job = jobs.getJob(admitted.runId);
    assert.equal(job.status, "queued", entry.packageId);
    const bound = job.payload.bindings.find((binding) => binding.slotId === "prompt").value;
    assert.equal(sha(bound), sha(PROMPT), `${entry.packageId}: the payload binds the request's bytes`);
    assert.equal(sha(boundPromptInCandidateGraph(admitted.runId, entry.packageId)), sha(PROMPT), `${entry.packageId}: the compiled graph carries them`);
    assert.equal(job.payload.intent.promptSha256, sha(PROMPT));
    /* The pictures are the Run's own, content-addressed, each in its ordered role. */
    const receipt = readGenerationReceipt(admitted.runId);
    const byRole = Object.fromEntries(receipt.artifacts.inputs.map((binding) => [binding.role, binding.identity.sha256]));
    const roles = ["source-image", "second-source-image", "third-source-image"].slice(0, entry.inputs.length);
    assert.deepEqual(roles.map((role) => byRole[role]), entry.inputs);
    assert.equal(receipt.artifacts.inputs.length, entry.inputs.length);
  }
});

test("a request carrying a character, a project or a style contract is refused by name", async () => {
  for (const key of ["characterId", "projectId", "styleContract"]) {
    const response = await runsRoute.POST(new Request("http://localhost/api/lab/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...request("z-image-turbo"), [key]: "x" }),
    }));
    assert.equal(response.status, 400, key);
    const body = await response.json();
    assert.match(body.error, new RegExp(`no field for ${key}`));
  }
  assert.throws(() => contract.parseLabRunRequest({ ...request("z-image-turbo"), locationId: "l" }), /no field for locationId/);
});

test("a Lab Run is library-scoped and is its own resource", async () => {
  const [admitted] = await lab.admitLabRuns(contract.parseLabRunRequest(request("z-image-turbo", { seeds: [7] })), NO_KICK);
  const job = jobs.getJob(admitted.runId);
  assert.equal(job.projectId, "__library__");
  assert.equal(job.shotId, null);
  assert.equal(job.stage, null);
  assert.equal(job.resourceType, "lab-run");
  assert.equal(job.resourceId, job.id);
  const adapter = adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve("lab-run");
  assert.equal(adapter, adapters.LAB_RUN_WORKFLOW_PACKAGE_RESOURCE_ADAPTER);
  const payload = adapter.parsePayload(job.payload);
  const exact = { id: job.id, projectId: "__library__", shotId: null, stage: null, resourceType: "lab-run", resourceId: job.id };
  assert.doesNotThrow(() => adapter.assertRunIdentity(payload, exact));
  for (const drift of [{ projectId: "project-a" }, { shotId: "shot-a" }, { stage: "keyframe" }, { resourceId: randomUUID() }]) {
    assert.throws(() => adapter.assertRunIdentity(payload, { ...exact, ...drift }), /library|resource|identity/i, JSON.stringify(drift));
  }
  /* A payload whose prompt moved from its own source is not runnable. */
  const tampered = structuredClone(job.payload);
  tampered.bindings.find((binding) => binding.slotId === "prompt").value = `${PROMPT} masterpiece`;
  assert.throws(() => adapter.parsePayload(tampered), /differs from what its own source binds/);
  assert.equal(store.readLabRunForWorker(job.id).prompt, PROMPT, "the curation row keeps the exact bytes for search");
});

test("Reproduce refuses a retired revision, drifted weights and a missing input by name, and admits nothing", async () => {
  const input = await picture({ r: 1, g: 2, b: 3 });
  const [parent] = await lab.admitLabRuns(contract.parseLabRunRequest(request("flux2-klein-4b-edit", { inputs: [input.sha256], seeds: [99] })), NO_KICK);
  const before = jobs.listActiveWorkflowPackageJobs().length;
  const real = bindings.labPackageBinding;
  const moved = (patch) => (mode, packageId) => {
    const resolved = real(mode, packageId);
    return "binding" in resolved ? { binding: { ...resolved.binding, ...patch(resolved.binding) } } : resolved;
  };

  const retired = "flux2-klein-4b-edit@sha256:" + "0".repeat(64);
  await assert.rejects(
    lab.reproduceLabRun(parent.runId, { ...NO_KICK, packageBinding: moved(() => ({ revisionId: retired })) }),
    (error) => {
      assert.equal(error.status, 409);
      assert.match(error.message, new RegExp(`the revision ${revision("flux2-klein-4b-edit").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} is retired; the catalog now pins ${retired}`));
      assert.match(error.message, /never substitutes/);
      return true;
    },
  );
  await assert.rejects(
    lab.reproduceLabRun(parent.runId, { ...NO_KICK, packageBinding: moved((binding) => ({ modelManifest: { ...binding.modelManifest, manifestSha256: "f".repeat(64) } })) }),
    /Reproduce refuses: the weights .* are not the weights this Run loaded/,
  );
  await assert.rejects(
    lab.reproduceLabRun(parent.runId, { ...NO_KICK, resolveInput: async () => null }),
    new RegExp(`Reproduce refuses: Input 1 \\(${input.sha256.slice(0, 12)}\\) is not in the Lab input store`),
  );
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "no refused Reproduce left a Run behind");

  /* And an honest Reproduce is the identical recipe, recorded retry-of its parent. */
  const child = await lab.reproduceLabRun(parent.runId, NO_KICK);
  const parentJob = jobs.getJob(parent.runId);
  const childJob = jobs.getJob(child.runId);
  const strip = (payload) => {
    const clone = structuredClone(payload);
    delete clone.resource;
    delete clone.intent;
    clone.bindings = clone.bindings.filter((binding) => !["outputPrefix", "referenceImage"].includes(binding.slotId));
    return clone;
  };
  assert.deepEqual(strip(childJob.payload), strip(parentJob.payload), "same package, revision, manifest and bindings");
  assert.equal(childJob.payload.intent.seed, 99);
  assert.deepEqual(childJob.payload.intent.inputs, [input.sha256]);
  const edges = listRunRelationshipsForRun(child.runId);
  assert.deepEqual(edges.map((edge) => [edge.parentRunId, edge.relation]), [[parent.runId, "retry-of"]]);
});

test("change one thing admits exactly one differing knob, and labels the edge with it", async () => {
  const [base] = await lab.admitLabRuns(contract.parseLabRunRequest(request("z-image-turbo", { seeds: [5] })), NO_KICK);
  await assert.rejects(
    lab.admitLabRuns(contract.parseLabRunRequest(request("z-image-turbo", { seeds: [6], prompt: "something else", parentRunId: base.runId, variedKnob: "seed" })), NO_KICK),
    /changes 2 things \(prompt, seed\), not seed/,
  );
  await assert.rejects(
    lab.admitLabRuns(contract.parseLabRunRequest(request("z-image-turbo", { seeds: [5], parentRunId: base.runId, variedKnob: "seed" })), NO_KICK),
    /Nothing differs/,
  );
  const [variant] = await lab.admitLabRuns(
    contract.parseLabRunRequest(request("z-image-turbo", { seeds: [5], slotValues: { width: 1344, height: 576 }, parentRunId: base.runId, variedKnob: "slot:width" })),
    NO_KICK,
  );
  const row = store.readLabRunForWorker(variant.runId);
  assert.equal(row.relation, "variant-of");
  assert.equal(row.variedKnob, "slot:width");
  assert.deepEqual(listRunRelationshipsForRun(variant.runId).map((edge) => edge.relation), ["variant-of"]);
});

test("a Lab still releases the planner as a still, settles through its adapter, and its recipe reads what executed", async () => {
  /* Drain everything queued by earlier tests so the next claim is this Run. */
  for (const job of jobs.listActiveWorkflowPackageJobs()) jobs.failWorkflowPackageJobAdmission({ id: job.id, resourceType: job.resourceType, resourceId: job.resourceId }, "test drain");
  for (;;) {
    const name = `drain-${randomUUID()}`;
    const generation = jobs.bootWorkerGeneration(name);
    const stale = jobs.claimNextGpuJob({ workerName: name, owner: name, generation, leaseMs: 30_000 });
    if (!stale) break;
    jobs.updateJobStrict(stale.id, { status: "failed", lastError: "test drain", finishedAt: new Date().toISOString() }, { workerName: name, owner: name, generation });
  }
  const [admitted] = await lab.admitLabRuns(contract.parseLabRunRequest(request("z-image-turbo", { seeds: [31337] })), NO_KICK);
  const job = jobs.getJob(admitted.runId);
  const name = `lab-still-${randomUUID()}`;
  const generation = jobs.bootWorkerGeneration(name);
  const claimed = jobs.claimNextGpuJob({ workerName: name, owner: name, generation, leaseMs: 30_000 });
  assert.equal(claimed?.id, job.id);
  const output = { filename: "lab_00001_.png", subfolder: `lab/${job.id}`, type: "output" };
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
        return { coldStart: true, memoryPolicy: { id: "studio", argv: "--gpu-only", source: "system-stats", detail: null, observedAt: "2026-09-26T12:00:00.000Z" } };
      },
      queue: async (_source, compilation, options) => {
        await options.beforeSubmit?.();
        return { promptId: job.id, number: 1 };
      },
      observe: async () => ({ state: "terminal", status: { phase: "completed", output: null, error: null, queuePosition: -1 } }),
      history: async () => ({
        [job.id]: {
          prompt: [1, job.id, jobs.getJob(job.id).result.workflowPackageSubmission.candidateGraph],
          outputs: { "9": { images: [output] } },
          status: { completed: true, status_str: "success", messages: [] },
        },
      }),
      identifyArtifact: async () => ({ sha256: "e".repeat(64), byteLength: 4_096 }),
      free: async () => undefined,
      recordAttempt: () => true,
      finalizeAttempt: () => undefined,
      recordExecutedWorkflow: () => undefined,
    },
  );
  assert.equal(outcome, "settled");
  assert.equal(jobs.getJob(job.id).status, "succeeded");
  assert.deepEqual(prepareCalls[0][3].render, { workload: "still", runId: job.id, projectId: "__library__", shotId: null, packageId: job.payload.package.artifactId });
  assert.equal(prepareCalls[0][3].forceUnload ?? false, false, "on the DGX Spark (models stay resident) an INT8 Lab load takes the warm path; the guardian still frees when the host is short");
  /* Where models do not stay resident (the 5090), every Lab load is still a clean handoff (2026-11-12). */
  const labAdapter = adapters.LAB_RUN_WORKFLOW_PACKAGE_RESOURCE_ADAPTER;
  const labPayload = labAdapter.parsePayload(jobs.getJob(job.id).payload);
  const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
  const profileBefore = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = "rtx5090";
  resetRuntimePolicyCache();
  try {
    assert.equal(labAdapter.enginePreparation(labPayload).forceUnload, true, "the 5090 keeps its clean handoff");
  } finally {
    process.env.COCKPIT_HARDWARE_PROFILE = profileBefore;
    resetRuntimePolicyCache();
  }
  assert.equal(labAdapter.enginePreparation(labPayload).forceUnload, false);

  const listing = store.readLabRun(job.id);
  assert.ok(listing.settledAt, "the adapter settled the curation row");
  assert.deepEqual(listing.output.ref, output);
  assert.equal(listing.memoryPolicy.id, "studio");

  const recipe = labRecipeFromReceipt(readGenerationReceipt(job.id), { comfyMemoryPolicy: listing.memoryPolicy });
  assert.equal(recipe.graphSource, "executed");
  assert.equal(recipe.prompt, PROMPT);
  assert.equal(recipe.packageId, "z-image-turbo");
  assert.deepEqual(recipe.seeds.map((seed) => seed.value), [31337], "the seed read back from the executed graph");
  assert.ok(recipe.weights.some((fact) => fact.literals.unet_name === "z_image_turbo_bf16.safetensors"));
  assert.ok(recipe.sampling.some((fact) => fact.classType === "KSampler" && fact.literals.steps === 8 && fact.literals.cfg === 1));
  assert.equal(recipe.outputs[0].sha256, "e".repeat(64));
  assert.equal(recipe.memoryPolicy.id, "studio");
});
