/**
 * THE GUARDIAN RELEASES THE PLANNER BRAIN FOR STILLS AND CLIPS (D6, enforced
 * 2026-09-25).
 *
 * The incident: on the DGX Spark the Director's 21 GB planner was left up
 * under the first 22B LTX two-stage clip, and ComfyUI was OOM-killed two
 * minutes in. D6 already said the planner is released for stills and clips;
 * nothing enforced it, and the guardian did not know the planner existed.
 *
 * Driven through the real `prepareEngine` / `prepareHeavyLibraryEngine`, the
 * real release logic, the real planning job store and the real queue
 * snapshot, in the isolated database tests/setup.mjs gives every file. The
 * fakes are the planner's own service (health, stop, start), the clock, and
 * ComfyUI's /queue, answered empty: nothing here reaches a real service, and
 * nothing is ever posted to ComfyUI.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.COMFY_URL = "http://127.0.0.1:9";
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const text = String(url);
  if (text.startsWith("http://127.0.0.1:9/")) {
    if (new URL(text).pathname === "/queue") return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error(`this test answers ComfyUI's /queue only, not ${text}`);
  }
  if (text.startsWith("http://127.0.0.1:8092")) throw new Error("the real planner must never be asked from a test");
  return realFetch(url, init);
};
after(() => {
  globalThis.fetch = realFetch;
});

const residency = await import("@/lib/projects/model-residency");
const planner = await import("@/lib/projects/planner-residency");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const planningJobs = await import("@/lib/projects/planning/job-store");
const { planningTransaction } = await import("@/lib/projects/planning/artifact-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { renderQueueSnapshot } = await import("@/lib/projects/queue-admin");
const { PROJECT_KEYFRAME_RESOURCE_TYPE } = await import("@/lib/projects/project-keyframe-workflow-package-contract");
const { SHOT_CLIP_EFFECT_RESOURCE_TYPE } = await import("@/lib/projects/shot-clip-effect-workflow-package-contract");
const { STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE } = await import("@/lib/projects/storyboard-panel-workflow-package-contract");
const { LAB_RUN_RESOURCE_TYPE } = await import("@/lib/lab/lab-run-contract");
const labChains = await import("@/lib/lab/lab-chain-store");

const HOST_HEALTHY = () => ({ availableGb: 100, swapUsedGb: 0 });

function withProfile(id) {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = id;
  resetRuntimePolicyCache();
  return () => {
    process.env.COCKPIT_HARDWARE_PROFILE = previous;
    resetRuntimePolicyCache();
  };
}

/**
 * The planner's service, faked. `log` is every call in order; `stop` records
 * which engine was resident at that moment, so a test can prove the release
 * happened BEFORE the model was marked loaded. `loading` is a llama-server
 * still mapping its model: its process is alive and /health answers 503, so
 * it is resident but not up.
 */
function fakePlanner({ up = true, loading = false, stopTakes = true, clock = null } = {}) {
  const state = { up, loading, log: [], residentAtStop: undefined, sleeps: 0 };
  let now = 0;
  const deps = {
    plannerUp: async () => {
      state.log.push("health");
      return state.up;
    },
    plannerResident: async () => {
      state.log.push("resident");
      return state.up || state.loading;
    },
    stopPlanner: async () => {
      state.log.push("stop");
      state.residentAtStop = residency.residentEngine();
      if (stopTakes) {
        state.up = false;
        state.loading = false;
      }
      return { ok: stopTakes, output: stopTakes ? "planner brain stopped" : "kill: no such process" };
    },
    startPlanner: async () => {
      state.log.push("start");
      state.up = true;
      return { ok: true, output: "planner brain online" };
    },
    /* A healthy pool for the guarded start (tests/planner-start-orchestrator.test.mjs drives a short one). */
    readPoolGiB: async () => 100,
    restartComfyEmpty: async () => {
      throw new Error("this test never restarts ComfyUI for the planner");
    },
    now: () => now,
    sleep: async (ms) => {
      state.sleeps += 1;
      now += ms;
      await clock?.(state);
    },
    pollMs: 5_000,
    stopConfirmMs: 3_000,
  };
  return { state, deps };
}

/** `prepareEngine`'s own release call, bound to the fake service: the production path with only the service faked. */
function releaseThrough(deps) {
  return (render, assertLive) => planner.releasePlannerForRender(render, assertLive, deps);
}

