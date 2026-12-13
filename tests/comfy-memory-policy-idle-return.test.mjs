/**
 * COMFYUI GOES BACK TO STUDIO WHEN THE GPU WORKER GOES IDLE, AND THE PLANNER
 * WAITS FOR IT (DGX Spark, 2026-09-26).
 *
 * A BF16 Run leaves ComfyUI under d0. The next Run that does not need d0
 * returns it; so does the GPU worker when it finds nothing to claim, but only
 * a d0 the Cockpit set, only with nothing on the ledger and nothing driving
 * work between Runs, and only inside the heavy slot. The planner's 21 GB
 * waits for that return, and never restarts ComfyUI itself.
 *
 * Driven through the real `runGpuWorkerIteration`, the real
 * `settleIdleComfyMemoryPolicy` and the real planner-residency rules, with
 * the switch, the unit file, the live policy and the ledger injected.
 *
 * Break-tested 2026-09-26, each mutation against the test named:
 *   - returning "idle" after a settle that ran fails "an empty ledger";
 *   - removing the driver check (ladders and chains) fails "work between
 *     Runs";
 *   - removing the comfy-policy block from the planner fails "the planner";
 *   - dropping the Spark gate, the set-by gate or the d0 check from
 *     `comfyPolicyReturnPending` fails "the planner's source of truth".
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const residency = await import("@/lib/projects/model-residency");
const planner = await import("@/lib/projects/planner-residency");
const { runGpuWorkerIteration } = await import("@/lib/projects/render-job-server");
const policy = await import("@/lib/lab/comfy-runtime-policy");
const server = await import("@/lib/lab/comfy-runtime-policy-server");

const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--gpu-only"]);
const D0 = policy.comfyMemoryPolicyFromArgv(["main.py", "--lowvram", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const COCKPIT = { setBy: "cockpit", switchId: "s-bf16", unitPolicy: "d0" };
const HAND = { setBy: "hand", switchId: null, unitPolicy: "d0" };

/** A Spark with ComfyUI under `live`, the unit owned by `ownership`, and a switch that works. */
function idleRig({ live = D0, ownership = COCKPIT, ledger = [], drivers = [] } = {}) {
  const state = { live, ownership, switches: [], reserved: [], released: 0, policyReads: 0 };
  state.deps = {
    profileId: () => "dgx-spark",
    readOwnership: () => state.ownership,
    activeLedgerJobs: () => ledger,
    activeDrivers: () => drivers,
    readPolicy: async () => {
      state.policyReads += 1;
      return state.live;
    },
    readSwitches: () => [],
    reserve: async (ownerId, label) => {
      state.reserved.push({ ownerId, label });
      return { admitted: true, lease: { renew: () => true, release: () => { state.released += 1; } } };
    },
    heartbeat: () => ({ stop() {} }),
    switchPolicy: async (request) => {
      state.switches.push(request);
      state.live = STUDIO;
      return { id: "s-idle", phase: "verified", from: "d0", to: "studio", reason: request.reason, seconds: 30, issuedAt: "x", verifiedAt: "y", policy: STUDIO };
    },
    deadLetter: (site, error) => {
      throw new Error(`${site}: ${error instanceof Error ? error.message : error}`);
    },
    now: () => Date.now(),
    owner: "test-owner",
  };
  return state;
}

function idleIteration(state) {
  return runGpuWorkerIteration(7, {
    reconcile: async () => ({}),
    vramClaimable: async () => true,
    claim: () => null,
    listActive: () => [],
    run: async () => assert.fail("nothing to run"),
    wait: async () => undefined,
    deadLetter: (site, error) => assert.fail(`${site}: ${error}`),
    settleIdleMemoryPolicy: (generation) => residency.settleIdleComfyMemoryPolicy(generation, state.deps),
  });
}

test("an empty ledger with a Cockpit-set d0: the worker returns it to studio inside the heavy slot, reads the ledger again, then goes idle", async () => {
  const state = idleRig();
  assert.equal(await idleIteration(state), "waiting", "time passed inside the slot: look at the ledger again");
  assert.equal(state.switches.length, 1);
  assert.deepEqual({ to: state.switches[0].to, from: state.switches[0].from, reason: state.switches[0].reason, jobId: state.switches[0].jobId }, { to: "studio", from: "d0", reason: "idle-return", jobId: null });
  assert.equal(state.reserved.length, 1, "inside the heavy slot");
  assert.match(state.reserved[0].ownerId, /^comfy-policy:idle:7:test-owner$/);
  assert.equal(state.released, 1, "and the slot is released afterwards");
  assert.equal(await idleIteration(state), "idle", "under studio there is nothing left to return");
  assert.equal(state.switches.length, 1);
});

test("work between Runs holds the return: a render batch on the ledger, a running Lab ladder or chain", async () => {
  const batch = idleRig({ ledger: [{ id: "b", kind: "render-batch", jobClass: "cpu", status: "running", resourceType: null, payload: {} }] });
  assert.equal(await idleIteration(batch), "idle");
  const ladder = idleRig({ drivers: ["Lab ladder L-1"] });
  assert.equal(await idleIteration(ladder), "idle");
  const chain = idleRig({ drivers: ["Lab chain C-1"] });
  assert.equal(await idleIteration(chain), "idle");
  for (const state of [batch, ladder, chain]) {
    assert.deepEqual(state.switches, []);
    assert.deepEqual(state.reserved, [], "the slot is not even taken");
  }
});

