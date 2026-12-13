/**
 * THE GUARDIAN RECLAIMS AN IDLE POOL AT THE OOM EDGE (DGX Spark, 2026-11-20).
 *
 * 22:45 UTC: the owner's System chip read "memory 93% · OOM edge", 113.6 of
 * 121.7 GB in use, 8 GB available, swap 15/15, the GPU at 0% and the queue
 * empty. ComfyUI, idle, held 48,016 MiB of CUDA allocations and 27.5 GB
 * resident; the planner brain, idle while its pass waited at a gate, held
 * 22,277 MiB and 4.2 GB. Nothing in the guardian looked at an idle pool.
 *
 * Driven through the real `reclaimIdlePoolAtOomEdge`, the real heavy slot, the
 * real switch journal and the real `restartComfyInPlace`, the real planner
 * release (`releasePlannerForRender`) and the real pass-in-flight rule, and
 * the real GPU worker iteration for the wiring, in the isolated database
 * tests/setup.mjs gives every file. The fakes are the pool reading, the
 * planner's service, ComfyUI's launch flags and unit, and the restart exec:
 * nothing real is stopped, restarted or asked.
 */
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const residency = await import("@/lib/projects/model-residency");
const planner = await import("@/lib/projects/planner-residency");
const policy = await import("@/lib/lab/comfy-runtime-policy");
const server = await import("@/lib/lab/comfy-runtime-policy-server");
const lock = await import("@/lib/comfy/ltx-lock");
const { runGpuWorkerIteration } = await import("@/lib/projects/render-job-server");
const { recentTraceReceipts } = await import("@/lib/trace/runtime");
const { cockpitDb } = await import("@/lib/server/sqlite");

const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--gpu-only"]);
const D1 = policy.comfyMemoryPolicyFromArgv(["main.py", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const HAND_STUDIO = Object.freeze({ setBy: "hand", switchId: null, unitPolicy: "studio" });
const EDGE = residency.IDLE_RECLAIM_POLICY.edgeGiB;
const SLOT = "comfy-policy:idle:3:idle-reclaim:pid-test";
/* 22:45: 8 GB available; the planner's 22,277 MiB + 4.2 GB; ComfyUI's 48,016 MiB + 27.5 GB. */
const AT_2245 = 8e9 / 1024 ** 3;
const PLANNER_GIB = 22_277 / 1024 + 4.2e9 / 1024 ** 3;
const COMFY_GIB = 48_016 / 1024 + 27.5e9 / 1024 ** 3;

beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('ltx-slot', 'comfy-memory-policy.switches', 'model-residency.idle-reclaim-hold')").run();
});

