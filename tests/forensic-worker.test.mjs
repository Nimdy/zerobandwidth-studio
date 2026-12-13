import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const store = await import('@/lib/forensics/store');
const storage = await import('@/lib/forensics/storage');
const jobs = await import('@/lib/projects/gpu-job-store');
const worker = await import('@/lib/forensics/execution-server');
const { ForensicResourceRefusal } = await import('@/lib/projects/model-residency');
const { FORENSIC_ANALYZER_CAPABILITIES, forensicAnalyzerResources, forensicAnalyzerVersion } = await import('@/lib/forensics/analyzer-registry');
const { cockpitDb } = await import('@/lib/server/sqlite');
const { forensicHash } = await import('@/lib/forensics/canonical');
// c2pa is a current revision-1 analyzer with no output-specific adoption contract, so the worker
// (the source starts with a JPEG start-of-image marker because C2PA admission refuses formats its reader cannot open)
// lifecycle, not an instrument, is under test. Container revision 1 can no longer execute.
const revision = { id: 'c2pa', version: forensicAnalyzerVersion('c2pa'), implementationSha256: 'a'.repeat(64), environmentSha256: 'b'.repeat(64) };
const registry = async () => ({ service: { available: true, reason: null }, analyzers: [{ id: 'c2pa', available: true, reason: null, revision, resources: forensicAnalyzerResources('c2pa'), capabilities: FORENSIC_ANALYZER_CAPABILITIES }] });
const application = { buildSha: forensicHash({ commit: 'c'.repeat(40) }), buildIdentity: { commit: 'c'.repeat(40) }, hostQualification: { profileId: 'dgx-spark' } };
let wakeCount = 0;
const protocolRefusals = [];
async function admitted(key = randomUUID()) {
  const c = store.createForensicCase({ title: 'Worker control' });
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: 'opaque.bad', declaredMime: 'application/octet-stream', sourceMethod: 'upload', buildSha: application.buildSha, buildIdentity: application.buildIdentity, hostQualification: application.hostQualification }, (async function* () { yield Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('exact opaque original')]); })());
  const request = { caseId: c.id, evidenceId: evidence.id, analyzerId: 'c2pa', parameters: {}, idempotencyKey: key };
  const result = await worker.admitForensicExperiment(request, { registry, identity: async () => application, wake: () => { wakeCount++; } });
  return { ...result, request, evidence };
}
function claim(extra = {}) {
  const workerName = 'forensic-worker-test'; const owner = randomUUID(); const generation = jobs.bootWorkerGeneration(workerName);
  const context = { workerName, owner, generation, leaseMs: 60_000, heartbeatMs: 5000 };
  const job = jobs.claimNextGpuJob({ ...context, ...extra }); assert.ok(job); return { job, context };
}
async function fixtureService(spec, attemptId, { badHash = false, lostAck = false, cancel = false } = {}) {
  const scratch = await storage.createAttemptScratch(attemptId); const bytes = Buffer.from('{"format":"opaque fixture"}');
  await writeFile(path.join(scratch.outputs, 'report.json'), bytes, { flag: 'wx' });
  const manifest = { schema: 'forensics-result/v1', attemptId, specSha256: spec.specSha256, analyzer: spec.analyzer,
    inputs: spec.inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal })),
    outputs: [{ basename: 'report.json', role: 'analysis-report', sha256: badHash ? 'f'.repeat(64) : createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }],
    findings: [{ id: 'c2pa', kind: 'observation', name: 'Opaque fixture', value: 'fixture only', unit: null, method: 'faithful service stub', scope: {}, supportingEvidence: [spec.inputs[0].evidenceId], contradictingEvidence: [], limitations: ['No real decoder executed in this worker test.'] }],
    limitations: ['Service transport is stubbed; store, ledger and artifact validation are real.'], execution: { fixture: true }, completion: 'complete' };
  const calls = []; let token = null; let cancelled = false;
  return { calls, manifest, async service(request) {
    calls.push(request.action); token ??= request.leaseToken;
    assert.equal(request.attemptId, attemptId); assert.equal(request.leaseToken, token); if (request.action === 'execute') assert.equal(request.specSha256, spec.specSha256);
    const parsed = spawnSync('python3', ['-I', '-B', '-c', 'import sys,json;sys.path.insert(0,sys.argv[1]);from protocol import request;print(json.dumps(request(json.load(sys.stdin))))', path.resolve('forensics-server')], { input: JSON.stringify(request), encoding: 'utf8', timeout: 5000 });
    try { assert.equal(parsed.status, 0, parsed.stderr); assert.deepEqual(JSON.parse(parsed.stdout), request); }
    catch (error) { protocolRefusals.push(request.action); throw error; }
    if (request.action === 'execute' && lostAck) throw new Error('lost acknowledgement');
    if (request.action === 'cancel') cancelled = true;
    return { attemptId, leaseToken: token, specSha256: spec.specSha256, status: cancelled ? 'cancelled' : request.action === 'execute' || cancel ? 'running' : 'succeeded', manifest: cancelled || request.action === 'execute' || cancel ? null : manifest };
  } };
}
const prepared = { requirementId: 'bounded-forensic-cpu-v1', planner: { action: 'already-down', waitedMs: 0 }, host: { availableBytes: 20 * 1024 ** 3, requiredBytes: 10 * 1024 ** 3, reservedBytes: 8 * 1024 ** 3 }, scratch: { availableBytes: 4 * 1024 ** 3, requiredBytes: 1280 * 1024 ** 2, reservedBytes: 1024 ** 3 } };
const overrides = service => ({ registry, service, prepare: async () => prepared, pollMs: 1, sleep: async () => {} });

