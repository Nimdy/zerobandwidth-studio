/**
 * THE SPARK'S COMFYUI IS RESTARTED FOR A NEW NODE PACK BY THE GUARDIAN, NEVER
 * BESIDE IT (2026-09-27, the review of the Prism's installer).
 *
 * studio-ensure.sh used to check the card from outside and then run
 * restart-comfy-user.sh itself. A GPU job claimed after its check (and not yet
 * submitted to ComfyUI) had ComfyUI restarted under it, and a policy switch
 * that started after its check could hold the mode lock, switch, and then be
 * undone by the installer restarting ComfyUI into the policy it had read. It
 * wrote nothing ahead and never marked residency cold. Now the installer asks
 * POST /api/system/comfy/node-packs, and the restart is
 * `reloadComfyNodePacksWhenIdle` (the idle return's conditions, inside the
 * heavy slot) around `restartComfyInPlace` (a policy switch whose target is
 * where ComfyUI already is: write-ahead, the unit's own policy and owner
 * EXPECTED again by restart-comfy-user.sh after the mode lock, verified,
 * residency cold). The script's side of the expectation is held by
 * tests/spark-comfy-policy-restart.test.mjs, the installer's by
 * tests/spark-comfy-node-packs.test.mjs.
 *
 * Driven with the real switch journal and the real heavy slot in the isolated
 * database tests/setup.mjs gives every file. The fakes are ComfyUI's launch
 * flags, the unit probe and owner, the ledger reads and the restart exec.
 *
 * Break-tested 2026-09-27, each mutation against the test named (each red,
 * then restored):
 *   - running on past a switch in flight instead of refusing
 *                                                  -> "refused before anything ran" (in flight);
 *   - passing no expectation to the exec           -> "a studio ComfyUI set by hand", "a d0 the Cockpit set";
 *   - writing `cockpit:<id>` over a hand-set unit  -> "a studio ComfyUI set by hand";
 *   - dropping markResidencyCold on the verified path -> "a studio ComfyUI set by hand";
 *   - dropping the claimed-Run check (step 3)      -> "refused before anything ran" (a claimed Run);
 *   - dropping the unit-policy check (step 4)      -> "refused before anything ran" (the unit holds another);
 *   - dropping the ledger check                    -> "work on the ledger", "the race the installer lost";
 *   - dropping the hold check, or the budget check -> "a journal that forbids a restart now";
 *   - restarting a d1 like studio                  -> "a policy the Cockpit does not restart";
 *   - leaving node-pack-reload out of the journal's REASONS (its entries are
 *     then dropped on read)                        -> "a studio ComfyUI set by hand", "a GPU row in /api/queue".
 */
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const residency = await import("@/lib/projects/model-residency");
const policy = await import("@/lib/lab/comfy-runtime-policy");
const server = await import("@/lib/lab/comfy-runtime-policy-server");
const gpuBusy = await import("@/lib/projects/gpu-busy");
const lock = await import("@/lib/comfy/ltx-lock");
const jobs = await import("@/lib/projects/gpu-job-store");
const queueAdmin = await import("@/lib/projects/queue-admin");
const route = await import("@/app/api/system/comfy/node-packs/route");
const { cockpitDb } = await import("@/lib/server/sqlite");

