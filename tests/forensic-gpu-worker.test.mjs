import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const store = await import('@/lib/forensics/store');
const storage = await import('@/lib/forensics/storage');
const jobs = await import('@/lib/projects/gpu-job-store');
const worker = await import('@/lib/forensics/execution-server');
const { cockpitDb } = await import('@/lib/server/sqlite');
const { forensicHash } = await import('@/lib/forensics/canonical');
const { canonicalIndexBytes, canonicalIndexSha256, INDEX_CANONICAL_VERSION } = await import('@/lib/forensics/index-canonical');
const { parseExperimentSpec } = await import('@/lib/forensics/contracts');
const { forensicAnalyzerResources, forensicAnalyzerCapabilities } = await import('@/lib/forensics/analyzer-registry');
const { ForensicResourceRefusal, readVramHold } = await import('@/lib/projects/model-residency');
const { exportForensicReceipt } = await import('@/lib/forensics/export');
const analyzer = { id: 'spatial-runtime-probe', version: '1', implementationSha256: 'a'.repeat(64), environmentSha256: 'b'.repeat(64) };
const registry = async () => ({ service: { available: true, reason: null }, analyzers: [{ id: analyzer.id, available: true, reason: null, revision: analyzer, resources: forensicAnalyzerResources(analyzer.id), capabilities: forensicAnalyzerCapabilities(analyzer.id) }] });
const buildIdentity = { fixture: 'GPU transport only; no live CUDA or scope' };
const application = { buildSha: forensicHash(buildIdentity), buildIdentity, hostQualification: { profileId: 'dgx-spark' } };
const runtimeEntropy = { schema: 'forensic-runtime-entropy/v1', policySource: 'spatial_gpu_runtime.entropy_dependency/v1', getrandom: 'existing-allowed', device: { path: '/dev/urandom', type: 'character', major: 1, minor: 9, access: 'read-only', landlockAccess: 'READ_FILE' } };
const entropyProof = () => ({ dependency: structuredClone(runtimeEntropy), observed: { getrandomBytes: 16, urandomBytes: 8 }, checks: { urandomWriteDenied: true, urandomReadWriteDenied: true, randomWriteDenied: true, unrelatedDeviceDenied: true, deviceEnumerationDenied: true, devMemDenied: true } });
const probeProof = (cpuAffinity = [2, 3]) => ({ schema: 'forensic-gpu-probe/v1', success: true, runtime: { cpuAffinity }, entropy: entropyProof(), fixture: 'Synthetic transport entropy and GPU proof; no actual CUDA qualification' });
const bootstrapProof = () => ({
  schema: 'forensic-cuda-bootstrap-probe/v1', purpose: 'cuda-bootstrap/v1', success: true,
  stage: 'synchronized-kernel-complete',
  checks: { networkDenied: true, unixNetworkDenied: true, foreignReadDenied: true, ungrantedInputDenied: true, compilerExecDenied: true, cacheWriteDenied: true, foreignDeviceDenied: true },
  entropy: entropyProof(), cuda: { deviceCount: 1, synchronized: true, input: [0, 1, 2, 3], output: [1, 2, 5, 10] },
  runtime: { torch: '2.11.0+cu130', cuda: '13.0', deviceName: 'NVIDIA GB10', computeCapability: [12, 1], cpuAffinity: [2, 3], deviceMemoryBudgetBytes: 8 * 1024 ** 3, maxMemoryAllocatedBytes: 1024, maxMemoryReservedBytes: 2048 },
  qualification: { spatialTraining: false, gsplat: false, heldOutEvaluation: false },
  limitations: ['Synthetic transport control; CUDA bootstrap only, no actual CUDA execution or spatial qualification.'],
});
const gsplatIdentity = { schema: 'forensic-gsplat-identity/v1', version: '1.6.0', sourceCommit: '512d366b67073d77ca099ede742683c165dfc23b', wheelSha256: 'a'.repeat(64), installedManifestSha256: 'b'.repeat(64), prebuiltExtensionSha256: 'c'.repeat(64) };
function gsplatProof() {
  const reference = { schema: 'forensic-spatial-reference-probe/v1', success: true, errors: [], projectionTolerancePx: 1e-4, pixelCenterCentroidTolerancePx: .03, expectedDepthTolerance: 1e-4,
    cameraConvention: 'F4 right handed, x right y down z forward, Xc=R Xw+t, C=-R^Tt; matrices transferred unchanged', pixelConvention: 'top-left image boundary origin; raster samples (x+.5,y+.5), PINHOLE projection carries no added half-pixel offset', quaternionOrder: 'wxyz', depthConvention: 'expected camera-Z depth under rendered alpha, not independently measured surface depth',
    cases: [0, 1].map(caseIndex => ({ angleRadians: [0, .37][caseIndex], center: [[0,0,0], [1.2,-.4,.7]][caseIndex], expectedPixel: [17.6,15.2], referenceMeanPixel: [17.6,15.2], alphaCentroidPixel: [17.6,15.2], projectionErrorPx: 0, centroidErrorPx: 0, expectedDepthError: 0, coveredPixels: 32, finite: true, gradients: Object.fromEntries(['positions','rotations','scales','opacities','colors'].map(name => [name, { finite: true, norm: .1 }])), adamFirstStepFinite: true })), limits: ['Modeled reference outputs, no actual GPU operation.'] };
  const runtime = { ...bootstrapProof().runtime, gsplat: '1.6.0', prebuiltExtensionSha256: gsplatIdentity.prebuiltExtensionSha256 };
  return { schema: 'forensic-gsplat-bootstrap-probe/v1', purpose: 'gsplat-bootstrap/v1', success: true, stage: 'gsplat-reference-complete', cuda: { deviceCount: 1, synchronized: true }, checks: bootstrapProof().checks, entropy: entropyProof(), reference, denialControls: {}, runtime, gsplatIdentity: structuredClone(gsplatIdentity), qualification: { gsplatExecution: true, spatialTraining: false, heldOutEvaluation: false }, limitations: ['Modeled execution proof only; no scene training or actual gsplat execution.'], oracle: { schema: 'forensic-gsplat-oracle/v1', fixture: 'frozen-two-camera-single-gaussian/v1', referenceProbeSha256: 'd'.repeat(64), repeatedReference: structuredClone(reference), renderObservations: [0,1,2,3].map(index => ({ runIndex: Math.floor(index/2), caseIndex: index%2, renderShape: [1,32,32,4], alphaShape: [1,32,32,1], means2dShape: [1,1,2], device: 'cuda:0', finite: true, alphaMin: 0, alphaMax: .8, coveredPixels: 32, projectedPixel: [17.6,15.2] })), repeatability: { schema: 'forensic-gsplat-oracle-repeatability/v1', runs: 2, absoluteTolerance: 0, compared: ['rendered-rgb-depth','alpha','projected-means'], cases: [0,1].map(caseIndex => ({ caseIndex, maxRenderedDifference: 0, maxAlphaDifference: 0, maxProjectionDifference: 0, exact: true })), pass: true } } };
}
const d1Purpose = 'spatial-d1-oracle/v1';
function d1Fixture(changeReport = () => {}) {
  // Modeled transport evidence only. Scientific tensor validation is exercised
  // by the separate Python oracle tests; this bridge executes no CUDA.
  const bootstrap = gsplatProof();
  const record = (name, index) => ({ path: '/private-d1/' + name, sha256: index.toString(16).padStart(64, '0'), byteLength: 64 });
  const descriptor = { schema: 'forensic-spatial-d1-capsule/v1', oracle: record('spatial_d1_oracle.py', 20), bootstrap: record('spatial_gsplat_probe.py', 21), request: record('request.json', 22), inputs: Array.from({ length: 10 }, (_, i) => record('input-' + i, i + 1)) };
  const request = { action: 'spatial-d1-oracle', gpuBudgetBytes: 8589934592, parameters: { version: 'forensic-spatial-d1/v1', initialSha256: descriptor.inputs[0].sha256, trainingSha256: descriptor.inputs[1].sha256, historySha256: descriptor.inputs[2].sha256, firstFrameId: 'modeled-frame:1', repetitions: 10, seed: 7, controls: ['full-first-step', 'fixed-native-backward', 'fixed-gradient-adam', 'native-raster-single-warp', 'native-raster-multiple-warps'] } };
  descriptor.request.sha256 = forensicHash(request); descriptor.request.byteLength = Buffer.byteLength(JSON.stringify(request));
  const tensorBytes = Buffer.from('modeled opaque NPZ transport; no scientific tensor assertion');
  const tensors = { basename: 'd1-tensors.npz', sha256: createHash('sha256').update(tensorBytes).digest('hex'), byteLength: tensorBytes.length };
  const report = { schema: 'forensic-spatial-d1/v1', success: true, scientificQualification: false, trainingPerformed: false, repetitions: 10, request, requestCanonicalSha256: forensicHash(request), sourcePins: { oracle: descriptor.oracle.sha256 }, tensors, modeledTransport: true };
  changeReport(report);
  const extraOutputs = [
    { basename: 'd1-oracle.json', base64: Buffer.from(JSON.stringify(report)).toString('base64') },
    { basename: 'd1-tensors.npz', base64: tensorBytes.toString('base64') },
  ];
  const outputs = extraOutputs.map(row => { const bytes = Buffer.from(row.base64, 'base64'); return { basename: row.basename, sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }; });
  const probe = { schema: 'forensic-spatial-d1-probe/v1', purpose: d1Purpose, stage: 'd1-observation-complete', success: true, bootstrap, runtime: structuredClone(bootstrap.runtime), cuda: { deviceCount: 1, synchronized: true }, qualification: { diagnosticExecution: true, scientificQualification: false }, d1: { descriptor, outputs, finiteOutputs: true }, limitations: ['Modeled D1 transport only; no deterministic or training qualification.'] };
  return { probe, extraOutputs };
}
const d1bPurpose = 'spatial-d1b-oracle/v1';
function d1bFixture(changeReport = () => {}) {
  // Modeled transport only: the separately pinned scientific validator owns
  // reduction/error-bound assertions, and this bridge executes no CUDA.
  const bootstrap = gsplatProof();
  const record = (name, index) => ({ path: '/private-d1b/' + name, sha256: index.toString(16).padStart(64, '0'), byteLength: 64 });
  const descriptor = { schema: 'forensic-spatial-d1b-capsule/v1', oracle: record('spatial_d1b_oracle.py', 30), bootstrap: record('spatial_gsplat_probe.py', 21), request: record('request.json', 31), criteria: record('criteria.json', 32), buildManifest: record('build-manifest.json', 33), diagnosticExtension: record('spatial_d1b_native.so', 34), inputs: Array.from({ length: 10 }, (_, i) => record('input-' + i, i + 1)) };
  const request = { action: 'spatial-d1b-oracle', gpuBudgetBytes: 8589934592, parameters: { version: 'forensic-spatial-d1b/v1', initialSha256: descriptor.inputs[0].sha256, trainingSha256: descriptor.inputs[1].sha256, historySha256: descriptor.inputs[2].sha256, firstFrameId: 'modeled-frame:1', repetitions: 10, seed: 7, controls: ['atomic-first-step', 'deterministic-first-step', 'selected-tile-native-parity', 'all-tile-warp-native-parity'] } };
  descriptor.request.sha256 = forensicHash(request); descriptor.request.byteLength = Buffer.byteLength(JSON.stringify(request));
  const tensorBytes = Buffer.from('modeled D1b opaque NPZ transport; no native numerical assertion');
  const tensors = { basename: 'd1b-tensors.npz', sha256: createHash('sha256').update(tensorBytes).digest('hex'), byteLength: tensorBytes.length };
  const criteriaCanonicalSha256 = descriptor.criteria.sha256, buildManifestCanonicalSha256 = descriptor.buildManifest.sha256;
  const report = { schema: 'forensic-spatial-d1b/v1', success: true, scientificQualification: false, trainingPerformed: false, repetitions: 10, request, requestCanonicalSha256: forensicHash(request), sourcePins: { oracle: descriptor.oracle.sha256, diagnosticExtension: descriptor.diagnosticExtension.sha256 }, criteriaCanonicalSha256, buildManifestCanonicalSha256, tensors, modeledTransport: true };
  changeReport(report);
  const extraOutputs = [{ basename: 'd1b-oracle.json', base64: Buffer.from(JSON.stringify(report)).toString('base64') }, { basename: 'd1b-tensors.npz', base64: tensorBytes.toString('base64') }];
  const outputs = extraOutputs.map(row => { const bytes = Buffer.from(row.base64, 'base64'); return { basename: row.basename, sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }; });
  const nativeDiagnostic = { module: 'spatial_d1b_native', ...structuredClone(descriptor.diagnosticExtension) };
  const probe = { schema: 'forensic-spatial-d1b-probe/v1', purpose: d1bPurpose, stage: 'd1b-observation-complete', success: true, bootstrap, runtime: structuredClone(bootstrap.runtime), cuda: { deviceCount: 1, synchronized: true }, qualification: { diagnosticExecution: true, scientificQualification: false }, d1b: { descriptor, outputs, finiteOutputs: true, nativeDiagnostic, criteriaCanonicalSha256, buildManifestCanonicalSha256 }, limitations: ['Modeled D1b transport only; no repeatability, parity or training qualification.'] };
  return { probe, extraOutputs };
}
const d1cPurpose = 'spatial-d1c-gate/v1';
function d1cFixture(f, changeReport = () => {}, gatePassed = true) {
  // Opaque transport tensors: science is validated in the pinned Python lane.
  const bootstrap = gsplatProof(), record = (name, index) => ({ path: '/private-d1c/' + name, sha256: index.toString(16).padStart(64, '0'), byteLength: 64 });
  const descriptor = { schema: 'forensic-spatial-d1c-capsule/v1', phase: 'gate', oracle: record('spatial_d1c.py', 30), bootstrap: record('spatial_gsplat_probe.py', 21), criteria: record('criteria.json', 32), buildManifest: record('build-manifest.json', 33), diagnosticExtension: record('spatial_d1c_native.so', 34), catalog: record('catalog.json', 35), scope: record('scope.json', 36), inputs: Array.from({ length: 10 }, (_, i) => record('input-' + i, i + 1)), trainingCapsules: [record('atomic.json', 40), record('deterministic.json', 41)] };
  const inputs = Array.from({ length: 8 }, (_, i) => ({ evidenceId: randomUUID(), artifactId: randomUUID(), sha256: (i + 1).toString(16).padStart(64, '0'), byteLength: 64, ordinal: i, role: i ? 'spatial-train-image' : 'spatial-training', storage: 'derived' }));
  const scope = { schema: 'forensic-spatial-d1c-scope/v1', gateCaseId: f.experiment.caseId, trainingCaseId: randomUUID(), campaigns: { atomic: randomUUID(), deterministic: randomUUID() }, training: { inputs, parameters: { policy: { version: 'gaussian-train-policy/v1', seed: 7, iterations: 1000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: .005, shDegree: 0, densification: 'disabled-v1' }, trainingSha256: inputs[0].sha256, datasetSha256: 'a'.repeat(64) } }, renderPolicies: [{ version: 'spatial-render-policy/v1', mode: 'held-out', frameIds: [2,5,8,11].map(i => 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:' + i), camera: null, background: [0,0,0] }], initialSha256: descriptor.inputs[0].sha256, maximumTrainingAttemptsPerMode: 3, maximumRenderAttemptsPerMode: 3 };
  const request = { action: 'spatial-d1c-gate', gpuBudgetBytes: 8589934592, parameters: { version: 'forensic-spatial-d1c-gate/v1', selector: 'initial-view-0' } };
  const selection = { sourceSha256: f.experiment.inputs[0].artifact.sha256, request };
  const tensorBytes = [0,1].map(i => Buffer.from('modeled D1c opaque tensor shard ' + i));
  const tensors = tensorBytes.map((bytes,i) => ({ basename: `d1c-gate-${i}.npz`, sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }));
  const criteriaCanonicalSha256 = descriptor.criteria.sha256, buildManifestCanonicalSha256 = descriptor.buildManifest.sha256;
  const report = { schema: 'forensic-spatial-d1c-gate/v1', success: true, scientificQualification: false, trainingPerformed: false, request, requestCanonicalSha256: forensicHash(request), sourcePins: { oracle: descriptor.oracle.sha256, diagnosticExtension: descriptor.diagnosticExtension.sha256 }, criteriaCanonicalSha256, buildManifestCanonicalSha256, gate: { passed: gatePassed, stopRequired: !gatePassed, checks: {} }, tensors, modeledTransport: true };
  changeReport(report);
  const extraOutputs = [{ basename: 'd1c-gate.json', base64: Buffer.from(JSON.stringify(report)).toString('base64') }, ...tensors.map((row,i) => ({ basename: row.basename, base64: tensorBytes[i].toString('base64') }))];
  const outputs = extraOutputs.map(row => { const bytes = Buffer.from(row.base64,'base64'); return { basename: row.basename, sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }; });
  const probe = { schema: 'forensic-spatial-d1c-probe/v1', purpose: d1cPurpose, stage: 'd1c-observation-complete', success: true, bootstrap, runtime: structuredClone(bootstrap.runtime), cuda: { deviceCount: 1, synchronized: true }, qualification: { diagnosticExecution: true, scientificQualification: false }, d1c: { descriptor, scope, selection, outputs, finiteOutputs: true, nativeDiagnostic: { module: 'spatial_d1c_native', ...descriptor.diagnosticExtension }, criteriaCanonicalSha256, buildManifestCanonicalSha256, gatePassed }, limitations: ['Modeled D1c gate transport only; no scientific qualification or automatic training admission.'] };
  return { probe, extraOutputs };
}
function gsplatScientificProof() {
  const proof = gsplatProof();
  // These measured scalar/vector values are copied from the preserved tiny
  // gsplat result. The surrounding transport remains modeled; no GPU is run.
  const observations = [
    { referenceMeanPixel: [17.600000381469727, 15.199999809265137], alphaCentroidPixel: [17.59916877746582, 15.20294189453125], projectionErrorPx: 4.2649611838718174e-7, centroidErrorPx: .0030570695664857385, positions: .08382081985473633, scales: 1.045752763748169, colors: .11304353177547455 },
    { referenceMeanPixel: [17.600000381469727, 15.200000762939453], alphaCentroidPixel: [17.599172592163086, 15.202945709228516], projectionErrorPx: 8.529922399520072e-7, centroidErrorPx: .0030597069447179845, positions: .08382082730531693, scales: .9991227984428406, colors: .11304351687431335 },
  ];
  observations.forEach((measured, index) => {
    const row = proof.reference.cases[index];
    for (const key of ['referenceMeanPixel', 'alphaCentroidPixel', 'projectionErrorPx', 'centroidErrorPx']) row[key] = measured[key];
    row.expectedDepthError = 9.5367431640625e-7; row.coveredPixels = 33;
    for (const key of ['positions', 'scales', 'colors']) row.gradients[key].norm = measured[key];
    row.gradients.rotations.norm = 0; row.gradients.opacities.norm = .08974035084247589;
  });
  proof.oracle.repeatedReference = structuredClone(proof.reference);
  for (const row of proof.oracle.renderObservations) { row.projectedPixel = structuredClone(proof.reference.cases[row.caseIndex].referenceMeanPixel); row.coveredPixels = 33; }
  return proof;
}
async function replaceProbe(f, s, proof, purpose = 'cuda-bootstrap/v1') {
  const bytes = Buffer.from(JSON.stringify(proof)), scratch = await storage.createAttemptScratch(f.attempt.id);
  await writeFile(path.join(scratch.outputs, 'gpu-probe.json'), bytes);
  s.manifest.outputs[0].sha256 = (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'); s.manifest.outputs[0].byteLength = bytes.length;
  if (purpose !== undefined) s.manifest.execution.probePurpose = purpose;
  if (purpose === 'cuda-bootstrap/v1') await retainCandidate(f, s, candidateReport(s));
}
function candidateReport(s) {
  const scope = s.manifest.execution.isolationProof, boot = scope.process.bootId;
  scope.participantProcesses = ['bootstrap', 'helper', 'init', 'mounter', 'analyzer'].map((role, index) => ({ role, process: { pid: 4242 + index, startTicks: 55 + index, bootId: boot } }));
  scope.terminalObservation.participantIdentities = scope.participantProcesses.map(row => ({ role: row.role, expectedProcess: structuredClone(row.process), observedProcess: null }));
  const namespaces = Object.fromEntries(['user', 'mnt', 'net', 'pid', 'pid_for_children', 'ipc'].map((name, index) => [name, `${name}:[${4026000000 + index}]`]));
  const identities = Object.fromEntries(scope.participantProcesses.map(row => [row.role, { hostPid: row.process.pid, startTicks: row.process.startTicks, NSpid: [row.process.pid, row.role === 'analyzer' ? 3 : 1], affinity: [2, 3], namespaces, scope: `0::${scope.controlGroup}` }]));
  const sourceNames = ['candidate_filter.py', 'final_filter_witness.py', 'broker_candidate.py'];
  const sources = sourceNames.map((name, index) => ({ name, byteLength: 100 + index, sha256: String(index + 1).repeat(64) }));
  const originalBundle = { schema: 'forensic-candidate-runtime/v1', root: '/fixture/installed/candidate', sources };
  const sourceBundle = { schema: originalBundle.schema, sha256: forensicHash(originalBundle), installedRoot: originalBundle.root, runtimeRoot: '/fixture/scratch/candidate-runtime', sources };
  const analyzerWait = { at: 1899999998.9, stage: 'analyzer-wait', channel: 'bootstrap', namespacePid: 3, rawWaitStatus: 0, returnCode: 0, senderCredentials: { hostPid: identities.init.hostPid, uid: 1000, gid: 1000 }, rusage: { maxRssKiB: 64, userSeconds: 0.1, systemSeconds: 0.1 } };
  const events = [], rows = ['pre-torch', 'post-cuda'].map((phase, index) => {
    const event = { action: 'deny', callerHostTid: identities.analyzer.hostPid, flags: 577, mode: 438, notificationId: '0x' + (index + 1), path: '/proc/self/task/2147483647/comm', reason: 'Requested namespace task does not exist', requestedInnerTid: 2147483647, syscall: 56 };
    events.push(event);
    const fields = { Pid: String(identities.analyzer.hostPid), Tgid: String(identities.analyzer.hostPid), Seccomp: '2', Seccomp_filters: '2', NoNewPrivs: '1', CapInh: '0000000000000000', CapPrm: '0000000000000000', CapEff: '0000000000000000', CapAmb: '0000000000000000' };
    const raw = Object.entries(fields).map(([key, value]) => `${key}:\t${value}\n`).join('');
    const identity = { hostPid: identities.analyzer.hostPid, startTicks: identities.analyzer.startTicks, namespaces, scope: identities.analyzer.scope, procInode: { device: 29, inode: 20000 } };
    return { phase, notificationId: event.notificationId, eventBefore: event, eventAfter: event, originalDenyCompleted: true, failure: null, witness: {
      schema: 'f5-external-final-seccomp/v1', phase, origin: 'trusted external proc observation', complete: true, closeError: null, notificationValidBefore: true, notificationValidAfter: true,
      identityBefore: identity, identityAfter: identity, startedMonotonic: 1 + index, endedMonotonic: 1.1 + index,
      prefilter: { Seccomp: 2, Seccomp_filters: 1 }, observed: { Seccomp: 2, Seccomp_filters: 2, NoNewPrivs: 1 },
      kernelStatus: { raw, fields, byteLength: Buffer.byteLength(raw), sha256: createHash('sha256').update(raw).digest('hex') },
      notification: event, expectedFilterSourceSha256: sources[0].sha256, sourceBinding: { sha256: sources[0].sha256, byteLength: sources[0].byteLength },
    } };
  });
  const selected = ['shmget', 'shmat', 'shmdt', 'shmctl', 'semget', 'semop', 'semtimedop', 'semctl', 'msgget', 'msgsnd', 'msgrcv', 'msgctl', 'mq_open', 'mq_unlink', 'mq_timedsend', 'mq_timedreceive', 'mq_notify', 'mq_getsetattr', 'socket', 'bind', 'listen', 'connect', 'close', 'write', 'openat', 'dup', 'dup2', 'dup3', 'fcntl', 'close_range', 'ioctl'].sort();
  const nameBytes = Buffer.from('cuda-uvmfd--1-3\0'), printedName = '"cuda-uvmfd--1-3\\0"';
  const socketRows = [
    ['socket', 'AF_UNIX, SOCK_SEQPACKET|SOCK_CLOEXEC, 0', 15],
    ['bind', `15, {sa_family=AF_UNIX, sun_path=@${printedName}}, ${3 + nameBytes.length}`, 0],
    ['listen', '15, 128', 0],
  ].map(([syscall, args, result], index) => {
    const timestamp = '1899999998.' + (400 + index);
    return { line: index + 1, endLine: index + 1, hostTid: identities.analyzer.hostPid, authoritativeThread: true, startedAt: timestamp, finishedAt: timestamp, syscall, arguments: args, returnValue: result, errnoName: null, errorText: null, rawLines: [`${identities.analyzer.hostPid} ${timestamp} ${syscall}(${args}) = ${result}`] };
  });
  const traceRaw = Buffer.from(socketRows.map(row => row.rawLines[0]).join('\n') + '\n'), traceHash = createHash('sha256').update(traceRaw).digest('hex');
  const cudaTrace = { schema: 'forensic-cuda-trace/v1', complete: true, parseComplete: true, raw: { sha256: traceHash, byteLength: traceRaw.length }, analyzerHostPid: identities.analyzer.hostPid, authoritativeThreadHostPids: [identities.analyzer.hostPid], observedHostTids: [identities.analyzer.hostPid], unattributedHostTids: [], syscallCounts: { socket: 1, bind: 1, listen: 1 }, errorSyscalls: [], ipcSyscalls: [], socketSyscalls: socketRows, uvmChains: [{ fd: 15, hostTid: identities.analyzer.hostPid, socket: socketRows[0], socketType: 524293, protocol: 0, bind: socketRows[1], address: { namespace: 'abstract-unix', nameBytesHex: nameBytes.toString('hex'), sockaddrBytes: nameBytes.length + 3, printedName }, listen: socketRows[2] }], issues: [], limitations: ['Modeled trace fixture, no actual CUDA.'] };
  return {
    schema: 'forensic-candidate-runtime-execution/v1', purpose: 'cuda-bootstrap/v1', pass: true, qualification: { spatialTraining: false, gsplat: false, heldOutEvaluation: false }, cleanupErrors: [], sourceReadErrors: [], sourceBundle,
    sourceHashes: Object.fromEntries(sources.map(row => [row.name, row.sha256])), bootstrapInitialIdentity: identities.bootstrap, helperInitialIdentity: identities.helper, initIdentity: identities.init, mounterIdentity: identities.mounter, analyzerIdentity: identities.analyzer,
    scopeIdentity: Object.fromEntries(['attemptId', 'unit', 'controlGroup', 'invocationId', 'kernel'].map(key => [key, structuredClone(scope[key])])),
    cudaTrace, cudaTraceSyscalls: selected, cudaTraceAuthority: { basis: 'pinned-analyzer-and-broker-validated-callers/v1', analyzerHostPid: identities.analyzer.hostPid, brokerCallerHostTids: [] },
    lateTrace: { targetPid: identities.analyzer.hostPid, returnCode: 0, tracerReaped: true, logsSealed: true, cleanup: [], signalsToTarget: [], argv: ['/usr/bin/strace', '-f', '-e', 'trace=' + [...selected].reverse().join(',')], logs: { 'connect-syscalls.strace': { sha256: traceHash, byteLength: traceRaw.length } } },
    retainedOutputs: [{ source: 'connect-syscalls.strace', basename: 'candidate-connect-syscalls.strace', sha256: traceHash, byteLength: traceRaw.length }],
    analyzerWait,
    helperWait: { at: 1899999998.5, stage: 'helper-wait', channel: 'helper', rawWaitStatus: 0, returnCode: 0, senderCredentials: { hostPid: identities.helper.hostPid, uid: 1000, gid: 1000 } },
    reaperWait: { at: 1899999998.95, stage: 'reaper-wait', channel: 'bootstrap', rawWaitStatus: 0, returnCode: 0, senderCredentials: { hostPid: identities.bootstrap.hostPid, uid: 1000, gid: 1000 } },
    processReturnCodes: { bootstrap: 0, helper: 0 }, validatedWaits: { analyzerWait }, runnerSettlement: structuredClone(scope.settlement), analyzerBoundary: { hostStatus: { Seccomp: '2', Seccomp_filters: '1' } },
    brokerSession: { started: true, threadAlive: false, pinsClosed: true, pinCloseAttempted: true, startFailure: null, errors: [], broker: { done: true, error: null, continueUsed: false, authority: 'same-analyzer-TGID-only', maxEvents: 512, maxTasks: 64, hostPid: identities.analyzer.hostPid, startTicks: identities.analyzer.startTicks, events }, finalFilterWitnesses: { complete: true, configuredPhases: ['pre-torch', 'post-cuda'], rows } },
  };
}
async function retainCandidate(f, s, report) {
  report.validatedWaits.helperWait = structuredClone(report.helperWait); report.validatedWaits.reaperWait = structuredClone(report.reaperWait);
  const bytes = Buffer.from(JSON.stringify(report)), scratch = await storage.createAttemptScratch(f.attempt.id), sha256 = createHash('sha256').update(bytes).digest('hex');
  await writeFile(path.join(scratch.outputs, 'candidate-runtime.json'), bytes);
  const traceBytes = Buffer.from(report.cudaTrace.socketSyscalls.map(row => row.rawLines.join('\n')).join('\n') + '\n');
  await writeFile(path.join(scratch.outputs, 'candidate-connect-syscalls.strace'), traceBytes);
  s.manifest.outputs = s.manifest.outputs.filter(row => row.basename !== 'candidate-connect-syscalls.strace');
  s.manifest.outputs.push({ basename: 'candidate-connect-syscalls.strace', role: 'other', sha256: createHash('sha256').update(traceBytes).digest('hex'), byteLength: traceBytes.length });
  s.manifest.outputs = s.manifest.outputs.filter(row => row.basename !== 'candidate-runtime.json');
  s.manifest.outputs.push({ basename: 'candidate-runtime.json', role: 'analysis-report', sha256, byteLength: bytes.length });
  s.manifest.execution.network = 'private-netns-local-unix-only';
  s.manifest.execution.candidateRuntime = { schema: report.schema, purpose: report.purpose, reportSha256: sha256, reportBasename: 'candidate-runtime.json', sourceBundleSha256: report.sourceBundle.sha256, analyzerWait: structuredClone(report.analyzerWait), pass: report.pass, broaderQualification: false };
  syncTerminal(s.manifest);
}

async function admit(existingCase, sourceBytes) {
  const c = existingCase ?? store.createForensicCase({ title: 'Isolated GPU worker fixture' });
  const e = await store.acquireEvidence({ caseId: c.id, originalFilename: 'opaque-control', declaredMime: null, sourceMethod: 'cockpit-control', ...application }, (async function* () { yield sourceBytes ?? Buffer.from('qualification input never granted to GPU probe'); })());
  return worker.admitForensicExperiment({ caseId: c.id, evidenceId: e.id, analyzerId: analyzer.id, idempotencyKey: randomUUID() }, { registry, identity: async () => application, wake() {} });
}
function claim() {
  const workerName = 'gpu-forensics-fixture', owner = randomUUID(), generation = jobs.bootWorkerGeneration(workerName);
  const context = { workerName, owner, generation, leaseMs: 60000 }; const job = jobs.claimNextGpuJob(context); assert.ok(job); return { job, context };
}
async function serviceFixture(f) {
  const scratch = await storage.createAttemptScratch(f.attempt.id), bytes = Buffer.from(JSON.stringify(probeProof()));
  await writeFile(path.join(scratch.outputs, 'gpu-probe.json'), bytes);
  const resources = f.experiment.resources;
  const manifest = { schema: 'forensics-result/v1', attemptId: f.attempt.id, specSha256: f.experiment.specSha256, analyzer,
    inputs: f.experiment.inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal })),
    outputs: [{ basename: 'gpu-probe.json', role: 'analysis-report', sha256: (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }], findings: [], limitations: ['Synthetic service; actual store/worker/adoption owners.'], completion: 'complete',
    execution: { isolation: 'landlock-seccomp-gpu-sibling/v1', network: 'denied', error: null, resources, runtimeEntropy: structuredClone(runtimeEntropy),
      isolationProof: { schema: 'forensic-gpu-scope/v1', attemptId: f.attempt.id, unit: `zb-forensics-gpu-${f.attempt.id}.scope`, process: { pid: 4242, startTicks: 55, bootId: '19000000-0000-4000-8000-000000000001' }, phase: 'settled', controlGroup: `/user.slice/user-1000.slice/user@1000.service/app.slice/zb-forensics-gpu-${f.attempt.id}.scope`, invocationId: 'c'.repeat(32), kernel: { memoryMaxBytes: resources.ramBytes, memorySwapMaxBytes: 0, maxTasks: resources.gpuProfile.maxTasks, runtimeMaxUsec: resources.timeoutSeconds * 1000000 }, deviceBudgetEnforcement: 'application telemetry and guardian watchdog; no kernel VRAM cap claimed', resourcesObserved: { samples: 2, minimumObservedHostAvailableBytes: 32 * 1024 ** 3, fixture: true }, settlement: { checkedAt: 1900000000, processAbsent: true, cgroupEmpty: true, deviceContextAbsent: true } } } };
  const scope = manifest.execution.isolationProof;
  scope.terminalObservation = { observedAt: 1899999999.5, manager: { LoadState: 'not-found', ActiveState: 'inactive', ControlGroup: '', InvocationID: '' }, processIdentity: null, cgroupEvents: null, deviceProcessIds: [], scopeMissing: true, settled: true };
  scope.resourcesObserved = { samples: 2, firstObservedAt: 1899999998.1, lastObservedAt: 1899999998.5, hostAvailableBytes: 32 * 1024 ** 3, minimumObservedHostAvailableBytes: 32 * 1024 ** 3 };
  const hierarchy = []; let ancestor = '/sys/fs/cgroup' + scope.controlGroup;
  while (true) { hierarchy.push({ path: ancestor, state: ancestor.endsWith('.scope') ? 'missing' : 'present', cpus: ancestor.endsWith('.scope') ? null : [2, 3, 4, 5] }); if (ancestor === '/sys/fs/cgroup') break; ancestor = ancestor.slice(0, ancestor.lastIndexOf('/')); }
  scope.cpuAllocation = { schema: 'forensic-cpu-allocation/v1', status: 'resolved', cgroupVersion: 2, scopePath: scope.controlGroup, processId: scope.process.pid, requestedCount: resources.threads, hierarchy,
    processAffinity: { source: 'sched_getaffinity', state: 'present', cpus: [2, 3, 4] }, systemdAffinity: null, source: hierarchy[1].path + '/cpuset.cpus.effective', authority: 'kernel-cgroup-and-process-intersection', effectiveCpus: [2, 3, 4], effectiveCount: 3, selectedCpus: [2, 3], appliedCpus: [2, 3], appliedCount: 2, reason: null };
  scope.terminalExecution = { schema: 'forensic-process-terminal/v1', attemptId: f.attempt.id, specSha256: f.experiment.specSha256, launch: { spawnedPid: scope.process.pid, requestedAt: 1899999998, gateReleasedAt: 1899999998.2, process: structuredClone(scope.process) }, policies: structuredClone(resources), exit: { observedAt: 1899999999, returnCode: 0, exitCode: 0, signal: null }, lastValidSample: structuredClone(scope.resourcesObserved), accounting: { status: 'sampled', error: null }, scope: null, guardianIntervention: null, cleanupError: null, classification: 'process-succeeded', error: null };
  syncTerminal(manifest);
  const calls = []; let cancelled = false;
  return { manifest, calls, async service(r) {
    calls.push(r.action); assert.equal(r.attemptId, f.attempt.id);
    if (r.action === 'qualify') {
      const sealed = store.getForensicReceipt(f.attempt.id); assert.ok(sealed, 'qualification must follow real sealed receipt');
      assert.equal(r.receiptSha256, sealed.receiptSha256); assert.equal(r.resultManifestSha256, forensicHash(manifest));
      return { qualified: true, attemptId: r.attemptId, receiptSha256: r.receiptSha256, resultManifestSha256: r.resultManifestSha256 };
    }
    if (r.action === 'cancel') { cancelled = true; failManifest(manifest, 'cancelled'); }
    return { attemptId: f.attempt.id, leaseToken: r.leaseToken, specSha256: f.experiment.specSha256, status: cancelled ? 'cancelled' : r.action === 'execute' ? 'running' : 'succeeded', manifest: r.action === 'execute' ? null : manifest };
  } };
}
function syncTerminal(manifest) {
  const scope = manifest.execution.isolationProof, terminal = scope.terminalExecution;
  const { terminalExecution: _, ...snapshot } = scope; terminal.scope = structuredClone(snapshot);
  manifest.execution.commands = [{ returnCode: terminal.exit.returnCode, gpuScope: structuredClone(snapshot), terminal: structuredClone(terminal) }];
}
function failManifest(manifest, code) {
  manifest.completion = 'failed'; manifest.outputs = []; manifest.execution.error = { code, message: 'Synthetic observed terminal outcome' };
  const scope = manifest.execution.isolationProof, terminal = scope.terminalExecution;
  terminal.error = structuredClone(manifest.execution.error); terminal.exit = { observedAt: 1899999999, returnCode: 7, exitCode: 7, signal: null };
  terminal.classification = ({ 'gpu-memory-refused': 'resource-refused', 'gpu-accounting-unavailable': 'monitoring-failed', 'parser-failed': 'process-failed', cancelled: 'cancelled', timeout: 'timeout' })[code] ?? 'unknown-execution-failure';
  if (code === 'gpu-memory-refused') {
    scope.resourcesObserved.hostAvailableBytes = 7 * 1024 ** 3; scope.resourcesObserved.minimumObservedHostAvailableBytes = 7 * 1024 ** 3; terminal.lastValidSample = structuredClone(scope.resourcesObserved);
    terminal.guardianIntervention = { at: 1899999998.7, reason: code, action: 'stop-scope-and-kill-exact', evidence: { observedHostAvailableBytes: 7 * 1024 ** 3, floorBytes: 8 * 1024 ** 3, sampleObservedAt: scope.resourcesObserved.lastObservedAt } };
  } else if (code === 'gpu-accounting-unavailable') {
    terminal.accounting = { status: 'live-monitoring-unavailable', error: { type: 'FileNotFoundError', message: 'Scope accounting unavailable while child remains live' } };
    terminal.guardianIntervention = { at: 1899999998.7, reason: code, action: 'stop-scope-and-kill-exact', evidence: { accounting: structuredClone(terminal.accounting) } };
  } else if (code === 'parser-failed') terminal.accounting = { status: 'scope-disappeared-after-exit', error: { type: 'FileNotFoundError', message: 'Child exited before final sample' } };
  else if (code === 'cancelled') terminal.guardianIntervention = { at: 1899999998.7, reason: code, action: 'stop-scope-and-kill-exact', evidence: { cancelObserved: true } };
  if (code === 'timeout') terminal.guardianIntervention = { at: 1899999998.7, reason: code, action: 'stop-scope-and-kill-exact', evidence: { elapsedSeconds: manifest.execution.resources.timeoutSeconds + 1, timeoutSeconds: manifest.execution.resources.timeoutSeconds } };
  syncTerminal(manifest);
}
const overrides = service => ({ service, registry, prepare: async () => { throw new Error('GPU must never borrow CPU preparation'); }, prepareGpu: async () => ({ requirementId: 'bounded-forensic-gpu-v1', fixture: true }), pollMs: 1, sleep: async () => {} });
test('GPU spec v2 uses existing one worker; qualification follows real adoption and receipt seal', async () => {
  const f = await admit(); assert.equal(f.experiment.schema, 'forensic-experiment/v2'); assert.deepEqual(parseExperimentSpec(f.experiment), f.experiment);
  for (const mutate of [v => v.schema = 'forensic-experiment/v1', v => v.resources.gpu = false, v => v.resources.gpuProfile.maxTasks++]) {
    const bad = structuredClone(f.experiment); mutate(bad); const { specSha256: _, ...material } = bad; bad.specSha256 = forensicHash(material);
    assert.throws(() => parseExperimentSpec(bad));
  }
  const { job, context } = claim(), s = await serviceFixture(f); await worker.runForensicAnalysisJob(job, context, overrides(s.service));
  assert.deepEqual(s.calls, ['execute', 'status', 'qualify']); assert.equal(jobs.getJob(job.id).status, 'succeeded');
  assert.equal(jobs.getJob(job.id).result.gpuQualification.receiptSha256, store.getForensicReceipt(f.attempt.id).receiptSha256);
  const exported = await exportForensicReceipt(f.attempt.id, { includeOriginals: true });
  const verified = spawnSync('python3', ['-B', 'scripts/verify-forensic-bundle.py', path.join(storage.forensicRoots().exports, exported.id + '.tar'), '--expected-sha256', exported.sha256], { encoding: 'utf8', timeout: 5000 });
  assert.equal(verified.status, 0, verified.stderr);
});
test('limited CUDA bootstrap seals actual adopted proof without spatial qualification, including receipt recovery', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), proof = bootstrapProof();
  await replaceProbe(f, s, proof);
  await worker.runForensicAnalysisJob(job, context, overrides(s.service));
  assert.deepEqual(s.calls, ['execute', 'status']); assert.equal(jobs.getJob(job.id).status, 'succeeded');
  const receipt = store.getForensicReceipt(f.attempt.id);
  assert.equal(receipt.completion, 'complete'); assert.equal(receipt.execution.gpuProbePurpose, 'cuda-bootstrap/v1');
  assert.equal(jobs.getJob(job.id).result.gpuQualification.qualified, false);
  assert.deepEqual(JSON.parse((await storage.readArtifactBytes(receipt.outputs[0], 1024 * 1024)).toString()), proof);
  const frozenReceipt = receipt.receiptSha256;
  // Model lost final job acknowledgement after the immutable receipt was sealed.
  cockpitDb().prepare("UPDATE cockpit_jobs SET status='running', lease_expires_at='2000-01-01T00:00:00.000Z', finished_at=NULL WHERE id=?").run(job.id);
  const next = { ...context, owner: randomUUID(), generation: jobs.bootWorkerGeneration(context.workerName) };
  const reclaimed = jobs.claimNextGpuJob(next); assert.equal(reclaimed.id, job.id);
  const unexpected = [];
  await worker.runForensicAnalysisJob(reclaimed, next, overrides(async request => { unexpected.push(request.action); throw new Error('Sealed limited proof needs no service action'); }));
  assert.deepEqual(unexpected, []); assert.equal(store.getForensicReceipt(f.attempt.id).receiptSha256, frozenReceipt);
  assert.equal(jobs.getJob(job.id).status, 'succeeded'); assert.equal(jobs.getJob(job.id).result.gpuQualification.qualified, false);
});
async function compactProduced(s, { large = false, missingChain = false, annotated = false, runtimeFailed = false, probe = bootstrapProof(), pythonFloatScience = false, extraOutputs } = {}) {
  const report = candidateReport(s);
  report.schema = 'forensic-candidate-runtime-execution/v3'; report.runtimeSucceeded = true; report.purpose = probe.purpose; report.qualification = structuredClone(probe.qualification);
  if ([d1Purpose, d1bPurpose, d1cPurpose].includes(probe.purpose)) report[probe.purpose === d1Purpose ? 'd1Limits' : probe.purpose === d1bPurpose ? 'd1bLimits' : 'd1cLimits'] = Object.fromEntries([['bootstrap', report.bootstrapInitialIdentity.hostPid], ['analyzer', report.analyzerIdentity.hostPid]].map(([role, hostPid]) => [role, { hostPid, source: `/proc/${hostPid}/limits`, sha256: 'e'.repeat(64), values: { 0: [120, 120], 1: [33554432, 33554432], 4: [0, 0], 7: [128, 128], 9: [1099511627776, 1099511627776] } }]));
  report.guardianFinalClassification = { classification: 'process-succeeded', error: null, intervention: null };
  if (runtimeFailed) {
    report.runtimeSucceeded = false; report.analyzerWait.rawWaitStatus = 1792; report.analyzerWait.returnCode = 7;
    report.validatedWaits.analyzerWait = structuredClone(report.analyzerWait);
    const terminal = s.manifest.execution.isolationProof.terminalExecution;
    report.guardianFinalClassification = { classification: terminal.classification, error: terminal.error, intervention: terminal.guardianIntervention };
  }
  report.lateTrace.tracerPid = 5000; report.lateTrace.retainedCleanupAuthority = false;
  report.validatedWaits.helperWait = structuredClone(report.helperWait); report.validatedWaits.reaperWait = structuredClone(report.reaperWait);
  const routine = `${report.analyzerIdentity.hostPid} 1899999998.300 openat(AT_FDCWD, "/missing-cache-file", O_RDONLY) = -1 ENOENT (No such file or directory)\n`;
  let traceUtf8 = (large ? routine.repeat(40000) : '') + (missingChain ? '' : report.cudaTrace.socketSyscalls.map(row => row.rawLines.join('\n')).join('\n') + '\n') + `2530715 1899999998.800 +++ exited with 0 +++\n${report.analyzerIdentity.hostPid} 1899999998.850 +++ exited with 0 +++\n`;
  if (annotated) traceUtf8 = traceUtf8.replace('= 15\n', '= 15<UNIX:[123]>\n').replace('bind(15,', 'bind(15<UNIX:[123]>,').replace('listen(15,', 'listen(15<UNIX:[123]>,') + `${report.analyzerIdentity.hostPid} 1899999998.900 shmat(7, NULL, 0) = 0x1000\n`;
  report.lateTrace.logs['connect-syscalls.strace'] = { sha256: createHash('sha256').update(traceUtf8).digest('hex'), byteLength: Buffer.byteLength(traceUtf8) };
  let input = JSON.stringify({ report, traceUtf8, probe, ...(extraOutputs ? { extraOutputs } : {}) });
  // Preserve actual Python science-zero representation in this producer bridge;
  // do not transform integer policy/identity fields such as absoluteTolerance.
  if (pythonFloatScience) input = input.replaceAll('\"angleRadians\":0,', '\"angleRadians\":0.0,').replaceAll('\"center\":[0,0,0]', '\"center\":[0.0,0.0,0.0]').replaceAll('\"norm\":0}', '\"norm\":0.0}');
  const child = spawnSync('python3', ['-B', 'forensics-server/tests/test_spatial_candidate_driver.py', '--export-report'], { input, encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 ** 2 });
  assert.equal(child.status, 0, child.stderr);
  const produced = JSON.parse(child.stdout); assert.equal(produced.scope, 'actual Python serializer/retainer with modeled report; no native execution');
  return produced;
}
async function installCompactProduced(f, s, produced) {
  const scratch = await storage.createAttemptScratch(f.attempt.id); s.manifest.outputs = [];
  for (const output of produced.outputs) {
    assert.ok(['gpu-probe.json', 'candidate-terminal-status.json', 'candidate-runtime.json', 'candidate-connect-syscalls.strace', ...(produced.summary.purpose === d1Purpose ? ['d1-oracle.json', 'd1-tensors.npz'] : produced.summary.purpose === d1bPurpose ? ['d1b-oracle.json', 'd1b-tensors.npz'] : produced.summary.purpose === d1cPurpose ? ['d1c-gate.json', 'd1c-gate-0.npz', 'd1c-gate-1.npz'] : [])].includes(output.basename));
    const bytes = Buffer.from(output.base64, 'base64'); await writeFile(path.join(scratch.outputs, output.basename), bytes);
    s.manifest.outputs.push({ basename: output.basename, role: output.basename.endsWith('.json') ? 'analysis-report' : 'other', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length });
  }
  s.manifest.execution.probePurpose = produced.summary.purpose;
  if (['gsplat-bootstrap/v1', d1Purpose, d1bPurpose, d1cPurpose].includes(produced.summary.purpose)) { s.manifest.execution.gsplatIdentity = structuredClone(gsplatIdentity); s.manifest.execution.gsplatReferenceProbeSha256 = 'd'.repeat(64); }
  if (produced.summary.purpose === d1Purpose) s.manifest.execution.d1Descriptor = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'gpu-probe.json').base64, 'base64')).d1.descriptor;
  if (produced.summary.purpose === d1bPurpose) s.manifest.execution.d1bDescriptor = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'gpu-probe.json').base64, 'base64')).d1b.descriptor;
  if (produced.summary.purpose === d1cPurpose) { const d = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'gpu-probe.json').base64, 'base64')).d1c; s.manifest.execution.d1cDescriptor = d.descriptor; s.manifest.execution.d1cScope = d.scope; s.manifest.execution.d1cSelection = d.selection; s.manifest.execution.gpuHost = { modeled: true, kernel: 'fixture-kernel' }; }
  s.manifest.execution.network = 'private-netns-local-unix-only'; s.manifest.execution.candidateRuntime = produced.summary;
  syncTerminal(s.manifest); s.manifest.execution.commands[0].evidenceClassification = structuredClone(produced.summary.evidenceClassification);
}
function qualificationIndexHash(report, summary) {
  return summary.schema === 'forensic-candidate-runtime-execution/v3' ? canonicalIndexSha256(report.qualificationEventIndex) : forensicHash(report.qualificationEventIndex);
}
function changeProducedReport(produced, mutate) {
  const item = produced.outputs.find(row => row.basename === 'candidate-runtime.json'), report = JSON.parse(Buffer.from(item.base64, 'base64'));
  mutate(report, produced.summary); const bytes = Buffer.from(JSON.stringify(report)); item.base64 = bytes.toString('base64'); produced.summary.reportSha256 = createHash('sha256').update(bytes).digest('hex');
}
function changeProducedGsplatProof(produced, mutate) {
  const item = produced.outputs.find(row => row.basename === 'gpu-probe.json'), proof = JSON.parse(Buffer.from(item.base64, 'base64'));
  mutate(proof); const bytes = Buffer.from(JSON.stringify(proof)); item.base64 = bytes.toString('base64');
  // An attacker can recompute output/report hashes. Rebind the exact modeled
  // index pointers so the consumer's numerical/identity guard is reached.
  changeProducedReport(produced, (report, summary) => {
    for (const event of report.qualificationEventIndex.events) {
      if (event.provenance.artifact?.basename === 'gpu-probe.json') event.provenance.artifact = { basename: 'gpu-probe.json', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length };
      if (event.event === 'gsplat-repeatability') event.observation = structuredClone(proof.oracle.repeatability);
    }
    summary.qualificationIndexSha256 = qualificationIndexHash(report, summary);
  });
}
function indexEncodingFromPython(produced, { legacy = false } = {}) {
  // Parse the producer's original bytes in Python, retaining its actual 0.0
  // science values. This checks the real encoder, not a reimplementation.
  const report = produced.outputs.find(row => row.basename === 'candidate-runtime.json');
  const child = spawnSync('python3', ['-B', '-c', `
import base64, hashlib, json, sys
sys.path.insert(0, 'forensics-server')
from index_canonical import canonical_index_bytes
from protocol import canonical
request = json.load(sys.stdin)
report = json.loads(base64.b64decode(request['report']))
index = report['qualificationEventIndex']
if request['legacy']:
    report['schema'] = 'forensic-candidate-runtime-execution/v2'
    index['schema'] = index['schema'].replace('/v2', '/v1')
    index['indexVersion'] = index['indexVersion'].replace('/v2', '/v1')
    del index['canonicalizationVersion']
encoded = canonical_index_bytes(index)
old = canonical(index).encode('utf-8')
raw = json.dumps(report, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()
print(json.dumps({'bytes':base64.b64encode(encoded).decode(), 'sha256':hashlib.sha256(encoded).hexdigest(), 'legacySha256':hashlib.sha256(old).hexdigest(), 'report':base64.b64encode(raw).decode()}))
`], { input: JSON.stringify({ report: report.base64, legacy }), encoding: 'utf8', timeout: 10000, maxBuffer: 4 * 1024 ** 2 });
  assert.equal(child.status, 0, child.stderr); return JSON.parse(child.stdout);
}
function asLegacyCompact(produced) {
  const encoded = indexEncodingFromPython(produced, { legacy: true });
  produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64 = encoded.report;
  produced.summary.schema = 'forensic-candidate-runtime-execution/v2'; delete produced.summary.qualificationIndexCanonicalization;
  produced.summary.reportSha256 = createHash('sha256').update(Buffer.from(encoded.report, 'base64')).digest('hex');
  produced.summary.qualificationIndexSha256 = encoded.legacySha256;
  return encoded;
}
function setModeledEvidenceFault(produced, category) {
  const code = { B: 'TRACE_SCAN_INCOMPLETE', D: 'TRACE_PARSER_FAILED', E: 'EVIDENCE_ARCHIVE_FAILED' }[category];
  changeProducedReport(produced, (report, summary) => {
    const cause = { schema: 'forensic-cuda-evidence-classification/v1', category, status: { B: 'runtime-succeeded-trace-incomplete', D: 'parser-failed', E: 'evidence-archive-failed' }[category], code, runtimeSucceeded: true, traceScannedCompletely: false, evidenceComplete: false, parserError: category === 'D' ? { type: 'ValueError', message: 'Modeled parser fault' } : null, archiveError: category === 'E' ? { type: 'OSError', message: 'Modeled final report write failure' } : null };
    report.pass = false; report.cudaTrace.completeScan = false; report.cudaTrace.complete = false; report.cudaTrace.parseComplete = false; report.cudaTrace.status = code; report.cudaTrace.raw.sha256 = null;
    report.qualificationEventIndex.complete = false; report.qualificationEventIndex.fullTraceScanned = false;
    report.evidenceClassification = structuredClone(cause); summary.pass = false; summary.evidenceClassification = cause; summary.qualificationIndexSha256 = qualificationIndexHash(report, summary);
  });
  if (category === 'E') { produced.summary.reportSha256 = null; produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64 = Buffer.from('{partial').toString('base64'); }
  return code;
}
async function classifiedProduced(s, category) {
  if (category === 'A') {
    failManifest(s.manifest, 'parser-failed');
    return compactProduced(s, { runtimeFailed: true });
  }
  const produced = await compactProduced(s);
  if (category !== 'C') {
    const code = setModeledEvidenceFault(produced, category);
    s.manifest.completion = 'failed'; s.manifest.execution.error = { code, message: 'Modeled evidence fault' };
  }
  return produced;
}
async function consumeProduced(implementation, f, s, produced, job, context) {
  await installCompactProduced(f, s, produced);
  await implementation.runForensicAnalysisJob(job, context, overrides(async request => {
    const reply = await s.service(request);
    return request.action === 'status' && s.manifest.completion === 'failed' ? { ...reply, status: 'failed' } : reply;
  }));
  const receipt = store.getForensicReceipt(f.attempt.id);
  assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  return receipt;
}
async function workerWithoutGuard(guard, replacement = 'false') {
  const { readFile } = await import('node:fs/promises'), ts = (await import('typescript')).default;
  const source = await readFile(new URL('../lib/forensics/execution-server.ts', import.meta.url), 'utf8'), dependencies = { 'server-only': {} };
  for (const match of source.matchAll(/from "([^"]+)";/g)) { const name = match[1]; dependencies[name] = await import(name.startsWith('./') ? '@/lib/forensics/' + name.slice(2) : name); }
  assert.equal(source.split(guard).length, 2, 'Mutation must remove exactly the intended guard');
  const compiled = ts.transpileModule(source.replace(guard, replacement), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }), altered = {};
  new Function('require', 'exports', compiled.outputText)(name => dependencies[name], altered);
  return altered;
}
test('actual Python gsplat scientific floats have identical versioned bytes and seal without qualification', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
  const produced = await compactProduced(s, { probe: gsplatScientificProof(), pythonFloatScience: true });
  assert.equal(produced.summary.evidenceClassification.category, 'C');
  const raw = Buffer.from(produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64, 'base64');
  assert.match(raw.toString(), /"angleRadians":0\.0[,}]/); assert.match(raw.toString(), /4\.2649611838718174e-07/);
  const report = JSON.parse(raw), index = report.qualificationEventIndex, python = indexEncodingFromPython(produced);
  assert.equal(produced.summary.schema, 'forensic-candidate-runtime-execution/v3');
  assert.equal(produced.summary.qualificationIndexCanonicalization, INDEX_CANONICAL_VERSION);
  assert.equal(index.canonicalizationVersion, INDEX_CANONICAL_VERSION);
  assert.deepEqual(Buffer.from(canonicalIndexBytes(index)), Buffer.from(python.bytes, 'base64'));
  assert.equal(canonicalIndexSha256(index), python.sha256); assert.equal(produced.summary.qualificationIndexSha256, python.sha256);
  assert.notEqual(python.legacySha256, forensicHash(index), 'Fixture must reproduce the old Python/JS numeric mismatch');
  const before = structuredClone(report.qualificationEventIndex);
  const receipt = await consumeProduced(worker, f, s, produced, job, context);
  assert.equal(receipt.completion, 'complete', JSON.stringify(receipt.findings));
  assert.deepEqual(report.qualificationEventIndex, before); assert.equal(receipt.execution.gpuProbePurpose, 'gsplat-bootstrap/v1');
  assert.equal(jobs.getJob(job.id).result.gpuQualification.qualified, false);
});
test('legacy v2 CUDA integer-valued kernel evidence retains its old reader and hash', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s);
  asLegacyCompact(produced);
  const report = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64, 'base64'));
  assert.deepEqual(report.qualificationEventIndex.events[4].observation.output, [1, 2, 5, 10]);
  assert.equal(produced.summary.qualificationIndexSha256, forensicHash(report.qualificationEventIndex));
  const receipt = await consumeProduced(worker, f, s, produced, job, context);
  assert.equal(receipt.completion, 'complete', JSON.stringify(receipt.findings));
  assert.equal(receipt.execution.service.candidateRuntime.schema, 'forensic-candidate-runtime-execution/v2');
  assert.equal(receipt.execution.service.candidateRuntime.qualificationIndexCanonicalization, undefined);
});
test('legacy gsplat scientific mismatch is not silently retried with the new algorithm', async () => {
  for (const newHash of [false, true]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s, { probe: gsplatScientificProof(), pythonFloatScience: true });
    asLegacyCompact(produced);
    const report = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64, 'base64'));
    assert.notEqual(produced.summary.qualificationIndexSha256, forensicHash(report.qualificationEventIndex));
    if (newHash) produced.summary.qualificationIndexSha256 = canonicalIndexSha256(report.qualificationEventIndex);
    const receipt = await consumeProduced(worker, f, s, produced, job, context);
    assert.equal(receipt.completion, 'failed'); assert.equal(receipt.execution.service?.candidateRuntime, undefined);
  }
});
test('legacy v1 failed candidate evidence keeps its historical reader while unknown failure versions refuse', async () => {
  for (const version of ['v1', 'v999']) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
    await replaceProbe(f, s, bootstrapProof());
    const outputs = structuredClone(s.manifest.outputs); failManifest(s.manifest, 'parser-failed'); s.manifest.outputs = outputs;
    s.manifest.execution.candidateRuntime.schema = `forensic-candidate-runtime-execution/${version}`;
    s.manifest.execution.candidateRuntime.pass = false;
    const summary = structuredClone(s.manifest.execution.candidateRuntime);
    await worker.runForensicAnalysisJob(job, context, overrides(async request => { const reply = await s.service(request); return request.action === 'status' ? { ...reply, status: 'failed' } : reply; }));
    const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'failed');
    assert.equal(Boolean(receipt.execution.service?.candidateRuntime), version === 'v1');
    if (version === 'v1') assert.deepEqual(receipt.execution.service.candidateRuntime, summary);
    assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('v3 summary algorithm is mandatory across success and all retained failure categories', async () => {
  for (const category of ['A', 'B', 'C', 'D', 'E']) for (const change of ['valid', 'missing', 'unknown', 'downgrade']) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await classifiedProduced(s, category);
    if (change === 'missing') delete produced.summary.qualificationIndexCanonicalization;
    if (change === 'unknown') produced.summary.qualificationIndexCanonicalization = 'forensic-index-canonical/v999';
    if (change === 'downgrade') produced.summary.schema = 'forensic-candidate-runtime-execution/v2';
    const receipt = await consumeProduced(worker, f, s, produced, job, context);
    assert.equal(receipt.completion, category === 'C' && change === 'valid' ? 'complete' : 'failed', `${category}/${change}`);
    assert.equal(Boolean(receipt.execution.service?.candidateRuntime), change === 'valid', `${category}/${change}: failure must not adopt an invalid summary`);
    if (change === 'valid') assert.deepEqual(receipt.execution.service.candidateRuntime, produced.summary);
  }
});
test('v3 present indexes reject missing versions, downgraded schemas and legacy digests before runtime-failed early return', async () => {
  for (const category of ['A', 'B', 'C', 'D']) for (const change of ['missing', 'unknown', 'downgrade', 'legacy-hash']) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await classifiedProduced(s, category);
    changeProducedReport(produced, (report, summary) => {
      const index = report.qualificationEventIndex;
      if (change === 'missing') delete index.canonicalizationVersion;
      if (change === 'unknown') index.canonicalizationVersion = 'forensic-index-canonical/v999';
      if (change === 'downgrade') { index.schema = index.schema.replace('/v2', '/v1'); index.indexVersion = index.indexVersion.replace('/v2', '/v1'); delete index.canonicalizationVersion; }
      summary.qualificationIndexSha256 = change === 'legacy-hash' ? forensicHash(index) : canonicalIndexSha256(index);
    });
    const receipt = await consumeProduced(worker, f, s, produced, job, context);
    assert.equal(receipt.completion, 'failed', `${category}/${change}`);
    assert.equal(receipt.execution.service?.candidateRuntime, undefined, `${category}/${change}: failed is not proof of rejection unless service evidence was refused`);
  }
});
test('removing version or digest guards adopts malformed failed evidence while runtime failure stays failed', async () => {
  for (const [category, guard, replacement] of [['A', 'summary.qualificationIndexSha256 !== canonicalIndexSha256(value)) throw new ForensicError("Canonical qualification index byte identity differs.")', 'false) throw new ForensicError("Canonical qualification index byte identity differs.")'], ['E', 'summary.qualificationIndexCanonicalization !== INDEX_CANONICAL_VERSION', 'false']]) {
    const altered = await workerWithoutGuard(guard, replacement), accepted = [];
    for (const implementation of [worker, altered]) {
      const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await classifiedProduced(s, category);
      if (category === 'A') produced.summary.qualificationIndexSha256 = 'f'.repeat(64);
      else produced.summary.qualificationIndexCanonicalization = 'forensic-index-canonical/v999';
      const receipt = await consumeProduced(implementation, f, s, produced, job, context);
      assert.equal(receipt.completion, 'failed'); accepted.push(Boolean(receipt.execution.service?.candidateRuntime));
    }
    assert.deepEqual(accepted, [false, true], guard);
  }
});
test('actual Python compact producer verifies a trace above the old full-read bound and never qualifies training', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
  const produced = await compactProduced(s, { large: true });
  assert.equal(produced.summary.evidenceClassification.category, 'C');
  const raw = Buffer.from(produced.outputs.find(row => row.basename.endsWith('.strace')).base64, 'base64'); assert.ok(raw.length > 4 * 1024 ** 2);
  const report = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64, 'base64'));
  assert.deepEqual(report.cudaTrace.unattributedHostTids, [2530715]); assert.ok(JSON.stringify(report.cudaTrace).length < 10000);
  await installCompactProduced(f, s, produced); await worker.runForensicAnalysisJob(job, context, overrides(s.service));
  const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'complete', JSON.stringify(receipt.findings));
  assert.equal(receipt.execution.gpuProbePurpose, 'cuda-bootstrap/v1'); assert.equal(s.calls.includes('qualify'), false); assert.equal(jobs.getJob(job.id).result.gpuQualification.qualified, false);
  const retained = receipt.outputs.find(row => row.sha256 === produced.summary.reportSha256); assert.ok(retained);
  assert.deepEqual(await storage.readArtifactBytes(retained, 4 * 1024 ** 2), Buffer.from(produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64, 'base64'));
});
test('actual gsplat producer seals sixteen source-bound execution events and never enables training on success or recovery', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s, { probe: gsplatProof() });
  assert.equal(produced.summary.evidenceClassification.category, 'C');
  const report = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64, 'base64'));
  assert.equal(report.qualificationEventIndex.schema, 'forensic-gsplat-qualification-index/v2'); assert.equal(report.qualificationEventIndex.requiredEvents.length, 16);
  assert.equal(report.qualificationEventIndex.events[4].observation.basis, 'successful synchronized gsplat projection and rasterization'); assert.equal(report.qualificationEventIndex.events[4].observation.input, undefined);
  await installCompactProduced(f, s, produced); await worker.runForensicAnalysisJob(job, context, overrides(s.service));
  const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'complete', JSON.stringify(receipt.findings)); assert.equal(receipt.execution.gpuProbePurpose, 'gsplat-bootstrap/v1'); assert.equal(s.calls.includes('qualify'), false);
  assert.deepEqual(receipt.execution.service.gsplatIdentity, gsplatIdentity); assert.equal(jobs.getJob(job.id).result.gpuQualification.qualified, false);
  cockpitDb().prepare("UPDATE cockpit_jobs SET status='running', lease_expires_at='2000-01-01T00:00:00.000Z', finished_at=NULL WHERE id=?").run(job.id);
  const next = { ...context, owner: randomUUID(), generation: jobs.bootWorkerGeneration(context.workerName) }, reclaimed = jobs.claimNextGpuJob(next); assert.equal(reclaimed.id, job.id);
  const unexpected = []; await worker.runForensicAnalysisJob(reclaimed, next, overrides(async request => { unexpected.push(request.action); throw new Error('Sealed gsplat bootstrap needs no further service action'); }));
  assert.deepEqual(unexpected, []); assert.equal(jobs.getJob(job.id).status, 'succeeded'); assert.equal(store.getForensicReceipt(f.attempt.id).receiptSha256, receipt.receiptSha256); assert.equal(s.calls.includes('qualify'), false); assert.equal(s.calls.filter(action => action === 'execute').length, 1);
});
test('actual Python D1 producer seals its separate observations and both evidence outputs without qualification', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), fixture = d1Fixture();
  const produced = await compactProduced(s, fixture);
  assert.equal(produced.summary.evidenceClassification.category, 'C');
  const report = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64, 'base64'));
  assert.equal(report.qualificationEventIndex.schema, 'forensic-spatial-d1-index/v1');
  assert.equal(report.qualificationEventIndex.requiredEvents.length, 19);
  assert.deepEqual(report.qualificationEventIndex.events.find(row => row.event === 'torch-import').provenance.jsonPointers, ['/bootstrap/runtime/torch']);
  assert.deepEqual(report.qualificationEventIndex.events.slice(-3).map(row => row.event), ['d1-fixture', 'd1-completion', 'd1-outputs']);
  await installCompactProduced(f, s, produced); await worker.runForensicAnalysisJob(job, context, overrides(s.service));
  const receipt = store.getForensicReceipt(f.attempt.id);
  assert.equal(receipt.completion, 'complete', JSON.stringify(receipt.findings));
  assert.equal(receipt.execution.gpuProbePurpose, d1Purpose); assert.equal(s.calls.includes('qualify'), false);
  assert.equal(jobs.getJob(job.id).result.gpuQualification.qualified, false);
  for (const output of fixture.extraOutputs) {
    const bytes = Buffer.from(output.base64, 'base64'), sha = createHash('sha256').update(bytes).digest('hex');
    const adopted = receipt.outputs.find(row => row.sha256 === sha); assert.ok(adopted);
    assert.deepEqual(await storage.readArtifactBytes(adopted, 1024 ** 2), bytes);
  }
});
test('D1 rejects changed fixture identity, substituted evidence bytes and resealed incomplete event indexes', async () => {
  for (const corruption of ['descriptor', 'output', 'index', 'missing-limits', 'changed-limits', 'scientific-scope']) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), fixture = d1Fixture(report => { if (corruption === 'scientific-scope') report.scientificQualification = true; });
    const produced = await compactProduced(s, fixture);
    if (corruption === 'output') produced.outputs.find(row => row.basename === 'd1-tensors.npz').base64 = Buffer.from('substituted tensor bytes').toString('base64');
    if (corruption === 'index') changeProducedReport(produced, (report, summary) => { report.qualificationEventIndex.events.pop(); summary.qualificationIndexSha256 = qualificationIndexHash(report, summary); });
    if (corruption === 'missing-limits') changeProducedReport(produced, report => { delete report.d1Limits; });
    if (corruption === 'changed-limits') changeProducedReport(produced, report => { report.d1Limits.analyzer.values[1] = [4194304, 4194304]; });
    await installCompactProduced(f, s, produced);
    if (corruption === 'descriptor') s.manifest.execution.d1Descriptor.request.sha256 = 'f'.repeat(64);
    await worker.runForensicAnalysisJob(job, context, overrides(s.service));
    assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed', corruption);
    assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('D1 failure retains runtime truth and the original outputs without scientific qualification', async () => {
  for (const runtimeFailed of [true, false]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), fixture = d1Fixture();
    if (runtimeFailed) { failManifest(s.manifest, 'parser-failed'); fixture.probe.success = false; fixture.probe.stage = 'd1-failed'; fixture.probe.qualification.diagnosticExecution = false; }
    const produced = await compactProduced(s, { ...fixture, runtimeFailed, missingChain: !runtimeFailed });
    assert.equal(produced.summary.evidenceClassification.category, runtimeFailed ? 'A' : 'B');
    await installCompactProduced(f, s, produced); s.manifest.completion = 'failed';
    if (!runtimeFailed) s.manifest.execution.error = { code: 'TRACE_REQUIRED_EVENT_MISSING', message: 'Modeled D1 trace lacks the required chain' };
    const terminal = structuredClone(s.manifest.execution.isolationProof.terminalExecution);
    await worker.runForensicAnalysisJob(job, context, overrides(async request => { const reply = await s.service(request); return request.action === 'status' ? { ...reply, status: 'failed' } : reply; }));
    const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'failed');
    assert.deepEqual(receipt.execution.service?.candidateRuntime, produced.summary, JSON.stringify(receipt.findings));
    assert.deepEqual(receipt.execution.service.isolationProof.terminalExecution, terminal);
    for (const output of fixture.probe.d1.outputs) assert.ok(receipt.outputs.some(row => row.sha256 === output.sha256));
    assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('removing D1 descriptor guard admits a transplanted scientific request', async () => {
  const { readFile } = await import('node:fs/promises'), ts = (await import('typescript')).default;
  const source = await readFile(new URL('../lib/forensics/execution-server.ts', import.meta.url), 'utf8'), dependencies = { 'server-only': {} };
  for (const match of source.matchAll(/from "([^"]+)";/g)) { const name = match[1]; dependencies[name] = await import(name.startsWith('./') ? '@/lib/forensics/' + name.slice(2) : name); }
  const changed = source.replace('!sameJson(descriptor, execution.d1Descriptor)', 'false'); assert.notEqual(changed, source);
  const altered = {}, compiled = ts.transpileModule(changed, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }); new Function('require', 'exports', compiled.outputText)(name => dependencies[name], altered);
  const outcomes = [];
  for (const implementation of [worker, altered]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s, d1Fixture());
    await installCompactProduced(f, s, produced); s.manifest.execution.d1Descriptor.request.sha256 = 'f'.repeat(64);
    await implementation.runForensicAnalysisJob(job, context, overrides(s.service)); outcomes.push(store.getForensicReceipt(f.attempt.id).completion);
  }
  assert.deepEqual(outcomes, ['failed', 'complete']);
});
test('actual Python D1b producer seals its separate native diagnostic evidence and recovers without qualification', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), fixture = d1bFixture();
  const produced = await compactProduced(s, fixture);
  assert.equal(produced.summary.evidenceClassification.category, 'C', JSON.stringify(produced.summary));
  const report = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64, 'base64'));
  const index = report.qualificationEventIndex;
  assert.equal(index.schema, 'forensic-spatial-d1b-index/v1'); assert.equal(index.requiredEvents.length, 21);
  assert.deepEqual(index.events.find(row => row.event === 'torch-import').provenance.jsonPointers, ['/bootstrap/runtime/torch']);
  assert.deepEqual(index.events.slice(-5).map(row => row.event), ['d1b-fixture', 'd1b-native-extension', 'd1b-criteria', 'd1b-completion', 'd1b-outputs']);
  assert.deepEqual(index.events.find(row => row.event === 'd1b-native-extension').observation, fixture.probe.d1b.nativeDiagnostic);
  assert.deepEqual(index.events.find(row => row.event === 'd1b-criteria').provenance.jsonPointers, ['/d1b/criteriaCanonicalSha256', '/d1b/buildManifestCanonicalSha256']);
  await installCompactProduced(f, s, produced); await worker.runForensicAnalysisJob(job, context, overrides(s.service));
  const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'complete', JSON.stringify(receipt.findings));
  assert.equal(receipt.execution.gpuProbePurpose, d1bPurpose); assert.deepEqual(s.calls, ['execute', 'status']);
  assert.equal(jobs.getJob(job.id).result.gpuQualification.qualified, false);
  for (const output of fixture.extraOutputs) {
    const bytes = Buffer.from(output.base64, 'base64'), sha = createHash('sha256').update(bytes).digest('hex');
    const adopted = receipt.outputs.find(row => row.sha256 === sha); assert.ok(adopted);
    assert.deepEqual(await storage.readArtifactBytes(adopted, 1024 ** 2), bytes);
  }
  cockpitDb().prepare("UPDATE cockpit_jobs SET status='running', lease_expires_at='2000-01-01T00:00:00.000Z', finished_at=NULL WHERE id=?").run(job.id);
  const next = { ...context, owner: randomUUID(), generation: jobs.bootWorkerGeneration(context.workerName) }, reclaimed = jobs.claimNextGpuJob(next); assert.equal(reclaimed.id, job.id);
  const unexpected = []; await worker.runForensicAnalysisJob(reclaimed, next, overrides(async request => { unexpected.push(request.action); throw new Error('Sealed D1b needs no further service action'); }));
  assert.deepEqual(unexpected, []); assert.equal(jobs.getJob(job.id).status, 'succeeded');
  assert.equal(store.getForensicReceipt(f.attempt.id).receiptSha256, receipt.receiptSha256); assert.equal(jobs.getJob(job.id).result.gpuQualification.qualified, false);
});
test('D1b refuses altered native, criteria, build, scope and artifact evidence even when outer reports are resealed', async () => {
  for (const corruption of ['descriptor', 'native-source', 'criteria-report', 'build-report', 'output', 'index', 'missing-limits', 'changed-limits', 'scientific-scope']) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
    const fixture = d1bFixture(report => {
      if (corruption === 'native-source') report.sourcePins.diagnosticExtension = 'f'.repeat(64);
      if (corruption === 'criteria-report') report.criteriaCanonicalSha256 = 'f'.repeat(64);
      if (corruption === 'build-report') report.buildManifestCanonicalSha256 = 'f'.repeat(64);
      if (corruption === 'scientific-scope') report.trainingPerformed = true;
    });
    const produced = await compactProduced(s, fixture);
    if (corruption === 'output') produced.outputs.find(row => row.basename === 'd1b-tensors.npz').base64 = Buffer.from('substituted D1b tensor bytes').toString('base64');
    if (corruption === 'index') changeProducedReport(produced, (report, summary) => { report.qualificationEventIndex.events.splice(-4, 1); summary.qualificationIndexSha256 = qualificationIndexHash(report, summary); });
    if (corruption === 'missing-limits') changeProducedReport(produced, report => { delete report.d1bLimits; });
    if (corruption === 'changed-limits') changeProducedReport(produced, report => { report.d1bLimits.analyzer.values[1] = [4194304, 4194304]; });
    await installCompactProduced(f, s, produced);
    if (corruption === 'descriptor') s.manifest.execution.d1bDescriptor.criteria.sha256 = 'f'.repeat(64);
    await worker.runForensicAnalysisJob(job, context, overrides(s.service));
    assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed', corruption);
    assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('D1b failure retains its observed runtime and diagnostic outputs without qualification', async () => {
  for (const runtimeFailed of [true, false]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), fixture = d1bFixture();
    if (runtimeFailed) { failManifest(s.manifest, 'parser-failed'); fixture.probe.success = false; fixture.probe.stage = 'd1b-failed'; fixture.probe.qualification.diagnosticExecution = false; }
    const produced = await compactProduced(s, { ...fixture, runtimeFailed, missingChain: !runtimeFailed });
    assert.equal(produced.summary.evidenceClassification.category, runtimeFailed ? 'A' : 'B');
    await installCompactProduced(f, s, produced); s.manifest.completion = 'failed';
    if (!runtimeFailed) s.manifest.execution.error = { code: 'TRACE_REQUIRED_EVENT_MISSING', message: 'Modeled D1b trace lacks the required chain' };
    const terminal = structuredClone(s.manifest.execution.isolationProof.terminalExecution);
    await worker.runForensicAnalysisJob(job, context, overrides(async request => { const reply = await s.service(request); return request.action === 'status' ? { ...reply, status: 'failed' } : reply; }));
    const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'failed');
    assert.deepEqual(receipt.execution.service?.candidateRuntime, produced.summary, JSON.stringify(receipt.findings));
    assert.deepEqual(receipt.execution.service.isolationProof.terminalExecution, terminal);
    for (const output of fixture.probe.d1b.outputs) assert.ok(receipt.outputs.some(row => row.sha256 === output.sha256));
    assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('removing the D1b descriptor guard admits changed prospective criteria', async () => {
  const altered = await workerWithoutGuard('!sameJson(descriptor, execution.d1bDescriptor)'), outcomes = [];
  for (const implementation of [worker, altered]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s, d1bFixture());
    await installCompactProduced(f, s, produced); s.manifest.execution.d1bDescriptor.criteria.sha256 = 'f'.repeat(64);
    await implementation.runForensicAnalysisJob(job, context, overrides(s.service)); outcomes.push(store.getForensicReceipt(f.attempt.id).completion);
  }
  assert.deepEqual(outcomes, ['failed', 'complete']);
});
test('actual Python D1c producer seals its separate native diagnostic evidence and recovers without qualification', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), fixture = d1cFixture(f);
  const produced = await compactProduced(s, fixture);
  assert.equal(produced.summary.evidenceClassification.category, 'C', JSON.stringify(produced.summary));
  const report = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64, 'base64'));
  const index = report.qualificationEventIndex;
  assert.equal(index.schema, 'forensic-spatial-d1c-index/v1'); assert.equal(index.requiredEvents.length, 23);
  assert.deepEqual(index.events.find(row => row.event === 'torch-import').provenance.jsonPointers, ['/bootstrap/runtime/torch']);
  assert.deepEqual(index.events.slice(-7).map(row => row.event), ['d1c-fixture', 'd1c-native-extension', 'd1c-criteria', 'd1c-completion', 'd1c-outputs', 'd1c-selection', 'd1c-gate-outcome']);
  assert.deepEqual(index.events.find(row => row.event === 'd1c-native-extension').observation, fixture.probe.d1c.nativeDiagnostic);
  assert.deepEqual(index.events.find(row => row.event === 'd1c-criteria').provenance.jsonPointers, ['/d1c/criteriaCanonicalSha256', '/d1c/buildManifestCanonicalSha256']);
  await installCompactProduced(f, s, produced); await worker.runForensicAnalysisJob(job, context, overrides(s.service));
  const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'complete', JSON.stringify(receipt.findings));
  assert.equal(receipt.execution.gpuProbePurpose, d1cPurpose); assert.deepEqual(s.calls, ['execute', 'status']);
  assert.equal(jobs.getJob(job.id).result.gpuQualification.qualified, false);
  for (const output of fixture.extraOutputs) {
    const bytes = Buffer.from(output.base64, 'base64'), sha = createHash('sha256').update(bytes).digest('hex');
    const adopted = receipt.outputs.find(row => row.sha256 === sha); assert.ok(adopted);
    assert.deepEqual(await storage.readArtifactBytes(adopted, 1024 ** 2), bytes);
  }
  cockpitDb().prepare("UPDATE cockpit_jobs SET status='running', lease_expires_at='2000-01-01T00:00:00.000Z', finished_at=NULL WHERE id=?").run(job.id);
  const next = { ...context, owner: randomUUID(), generation: jobs.bootWorkerGeneration(context.workerName) }, reclaimed = jobs.claimNextGpuJob(next); assert.equal(reclaimed.id, job.id);
  const unexpected = []; await worker.runForensicAnalysisJob(reclaimed, next, overrides(async request => { unexpected.push(request.action); throw new Error('Sealed D1c needs no further service action'); }));
  assert.deepEqual(unexpected, []); assert.equal(jobs.getJob(job.id).status, 'succeeded');
  assert.equal(store.getForensicReceipt(f.attempt.id).receiptSha256, receipt.receiptSha256); assert.equal(jobs.getJob(job.id).result.gpuQualification.qualified, false);
});
test('D1c refuses altered native, criteria, build, scope and artifact evidence even when outer reports are resealed', async () => {
  for (const corruption of ['descriptor', 'native-source', 'criteria-report', 'build-report', 'output', 'index', 'missing-limits', 'changed-limits', 'scientific-scope']) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
    const fixture = d1cFixture(f, report => {
      if (corruption === 'native-source') report.sourcePins.diagnosticExtension = 'f'.repeat(64);
      if (corruption === 'criteria-report') report.criteriaCanonicalSha256 = 'f'.repeat(64);
      if (corruption === 'build-report') report.buildManifestCanonicalSha256 = 'f'.repeat(64);
      if (corruption === 'scientific-scope') report.trainingPerformed = true;
    });
    const produced = await compactProduced(s, fixture);
    if (corruption === 'output') produced.outputs.find(row => row.basename === 'd1c-gate-0.npz').base64 = Buffer.from('substituted D1c tensor bytes').toString('base64');
    if (corruption === 'index') changeProducedReport(produced, (report, summary) => { report.qualificationEventIndex.events.splice(-4, 1); summary.qualificationIndexSha256 = qualificationIndexHash(report, summary); });
    if (corruption === 'missing-limits') changeProducedReport(produced, report => { delete report.d1cLimits; });
    if (corruption === 'changed-limits') changeProducedReport(produced, report => { report.d1cLimits.analyzer.values[1] = [4194304, 4194304]; });
    await installCompactProduced(f, s, produced);
    if (corruption === 'descriptor') s.manifest.execution.d1cDescriptor.criteria.sha256 = 'f'.repeat(64);
    await worker.runForensicAnalysisJob(job, context, overrides(s.service));
    assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed', corruption);
    assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('D1c failure retains its observed runtime and diagnostic outputs without qualification', async () => {
  for (const runtimeFailed of [true, false]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), fixture = d1cFixture(f);
    if (runtimeFailed) { failManifest(s.manifest, 'parser-failed'); fixture.probe.success = false; fixture.probe.stage = 'd1c-failed'; fixture.probe.qualification.diagnosticExecution = false; }
    const produced = await compactProduced(s, { ...fixture, runtimeFailed, missingChain: !runtimeFailed });
    assert.equal(produced.summary.evidenceClassification.category, runtimeFailed ? 'A' : 'B');
    await installCompactProduced(f, s, produced); s.manifest.completion = 'failed';
    if (!runtimeFailed) s.manifest.execution.error = { code: 'TRACE_REQUIRED_EVENT_MISSING', message: 'Modeled D1c trace lacks the required chain' };
    const terminal = structuredClone(s.manifest.execution.isolationProof.terminalExecution);
    await worker.runForensicAnalysisJob(job, context, overrides(async request => { const reply = await s.service(request); return request.action === 'status' ? { ...reply, status: 'failed' } : reply; }));
    const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'failed');
    assert.deepEqual(receipt.execution.service?.candidateRuntime, produced.summary, JSON.stringify(receipt.findings));
    assert.deepEqual(receipt.execution.service.isolationProof.terminalExecution, terminal);
    for (const output of fixture.probe.d1c.outputs) assert.ok(receipt.outputs.some(row => row.sha256 === output.sha256));
    assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('removing the D1c descriptor guard admits changed prospective criteria', async () => {
  const altered = await workerWithoutGuard('!sameJson(descriptor, execution.d1cDescriptor)'), outcomes = [];
  for (const implementation of [worker, altered]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s, d1cFixture(f));
    await installCompactProduced(f, s, produced); s.manifest.execution.d1cDescriptor.criteria.sha256 = 'f'.repeat(64);
    await implementation.runForensicAnalysisJob(job, context, overrides(s.service)); outcomes.push(store.getForensicReceipt(f.attempt.id).completion);
  }
  assert.deepEqual(outcomes, ['failed', 'complete']);
});
test('gsplat bootstrap rejects identity drift, changed numerical oracle and expanded qualification', async () => {
  const mutations = [
    p => { p.runtime.gsplat = '1.5.3'; },
    p => { p.gsplatIdentity.sourceCommit = 'f'.repeat(40); },
    p => { p.gsplatIdentity.prebuiltExtensionSha256 = 'f'.repeat(64); },
    p => { p.runtime.prebuiltExtensionSha256 = 'f'.repeat(64); },
    p => { p.oracle.referenceProbeSha256 = 'f'.repeat(64); },
    p => { p.reference.projectionTolerancePx = 1; },
    p => { p.reference.cases[0].referenceMeanPixel[0] = 20; p.oracle.renderObservations[0].projectedPixel[0] = 20; },
    p => { p.reference.cases[1].center[0] = 0; },
    p => { p.oracle.renderObservations[1].coveredPixels = 0; },
    p => { p.oracle.renderObservations[2].renderShape = [1,64,64,4]; },
    p => { p.oracle.renderObservations[3].device = 'cuda:1'; },
    p => { p.oracle.renderObservations[0].alphaMax = 1.2; },
    p => { p.oracle.repeatedReference.cases[1].gradients.positions.norm = 0; },
    p => { p.oracle.repeatability.absoluteTolerance = .001; },
    p => { p.oracle.repeatability.cases[1].maxRenderedDifference = .00001; },
    p => { p.oracle.repeatability.runs = 1; },
    p => { p.qualification.spatialTraining = true; },
    p => { p.cuda.deviceCount = 2; },
    p => { p.cuda.input = [0,1,2,3]; },
  ];
  for (const mutate of mutations) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
    const produced = await compactProduced(s, { probe: gsplatProof() }); changeProducedGsplatProof(produced, mutate); await installCompactProduced(f, s, produced);
    await worker.runForensicAnalysisJob(job, context, overrides(s.service)); const receipt = store.getForensicReceipt(f.attempt.id);
    assert.equal(receipt.completion, 'failed', mutate.toString()); assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('gsplat sixteen-event index rejects missing events or transplanted provenance despite a fresh report seal', async () => {
  for (const change of [report => report.qualificationEventIndex.events.splice(12,1), report => { report.qualificationEventIndex.events[13].provenance.jsonPointers = ['/runtime/torch']; }]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s, { probe: gsplatProof() });
    changeProducedReport(produced, (report, summary) => { change(report); summary.qualificationIndexSha256 = qualificationIndexHash(report, summary); });
    await installCompactProduced(f, s, produced); await worker.runForensicAnalysisJob(job, context, overrides(s.service)); assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed'); assert.equal(s.calls.includes('qualify'), false);
  }
});
test('gsplat failures preserve an unobserved oracle or a successful oracle followed by failed trace evidence', async () => {
  for (const runtimeFailed of [true, false]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), proof = gsplatProof();
    if (runtimeFailed) { failManifest(s.manifest, 'parser-failed'); proof.success = false; proof.stage = 'gsplat-reference-failed'; proof.qualification.gsplatExecution = false; }
    const produced = await compactProduced(s, { probe: proof, runtimeFailed, missingChain: !runtimeFailed });
    assert.equal(produced.summary.evidenceClassification.category, runtimeFailed ? 'A' : 'B');
    const report = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64, 'base64'));
    assert.equal(report.qualification.gsplatExecution, !runtimeFailed);
    await installCompactProduced(f, s, produced); s.manifest.completion = 'failed';
    if (!runtimeFailed) s.manifest.execution.error = { code: 'TRACE_REQUIRED_EVENT_MISSING', message: 'Modeled trace lacks the required chain' };
    const committed = structuredClone(s.manifest.execution.isolationProof.terminalExecution);
    await worker.runForensicAnalysisJob(job, context, overrides(async request => { const reply = await s.service(request); return request.action === 'status' ? { ...reply, status: 'failed' } : reply; }));
    const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'failed');
    assert.deepEqual(receipt.execution.service?.candidateRuntime, produced.summary, JSON.stringify(receipt.findings));
    assert.deepEqual(receipt.execution.service.isolationProof.terminalExecution, committed); assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('removing the gsplat exact-repeat guard permits a retuned numerical tolerance', async () => {
  const { readFile } = await import('node:fs/promises'), ts = (await import('typescript')).default;
  const source = await readFile(new URL('../lib/forensics/execution-server.ts', import.meta.url), 'utf8'), dependencies = { 'server-only': {} };
  for (const match of source.matchAll(/from "([^"]+)";/g)) { const name = match[1]; dependencies[name] = await import(name.startsWith('./') ? '@/lib/forensics/' + name.slice(2) : name); }
  const changed = source.replace('repeated.absoluteTolerance !== 0', 'false'); assert.notEqual(changed, source);
  const altered = {}, compiled = ts.transpileModule(changed, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }); new Function('require', 'exports', compiled.outputText)(name => dependencies[name], altered);
  const outcomes = [];
  for (const implementation of [worker, altered]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
    const produced = await compactProduced(s, { probe: gsplatProof() }); changeProducedGsplatProof(produced, proof => { proof.oracle.repeatability.absoluteTolerance = .001; }); await installCompactProduced(f, s, produced); await implementation.runForensicAnalysisJob(job, context, overrides(s.service)); outcomes.push(store.getForensicReceipt(f.attempt.id).completion);
  }
  assert.deepEqual(outcomes, ['failed', 'complete']);
});
test('compact producer annotated descriptors and hexadecimal IPC returns retain exact byte provenance', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s, { annotated: true });
  assert.equal(produced.summary.evidenceClassification.category, 'C');
  const report = JSON.parse(Buffer.from(produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64, 'base64'));
  assert.equal(report.cudaTrace.ipcEvents[0].returnValue, 4096);
  await installCompactProduced(f, s, produced); await worker.runForensicAnalysisJob(job, context, overrides(s.service));
  assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'complete'); assert.equal(s.calls.includes('qualify'), false);
});
test('compact evidence tampering refuses success even with freshly hashed report and index', async () => {
  const changes = [
    report => { report.cudaTrace.completeScan = false; },
    report => { report.cudaTrace.uvmChains[0].socket.sourceRanges[0].byteOffset++; },
    report => { report.cudaTrace.uvmChains[0].bind.sourceRanges[0].sha256 = 'f'.repeat(64); },
    report => { report.cudaTrace.uvmChains[0].listen.arguments[1] = '127'; },
    report => { report.cudaTrace.uvmChains[0].address.nameBytesHex = report.cudaTrace.uvmChains[0].address.nameBytesHex.slice(0, -2) + '01'; },
    report => { report.cudaTrace.unattributedHostTids = []; },
    report => { report.qualificationEventIndex.events[0].provenance.jsonPointers = ['/runtime/cuda']; },
    report => { report.qualificationEventIndex.events[3].provenance.kind = 'raw-trace'; },
    report => { report.qualificationEventIndex.events[9].process.hostPid = report.analyzerIdentity.hostPid; },
    report => { report.qualificationEventIndex.events.pop(); },
    report => { report.terminalStatusArtifact.sha256 = 'f'.repeat(64); },
  ];
  for (const change of changes) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s);
    changeProducedReport(produced, (report, summary) => {
      change(report);
      for (const [event, key] of [['uvm-socket-create', 'socket'], ['uvm-bind', 'bind'], ['uvm-listen', 'listen']]) {
        const row = report.qualificationEventIndex.events.find(row => row.event === event); row.provenance.trace.record = structuredClone(report.cudaTrace.uvmChains[0][key]);
        if (key === 'bind') row.observation.address = structuredClone(report.cudaTrace.uvmChains[0].address);
      }
      const events = [...report.cudaTrace.uvmChains.flatMap(chain => [chain.socket, chain.bind, chain.listen]), ...(report.cudaTrace.analyzerExit ? [report.cudaTrace.analyzerExit] : []), ...report.cudaTrace.ipcEvents].sort((a,b) => a.endLine-b.endLine || a.line-b.line || a.eventType.localeCompare(b.eventType));
      report.cudaTrace.extractionManifest.indexSha256 = forensicHash({ schema: 'cuda-trace-event-index/v2', sourceSha256: report.cudaTrace.raw.sha256, events });
      summary.qualificationIndexSha256 = qualificationIndexHash(report, summary);
    });
    await installCompactProduced(f, s, produced); await worker.runForensicAnalysisJob(job, context, overrides(s.service));
    assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed', change.toString()); assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('removing compact provenance guards falsely seals fabricated context or abstract endpoint evidence', async () => {
  const { readFile } = await import('node:fs/promises'), ts = (await import('typescript')).default;
  const source = await readFile(new URL('../lib/forensics/execution-server.ts', import.meta.url), 'utf8'), dependencies = { 'server-only': {} };
  for (const match of source.matchAll(/from "([^"]+)";/g)) { const name = match[1]; dependencies[name] = await import(name.startsWith('./') ? '@/lib/forensics/' + name.slice(2) : name); }
  for (const guard of ['!canonicalIndexBytes(report.qualificationEventIndex).equals(canonicalIndexBytes(expected)) || summary.qualificationIndexSha256 !== canonicalIndexSha256(expected)', 'compactCString(address.printedName).toString("hex") !== address.nameBytesHex']) {
    const changed = source.replace(guard, 'false'); assert.notEqual(changed, source);
    const altered = {}, compiled = ts.transpileModule(changed, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    new Function('require', 'exports', compiled.outputText)(name => dependencies[name], altered);
    const results = [];
    for (const implementation of [worker, altered]) {
      const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s);
      changeProducedReport(produced, (report, summary) => {
        if (guard.startsWith('!canonicalIndexBytes')) report.qualificationEventIndex.events[3].observation.separateContextCheckpoint = true;
        else { report.cudaTrace.uvmChains[0].address.nameBytesHex = report.cudaTrace.uvmChains[0].address.nameBytesHex.slice(0, -2) + '01'; report.qualificationEventIndex.events.find(row => row.event === 'uvm-bind').observation.address = structuredClone(report.cudaTrace.uvmChains[0].address); }
        summary.qualificationIndexSha256 = qualificationIndexHash(report, summary);
      });
      await installCompactProduced(f, s, produced); await implementation.runForensicAnalysisJob(job, context, overrides(s.service)); results.push(store.getForensicReceipt(f.attempt.id).completion);
    }
    assert.deepEqual(results, ['failed', 'complete'], guard);
  }
});
test('actual incomplete required-event producer retains successful runtime and explicit failed evidence without qualification', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s, { missingChain: true });
  assert.equal(produced.summary.evidenceClassification.category, 'B'); assert.equal(produced.summary.evidenceClassification.code, 'TRACE_REQUIRED_EVENT_MISSING');
  await installCompactProduced(f, s, produced); s.manifest.completion = 'failed'; s.manifest.execution.error = { code: 'TRACE_REQUIRED_EVENT_MISSING', message: 'Actual modeled trace contains no required UVM chain' };
  const runtime = structuredClone(s.manifest.execution.isolationProof.terminalExecution);
  await worker.runForensicAnalysisJob(job, context, overrides(async request => { const reply = await s.service(request); return request.action === 'status' ? { ...reply, status: 'failed' } : reply; }));
  const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'failed'); assert.deepEqual(receipt.execution.service.candidateRuntime, produced.summary);
  assert.deepEqual(receipt.execution.service.isolationProof.terminalExecution, runtime); assert.equal(runtime.classification, 'process-succeeded'); assert.equal(runtime.error, null);
  assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null); assert.equal(s.calls.filter(action => action === 'execute').length, 1);
});
test('scan, parser and archive failures preserve committed runtime truth and their separate cause', async () => {
  for (const category of ['B', 'D', 'E']) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), produced = await compactProduced(s);
    const code = { B: 'TRACE_SCAN_INCOMPLETE', D: 'TRACE_PARSER_FAILED', E: 'EVIDENCE_ARCHIVE_FAILED' }[category];
    changeProducedReport(produced, (report, summary) => {
      const cause = { schema: 'forensic-cuda-evidence-classification/v1', category, status: { B: 'runtime-succeeded-trace-incomplete', D: 'parser-failed', E: 'evidence-archive-failed' }[category], code, runtimeSucceeded: true, traceScannedCompletely: false, evidenceComplete: false, parserError: category === 'D' ? { type: 'ValueError', message: 'Modeled parser fault' } : null, archiveError: category === 'E' ? { type: 'OSError', message: 'Modeled final report write failure' } : null };
      report.pass = false; report.cudaTrace.completeScan = false; report.cudaTrace.complete = false; report.cudaTrace.parseComplete = false; report.cudaTrace.status = code; report.cudaTrace.raw.sha256 = null;
      report.qualificationEventIndex.complete = false; report.qualificationEventIndex.fullTraceScanned = false;
      report.evidenceClassification = structuredClone(cause); summary.pass = false; summary.evidenceClassification = cause; summary.qualificationIndexSha256 = qualificationIndexHash(report, summary);
    });
    if (category === 'E') { produced.summary.reportSha256 = null; produced.outputs.find(row => row.basename === 'candidate-runtime.json').base64 = Buffer.from('{partial').toString('base64'); }
    await installCompactProduced(f, s, produced); s.manifest.completion = 'failed'; s.manifest.execution.error = { code, message: 'Modeled evidence fault; no CUDA execution' };
    const runtime = structuredClone(s.manifest.execution.isolationProof.terminalExecution);
    await worker.runForensicAnalysisJob(job, context, overrides(async request => { const reply = await s.service(request); return request.action === 'status' ? { ...reply, status: 'failed' } : reply; }));
    const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'failed'); assert.equal(receipt.execution.service?.error.code, code, JSON.stringify(receipt.findings));
    assert.deepEqual(receipt.execution.service.isolationProof.terminalExecution, runtime); assert.equal(receipt.execution.service.candidateRuntime.evidenceClassification.category, category);
    assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('limited CUDA proof refuses incomplete kernel, expanded purpose or contradictory scope before sealing success', async () => {
  const changes = [
    p => { p.cuda.synchronized = false; }, p => { p.cuda.output[3] = 9; }, p => { p.cuda.deviceCount = 2; },
    p => { p.stage = 'torch-imported'; }, p => { p.success = false; }, p => { p.purpose = 'spatial/v1'; },
    p => { p.runtime.computeCapability = [12, 0]; }, p => { p.runtime.deviceName = 'Another device'; },
    p => { p.runtime.maxMemoryAllocatedBytes = 0; }, p => { p.runtime.maxMemoryReservedBytes = 8 * 1024 ** 3 + 1; },
    p => { p.runtime.cpuAffinity = [2, 4]; }, p => { p.entropy.checks.devMemDenied = false; },
    p => { p.checks.compilerExecDenied = false; }, p => { p.qualification.gsplat = true; },
    p => { p.qualification.spatialTraining = true; }, p => { p.qualification.heldOutEvaluation = true; },
    p => { p.reference = { success: true }; }, p => { p.limitations = []; },
  ];
  for (const change of changes) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), proof = bootstrapProof(); change(proof);
    await replaceProbe(f, s, proof); await worker.runForensicAnalysisJob(job, context, overrides(s.service));
    assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed');
    assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('probe purpose must join retained schema and service, never a service-only qualification bypass', async () => {
  for (const [limited, purpose] of [[true, null], [true, 'spatial/v1'], [false, 'cuda-bootstrap/v1']]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
    await replaceProbe(f, s, limited ? bootstrapProof() : probeProof(), purpose);
    if (purpose === null) delete s.manifest.execution.probePurpose;
    await worker.runForensicAnalysisJob(job, context, overrides(s.service));
    assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed');
    assert.equal(s.calls.includes('qualify'), false);
  }
});
test('limited-purpose and kernel regressions reach protected actions when their guards are deliberately removed', async () => {
  const { readFile } = await import('node:fs/promises'), ts = (await import('typescript')).default;
  const source = await readFile(new URL('../lib/forensics/execution-server.ts', import.meta.url), 'utf8');
  const dependencies = { 'server-only': {} };
  for (const match of source.matchAll(/from "([^"]+)";/g)) {
    const name = match[1]; dependencies[name] = await import(name.startsWith('./') ? '@/lib/forensics/' + name.slice(2) : name);
  }
  const kernels = '!sameJson(proof.cuda, { deviceCount: 1, synchronized: true, input: [0, 1, 2, 3], output: [1, 2, 5, 10] })';
  for (const guard of ['isBootstrapPurpose(receipt.execution.gpuProbePurpose)', kernels]) {
    const changed = source.replace(guard, 'false'); assert.notEqual(changed, source);
    const compiled = ts.transpileModule(changed, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }), altered = {};
    new Function('require', 'exports', compiled.outputText)(name => { assert.ok(name in dependencies, `unexpected dependency ${name}`); return dependencies[name]; }, altered);
    const results = [];
    for (const implementation of [worker, altered]) {
      const f = await admit(), { job, context } = claim(), service = await serviceFixture(f), proof = bootstrapProof();
      if (guard === kernels) proof.cuda.output[3] = 9;
      await replaceProbe(f, service, proof); await implementation.runForensicAnalysisJob(job, context, overrides(service.service));
      results.push({ qualified: service.calls.includes('qualify'), completion: store.getForensicReceipt(f.attempt.id).completion });
    }
    if (guard === kernels) assert.deepEqual(results, [{ qualified: false, completion: 'failed' }, { qualified: false, completion: 'complete' }]);
    else assert.deepEqual(results, [{ qualified: false, completion: 'complete' }, { qualified: true, completion: 'complete' }]);
  }
});
test('limited candidate seals only its retained analyzer wait and both external kernel witnesses', async () => {
  const changes = [
    report => { report.analyzerWait.rawWaitStatus = 1792; report.analyzerWait.returnCode = 7; },
    report => { report.analyzerWait.senderCredentials.hostPid = report.bootstrapInitialIdentity.hostPid; },
    report => { report.analyzerIdentity.hostPid += 10; },
    report => { report.runnerSettlement.deviceContextAbsent = false; },
    report => { report.helperWait.returnCode = 7; report.helperWait.rawWaitStatus = 1792; },
    report => { report.reaperWait.senderCredentials.hostPid = report.analyzerIdentity.hostPid; },
    report => { report.analyzerIdentity.affinity = [2, 4]; },
    report => { report.sourceHashes['candidate_filter.py'] = 'f'.repeat(64); },
    report => { report.brokerSession.finalFilterWitnesses.rows.pop(); },
    report => { report.brokerSession.finalFilterWitnesses.rows[1].witness.kernelStatus.fields.Seccomp_filters = '1'; },
    report => { report.brokerSession.finalFilterWitnesses.rows[1].witness.kernelStatus.raw += 'different'; },
    report => { report.brokerSession.finalFilterWitnesses.rows[1].witness.identityAfter.startTicks++; },
    report => { report.brokerSession.finalFilterWitnesses.rows[1].originalDenyCompleted = false; },
    report => { report.brokerSession.finalFilterWitnesses.rows[1].witness.sourceBinding.sha256 = 'f'.repeat(64); },
    report => { report.brokerSession.broker.continueUsed = true; },
    report => { report.brokerSession.threadAlive = true; },
    report => { report.qualification.gsplat = true; },
    report => { delete report.sourceHashes['final_filter_witness.py']; },
    report => { report.cudaTrace.uvmChains = []; },
    report => { report.cudaTrace.uvmChains[0].bind.returnValue = -1; },
    report => { report.cudaTrace.raw.sha256 = '0'.repeat(64); },
    report => { report.cudaTrace.authoritativeThreadHostPids.push(9999); },
    report => { report.lateTrace.tracerReaped = false; },
    report => { report.cudaTraceSyscalls.pop(); },
  ];
  for (const change of changes) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
    await replaceProbe(f, s, bootstrapProof()); const report = candidateReport(s); change(report); await retainCandidate(f, s, report);
    await worker.runForensicAnalysisJob(job, context, overrides(s.service));
    assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed');
    assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('candidate participant observation or device residue holds the same owner until exact reconciliation', async () => {
  for (const mutate of [
    scope => { scope.terminalObservation.participantIdentities[4].observedProcess = structuredClone(scope.participantProcesses[4].process); },
    scope => { scope.terminalObservation.deviceProcessIds = [scope.participantProcesses[4].process.pid]; },
    scope => { scope.terminalObservation.participantIdentities.pop(); },
    scope => { scope.participantProcesses[4].process.pid = scope.process.pid; },
  ]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f); await replaceProbe(f, s, bootstrapProof());
    const good = structuredClone(s.manifest); let released = 0;
    mutate(s.manifest.execution.isolationProof); syncTerminal(s.manifest);
    const dependencies = { ...overrides(s.service), reserve: () => ({ admitted: true, lease: { release() { released++; } } }) };
    await worker.runForensicAnalysisJob(job, context, dependencies);
    assert.equal(jobs.getJob(job.id).status, 'running'); assert.equal(jobs.getJob(job.id).result.phase, 'service-state-unresolved');
    assert.equal(store.getForensicReceipt(f.attempt.id), null); assert.equal(released, 0);
    Object.assign(s.manifest, good);
    await worker.runForensicAnalysisJob(jobs.getJob(job.id), context, dependencies);
    assert.equal(jobs.getJob(job.id).status, 'succeeded'); assert.equal(released, 1); assert.equal(s.calls.filter(action => action === 'execute').length, 1);
    assert.equal(s.calls.includes('qualify'), false);
  }
});
test('removing retained external-witness validation falsely seals the deliberately incomplete candidate', async () => {
  const { readFile } = await import('node:fs/promises'), ts = (await import('typescript')).default;
  const source = await readFile(new URL('../lib/forensics/execution-server.ts', import.meta.url), 'utf8'), dependencies = { 'server-only': {} };
  for (const match of source.matchAll(/from "([^"]+)";/g)) { const name = match[1]; dependencies[name] = await import(name.startsWith('./') ? '@/lib/forensics/' + name.slice(2) : name); }
  const changed = source.replace('validateCandidateWitnesses(report, scope, analyzer, sourcePins);', '/* deliberate dropped external-witness guard */'); assert.notEqual(changed, source);
  const compiled = ts.transpileModule(changed, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }), altered = {};
  new Function('require', 'exports', compiled.outputText)(name => dependencies[name], altered);
  const results = [];
  for (const implementation of [worker, altered]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f); await replaceProbe(f, s, bootstrapProof());
    const report = candidateReport(s); report.brokerSession.finalFilterWitnesses.rows.pop(); await retainCandidate(f, s, report);
    await implementation.runForensicAnalysisJob(job, context, overrides(s.service));
    results.push(store.getForensicReceipt(f.attempt.id).completion);
  }
  assert.deepEqual(results, ['failed', 'complete']);
});

