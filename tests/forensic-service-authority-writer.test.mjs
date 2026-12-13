import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const { parseForensicResultManifest } = await import('@/lib/forensics/execution-server');
const sha = value => createHash('sha256').update(value).digest('hex');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const record = (name, n) => ({ path: '/modeled/' + name, sha256: sha(String(n)), byteLength: 64 });

function fixture(mode = 'atomic') {
  const attemptId = id(1), caseId = id(2), specSha256 = sha('spec');
  const inputBytes = Array.from({ length: 8 }, (_, i) => Buffer.from('modeled input ' + i));
  const inputs = inputBytes.map((raw, i) => ({ evidenceId: id(10 + i), artifactId: id(20 + i), sha256: sha(raw), byteLength: raw.length, role: i ? 'spatial-train-image' : 'spatial-training', ordinal: i, storage: 'derived' }));
  const resources = { ramBytes: 17179869184, scratchBytes: 268435456, threads: 2, timeoutSeconds: 1800, gpu: true, gpuProfile: { schema: 'forensic-gpu-profile/v1', id: 'spatial-cuda/v1', addressSpaceBytes: 1099511627776, maxTasks: 64, deviceMemoryBudgetBytes: 8589934592 } };
  const analyzer = { id: 'gaussian-train', version: '1', implementationSha256: sha('implementation'), environmentSha256: sha(mode) };
  const parameters = { trainingSha256: inputs[0].sha256, datasetSha256: sha('dataset'), policy: { version: 'gaussian-train-policy/v1', seed: 7, iterations: 1000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: .005, shDegree: 0, densification: 'disabled-v1' } };
  const request = { attemptId, specSha256, analyzer, inputs, parameters, resources };
  const host = { kernel: 'modeled-kernel', driverVersionSha256: sha('driver'), devices: ['/dev/nvidia0', '/dev/nvidiactl', '/dev/nvidia-uvm'].map((path, minor) => ({ path, major: 195, minor })), controllerToolsSha256: Object.fromEntries(['busctl', 'systemctl', 'nvidia-smi'].map(name => [name, sha(name)])) };
  const historicalAdmission = { schema: 'forensic-scene-execution-admission/v1', purpose: 'spatial-workload/v1', actions: ['gaussian-train', 'spatial-render'], scientificQualification: false, compatibilitySha256: sha('compatibility'), implementationSha256: analyzer.implementationSha256, environmentSha256: analyzer.environmentSha256, profile: resources.gpuProfile, host, basis: { attemptId: id(30), receiptSha256: sha('old-receipt'), resultManifestSha256: sha('old-manifest'), reconciliationEventId: id(31) }, reconciliationSha256: sha('reconciliation') };
  const descriptor = { schema: 'forensic-spatial-d1c-capsule/v1', phase: mode, oracle: record('spatial_d1c.py', 1), bootstrap: record('spatial_gsplat_probe.py', 2), criteria: record('criteria.json', 3), buildManifest: record('build.json', 4), diagnosticExtension: record('spatial_d1c_native.so', 5), catalog: record('catalog.json', 6), scope: record('scope.json', 7), inputs: [record('initial.npz', 8)], trainingCapsules: [] };
  const scope = { schema: 'forensic-spatial-d1c-scope/v1', gateCaseId: id(3), trainingCaseId: caseId, campaigns: { atomic: id(4), deterministic: id(5) }, training: { inputs, parameters }, renderPolicies: [{ version: 'spatial-render-policy/v1', mode: 'held-out', frameIds: [2, 5, 8, 11].map(i => id(6) + ':' + i), camera: null, background: [0, 0, 0] }], initialSha256: descriptor.inputs[0].sha256, maximumTrainingAttemptsPerMode: 3, maximumRenderAttemptsPerMode: 3 };
  const admission = { schema: 'forensic-spatial-d1c-admission/v1', gateAttemptId: id(100), receiptSha256: sha('gate-receipt'), resultManifestSha256: sha('gate-manifest'), scope, ...Object.fromEntries(['scope', 'catalog', 'criteria', 'buildManifest'].map(k => [k + 'Sha256', descriptor[k].sha256])), implementationSha256: analyzer.implementationSha256, host, trainingEnvironments: Object.fromEntries(['atomic', 'deterministic'].map(phase => [phase, { environmentSha256: sha(phase), descriptor: { ...descriptor, phase } }])), gates: Array.from({ length: 23 }, (_, i) => ({ sourceSha256: sha('gate-source-' + i), attemptId: id(100 + i), resultManifestSha256: sha('manifest-' + i), gateReportSha256: sha('report-' + i), requestCanonicalSha256: sha('request-' + i) })) };
  const context = { d1cDescriptor: descriptor, d1cScope: scope, d1cAdmission: admission };
  const spec = { ...request, id: id(7), caseId, qualification: { campaignId: scope.campaigns[mode], repeatIndex: 0, repeatCount: 3 }, inputs: inputs.map(({ artifactId, sha256, byteLength, storage, ...input }) => ({ ...input, artifact: { id: artifactId, sha256, byteLength, storage } })) };
  const unit = `zb-forensics-gpu-${attemptId}.scope`, controlGroup = '/app.slice/' + unit;
  const process = { pid: 1001, startTicks: 100100, bootId: id(8) }, sample = { samples: 1, hostAvailableBytes: 100 * 1024 ** 3, minimumObservedHostAvailableBytes: 100 * 1024 ** 3, firstObservedAt: 2, lastObservedAt: 2 };
  const hierarchy = [`/sys/fs/cgroup${controlGroup}`, '/sys/fs/cgroup/app.slice', '/sys/fs/cgroup'].map(path => ({ path, state: 'present', cpus: [2, 3] }));
  const cpuAllocation = { schema: 'forensic-cpu-allocation/v1', status: 'resolved', cgroupVersion: 2, scopePath: controlGroup, processId: process.pid, requestedCount: 2, hierarchy, processAffinity: { source: 'sched_getaffinity', state: 'present', cpus: [2, 3] }, systemdAffinity: null, source: hierarchy[0].path + '/cpuset.cpus.effective', authority: 'kernel-cgroup-and-process-intersection', effectiveCpus: [2, 3], effectiveCount: 2, selectedCpus: [2, 3], appliedCpus: [2, 3], appliedCount: 2, reason: null };
  const snapshot = { schema: 'forensic-gpu-scope/v1', attemptId, unit, process, phase: 'settled', controlGroup, invocationId: 'a'.repeat(32), kernel: { memoryMaxBytes: resources.ramBytes, memorySwapMaxBytes: 0, maxTasks: 64, runtimeMaxUsec: resources.timeoutSeconds * 1e6 }, resourcesObserved: sample, cpuAllocation, settlement: { checkedAt: 4, processAbsent: true, cgroupEmpty: true, deviceContextAbsent: true }, terminalObservation: { observedAt: 4, manager: { LoadState: 'not-found', ActiveState: 'inactive', ControlGroup: '', InvocationID: '' }, processIdentity: null, cgroupEvents: null, deviceProcessIds: [], scopeMissing: true, settled: true } };
  const terminal = { schema: 'forensic-process-terminal/v1', attemptId, specSha256, launch: { requestedAt: 1, gateReleasedAt: 1.5, process, spawnedPid: process.pid }, policies: resources, exit: { observedAt: 3, returnCode: 0, exitCode: 0, signal: null }, lastValidSample: sample, accounting: { status: 'sampled', error: null }, scope: snapshot, guardianIntervention: null, cleanupError: null, classification: 'process-succeeded', error: null };
  const tool = { probePurpose: 'spatial-d1c-scene/v1', gsplatIdentity: { modeled: true }, runtimeEntropy: { schema: 'forensic-runtime-entropy/v1', policySource: 'spatial_gpu_runtime.entropy_dependency/v1', getrandom: 'existing-allowed', device: { path: '/dev/urandom', type: 'character', major: 1, minor: 9, access: 'read-only', landlockAccess: 'READ_FILE' } } };
  return { spec, historicalAdmission, context, tool, request, host, gpuScope: { ...snapshot, terminalExecution: terminal }, commands: [{ terminal, gpuScope: snapshot, returnCode: 0 }], candidateRuntime: { modeled: true }, outputs: [{ basename: 'modeled.json', role: 'analysis-report', sha256: sha('{}'), byteLength: 2 }], inputBytes: inputBytes.map(v => v.toString('base64')) };
}

