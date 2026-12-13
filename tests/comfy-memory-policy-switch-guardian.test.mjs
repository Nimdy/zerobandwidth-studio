/**
 * THE GUARDIAN SWITCHES COMFYUI'S MEMORY MODE PER JOB ON THE DGX SPARK
 * (2026-09-26, the owner's authorization: "restart [ComfyUI] as needed").
 *
 * Driven through the real `prepareEngine` and the real
 * `switchComfyMemoryPolicy`, with the real switch journal in the isolated
 * database tests/setup.mjs gives every file. The fakes are ComfyUI's /queue
 * (answered over fetch), its launch flags, the unit probe, the unit file's
 * owner, the ledger's other claimed Runs, the planner service, host memory,
 * the clock, and the restart itself: a function that records what it was
 * asked and changes what the fake ComfyUI reports. The one real exec is a
 * stand-in script in a temporary directory; nothing real is restarted.
 *
 * Break-tested 2026-09-26, each mutation against the test named:
 *   - moving the switch above the planner release fails "the order" and
 *     "a planner refusal";
 *   - removing the /queue check before the write-ahead (step 5) fails
 *     "work in ComfyUI's queue";
 *   - removing the verification (the flags must read the target) fails
 *     "flags that never change";
 *   - defaulting the opt-in to true fails "a caller that did not opt in";
 *   - removing the dgx-spark gate from the decision fails "the 5090";
 *   - removing the ledger check (step 3) fails "another claimed Run";
 *   - removing the in-flight mutex fails "a switch already in flight";
 *   - running the restart with execFileSync fails "the restart is async";
 *   - removing the onEnginePrepared call fails "the shot lane".
 *
 * And, 2026-09-26, the guards a script that always succeeds could not reach:
 *   - rolling back after every failed exec fails "a script that refused
 *     before touching ComfyUI" (exit 7 would start a ComfyUI that was down);
 *   - removing the check that the unit names this switch fails "its unit
 *     names someone else";
 *   - disabling the lost-job branch fails "the caller losing its job";
 *   - removing the "policy moved" refusal fails "a policy that moved";
 *   - removing the hand-set refusal inside the switch fails "over a d0 set by
 *     hand";
 *   - dropping markResidencyCold on the verified path fails "the switch that
 *     works";
 *   - rethrowing every refusal of an optional return fails "a skipped
 *     return"; dropping the failed-rollback or unreadable-policy check fails
 *     "still fails the Run";
 *   - dropping the opt-in from `shotClipEngineOptions` fails "the shot clip
 *     lane's own options"; handing the clip call site anything but those
 *     options fails "each prepareEngine";
 *   - deleting the worker catch's refusal record, or the failed switch from
 *     the refusal evidence, fails "a memory-policy refusal writes".
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(os.tmpdir(), "zb-comfy-switch-"));

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const realFetch = globalThis.fetch;
/* One ordered log for ComfyUI calls and the guardian's injected steps. */
const calls = [];
let queueBody = { queue_running: [], queue_pending: [] };
globalThis.fetch = async (url, init) => {
  const text = String(url);
  if (text.startsWith("http://127.0.0.1:9/")) {
    const pathname = new URL(text).pathname;
    calls.push(pathname === "/queue" ? "queue" : pathname);
    if (pathname === "/queue") return Response.json(queueBody);
    if (pathname === "/free") return Response.json({});
    throw new Error(`this test answers ComfyUI's /queue and /free only, not ${pathname}`);
  }
  return realFetch(url, init);
};
after(() => {
  globalThis.fetch = realFetch;
  process.env.COCKPIT_HARDWARE_PROFILE = previousProfile;
  rmSync(scratch, { recursive: true, force: true });
});

const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const residency = await import("@/lib/projects/model-residency");
const policy = await import("@/lib/lab/comfy-runtime-policy");
const server = await import("@/lib/lab/comfy-runtime-policy-server");
const services = await import("@/lib/system/services");
const renderJobs = await import("@/lib/projects/render-job-server");
const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const bf16 = await import("@/lib/comfy/ltx25-i2v-two-stage-bf16-package");
const int8 = await import("@/lib/comfy/ltx25-i2v-two-stage-package");

