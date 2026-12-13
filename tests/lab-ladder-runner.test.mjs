/**
 * THE LADDER RUNNER'S DRY RUN (lab plan step 7).
 *
 * Every line of the runner is executed here, with ComfyUI stubbed at its
 * I/O seams: the generic worker's ComfyUI calls (POST, /queue, /history and
 * the memory identity snapshot) answer from this file, and the outputs it "renders" are
 * written into the sandbox output directory tests/setup.mjs gives this
 * process, never the real one. Everything else is real: the Lab admission
 * saga, the catalog and templates, compilation, receipts, the input store,
 * the ledger, the residency guardian's refusal type and the worker. The
 * runner's own ComfyUI read (`observe`) and its clock are injected, so a
 * restart can be simulated without waiting.
 *
 * Down both branches of every guard:
 *  - completes: the control at the base's seed is a Reproduce of the base,
 *    the control at the second seed varies it by seed, every arm varies the
 *    control at its own seed by exactly its knob, and never more than one
 *    Lab Run is in the ledger at a time;
 *  - a guardian refusal mid-ladder writes "halted: guardian refused" and
 *    admits nothing after it;
 *  - a simulated ComfyUI restart writes "failed: ComfyUI restarted under the
 *    run" (after an unreadable ComfyUI and a readable one that still holds
 *    the prompt, which must not);
 *  - a Next restart mid-ladder resumes without duplicating a cell, and a
 *    racing admission of the same cell is refused with nothing admitted;
 *  - a failed Run, a lost Run, an execution-lost Run, an admission that
 *    fails, library maintenance, a stop (between cells and during one), a
 *    resume and a runner that throws.
 *
 * Break-tested 2026-09-26:
 *  - replacing `return end("halted", ...)` on the refusal branch of
 *    driveLabLadder with `return "halted"` (no terminal write) fails the
 *    refusal test: the ladder is left "running";
 *  - making `labLadderArmRefusal` return null fails the two-bindings test;
 *  - dropping the (ladder, cell, attempt) insert from the admission seam
 *    fails the first test and the refusal and restart tests: finding no Run
 *    recorded for the cell it just admitted, the runner admits it again and
 *    again (the harness stops it at twice the cell count, "runaway
 *    admission"), which is exactly the duplicate a resumed runner must not make.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const realFetch = globalThis.fetch;
const comfyCalls = [];
globalThis.fetch = async (url, init) => {
  const text = String(url);
  if (text.startsWith("http://127.0.0.1:9/")) {
    comfyCalls.push(new URL(text).pathname);
    throw new Error("ComfyUI is stubbed at the runner's seams in this file");
  }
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
const inputs = await import("@/lib/lab/lab-inputs-server");
const ladders = await import("@/lib/lab/lab-ladder-server");
const ladderStore = await import("@/lib/lab/lab-ladder-store");
const plan = await import("@/lib/lab/lab-ladder-plan");
const packages = await import("@/lib/comfy/ltx25-lab-packages");
const jobs = await import("@/lib/projects/gpu-job-store");
const worker = await import("@/lib/projects/workflow-package-job-server");
const { createWorkflowExecutionMemorySession } = await import("@/lib/projects/workflow-execution-memory-server");
const residency = await import("@/lib/projects/model-residency");
const queueAdmin = await import("@/lib/projects/queue-admin");
const { summarizeLabQueue } = await import("@/lib/lab/lab-queue");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { listRunRelationshipsForRun } = await import("@/lib/receipts/run-relationship-store");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");

const FORK = packages.LTX25_LAB_I2V_PACKAGE_ID;
const TWIN = packages.LTX25_LAB_I2V_BF16_PACKAGE_ID;
const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const PROMPT = "  A lighthouse beam sweeps the fog; the keeper does not look up.\n";
const GEOMETRY = { width: 1920, height: 1088, durationSeconds: 5, fps: 24 };
const OUT = process.env.COMFY_OUTPUT_DIR;
const D0 = { id: "d0", argv: "--lowvram", source: "system-stats", detail: null, observedAt: "2026-09-26T22:00:00.000Z" };
const STUDIO = { id: "studio", argv: "--gpu-only", source: "system-stats", detail: null, observedAt: "2026-09-26T22:00:00.000Z" };
const REFUSAL = "BF16 LTX OOM-killed ComfyUI under --gpu-only on 2026-09-14 and 2026-09-26; restart ComfyUI under d0 (measured) or d1 (unmeasured) to run it";

function revision(packageId) {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === packageId);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
}

let shade = 0;
async function picture() {
  shade += 17;
  const bytes = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: shade % 255, g: 40, b: 90 } } }).png().toBuffer();
  return inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
}

function labRuns() {
  return jobs.listActiveWorkflowPackageJobs().filter((job) => job.resourceType === "lab-run");
}

/** Leave nothing queued, claimable or held from an earlier test. */
function drain() {
  for (const job of jobs.listActiveWorkflowPackageJobs()) {
    jobs.failWorkflowPackageJobAdmission({ id: job.id, resourceType: job.resourceType, resourceId: job.resourceId }, "test drain");
    if (["claimed", "running"].includes(jobs.getJob(job.id)?.status)) {
      jobs.updateJob(job.id, { status: "failed", lastError: "test drain", finishedAt: new Date().toISOString() });
    }
  }
  for (;;) {
    const name = `drain-${randomUUID()}`;
    const generation = jobs.bootWorkerGeneration(name);
    const stale = jobs.claimNextGpuJob({ workerName: name, owner: name, generation, leaseMs: 30_000 });
    if (!stale) break;
    jobs.updateJobStrict(stale.id, { status: "failed", lastError: "test drain", finishedAt: new Date().toISOString() }, { workerName: name, owner: name, generation });
  }
}

const sourceOf = (job) => contract.parseLabRunSourceSnapshot(job.payload.resource.sourceSnapshot);

/** The graph a Run submitted, as its receipt records it (before or after ComfyUI accepted it). */
function submittedGraph(runId) {
  const payload = readGenerationReceipt(runId).links["submitted-graph"].latestEvent.payload;
  return payload.graph ?? payload.candidateGraph;
}

/**
 * ONE STEP OF THE REAL GENERIC WORKER on the next queued Run, with ComfyUI
 * answering from here. `behaviour` decides what ComfyUI and the guardian do:
 *   succeed  the take lands in the SANDBOX output directory and settles;
 *   refuse   the guardian throws its BF16 memory-policy refusal;
 *   fail     ComfyUI reports an execution error;
 *   hold     ComfyUI accepts the prompt and then stops answering (the worker holds).
 */
async function workerStep(behaviourFor) {
  const name = `ladder-worker-${randomUUID()}`;
  const generation = jobs.bootWorkerGeneration(name);
  const claimed = jobs.claimNextGpuJob({ workerName: name, owner: name, generation, leaseMs: 30_000 });
  if (!claimed) return null;
  const behaviour = behaviourFor(sourceOf(claimed), claimed);
  const output = { filename: `${claimed.id}_00001_.mp4`, subfolder: `video/lab/${claimed.id}`, type: "output" };
  if (behaviour === "succeed") {
    mkdirSync(path.join(OUT, output.subfolder), { recursive: true });
    writeFileSync(path.join(OUT, output.subfolder, output.filename), `sandbox take ${claimed.id}\n`);
  }
  const submitted = () => jobs.getJob(claimed.id).result.workflowPackageSubmission.candidateGraph;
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
        verifiedAt: "2026-09-26T22:00:00.000Z",
        artifacts: manifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({ role, locator, byteLength, sha256 })),
      }),
      prepare: async () => {
        if (behaviour === "refuse") throw new residency.Bf16MemoryPolicyRefusal(REFUSAL, STUDIO);
        return { coldStart: true, memoryPolicy: D0 };
      },
      queue: async (_source, _compilation, options) => {
        await options.beforeSubmit?.();
        return { promptId: claimed.id, number: 1 };
      },
      observe: async () => (behaviour === "hold"
        ? { state: "indeterminate", error: "connect ECONNREFUSED 127.0.0.1:8188" }
        : { state: "terminal", status: { phase: behaviour === "fail" ? "failed" : "completed", output: null, error: null, queuePosition: -1 } }),
      history: async () => ({
        [claimed.id]: behaviour === "fail"
          ? {
            prompt: [1, claimed.id, submitted()],
            outputs: {},
            status: { completed: false, status_str: "error", messages: [["execution_error", { exception_message: "CUDA error: an illegal memory access was encountered", node_id: "1004" }]] },
          }
          : {
            prompt: [1, claimed.id, submitted()],
            outputs: { "1001": { images: [output], animated: [true] } },
            status: { completed: true, status_str: "success", messages: [] },
          },
      }),
      free: async () => undefined,
      // Keep the real receipt/checkpoint owner; only its external identity read
      // is unavailable in this isolated runner, like the other ComfyUI seams.
      executionMemory: (owner) => createWorkflowExecutionMemorySession(owner, { readStats: async () => null }),
      recordAttempt: () => true,
      finalizeAttempt: () => undefined,
      recordExecutedWorkflow: () => undefined,
    },
  );
  return { runId: claimed.id, behaviour, outcome };
}

