import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  F5_BOUNDED_3DGS_V2_RECIPE_ID, F5_BOUNDED_3DGS_V2_POLICY, F5_BOUNDED_RESOURCE_ENVELOPE,
  F5_BOUNDED_ANALYZER_REVISION, GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT, GAUSSIAN_TRAIN_POLICY_V1, GAUSSIAN_TRAIN_POLICY_V2,
  parseSpatialParameters, spatialDefaultParameters, parseF5BoundedTrainRequest,
} from '@/lib/forensics/spatial-parameters';
import {
  SPATIAL_SCOPE, GENERATOR_SPATIAL_SCOPE, SPATIAL_COORDINATES,
  parseSpatialHistory, parseSpatialHistoryV2, parseSpatialHistoryArtifact,
  parseGaussianState, parseGaussianStateV2, parseGaussianStateArtifact,
  parseSpatialRenderV2, parseF5BoundedResourceEnvelope,
  parseSpatialInstrumentFindingV2, parseSpatialCoverageV2,
} from '@/lib/forensics/spatial-types';
import * as contracts from '@/lib/forensics/generator-camera-contracts';
import { admissionMaterial, q2AdmissionMaterial, uuid, sha } from './fixtures/generator-camera.mjs';

const SHA = 'a'.repeat(64);
const FRAME = '00000000-0000-4000-8000-00000000000a:0';
const CAMERA = { model: 'PINHOLE', params: [430, 430, 256, 192], worldToCameraR: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], worldToCameraT: [0, 0, 0], center: [0, 0, 0] };
function blob(name = 'state.json') { return { basename: name, sha256: SHA, byteLength: 32, mediaType: 'application/json' }; }
function v1Policy(over = {}) {
  return { version: GAUSSIAN_TRAIN_POLICY_V1, seed: 7, iterations: 1, initialGaussians: 16, maxGaussians: 16, checkpointEvery: 1, learningRate: 0.01, shDegree: 0, densification: 'disabled-v1', ...over };
}
function v2Policy(over = {}) {
  return {
    version: GAUSSIAN_TRAIN_POLICY_V2, seed: 7, iterations: 2, initialGaussians: 16, maxGaussians: 32, checkpointEvery: 2,
    shDegree: 0, densification: 'default-strategy-bounded-v2', initialization: 'train-ray-knn-v2',
    loss: 'masked-l1-ssim-v2', optimizer: 'adam-per-family-v2', background: [0, 0, 0], ...over,
  };
}
function recipePolicy(over = {}) { return { ...F5_BOUNDED_3DGS_V2_POLICY, seed: 7, background: [0, 0, 0], ...over }; }
function trainRequest(over = {}) {
  return {
    recipeId: F5_BOUNDED_3DGS_V2_RECIPE_ID, analyzerRevision: F5_BOUNDED_ANALYZER_REVISION,
    expectedOutputNameCount: GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT, cameraAuthority: { type: 'F4_SOLVED' },
    datasetSha256: SHA, trainingSha256: SHA, policy: recipePolicy(), resources: { ...F5_BOUNDED_RESOURCE_ENVELOPE }, ...over,
  };
}
function generatorRequest(over = {}) {
  return trainRequest({
    cameraAuthority: { type: 'GENERATOR_GROUND_TRUTH', admissionId: uuid(1), admissionSha256: SHA },
    qualificationAdmissionSha256: SHA, ...over,
  });
}
function v1History(over = {}) {
  return {
    schema: 'forensic-spatial-history/v1', datasetSha256: SHA, trainingSha256: SHA, policy: v1Policy(),
    reference: { name: 'gsplat', version: '1.6.0' },
    initialization: { method: 'train-camera-frustum-v1', seed: 7, initialStateSha256: SHA, frameOrder: [FRAME], depthPolicy: {}, depthBoundsByFrame: {}, maskedPixelsExcluded: 0 },
    optimizer: {}, loss: {},
    iterations: [{ iteration: 1, frameId: FRAME, loss: 0.5, gaussianCount: 16, elapsedSeconds: 0.1 }],
    densityHistory: [{ iteration: 0, count: 16, cloned: 0, split: 0, pruned: 0, reason: 'disabled-v1' }],
    checkpoints: [blob('checkpoint-000001.json')], finalStateSha256: SHA, determinism: {}, resources: {}, limitations: ['fixture'], ...over,
  };
}
function v2History(over = {}) {
  const policy = over.policy ?? v2Policy();
  const rows = Array.from({ length: policy.iterations }, (_, i) => ({
    iteration: i + 1, frameId: FRAME, loss: 0.4, gaussianCount: i === 0 ? 16 : 24, elapsedSeconds: 0.1 * (i + 1),
  }));
  const checkpointCount = Math.ceil(policy.iterations / policy.checkpointEvery);
  return {
    schema: 'forensic-spatial-history/v2', datasetSha256: SHA, trainingSha256: SHA, policy,
    reference: { name: 'gsplat', version: '1.6.0', implementationSha256: SHA },
    initialization: {
      method: 'train-ray-knn-v2', seed: 7, initialStateSha256: SHA, frameOrder: [FRAME], depthPolicy: {}, depthBoundsByFrame: {},
      maskedPixelsExcluded: 0, knnK: 4, sceneScale: 1.5, focus: [0.1, -0.2, 0.3], baseline: 1e-4,
    },
    optimizer: { name: 'adam-per-family-v2' }, loss: { name: 'masked-l1-ssim-v2' },
    iterations: rows,
    densityHistory: [{ iteration: 1, count: 24, cloned: 4, split: 4, pruned: 0, growFrozen: false, reason: 'refine-v2' }],
    checkpoints: Array.from({ length: checkpointCount }, (_, i) => blob(`checkpoint-${String((i + 1) * policy.checkpointEvery).padStart(6, '0')}.json`)),
    finalStateSha256: SHA, determinism: { seed: 7 }, resources: { ...F5_BOUNDED_RESOURCE_ENVELOPE },
    growFrozenAt: null, pruneFrozenAt: null, limitations: ['fixture'], ...over,
  };
}
function v2State(over = {}) {
  return {
    schema: 'forensic-gaussian-state/v2', datasetSha256: SHA, trainingSha256: SHA, iteration: 2,
    coordinateSystem: structuredClone(SPATIAL_COORDINATES), count: 24, shDegree: 0,
    covariance: 'R diag(scales^2) R^T', quaternionOrder: 'wxyz', colorDomain: 'display-rgb-unit-range',
    tensors: blob('gaussians.npz'), preview: blob('preview.json'), localizationCellSize: 0.1,
    arrays: [
      { key: 'positions', dtype: 'float32', shape: [24, 3] }, { key: 'scales', dtype: 'float32', shape: [24, 3] },
      { key: 'rotations', dtype: 'float32', shape: [24, 4] }, { key: 'opacities', dtype: 'float32', shape: [24] },
      { key: 'colors', dtype: 'float32', shape: [24, 3] },
    ],
    rasterContract: { near: 0.01, far: 1e10, shDegree: 0, background: [0, 0, 0], policyVersion: GAUSSIAN_TRAIN_POLICY_V2 },
    limitations: ['fixture'], ...over,
  };
}
function v1State(over = {}) {
  return {
    schema: 'forensic-gaussian-state/v1', datasetSha256: SHA, trainingSha256: SHA, iteration: 1,
    coordinateSystem: structuredClone(SPATIAL_COORDINATES), count: 16, shDegree: 0,
    covariance: 'R diag(scales^2) R^T', quaternionOrder: 'wxyz', colorDomain: 'display-rgb-unit-range',
    tensors: blob('gaussians.npz'), preview: blob('preview.json'), localizationCellSize: 0.1,
    arrays: [
      { key: 'positions', dtype: 'float32', shape: [16, 3] }, { key: 'scales', dtype: 'float32', shape: [16, 3] },
      { key: 'rotations', dtype: 'float32', shape: [16, 4] }, { key: 'opacities', dtype: 'float32', shape: [16] },
      { key: 'colors', dtype: 'float32', shape: [16, 3] },
    ],
    limitations: ['fixture'], ...over,
  };
}
function v2Render(over = {}) {
  const policy = { version: 'spatial-render-policy/v1', mode: 'held-out', frameIds: [FRAME], camera: null, background: [0, 0, 0] };
  return {
    schema: 'forensic-spatial-render/v2', datasetSha256: SHA, stateSha256: SHA, scope: SPATIAL_SCOPE,
    label: 'reconstructed-synthesized-view', policy, renderer: { name: 'gsplat', version: '1.6.0', implementationSha256: SHA },
    gaussianCount: 24, localizationCellSize: 0.1,
    views: [{ frameId: FRAME, split: 'held-out', width: 16, height: 16, camera: CAMERA, rgb: blob('view-000.png'), layers: blob('view-000-layers.npz') }],
    rasterContract: { near: 0.01, far: 1e10, shDegree: 0, background: [0, 0, 0], policyVersion: GAUSSIAN_TRAIN_POLICY_V2 },
    limitations: ['fixture'], ...over,
  };
}
function finding(over = {}) {
  return {
    schema: 'forensic-spatial-instrument-finding/v2', datasetSha256: SHA, evaluationSha256s: [SHA],
    recipeId: F5_BOUNDED_3DGS_V2_RECIPE_ID,
    authenticity: { status: 'ineligible', reason: 'F5 is a spatial instrument. It does not classify media as real or fake.' },
    forensicClaimEligibility: { status: 'ineligible' },
    geometryValidity: { status: 'conditional', field: 'surfaces', reasons: ['fixture'] },
    photometricValidity: { status: 'abstain', aggregate: 'held-out interpolable', reasons: ['fixture'] },
    coverage: { global: 'ok' }, staticScene: { status: 'not-established', reasons: ['competing explanations remain'] },
    cameras: { status: 'conditional', authorityType: 'F4_SOLVED' }, limitations: ['No authenticity score.'], ...over,
  };
}
function py(script, payload) {
  return spawnSync('python3', ['-c', script], { input: JSON.stringify(payload), encoding: 'utf8' });
}

