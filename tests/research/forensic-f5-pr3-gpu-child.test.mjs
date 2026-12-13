import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
// NumPy-dependent Python runs on the science interpreter (FORENSICS_TEST_PYTHON, #51); system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || 'python3';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  F5_BOUNDED_3DGS_V2_POLICY, F5_BOUNDED_RESOURCE_ENVELOPE, GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT,
} from '@/lib/forensics/spatial-parameters';
import { parseSpatialHistoryV2, parseGaussianStateV2 } from '@/lib/forensics/spatial-types';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
function sha256(rel) {
  return createHash('sha256').update(readFileSync(path.join(ROOT, rel))).digest('hex');
}
function source(rel) {
  return readFileSync(path.join(ROOT, rel), 'utf8');
}

const SHA = 'a'.repeat(64);
const FRAME = '00000000-0000-4000-8000-00000000000a:0';
function blob(name) { return { basename: name, sha256: SHA, byteLength: 32, mediaType: 'application/json' }; }

test('PR3 Lane A sealed hashes remain byte-identical', () => {
  assert.equal(sha256('lib/forensics/execution-server.ts'), '5696d8b783194f118c58f060981b219c6ce7cd29e7b355cf564d8b6288e910bd');
  assert.equal(sha256('lib/forensics/analyzer-registry.ts'), '261fdb010986c672f7c242221d9b8e53211d71ccc6add69c34a418d01574760b');
  assert.equal(sha256('forensics-server/protocol.py'), '47a12053dfc23723db973d224083ec7a5ab48f4ed09ae772354c8659e968ea31');
});

test('PR3 CPU FROZEN_SOURCES io/dataset/math remain the PR2 identities; child pin is PR4', () => {
  assert.notEqual(sha256('forensics-server/spatial_child.py'), 'be9f7df40333ae286d232509fbfd7192ec541236ea578fa165eb5b97d190aca3');
  assert.equal(sha256('forensics-server/spatial_io.py'), '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2');
  assert.equal(sha256('forensics-server/spatial_dataset.py'), '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a');
  assert.equal(sha256('forensics-server/spatial_math.py'), '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c');
});

test('PR3 GPU child adds v2 beside unchanged v1 bodies', () => {
  const gpu = source('forensics-server/spatial_gpu_child.py');
  const helper = source('forensics-server/spatial_train_v2.py');
  assert.match(gpu, /def initialization_v2\(/);
  assert.match(gpu, /def train_v2\(/);
  assert.match(gpu, /def raster_v2\(/);
  assert.match(gpu, /def initialization\(/);
  assert.match(gpu, /def train\(/);
  assert.match(gpu, /def raster\(/);
  assert.match(gpu, /sh_degree=None/);
  assert.match(gpu, /near_plane=\.0001/);
  assert.match(gpu, /forensic-spatial-history\/v1/);
  assert.match(gpu, /train-camera-frustum-v1/);
  assert.match(gpu, /gaussian-train-policy\/v1':train\(/);
  assert.match(gpu, /gaussian-train-policy\/v2':train_v2\(/);
  assert.match(gpu, /sh_degree=0/);
  assert.match(gpu, /near_plane=\.01/);
  assert.match(gpu, /far_plane=1e10/);
  assert.doesNotMatch(gpu, /reference_reconstruction/);
  assert.doesNotMatch(helper, /reference_reconstruction/);
  assert.match(helper, /def knn_mean_dist\(/);
  assert.match(helper, /def default_strategy_bounded_v2_step_post_backward\(/);
  assert.match(helper, /DEFAULT_STRATEGY_V2_KWARGS = \{[^}]*'refine_start_iter': 500/s);
  assert.doesNotMatch(helper, /DEFAULT_STRATEGY_V2_KWARGS = \{[^}]*refine_stop_iter/s);
  assert.match(helper, /GROW_STOP_STEP = 4000/);
});

test('PR3 frozen recipe and 27 GPU train names stay closed', () => {
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.iterations, 7000);
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.initialGaussians, 32768);
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.maxGaussians, 131072);
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.checkpointEvery, 2000);
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.shDegree, 0);
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.densification, 'default-strategy-bounded-v2');
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.initialization, 'train-ray-knn-v2');
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.loss, 'masked-l1-ssim-v2');
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.optimizer, 'adam-per-family-v2');
  assert.equal(GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT, 27);
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.deviceMemoryBudgetBytes, 8589934592);
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.ramBytes, 17179869184);
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.timeoutSeconds, 1800);
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.maxFileBytes, 32 * 1024 ** 2);
  const gpu = source('forensics-server/spatial_gpu_child.py');
  assert.doesNotMatch(gpu, /instrument-finding\.json/);
  assert.doesNotMatch(gpu, /coverage\.json/);
});

