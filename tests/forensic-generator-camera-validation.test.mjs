import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { forensicByteHash } from '@/lib/forensics/canonical';
import { validateGeneratorCameraRequest } from '@/lib/forensics/generator-camera-validation';
import { sealGeneratorCameraAdmission, buildGeneratorSpatialDataset, parseGeneratorCameraAdmission, parseGeneratorSpatialDataset, validateDatasetAdmissionJoin } from '@/lib/forensics/generator-camera-contracts';
import { validationFixture } from './fixtures/generator-camera-validation.mjs';
import { uuid, sha } from './fixtures/generator-camera.mjs';

const validate = f => validateGeneratorCameraRequest(f.request, f.deps);
test('full qualified byte validator seals and joins a normalized dataset from real public RGB PNG pixels', async () => {
  const f = await validationFixture(), before = new Map([...f.bytes].map(([id, bytes]) => [id, forensicByteHash(bytes)]));
  const material = await validate(f), admission = sealGeneratorCameraAdmission({ ...material, id: uuid(900), datasetId: uuid(901), createdAt: '2026-10-02T20:00:00.000Z' }), dataset = buildGeneratorSpatialDataset(admission);
  assert.deepEqual(parseGeneratorCameraAdmission(admission), admission); assert.deepEqual(parseGeneratorSpatialDataset(dataset), dataset); validateDatasetAdmissionJoin(dataset, admission);
  assert.equal(dataset.trainingAuthorized, false); assert.equal(dataset.status, 'F5_ADMITTED'); assert.equal(dataset.frames.length, 12);
  assert.notEqual(admission.cameraNormalization.sourceFloat64Sha256, admission.cameraNormalization.normalizedFloat64Sha256);
  assert.deepEqual(admission.cameraNormalization.negativeZeroPaths, Array.from({ length: 12 }, (_, i) => `/frames/${i}/worldToCameraR/1/0`));
  assert.equal(admission.frames[1].sourceIdentity.pts, '0'); assert.equal(f.docs.cameras.cases[0].frames[1].pts, '1', 'generator time is not substituted for measured decoder time');
  assert.ok(f.base.frames.every(frame => frame.original.sha256 !== frame.display.sha256));
  assert.equal(f.calls.filter(c => c.kind === 'resolve').length, 1);
  assert.equal(f.calls.find(c => c.kind === 'resolve').policy.sourceMode, 'ordered-images');
  assert.deepEqual(new Map([...f.bytes].map(([id, bytes]) => [id, forensicByteHash(bytes)])), before, 'validation is read-only');
});
test('arbitrary real media and unknown generator qualification cannot acquire generator authority', async () => {
  const f = await validationFixture(); f.q.sourceKind = 'real-media';
  await assert.rejects(() => validate(f), /reviewed controlled generator/); assert.equal(f.calls.length, 0);
  f.q.sourceKind = 'controlled-synthetic'; f.request.qualificationId = 'arbitrary-upload';
  await assert.rejects(() => validate(f), /reviewed controlled generator/);
});
test('wrong camera manifest request pin and semantically invalid freshly pinned manifest both refuse', async () => {
  const f = await validationFixture(); f.request.cameraManifestSha256 = sha('unrelated-manifest');
  await assert.rejects(() => validate(f), /reviewed controlled generator/);
  f.docs.cameras.schema = 'arbitrary-matrices/v1'; f.refreshDocuments();
  await assert.rejects(() => validate(f), /coordinate convention or source identity/);
});
test('missing camera view refuses after every affected catalog/source pin is freshly rebound', async () => {
  const f = await validationFixture(); f.docs.cameras.cases[0].frames.pop(); f.refreshDocuments();
  await assert.rejects(() => validate(f), /Camera\/frame count/);
  const g = await validationFixture(); g.request.sourceReceiptIds.pop();
  await assert.rejects(() => validate(g), /twelve distinct/);
});
test('camera byte drift and rehashed signed-zero substitution refuse independently', async () => {
  const f = await validationFixture(); const cameraId = f.q.evidence.cameras.evidenceId;
  f.bytes.set(cameraId, Buffer.concat([f.bytes.get(cameraId), Buffer.from(' ')]));
  await assert.rejects(() => validate(f), /storage integrity/);
  const g = await validationFixture(); g.docs.cameras.cases[0].frames[0].worldToCameraR[1][0] = 0; g.refreshDocuments();
  await assert.rejects(() => validate(g), /silently substituted source bytes or numbers/);
});
test('mixed and missing camera authority are rejected by the exact public request shape', async () => {
  const f = await validationFixture(); f.request.sourceGeometryReceiptId = uuid(999);
  await assert.rejects(() => validate(f), /missing or unknown fields/);
  delete f.request.sourceGeometryReceiptId; delete f.request.authorityType;
  await assert.rejects(() => validate(f), /missing or unknown fields/);
  f.request.authorityType = 'F4_SOLVED'; await assert.rejects(() => validate(f), /explicit sole/);
});
test('stale fixture document refuses despite coherent new document hashes', async () => {
  const f = await validationFixture(); f.docs.fixture.fixtureId = uuid(999); f.refreshDocuments();
  await assert.rejects(() => validate(f), /Fixture identity/);
});
test('wrong decoded dimensions and freshly rehashed coordinate convention refuse at their semantic checks', async () => {
  const f = await validationFixture(); f.base.frames[0].sourceIdentity.width = 511;
  await assert.rejects(() => validate(f), /dimensions or projection/);
  const g = await validationFixture(); g.docs.cameras.coordinateConvention = 'left-handed z-backward'; g.refreshDocuments();
  await assert.rejects(() => validate(g), /coordinate convention/);
});
test('rehashed fixture frame mismatch, selector substitution and reordered cameras refuse', async () => {
  for (const [mutate, message] of [
    [f => { f.docs.preparedDataset.frames[0].frameId = uuid(999); }, /Corrected frame, camera selector/],
    [f => { f.docs.preparedDataset.frames[0].cameraManifestSelector = '/cases[id=other]/frames[ordinal=0]'; }, /Corrected frame, camera selector/],
    [f => { [f.docs.cameraProjection[0], f.docs.cameraProjection[1]] = [f.docs.cameraProjection[1], f.docs.cameraProjection[0]]; }, /views are reordered/],
  ]) { const f = await validationFixture(); mutate(f); f.refreshDocuments(); await assert.rejects(() => validate(f), message); }
});
test('failed oracle, invalid intrinsics and dynamic scene cannot be hidden behind fresh catalog hashes', async () => {
  for (const [mutate, message] of [
    [f => { f.docs.validation.status = 'FAIL'; }, /Independent fixture validation/],
    [f => { f.docs.validation.frames[0].cameraMatrixBytesExact = false; }, /independent oracle disagree/],
    [f => { f.docs.cameras.cases[0].sceneStatic = false; }, /static generator/],
    [f => { f.docs.cameras.cases[0].frames[0].intrinsics.model = 'FISHEYE'; f.docs.cameraProjection[0].intrinsics.model = 'FISHEYE'; }, /dimensions or projection/],
  ]) { const f = await validationFixture(); mutate(f); f.refreshDocuments(); await assert.rejects(() => validate(f), message); }
});
test('changed native RGB with coherent artifact hashes and dimensions still rejects the independent oracle mismatch', async () => {
  const f = await validationFixture(), frame = f.base.frames[0], raw = Buffer.from(f.bytes.get(frame.native.id)); raw[0] ^= 1;
  f.put(frame.native, raw); frame.sourceIdentity.nativeSha256 = frame.native.sha256;
  await assert.rejects(() => validate(f), /Decoded native RGB differs/);
});
test('changed display pixels refuse despite a valid RGB PNG, exact dimensions and coherent proxy hashes', async () => {
  const f = await validationFixture(), frame = f.base.frames[0], raw = Buffer.from(f.bytes.get(frame.native.id)); raw[123] ^= 1;
  const png = await sharp(raw, { raw: { width: 512, height: 384, channels: 3 } }).png().toBuffer();
  f.put(frame.display, png); frame.sourceIdentity.displaySha256 = frame.display.sha256;
  await assert.rejects(() => validate(f), /Display proxy pixels differ/);
});
test('updated native oracle bindings still cannot hide disagreement with independently read display pixels', async () => {
  const f = await validationFixture(), frame = f.base.frames[0], raw = Buffer.from(f.bytes.get(frame.native.id)); raw[123] ^= 1;
  f.put(frame.native, raw); frame.sourceIdentity.nativeSha256 = frame.native.sha256;
  f.docs.fixture.frames[0].rawRgbSha256 = f.docs.fixture.frames[0].oracleRgbSha256 = frame.native.sha256;
  f.docs.validation.frames[0].rawRgbSha256 = frame.native.sha256; f.refreshDocuments();
  await assert.rejects(() => validate(f), /Display proxy pixels differ/);
});
test('receipt/source authority mismatch refuses without executing any analyzer', async () => {
  for (const [mutate, message] of [
    [f => { f.receipts.get(f.request.sourceReceiptIds[0]).completion = 'failed'; }, /completed measurement receipt/],
    [f => { f.receipts.get(f.request.sourceReceiptIds[0]).analyzer.id = 'scene-geometry'; }, /completed measurement receipt/],
    [f => { f.evidence.get(f.base.frames[0].original.id).caseId = uuid(999); }, /exact corrected acquired frame/],
    [f => { f.specs.values().next().value.inputs[0].evidenceId = uuid(998); }, /Measurement original input differs/],
  ]) { const f = await validationFixture(); mutate(f); await assert.rejects(() => validate(f), message); }
});
test('receipt specification, decoder parameters and exact output membership are independently joined', async () => {
  for (const [mutate, message] of [
    [f => { f.receipts.get(f.request.sourceReceiptIds[0]).specSha256 = sha('another-spec'); }, /exact specification and decoder authority/],
    [f => { f.receipts.get(f.request.sourceReceiptIds[0]).analyzer.environmentSha256 = sha('another-env'); }, /exact specification and decoder authority/],
    [f => { f.receipts.get(f.request.sourceReceiptIds[0]).environmentSha256 = sha('another-env'); }, /exact specification and decoder authority/],
    [f => { f.specs.values().next().value.parameters.frameOrdinals = [1]; }, /exact specification and decoder authority/],
    [f => { f.receipts.get(f.request.sourceReceiptIds[0]).outputs = []; }, /sealed receipt output/],
    [f => { const r = f.receipts.get(f.request.sourceReceiptIds[0]); r.outputs = structuredClone(r.outputs); r.outputs[0].objectKey = sha('wrong-object'); }, /sealed receipt output/],
  ]) { const f = await validationFixture(); mutate(f); await assert.rejects(() => validate(f), message); }
});
test('deliberate removal of frame identity and dimension checks admits their otherwise rejected semantic mutations', async () => {
  const source = await readFile(new URL('../lib/forensics/generator-camera-validation.ts', import.meta.url), 'utf8');
  const frameGuard = 'f.frameId === p.frameId && ', dimensionGuard = 'source.width === q.width && source.height === q.height';
  assert.equal(source.split(frameGuard).length, 2); assert.equal(source.split(dimensionGuard).length, 2);
  const directory = await mkdtemp(join(tmpdir(), 'generator-camera-validator-mutation-'));
  try {
    const file = join(directory, 'mutant.ts');
    await writeFile(file, source.replace(frameGuard, '').replace(dimensionGuard, 'true').replaceAll('from "./', 'from "@/lib/forensics/').replace('import "server-only";', '').replace('from "sharp"', `from ${JSON.stringify(import.meta.resolve('sharp'))}`));
    const mutant = await import(pathToFileURL(file).href);
    const f = await validationFixture(); f.docs.preparedDataset.frames[0].frameId = uuid(999); f.refreshDocuments();
    await assert.rejects(() => validate(f), /Corrected frame, camera selector/);
    assert.equal((await mutant.validateGeneratorCameraRequest(f.request, f.deps)).frames.length, 12);
    const g = await validationFixture(); g.base.frames[0].sourceIdentity.width = 511;
    await assert.rejects(() => validate(g), /dimensions or projection/);
    assert.equal((await mutant.validateGeneratorCameraRequest(g.request, g.deps)).frames.length, 12);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