test("a hand-set d0 is never returned, and costs nothing but the unit read", async () => {
  const state = idleRig({ ownership: HAND });
  assert.equal(await idleIteration(state), "idle");
  assert.deepEqual(state.switches, []);
  assert.equal(state.policyReads, 0, "ComfyUI is not even asked");
});

test("a refusal before anything ran ends the loop (no spin); a switch that ran and failed reads the ledger again", async () => {
  const refusedEarly = idleRig();
  refusedEarly.deps.switchPolicy = async () => {
    throw new residency.ComfyMemoryPolicySwitchRefusal("the zb-comfy user unit did not answer a read-only probe", D0, null);
  };
  const quietly = [];
  refusedEarly.deps.deadLetter = (site) => quietly.push(site);
  assert.equal(await idleIteration(refusedEarly), "idle");
  assert.deepEqual(quietly, ["gpu-worker.comfy-policy-idle-return"], "the error is dead-lettered, never thrown into the loop");
  assert.equal(refusedEarly.released, 1);

  const failedAfter = idleRig();
  failedAfter.deps.switchPolicy = async () => {
    throw new residency.ComfyMemoryPolicySwitchRefusal("flags still d0", D0, { id: "s", phase: "failed" });
  };
  failedAfter.deps.deadLetter = () => undefined;
  assert.equal(await idleIteration(failedAfter), "waiting");
});

/* ------------------------------------------------------------ the planner */

test("the planner: while a return is pending it holds passes, refuses a start, and a pass never starts it", async () => {
  let starts = 0;
  const deps = {
    configured: () => true,
    plannerUp: async () => starts > 0,
    activeLedgerJobs: () => [],
    comfyReturnPending: async () => true,
    startPlanner: async () => {
      starts += 1;
      return { ok: true, output: "started" };
    },
    /* The pool the guarded start reads, as a healthy one: this test is about the return, not memory. */
    readPoolGiB: async () => 100,
    restartComfyEmpty: async () => {
      throw new Error("this test never restarts ComfyUI for the planner");
    },
  };
  assert.equal(await planner.planningClaimHold(deps), planner.PLANNER_HOLD_FOR_COMFY_POLICY);
  await assert.rejects(
    planner.ensurePlannerForPass({ jobId: "pass-1", projectId: "p", stage: "song-notes" }, deps),
    (error) => planner.isPlannerHeldForRenders(error) && error.message === planner.PLANNER_HOLD_FOR_COMFY_POLICY,
  );
  assert.equal(starts, 0, "the planner is not started while ComfyUI is still under the Cockpit's d0");
  assert.match(planner.plannerStartRefusal(deps, { comfyReturnPending: true }), /still under d0, switched for a BF16 render/);
  assert.equal(await planner.plannerComfyReturnPending(deps), true);

  const returned = { ...deps, comfyReturnPending: async () => false };
  assert.equal(await planner.planningClaimHold(returned), null);
  assert.equal(planner.plannerStartRefusal(returned, { comfyReturnPending: false }), null);
  assert.equal(await planner.ensurePlannerForPass({ jobId: "pass-2", projectId: "p", stage: "song-notes" }, returned), "started");
  assert.equal(starts, 1);

  let asked = 0;
  const up = { ...deps, plannerUp: async () => true, comfyReturnPending: async () => { asked += 1; return true; } };
  assert.equal(await planner.ensurePlannerForPass({ jobId: "pass-3", projectId: "p", stage: "song-notes" }, up), "up", "a planner already up is not held");
  assert.equal(await planner.planningClaimHold(up), null, "nor are its passes");
  assert.ok(asked <= 1);
});

test("the planner's source of truth: a return is pending only on the Spark, for a unit the Cockpit set, while ComfyUI reads d0", async () => {
  const probe = (profile, ownership, live) => {
    const seen = { ownership: 0, policy: 0 };
    const pending = server.comfyPolicyReturnPending({
      profileId: () => profile,
      readOwnership: () => {
        seen.ownership += 1;
        return ownership;
      },
      readPolicy: async () => {
        seen.policy += 1;
        return live;
      },
    });
    return pending.then((value) => ({ value, seen }));
  };
  const spark = await probe("dgx-spark", COCKPIT, D0);
  assert.deepEqual(spark, { value: true, seen: { ownership: 1, policy: 1 } }, "the Cockpit's d0 is owed a return");
  const returned = await probe("dgx-spark", COCKPIT, STUDIO);
  assert.equal(returned.value, false, "already back under studio");
  const hand = await probe("dgx-spark", HAND, D0);
  assert.deepEqual(hand, { value: false, seen: { ownership: 1, policy: 0 } }, "a hand-set d0 is never owed a return, and ComfyUI is not even asked");
  const elsewhere = await probe("rtx5090", COCKPIT, D0);
  assert.deepEqual(elsewhere, { value: false, seen: { ownership: 0, policy: 0 } }, "the 5090 reads nothing");
});
