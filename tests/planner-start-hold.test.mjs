/**
 * A COMFYUI THAT HOLDS NOTHING IS NOT RESTARTED, AND A HELD START HOLDS EVERY
 * DOOR (DGX Spark, 2026-11-24).
 *
 * At 23:58 UTC on 2026-11-23 a planner start died at `cudaSetDevice`. The
 * guardian's fallback restarted ComfyUI, which held 170 MiB and nothing else,
 * spending one of the four optional restarts in fifteen minutes on a restart
 * that could free nothing, then launched the planner a second time into the
 * same memory, where it died the same way. The start came from the System
 * page, which left no hold, so a second click would have done it all again.
 *
 * Now: the guardian reads from its OWN records (the switch journal and the
 * GPU ledger, never ComfyUI) whether ComfyUI has run anything since its last
 * verified restart (`comfyEmptySince`). If not, a failed start restarts
 * nothing, launches nothing a second time, and holds with the reason; and a
 * held start from the System page writes the same hold a pass's does, which
 * the page's next click and the runner both obey.
 *
 * Driven through the real guarded start, the real `comfyEmptySince` reading
 * the real journal and ledger, the real idle ComfyUI restart and heavy slot,
 * in the isolated database tests/setup.mjs gives every file. The fakes are the
 * pool reading, the planner's service and the restart exec.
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
const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");

const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--gpu-only"]);
const HAND_STUDIO = Object.freeze({ setBy: "hand", switchId: null, unitPolicy: "studio" });
const NEED = policy.plannerStartMinAvailableGiB();
const CRASH = "starting planner brain (Qwen3.6-35B-A3B, GPU, ctx 65536, slots 1, prompt cache 1024 MiB) on :8092\n"
  + "planner brain exited while starting: CUDA error: out of memory";
const PASS = Object.freeze({ jobId: "pass-hold", projectId: "p-planner-hold", stage: "film-design-style" });

beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('ltx-slot', 'comfy-memory-policy.switches', 'planner-residency.start-hold')").run();
});

/** One journal entry, closed a second after it was issued; returns its closedAt. */
function journal({ phase = "verified", to = "studio", reason = "planner-start", atMs = Date.now() - 60_000 } = {}) {
  const begun = server.beginComfyPolicySwitch({ from: "studio", to, reason, jobId: null, liveId: "studio", nowMs: atMs });
  assert.ok(begun.switchId, "written");
  if (phase === "issued") return null;
  server.closeComfyPolicySwitch(begun.switchId, { phase, detail: "test", nowMs: atMs + 1_000, ...(phase === "failed" ? { rollback: "none" } : {}) });
  return new Date(atMs + 1_000).toISOString();
}

