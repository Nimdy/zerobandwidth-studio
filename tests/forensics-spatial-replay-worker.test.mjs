import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { forensicHash } from '@/lib/forensics/canonical';
import { INDEX_CANONICAL_VERSION } from '@/lib/forensics/index-canonical';
import { SPATIAL_REPEATABILITY_ID, SPATIAL_REPEATABILITY_POLICY, spatialQualificationHash } from '@/lib/forensics/spatial-repeatability';
const store = await import('@/lib/forensics/store');
const sourceReceipts = new Map();
mock.module('@/lib/forensics/store', { namedExports: { ...store,
  listCaseReceipts: caseId => [...store.listCaseReceipts(caseId), ...[...sourceReceipts.values()].filter(r => r.caseId === caseId)],
  getForensicReceipt: id => sourceReceipts.get(id) ?? store.getForensicReceipt(id),
} });
let active, phase = null, seen = [];
mock.module('@/lib/forensics/spatial-inputs', { namedExports: { resolveSpatialInputs: async () => ({ inputs: active.inputs, parameters: active.parameters }) } });
mock.module('@/lib/forensics/spatial-read-server', { namedExports: { ...await import('@/lib/forensics/spatial-read-server'), validateSpatialOutputs: async () => {}, spatialDatasetFor: async () => { throw Error('not part of transport model'); }, findSpatialAncestor: () => { throw Error('not part of transport model'); } } });
const qualification = await import('@/lib/forensics/spatial-qualification-server');
mock.module('@/lib/forensics/spatial-qualification-server', { namedExports: { ...qualification,
  resolveSpatialQualification: async input => { seen.push(['preflight', structuredClone(input)]); if (phase === 'preflight') throw Error('authority refused'); return input.qualification; },
  assertSpatialCampaignAdmissionAvailable: input => { seen.push(['fence', structuredClone(input)]); if (phase === 'fence') throw Error('raced replay'); },
  assertSpatialQualification: async spec => { seen.push(['prelaunch', structuredClone(spec)]); if (phase === 'prelaunch') throw Error('authority drift'); },
} });
const worker = await import('@/lib/forensics/execution-server');
const route = await import('../app/api/forensics/experiments/route.ts');
const storage = await import('@/lib/forensics/storage');
const jobs = await import('@/lib/projects/gpu-job-store');
const { forensicAnalyzerResources } = await import('@/lib/forensics/analyzer-registry');
const application = { buildSha: forensicHash({ fixture: true }), buildIdentity: { fixture: true }, hostQualification: { fixture: true } };
const revision = { id: 'spatial-evaluate', version: '1', implementationSha256: 'a'.repeat(64), environmentSha256: 'b'.repeat(64) };
const registry = async () => ({ service: { available: true }, analyzers: [{ id: revision.id, available: true, revision, resources: forensicAnalyzerResources(revision.id) }] });
async function fixture() {
  phase = null; seen = [];
  const c = store.createForensicCase({ title: 'Replay metadata transport; science and service explicitly modeled' });
  const evidence = await store.acquireEvidence({ caseId: c.id, originalFilename: 'opaque.fixture', declaredMime: null, sourceMethod: 'upload', ...application }, (async function* () { yield Buffer.from(randomUUID()); })());
  const binding = { schema: 'forensic-spatial-qualification-binding/v1', policyId: SPATIAL_REPEATABILITY_ID, policySha256: spatialQualificationHash(SPATIAL_REPEATABILITY_POLICY), freezeEventId: randomUUID(), planSha256: 'd'.repeat(64), planEventId: randomUUID(), campaignId: randomUUID(), repeatIndex: 0, repeatCount: 3, canonicalizationVersion: INDEX_CANONICAL_VERSION };
  const amendment = { schema: 'forensic-spatial-evaluator-replay-binding/v1', eventId: randomUUID(), amendmentSha256: 'e'.repeat(64) };
  const source = { id: randomUUID(), caseId: c.id, outputs: [evidence.original], execution: { qualification: binding } }; sourceReceipts.set(source.id, source);
  active = { inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: 'source', ordinal: 0 }], parameters: { policy: { version: 'spatial-evaluation-policy/v1', metrics: 'rgb-unit-range-v1', regionGrid: 4 } } };
  return { c, source, binding, amendment, request: { caseId: c.id, analyzerId: revision.id, sourceReceiptIds: [source.id], parameters: active.parameters.policy, qualification: binding, qualificationAmendment: amendment, idempotencyKey: randomUUID() } };
}
const options = { registry, identity: async () => application, wake() {} };
function claim(attempt) {
  const workerName = 'replay-binding-test', owner = randomUUID(), generation = jobs.bootWorkerGeneration(workerName);
  const context = { workerName, owner, generation, leaseMs: 60000, heartbeatMs: 5000 };
  const job = jobs.claimNextGpuJob(context); assert.equal(job.id, attempt.jobId); return { job, context };
}
async function finish(admission, { serviceFailure = false, prelaunchFailure = false } = {}) {
  const { experiment: spec, attempt } = admission, { job, context } = claim(attempt), calls = [];
  const scratch = await storage.createAttemptScratch(attempt.id), bytes = Buffer.from('{"fixture":"no numerical qualification claimed"}');
  await writeFile(path.join(scratch.outputs, 'report.json'), bytes, { flag: 'wx' });
  const manifest = { schema: 'forensics-result/v1', attemptId: attempt.id, specSha256: spec.specSha256, analyzer: spec.analyzer,
    inputs: spec.inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal, storage: artifact.storage, artifactId: artifact.id })),
    outputs: [{ basename: 'report.json', role: 'analysis-report', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }], findings: [], limitations: ['Transport fixture only'], execution: { fixture: true, ...(serviceFailure ? { error: { code: 'parser-failed' } } : {}) }, completion: serviceFailure ? 'failed' : 'complete' };
  phase = prelaunchFailure ? 'prelaunch' : null;
  await worker.runForensicAnalysisJob(job, context, { registry, prepare: async () => ({ fixture: true }), pollMs: 1, sleep: async () => {}, service: async req => {
    calls.push(req.action); return { attemptId: attempt.id, leaseToken: req.leaseToken, specSha256: spec.specSha256, status: req.action === 'execute' ? 'running' : serviceFailure ? 'failed' : 'succeeded', manifest: req.action === 'execute' ? null : manifest };
  } });
  const receipt = store.getForensicReceipt(attempt.id); assert.ok(receipt);
  assert.deepEqual(receipt.execution.qualificationAmendment, spec.qualificationAmendment);
  assert.deepEqual(receipt.execution.qualification, spec.qualification);
  assert.equal(receipt.completion, serviceFailure || prelaunchFailure ? 'failed' : 'complete', JSON.stringify({ receipt, calls, seen }));
  assert.deepEqual(calls, prelaunchFailure ? [] : ['execute', 'status']);
  return receipt;
}
test('actual admission, fenced recheck, idempotency, worker prelaunch and success receipt retain exact amendment', async () => {
  const f = await fixture(), admitted = await worker.admitForensicExperiment(f.request, options);
  assert.deepEqual(admitted.experiment.qualificationAmendment, f.amendment);
  for (const name of ['preflight', 'fence']) assert.deepEqual(seen.find(r => r[0] === name)[1].qualificationAmendment, f.amendment);
  assert.equal((await worker.admitForensicExperiment(f.request, { registry: async () => { throw Error('no re-resolution'); } })).attempt.id, admitted.attempt.id);
  for (const amendment of [undefined, { ...f.amendment, eventId: randomUUID() }]) await assert.rejects(worker.admitForensicExperiment({ ...f.request, qualificationAmendment: amendment }), /different forensic request/);
  await finish(admitted); assert.deepEqual(seen.find(r => r[0] === 'prelaunch')[1].qualificationAmendment, f.amendment);
});
test('actual failure receipt branches preserve exact amendment and no prelaunch drift can execute', async () => {
  for (const choice of [{ serviceFailure: true }, { prelaunchFailure: true }]) { const f = await fixture(); await finish(await worker.admitForensicExperiment(f.request, options), choice); }
});
test('actual admission refuses missing inherited authority and writes no row after raced fence refusal', async () => {
  const f = await fixture(), unbound = { ...f.request }; delete unbound.qualification; delete unbound.qualificationAmendment;
  await assert.rejects(worker.admitForensicExperiment(unbound, options), /must inherit/);
  assert.equal(store.listCaseExperiments(f.c.id).length, 0);
  phase = 'fence'; await assert.rejects(worker.admitForensicExperiment(f.request, options), /raced replay/);
  assert.equal(store.listCaseExperiments(f.c.id).length, 0); assert.equal(store.listCaseAttempts(f.c.id).length, 0);
  phase = null; await finish(await worker.admitForensicExperiment(f.request, options));
});
test('actual route rejects unknown amendment fields and passes exact closed binding into admission', async () => {
  const f = await fixture(), request = body => new Request('http://localhost/api/forensics/experiments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await route.POST(request({ ...f.request, qualificationAmendment: { ...f.amendment, extra: true } }))).status, 400);
  assert.equal(store.listCaseExperiments(f.c.id).length, 0);
  // The route reaches the real admission; modeled registry is only supplied by direct call.
  const admitted = await worker.admitForensicExperiment(f.request, options);
  const response = await route.POST(request(f.request)); assert.equal(response.status, 202);
  assert.deepEqual((await response.json()).experiment.qualificationAmendment, f.amendment);
  await finish(admitted);
});