const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--gpu-only"]);
const D0 = policy.comfyMemoryPolicyFromArgv(["main.py", "--lowvram", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const D1 = policy.comfyMemoryPolicyFromArgv(["main.py", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const UNKNOWN = policy.comfyMemoryPolicyFromArgv(null);
const HAND_STUDIO = { setBy: "hand", switchId: null, unitPolicy: "studio" };
const COCKPIT_D0 = { setBy: "cockpit", switchId: "s-bf16", unitPolicy: "d0" };
const PURPOSE = "cockpit-taps 1a2b3c4d5e6f";

beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key IN ('ltx-slot', 'comfy-memory-policy.switches')").run();
});

const journal = () => server.readComfyPolicySwitches();

/**
 * A fake unit and ComfyUI behind the real `restartComfyInPlace` and the real
 * journal. The exec records what it was asked and what the journal held when
 * it ran, then does what restart-comfy-user.sh does: it writes the owner it
 * was handed and ComfyUI comes back under the same flags. `exit` makes it exit
 * with that code instead (8: the unit moved; 3: restarted, never ready);
 * `ownerAfter` makes the unit name someone else afterwards.
 */
function rig({ live = STUDIO, ownership = HAND_STUDIO, claimed = [], queueSafe = true, probeOk = true, exit = null, ownerAfter = null } = {}) {
  const state = { live, ownership, execs: [], cold: 0, clock: Date.now() };
  state.deps = {
    profileId: () => "dgx-spark",
    probeUnit: async () => ({ ok: probeOk, loadState: probeOk ? "loaded" : null, activeState: null, fragmentPath: null, output: probeOk ? "LoadState=loaded" : "Failed to connect to bus" }),
    claimedGpuJobIds: () => claimed,
    readPolicy: async () => state.live,
    readOwnership: () => state.ownership,
    assertQueueSafe: async () => {
      if (!queueSafe) throw new Error("ComfyUI already has a manual or untracked workflow queued/running.");
    },
    runRestart: async (to, switchId, options) => {
      state.execs.push({ to, switchId, options, journalAtExec: journal().map((entry) => ({ id: entry.id, phase: entry.phase, reason: entry.reason, from: entry.from, to: entry.to })) });
      if (exit !== null) return { ok: false, exitCode: exit, output: `restart-comfy-user.sh exit ${exit}` };
      const cockpit = /^cockpit:(.+)$/.exec(options.setBy ?? "");
      state.ownership = ownerAfter ?? (cockpit ? { setBy: "cockpit", switchId: cockpit[1], unitPolicy: to } : { setBy: "hand", switchId: null, unitPolicy: to });
      return { ok: true, exitCode: 0, output: "READY=3" };
    },
    markResidencyCold: () => {
      state.cold += 1;
    },
    now: () => state.clock,
    sleep: async (ms) => {
      state.clock += ms;
    },
    pollMs: 2_000,
    verifyMs: 60_000,
    inFlightTtlMs: policy.SWITCH_INFLIGHT_TTL_MS,
  };
  state.restart = (request = {}) => server.restartComfyInPlace({ policy: state.live.id === "d0" ? "d0" : "studio", reason: "node-pack-reload", purpose: PURPOSE, ...request }, state.deps);
  return state;
}

/* ---------------------------------------------------- restartComfyInPlace */

test("a studio ComfyUI set by hand: written ahead before the exec, restarted under studio with hand written back and expected after the lock, verified, residency cold", async () => {
  const state = rig();
  const record = await state.restart();
  assert.equal(record.phase, "verified");
  assert.equal(record.setBy, "hand");
  assert.equal(record.policy.id, "studio");
  assert.equal(state.execs.length, 1, "one exec");
  const [exec] = state.execs;
  assert.equal(exec.to, "studio", "the policy ComfyUI already runs");
  assert.deepEqual(exec.journalAtExec, [{ id: exec.switchId, phase: "issued", reason: "node-pack-reload", from: "studio", to: "studio" }], "written ahead, and the exec runs under that entry");
  assert.equal(exec.options.requireUp, true, "the Cockpit never starts a ComfyUI that is down");
  assert.equal(exec.options.setBy, "hand", "a person's policy stays a person's");
  assert.deepEqual(exec.options.expect, { policy: "studio", setBy: "hand" }, "what step 4 read, for the script to compare after the mode lock");
  assert.equal(state.cold, 1, "a restart empties ComfyUI; the residency marker says so");
  const [entry] = journal();
  assert.equal(entry.phase, "verified");
  assert.match(entry.detail, /^cockpit-taps 1a2b3c4d5e6f/);
});

test("a d0 the Cockpit set is re-owned by this restart's entry, so the idle return still sees it as the Cockpit's; the exec expects the old switch", async () => {
  const state = rig({ live: D0, ownership: COCKPIT_D0 });
  const record = await state.restart();
  assert.equal(record.setBy, "cockpit");
  const [exec] = state.execs;
  assert.equal(exec.to, "d0");
  assert.equal(exec.options.setBy, `cockpit:${exec.switchId}`);
  assert.deepEqual(exec.options.expect, { policy: "d0", setBy: "cockpit:s-bf16" });
  assert.deepEqual(state.ownership, { setBy: "cockpit", switchId: exec.switchId, unitPolicy: "d0" });
});

test("refused before anything ran: no journal entry, no exec, no hold", async () => {
  const cases = {
    "not the Spark": [{}, (deps) => { deps.profileId = () => "rtx5090"; }, /only on the DGX Spark/],
    "the unit does not answer": [{ probeOk: false }, null, /did not answer a read-only probe/],
    "a claimed Run": [{ claimed: ["run-7"] }, null, /a GPU Run \(run-7\) is claimed or running/],
    "the policy moved": [{ live: D0, ownership: COCKPIT_D0 }, null, /moved from studio to d0/, { policy: "studio" }],
    "the unit holds another policy": [{ ownership: { setBy: "hand", switchId: null, unitPolicy: "d0" } }, null, /its unit holds d0, so a restart would move it/],
    "work in ComfyUI's queue": [{ queueSafe: false }, null, /manual or untracked workflow/],
    "a switch in flight": [{}, () => {
      server.beginComfyPolicySwitch({ from: "studio", to: "d0", reason: "bf16-ltx", jobId: "bf16-run", liveId: "studio", nowMs: Date.now() - 10_000 });
    }, /a ComfyUI memory-mode switch \(studio to d0\) is in flight/],
  };
  for (const [name, [options, arrange, expected, request]] of Object.entries(cases)) {
    cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'comfy-memory-policy.switches'").run();
    const state = rig(options);
    arrange?.(state.deps);
    const before = journal().length;
    await assert.rejects(state.restart(request), (error) => {
      assert.ok(error instanceof server.ComfyMemoryPolicySwitchRefusal, name);
      assert.match(error.message, expected, name);
      assert.equal(error.record, null, `${name}: nothing written`);
      return true;
    });
    assert.equal(state.execs.length, 0, `${name}: no exec`);
    assert.equal(journal().length, before, `${name}: no journal entry`);
    assert.equal(policy.comfyPolicySwitchHold(journal(), Date.now()), null, `${name}: no hold`);
    assert.equal(state.cold, 0, name);
  }
});

test("a unit that moved after the read (exit 8), a ComfyUI that never came back (exit 3), and a unit naming someone else afterwards are failures that hold restarts off", async () => {
  const moved = rig({ exit: 8 });
  await assert.rejects(moved.restart(), (error) => {
    assert.match(error.message, /exited 8/);
    assert.equal(error.record?.phase, "failed");
    return true;
  });
  assert.equal(moved.cold, 0, "exit 8 is a refusal before the restart: ComfyUI was not touched");
  assert.ok(policy.comfyPolicySwitchHold(journal(), Date.now()), "a failed entry holds every restart for 15 minutes");

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'comfy-memory-policy.switches'").run();
  const lost = rig({ exit: 3 });
  await assert.rejects(lost.restart(), /exited 3/);
  assert.equal(lost.cold, 1, "it may have restarted: residency is cold");
  assert.equal(lost.execs.length, 1, "no rollback: the target was where ComfyUI already was");

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'comfy-memory-policy.switches'").run();
  const other = rig({ ownerAfter: { setBy: "cockpit", switchId: "someone-else", unitPolicy: "studio" } });
  await assert.rejects(other.restart(), /its unit now says studio set by cockpit:someone-else, not hand/);
  assert.equal(journal().at(-1).phase, "failed");
});

/* ------------------------------------------ reloadComfyNodePacksWhenIdle */

function idle({ live = STUDIO, ledger = [], drivers = [], switches = [], admitted = true } = {}) {
  const state = { reserved: [], released: 0, stopped: 0, restarts: [], live };
  state.deps = {
    profileId: () => "dgx-spark",
    activeLedgerJobs: () => ledger,
    activeDrivers: () => drivers,
    readPolicy: async () => state.live,
    readSwitches: () => switches,
    reserve: async (ownerId, label) => {
      state.reserved.push({ ownerId, label });
      return admitted
        ? { admitted: true, lease: { renew: () => true, release: () => { state.released += 1; } } }
        : { admitted: false, reason: "A workflow package is running." };
    },
    heartbeat: () => ({ stop: () => { state.stopped += 1; } }),
    now: () => Date.now(),
    owner: "pid-test",
    workerGeneration: async () => 12,
    restartInPlace: async (request) => {
      state.restarts.push(request);
      return { id: "s-reload", phase: "verified", policy: state.live, setBy: "hand", seconds: 41, issuedAt: "x", verifiedAt: "y" };
    },
  };
  state.run = () => residency.reloadComfyNodePacksWhenIdle(PURPOSE, state.deps);
  return state;
}

test("an idle Spark: the restart runs inside the heavy slot, named so a dead Next's hold is reclaimed, and the slot is let go", async () => {
  const state = idle({ live: D0 });
  const outcome = await state.run();
  assert.equal(outcome.kind, "restarted");
  assert.deepEqual(state.restarts, [{ policy: "d0", reason: "node-pack-reload", purpose: PURPOSE }]);
  assert.equal(state.reserved.length, 1);
  assert.equal(state.reserved[0].ownerId, "comfy-policy:idle:12:node-packs:pid-test", "gpu-busy reclaims a comfy-policy:idle:<generation>: holder whose process is gone");
  assert.equal(state.released, 1);
  assert.equal(state.stopped, 1, "the heartbeat stops with the restart");
});

test("work on the ledger, or driving work between Runs, refuses before the slot is even taken", async () => {
  for (const [name, options] of Object.entries({
    "a GPU row": { ledger: [{ id: "lab-1", kind: "workflow-package", jobClass: "gpu", status: "queued", resourceType: null, payload: {} }] },
    "a render batch between two shots": { ledger: [{ id: "b-1", kind: "render-batch", jobClass: "cpu", status: "running", resourceType: null, payload: {} }] },
    "a Lab ladder": { drivers: ["Lab ladder L-1"] },
  })) {
    const state = idle(options);
    const outcome = await state.run();
    assert.equal(outcome.kind, "refused", name);
    assert.deepEqual(state.reserved, [], `${name}: the slot is not taken`);
    assert.deepEqual(state.restarts, [], name);
  }
});

test("a policy the Cockpit does not restart, and a journal that forbids a restart now", async () => {
  for (const live of [D1, UNKNOWN]) {
    const state = idle({ live });
    const outcome = await state.run();
    assert.equal(outcome.kind, "refused");
    assert.match(outcome.reason, new RegExp(`runs under ${live.id}, and the Cockpit restarts only a studio or d0 ComfyUI`));
    assert.deepEqual(state.reserved, []);
  }
  const now = Date.now();
  const entry = (minutesAgo, phase = "verified") => ({
    id: `s-${minutesAgo}-${phase}`, from: "studio", to: "d0", reason: "bf16-ltx", jobId: "r", phase,
    issuedAt: new Date(now - minutesAgo * 60_000).toISOString(),
    closedAt: phase === "issued" ? null : new Date(now - minutesAgo * 60_000 + 30_000).toISOString(),
    seconds: 30, detail: null, rollback: null,
  });
  for (const [name, switches, expected] of [
    ["a switch in flight", [entry(1, "issued")], /is in flight/],
    ["a failure hold", [entry(6, "failed")], /nothing restarts ComfyUI for 15 minutes after one/],
    ["the budget spent", [entry(2), entry(4), entry(6), entry(8)], /restarted 4 times in 15 minutes/],
  ]) {
    const state = idle({ switches });
    const outcome = await state.run();
    assert.equal(outcome.kind, "refused", name);
    assert.match(outcome.reason, expected, name);
    assert.deepEqual(state.reserved, [], name);
  }
});

test("a refusal inside the slot is a refusal, a restart that ran and failed is a failure, and the slot is let go either way", async () => {
  const early = idle();
  early.deps.restartInPlace = async () => {
    throw new server.ComfyMemoryPolicySwitchRefusal("ComfyUI was not restarted for x: a GPU Run (r) is claimed.", STUDIO, null);
  };
  assert.equal((await early.run()).kind, "refused");
  assert.equal(early.released, 1);

  const late = idle();
  late.deps.restartInPlace = async () => {
    throw new server.ComfyMemoryPolicySwitchRefusal("ComfyUI could not be restarted for x: exited 3", STUDIO, { id: "s", phase: "failed" });
  };
  const outcome = await late.run();
  assert.equal(outcome.kind, "failed");
  assert.equal(outcome.record.phase, "failed");
  assert.equal(late.released, 1);

  const busy = idle({ admitted: false });
  const refused = await busy.run();
  assert.equal(refused.kind, "refused");
  assert.equal(refused.reason, "A workflow package is running.");
  assert.deepEqual(busy.restarts, []);
});

/* ------------------------------------------------ against the real slot */

function insertJob(id, status = "queued") {
  const nowIso = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, lease_owner, lease_expires_at, worker_generation, created_at, updated_at)
     VALUES (?, 'lab-effect', 'gpu', ?, 'p-reload', NULL, NULL, '{}', '{}', NULL, NULL, NULL, ?, ?)`,
  ).run(id, status, nowIso, nowIso);
}

test("the race the installer lost: a Run enqueued after the ledger was read keeps the restart out, and one enqueued during it waits for the slot", async () => {
  /* The ledger read says idle, but a Run arrives before the slot: the real reservation sees it. */
  const late = idle();
  delete late.deps.reserve;
  late.deps.activeLedgerJobs = () => {
    insertJob("arrives-now");
    return [];
  };
  const outcome = await late.run();
  assert.equal(outcome.kind, "refused");
  assert.match(outcome.reason, /maintenance waits for an idle ledger/);
  assert.deepEqual(late.restarts, [], "ComfyUI is not restarted under it");
  assert.equal(lock.ltxSlotSnapshot(), null);

  /* During the restart, a Run claimed by the worker waits for the slot and for the restart's entry. */
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  const during = idle();
  delete during.deps.reserve;
  let seen = null;
  during.deps.restartInPlace = async () => {
    const generation = jobs.bootWorkerGeneration(gpuBusy.GPU_WORKER_NAME);
    insertJob("claimed-during", "running");
    seen = gpuBusy.reserveHeavyGpuForWorker("claimed-during", "Lab · claimed-during", Date.now(), `worker:claimed-during:${generation}:o`, { workerName: gpuBusy.GPU_WORKER_NAME, owner: "o", generation });
    return { id: "s", phase: "verified", policy: STUDIO, setBy: "hand", seconds: 1, issuedAt: "x", verifiedAt: "y" };
  };
  assert.equal((await during.run()).kind, "restarted");
  assert.equal(seen.admitted, false, "the claimed Run waits");
  assert.match(seen.reason, /ComfyUI · restart for cockpit-taps 1a2b3c4d5e6f/);
  assert.equal(lock.ltxSlotSnapshot(), null, "and the slot is free once the restart lets go");
});

test("a restart in place is a GPU row in /api/queue while it is in flight, so nothing syncs over it", async () => {
  server.beginComfyPolicySwitch({ from: "studio", to: "studio", reason: "node-pack-reload", jobId: null, liveId: "studio", nowMs: Date.now() });
  const snapshot = await queueAdmin.renderQueueSnapshot();
  const row = snapshot.items.find((item) => item.resourceType === "comfy-policy-switch");
  assert.equal(row?.jobClass, "gpu");
  assert.match(row.shotLabel, /studio to studio · restarted in place to load its node packs/);
  assert.equal(journal()[0].reason, "node-pack-reload", "the journal keeps the reason: an unknown one would be dropped, and a dropped failure is an invisible hold");
});

/* -------------------------------------------------------------- the route */

test("the route: a body that is not a pack list is 400; a ComfyUI whose flags cannot be read is refused (409) with nothing run", async () => {
  const post = (body) => route.POST(new Request("http://cockpit.test/api/system/comfy/node-packs", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
  for (const body of [{}, { packs: [] }, { packs: [{ pack: "cockpit-taps", sha256: "nope" }] }, { packs: [{ pack: "../x", sha256: "a".repeat(64) }] }]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  }
  /* The real dependencies: this test's ComfyUI (127.0.0.1:9) does not answer, so its policy is unknown. */
  const answer = await post({ packs: [{ pack: "cockpit-taps", sha256: "b".repeat(64) }] });
  assert.equal(answer.status, 409);
  const body = await answer.json();
  assert.equal(body.outcome, "refused");
  assert.match(body.reason, /runs under unknown/);
  assert.deepEqual(journal(), [], "nothing written ahead");
  assert.equal(lock.ltxSlotSnapshot(), null, "and the slot never taken");
});
