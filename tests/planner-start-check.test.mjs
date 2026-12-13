/**
 * "CHECK AGAIN NOW": THE ONE EARLY PATH PAST A HELD PLANNER START, WHICH NEVER
 * BYPASSES THE HOLD (owner ruling 2, 2026-11-24; the guard's active mode).
 *
 * A held start may be tried early once, and only when the guardian can verify
 * that something changed since the failure: ComfyUI emptied by the
 * orchestrator when the failed start could not empty it, or BOTH free memory
 * up by 32 GiB AND the Normal zone's free blocks of 8 MiB or more up by 64
 * (`EARLY_RECHECK`). Every admission check runs again first; the attempt is
 * the guarded start itself; one that fails writes a new full hold. Driven
 * through the real guardian, journal, ledger, idle restart and heavy slot in
 * the isolated database; the host memory is a fake reading.
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const residency = await import("@/lib/projects/model-residency");
const planner = await import("@/lib/projects/planner-residency");
const policy = await import("@/lib/lab/comfy-runtime-policy");
const server = await import("@/lib/lab/comfy-runtime-policy-server");
const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { POST: servicePOST } = await import("../app/api/system/service/route.ts");

const GIB = 1024 ** 3;
const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--gpu-only"]);
const HAND_STUDIO = Object.freeze({ setBy: "hand", switchId: null, unitPolicy: "studio" });
const NEED = policy.plannerStartMinAvailableGiB();
const CRASH = "starting planner brain (Qwen3.6-35B-A3B, GPU, ctx 65536, slots 1, prompt cache 1024 MiB) on :8092\n"
  + "planner brain exited while starting: CUDA error: out of memory";
const PASS = Object.freeze({ jobId: "pass-check", projectId: "p-planner-check", stage: "film-design-style" });

after(() => planner.setPlannerResidencyForTests(null));
beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('ltx-slot', 'comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
});

/** A host reading with the facts the check compares: free memory and the free blocks of 8 MiB or more. */
function reading(freeGiB, blocks8) {
  return {
    memFreeBytes: freeGiB * GIB,
    memAvailableBytes: 100 * GIB,
    cachedBytes: 50 * GIB,
    buddy: { pageBytes: 4096, orders: [], unusableFreeIndex: [], fragmentationIndex: [], largestFreeBlockBytes: blocks8 > 0 ? 8 * 1024 ** 2 : 4 * 1024 ** 2, freeBytesInBlocksAtLeast2MiB: 0, freeBlocksAtLeast8MiB: blocks8 },
    measuredCgroup: { reachable: false, reason: "test" },
    cacheOutsideCgroupBytes: null,
    normalZone: null,
    compaction: null,
  };
}

function storedHold() {
  const row = cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = 'planner-residency.start-hold'").get();
  return row ? JSON.parse(row.value) : null;
}

