/**
 * THE PLANNER BRAIN STARTS THROUGH THE GUARDIAN (2026-11-20).
 *
 * The incident, on the DGX Spark: a Lab LTX 2.5 extend Run finished at
 * 21:34:05 UTC, and twelve seconds later the planning runner started the 35B
 * planner for a queued film-design-style pass. The ledger was idle, and that
 * was read as "the memory is free". It was not: the profile keeps ComfyUI's
 * models resident, ComfyUI still held 48,016 MiB of CUDA allocations, and
 * llama-server died at once in ggml_cuda_init ("CUDA error: out of memory").
 * MemAvailable read about 34 GB at the time, MORE than the planner's start
 * needs, so a memory check alone would have passed. The pass then failed "not
 * running" and nothing recovered it. A start five minutes later, ComfyUI
 * still holding the same 48 GB, came up.
 *
 * Driven through the real `ensurePlannerForPass` and the real guarded start,
 * the real idle restart (`restartComfyInPlaceForPlanner`, the shared
 * `restartComfyInPlaceWhenIdle`) with the real heavy slot, and the real
 * `restartComfyInPlace` writing the real switch journal, in the isolated
 * database tests/setup.mjs gives every file. The fakes are the pool reading,
 * the planner's service, ComfyUI's launch flags and unit, and the restart
 * exec. Nothing real is started, restarted or asked.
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
const { listActiveGpuJobs } = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");

const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--gpu-only"]);
const HAND_STUDIO = Object.freeze({ setBy: "hand", switchId: null, unitPolicy: "studio" });
const NEED = policy.plannerStartMinAvailableGiB();
const SLOT = "comfy-policy:idle:7:planner-start:pid-test";
/* The control script's own lines for a launch that died in ggml_cuda_init (brain/planner-server.sh). */
const CRASH = "starting planner brain (Qwen3.6-35B-A3B, GPU, ctx 65536, slots 1, prompt cache 1024 MiB) on :8092\n"
  + "planner brain exited while starting: CUDA error: out of memory";
const PASS = Object.freeze({ jobId: "pass-1", projectId: "p-planner-start", stage: "film-design-style" });

beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('ltx-slot', 'comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
});

