import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
// NumPy-dependent Python runs on the science interpreter (FORENSICS_TEST_PYTHON, #51); system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || 'python3';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { forensicByteHash, forensicHash, canonicalForensicJson } from '@/lib/forensics/canonical';
import { admissionMaterial, q2AdmissionMaterial, uuid, sha } from '../fixtures/generator-camera.mjs';
import * as contracts from '@/lib/forensics/generator-camera-contracts';
import { freezeGeneratorDataset, coverageContractMessage } from '@/lib/forensics/spatial-generator-freeze';
import {
  parseSpatialCoverageV2, parseSpatialDataset, parseSpatialTraining, GENERATOR_SPATIAL_SCOPE,
} from '@/lib/forensics/spatial-types';
import { spatialUiFixture } from '../spatial-ui-fixture.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const D2_OVERRIDE = process.env.ZB_TEST_FORENSICS_D2_CAMERAS;
const D2 = D2_OVERRIDE ?? path.join(process.env.HOME || '', '.local/share/zerobandwidth/forensics-f5-reference-reconstruction-20261004/d2/cameras.json');
const LANE_A = {
  'lib/forensics/execution-server.ts': '5696d8b783194f118c58f060981b219c6ce7cd29e7b355cf564d8b6288e910bd',
  'lib/forensics/analyzer-registry.ts': '261fdb010986c672f7c242221d9b8e53211d71ccc6add69c34a418d01574760b',
};
const LIMITATIONS = [
  'Coverage uses TRAIN camera centers and viewing directions only; held-out pixels are not inputs.',
  'Hull class is the 2D convex hull of TRAIN PCA scores; extra-arc photometry is abstained.',
  'Elevation diversity is descriptive; low elevation does not by itself abstain photometry.',
  'Insufficient parallax abstains geometry and photometry for every view.',
];

let active, generator, generatorReads = 0, derivedInstalls = [];
mock.module('@/lib/forensics/store', { namedExports: {
  getForensicReceipt: id => active?.receipts.find(r => r.id === id) ?? null,
  readExperimentSpec: id => active?.specs.find(s => s.id === id) ?? null,
  listCaseDerivations: caseId => active?.derivations.filter(d => d.caseId === caseId) ?? [],
  listCaseReceipts: caseId => active?.receipts.filter(r => r.caseId === caseId) ?? [],
} });
mock.module('@/lib/forensics/storage', { namedExports: {
  readArtifactBytes: async (artifact, limit) => {
    const bytes = active.bytes.get(artifact.id); assert.ok(bytes && bytes.length <= limit);
    assert.equal(forensicByteHash(bytes), artifact.sha256); return bytes;
  },
  verifyArtifact: async artifact => { assert.equal(forensicByteHash(active.bytes.get(artifact.id)), artifact.sha256); },
  installDerivedObject: async (id, bytes, role) => {
    derivedInstalls.push({ id, bytes: Buffer.from(bytes), role });
    const sha256 = forensicByteHash(bytes);
    const artifact = { id, sha256, byteLength: bytes.byteLength, role, storage: 'derived', objectKey: sha256 };
    active.bytes.set(id, Buffer.from(bytes));
    return artifact;
  },
} });
mock.module('@/lib/forensics/geometry-read-server', { namedExports: { validateGeometryOutputs: async () => {}, readGeometryView: async id => ({ receiptId: id }) } });
mock.module('@/lib/forensics/generator-camera-admission-server', { namedExports: {
  revalidateGeneratorCameraAdmission: async () => { generatorReads++; return structuredClone(generator); },
} });
mock.module('@/lib/forensics/generator-camera-store', { namedExports: {
  readGeneratorCameraAdmission: id => (active?.admission && active.admission.id === id) ? active.admission : null,
  readGeneratorSpatialDataset: () => null, findGeneratorCameraAdmission: () => null,
} });
const { resolveSpatialInputs } = await import('@/lib/forensics/spatial-inputs');
const { validateSpatialOutputs, spatialSame } = await import('@/lib/forensics/spatial-read-server');

