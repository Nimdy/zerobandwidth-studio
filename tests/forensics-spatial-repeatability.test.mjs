import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import * as pure from '@/lib/forensics/spatial-repeatability';
import { resolveSpatialQualification, assertSpatialQualification, assertSpatialCampaignAdmissionAvailable } from '@/lib/forensics/spatial-qualification-server';
import { parseExperimentSpec } from '@/lib/forensics/contracts';
import { forensicHash } from '@/lib/forensics/canonical';
import { INDEX_CANONICAL_VERSION } from '@/lib/forensics/index-canonical';
import { FORENSIC_GPU_PROFILE } from '@/lib/forensics/gpu-profile';

const sha = value => createHash('sha256').update(value).digest('hex');
const H = pure.spatialQualificationHash;
const copy = structuredClone;
function fixture() {
  const caseId = randomUUID(), evidenceId = randomUUID(), datasetId = randomUUID(), campaignId = randomUUID();
  const frameIds = Array.from({ length: 12 }, (_, i) => `${randomUUID()}:${i}`);
  const split = { version: 'spatial-dataset-policy/v1', trainFrameIds: frameIds.slice(0, 7), validationFrameIds: frameIds.slice(7, 8), heldOutFrameIds: frameIds.slice(8), masks: [], seed: 7 };
  const camera = { model: 'PINHOLE', params: [430, 430, 256, 192], worldToCameraR: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], worldToCameraT: [0, 0, 0], center: [0, 0, 0] };
  const dataset = { policy: split, sourceGeometrySha256: sha('geometry'), frames: frameIds.map(frameId => ({ frameId, camera: copy(camera), sourceIdentity: { sourceEvidenceId: evidenceId, id: frameId, nativeSha256: sha(frameId + 'native'), displaySha256: sha(frameId + 'display') } })) };
  const artifact = name => ({ id: randomUUID(), sha256: sha(name), byteLength: 20, role: 'analysis-report', storage: 'derived', objectKey: sha(name) });
  const datasetArtifact = artifact('dataset'), trainingArtifact = artifact('training');
  const revisions = pure.QUALIFIED_SPATIAL_ANALYZERS.map(id => ({ id, version: '1', implementationSha256: sha(id), environmentSha256: sha(id + 'env') }));
  const scientificSources = Object.fromEntries(pure.FROZEN_SPATIAL_SOURCE_PATHS.map(p => [p, sha(p)]));
  const campaign = { schema: 'forensic-spatial-campaign/v1', id: campaignId, caseId, policySha256: H(pure.SPATIAL_REPEATABILITY_POLICY), canonicalizationVersion: INDEX_CANONICAL_VERSION, repeatCount: 3,
    dataset: { receiptId: datasetId, receiptSha256: sha('dataset-receipt'), datasetSha256: datasetArtifact.sha256, trainingSha256: trainingArtifact.sha256, geometrySha256: dataset.sourceGeometrySha256, splitSha256: H(split), cameraSha256: H(dataset.frames.map(({ frameId, camera }) => ({ frameId, camera }))), frameIdentitiesSha256: H(dataset.frames.map(({ frameId, sourceIdentity }) => ({ frameId, sourceIdentity }))), sourceEvidence: [{ id: evidenceId, sha256: sha('F1') }] },
    scientificSources, trainingPolicy: { version: 'gaussian-train-policy/v1', seed: 7, iterations: 1000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: 0.005, shDegree: 0, densification: 'disabled-v1' },
    renderPolicies: [{ version: 'spatial-render-policy/v1', mode: 'held-out', frameIds: split.heldOutFrameIds, camera: null, background: [0, 0, 0] }],
    evaluationPolicy: { version: 'spatial-evaluation-policy/v1', metrics: 'rgb-unit-range-v1', regionGrid: 4 }, consistencyPolicy: { version: 'scene-consistency-policy/v1', thresholds: 'descriptive-v1' }, analyzers: revisions };
  const note = (value, at) => ({ id: randomUUID(), caseId, kind: 'human-note', actor: 'local-analyst', at, subjectId: caseId, details: { note: JSON.stringify(value), supersedes: null } });
  const policyNote = note({ schema: 'forensic-spatial-policy-freeze/v1', policy: copy(pure.SPATIAL_REPEATABILITY_POLICY), policySha256: H(pure.SPATIAL_REPEATABILITY_POLICY) }, '2026-10-02T15:00:00.000Z');
  const campaignNote = note({ schema: 'forensic-spatial-campaign-freeze/v1', campaign, planSha256: H(campaign) }, '2026-10-02T15:01:00.000Z');
  const binding = { schema: 'forensic-spatial-qualification-binding/v1', policyId: pure.SPATIAL_REPEATABILITY_ID, policySha256: campaign.policySha256, freezeEventId: policyNote.id, planSha256: H(campaign), planEventId: campaignNote.id, campaignId, repeatIndex: 0, repeatCount: 3, canonicalizationVersion: INDEX_CANONICAL_VERSION };
  const datasetReceipt = { id: datasetId, caseId, analyzer: revisions[0], completion: 'complete', receiptSha256: campaign.dataset.receiptSha256 };
  const records = { notes: [policyNote, campaignNote], specs: [], attempts: [], receipts: [datasetReceipt], evidence: { id: evidenceId, caseId, original: { sha256: sha('F1') } } };
  const context = { receipt: datasetReceipt, dataset, training: {}, datasetArtifact, trainingArtifact };
  const input = { caseId, analyzerId: 'gaussian-train', qualification: binding, parameters: { policy: copy(campaign.trainingPolicy), datasetSha256: datasetArtifact.sha256, trainingSha256: trainingArtifact.sha256 }, analyzer: revisions[1], sourceReceiptIds: [datasetId], createdAt: '2026-10-02T15:02:00.000Z' };
  const deps = { audit: () => records.notes, experiments: () => records.specs, attempts: () => records.attempts, receipts: () => records.receipts, evidence: () => records.evidence, spec: id => records.specs.find(s => s.id === id), dataset: async () => context, ancestor: receipt => receipt, sourceBytes: async p => Buffer.from(p) };
  return { ...records, records, context, campaign, binding, policyNote, campaignNote, input, deps };
}
function training(f, index, status = 'succeeded') {
  const qualification = { ...f.binding, repeatIndex: index }, spec = { id: randomUUID(), caseId: f.input.caseId, createdAt: '2026-10-02T15:02:00.000Z', analyzer: f.input.analyzer, qualification };
  const receipt = { id: randomUUID(), experimentId: spec.id, caseId: spec.caseId, analyzer: spec.analyzer, completion: 'complete', execution: { qualification }, outputs: [{ id: randomUUID(), sha256: sha('same-state-all-repeats') }] };
  f.specs.push(spec); f.attempts.push({ id: randomUUID(), experimentId: spec.id, status }); f.receipts.push(receipt); return { spec, receipt };
}
function mutatePolicyNote(f, fn) { const note = JSON.parse(f.policyNote.details.note); fn(note); f.policyNote.details.note = JSON.stringify(note); }

