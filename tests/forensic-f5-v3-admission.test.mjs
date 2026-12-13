import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  F5_BOUNDED_3DGS_V3_RECIPE_ID, F5_BOUNDED_3DGS_V3_POLICY, F5_BOUNDED_RESOURCE_ENVELOPE,
  GAUSSIAN_TRAIN_POLICY_V2, GAUSSIAN_TRAIN_POLICY_V3, parseSpatialParameters,
} from '@/lib/forensics/spatial-parameters';
import {
  SPATIAL_COORDINATES,
  parseSpatialHistoryV3, parseSpatialHistoryArtifact, parseGaussianStateV2, parseGaussianRasterContract,
} from '@/lib/forensics/spatial-types';

const SHA = 'a'.repeat(64);
const FRAME = '00000000-0000-4000-8000-00000000000a:0';
function blob(name) { return { basename: name, sha256: SHA, byteLength: 32, mediaType: 'application/json' }; }
function v3Policy(over = {}) {
  return {
    version: GAUSSIAN_TRAIN_POLICY_V3, seed: 7, iterations: 2, initialGaussians: 16, maxGaussians: 32, checkpointEvery: 2,
    shDegree: 0, densification: 'default-strategy-prospective-budget-v3', initialization: 'train-ray-knn-v2',
    loss: 'masked-l1-ssim-v2', optimizer: 'adam-per-family-v2', background: [0, 0, 0], ...over,
  };
}
function density(over = {}) {
  return {
    iteration: 1, count: 24, cloned: 4, split: 4, pruned: 0, growFrozen: false, reason: 'refine-v3',
    plannedDupli: 4, plannedSplit: 4, admittedDupli: 4, admittedSplit: 4, remainingBefore: 16, budgeted: false, runawayPlanned: false, ...over,
  };
}
function v3History(over = {}) {
  const policy = over.policy ?? v3Policy();
  const rows = Array.from({ length: policy.iterations }, (_, i) => ({
    iteration: i + 1, frameId: FRAME, loss: 0.4, gaussianCount: 24, elapsedSeconds: 0.1 * (i + 1),
  }));
  const checkpointCount = Math.ceil(policy.iterations / policy.checkpointEvery);
  return {
    schema: 'forensic-spatial-history/v3', datasetSha256: SHA, trainingSha256: SHA, policy,
    reference: { name: 'gsplat', version: '1.6.0', implementationSha256: SHA },
    initialization: {
      method: 'train-ray-knn-v2', seed: 7, initialStateSha256: SHA, frameOrder: [FRAME], depthPolicy: {}, depthBoundsByFrame: {},
      maskedPixelsExcluded: 0, knnK: 4, sceneScale: 1.5, focus: [0.1, -0.2, 0.3], baseline: 1e-4,
    },
    optimizer: { name: 'adam-per-family-v2' }, loss: { name: 'masked-l1-ssim-v2' },
    iterations: rows,
    densityHistory: [density()],
    checkpoints: Array.from({ length: checkpointCount }, (_, i) => blob(`checkpoint-${String((i + 1) * policy.checkpointEvery).padStart(6, '0')}.json`)),
    finalStateSha256: SHA, determinism: { seed: 7 }, resources: { ...F5_BOUNDED_RESOURCE_ENVELOPE },
    growFrozenAt: null, pruneFrozenAt: null, limitations: ['fixture'], ...over,
  };
}

test('v3 recipe identity is locked', () => {
  assert.equal(F5_BOUNDED_3DGS_V3_RECIPE_ID, 'f5-bounded-3dgs/v3');
  assert.equal(F5_BOUNDED_3DGS_V3_POLICY.version, GAUSSIAN_TRAIN_POLICY_V3);
  assert.equal(F5_BOUNDED_3DGS_V3_POLICY.iterations, 7000);
  assert.equal(F5_BOUNDED_3DGS_V3_POLICY.initialGaussians, 32768);
  assert.equal(F5_BOUNDED_3DGS_V3_POLICY.maxGaussians, 131072);
  assert.equal(F5_BOUNDED_3DGS_V3_POLICY.checkpointEvery, 2000);
  assert.equal(F5_BOUNDED_3DGS_V3_POLICY.shDegree, 0);
  assert.equal(F5_BOUNDED_3DGS_V3_POLICY.densification, 'default-strategy-prospective-budget-v3');
  assert.equal(F5_BOUNDED_3DGS_V3_POLICY.initialization, 'train-ray-knn-v2');
  assert.equal(F5_BOUNDED_3DGS_V3_POLICY.loss, 'masked-l1-ssim-v2');
  assert.equal(F5_BOUNDED_3DGS_V3_POLICY.optimizer, 'adam-per-family-v2');
});