test('A valid v2 request parses', () => {
  const parsed = parseF5BoundedTrainRequest(trainRequest());
  assert.equal(parsed.recipeId, 'f5-bounded-3dgs/v2');
  assert.equal(parsed.policy.version, 'gaussian-train-policy/v2');
  assert.equal(parsed.policy.iterations, 7000);
  assert.equal(parsed.policy.initialGaussians, 32768);
  assert.equal(parsed.policy.maxGaussians, 131072);
  assert.equal(parsed.policy.checkpointEvery, 2000);
  assert.equal(parsed.policy.shDegree, 0);
  assert.equal(parsed.policy.initialization, 'train-ray-knn-v2');
  assert.equal(parsed.policy.loss, 'masked-l1-ssim-v2');
  assert.equal(parsed.policy.optimizer, 'adam-per-family-v2');
  assert.equal(parsed.policy.densification, 'default-strategy-bounded-v2');
  assert.deepEqual(parsed.policy.background, [0, 0, 0]);
  assert.equal(parsed.expectedOutputNameCount, 27);
  assert.equal(parsed.analyzerRevision, '1');
  assert.equal(parsed.cameraAuthority.type, 'F4_SOLVED');
  assert.equal(parsed.resources.deviceMemoryBudgetBytes, 8589934592);
  assert.equal(parsed.resources.ramBytes, 17179869184);
  assert.equal(parsed.resources.timeoutSeconds, 1800);
  assert.equal(parsed.resources.maxFileBytes, 32 * 1024 ** 2);
  assert.equal(parsed.resources.cpuEvaluateTimeoutSeconds, 120);
  assert.deepEqual(parseSpatialParameters('gaussian-train', v2Policy()), v2Policy());
});