test('prospective policy and campaign are closed, versioned and index-canonical hashed', () => {
  const f = fixture(); assert.deepEqual(pure.parseSpatialRepeatabilityPolicy(copy(pure.SPATIAL_REPEATABILITY_POLICY)), pure.SPATIAL_REPEATABILITY_POLICY);
  assert.deepEqual(pure.parseSpatialCampaign(f.campaign), f.campaign); assert.deepEqual(pure.parseSpatialQualificationBinding(f.binding), f.binding);
  for (const change of [p => p.measurements.psnrMaximumRangeDb = 0.3, p => p.residualRegions.residualStrictlyGreaterThan = 0.2, p => p.relativeSpread.epsilon = 1e-9, p => p.extra = true]) { const p = copy(pure.SPATIAL_REPEATABILITY_POLICY); change(p); assert.throws(() => pure.parseSpatialRepeatabilityPolicy(p)); }
  for (const change of [p => p.repeatIndex = 3, p => p.extra = true, p => p.policySha256 = sha('different'), p => p.canonicalizationVersion = 'legacy']) { const p = copy(f.binding); change(p); assert.throws(() => pure.parseSpatialQualificationBinding(p)); }
  assert.ok(Buffer.byteLength(f.policyNote.details.note) < 8000); assert.ok(Buffer.byteLength(f.campaignNote.details.note) < 8000);
});
test('relative spread has one denominator, zero convention and rejects nonfinite/missing measurements', () => {
  assert.equal(pure.relativeSpread([0, 0, 0]), 0); assert.equal(pure.relativeSpread([0, 0, 3]), 3); assert.equal(pure.relativeSpread([95, 100, 105]), 0.1);
  for (const values of [[1, 2], [1, NaN, 2], [1, Infinity, 2], [1, -Infinity, 2], [-1, 0, 1]]) assert.throws(() => pure.relativeSpread(values));
});
test('principal residual components use exact six-face adjacency, all pairs and inclusive 0.80 IoU', () => {
  const a = Array.from({ length: 5 }, (_, i) => [i, 0, 0]), b = a.slice(0, 4);
  const pass = pure.comparePersistentRegions([a, b, a]); assert.equal(pass.status, 'stable'); assert.equal(pass.pairs.length, 3); assert.equal(pass.pairs[0].matches[0].iou, 0.8);
  assert.equal(pure.comparePersistentRegions([a, a.slice(0, 3), a]).status, 'unstable');
  assert.deepEqual(pure.comparePersistentRegions([[], [], []]).componentCounts, [0, 0, 0]); assert.equal(pure.comparePersistentRegions([[], [], []]).status, 'not-applicable');
  assert.equal(pure.comparePersistentRegions([[], a, a]).status, 'unstable');
  const diagonal = [[0, 0, 0], [1, 1, 0]]; assert.deepEqual(pure.comparePersistentRegions([diagonal, diagonal, diagonal]).componentCounts, [2, 2, 2]);
  assert.equal(pure.comparePersistentRegions([a, [...a, [50, 0, 0]], a]).status, 'unstable');
  assert.throws(() => pure.comparePersistentRegions([[[0, 0, 0], [0, 0, 0]], [], []]));
});
test('real binding helper accepts exact immutable notes and dataset without changing parameters', async () => {
  const f = fixture(), before = copy(f.input); assert.deepEqual(await resolveSpatialQualification(f.input, f.deps), f.binding); assert.deepEqual(f.input, before);
});
test('policy/hash/note/prospectivity and supersession guards reach actual helper', async () => {
  const changes = [
    f => mutatePolicyNote(f, p => p.policy.measurements.maeMaximumRelativeSpread = 0.1),
    f => mutatePolicyNote(f, p => p.policySha256 = sha('wrong')),
    f => f.policyNote.at = f.input.createdAt,
    f => f.campaignNote.at = '2026-10-02T15:03:00.000Z',
    f => f.policyNote.actor = 'other',
    f => f.notes.push({ kind: 'supersession', details: { supersedes: f.policyNote.id } }),
    f => f.notes.splice(0, 1),
    f => { const n = JSON.parse(f.campaignNote.details.note); n.campaign.trainingPolicy.seed = 8; f.campaignNote.details.note = JSON.stringify(n); },
  ];
  for (const change of changes) { const f = fixture(); change(f); await assert.rejects(resolveSpatialQualification(f.input, f.deps), /Spatial qualification/); }
});
test('exact source, camera, frame, split, dataset and F1 identities are not self-asserted by the campaign', async () => {
  for (const change of [
    f => f.deps.sourceBytes = async () => Buffer.from('drift'),
    f => f.context.dataset.frames[0].camera.params[0]++,
    f => f.context.dataset.frames[0].sourceIdentity.nativeSha256 = sha('wrong'),
    f => f.context.dataset.policy.trainFrameIds.reverse(),
    f => f.context.datasetArtifact.sha256 = sha('wrong'),
    f => f.context.trainingArtifact.sha256 = sha('wrong'),
    f => f.records.evidence.original.sha256 = sha('wrong'),
    f => f.input.analyzer = { ...f.input.analyzer, implementationSha256: sha('wrong') },
    f => f.input.parameters.policy.seed++,
    f => f.input.sourceReceiptIds = [randomUUID()],
  ]) { const f = fixture(); change(f); await assert.rejects(resolveSpatialQualification(f.input, f.deps)); }
});
test('three attempts are distinct by repetition identity even when output state bytes coincide', async () => {
  const f = fixture(); training(f, 0); f.input.qualification = { ...f.binding, repeatIndex: 1 }; await resolveSpatialQualification(f.input, f.deps);
  training(f, 1); f.input.qualification = { ...f.binding, repeatIndex: 2 }; await resolveSpatialQualification(f.input, f.deps);
  training(f, 2); await assert.rejects(resolveSpatialQualification(f.input, f.deps), /already admitted/);
});
test('failed, concurrent, duplicate and extra training attempts stop before any successor', async () => {
  for (const change of [
    f => { training(f, 0, 'failed'); f.input.qualification.repeatIndex = 1; },
    f => { training(f, 0, 'running'); f.input.qualification.repeatIndex = 1; },
    f => { training(f, 0); },
    f => { const x = training(f, 0); f.attempts.push({ id: randomUUID(), experimentId: x.spec.id, status: 'succeeded' }); },
    f => { training(f, 0); training(f, 0); },
    f => f.input.qualification.repeatIndex = 2,
  ]) { const f = fixture(); change(f); await assert.rejects(resolveSpatialQualification(f.input, f.deps)); }
});
test('render requires explicit frozen camera policy and same repetition receipt lineage', async () => {
  const f = fixture(), trained = training(f, 0); f.input.analyzerId = 'spatial-render'; f.input.analyzer = f.campaign.analyzers[2];
  f.input.sourceReceiptIds = [trained.receipt.id]; f.input.parameters = { policy: copy(f.campaign.renderPolicies[0]), stateSha256: trained.receipt.outputs[0].sha256, datasetSha256: f.campaign.dataset.datasetSha256, views: [] };
  await resolveSpatialQualification(f.input, f.deps);
  f.input.qualification = { ...f.binding, repeatIndex: 1 }; await assert.rejects(resolveSpatialQualification(f.input, f.deps), /lineage/);
  f.input.qualification = f.binding; f.input.parameters.policy.background = [1, 0, 0]; await assert.rejects(resolveSpatialQualification(f.input, f.deps), /not explicitly frozen/);
});
test('worker prelaunch rechecks same binding and does not make legacy CPU specs unreadable', async () => {
  const f = fixture(), { spec } = training(f, 0, 'queued'); Object.assign(spec, { parameters: f.input.parameters, inputs: [{ role: 'spatial-training', artifact: f.context.trainingArtifact }] });
  await assertSpatialQualification(spec, f.deps); f.policyNote.at = '2026-10-02T15:04:00.000Z'; await assert.rejects(assertSpatialQualification(spec, f.deps), /precede/);
  await assertSpatialQualification({ analyzer: { id: 'spatial-dataset' } }, f.deps); await assert.rejects(assertSpatialQualification({ analyzer: { id: 'gaussian-train' } }, f.deps), /requires prospective/);
});