/** A ledger row as the job store keeps it; `at` is its updated_at. */
function ledgerRow({ kind = "lab-effect", jobClass = "gpu", status = "succeeded", at = new Date().toISOString() } = {}) {
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'p-planner-hold', NULL, NULL, '{}', '{}', ?, ?)`,
  ).run(randomUUID(), kind, jobClass, status, at, at);
}

/**
 * The guarded start over a faked pool and planner; the memory step reads
 * nothing (its own file covers it), so only the ComfyUI decision varies.
 * `comfyEmptySince` is NOT faked: the real journal and ledger answer it.
 */
function rig({ pools = [NEED + 10], crashes = 0, up = false, onSleep = null } = {}) {
  const state = { log: [], pools: [...pools], up, starts: 0, stops: 0, execs: 0, clock: 0, crashesLeft: crashes, startClocks: [] };
  const switchDeps = {
    profileId: () => "dgx-spark",
    probeUnit: async () => ({ ok: true, loadState: "loaded", activeState: "active", fragmentPath: null, output: "LoadState=loaded" }),
    claimedGpuJobIds: () => [],
    readPolicy: async () => STUDIO,
    readOwnership: () => HAND_STUDIO,
    assertQueueSafe: async () => undefined,
    runRestart: async () => {
      state.execs += 1;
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
    /* The guard's active mode: what these tests are about (the product default since 2026-11-24; tests/planner-guard-mode.test.mjs). */
    mode: "active",
    configured: () => true,
    plannerUp: async () => state.up,
    plannerResident: async () => state.up,
    stopPlanner: async () => {
      state.stops += 1;
      state.log.push("stop");
      state.up = false;
      return { ok: true, output: "planner brain stopped" };
    },
    startPlanner: async () => {
      state.starts += 1;
      state.log.push("start");
      state.startClocks.push(state.clock);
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
    /* A tripwire under the removed dependency's name: the guarded start reclaims nothing (2026-11-24). */
    reclaimStudioCache: async () => {
      throw new Error("the guarded start reclaims nothing");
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
  state.page = (action = "start") => planner.startPlannerFromSystemPage(action, state.deps);
  return state;
}

const held = (pattern) => (error) => {
  assert.ok(planner.isPlannerHeldForRenders(error), `held, not failed: ${error}`);
  assert.match(error.message, pattern);
  return true;
};

/* ------------------------------------------------------ the rule itself */

test("comfyEmptySince: a verified restart, start or stop with no GPU work since is empty; anything else is not known", () => {
  const entry = (patch) => ({
    id: randomUUID(), from: "studio", to: "studio", reason: "planner-start", jobId: null, phase: "verified",
    issuedAt: "2026-11-23T23:58:10.000Z", closedAt: "2026-11-23T23:58:16.000Z", seconds: 6, detail: null, rollback: null, ...patch,
  });
  const restart = entry({});
  assert.deepEqual(policy.comfyEmptySince([restart], null), { since: restart.closedAt, stopped: false });
  assert.deepEqual(policy.comfyEmptySince([restart], "2026-11-23T23:50:00.000Z"), { since: restart.closedAt, stopped: false }, "work before it does not count");
  assert.equal(policy.comfyEmptySince([restart], "2026-11-23T23:58:16.000Z"), null, "work at the moment it closed counts");
  assert.equal(policy.comfyEmptySince([restart], "2026-11-24T00:10:00.000Z"), null, "work after it: ComfyUI may hold its models");
  assert.equal(policy.comfyEmptySince([restart], "not a time"), null);
  assert.deepEqual(policy.comfyEmptySince([entry({ to: "stopped", reason: "system-page-stop" })], null), { since: restart.closedAt, stopped: true });
  assert.equal(policy.comfyEmptySince([], null), null, "no record: not known");
  const later = { issuedAt: "2026-11-24T00:05:00.000Z", closedAt: "2026-11-24T00:05:04.000Z" };
  for (const phase of ["issued", "failed", "interrupted"]) {
    const newest = entry({ ...later, phase, closedAt: phase === "issued" ? null : later.closedAt });
    assert.equal(policy.comfyEmptySince([restart, newest], null), null, `a newest entry that is ${phase} is not a known-empty ComfyUI`);
  }
  assert.equal(policy.comfyEmptySince([entry({ issuedAt: "garbage" })], null), null);
  assert.equal(policy.comfyEmptySince([entry({ closedAt: null })], null), null);
});

test("latestGpuWorkUpdateAt: GPU rows and the still and clip kinds count, in any status; a CPU row does not", () => {
  assert.equal(jobs.latestGpuWorkUpdateAt(), null);
  ledgerRow({ kind: "character-description", jobClass: "cpu", at: "2026-11-24T00:30:00.000Z" });
  assert.equal(jobs.latestGpuWorkUpdateAt(), null, "a CPU row loads nothing into ComfyUI");
  ledgerRow({ kind: "lab-effect", jobClass: "gpu", status: "stopped", at: "2026-11-24T00:10:00.000Z" });
  assert.equal(jobs.latestGpuWorkUpdateAt(), "2026-11-24T00:10:00.000Z");
  ledgerRow({ kind: "render-batch", jobClass: "cpu", status: "succeeded", at: "2026-11-24T00:20:00.000Z" });
  assert.equal(jobs.latestGpuWorkUpdateAt(), "2026-11-24T00:20:00.000Z", "a render batch drives stills and clips");
});

/* ---------------------------------------------------- 1. the restart */

const sinceRe = (since) => since.replace(/[.]/g, "\\.");

test("23:58: both launches die, ComfyUI was restarted and has run nothing since: no restart, two launches, held a quarter of an hour with the facts", async () => {
  const since = journal();
  const state = rig({ crashes: 2 });
  const budgetBefore = server.readComfyPolicySwitches().length;
  let message = "";
  await assert.rejects(state.ensure(), (error) => {
    message = error.message;
    return planner.isPlannerHeldForRenders(error);
  });
  assert.match(message, new RegExp(
    "^The planner brain did not come up for film-design-style: both launches failed \\(the first, with [\\d.]+ GiB of the pool available: "
      + "planner brain exited while starting: CUDA error: out of memory; the second: planner brain exited while starting: CUDA error: out of memory\\)\\. "
      + `ComfyUI has run nothing since its restart at ${sinceRe(since)}, so it was not restarted\\. It is not tried again for 15 minutes\\. `
      + "The pass waits in the queue, unattempted, and is tried again in 15 minutes\\.$",
  ));
  assert.doesNotMatch(message, /would meet|could free|same memory/, "facts only, no forecast");
  assert.equal(state.execs, 0, "ComfyUI was not restarted");
  assert.equal(server.readComfyPolicySwitches().length, budgetBefore, "nothing written to the journal: no restart spent from the budget");
  assert.equal(state.starts, 2, "exactly one more launch, and no third");
  assert.ok(state.startClocks[1] - state.startClocks[0] >= 2_000, "the second launch waits the guardian's pool poll interval first");
  state.clock += 14 * 60_000;
  assert.match(await planner.planningClaimHold(state.deps) ?? "", /has run nothing since/, "the runner holds the queue");
  state.clock += 60_000;
  assert.equal(await planner.planningClaimHold(state.deps), null);
});

test("the first launch dies and the second comes up, with no ComfyUI restart: the planner is started", async () => {
  const since = journal();
  const state = rig({ crashes: 1 });
  const result = await planner.startPlannerFromSystemPage("start", state.deps);
  assert.equal(result.ok, true, result.output);
  assert.equal(result.output,
    `Planner brain started for the System page (ComfyUI has run nothing since its restart at ${since}, so it was not restarted; `
      + "the first launch did not come up: planner brain exited while starting: CUDA error: out of memory; the second did).");
  assert.deepEqual(state.log, ["start", "start"], "two launches, no restart between them");
  assert.equal(state.execs, 0);
  assert.equal(await planner.planningClaimHold(state.deps), null, "no hold is left");
});

test("GPU work queued between the two launches holds the start for it: no second launch outside the restart's slot", async () => {
  journal();
  const state = rig({
    crashes: 1,
    onSleep: () => ledgerRow({ kind: "scene-builder-analysis", status: "queued" }),
  });
  await assert.rejects(state.ensure(), held(new RegExp(planner.PLANNER_HOLD_FOR_GPU.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))));
  assert.equal(state.starts, 1, "the second launch waited for the GPU work");
  assert.equal(state.execs, 0);
  /*
   * Review, 2026-11-24: the held answer here names only the GPU work, so the
   * first launch's own failure must be on record before the second is tried,
   * as the restart path records it, or it is in no trace and no hold at all.
   */
  const failed = cockpitDb().prepare(
    "SELECT message FROM cockpit_trace_events WHERE kind = 'planner.start-failed' AND message LIKE '%has run nothing since%' ORDER BY ts DESC LIMIT 1",
  ).get();
  assert.ok(failed, "the first launch's failure is traced");
  assert.match(failed.message, /did not come up for film-design-style: it was launched with .* \(planner brain exited while starting: CUDA error: out of memory\)\. ComfyUI has run nothing since its restart at .*, so it is not restarted; the planner is started once more\.$/);
});

test("ComfyUI ran something since its restart: the fallback restarts it and launches once more, as before", async () => {
  journal();
  ledgerRow({ at: new Date().toISOString() });
  const state = rig({ crashes: 1 });
  assert.equal(await state.ensure(), "started");
  assert.deepEqual(state.log, ["start", "comfy-restart", "start"]);
});

test("no record of a restart at all: not known to be empty, so the fallback restarts ComfyUI as before", async () => {
  const state = rig({ crashes: 1 });
  assert.equal(await state.ensure(), "started");
  assert.equal(state.execs, 1);
  assert.equal(state.starts, 2);
});

test("a newest restart that FAILED is not an empty ComfyUI: the restart is asked for, and the failure hold refuses it with its own reason", async () => {
  journal({ phase: "verified", atMs: Date.now() - 120_000 });
  journal({ phase: "failed", atMs: Date.now() - 60_000 });
  const state = rig({ crashes: 1 });
  await assert.rejects(state.ensure(), held(/and ComfyUI was not restarted to empty the pool \(a ComfyUI restart failed at .*nothing restarts ComfyUI for 15 minutes after one\)/));
  assert.equal(state.execs, 0);
  assert.equal(state.starts, 1);
});

test("a pool short of the row with an empty ComfyUI: nothing to free, so no restart and no launch; held for the usual retry", async () => {
  const since = journal();
  const state = rig({ pools: [20] });
  await assert.rejects(state.ensure(), held(new RegExp(
    `^The planner brain was not started for film-design-style: the pool had 20\\.0 GiB available after 60 s, and it needs ${NEED} GiB\\. `
      + `ComfyUI has run nothing since its restart at ${sinceRe(since)}, so it was not restarted\\. `
      + "The pass waits in the queue, unattempted, and is tried again in 2 minutes\\.$",
  )));
  assert.equal(state.execs, 0);
  assert.equal(state.starts, 0);
});

test("a ComfyUI the System page stopped holds nothing either, and the hold says it is stopped", async () => {
  journal({ to: "stopped", reason: "system-page-stop" });
  const state = rig({ crashes: 2 });
  await assert.rejects(state.ensure(), held(/both launches failed .*ComfyUI has been stopped since .*, so it was not restarted\./));
  assert.equal(state.execs, 0);
  assert.equal(state.starts, 2);
});

/* ----------------------------------------------- 2. the System page */

test("a held System-page start leaves the pass's hold: the next click launches and restarts nothing, the runner holds too, and after its time a click tries again", async () => {
  const state = rig({ crashes: 2 });
  const first = await state.page();
  assert.equal(first.held, true);
  assert.equal(first.ok, false);
  assert.match(first.output, /Emptying ComfyUI did not help, so it is not tried again for 15 minutes\. Nothing was started, and the start is held until 1970-01-01T00:15:00\.000Z: a planning pass or another Start tries again then\.$/);
  assert.equal(state.starts, 2);
  assert.equal(state.execs, 1);

  for (const action of ["start", "restart"]) {
    const again = await state.page(action);
    assert.deepEqual(again, { ok: false, output: first.output, held: true }, `${action}: the hold's own words`);
  }
  assert.equal(state.starts, 2, "no launch from a held click");
  assert.equal(state.execs, 1, "no ComfyUI restart from a held click");
  assert.equal(state.stops, 0, "a held Restart stops nothing");
  assert.equal(await planner.planningClaimHold(state.deps), first.output, "and the runner claims no pass under it");

  state.clock += policy.SWITCH_FAILURE_HOLD_MS;
  state.crashesLeft = 0;
  const later = await state.page();
  assert.equal(later.ok, true, later.output);
  assert.equal(await planner.planningClaimHold(state.deps), null, "the hold is cleared when the planner comes up");
});