/** A finished Lab Run on the Lab fork: the ladder's base (one world). */
async function finishedBase(seed = 4242) {
  const start = await picture();
  const [base] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v",
    packageId: FORK,
    expectedRevision: revision(FORK),
    prompt: PROMPT,
    inputs: [start.sha256],
    slotValues: GEOMETRY,
    seeds: [seed],
  }), NO_KICK);
  const step = await workerStep(() => "succeed");
  assert.equal(step.runId, base.runId);
  assert.equal(jobs.getJob(base.runId).status, "succeeded");
  return base.runId;
}

async function createLadder(body) {
  const created = await ladders.createLabLadder(ladders.parseLabLadderRequest(body), { startRunner: () => undefined });
  return created.ladder;
}

/**
 * The runner's seams for a dry run: admission without the worker kick, a
 * clock that moves 5 s per wait, and a wait that is ONE worker step (time
 * passing is the worker rendering). Records how many Lab Runs were in the
 * ledger at each wait.
 */
function runner(behaviourFor, extra = {}) {
  const clock = { t: Date.parse("2026-09-26T22:00:00.000Z") };
  const log = { admitted: [], activeAtWait: [], observed: 0 };
  const dependencies = {
    admitCell: async (ladder, cell, attempt) => {
      /* A runner that admits the same cell again and again never waits; stop it here rather than hang. */
      if (log.admitted.length >= ladder.spec.cells.length * 2) throw new Error("runaway admission: more Runs than the ladder has cells");
      const runId = await ladders.labLadderAdmitCell(ladder, cell, attempt, NO_KICK);
      log.admitted.push({ ordinal: cell.ordinal, attempt, runId });
      return runId;
    },
    observe: async () => {
      log.observed += 1;
      throw new Error("the runner read ComfyUI for a Run that had not been accepted");
    },
    sleep: async () => {
      clock.t += 5_000;
      log.activeAtWait.push(labRuns().length);
      if (behaviourFor) await workerStep(behaviourFor);
    },
    now: () => new Date(clock.t),
    pollMs: 0,
    ...extra,
  };
  return { clock, log, dependencies };
}

/** Wait (in real time, briefly) for a runner started in the background to reach a state. */
async function until(done, limitMs = 20_000) {
  const deadline = Date.now() + limitMs;
  while (!done() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
}

function edges(runId) {
  return listRunRelationshipsForRun(runId).filter((edge) => edge.childRunId === runId).map((edge) => [edge.parentRunId, edge.relation]);
}

test("a ladder runs the control and each arm one Run at a time, every arm varying the control at its own seed by exactly one knob", async () => {
  drain();
  const baseRunId = await finishedBase(4242);
  const ladder = await createLadder({
    baseRunIds: [baseRunId],
    arms: [{ knob: "slot:saveCrf", value: 12 }, { knob: "slot:stage2Seed", value: 7 }],
    extraSeeds: [99],
    name: "save and stage-2 seed",
  });
  assert.equal(ladder.state, "running");
  assert.deepEqual(ladder.spec.cells.map((cell) => [cell.arm, cell.seed]), [[0, 4242], [0, 99], [1, 4242], [1, 99], [2, 4242], [2, 99]], "the control first, every arm at both seeds");
  assert.equal(ladder.spec.arms[0].knob, "control", "the control arm is added by the server");
  assert.deepEqual(ladder.spec.verification.map((entry) => entry.differences), [["slot:saveCrf"], ["slot:stage2Seed"]], "compiled: each arm differs from the control in exactly its binding");

  const { log, dependencies } = runner(() => "succeed");
  const outcome = await ladders.driveLabLadder(ladder.ladderId, dependencies);
  assert.equal(outcome, "completed");
  const done = ladderStore.readLabLadderForRunner(ladder.ladderId);
  assert.equal(done.state, "completed");
  assert.match(done.terminalReason, /^completed: all 6 cells rendered/);
  assert.equal(done.finishedAt !== null, true);
  assert.deepEqual(log.admitted.map((entry) => [entry.ordinal, entry.attempt]), [[0, 1], [1, 1], [2, 1], [3, 1], [4, 1], [5, 1]], "cells admitted in order, once each");
  assert.ok(log.activeAtWait.every((count) => count <= 1), `never more than one Lab Run in the ledger (${log.activeAtWait.join(",")})`);
  assert.equal(log.observed, 0, "no accepted Run was left running, so ComfyUI was never read");
  assert.deepEqual(comfyCalls, [], "nothing reached ComfyUI");

  const [control, controlSecond, arm1, arm1Second, arm2] = log.admitted.map((entry) => entry.runId);
  assert.deepEqual(edges(control), [[baseRunId, "retry-of"]], "the control at the base's seed is a Reproduce of the base");
  assert.deepEqual(edges(controlSecond), [[baseRunId, "variant-of"]]);
  assert.equal(sourceOf(jobs.getJob(controlSecond)).variedKnob, "seed");
  assert.deepEqual(edges(arm1), [[control, "variant-of"]], "an arm varies the control at its own seed");
  assert.deepEqual(edges(arm1Second), [[controlSecond, "variant-of"]]);
  assert.equal(sourceOf(jobs.getJob(arm1)).variedKnob, "slot:saveCrf");
  assert.equal(sourceOf(jobs.getJob(arm2)).variedKnob, "slot:stage2Seed");
  for (const { runId } of log.admitted) {
    assert.equal(submittedGraph(runId)["1007"].inputs.text, PROMPT, "every cell binds the base's own prompt bytes");
  }
  const armGraph = submittedGraph(arm1Second);
  assert.equal(armGraph["1001"].inputs["codec.encoding.crf"], 12);
  assert.equal(armGraph["1025"].inputs.noise_seed, 99);
  assert.equal(ladderStore.listActiveLabLadders().some((entry) => entry.ladderId === ladder.ladderId), false, "a finished ladder is off the active list");
});

test("an arm must be exactly one binding: two differing bindings, none, a knob the package lacks and the control's own value are refused before any Run", async () => {
  drain();
  const baseRunId = await finishedBase(515);
  const before = jobs.listActiveWorkflowPackageJobs().length;
  const request = (body) => ladders.parseLabLadderRequest({ baseRunIds: [baseRunId], extraSeeds: [], ...body });
  /* A compiler that drags stage 2's seed along with the save: two bindings differ. */
  const dragging = async (input) => {
    const compiled = await (await import("@/lib/comfy/workflow-package-server")).compileWorkflowPackage(input);
    if (input.bindings.some((binding) => binding.slotId === "saveCrf" && binding.value === 12)) {
      return { ...compiled, workflow: { ...compiled.workflow, 1109: { ...compiled.workflow["1109"], inputs: { ...compiled.workflow["1109"].inputs, noise_seed: 43 } } } };
    }
    return compiled;
  };
  await assert.rejects(
    ladders.planLabLadder(request({ arms: [{ knob: "slot:saveCrf", value: 12 }] }), { compile: dragging }),
    /differ in 2 places \(slot:saveCrf, slot:stage2Seed\), not exactly slot:saveCrf/,
  );
  /* A knob that reaches nothing (the compiler ignores it): identical graphs measure noise. */
  const deaf = async (input) => (await import("@/lib/comfy/workflow-package-server")).compileWorkflowPackage({
    ...input,
    bindings: input.bindings.map((binding) => binding.slotId === "saveCrf" ? { ...binding, value: 23 } : binding),
  });
  await assert.rejects(
    ladders.planLabLadder(request({ arms: [{ knob: "slot:saveCrf", value: 12 }] }), { compile: deaf }),
    /identical to the control's, so this arm would measure noise/,
  );
  /* A twin that differs outside its loaders is not a precision arm. */
  const leaky = async (input) => {
    const compiled = await (await import("@/lib/comfy/workflow-package-server")).compileWorkflowPackage(input);
    if (input.artifactId !== TWIN) return compiled;
    return { ...compiled, workflow: { ...compiled.workflow, 1024: { ...compiled.workflow["1024"], inputs: { ...compiled.workflow["1024"].inputs, sampler_name: "euler" } } } };
  };
  await assert.rejects(
    ladders.planLabLadder(request({ arms: [{ knob: "package", value: TWIN }] }), { compile: leaky }),
    /differs from the control in more than its weights \(graph:1024\.sampler_name\)/,
  );
  await assert.rejects(ladders.planLabLadder(request({ arms: [{ knob: "slot:referenceLongestSide", value: 2048 }] })), /lets the artist set no slot referenceLongestSide/, "a derived slot is not a knob");
  await assert.rejects(ladders.planLabLadder(request({ arms: [{ knob: "slot:speed", value: 0.5 }] })), /lets the artist set no slot speed/, "a knob another package owns");
  await assert.rejects(ladders.planLabLadder(request({ arms: [{ knob: "slot:saveCrf", value: 23 }] })), /already has saveCrf = 23, so this arm would equal the control/);
  await assert.rejects(ladders.planLabLadder(request({ arms: [{ knob: "slot:saveCrf", value: 0 }] })), /Save quality \(x264 CRF\) must be between 1 and 51/);
  await assert.rejects(ladders.planLabLadder(request({ arms: [{ knob: "package", value: FORK }] })), /precision twin is ltx25-lab-i2v-two-stage-bf16/);
  await assert.rejects(ladders.planLabLadder(request({ arms: [{ knob: "slot:saveCrf", value: 12 }, { knob: "slot:saveCrf", value: 12 }] })), /repeats an earlier arm/);
  /* The real compiler: the precision arm differs in its two loaders only, and a size arm carries its derived resize along uncounted. */
  const spec = await ladders.planLabLadder(request({ arms: [{ knob: "package", value: TWIN }, { knob: "slot:width", value: 1280 }] }));
  assert.deepEqual(spec.verification[0].differences, ["graph:1002.unet_name", "graph:1005.clip_name"]);
  assert.deepEqual(spec.verification[1].differences, ["slot:width"]);
  assert.deepEqual(spec.verification[1].derived, ["slot:referenceLongestSide"]);
  assert.equal(spec.arms[1].expectedRevision, revision(TWIN));
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "no Run was admitted by any refusal or plan");
});

