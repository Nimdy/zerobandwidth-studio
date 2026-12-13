// Public generated pixels and modeled receipts only. No private D2 artifact or
// runtime record is read, and no real analyzer execution/admission is claimed.
import sharp from 'sharp';
import { forensicByteHash } from '@/lib/forensics/canonical';
import { admissionMaterial, uuid, sha } from './generator-camera.mjs';

function sourceJson(value) {
  if (typeof value === 'number' && Object.is(value, -0)) return '-0';
  if (Array.isArray(value)) return `[${value.map(sourceJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}:${sourceJson(v)}`).join(',')}}`;
  return JSON.stringify(value);
}
export async function validationFixture() {
  const base = admissionMaterial(), evidence = new Map(), bytes = new Map(), receipts = new Map(), specs = new Map(), calls = [];
  const q = {
    id: base.qualificationId, sourceKind: 'controlled-synthetic', caseId: base.caseId, fixtureId: base.fixtureId, preparedDatasetId: base.preparedDatasetId,
    cameraCase: 'arc', coordinateConvention: 'right-handed x-right y-down z-forward; worldToCamera=R*world+t',
    sourceGeneratorSha256: base.sourceGeneratorSha256, rendererSha256: base.rendererSha256, oracleSourceSha256: sha('modeled-oracle'),
    width: 512, height: 384, frameCount: 12, split: { train: [0, 1, 3, 4, 6, 7, 9], validation: [10], 'held-out': [2, 5, 8, 11] }, evidence: {},
  };
  const inputs = [];
  function put(ref, body) {
    ref.sha256 = ref.objectKey = forensicByteHash(body); ref.byteLength = body.length; bytes.set(ref.id, Buffer.from(body)); return ref;
  }
  const fixtureFrames = [], cameraFrames = [], oracleFrames = [], preparedFrames = [], publishedFrames = [];
  for (const frame of base.frames) {
    const i = frame.fixtureOrdinal, raw = Buffer.alloc(q.width * q.height * 3);
    for (let j = 0; j < raw.length; j += 3) { raw[j] = (i * 13 + Math.floor(j / 3) % q.width) % 256; raw[j + 1] = (i * 7 + Math.floor(j / (3 * q.width))) % 256; raw[j + 2] = 80 + i; }
    const png = await sharp(raw, { raw: { width: q.width, height: q.height, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer();
    // Different lawful PNG encoding proves that encoded-hash equality is not
    // incorrectly substituted for the decoded RGB equality requirement.
    const proxy = await sharp(raw, { raw: { width: q.width, height: q.height, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
    put(frame.original, png); put(frame.native, raw); put(frame.display, proxy);
    frame.sourceIdentity.nativeSha256 = frame.native.sha256; frame.sourceIdentity.displaySha256 = frame.display.sha256;
    evidence.set(frame.original.id, { id: frame.original.id, caseId: q.caseId, original: frame.original, sourceMethod: 'upload', originalFilename: `public-fixture-${i}.png` });
    const experimentId = uuid(600 + i), receiptId = frame.sourceIdentity.receiptId;
    specs.set(experimentId, { id: experimentId, caseId: q.caseId, analyzer: { id: 'image-measurements', environmentSha256: sha('test-native-env') }, specSha256: sha(`spec-${i}`), parameters: { streamIndex: 0, frameOrdinals: [0] }, inputs: [{ evidenceId: frame.original.id, artifact: frame.original }] });
    receipts.set(receiptId, { id: receiptId, caseId: q.caseId, experimentId, completion: 'complete', analyzer: { id: 'image-measurements', environmentSha256: sha('test-native-env') }, environmentSha256: sha('test-native-env'), specSha256: sha(`spec-${i}`), receiptSha256: sha(`receipt-${i}`), inputs: [frame.original], outputs: [frame.native, frame.display] });
    inputs.push({ evidenceId: frame.original.id, artifact: frame.native, role: 'native-frame', ordinal: inputs.length });
    inputs.push({ evidenceId: frame.original.id, artifact: frame.display, role: 'geometry-display-input', ordinal: inputs.length });
    const camera = structuredClone(frame.camera); camera.worldToCameraR[1][0] = -0;
    cameraFrames.push({ ordinal: i, pts: String(i), timeBase: { numerator: '1', denominator: '24' }, worldToCameraR: camera.worldToCameraR, worldToCameraT: camera.worldToCameraT, center: camera.center, intrinsics: { model: 'PINHOLE', params: camera.params, width: q.width, height: q.height } });
    fixtureFrames.push({ ordinal: i, frameId: frame.fixtureFrameId, sha256: frame.original.sha256, byteLength: frame.original.byteLength, dimensions: [q.width, q.height], rawRgbSha256: frame.native.sha256, oracleRgbSha256: frame.native.sha256 });
    preparedFrames.push({ ordinal: i, frameId: frame.fixtureFrameId, sha256: frame.original.sha256, byteLength: frame.original.byteLength, cameraManifestSelector: `/cases[id=arc]/frames[ordinal=${i}]` });
    oracleFrames.push({ ordinal: i, rawRgbSha256: frame.native.sha256, oracleRgbExact: true, cameraMatrixBytesExact: true });
    publishedFrames.push({ role: 'corrected-frame', ordinal: i, evidence: { id: frame.original.id }, sha256: frame.original.sha256 });
  }
  const docs = {
    cameras: { schema: 'forensic-camera-corpus/v1', generatorSha256: q.sourceGeneratorSha256, coordinateConvention: q.coordinateConvention, cases: [{ id: 'arc', sceneStatic: true, frames: cameraFrames }] },
    cameraProjection: structuredClone(cameraFrames), scene: { generatorSha256: q.sourceGeneratorSha256, description: 'Generated contract-test gradients; no private imagery.' },
    validation: { schema: 'forensic-d2-validation/v1', status: 'PASS', cameraManifest: {}, sceneDefinition: {}, frames: oracleFrames },
    fixture: { schema: 'forensic-d2-fixture/v1', fixtureId: q.fixtureId, f5Admitted: false, trainingAuthorized: false, historicalLineage: { originalGeneratorSha256: q.sourceGeneratorSha256, originalF4ReceiptId: uuid(7), originalF5DatasetSha256: sha('historical-dataset') }, renderer: { sha256: q.rendererSha256 }, oracle: { sha256: q.oracleSourceSha256 }, sceneDefinition: {}, validation: {}, cameraManifest: {}, frames: fixtureFrames },
    preparedDataset: { schema: 'forensic-d2-prepared-dataset/v1', datasetId: q.preparedDatasetId, fixtureId: q.fixtureId, status: 'PREPARED / NOT F5-ADMITTED', f5Admitted: false, trainingAuthorized: false, fixture: {}, oracleValidation: {}, cameraManifest: {}, split: structuredClone(q.split), frames: preparedFrames },
    publication: { caseId: q.caseId, f5Admitted: false, trainingAuthorized: false, fixture: { evidence: { id: base.evidence.fixture.id } }, preparedDataset: { evidence: { id: base.evidence.preparedDataset.id } }, validation: { evidence: { id: base.evidence.validation.id } }, artifacts: publishedFrames },
  };
  const request = { caseId: q.caseId, qualificationId: q.id, authorityType: 'GENERATOR_GROUND_TRUTH', fixtureId: q.fixtureId, preparedDatasetId: q.preparedDatasetId, cameraManifestSha256: '', sourceReceiptIds: base.frames.map(f => f.sourceIdentity.receiptId) };
  function storeDocument(name) {
    const ref = put(base.evidence[name], Buffer.from(sourceJson(docs[name])));
    evidence.set(ref.id, { id: ref.id, caseId: q.caseId, original: ref });
    q.evidence[name] = { evidenceId: ref.id, sha256: ref.sha256, byteLength: ref.byteLength };
  }
  function refreshDocuments() {
    // Rebind byte pins and source hashes, retaining semantic mutations. Tests
    // can thereby exercise deeper checks after the trusted catalog boundary.
    for (const key of ['cameras', 'cameraProjection', 'scene']) storeDocument(key);
    q.cameraProjectionSha256 = q.evidence.cameraProjection.sha256; q.sceneDefinitionSha256 = q.evidence.scene.sha256;
    docs.validation.cameraManifest.sha256 = q.evidence.cameras.sha256; docs.validation.sceneDefinition.sha256 = q.evidence.scene.sha256; storeDocument('validation');
    docs.fixture.sceneDefinition.sha256 = q.evidence.scene.sha256; docs.fixture.validation.sha256 = q.evidence.validation.sha256; docs.fixture.cameraManifest.sha256 = q.evidence.cameras.sha256; storeDocument('fixture');
    docs.preparedDataset.fixture.sha256 = q.evidence.fixture.sha256; docs.preparedDataset.oracleValidation.sha256 = q.evidence.validation.sha256; docs.preparedDataset.cameraManifest.sha256 = q.evidence.cameras.sha256;
    storeDocument('preparedDataset'); storeDocument('publication'); request.cameraManifestSha256 = q.evidence.cameras.sha256;
  }
  refreshDocuments();
  const deps = {
    qualifications: [q], evidenceAvailable: id => evidence.has(id), readEvidenceItem: id => evidence.get(id) ?? null,
    readArtifactBytes: async (artifact, maximum) => {
      calls.push({ kind: 'read', id: artifact.id, maximum }); const body = bytes.get(artifact.id);
      if (!body || body.length > maximum || body.length !== artifact.byteLength || forensicByteHash(body) !== artifact.sha256) throw new Error('modeled storage integrity refusal');
      return Buffer.from(body);
    },
    getForensicReceipt: id => receipts.get(id) ?? null, readExperimentSpec: id => specs.get(id) ?? null,
    resolveGeometryInputs: async (caseId, analyzer, ids, policy) => {
      calls.push({ kind: 'resolve', caseId, analyzer, ids: [...ids], policy: structuredClone(policy) });
      return { inputs, parameters: { frames: base.frames.map(f => f.sourceIdentity) } };
    },
  };
  return { base, q, docs, request, deps, evidence, bytes, receipts, specs, inputs, calls, put, storeDocument, refreshDocuments };
}