test('B v1 still parses unchanged', () => {
  const policy = spatialDefaultParameters('gaussian-train');
  assert.equal(policy.version, GAUSSIAN_TRAIN_POLICY_V1);
  assert.equal(policy.densification, 'disabled-v1');
  assert.equal(policy.learningRate, 0.01);
  assert.deepEqual(parseSpatialParameters('gaussian-train', v1Policy()), v1Policy());
  assert.deepEqual(parseSpatialHistory(v1History()), v1History());
  assert.deepEqual(parseGaussianState(v1State()), v1State());
});

test('C mixed v1/v2 rejects', () => {
  assert.throws(() => parseSpatialParameters('gaussian-train', { ...v2Policy(), learningRate: 0.01 }));
  assert.throws(() => parseSpatialParameters('gaussian-train', { ...v1Policy(), version: GAUSSIAN_TRAIN_POLICY_V2 }));
  assert.throws(() => parseSpatialParameters('gaussian-train', { ...v2Policy(), version: GAUSSIAN_TRAIN_POLICY_V1 }));
  assert.throws(() => parseSpatialHistory(v1History({ policy: v2Policy() })), /v1 history cannot bind a v2 training policy/);
  assert.throws(() => parseSpatialHistoryV2(v2History({ policy: v1Policy() })), /v2 history must bind gaussian-train-policy\/v2/);
  assert.throws(() => parseF5BoundedTrainRequest(trainRequest({ policy: v1Policy() })));
  assert.throws(() => parseGaussianStateArtifact({ ...v1State(), schema: 'forensic-gaussian-state/v2' }));
  assert.throws(() => parseSpatialHistoryArtifact({ ...v1History(), schema: 'forensic-spatial-history/v2' }));
});