test("the pure verdict: two differences, one, and loader-only are told apart", () => {
  const classOf = (id) => ({ 1002: "UNETLoader", 1024: "KSamplerSelect" })[id] ?? null;
  const derivedSlotIds = new Set(["referenceLongestSide"]);
  const arm = { knob: "slot:saveCrf", label: "Save" };
  assert.equal(plan.labLadderArmRefusal({ arm, differences: ["slot:saveCrf"], derivedSlotIds, classOf }), null);
  assert.equal(plan.labLadderArmRefusal({ arm, differences: ["slot:referenceLongestSide", "slot:saveCrf"], derivedSlotIds, classOf }), null);
  assert.match(plan.labLadderArmRefusal({ arm, differences: ["slot:saveCrf", "graph:1024.sampler_name"], derivedSlotIds, classOf }), /differ in 2 places/);
  assert.match(plan.labLadderArmRefusal({ arm, differences: ["slot:bitDepth"], derivedSlotIds, classOf }), /differ in slot:bitDepth, not exactly slot:saveCrf/);
  const twin = { knob: "package", label: "BF16" };
  assert.equal(plan.labLadderArmRefusal({ arm: twin, differences: ["graph:1002.unet_name"], derivedSlotIds, classOf }), null);
  assert.match(plan.labLadderArmRefusal({ arm: twin, differences: ["graph:1002.unet_name", "graph:1024"], derivedSlotIds, classOf }), /more than its weights \(graph:1024\)/);
  const graph = (sampler) => ({ 1: { class_type: "KSamplerSelect", inputs: { sampler_name: sampler } }, 2: { class_type: "SaveVideo", inputs: { filename_prefix: "a", crf: 23 } } });
  const slots = [{ id: "outputPrefix", path: ["2", "inputs", "filename_prefix"] }, { id: "saveCrf", path: ["2", "inputs", "crf"] }];
  assert.deepEqual(plan.labLadderGraphDifferences({ graph: graph("euler"), slots }, { graph: { ...graph("euler"), 2: { class_type: "SaveVideo", inputs: { filename_prefix: "b", crf: 12 } } }, slots }, new Set(["outputPrefix"])), ["slot:saveCrf"]);
  assert.deepEqual(plan.labLadderGraphDifferences({ graph: graph("euler"), slots }, { graph: { ...graph("euler_ancestral"), 3: { class_type: "X", inputs: {} } }, slots }, new Set()), ["graph:1.sampler_name", "graph:3"]);
});

test("a guardian refusal mid-ladder writes 'halted: guardian refused' and admits nothing after it", async () => {
  drain();
  const baseRunId = await finishedBase(808);
  const ladder = await createLadder({
    baseRunIds: [baseRunId],
    arms: [{ knob: "slot:saveCrf", value: 12 }, { knob: "package", value: TWIN }, { knob: "slot:bitDepth", value: 10 }],
    extraSeeds: [31],
  });
  const { log, dependencies } = runner((source) => source.packageId === TWIN ? "refuse" : "succeed");
  const outcome = await ladders.driveLabLadder(ladder.ladderId, dependencies);
  assert.equal(outcome, "halted");
  const halted = ladderStore.readLabLadderForRunner(ladder.ladderId);
  assert.equal(halted.state, "halted");
  assert.match(halted.terminalReason, /^halted: guardian refused cell 5 of 8 \(Package ltx25-lab-i2v-two-stage-bf16, seed 808\): BF16 LTX OOM-killed ComfyUI under --gpu-only/);
  assert.equal(halted.cursor, 4, "the cursor stands on the refused cell");
  assert.deepEqual(log.admitted.map((entry) => entry.ordinal), [0, 1, 2, 3, 4], "nothing was admitted after the refusal");
  const refused = jobs.getJob(log.admitted[4].runId);
  assert.equal(refused.result.workflowPackageTerminalIntent.kind, "guardian-refused");
  assert.equal(refused.result.comfyMemoryPolicy.id, "studio");
  assert.equal(labRuns().length, 0, "and nothing is left queued");
  /* Driving it again is a no-op: a halted ladder is never re-admitted by the runner. */
  assert.equal(await ladders.driveLabLadder(ladder.ladderId, runner(() => "succeed").dependencies), "idle");
  assert.equal(ladderStore.readLabLadderCellRun(ladder.ladderId, 4, 2), null);
});

