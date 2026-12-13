import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { forensicByteHash } from '@/lib/forensics/canonical';
import { spatialUiFixture, uuid, sha } from './spatial-ui-fixture.mjs';
import { admissionMaterial } from './fixtures/generator-camera.mjs';
import { buildGeneratorSpatialDataset, sealGeneratorCameraAdmission } from '@/lib/forensics/generator-camera-contracts';
import { spatialDefaultParameters } from '@/lib/forensics/spatial-parameters';

let active, generator, generatorReads = 0, receiptReads = 0, revalidationError = null;
mock.module('@/lib/forensics/store', { namedExports: {
  getForensicReceipt: id => { receiptReads++; return active?.receipt.id === id ? active.receipt : null; },
  readExperimentSpec: id => active?.spec.id === id ? active.spec : null,
  listCaseDerivations: caseId => active?.derivations.filter(d => d.caseId === caseId) ?? [],
  listCaseReceipts: caseId => active?.receipt.caseId === caseId ? [active.receipt] : [],
} });
mock.module('@/lib/forensics/storage', { namedExports: {
  readArtifactBytes: async (artifact, limit) => {
    const bytes = active.bytes.get(artifact.id); assert.ok(bytes && bytes.length <= limit);
    assert.equal(forensicByteHash(bytes), artifact.sha256); return bytes;
  },
  verifyArtifact: async artifact => { assert.equal(forensicByteHash(active.bytes.get(artifact.id)), artifact.sha256); },
} });
mock.module('@/lib/forensics/generator-camera-admission-server', { namedExports: {
  revalidateGeneratorCameraAdmission: async () => { generatorReads++; if (revalidationError) throw revalidationError; return structuredClone(generator); },
} });
mock.module('@/lib/forensics/generator-camera-store', { namedExports: {
  readGeneratorCameraAdmission: () => null, readGeneratorSpatialDataset: () => null, findGeneratorCameraAdmission: () => null,
} });
const { resolveF5CameraInputs } = await import('@/lib/forensics/camera-inputs');
const { resolveSpatialInputs } = await import('@/lib/forensics/spatial-inputs');

function setup(mutateGeometry = () => {}) {
  const fixture = spatialUiFixture(), geometry = structuredClone(fixture.geometryView.geometry), caseId = uuid(1);
  active = { bytes: new Map(), derivations: [], receipt: null, spec: null };
  let next = 1000;
  const put = (name, value, derived = true) => {
    const bytes = Buffer.from(JSON.stringify(value)), hash = forensicByteHash(bytes);
    const artifact = { id: uuid(next++), role: 'analysis-report', storage: 'derived', objectKey: hash, sha256: hash, byteLength: bytes.length };
    active.bytes.set(artifact.id, bytes);
    if (derived) active.derivations.push({ id: uuid(next++), caseId, evidenceId: uuid(2), experimentId: uuid(50), attemptId: uuid(60), outputName: name, output: artifact });
    return artifact;
  };
  const selected = { schema: 'forensic-frame-selection/v1', sourceMode: 'video', policy: { sourceMode: 'video' }, selectedCount: 4,
    frames: geometry.frames.map((f, i) => ({ ...structuredClone(f.sourceIdentity), selected: true, rejectionReasons: [], selectionOrder: i })) };
  const selection = put('selection.json', selected, false);
  const inputs = geometry.frames.flatMap(f => [
    { artifact: { id: f.sourceIdentity.nativeArtifactId, sha256: f.nativeSha256, role: 'native-decoded' }, evidenceId: f.sourceEvidenceId, role: 'native-frame' },
    { artifact: { id: f.sourceIdentity.displayArtifactId, sha256: f.displayProxySha256, role: 'display-proxy' }, evidenceId: f.sourceEvidenceId, role: 'geometry-display-input' },
  ]);
  inputs.push({ artifact: selection, evidenceId: uuid(2), role: 'frame-selection' });
  mutateGeometry(geometry);
  const geometryArtifact = put('geometry.json', geometry);
  for (const name of ['solver-details.json', 'sensitivity.json', 'features.npz', 'matches.npz']) put(name, {});
  const analyzer = { id: 'scene-geometry', version: '1', implementationSha256: sha('a'), environmentSha256: sha('b') };
  active.spec = { id: uuid(50), caseId, analyzer, inputs: inputs.map((i, ordinal) => ({ ...i, ordinal })), parameters: { selectionSha256: selection.sha256 } };
  active.receipt = { id: uuid(70), caseId, experimentId: uuid(50), attemptId: uuid(60), analyzer, completion: 'complete', receiptSha256: sha('c'), outputs: active.derivations.map(d => d.output) };
  generatorReads = 0; receiptReads = 0; revalidationError = null;
  const admission = sealGeneratorCameraAdmission(admissionMaterial({ caseId })); generator = { admission, dataset: buildGeneratorSpatialDataset(admission) };
  return { fixture, geometry, geometryArtifact, caseId, source: { authorityType: 'F4_SOLVED', sourceReceiptId: active.receipt.id },
    generatorSource: { authorityType: 'GENERATOR_GROUND_TRUTH', cameraAdmissionId: admission.id, datasetId: admission.datasetId } };
}