test('unsettled context retains ownership; later exact settlement reconciles without another launch', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f); let releases = 0;
  const dependencies = { ...overrides(s.service), reserve: () => ({ admitted: true, lease: { release() { releases++; } } }) };
  s.manifest.execution.isolationProof.settlement.deviceContextAbsent = false; syncTerminal(s.manifest);
  await worker.runForensicAnalysisJob(job, context, dependencies);
  assert.equal(jobs.getJob(job.id).status, 'running'); assert.equal(jobs.getJob(job.id).result.phase, 'service-state-unresolved');
  assert.equal(store.getForensicReceipt(f.attempt.id), null); assert.equal(releases, 0);
  assert.equal(store.listCaseDerivations(f.experiment.caseId).length, 0); assert.equal(s.calls.includes('qualify'), false);
  s.manifest.execution.isolationProof.settlement.deviceContextAbsent = true; syncTerminal(s.manifest);
  await worker.runForensicAnalysisJob(jobs.getJob(job.id), context, dependencies);
  assert.equal(jobs.getJob(job.id).status, 'succeeded'); assert.equal(releases, 1); assert.equal(s.calls.filter(x => x === 'execute').length, 1);
});
test('GPU guardian refusal and running cancellation never qualify or retry', async () => {
  let f = await admit(), c = claim(), s = await serviceFixture(f);
  await worker.runForensicAnalysisJob(c.job, c.context, { ...overrides(s.service), prepareGpu: async () => { throw new ForensicResourceRefusal('host-memory', 'GPU fixture refusal'); } });
  assert.deepEqual(s.calls, []); assert.equal(store.getAttempt(f.attempt.id).status, 'refused');
  f = await admit(); c = claim(); s = await serviceFixture(f);
  await worker.runForensicAnalysisJob(c.job, c.context, overrides(async r => { const result = await s.service(r); if (r.action === 'execute') jobs.requestStopJob(c.job.id); return result; }));
  assert.deepEqual(s.calls, ['execute', 'cancel', 'status']); assert.equal(jobs.getJob(c.job.id).status, 'stopped');
  assert.deepEqual(store.getForensicReceipt(f.attempt.id).execution.service.isolationProof.terminalExecution, s.manifest.execution.isolationProof.terminalExecution);
});
test('GPU generation changes preserve exact service attempt and successor never executes again', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f); let generation;
  await worker.runForensicAnalysisJob(job, context, overrides(async r => { const result = await s.service(r); if (r.action === 'status') generation = jobs.bootWorkerGeneration(context.workerName); return result; }));
  assert.equal(store.getForensicReceipt(f.attempt.id), null);
  cockpitDb().prepare("UPDATE cockpit_jobs SET lease_expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(job.id);
  const next = { ...context, owner: randomUUID(), generation }, reclaimed = jobs.claimNextGpuJob(next); assert.equal(reclaimed.id, job.id);
  await worker.runForensicAnalysisJob(reclaimed, next, overrides(s.service));
  assert.equal(s.calls.filter(x => x === 'execute').length, 1); assert.equal(s.calls.filter(x => x === 'qualify').length, 1); assert.equal(jobs.getJob(job.id).status, 'succeeded');
});
test('process failure and live monitoring failure preserve terminal facts without a memory hold', async () => {
  for (const code of ['parser-failed', 'gpu-accounting-unavailable', 'unknown-execution-failure', 'timeout']) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
    failManifest(s.manifest, code);
    await worker.runForensicAnalysisJob(job, context, overrides(async r => {
      const reply = await s.service(r); return r.action === 'status' ? { ...reply, status: 'failed' } : reply;
    }));
    assert.deepEqual(s.calls, ['execute', 'status']);
    const receipt = store.getForensicReceipt(f.attempt.id), saved = jobs.getJob(job.id);
    assert.equal(receipt.completion, 'failed'); assert.equal(receipt.execution.service.error.code, code);
    assert.deepEqual(receipt.execution.service.isolationProof.terminalExecution, s.manifest.execution.isolationProof.terminalExecution);
    assert.equal(store.getAttempt(f.attempt.id).status, 'failed'); assert.equal(saved.result.outcome, 'failed'); assert.equal(readVramHold(), null);
  }
});
test('unsubstantiated memory labels and contradictory terminal/affinity facts cannot qualify or set a hold', async () => {
  const cases = [
    m => { failManifest(m, 'timeout'); m.execution.isolationProof.terminalExecution.guardianIntervention.evidence.elapsedSeconds = 1; syncTerminal(m); },
    m => { failManifest(m, 'cancelled'); m.execution.isolationProof.terminalExecution.guardianIntervention = null; syncTerminal(m); },
    m => { failManifest(m, 'parser-failed'); m.execution.error.code = 'gpu-memory-refused'; },
    m => { failManifest(m, 'gpu-memory-refused'); m.execution.isolationProof.terminalExecution.guardianIntervention.evidence.observedHostAvailableBytes = 32 * 1024 ** 3; syncTerminal(m); },
    m => { failManifest(m, 'gpu-memory-refused'); m.execution.isolationProof.terminalExecution.guardianIntervention = null; syncTerminal(m); },
    m => { m.execution.isolationProof.cpuAllocation.appliedCpus = [2, 9]; syncTerminal(m); },
    m => { m.execution.isolationProof.cpuAllocation.processAffinity.cpus = [2]; syncTerminal(m); },
    m => { m.execution.isolationProof.cpuAllocation.hierarchy[0].cpus = [2]; m.execution.isolationProof.cpuAllocation.hierarchy[0].state = 'present'; syncTerminal(m); },
    m => { m.execution.isolationProof.cpuAllocation.requestedCount = 1; syncTerminal(m); },
    m => { m.execution.isolationProof.cpuAllocation.processId++; syncTerminal(m); },
    m => { m.execution.isolationProof.cpuAllocation.effectiveCpus = [2, 3, 4, 5]; m.execution.isolationProof.cpuAllocation.effectiveCount = 4; syncTerminal(m); },
    m => { m.execution.commands[0].returnCode = 9; },
    m => { m.execution.isolationProof.terminalExecution.specSha256 = 'd'.repeat(64); syncTerminal(m); },
  ];
  for (const mutate of cases) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f); mutate(s.manifest);
    assert.throws(() => worker.parseForensicResultManifest(s.manifest, f.experiment, f.attempt.id));
    await worker.runForensicAnalysisJob(job, context, overrides(async r => { const reply = await s.service(r); return r.action === 'status' ? { ...reply, status: s.manifest.completion === 'failed' ? 'failed' : 'succeeded' } : reply; }));
    assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('probe artifact affinity must equal applied CPU proof before successful sealing', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
  const bytes = Buffer.from(JSON.stringify(probeProof([2, 4])));
  const scratch = await storage.createAttemptScratch(f.attempt.id); await writeFile(path.join(scratch.outputs, 'gpu-probe.json'), bytes);
  s.manifest.outputs[0].sha256 = (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'); s.manifest.outputs[0].byteLength = bytes.length;
  await worker.runForensicAnalysisJob(job, context, overrides(s.service));
  assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed'); assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
});
test('successful GPU manifests refuse missing or widened runtime entropy dependencies', async () => {
  for (const change of [
    e => { delete e.runtimeEntropy; },
    e => { e.runtimeEntropy.device.path = '/dev/random'; },
    e => { e.runtimeEntropy.device.access = 'read-write'; },
    e => { e.runtimeEntropy.device.landlockAccess = 'READ_FILE|WRITE_FILE'; },
    e => { e.runtimeEntropy.device.minor = 8; },
    e => { e.runtimeEntropy.getrandom = 'newly-allowed'; },
    e => { e.runtimeEntropy.device.extraPaths = ['/dev/zero']; },
  ]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f); change(s.manifest.execution);
    assert.throws(() => worker.parseForensicResultManifest(s.manifest, f.experiment, f.attempt.id), /entropy/i);
    await worker.runForensicAnalysisJob(job, context, overrides(s.service));
    assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('retained probe entropy must match service policy and contain each measured denial before qualification', async () => {
  const changes = [
    p => { delete p.entropy; },
    p => { p.entropy.dependency.device.path = '/dev/random'; },
    p => { p.entropy.dependency.device.access = 'read-write'; },
    p => { p.entropy.observed.getrandomBytes = 0; },
    p => { p.entropy.observed.urandomBytes = 0; },
    p => { p.entropy.observed.unrecorded = true; },
    ...Object.keys(entropyProof().checks).flatMap(key => [p => { p.entropy.checks[key] = false; }, p => { delete p.entropy.checks[key]; }]),
  ];
  for (const change of changes) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), proof = probeProof(); change(proof);
    const bytes = Buffer.from(JSON.stringify(proof)), scratch = await storage.createAttemptScratch(f.attempt.id);
    await writeFile(path.join(scratch.outputs, 'gpu-probe.json'), bytes);
    s.manifest.outputs[0].sha256 = (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'); s.manifest.outputs[0].byteLength = bytes.length;
    assert.deepEqual(worker.parseForensicResultManifest(s.manifest, f.experiment, f.attempt.id), s.manifest, 'otherwise valid manifest reaches retained-byte validation');
    await worker.runForensicAnalysisJob(job, context, overrides(s.service));
    assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(store.getForensicReceipt(f.attempt.id).completion, 'failed');
    assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('failed historical GPU manifests remain readable without new entropy evidence', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f); failManifest(s.manifest, 'parser-failed');
  delete s.manifest.execution.runtimeEntropy;
  const terminal = structuredClone(s.manifest.execution.isolationProof.terminalExecution);
  await worker.runForensicAnalysisJob(job, context, overrides(async r => { const reply = await s.service(r); return r.action === 'status' ? { ...reply, status: 'failed' } : reply; }));
  const receipt = store.getForensicReceipt(f.attempt.id);
  assert.equal(receipt.completion, 'failed'); assert.equal(receipt.execution.service.runtimeEntropy, undefined);
  assert.deepEqual(receipt.execution.service.isolationProof.terminalExecution, terminal); assert.equal(readVramHold(), null); assert.equal(s.calls.includes('qualify'), false);
});
test('normal process exit followed by vanished accounting still seals its last valid sample and qualifies', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
  s.manifest.execution.isolationProof.terminalExecution.accounting = { status: 'scope-disappeared-after-exit', error: { type: 'FileNotFoundError', message: 'Synthetic exact scope removed after child exit' } }; syncTerminal(s.manifest);
  await worker.runForensicAnalysisJob(job, context, overrides(s.service));
  assert.equal(jobs.getJob(job.id).status, 'succeeded'); assert.equal(readVramHold(), null);
  assert.equal(store.getForensicReceipt(f.attempt.id).execution.service.isolationProof.terminalExecution.lastValidSample.hostAvailableBytes, 32 * 1024 ** 3);
});
test('gated launcher failures preserve exact prelaunch terminal records without inventing a scope', async () => {
  for (const spawnedPid of [null, 5252]) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
    failManifest(s.manifest, 'unknown-execution-failure');
    const t = s.manifest.execution.isolationProof.terminalExecution;
    t.launch = { requestedAt: 1899999998, gateReleasedAt: null, spawnedPid, process: null };
    t.scope = null; t.lastValidSample = null; t.accounting = { status: 'not-observed', error: null };
    t.exit = spawnedPid === null ? null : { observedAt: 1899999999, returnCode: -9, exitCode: null, signal: 9 };
    s.manifest.execution.isolationProof = null;
    s.manifest.execution.commands = [{ returnCode: t.exit?.returnCode ?? null, gpuScope: null, terminal: t }];
    await worker.runForensicAnalysisJob(job, context, overrides(async r => { const reply = await s.service(r); return r.action === 'status' ? { ...reply, status: 'failed' } : reply; }));
    assert.equal(store.getAttempt(f.attempt.id).status, 'failed'); assert.equal(readVramHold(), null); assert.equal(s.calls.includes('qualify'), false);
    assert.deepEqual(store.getForensicReceipt(f.attempt.id).execution.service.commands[0].terminal, t);
  }
});
test('a spawned but unreaped child with no scope retains its lease until exact GET reconciliation', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f); failManifest(s.manifest, 'unknown-execution-failure');
  const t = s.manifest.execution.isolationProof.terminalExecution;
  t.launch = { requestedAt: 1899999998, gateReleasedAt: null, spawnedPid: 5252, process: null };
  t.scope = null; t.exit = null; t.lastValidSample = null; t.accounting = { status: 'not-observed', error: null };
  s.manifest.execution.isolationProof = null; s.manifest.execution.commands = [{ returnCode: null, gpuScope: null, terminal: t }];
  let releases = 0;
  const dependencies = { ...overrides(async r => { const reply = await s.service(r); return r.action === 'status' ? { ...reply, status: 'failed' } : reply; }), reserve: () => ({ admitted: true, lease: { release() { releases++; } } }) };
  await worker.runForensicAnalysisJob(job, context, dependencies);
  assert.equal(jobs.getJob(job.id).status, 'running'); assert.equal(jobs.getJob(job.id).result.phase, 'service-state-unresolved'); assert.equal(releases, 0);
  assert.equal(store.getForensicReceipt(f.attempt.id), null); assert.equal(readVramHold(), null); assert.equal(s.calls.includes('qualify'), false);
  t.exit = { observedAt: 1899999999, returnCode: -9, exitCode: null, signal: 9 }; s.manifest.execution.commands[0].returnCode = -9;
  await worker.runForensicAnalysisJob(jobs.getJob(job.id), context, dependencies);
  assert.equal(jobs.getJob(job.id).status, 'failed'); assert.equal(releases, 1); assert.equal(s.calls.filter(x => x === 'execute').length, 1);
  assert.deepEqual(store.getForensicReceipt(f.attempt.id).execution.service.commands[0].terminal, t);
});
test('specific memory refusal requires a numeric sample below the frozen floor', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f); failManifest(s.manifest, 'gpu-memory-refused');
  const scope = s.manifest.execution.isolationProof;
  scope.resourcesObserved.hostAvailableBytes = 32 * 1024 ** 3; scope.resourcesObserved.minimumObservedHostAvailableBytes = 32 * 1024 ** 3;
  scope.terminalExecution.lastValidSample = structuredClone(scope.resourcesObserved);
  scope.terminalExecution.guardianIntervention.evidence.observedHostAvailableBytes = 32 * 1024 ** 3; syncTerminal(s.manifest);
  assert.throws(() => worker.parseForensicResultManifest(s.manifest, f.experiment, f.attempt.id));
  await worker.runForensicAnalysisJob(job, context, overrides(async r => { const reply = await s.service(r); return r.action === 'status' ? { ...reply, status: 'failed' } : reply; }));
  assert.equal(store.getAttempt(f.attempt.id).status, 'failed'); assert.equal(readVramHold(), null);
});
test('successful GPU result requires both CPU allocation and a coherent terminal witness', async () => {
  for (const key of ['cpuAllocation', 'terminalExecution']) {
    const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
    delete s.manifest.execution.isolationProof[key];
    if (key === 'cpuAllocation') syncTerminal(s.manifest);
    assert.throws(() => worker.parseForensicResultManifest(s.manifest, f.experiment, f.attempt.id));
    await worker.runForensicAnalysisJob(job, context, overrides(s.service));
    assert.equal(store.getAttempt(f.attempt.id).status, 'failed'); assert.equal(s.calls.includes('qualify'), false); assert.equal(readVramHold(), null);
  }
});
test('real Python CPU child terminals cross the TypeScript boundary without relabeling attempt or process identities', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'forensic-terminal-bridge-'));
  try {
    for (const mode of ['exit-race', 'low-memory', 'live-missing', 'cancel', 'identity-unavailable', 'spawn-failure', 'scope-refused']) {
      const f = await admit(), { job, context } = claim(), s = await serviceFixture(f);
      const requestPath = path.join(root, mode + '.json');
      await writeFile(requestPath, JSON.stringify({ attemptId: f.attempt.id, specSha256: f.experiment.specSha256, resources: f.experiment.resources, leaseToken: randomUUID() }));
      const child = spawnSync('python3', ['-B', 'forensics-server/tests/test_gpu_terminal_reconciliation.py', '--export-terminal', requestPath, mode], { encoding: 'utf8', timeout: 10000, maxBuffer: 2 * 1024 ** 2 });
      assert.equal(child.status, 0, mode + ': ' + child.stderr);
      const result = JSON.parse(child.stdout); s.manifest.execution.isolationProof = result.scope; s.manifest.execution.commands = result.commands;
      s.manifest.execution.error = result.errorCode === null ? null : { code: result.errorCode, message: 'Actual CPU child in explicitly modeled GPU scope fixture' };
      s.manifest.completion = result.errorCode === null ? 'complete' : 'failed';
      assert.deepEqual(worker.parseForensicResultManifest(s.manifest, f.experiment, f.attempt.id), s.manifest, mode);
      // Failed branches and success are fully parsed. The transport worker uses
      // the retained CPU proof but no actual CUDA qualification is claimed.
      if (mode === 'low-memory') {
        // Avoid a real shared hold from this modeled scope by settling only the
        // isolated job here; the dedicated worker test below covers that owner.
        assert.ok(jobs.updateJobStrict(job.id, { status: 'failed', finishedAt: new Date().toISOString(), lastError: 'Parser-only positive-floor bridge' }, context));
        store.transitionAttempt(f.attempt.id, 'queued', 'cancelled', { fixture: 'parser-only bridge' });
        continue;
      }
      const scratch = await storage.createAttemptScratch(f.attempt.id);
      if (result.errorCode === null) {
        const bytes = Buffer.from(JSON.stringify({ ...probeProof(result.scope.cpuAllocation.appliedCpus), fixture: 'Actual CPU terminal bridge; synthetic transport entropy and GPU proof, no actual GPU qualification' }));
        await writeFile(path.join(scratch.outputs, 'gpu-probe.json'), bytes);
        s.manifest.outputs[0].sha256 = (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'); s.manifest.outputs[0].byteLength = bytes.length;
      } else s.manifest.outputs = [];
      await worker.runForensicAnalysisJob(job, context, overrides(async r => { const reply = await s.service(r); return r.action === 'status' ? { ...reply, status: result.errorCode === 'cancelled' ? 'cancelled' : result.errorCode ? 'failed' : 'succeeded' } : reply; }));
      assert.equal(store.getAttempt(f.attempt.id).status, result.errorCode === 'cancelled' ? 'cancelled' : result.errorCode ? 'failed' : 'succeeded', mode);
      assert.deepEqual(store.getForensicReceipt(f.attempt.id).execution.service.commands, result.commands, mode);
      assert.equal(readVramHold(), null);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('post-launch measured GPU watchdog refusal seals failure and retains the shared guardian hold', async () => {
  const f = await admit(), { job, context } = claim(), s = await serviceFixture(f); failManifest(s.manifest, 'gpu-memory-refused');
  await worker.runForensicAnalysisJob(job, context, overrides(async r => { const reply = await s.service(r); return r.action === 'status' ? { ...reply, status: 'failed' } : reply; }));
  assert.deepEqual(s.calls, ['execute', 'status']);
  const receipt = store.getForensicReceipt(f.attempt.id), saved = jobs.getJob(job.id);
  assert.equal(receipt.completion, 'failed'); assert.equal(receipt.execution.service.error.code, 'gpu-memory-refused');
  assert.equal(store.getAttempt(f.attempt.id).status, 'refused'); assert.equal(saved.result.outcome, 'refused');
  assert.equal(readVramHold().reason, 'forensic-gpu-memory-refused'); assert.equal(readVramHold().needFreeBytes, 32 * 1024 ** 3);
  assert.deepEqual(saved.result.guardianRefusal, { code: 'gpu-memory-refused', source: 'forensic-service-runtime-watchdog', attemptId: f.attempt.id, resultManifestSha256: forensicHash(s.manifest), needFreeBytes: 32 * 1024 ** 3 });
});

test('D1c failed scientific gate is retained as an observation and never auto-admits training', async () => {
 const f = await admit(), { job, context } = claim(), s = await serviceFixture(f), fixture = d1cFixture(f, () => {}, false);
 const produced = await compactProduced(s, fixture); await installCompactProduced(f,s,produced);
 await worker.runForensicAnalysisJob(job, context, overrides(s.service));
 const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion, 'complete', JSON.stringify(receipt.findings));
 assert.equal(s.calls.includes('qualify'), false); assert.equal(jobs.getJob(job.id).result.gpuQualification.qualified, false);
});

test('D1c explicit admission consumes all 23 distinct sealed catalog receipts without qualifying or altering them', async () => {
  const { admitD1cExecution, parseD1cRegistry } = await import('@/lib/forensics/d1c-admission-server');
  const c = store.createForensicCase({ title: 'Complete modeled D1c gate admission' });
  const selectors = ['initial','500','1000'].flatMap(state => Array.from({length:7},(_,i) => `${state}-view-${i}`)).concat(['zero-visible','cluster-multi-batch']);
  const completed = [], cases = []; let frozen;
  for (const selector of selectors) {
    const f = await admit(c, Buffer.from(selector)), { job, context } = claim(), s = await serviceFixture(f);
    const fixture = d1cFixture(f, report => { report.request.parameters.selector = selector; report.requestCanonicalSha256 = forensicHash(report.request); });
    const measured = fixture.probe.d1c;
    if (!frozen) frozen = { descriptor: structuredClone(measured.descriptor), scope: structuredClone(measured.scope) };
    measured.descriptor = structuredClone(frozen.descriptor); measured.scope = structuredClone(frozen.scope);
    const produced = await compactProduced(s,fixture); await installCompactProduced(f,s,produced);
    await worker.runForensicAnalysisJob(job,context,overrides(s.service));
    const receipt = store.getForensicReceipt(f.attempt.id); assert.equal(receipt.completion,'complete', selector);
    completed.push({f,s,receipt,measured}); cases.push(structuredClone(measured.selection));
  }
  const active = { ...frozen, catalog: { schema:'forensic-spatial-d1c-gate-catalog/v1', cases }, admission:null };
  parseD1cRegistry(active);
  const ids = completed.map(v => v.receipt.id), originals = completed.map(v => v.receipt.receiptSha256), calls = [], statusById = new Map(completed.map(v => [v.receipt.id,v.s]));
  const service = async req => {
    calls.push(req.action);
    if (req.action === 'registry') return { d1c: structuredClone(active) };
    if (req.action === 'status') return statusById.get(req.attemptId).service(req);
    assert.equal(req.action,'qualify'); const last = completed.at(-1), d = active.descriptor;
    assert.equal(req.attemptId,last.receipt.id); assert.equal(req.receiptSha256,last.receipt.receiptSha256);
    const trainingEnvironments = Object.fromEntries(['atomic','deterministic'].map(phase => [phase,{ environmentSha256:'f'.repeat(64), descriptor:{...structuredClone(d),phase,inputs:[structuredClone(d.inputs[0])],trainingCapsules:[]} }]));
    active.admission = { schema:'forensic-spatial-d1c-admission/v1', gateAttemptId:req.attemptId, receiptSha256:req.receiptSha256, resultManifestSha256:req.resultManifestSha256, scope:structuredClone(active.scope), scopeSha256:d.scope.sha256, catalogSha256:d.catalog.sha256, criteriaSha256:d.criteria.sha256, buildManifestSha256:d.buildManifest.sha256, implementationSha256:analyzer.implementationSha256, host:structuredClone(last.receipt.execution.service.gpuHost), trainingEnvironments, gates:completed.map(v => ({sourceSha256:v.measured.selection.sourceSha256,attemptId:v.receipt.id,resultManifestSha256:v.receipt.execution.resultManifestSha256,gateReportSha256:v.measured.outputs[0].sha256,requestCanonicalSha256:forensicHash(v.measured.selection.request)})) };
    return { qualified:false,d1cExecutionAdmitted:true,admission:structuredClone(active.admission) };
  };
  await assert.rejects(admitD1cExecution({receiptIds:ids.slice(1)},{service}), /23 distinct/);
  await assert.rejects(admitD1cExecution({receiptIds:[ids[0],...ids.slice(0,22)]},{service}), /23 distinct/);
  assert.deepEqual(calls,[]);
  const changedCatalog = structuredClone(active); changedCatalog.catalog.cases[0].request.parameters.selector = '500-view-0';
  assert.throws(() => parseD1cRegistry(changedCatalog), /omitted or repeated/);
  const negative = await admit(c,Buffer.from(selectors[0])), claimed = claim(), negativeService = await serviceFixture(negative);
  const negativeFixture = d1cFixture(negative,()=>{},false);
  negativeFixture.probe.d1c.descriptor = structuredClone(frozen.descriptor); negativeFixture.probe.d1c.scope = structuredClone(frozen.scope);
  const negativeProduced = await compactProduced(negativeService,negativeFixture); await installCompactProduced(negative,negativeService,negativeProduced);
  await worker.runForensicAnalysisJob(claimed.job,claimed.context,overrides(negativeService.service));
  assert.equal(store.getForensicReceipt(negative.attempt.id).completion,'complete'); statusById.set(negative.attempt.id,negativeService);
  await assert.rejects(admitD1cExecution({receiptIds:[negative.attempt.id,...ids.slice(1)]},{service}),/gate is failed/);
  assert.equal(calls.includes('qualify'),false); calls.length=0;
  const result = await admitD1cExecution({receiptIds:ids},{service});
  assert.equal(result.qualified,false); assert.equal(result.d1cExecutionAdmitted,true);
  assert.equal(calls.filter(v=>v==='status').length,23); assert.equal(calls.filter(v=>v==='qualify').length,1);
  assert.deepEqual(completed.map(v=>store.getForensicReceipt(v.receipt.id).receiptSha256),originals);
  // A changed terminal manifest is refused before the activation call.
  active.admission=null; calls.length=0;
  await assert.rejects(admitD1cExecution({receiptIds:ids},{service:async req=>{
    if(req.action==='status'){ const response=await service(req); const value=structuredClone(response); value.manifest.execution.d1cSelection.request.parameters.selector='zero-visible'; return value; }
    return service(req);
  }}),/manifest changed/);
  assert.equal(calls.includes('qualify'),false);
});