test("a simulated ComfyUI restart writes 'failed: ComfyUI restarted under the run'; an unreadable ComfyUI and one that still holds the prompt do not", async () => {
  drain();
  const baseRunId = await finishedBase(1717);
  const ladder = await createLadder({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [] });
  /* The control's Run is accepted and then ComfyUI stops answering: the worker holds it, running. */
  const holding = runner(() => "hold");
  const sequence = [
    { state: "indeterminate", error: "connect ECONNREFUSED 127.0.0.1:8188" },
    { state: "indeterminate", error: "connect ECONNREFUSED 127.0.0.1:8188" },
    { state: "absent" },
    { state: "active", phase: "rendering" },
    { state: "absent" },
    { state: "absent" },
    { state: "absent" },
    { state: "absent" },
  ];
  const seen = [];
  const notes = [];
  let stops = 0;
  const outcome = await ladders.driveLabLadder(ladder.ladderId, {
    ...holding.dependencies,
    sleep: async () => {
      holding.clock.t += 5_000;
      if (labRuns().some((job) => job.status === "queued")) await workerStep(() => "hold");
    },
    observe: async (promptId) => {
      seen.push(promptId);
      return sequence.shift() ?? { state: "absent" };
    },
    setWaiting: (id, note, at) => {
      notes.push(note);
      ladderStore.setLabLadderWaiting(id, note, at);
    },
    requestStop: (runId) => {
      stops += 1;
      jobs.requestStopJob(runId);
    },
  });
  assert.equal(outcome, "failed");
  const failed = ladderStore.readLabLadderForRunner(ladder.ladderId);
  assert.match(failed.terminalReason, /^failed: ComfyUI restarted under the run \(cell 1 of 2 \(Control \(the base, unchanged\), seed 1717\), Run [0-9a-f]{8}\): the prompt it had accepted is in neither ComfyUI's queue nor its history\.$/);
  const runId = holding.log.admitted[0].runId;
  assert.ok(seen.every((promptId) => promptId === runId), "the runner reads the Run's own prompt id");
  assert.equal(seen.length, 8, "two unreadable reads, one absent, one still holding it (which resets the count), then absent reads until 15 s have passed");
  assert.ok(notes.some((note) => /ComfyUI has not answered for \d+ s while cell 1 of 2/.test(note ?? "")), "an unreadable ComfyUI is a waiting note, not a verdict");
  assert.ok(notes.includes(null), "and the note clears when ComfyUI answers");
  assert.equal(stops, 0, "the lost Run is NOT stopped: a stop would record the artist's stop over the worker's execution-lost");
  assert.equal(jobs.getJob(runId).stopRequested, false);
  assert.equal(jobs.getJob(runId).status, "running", "the Run is left to the worker, whose own rule (three claims over 45 s) settles it execution-lost; tests/workflow-package-job-server.test.mjs holds that");
  assert.equal(jobs.getJob(runId).result.workflowPackageCancel, undefined, "no cancel is recorded, so the worker cannot take the stop branch");
  assert.equal(failed.waiting, null);
  assert.equal(holding.log.admitted.length, 1, "nothing was admitted after the restart");
});

test("a Next restart mid-ladder resumes without duplicating a cell, and a racing admission of the same cell admits nothing", async () => {
  drain();
  const baseRunId = await finishedBase(2323);
  const ladder = await createLadder({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [5] });
  /* PROCESS A admits the first cell, then dies while waiting on it: its wait never returns. */
  const a = runner(null);
  let parked;
  const parkedAt = new Promise((resolve) => { parked = resolve; });
  void ladders.driveLabLadder(ladder.ladderId, { ...a.dependencies, sleep: () => { parked(); return new Promise(() => undefined); } });
  await parkedAt;
  assert.deepEqual(a.log.admitted.map((entry) => entry.ordinal), [0]);
  const first = ladderStore.readLabLadderCellRun(ladder.ladderId, 0, 1);
  assert.equal(first.runId, a.log.admitted[0].runId, "the cell's Run was recorded in the Run's own transaction");

  /* A racing admission of the same cell and attempt is refused, and its Run, receipt and curation roll back. */
  const before = jobs.listActiveWorkflowPackageJobs().length;
  const current = ladderStore.readLabLadderForRunner(ladder.ladderId);
  await assert.rejects(ladders.labLadderAdmitCell(current, current.spec.cells[0], 1, NO_KICK), /LAB_LADDER_CELL_TAKEN: cell 1 \(attempt 1\) already has Run/);
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "no second Run exists for the cell");
  /* A stale runner cannot admit a cell the ladder is not at. */
  await assert.rejects(ladders.labLadderAdmitCell(current, current.spec.cells[2], 1, NO_KICK), /LAB_LADDER_CURSOR_MOVED/);
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before);

  /* PROCESS B starts: the server resumes every running ladder, and B waits on A's Run. */
  const b = runner(() => "succeed");
  const resumed = [];
  const ids = ladders.ensureLabLadderRunners({ ...b.dependencies, sleep: async () => { resumed.push("wait"); await b.dependencies.sleep(); } });
  assert.ok(ids.includes(ladder.ladderId), "a running ladder is resumed at start");
  await until(() => ladderStore.readLabLadderForRunner(ladder.ladderId).state !== "running");
  assert.equal(ladderStore.readLabLadderForRunner(ladder.ladderId).state, "completed");
  assert.deepEqual(b.log.admitted.map((entry) => entry.ordinal), [1, 2, 3], "B never admitted cell 1 again");
  for (let ordinal = 0; ordinal < 4; ordinal += 1) {
    assert.equal(ladderStore.readLabLadderCellRun(ladder.ladderId, ordinal, 2), null, `cell ${ordinal + 1} has one attempt`);
    assert.equal(jobs.getJob(ladderStore.readLabLadderCellRun(ladder.ladderId, ordinal, 1).runId).status, "succeeded");
  }
  assert.equal(ladders.labLadderRunnerActive(ladder.ladderId), false, "the resumed runner released its place");
});

test("a failed Run fails the ladder in the Run's own words; a lost, an execution-lost and an unadmittable cell each write their terminal state", async () => {
  drain();
  const baseRunId = await finishedBase(6161);
  const make = () => createLadder({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [] });

  const failing = await make();
  const f = runner((source) => source.slotValues.saveCrf === 12 ? "fail" : "succeed");
  assert.equal(await ladders.driveLabLadder(failing.ladderId, f.dependencies), "failed");
  assert.match(ladderStore.readLabLadderForRunner(failing.ladderId).terminalReason, /^failed: cell 2 of 2 \(Save quality \(x264 CRF\): 12, seed 6161\): CUDA error: an illegal memory access was encountered$/);

  const lost = await make();
  const l = runner(null, { getJob: () => null });
  assert.equal(await ladders.driveLabLadder(lost.ladderId, l.dependencies), "failed");
  assert.match(ladderStore.readLabLadderForRunner(lost.ladderId).terminalReason, /^failed: cell 1 of 2 \(Control .*\) lost its Run [0-9a-f-]{36}\.$/);
  drain();

  /* The worker's own verdict on a lost prompt (three absent claims) is a restart too. */
  const executionLost = await make();
  const e = runner(null, {
    sleep: async () => {
      for (const job of labRuns()) {
        jobs.updateJob(job.id, {
          status: "failed",
          lastError: "ComfyUI holds neither the accepted prompt nor a history for it across 3 checks over 50s; the render is lost.",
          finishedAt: new Date().toISOString(),
          result: { ...job.result, workflowPackageTerminalIntent: { contractVersion: 1, status: "failed", kind: "execution-lost", reason: "lost", recordedAt: new Date().toISOString() } },
        });
      }
    },
  });
  assert.equal(await ladders.driveLabLadder(executionLost.ladderId, e.dependencies), "failed");
  assert.match(ladderStore.readLabLadderForRunner(executionLost.ladderId).terminalReason, /^failed: ComfyUI restarted under the run \(cell 1 of 2 .*\): ComfyUI holds neither/);

  const unadmittable = await make();
  const u = runner(null, { admitCell: async () => { throw new Error("the pinned package cannot compile"); } });
  assert.equal(await ladders.driveLabLadder(unadmittable.ladderId, u.dependencies), "failed");
  assert.equal(ladderStore.readLabLadderForRunner(unadmittable.ladderId).terminalReason, "failed: cell 1 of 2 (Control (the base, unchanged), seed 6161) could not be admitted: the pinned package cannot compile");
});