const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--disable-cuda-malloc", "--gpu-only"]);
const D0 = policy.comfyMemoryPolicyFromArgv(["main.py", "--disable-cuda-malloc", "--lowvram", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const POLICIES = { studio: STUDIO, d0: D0 };
const UNREADABLE = policy.comfyMemoryPolicyFromArgv(null);
const D1 = policy.comfyMemoryPolicyFromArgv(["main.py", "--disable-cuda-malloc", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const COCKPIT_D0 = { setBy: "cockpit", switchId: "s-earlier", unitPolicy: "d0" };
const HAND = { setBy: "hand", switchId: null, unitPolicy: "studio" };
const HOST_HEALTHY = () => ({ availableGb: 100, swapUsedGb: 0 });

beforeEach(() => {
  calls.length = 0;
  queueBody = { queue_running: [], queue_pending: [] };
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = ?").run("comfy-memory-policy.switches");
});

function withProfile(id, body) {
  process.env.COCKPIT_HARDWARE_PROFILE = id;
  resetRuntimePolicyCache();
  return Promise.resolve().then(body).finally(() => {
    process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
    resetRuntimePolicyCache();
  });
}

/**
 * A fake ComfyUI and unit behind the real switch. `restart` decides what an
 * exec does: "switches" (the unit and the process both change), or
 * "unit-only" (the unit is rewritten but the process keeps its flags, which
 * is a ComfyUI started outside the unit), with a rollback that restores.
 *
 * The variants reach the switch's own guards, which a script that always
 * succeeds and always names the switch never does:
 *   exit            the forward exec exits with this code, having done nothing
 *                   (2, 4, 5, 6, 7: the script refused before touching
 *                   ComfyUI; 3: it restarted ComfyUI and it never answered)
 *   liveOnExit      what ComfyUI reads after that refusal (7 is "ComfyUI down")
 *   ownershipAfter  "switch" (the unit names this switch), "hand" (a person's
 *                   restart rewrote it meanwhile) or "other" (another switch)
 *   settleAfterSleeps  the flags change only after this many verify polls
 *   rollbackFails   the rollback exec fails
 */
function rig({
  live = STUDIO, ownership = HAND, restart = "switches", claimed = [], queueSafe = true, probeOk = true,
  exit = null, liveOnExit = null, ownershipAfter = "switch", settleAfterSleeps = 0, rollbackFails = false,
} = {}) {
  /* The fake clock starts at the real one: the guardian's own hold check reads Date.now(). */
  const state = { live, ownership, restarts: [], clock: Date.now(), sleeps: 0, cold: 0, onSleep: null, pending: null, execs: 0 };
  state.deps = {
    profileId: () => "dgx-spark",
    probeUnit: async () => ({ ok: probeOk, loadState: probeOk ? "loaded" : null, activeState: probeOk ? "active" : null, fragmentPath: null, output: probeOk ? "LoadState=loaded" : "Failed to connect to bus" }),
    claimedGpuJobIds: () => claimed,
    readPolicy: async () => state.live,
    readOwnership: () => state.ownership,
    assertQueueSafe: async () => {
      if (!queueSafe) throw new Error("ComfyUI already has a manual or untracked workflow queued/running. Wait for it to finish before changing GPU residency.");
    },
    runRestart: async (to, switchId, options) => {
      state.execs += 1;
      state.restarts.push({ to, requireUp: options.requireUp });
      if (options.requireUp && exit !== null) {
        if (liveOnExit) state.live = liveOnExit;
        return { ok: false, exitCode: exit, output: `restart-comfy-user.sh exit ${exit}` };
      }
      if (!options.requireUp && rollbackFails) return { ok: false, exitCode: 3, output: "NOT_READY" };
      state.ownership = !options.requireUp || ownershipAfter === "switch"
        ? { setBy: "cockpit", switchId, unitPolicy: to }
        : ownershipAfter === "hand"
          ? { setBy: "hand", switchId: null, unitPolicy: to }
          : { setBy: "cockpit", switchId: "another-switch", unitPolicy: to };
      if (restart === "switches" || !options.requireUp) {
        if (options.requireUp && settleAfterSleeps > 0) state.pending = { policy: POLICIES[to], at: state.sleeps + settleAfterSleeps };
        else state.live = POLICIES[to];
      }
      return { ok: true, exitCode: 0, output: "READY=4" };
    },
    markResidencyCold: () => {
      state.cold += 1;
    },
    now: () => state.clock,
    sleep: async (ms) => {
      state.sleeps += 1;
      state.clock += ms;
      if (state.pending && state.sleeps >= state.pending.at) {
        state.live = state.pending.policy;
        state.pending = null;
      }
      state.onSleep?.(state);
    },
    pollMs: 2_000,
    verifyMs: 60_000,
    inFlightTtlMs: 5 * 60_000,
  };
  return state;
}

function plannerSpy(log = calls) {
  return async (render) => {
    log.push("releasePlanner");
    return { action: "already-down", waitedMs: 0, render };
  };
}

/** prepareEngine for a BF16 clip, opted in, with the given switch. */
function prepareBf16(overrides = {}) {
  return residency.prepareEngine("ltx", true, () => undefined, {
    modelManifest: bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
    memoryPolicySwitch: { jobId: "bf16-run" },
    readMemoryPolicy: async () => {
      calls.push("policy");
      return STUDIO;
    },
    readUnitOwnership: () => HAND,
    readHostMemory: HOST_HEALTHY,
    releasePlanner: plannerSpy(),
    ...overrides,
  });
}

/* ------------------------------------------------------------ prepareEngine */

test("the order: queue, policy, planner released, then the switch, then the queue again, and the load runs under d0", async () => {
  const requests = [];
  const prepared = await prepareBf16({
    switchMemoryPolicy: async (request) => {
      calls.push("switch");
      requests.push(request);
      return { id: "s-order", phase: "verified", from: "studio", to: "d0", reason: "bf16-ltx", seconds: 41, issuedAt: "2026-09-26T20:00:00.000Z", verifiedAt: "2026-09-26T20:00:41.000Z", policy: D0 };
    },
  });
  assert.deepEqual(calls, ["queue", "policy", "releasePlanner", "switch", "queue"]);
  assert.equal(requests[0].to, "d0");
  assert.equal(requests[0].from, "studio");
  assert.equal(requests[0].jobId, "bf16-run");
  assert.equal(prepared.memoryPolicy.id, "d0", "the load runs under the verified policy");
  assert.equal(prepared.bf16LtxAdmission, "admitted");
  assert.deepEqual({ from: prepared.memoryPolicySwitch.from, to: prepared.memoryPolicySwitch.to, phase: prepared.memoryPolicySwitch.phase }, { from: "studio", to: "d0", phase: "verified" });
  assert.deepEqual(residency.comfyMemoryPolicyEvidence(prepared).switch.id, "s-order", "the Run's evidence carries the switch");
});

test("a planner refusal restarts nothing: the switch runs only after the planner is released", async () => {
  let switched = 0;
  await assert.rejects(
    prepareBf16({
      releasePlanner: async () => {
        throw new Error("The Director's planning pass was still writing after 30 minutes.");
      },
      switchMemoryPolicy: async () => {
        switched += 1;
        return { policy: D0 };
      },
    }),
    /still writing after 30 minutes/,
  );
  assert.equal(switched, 0);
});

test("a caller that did not opt in hears today's refusal and nothing is switched", async () => {
  let switched = 0;
  const planner = [];
  await assert.rejects(
    prepareBf16({
      memoryPolicySwitch: undefined,
      releasePlanner: plannerSpy(planner),
      switchMemoryPolicy: async () => {
        switched += 1;
        return { policy: D0 };
      },
    }),
    (error) => {
      assert.ok(error instanceof residency.Bf16MemoryPolicyRefusal);
      /* Today's sentence, in the Spark's words since 2026-11-23: the guardian switches, nothing asks for a hand restart. */
      assert.equal(error.message, policy.bf16LtxMemoryPolicyRefusal(STUDIO, "dgx-spark"));
      assert.doesNotMatch(error.message, /restart ComfyUI under/);
      return true;
    },
  );
  assert.equal(switched, 0);
  assert.deepEqual(planner, [], "refused before the planner, as today");
});

test("the 5090: no policy read, no unit read, no switch, for INT8 or BF16, and the idle return reads nothing", async () => {
  await withProfile("rtx5090", async () => {
    const seen = { policy: 0, unit: 0, switched: 0 };
    const spies = {
      memoryPolicySwitch: { jobId: "run-5090" },
      readMemoryPolicy: async () => {
        seen.policy += 1;
        return STUDIO;
      },
      readUnitOwnership: () => {
        seen.unit += 1;
        return HAND;
      },
      switchMemoryPolicy: async () => {
        seen.switched += 1;
        return { policy: D0 };
      },
      readHostMemory: HOST_HEALTHY,
      releasePlanner: plannerSpy([]),
    };
    await residency.prepareEngine("ltx", true, () => undefined, { ...spies, modelManifest: int8.LTX25_I2V_TWO_STAGE_MODEL_MANIFEST });
    assert.deepEqual(seen, { policy: 0, unit: 0, switched: 0 }, "the 5090's INT8 path reads nothing new");
    await assert.rejects(
      residency.prepareEngine("ltx", true, () => undefined, { ...spies, modelManifest: bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST }),
      (error) => error instanceof residency.Bf16MemoryPolicyRefusal,
    );
    assert.equal(seen.switched, 0, "the 5090 never switches");
    assert.equal(seen.unit, 0);
    let ownershipReads = 0;
    const settled = await residency.settleIdleComfyMemoryPolicy(1, {
      readOwnership: () => {
        ownershipReads += 1;
        return { setBy: "cockpit", switchId: "x", unitPolicy: "d0" };
      },
      readPolicy: async () => D0,
      switchPolicy: async () => {
        seen.switched += 1;
      },
    });
    assert.equal(settled, false);
    assert.equal(ownershipReads, 0, "not even the unit file is read");
    assert.equal(seen.switched, 0);
  });
});

test("a Run that needs nothing returns a Cockpit-set d0 to studio; a hand-set d0 stays; a spent budget is recorded as a skip", async () => {
  const COCKPIT = { setBy: "cockpit", switchId: "s-earlier", unitPolicy: "d0" };
  const requests = [];
  const returnSwitch = async (request) => {
    requests.push(request);
    return { id: "s-return", phase: "verified", from: "d0", to: "studio", reason: "return-to-studio", seconds: 30, issuedAt: "2026-09-26T20:00:00.000Z", verifiedAt: "2026-09-26T20:00:30.000Z", policy: STUDIO };
  };
  const int8Clip = (ownership, readPolicySwitches) => residency.prepareEngine("ltx", true, () => undefined, {
    modelManifest: int8.LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    memoryPolicySwitch: { jobId: "int8-run" },
    readMemoryPolicy: async () => D0,
    readUnitOwnership: () => ownership,
    ...(readPolicySwitches ? { readPolicySwitches } : {}),
    readHostMemory: HOST_HEALTHY,
    releasePlanner: plannerSpy([]),
    switchMemoryPolicy: returnSwitch,
  });
  const returned = await int8Clip(COCKPIT);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].to, "studio");
  assert.equal(returned.memoryPolicy.id, "studio");
  assert.equal(returned.memoryPolicySwitch.reason, "return-to-studio");

  const hand = await int8Clip({ setBy: "hand", switchId: null, unitPolicy: "d0" });
  assert.equal(requests.length, 1, "a hand-set d0 is never returned");
  assert.equal(hand.memoryPolicy.id, "d0");

  const now = Date.now();
  const spent = [1, 2, 3, 4].map((minutes) => ({
    id: `b-${minutes}`, from: "studio", to: "d0", reason: "bf16-ltx", jobId: null, phase: "verified",
    issuedAt: new Date(now - minutes * 60_000).toISOString(), closedAt: null, seconds: 30, detail: null, rollback: null,
  }));
  const skipped = await int8Clip(COCKPIT, () => spent);
  assert.equal(requests.length, 1, "budget spent: no restart");
  assert.equal(skipped.memoryPolicySwitchSkipped.why, "budget");
  assert.equal(residency.comfyMemoryPolicyEvidence(skipped).switchSkipped.why, "budget", "and the Run's evidence says so");
});

/* ------------------------------------------------- the switch itself */

const viaRig = (state) => (request) => server.switchComfyMemoryPolicy(request, state.deps);

test("flags that never change after the restart: refused, exactly one rollback, nothing freed, and a 15-minute hold", async () => {
  const state = rig({ restart: "unit-only" });
  await assert.rejects(
    prepareBf16({
      /* A clean handoff, as the BF16 lane declares: without the refusal, /free would run next. */
      forceUnload: true,
      switchMemoryPolicy: viaRig(state),
    }),
    (error) => {
      assert.ok(error instanceof residency.ComfyMemoryPolicySwitchRefusal, error.message);
      assert.match(error.message, /launch flags read studio .* after 60 s, not d0/);
      assert.equal(error.record.phase, "failed");
      assert.equal(error.record.rollback, "restored");
      return true;
    },
  );
  assert.deepEqual(state.restarts, [{ to: "d0", requireUp: true }, { to: "studio", requireUp: false }], "one switch, one rollback, never recursive");
  assert.ok(!calls.includes("/free"), "nothing was freed");
  assert.ok(state.cold >= 1, "the restart emptied ComfyUI, and residency says so");

  /* The hold: the next BF16 Run is refused by it and restarts nothing. */
  const after = rig();
  await assert.rejects(prepareBf16({ switchMemoryPolicy: viaRig(after) }), /A ComfyUI memory-mode switch failed at .*For 15 minutes/s);
  assert.deepEqual(after.restarts, []);
});

test("work in ComfyUI's queue before the write-ahead: refused, and nothing is executed or journaled", async () => {
  const state = rig({ queueSafe: false });
  await assert.rejects(prepareBf16({ switchMemoryPolicy: viaRig(state) }), (error) => {
    assert.ok(error instanceof residency.ComfyMemoryPolicySwitchRefusal);
    assert.equal(error.record, null);
    assert.match(error.message, /manual or untracked workflow/);
    return true;
  });
  assert.deepEqual(state.restarts, []);
  assert.deepEqual(server.readComfyPolicySwitches(), [], "no write-ahead, so no hold");
});

test("another claimed Run: refused, nothing executed; an unreadable unit probe: refused, nothing executed", async () => {
  const busy = rig({ claimed: ["bf16-run", "other-run"] });
  await assert.rejects(prepareBf16({ switchMemoryPolicy: viaRig(busy) }), /another GPU Run \(other-run\) is claimed or running/);
  assert.deepEqual(busy.restarts, []);
  const noBus = rig({ probeOk: false });
  await assert.rejects(prepareBf16({ switchMemoryPolicy: viaRig(noBus) }), /did not answer a read-only probe \(Failed to connect to bus\)/);
  assert.deepEqual(noBus.restarts, []);
});

test("the switch that works: one exec, verified from ComfyUI's own flags, the unit owned by this switch, journaled", async () => {
  const state = rig();
  const prepared = await prepareBf16({ switchMemoryPolicy: viaRig(state) });
  assert.deepEqual(state.restarts, [{ to: "d0", requireUp: true }]);
  assert.equal(prepared.memoryPolicy.id, "d0");
  assert.equal(prepared.bf16LtxAdmission, "admitted");
  const [entry] = server.readComfyPolicySwitches();
  assert.equal(entry.phase, "verified");
  assert.equal(entry.id, prepared.memoryPolicySwitch.id);
  assert.equal(state.ownership.switchId, entry.id, "the unit names this switch");
  assert.equal(entry.jobId, "bf16-run");
  assert.equal(state.cold, 1, "the restart emptied ComfyUI, so the residency marker says nothing is warm");
});

/* ------------------------------------------ the switch's own guards */

const toD0 = (overrides = {}) => ({ to: "d0", from: "studio", reason: "bf16-ltx", jobId: "bf16-run", ...overrides });

test("a script that refused before touching ComfyUI (exit 2, 4, 5, 6, 7) is never rolled back; exit 3, which restarted it, is rolled back once", async () => {
  for (const exit of [2, 4, 5, 6, 7]) {
    /* Exit 7 is "ComfyUI is down": a rollback there would start it, which the Cockpit never does. */
    const state = rig({ exit, liveOnExit: exit === 7 ? UNREADABLE : null });
    await assert.rejects(server.switchComfyMemoryPolicy(toD0(), state.deps), (error) => {
      assert.ok(error instanceof server.ComfyMemoryPolicySwitchRefusal, error.message);
      assert.equal(error.record.phase, "failed");
      assert.equal(error.record.rollback, "none", `exit ${exit}: nothing to roll back`);
      assert.match(error.message, new RegExp(`exited ${exit}`));
      return true;
    });
    assert.deepEqual(state.restarts, [{ to: "d0", requireUp: true }], `exit ${exit}: one exec, no rollback`);
    assert.equal(state.cold, 0, `exit ${exit}: nothing was restarted, so nothing is marked cold`);
  }
  const restarted = rig({ exit: 3, liveOnExit: UNREADABLE });
  await assert.rejects(server.switchComfyMemoryPolicy(toD0(), restarted.deps), (error) => {
    assert.equal(error.record.rollback, "restored");
    return true;
  });
  assert.deepEqual(restarted.restarts, [{ to: "d0", requireUp: true }, { to: "studio", requireUp: false }], "exit 3 may have restarted ComfyUI: one rollback");
});

test("ComfyUI reads the target but its unit names someone else: refused and rolled back once", async () => {
  for (const [ownershipAfter, named] of [["hand", /its unit says it was set by hand, not this switch/], ["other", /set by cockpit:another-switch, not this switch/]]) {
    const state = rig({ ownershipAfter });
    await assert.rejects(server.switchComfyMemoryPolicy(toD0(), state.deps), (error) => {
      assert.ok(error instanceof server.ComfyMemoryPolicySwitchRefusal, error.message);
      assert.match(error.message, named);
      assert.equal(error.record.phase, "failed");
      assert.equal(error.record.rollback, "restored");
      return true;
    });
    assert.deepEqual(state.restarts, [{ to: "d0", requireUp: true }, { to: "studio", requireUp: false }], `${ownershipAfter}: one switch, one rollback`);
    assert.equal(state.live.id, "studio");
  }
});

test("the caller losing its job during verification is not a failed switch: closed by what ComfyUI reads, no hold, no rollback, the caller's error rethrown", async () => {
  class LostJob extends Error {}
  for (const [settleAfterSleeps, phase, cold] of [[5, "interrupted", 0], [1, "verified", 1]]) {
    cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = ?").run("comfy-memory-policy.switches");
    const state = rig({ settleAfterSleeps });
    const lost = new LostJob("the GPU worker lost its lease");
    /* Live until the exec has run, then gone at the first verify poll. */
    const assertLive = () => {
      if (state.execs > 0) throw lost;
    };
    await assert.rejects(server.switchComfyMemoryPolicy(toD0({ assertLive }), state.deps), (error) => {
      assert.equal(error, lost, "the worker's own error, not a switch refusal");
      return true;
    });
    const [entry] = server.readComfyPolicySwitches();
    assert.equal(entry.phase, phase, `ComfyUI read ${phase === "verified" ? "d0" : "studio"} when the job was lost`);
    assert.match(entry.detail, /the caller lost its job during the switch/);
    assert.equal(policy.comfyPolicySwitchHold(server.readComfyPolicySwitches(), state.clock), null, "a lost job leaves no 15-minute hold");
    assert.deepEqual(state.restarts, [{ to: "d0", requireUp: true }], "and runs no rollback");
    assert.equal(state.cold, cold);
  }
});

test("a policy that moved since it was decided on is refused before anything ran", async () => {
  const state = rig({ live: D1 });
  await assert.rejects(server.switchComfyMemoryPolicy(toD0(), state.deps), (error) => {
    assert.ok(error instanceof server.ComfyMemoryPolicySwitchRefusal);
    assert.equal(error.record, null);
    assert.match(error.message, /moved from studio to d1 since it was read/);
    return true;
  });
  assert.deepEqual(state.restarts, []);
  assert.deepEqual(server.readComfyPolicySwitches(), [], "no write-ahead");
});

test("a return to studio over a d0 set by hand is refused inside the switch itself, whatever the caller decided", async () => {
  const state = rig({ live: D0, ownership: { setBy: "hand", switchId: null, unitPolicy: "d0" } });
  await assert.rejects(
    server.switchComfyMemoryPolicy({ to: "studio", from: "d0", reason: "idle-return", jobId: null }, state.deps),
    (error) => {
      assert.ok(error instanceof server.ComfyMemoryPolicySwitchRefusal);
      assert.equal(error.record, null);
      assert.match(error.message, /the live d0 was set by hand, and the Cockpit never undoes a policy it did not set/);
      assert.doesNotMatch(error.message, /INT8/, "a return to studio serves no BF16 load");
      return true;
    },
  );
  assert.deepEqual(state.restarts, []);
  assert.deepEqual(server.readComfyPolicySwitches(), []);
});

/* ------------------------ an optional return never fails the Run */

/** An INT8 clip under a d0 the Cockpit set, through the real switch on `state`. */
function int8ReturnVia(state) {
  return residency.prepareEngine("ltx", true, () => undefined, {
    modelManifest: int8.LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    memoryPolicySwitch: { jobId: "int8-run" },
    readMemoryPolicy: async () => state.live,
    readUnitOwnership: () => state.ownership,
    readHostMemory: HOST_HEALTHY,
    releasePlanner: plannerSpy([]),
    switchMemoryPolicy: viaRig(state),
  });
}

test("an optional return that cannot be made is a skipped return, and the INT8 Run loads under the policy ComfyUI reads", async () => {
  /* Refused before anything ran: the unit did not answer. */
  const noBus = rig({ live: D0, ownership: COCKPIT_D0, probeOk: false });
  const early = await int8ReturnVia(noBus);
  assert.equal(early.memoryPolicy.id, "d0");
  assert.equal(early.memoryPolicySwitchSkipped.why, "failed");
  assert.match(early.memoryPolicySwitchSkipped.detail, /did not answer a read-only probe/);
  assert.doesNotMatch(early.memoryPolicySwitchSkipped.detail, /INT8/, "an INT8 Run is not told nothing falls back to INT8");
  assert.equal(early.memoryPolicySwitch, undefined, "no switch ran");
  assert.equal(residency.comfyMemoryPolicyEvidence(early).switchSkipped.why, "failed", "and the Run's evidence says so");
  assert.deepEqual(noBus.restarts, []);

  /* Failed after the write-ahead, and the one rollback restored d0. */
  const stuck = rig({ live: D0, ownership: COCKPIT_D0, restart: "unit-only" });
  const restored = await int8ReturnVia(stuck);
  assert.equal(restored.memoryPolicy.id, "d0");
  assert.equal(restored.memoryPolicySwitchSkipped.why, "failed");
  assert.deepEqual({ phase: restored.memoryPolicySwitch.phase, rollback: restored.memoryPolicySwitch.rollback }, { phase: "failed", rollback: "restored" });
  assert.deepEqual(stuck.restarts, [{ to: "studio", requireUp: true }, { to: "d0", requireUp: false }]);
});

test("an optional return still fails the Run when its rollback failed or ComfyUI's policy cannot be read afterwards", async () => {
  const rollbackFailed = rig({ live: D0, ownership: COCKPIT_D0, restart: "unit-only", rollbackFails: true });
  await assert.rejects(int8ReturnVia(rollbackFailed), (error) => {
    assert.ok(error instanceof residency.ComfyMemoryPolicySwitchRefusal);
    assert.equal(error.record.rollback, "failed");
    return true;
  });
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = ?").run("comfy-memory-policy.switches");
  /* The script found ComfyUI down (exit 7): nothing ran, and nothing is known about what would load. */
  const down = rig({ live: D0, ownership: COCKPIT_D0, exit: 7, liveOnExit: UNREADABLE });
  await assert.rejects(int8ReturnVia(down), (error) => {
    assert.ok(error instanceof residency.ComfyMemoryPolicySwitchRefusal);
    assert.equal(error.record.rollback, "none");
    return true;
  });
});

test("a switch the Run needs is never skipped: a BF16 Run whose switch fails before anything ran is refused", async () => {
  const noBus = rig({ probeOk: false });
  await assert.rejects(prepareBf16({ switchMemoryPolicy: viaRig(noBus) }), (error) => {
    assert.ok(error instanceof residency.ComfyMemoryPolicySwitchRefusal);
    assert.match(error.message, /nothing falls back to INT8/);
    return true;
  });
});

/* ------------------------------ the shot clip lane enters d0 like the Lab */

/*
 * THE SHOT CLIP LANE IS SWITCHED INTO d0 LIKE A LAB RUN (2026-09-26), now that
 * it settles a prompt a killed ComfyUI had accepted as lost instead of holding
 * its row, the heavy slot and d0 for good (tests/ltx-reference-settlement-
 * replay.test.mjs), and a render batch halts on such a loss.
 *
 * The lane's own guardian options (`shotClipEngineOptions`, the only thing its
 * call site passes, pinned by the wiring test below) are driven through the
 * real `prepareEngine` and the real switch. One override, `forceUnload`, and it
 * does not touch the decision: after the switch, a BF16 load frees and then
 * waits for headroom, which on the Spark profile reads THIS machine's
 * /proc/meminfo, a number no test controls. Break-tested 2026-09-26: dropping
 * the opt-in from `shotClipEngineOptions` fails this test (the BF16 clip is
 * refused under studio and nothing is restarted, which is what the retired
 * return-only opt-in did).
 */
test("the shot clip lane's own options switch ComfyUI into d0 for a pinned BF16 clip, and return a Cockpit d0 to studio for INT8", async () => {
  const { shotClipEngineOptions } = await import("@/lib/projects/render-stage-server");
  const { LTX_TWO_STAGE_BF16_PACKAGE_ID, LTX_TWO_STAGE_PACKAGE_ID } = await import("@/lib/comfy/ltx-package-selection");
  const bf16Options = shotClipEngineOptions({
    trackingPromptId: "bf16-shot",
    projectId: "p-shot",
    shotId: "s-shot",
    referencePackageId: LTX_TWO_STAGE_BF16_PACKAGE_ID,
    modelManifest: bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
  });
  assert.deepEqual(bf16Options.memoryPolicySwitch, { jobId: "bf16-shot" }, "opted in with the Run's own job id, for the switch into d0 too");
  assert.equal(bf16Options.forceUnload, true, "BF16 still unloads whatever is resident");
  assert.equal(bf16Options.minFreeBytes, 32 * 1024 ** 3);
  assert.deepEqual(bf16Options.render, { workload: "clip", runId: "bf16-shot", projectId: "p-shot", shotId: "s-shot" });
  assert.equal(shotClipEngineOptions({ trackingPromptId: null, projectId: "p", shotId: "s", referencePackageId: LTX_TWO_STAGE_PACKAGE_ID, modelManifest: null }).memoryPolicySwitch, undefined, "no Run, no opt-in");

  const into = rig();
  const planner = [];
  const prepared = await residency.prepareEngine("ltx", true, () => undefined, {
    ...bf16Options,
    forceUnload: false,
    readMemoryPolicy: async () => into.live,
    readUnitOwnership: () => into.ownership,
    readHostMemory: HOST_HEALTHY,
    releasePlanner: plannerSpy(planner),
    switchMemoryPolicy: viaRig(into),
  });
  assert.deepEqual(into.restarts, [{ to: "d0", requireUp: true }], "ComfyUI is restarted into d0 for the shot clip");
  assert.deepEqual(planner, ["releasePlanner"], "after the planner is released");
  assert.equal(prepared.memoryPolicy.id, "d0");
  assert.equal(prepared.bf16LtxAdmission, "admitted");
  assert.deepEqual({ from: prepared.memoryPolicySwitch.from, to: prepared.memoryPolicySwitch.to, phase: prepared.memoryPolicySwitch.phase }, { from: "studio", to: "d0", phase: "verified" });
  assert.equal(server.readComfyPolicySwitches()[0].jobId, "bf16-shot", "the journal names the shot clip's Run");

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = ?").run("comfy-memory-policy.switches");
  const back = rig({ live: D0, ownership: COCKPIT_D0 });
  const returned = await residency.prepareEngine("ltx", true, () => undefined, {
    ...shotClipEngineOptions({
      trackingPromptId: "int8-shot",
      projectId: "p-shot",
      shotId: "s-shot",
      referencePackageId: LTX_TWO_STAGE_PACKAGE_ID,
      modelManifest: int8.LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    }),
    readMemoryPolicy: async () => back.live,
    readUnitOwnership: () => back.ownership,
    readHostMemory: HOST_HEALTHY,
    releasePlanner: plannerSpy([]),
    switchMemoryPolicy: viaRig(back),
  });
  assert.equal(returned.memoryPolicy.id, "studio", "an INT8 shot clip returns the Cockpit's d0");
  assert.deepEqual(back.restarts, [{ to: "studio", requireUp: true }]);
});

test("a switch already in flight is waited for, never run twice; a stale one is closed as interrupted and replaced by exactly one", async () => {
  const state = rig();
  server.beginComfyPolicySwitch({ from: "studio", to: "d0", reason: "bf16-ltx", jobId: "earlier-run", liveId: "studio", nowMs: state.clock - 30_000 });
  /* The other switch lands while this one waits. */
  state.onSleep = (current) => {
    if (current.sleeps === 3) current.live = D0;
  };
  const waited = await server.switchComfyMemoryPolicy({ to: "d0", from: "studio", reason: "bf16-ltx", jobId: "bf16-run" }, state.deps);
  assert.deepEqual(state.restarts, [], "no second restart");
  assert.equal(waited.phase, "noop");
  assert.equal(waited.policy.id, "d0");

  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = ?").run("comfy-memory-policy.switches");
  const stale = rig();
  const old = server.beginComfyPolicySwitch({ from: "studio", to: "d0", reason: "bf16-ltx", jobId: "dead-run", liveId: "studio", nowMs: stale.clock - 6 * 60_000 });
  const done = await server.switchComfyMemoryPolicy({ to: "d0", from: "studio", reason: "bf16-ltx", jobId: "bf16-run" }, stale.deps);
  assert.deepEqual(stale.restarts, [{ to: "d0", requireUp: true }]);
  assert.equal(done.phase, "verified");
  const journal = server.readComfyPolicySwitches();
  assert.equal(journal.find((entry) => entry.id === old.switchId).phase, "interrupted");
  assert.equal(journal.find((entry) => entry.id === done.id).phase, "verified");
});

test("a switch this Run issued before its worker died is found done and recorded as recovered", async () => {
  server.beginComfyPolicySwitch({ from: "studio", to: "d0", reason: "bf16-ltx", jobId: "bf16-run", liveId: "studio", nowMs: Date.now() - 20_000 });
  let switched = 0;
  const prepared = await prepareBf16({
    readMemoryPolicy: async () => D0,
    switchMemoryPolicy: async () => {
      switched += 1;
      return { policy: D0 };
    },
  });
  assert.equal(switched, 0, "ComfyUI already reads d0: nothing to switch");
  assert.equal(prepared.memoryPolicySwitch.recovered, true);
  assert.equal(server.readComfyPolicySwitches()[0].phase, "verified");
});

/* ------------------------------------------------- the two execs */

test("the restart is async: the heartbeats keep ticking while it runs, and it passes the policy, owner and require-up", async () => {
  const script = path.join(scratch, "restart-stand-in.sh");
  writeFileSync(script, "#!/bin/bash\n/bin/sleep 1.5\necho \"POLICY=$ZB_COMFY_VRAM_POLICY SET_BY=$ZB_COMFY_POLICY_SET_BY REQUIRE_UP=$ZB_COMFY_SWITCH_REQUIRE_UP\"\n");
  chmodSync(script, 0o755);
  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
  }, 100);
  const result = await services.runComfyPolicyRestart("d0", "switch-async", { script, profileId: "dgx-spark" });
  clearInterval(timer);
  assert.equal(result.ok, true, result.output);
  assert.ok(ticks >= 10, `the event loop kept running (${ticks} ticks)`);
  assert.match(result.output, /POLICY=d0 SET_BY=cockpit:switch-async REQUIRE_UP=1/);

  const refusing = path.join(scratch, "restart-refuses.sh");
  writeFileSync(refusing, "#!/bin/bash\necho 'ERROR: ComfyUI has work queued' >&2\nexit 4\n");
  chmodSync(refusing, 0o755);
  const refused = await services.runComfyPolicyRestart("studio", "switch-x", { script: refusing, profileId: "dgx-spark", requireUp: false });
  assert.deepEqual({ ok: refused.ok, exitCode: refused.exitCode }, { ok: false, exitCode: 4 });
  assert.match(refused.output, /work queued/);

  const marker = path.join(scratch, "ran-on-5090");
  const spy = path.join(scratch, "restart-spy.sh");
  writeFileSync(spy, `#!/bin/bash\ntouch ${JSON.stringify(marker)}\n`);
  chmodSync(spy, 0o755);
  assert.equal((await services.runComfyPolicyRestart("d0", "s", { script: spy, profileId: "rtx5090" })).ok, false);
  assert.equal(existsSync(marker), false, "the 5090 runs nothing");
  assert.equal((await services.runComfyPolicyRestart("d0", "s", { profileId: "dgx-spark" })).ok, false, "a test never runs the real script");
});