function insertGpuRow(kind = "scene-builder-analysis") {
  const id = randomUUID();
  const now = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, ?, 'gpu', 'queued', 'p-planner-start', NULL, NULL, '{}', '{}', ?, ?)`,
  ).run(id, kind, now, now);
  return id;
}

/** Four optional restarts in the last fifteen minutes: the budget an idle restart may not add to. */
function spendRestartBudget() {
  for (let index = 0; index < policy.SWITCH_RETURN_BUDGET; index += 1) {
    const begun = server.beginComfyPolicySwitch({ from: "studio", to: "studio", reason: "node-pack-reload", jobId: null, liveId: "studio", nowMs: Date.now() });
    server.closeComfyPolicySwitch(begun.switchId, { phase: "verified", detail: "earlier", nowMs: Date.now() });
  }
}

/**
 * The machine, faked where it is not ours. The pool reads `pools` in turn (the
 * last one repeats) plus whatever a verified ComfyUI restart `freed`. The
 * planner's start dies `crashes` times with the script's own crash lines, then
 * comes up, and records whether the heavy slot was held while it ran. ComfyUI
 * reads studio, set by hand; its restart exec records the journal and the
 * slot at the moment it runs. The ledger is the real one unless `ledger` says
 * otherwise; the heavy slot is always the real one.
 */
function rig({ pools = [NEED + 10], freed = 70, crashes = 0, ledger = null, onSleep = null, startPlanner = null } = {}) {
  const state = { log: [], pools: [...pools], freed: 0, up: false, starts: 0, execs: [], slotAtStart: [], clock: 0, crashesLeft: crashes };
  const switchDeps = {
    profileId: () => "dgx-spark",
    probeUnit: async () => ({ ok: true, loadState: "loaded", activeState: "active", fragmentPath: null, output: "LoadState=loaded" }),
    claimedGpuJobIds: () => [],
    readPolicy: async () => STUDIO,
    readOwnership: () => HAND_STUDIO,
    assertQueueSafe: async () => undefined,
    runRestart: async (to, switchId, options) => {
      state.log.push("comfy-restart");
      state.execs.push({
        to,
        switchId,
        options,
        journalAtExec: server.readComfyPolicySwitches().map((entry) => ({ phase: entry.phase, reason: entry.reason })),
        slot: lock.ltxSlotSnapshot()?.promptId ?? null,
      });
      state.freed = freed;
      return { ok: true, exitCode: 0, output: "READY=3" };
    },
    markResidencyCold: () => undefined,
    now: () => Date.now(),
    sleep: async () => undefined,
    pollMs: 2_000,
    verifyMs: 60_000,
    inFlightTtlMs: policy.SWITCH_INFLIGHT_TTL_MS,
  };
  const activeLedgerJobs = () => (ledger ? ledger() : listActiveGpuJobs());
  /* Everything but `reserve`, which stays the real heavy slot. */
  const idleDeps = {
    profileId: () => "dgx-spark",
    activeLedgerJobs,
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
    /* Main's guarded start is the shadow mode's: pinned, so this file goes on proving shadow equals main now that active ships (2026-11-24). */
    mode: "shadow",
    configured: () => true,
    plannerUp: async () => state.up,
    plannerResident: async () => state.up,
    stopPlanner: async () => {
      state.up = false;
      return { ok: true, output: "planner brain stopped" };
    },
    startPlanner: startPlanner ?? (async () => {
      state.starts += 1;
      state.log.push("start");
      state.slotAtStart.push(lock.ltxSlotSnapshot()?.promptId ?? null);
      if (state.crashesLeft > 0) {
        state.crashesLeft -= 1;
        return { ok: false, output: CRASH };
      }
      state.up = true;
      return { ok: true, output: "planner brain online — http://127.0.0.1:8092" };
    }),
    activeLedgerJobs,
    activeLabDrivers: () => [],
    comfyReturnPending: async () => false,
    readPoolGiB: async () => {
      const base = state.pools.length > 1 ? state.pools.shift() : state.pools[0];
      const reading = base === null ? null : base + state.freed;
      state.log.push(`pool ${reading}`);
      return reading;
    },
    restartComfyEmpty: (purpose, inside) => residency.restartComfyInPlaceForPlanner(purpose, inside, idleDeps),
    now: () => state.clock,
    sleep: async (ms) => {
      state.clock += ms;
      await onSleep?.(state);
    },
    settleWaitMs: 60_000,
    restartWaitMs: 60_000,
    poolPollMs: 2_000,
    startRetryMs: 120_000,
  };
  state.ensure = () => planner.ensurePlannerForPass(PASS, state.deps);
  return state;
}

const held = (pattern) => (error) => {
  assert.ok(planner.isPlannerHeldForRenders(error), `held, not failed: ${error}`);
  assert.match(error.message, pattern);
  return true;
};

/* ------------------------------------------------------------- the row */

test("the planner-start row: the measured steady footprint plus a margin, and the journal reason it restarts ComfyUI under", () => {
  const row = policy.PLANNER_START_REQUIREMENT;
  assert.equal(row.restartReason, "planner-start");
  assert.equal(NEED, Math.ceil(row.measuredFootprintGiB + row.marginGiB));
  assert.ok(row.measuredFootprintGiB >= 22_275 / 1024, "at least the CUDA allocations nvidia-smi read for a serving planner");
  assert.match(row.evidence, /22,275 MiB/);
});

/* ------------------------------------------------- the incident's shapes */

test("ledger idle, a resident ComfyUI holding the pool: the start waits for it to settle, then ComfyUI is restarted empty in place inside the heavy slot, and the planner starts there", async () => {
  const state = rig({ pools: [20] });
  assert.equal(await state.ensure(), "started");

  const restartAt = state.log.indexOf("comfy-restart");
  const startAt = state.log.indexOf("start");
  assert.ok(restartAt > 0 && restartAt < startAt, `ComfyUI is emptied BEFORE the planner is started: ${state.log.join(", ")}`);
  assert.equal(state.starts, 1, "one start, into the emptied pool");
  assert.ok(state.clock >= 60_000, "it waited for the pool to settle before restarting anything");

  assert.equal(state.execs.length, 1, "one restart");
  assert.equal(state.execs[0].to, "studio", "in place: the policy ComfyUI already runs");
  assert.equal(state.execs[0].options.setBy, "hand", "a person's policy stays a person's");
  assert.deepEqual(state.execs[0].journalAtExec.at(-1), { phase: "issued", reason: "planner-start" }, "written ahead under its own reason");
  assert.equal(state.execs[0].slot, SLOT, "inside the heavy slot, named so a dead Next's hold is reclaimed");
  assert.deepEqual(state.slotAtStart, [SLOT], "the planner starts INSIDE the slot: no Run loads into the emptied pool first");
  assert.equal(lock.ltxSlotSnapshot(), null, "and the slot is let go");

  const entry = server.readComfyPolicySwitches().at(-1);
  assert.equal(entry.reason, "planner-start", "the journal keeps the reason (it is one of its REASONS)");
  assert.equal(entry.phase, "verified");
  assert.match(entry.detail, /^the planner brain \(film-design-style\)/);
  assert.equal(await planner.planningClaimHold(state.deps), null, "nothing holds the next pass");
});

test("the race: a pool short just after a job that settles while the start waits restarts nothing, and the planner starts", async () => {
  const state = rig({ pools: [20, 22, 25, NEED + 6] });
  assert.equal(await state.ensure(), "started");
  assert.equal(state.execs.length, 0, "ComfyUI was not restarted");
  assert.equal(server.readComfyPolicySwitches().length, 0, "nothing was written ahead");
  assert.equal(state.clock, 6_000, "three polls of the pool");
  assert.deepEqual(state.slotAtStart, [null], "an ordinary start: the slot was never taken");
});

test("21:34: the pool reads above the row, the start dies in ggml_cuda_init anyway, ComfyUI is restarted empty in place, and the start once more succeeds", async () => {
  const state = rig({ pools: [34], crashes: 1 });
  assert.equal(await state.ensure(), "started");
  assert.deepEqual(state.log.filter((entry) => entry === "start" || entry === "comfy-restart"), ["start", "comfy-restart", "start"]);
  assert.equal(state.clock, 0, "no settle wait: the pool covered the row from the first reading");
  assert.deepEqual(state.slotAtStart, [null, SLOT], "the second start runs inside the slot the restart took");
  assert.equal(server.readComfyPolicySwitches().at(-1).reason, "planner-start");
  assert.equal(lock.ltxSlotSnapshot(), null);
});

/* --------------------------------------------- held, never failed */

test("still short after the restart: the pass is HELD with the numbers, nothing is started, and the runner holds the queue until the retry time", async () => {
  const state = rig({ pools: [20], freed: 3 });
  await assert.rejects(state.ensure(), held(new RegExp(`ComfyUI was restarted empty for it, and the pool still has 23\\.0 GiB available where it needs ${NEED} GiB\\. The pass waits in the queue, unattempted, and is tried again in 2 minutes\\.`)));
  assert.equal(state.starts, 0, "never started into a pool it does not fit");
  assert.equal(state.execs.length, 1, "one restart, not a loop");
  assert.equal(lock.ltxSlotSnapshot(), null, "the slot is let go");

  assert.match(await planner.planningClaimHold(state.deps), /the pool still has 23\.0 GiB/, "the runner holds the queue with the reason");
  state.clock += 119_000;
  assert.match(await planner.planningClaimHold(state.deps) ?? "", /still has/, "until the retry time");
  state.clock += 1_000;
  assert.equal(await planner.planningClaimHold(state.deps), null, "then claims again, through the same guarded start");
});

test("a start that dies even after ComfyUI was emptied is held for a quarter of an hour, and ComfyUI is restarted only once", async () => {
  const state = rig({ pools: [34], crashes: 2 });
  await assert.rejects(state.ensure(), held(/did not come up for film-design-style even after ComfyUI was restarted empty for it \(planner brain exited while starting: CUDA error: out of memory\)/));
  assert.equal(state.starts, 2);
  assert.equal(state.execs.length, 1);
  state.clock += 2 * 60_000;
  assert.ok(await planner.planningClaimHold(state.deps), "emptying ComfyUI did not help, so not tried again in two minutes");
  state.clock += policy.SWITCH_FAILURE_HOLD_MS;
  assert.equal(await planner.planningClaimHold(state.deps), null);
});

test("a script that refused before launching anything restarts nothing: the pass meets the brain client's own error, as before", async () => {
  const state = rig({ pools: [34], startPlanner: async () => ({ ok: false, output: "missing /home/x/cockpit-brain/models/planner.gguf — set PLANNER_MODEL_FILE or PLANNER_MODEL_PATH" }) });
  assert.equal(await state.ensure(), "start-failed");
  assert.equal(state.execs.length, 0, "no restart helps a missing model");
});

/* ------------------------------------------------ the restart's rules */

test("a GPU row on the ledger: no restart at all, and no start", async () => {
  insertGpuRow();
  const state = rig({ pools: [20] });
  await assert.rejects(state.ensure(), held(new RegExp(planner.PLANNER_HOLD_FOR_GPU.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))));
  assert.equal(state.execs.length, 0);
  assert.equal(state.starts, 0);
  assert.deepEqual(state.log, [], "not even the pool was read");
});

test("GPU work arriving while the start waits for the pool goes first: the start is held for it, and ComfyUI is not restarted under it", async () => {
  const state = rig({
    pools: [20],
    onSleep: (current) => {
      if (current.clock === 4_000) insertGpuRow();
    },
  });
  await assert.rejects(state.ensure(), held(/the planner brain is started only when no render is running or queued/));
  assert.equal(state.execs.length, 0);
  assert.equal(state.starts, 0);
  assert.equal(state.clock, 4_000, "the wait ended when the work arrived");
});

test("a Run admitted after the ledger was read keeps the restart out: the slot is taken atomically with an idle ledger", async () => {
  /* The guarded start reads an empty ledger; the real one already holds a queued Run when the slot is asked for. */
  insertGpuRow("lab-effect");
  const state = rig({ pools: [20], ledger: () => [] });
  await assert.rejects(state.ensure(), held(/ComfyUI was not restarted to empty the pool \(GPU work is admitting, queued or running; maintenance waits for an idle ledger\.\)/));
  assert.equal(state.execs.length, 0, "ComfyUI is not restarted under it");
  assert.equal(state.starts, 0);
  assert.equal(lock.ltxSlotSnapshot(), null);
});

test("the restart budget spent, or a failed restart's hold: HELD with the reason, and nothing is restarted", async () => {
  spendRestartBudget();
  const spent = rig({ pools: [20] });
  await assert.rejects(spent.ensure(), held(/ComfyUI was not restarted to empty the pool \(ComfyUI has been restarted 4 times in 15 minutes, the most an optional restart may add to\)/));
  assert.equal(spent.execs.length, 0);
  assert.equal(spent.starts, 0);

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
  const begun = server.beginComfyPolicySwitch({ from: "studio", to: "studio", reason: "planner-start", jobId: null, liveId: "studio", nowMs: Date.now() });
  server.closeComfyPolicySwitch(begun.switchId, { phase: "failed", detail: "exited 3", rollback: "none", nowMs: Date.now() });
  const failed = rig({ pools: [34], crashes: 1 });
  await assert.rejects(failed.ensure(), held(/did not come up \(planner brain exited while starting: CUDA error: out of memory\), and ComfyUI was not restarted to empty the pool \(a ComfyUI restart failed at .*nothing restarts ComfyUI for 15 minutes after one\)/));
  assert.equal(failed.execs.length, 0);
  assert.equal(failed.starts, 1, "the start that died is not tried again behind a held restart");
});

test("the default wiring empties ComfyUI only through the guardian's idle restart: a ComfyUI it cannot read is not restarted, and the pass is held", async () => {
  const state = rig({ pools: [20] });
  delete state.deps.restartComfyEmpty;
  await assert.rejects(state.ensure(), held(/ComfyUI was not restarted to empty the pool \(ComfyUI runs under unknown, and the Cockpit restarts only a studio or d0 ComfyUI\)/));
  assert.equal(state.execs.length, 0);
  assert.equal(state.starts, 0);
  assert.equal(server.readComfyPolicySwitches().length, 0, "nothing was written ahead");
});
