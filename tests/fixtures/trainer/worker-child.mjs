/**
 * A stand-in for Next's GPU worker, in a process of its own, for
 * tests/training-reattach.test.mjs: it claims the queued training Run through
 * the real claim and runs the real training runner (the guardian injected, as
 * in tests/training-job.test.mjs) until the test kills it mid-training, the way
 * a deploy or a crash kills Next. Its lease is short so a successor can claim
 * the Run seconds later.
 */
const jobs = await import("@/lib/projects/gpu-job-store");
const training = await import("@/lib/training/training-job-server");

const LEASE_MS = 1_500;
const generation = jobs.bootWorkerGeneration("gpu");
const job = jobs.claimNextGpuJob({ workerName: "gpu", owner: "worker-child", generation, leaseMs: LEASE_MS });
if (!job) {
  console.log("NOCLAIM");
  process.exit(3);
}
console.log(`CLAIMED ${job.id}`);
await training.runTrainingJob(job, { workerName: "gpu", owner: "worker-child", generation, leaseMs: LEASE_MS }, {
  heartbeatMs: 200,
  pollMs: 100,
  slotWaitMs: 50,
  prepare: async (input) => ({
    requirementId: "external-trainer",
    planner: { action: "released", waitedMs: 0 },
    comfyRestart: { id: "restart-child", phase: "verified", policy: { id: "studio", argv: "--gpu-only", source: "system-stats", detail: null, observedAt: new Date().toISOString() }, setBy: "hand", seconds: 1, issuedAt: new Date().toISOString(), verifiedAt: new Date().toISOString() },
    host: { availableGiB: 100, neededGiB: 81, frames: input.frames, waitedMs: 0 },
  }),
  readComfyAfter: async () => ({ policy: "studio" }),
});
console.log("CHILD DONE");