function insertLedgerRow({ id = randomUUID(), kind, jobClass = "gpu", status = "running", resourceType = null, stage = null, payload = {}, projectId = "p-planner-guardian" }) {
  const now = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, '{}', ?, ?)`,
  ).run(id, kind, jobClass, status, projectId, resourceType, stage, JSON.stringify(payload), now, now);
  return id;
}

function settleLedgerRow(id) {
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
}

/** A planning pass the runner is writing right now: queued, then claimed with a fresh heartbeat. */
function livePass(stage = `residency-test-${randomUUID().slice(0, 8)}`) {
  const runnerId = `runner-${randomUUID()}`;
  planningJobs.createPlanningJob({ projectId: `p-${randomUUID()}`, stage, key: "", inputsSha: "0".repeat(64), passVersion: "residency@1" });
  const { job } = planningJobs.claimNextPlanningJob(runnerId, { stages: [stage], foreignFreshAfter: new Date(Date.now() - 60_000).toISOString() });
  assert.equal(job?.status, "running", "the pass is being written");
  return {
    job,
    finish: () => planningTransaction(() => planningJobs.settlePlanningJobInTransaction(job.id, runnerId, { status: "failed", error: "finished for the test" })),
  };
}

/* ------------------------------------------------------ release for a load */

test("a clip on the Spark stops a planner that is up, before the model is marked loaded; LTX needs no label", async () => {
  const restore = withProfile("dgx-spark");
  try {
    residency.markResidentEngine(null);
    const fake = fakePlanner({ up: true });
    await residency.prepareEngine("ltx", true, () => undefined, {
      readHostMemory: HOST_HEALTHY,
      releasePlanner: releaseThrough(fake.deps),
    });
    assert.deepEqual(fake.state.log, ["resident", "stop", "resident"], "asked, stopped, confirmed gone");
    assert.equal(fake.state.residentAtStop, null, "the planner went down while nothing was loaded yet");
    assert.equal(residency.residentEngine(), "ltx", "then the clip's engine was prepared");
    assert.equal(fake.state.up, false);
  } finally {
    restore();
  }
});

test("a still names itself and releases the planner; a sketch on the same engine family keeps it resident (D6)", async () => {
  const restore = withProfile("dgx-spark");
  try {
    const still = fakePlanner({ up: true });
    await residency.prepareEngine("z-image", true, () => undefined, {
      readHostMemory: HOST_HEALTHY,
      render: { workload: "still", runId: "still-run", projectId: "p-still", shotId: "s1" },
      releasePlanner: releaseThrough(still.deps),
    });
    assert.ok(still.state.log.includes("stop"), "a still releases the planner");
    assert.equal(still.state.up, false);

    const sketch = fakePlanner({ up: true });
    await residency.prepareEngine("z-image", true, () => undefined, {
      readHostMemory: HOST_HEALTHY,
      releasePlanner: releaseThrough(sketch.deps),
    });
    assert.deepEqual(sketch.state.log, [], "a sketch never asks: the planner stays up through the board");
    assert.equal(sketch.state.up, true);
  } finally {
    restore();
  }
});

test("a Qwen still releases the planner before its free; a Qwen library view does not", async () => {
  const calls = [];
  const deps = {
    assertComfyQueueSafe: async () => undefined,
    releasePlanner: async (render) => { calls.push(`release:${render.workload}`); return { action: "released", waitedMs: 0 }; },
    freeComfyMemory: async () => { calls.push("free"); },
    waitForVramHeadroom: async () => 30 * 1_073_741_824,
    markResidentEngine: () => undefined,
    recordColdStart: () => undefined,
  };
  await residency.prepareHeavyLibraryEngine(deps, () => undefined, { workload: "still", runId: "qwen-still", projectId: "p", shotId: "s" });
  assert.deepEqual(calls, ["release:still", "free"], "released first, then the card is freed");
  calls.length = 0;
  await residency.prepareHeavyLibraryEngine(deps, () => undefined);
  assert.deepEqual(calls, ["free"], "a library view keeps the planner");
});

/* ------------------------------------------------ never cut a pass off */

test("with a planning pass writing, the clip waits for it, shows why on the queue, and stops the planner only after", async () => {
  const restore = withProfile("dgx-spark");
  try {
    residency.markResidentEngine(null);
    const pass = livePass();
    const runId = insertLedgerRow({ kind: "render-stage", stage: "clip", status: "running", payload: { engine: "ltx" } });
    const seen = [];
    const fake = fakePlanner({
      up: true,
      clock: async (state) => {
        seen.push({ stopped: state.log.includes("stop"), note: planner.readPlannerResidencyNotes().renderWait });
        if (state.sleeps === 2) {
          const row = (await renderQueueSnapshot()).items.find((item) => item.jobId === runId);
          seen.push({ queueRow: row });
        }
        if (state.sleeps === 3) pass.finish();
      },
    });
    const outcome = await planner.releasePlannerForRender({ workload: "clip", runId, projectId: "p-planner-guardian" }, () => undefined, fake.deps);
    assert.equal(outcome.action, "released");
    assert.equal(outcome.waitedMs, 15_000, "three polls of five seconds");
    const waits = seen.filter((entry) => "stopped" in entry);
    assert.equal(waits.length, 3);
    for (const entry of waits) {
      assert.equal(entry.stopped, false, "never stopped while the pass was writing");
      assert.equal(entry.note?.runId, runId, "the wait is recorded against this render");
    }
    const queued = seen.find((entry) => "queueRow" in entry).queueRow;
    assert.equal(queued.waiting, waits[0].note.message, "the queue row says what it waits for");
    assert.deepEqual(fake.state.log, ["resident", "stop", "resident"], "the planner is asked only after the pass is done");
    assert.equal(planner.readPlannerResidencyNotes().renderWait, null, "the note clears when the wait ends");
    const after = (await renderQueueSnapshot()).items.find((item) => item.jobId === runId);
    assert.equal(after.waiting, undefined);
    settleLedgerRow(runId);
  } finally {
    restore();
  }
});

test("a pass that outlasts the wait refuses the clip: nothing is stopped and nothing is loaded", async () => {
  const restore = withProfile("dgx-spark");
  const pass = livePass();
  try {
    residency.markResidentEngine(null);
    const fake = fakePlanner({ up: true });
    await assert.rejects(
      residency.prepareEngine("ltx", true, () => undefined, {
        readHostMemory: HOST_HEALTHY,
        releasePlanner: releaseThrough({ ...fake.deps, passWaitMs: 20_000 }),
      }),
      /was still writing after .* minutes.*Nothing was stopped/s,
    );
    assert.ok(!fake.state.log.includes("stop"), "the pass is never cut off");
    assert.equal(residency.residentEngine(), null, "the clip's engine was never prepared");
    assert.equal(planner.readPlannerResidencyNotes().renderWait, null, "a refusal clears its note too");
  } finally {
    pass.finish();
    restore();
  }
});

test("a planner that does not go down refuses the render instead of loading beside it", async () => {
  const restore = withProfile("dgx-spark");
  try {
    residency.markResidentEngine(null);
    const fake = fakePlanner({ up: true, stopTakes: false });
    await assert.rejects(
      residency.prepareEngine("ltx", true, () => undefined, {
        readHostMemory: HOST_HEALTHY,
        releasePlanner: releaseThrough(fake.deps),
      }),
      /could not be released before this clip/,
    );
    assert.equal(residency.residentEngine(), null, "never marked loaded");
  } finally {
    restore();
  }
});

/*
 * A PLANNER STILL MAPPING ITS MODEL IS TAKING ITS 21 GB (review, 2026-09-25).
 * llama-server answers /health with 503 while it loads, which reads as down.
 * Deciding from /health let a clip load beside a planner that finished
 * mapping under it: a start from the System page moments before, or a pass's
 * start that timed out and left its process loading.
 */
test("a planner still loading its model (/health 503, not up) is stopped before a clip's load, and confirmed gone", async () => {
  const restore = withProfile("dgx-spark");
  try {
    residency.markResidentEngine(null);
    const fake = fakePlanner({ up: false, loading: true });
    await residency.prepareEngine("ltx", true, () => undefined, {
      readHostMemory: HOST_HEALTHY,
      releasePlanner: releaseThrough(fake.deps),
    });
    assert.deepEqual(fake.state.log, ["resident", "stop", "resident"], "a loading planner is stopped like one that is up");
    assert.equal(fake.state.residentAtStop, null, "stopped before anything was loaded");
    assert.equal(fake.state.loading, false);
    assert.equal(residency.residentEngine(), "ltx");

    residency.markResidentEngine(null);
    const stuck = fakePlanner({ up: false, loading: true, stopTakes: false });
    await assert.rejects(
      residency.prepareEngine("ltx", true, () => undefined, {
        readHostMemory: HOST_HEALTHY,
        releasePlanner: releaseThrough(stuck.deps),
      }),
      /could not be released before this clip: it is still running after a stop/,
    );
    assert.equal(residency.residentEngine(), null, "a loading planner that will not go is never loaded beside");
  } finally {
    residency.markResidentEngine(null);
    restore();
  }
});

/* ------------------------------------------------------- when to do nothing */

test("with the planner down and no pass writing, the release stops nothing and starts nothing", async () => {
  const restore = withProfile("dgx-spark");
  try {
    const fake = fakePlanner({ up: false });
    const outcome = await planner.releasePlannerForRender({ workload: "clip" }, () => undefined, fake.deps);
    assert.equal(outcome.action, "already-down");
    assert.deepEqual(fake.state.log, ["resident"]);
    const again = await planner.releasePlannerForRender({ workload: "clip" }, () => undefined, fake.deps);
    assert.equal(again.action, "already-down", "idempotent");
    assert.deepEqual(fake.state.log, ["resident", "resident"]);
  } finally {
    restore();
  }
});

test("off the Spark the planner is not a service here: a clip asks and stops nothing", async () => {
  const restore = withProfile("rtx5090");
  try {
    residency.markResidentEngine(null);
    const fake = fakePlanner({ up: true });
    await residency.prepareEngine("ltx", true, () => undefined, {
      readHostMemory: HOST_HEALTHY,
      releasePlanner: releaseThrough(fake.deps),
    });
    assert.deepEqual(fake.state.log, [], "not asked, not stopped");
    assert.equal(residency.residentEngine(), "ltx");
    assert.equal((await planner.planningClaimHold(fake.deps)), null, "and the runner is never held");
    assert.equal(await planner.ensurePlannerForPass({ jobId: "j", projectId: "p", stage: "song-notes" }, fake.deps), "not-configured");
    assert.deepEqual(fake.state.log, []);
  } finally {
    residency.markResidentEngine(null);
    restore();
  }
});

/* ------------------------------------------------ what counts as a render */

test("stills and clips are named by kind and resource type, from the contracts' own constants", () => {
  const row = (kind, resourceType = null, payload = {}) => ({ kind, resourceType, payload });
  assert.equal(planner.isStillOrClipRender(row("workflow-package", PROJECT_KEYFRAME_RESOURCE_TYPE, { engine: "z-image" })), true);
  assert.equal(planner.isStillOrClipRender(row("workflow-package", SHOT_CLIP_EFFECT_RESOURCE_TYPE, { engine: "ltx" })), true);
  assert.equal(planner.isStillOrClipRender(row("workflow-package", "character-look", { engine: "ltx" })), true, "any LTX package is a clip-sized load");
  assert.equal(planner.isStillOrClipRender(row("workflow-package", STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE, { engine: "z-image" })), false, "a sketch is the board");
  assert.equal(planner.isStillOrClipRender(row("render-stage")), true);
  assert.equal(planner.isStillOrClipRender(row("render-batch")), true, "a batch between two shots holds no GPU row");
  assert.equal(planner.isStillOrClipRender(row("audio-separation")), false);
  /* The worker releases the planner for every Lab Run, a z-image or klein still included, so each one holds the runner too. */
  assert.equal(planner.isStillOrClipRender(row("workflow-package", LAB_RUN_RESOURCE_TYPE, { engine: "z-image" })), true, "a Lab still is a still");
  assert.equal(planner.isStillOrClipRender(row("workflow-package", LAB_RUN_RESOURCE_TYPE, { engine: "flux2-klein" })), true);
});

test("a queued Lab still holds the runner even with the planner up, and a running Lab ladder or chain holds it between two of its Runs", async () => {
  const restore = withProfile("dgx-spark");
  try {
    const labStill = { kind: "workflow-package", jobClass: "gpu", resourceType: LAB_RUN_RESOURCE_TYPE, payload: { engine: "z-image" } };
    const hold = (up, rows, drivers = []) => planner.planningClaimHold({ ...fakePlanner({ up }).deps, activeLedgerJobs: () => rows, activeLabDrivers: () => drivers });
    assert.equal(await hold(true, [labStill]), planner.PLANNER_HOLD_FOR_RENDERS, "no pass is claimed while a Lab still waits for the planner's release");
    /* Between two cells or windows the ledger is empty, and the ladder or chain is still rendering. */
    assert.equal(await hold(true, [], ["lab ladder x"]), planner.PLANNER_HOLD_FOR_RENDERS);
    assert.equal(await hold(false, [], ["lab chain y"]), planner.PLANNER_HOLD_FOR_RENDERS);
    const fake = fakePlanner({ up: false });
    await assert.rejects(
      planner.ensurePlannerForPass({ jobId: "j9", projectId: "p-planner-guardian", stage: "song-notes" }, { ...fake.deps, activeLedgerJobs: () => [], activeLabDrivers: () => ["lab chain y"] }),
      (error) => planner.isPlannerHeldForRenders(error) && error.message === planner.PLANNER_HOLD_FOR_RENDERS,
    );
    assert.ok(!fake.state.log.includes("start"), "the 21 GB planner never starts in the gap between two windows");

    /* The default reads the real Lab tables: a running chain with windows ahead refuses a start; once it is past its windows it does not. */
    const chainId = randomUUID();
    labChains.insertLabChain({
      chainId, tool: "upscale", engine: "ltx-pixel-x2", step: "windows",
      source: { origin: { kind: "upload" }, original: null, input: { ref: { filename: "x.mp4", subfolder: "lab", type: "output" }, sha256: "a".repeat(64), byteLength: 1, extension: "mp4", mediaKind: "video" }, width: 256, height: 144, frames: 49, fpsNumerator: 24, fpsDenominator: 1, audioCodec: "aac" },
      spec: { model: { mode: "upscale" } },
      windows: [], result: {}, createdAt: new Date().toISOString(),
    });
    const quiet = { ...fakePlanner({ up: false }).deps, activeLedgerJobs: () => [] };
    delete quiet.activeLabDrivers;
    assert.match(planner.plannerStartRefusal(quiet) ?? "", /a still or a clip is rendering or queued/);
    labChains.updateLabChain(chainId, () => ({ step: "master" }));
    assert.equal(planner.plannerStartRefusal(quiet), null, "a chain in its CPU master has no GPU work left");
    labChains.updateLabChain(chainId, () => ({ status: "completed", step: "done" }));
  } finally {
    restore();
  }
});

/* -------------------------------------------- the pass's start, at the edge */

test("a pass that finds the planner down with the GPU busy is held, never started; with the GPU idle it starts it", async () => {
  const restore = withProfile("dgx-spark");
  try {
    /* Not a still or a clip: GPU work of another kind (a VLM analysis) still keeps a 21 GB start off the card. */
    const other = insertLedgerRow({ kind: "scene-builder-analysis", status: "queued" });
    const fake = fakePlanner({ up: false });
    await assert.rejects(
      planner.ensurePlannerForPass({ jobId: "j1", projectId: "p-planner-guardian", stage: "song-notes" }, fake.deps),
      (error) => planner.isPlannerHeldForRenders(error) && error.message === planner.PLANNER_HOLD_FOR_GPU,
    );
    assert.ok(!fake.state.log.includes("start"), "never started while anything is on the GPU ledger");
    settleLedgerRow(other);

    assert.equal(await planner.ensurePlannerForPass({ jobId: "j1", projectId: "p-planner-guardian", stage: "song-notes" }, fake.deps), "started");
    assert.deepEqual(fake.state.log, ["health", "health", "start", "health"]);
    assert.equal(await planner.ensurePlannerForPass({ jobId: "j2", projectId: "p-planner-guardian", stage: "look" }, fake.deps), "up", "already up: nothing to start");
    assert.equal(fake.state.log.filter((entry) => entry === "start").length, 1);
  } finally {
    restore();
  }
});

test("a start that fails is reported, and the pass meets the brain client's own not-running error", async () => {
  const restore = withProfile("dgx-spark");
  try {
    const fake = fakePlanner({ up: false });
    const outcome = await planner.ensurePlannerForPass(
      { jobId: "j3", projectId: "p-planner-guardian", stage: "song-notes" },
      { ...fake.deps, startPlanner: async () => ({ ok: false, output: "missing model" }) },
    );
    assert.equal(outcome, "start-failed");
  } finally {
    restore();
  }
});

/* ------------------------------------------ when the runner holds the queue */

test("the runner holds passes for a still or a clip whatever the planner does, and for any GPU work only while the planner is down", async () => {
  const restore = withProfile("dgx-spark");
  try {
    const clip = { kind: "render-stage", jobClass: "gpu", resourceType: null, payload: {} };
    const vlm = { kind: "scene-builder-analysis", jobClass: "gpu", resourceType: null, payload: {} };
    const hold = (up, rows) => planner.planningClaimHold({ ...fakePlanner({ up }).deps, activeLedgerJobs: () => rows });
    assert.equal(await hold(true, [clip]), planner.PLANNER_HOLD_FOR_RENDERS, "renders go first: the guardian is releasing the planner");
    assert.equal(await hold(false, [clip]), planner.PLANNER_HOLD_FOR_RENDERS);
    assert.equal(await hold(true, [vlm]), null, "the planner already up is not a start: the pass runs");
    assert.equal(await hold(false, [vlm]), planner.PLANNER_HOLD_FOR_GPU, "a pass would have to start it under GPU work");
    assert.equal(await hold(false, []), null, "an idle GPU: claim, and the pass starts it");
  } finally {
    restore();
  }
});