function insertGpuRow(kind = "lab-effect") {
  const now = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, ?, 'gpu', 'queued', 'p-reclaim', NULL, NULL, '{}', '{}', ?, ?)`,
  ).run(randomUUID(), kind, now, now);
}

function spendRestartBudget() {
  for (let index = 0; index < policy.SWITCH_RETURN_BUDGET; index += 1) {
    const begun = server.beginComfyPolicySwitch({ from: "studio", to: "studio", reason: "planner-start", jobId: null, liveId: "studio", nowMs: Date.now() });
    server.closeComfyPolicySwitch(begun.switchId, { phase: "verified", detail: "earlier", nowMs: Date.now() });
  }
}

const reclaimTraces = () => recentTraceReceipts(400).filter((receipt) => receipt.kind === "model.idle-reclaim");

/**
 * The 22:45 machine, faked where it is not ours. `available` is MemAvailable
 * (or a list read in turn, the last one repeating); stopping the planner gives
 * back `plannerGiB` and a verified ComfyUI restart gives back `comfyGiB`.
 * The planner's release, the pass rule, the slot, the journal and the restart
 * are the real ones.
 */
function rig({ available = AT_2245, plannerUp = true, pass = null, live = STUDIO, plannerGiB = PLANNER_GIB, comfyGiB = COMFY_GIB, ledger = () => [], drivers = [], profile = "dgx-spark" } = {}) {
  const state = { readings: Array.isArray(available) ? [...available] : [available], freed: 0, plannerUp, log: [], execs: [], activity: [], deadLetters: [], memoryReads: 0, policyReads: 0 };
  const reading = () => {
    state.memoryReads += 1;
    const base = state.readings.length > 1 ? state.readings.shift() : state.readings[0];
    return base === null ? null : base + state.freed;
  };
  const plannerService = {
    configured: () => true,
    plannerUp: async () => state.plannerUp,
    plannerResident: async () => state.plannerUp,
    stopPlanner: async () => {
      state.log.push(`stop-planner@${lock.ltxSlotSnapshot()?.promptId ?? "no-slot"}`);
      state.plannerUp = false;
      state.freed += plannerGiB;
      return { ok: true, output: "planner brain stopped" };
    },
    livePlanningPasses: () => (pass ? [{ id: "pass-take-5", stage: "film-design-style", key: null, status: "running", heartbeatAt: new Date().toISOString() }] : []),
    now: () => Date.now(),
    sleep: async () => undefined,
    pollMs: 1,
    stopConfirmMs: 0,
  };
  const switchDeps = {
    profileId: () => "dgx-spark",
    probeUnit: async () => ({ ok: true, loadState: "loaded", activeState: "active", fragmentPath: null, output: "LoadState=loaded" }),
    claimedGpuJobIds: () => [],
    readPolicy: async () => live,
    readOwnership: () => HAND_STUDIO,
    assertQueueSafe: async () => undefined,
    runRestart: async (to, switchId, options) => {
      state.log.push(`restart-comfy@${lock.ltxSlotSnapshot()?.promptId ?? "no-slot"}`);
      state.execs.push({ to, switchId, options, journalAtExec: server.readComfyPolicySwitches().map((entry) => ({ phase: entry.phase, reason: entry.reason })) });
      state.freed += comfyGiB;
      return { ok: true, exitCode: 0, output: "READY=3" };
    },
    markResidencyCold: () => undefined,
    now: () => Date.now(),
    sleep: async () => undefined,
    pollMs: 2_000,
    verifyMs: 60_000,
    inFlightTtlMs: policy.SWITCH_INFLIGHT_TTL_MS,
  };
  state.deps = {
    profileId: () => profile,
    activeLedgerJobs: ledger,
    activeDrivers: () => drivers,
    readPolicy: async () => {
      state.policyReads += 1;
      return live;
    },
    readSwitches: () => server.readComfyPolicySwitches(),
    /* reserve: the real heavy slot. */
    heartbeat: () => ({ stop: () => undefined }),
    now: () => Date.now(),
    owner: "pid-test",
    readHostMemory: () => ({ availableGb: reading(), swapUsedGb: 15 }),
    planningPassInFlight: () => planner.planningPassInFlight(plannerService),
    releasePlanner: (render, assertLive) => planner.releasePlannerForRender(render, assertLive, { ...plannerService, passWaitMs: 0 }),
    restartInPlace: (request) => server.restartComfyInPlace(request, switchDeps),
    projectsWaitingOnPlanner: () => ["p-take-5"],
    logActivity: (projectId, message) => state.activity.push({ projectId, message }),
    sleep: async () => undefined,
    deadLetter: (site, error) => state.deadLetters.push(`${site}: ${error instanceof Error ? error.message : error}`),
  };
  state.reclaim = (extra = {}) => residency.reclaimIdlePoolAtOomEdge(3, { ...state.deps, ...extra });
  return state;
}

/* ------------------------------------------------------------- the 22:45 state */

test("22:45: an idle ledger, ComfyUI and the planner holding the pool at 8 GB: the planner is released, ComfyUI restarted empty in place inside the heavy slot, and the line written", async () => {
  const state = rig();
  const outcome = await state.reclaim();
  assert.equal(outcome.kind, "reclaimed");
  assert.equal(outcome.planner, "released");
  assert.equal(outcome.comfy, "restarted", `the planner's ${PLANNER_GIB.toFixed(1)} GiB alone leaves less than the edge plus the planner's return`);
  assert.deepEqual(state.log, [`stop-planner@${SLOT}`, `restart-comfy@${SLOT}`], "the planner first, then ComfyUI, both inside the heavy slot");
  assert.equal(state.execs[0].to, "studio", "in place: the policy ComfyUI already runs");
  assert.deepEqual(state.execs[0].journalAtExec.at(-1), { phase: "issued", reason: "idle-reclaim" }, "written ahead under its own reason");
  const entry = server.readComfyPolicySwitches().at(-1);
  assert.equal(entry.reason, "idle-reclaim", "the journal keeps the reason (it is one of its REASONS)");
  assert.equal(entry.phase, "verified");
  assert.equal(lock.ltxSlotSnapshot(), null, "the slot is let go");
  assert.equal(outcome.held, false);
  assert.equal(residency.readIdleReclaimHold(), null, "a reclaim that helped holds nothing");

  assert.match(outcome.message, /^The guardian reclaimed the idle pool at the OOM edge: 7\.5 GiB was available, under the 12 GiB edge, with nothing rendering or queued\./);
  assert.match(outcome.message, /Released the idle planner brain; the next planning pass starts it again through its guarded start\./);
  assert.match(outcome.message, /Restarted ComfyUI empty in place under studio: 33\.1 GiB was under the 40 GiB a reclaim must leave\./);
  assert.match(outcome.message, /Now 105\.6 GiB is available\.$/);
  assert.deepEqual(state.activity, [{ projectId: "p-take-5", message: outcome.message }], "one activity line where the planner's pass waits");
  const traced = reclaimTraces().find((receipt) => receipt.message === outcome.message);
  assert.ok(traced, "and one trace line");
  assert.deepEqual(state.deadLetters, []);
});

test("a planner released into enough room leaves ComfyUI as it is", async () => {
  const state = rig({ available: 10, plannerGiB: 35 });
  const outcome = await state.reclaim();
  assert.equal(outcome.planner, "released");
  assert.equal(outcome.comfy, "not-needed", "45 GiB covers the edge and the planner's return");
  assert.deepEqual(state.execs, []);
  assert.match(outcome.message, /ComfyUI was left as it is: 45\.0 GiB covers the 40 GiB a reclaim must leave\./);
});

/* ------------------------------------------------------- a pass is writing */

test("a planning pass writing: the planner is not released, and ComfyUI is restarted because the pool still needs it", async () => {
  const state = rig({ pass: true });
  const outcome = await state.reclaim();
  assert.equal(outcome.planner, "kept");
  assert.ok(!state.log.some((entry) => entry.startsWith("stop-planner")), "a pass is never cut off");
  assert.equal(state.plannerUp, true);
  assert.equal(outcome.comfy, "restarted");
  assert.match(outcome.message, /Kept the planner brain: the Director's planning pass \(film-design-style\) is writing, and a pass is never cut off\./);
  assert.match(outcome.message, /Restarted ComfyUI empty in place under studio: 7\.5 GiB was under the 12 GiB a reclaim must leave\./);
});

test("a planning pass writing and a pool that has risen over the edge by the second read: nothing is restarted", async () => {
  const state = rig({ pass: true, available: [AT_2245, EDGE + 1] });
  const outcome = await state.reclaim();
  assert.equal(outcome.planner, "kept");
  assert.equal(outcome.comfy, "not-needed", "ComfyUI is restarted only when the pool still needs it");
  assert.deepEqual(state.execs, []);
});

/* ------------------------------------------------------- nothing at all */

test("a GPU row on the ledger, a Lab ladder or chain driving, or a host that is not the Spark: nothing at all", async () => {
  insertGpuRow();
  const ledgerBusy = rig({ ledger: undefined });
  delete ledgerBusy.deps.activeLedgerJobs;
  for (const [name, state] of [
    ["a GPU row (the real ledger)", ledgerBusy],
    ["a Lab chain", rig({ drivers: ["Lab chain c-1"] })],
    ["not the Spark", rig({ profile: "rtx5090" })],
  ]) {
    const outcome = await state.reclaim();
    assert.deepEqual(outcome, { kind: "none" }, name);
    assert.equal(state.memoryReads, 0, `${name}: the pool was not even read`);
    assert.deepEqual(state.log, [], `${name}: nothing stopped or restarted`);
    assert.equal(lock.ltxSlotSnapshot(), null, name);
  }
});

test("the pool over the edge: nothing at all, not even a policy read", async () => {
  const state = rig({ available: EDGE + 0.5 });
  assert.deepEqual(await state.reclaim(), { kind: "none" });
  assert.equal(state.policyReads, 0);
  assert.deepEqual(state.log, []);
});

/* ------------------------------------------------------- the budget */

test("the restart budget spent, or a failed restart's hold: nothing is released or restarted, and the reason is recorded", async () => {
  spendRestartBudget();
  const spent = rig();
  const outcome = await spent.reclaim();
  assert.equal(outcome.kind, "skipped");
  assert.match(outcome.reason, /ComfyUI has been restarted 4 times in 15 minutes, the most an optional restart may add to/);
  assert.deepEqual(spent.log, [], "the planner is not released either");
  assert.equal(lock.ltxSlotSnapshot(), null, "the slot was never taken");
  assert.ok(reclaimTraces().some((receipt) => receipt.message.includes("nothing was reclaimed: ComfyUI has been restarted 4 times")), "the reason is traced");

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'comfy-memory-policy.switches'").run();
  const begun = server.beginComfyPolicySwitch({ from: "studio", to: "studio", reason: "idle-reclaim", jobId: null, liveId: "studio", nowMs: Date.now() });
  server.closeComfyPolicySwitch(begun.switchId, { phase: "failed", detail: "exited 3", rollback: "none", nowMs: Date.now() });
  const failed = rig();
  const held = await failed.reclaim();
  assert.equal(held.kind, "skipped");
  assert.match(held.reason, /a ComfyUI restart failed at .*nothing restarts ComfyUI for 15 minutes after one/);
  assert.deepEqual(failed.log, []);
});

test("a ComfyUI the Cockpit does not restart (d1, or unknown): nothing is released or restarted", async () => {
  const state = rig({ live: D1 });
  const outcome = await state.reclaim();
  assert.equal(outcome.kind, "skipped");
  assert.match(outcome.reason, /ComfyUI runs under d1, and the Cockpit restarts only a studio or d0 ComfyUI/);
  assert.deepEqual(state.log, []);
});

test("a reclaim that did not lift the pool over the edge holds the next one for fifteen minutes: an idle machine never loops", async () => {
  const state = rig({ plannerUp: false, comfyGiB: 0 });
  const first = await state.reclaim();
  assert.equal(first.kind, "reclaimed");
  assert.equal(first.planner, "down");
  assert.equal(first.comfy, "restarted");
  assert.equal(first.held, true);
  assert.match(first.message, /That is still under the edge, so no reclaim is tried for 15 minutes\.$/);
  const hold = residency.readIdleReclaimHold();
  assert.ok(hold && hold.untilMs - Date.now() > 14 * 60_000);

  const second = await state.reclaim();
  assert.equal(second.kind, "skipped");
  assert.match(second.reason, /a reclaim at .* left the pool at 7\.5 GiB, still under the edge, so none is tried again before/);
  assert.equal(state.execs.length, 1, "no second restart");

  const later = await state.reclaim({ now: () => Date.now() + residency.IDLE_RECLAIM_POLICY.holdMs + 1_000 });
  assert.equal(later.kind, "reclaimed", "once the hold has passed it may try again, within the shared budget");
});

test("a superseded worker releases and restarts nothing, and lets the slot go", async () => {
  const state = rig();
  const released = [];
  const outcome = await state.reclaim({
    assertLive: () => {
      throw new Error("The GPU worker generation was superseded during the idle reclaim.");
    },
    releasePlanner: async () => {
      released.push("release");
      return { action: "released", waitedMs: 0 };
    },
  });
  assert.equal(outcome.kind, "skipped");
  assert.deepEqual(released, [], "the fence runs before the planner is touched");
  assert.deepEqual(state.execs, []);
  assert.equal(lock.ltxSlotSnapshot(), null);
  assert.match(state.deadLetters[0], /superseded during the idle reclaim/);
});

/* -------------------------------------------------------- the worker */

test("the GPU worker reclaims on its idle tick, after the idle return, and reads the ledger again when it did", async () => {
  const calls = [];
  const base = {
    reconcile: async () => undefined,
    vramClaimable: async () => true,
    claim: () => null,
    listActive: () => [],
    run: async () => assert.fail("nothing to run"),
    wait: async () => undefined,
    deadLetter: (site, error) => assert.fail(`${site}: ${error}`),
    sealFlights: async () => undefined,
  };
  const idle = (settled, reclaimed) => runGpuWorkerIteration(3, {
    ...base,
    settleIdleMemoryPolicy: async () => {
      calls.push("return-to-studio");
      return settled;
    },
    reclaimIdlePool: async (generation) => {
      calls.push(`reclaim:${generation}`);
      return reclaimed;
    },
  });
  assert.equal(await idle(false, true), "waiting", "a reclaim spent time in the slot: look at the ledger again");
  assert.deepEqual(calls, ["return-to-studio", "reclaim:3"]);
  calls.length = 0;
  assert.equal(await idle(false, false), "idle");
  calls.length = 0;
  assert.equal(await idle(true, true), "waiting");
  assert.deepEqual(calls, ["return-to-studio"], "a return that ran already restarted ComfyUI: no reclaim in the same tick");
});
