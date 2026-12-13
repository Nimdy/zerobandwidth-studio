/**
 * THE GUARDIAN'S `external-trainer` ROW (issue #181, 2026-09-28): what a LoRA
 * trainer needs before it starts, applied by `prepareExternalTrainer`
 * (lib/projects/model-residency.ts) and written down in
 * `EXTERNAL_TRAINER_REQUIREMENT` (lib/lab/comfy-runtime-policy.ts), whose
 * evidence is G0.
 *
 * Driven with the real row, the real switch journal (for the hold and the
 * in-flight checks) and the real `restartComfyInPlace`, with ComfyUI's flags,
 * its unit, the planner, the restart exec and the pool faked. What is held:
 *   1. the row is G0's numbers: the pool must hold the measured drop for the
 *      bucket plus the 8 GiB watchdog floor and a 4 GiB margin; an unmeasured
 *      bucket has no number;
 *   2. in order: the planner released (as `training`), ComfyUI restarted IN
 *      PLACE under its own policy with this Run's id on the journal entry and
 *      excluded from the claimed-Run check, then the pool read;
 *   3. every refusal stops where it is, in plain words, and nothing after it
 *      runs: off the Spark, an unmeasured bucket, a planner that will not go,
 *      a d1 or unknown ComfyUI, a switch in flight, a failure hold, a restart
 *      that fails, and a pool that stays short after the restart;
 *   4. the restart in place counts only OTHER claimed Runs: the training Run
 *      it is made for does not refuse it, any other claimed Run does;
 *   5. `plannerReleaseFor("external-trainer")` always releases the planner.
 *
 * Break-tested 2026-09-28, each mutation by hand, seen red, restored:
 *   - `prepareExternalTrainer` without its planner release: test 2 fails;
 *   - without its host-memory check (step 6): test 3 fails ("short pool");
 *   - `restartComfyInPlace` counting its own Run as a claimed one: test 4 fails;
 *   - the hold check removed: test 3 fails ("failure hold").
 */
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";

process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const residency = await import("@/lib/projects/model-residency");
const policy = await import("@/lib/lab/comfy-runtime-policy");
const server = await import("@/lib/lab/comfy-runtime-policy-server");
const { cockpitDb } = await import("@/lib/server/sqlite");

const STUDIO = policy.comfyMemoryPolicyFromArgv(["main.py", "--gpu-only"]);
const D1 = policy.comfyMemoryPolicyFromArgv(["main.py", "--disable-pinned-memory", "--disable-dynamic-vram", "--reserve-vram", "3"]);
const JOB = "11111111-2222-4333-8444-555555555555";
const RUN = "22222222-2222-4333-8444-555555555555";

beforeEach(() => {
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'comfy-memory-policy.switches'").run();
});

/** The fakes, and the order things happened in. */
function rig({ profile = "dgx-spark", live = STUDIO, plannerRefuses = null, restartFails = null, available = [120], entries = null } = {}) {
  const calls = [];
  let reads = 0;
  const deps = {
    profileId: () => profile,
    releasePlanner: async (render) => {
      calls.push(`planner:${render.workload}:${render.engine}`);
      if (plannerRefuses) throw new Error(plannerRefuses);
      return { action: "released", waitedMs: 0 };
    },
    readPolicy: async () => live,
    readSwitches: () => entries ?? server.readComfyPolicySwitches(),
    restartInPlace: async (request) => {
      calls.push(`restart:${request.policy}:${request.reason}:${request.jobId}`);
      if (restartFails) throw new server.ComfyMemoryPolicySwitchRefusal(restartFails, live, null);
      return { id: "r1", phase: "verified", policy: live, setBy: "hand", seconds: 2, issuedAt: new Date().toISOString(), verifiedAt: new Date().toISOString() };
    },
    readHostMemory: () => {
      calls.push("host");
      const value = available[Math.min(reads, available.length - 1)];
      reads += 1;
      return { availableGb: value, swapUsedGb: 0 };
    },
    sleep: async () => undefined,
    now: (() => { let t = Date.now(); return () => (t += 1_000); })(),
    hostWaitMs: 10_000,
  };
  return { calls, deps, prepare: (frames = 121) => residency.prepareExternalTrainer({ jobId: JOB, runId: RUN, frames }, deps) };
}

test("1. the row is G0's numbers: drop + 8 GiB watchdog floor + 4 GiB margin per bucket; an unmeasured bucket has none", () => {
  assert.deepEqual({ ...policy.EXTERNAL_TRAINER_REQUIREMENT.measuredPoolDropGiB }, { 1: 66.64, 49: 68.86, 121: 73.92 });
  assert.equal(policy.externalTrainerMinAvailableGiB(1), 79);
  assert.equal(policy.externalTrainerMinAvailableGiB(49), 81);
  assert.equal(policy.externalTrainerMinAvailableGiB(121), 86);
  assert.equal(policy.externalTrainerMinAvailableGiB(97), null);
  assert.match(policy.EXTERNAL_TRAINER_REQUIREMENT.evidence, /G0, 2026-09-28/);
  assert.match(policy.EXTERNAL_TRAINER_REQUIREMENT.evidence, /pool drop 66\.6, 68\.9 and 73\.9 GiB/);
});