function fileSha(relative) {
  return createHash('sha256').update(readFileSync(path.join(ROOT, relative))).digest('hex');
}
function coverageFor(dataset, klass = 'insufficient') {
  const train = dataset.frames.filter(f => f.split === 'train');
  let baseline = 0;
  for (let i = 0; i < train.length; i++) for (let j = i + 1; j < train.length; j++) {
    const a = train[i].camera.center, b = train[j].camera.center;
    baseline = Math.max(baseline, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
  }
  return {
    schema: 'forensic-spatial-coverage/v2', sceneScale: 1, baseline, focus: [0, 0, 1],
    pcaSingularValues: [baseline, 0, 0], trainHull: [[0, 0], [1, 0], [0, 1]], elevationDiversity: 0,
    perFrame: dataset.frames.map(frame => ({
      frameId: frame.frameId, split: frame.split, coverageClass: klass, dHullOverB: 0, minAngleDegToTrain: 0,
    })),
    limitations: LIMITATIONS,
  };
}
function put(name, value, spec, role = 'analysis-report') {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(canonicalForensicJson(value));
  const artifact = { id: uuid(active.counter++), sha256: forensicByteHash(bytes), byteLength: bytes.length, role, storage: 'derived', objectKey: forensicByteHash(bytes) };
  active.bytes.set(artifact.id, bytes);
  if (spec) active.derivations.push({ id: uuid(active.counter++), caseId: spec.caseId, evidenceId: spec.inputs[0]?.evidenceId ?? uuid(2), experimentId: spec.id, attemptId: spec.attemptId, outputName: name, output: artifact, parents: spec.inputs.map(i => i.artifact) });
  return artifact;
}
function spec(analyzer, parameters, inputs = [], caseId = uuid(2)) {
  const s = { id: uuid(active.counter++), caseId, attemptId: uuid(active.counter++), analyzer: { id: analyzer, version: '1', implementationSha256: sha('a'), environmentSha256: sha('b') }, parameters, inputs: inputs.map((i, ordinal) => ({ ...i, ordinal })) };
  active.specs.push(s); return s;
}

function generatorWorld() {
  active = { bytes: new Map(), specs: [], receipts: [], derivations: [], counter: 100, admission: null };
  derivedInstalls = []; generatorReads = 0;
  const admission = contracts.sealGeneratorCameraAdmission(admissionMaterial({ caseId: uuid(2) }));
  const dataset = contracts.buildGeneratorSpatialDataset(admission);
  generator = { admission, dataset }; active.admission = admission;
  return { admission, dataset, caseId: admission.caseId };
}

test('I coverage.json parses under forensic-spatial-coverage/v2', () => {
  const sample = {
    schema: 'forensic-spatial-coverage/v2', sceneScale: 5, baseline: 4.412211012432213, focus: [0, 0, 5],
    pcaSingularValues: [3.9, 0.5, 0], trainHull: [[-2, -1], [2, -1], [0, 2]], elevationDiversity: 0,
    perFrame: [{ frameId: `${uuid(10)}:0`, split: 'train', coverageClass: 'in-hull', dHullOverB: 0, minAngleDegToTrain: 0 }],
    limitations: LIMITATIONS,
  };
  const parsed = parseSpatialCoverageV2(sample);
  assert.equal(parsed.schema, 'forensic-spatial-coverage/v2');
  assert.equal(parsed.perFrame[0].coverageClass, 'in-hull');
  assert.throws(() => parseSpatialCoverageV2({ ...sample, schema: 'forensic-spatial-coverage/v1' }));
  if (D2_OVERRIDE !== undefined) {
    const bytes = readFileSync(D2);
    assert.equal(bytes.length, 9442, 'explicit sealed D2 fixture length');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), '8d2bed88a8cb1d85fdc920aec537c92bf8ba518f92abd1786a94386482a4b602', 'explicit sealed D2 fixture SHA-256');
    assert.equal(JSON.parse(bytes.toString('utf8')).schema, 'f5-reference-d2-cameras/v1', 'explicit sealed D2 fixture schema');
  } else if (!existsSync(D2)) return;
  const py = spawnSync(python, ['-c', [
    'import json,sys',
    "sys.path.insert(0,'forensics-server')",
    "sys.path.insert(0,'forensics-server/tests')",
    'from test_spatial_coverage import load_d2',
    'from spatial_math import compute_coverage',
    "frames=[{k:r[k] for k in ('frameId','split','camera')} for r in load_d2()]",
    'print(json.dumps(compute_coverage(frames)))',
  ].join('\n')], { encoding: 'utf8', cwd: ROOT });
  assert.equal(py.status, 0, py.stderr || py.stdout);
  const d2 = parseSpatialCoverageV2(JSON.parse(py.stdout));
  assert.equal(d2.schema, 'forensic-spatial-coverage/v2');
  assert.ok(Math.abs(d2.baseline - 4.412211012432213) <= 1e-6);
});