test('parseSpatialParameters accepts locked v3 train policy', () => {
  const policy = {
    ...F5_BOUNDED_3DGS_V3_POLICY,
    seed: 7,
    background: [18 / 255, 18 / 255, 18 / 255],
  };
  assert.deepEqual(parseSpatialParameters('gaussian-train', policy), policy);
  assert.throws(() => parseSpatialParameters('gaussian-train', { ...policy, densification: 'default-strategy-bounded-v2' }));
  assert.throws(() => parseSpatialParameters('gaussian-train', { ...policy, version: GAUSSIAN_TRAIN_POLICY_V2 }));
  assert.throws(() => parseSpatialParameters('gaussian-train', { ...v3Policy(), maxGaussians: 131073 }));
});

test('parseSpatialHistoryV3 accepts budgeted and runaway density rows', () => {
  const parsed = parseSpatialHistoryV3(v3History());
  assert.equal(parsed.schema, 'forensic-spatial-history/v3');
  assert.equal(parsed.policy.version, GAUSSIAN_TRAIN_POLICY_V3);
  assert.equal(parsed.densityHistory[0].reason, 'refine-v3');
  const budgeted = parseSpatialHistoryV3(v3History({
    densityHistory: [density({ reason: 'refine-budgeted-v3', budgeted: true, plannedDupli: 100, admittedDupli: 8, remainingBefore: 8 })],
  }));
  assert.equal(budgeted.densityHistory[0].budgeted, true);
  const runaway = parseSpatialHistoryV3(v3History({
    densityHistory: [density({
      reason: 'refine-budgeted-v3', budgeted: true, runawayPlanned: true, runawayCode: 'gaussian-runaway-planned-budgeted',
      plannedDupli: 40000, plannedSplit: 1000, admittedDupli: 16, remainingBefore: 16,
    })],
  }));
  assert.equal(runaway.densityHistory[0].runawayCode, 'gaussian-runaway-planned-budgeted');
  assert.equal(parseSpatialHistoryArtifact(v3History()).schema, 'forensic-spatial-history/v3');
  assert.throws(() => parseSpatialHistoryV3(v3History({
    densityHistory: [density({ runawayPlanned: true })],
  })));
  assert.throws(() => parseSpatialHistoryV3(v3History({
    densityHistory: [density({ runawayCode: 'gaussian-runaway-planned-budgeted' })],
  })));
});

test('v3 raster contract and variable-N state parse', () => {
  const raster = parseGaussianRasterContract({
    near: 0.01, far: 1e10, shDegree: 0, background: [0, 0, 0], policyVersion: GAUSSIAN_TRAIN_POLICY_V3,
  });
  assert.equal(raster.policyVersion, GAUSSIAN_TRAIN_POLICY_V3);
  const state = parseGaussianStateV2({
    schema: 'forensic-gaussian-state/v2', datasetSha256: SHA, trainingSha256: SHA, iteration: 2,
    coordinateSystem: structuredClone(SPATIAL_COORDINATES),
    count: 24, shDegree: 0, covariance: 'R diag(scales^2) R^T', quaternionOrder: 'wxyz', colorDomain: 'display-rgb-unit-range',
    tensors: blob('gaussians.npz'), preview: blob('preview.json'), localizationCellSize: 0.1,
    arrays: [
      { key: 'positions', dtype: 'float32', shape: [24, 3] }, { key: 'scales', dtype: 'float32', shape: [24, 3] },
      { key: 'rotations', dtype: 'float32', shape: [24, 4] }, { key: 'opacities', dtype: 'float32', shape: [24] },
      { key: 'colors', dtype: 'float32', shape: [24, 3] },
    ],
    rasterContract: raster, limitations: ['fixture'],
  });
  assert.equal(state.rasterContract.policyVersion, GAUSSIAN_TRAIN_POLICY_V3);
});
