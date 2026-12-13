/**
 * THE STAGING BOUNDARY: THE GUARD'S SHADOW MODE DOES EXACTLY WHAT MAIN DOES
 * (owner, 2026-11-24: "GO, subject to validation"; merging must not activate).
 *
 * `PLANNER_GUARD_MODE` shipped as "shadow" and ships as "active" since
 * 2026-11-24; shadow stays the one-line revert. In shadow every planner start runs
 * main 9d1f359a's code line for line (`startShadow`, `startFromSystemPageShadow`)
 * and only RECORDS what the active guard would have done; in active the
 * branch's guard acts. This file drives the same fault-injected start
 * sequences through both modes, through the real guarded start, the real
 * switch journal and GPU ledger, and the real idle ComfyUI restart with its
 * heavy slot (isolated database), and asserts:
 *
 *   - shadow: main's actions, main's words, main's holds (a pass only), and a
 *     `planner.shadow` trace naming what active would have done differently;
 *   - active: the new actions.
 *
 * main's own tests (tests/planner-start-guard.test.mjs and
 * tests/planner-start-orchestrator.test.mjs) pin shadow through the test seam
 * and pass with main's assertions: the other half of the proof.
 */
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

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

const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--gpu-only"]);
const HAND_STUDIO = Object.freeze({ setBy: "hand", switchId: null, unitPolicy: "studio" });
const NEED = policy.plannerStartMinAvailableGiB();
const CRASH = "starting planner brain (Qwen3.6-35B-A3B, GPU, ctx 65536, slots 1, prompt cache 1024 MiB) on :8092\n"
  + "planner brain exited while starting: CUDA error: out of memory";
const PASS = Object.freeze({ jobId: "pass-mode", projectId: "p-planner-mode", stage: "film-design-style" });

beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  cockpitDb().prepare("DELETE FROM cockpit_trace_events").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('ltx-slot', 'comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
});

/** A verified ComfyUI restart a minute ago, with nothing run since: the records show ComfyUI empty. */
function comfyKnownEmpty() {
  const atMs = Date.now() - 60_000;
  const begun = server.beginComfyPolicySwitch({ from: "studio", to: "studio", reason: "planner-start", jobId: null, liveId: "studio", nowMs: atMs });
  server.closeComfyPolicySwitch(begun.switchId, { phase: "verified", detail: "earlier", nowMs: atMs + 1_000 });
}

function storedHold() {
  const row = cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = 'planner-residency.start-hold'").get();
  return row ? JSON.parse(row.value) : null;
}

function shadowTraces() {
  return cockpitDb().prepare("SELECT message, meta_json FROM cockpit_trace_events WHERE kind = 'planner.shadow' ORDER BY ts").all()
    .map((row) => ({ message: row.message, meta: JSON.parse(row.meta_json) }));
}

/**
 * The machine, faked where it is not ours: the pool reading, the planner's
 * service (dies `crashes` times with the script's own lines), and the restart
 * exec. Everything else is the product's: the guarded start, the journal, the
 * ledger, the idle restart and its slot. `mode` is the only difference.
 */
function rig(mode, { pools = [NEED + 10], crashes = 0 } = {}) {
  const state = { log: [], pools: [...pools], up: false, clock: 0, crashesLeft: crashes };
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
    mode,
    configured: () => true,
    plannerUp: async () => state.up,
    plannerResident: async () => state.up,
    stopPlanner: async () => {
      state.log.push("stop");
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
    activeLedgerJobs: () => jobs.listActiveGpuJobs(),
    activeLabDrivers: () => [],
    comfyReturnPending: async () => false,
    readPoolGiB: async () => (state.pools.length > 1 ? state.pools.shift() : state.pools[0]),
    readHostMemory: async () => null,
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
      return { outcome: await planner.ensurePlannerForPass(PASS, state.deps) };
    } catch (error) {
      assert.ok(planner.isPlannerHeldForRenders(error), String(error));
      return { outcome: "held", message: error.message };
    }
  };
  state.page = (action = "start") => planner.startPlannerFromSystemPage(action, state.deps);
  return state;
}

/* ------------------------------------------------------------- the boundary */