test('H/P Q2 freeze uses the frozen 8/1/3 split and omits historicalComparison', () => {
  const admission = contracts.sealQ2GeneratorCameraAdmission(q2AdmissionMaterial());
  const dataset = contracts.buildQ2GeneratorSpatialDataset(admission);
  const frozen = freezeGeneratorDataset(admission, dataset, dataset.policy, forensicHash(dataset));
  assert.equal(frozen.dataset.scope, GENERATOR_SPATIAL_SCOPE);
  assert.equal(frozen.training.scope, GENERATOR_SPATIAL_SCOPE);
  assert.equal(frozen.training.initialization, 'train-camera-frustum-v1');
  assert.equal(frozen.dataset.policy.trainFrameIds.length, 8);
  assert.equal(frozen.dataset.policy.validationFrameIds.length, 1);
  assert.equal(frozen.dataset.policy.heldOutFrameIds.length, 3);
  assert.equal(frozen.training.frames.length, 8);
  assert.ok(!('historicalComparison' in frozen.dataset));
  parseSpatialDataset(frozen.dataset); parseSpatialTraining(frozen.training);
});

test('G freezeGeneratorDataset projects D2 7/1/4 without rewriting initialization', () => {
  const admission = contracts.sealGeneratorCameraAdmission(admissionMaterial());
  const dataset = contracts.buildGeneratorSpatialDataset(admission);
  const frozen = freezeGeneratorDataset(admission, dataset, dataset.policy, 'ab'.repeat(32));
  assert.equal(frozen.dataset.sourceGeometrySha256, 'ab'.repeat(32));
  assert.equal(frozen.dataset.sourceGeometryReceiptId, admission.id);
  assert.equal(frozen.training.initialization, 'train-camera-frustum-v1');
  assert.equal(frozen.dataset.policy.trainFrameIds.length, 7);
  assert.equal(frozen.dataset.policy.validationFrameIds.length, 1);
  assert.equal(frozen.dataset.policy.heldOutFrameIds.length, 4);
  assert.equal(frozen.dataset.frames[0].camera.intrinsicsSource.source, 'generator-pinhole-v1');
  assert.equal(frozen.dataset.frames[0].camera.trackCount, 0);
});

test('O mixed v1/v2 freeze and dataset parameters reject', async () => {
  const admission = contracts.sealGeneratorCameraAdmission(admissionMaterial());
  const dataset = contracts.buildGeneratorSpatialDataset(admission);
  const q2 = contracts.sealQ2GeneratorCameraAdmission(q2AdmissionMaterial({ id: admission.id, datasetId: admission.datasetId, caseId: admission.caseId }));
  assert.throws(() => freezeGeneratorDataset(q2, dataset, dataset.policy), /schema/);
  generatorWorld();
  const s = spec('spatial-dataset', { policy: dataset.policy, geometrySha256: sha('a'), datasetSha256: sha('b'), admissionId: admission.id }, []);
  await assert.rejects(() => validateSpatialOutputs(s, s.attemptId, []), /F4 geometry set or the generator admission set/);
});