test("library maintenance and a lost race make the runner wait, not fail; a runner that throws writes its own failure", async () => {
  drain();
  const baseRunId = await finishedBase(7373);
  const make = () => createLadder({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [] });

  const held = await make();
  const h = runner(() => "succeed");
  let refusals = [
    new lab.LabRunAdmissionError({ code: "admission-held", message: "Library maintenance is active; no Lab Run was created.", status: 409 }),
    new Error("LAB_LADDER_CURSOR_MOVED: another runner admitted it"),
  ];
  const notes = [];
  const outcome = await ladders.driveLabLadder(held.ladderId, {
    ...h.dependencies,
    admitCell: async (...args) => {
      const next = refusals.shift();
      if (next) throw next;
      return h.dependencies.admitCell(...args);
    },
    setWaiting: (id, note, at) => { notes.push(note); ladderStore.setLabLadderWaiting(id, note, at); },
  });
  assert.equal(outcome, "completed");
  assert.match(notes[0], /^Library maintenance is active; cell 1 of 2 .* waits to be admitted\.$/);
  assert.equal(notes[1], null, "the note clears once the cell is admitted");

  const broken = await make();
  const errors = [];
  let reads = 0;
  const b = runner(null, {
    readLadder: (id) => {
      reads += 1;
      if (reads > 1) throw new Error("database is locked");
      return ladderStore.readLabLadderForRunner(id);
    },
    admitCell: async () => undefined,
    deadLetter: (site, error) => errors.push([site, error.message]),
  });
  assert.equal(await ladders.driveLabLadder(broken.ladderId, b.dependencies), "failed");
  assert.equal(ladderStore.readLabLadderForRunner(broken.ladderId).terminalReason, "failed: the ladder runner stopped on an error: database is locked");
  assert.deepEqual(errors, [["runner", "database is locked"]]);

  const unwritable = await make();
  const w = runner(null, {
    readLadder: () => { throw new Error("disk I/O error"); },
    finish: () => { throw new Error("disk I/O error"); },
    deadLetter: (site, error) => errors.push([site, error.message]),
  });
  assert.equal(await ladders.driveLabLadder(unwritable.ladderId, w.dependencies), "failed");
  assert.deepEqual(errors.slice(-2), [["runner", "disk I/O error"], ["finish", "disk I/O error"]], "even a terminal write that fails is reported, never swallowed");
  drain();
  refusals = [];
});

test("Stop settles the ladder as stopped, between cells and during one; Resume is the artist's, and re-runs only the cell that stopped", async () => {
  drain();
  const baseRunId = await finishedBase(9090);
  const ladder = await createLadder({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [] });

  /* Stop DURING a cell: the route asks the Run to stop; the worker settles it stopped; the runner writes stopped. */
  const s = runner(null);
  let stopped = false;
  const outcome = await ladders.driveLabLadder(ladder.ladderId, {
    ...s.dependencies,
    sleep: async () => {
      if (!stopped) {
        stopped = true;
        /* The route's own stop, except that its request reaches the Run late: the runner asks it itself. */
        ladders.requestLabLadderStop(ladder.ladderId, { requestStop: () => undefined, startRunner: () => undefined });
        assert.equal(ladderStore.readLabLadderForRunner(ladder.ladderId).state, "stopping");
        return;
      }
      await workerStep(() => "succeed");
    },
  });
  assert.equal(outcome, "stopped");
  const afterStop = ladderStore.readLabLadderForRunner(ladder.ladderId);
  assert.match(afterStop.terminalReason, /^stopped: cell 1 of 2 \(Control .*\) was stopped \(Workflow Package render stopped before submission\.\)\.$/);
  const stoppedRun = ladderStore.readLabLadderCellRun(ladder.ladderId, 0, 1).runId;
  assert.equal(jobs.getJob(stoppedRun).status, "stopped");

  /* Stopping a ladder that is over returns it unchanged; resuming a running one is refused. */
  assert.equal(ladders.requestLabLadderStop(ladder.ladderId).state, "stopped");
  assert.throws(() => ladders.resumeLabLadder(randomUUID()), /No ladder/);

  /* Resume: the stopped cell runs again as attempt 2, a new Run; nothing else is re-run. */
  const started = [];
  const resumed = ladders.resumeLabLadder(ladder.ladderId, { startRunner: (id) => started.push(id) });
  assert.equal(resumed.state, "running");
  assert.equal(resumed.cursorAttempt, 2);
  assert.deepEqual(started, [ladder.ladderId]);
  assert.throws(() => ladders.resumeLabLadder(ladder.ladderId), /Only a stopped, halted or failed ladder resumes; this one is running/);
  const r = runner(() => "succeed");
  assert.equal(await ladders.driveLabLadder(ladder.ladderId, r.dependencies), "completed");
  assert.deepEqual(r.log.admitted.map((entry) => [entry.ordinal, entry.attempt]), [[0, 2], [1, 1]]);
  assert.deepEqual(edges(r.log.admitted[0].runId), [[baseRunId, "retry-of"]]);

  /* Stop BETWEEN cells: nothing in flight, so the runner writes stopped before admitting the next. */
  const between = await createLadder({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [] });
  const t = runner(() => "succeed");
  const twoStep = await ladders.driveLabLadder(between.ladderId, {
    ...t.dependencies,
    advance: (...args) => {
      const moved = ladderStore.advanceLabLadder(...args);
      ladders.requestLabLadderStop(between.ladderId, { startRunner: () => undefined });
      return moved;
    },
  });
  assert.equal(twoStep, "stopped");
  assert.match(ladderStore.readLabLadderForRunner(between.ladderId).terminalReason, /^stopped: by request, before cell 2 of 2/);
  assert.deepEqual(t.log.admitted.map((entry) => entry.ordinal), [0]);

  /* A stopped cell whose Run has not settled yet cannot be resumed. */
  const settling = await createLadder({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [] });
  const cell = ladderStore.readLabLadderForRunner(settling.ladderId);
  await ladders.labLadderAdmitCell(cell, cell.spec.cells[0], 1, NO_KICK);
  ladderStore.finishLabLadder(settling.ladderId, "stopped", "stopped: test", new Date().toISOString());
  assert.throws(() => ladders.resumeLabLadder(settling.ladderId, { startRunner: () => undefined }), /still has a Run settling/);
  drain();
});

test("a running ladder is a GPU row in /api/queue, and the queue's stop switch stops it", async () => {
  drain();
  const baseRunId = await finishedBase(1212);
  const ladder = await createLadder({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [], name: "queue check" });
  const snapshot = await queueAdmin.renderQueueSnapshot();
  const row = snapshot.items.find((item) => item.resourceId === ladder.ladderId);
  assert.ok(row, "the ladder is listed");
  assert.deepEqual(
    { kind: row.kind, status: row.status, jobClass: row.jobClass, resourceType: row.resourceType, jobId: row.jobId, shotLabel: row.shotLabel },
    { kind: "lab ladder", status: "running", jobClass: "gpu", resourceType: "lab-ladder", jobId: ladder.ladderId, shotLabel: "queue check · cell 1 of 2" },
    "a GPU row even though no Run of it is in the ledger yet: a sync now would cut it off",
  );
  const summary = summarizeLabQueue({ items: [row], comfyReachable: true });
  assert.equal(summary.card, "busy");
  assert.equal(summary.headline, "GPU busy: 1 running, 0 waiting · 1 Lab ladder running");
  const killed = await queueAdmin.killQueueItem({ jobId: ladder.ladderId });
  assert.equal(killed.killed, true);
  await until(() => ladderStore.readLabLadderForRunner(ladder.ladderId).state !== "stopping");
  const settled = ladderStore.readLabLadderForRunner(ladder.ladderId);
  assert.equal(settled.state, "stopped", "the runner the stop started wrote the terminal state: nothing was in flight");
  assert.match(settled.terminalReason, /^stopped: by request, before cell 1 of 2/);
  const after = await queueAdmin.renderQueueSnapshot();
  assert.equal(after.items.some((item) => item.resourceId === ladder.ladderId), false);
});

