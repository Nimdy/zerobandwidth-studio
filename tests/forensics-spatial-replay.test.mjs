import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { forensicHash as F } from '@/lib/forensics/canonical';
import { parseExperimentSpec } from '@/lib/forensics/contracts';
import { INDEX_CANONICAL_VERSION } from '@/lib/forensics/index-canonical';
import * as policy from '@/lib/forensics/spatial-repeatability';
import * as replay from '@/lib/forensics/spatial-replay';
import { resolveSpatialReplay, verifySpatialReplayFiles, readPrivateReplayFile } from '@/lib/forensics/spatial-replay-server';
import { resolveSpatialQualification, assertSpatialCampaignAdmissionAvailable, assertSpatialQualification, assertSpatialQualificationInheritance } from '@/lib/forensics/spatial-qualification-server';
import { FORENSIC_GPU_PROFILE } from '@/lib/forensics/gpu-profile';

const H = policy.spatialQualificationHash, copy = structuredClone, sha = v => createHash('sha256').update(v).digest('hex');
const originalAt = '2026-10-02T12:00:00.000Z', sealedAt = '2026-10-02T12:01:00.000Z', amendmentAt = '2026-10-02T12:02:00.000Z', nextAt = '2026-10-02T12:03:00.000Z';
function fixture() {
  const caseId = randomUUID(), evidenceId = randomUUID(), campaignId = randomUUID(), datasetId = randomUUID(), impl = sha('same GPU implementation');
  const source = (name, bytes = name) => ({ path: '/repo/' + name, sha256: sha(bytes), byteLength: Buffer.byteLength(bytes) });
  const originalScript = source('forensics-server/spatial_child.py'), adapter = { ...source('forensics-server/cpu_output/entry.py'), repoPath: 'forensics-server/cpu_output/entry.py' };
  const before = { schema: 'forensics-tool-capsule/v1', tools: { spatial_cpu: { script: originalScript, readFiles: [source('library.so')], readDirs: ['/lib'], directoryFiles: [], executable: source('python'), versionOutput: 'F5 CPU frozen metrics' }, unrelated: { retained: true } } };
  const after = copy(before); after.tools.spatial_cpu.script = (({ repoPath: _, ...r }) => r)(adapter); after.tools.spatial_cpu.readFiles.push(originalScript); after.tools.spatial_cpu.versionOutput += '; output adapter write-only/v1';
  const bytes = new Map([['/private/before.json', Buffer.from(JSON.stringify(before))], ['/private/after.json', Buffer.from(JSON.stringify(after))]]);
  const cap = name => ({ path: name, sha256: sha(bytes.get(name)), byteLength: bytes.get(name).length });
  const cpu = F(before), gpu = sha('unchangedGPUenvironment');
  const revisions = policy.QUALIFIED_SPATIAL_ANALYZERS.map(id => ({ id, version: '1', implementationSha256: impl, environmentSha256: ['gaussian-train', 'spatial-render'].includes(id) ? gpu : cpu }));
  const frameIds = Array.from({ length: 12 }, (_, i) => `${evidenceId}:${i}`), split = { version: 'spatial-dataset-policy/v1', trainFrameIds: frameIds.slice(0, 7), validationFrameIds: frameIds.slice(7, 8), heldOutFrameIds: frameIds.slice(8), masks: [], seed: 7 };
  const dataset = { policy: split, sourceGeometrySha256: sha('geometry'), frames: frameIds.map(frameId => ({ frameId, camera: { center: [0, 0, 0] }, sourceIdentity: { sourceEvidenceId: evidenceId, frameId } })) };
  const artifact = name => ({ id: randomUUID(), sha256: sha(name), byteLength: 10, role: 'analysis-report', storage: 'derived', objectKey: sha(name) });
  const datasetArtifact = artifact('dataset'), trainingArtifact = artifact('training'), datasetReceipt = { id: datasetId, caseId, analyzer: revisions[0], receiptSha256: sha('dataset-receipt'), completion: 'complete', outputs: [datasetArtifact, trainingArtifact], execution: {} };
  const campaign = { schema: 'forensic-spatial-campaign/v1', id: campaignId, caseId, policySha256: H(policy.SPATIAL_REPEATABILITY_POLICY), canonicalizationVersion: INDEX_CANONICAL_VERSION, repeatCount: 3,
    dataset: { receiptId: datasetId, receiptSha256: datasetReceipt.receiptSha256, datasetSha256: datasetArtifact.sha256, trainingSha256: trainingArtifact.sha256, geometrySha256: dataset.sourceGeometrySha256, splitSha256: H(split), cameraSha256: H(dataset.frames.map(({ frameId, camera }) => ({ frameId, camera }))), frameIdentitiesSha256: H(dataset.frames.map(({ frameId, sourceIdentity }) => ({ frameId, sourceIdentity }))), sourceEvidence: [{ id: evidenceId, sha256: sha('F1') }] },
    scientificSources: Object.fromEntries(policy.FROZEN_SPATIAL_SOURCE_PATHS.map(p => [p, sha(p)])),
    trainingPolicy: { version: 'gaussian-train-policy/v1', seed: 7, iterations: 1000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: 0.005, shDegree: 0, densification: 'disabled-v1' },
    renderPolicies: [{ version: 'spatial-render-policy/v1', mode: 'held-out', frameIds: split.heldOutFrameIds, camera: null, background: [0, 0, 0] }],
    evaluationPolicy: { version: 'spatial-evaluation-policy/v1', metrics: 'rgb-unit-range-v1', regionGrid: 4 }, consistencyPolicy: { version: 'scene-consistency-policy/v1', thresholds: 'descriptive-v1' }, analyzers: revisions };
  const note = (body, at) => ({ id: randomUUID(), caseId, kind: 'human-note', actor: 'local-analyst', at, subjectId: caseId, details: { note: JSON.stringify(body), supersedes: null } });
  const policyNote = note({ schema: 'forensic-spatial-policy-freeze/v1', policy: policy.SPATIAL_REPEATABILITY_POLICY, policySha256: campaign.policySha256 }, '2026-10-02T11:00:00.000Z');
  const planNote = note({ schema: 'forensic-spatial-campaign-freeze/v1', campaign, planSha256: H(campaign) }, '2026-10-02T11:01:00.000Z');
  const binding = { schema: 'forensic-spatial-qualification-binding/v1', policyId: policy.SPATIAL_REPEATABILITY_ID, policySha256: campaign.policySha256, freezeEventId: policyNote.id, planSha256: H(campaign), planEventId: planNote.id, campaignId, repeatIndex: 0, repeatCount: 3, canonicalizationVersion: INDEX_CANONICAL_VERSION };
  const specs = [], attempts = [], receipts = [datasetReceipt], notes = [policyNote, planNote];
  const inputRow = (a, role) => ({ evidenceId, artifact: a, role, ordinal: 0 });
  function add(id, index, inputs, parameters, status = 'succeeded', reference = undefined) {
    const analyzer = reference && ['spatial-evaluate', 'scene-consistency'].includes(id) ? replay.replayCpuRevision(amendment, id) : revisions.find(a => a.id === id);
    const material = { schema: ['gaussian-train', 'spatial-render'].includes(id) ? 'forensic-experiment/v2' : 'forensic-experiment/v1', id: randomUUID(), caseId, inputs, parameters, parametersSha256: F(parameters), analyzer, qualification: { ...binding, repeatIndex: index }, ...(reference ? { qualificationAmendment: copy(reference) } : {}), createdAt: reference ? nextAt : originalAt,
      resources: ['gaussian-train', 'spatial-render'].includes(id) ? { ramBytes: 17179869184, scratchBytes: 268435456, threads: 2, timeoutSeconds: id === 'gaussian-train' ? 1800 : 300, gpu: true, gpuProfile: FORENSIC_GPU_PROFILE } : { ramBytes: 1073741824, scratchBytes: 1073741824, threads: 1, timeoutSeconds: 120, gpu: false } };
    const spec = { ...material, specSha256: F(material) }, attempt = { id: randomUUID(), experimentId: spec.id, caseId, status };
    const receipt = { id: attempt.id, attemptId: attempt.id, experimentId: spec.id, caseId, specSha256: spec.specSha256, receiptSha256: sha(spec.specSha256), analyzer, completion: status === 'succeeded' ? 'complete' : 'failed', sealedAt: reference ? '2026-10-02T12:04:00.000Z' : sealedAt, outputs: [artifact(id + index + specs.length)], execution: { qualification: copy(spec.qualification), ...(reference ? { qualificationAmendment: copy(reference) } : {}), ...(status === 'failed' ? { service: { error: { code: 'parser-failed' } } } : {}) } };
    specs.push(spec); attempts.push(attempt); receipts.push(receipt); return { spec, receipt, attempt };
  }
  const train = add('gaussian-train', 0, [inputRow(trainingArtifact, 'spatial-training')], { policy: campaign.trainingPolicy, datasetSha256: datasetArtifact.sha256, trainingSha256: trainingArtifact.sha256 });
  const render = add('spatial-render', 0, [inputRow(train.receipt.outputs[0], 'spatial-gaussian-state')], { policy: campaign.renderPolicies[0], datasetSha256: datasetArtifact.sha256, stateSha256: train.receipt.outputs[0].sha256 });
  const failed = add('spatial-evaluate', 0, [inputRow(render.receipt.outputs[0], 'spatial-render')], { policy: campaign.evaluationPolicy, datasetSha256: datasetArtifact.sha256, renderSha256: render.receipt.outputs[0].sha256, targets: split.heldOutFrameIds.map(frameId => ({ frameId, targetSha256: sha(frameId), masks: [] })) }, 'failed');
  const ref = ({ spec, receipt }) => ({ receiptId: receipt.id, receiptSha256: receipt.receiptSha256, specSha256: spec.specSha256 });
  const amendment = { schema: 'forensic-spatial-evaluator-replay-amendment/v1', canonicalizationVersion: INDEX_CANONICAL_VERSION, campaign: { caseId, campaignId, policySha256: binding.policySha256, freezeEventId: binding.freezeEventId, planSha256: binding.planSha256, planEventId: binding.planEventId }, original: { train: ref(train), render: ref(render), failedEvaluation: ref(failed) }, evaluation: { inputsSha256: H(failed.spec.inputs), parametersSha256: failed.spec.parametersSha256 }, cpu: { implementationSha256: impl, beforeEnvironmentSha256: cpu, afterEnvironmentSha256: F(after), beforeCapsule: cap('/private/before.json'), afterCapsule: cap('/private/after.json'), adapterSources: [adapter] } };
  const amendmentNote = note({ schema: 'forensic-spatial-evaluator-replay-freeze/v1', amendment, amendmentSha256: H(amendment) }, amendmentAt); notes.push(amendmentNote);
  const reference = { schema: 'forensic-spatial-evaluator-replay-binding/v1', eventId: amendmentNote.id, amendmentSha256: H(amendment) };
  const deps = { audit: () => notes, experiments: () => specs, attempts: () => attempts, receipts: () => receipts, spec: id => specs.find(s => s.id === id), sourceRoot: '/repo', replayFileBytes: async p => bytes.get(p), sourceBytes: async p => Buffer.from(p), evidence: () => ({ id: evidenceId, caseId, original: { sha256: sha('F1') } }), dataset: async () => ({ receipt: datasetReceipt, dataset, datasetArtifact, trainingArtifact }), ancestor: source => receipts.find(r => r.analyzer.id === 'gaussian-train' && r.execution?.qualification.repeatIndex === source.execution?.qualification.repeatIndex) };
  const input = { caseId, analyzerId: 'spatial-evaluate', qualification: copy(binding), qualificationAmendment: copy(reference), parameters: copy(failed.spec.parameters), inputs: copy(failed.spec.inputs), sourceReceiptIds: [render.receipt.id], analyzer: replay.replayCpuRevision(amendment, 'spatial-evaluate'), createdAt: nextAt };
  function freeze() { reference.amendmentSha256 = H(amendment); input.qualificationAmendment = copy(reference); amendmentNote.details.note = JSON.stringify({ schema: 'forensic-spatial-evaluator-replay-freeze/v1', amendment, amendmentSha256: H(amendment) }); }
  function finishEvaluation() { return add('spatial-evaluate', 0, copy(input.inputs), copy(input.parameters), 'succeeded', reference); }
  function consistency(e) { return add('scene-consistency', 0, [inputRow(e.receipt.outputs[0], 'spatial-evaluation')], { policy: campaign.consistencyPolicy, datasetSha256: datasetArtifact.sha256, evaluationSha256s: [e.receipt.outputs[0].sha256] }, 'succeeded', reference); }
  return { input, deps, amendment, reference, amendmentNote, binding, campaign, specs, attempts, receipts, notes, before, after, bytes, adapter, train, render, failed, add, freeze, finishEvaluation, consistency, inputRow, trainingArtifact };
}

