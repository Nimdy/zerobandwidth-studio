// TUM stop, 2026-12-11: the native service refused execute ("Input count exceeds the registered stage bound") and kept
// no record of the attempt, yet the worker held it in service-state-unresolved with the heavy-work lease (the queue
// showed it running) until it was cancelled by hand. A definite refusal now settles at once; uncertainty does not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const store = await import('@/lib/forensics/store');
const jobs = await import('@/lib/projects/gpu-job-store');
const worker = await import('@/lib/forensics/execution-server');
const { ForensicServiceRefusal } = await import('@/lib/forensics/service-client');
const { ForensicError } = await import('@/lib/forensics/contracts');
const { FORENSIC_ANALYZER_CAPABILITIES, forensicAnalyzerResources, forensicAnalyzerVersion } = await import('@/lib/forensics/analyzer-registry');
const { forensicHash } = await import('@/lib/forensics/canonical');

// c2pa: a current CPU analyzer with no output-specific contract, so only the worker's lifecycle is under test.
const revision = { id: 'c2pa', version: forensicAnalyzerVersion('c2pa'), implementationSha256: 'a'.repeat(64), environmentSha256: 'b'.repeat(64) };
const registry = async () => ({ service: { available: true, reason: null }, analyzers: [{ id: 'c2pa', available: true, reason: null, revision, resources: forensicAnalyzerResources('c2pa'), capabilities: FORENSIC_ANALYZER_CAPABILITIES }] });
const application = { buildSha: forensicHash({ commit: 'c'.repeat(40) }), buildIdentity: { commit: 'c'.repeat(40) }, hostQualification: { profileId: 'dgx-spark' } };
const prepared = { requirementId: 'bounded-forensic-cpu-v1', planner: { action: 'already-down', waitedMs: 0 }, host: { availableBytes: 20 * 1024 ** 3, requiredBytes: 10 * 1024 ** 3, reservedBytes: 8 * 1024 ** 3 }, scratch: { availableBytes: 4 * 1024 ** 3, requiredBytes: 1280 * 1024 ** 2, reservedBytes: 1024 ** 3 } };

async function admitted() {
  const c = store.createForensicCase({ title: 'Execute refusal' });
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: 'opaque.jpg', declaredMime: 'application/octet-stream', sourceMethod: 'upload', buildSha: application.buildSha, buildIdentity: application.buildIdentity, hostQualification: application.hostQualification }, (async function* () { yield Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('exact opaque original')]); })());
  return worker.admitForensicExperiment({ caseId: c.id, evidenceId: evidence.id, analyzerId: 'c2pa', parameters: {}, idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake: () => {} });
}
function claim() {
  const workerName = 'forensic-refusal-test'; const owner = randomUUID(); const generation = jobs.bootWorkerGeneration(workerName);
  const context = { workerName, owner, generation, leaseMs: 60_000, heartbeatMs: 5000 };
  const job = jobs.claimNextGpuJob(context); assert.ok(job); return { job, context };
}
async function run(executeError, statusReply) {
  const f = await admitted(); const { job, context } = claim(); const calls = []; let releases = 0;
  await worker.runForensicAnalysisJob(job, context, {
    registry, prepare: async () => prepared, pollMs: 1, sleep: async () => {},
    reserve: () => ({ admitted: true, lease: { renew: () => true, release() { releases++; } } }),
    service: async request => { calls.push(request.action); if (request.action === 'execute') throw executeError; return statusReply(f, request); },
  });
  return { f, job, context, calls, releases: () => releases };
}
const unknown = (f, request) => ({ attemptId: f.attempt.id, leaseToken: request.leaseToken, specSha256: null, status: 'unknown', manifest: null });

test('a definite service refusal of execute settles at once, releases the lease and keeps the refusal text', async () => {
  const refused = await run(new ForensicServiceRefusal('invalid-request', 'Input count exceeds the registered stage bound'), unknown);
  assert.deepEqual(refused.calls, ['execute', 'status']);
  // The ledger allows running -> refused only for the GPU memory watchdog, so the attempt settles failed.
  assert.equal(store.getAttempt(refused.f.attempt.id).status, 'failed'); assert.equal(refused.releases(), 1);
  const saved = jobs.getJob(refused.job.id);
  assert.equal(saved.status, 'failed'); assert.equal(saved.result.phase, 'settled'); assert.equal(saved.result.outcome, 'failed');
  assert.equal(saved.lastError, 'The forensic service refused to start this analyzer (invalid-request): Input count exceeds the registered stage bound. Nothing ran; no retry was made.');
  assert.deepEqual(saved.result.serviceRefusal, { code: 'invalid-request', message: 'Input count exceeds the registered stage bound' });
  const receipt = store.getForensicReceipt(refused.f.attempt.id);
  assert.equal(receipt.completion, 'failed'); assert.equal(receipt.execution.outcome, 'failed'); assert.equal(receipt.execution.detail, saved.lastError);
  // A refusal whose text could carry a path keeps only its code.
  const pathless = await run(new ForensicServiceRefusal('analyzer-unavailable', 'Capsule /home/user/capsule.json is missing'), unknown);
  assert.equal(jobs.getJob(pathless.job.id).lastError, 'The forensic service refused to start this analyzer (analyzer-unavailable). Nothing ran; no retry was made.');
  assert.equal(pathless.releases(), 1);
});

test('genuine uncertainty is unchanged: timeouts, lost sockets, service errors and a contradicted refusal keep the owner', async () => {
  const launching = (f, request) => ({ attemptId: f.attempt.id, leaseToken: request.leaseToken, specSha256: f.experiment.specSha256, status: 'launching', manifest: null });
  const cases = [
    [new ForensicError('Forensic service response timed out; its execution state is unknown.', 503, 'forensic-service-timeout'), unknown],
    [new ForensicError('Forensic service connection failed; its execution state is unknown.', 503, 'forensic-service-unavailable'), unknown],
    [new ForensicServiceRefusal('service-error', 'boom'), unknown],
    // The service holds a record despite the refusal: status is followed as before (here it later loses the record).
    [new ForensicServiceRefusal('attempt-conflict', 'Attempt already has different immutable launch facts or cancellation tombstone'), launching],
  ];
  for (const [error, reply] of cases) {
    let polls = 0;
    const held = await run(error, (f, request) => (++polls > 2 ? unknown : reply)(f, request));
    const saved = jobs.getJob(held.job.id);
    assert.equal(saved.status, 'running', error.code); assert.equal(saved.result.phase, 'service-state-unresolved', error.code);
    assert.equal(store.getAttempt(held.f.attempt.id).status, 'running', error.code); assert.equal(held.releases(), 0, error.code);
    assert.equal(held.calls.filter(action => action === 'execute').length, 1, error.code);
    // Recover the held row so the next case can claim: its lease runs out through the worker.s own heartbeat, and the
    // successor observes a cancelled service record.
    assert.ok(jobs.heartbeatJob(held.job.id, held.context.workerName, held.context.owner, held.context.generation, 1));
    await new Promise(resolve => setTimeout(resolve, 5));
    const next = claim(); assert.equal(next.job.id, held.job.id);
    await worker.runForensicAnalysisJob(next.job, next.context, { registry, prepare: async () => prepared, pollMs: 1, sleep: async () => {},
      reserve: () => ({ admitted: true, lease: { renew: () => true, release() {} } }),
      service: async request => ({ attemptId: held.f.attempt.id, leaseToken: request.leaseToken, specSha256: null, status: 'cancelled', manifest: null }) });
    assert.equal(store.getAttempt(held.f.attempt.id).status, 'cancelled', error.code);
  }
});