test("the owner's quality ladder is a built-in template: one lever per rung on the Lab fork, BF16 last, verified by compiling", async () => {
  drain();
  const template = plan.LAB_OWNER_QUALITY_LADDER;
  assert.deepEqual(template.arms.map((arm) => arm.rung), ["R1a", "R1b", "R2", "R3", "R4a", "BF16"]);
  assert.equal(template.arms.at(-1).knob, "package", "BF16 runs last, so a refusal under --gpu-only halts after every other rung");
  const baseRunId = await finishedBase(4545);
  const spec = await ladders.planLabLadder(ladders.parseLabLadderRequest({ baseRunIds: [baseRunId], templateId: template.id }), { randomSeed: () => 777 });
  assert.equal(spec.templateId, template.id);
  assert.deepEqual(spec.extraSeeds, [777], "two seeds per rung");
  assert.equal(spec.cells.length, 14, "the control and six rungs, at two seeds each");
  assert.deepEqual(spec.arms.map((arm) => arm.rung), ["R0", "R1a", "R1b", "R2", "R3", "R4a", "BF16"]);
  assert.deepEqual(spec.verification.map((entry) => entry.differences), [
    ["slot:saveCrf"], ["slot:bitDepth"], ["slot:inputCompression"], ["slot:stage2Ladder"], ["slot:stage2Ladder"],
    ["graph:1002.unet_name", "graph:1005.clip_name"],
  ]);
  const created = await ladders.createLabLadder(ladders.parseLabLadderRequest({ baseRunIds: [baseRunId], templateId: template.id, extraSeeds: [777], dryRun: true }), { startRunner: () => { throw new Error("a dry run starts nothing"); } });
  assert.equal(created.ladder, null, "a dry run creates nothing");
  assert.equal(created.name, "The owner's quality ladder");
  /* The template refuses a base on another package: its rungs are the Lab fork's levers. */
  const start = await picture();
  const [production] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId: "ltx25-i2v-two-stage", expectedRevision: revision("ltx25-i2v-two-stage"), prompt: PROMPT, inputs: [start.sha256], slotValues: GEOMETRY, seeds: [1],
  }), NO_KICK);
  await workerStep(() => "succeed");
  await assert.rejects(
    ladders.planLabLadder(ladders.parseLabLadderRequest({ baseRunIds: [production.runId], templateId: template.id })),
    /steps the levers of ltx25-lab-i2v-two-stage; start it from a Lab Run on that package/,
  );
});

test("a ladder request is closed, and its bases must be finished Lab Runs on one package", async () => {
  drain();
  comfyCalls.length = 0;
  const parse = ladders.parseLabLadderRequest;
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: [], characterId: "zero" }), /has no field for characterId/);
  assert.throws(() => parse({ baseRunIds: [], arms: [] }), /baseRunIds must be 1 to 4/);
  assert.throws(() => parse({ baseRunIds: [randomUUID()] }), /either a template or its own arms/);
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: [{ knob: "words", value: "x" }] }), /knob must be "package", "prompt" or "slot:<id>"/);
  /* A Word test's arm (issue #241) names the words it takes out, as text. */
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: [{ knob: "prompt", value: 3 }] }), /value is the words it takes out of the take's own: 1 to 200 characters/);
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: [{ knob: "prompt", value: "  " }] }), /value is the words it takes out/);
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: [{ knob: "slot:x", value: {} }] }), /value must be a number or a named value/);
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: [{ knob: "slot:x", value: 1, extra: 1 }] }), /must be \{ knob, value \}/);
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: [], extraSeeds: [1, 1] }), /extraSeeds must be/);
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: [], seedsPerArm: 9 }), /seedsPerArm must be 1 to 4/);
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: [], extraSeeds: [1], seedsPerArm: 3 }), /disagree/);
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: [], name: " " }), /name must be text/);
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: [], dryRun: "yes" }), /dryRun must be true or false/);
  assert.throws(() => parse({ baseRunIds: [randomUUID()], arms: "x" }), /arms must be a list/);
  assert.throws(() => parse([]), /must be a JSON object/);
  await assert.rejects(ladders.planLabLadder(parse({ baseRunIds: [randomUUID()], arms: [{ knob: "slot:saveCrf", value: 12 }] })), /No Lab Run/);
  await assert.rejects(ladders.planLabLadder(parse({ baseRunIds: [randomUUID()], templateId: "nope", extraSeeds: [] })), /No Lab Run/);
  /* A Run still queued is not a base. */
  const start = await picture();
  const [queued] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId: FORK, expectedRevision: revision(FORK), prompt: PROMPT, inputs: [start.sha256], slotValues: GEOMETRY, seeds: [3],
  }), NO_KICK);
  await assert.rejects(ladders.planLabLadder(parse({ baseRunIds: [queued.runId], arms: [{ knob: "slot:saveCrf", value: 12 }] })), /is queued; a ladder starts from a finished Run/);
  await workerStep(() => "succeed");
  const other = await finishedBase(10);
  await assert.rejects(ladders.planLabLadder(parse({ baseRunIds: [queued.runId], templateId: "nope" })), /No ladder template nope/);
  const mixed = await (async () => {
    const pic = await picture();
    const [run] = await lab.admitLabRuns(contract.parseLabRunRequest({
      mode: "i2v", packageId: "ltx25-i2v-two-stage", expectedRevision: revision("ltx25-i2v-two-stage"), prompt: PROMPT, inputs: [pic.sha256], slotValues: GEOMETRY, seeds: [4],
    }), NO_KICK);
    await workerStep(() => "succeed");
    return run.runId;
  })();
  await assert.rejects(ladders.planLabLadder(parse({ baseRunIds: [other, mixed], arms: [{ knob: "slot:inputCompression", value: 0 }] })), /Every base must have run on one package revision/);
  /* Two worlds on one package: each arm is verified per world, and the cells run arm by arm, every world's control first, so the last arm is the last thing the ladder does. */
  const spec = await ladders.planLabLadder(parse({ baseRunIds: [other, queued.runId], arms: [{ knob: "slot:inputCompression", value: 0 }], extraSeeds: [] }));
  assert.deepEqual(spec.cells.map((cell) => [cell.base, cell.arm, cell.seed]), [[0, 0, 10], [1, 0, 3], [0, 1, 10], [1, 1, 3]]);
  assert.equal(spec.verification.length, 2);
  assert.match(plan.labLadderCellLabel(spec, spec.cells[1]), /\(world 2, Control/);
  /* Too many Runs is refused before anything exists. */
  const tooMany = Array.from({ length: 12 }, (_, index) => ({ knob: "slot:stage2Seed", value: 100 + index }));
  await assert.rejects(ladders.planLabLadder(parse({ baseRunIds: [other, queued.runId, mixed].slice(0, 2), arms: tooMany, extraSeeds: [1, 2, 4] })), /would admit 104 Runs; the limit is 96/);
  assert.deepEqual(comfyCalls, []);
});

test("planning refuses a retired revision, another machine, no arms, an unreadable base and a recipe that no longer compiles, before any Run", async () => {
  drain();
  const baseRunId = await finishedBase(3131);
  const before = jobs.listActiveWorkflowPackageJobs().length;
  const request = (body = {}) => ladders.parseLabLadderRequest({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [], ...body });
  const base = jobs.getJob(baseRunId);
  const withSource = (patch) => (id) => id === baseRunId
    ? { ...base, payload: { ...base.payload, resource: { ...base.payload.resource, sourceSnapshot: { ...base.payload.resource.sourceSnapshot, ...patch } } } }
    : jobs.getJob(id);
  await assert.rejects(
    ladders.planLabLadder(request(), { getJob: withSource({ expectedRevision: `${FORK}@sha256:${"0".repeat(64)}` }) }),
    /the catalog now pins ltx25-lab-i2v-two-stage@sha256:[0-9a-f]{64}\. A ladder never substitutes a revision/,
  );
  await assert.rejects(ladders.planLabLadder(request(), { getJob: withSource({ prompt: "" }) }), /carries no readable recipe/);
  /* A base admitted under an earlier derivation of the keyframe resize: its control would not reproduce it. */
  const drifted = structuredClone(base);
  drifted.payload.bindings.find((binding) => binding.slotId === "referenceLongestSide").value = 1536;
  await assert.rejects(
    ladders.planLabLadder(request(), { getJob: (id) => (id === baseRunId ? drifted : jobs.getJob(id)) }),
    /cannot be a base: referenceLongestSide was 1536, would now bind 1920, so its control would not reproduce it/,
  );
  await assert.rejects(ladders.planLabLadder(request(), { hardwareProfileId: () => "rtx5090" }), (error) => error.status === 409 && error.code === "host-refused");
  await assert.rejects(ladders.planLabLadder(request({ arms: [] })), /1 to 12 arms beside its control/);
  await assert.rejects(ladders.planLabLadder(request(), { compile: async () => { throw new Error("template bytes drifted"); } }), /Base 1's recipe no longer compiles: template bytes drifted/);
  let compiles = 0;
  const secondFails = async (input) => {
    compiles += 1;
    if (compiles > 1) throw new Error("slot path missing");
    return (await import("@/lib/comfy/workflow-package-server")).compileWorkflowPackage(input);
  };
  await assert.rejects(ladders.planLabLadder(request(), { compile: secondFails }), /Save quality \(x264 CRF\): 12 does not compile on base 1: slot path missing/);
  await assert.rejects(ladders.planLabLadder(request({ extraSeeds: null, seedsPerArm: 2 }), { randomSeed: () => 3131 }), /No fresh seed could be drawn/, "a drawn seed never repeats the base's own");
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before);
  assert.equal(ladders.labLadderErrorBody(new Error("disk full")).status, 500);
});