test('shared camera resolver rejects missing, mixed and unimplemented authority before consulting evidence', async () => {
  const f = setup();
  for (const source of [undefined, {}, { sourceReceiptId: uuid(70) }, { authorityType: 'IMPORTED_EXTERNAL' }, { authorityType: 'HISTORICAL_TRANSFER' },
    { ...f.source, cameraAdmissionId: generator.admission.id }, { ...f.generatorSource, sourceReceiptId: uuid(70) },
    { authorityType: 'GENERATOR_GROUND_TRUTH', datasetId: generator.dataset.id }]) {
    await assert.rejects(() => resolveF5CameraInputs(f.caseId, source));
  }
  assert.equal(receiptReads, 0); assert.equal(generatorReads, 0);
});

test('F4 cameras traverse the actual sealed geometry validator and retain F4 authority identity', async () => {
  const f = setup(), result = await resolveF5CameraInputs(f.caseId, f.source);
  assert.equal(result.authorityType, 'F4_SOLVED');
  assert.deepEqual(result.authority, { receiptId: active.receipt.id, receiptSha256: active.receipt.receiptSha256, geometrySha256: f.geometryArtifact.sha256 });
  assert.equal(result.frames.length, 4);
  assert.deepEqual(result.frames[1].camera, { model: 'PINHOLE', params: [100, 110, 80, 40], worldToCameraR: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], worldToCameraT: [-1, 0, 0], center: [1, 0, 0] });
  assert.equal(generatorReads, 0);
});

test('ordinary F4 still requires its completed same-case geometry receipt and frozen analyzer', async () => {
  for (const mutation of [() => { active.receipt.caseId = uuid(999); }, () => { active.receipt.completion = 'failed'; },
    () => { active.receipt.analyzer = { ...active.receipt.analyzer, id: 'arc-analysis' }; },
    () => { active.spec.analyzer = { ...active.spec.analyzer, implementationSha256: sha('d') }; }]) {
    const f = setup(); mutation(); await assert.rejects(() => resolveF5CameraInputs(f.caseId, f.source), /completed|frozen spatial specification/);
  }
});

test('F4 geometry keeps source-identity, support, dimension and required-output rejection', async () => {
  for (const mutation of [g => { g.frames[0].sourceIdentity.nativeSha256 = sha('e'); },
    g => { g.support.rotationOnly = true; }, g => { g.support.connectedComponents = 2; },
    g => { g.support.degeneracies = ['ambiguous']; }, g => { g.frames[0].width = 2048; g.frames[0].sourceIdentity.width = 2048; }]) {
    const f = setup(mutation); await assert.rejects(() => resolveF5CameraInputs(f.caseId, f.source));
  }
  const f = setup(); active.derivations = active.derivations.filter(d => d.outputName !== 'features.npz');
  await assert.rejects(() => resolveF5CameraInputs(f.caseId, f.source), /omitted features/);
});

test('legacy spatial-dataset resolution retains exact F4 parameters and one computational artifact', async () => {
  const f = setup(), result = await resolveSpatialInputs(f.caseId, 'spatial-dataset', [active.receipt.id], f.fixture.dataset.policy);
  assert.deepEqual(result.parameters, { policy: f.fixture.dataset.policy, geometrySha256: f.geometryArtifact.sha256, geometryReceiptId: active.receipt.id });
  assert.deepEqual(result.inputs, [{ artifact: f.geometryArtifact, evidenceId: uuid(2), role: 'spatial-geometry', ordinal: 0 }]);
  assert.equal(generatorReads, 0);
});

test('generator cameras require revalidated exact admission/dataset/case and preserve distinct authority', async () => {
  const f = setup(), result = await resolveF5CameraInputs(f.caseId, f.generatorSource);
  assert.equal(generatorReads, 1); assert.equal(receiptReads, 0);
  assert.equal(result.authorityType, 'GENERATOR_GROUND_TRUTH');
  assert.deepEqual(result.authority, { admissionId: generator.admission.id, admissionSha256: generator.admission.admissionSha256,
    datasetId: generator.dataset.id, datasetSha256: generator.dataset.datasetSha256 });
  assert.equal(result.frames.length, 12); assert.equal(result.dataset.trainingAuthorized, false);
  assert.deepEqual(result.frames[0].camera, generator.dataset.frames[0].camera);
  await assert.rejects(() => resolveF5CameraInputs(uuid(999), f.generatorSource), /exact admitted dataset/);
  await assert.rejects(() => resolveF5CameraInputs(f.caseId, { ...f.generatorSource, datasetId: uuid(998) }), /exact admitted dataset/);
  await assert.rejects(() => resolveF5CameraInputs(f.caseId, { ...f.generatorSource, cameraAdmissionId: uuid(997) }), /exact admitted dataset/);
});

test('generator revalidation failure cannot fall back to F4 or authorize the existing training path', async () => {
  const f = setup(); revalidationError = new Error('changed generator source bytes');
  await assert.rejects(() => resolveF5CameraInputs(f.caseId, f.generatorSource), /changed generator source bytes/);
  assert.equal(receiptReads, 0);
  await assert.rejects(() => resolveSpatialInputs(f.caseId, 'gaussian-train', [generator.dataset.id], spatialDefaultParameters('gaussian-train')), /completed spatial-dataset receipt/);
});