test("the guard ships in active mode (activated 2026-11-24); shadow is the one-line revert", () => {
  assert.equal(planner.PLANNER_GUARD_MODE, "active");
  assert.equal(planner.plannerGuardActive({ configured: () => true }), true, "the product default is active");
  assert.equal(planner.plannerGuardActive({ configured: () => true, mode: "shadow" }), false, "shadow, the revert, is not");
  assert.equal(planner.plannerGuardActive({ configured: () => true, mode: "active" }), true);
  assert.equal(planner.plannerGuardActive({ configured: () => false, mode: "active" }), false, "off the Spark nothing is active");
});

/* --------------------------------------------- the same sequences, both modes */

test("E1 a start that comes up: the same in both modes, and shadow records that active would have done the same", async () => {
  for (const mode of ["shadow", "active"]) {
    const state = rig(mode);
    assert.equal((await state.pass()).outcome, "started", mode);
    assert.deepEqual(state.log, ["start"], mode);
  }
  const [record] = shadowTraces();
  assert.match(record.message, /ran as it does today \(started\); the active guard would have done the same\.$/);
  assert.doesNotMatch(record.message, /\bmain\b/, "a product log line names no branch");
  assert.deepEqual(record.meta.wouldActive, []);
});

test("E2 one launch dies and ComfyUI may hold something: both restart it and launch once more", async () => {
  for (const mode of ["shadow", "active"]) {
    cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'comfy-memory-policy.switches'").run();
    const state = rig(mode, { crashes: 1 });
    assert.equal((await state.pass()).outcome, "started", mode);
    assert.deepEqual(state.log, ["start", "comfy-restart", "start"], mode);
  }
});

test("E3 one launch dies and ComfyUI is known empty: shadow restarts it as main does and records the skip; active skips it", async () => {
  comfyKnownEmpty();
  const shadow = rig("shadow", { crashes: 1 });
  assert.equal((await shadow.pass()).outcome, "started");
  assert.deepEqual(shadow.log, ["start", "comfy-restart", "start"], "main's actions");
  const record = shadowTraces().at(-1);
  assert.match(record.meta.wouldActive.join("; "), /^not restart ComfyUI \(run nothing since .*\) and launch once more without the restart$/);

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'comfy-memory-policy.switches'").run();
  comfyKnownEmpty();
  const active = rig("active", { crashes: 1 });
  assert.equal((await active.pass()).outcome, "started");
  assert.deepEqual(active.log, ["start", "start"], "the new action: no restart");
});

test("E4 both launches die with ComfyUI known empty: shadow holds with main's words, active with the new facts", async () => {
  comfyKnownEmpty();
  const shadow = rig("shadow", { crashes: 2 });
  const held = await shadow.pass();
  assert.equal(held.outcome, "held");
  assert.deepEqual(shadow.log, ["start", "comfy-restart", "start"]);
  assert.match(held.message, /^The planner brain did not come up for film-design-style even after ComfyUI was restarted empty for it \(planner brain exited while starting: CUDA error: out of memory\); before that, it was launched with [\d.]+ GiB of the pool available and did not come up \(planner brain exited while starting: CUDA error: out of memory\)\. Emptying ComfyUI did not help, so it is not tried again for 15 minutes\. The pass waits in the queue, unattempted, and is tried again in 15 minutes\.$/, "main's words, byte for byte");
  assert.equal(storedHold().readings, undefined, "main's hold record");

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
  comfyKnownEmpty();
  const active = rig("active", { crashes: 2 });
  const activeHeld = await active.pass();
  assert.deepEqual(active.log, ["start", "start"]);
  assert.match(activeHeld.message, /both launches failed/);
  assert.equal(storedHold().readings.comfyEmptyAtFailure, true, "the active hold records the failure's readings");
});

test("E5 a short pool with ComfyUI known empty: shadow restarts ComfyUI as main does; active holds without it", async () => {
  comfyKnownEmpty();
  const shadow = rig("shadow", { pools: [20] });
  const held = await shadow.pass();
  assert.deepEqual(shadow.log, ["comfy-restart"], "main empties ComfyUI for a short pool");
  assert.match(held.message, /^The planner brain was not started for film-design-style: ComfyUI was restarted empty for it, and the pool still has 20\.0 GiB available where it needs \d+ GiB\./);
  assert.match(shadowTraces().at(-1).meta.wouldActive[0], /^not restart ComfyUI .* and hold the start for the usual retry$/);

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
  comfyKnownEmpty();
  const active = rig("active", { pools: [20] });
  assert.equal((await active.pass()).outcome, "held");
  assert.deepEqual(active.log, []);
});