test("the ladder routes: a dry run plans and admits nothing, a refusal names itself, and a ladder reads back with every cell's Run", async () => {
  drain();
  const route = await import("@/app/api/lab/ladders/route");
  const one = await import("@/app/api/lab/ladders/[id]/route");
  const stopRoute = await import("@/app/api/lab/ladders/[id]/stop/route");
  const resumeRoute = await import("@/app/api/lab/ladders/[id]/resume/route");
  const post = (body) => route.POST(new Request("http://cockpit.test/api/lab/ladders", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
  const params = (id) => ({ params: Promise.resolve({ id }) });
  const baseRunId = await finishedBase(5656);
  const before = jobs.listActiveWorkflowPackageJobs().length;

  const dry = await post({ baseRunIds: [baseRunId], arms: [{ knob: "slot:inputCompression", value: 0 }], extraSeeds: [8], dryRun: true });
  assert.equal(dry.status, 200);
  const planned = await dry.json();
  assert.equal(planned.ladder, null);
  assert.equal(planned.spec.cells.length, 4);
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "a dry run admits nothing");
  assert.equal((await post("{")).status, 400);
  const closed = await post({ baseRunIds: [baseRunId], arms: [], styleContract: "neon" });
  assert.equal(closed.status, 400);
  assert.match((await closed.json()).error, /no field for styleContract/);
  assert.equal((await post({ baseRunIds: [randomUUID()], arms: [{ knob: "slot:saveCrf", value: 12 }] })).status, 404);

  const ladder = await createLadder({ baseRunIds: [baseRunId], arms: [{ knob: "slot:inputCompression", value: 0 }], extraSeeds: [], name: "routes" });
  const { dependencies } = runner(() => "succeed");
  await ladders.driveLabLadder(ladder.ladderId, dependencies);
  const listed = await route.GET({ nextUrl: new URL("http://cockpit.test/api/lab/ladders?limit=10") });
  const body = await listed.json();
  const summary = body.ladders.find((entry) => entry.ladderId === ladder.ladderId);
  assert.equal(summary.done, 2);
  assert.equal(summary.state, "completed");
  assert.ok(body.templates.some((template) => template.id === "owner-quality-ladder-v1"), "the built-in templates are listed");

  const view = await (await one.GET(null, params(ladder.ladderId))).json();
  assert.equal(view.done, 2);
  assert.deepEqual(view.cells.map((cell) => [cell.arm, cell.run.status, cell.attempts.length]), [[0, "succeeded", 1], [1, "succeeded", 1]]);
  assert.equal(view.cells[1].run.output.mediaKind, "video");
  assert.equal(view.cells[1].run.output.ref.subfolder, `video/lab/${view.cells[1].run.runId}`, "the take the sandbox ComfyUI wrote");
  assert.equal((await one.GET(null, params(randomUUID()))).status, 404);
  assert.equal((await stopRoute.POST(null, params(randomUUID()))).status, 404);
  const stopOver = await stopRoute.POST(null, params(ladder.ladderId));
  assert.equal((await stopOver.json()).ladder.state, "completed", "stopping a finished ladder returns it unchanged");
  const refusedResume = await resumeRoute.POST(null, params(ladder.ladderId));
  assert.equal(refusedResume.status, 409);
  assert.match((await refusedResume.json()).error, /this one is completed/);
});

test("the runner's remaining edges: a prompt id it must infer, a failure with no words, a second runner in one process, and an arm with no control to vary", async () => {
  drain();
  /* A ladder held entirely in fakes: only the runner's own logic executes. */
  const spec = { cells: [{ ordinal: 0, base: 0, arm: 0, seed: 1 }], arms: [{ label: "Control" }], bases: [{ seed: 1 }] };
  const ladder = { ladderId: "fake", state: "running", cursor: 0, cursorAttempt: 1, spec };
  const finished = [];
  let observed = null;
  let now = 0;
  const running = { id: "run-1", status: "running", stopRequested: false, lastError: null, result: { workflowPackageSubmission: { phase: "accepted" } } };
  const fake = (job) => ({
    readLadder: () => (finished.length ? { ...ladder, state: finished[0][0] } : ladder),
    cellRun: () => ({ runId: job.id }),
    getJob: () => job,
    finish: (_id, state, reason) => { finished.push([state, reason]); return true; },
    setWaiting: () => undefined,
    requestStop: () => undefined,
    observe: async (promptId) => { observed = promptId; return { state: "absent" }; },
    sleep: async () => { now += 20_000; },
    now: () => new Date(now),
    pollMs: 0,
  });
  assert.equal(await ladders.driveLabLadder("fake", fake(running)), "failed");
  assert.equal(observed, "run-1", "a submission without a prompt id is read by the Run's own id (the worker's prompt id)");
  assert.match(finished[0][1], /^failed: ComfyUI restarted under the run/);
  finished.length = 0;
  assert.equal(await ladders.driveLabLadder("fake", fake({ id: "run-2", status: "failed", stopRequested: false, lastError: null, result: {} })), "failed");
  assert.equal(finished[0][1], "failed: cell 1 of 1 (Control, seed 1): the Run ended failed");

  /* One runner per ladder per process. */
  const baseRunId = await finishedBase(8989);
  const real = await createLadder({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [] });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const first = ladders.ensureLabLadderRunner(real.ladderId, { readLadder: () => null, sleep: () => gate });
  assert.equal(await ladders.ensureLabLadderRunner(real.ladderId, { readLadder: () => { throw new Error("a second runner must not start"); } }), "already-running");
  assert.equal(await first, "idle");
  release();
  assert.equal(ladders.labLadderRunnerActive(real.ladderId), false);
  /* An arm cell whose control has no Run yet cannot be admitted: there is nothing to vary. */
  const stored = ladderStore.readLabLadderForRunner(real.ladderId);
  await assert.rejects(ladders.labLadderAdmitCell(stored, stored.spec.cells[1], 1, NO_KICK), /The control at seed 8989 has no Run, so this arm has nothing to vary/);
  /* Two worlds name the world a refusal is about; a drawn seed takes the default count; a twin another machine cannot run is refused. */
  const second = await finishedBase(9191);
  const deaf = async (input) => (await import("@/lib/comfy/workflow-package-server")).compileWorkflowPackage({
    ...input,
    bindings: input.bindings.map((binding) => binding.slotId === "saveCrf" ? { ...binding, value: 23 } : binding),
  });
  await assert.rejects(
    ladders.planLabLadder(ladders.parseLabLadderRequest({ baseRunIds: [baseRunId, second], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [] }), { compile: deaf }),
    /^LabLadderError: World 1: Save quality/,
  );
  const drawn = await ladders.planLabLadder(ladders.parseLabLadderRequest({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }] }), { randomSeed: () => 55 });
  assert.deepEqual(drawn.extraSeeds, [55], "two seeds per arm unless asked otherwise");
  assert.throws(() => ladders.parseLabLadderRequest({ baseRunIds: [baseRunId], templateId: 5 }), /templateId must name a template/);
  const pic = await picture();
  const [production] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId: "ltx25-i2v-two-stage", expectedRevision: revision("ltx25-i2v-two-stage"), prompt: PROMPT, inputs: [pic.sha256], slotValues: GEOMETRY, seeds: [2],
  }), NO_KICK);
  await workerStep(() => "succeed");
  await assert.rejects(
    ladders.planLabLadder(ladders.parseLabLadderRequest({ baseRunIds: [production.runId], arms: [{ knob: "package", value: "ltx25-i2v-two-stage-bf16" }], extraSeeds: [] }), { hardwareProfileId: () => "rtx5090" }),
    (error) => error.code === "host-refused" && /^Arm 1: /.test(error.message),
    "the production lane runs on the 5090; its BF16 twin does not, and the arm says so",
  );
  ladderStore.finishLabLadder(real.ladderId, "stopped", "stopped: test", new Date().toISOString());
});

