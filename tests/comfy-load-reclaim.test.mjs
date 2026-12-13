/**
 * A POOL COMFYUI KEEPS THROUGH /free IS RECLAIMED BY AN EMPTY RESTART, NOT LEFT TO HOLD THE QUEUE (DGX Spark, 2026-12-09).
 *
 * An Animate all of 24 BF16 shots rendered three clips in one ComfyUI under d0, which then held 94 GB idle; the fourth
 * clip's load was refused at 25 GB of its 32 GiB floor, and the claim hold that refusal set could never clear, because
 * the restarts that return the pool (the idle return, the idle reclaim) run only on an empty ledger and 21 shots were
 * queued. Two guards, each held here with fakes for ComfyUI and the restart:
 *
 *   - `prepareEngine`: an LTX load short of its floor after both frees, on the Spark, for a Run that opted in, restarts
 *     ComfyUI in place under the policy it runs, reads the pool again, and loads; it refuses (with the hold marked
 *     reclaimed) only when the pool is still short or the restart was refused.
 *   - `reclaimHeldPool`, called by the GPU worker when the hold blocks its claim: one empty restart per hold, never two.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const text = String(url);
  if (text.startsWith("http://127.0.0.1:9/")) {
    const pathname = new URL(text).pathname;
    if (pathname === "/queue") return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error(`this test answers ComfyUI's /queue only, not ${pathname}`);
  }
  return realFetch(url, init);
};
after(() => {
  globalThis.fetch = realFetch;
  process.env.COCKPIT_HARDWARE_PROFILE = previousProfile;
});

const { resetRuntimePolicyCache, SPARK_LTX_BF16_MIN_FREE_BYTES } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const residency = await import("@/lib/projects/model-residency");
const { comfyMemoryPolicyFromArgv } = await import("@/lib/lab/comfy-runtime-policy");
const bf16 = await import("@/lib/comfy/ltx25-i2v-two-stage-bf16-package");
const { runGpuWorkerIteration } = await import("@/lib/projects/render-job-server");

const GB = 1_073_741_824;
const D0 = comfyMemoryPolicyFromArgv(["main.py", "--disable-cuda-malloc", "--lowvram", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const D1 = comfyMemoryPolicyFromArgv(["main.py", "--disable-cuda-malloc", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const HOST_HEALTHY = () => ({ availableGb: 100, swapUsedGb: 0 });
const OWNED_D0 = { setBy: "cockpit", switchId: "switch-1", unitPolicy: "d0" };

/** ComfyUI as the Spark had it: a pool short until something restarts it. */
function rig({ shortAfterRestart = false, restartRefused = false } = {}) {
  const calls = { frees: 0, restarts: [], waits: [] };
  let restarted = false;
  return {
    calls,
    options: (extra = {}) => ({
      modelManifest: bf16.LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
      forceUnload: true,
      minFreeBytes: SPARK_LTX_BF16_MIN_FREE_BYTES,
      memoryPolicySwitch: { jobId: "clip-run-4" },
      readMemoryPolicy: async () => D0,
      readUnitOwnership: () => OWNED_D0,
      readPolicySwitches: () => [],
      readHostMemory: HOST_HEALTHY,
      releasePlanner: async () => ({ action: "already-down", waitedMs: 0 }),
      freeMemory: async () => { calls.frees += 1; },
      waitForHeadroom: async (minimum, timeout) => {
        calls.waits.push({ minimum, timeout });
        return restarted && !shortAfterRestart ? 100 * GB : 25 * GB;
      },
      restartInPlace: async (request) => {
        calls.restarts.push(request);
        if (restartRefused) throw new residency.ComfyMemoryPolicySwitchRefusal("a switch is in flight.", D0, null);
        restarted = true;
        return { id: "restart-1", phase: "verified", policy: D0, setBy: "cockpit", seconds: 40, issuedAt: "x", verifiedAt: "y" };
      },
      ...extra,
    }),
  };
}

test("a BF16 load short of its floor after both frees restarts ComfyUI empty under d0 and loads, with no hold left", async () => {
  residency.clearVramHold();
  const fake = rig();
  const prepared = await residency.prepareEngine("ltx", false, () => undefined, fake.options());
  assert.equal(prepared.memoryPolicy.id, "d0");
  assert.equal(fake.calls.frees, 2, "both frees ran first");
  assert.equal(fake.calls.restarts.length, 1);
  assert.equal(fake.calls.restarts[0].policy, "d0", "restarted under the policy it already ran");
  assert.equal(fake.calls.restarts[0].reason, "load-reclaim");
  assert.equal(fake.calls.restarts[0].jobId, "clip-run-4", "the Run the restart is for is the one claimed Run it does not count");
  assert.equal(fake.calls.waits.at(-1).minimum, SPARK_LTX_BF16_MIN_FREE_BYTES, "the floor is read again after the restart");
  assert.equal(residency.readVramHold(), null, "a load that fits leaves no hold");
});