test("2. in order: planner released as training, ComfyUI restarted in place under its own policy for this Run, then the pool", async () => {
  const { calls, prepare } = rig({ available: [70, 90] });
  const prepared = await prepare(121);
  assert.deepEqual(calls, ["planner:training:external-trainer", `restart:studio:external-trainer:${JOB}`, "host", "host"]);
  assert.equal(prepared.requirementId, "external-trainer");
  assert.equal(prepared.host.neededGiB, 86);
  assert.equal(prepared.host.availableGiB, 90, "it waited for the pool to come back after the restart");
  assert.equal(prepared.comfyRestart.policy.id, "studio");
});

test("3. every refusal stops where it is, and nothing after it runs", async () => {
  const cases = [
    { name: "off the Spark", options: { profile: "rtx5090" }, stage: "host", pattern: /only on the DGX Spark/, calls: [] },
    { name: "an unmeasured bucket", options: {}, frames: 97, stage: "host", pattern: /No run has measured a trainer at 97 frames/, calls: [] },
    { name: "the planner will not go", options: { plannerRefuses: "The planner brain could not be released" }, stage: "planner", pattern: /could not be released/, calls: ["planner:training:external-trainer"] },
    { name: "a d1 ComfyUI", options: { live: D1 }, stage: "comfy-policy", pattern: /runs under d1/, calls: ["planner:training:external-trainer"] },
    { name: "a switch in flight", options: { entries: [{ id: "s1", from: "studio", to: "d0", reason: "bf16-ltx", jobId: "x", phase: "issued", issuedAt: new Date().toISOString(), closedAt: null, seconds: null, detail: null, rollback: null }] }, stage: "comfy-policy", pattern: /is in flight/, calls: ["planner:training:external-trainer"] },
    { name: "a failure hold", options: { entries: [{ id: "s2", from: "studio", to: "d0", reason: "bf16-ltx", jobId: "x", phase: "failed", issuedAt: new Date().toISOString(), closedAt: new Date().toISOString(), seconds: 1, detail: "boom", rollback: "restored" }] }, stage: "comfy-policy", pattern: /nothing restarts ComfyUI for 15 minutes/, calls: ["planner:training:external-trainer"] },
    { name: "a restart that fails", options: { restartFails: "ComfyUI could not be restarted for training run 22222222" }, stage: "comfy-restart", pattern: /could not be restarted/, calls: ["planner:training:external-trainer", `restart:studio:external-trainer:${JOB}`] },
    { name: "a short pool", options: { available: [40, 50, 60] }, stage: "host-memory", pattern: /The pool has 60\.0 GiB available .* needs 86 GiB/, calls: null },
  ];
  for (const entry of cases) {
    const { calls, prepare } = rig(entry.options);
    await assert.rejects(prepare(entry.frames ?? 121), (error) => {
      assert.ok(error instanceof residency.ExternalTrainerRefusal, `${entry.name}: an ExternalTrainerRefusal`);
      assert.equal(error.stage, entry.stage, entry.name);
      assert.match(error.message, entry.pattern, entry.name);
      return true;
    });
    if (entry.calls) assert.deepEqual(calls, entry.calls, `${entry.name}: nothing after the refusal ran`);
    else assert.equal(calls.filter((call) => call.startsWith("restart")).length, 1, `${entry.name}: the restart ran and the refusal came after it`);
  }
});

test("4. the restart in place counts only OTHER claimed Runs: the training Run it is for does not refuse it", async () => {
  const other = "33333333-2222-4333-8444-555555555555";
  const base = {
    profileId: () => "dgx-spark",
    probeUnit: async () => ({ ok: true, loadState: "loaded", activeState: "active", fragmentPath: null, output: "LoadState=loaded" }),
    readPolicy: async () => STUDIO,
    readOwnership: () => ({ setBy: "hand", switchId: null, unitPolicy: "studio" }),
    assertQueueSafe: async () => undefined,
    runRestart: async () => ({ ok: true, exitCode: 0, output: "READY=3" }),
    markResidencyCold: () => undefined,
    now: () => Date.now(),
    sleep: async () => undefined,
    pollMs: 1,
    verifyMs: 10,
    inFlightTtlMs: policy.SWITCH_INFLIGHT_TTL_MS,
  };
  const own = await server.restartComfyInPlace({ policy: "studio", reason: "external-trainer", purpose: "training run 22222222", jobId: JOB }, { ...base, claimedGpuJobIds: () => [JOB] });
  assert.equal(own.phase, "verified");
  const entry = server.readComfyPolicySwitches().at(-1);
  assert.equal(entry.reason, "external-trainer", "the journal keeps the reason (it is one of its REASONS)");
  assert.equal(entry.jobId, JOB);
  await assert.rejects(
    server.restartComfyInPlace({ policy: "studio", reason: "external-trainer", purpose: "training run 22222222", jobId: JOB }, { ...base, claimedGpuJobIds: () => [JOB, other] }),
    new RegExp(`a GPU Run \\(${other}\\) is claimed or running`),
  );
});

test("5. plannerReleaseFor always releases the planner for an external trainer", () => {
  assert.deepEqual(residency.plannerReleaseFor("external-trainer", { workload: "training", runId: JOB }), { workload: "training", runId: JOB, engine: "external-trainer" });
  assert.equal(residency.plannerReleaseFor("z-image", undefined), null, "a sketch still keeps the planner");
});