test('closed amendment binds immutable versions without changing old policy/campaign/specs', async () => {
  const f = fixture(), originals = copy([f.campaign, f.binding, f.specs, f.receipts]);
  assert.deepEqual(replay.parseSpatialReplayBinding(f.reference), f.reference); assert.deepEqual(replay.parseSpatialReplayAmendment(f.amendment), f.amendment);
  assert.deepEqual(await resolveSpatialQualification(f.input, f.deps), f.binding);
  assert.doesNotThrow(() => assertSpatialCampaignAdmissionAvailable(f.input, f.deps));
  assert.deepEqual([f.campaign, f.binding, f.specs, f.receipts], originals);
  assert.ok(Buffer.byteLength(f.amendmentNote.details.note) < 8000);
  const old = copy(f.input); delete old.qualificationAmendment; await assert.rejects(resolveSpatialQualification(old, f.deps), /stopped attempt/);
});
test('authority and exact original facts fail closed through actual resolver', async () => {
  for (const alter of [
    f => f.input.qualificationAmendment.extra = true, f => f.input.qualificationAmendment.amendmentSha256 = sha('wrong'),
    f => f.amendmentNote.actor = 'other', f => f.amendmentNote.at = nextAt,
    f => f.notes.push({ kind: 'supersession', details: { supersedes: f.reference.eventId } }),
    f => { f.amendment.original.failedEvaluation.receiptSha256 = sha('wrong'); f.freeze(); },
    f => { f.amendment.campaign.planSha256 = sha('wrong'); f.freeze(); },
    f => f.failed.attempt.status = 'cancelled', f => f.failed.receipt.execution.service.error.code = 'timeout',
    f => f.render.receipt.receiptSha256 = sha('drift'), f => f.train.spec.analyzer.environmentSha256 = sha('drift'),
    f => { f.amendment.cpu.implementationSha256 = sha('new GPU closure'); f.freeze(); },
    f => f.input.inputs[0].artifact.sha256 = sha('changed'), f => f.input.inputs[0].ordinal = 1,
    f => f.input.parameters.targets[0].targetSha256 = sha('changed'), f => f.input.sourceReceiptIds = [randomUUID()],
    f => f.input.analyzer.environmentSha256 = sha('different adapter'), f => f.deps.sourceBytes = async () => Buffer.from('drift'),
  ]) { const f = fixture(); alter(f); await assert.rejects(resolveSpatialQualification(f.input, f.deps), /Spatial/); }
});
test('capsule delta permits only entrypoint, exact supporting leaves and fixed version suffix', async () => {
  const f = fixture(); replay.validateSpatialReplayCapsules(f.before, f.after, f.amendment);
  for (const change of [
    x => x.tools.spatial_cpu.readDirs.push('/outputs'), x => x.tools.spatial_cpu.directoryFiles.push({ path: '/directory' }),
    x => x.tools.spatial_cpu.executable.sha256 = sha('wrong'), x => x.tools.unrelated.retained = false,
    x => x.tools.spatial_cpu.readFiles.push({ path: '/extra', sha256: sha('x'), byteLength: 1 }),
    x => x.tools.spatial_cpu.readFiles.pop(), x => x.tools.spatial_cpu.versionOutput += '; broader',
    x => x.tools.spatial_cpu.script.path = '/foreign/adapter.py', x => x.tools.spatial_cpu.readFiles.push(copy(x.tools.spatial_cpu.readFiles[0])),
  ]) { const next = copy(f.after); change(next); assert.throws(() => replay.validateSpatialReplayCapsules(f.before, next, f.amendment)); }
  const a = copy(f.amendment); a.cpu.adapterSources[0].repoPath = 'forensics-server/runtime.py'; assert.throws(() => replay.parseSpatialReplayAmendment(a));
  a.cpu.adapterSources[0].repoPath = 'forensics-server/candidate/cuda_workload.py'; assert.throws(() => replay.parseSpatialReplayAmendment(a));
  const authority = resolveSpatialReplay(f.input, f.binding, f.deps); f.bytes.set('/private/after.json', Buffer.from('{}'));
  await assert.rejects(verifySpatialReplayFiles(authority, f.deps), /byte identity/);
});
test('one repaired evaluation: write fence rejects a concurrent winner and prelaunch permits only itself', async () => {
  const f = fixture(); await resolveSpatialQualification(f.input, f.deps); const e = f.finishEvaluation(); e.attempt.status = 'queued';
  assert.throws(() => assertSpatialCampaignAdmissionAvailable(f.input, f.deps), /already admitted/);
  await assert.rejects(resolveSpatialQualification(f.input, f.deps), /already admitted/);
  await assertSpatialQualification(e.spec, f.deps);
  e.spec.qualificationAmendment.eventId = randomUUID(); await assert.rejects(assertSpatialQualification(e.spec, f.deps), /note is missing/);
});
test('every other or replacement failure stops; exception does not match by analyzer or repeat alone', async () => {
  for (const status of ['failed', 'refused', 'cancelled', 'interrupted']) {
    const f = fixture(), extra = f.add('spatial-render', 0, [], {}, status); await assert.rejects(resolveSpatialQualification(f.input, f.deps), /stopped attempt/);
    assert.notEqual(extra.attempt.id, f.failed.attempt.id);
  }
  const f = fixture(), e = f.finishEvaluation(); e.attempt.status = 'failed'; e.receipt.completion = 'failed';
  await assert.rejects(assertSpatialQualification(e.spec, f.deps), /stopped attempt/);
});
test('second training requires repaired evaluation and its consistency; original training is retained', async () => {
  const f = fixture(); Object.assign(f.input, { analyzerId: 'gaussian-train', analyzer: f.train.spec.analyzer, inputs: f.train.spec.inputs, parameters: f.train.spec.parameters, sourceReceiptIds: [f.campaign.dataset.receiptId], qualification: { ...f.binding, repeatIndex: 1 } });
  await assert.rejects(resolveSpatialQualification(f.input, f.deps), /repaired evaluation/);
  // Preserve exact evaluator input, not the now-selected training input.
  const e = f.add('spatial-evaluate', 0, f.failed.spec.inputs, f.failed.spec.parameters, 'succeeded', f.reference);
  await assert.rejects(resolveSpatialQualification(f.input, f.deps), /corresponding consistency/);
  const c = f.consistency(e); await resolveSpatialQualification(f.input, f.deps); assertSpatialCampaignAdmissionAvailable(f.input, f.deps);
  c.receipt.execution.qualificationAmendment.amendmentSha256 = sha('changed'); await assert.rejects(resolveSpatialQualification(f.input, f.deps), /corresponding consistency/);
  c.receipt.execution.qualificationAmendment = copy(f.reference); f.input.qualification.repeatIndex = 0;
  await assert.rejects(resolveSpatialQualification(f.input, f.deps), /cannot be repeated/);
});
test('consistency joins only repaired evaluation and future evaluations retain exact heldout targets', async () => {
  const f = fixture(), e = f.finishEvaluation();
  Object.assign(f.input, { analyzerId: 'scene-consistency', analyzer: replay.replayCpuRevision(f.amendment, 'scene-consistency'), inputs: [f.inputRow(e.receipt.outputs[0], 'spatial-evaluation')], parameters: { policy: f.campaign.consistencyPolicy, datasetSha256: f.campaign.dataset.datasetSha256, evaluationSha256s: [e.receipt.outputs[0].sha256] }, sourceReceiptIds: [e.receipt.id] });
  await resolveSpatialQualification(f.input, f.deps);
  f.input.sourceReceiptIds = [f.failed.receipt.id]; await assert.rejects(resolveSpatialQualification(f.input, f.deps), /repaired evaluation/);
  f.consistency(e);
  const t = f.add('gaussian-train', 1, f.train.spec.inputs, f.train.spec.parameters, 'succeeded', f.reference), r = f.add('spatial-render', 1, [f.inputRow(t.receipt.outputs[0], 'spatial-gaussian-state')], f.render.spec.parameters, 'succeeded', f.reference);
  Object.assign(f.input, { analyzerId: 'spatial-evaluate', analyzer: replay.replayCpuRevision(f.amendment, 'spatial-evaluate'), inputs: [f.inputRow(r.receipt.outputs[0], 'spatial-render')], parameters: { ...copy(f.failed.spec.parameters), renderSha256: r.receipt.outputs[0].sha256 }, sourceReceiptIds: [r.receipt.id], qualification: { ...f.binding, repeatIndex: 1 } });
  await resolveSpatialQualification(f.input, f.deps);
  f.input.parameters.targets.reverse(); await assert.rejects(resolveSpatialQualification(f.input, f.deps), /targets/);
});
test('new amendment is part of spec hash and old reader remains byte-for-byte strict', () => {
  const f = fixture(); for (const s of f.specs) assert.deepEqual(parseExperimentSpec(s), s);
  const e = f.finishEvaluation(); assert.deepEqual(parseExperimentSpec(e.spec), e.spec);
  const changed = copy(e.spec); changed.qualificationAmendment.amendmentSha256 = sha('wrong'); assert.throws(() => parseExperimentSpec(changed), /hash/);
  delete changed.qualification; const { specSha256: _, ...body } = changed; changed.specSha256 = F(body); assert.throws(() => parseExperimentSpec(changed), /original scene qualification/);
});
test('private capsule reader accepts exact owner-only bytes and refuses unsafe mode/symlink', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'f5-replay-files-'));
  try {
    const p = path.join(dir, 'capsule.json'); await writeFile(p, '{}', { mode: 0o600 }); assert.equal((await readPrivateReplayFile(p)).toString(), '{}');
    await (await import('node:fs/promises')).chmod(p, 0o644); await assert.rejects(readPrivateReplayFile(p), /private/);
    await (await import('node:fs/promises')).symlink(p, path.join(dir, 'alias')); await assert.rejects(readPrivateReplayFile(path.join(dir, 'alias')));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('causal removal of replay input and progression guards admits forbidden requests', async () => {
  const filename = path.resolve('lib/forensics/spatial-replay-server.ts'), original = await readFile(filename, 'utf8');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'f5-replay-mutants-'));
  try {
    for (const [name, from, to, setup, expected] of [
      ['input', 'spatialQualificationHash(input.inputs) !== amendment.evaluation.inputsSha256', 'false', f => { f.input.inputs[0].artifact.sha256 = sha('foreign'); }, /inputs/],
      ['ordinal', 'for (let i = 0; i < binding.repeatIndex; i++) consistencyComplete(i);', 'for (let i = 0; i < 0; i++) consistencyComplete(i);', f => { Object.assign(f.input, { analyzerId: 'gaussian-train', analyzer: f.train.spec.analyzer, inputs: f.train.spec.inputs, parameters: f.train.spec.parameters, sourceReceiptIds: [f.campaign.dataset.receiptId], qualification: { ...f.binding, repeatIndex: 1 } }); }, /repaired evaluation/],
    ]) {
      assert.ok(original.includes(from)); let code = original.replace(from, to).replace('import "server-only";', '');
      code = code.replaceAll(/from "\.\/([^"\n]+)"/g, (_, n) => `from ${JSON.stringify(pathToFileURL(path.resolve('lib/forensics', n + '.ts')).href)}`);
      const file = path.join(dir, name + '.ts'); await writeFile(file, code); const mod = await import(pathToFileURL(file).href);
      const f = fixture(); setup(f); assert.throws(() => resolveSpatialReplay(f.input, f.input.qualification, f.deps), expected);
      assert.ok(mod.resolveSpatialReplay(f.input, f.input.qualification, f.deps));
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});