test("the unit probe reads LoadState and ActiveState, and a bus error is a failed probe", async () => {
  const good = path.join(scratch, "systemctl-good");
  writeFileSync(good, "#!/bin/bash\nprintf 'LoadState=loaded\\nActiveState=active\\nFragmentPath=/home/u/.config/systemd/user/zb-comfy.service\\n'\n");
  chmodSync(good, 0o755);
  const probe = await services.probeComfyUnit({ profileId: "dgx-spark", systemctl: good });
  assert.equal(probe.ok, true);
  assert.equal(probe.loadState, "loaded");
  assert.equal(probe.activeState, "active");
  const bus = path.join(scratch, "systemctl-bus");
  writeFileSync(bus, "#!/bin/bash\necho 'Failed to connect to bus: No medium found' >&2\nexit 1\n");
  chmodSync(bus, 0o755);
  const failed = await services.probeComfyUnit({ profileId: "dgx-spark", systemctl: bus });
  assert.equal(failed.ok, false);
  assert.match(failed.output, /Failed to connect to bus/);
  assert.equal((await services.probeComfyUnit({ profileId: "rtx5090", systemctl: good })).ok, false, "not on the 5090");
});

/* ------------------------------------------------- the shot lane */

/*
 * THE SHOT CLIP LANE IS ASSERTED AS WIRING, like tests/render-stage-liveness-fence:
 * its `prepareEngine` sits behind `assertWorkflowModelDependenciesCurrent`,
 * which hashes the real multi-gigabyte weights, so no test can reach it. The
 * source is read with block comments stripped: only code counts.
 */