test('PR3 history_v2 parser still accepts a 7000-row variable-N artifact', () => {
  const policy = { ...F5_BOUNDED_3DGS_V2_POLICY, seed: 7, background: [0, 0, 0] };
  const iterations = Array.from({ length: 7000 }, (_, i) => ({
    iteration: i + 1, frameId: FRAME, loss: 0.4, gaussianCount: 16 + (i % 100), elapsedSeconds: 0.01 * (i + 1),
  }));
  const history = parseSpatialHistoryV2({
    schema: 'forensic-spatial-history/v2', datasetSha256: SHA, trainingSha256: SHA, policy,
    reference: { name: 'gsplat', version: '1.6.0', implementationSha256: SHA },
    initialization: {
      method: 'train-ray-knn-v2', seed: 7, initialStateSha256: SHA, frameOrder: [FRAME],
      depthPolicy: {}, depthBoundsByFrame: {}, maskedPixelsExcluded: 0, knnK: 4,
      sceneScale: 5, focus: [0, 0, 0], baseline: 1e-4,
    },
    optimizer: { name: 'adam-per-family-v2' }, loss: { name: 'masked-l1-ssim-v2' },
    iterations,
    densityHistory: [
      { iteration: 600, count: 32, cloned: 4, split: 2, pruned: 1, growFrozen: false, reason: 'refine-v2' },
      { iteration: 4000, count: 40, cloned: 0, split: 0, pruned: 0, growFrozen: true, reason: 'grow-frozen-v2' },
    ],
    checkpoints: [2000, 4000, 6000, 7000].map(step => blob(`checkpoint-${String(step).padStart(6, '0')}.json`)),
    finalStateSha256: SHA, determinism: { seed: 7 }, resources: { ...F5_BOUNDED_RESOURCE_ENVELOPE },
    growFrozenAt: 4000, pruneFrozenAt: null, limitations: ['fixture'],
  });
  assert.equal(history.iterations.length, 7000);
  assert.equal(history.initialization.method, 'train-ray-knn-v2');
  assert.equal(history.growFrozenAt, 4000);
  assert.equal(history.pruneFrozenAt, null);
  const state = parseGaussianStateV2({
    schema: 'forensic-gaussian-state/v2', datasetSha256: SHA, trainingSha256: SHA, iteration: 7000,
    coordinateSystem: { handedness: 'right', cameraAxes: 'x-right-y-down-z-forward', poseConvention: 'world-to-camera', scale: 'relative' },
    count: 40, shDegree: 0, covariance: 'R diag(scales^2) R^T', quaternionOrder: 'wxyz', colorDomain: 'display-rgb-unit-range',
    tensors: blob('gaussians-007000.npz'), preview: blob('preview-007000.json'), localizationCellSize: 0.2,
    arrays: [
      { key: 'positions', dtype: 'float32', shape: [40, 3] }, { key: 'scales', dtype: 'float32', shape: [40, 3] },
      { key: 'rotations', dtype: 'float32', shape: [40, 4] }, { key: 'opacities', dtype: 'float32', shape: [40] },
      { key: 'colors', dtype: 'float32', shape: [40, 3] },
    ],
    rasterContract: { near: 0.01, far: 1e10, shDegree: 0, background: [0, 0, 0], policyVersion: 'gaussian-train-policy/v2' },
    limitations: ['fixture'],
  });
  assert.equal(state.count, 40);
  assert.equal(state.rasterContract.shDegree, 0);
});

test('PR3 focused Python unit tests pass', () => {
  const result = spawnSync(python, ['-B', '-m', 'unittest', 'discover', '-s', 'forensics-server/tests', '-p', 'test_spatial_gpu_v2.py', '-v'], {
    cwd: ROOT, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
