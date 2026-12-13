// A Forensics job the native service refuses must not block Film or other GPU work (TUM stop, 2026-12-11: a refused
// incremental run held the heavy-work lease for 8 minutes and /api/queue showed it running). This runs a definite
// refusal through the real worker settlement with the real heavy-work reservation, then checks what a Film render or
// the next queued job would see: the queue snapshot, the heavy-work slot and the ledger's own claim path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
process.env.COMFY_URL = "http://127.0.0.1:9"; // nothing listens: the queue snapshot reads only the ledger
const store = await import("@/lib/forensics/store");
const jobs = await import("@/lib/projects/gpu-job-store");
const worker = await import("@/lib/forensics/execution-server");
const { ForensicServiceRefusal } = await import("@/lib/forensics/service-client");
const { reserveHeavyGpuForWorker } = await import("@/lib/projects/gpu-busy");
const { renderQueueSnapshot } = await import("@/lib/projects/queue-admin");
const { FORENSIC_ANALYZER_CAPABILITIES, forensicAnalyzerResources, forensicAnalyzerVersion } = await import("@/lib/forensics/analyzer-registry");
const { forensicHash } = await import("@/lib/forensics/canonical");

const revision = { id: "c2pa", version: forensicAnalyzerVersion("c2pa"), implementationSha256: "a".repeat(64), environmentSha256: "b".repeat(64) };
const registry = async () => ({ service: { available: true, reason: null }, analyzers: [{ id: "c2pa", available: true, reason: null, revision, resources: forensicAnalyzerResources("c2pa"), capabilities: FORENSIC_ANALYZER_CAPABILITIES }] });
const application = { buildSha: forensicHash({ commit: "c".repeat(40) }), buildIdentity: { commit: "c".repeat(40) }, hostQualification: { profileId: "dgx-spark" } };
const prepared = { requirementId: "bounded-forensic-cpu-v1", planner: { action: "already-down", waitedMs: 0 }, host: { availableBytes: 20 * 1024 ** 3, requiredBytes: 10 * 1024 ** 3, reservedBytes: 8 * 1024 ** 3 }, scratch: { availableBytes: 4 * 1024 ** 3, requiredBytes: 1280 * 1024 ** 2, reservedBytes: 1024 ** 3 } };
async function admitted() {
  const c = store.createForensicCase({ title: "Refusal frees the GPU" });
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: "opaque.jpg", declaredMime: "application/octet-stream", sourceMethod: "upload", ...application }, (async function* () { yield Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(randomUUID())]); })());
  return worker.admitForensicExperiment({ caseId: c.id, evidenceId: evidence.id, analyzerId: "c2pa", parameters: {}, idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake: () => {} });
}
const context = () => { const workerName = "gpu-job-worker-refusal-test"; return { workerName, owner: randomUUID(), generation: jobs.bootWorkerGeneration(workerName), leaseMs: 60_000, heartbeatMs: 5000 }; };

test("a refused Forensics job settles, frees the heavy-work slot, leaves the queue and lets the next GPU claim proceed", async () => {
  const refused = await admitted(); const ctx = context();
  const job = jobs.claimNextGpuJob(ctx); assert.equal(job.id, refused.attempt.jobId);
  const calls = [];
  // The real heavy-work reservation (reserveHeavyGpuForWorker) is used: only the service transport is stubbed.
  await worker.runForensicAnalysisJob(job, ctx, { registry, prepare: async () => prepared, pollMs: 1, sleep: async () => {},
    service: async request => {
      calls.push(request.action);
      if (request.action === "execute") throw new ForensicServiceRefusal("invalid-request", "Input count exceeds the registered stage bound");
      return { attemptId: refused.attempt.id, leaseToken: request.leaseToken, specSha256: null, status: "unknown", manifest: null };
    } });
  assert.deepEqual(calls, ["execute", "status"]);
  assert.equal(jobs.getJob(job.id).status, "failed"); assert.equal(store.getAttempt(refused.attempt.id).status, "failed");
  // /api/queue's snapshot lists no running row for it.
  const snapshot = await renderQueueSnapshot();
  assert.equal(snapshot.items.some(item => item.jobId === job.id), false, "the refused job is not in the queue");
  assert.equal(snapshot.items.some(item => item.status === "running"), false, "nothing is shown running");
  // A Film render's worker can take the heavy-work slot at once.
  const film = reserveHeavyGpuForWorker(randomUUID(), "Film shot render (test)");
  assert.equal(film.admitted, true, film.reason); film.lease.release();
  // The next queued GPU job is claimed through the existing claim path and gets the slot.
  const next = await admitted(); const nextCtx = context();
  const claimed = jobs.claimNextGpuJob(nextCtx); assert.equal(claimed?.id, next.attempt.jobId);
  const slot = reserveHeavyGpuForWorker(claimed.id, "Forensics c2pa", Date.now(), `worker:${claimed.id}:${nextCtx.owner}:${nextCtx.generation}`, nextCtx);
  assert.equal(slot.admitted, true, slot.reason); slot.lease.release();
});
