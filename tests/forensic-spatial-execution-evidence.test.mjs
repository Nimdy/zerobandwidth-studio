import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import ts from 'typescript';
const canonical = await import('@/lib/forensics/canonical');
const indexCanonical = await import('@/lib/forensics/index-canonical');
const source = await readFile(new URL('../lib/forensics/execution-server.ts', import.meta.url), 'utf8');
const dependencies = { 'server-only': {} };
for (const match of source.matchAll(/from "([^"]+)";/g)) { const name = match[1]; dependencies[name] = await import(name.startsWith('./') ? '@/lib/forensics/' + name.slice(2) : name); }
const hash = b => createHash('sha256').update(b).digest('hex');
const clone = structuredClone;
let bytes = new Map();
function implementation(text = source) {
  const exported = {}, compiled = ts.transpileModule(text + '\nexport { validateD1cTrainingReport, validateSceneEvidence, validateSceneAdmission, validateCanonicalCandidateIndex, validateSpatialEventIndex, validateGpuExecution };', { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const storage = { ...dependencies['./storage'], readArtifactBytes: async (artifact, max) => { const b = bytes.get(artifact.sha256); assert.ok(b && b.length === artifact.byteLength && b.length <= max); return b; }, openVerifiedArtifact: async artifact => {
    const b = bytes.get(artifact.sha256); assert.ok(b && hash(b) === artifact.sha256 && b.length === artifact.byteLength);
    let offset = 0; return { stream: new ReadableStream({ pull(controller) { if (offset === b.length) { controller.close(); return; } const end = Math.min(b.length, offset + 37); controller.enqueue(b.subarray(offset, end)); offset = end; } }) };
  } };
  new Function('require', 'exports', compiled.outputText)(name => name === './storage' ? storage : dependencies[name], exported); return exported;
}
const consumer = implementation();
const produced = new Map();
for (const action of ['gaussian-train', 'spatial-render']) {
  const result = spawnSync('python3', ['-B', 'forensics-server/tests/test_spatial_candidate_scene.py', '--export-report'], { input: JSON.stringify({ action }), encoding: 'utf8', maxBuffer: 4 * 1024 ** 2, timeout: 10000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(result.status, 0, result.stderr); produced.set(action, JSON.parse(result.stdout));
}
function fixture(action = 'gaussian-train') {
  const p = clone(produced.get(action)); bytes = new Map();
  const manifest = { completion: 'complete', outputs: p.outputs.map(r => { const raw = Buffer.from(r.base64, 'base64'); const sha256 = hash(raw); bytes.set(sha256, raw); return { basename: r.basename, role: 'analysis-report', sha256, byteLength: raw.length }; }) };
  const json = name => JSON.parse(bytes.get(manifest.outputs.find(r => r.basename === name).sha256));
  const report = json('candidate-runtime.json'), binding = json('spatial-workload-binding.json'), proof = json('spatial-workload-proof.json'), owner = json('candidate-terminal-status.json');
  const analyzer = { ...p.request.analyzer, version: '1', implementationSha256: 'e'.repeat(64), environmentSha256: 'f'.repeat(64) };
  const spec = { ...p.request, analyzer, inputs: p.request.inputs.map(r => ({ evidenceId: r.evidenceId, role: r.role, ordinal: r.ordinal, artifact: { id: r.artifactId, sha256: r.sha256, byteLength: r.byteLength, storage: r.storage } })) };
  const host = { kernel: 'mock-kernel', driverVersionSha256: 'a'.repeat(64), devices: ['/dev/nvidia0','/dev/nvidiactl','/dev/nvidia-uvm'].map((path, minor) => ({ path, major: 195, minor })), controllerToolsSha256: Object.fromEntries(['busctl','systemctl','nvidia-smi'].map(name => [name, 'b'.repeat(64)])) };
  const execution = { workloadPurpose: 'spatial-workload/v1', gpuHost: host, gsplatIdentity: { schema: 'forensic-gsplat-identity/v1', version: proof.runtime.version, sourceCommit: proof.runtime.sourceCommit, wheelSha256: 'a'.repeat(64), installedManifestSha256: 'b'.repeat(64), prebuiltExtensionSha256: proof.runtime.implementationSha256 }, sceneExecutionAdmission: { schema: 'forensic-scene-execution-admission/v1', purpose: 'spatial-workload/v1', actions: ['gaussian-train','spatial-render'], scientificQualification: false, compatibilitySha256: 'c'.repeat(64), implementationSha256: analyzer.implementationSha256, environmentSha256: analyzer.environmentSha256, profile: spec.resources.gpuProfile, host, basis: { attemptId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', receiptSha256: 'd'.repeat(64), resultManifestSha256: 'a'.repeat(64), reconciliationEventId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }, reconciliationSha256: 'f'.repeat(64) }, commands: [p.command], isolationProof: { terminalExecution: p.command.terminal } };
  // The bridge runs the real producer/parser/index with modeled native/scientific
  // calls. These external limits are additional modeled host observations only.
  const values = { '0': [binding.limits.cpuSeconds, binding.limits.cpuSeconds], '1': [binding.limits.fileBytes, binding.limits.fileBytes], '4': [0,0], '7': [128,128], '9': [1099511627776,1099511627776] };
  report.bootstrapInitialIdentity = { hostPid: 1000 };
  report.sceneLimits = Object.fromEntries([['bootstrap',1000],['analyzer',report.analyzerIdentity.hostPid]].map(([role, pid]) => [role,{ hostPid: pid, source: `/proc/${pid}/limits`, sha256: 'd'.repeat(64), values: clone(values) }]));
  const f = { report, binding, proof, owner, execution, spec, manifest, summary: p.summary };
  f.outputs = () => manifest.outputs.map(r => ({ ...r, id: r.basename }));
  f.put = (name, value, raw) => { const data = raw ?? Buffer.from(JSON.stringify(value)); const row = manifest.outputs.find(r => r.basename === name); Object.assign(row, { sha256: hash(data), byteLength: data.length }); bytes.set(row.sha256, data); return { basename: name, sha256: row.sha256, byteLength: row.byteLength }; };
  f.validate = (impl = consumer) => impl.validateSceneEvidence(report, f.summary, execution, f.outputs(), manifest, spec);
  return f;
}
test('real Python train/render retained source indices pass the strict TypeScript scene consumer', async () => {
  for (const action of ['gaussian-train','spatial-render']) { const f = fixture(action); await f.validate(); consumer.validateCanonicalCandidateIndex(f.report, f.summary); assert.equal(f.report.qualification.scientificQualification, false); }
});
test('closed scene admission binds operation, source revision, environment, host and inherited policy', () => {
  for (const mutate of [f => { f.execution.probePurpose = 'gsplat-bootstrap/v1'; }, f => { f.execution.workloadPurpose = 'gsplat-bootstrap/v1'; }, f => { f.execution.sceneExecutionAdmission.scientificQualification = true; }, f => { f.execution.sceneExecutionAdmission.implementationSha256 = '0'.repeat(64); }, f => { f.execution.sceneExecutionAdmission.environmentSha256 = '0'.repeat(64); }, f => { f.execution.sceneExecutionAdmission.host = { ...f.execution.gpuHost, kernel: 'other' }; }, f => { f.execution.sceneExecutionAdmission.profile = { ...f.spec.resources.gpuProfile, maxTasks: 65 }; }]) { const f = fixture(); mutate(f); assert.throws(() => consumer.validateSceneAdmission(f.execution, f.spec)); }
});
test('exact retained request, computational hashes, generated leaves and original limits reject rebinding', async () => {
  for (const mutate of [
    f => { f.binding.specSha256 = '0'.repeat(64); },
    f => { f.binding.workload.action = 'spatial-render'; },
    f => { f.binding.workload.inputs[0].sha256 = '0'.repeat(64); },
    f => { f.binding.grants.readFileAdditions.push('/private/extra-heldout.png'); },
    f => { f.binding.grants.telemetryReadGranted = true; },
    f => { f.binding.limits.cpuSeconds += 1; },
    f => { f.binding.workload.outputs[0].path = '/elsewhere/initial.npz'; },
  ]) { const f = fixture(); mutate(f); f.report.workload = f.binding.workload; f.report.workloadBindingArtifact = f.put('spatial-workload-binding.json', f.binding); await assert.rejects(f.validate()); }
  const f = fixture(); const request = JSON.parse(bytes.get(f.binding.workload.request.sha256)); request.parameters.policy.iterations = 2; const changed = f.put('spatial-request.json', request); Object.assign(f.binding.workload.request, { sha256: changed.sha256, byteLength: changed.byteLength }); f.report.workload = f.binding.workload; f.report.workloadBindingArtifact = f.put('spatial-workload-binding.json', f.binding); await assert.rejects(f.validate(), /request changed/);
});
test('retained observation bytes must join every existing history row and checkpoint without claiming utilization', async () => {
  for (const mutate of [
    rows => { rows[1].iteration.loss += 1; }, rows => { rows[1].torchAllocatedBytes = -1; }, rows => { rows[1].requestSha256 = '0'.repeat(64); }, rows => { rows.at(-1).finiteOutputs = false; }, rows => { rows.splice(1,1); }, rows => { rows[1].elapsedSeconds = -1; }, rows => { rows[0].elapsedSeconds = -.5; },
  ]) { const f = fixture(); const rows = bytes.get(f.report.telemetryArtifact.sha256).toString().trimEnd().split('\n').map(JSON.parse); mutate(rows); f.report.telemetryArtifact = f.put('spatial-observations.jsonl', null, Buffer.from(rows.map(r => JSON.stringify(r)).join('\n')+'\n')); await assert.rejects(f.validate()); }
  const f = fixture(); const rows = bytes.get(f.report.resourceArtifact.sha256).toString().trimEnd().split('\n').map(JSON.parse); rows[0].gpuUtilization = 0; f.report.resourceArtifact = f.put('candidate-resources.jsonl', null, Buffer.from(rows.map(r => JSON.stringify(r)).join('\n')+'\n')); await assert.rejects(f.validate(), /coverage/);
});
test('rehashing a forged compact milestone cannot change its retained source fact', async () => {
  for (const mutate of [r => { r.events[0].observation.torch = 'forged'; }, r => { r.events[4].provenance.jsonPointers = ['/workload/inputs']; }, r => { r.events[7].observation.scientificQualification = true; }, r => { r.events.pop(); }, r => { r.fullTraceScanned = false; }]) { const f = fixture(); mutate(f.report.qualificationEventIndex); f.summary.qualificationIndexSha256 = indexCanonical.canonicalIndexSha256(f.report.qualificationEventIndex); await assert.rejects(f.validate(), /compact index/); }
});
test('removing the generated-read closure guard reaches consumer acceptance for a fabricated extra grant', async () => {
  const guard = '!sameJson(binding.grants, { schema: "forensic-spatial-generated-grants/v1", readFileAdditions: leaves.map(v => v.path).sort(), writeFiles: writes, telemetryReadGranted: false })';
  assert.ok(source.includes(guard)); const mutant = implementation(source.replace(guard, 'false'));
  const f = fixture(); f.binding.grants.readFileAdditions.push('/private/heldout.png'); f.report.workloadBindingArtifact = f.put('spatial-workload-binding.json', f.binding);
  // Keep the source-derived index consistent with the new binding descriptor;
  // only the independently enforced grant closure can distinguish this forgery.
  for (const row of f.report.qualificationEventIndex.events) if (row.provenance.kind === 'workload-binding') row.provenance.artifact = clone(f.report.workloadBindingArtifact);
  f.summary.qualificationIndexSha256 = indexCanonical.canonicalIndexSha256(f.report.qualificationEventIndex);
  await assert.rejects(f.validate(), /generated-file grants/); await f.validate(mutant);
});
test('later parser failure preserves successful process truth without claiming scene qualification or rewriting its index', async () => {
  const f = fixture(); const c = { schema: 'forensic-cuda-evidence-classification/v1', category: 'D', status: 'parser-failed', code: 'TRACE_PARSER_FAILED', runtimeSucceeded: true, traceScannedCompletely: true, evidenceComplete: true, parserError: { type: 'ValueError', message: 'modeled late evidence parser failure' }, archiveError: null };
  f.summary.pass = false; f.summary.evidenceClassification = clone(c); f.report.evidenceClassification = clone(c); f.report.pass = false; f.manifest.completion = 'failed'; f.execution.error = { code: c.code, message: c.parserError.message }; f.execution.commands[0].evidenceClassification = clone(c);
  await f.validate(); assert.equal(f.execution.commands[0].terminal.classification, 'process-succeeded'); assert.equal(f.execution.commands[0].terminal.error, null); assert.equal(f.report.qualification.scientificQualification, false);
  f.summary.evidenceClassification.runtimeSucceeded = false; await assert.rejects(f.validate(), /Runtime truth/);
});
test('final resource row must match the committed sample; unavailable optional peak stays null', async () => {
  const f = fixture(); const rows = bytes.get(f.report.resourceArtifact.sha256).toString().trimEnd().split('\n').map(JSON.parse); rows.at(-1).hostAvailableBytes += 1; f.report.resourceArtifact = f.put('candidate-resources.jsonl', null, Buffer.from(rows.map(r => JSON.stringify(r)).join('\n')+'\n')); await assert.rejects(f.validate(), /committed kernel/);
  const g = fixture(); const optional = bytes.get(g.report.resourceArtifact.sha256).toString().trimEnd().split('\n').map(JSON.parse); optional.forEach(row => { row.kernelMemoryPeakBytes = null; row.kernelPidsPeak = null; }); g.execution.isolationProof.terminalExecution.lastValidSample.kernelMemoryPeakBytes = null; g.execution.isolationProof.terminalExecution.lastValidSample.kernelPidsPeak = null; g.report.resourceArtifact = g.put('candidate-resources.jsonl', null, Buffer.from(optional.map(r => JSON.stringify(r)).join('\n')+'\n')); await g.validate();
});
test('original full-qualified train/render execution remains a separate valid noncandidate reader', () => {
  for (const action of ['gaussian-train','spatial-render']) {
    const f = fixture(action), attemptId = f.spec.attemptId, unit = `zb-forensics-gpu-${attemptId}.scope`, controlGroup = `/app.slice/${unit}`;
    const process = { pid: 1001, startTicks: 100100, bootId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
    const sample = { samples: 1, hostAvailableBytes: 100 * 1024 ** 3, minimumObservedHostAvailableBytes: 100 * 1024 ** 3, firstObservedAt: 2, lastObservedAt: 2 };
    const hierarchy = [`/sys/fs/cgroup${controlGroup}`, '/sys/fs/cgroup/app.slice', '/sys/fs/cgroup'].map(path => ({ path, state: 'present', cpus: [2,3] }));
    const cpuAllocation = { schema: 'forensic-cpu-allocation/v1', status: 'resolved', cgroupVersion: 2, scopePath: controlGroup, processId: process.pid, requestedCount: 2, hierarchy, processAffinity: { source: 'sched_getaffinity', state: 'present', cpus: [2,3] }, systemdAffinity: null, source: hierarchy[0].path+'/cpuset.cpus.effective', authority: 'kernel-cgroup-and-process-intersection', effectiveCpus: [2,3], effectiveCount: 2, selectedCpus: [2,3], appliedCpus: [2,3], appliedCount: 2, reason: null };
    const scope = { schema: 'forensic-gpu-scope/v1', attemptId, unit, process, phase: 'settled', controlGroup, invocationId: 'a'.repeat(32), kernel: { memoryMaxBytes: f.spec.resources.ramBytes, memorySwapMaxBytes: 0, maxTasks: 64, runtimeMaxUsec: f.spec.resources.timeoutSeconds * 1e6 }, resourcesObserved: sample, cpuAllocation, settlement: { checkedAt: 4, processAbsent: true, cgroupEmpty: true, deviceContextAbsent: true }, terminalObservation: { observedAt: 4, manager: { LoadState: 'not-found', ActiveState: 'inactive', ControlGroup: '', InvocationID: '' }, processIdentity: null, cgroupEvents: null, deviceProcessIds: [], scopeMissing: true, settled: true } };
    const terminal = { schema: 'forensic-process-terminal/v1', attemptId, specSha256: f.spec.specSha256, launch: { requestedAt: 1, gateReleasedAt: 1.5, process, spawnedPid: process.pid }, policies: f.spec.resources, exit: { observedAt: 3, returnCode: 0, exitCode: 0, signal: null }, lastValidSample: sample, accounting: { status: 'sampled', error: null }, scope: clone(scope), guardianIntervention: null, cleanupError: null, classification: 'process-succeeded', error: null };
    const execution = { isolation: 'landlock-seccomp-gpu-sibling/v1', network: 'denied', resources: f.spec.resources, runtimeEntropy: { schema: 'forensic-runtime-entropy/v1', policySource: 'spatial_gpu_runtime.entropy_dependency/v1', getrandom: 'existing-allowed', device: { path: '/dev/urandom', type: 'character', major: 1, minor: 9, access: 'read-only', landlockAccess: 'READ_FILE' } }, commands: [{ terminal, gpuScope: clone(scope), returnCode: 0 }], error: null, isolationProof: { ...scope, terminalExecution: terminal } };
    consumer.validateGpuExecution(execution, f.spec, attemptId, 'complete');
    execution.candidateRuntime = {}; assert.throws(() => consumer.validateGpuExecution(execution, f.spec, attemptId, 'complete'), /purpose/);
  }
});

function d1cTrainingFixture() {
 const descriptor={phase:'deterministic',oracle:{sha256:'a'.repeat(64)},diagnosticExtension:{sha256:'b'.repeat(64)}};
 const request={action:'gaussian-train',parameters:{policy:{iterations:1000}},gpuBudgetBytes:8589934592};
 const outputs=['d1c-trajectory.jsonl',...Array.from({length:4},(_,i)=>`d1c-diagnostics-${i}.npz`)].map((basename,i)=>({basename,sha256:String(i).repeat(64),byteLength:64}));
 const report={schema:'forensic-spatial-d1c-training/v1',success:true,scientificQualification:false,trainingPerformed:true,mode:'deterministic',request,requestCanonicalSha256:canonical.forensicHash(request),sourcePins:{oracle:descriptor.oracle.sha256,diagnosticExtension:descriptor.diagnosticExtension.sha256},completeIterations:1000,checkpointSteps:[500,1000],trajectory:clone(outputs[0]),tensors:clone(outputs.slice(1))};
 return {descriptor,request,outputs,report,validate(impl=consumer){impl.validateD1cTrainingReport(this.report,this.descriptor,this.request,this.outputs);}};
}
test('D1c full training report joins the original request and all four bounded tensor shards',()=>{
 for(const mode of ['atomic','deterministic']){const f=d1cTrainingFixture();f.report.mode=f.descriptor.phase=mode;f.validate();assert.equal(f.report.scientificQualification,false);}
 for(const mutate of [f=>{f.report.mode='atomic';},f=>{f.report.request={...f.request,gpuBudgetBytes:1};},f=>{f.report.requestCanonicalSha256='f'.repeat(64);},f=>{f.report.sourcePins.oracle='f'.repeat(64);},f=>{f.report.sourcePins.diagnosticExtension='f'.repeat(64);},f=>{f.report.completeIterations=999;},f=>{f.report.checkpointSteps=[250,500,750,1000];},f=>{f.report.tensors.pop();},f=>{f.report.tensors.reverse();},f=>{f.report.tensors[3].sha256='f'.repeat(64);},f=>{f.report.trajectory.sha256='f'.repeat(64);},f=>{f.report.scientificQualification=true;}]){const f=d1cTrainingFixture();mutate(f);assert.throws(()=>f.validate(),/D1c training diagnostics/);}
});
test('removing D1c supplemental output joins admits an altered fourth diagnostic shard',()=>{
 const needle='!sameJson(scientific.tensors, [0, 1, 2, 3].map(i => actualOutputs.find(v => v.basename === `d1c-diagnostics-${i}.npz`)))';assert.ok(source.includes(needle));
 const mutant=implementation(source.replace(needle,'false')),f=d1cTrainingFixture();f.report.tensors[3].sha256='f'.repeat(64);
 assert.throws(()=>f.validate(),/D1c training diagnostics/);assert.doesNotThrow(()=>f.validate(mutant));
});