test('synchronous fenced recheck rejects a winner admitted after async preflight', async () => {
  const f = fixture(); await resolveSpatialQualification(f.input, f.deps);
  assert.doesNotThrow(() => assertSpatialCampaignAdmissionAvailable(f.input, f.deps));
  training(f, 0, 'queued');
  assert.throws(() => assertSpatialCampaignAdmissionAvailable(f.input, f.deps), /already admitted/);
  f.input.qualification = { ...f.binding, repeatIndex: 1 };
  assert.throws(() => assertSpatialCampaignAdmissionAvailable(f.input, f.deps), /not complete/);
  f.attempts[0].status = 'succeeded'; assert.doesNotThrow(() => assertSpatialCampaignAdmissionAvailable(f.input, f.deps));
  f.attempts[0].status = 'failed'; assert.throws(() => assertSpatialCampaignAdmissionAvailable(f.input, f.deps), /stopped attempt/);
});

function measuredRuns() {
  const frames = ['held-out-2', 'held-out-5', 'held-out-8', 'held-out-11'];
  const runs = Array.from({ length: 3 }, (_, i) => ({ attemptId: randomUUID(), receiptSha256: sha(`receipt-${i}`),
    invariants: Object.fromEntries(pure.REPEATABILITY_INVARIANT_KEYS.map(k => [k, sha(k)])),
    heldOut: frames.map(frameId => ({ frameId, psnrDb: 24, perfect: false, ssim: 0.85, mae: 0.1, p95Residual: 0.3 })),
    finalGaussianCount: 4096, finalTrainingLoss: 0.01, localizationCellSize: 0.25,
    persistentVoxels: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0]],
    findings: { appearance: 'measured', geometry: 'model-dependent', cameras: 'input-only', staticScene: 'not-established', abstention: false, unknown: ['unobserved-regions'], principalLocalizedInconsistency: 'present', majorLimitations: ['model-depth-localization'] },
    finiteAudit: { gaussianState: 0, trainingLosses: 0, heldOutRenders: 0, evaluationMetrics: 0 }, runtimeSeconds: 100,
  }));
  return { runs, frames };
}
test('three-attempt judge preserves exact identities and separates repeatability from reconstruction quality', () => {
  const { runs, frames } = measuredRuns(); const result = pure.judgeSpatialRepeatability(runs, frames);
  assert.equal(result.status, 'PASS'); assert.equal(result.reconstructionQualityQualified, false);
  assert.equal(result.observations.views.length, 4); assert.equal(result.observations.regions.pairs.length, 3);
  for (const key of pure.REPEATABILITY_INVARIANT_KEYS) {
    const changed = copy(runs); changed[1].invariants[key] = sha('changed'); assert.equal(pure.judgeSpatialRepeatability(changed, frames).status, 'EXPERIMENT_DRIFT', key);
  }
  const duplicate = copy(runs); duplicate[1].attemptId = duplicate[0].attemptId;
  assert.equal(pure.judgeSpatialRepeatability(duplicate, frames).status, 'EXPERIMENT_DRIFT');
  const wrongView = copy(runs); wrongView[0].heldOut.reverse(); assert.equal(pure.judgeSpatialRepeatability(wrongView, frames).status, 'EXPERIMENT_DRIFT');
  assert.equal(pure.judgeSpatialRepeatability(runs.slice(0, 2), frames).status, 'UNKNOWN');
});
test('judge applies every numerical bound to each view and count/loss, never the aggregate average', () => {
  for (const [field, value] of [['psnrDb', 24.251], ['ssim', 0.856], ['mae', 0.11], ['p95Residual', 0.33]]) {
    for (let view = 0; view < 4; view++) { const { runs, frames } = measuredRuns(); runs[1].heldOut[view][field] = value; assert.equal(pure.judgeSpatialRepeatability(runs, frames).status, 'UNSTABLE', `${field}:${view}`); }
  }
  for (const [field, value] of [['finalGaussianCount', 4500], ['finalTrainingLoss', 0.011]]) { const { runs, frames } = measuredRuns(); runs[1][field] = value; assert.equal(pure.judgeSpatialRepeatability(runs, frames).status, 'UNSTABLE'); }
  const { runs, frames } = measuredRuns(); runs[1].heldOut[0].psnrDb = 24.25; assert.equal(pure.judgeSpatialRepeatability(runs, frames).status, 'PASS');
  for (const r of runs) { r.heldOut[0].mae = 0; r.heldOut[0].p95Residual = 0; r.finalTrainingLoss = 0; }
  assert.equal(pure.judgeSpatialRepeatability(runs, frames).status, 'PASS');
});
test('judge distinguishes perfect/null, unavailable and nonfinite science without accepting unknown evidence', () => {
  const f = measuredRuns(); for (const r of f.runs) { r.heldOut[0].perfect = true; r.heldOut[0].psnrDb = null; }
  assert.equal(pure.judgeSpatialRepeatability(f.runs, f.frames).status, 'PASS');
  f.runs[1].heldOut[0].perfect = false; f.runs[1].heldOut[0].psnrDb = 24;
  assert.equal(pure.judgeSpatialRepeatability(f.runs, f.frames).status, 'UNSTABLE');
  for (const change of [r => r.heldOut[0].mae = null, r => r.finiteAudit.gaussianState = null, r => r.invariants.evidence = null]) { const { runs, frames } = measuredRuns(); change(runs[1]); assert.equal(pure.judgeSpatialRepeatability(runs, frames).status, 'UNKNOWN'); }
  for (const change of [r => r.finalTrainingLoss = NaN, r => r.heldOut[0].psnrDb = Infinity, r => r.finalGaussianCount = -Infinity, r => r.finiteAudit.heldOutRenders = 1]) { const { runs, frames } = measuredRuns(); change(runs[1]); assert.equal(pure.judgeSpatialRepeatability(runs, frames).status, 'FAIL_NONFINITE'); }
});
test('judge retains all components and finding classifications; duration review does not become scientific failure', () => {
  for (const field of pure.SPATIAL_REPEATABILITY_POLICY.findings.fields) { const { runs, frames } = measuredRuns(); runs[1].findings[field] = 'changed'; assert.equal(pure.judgeSpatialRepeatability(runs, frames).status, 'UNSTABLE', field); }
  const { runs, frames } = measuredRuns(); runs[1].persistentVoxels.push([100, 0, 0]); assert.equal(pure.judgeSpatialRepeatability(runs, frames).status, 'UNSTABLE');
  runs.forEach(r => r.persistentVoxels = []); runs[2].runtimeSeconds = 200;
  const result = pure.judgeSpatialRepeatability(runs, frames); assert.equal(result.status, 'PASS'); assert.equal(result.observations.regions.status, 'not-applicable'); assert.equal(result.observations.operational.review, 'required');
});

