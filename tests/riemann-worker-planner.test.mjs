// Beside tests/planner-restore-after-renders.test.mjs: a planner release labelled "riemann-task" must RECORD a durable
// restore obligation (like training), never take the clearing branch that erases another process's obligation; and
// the v1 Riemann admission (prepareRiemannTask) never releases the planner or touches ComfyUI at all.
import { test } from "node:test";
import assert from "node:assert/strict";

const residency = await import("@/lib/projects/planner-residency");
const obligation = await import("@/lib/projects/planner-restore-obligation");
const { prepareRiemannTask, RiemannResourceRefusal } = await import("@/lib/projects/model-residency");

const ME = { pid: 222, startTicks: "2000", bootId: "boot" };
const OTHER = { pid: 111, startTicks: "1000", bootId: "boot" };

function releaseDeps() {
  let resident = true;
  return {
    configured: () => true, activeLedgerJobs: () => [], activeLabDrivers: () => [], activePlanningPasses: () => [],
    plannerUp: async () => resident, now: () => 1_000_000, me: () => ME, processAlive: () => true,
    plannerResident: async () => resident, stopPlanner: async () => { resident = false; return { ok: true, output: "stopped" }; },
    livePlanningPasses: () => [], sleep: async () => undefined,
  };
}

test("a Riemann release records the restore obligation and never clears one another process wrote", async () => {
  obligation.clearPlannerRestoreObligation();
  obligation.writePlannerRestoreObligation({ version: 1, service: "planner", releasedAt: new Date(1).toISOString(), workload: "clip", owner: { ...OTHER, restores: true, instance: "other" } });
  const outcome = await residency.releasePlannerForRender({ workload: "riemann-task", runId: "r" }, () => undefined, releaseDeps());
  assert.equal(outcome.action, "released");
  const record = obligation.readPlannerRestoreObligation();
  assert.ok(record, "the obligation survives a Riemann release (the clearing branch would have deleted it)");
  assert.equal(record.workload, "Riemann Lab task");
  assert.deepEqual([record.owner.pid, record.owner.startTicks], [ME.pid, ME.startTicks]);
  // With nothing on record, a Riemann release creates one.
  obligation.clearPlannerRestoreObligation();
  await residency.releasePlannerForRender({ workload: "riemann-task", runId: "r" }, () => undefined, releaseDeps());
  assert.ok(obligation.readPlannerRestoreObligation(), "a Riemann release marks a restore");
  obligation.clearPlannerRestoreObligation();
});

test("v1 Riemann admission reads the guardian's figures only: no planner release, no ComfyUI, a concrete deficit on refusal", async () => {
  const limits = { rssBytes: 512 * 1024 ** 2, scratchBytes: 1024 ** 2, threads: 4, timeoutSeconds: 1800 };
  const base = { jobId: "j", scratchRoot: "/tmp", profileId: "baseline-cpu/v1", limits, assertLive: () => undefined };
  const ok = await prepareRiemannTask(base, { profileId: () => "dgx-spark", readHostMemory: () => ({ availableGb: 64 }), scratchAvailableBytes: () => 100 * 1024 ** 3 });
  assert.equal(ok.plannerReleased, false);
  assert.equal(ok.comfyTouched, false);
  assert.equal(ok.requirementId, "bounded-riemann-baseline-cpu-v1-v1");
  assert.equal(ok.host.requiredBytes, limits.rssBytes + 8 * 1024 ** 3);
  await assert.rejects(prepareRiemannTask(base, { profileId: () => "dgx-spark", readHostMemory: () => ({ availableGb: 8 }), scratchAvailableBytes: () => 100 * 1024 ** 3 }),
    (error) => error instanceof RiemannResourceRefusal && error.code === "RESOURCE_UNAVAILABLE" && error.details.deficitBytes === limits.rssBytes);
  await assert.rejects(prepareRiemannTask(base, { profileId: () => "rtx5090" }), (error) => error.code === "HOST_UNQUALIFIED");
  await assert.rejects(prepareRiemannTask({ ...base, limits: { ...limits, rssBytes: 8 * 1024 ** 3 } }, { profileId: () => "dgx-spark", readHostMemory: () => ({ availableGb: 64 }), scratchAvailableBytes: () => 1e12 }),
    /outside the closed profile budget/, "never widened toward the forensic 8 GiB profile");
  await assert.rejects(prepareRiemannTask(base, { profileId: () => "dgx-spark", readHostMemory: () => ({ availableGb: 64 }), scratchAvailableBytes: () => 1024 }),
    (error) => error.code === "RESOURCE_UNAVAILABLE" && error.details.deficitBytes > 0);
});
