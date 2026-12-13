/**
 * ONE GUARDIAN REFUSES BF16 LTX WHERE IT CANNOT FIT (2026-09-26).
 *
 * The incident: the quality-ladder BF16 rung was admitted under the studio's
 * `--gpu-only`, passed the 32 GiB pre-load floor, and ComfyUI was OOM-killed
 * while the BF16 transformer loaded, the second time after 2026-09-14
 * (MEASURED_REFERENCE §8c). The floor is read BEFORE the load; the memory
 * policy is what decides whether the load can ever fit, and it is a property
 * of the running ComfyUI read from its own launch flags.
 *
 * Driven through the real `prepareEngine` and, for the Run-level case, the
 * real generic worker with a real compiled BF16 package, receipt and ledger in
 * the isolated database. The fakes are ComfyUI's /queue (answered empty), its
 * launch flags, host memory, the planner service and the POST itself, which
 * is counted and must never be reached. Nothing here reaches a real service.
 *
 * Break-tested 2026-09-26: deleting the `if (refusal) { ... throw }` block in
 * `prepareEngine` makes the first test fail (the BF16 load resolves under
 * --gpu-only), and the Run-level test fail (the POST is reached).
 *
 * The worker names what the guardian throws as `guardian-refused` (the kind
 * the R&D Lab's ladders halt on). Break-tested 2026-09-26: removing the
 * try/catch around the guardian's prepare call in runWorkflowPackageJob
 * leaves the kind `runtime-failure`, and the Run-level test and the last test
 * fail.
 *
 * ON THE SPARK THE WORKER NOW OPTS IN TO A MEMORY-MODE SWITCH (later the same
 * day, the owner's authorization), so the Run-level cases go through the real
 * `switchComfyMemoryPolicy` against a fake unit and ComfyUI: a switch that
 * works admits the Run under d0 and records the switch; one whose flags never
 * change is refused as `guardian-refused` with the failed switch and its
 * rollback in the evidence. The first three tests call the guardian with no
 * opt-in, which is still today's refusal. Break-tested 2026-09-26: dropping
 * the refusal-evidence merge in the worker's catch fails the refused Run's
 * `switch.phase`; rethrowing from that catch leaves the Run unsettled.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs, { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(os.tmpdir(), "zb-bf16-guard-"));

// Spark's physical headroom reader uses /proc/meminfo directly. Keep the real
// parser, three-reading wait and guardian floor, but supply the same healthy
// host as readHostMemory below instead of depending on this test runner's RAM.
const realReadFileSync = fs.readFileSync;
let headroomReads = 0;
fs.readFileSync = function (file, ...args) {
  if (String(file) === "/proc/meminfo") {
    headroomReads += 1;
    return "MemTotal: 134217728 kB\nMemAvailable: 104857600 kB\nMemFree: 104857600 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n";
  }
  return Reflect.apply(realReadFileSync, this, [file, ...args]);
};
syncBuiltinESMExports();

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const realFetch = globalThis.fetch;
const comfyCalls = [];
globalThis.fetch = async (url, init) => {
  const text = String(url);
  if (text.startsWith("http://127.0.0.1:9/")) {
    const pathname = new URL(text).pathname;
    comfyCalls.push(pathname);
    if (pathname === "/queue") return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error(`this test answers ComfyUI's /queue only, not ${pathname}`);
  }
  return realFetch(url, init);
};
after(() => {
  fs.readFileSync = realReadFileSync;
  syncBuiltinESMExports();
  globalThis.fetch = realFetch;
  process.env.COCKPIT_HARDWARE_PROFILE = previousProfile;
  rmSync(scratch, { recursive: true, force: true });
});

const { resetRuntimePolicyCache, SPARK_LTX_BF16_MIN_FREE_BYTES } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const residency = await import("@/lib/projects/model-residency");
const { comfyMemoryPolicyFromArgv } = await import("@/lib/lab/comfy-runtime-policy");
const jobs = await import("@/lib/projects/gpu-job-store");
const worker = await import("@/lib/projects/workflow-package-job-server");
const adapters = await import("@/lib/projects/workflow-package-resource-adapter");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { prepareWorkflowPackageGenerationReceipt } = await import("@/lib/receipts/workflow-package");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const bf16 = await import("@/lib/comfy/ltx25-i2v-two-stage-bf16-package");
const int8 = await import("@/lib/comfy/ltx25-i2v-two-stage-package");
const runInputs = await import("@/lib/projects/workflow-package-run-inputs");
const { planWorkflowPackageRunInputLocator } = await import("@/lib/comfy/workflow-package-run-input-plan");
const { ComfyError } = await import("@/lib/comfy/client");
const server = await import("@/lib/lab/comfy-runtime-policy-server");
const { cockpitDb } = await import("@/lib/server/sqlite");

/** Each switch test starts with an empty switch journal (no hold from the one before). */
function cockpitDbClear() {
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = ?").run("comfy-memory-policy.switches");
}