test('D wrong iterations rejects', () => {
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ iterations: 0 })));
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ iterations: 8001 })));
  assert.throws(() => parseF5BoundedTrainRequest(trainRequest({ policy: recipePolicy({ iterations: 8000 }) })), /7000/);
  assert.throws(() => parseF5BoundedTrainRequest(trainRequest({ policy: recipePolicy({ iterations: 5000, checkpointEvery: 2000 }) })), /7000/);
});

test('E wrong initial N rejects', () => {
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ initialGaussians: 15 })));
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ initialGaussians: 65537 })));
  assert.throws(() => parseF5BoundedTrainRequest(trainRequest({ policy: recipePolicy({ initialGaussians: 4096 }) })), /32768/);
});

test('F wrong max N rejects', () => {
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ maxGaussians: 15 })));
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ maxGaussians: 131073 })));
  assert.throws(() => parseF5BoundedTrainRequest(trainRequest({ policy: recipePolicy({ maxGaussians: 65536 }) })), /131072/);
});

test('G SH != 0 rejects', () => {
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ shDegree: 1 })));
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ shDegree: 2 })));
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ shDegree: 3 })));
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ shDegree: null })));
  assert.throws(() => parseF5BoundedTrainRequest(trainRequest({ policy: recipePolicy({ shDegree: 1 }) })));
  assert.throws(() => parseGaussianStateV2(v2State({ shDegree: 1 })));
});

test('H unknown optimizer rejects', () => {
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ optimizer: 'Adam' })));
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ optimizer: 'adam-per-family-v1' })));
  assert.throws(() => parseSpatialHistoryV2(v2History({ optimizer: { name: 'Adam' } })), /optimizer identity/);
});

test('I unknown loss rejects', () => {
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ loss: 'l1-v1' })));
  assert.throws(() => parseSpatialHistoryV2(v2History({ loss: { name: 'l2' } })), /loss identity/);
});

test('J unknown initialization rejects', () => {
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ initialization: 'train-camera-frustum-v1' })));
  assert.throws(() => parseSpatialHistoryV2(v2History({
    initialization: { method: 'train-camera-frustum-v1', seed: 7, initialStateSha256: SHA, frameOrder: [FRAME], depthPolicy: {}, depthBoundsByFrame: {}, maskedPixelsExcluded: 0, knnK: 4, sceneScale: 1, focus: [0, 0, 0], baseline: 1e-4 },
  })), /unapproved v2 initializer/);
});

test('K unknown topology rejects', () => {
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ densification: 'disabled-v1' })));
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ densification: 'default-strategy' })));
});

test('L F4_SOLVED production camera authority accepted', () => {
  const parsed = parseF5BoundedTrainRequest(trainRequest());
  assert.equal(parsed.cameraAuthority.type, 'F4_SOLVED');
  assert.ok(!('qualificationAdmissionSha256' in parsed) || parsed.qualificationAdmissionSha256 === undefined);
  assert.equal(parseSpatialInstrumentFindingV2(finding()).cameras.authorityType, 'F4_SOLVED');
  assert.deepEqual(contracts.CAMERA_AUTHORITY_TYPES, ['F4_SOLVED', 'GENERATOR_GROUND_TRUTH', 'IMPORTED_EXTERNAL', 'HISTORICAL_TRANSFER']);
});