test('M generator validateSpatialOutputs compares against recomputed freeze', async () => {
  const { admission, dataset, caseId } = generatorWorld();
  const blob = Buffer.from(canonicalForensicJson(dataset));
  const granted = { id: dataset.id, sha256: forensicByteHash(blob), byteLength: blob.length, role: 'analysis-report', storage: 'derived', objectKey: forensicByteHash(blob) };
  active.bytes.set(granted.id, blob);
  const expected = freezeGeneratorDataset(admission, dataset, dataset.policy, granted.sha256);
  const s = spec('spatial-dataset', { policy: dataset.policy, datasetSha256: granted.sha256, admissionId: admission.id }, [{ artifact: granted, evidenceId: admission.id, role: 'spatial-generator-dataset' }], caseId);
  const datasetArtifact = put('dataset.json', expected.dataset, s);
  const training = { ...expected.training, datasetSha256: datasetArtifact.sha256 };
  put('training.json', training, s);
  const coverage = coverageFor(expected.dataset);
  put('coverage.json', coverage, s);
  parseSpatialCoverageV2(coverage);
  assert.equal(coverageContractMessage(coverage, expected.dataset), null);
  await validateSpatialOutputs(s, s.attemptId, active.derivations.filter(d => d.attemptId === s.attemptId).map(d => d.output));
  const mutated = structuredClone(expected.dataset); mutated.frames[0].camera.trackCount = 1;
  const bad = active.derivations.find(d => d.attemptId === s.attemptId && d.outputName === 'dataset.json');
  const bytes = Buffer.from(canonicalForensicJson(mutated));
  const mutatedSha = forensicByteHash(bytes);
  bad.output = { ...bad.output, sha256: mutatedSha, byteLength: bytes.length, objectKey: mutatedSha };
  active.bytes.set(bad.output.id, bytes);
  const trainRow = active.derivations.find(d => d.attemptId === s.attemptId && d.outputName === 'training.json');
  const rewrittenTraining = { ...training, datasetSha256: mutatedSha };
  const trainBytes = Buffer.from(canonicalForensicJson(rewrittenTraining));
  const trainSha = forensicByteHash(trainBytes);
  trainRow.output = { ...trainRow.output, sha256: trainSha, byteLength: trainBytes.length, objectKey: trainSha };
  active.bytes.set(trainRow.output.id, trainBytes);
  await assert.rejects(() => validateSpatialOutputs(s, s.attemptId, active.derivations.filter(d => d.attemptId === s.attemptId).map(d => d.output)), /omitted or rewrote/);
});

test('M coverage contract rejects a class that disagrees with d_hull/B', () => {
  const admission = contracts.sealGeneratorCameraAdmission(admissionMaterial());
  const dataset = contracts.buildGeneratorSpatialDataset(admission);
  const frozen = freezeGeneratorDataset(admission, dataset, dataset.policy, sha('s'));
  const coverage = coverageFor(frozen.dataset, 'in-hull');
  coverage.perFrame[0].coverageClass = 'extra-arc';
  assert.match(coverageContractMessage(coverage, frozen.dataset) ?? '', /class disagrees|in-hull|Insufficient/);
});

test('N generator dataset materialization resolves exact object bytes', async () => {
  const { admission, dataset, caseId } = generatorWorld();
  const result = await resolveSpatialInputs(caseId, 'spatial-dataset', [admission.id], dataset.policy);
  assert.equal(derivedInstalls.length, 1);
  assert.equal(derivedInstalls[0].id, dataset.id);
  assert.equal(derivedInstalls[0].role, 'analysis-report');
  assert.equal(derivedInstalls[0].bytes.toString('utf8'), canonicalForensicJson(dataset));
  assert.equal(result.parameters.datasetSha256, forensicByteHash(derivedInstalls[0].bytes));
  assert.equal(result.parameters.admissionId, admission.id);
  assert.equal(result.inputs.length, 1);
  assert.equal(result.inputs[0].role, 'spatial-generator-dataset');
  assert.equal(result.inputs[0].artifact.objectKey, result.inputs[0].artifact.sha256);
  assert.equal(result.inputs[0].artifact.id, dataset.id);
  assert.equal(result.inputs[0].artifact.sha256, forensicHash(dataset));
  assert.equal(result.inputs[0].evidenceId, [...new Set(dataset.frames.map(f => f.sourceIdentity.sourceEvidenceId))].sort()[0]);
  assert.notEqual(result.inputs[0].evidenceId, admission.id);
  assert.ok(!('geometrySha256' in result.parameters));
  assert.equal(generatorReads, 1);
});