/** The start hold as the guardian stored it. */
function storedHold() {
  const row = cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = 'planner-residency.start-hold'").get();
  return row ? JSON.parse(row.value) : null;
}

/*
 * Review, 2026-11-24: a pass's hold ends "The pass waits in the queue ... and
 * is tried again in 15 minutes", relative to the moment it was written. The
 * page answered a click with those words verbatim, so a click 14 minutes in
 * was told 15 more minutes, about a pass the person had not started. The page
 * now answers with the guardian's reason and the hold's own end time.
 */
test("a pass's held start holds the System page's Start too, and a later click is told the hold's real end, not the pass's words", async () => {
  const state = rig({ crashes: 2 });
  await assert.rejects(state.ensure(), held(/not tried again for 15 minutes/));
  const hold = storedHold();
  assert.ok(hold, "the pass wrote the hold");
  const until = new Date(hold.untilMs).toISOString();

  state.clock += 14 * 60_000;
  const click = await state.page();
  assert.equal(click.held, true);
  assert.equal(click.ok, false);
  assert.ok(click.output.endsWith(` Nothing was started, and the start is held until ${until}: a planning pass or another Start tries again then.`), click.output);
  assert.match(click.output, /^The planner brain did not come up for film-design-style even after ComfyUI was restarted empty for it/, "the guardian's own reason");
  assert.doesNotMatch(click.output, /The pass waits in the queue|tried again in 15 minutes/, "never the pass's relative words");
  assert.equal(state.starts, 2, "the click launched nothing");
  assert.match(await planner.planningClaimHold(state.deps) ?? "", /The pass waits in the queue/, "the runner's own words are unchanged");
});

test("a hold left from before does not stand in front of a planner that is up: Start answers up, Restart stops and starts it", async () => {
  const state = rig({ crashes: 2 });
  await state.page();
  state.up = true;
  assert.deepEqual(await state.page("start"), { ok: true, output: "planner brain already up", held: false });
  const restarted = await state.page("restart");
  assert.equal(restarted.held, false);
  assert.equal(state.stops, 1, "Restart stopped the running planner");
});