test('M GENERATOR_GROUND_TRUTH qualification path accepted only with valid admission', () => {
  const parsed = parseF5BoundedTrainRequest(generatorRequest());
  assert.equal(parsed.cameraAuthority.type, 'GENERATOR_GROUND_TRUTH');
  assert.equal(parsed.qualificationAdmissionSha256, SHA);
  const admission = contracts.sealQ2GeneratorCameraAdmission(q2AdmissionMaterial());
  assert.equal(admission.authorityType, 'GENERATOR_GROUND_TRUTH');
  contracts.validateQ2DatasetAdmissionJoin(contracts.buildQ2GeneratorSpatialDataset(admission), admission);
  assert.equal(parseSpatialInstrumentFindingV2(finding({ cameras: { status: 'conditional', authorityType: 'GENERATOR_GROUND_TRUTH' } })).cameras.authorityType, 'GENERATOR_GROUND_TRUTH');
});

test('N generator authority without qualification admission rejects', () => {
  assert.throws(() => parseF5BoundedTrainRequest(trainRequest({ cameraAuthority: { type: 'GENERATOR_GROUND_TRUTH', admissionId: uuid(1), admissionSha256: SHA } })));
  assert.throws(() => parseF5BoundedTrainRequest(generatorRequest({ qualificationAdmissionSha256: undefined })));
  const material = q2AdmissionMaterial(); delete material.qualificationSha256;
  assert.throws(() => contracts.sealQ2GeneratorCameraAdmission(material));
});

test('O Q2 admission valid case accepts', () => {
  const admission = contracts.sealQ2GeneratorCameraAdmission(q2AdmissionMaterial());
  const dataset = contracts.buildQ2GeneratorSpatialDataset(admission);
  assert.equal(admission.schema, 'forensic-q2-generator-camera-admission/v1');
  assert.equal(admission.cameraCase, 'elevated-two-band');
  assert.equal(admission.fixtureId, 'f5-q2-elevated-correlated-albedo/v1');
  assert.equal(admission.sourceKind, 'controlled-synthetic');
  assert.ok(!('historicalComparison' in admission));
  assert.equal(dataset.scope, GENERATOR_SPATIAL_SCOPE);
  assert.equal(dataset.trainingAuthorized, false);
  assert.deepEqual(dataset.policy.trainFrameIds.length, 8);
  assert.deepEqual(dataset.policy.validationFrameIds.length, 1);
  assert.deepEqual(dataset.policy.heldOutFrameIds.length, 3);
});

test('P Q2 wrong split rejects', () => {
  const material = q2AdmissionMaterial();
  [material.policy.trainFrameIds[0], material.policy.heldOutFrameIds[0]] = [material.policy.heldOutFrameIds[0], material.policy.trainFrameIds[0]];
  assert.throws(() => contracts.sealQ2GeneratorCameraAdmission(material), /eight\/one\/three/);
});

test('Q Q2 historicalComparison rejects', () => {
  const material = q2AdmissionMaterial({
    historicalComparison: { originalF4ReceiptId: uuid(7), originalF5DatasetSha256: sha('historical-dataset'), role: 'historical-comparison-only' },
  });
  assert.throws(() => contracts.sealQ2GeneratorCameraAdmission(material), /historicalComparison|unknown fields|missing or unknown/);
});

test('R unknown camera authority rejects', () => {
  assert.throws(() => parseF5BoundedTrainRequest(trainRequest({ cameraAuthority: { type: 'IMPORTED_EXTERNAL' } })), /no implemented admission path/);
  assert.throws(() => parseF5BoundedTrainRequest(trainRequest({ cameraAuthority: { type: 'HISTORICAL_TRANSFER' } })), /no implemented admission path/);
  assert.throws(() => parseF5BoundedTrainRequest(trainRequest({ cameraAuthority: { type: 'UNKNOWN' } })), /unsupported camera authority/);
  assert.throws(() => contracts.sealGeneratorCameraAdmission(admissionMaterial({ authorityType: 'F4_SOLVED' })));
  assert.throws(() => parseSpatialInstrumentFindingV2(finding({ cameras: { status: 'conditional', authorityType: 'IMPORTED_EXTERNAL' } })));
});

test('S background policy mismatch rejects', () => {
  const render = v2Render();
  render.policy = { ...render.policy, background: [1, 1, 1] };
  assert.throws(() => parseSpatialRenderV2(render), /background differs from the frozen train raster contract/);
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ background: [0, 0] })));
  assert.throws(() => parseSpatialParameters('gaussian-train', v2Policy({ background: [0, 0, 1.1] })));
});