test('qualified CPU descendants cannot omit binding at admission or prelaunch; unrelated legacy remains readable', async () => {
  const f = fixture(), unbound = { ...f.input, qualification: undefined, qualificationAmendment: undefined };
  assert.throws(() => assertSpatialQualificationInheritance(unbound, f.deps), /must inherit/);
  const s = copy(f.failed.spec); delete s.qualification;
  await assert.rejects(assertSpatialQualification(s, f.deps), /must inherit/);
  const foreign = { ...f.input, qualification: { ...f.binding, repeatIndex: 1 } };
  assert.throws(() => assertSpatialQualificationInheritance(foreign, f.deps), /must inherit/);
  f.render.receipt.execution = {};
  assert.doesNotThrow(() => assertSpatialQualificationInheritance(unbound, f.deps));
  await assertSpatialQualification(s, f.deps);
});
test('removing inheritance and exact stopped-attempt exception guards causes forbidden successors', async () => {
  const sourcePath = path.resolve('lib/forensics/spatial-qualification-server.ts'), source = await readFile(sourcePath, 'utf8');
  const temp = await mkdtemp(path.join(os.tmpdir(), 'f5-replay-law-mutants-'));
  try {
    for (const [fragment, action] of [
      ['if (bound.length && (!input.qualification || bound.some(r => !spatialQualificationSame(r!.execution.qualification, input.qualification)))) fail("campaign CPU descendant must inherit its original qualification binding");', async m => { const f = fixture(); m.assertSpatialQualificationInheritance({ ...f.input, qualification: undefined }, f.deps); }],
      ['a.id !== replay?.failedAttemptId &&', async m => { const f = fixture(); f.add('spatial-render', 0, [], {}, 'failed'); await m.resolveSpatialQualification(f.input, f.deps); }],
    ]) {
      assert.ok(source.includes(fragment));
      // The second mutant simulates an overbroad exemption: every failed attempt is ignored.
      const changed = source.replace(fragment, fragment.startsWith('a.id') ? 'false &&' : '').replace('import "server-only";', '');
      const p = path.join(temp, randomUUID() + '.ts');
      await writeFile(p, changed.replaceAll(/from "\.\/(.*?)"/g, (_, name) => `from "${pathToFileURL(path.resolve('lib/forensics', name + '.ts')).href}"`));
      await action(await import(pathToFileURL(p).href));
    }
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('new run1 render waits for repaired evaluation and consistency, then frozen camera policy remains available', async () => {
  const f = fixture(); Object.assign(f.input, { analyzerId: 'spatial-render', analyzer: f.render.spec.analyzer, inputs: f.render.spec.inputs, parameters: f.render.spec.parameters, sourceReceiptIds: [f.train.receipt.id] });
  await assert.rejects(resolveSpatialQualification(f.input, f.deps), /repaired evaluation/);
  assert.throws(() => assertSpatialCampaignAdmissionAvailable(f.input, f.deps), /repaired evaluation/);
  const e = f.add('spatial-evaluate', 0, f.failed.spec.inputs, f.failed.spec.parameters, 'succeeded', f.reference);
  await assert.rejects(resolveSpatialQualification(f.input, f.deps), /corresponding consistency/);
  f.consistency(e);
  await resolveSpatialQualification(f.input, f.deps); assertSpatialCampaignAdmissionAvailable(f.input, f.deps);
  f.input.parameters = { ...f.input.parameters, policy: { ...f.input.parameters.policy, background: [1, 1, 1] } };
  await assert.rejects(resolveSpatialQualification(f.input, f.deps), /not explicitly frozen/);
});
test('removing run1 render completion guard reopens the independently reproduced sequencing gap', async () => {
  const file = path.resolve('lib/forensics/spatial-replay-server.ts'), source = await readFile(file, 'utf8');
  const guard = 'if (input.analyzerId === "spatial-render" && binding.repeatIndex === 0) consistencyComplete(0);';
  assert.equal(source.split(guard).length, 2);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'f5-replay-render-mutant-'));
  try {
    const mutant = path.join(dir, 'mutant.ts');
    await writeFile(mutant, source.replace(guard, '').replace('import "server-only";', '').replaceAll('from "./', 'from "@/lib/forensics/'), { mode: 0o600 });
    const m = await import(pathToFileURL(mutant).href), f = fixture();
    Object.assign(f.input, { analyzerId: 'spatial-render', analyzer: f.render.spec.analyzer, inputs: f.render.spec.inputs, parameters: f.render.spec.parameters, sourceReceiptIds: [f.train.receipt.id] });
    assert.throws(() => resolveSpatialReplay(f.input, f.binding, f.deps), /repaired evaluation/);
    assert.ok(m.resolveSpatialReplay(f.input, f.binding, f.deps));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