const HOST_HEALTHY = () => ({ availableGb: 100, swapUsedGb: 0 });
const STUDIO = comfyMemoryPolicyFromArgv(["main.py", "--listen", "127.0.0.1", "--port", "8188", "--disable-cuda-malloc", "--gpu-only"]);
const D0 = comfyMemoryPolicyFromArgv(["main.py", "--disable-cuda-malloc", "--lowvram", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const D1 = comfyMemoryPolicyFromArgv(["main.py", "--disable-cuda-malloc", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);

function plannerSpy() {
  const calls = [];
  return { calls, release: async (render) => { calls.push(render); return { action: "already-down", waitedMs: 0 }; } };
}

test("the guardian refuses BF16 LTX under --gpu-only before the planner is touched or anything is freed", async () => {
  comfyCalls.length = 0;
  residency.markResidentEngine("z-image");
  const planner = plannerSpy();
  await assert.rejects(
    residency.prepareEngine("ltx", true, () => undefined, {
      modelManifest: bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
      readMemoryPolicy: async () => STUDIO,
      readHostMemory: HOST_HEALTHY,
      releasePlanner: planner.release,
    }),
    (error) => {
      assert.ok(error instanceof residency.Bf16MemoryPolicyRefusal);
      /* This file runs on the DGX Spark profile, where the guardian makes the switch and the sentence asks for no hand restart (2026-11-23). */
      assert.match(error.message, /BF16 LTX OOM-killed ComfyUI under --gpu-only on 2026-09-14 and 2026-09-26; on the DGX Spark the guardian switches ComfyUI to d0 itself before a BF16 Run its shot or Lab worker admits, and it did not switch for this load\./);
      assert.doesNotMatch(error.message, /restart ComfyUI under/);
      assert.equal(error.policy.id, "studio");
      return true;
    },
  );
  assert.deepEqual(planner.calls, [], "the planner was not stopped for a load that was refused");
  assert.deepEqual(comfyCalls, ["/queue"], "nothing was freed and nothing was loaded");
  assert.equal(residency.residentEngine(), "z-image", "the residency marker never moved to LTX");
});

test("an unreadable ComfyUI is refused for BF16 too: nothing is known about what fits", async () => {
  await assert.rejects(
    residency.prepareEngine("ltx", true, () => undefined, {
      modelManifest: bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
      readMemoryPolicy: async () => comfyMemoryPolicyFromArgv(null),
      readHostMemory: HOST_HEALTHY,
      releasePlanner: plannerSpy().release,
    }),
    /live policy is unknown/,
  );
});

test("d0 admits BF16, d1 admits it marked unmeasured, and INT8 under --gpu-only is admitted as always", async () => {
  const underD0 = await residency.prepareEngine("ltx", true, () => undefined, {
    modelManifest: bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
    readMemoryPolicy: async () => D0,
    readHostMemory: HOST_HEALTHY,
    releasePlanner: plannerSpy().release,
  });
  assert.equal(underD0.memoryPolicy.id, "d0");
  assert.equal(underD0.bf16LtxAdmission, "admitted");

  const underD1 = await residency.prepareEngine("ltx", true, () => undefined, {
    modelManifest: bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
    readMemoryPolicy: async () => D1,
    readHostMemory: HOST_HEALTHY,
    releasePlanner: plannerSpy().release,
  });
  assert.equal(underD1.bf16LtxAdmission, "admitted-unmeasured");

  const int8UnderStudio = await residency.prepareEngine("ltx", true, () => undefined, {
    modelManifest: int8.LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    readMemoryPolicy: async () => STUDIO,
    readHostMemory: HOST_HEALTHY,
    releasePlanner: plannerSpy().release,
  });
  assert.equal(int8UnderStudio.memoryPolicy.id, "studio", "the Spark records the policy for every load");
  assert.equal(int8UnderStudio.bf16LtxAdmission, undefined);
});

/* ------------------------------------------------ the Run, end to end */

const FIXTURE_RESOURCE = "bf16-guard-fixture";

function bf16Payload(resourceId, startImageSelector) {
  const sourceSnapshot = { fixture: "bf16-guard", resourceId };
  return {
    contractVersion: 2,
    evidenceEpoch: "generation-receipt-v1:bf16-guard-fixture:2026-09-26",
    resource: { type: FIXTURE_RESOURCE, id: resourceId, sourceSnapshot, sourceSha256: stableJsonSha256(sourceSnapshot) },
    intent: { fixture: true },
    recipe: { id: "bf16-guard-fixture", version: "1" },
    package: {
      artifactId: bf16.LTX25_I2V_TWO_STAGE_BF16_PACKAGE_ID,
      expectedRevisionId: `${bf16.LTX25_I2V_TWO_STAGE_BF16_PACKAGE_ID}@sha256:${bf16.LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256}`,
    },
    bindings: [
      { slotId: "prompt", value: "A lamp flickers in an empty room." },
      { slotId: "negativePrompt", value: "" },
      { slotId: "referenceImage", value: startImageSelector },
      { slotId: "seed", value: 424242 },
      { slotId: "width", value: 1920 },
      { slotId: "height", value: 1088 },
      { slotId: "durationSeconds", value: 5 },
      { slotId: "fps", value: 24 },
      { slotId: "keyframeStrength", value: 0.7 },
      { slotId: "inputCompression", value: 18 },
      { slotId: "referenceLongestSide", value: 1920 },
      { slotId: "outputPrefix", value: `video/bf16-guard/${resourceId}` },
    ],
    engine: "ltx",
    output: { role: "generated-clip", mediaKind: "video", cardinality: "one" },
    modelManifest: bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
  };
}

function fixtureAdapter(log) {
  return {
    resourceType: FIXTURE_RESOURCE,
    parsePayload: (value) => value,
    assertRunIdentity() {},
    sourceName: () => "BF16 guard fixture",
    claim: async () => ({ outcome: "already-owned" }),
    adopt: async () => ({ outcome: "adopted" }),
    fail: async ({ reason }) => {
      log.failures.push(reason);
      return { outcome: "failed", exactRunOwnerReleased: true };
    },
    telemetry: () => ({ kind: "workflow-package" }),
    /* The BF16 lane's own preparation: a clean handoff and the BF16 floor, as render-stage-server declares it. */
    enginePreparation: (payload) => ({ engine: payload.engine, skipFree: false, forceUnload: true, minFreeBytes: SPARK_LTX_BF16_MIN_FREE_BYTES }),
  };
}

/** Admit one real BF16 Run: staged start frame, compiled package, receipt, queued. */
async function admitBf16Run(registry) {
  const resourceId = randomUUID();
  const runId = randomUUID();
  /* The start frame is staged exactly as a real Run's is: content-addressed, Run-owned, receipted. */
  const bytes = Buffer.from(`bf16-guard start frame ${runId}\n`, "utf8");
  const sourcePath = path.join(scratch, `${runId}.png`);
  writeFileSync(sourcePath, bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const plan = planWorkflowPackageRunInputLocator({ runId, role: "start-image", ordinal: 0, sha256, extension: "png" });
  const staged = await runInputs.stageWorkflowPackageRunInput({
    runId, role: "start-image", ordinal: 0, mediaKind: "image", sourcePath, extension: "png",
    expectedSource: { sha256, byteLength: bytes.byteLength },
  });
  const payload = bf16Payload(resourceId, plan.selector);
  const compilation = await compileWorkflowPackage({
    artifactId: payload.package.artifactId,
    expectedRevisionId: payload.package.expectedRevisionId,
    bindings: payload.bindings,
  });
  const job = jobs.createWorkflowPackageJobAdmitting({
    id: runId,
    resourceType: FIXTURE_RESOURCE,
    resourceId,
    payload,
    initialize(created) {
      const receipt = prepareWorkflowPackageGenerationReceipt({
        runId: created.id,
        evidenceEpoch: payload.evidenceEpoch,
        rawIntent: payload.intent,
        resource: payload.resource,
        compilation,
        preparedInputArtifacts: [{
          role: "start-image", mediaKind: "image", cardinality: "one", slotId: "referenceImage",
          artifact: { sha256: staged.sha256, byteLength: staged.byteLength, locator: staged.locator },
        }],
      });
      runInputs.registerWorkflowPackageRunInputBundleInCurrentTransaction({ prepared: [staged], receiptEvents: receipt.events });
    },
  });
  await worker.reconcileWorkflowPackageAdmissions({ resourceAdapters: registry });
  assert.equal(jobs.getJob(job.id).status, "queued", "the Run was admitted normally; any refusal is the guardian's");
  return job;
}

/** Claim the next Run and execute it with the given guardian and POST. */
async function runClaimed(job, registry, { prepare, queue }) {
  const workerName = `bf16-guard-${randomUUID()}`;
  const generation = jobs.bootWorkerGeneration(workerName);
  const owner = `${workerName}-owner`;
  const claimed = jobs.claimNextGpuJob({ workerName, owner, generation, leaseMs: 30_000 });
  assert.equal(claimed?.id, job.id);
  const outcome = await worker.runWorkflowPackageJob(
    claimed,
    { workerName, owner, generation, leaseMs: 30_000, heartbeatMs: 60_000, cleanupLeaseMs: 120_000, observationWaitMs: 0 },
    {
      resourceAdapters: registry,
      reserveGpu: () => ({
        admitted: true,
        lease: { initialOwnerId: owner, currentOwnerId: owner, attachedPromptId: null, handoff() {}, accept() {}, abortUnaccepted() { return true; }, renew() { return true; }, release() {} },
      }),
      inspectQueue: async () => ({ safe: true }),
      verifyModels: async (manifest) => ({
        manifestSha256: manifest.manifestSha256,
        verifiedAt: "2026-09-26T14:33:00.000Z",
        artifacts: manifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({ role, locator, byteLength, sha256 })),
      }),
      prepare,
      queue,
      free: async () => undefined,
      recordAttempt: () => true,
      finalizeAttempt: () => undefined,
      recordExecutedWorkflow: () => undefined,
    },
  );
  return { outcome, workerName, owner, generation };
}

/*
 * THE SPARK SWITCHES RATHER THAN REFUSES (2026-09-26). The worker opts in to
 * a memory-mode switch, so a BF16 Run under --gpu-only restarts ComfyUI into
 * d0 through the real `switchComfyMemoryPolicy`. Its dependencies are a fake
 * unit and ComfyUI: `restart` says whether the exec changes the process's
 * flags ("switches") or only rewrites the unit ("unit-only", a ComfyUI that
 * will not take the new flags), with a rollback that restores studio.
 */
function switchRig(restart) {
  const state = { live: STUDIO, ownership: { setBy: "hand", switchId: null, unitPolicy: "studio" }, restarts: [], clock: Date.now() };
  state.deps = {
    profileId: () => "dgx-spark",
    probeUnit: async () => ({ ok: true, loadState: "loaded", activeState: "active", fragmentPath: null, output: "LoadState=loaded" }),
    claimedGpuJobIds: () => [],
    readPolicy: async () => state.live,
    readOwnership: () => state.ownership,
    assertQueueSafe: async () => undefined,
    runRestart: async (to, switchId, options) => {
      state.restarts.push({ to, requireUp: options.requireUp });
      state.ownership = { setBy: "cockpit", switchId, unitPolicy: to };
      if (restart === "switches" || !options.requireUp) state.live = to === "d0" ? D0 : STUDIO;
      return { ok: true, exitCode: 0, output: "READY=3" };
    },
    markResidencyCold: () => undefined,
    now: () => state.clock,
    sleep: async (ms) => {
      state.clock += ms;
    },
    pollMs: 2_000,
    verifyMs: 60_000,
    inFlightTtlMs: 5 * 60_000,
  };
  return state;
}

function guardianWith(log, rigState) {
  /* THE REAL GUARDIAN AND THE REAL SWITCH, with only their readings and the restart supplied. */
  return (engine, skipFree, assertLive, options) => residency.prepareEngine(engine, skipFree, assertLive, {
    ...options,
    readMemoryPolicy: async () => STUDIO,
    readUnitOwnership: () => ({ setBy: "hand", switchId: null, unitPolicy: "studio" }),
    readHostMemory: HOST_HEALTHY,
    releasePlanner: async (render) => { log.planner.push(render); return { action: "already-down", waitedMs: 0 }; },
    switchMemoryPolicy: (request) => server.switchComfyMemoryPolicy(request, rigState.deps),
  });
}

test("a BF16 Run under --gpu-only whose switch to d0 fails is refused by the guardian, never reaches ComfyUI, and is not re-admitted", async () => {
  cockpitDbClear();
  const log = { failures: [], queued: 0, planner: [] };
  const registry = adapters.defineWorkflowPackageResourceAdapters([fixtureAdapter(log)]);
  const job = await admitBf16Run(registry);
  comfyCalls.length = 0;
  const rigState = switchRig("unit-only");
  const run = await runClaimed(job, registry, {
    prepare: guardianWith(log, rigState),
    queue: async () => {
      log.queued += 1;
      throw new Error("the POST must never be reached");
    },
  });

  assert.equal(run.outcome, "settled");
  const settled = jobs.getJob(job.id);
  assert.equal(settled.status, "failed");
  assert.match(settled.lastError, /ComfyUI could not be switched to d0 for this Run: .*launch flags read studio/);
  assert.match(settled.lastError, /Nothing was loaded and nothing falls back to INT8/);
  assert.equal(log.queued, 0, "nothing was submitted to ComfyUI");
  assert.equal(log.planner.length, 1, "the planner is released before the switch, as before any clip");
  assert.deepEqual(rigState.restarts, [{ to: "d0", requireUp: true }, { to: "studio", requireUp: false }], "one switch, one rollback");
  assert.deepEqual(comfyCalls, ["/queue"], "no /free, no load");
  assert.equal(settled.result.workflowPackageSubmission, undefined, "no submission boundary was crossed");
  /* The refusal is NAMED as the guardian's, so an unattended ladder can stop on the kind rather than read the sentence. */
  assert.equal(settled.result.workflowPackageTerminalIntent.kind, "guardian-refused");
  assert.equal(settled.result.comfyMemoryPolicy.id, "studio", "and it records the memory policy the refusal rested on");
  assert.equal(settled.result.comfyMemoryPolicy.switch.phase, "failed", "and the switch that failed");
  assert.equal(settled.result.comfyMemoryPolicy.switch.rollback, "restored");
  /* A refusal is final for this Run: nothing else claims it, and nothing falls back to INT8. */
  assert.equal(jobs.claimNextGpuJob({ workerName: run.workerName, owner: run.owner, generation: run.generation, leaseMs: 30_000 }), null);
  assert.equal(settled.payload.package.artifactId, "ltx25-i2v-two-stage-bf16");
});

test("a BF16 Run under --gpu-only is switched to d0 before it loads, and its evidence records the switch", async () => {
  cockpitDbClear();
  const log = { failures: [], queued: 0, planner: [] };
  const registry = adapters.defineWorkflowPackageResourceAdapters([fixtureAdapter(log)]);
  const job = await admitBf16Run(registry);
  const rigState = switchRig("switches");
  const readsBeforePrepare = headroomReads;
  await runClaimed(job, registry, {
    prepare: guardianWith(log, rigState),
    /* Stop at the POST: the evidence must already be durable before anything is submitted. */
    queue: async () => {
      log.queued += 1;
      throw new ComfyError("fixture rejects the POST", 400);
    },
  });
  assert.deepEqual(rigState.restarts, [{ to: "d0", requireUp: true }]);
  assert.equal(log.queued, 1, "admitted and submitted under d0");
  assert.equal(headroomReads - readsBeforePrepare, 3, "the real Spark guardian confirmed three healthy physical-headroom readings");
  const evidence = jobs.getJob(job.id).result.comfyMemoryPolicy;
  assert.equal(evidence.id, "d0");
  assert.equal(evidence.bf16LtxAdmission, "admitted");
  assert.deepEqual({ from: evidence.switch.from, to: evidence.switch.to, phase: evidence.switch.phase, reason: evidence.switch.reason },
    { from: "studio", to: "d0", phase: "verified", reason: "bf16-ltx" });
  assert.equal(server.readComfyPolicySwitches().at(-1).jobId, job.id, "the journal names the Run it switched for");
});

test("the memory policy the guardian read is written into the Run's runtime evidence", async () => {
  const log = { failures: [], queued: 0, planner: [] };
  const registry = adapters.defineWorkflowPackageResourceAdapters([fixtureAdapter(log)]);
  const job = await admitBf16Run(registry);
  const seen = [];
  await runClaimed(job, registry, {
    prepare: async (engine, skipFree, assertLive, options) => {
      seen.push(options.modelManifest?.manifestSha256);
      return { coldStart: false, memoryPolicy: D1, bf16LtxAdmission: "admitted-unmeasured" };
    },
    /* Stop at the POST: the evidence must already be durable before anything is submitted. */
    queue: async () => {
      throw new ComfyError("fixture rejects the POST", 400);
    },
  });
  assert.deepEqual(seen, [bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST_SHA256], "the guardian was handed the verified manifest");
  const evidence = jobs.getJob(job.id).result.comfyMemoryPolicy;
  assert.notEqual(jobs.getJob(job.id).result.workflowPackageTerminalIntent?.kind, "guardian-refused", "a POST the guardian admitted is not the guardian's refusal");
  assert.equal(evidence.id, "d1");
  assert.equal(evidence.bf16LtxAdmission, "admitted-unmeasured");
  assert.equal(evidence.argv, D1.argv);
});

test("any refusal the guardian throws while it prepares the engine is named guardian-refused, and nothing is submitted", async () => {
  const log = { failures: [], queued: 0, planner: [] };
  const registry = adapters.defineWorkflowPackageResourceAdapters([fixtureAdapter(log)]);
  const job = await admitBf16Run(registry);
  const run = await runClaimed(job, registry, {
    /* The guardian's VRAM refusal, as prepareEngine throws it when a model stays resident. */
    prepare: async () => {
      throw new Error("GPU VRAM couldn't be freed for ltx (3GB free, needs ~32GB). A model is stuck resident.");
    },
    queue: async () => {
      log.queued += 1;
      throw new Error("the POST must never be reached");
    },
  });
  assert.equal(run.outcome, "settled");
  const settled = jobs.getJob(job.id);
  assert.equal(settled.status, "failed");
  assert.match(settled.lastError, /couldn't be freed/);
  assert.equal(settled.result.workflowPackageTerminalIntent.kind, "guardian-refused");
  assert.equal(settled.result.comfyMemoryPolicy, undefined, "only a policy refusal carries a policy");
  assert.equal(log.queued, 0);
});