test("resuming at start survives an unreadable ledger, and a resume that loses a race says so", async () => {
  drain();
  const reported = [];
  assert.deepEqual(ladders.ensureLabLadderRunners({ listActive: () => { throw new Error("database is locked"); }, deadLetter: (site, error) => reported.push([site, error.message]) }), []);
  assert.deepEqual(reported, [["resume", "database is locked"]]);
  const baseRunId = await finishedBase(6767);
  const ladder = await createLadder({ baseRunIds: [baseRunId], arms: [{ knob: "slot:saveCrf", value: 12 }], extraSeeds: [] });
  ladderStore.finishLabLadder(ladder.ladderId, "failed", "failed: test", new Date().toISOString());
  assert.throws(
    () => ladders.resumeLabLadder(ladder.ladderId, { resumeRow: () => false, startRunner: () => { throw new Error("must not start"); } }),
    /changed while it was being resumed/,
  );
  const resumed = ladders.resumeLabLadder(ladder.ladderId, { startRunner: () => undefined });
  assert.equal(resumed.cursorAttempt, 1, "a cell never admitted runs as its first attempt");
});

/* ------------------------------------------------------------------------------------------------------------------ *
 * THE WORD TEST (issue #241, Tier 2): a ladder whose every arm takes one phrase out of one take's own words.
 * ------------------------------------------------------------------------------------------------------------------ */
const { receiptSeed } = await import("@/lib/training/training-lineage-server");

test("a Word test takes one phrase out per arm: its words and its compiled graph differ from the control in that alone, and every cell is a new Run at its receipt's seed", async () => {
  drain();
  comfyCalls.length = 0;
  const baseRunId = await finishedBase(808);
  const created = await ladders.createLabLadder(ladders.parseLabLadderRequest({
    baseRunIds: [baseRunId],
    arms: [{ knob: "prompt", value: "the fog" }, { knob: "prompt", value: "the keeper" }],
    extraSeeds: [99],
  }), { startRunner: () => undefined });
  const ladder = created.ladder;
  assert.match(created.name, /^Word test: 2 phrases of "A lighthouse beam/);
  assert.ok(plan.isLabWordTest(ladder.spec));
  assert.deepEqual(ladder.spec.arms.map((arm) => [arm.knob, arm.value, arm.label]), [
    ["control", null, "Control (the base, unchanged)"],
    ["prompt", "the fog", "Without \"the fog\""],
    ["prompt", "the keeper", "Without \"the keeper\""],
  ]);
  assert.equal(ladder.spec.arms[1].prompt, "  A lighthouse beam sweeps; the keeper does not look up.\n", "the phrase and one space beside it, nothing else");
  assert.equal(ladder.spec.arms[2].prompt, "  A lighthouse beam sweeps the fog; does not look up.\n");
  assert.deepEqual(ladder.spec.verification.map((entry) => entry.differences), [["slot:prompt"], ["slot:prompt"]], "compiled: each arm differs from the control in its words alone");
  assert.deepEqual(ladder.spec.cells.map((cell) => [cell.arm, cell.seed]), [[0, 808], [0, 99], [1, 808], [1, 99], [2, 808], [2, 99]], "the take unchanged, then each phrase, at the same two seeds");

  const { log, dependencies } = runner(() => "succeed");
  assert.equal(await ladders.driveLabLadder(ladder.ladderId, dependencies), "completed");
  assert.deepEqual(comfyCalls, [], "nothing reached ComfyUI");
  const runIds = log.admitted.map((entry) => entry.runId);
  assert.equal(new Set([baseRunId, ...runIds]).size, 7, "every cell rendered as a new Run, the control at the take's seed included");
  assert.ok(log.activeAtWait.every((count) => count <= 1), "one Run at a time");
  const [control, controlSecond, fog, fogSecond, keeper] = runIds;
  for (const [runId, words] of [[control, PROMPT], [controlSecond, PROMPT], [fog, ladder.spec.arms[1].prompt], [fogSecond, ladder.spec.arms[1].prompt], [keeper, ladder.spec.arms[2].prompt]]) {
    assert.equal(submittedGraph(runId)["1007"].inputs.text, words, "each cell binds exactly its arm's words");
  }
  assert.deepEqual(edges(fog), [[control, "variant-of"]], "a word arm varies the control at its own seed");
  assert.deepEqual(edges(fogSecond), [[controlSecond, "variant-of"]]);
  assert.equal(sourceOf(jobs.getJob(fog)).variedKnob, "prompt", "and the admission itself checked the words were the one knob");
  assert.deepEqual(log.admitted.map((entry) => receiptSeed(entry.runId)), [808, 99, 808, 99, 808, 99], "each receipt bound its cell's seed");
});

test("a Word test is refused before any Run: a phrase not in the words, one that leaves none, a repeat, a setting beside it, two takes, eleven phrases, and a graph that differs in more than the words", async () => {
  drain();
  const baseRunId = await finishedBase(909);
  const other = await finishedBase(910);
  const before = jobs.listActiveWorkflowPackageJobs().length;
  const request = (body) => ladders.parseLabLadderRequest({ baseRunIds: [baseRunId], extraSeeds: [], ...body });
  const words = (value) => ({ knob: "prompt", value });
  await assert.rejects(ladders.planLabLadder(request({ arms: [words("a tripod")] })), /Arm 1: "a tripod" is not in the take's words as whole words/);
  await assert.rejects(ladders.planLabLadder(request({ arms: [words("fo")] })), /"fo" is not in the take's words as whole words/, "part of a word is not a phrase");
  await assert.rejects(ladders.planLabLadder(request({ arms: [words("A lighthouse beam sweeps the fog; the keeper does not look up.")] })), /leaves no words to render/);
  await assert.rejects(ladders.planLabLadder(request({ arms: [words("the fog"), words("THE FOG")] })), /leaves the same words as an earlier arm/);
  await assert.rejects(ladders.planLabLadder(request({ arms: [words("the fog"), { knob: "slot:saveCrf", value: 12 }] })), /takes words out and changes no setting/);
  await assert.rejects(ladders.planLabLadder(ladders.parseLabLadderRequest({ baseRunIds: [baseRunId, other], arms: [words("the fog")], extraSeeds: [] })), /runs on one take/);
  await assert.rejects(ladders.planLabLadder(request({ arms: ["A", "lighthouse", "beam", "sweeps", "the", "fog", "keeper", "does", "not", "look", "up"].map(words) })), /takes out 1 to 10 phrases/);
  /* A compiler that also moves stage 2's seed whenever the words change: the graph differs in more than the words. */
  const dragging = async (input) => {
    const compiled = await (await import("@/lib/comfy/workflow-package-server")).compileWorkflowPackage(input);
    if (input.bindings.some((binding) => binding.slotId === "prompt" && binding.value !== PROMPT)) {
      return { ...compiled, workflow: { ...compiled.workflow, 1109: { ...compiled.workflow["1109"], inputs: { ...compiled.workflow["1109"].inputs, noise_seed: 43 } } } };
    }
    return compiled;
  };
  await assert.rejects(ladders.planLabLadder(request({ arms: [words("the fog")] }), { compile: dragging }), /differ in 2 places \(slot:prompt, slot:stage2Seed\), not exactly slot:prompt/);
  /* A compiler that drops the new words on the floor: the arm reaches nothing. */
  const deaf = async (input) => (await import("@/lib/comfy/workflow-package-server")).compileWorkflowPackage({
    ...input,
    bindings: input.bindings.map((binding) => binding.slotId === "prompt" ? { ...binding, value: PROMPT } : binding),
  });
  await assert.rejects(ladders.planLabLadder(request({ arms: [words("the fog")] }), { compile: deaf }), /identical to the control's, so this arm would measure noise/);
  const dry = await ladders.createLabLadder(request({ arms: [words("the fog")], dryRun: true }), { startRunner: () => { throw new Error("a dry run starts nothing"); } });
  assert.equal(dry.ladder, null, "the preview admits nothing");
  assert.equal(dry.spec.arms[1].prompt, "  A lighthouse beam sweeps; the keeper does not look up.\n", "and shows the arm's words exactly");
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "no Run was admitted by any refusal or preview");
});