function spendRestartBudget() {
  for (let index = 0; index < policy.SWITCH_RETURN_BUDGET; index += 1) {
    const begun = server.beginComfyPolicySwitch({ from: "studio", to: "studio", reason: "node-pack-reload", jobId: null, liveId: "studio", nowMs: Date.now() - 120_000 });
    server.closeComfyPolicySwitch(begun.switchId, { phase: "verified", detail: "earlier", nowMs: Date.now() - 119_000 });
  }
  /* A Run since then: ComfyUI may hold something, so the budget is what stops the restart. */
  const at = new Date(Date.now() - 60_000).toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'lab-effect', 'gpu', 'succeeded', 'p-planner-check', NULL, NULL, '{}', '{}', ?, ?)`,
  ).run(randomUUID(), at, at);
}

function rig({ crashes = 0, memory = () => reading(11, 0), pool = NEED + 10, clock = 0 } = {}) {
  const state = { log: [], up: false, clock, crashesLeft: crashes, memory, pool, passes: [] };
  const switchDeps = {
    profileId: () => "dgx-spark",
    probeUnit: async () => ({ ok: true, loadState: "loaded", activeState: "active", fragmentPath: null, output: "LoadState=loaded" }),
    claimedGpuJobIds: () => [],
    readPolicy: async () => STUDIO,
    readOwnership: () => HAND_STUDIO,
    assertQueueSafe: async () => undefined,
    runRestart: async () => {
      state.log.push("comfy-restart");
      return { ok: true, exitCode: 0, output: "READY=3" };
    },
    markResidencyCold: () => undefined,
    now: () => Date.now(),
    sleep: async () => undefined,
    pollMs: 2_000,
    verifyMs: 60_000,
    inFlightTtlMs: policy.SWITCH_INFLIGHT_TTL_MS,
  };
  const idleDeps = {
    profileId: () => "dgx-spark",
    activeLedgerJobs: () => jobs.listActiveGpuJobs(),
    activeDrivers: () => [],
    readPolicy: async () => STUDIO,
    readSwitches: () => server.readComfyPolicySwitches(),
    heartbeat: () => ({ stop: () => undefined }),
    now: () => Date.now(),
    owner: "pid-test",
    workerGeneration: async () => 7,
    restartInPlace: (request) => server.restartComfyInPlace(request, switchDeps),
  };
  state.deps = {
    mode: "active",
    configured: () => true,
    plannerUp: async () => state.up,
    plannerResident: async () => state.up,
    stopPlanner: async () => {
      state.up = false;
      return { ok: true, output: "planner brain stopped" };
    },
    startPlanner: async () => {
      state.log.push("start");
      if (state.crashesLeft > 0) {
        state.crashesLeft -= 1;
        return { ok: false, output: CRASH };
      }
      state.up = true;
      return { ok: true, output: "planner brain online — http://127.0.0.1:8092" };
    },
    livePlanningPasses: () => state.passes,
    activeLedgerJobs: () => jobs.listActiveGpuJobs(),
    activeLabDrivers: () => [],
    comfyReturnPending: async () => false,
    readPoolGiB: async () => (typeof state.pool === "function" ? state.pool() : state.pool),
    readHostMemory: async () => state.memory(),
    restartComfyEmpty: (purpose, inside) => residency.restartComfyInPlaceForPlanner(purpose, inside, idleDeps),
    now: () => state.clock,
    sleep: async (ms) => {
      state.clock += ms;
    },
    settleWaitMs: 60_000,
    restartWaitMs: 60_000,
    poolPollMs: 2_000,
    startRetryMs: 120_000,
  };
  state.pass = async () => {
    try {
      return await planner.ensurePlannerForPass(PASS, state.deps);
    } catch (error) {
      assert.ok(planner.isPlannerHeldForRenders(error), String(error));
      return "held";
    }
  };
  state.check = () => planner.checkHeldPlannerStart(state.deps);
  return state;
}

/** Two dead launches (ComfyUI restarted between them): a full 15-minute hold with the failure's readings. */
async function heldStart(options) {
  const state = rig({ crashes: 2, ...options });
  assert.equal(await state.pass(), "held");
  assert.ok(storedHold().readings, "the hold records the failure's readings");
  return state;
}

test("nothing held: Check again starts nothing and says so; a planner that is up is up", async () => {
  const state = rig();
  assert.deepEqual(await state.check(), { ok: false, output: "No start is held now. Press Start.", held: false });
  assert.deepEqual(state.log, []);

  const heldButUp = await heldStart({});
  heldButUp.up = true;
  assert.deepEqual(await heldButUp.check(), { ok: true, output: "planner brain already up", held: false });
});

test("held, and nothing the guardian can verify has changed: refused with the comparison and the hold's real end; nothing launched", async () => {
  const state = await heldStart({ memory: () => reading(11, 0) });
  const launches = state.log.length;
  const until = new Date(storedHold().untilMs).toISOString();
  const result = await state.check();
  assert.equal(result.held, true);
  assert.match(result.output, /^Not tried early: nothing the guardian can verify has changed since the start was held at .* \(free memory 11\.0 GiB then, 11\.0 GiB now; free blocks of 8 MiB or more in the Normal zone 0 then, 0 now\)\. The start stays held until /);
  assert.ok(result.output.endsWith(`The start stays held until ${until}.`));
  assert.equal(state.log.length, launches, "no launch");
  assert.equal(storedHold().earlyAttemptUsed, undefined, "the early attempt is still there");
});

test("free memory alone, or the large blocks alone, is not enough: both must have changed past the thresholds", async () => {
  const freeOnly = await heldStart({ memory: () => reading(11, 0) });
  freeOnly.memory = () => reading(11 + 40, 10);
  assert.equal((await freeOnly.check()).held, true, "40 GiB more free but only 10 blocks of 8 MiB");

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
  const blocksOnly = await heldStart({ memory: () => reading(11, 0) });
  blocksOnly.memory = () => reading(11 + 20, 200);
  assert.equal((await blocksOnly.check()).held, true, "200 blocks of 8 MiB but only 20 GiB more free");
});

test("a verified large recovery of free memory AND large blocks: exactly one early guarded start, and the hold is cleared when it comes up", async () => {
  const state = await heldStart({ memory: () => reading(11, 0) });
  state.memory = () => reading(11 + planner.EARLY_RECHECK.minFreeGainBytes / GIB, planner.EARLY_RECHECK.minFreeBlocksAtLeast8MiB);
  const before = state.log.length;
  const result = await state.check();
  assert.equal(result.ok, true, result.output);
  assert.match(result.output, /^free memory rose from 11\.0 GiB to 43\.0 GiB and the Normal zone's free blocks of 8 MiB or more from 0 to 64, so one early start was allowed\. Planner brain started for the System page \(checked again\)/);
  assert.deepEqual(state.log.slice(before), ["start"], "one launch");
  assert.equal(storedHold(), null);
});

test("an early attempt that fails re-arms the full hold with new readings, and its early attempt stays used", async () => {
  const state = await heldStart({ memory: () => reading(11, 0) });
  const firstUntil = storedHold().untilMs;
  state.memory = () => reading(60, 100);
  state.crashesLeft = 2;
  state.clock += 60_000;
  const result = await state.check();
  assert.equal(result.held, true);
  const hold = storedHold();
  assert.ok(hold.untilMs > firstUntil, "a new full hold");
  assert.equal(hold.earlyAttemptUsed, true, "the used early attempt stays used until a start comes up or the hold runs out");
  assert.equal(hold.readings.memFreeBytes, 60 * GIB, "the new failure's readings are kept");
  const again = await state.check();
  assert.match(again.output, /this hold's one early attempt has already been made/);
});

test("the early attempt is used once: a hold whose attempt was made refuses another", async () => {
  const state = await heldStart({});
  const hold = storedHold();
  cockpitDb().prepare("UPDATE cockpit_kv SET value = ? WHERE key = 'planner-residency.start-hold'").run(JSON.stringify({ ...hold, earlyAttemptUsed: true }));
  state.memory = () => reading(200, 500);
  assert.match((await state.check()).output, /^Not tried early: this hold's one early attempt has already been made\./);
});

test("every admission check runs again: GPU work, a pass in flight, or a short pool refuse the check before anything is compared", async () => {
  const state = await heldStart({});
  state.memory = () => reading(200, 500);
  state.passes = [{ id: "p1", stage: "film-design-style", key: null }];
  assert.match((await state.check()).output, /a planning pass \(film-design-style\) is in flight/);
  state.passes = [];
  state.pool = 10;
  assert.match((await state.check()).output, /the pool has 10\.0 GiB available, and a start needs \d+ GiB/);
  state.pool = NEED + 10;
  const at = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'scene-builder-analysis', 'gpu', 'queued', 'p-planner-check', NULL, NULL, '{}', '{}', ?, ?)`,
  ).run(randomUUID(), at, at);
  assert.match((await state.check()).output, new RegExp(planner.PLANNER_HOLD_FOR_GPU.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("ComfyUI emptied by the orchestrator after a start whose restart was refused: verified, one early start", async () => {
  spendRestartBudget();
  const state = rig({ crashes: 1 });
  assert.equal(await state.pass(), "held");
  const hold = storedHold();
  assert.equal(hold.readings.comfyRestarted, false);
  assert.equal(hold.readings.comfyEmptyAtFailure, false);
  /* The orchestrator restarts ComfyUI later (its budget recovered); nothing runs after it. */
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  const begun = server.beginComfyPolicySwitch({ from: "studio", to: "studio", reason: "system-page", jobId: null, liveId: "studio", nowMs: Date.now() + 1_000 });
  server.closeComfyPolicySwitch(begun.switchId, { phase: "verified", detail: "later", nowMs: Date.now() + 2_000 });
  const result = await state.check();
  assert.equal(result.ok, true, result.output);
  assert.match(result.output, /^ComfyUI was restarted empty by the orchestrator at .*, after the start was held, so one early start was allowed\./);
});

test("a hold written before the readings existed cannot be compared: refused", async () => {
  const state = rig();
  cockpitDb().prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES ('planner-residency.start-hold', ?, ?)`,
  ).run(JSON.stringify({ message: "old hold", since: new Date(0).toISOString(), untilMs: 900_000 }), new Date().toISOString());
  assert.match((await state.check()).output, /recorded no readings at the failure/);
});

test("the System page asks through the route: in shadow mode the action is unknown, as on main; in active the guardian answers", async () => {
  planner.setPlannerResidencyForTests({ configured: () => true, mode: "shadow" });
  const post = (body) => servicePOST(new Request("http://cockpit.invalid/api/system/service", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  const shadow = await post({ id: "planner", action: "check" });
  assert.equal(shadow.status, 400);
  assert.equal((await shadow.json()).error, "action must be start|stop|restart");

  planner.setPlannerResidencyForTests({ configured: () => true, mode: "active", plannerUp: async () => false });
  const active = await post({ id: "planner", action: "check" });
  assert.equal(active.status, 409);
  assert.equal((await active.json()).error, "No start is held now. Press Start.");
  const other = await post({ id: "comfyui", action: "check" });
  assert.equal(other.status, 400, "only the planner has a check");
  planner.setPlannerResidencyForTests(null);
});

test("the page sees a held start only in active mode", async () => {
  const state = await heldStart({});
  const shown = await planner.plannerStartHoldForPage(state.deps);
  assert.equal(shown.earlyCheck, true);
  assert.equal(shown.until, new Date(storedHold().untilMs).toISOString());
  assert.equal(await planner.plannerStartHoldForPage({ ...state.deps, mode: "shadow" }), null);
});

/* ------------------------------------------------------- review, 2026-11-24 */

test("two concurrent Check again now requests on one hold: exactly one early start", async () => {
  const state = await heldStart({ memory: () => reading(11, 0) });
  state.memory = () => reading(11 + 40, 100);
  const before = state.log.length;
  const results = await Promise.all([state.check(), state.check()]);
  assert.equal(state.log.slice(before).filter((entry) => entry === "start").length, 1, "one launch, not two");
  assert.equal(results.filter((result) => result.ok).length, 1);
  const refused = results.find((result) => !result.ok);
  assert.equal(refused.held, true);
  assert.match(refused.output, /another check took this hold's one early attempt first, or the hold changed/);
});

/** A hold, then an allowed early attempt that does NOT come up for the reason `setup` arranges. */
async function failedEarlyAttempt(setup) {
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
  const state = await heldStart({ memory: () => reading(11, 0) });
  const previous = storedHold();
  state.memory = () => reading(60, 100);
  state.clock += 60_000;
  setup(state);
  const result = await state.check();
  return { state, previous, result, after: storedHold() };
}

/** After a start that did not come up: the hold ends no earlier than before nor than a quarter hour from now; its attempt stays used. */
function assertNotShortened({ previous, result, after }, what, words) {
  assert.equal(result.held, true, `${what}: held`);
  assert.match(result.output, words, `${what}: the start ended where this case puts it`);
  const writtenAt = Date.parse(after.since);
  assert.ok(after.untilMs >= Math.max(previous.untilMs, writtenAt + policy.SWITCH_FAILURE_HOLD_MS), `${what}: until ${after.untilMs} not shortened (was ${previous.untilMs})`);
  assert.equal(after.earlyAttemptUsed, true, `${what}: the early attempt stays used`);
}

/** The pool covers a start for its first `goodReads` readings, then is short. */
const poolThenShort = (goodReads) => {
  let reads = 0;
  return () => (reads++ < goodReads ? NEED + 10 : NEED - 1);
};

test("a failed early attempt never shortens the hold nor clears its used attempt, whatever stopped it", async () => {
  assertNotShortened(await failedEarlyAttempt((state) => {
    state.deps.comfyEmptySince = async () => null;
    state.deps.restartComfyEmpty = async () => ({ kind: "refused", reason: "fixture: the restart budget is spent" });
    state.crashesLeft = 1;
  }), "ComfyUI's restart refused", /ComfyUI was not restarted to empty the pool \(fixture: the restart budget is spent\)/);
  assertNotShortened(await failedEarlyAttempt((state) => {
    state.deps.comfyEmptySince = async () => null;
    state.deps.restartComfyEmpty = async () => ({ kind: "failed", reason: "fixture: exit 3", record: null });
    state.crashesLeft = 1;
  }), "ComfyUI's restart failed", /ComfyUI's restart to empty the pool failed \(fixture: exit 3\)/);
  assertNotShortened(await failedEarlyAttempt((state) => {
    state.deps.comfyEmptySince = async () => null;
    state.deps.restartComfyEmpty = async (_purpose, inside) => ({ kind: "restarted", record: { id: "r" }, after: await inside() });
    state.pool = poolThenShort(2);
    state.crashesLeft = 1;
  }), "the pool short after ComfyUI's restart", /ComfyUI was restarted empty for it, and the pool still has/);
  assertNotShortened(await failedEarlyAttempt((state) => {
    state.pool = poolThenShort(2);
    state.crashesLeft = 1;
  }), "the pool short before the second launch, ComfyUI known empty", /so it was not restarted, and before a second launch the pool had/);
  assertNotShortened(await failedEarlyAttempt((state) => {
    state.pool = poolThenShort(1);
  }), "the pool short at the early start's settle", /the pool had .* available after \d+ s, and it needs \d+ GiB\. ComfyUI has run nothing since its restart at .*, so it was not restarted\./);
});

test("an early attempt held for GPU work arriving mid-start keeps the hold's attempt used, written by the claim itself", async () => {
  const state = await heldStart({ memory: () => reading(11, 0) });
  const untilBefore = storedHold().untilMs;
  state.memory = () => reading(60, 100);
  state.pool = poolThenShort(1);
  let inserted = false;
  const sleep = state.deps.sleep;
  state.deps.sleep = async (ms) => {
    if (!inserted) {
      inserted = true;
      const at = new Date().toISOString();
      cockpitDb().prepare(
        `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
         VALUES (?, 'scene-builder-analysis', 'gpu', 'queued', 'p-planner-check', NULL, NULL, '{}', '{}', ?, ?)`,
      ).run(randomUUID(), at, at);
    }
    await sleep(ms);
  };
  const before = state.log.length;
  const result = await state.check();
  assert.equal(result.held, true);
  assert.match(result.output, new RegExp(planner.PLANNER_HOLD_FOR_GPU.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(state.log.length, before, "nothing launched");
  assert.equal(storedHold().earlyAttemptUsed, true, "the claim marked it used");
  assert.equal(storedHold().untilMs, untilBefore, "and the hold is the same hold");
});

test("the block gain is counted from the blocks at the failure, not from zero", async () => {
  const state = await heldStart({ memory: () => reading(11, 50) });
  state.memory = () => reading(11 + 40, 100);
  assert.match((await state.check()).output, /nothing the guardian can verify has changed/, "100 blocks is at least 64, but only 50 more than at the failure");
  state.memory = () => reading(11 + 40, 50 + planner.EARLY_RECHECK.minFreeBlocksAtLeast8MiB);
  assert.equal((await state.check()).ok, true, "114 blocks: 64 more than at the failure");
});

test("on a real clock, a ComfyUI restart from BEFORE the failure is no change since it", async () => {
  spendRestartBudget();
  const state = rig({ crashes: 1, clock: Date.now() });
  assert.equal(await state.pass(), "held");
  const hold = storedHold();
  assert.equal(hold.readings.comfyRestarted, false);
  assert.equal(hold.readings.comfyEmptyAtFailure, false);
  const failedAt = Date.parse(hold.readings.at);
  state.deps.comfyEmptySince = async () => ({ since: new Date(failedAt - 60_000).toISOString(), stopped: false });
  assert.match((await state.check()).output, /nothing the guardian can verify has changed/, "a restart a minute before the failure");
  state.deps.comfyEmptySince = async () => ({ since: new Date(failedAt + 1_000).toISOString(), stopped: false });
  assert.equal((await state.check()).ok, true, "a restart after the failure");
});

test("active mode: a pass, the System page's route and the script's refusal all honour a held start; shadow mode keeps today's doors", async () => {
  const state = await heldStart({});
  const launches = state.log.length;
  assert.equal(await state.pass(), "held", "a pass does not start through the hold");
  assert.equal(state.log.length, launches);
  const words = await planner.plannerStartHoldRefusal(state.deps);
  assert.match(words, /Nothing was started, and the start is held until .*: a planning pass or another Start tries again then\.$/);
  assert.equal(planner.plannerStartRefusal(state.deps, { comfyReturnPending: false, startHold: words }), words, "the field the script by hand reads");
  assert.equal(await planner.plannerStartHoldRefusal({ ...state.deps, mode: "shadow" }), null, "shadow: no hold in the refusal");
  assert.equal(planner.plannerStartRefusal({ ...state.deps, mode: "shadow" }, { comfyReturnPending: false }), null);

  planner.setPlannerResidencyForTests({ ...state.deps });
  const post = (body) => servicePOST(new Request("http://cockpit.invalid/api/system/service", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  const refused = await post({ id: "planner", action: "start" });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).error, words);
  assert.equal(state.log.length, launches, "the route launched nothing");

  planner.setPlannerResidencyForTests({ ...state.deps, mode: "shadow" });
  state.crashesLeft = 0;
  assert.equal((await post({ id: "planner", action: "start" })).status, 200, "shadow: the page starts through a pass's hold, as today");
  planner.setPlannerResidencyForTests(null);

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
  const shadowPass = rig({ crashes: 2 });
  shadowPass.deps.mode = "shadow";
  assert.equal(await shadowPass.pass(), "held");
  shadowPass.crashesLeft = 0;
  assert.equal(await shadowPass.pass(), "started", "shadow: a pass claimed under a hold starts, as today");
});