test('explicit forensic admission is atomic and idempotent; successful worker seals exact inputs and output bytes', async () => {
  const before = wakeCount; const f = await admitted(); assert.equal(wakeCount, before + 1);
  const replay = await worker.admitForensicExperiment(f.request, { registry: async () => { throw new Error('replay does not re-resolve pins'); }, wake: () => { throw new Error('no repeated wake'); } });
  assert.equal(replay.replayed, true); assert.equal(replay.attempt.id, f.attempt.id);
  await assert.rejects(worker.admitForensicExperiment({ ...f.request, analyzerId: 'container', parameters: { maxPackets: 256 } }), /different forensic request/);
  const { job, context } = claim(); assert.equal(job.id, f.attempt.jobId);
  const service = await fixtureService(f.experiment, f.attempt.id);
  await worker.runForensicAnalysisJob(job, context, overrides(service.service));
  assert.deepEqual(service.calls, ['execute', 'status']);
  assert.equal(jobs.getJob(job.id).status, 'succeeded'); assert.equal(store.getAttempt(f.attempt.id).status, 'succeeded');
  const receipt = store.getForensicReceipt(f.attempt.id); assert.ok(receipt); assert.equal(receipt.specSha256, f.experiment.specSha256);
  assert.deepEqual(receipt.inputs, [f.evidence.original]); assert.equal(receipt.outputs[0].sha256, service.manifest.outputs[0].sha256);
  assert.deepEqual(await storage.readArtifactBytes(receipt.outputs[0]), Buffer.from('{"format":"opaque fixture"}'));
});
test('guardian refusal is sticky for the same admission and never reaches service execute', async () => {
  const f = await admitted(); const { job, context } = claim(); let calls = 0;
  await worker.runForensicAnalysisJob(job, context, { ...overrides(async () => { calls++; }), prepare: async () => { throw new ForensicResourceRefusal('host-memory', 'bounded fixture refusal'); } });
  assert.equal(calls, 0); assert.ok(store.getForensicReceipt(f.attempt.id)); assert.equal(store.getAttempt(f.attempt.id).status, 'refused'); assert.equal(jobs.getJob(job.id).status, 'failed');
  const replay = await worker.admitForensicExperiment(f.request, { registry }); assert.equal(replay.attempt.status, 'refused');
});
test('queued cancellation launches nothing and running cancellation waits for service terminal acknowledgement', async () => {
  const f = await admitted(); jobs.requestStopJob(f.attempt.jobId); let { job, context } = claim(); let calls = 0;
  await worker.runForensicAnalysisJob(job, context, overrides(async () => { calls++; }));
  assert.equal(calls, 0); assert.equal(store.getAttempt(f.attempt.id).status, 'cancelled'); assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed');
  const g = await admitted(); ({ job, context } = claim()); const service = await fixtureService(g.experiment, g.attempt.id);
  await worker.runForensicAnalysisJob(job, context, overrides(async request => {
    const result = await service.service(request);
    if (request.action === 'execute') jobs.requestStopJob(job.id);
    return result;
  }));
  assert.deepEqual(service.calls, ['execute', 'cancel', 'status']); assert.equal(jobs.getJob(job.id).status, 'stopped'); assert.equal(store.getAttempt(g.attempt.id).status, 'cancelled'); assert.equal(store.getForensicReceipt(g.attempt.id).execution.outcome, 'cancelled');
});
test('lost execute acknowledgement recovers through status and never submits another execution', async () => {
  const f = await admitted(); const { job, context } = claim(); const service = await fixtureService(f.experiment, f.attempt.id, { lostAck: true });
  await worker.runForensicAnalysisJob(job, context, overrides(service.service));
  assert.deepEqual(service.calls, ['execute', 'status']); assert.equal(jobs.getJob(job.id).status, 'succeeded');
});
test('manifest hash tamper cannot create trusted adoption or receipt', async () => {
  const f = await admitted(); const { job, context } = claim(); const service = await fixtureService(f.experiment, f.attempt.id, { badHash: true });
  await worker.runForensicAnalysisJob(job, context, overrides(service.service));
  assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed'); assert.deepEqual(store.getForensicReceipt(f.attempt.id).outputs, []);
  assert.equal(store.listCaseDerivations(f.experiment.caseId).length, 0);
});
test('generation changes fence late results; successor observes the same attempt rather than launching again', async () => {
  const f = await admitted(); const { job, context } = claim(); const service = await fixtureService(f.experiment, f.attempt.id);
  let nextGeneration;
  await worker.runForensicAnalysisJob(job, context, overrides(async request => {
    const result = await service.service(request);
    if (request.action === 'status') nextGeneration = jobs.bootWorkerGeneration(context.workerName);
    return result;
  }));
  assert.equal(store.getForensicReceipt(f.attempt.id), null); assert.equal(store.listCaseDerivations(f.experiment.caseId).length, 0);
  cockpitDb().prepare("UPDATE cockpit_jobs SET lease_expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(job.id);
  const newContext = { ...context, owner: randomUUID(), generation: nextGeneration };
  const reclaimed = jobs.claimNextGpuJob(newContext); assert.equal(reclaimed.id, job.id);
  await worker.runForensicAnalysisJob(reclaimed, newContext, overrides(service.service));
  assert.equal(service.calls.filter(action => action === 'execute').length, 1); assert.equal(jobs.getJob(job.id).status, 'succeeded');
});
test('an unaccounted launch retains external reservation and cannot be bypassed by the next job', async () => {
  const f = await admitted(); const { job, context } = claim(); let calls = 0;
  await worker.runForensicAnalysisJob(job, context, overrides(async request => {
    calls++; return { attemptId: f.attempt.id, leaseToken: request.leaseToken, specSha256: f.experiment.specSha256, status: request.action === 'execute' ? 'launching' : 'unknown', manifest: null };
  }));
  assert.equal(calls, 2); assert.equal(jobs.getJob(job.id).status, 'running'); assert.equal(jobs.getJob(job.id).result.phase, 'service-state-unresolved');
  const other = await admitted();
  // Make the newer queued candidate attractive to normal engine affinity.
  cockpitDb().prepare("UPDATE cockpit_jobs SET payload_json=json_set(payload_json, '$.engine', 'ltx') WHERE id=?").run(other.attempt.jobId);
  cockpitDb().prepare("UPDATE cockpit_jobs SET lease_expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(job.id);
  const next = claim({ preferEngine: 'ltx' }); assert.equal(next.job.id, job.id); assert.notEqual(next.job.id, other.attempt.jobId);
  await worker.runForensicAnalysisJob(next.job, next.context, overrides(async request => ({ attemptId: f.attempt.id, leaseToken: request.leaseToken, specSha256: f.experiment.specSha256, status: 'cancelled', manifest: null })));
  jobs.requestStopJob(other.attempt.jobId); const last = claim(); await worker.runForensicAnalysisJob(last.job, last.context, overrides(async () => { throw new Error('no launch'); }));
});
test('malformed durable launch evidence never establishes external process absence or permits a successor', async () => {
  const f = await admitted(); const { job, context } = claim();
  store.transitionAttempt(f.attempt.id, 'queued', 'running', { fixture: 'external launch existed before recovery' });
  jobs.mergeJobResultStrict(job.id, { forensicLaunch: null }, context);
  let calls = 0;
  await worker.runForensicAnalysisJob(jobs.getJob(job.id), context, overrides(async () => { calls++; throw new Error('invalid token cannot be sent'); }));
  assert.equal(calls, 0);
  assert.equal(jobs.getJob(job.id).status, 'running');
  assert.equal(jobs.getJob(job.id).result.phase, 'service-state-unresolved');
  assert.equal(store.getAttempt(f.attempt.id).status, 'running');
  assert.equal(store.getForensicReceipt(f.attempt.id), null);
  const other = await admitted();
  cockpitDb().prepare("UPDATE cockpit_jobs SET lease_expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(job.id);
  const recovered = claim(); assert.equal(recovered.job.id, job.id); assert.notEqual(recovered.job.id, other.attempt.jobId);
});
// The worker treats an execute error as an ambiguous acknowledgement and swallows it, so a protocol
// refusal inside the stub would otherwise leave the tests above green.
test('every stubbed service request passed the real service protocol', () => { assert.deepEqual(protocolRefusals, []); });
