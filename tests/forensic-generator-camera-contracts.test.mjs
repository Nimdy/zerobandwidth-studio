import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { forensicByteHash, forensicHash } from '@/lib/forensics/canonical';
import * as contracts from '@/lib/forensics/generator-camera-contracts';
import { parseSpatialDataset, parseSpatialTraining } from '@/lib/forensics/spatial-types';
import { admissionMaterial, q2AdmissionMaterial, uuid, sha } from './fixtures/generator-camera.mjs';

const seal = contracts.sealGeneratorCameraAdmission;
const build = contracts.buildGeneratorSpatialDataset;
function resignedDataset(dataset, mutate) {
  const { datasetSha256: _hash, ...material } = structuredClone(dataset); mutate(material);
  return contracts.sealGeneratorSpatialDataset(material);
}
test('generator authority seals its material and a distinct immutable admitted dataset without F4 ancestry or training authority', () => {
  const material = admissionMaterial(), admission = seal(material), dataset = build(admission);
  assert.equal(admission.admissionSha256, forensicHash(material));
  const { datasetSha256, ...datasetMaterial } = dataset;
  assert.equal(datasetSha256, forensicHash(datasetMaterial));
  assert.deepEqual(contracts.parseGeneratorCameraAdmission(admission), admission);
  assert.deepEqual(contracts.parseGeneratorSpatialDataset(dataset), dataset);
  contracts.validateDatasetAdmissionJoin(dataset, admission);
  assert.deepEqual(contracts.CAMERA_AUTHORITY_TYPES, ['F4_SOLVED', 'GENERATOR_GROUND_TRUTH', 'IMPORTED_EXTERNAL', 'HISTORICAL_TRANSFER']);
  assert.equal(dataset.id, admission.datasetId); assert.notEqual(dataset.id, admission.preparedDatasetId);
  assert.equal(dataset.status, 'F5_ADMITTED'); assert.equal(dataset.trainingAuthorized, false);
  assert.deepEqual(dataset.frames.map(f => f.split), ['train', 'train', 'held-out', 'train', 'train', 'held-out', 'train', 'train', 'held-out', 'train', 'validation', 'held-out']);
  assert.ok(!('sourceGeometryReceiptId' in dataset)); assert.ok(!('cameraSupport' in dataset));
  assert.throws(() => parseSpatialDataset(dataset)); assert.throws(() => parseSpatialTraining(dataset));
  material.frames[0].camera.params[0] = 100;
  assert.equal(admission.frames[0].camera.params[0], 430, 'sealed result is not a mutable caller alias');
});
test('a valid policy mask reaches exactly its own normalized frame', () => {
  const material = admissionMaterial();
  material.policy.masks.push({ frameId: material.frames[1].sourceIdentity.id, x: 0, y: 0, width: .5, height: .5, reason: 'modeled exclusion' });
  const dataset = build(seal(material));
  assert.deepEqual(dataset.frames[1].masks, [{ x: 0, y: 0, width: .5, height: .5, reason: 'modeled exclusion' }]);
  assert.equal(dataset.frames.filter(f => f.masks.length).length, 1);
});
test('authority, source-kind, convention and mixed F4 fields refuse before sealing', () => {
  for (const mutate of [
    a => { delete a.authorityType; }, a => { a.authorityType = 'F4_SOLVED'; }, a => { a.authorityType = 'IMPORTED_EXTERNAL'; },
    a => { a.authorityType = 'HISTORICAL_TRANSFER'; }, a => { a.sourceKind = 'real-media'; }, a => { delete a.sourceKind; },
    a => { a.sourceGeometryReceiptId = uuid(999); }, a => { a.coordinateSystem.poseConvention = 'camera-to-world'; },
    a => { a.historicalComparison.role = 'camera-authority'; }, a => { a.cameraCase = 'another-scene'; },
    a => { a.datasetId = a.preparedDatasetId; }, a => { a.frames[0].camera.trackCount = 0; },
  ]) { const material = admissionMaterial(); mutate(material); assert.throws(() => seal(material)); }
});
test('count, ordering, dimensions, RGB layout and exact decoded artifact joins refuse', () => {
  for (const mutate of [
    a => { a.frames.pop(); }, a => { [a.frames[0], a.frames[1]] = [a.frames[1], a.frames[0]]; },
    a => { a.frames[1].fixtureFrameId = a.frames[0].fixtureFrameId; },
    a => { a.frames[1].sourceIdentity.inputOrder = 0; },
    a => { a.frames[0].sourceIdentity.width = 511; }, a => { a.frames[0].native.byteLength -= 1; },
    a => { a.frames[0].sourceIdentity.nativePixelFormat = 'yuv444p'; }, a => { a.frames[0].sourceIdentity.bitDepth = 16; },
    a => { a.frames[0].sourceIdentity.decodedOrdinal = 1; },
    a => { a.frames[0].sourceIdentity.id = `${uuid(999)}:0`; },
    a => { a.frames[0].original.id = uuid(999); }, a => { a.frames[0].native.id = uuid(999); },
    a => { a.frames[0].display.sha256 = a.frames[0].display.objectKey = sha('substitution'); },
    a => { a.frames[0].native.role = 'other'; }, a => { a.frames[0].sourceIdentity.pts = '-0'; },
    a => { a.frames[0].sourceIdentity.timeBaseDenominator = '0'; },
  ]) { const material = admissionMaterial(); mutate(material); assert.throws(() => seal(material)); }
});
test('split swaps and identical source bytes crossing splits refuse even after coherent artifact updates', () => {
  const wrongSplit = admissionMaterial();
  [wrongSplit.policy.trainFrameIds[0], wrongSplit.policy.heldOutFrameIds[0]] = [wrongSplit.policy.heldOutFrameIds[0], wrongSplit.policy.trainFrameIds[0]];
  assert.throws(() => seal(wrongSplit), /fixed seven\/one\/four/);
  for (const [artifact, field] of [['native', 'nativeSha256'], ['display', 'displaySha256']]) {
    const material = admissionMaterial(), [a, b] = [material.frames[0], material.frames[2]];
    b[artifact].sha256 = b[artifact].objectKey = a[artifact].sha256; b.sourceIdentity[field] = a[artifact].sha256;
    assert.throws(() => seal(material), /bytes cross/);
  }
});
test('float64 projection serialization is explicit and preserves source signed zero without allowing it in canonical cameras', () => {
  const material = admissionMaterial(), cameras = material.frames.map(f => f.camera);
  const manual = Buffer.alloc(12 * 19 * 8); let index = 0;
  for (const camera of cameras) for (const n of [...camera.params, ...camera.worldToCameraR.flat(), ...camera.worldToCameraT, ...camera.center]) manual.writeDoubleLE(n, 8 * index++);
  assert.equal(contracts.generatorCameraFloat64Sha256(cameras), forensicByteHash(manual));
  const sourceCameras = structuredClone(cameras); sourceCameras[0].worldToCameraR[1][0] = -0;
  const sourceSha = contracts.generatorCameraFloat64Sha256(sourceCameras);
  assert.notEqual(sourceSha, material.cameraNormalization.normalizedFloat64Sha256);
  material.cameraNormalization.sourceFloat64Sha256 = sourceSha;
  material.cameraNormalization.negativeZeroPaths = ['/frames/0/worldToCameraR/1/0'];
  assert.ok(seal(material));
  material.frames[0].camera.worldToCameraR[1][0] = -0;
  assert.throws(() => seal(material), /number/);
});
test('camera substitution and malformed normalization refuse even with a fresh admission digest', () => {
  for (const mutate of [
    a => { a.frames[0].camera.params[0] = 431; },
    a => { a.frames[0].camera.worldToCameraR[0][0] = -1; },
    a => { a.frames[0].camera.center[0] = 3; },
    a => { a.cameraNormalization.rule = 'round-camera-coordinates'; },
    a => { a.cameraNormalization.normalizedFloat64Sha256 = sha('changed'); },
    a => { a.cameraNormalization.negativeZeroPaths = ['/frames/0/worldToCameraR/1/0']; },
    a => { a.cameraNormalization.negativeZeroPaths = ['same', 'same']; },
  ]) { const material = admissionMaterial(); mutate(material); assert.throws(() => seal(material)); }
});
test('stored admission and dataset byte identity rejects stale digests', () => {
  const admission = seal(admissionMaterial()), dataset = build(admission);
  admission.fixtureId = uuid(998); assert.throws(() => contracts.parseGeneratorCameraAdmission(admission), /digest/);
  dataset.sourceFixture.rendererSha256 = sha('stale'); assert.throws(() => contracts.parseGeneratorSpatialDataset(dataset), /digest/);
});
test('self-consistent resealed datasets cannot substitute any bound admission material', () => {
  const admission = seal(admissionMaterial()), dataset = build(admission);
  for (const mutate of [
    d => { d.caseId = uuid(999); }, d => { d.id = uuid(998); }, d => { d.createdAt = '2026-10-03T00:00:00.000Z'; },
    d => { d.cameraAuthority.admissionId = uuid(997); }, d => { d.cameraAuthority.admissionSha256 = sha('wrong-admission'); },
    d => { d.sourceFixture.fixtureId = uuid(996); }, d => { d.sourceFixture.preparedDatasetId = uuid(995); },
    d => { d.sourceFixture.cameraManifestSha256 = sha('substituted-cameras'); },
    d => { d.frames[0].camera.params[0] = 431; }, d => { d.limitations = ['changed claim']; },
  ]) {
    const changed = resignedDataset(dataset, mutate);
    assert.throws(() => contracts.validateDatasetAdmissionJoin(changed, admission), /exact projection/);
  }
});
test('normalized dataset refuses training authority, fake F4 support, excluded views and altered masks', () => {
  const dataset = build(seal(admissionMaterial()));
  for (const mutate of [
    d => { d.trainingAuthorized = true; }, d => { d.cameraAuthority.type = 'F4_SOLVED'; },
    d => { d.sourceGeometryReceiptId = uuid(998); }, d => { d.cameraSupport = {}; },
    d => { d.excluded.push({ frameId: d.frames[0].frameId, reasons: ['omit'] }); },
    d => { d.frames[0].masks.push({ x: 0, y: 0, width: .5, height: .5, reason: 'unbound' }); },
    d => { d.frames[0].split = 'held-out'; }, d => { d.sourceFixture.splitSha256 = sha('wrong-split'); },
  ]) assert.throws(() => resignedDataset(dataset, mutate));
});
test('deliberately removing authority and projection guards admits their otherwise rejected mutations', async () => {
  const source = await readFile(new URL('../lib/forensics/generator-camera-contracts.ts', import.meta.url), 'utf8');
  const authorityGuard = ' || r.sourceKind !== "controlled-synthetic"';
  const joinGuard = 'if (!same(parsed, expected)) fail("dataset is not the exact projection of its sealed camera admission");';
  assert.equal(source.split(authorityGuard).length, 2); assert.equal(source.split(joinGuard).length, 2);
  const directory = await mkdtemp(join(tmpdir(), 'generator-camera-contract-mutation-'));
  try {
    const path = join(directory, 'mutant.ts');
    await writeFile(path, source.replace(authorityGuard, '').replace(joinGuard, '').replaceAll('from "./', 'from "@/lib/forensics/'));
    const mutant = await import(pathToFileURL(path).href);
    const realMedia = admissionMaterial({ sourceKind: 'real-media' });
    assert.throws(() => seal(realMedia)); assert.doesNotThrow(() => mutant.sealGeneratorCameraAdmission(realMedia));
    const admission = seal(admissionMaterial()), changed = resignedDataset(build(admission), d => { d.sourceFixture.cameraManifestSha256 = sha('wrong-camera'); });
    assert.throws(() => contracts.validateDatasetAdmissionJoin(changed, admission));
    assert.doesNotThrow(() => mutant.validateDatasetAdmissionJoin(changed, admission));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('Q2 admission seals eight/one/three elevated-two-band material without F4 historicalComparison', () => {
  const material = q2AdmissionMaterial(), admission = contracts.sealQ2GeneratorCameraAdmission(material), dataset = contracts.buildQ2GeneratorSpatialDataset(admission);
  assert.equal(admission.schema, 'forensic-q2-generator-camera-admission/v1');
  assert.equal(admission.fixtureId, contracts.Q2_FIXTURE_ID);
  assert.equal(admission.cameraCase, 'elevated-two-band');
  assert.equal(admission.sourceKind, 'controlled-synthetic');
  assert.ok(!('historicalComparison' in admission));
  assert.deepEqual(dataset.frames.map(f => f.split), ['train', 'train', 'held-out', 'train', 'train', 'held-out', 'validation', 'held-out', 'train', 'train', 'train', 'train']);
  assert.equal(dataset.trainingAuthorized, false);
  assert.equal(dataset.schema, 'forensic-spatial-q2-generator-dataset/v1');
  assert.equal(dataset.sourceFixture.fixtureId, contracts.Q2_FIXTURE_ID);
  contracts.validateQ2DatasetAdmissionJoin(dataset, admission);
  assert.deepEqual(contracts.parseQ2GeneratorCameraAdmission(admission), admission);
  assert.deepEqual(contracts.parseAnyGeneratorCameraAdmission(admission), admission);
  assert.throws(() => contracts.parseGeneratorCameraAdmission(admission));
  assert.throws(() => contracts.sealGeneratorCameraAdmission(material));
});
test('Q2 wrong split and F4 historicalComparison refuse', () => {
  const wrongSplit = q2AdmissionMaterial();
  [wrongSplit.policy.trainFrameIds[0], wrongSplit.policy.heldOutFrameIds[0]] = [wrongSplit.policy.heldOutFrameIds[0], wrongSplit.policy.trainFrameIds[0]];
  assert.throws(() => contracts.sealQ2GeneratorCameraAdmission(wrongSplit), /eight\/one\/three/);
  const withHistory = q2AdmissionMaterial({ historicalComparison: { originalF4ReceiptId: uuid(7), originalF5DatasetSha256: sha('historical-dataset'), role: 'historical-comparison-only' } });
  assert.throws(() => contracts.sealQ2GeneratorCameraAdmission(withHistory), /historicalComparison|unknown fields|missing or unknown/);
  const d2 = admissionMaterial();
  assert.throws(() => contracts.sealQ2GeneratorCameraAdmission(d2));
  assert.throws(() => contracts.parseQ2GeneratorCameraAdmission(contracts.sealGeneratorCameraAdmission(d2)));
});
test('Q2 v1 mutation guards remain unique strings and D2 seven/one/four still seals', async () => {
  const source = await readFile(new URL('../lib/forensics/generator-camera-contracts.ts', import.meta.url), 'utf8');
  assert.equal(source.split(' || r.sourceKind !== "controlled-synthetic"').length, 2);
  assert.equal(source.split('if (!same(parsed, expected)) fail("dataset is not the exact projection of its sealed camera admission");').length, 2);
  assert.equal(source.split('Q2 dataset is not the exact projection of its sealed Q2 camera admission').length, 2);
  const admission = contracts.sealGeneratorCameraAdmission(admissionMaterial());
  assert.deepEqual(contracts.buildGeneratorSpatialDataset(admission).frames.map(f => f.split), ['train', 'train', 'held-out', 'train', 'train', 'held-out', 'train', 'train', 'held-out', 'train', 'validation', 'held-out']);
});