function produce(f) {
  const result = spawnSync('python3', ['-B', 'forensics-server/tests/service_manifest_fixture.py'], { input: JSON.stringify(f), encoding: 'utf8', timeout: 10000, maxBuffer: 1024 ** 2, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(result.status, 0, result.stderr);
  const produced = JSON.parse(result.stdout);
  assert.equal(produced.durablyRetained, true);
  assert.deepEqual(produced.calls, ['runner-created', 'analyzer-modeled', ...(f.analyzerFailure ? [] : ['inventory-checked']), 'outputs-read']);
  // Startup now reads real temporary capsule/scope/admission files. Their
  // normalized paths and environment identity must remain bound through parse.
  for (const key of ['id', 'caseId', 'parameters', 'inputs', 'resources', 'qualification']) {
    assert.deepEqual(produced.spec[key], f.spec[key], key);
  }
  for (const key of ['id', 'version', 'implementationSha256']) {
    assert.equal(produced.spec.analyzer[key], f.spec.analyzer[key], key);
  }
  assert.ok(Object.hasOwn(produced, 'context'));
  f.spec = produced.spec;
  f.context = produced.context;
  return produced.manifest;
}
const parse = (manifest, f) => parseForensicResultManifest(manifest, f.spec, f.request.attemptId);

test('actual Service writer preserves the historical-only authority accepted by Cockpit', () => {
  const f = fixture(); f.context = null; f.tool.probePurpose = 'gsplat-bootstrap/v1';
  const manifest = produce(f);
  assert.deepEqual(manifest.execution.sceneExecutionAdmission, f.historicalAdmission);
  assert.equal(manifest.execution.d1cAdmission, undefined);
  assert.doesNotThrow(() => parse(manifest, f));
});

test('actual Service writer selects only frozen D1c authority despite historical inventory', () => {
  for (const mode of ['atomic', 'deterministic']) {
    const f = fixture(mode), manifest = produce(f);
    // The real writer must select the execution row, not merge two authorities.
    assert.doesNotThrow(() => parse(manifest, f));
    assert.equal(Object.hasOwn(manifest.execution, 'sceneExecutionAdmission'), false);
    assert.deepEqual(manifest.execution.d1cAdmission, f.context.d1cAdmission);
  }
});

test('Cockpit rejects mixed authority carried by an actual Service manifest', () => {
  const f = fixture(), manifest = produce(f);
  manifest.execution.sceneExecutionAdmission = structuredClone(f.historicalAdmission);
  assert.throws(() => parse(manifest, f), /mixed historical authority/);
});

test('actual Service failure writer retains the same single frozen D1c authority', () => {
  const f = fixture(); f.analyzerFailure = true;
  const manifest = produce(f);
  assert.equal(manifest.completion, 'failed');
  assert.equal(manifest.execution.error.code, 'modeled-analysis-failed');
  assert.doesNotThrow(() => parse(manifest, f));
  assert.equal(Object.hasOwn(manifest.execution, 'sceneExecutionAdmission'), false);
  assert.deepEqual(manifest.execution.d1cAdmission, f.context.d1cAdmission);
});

test('Cockpit rejects missing authority from actual Service writer output', () => {
  const historical = fixture(); historical.context = null; historical.tool.probePurpose = 'gsplat-bootstrap/v1';
  const historicalManifest = produce(historical);
  assert.doesNotThrow(() => parse(historicalManifest, historical));
  delete historicalManifest.execution.sceneExecutionAdmission;
  assert.throws(() => parse(historicalManifest, historical), /Scene execution admission/);
  const d1c = fixture(), d1cManifest = produce(d1c);
  assert.doesNotThrow(() => parse(d1cManifest, d1c));
  delete d1cManifest.execution.d1cAdmission;
  assert.throws(() => parse(d1cManifest, d1c), /D1c execution admission/);
});
