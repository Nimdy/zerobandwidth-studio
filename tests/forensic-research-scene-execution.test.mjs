import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import binding from '../lib/forensics/research-scenes/lego-30k.json' with { type: 'json' };
const execution = await import('@/lib/forensics/research-scene-execution');
const jobs = await import('@/lib/projects/gpu-job-store');
const { ltxInFlight } = await import('@/lib/comfy/ltx-lock');
const { reserveDirectHeavyGpu, reserveHeavyGpuForWorker } = await import('@/lib/projects/gpu-busy');
const { createAttemptScratch } = await import('@/lib/forensics/storage');
const { forensicHash } = await import('@/lib/forensics/canonical');
const { forensicAnalyzerResources, forensicAnalyzerCapabilities, forensicAnalyzerVersion, listForensicAnalyzers, FORENSIC_ANALYZER_IDS } = await import('@/lib/forensics/analyzer-registry');
const resources = forensicAnalyzerResources('spatial-render');
const renderer = { id: 'reference_reconstruction.gaussian_model.rasterize', sourceSha256: binding.producerFiles['gaussian_model.py'].sha256, gsplatVersion: '1.6.0', shDegree: 3 };
const analyzer = { id: 'research-scene-render', version: '1', implementationSha256: 'a'.repeat(64), environmentSha256: 'b'.repeat(64) };
const admission = { schema: 'forensic-research-scene-admission/v1', action: 'research-scene-render', sceneId: 'lego-30k', implementationSha256: analyzer.implementationSha256, environmentSha256: analyzer.environmentSha256, scientificQualification: false };
const source = binding.cameras.find(c => c.id === 'train:r_0');
const scene = { id: 'lego-30k', checkpoint: { sha256: binding.checkpoint.sha256, byteLength: binding.checkpoint.byteLength, count: 286285, shDegree: 3 }, configuration: { sha256: binding.configuration.sha256 }, provenance: { bindingSha256: 'c'.repeat(64) }, cameras: [source], navigation: { enabled: true, center: binding.configurationValue.scene.focus }, renderer };
const request = (sessionId = randomUUID()) => ({ sessionId, requestId: randomUUID(), sourceCameraId: 'train:r_0', width: 64, height: 64, navigation: { yaw: 0, pitch: 0, roll: 0, panX: 0, panY: 0, zoom: 1 } });
const offer = async () => ({ revision: analyzer, resources, admission });
const sceneReader = async () => structuredClone(scene);
const admit = value => execution.admitResearchRender(value, { scene: sceneReader, offer, wake() {} });
function worker() {
  const workerName = `research-${randomUUID()}`, owner = randomUUID(), generation = jobs.bootWorkerGeneration(workerName);
  return { workerName, owner, generation, leaseMs: 30000, heartbeatMs: 5000 };
}
function claim(id, context) { const job = jobs.claimNextGpuJob(context); assert.equal(job?.id, id); return job; }
function close(id, context) { jobs.updateJobStrict(id, { status: 'stopped', finishedAt: new Date().toISOString() }, context); }
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function accountedRuntime(job) {
  const attemptId = job.id, unit = `zb-forensics-gpu-${attemptId}.scope`, controlGroup = `/app.slice/${unit}`;
  const process = { pid: 1001, startTicks: 100100, bootId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
  const sample = { samples: 1, hostAvailableBytes: 100 * 1024 ** 3, minimumObservedHostAvailableBytes: 100 * 1024 ** 3, firstObservedAt: 2, lastObservedAt: 2 };
  const hierarchy = [`/sys/fs/cgroup${controlGroup}`, '/sys/fs/cgroup/app.slice', '/sys/fs/cgroup'].map(path => ({ path, state: 'present', cpus: [2,3] }));
  const cpuAllocation = { schema: 'forensic-cpu-allocation/v1', status: 'resolved', cgroupVersion: 2, scopePath: controlGroup, processId: process.pid, requestedCount: 2, hierarchy, processAffinity: { source: 'sched_getaffinity', state: 'present', cpus: [2,3] }, systemdAffinity: null, source: hierarchy[0].path+'/cpuset.cpus.effective', authority: 'kernel-cgroup-and-process-intersection', effectiveCpus: [2,3], effectiveCount: 2, selectedCpus: [2,3], appliedCpus: [2,3], appliedCount: 2, reason: null };
  const scope = { schema: 'forensic-gpu-scope/v1', attemptId, unit, process, phase: 'settled', controlGroup, invocationId: 'a'.repeat(32), kernel: { memoryMaxBytes: resources.ramBytes, memorySwapMaxBytes: 0, maxTasks: 64, runtimeMaxUsec: resources.timeoutSeconds * 1e6 }, resourcesObserved: sample, cpuAllocation, settlement: { checkedAt: 4, processAbsent: true, cgroupEmpty: true, deviceContextAbsent: true }, terminalObservation: { observedAt: 4, manager: { LoadState: 'not-found', ActiveState: 'inactive', ControlGroup: '', InvocationID: '' }, processIdentity: null, cgroupEvents: null, deviceProcessIds: [], scopeMissing: true, settled: true } };
  const terminal = { schema: 'forensic-process-terminal/v1', attemptId, specSha256: job.payload.specSha256, launch: { requestedAt: 1, gateReleasedAt: 1.5, process, spawnedPid: process.pid }, policies: resources, exit: { observedAt: 3, returnCode: 0, exitCode: 0, signal: null }, lastValidSample: sample, accounting: { status: 'sampled', error: null }, scope: structuredClone(scope), guardianIntervention: null, cleanupError: null, classification: 'process-succeeded', error: null };
  return { isolation: 'landlock-seccomp-gpu-sibling/v1', network: 'private-netns-local-unix-only', workloadPurpose: 'spatial-workload/v1', resources, runtimeEntropy: { schema: 'forensic-runtime-entropy/v1', policySource: 'spatial_gpu_runtime.entropy_dependency/v1', getrandom: 'existing-allowed', device: { path: '/dev/urandom', type: 'character', major: 1, minor: 9, access: 'read-only', landlockAccess: 'READ_FILE' } }, commands: [{ terminal, gpuScope: structuredClone(scope), returnCode: 0 }], error: null, isolationProof: { ...scope, terminalExecution: terminal }, candidateRuntime: {}, researchSceneAdmission: admission };
}

test('research request is closed: no paths/scripts, unknown cameras, oversized views or nonfinite/out-of-bounds navigation', async () => {
  const valid = request(); assert.deepEqual(execution.parseResearchRenderRequest(valid), valid);
  for (const mutate of [r => { r.path = '/secret/model.pt'; }, r => { r.script = 'other.py'; }, r => { r.width = 801; }, r => { r.height = 0; }, r => { r.navigation.yaw = Infinity; }, r => { r.navigation.zoom = .49; }, r => { r.navigation.panX = 1.5; r.navigation.panY = 1.5; }, r => { r.sourceCameraId = '../test'; }]) {
    const r = structuredClone(valid); mutate(r); assert.throws(() => execution.parseResearchRenderRequest(r));
  }
  const old = process.env.FORENSICS_RESEARCH_SCENES; delete process.env.FORENSICS_RESEARCH_SCENES;
  try { await assert.rejects(admit(valid), /controlled deployment/); }
  finally { if (old !== undefined) process.env.FORENSICS_RESEARCH_SCENES = old; }
});

test('atomic active-session exclusion and request identity survive concurrent POSTs without creating legacy case records', async () => {
  process.env.FORENSICS_RESEARCH_SCENES = 'lego-30k/v1';
  const first = request(), second = request(first.sessionId);
  const outcomes = await Promise.allSettled([admit(first), admit(second)]);
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
  const active = outcomes[0].status === 'fulfilled' ? first : second;
  const record = jobs.getJob(active.requestId);
  assert.equal(record.resourceType, 'research-scene-view'); assert.equal(record.resourceId, active.sessionId);
  assert.equal(record.payload.experimentId, undefined);
  assert.equal((await admit(active)).jobId, active.requestId);
  await assert.rejects(admit({ ...active, width: 65 }), /another viewpoint/);
  assert.throws(() => execution.readResearchRender(active.requestId, randomUUID()), /not found/);
  const context = worker(); close(claim(active.requestId, context).id, context);
});

test('shared reservation is acquired before preparation, and preparation failure releases exactly that lease', async () => {
  const r = request(); await admit(r); const context = worker(), job = claim(r.requestId, context);
  let reserved = false, prepared = false, submitted = false;
  await execution.runResearchSceneJob(job, context, { scene: sceneReader, offer,
    reserve(...args) { const result = reserveHeavyGpuForWorker(...args); reserved = result.admitted; return result; },
    async prepare() { assert.equal(reserved, true); assert.match(ltxInFlight(Date.now()).promptId, new RegExp(job.id)); prepared = true; throw new Error('modeled prelaunch resource refusal'); },
    async service() { submitted = true; throw new Error('no service should be called'); },
  });
  assert.equal(prepared, true); assert.equal(submitted, false); assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(ltxInFlight(Date.now()), null);
});

test('a competing canonical shared reservation prevents service launch; cancellation settles without stealing it', async () => {
  const blocker = reserveDirectHeavyGpu(`test:${randomUUID()}`, 'existing workload'); assert.equal(blocker.admitted, true);
  const r = request(); await admit(r); const context = worker(), job = claim(r.requestId, context);
  let polled = 0;
  try {
    await execution.runResearchSceneJob(job, context, { scene: sceneReader, offer,
      async sleep() { polled++; jobs.requestStopJob(job.id); },
      async service() { throw new Error('busy lane must not submit'); },
    });
    assert.equal(polled, 1); assert.equal(jobs.getJob(job.id).status, 'stopped'); assert.equal(ltxInFlight(Date.now()).promptId, blocker.lease.ownerId);
  } finally { blocker.lease.release(); }
  assert.equal(ltxInFlight(Date.now()), null);
});

test('lost execute ACK is reconciled by status only; confirmed never-started cancellation releases reservation', async () => {
  const r = request(); await admit(r); const context = worker(), job = claim(r.requestId, context), calls = [];
  await execution.runResearchSceneJob(job, context, { scene: sceneReader, offer, async prepare() { return {}; },
    async service(req) {
      calls.push(req.action);
      if (req.action === 'execute') throw new Error('lost ACK');
      return { attemptId: job.id, leaseToken: req.leaseToken, specSha256: null, status: 'cancelled', manifest: null };
    },
  });
  assert.deepEqual(calls, ['execute', 'status']); assert.equal(jobs.getJob(job.id).status, 'stopped'); assert.equal(ltxInFlight(Date.now()), null);
});

test('cancellation after written-ahead launch uses canonical cancel while holding the shared lease', async () => {
  const r = request(); await admit(r); const context = worker(), job = claim(r.requestId, context), calls = [];
  await execution.runResearchSceneJob(job, context, { scene: sceneReader, offer, async prepare() { return {}; }, async service(req) {
    calls.push(req.action); assert.ok(ltxInFlight(Date.now()), 'cancellation request never releases ownership before settlement');
    if (req.action === 'execute') { jobs.requestStopJob(job.id); return {}; }
    if (req.action === 'cancel') return { requested: true };
    return { attemptId: job.id, leaseToken: req.leaseToken, specSha256: null, status: 'cancelled', manifest: null };
  } });
  assert.deepEqual(calls, ['execute', 'cancel', 'status']); assert.equal(jobs.getJob(job.id).status, 'stopped'); assert.equal(ltxInFlight(Date.now()), null);
});

test('unknown service state retains durable launch and shared reservation; recovery never executes twice', async () => {
  const r = request(); await admit(r); const context = worker(), job = claim(r.requestId, context), calls = [];
  const deps = { scene: sceneReader, offer, async prepare() { return {}; }, async service(req) {
    calls.push(req.action); if (req.action === 'execute') throw new Error('lost ACK');
    return { attemptId: job.id, leaseToken: req.leaseToken, specSha256: null, status: 'unknown', manifest: null };
  } };
  await execution.runResearchSceneJob(job, context, deps);
  assert.equal(jobs.getJob(job.id).status, 'running'); assert.equal(jobs.getJob(job.id).result.phase, 'research-service-state-unresolved'); assert.ok(ltxInFlight(Date.now()));
  await execution.runResearchSceneJob(jobs.getJob(job.id), context, { ...deps, async service(req) {
    calls.push(req.action); assert.notEqual(req.action, 'execute');
    return { attemptId: job.id, leaseToken: req.leaseToken, specSha256: null, status: 'cancelled', manifest: null };
  } });
  assert.deepEqual(calls, ['execute', 'status', 'status']); assert.equal(ltxInFlight(Date.now()), null); assert.equal(jobs.getJob(job.id).status, 'stopped');
});

test('coherent prelaunch canonical failure releases reservation without asserting GPU success', async () => {
  const r = request(); await admit(r); const context = worker(), job = claim(r.requestId, context);
  await execution.runResearchSceneJob(job, context, { scene: sceneReader, offer, async prepare() { return {}; }, async service(req) {
    if (req.action === 'execute') return {};
    const manifest = { schema: 'forensics-result/v1', attemptId: job.id, specSha256: job.payload.specSha256, analyzer, inputs: [], outputs: [], findings: [], limitations: ['modeled admission refusal'], completion: 'failed', execution: { isolation: 'landlock-seccomp-gpu-sibling/v1', isolationProof: null, network: 'denied', resources, commands: [], error: { code: 'research-admission-refused', message: 'modeled refusal' } } };
    return { attemptId: job.id, leaseToken: req.leaseToken, specSha256: job.payload.specSha256, status: 'failed', manifest };
  } });
  assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(ltxInFlight(Date.now()), null);
});

test('accounted successful view verifies outputs, releases the shared reservation and serves synthesized role', async () => {
  const r = request(); await admit(r); const context = worker(), job = claim(r.requestId, context);
  let fixture;
  await execution.runResearchSceneJob(job, context, { scene: sceneReader, offer, async prepare() { return {}; }, async service(req) {
    if (req.action === 'execute') {
      const scratch = await createAttemptScratch(job.id), camera = job.payload.parameters.camera;
      // CPU control-plane fixture only: this does not demonstrate radiance.
      const image = Buffer.alloc(24); Buffer.from([137,80,78,71,13,10,26,10]).copy(image); image.writeUInt32BE(camera.width,16); image.writeUInt32BE(camera.height,20);
      const rgb = { basename: 'research-view.png', sha256: hash(image), byteLength: image.length };
      const report = { schema: 'forensic-research-view/v1', sceneId: 'lego-30k', checkpoint: { sha256: binding.checkpoint.sha256, byteLength: binding.checkpoint.byteLength, gaussians: 286285, shDegree: 3, step: 30000 }, configSha256: binding.configuration.sha256, sourceCameraId: 'train:r_0', cameraMetadataSha256: source.metadataSha256, camera, role: 'SYNTHESIZED_VIEW', sourceRole: 'SYNTHETIC_SOURCE', modelRole: 'RESEARCH_RECONSTRUCTION', qualification: 'UNQUALIFIED', uncertainty: 'UNKNOWN', renderer, rgb, runtime: { maxMemoryAllocatedBytes: 1024, maxMemoryReservedBytes: 2048, deviceMemoryBudgetBytes: 8 * 1024 ** 3 } };
      const reportBytes = Buffer.from(JSON.stringify(report));
      await writeFile(path.join(scratch.outputs, 'research-view.png'), image); await writeFile(path.join(scratch.outputs, 'research-view.json'), reportBytes);
      fixture = { schema: 'forensics-result/v1', attemptId: job.id, specSha256: job.payload.specSha256, analyzer, inputs: [], outputs: [{ ...rgb, role: 'research-synthesized-view' }, { basename: 'research-view.json', role: 'research-view-report', sha256: hash(reportBytes), byteLength: reportBytes.length }], findings: [], limitations: ['Modeled CPU protocol fixture; no native GPU assertion.'], completion: 'complete', execution: accountedRuntime(job) };
      return {};
    }
    return { attemptId: job.id, leaseToken: req.leaseToken, specSha256: job.payload.specSha256, status: 'succeeded', manifest: fixture };
  } });
  assert.equal(jobs.getJob(job.id).status, 'succeeded'); assert.equal(ltxInFlight(Date.now()), null);
  const view = execution.readResearchRender(job.id, r.sessionId); assert.equal(view.status, 'complete'); assert.equal(view.role, 'SYNTHESIZED_VIEW');
  assert.equal((await execution.readResearchRenderImage(job.id, r.sessionId)).sha256, view.image.sha256);
});

test('mutating a frozen view prevents launch before acquiring or altering source evidence', async () => {
  const r = request(); await admit(r); const context = worker(), job = claim(r.requestId, context);
  job.payload.parameters.camera.width = 800;
  let called = false;
  await execution.runResearchSceneJob(job, context, { async service() { called = true; }, reserve() { called = true; throw new Error('must not reserve'); } });
  assert.equal(called, false); assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(ltxInFlight(Date.now()), null);
});

test('output verification binds exact image/report bytes, roles, camera, SH3 count and renderer without historical receipts', async () => {
  const id = randomUUID(), scratch = await createAttemptScratch(id);
  const camera = { width: 64, height: 64, K: [1,0,32,0,1,32,0,0,1], w2c: [1,0,0,0,0,1,0,0,0,0,1,3,0,0,0,1] };
  // Modeled bounded PNG header for consumer integrity tests; no radiance claim.
  const image = Buffer.alloc(24); Buffer.from([137,80,78,71,13,10,26,10]).copy(image); image.writeUInt32BE(64,16); image.writeUInt32BE(64,20);
  const rgb = { basename: 'research-view.png', sha256: hash(image), byteLength: image.length };
  const report = { schema: 'forensic-research-view/v1', sceneId: 'lego-30k', checkpoint: { sha256: binding.checkpoint.sha256, byteLength: binding.checkpoint.byteLength, gaussians: 286285, shDegree: 3, step: 30000 }, configSha256: binding.configuration.sha256, sourceCameraId: 'train:r_0', cameraMetadataSha256: source.metadataSha256, camera, role: 'SYNTHESIZED_VIEW', sourceRole: 'SYNTHETIC_SOURCE', modelRole: 'RESEARCH_RECONSTRUCTION', qualification: 'UNQUALIFIED', uncertainty: 'UNKNOWN', renderer, rgb, runtime: { maxMemoryAllocatedBytes: 1024, maxMemoryReservedBytes: 2048, deviceMemoryBudgetBytes: 8 * 1024 ** 3 } };
  const reportBytes = Buffer.from(JSON.stringify(report));
  await writeFile(path.join(scratch.outputs, 'research-view.png'), image); await writeFile(path.join(scratch.outputs, 'research-view.json'), reportBytes);
  const auditBytes = Buffer.from('{"modeled":"canonical CPU fixture"}\n');
  const audit = ['research-request.json', 'spatial-observations.jsonl', 'candidate-runtime.json'];
  for (const name of audit) await writeFile(path.join(scratch.outputs, name), auditBytes);
  const manifest = { attemptId: id, outputs: [{ ...rgb, role: 'research-synthesized-view' }, { basename: 'research-view.json', role: 'research-view-report', sha256: hash(reportBytes), byteLength: reportBytes.length }, ...audit.map(basename => ({ basename, role: 'analysis-report', sha256: hash(auditBytes), byteLength: auditBytes.length }))], execution: { researchSceneAdmission: { implementationSha256: analyzer.implementationSha256, environmentSha256: analyzer.environmentSha256 } } };
  const parameters = { camera, sourceCameraId: report.sourceCameraId, cameraMetadataSha256: source.metadataSha256 };
  const actual = await execution.verifyResearchOutputs(manifest, parameters, analyzer, sceneReader); assert.equal(actual.role, 'SYNTHESIZED_VIEW'); assert.equal(actual.qualification, 'UNQUALIFIED');
  for (const mutate of [m => { m.outputs[0].sha256 = '0'.repeat(64); }, m => { m.outputs[0].basename = '../secret'; }, m => { m.outputs[0].role = 'historical-prediction'; }, m => { m.execution.researchSceneAdmission.implementationSha256 = '0'.repeat(64); }]) {
    const m = structuredClone(manifest); mutate(m); await assert.rejects(execution.verifyResearchOutputs(m, parameters, analyzer, sceneReader));
  }
  await assert.rejects(execution.verifyResearchOutputs(manifest, { ...parameters, camera: { ...camera, width: 65 } }, analyzer, sceneReader));
  await writeFile(path.join(scratch.outputs, 'candidate-runtime.json'), Buffer.from('changed evidence'));
  await assert.rejects(execution.verifyResearchOutputs(manifest, parameters, analyzer, sceneReader));
  await writeFile(path.join(scratch.outputs, 'candidate-runtime.json'), auditBytes);
  await writeFile(path.join(scratch.outputs, 'research-view.png'), Buffer.concat([image, Buffer.from('tampered')]));
  await assert.rejects(execution.verifyResearchOutputs(manifest, parameters, analyzer, sceneReader));
});

test('optional research declaration preserves all ordinary F1–F4 analyzer identities and refuses forged resource widening', async () => {
  const registry = { protocol: 'forensics-service/v1', isolation: { available: true, reason: null, implementation: 'landlock-seccomp-cgroup/v1' }, analyzers: FORENSIC_ANALYZER_IDS.map(id => ({ id, version: forensicAnalyzerVersion(id), implementationSha256: 'a'.repeat(64), environmentSha256: 'b'.repeat(64), available: true, reason: null, resources: forensicAnalyzerResources(id), capabilities: forensicAnalyzerCapabilities(id) })) };
  registry.analyzers.push({ ...analyzer, available: true, reason: null, resources, capabilities: forensicAnalyzerCapabilities('spatial-render'), researchSceneAdmission: admission });
  const result = await listForensicAnalyzers({ profileId: () => 'dgx-spark', service: async () => registry });
  assert.equal(result.service.available, true); assert.deepEqual(result.analyzers.map(a => a.id), FORENSIC_ANALYZER_IDS);
  assert.ok(result.analyzers.every(a => a.available));
  const widened = structuredClone(registry); widened.analyzers.at(-1).resources.gpuProfile.maxTasks = 100;
  assert.equal((await listForensicAnalyzers({ profileId: () => 'dgx-spark', service: async () => widened })).service.available, false);
});