test('T v2 variable-N history schema accepts valid representation', () => {
  const history = parseSpatialHistoryV2(v2History());
  assert.equal(history.schema, 'forensic-spatial-history/v2');
  assert.equal(history.iterations.length, 2);
  assert.equal(history.iterations[0].gaussianCount, 16);
  assert.equal(history.iterations[1].gaussianCount, 24);
  assert.equal(history.initialization.method, 'train-ray-knn-v2');
  assert.equal(history.initialization.knnK, 4);
  assert.ok(history.initialization.baseline > 1e-8);
  assert.equal(history.densityHistory[0].reason, 'refine-v2');
  const state = parseGaussianStateV2(v2State());
  assert.equal(state.count, 24);
  assert.equal(state.rasterContract.shDegree, 0);
  const longPolicy = v2Policy({ iterations: 7000, checkpointEvery: 2000, initialGaussians: 16, maxGaussians: 131072 });
  const long = v2History({
    policy: longPolicy,
    iterations: Array.from({ length: 7000 }, (_, i) => ({ iteration: i + 1, frameId: FRAME, loss: 0.2, gaussianCount: 16 + (i % 8), elapsedSeconds: 0.01 })),
    checkpoints: [2000, 4000, 6000, 7000].map(step => blob(`checkpoint-${String(step).padStart(6, '0')}.json`)),
  });
  assert.equal(parseSpatialHistoryV2(long).iterations.length, 7000);
});

test('U malformed history rejects', () => {
  assert.throws(() => parseSpatialHistoryV2(v2History({ iterations: [v2History().iterations[0]] })), /omits iterations/);
  const dup = v2History(); dup.iterations[1] = { ...dup.iterations[0], iteration: 1 }; assert.throws(() => parseSpatialHistoryV2(dup), /order changed/);
  const skip = v2History(); skip.iterations[1] = { ...skip.iterations[1], iteration: 3 }; assert.throws(() => parseSpatialHistoryV2(skip), /order changed/);
  assert.throws(() => parseSpatialHistoryV2(v2History({ iterations: v2History().iterations.map(r => ({ ...r, loss: Number.NaN })) })));
  assert.throws(() => parseSpatialHistoryV2(v2History({ iterations: v2History().iterations.map(r => ({ ...r, gaussianCount: 15 })) })));
  assert.throws(() => parseSpatialHistoryV2(v2History({ growFrozenAt: 0 })));
  assert.throws(() => parseSpatialHistoryV2(v2History({ densityHistory: [] })));
  assert.throws(() => parseSpatialHistoryV2(v2History({ resources: { ...F5_BOUNDED_RESOURCE_ENVELOPE, timeoutSeconds: 3600 } })));
  assert.throws(() => parseSpatialHistoryV2(v2History({ initialization: { ...v2History().initialization, knnK: 8 } })));
});

test('V v1 historical bodies remain byte/semantic compatible', () => {
  const v1 = v1History();
  assert.deepEqual(parseSpatialHistory(v1), v1);
  assert.equal(parseSpatialHistoryArtifact(v1).schema, 'forensic-spatial-history/v1');
  assert.throws(() => parseSpatialHistory(v1History({
    initialization: { method: 'oracle-train-ray-first-hit-centers-only/v1', seed: 7, initialStateSha256: SHA, frameOrder: [FRAME], depthPolicy: {}, depthBoundsByFrame: {}, maskedPixelsExcluded: 0 },
  })), /unapproved initializer/);
  const d2 = contracts.sealGeneratorCameraAdmission(admissionMaterial());
  assert.deepEqual(contracts.buildGeneratorSpatialDataset(d2).frames.map(f => f.split), ['train', 'train', 'held-out', 'train', 'train', 'held-out', 'train', 'train', 'held-out', 'train', 'validation', 'held-out']);
  assert.throws(() => parseSpatialParameters('gaussian-train', { ...spatialDefaultParameters('gaussian-train'), initialGaussians: 32768 }));
  assert.throws(() => parseSpatialParameters('gaussian-train', { ...spatialDefaultParameters('gaussian-train'), maxGaussians: 131072 }));
  assert.throws(() => parseSpatialParameters('gaussian-train', { ...spatialDefaultParameters('gaussian-train'), densification: 'default-strategy-bounded-v2' }));
  assert.equal(parseGaussianState(v1State()).count, 16);
  assert.throws(() => parseGaussianState(v1State({ count: 131072 })));
});