test('judge guard mutants wrongly pass drift, a single held-out outlier and finding instability', async () => {
  const source = await readFile(path.resolve('lib/forensics/spatial-repeatability.ts'), 'utf8');
  const variants = [
    ['if (runs.some(r => !spatialQualificationSame(r.invariants, runs[0].invariants))) return result("EXPERIMENT_DRIFT", "Exact experimental invariant changed.");', '', r => r.invariants.seedContract = sha('changed')],
    ['views.every(v => v.pass) &&', 'true &&', r => r.heldOut[3].mae = 0.9],
    ['&& findingsStable;', '&& true;', r => r.findings.staticScene = 'supported'],
  ];
  const temp = await mkdtemp(path.join(os.tmpdir(), 'forensic-judge-mutants-'));
  try {
    for (const [i, [guard, replacement, change]] of variants.entries()) {
      assert.equal(source.split(guard).length, 2); const file = path.join(temp, `judge-${i}.ts`);
      await writeFile(file, source.replace(guard, replacement).replaceAll('from "./', 'from "@/lib/forensics/'), { mode: 0o600 });
      const { runs, frames } = measuredRuns(); change(runs[1]); assert.equal(pure.judgeSpatialRepeatability(runs, frames).pass, false);
      const mutant = await import(pathToFileURL(file).href); assert.equal(mutant.judgeSpatialRepeatability(runs, frames).pass, true);
    }
  } finally { await rm(temp, { recursive: true, force: true }); }
});
test('optional experiment qualification is closed and included in spec hash; old spec bytes stay valid', () => {
  const f = fixture(); const base = { schema: 'forensic-experiment/v2', id: randomUUID(), caseId: f.input.caseId, inputs: [{ evidenceId: f.records.evidence.id, artifact: f.context.trainingArtifact, role: 'spatial-training', ordinal: 0 }], analyzer: f.input.analyzer, parameters: f.input.parameters, parametersSha256: forensicHash(f.input.parameters), resources: { ramBytes: 17179869184, scratchBytes: 268435456, threads: 2, timeoutSeconds: 1800, gpu: true, gpuProfile: FORENSIC_GPU_PROFILE }, createdAt: f.input.createdAt };
  const old = { ...base, specSha256: forensicHash(base) }; assert.deepEqual(parseExperimentSpec(old), old);
  const newMaterial = { ...base, qualification: f.binding }, next = { ...newMaterial, specSha256: forensicHash(newMaterial) }; assert.deepEqual(parseExperimentSpec(next), next);
  assert.throws(() => parseExperimentSpec({ ...next, specSha256: old.specSha256 }), /specification hash/);
  for (const qualification of [null, { ...f.binding, extra: true }, { ...f.binding, repeatIndex: 3 }]) assert.throws(() => parseExperimentSpec({ ...next, qualification }));
});
test('causal removal of policy equality, source hash and repetition-uniqueness guards accepts forbidden cases', async () => {
  const sourcePath = path.resolve('lib/forensics/spatial-qualification-server.ts'), source = await readFile(sourcePath, 'utf8');
  const variants = [
    ['if (policyNote.policySha256 !== binding.policySha256 || spatialQualificationHash(policy) !== binding.policySha256) fail("policy note hash differs");', f => mutatePolicyNote(f, p => p.policySha256 = sha('wrong'))],
    ['if (createHash("sha256").update(bytes).digest("hex") !== campaign.scientificSources[name]) fail(`frozen scientific/resource source changed: ${name}`);', f => f.deps.sourceBytes = async () => Buffer.from('drift')],
    ['if (other.length >= 3 || other.some(s => s.qualification!.repeatIndex === binding.repeatIndex)) fail("training repetition is already admitted");', f => { training(f, 1); f.input.qualification.repeatIndex = 1; }],
  ];
  const temp = await mkdtemp(path.join(os.tmpdir(), 'forensic-repeatability-mutants-'));
  try {
    for (const [i, [guard, change]] of variants.entries()) {
      assert.equal(source.split(guard).length, 2); const mutated = source.replace(guard, '').replaceAll('from "./', 'from "@/lib/forensics/').replace('import "server-only";', ''); const file = path.join(temp, `mutant-${i}.ts`); await writeFile(file, mutated, { mode: 0o600 });
      const f = fixture(); change(f); await assert.rejects(resolveSpatialQualification(f.input, f.deps)); const module = await import(pathToFileURL(file).href); await module.resolveSpatialQualification(f.input, f.deps);
    }
  } finally { await rm(temp, { recursive: true, force: true }); }
});

let admitted;
mock.module('@/lib/forensics/execution-server', { namedExports: { admitForensicExperiment: async input => { admitted = input; return { experiment: input, attempt: {}, replayed: false }; } } });
const route = await import('../app/api/forensics/experiments/route.ts');
test('actual HTTP route carries closed binding and rejects unknown fields before admission', async () => {
  const f = fixture(), body = { caseId: f.input.caseId, analyzerId: 'gaussian-train', sourceReceiptIds: f.input.sourceReceiptIds, parameters: f.campaign.trainingPolicy, qualification: f.binding, idempotencyKey: randomUUID() };
  const request = value => new Request('http://localhost/api/forensics/experiments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  assert.equal((await route.POST(request(body))).status, 202); assert.deepEqual(admitted.qualification, f.binding);
  admitted = null; assert.equal((await route.POST(request({ ...body, qualification: { ...f.binding, extra: true } }))).status, 400); assert.equal(admitted, null);
});