test('N F4 grant path does not materialize a generator dataset', async () => {
  derivedInstalls = []; generatorReads = 0; generator = null;
  const fixture = spatialUiFixture(), geometry = structuredClone(fixture.geometryView.geometry), caseId = uuid(1);
  active = { bytes: new Map(), specs: [], receipts: [], derivations: [], counter: 1000, admission: null };
  let next = 2000;
  const putJson = (name, value, derived = true) => {
    const bytes = Buffer.from(JSON.stringify(value)), hash = forensicByteHash(bytes);
    const artifact = { id: uuid(next++), role: 'analysis-report', storage: 'derived', objectKey: hash, sha256: hash, byteLength: bytes.length };
    active.bytes.set(artifact.id, bytes);
    if (derived) active.derivations.push({ id: uuid(next++), caseId, evidenceId: uuid(2), experimentId: uuid(50), attemptId: uuid(60), outputName: name, output: artifact });
    return artifact;
  };
  const selected = { schema: 'forensic-frame-selection/v1', sourceMode: 'video', policy: { sourceMode: 'video' }, selectedCount: 4,
    frames: geometry.frames.map((f, i) => ({ ...structuredClone(f.sourceIdentity), selected: true, rejectionReasons: [], selectionOrder: i })) };
  const selection = putJson('selection.json', selected, false);
  const inputs = geometry.frames.flatMap(f => [
    { artifact: { id: f.sourceIdentity.nativeArtifactId, sha256: f.nativeSha256, role: 'native-decoded' }, evidenceId: f.sourceEvidenceId, role: 'native-frame' },
    { artifact: { id: f.sourceIdentity.displayArtifactId, sha256: f.displayProxySha256, role: 'display-proxy' }, evidenceId: f.sourceEvidenceId, role: 'geometry-display-input' },
  ]);
  inputs.push({ artifact: selection, evidenceId: uuid(2), role: 'frame-selection' });
  const geometryArtifact = putJson('geometry.json', geometry);
  for (const name of ['solver-details.json', 'sensitivity.json', 'features.npz', 'matches.npz']) putJson(name, {});
  const analyzer = { id: 'scene-geometry', version: '1', implementationSha256: sha('a'), environmentSha256: sha('b') };
  active.specs.push({ id: uuid(50), caseId, analyzer, inputs: inputs.map((i, ordinal) => ({ ...i, ordinal })), parameters: { selectionSha256: selection.sha256 } });
  active.receipts.push({ id: uuid(70), caseId, experimentId: uuid(50), attemptId: uuid(60), analyzer, completion: 'complete', receiptSha256: sha('c'), outputs: active.derivations.map(d => d.output) });
  const result = await resolveSpatialInputs(caseId, 'spatial-dataset', [uuid(70)], fixture.dataset.policy);
  assert.equal(derivedInstalls.length, 0);
  assert.equal(generatorReads, 0);
  assert.deepEqual(result.parameters, { policy: fixture.dataset.policy, geometrySha256: geometryArtifact.sha256, geometryReceiptId: uuid(70) });
  assert.equal(result.inputs[0].role, 'spatial-geometry');
});

test('P Lane A mutation guard: execution-server and analyzer-registry stay pinned', () => {
  for (const [file, expected] of Object.entries(LANE_A)) {
    assert.equal(fileSha(file), expected, file);
  }
});

test('spatialSame freeze identity is exact for dataset and training projection', () => {
  const admission = contracts.sealGeneratorCameraAdmission(admissionMaterial());
  const dataset = contracts.buildGeneratorSpatialDataset(admission);
  const a = freezeGeneratorDataset(admission, dataset, dataset.policy, sha('x'));
  const b = freezeGeneratorDataset(admission, dataset, dataset.policy, sha('x'));
  assert.equal(canonicalForensicJson(a.dataset), canonicalForensicJson(b.dataset));
  assert.equal(canonicalForensicJson(a.training), canonicalForensicJson(b.training));
  assert.equal(spatialSame(a.dataset, b.dataset), true);
});
