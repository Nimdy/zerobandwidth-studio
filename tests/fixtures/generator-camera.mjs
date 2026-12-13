// Synthetic metadata only; these records claim no real decode or admission.
import { forensicByteHash } from '@/lib/forensics/canonical';
import { generatorCameraFloat64Sha256 } from '@/lib/forensics/generator-camera-contracts';
import { SPATIAL_COORDINATES } from '@/lib/forensics/spatial-types';

export const uuid = i => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
export const sha = value => forensicByteHash(String(value));
function ref(id, role, byteLength = 100) {
  const sha256 = sha(`artifact-${id}`);
  return { id: uuid(id), sha256, byteLength, role, storage: role === 'encoded-original' ? 'originals' : 'derived', objectKey: sha256 };
}
export function admissionMaterial(overrides = {}) {
  const frames = Array.from({ length: 12 }, (_, i) => {
    const original = ref(100 + i, 'encoded-original'), native = ref(200 + i, 'native-decoded', 512 * 384 * 3), display = ref(300 + i, 'display-proxy');
    const receiptId = uuid(400 + i);
    return {
      fixtureOrdinal: i, fixtureFrameId: uuid(500 + i), original, native, display,
      sourceIdentity: {
        id: `${receiptId}:0`, sourceEvidenceId: original.id, receiptId, streamIndex: 0, decodedOrdinal: 0,
        pts: '0', timeBaseNumerator: '1', timeBaseDenominator: '25', nativeSha256: native.sha256, displaySha256: display.sha256,
        nativeArtifactId: native.id, displayArtifactId: display.id, width: 512, height: 384, bitDepth: 8, nativePixelFormat: 'rgb24',
        decoderBuild: sha('fake-decoder'), conversionPath: ['modeled RGB24 decode'], displayConversion: ['modeled PNG encoding'], statistics: {}, inputOrder: i,
      },
      camera: { model: 'PINHOLE', params: [430, 430, 256, 192], worldToCameraR: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], worldToCameraT: [i ? -i : 0, 0, 0], center: [i, 0, 0] },
      measurementReceiptSha256: sha(`modeled-receipt-${i}`),
    };
  });
  const floatSha = generatorCameraFloat64Sha256(frames.map(f => f.camera));
  return {
    schema: 'forensic-generator-camera-admission/v1', id: uuid(1), caseId: uuid(2), createdAt: '2026-10-02T20:00:00.000Z', requestSha256: sha('request'), datasetId: uuid(3),
    authorityType: 'GENERATOR_GROUND_TRUTH', sourceKind: 'controlled-synthetic', qualificationId: 'isolated-contract-fixture/v1', qualificationSha256: sha('modeled-qualification'), fixtureId: uuid(4), preparedDatasetId: uuid(5),
    evidence: Object.fromEntries(['fixture', 'preparedDataset', 'cameras', 'cameraProjection', 'scene', 'validation', 'publication'].map((key, i) => [key, ref(10 + i, 'encoded-original')])),
    sourceGeneratorSha256: sha('modeled-generator'), rendererSha256: sha('modeled-renderer'), cameraCase: 'arc', coordinateSystem: structuredClone(SPATIAL_COORDINATES),
    cameraNormalization: { rule: 'signed-zero-to-positive-zero/v1', sourceFloat64Sha256: floatSha, normalizedFloat64Sha256: floatSha, negativeZeroPaths: [] },
    frames,
    policy: { version: 'spatial-dataset-policy/v1', trainFrameIds: [0, 1, 3, 4, 6, 7, 9].map(i => frames[i].sourceIdentity.id), validationFrameIds: [frames[10].sourceIdentity.id], heldOutFrameIds: [2, 5, 8, 11].map(i => frames[i].sourceIdentity.id), seed: 7, masks: [] },
    historicalComparison: { originalF4ReceiptId: uuid(7), originalF5DatasetSha256: sha('historical-dataset'), role: 'historical-comparison-only' },
    limitations: ['Isolated contract-test metadata; no real decode, validation or admission is claimed.'],
    ...overrides,
  };
}
export function q2AdmissionMaterial(overrides = {}) {
  const { historicalComparison: _historical, ...rest } = admissionMaterial();
  return {
    ...rest,
    schema: 'forensic-q2-generator-camera-admission/v1',
    fixtureId: 'f5-q2-elevated-correlated-albedo/v1',
    cameraCase: 'elevated-two-band',
    policy: {
      ...rest.policy,
      trainFrameIds: [0, 1, 3, 4, 8, 9, 10, 11].map(i => rest.frames[i].sourceIdentity.id),
      validationFrameIds: [rest.frames[6].sourceIdentity.id],
      heldOutFrameIds: [2, 5, 7].map(i => rest.frames[i].sourceIdentity.id),
    },
    ...overrides,
  };
}