const strip = (src) => src.replace(/^[ \t]*\{?\/\*[\s\S]*?\*\/\}?/gm, (block) => block.replace(/[^\n]/g, " "));

test("the shot lane: each prepareEngine opts in with the job id and hands what it prepared to the worker, which writes it into the Run's result", async () => {
  const { readFileSync } = await import("node:fs");
  const stageCode = strip(readFileSync("lib/projects/render-stage-server.ts", "utf8"));
  const workerCode = strip(readFileSync("lib/projects/render-job-server.ts", "utf8"));
  assert.equal([...stageCode.matchAll(/await prepareEngine\(/g)].length, 2, "the still and the clip call sites");
  /* The call, then the next line of code (a stripped comment leaves blank lines). */
  const stillSite = stageCode.match(/const prepared = await prepareEngine\(keyframeFamily,([\s\S]*?)\n\s*\}\);\n(?:[ \t]*\n)*([^\n]*)\n/);
  assert.ok(stillSite, "the still call site");
  assert.match(stillSite[1], /memoryPolicySwitch: \{ jobId: trackingPromptId \}/, "the still opts in with the Run's own job id");
  assert.match(stillSite[2], /^\s*input\.onEnginePrepared\?\.\(prepared\);$/, "and hands what it prepared to the worker before anything is submitted");
  /*
   * The clip passes exactly `shotClipEngineOptions`, which the test above drives
   * through the real guardian: since 2026-09-26 it opts in for the switch into
   * d0 as well as the return.
   */
  const clipSite = stageCode.match(/const prepared = await prepareEngine\(\s*"ltx",\s*false,\s*input\.assertLive,\s*shotClipEngineOptions\(\{ trackingPromptId, projectId, shotId, referencePackageId, modelManifest \}\),?\s*\);\n(?:[ \t]*\n)*([^\n]*)\n/);
  assert.ok(clipSite, "the clip call site hands the guardian exactly the lane's own options");
  assert.match(clipSite[1], /^\s*input\.onEnginePrepared\?\.\(prepared\);$/, "and hands what it prepared to the worker before anything is submitted");
  assert.doesNotMatch(stageCode, /returnOnly/, "no shot lane opts in for the return only");
  const call = workerCode.slice(workerCode.indexOf("const result = await queueRenderStage({"));
  assert.match(call.slice(0, call.indexOf("actualPromptId = result.promptId")), /onEnginePrepared: \(prepared\) => \{\s*recordShotEngineEvidence\(job\.id, prepared, strictFence\);/);

  const handed = [{ coldStart: true, memoryPolicy: D0, bf16LtxAdmission: "admitted", memoryPolicySwitch: { id: "s-shot", phase: "verified", from: "studio", to: "d0", reason: "bf16-ltx", seconds: 40, issuedAt: "x", verifiedAt: "y" } }];

  /* The worker's side, behaviourally: written into the claimed Run's result, fenced. */
  const workerName = "comfy-switch-shot-worker";
  const generation = jobs.bootWorkerGeneration(workerName);
  const owner = "comfy-switch-owner";
  const id = `shot-evidence-${Date.now()}`;
  const nowIso = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, lease_owner, lease_expires_at, worker_generation, created_at, updated_at)
     VALUES (?, 'render-stage', 'gpu', 'running', 'p-comfy-switch', ?, 'clip', '{}', '{}', ?, ?, ?, ?, ?)`,
  ).run(id, `${id}-shot`, owner, new Date(Date.now() + 60_000).toISOString(), generation, nowIso, nowIso);
  assert.equal(renderJobs.recordShotEngineEvidence(id, handed[0], { workerName, owner, generation }), true);
  const evidence = jobs.getJob(id).result.comfyMemoryPolicy;
  assert.equal(evidence.id, "d0");
  assert.equal(evidence.bf16LtxAdmission, "admitted");
  assert.equal(evidence.switch.id, "s-shot");
  assert.equal(renderJobs.recordShotEngineEvidence(id, handed[0], { workerName, owner: "someone-else", generation }), false, "a worker that lost the job writes nothing");
});

test("the shot lane: a memory-policy refusal writes the policy and the failed switch into the Run's result before the worker fails it", async () => {
  const { readFileSync } = await import("node:fs");
  const workerCode = strip(readFileSync("lib/projects/render-job-server.ts", "utf8"));
  assert.match(
    workerCode,
    /const message = renderStageErrorMessage\(error\);\s*if \(detached\(\)\) \{\s*return;\s*\}\s*recordShotMemoryPolicyRefusal\(job\.id, error, strictFence\);/,
    "the worker's catch records the refusal first, before any branch can fail or hold the Run",
  );

  const workerName = "comfy-switch-refusal-worker";
  const generation = jobs.bootWorkerGeneration(workerName);
  const owner = "comfy-switch-refusal-owner";
  const insert = (id) => {
    const nowIso = new Date().toISOString();
    cockpitDb().prepare(
      `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, lease_owner, lease_expires_at, worker_generation, created_at, updated_at)
       VALUES (?, 'render-stage', 'gpu', 'running', 'p-comfy-refusal', ?, 'clip', '{}', '{}', ?, ?, ?, ?, ?)`,
    ).run(id, `${id}-shot`, owner, new Date(Date.now() + 60_000).toISOString(), generation, nowIso, nowIso);
    return id;
  };
  const fence = { workerName, owner, generation };
  const failedRecord = {
    id: "s-failed", from: "studio", to: "d0", reason: "bf16-ltx", jobId: "x", phase: "failed",
    issuedAt: "2026-09-26T20:00:00.000Z", closedAt: "2026-09-26T20:01:10.000Z", seconds: 70,
    detail: "flags still read studio", rollback: "restored",
  };

  const switched = insert(`shot-refusal-${Date.now()}`);
  const refusal = new residency.ComfyMemoryPolicySwitchRefusal("ComfyUI could not be switched to d0 for this Run", STUDIO, failedRecord);
  assert.equal(renderJobs.recordShotMemoryPolicyRefusal(switched, refusal, fence), true);
  const evidence = jobs.getJob(switched).result.comfyMemoryPolicy;
  assert.equal(evidence.id, "studio", "the policy the refusal rested on");
  assert.deepEqual(
    { id: evidence.switch.id, phase: evidence.switch.phase, rollback: evidence.switch.rollback, detail: evidence.switch.detail },
    { id: "s-failed", phase: "failed", rollback: "restored", detail: "flags still read studio" },
  );

  const plain = insert(`shot-refusal-plain-${Date.now()}`);
  assert.equal(renderJobs.recordShotMemoryPolicyRefusal(plain, new residency.Bf16MemoryPolicyRefusal("refused", STUDIO), fence), true);
  assert.equal(jobs.getJob(plain).result.comfyMemoryPolicy.id, "studio");
  assert.equal(jobs.getJob(plain).result.comfyMemoryPolicy.switch, undefined, "no switch ran");

  const other = insert(`shot-refusal-other-${Date.now()}`);
  assert.equal(renderJobs.recordShotMemoryPolicyRefusal(other, new Error("VRAM wait ran out"), fence), false, "any other error writes nothing");
  assert.equal(jobs.getJob(other).result.comfyMemoryPolicy, undefined);
  assert.equal(renderJobs.recordShotMemoryPolicyRefusal(switched, refusal, { ...fence, owner: "someone-else" }), false, "a worker that lost the job writes nothing");
});

/* ------------------------------------ the R&D Lab's dev (guided) row */

/*
 * THE DEV TRANSFORMER WITH THE DISTILLED LORA (2026-09-26). Its memory under
 * --gpu-only has never been measured, so the requirement table's second row
 * sends it to d0 exactly as the BF16 row does, in its own words. Break-tested
 * 2026-09-26, each mutation against the test named:
 *   - reverting the backstop in prepareEngine to `loadsBf16Ltx` fails "a dev
 *     Run whose switch leaves ComfyUI under studio";
 *   - reverting today's pre-planner refusal to `loadsBf16Ltx` fails "on the
 *     5090" (the backstop still refuses, but after the planner was released);
 *   - dropping "dev-ltx" from the journal's REASONS fails "a failed dev
 *     switch holds" (the entry is parsed away and the hold goes blind).
 */
const labPackages = await import("@/lib/comfy/ltx25-lab-packages");

function prepareDev(overrides = {}) {
  return residency.prepareEngine("ltx", true, () => undefined, {
    modelManifest: labPackages.LTX25_LAB_DEV_MODEL_MANIFEST,
    memoryPolicySwitch: { jobId: "dev-run" },
    readMemoryPolicy: async () => {
      calls.push("policy");
      return STUDIO;
    },
    readUnitOwnership: () => HAND,
    readHostMemory: HOST_HEALTHY,
    releasePlanner: plannerSpy(),
    ...overrides,
  });
}

test("a dev (guided) Run on the Spark under studio, opted in, is switched to d0 before it loads, and its evidence says the admission is unmeasured", async () => {
  const requests = [];
  const prepared = await prepareDev({
    switchMemoryPolicy: async (request) => {
      calls.push("switch");
      requests.push(request);
      return { id: "s-dev", phase: "verified", from: "studio", to: "d0", reason: "dev-ltx", seconds: 44, issuedAt: "2026-09-26T21:00:00.000Z", verifiedAt: "2026-09-26T21:00:44.000Z", policy: D0 };
    },
  });
  assert.deepEqual(calls, ["queue", "policy", "releasePlanner", "switch", "queue"], "the switch runs before anything is freed or loaded");
  assert.deepEqual({ to: requests[0].to, from: requests[0].from, reason: requests[0].reason, jobId: requests[0].jobId }, { to: "d0", from: "studio", reason: "dev-ltx", jobId: "dev-run" });
  assert.equal(prepared.memoryPolicy.id, "d0");
  assert.equal(prepared.bf16LtxAdmission, undefined, "the BF16 admission is the BF16 row's alone");
  assert.deepEqual(prepared.memoryPolicyRequirement, { id: "dev-ltx-with-distilled-lora", admission: "admitted-unmeasured" });
  const evidence = residency.comfyMemoryPolicyEvidence(prepared);
  assert.deepEqual(evidence.requirement, { id: "dev-ltx-with-distilled-lora", admission: "admitted-unmeasured" });
  assert.equal(evidence.switch.reason, "dev-ltx");
});

test("a dev (guided) Run that did not opt in hears the dev sentence, never the BF16 one, and nothing is switched", async () => {
  let switched = 0;
  const planner = [];
  await assert.rejects(
    prepareDev({
      memoryPolicySwitch: undefined,
      releasePlanner: plannerSpy(planner),
      switchMemoryPolicy: async () => {
        switched += 1;
        return { policy: D0 };
      },
    }),
    (error) => {
      assert.ok(error instanceof residency.Bf16MemoryPolicyRefusal, "the one memory-policy refusal class");
      assert.equal(error.message, policy.devLtxMemoryPolicyRefusal(STUDIO));
      assert.match(error.message, /LTX 2\.5 dev \(guided\) with the distilled LoRA has not been measured under --gpu-only/);
      assert.match(error.message, /nothing falls back to the distilled lane/);
      assert.doesNotMatch(error.message, /BF16/);
      return true;
    },
  );
  assert.equal(switched, 0);
  assert.deepEqual(planner, [], "refused before the planner is touched");
});

test("a dev Run whose switch leaves ComfyUI under studio is refused by the backstop, and nothing is freed", async () => {
  await assert.rejects(
    prepareDev({
      forceUnload: true,
      /* A switch that reports itself done while ComfyUI still reads --gpu-only: only the backstop stands between this and the load. */
      switchMemoryPolicy: async () => ({ id: "s-liar", phase: "verified", from: "studio", to: "d0", reason: "dev-ltx", seconds: 1, issuedAt: "2026-09-26T21:00:00.000Z", verifiedAt: "2026-09-26T21:00:01.000Z", policy: STUDIO }),
    }),
    (error) => {
      assert.ok(error instanceof residency.Bf16MemoryPolicyRefusal, error.message);
      assert.equal(error.message, policy.devLtxMemoryPolicyRefusal(STUDIO));
      return true;
    },
  );
  assert.ok(!calls.includes("/free"), "nothing was freed");
});

test("on the 5090 a dev manifest under studio is refused before the planner is touched (the host scope never offers it there anyway)", async () => {
  await withProfile("rtx5090", async () => {
    const planner = [];
    await assert.rejects(
      prepareDev({ releasePlanner: plannerSpy(planner), switchMemoryPolicy: async () => assert.fail("the 5090 never switches") }),
      (error) => error instanceof residency.Bf16MemoryPolicyRefusal && /dev \(guided\)/.test(error.message),
    );
    assert.deepEqual(planner, [], "today's refusal comes before the planner, as for BF16");
  });
});

test("a failed dev switch is journaled under dev-ltx, survives the parser, and holds the next dev Run in the dev hold's words", async () => {
  const begun = server.beginComfyPolicySwitch({ from: "studio", to: "d0", reason: "dev-ltx", jobId: "dev-earlier", liveId: "studio", nowMs: Date.now() - 60_000 });
  server.closeComfyPolicySwitch(begun.switchId, { phase: "failed", detail: "flags still read studio", rollback: "restored", nowMs: Date.now() - 30_000 });
  const journal = server.readComfyPolicySwitches();
  assert.deepEqual(journal.map((entry) => [entry.id, entry.reason, entry.phase]), [[begun.switchId, "dev-ltx", "failed"]], "the dev entry parses");
  assert.ok(policy.comfyPolicySwitchHold(journal, Date.now()), "and holds");
  let switched = 0;
  await assert.rejects(
    prepareDev({
      switchMemoryPolicy: async () => {
        switched += 1;
        return { policy: D0 };
      },
    }),
    (error) => {
      assert.match(error.message, /A ComfyUI memory-mode switch failed at .*\(flags still read studio\)/);
      assert.match(error.message, /so this LTX 2\.5 dev \(guided\) Run is refused rather than tried again/);
      assert.match(error.message, /nothing falls back to the distilled lane/);
      return true;
    },
  );
  assert.equal(switched, 0, "the hold restarts nothing");
});

/*
 * THE SYSTEM PAGE'S START AND STOP ARE JOURNALED LIKE EVERY RESTART
 * (2026-11-23). An entry whose reason or target the parser does not know is
 * dropped, and a dropped `failed` entry is a hold nobody sees, so both reasons
 * and the `stopped` target must survive it. Break-tested 2026-11-23 on the
 * Spark: dropping "system-page-start" from REASONS, or "stopped" from TARGETS,
 * fails the first test below; a failure hold applied to the start fails the
 * second.
 */
test("a failed System page start or stop is journaled under its own reason, survives the parser, and holds every automatic restart", async () => {
  for (const [reason, from, to] of [["system-page-start", "unknown", "studio"], ["system-page-stop", "studio", "stopped"]]) {
    cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = ?").run("comfy-memory-policy.switches");
    const begun = server.beginComfyPolicySwitch({ from, to, reason, jobId: null, liveId: from, liveAnswering: from !== "unknown", nowMs: Date.now() - 60_000 });
    server.closeComfyPolicySwitch(begun.switchId, { phase: "failed", detail: `${reason} did not verify`, rollback: "none", nowMs: Date.now() - 30_000 });
    const journal = server.readComfyPolicySwitches();
    assert.deepEqual(journal.map((entry) => [entry.reason, entry.from, entry.to, entry.phase]), [[reason, from, to, "failed"]], `${reason} parses`);
    const hold = policy.comfyPolicySwitchHold(journal, Date.now());
    assert.equal(hold?.switchId, begun.switchId, `${reason} holds`);
    /* The idle return reads the same journal: a Cockpit d0 is not returned under the hold. */
    const decision = policy.comfyMemoryPolicySwitchFor({ profileId: "dgx-spark", required: null, live: D0, ownership: COCKPIT_D0, entries: journal, nowMs: Date.now(), optedIn: true });
    assert.deepEqual(decision.kind, "skip", `${reason}: the return is skipped under the hold`);
  }
});

test("the System page's refusals read the journal as the gate does: a hold refuses a stop and a restart, never a start of a ComfyUI that does not answer", () => {
  const now = Date.now();
  const failed = { id: "s-f", from: "studio", to: "studio", reason: "system-page", jobId: null, phase: "failed", issuedAt: new Date(now - 120_000).toISOString(), closedAt: new Date(now - 60_000).toISOString(), seconds: 60, detail: "x", rollback: "none" };
  const base = { entries: [failed], nowMs: now, unitPolicy: "studio", codingMode: false };
  assert.match(policy.comfyUnitActionRefusal("restart", { ...base, live: STUDIO }), /nothing restarts ComfyUI for 15 minutes after one/);
  assert.match(policy.comfyUnitActionRefusal("stop", { ...base, live: STUDIO }), /nothing stops or restarts ComfyUI for 15 minutes after one/);
  assert.equal(policy.comfyUnitActionRefusal("start", { ...base, live: UNREADABLE }), null, "a render engine that is down is a person's to start");
  assert.match(policy.comfyUnitActionRefusal("start", { ...base, live: UNREADABLE, codingMode: true }), /CODING mode/);
  assert.match(policy.comfyUnitActionRefusal("start", { ...base, live: STUDIO }), /already running under studio/);
  assert.match(policy.comfyUnitActionRefusal("stop", { ...base, entries: [], live: UNREADABLE }), /not answering/);
  /* Restart's words are the ones the node packs' reload and the planner's start always used. */
  assert.equal(policy.comfyUnitActionRefusal("restart", { entries: [], nowMs: now, live: D1 }), "ComfyUI runs under d1, and the Cockpit restarts only a studio or d0 ComfyUI");
  const inFlight = { ...failed, phase: "issued", closedAt: null, from: "studio", to: "d0", reason: "bf16-ltx", issuedAt: new Date(now - 10_000).toISOString() };
  assert.equal(policy.comfyUnitActionRefusal("restart", { entries: [inFlight], nowMs: now, live: STUDIO }), "a ComfyUI memory-mode switch (studio to d0) is in flight");
  assert.equal(policy.comfyUnitActionRefusal("start", { ...base, entries: [{ ...inFlight, to: "stopped", reason: "system-page-stop" }], live: UNREADABLE }), "a ComfyUI stop from the System page is in flight");
  /* A unit bringing ComfyUI up by itself is waited for; one waiting out RestartSec after a crash is not. */
  assert.match(policy.comfyUnitStartingRefusal({ activeState: "active", subState: "running", mainStartedAt: new Date(now - 30_000).toISOString() }, now), /started ComfyUI 30 s ago/);
  assert.equal(policy.comfyUnitStartingRefusal({ activeState: "active", subState: "running", mainStartedAt: new Date(now - 200_000).toISOString() }, now), null);
  assert.equal(policy.comfyUnitStartingRefusal({ activeState: "activating", subState: "auto-restart", mainStartedAt: null }, now), null);
  assert.match(policy.comfyUnitStartingRefusal({ activeState: "activating", subState: "start", mainStartedAt: null }, now), /starting ComfyUI now/);
});

test("the unit probe reads the state words and times the System page explains a stopped ComfyUI by, in one call", async () => {
  const startedUs = process.hrtime.bigint() / 1000n - 42_000_000n;
  const args = path.join(scratch, "systemctl-args");
  const full = path.join(scratch, "systemctl-full");
  writeFileSync(full, `#!/bin/bash\necho "$*" > ${JSON.stringify(args)}\nprintf 'LoadState=loaded\\nActiveState=failed\\nSubState=failed\\nResult=start-limit-hit\\nNRestarts=3\\nMainPID=0\\nExecMainStartTimestampMonotonic=${startedUs}\\nInactiveEnterTimestampMonotonic=0\\nFragmentPath=/home/u/.config/systemd/user/zb-comfy.service\\n'\n`);
  chmodSync(full, 0o755);
  const probe = await services.probeComfyUnit({ profileId: "dgx-spark", systemctl: full });
  assert.equal(probe.ok, true);
  assert.deepEqual([probe.activeState, probe.subState, probe.result, probe.nRestarts, probe.mainPid, probe.inactiveSince], ["failed", "failed", "start-limit-hit", 3, null, null]);
  const age = Date.now() - Date.parse(probe.mainStartedAt);
  assert.ok(age >= 41_000 && age < 50_000, `the monotonic start time is read as wall time (${age} ms ago)`);
  assert.equal(readFileSync(args, "utf8").trim(), `--user show zb-comfy.service -p ${services.COMFY_UNIT_PROBE_PROPERTIES}`, "one read-only show, no other verb");
});