test("E6 the System page, twice after two dead launches: shadow writes no hold and the second click runs again as on main; active holds it", async () => {
  const shadow = rig("shadow", { crashes: 4 });
  const first = await shadow.page();
  assert.deepEqual([first.ok, first.held], [false, true]);
  assert.match(first.output, /Emptying ComfyUI did not help, so it is not tried again for 15 minutes\. Nothing was started; a planning pass starts the planner on its own once it can\.$/, "main's page words");
  assert.equal(storedHold(), null, "main writes no hold for the System page");
  assert.match(shadowTraces().at(-1).meta.wouldActive.join("; "), /hold the System page's Start until /);
  const second = await shadow.page();
  assert.deepEqual(shadow.log, ["start", "comfy-restart", "start", "start", "comfy-restart", "start"], "the second click ran the whole start again, as on main");
  assert.equal(second.held, true);

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
  const active = rig("active", { crashes: 4 });
  await active.page();
  const again = await active.page();
  assert.equal(again.held, true);
  assert.deepEqual(active.log, ["start", "comfy-restart", "start"], "the second click launched and restarted nothing");
});

test("E7 a pass's hold, then a System-page Start: shadow runs it as main does and records the refusal active would make; active refuses", async () => {
  const shadow = rig("shadow", { crashes: 2 });
  assert.equal((await shadow.pass()).outcome, "held");
  shadow.crashesLeft = 0;
  const click = await shadow.page();
  assert.equal(click.ok, true, "main ignores a pass's hold at the System page");
  assert.ok(shadowTraces().some((record) => /the active guard would have refused it: the start is held until /.test(record.message)));

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
  const active = rig("active", { crashes: 2 });
  await active.pass();
  active.crashesLeft = 0;
  const refused = await active.page();
  assert.equal(refused.held, true);
  assert.equal(active.log.filter((entry) => entry === "start").length, 2, "no launch from the held click");
});

test("E8 Check again now: in shadow there is nothing held at the page, so nothing is checked or started", async () => {
  const state = rig("shadow", { crashes: 2 });
  await state.pass();
  const before = state.log.length;
  const result = await planner.checkHeldPlannerStart(state.deps);
  assert.deepEqual([result.ok, result.held], [false, false]);
  assert.match(result.output, /shadow mode/);
  assert.equal(state.log.length, before, "nothing launched");
});

test("a shadow record that cannot be read changes nothing: a throwing records reader still restarts ComfyUI as main does", async () => {
  const state = rig("shadow", { crashes: 1 });
  state.deps.comfyEmptySince = async () => {
    throw new Error("SQLITE_BUSY");
  };
  state.deps.readHostMemory = async () => {
    throw new Error("EIO");
  };
  assert.equal((await state.pass()).outcome, "started");
  assert.deepEqual(state.log, ["start", "comfy-restart", "start"]);
});

/* ------------------------------------ the validation harness is not a product door */

const PRODUCT_DIRS = ["app", "lib", "components", "scripts", "brain"];
function productFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...productFiles(full));
    else if (/\.(ts|tsx|mjs|js|sh|py)$/.test(entry)) out.push(full);
  }
  return out;
}

test("the live cells' fault injection lives only in the disposable harness: no product file can read it, and the guard's mode has no runtime switch", () => {
  const files = PRODUCT_DIRS.flatMap((dir) => productFiles(path.join(process.cwd(), dir)));
  assert.ok(files.length > 100);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /ZB_PM_VALIDATION|pm-validation-faults/, `${file} must not know the validation harness`);
    if (!file.endsWith(path.join("lib", "projects", "planner-residency.ts"))) {
      assert.doesNotMatch(text, /PLANNER_GUARD_MODE|setPlannerResidencyForTests\(/, `${file} must not set the guard's mode or its test seam`);
    }
  }
  const source = readFileSync(path.join(process.cwd(), "lib", "projects", "planner-residency.ts"), "utf8");
  assert.match(source, /^export const PLANNER_GUARD_MODE: PlannerGuardMode = "(shadow|active)";$/m, "a constant, not a reading");
  assert.doesNotMatch(source, /process\.env\.[A-Z_]*GUARD/, "no env var sets the mode");
});