test("a pool still short after the restart is refused, and its hold is marked reclaimed so it is not restarted again", async () => {
  residency.clearVramHold();
  const fake = rig({ shortAfterRestart: true });
  await assert.rejects(residency.prepareEngine("ltx", false, () => undefined, fake.options()), /too tight for ltx/);
  assert.equal(fake.calls.restarts.length, 1);
  const hold = residency.readVramHold();
  assert.equal(hold?.reason, "ltx-vram-refuse");
  assert.equal(typeof hold?.reclaimedAt, "string");
  let again = 0;
  assert.equal(await residency.reclaimHeldPool(() => undefined, {
    readPolicy: async () => D0,
    restartInPlace: async () => { again += 1; return {}; },
  }), false);
  assert.equal(again, 0, "a hold the load reclaim already restarted for is waited on, never restarted for twice");
  residency.clearVramHold();
});

test("a refused restart leaves today's refusal, and a load with no opt-in or under d1 is never restarted for", async () => {
  residency.clearVramHold();
  const refused = rig({ restartRefused: true });
  await assert.rejects(residency.prepareEngine("ltx", false, () => undefined, refused.options()), /too tight for ltx/);
  assert.equal(refused.calls.restarts.length, 1);

  residency.clearVramHold();
  const noOptIn = rig();
  await assert.rejects(residency.prepareEngine("ltx", false, () => undefined, noOptIn.options({ memoryPolicySwitch: undefined })), /too tight for ltx/);
  assert.equal(noOptIn.calls.restarts.length, 0, "only a Run holding the slot may restart ComfyUI");

  residency.clearVramHold();
  const underD1 = rig();
  await assert.rejects(residency.prepareEngine("ltx", false, () => undefined, underD1.options({ readMemoryPolicy: async () => D1, readUnitOwnership: () => ({ ...OWNED_D0, unitPolicy: "d1" }) })), /too tight for ltx/);
  assert.equal(underD1.calls.restarts.length, 0, "a d1 ComfyUI is a person's to restart");
  residency.clearVramHold();
});

test("the claim hold is reclaimed once: one empty restart, then the worker waits on what the pool reads", async () => {
  residency.clearVramHold();
  const restarts = [];
  const deps = { readPolicy: async () => D0, restartInPlace: async (request) => { restarts.push(request); return {}; } };
  assert.equal(await residency.reclaimHeldPool(() => undefined, deps), false, "no hold, nothing to do");

  residency.markVramHold("ltx-vram-refuse", 32 * GB);
  assert.equal(await residency.reclaimHeldPool(() => undefined, deps), true);
  assert.equal(restarts.length, 1);
  assert.equal(restarts[0].policy, "d0");
  assert.equal(restarts[0].reason, "load-reclaim");
  assert.equal(await residency.reclaimHeldPool(() => undefined, deps), false);
  assert.equal(restarts.length, 1, "never twice for one hold");
  assert.notEqual(residency.readVramHold(), null, "the restart does not clear the hold: the next read of the pool does");

  residency.markVramHold("ltx-vram-refuse", 32 * GB);
  assert.equal(await residency.reclaimHeldPool(() => undefined, { ...deps, profileId: () => "rtx-5090" }), false);
  assert.equal(await residency.reclaimHeldPool(() => undefined, { ...deps, readPolicy: async () => D1 }), false);
  assert.equal(restarts.length, 1, "the 5090 and a d1 ComfyUI are never restarted");

  const refusing = { ...deps, restartInPlace: async () => { throw new residency.ComfyMemoryPolicySwitchRefusal("a Run is claimed.", D0, null); } };
  assert.equal(await residency.reclaimHeldPool(() => undefined, refusing), false);
  assert.equal(typeof residency.readVramHold()?.reclaimedAt, "string", "a refused restart is not tried again for that hold");
  residency.clearVramHold();
});

test("the GPU worker reclaims a hold that blocks its claim before it waits", async () => {
  const calls = [];
  const base = {
    reconcile: async () => undefined,
    vramClaimable: async () => false,
    claim: () => assert.fail("a held claim never claims"),
    listActive: () => [],
    run: async () => assert.fail("nothing to run"),
    wait: async (ms) => { calls.push(`wait:${ms}`); },
    deadLetter: (site, error) => assert.fail(`${site}: ${error}`),
    sealFlights: async () => undefined,
  };
  assert.equal(await runGpuWorkerIteration(5, { ...base, reclaimHeldPool: async (generation) => { calls.push(`reclaim:${generation}`); return true; } }), "waiting");
  assert.deepEqual(calls, ["reclaim:5"], "a restart spent its time: read the pool again at once");
  calls.length = 0;
  assert.equal(await runGpuWorkerIteration(5, { ...base, reclaimHeldPool: async () => { calls.push("reclaim"); return false; } }), "waiting");
  assert.deepEqual(calls, ["reclaim", "wait:2000"]);
});