test('frozen identities, envelope, output-name count and authenticity ineligibility', () => {
  assert.equal(F5_BOUNDED_3DGS_V2_RECIPE_ID, 'f5-bounded-3dgs/v2');
  assert.equal(GAUSSIAN_TRAIN_POLICY_V2, 'gaussian-train-policy/v2');
  assert.equal(GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT, 27);
  assert.deepEqual(parseF5BoundedResourceEnvelope({ ...F5_BOUNDED_RESOURCE_ENVELOPE }), { ...F5_BOUNDED_RESOURCE_ENVELOPE });
  assert.throws(() => parseF5BoundedResourceEnvelope({ ...F5_BOUNDED_RESOURCE_ENVELOPE, ramBytes: 32 * 1024 ** 3 }));
  assert.equal(parseSpatialInstrumentFindingV2(finding()).authenticity.status, 'ineligible');
  assert.throws(() => parseSpatialInstrumentFindingV2(finding({ authenticity: { status: 'REAL', reason: 'classified' } })));
  assert.throws(() => parseSpatialInstrumentFindingV2(finding({ authenticity: { status: 'FAKE', reason: 'classified' } })));
  assert.throws(() => parseSpatialInstrumentFindingV2(finding({ authenticity: { status: 'ineligible', reason: 'fixture', probability: 0.9 } })));
  assert.throws(() => parseSpatialInstrumentFindingV2(finding({ forensicClaimEligibility: { status: 'eligible' } })));
  const coverage = parseSpatialCoverageV2({
    schema: 'forensic-spatial-coverage/v2', sceneScale: 1.2, baseline: 0.05, focus: [0.4, -1.2, 3.0],
    pcaSingularValues: [1, 0.5, 0.1], trainHull: [[0, 0], [1, 0], [0, 1]], elevationDiversity: 12,
    perFrame: [{ frameId: FRAME, split: 'held-out', coverageClass: 'extra-arc', dHullOverB: 2, minAngleDegToTrain: 40 }],
    limitations: ['fixture'],
  });
  assert.equal(coverage.perFrame[0].coverageClass, 'extra-arc');
});

test('Python spatial_policy accepts v2 F4/generator exact sets and refuses mixed keys', () => {
  const v2F4 = { policy: v2Policy(), trainingSha256: SHA, datasetSha256: SHA };
  const v2Gen = { ...v2F4, qualificationAdmissionSha256: SHA };
  const v1 = { policy: v1Policy(), trainingSha256: SHA, datasetSha256: SHA };
  const script = `import json,sys
sys.path.insert(0,'forensics-server')
from spatial_policy import parameters,policy
from protocol import Refusal
payload=json.load(sys.stdin)
parameters('gaussian-train',payload['v1'])
parameters('gaussian-train',payload['v2F4'])
parameters('gaussian-train',payload['v2Gen'])
policy('gaussian-train',payload['v2F4']['policy'])
for bad in payload['bad']:
  try:
    parameters('gaussian-train',bad)
  except Refusal:
    pass
  else:
    raise AssertionError('mixed keys admitted')
print('v2-policy-sets-ok')`;
  const result = py(script, {
    v1, v2F4, v2Gen,
    bad: [
      { ...v2F4, qualificationAdmissionSha256: SHA, extra: 1 },
      { policy: v1Policy(), trainingSha256: SHA, datasetSha256: SHA, qualificationAdmissionSha256: SHA },
      { policy: { ...v2Policy(), optimizer: 'Adam' }, trainingSha256: SHA, datasetSha256: SHA },
      { policy: { ...v2Policy(), loss: 'l1' }, trainingSha256: SHA, datasetSha256: SHA },
      { policy: { ...v2Policy(), initialization: 'aabb' }, trainingSha256: SHA, datasetSha256: SHA },
      { policy: { ...v2Policy(), densification: 'disabled-v1' }, trainingSha256: SHA, datasetSha256: SHA },
      { policy: { ...v2Policy(), shDegree: 1 }, trainingSha256: SHA, datasetSha256: SHA },
      { policy: { ...v2Policy(), iterations: 8001 }, trainingSha256: SHA, datasetSha256: SHA },
    ],
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /v2-policy-sets-ok/);
});
