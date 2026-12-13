import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  F5_BOUNDED_3DGS_V2_POLICY, F5_BOUNDED_RESOURCE_ENVELOPE, GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT,
  F5_BOUNDED_ANALYZER_REVISION, F5_BOUNDED_3DGS_V2_RECIPE_ID,
} from '@/lib/forensics/spatial-parameters';
import { forensicAnalyzerResources } from '@/lib/forensics/analyzer-registry';
import { FORENSIC_GPU_PROFILE } from '@/lib/forensics/gpu-profile';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
function sha256(rel) {
  return createHash('sha256').update(readFileSync(path.join(ROOT, rel))).digest('hex');
}
function source(rel) {
  return readFileSync(path.join(ROOT, rel), 'utf8');
}

const V2_CHILD = 'b359b24ac85f41b5d762e127f4a8c6ee0caeb28ddc639030035db4241b7bae7f';
const V2_HELPER = 'a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583';
const V3_CHILD = 'a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13';
const V3_HELPER = 'e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581';
const HISTORICAL_V1 = 'd5ac04234f8ed11d5d944d71b9fe0cec5d984a523fbaaaf400172aaf812a83e5';
const GSPLAT_COMMIT = '512d366b67073d77ca099ede742683c165dfc23b';
const CHILD_PIN = 'aa78eda8517be43e390308eb82cef7a679617d96f29aa134794d383f3b28fd80';

test('PR5 A probe binds the v2 GPU child hash and refuses historical v1', () => {
  assert.equal(sha256('forensics-server/spatial_gpu_child.py'), V3_CHILD);
  assert.equal(sha256('forensics-server/spatial_train_v3.py'), V3_HELPER);
  assert.notEqual(V2_CHILD, HISTORICAL_V1);
  assert.notEqual(V3_CHILD, V2_CHILD);
  const probe = source('forensics-server/spatial_gpu_probe.py');
  const runtime = source('forensics-server/spatial_gpu_runtime.py');
  assert.match(probe, new RegExp(`V2_GPU_CHILD_SHA256='${V2_CHILD}'`));
  assert.match(runtime, new RegExp(`V2_GPU_CHILD_SHA256='${V2_CHILD}'`));
  assert.match(probe, new RegExp(`V3_GPU_CHILD_SHA256='${V3_CHILD}'`));
  assert.match(runtime, new RegExp(`V3_GPU_CHILD_SHA256='${V3_CHILD}'`));
  assert.match(probe, new RegExp(`HISTORICAL_V1_GPU_CHILD_SHA256='${HISTORICAL_V1}'`));
  assert.match(runtime, /Probe bound the historical v1 GPU child/);
  assert.match(probe, /Probe is not bound to the frozen v2 GPU child/);
  assert.match(probe, /Probe is not bound to the frozen v3 GPU child/);
});

test('PR5 B spatial_train_v2 helper hash is bound', () => {
  assert.equal(sha256('forensics-server/spatial_train_v2.py'), V2_HELPER);
  assert.match(source('forensics-server/spatial_gpu_probe.py'), new RegExp(`V2_TRAIN_HELPER_SHA256='${V2_HELPER}'`));
  assert.match(source('forensics-server/spatial_gpu_runtime.py'), new RegExp(`V2_TRAIN_HELPER_SHA256='${V2_HELPER}'`));
});

test('PR5 C gsplat pin is bound', () => {
  const probe = source('forensics-server/spatial_gpu_probe.py');
  const runtime = source('forensics-server/spatial_gpu_runtime.py');
  assert.match(probe, /GSPLAT_PIN_VERSION='1\.6\.0'/);
  assert.match(runtime, /GSPLAT_PIN_VERSION='1\.6\.0'/);
  assert.match(probe, new RegExp(`GSPLAT_PIN_COMMIT='${GSPLAT_COMMIT}'`));
  assert.match(runtime, new RegExp(`GSPLAT_PIN_COMMIT='${GSPLAT_COMMIT}'`));
  assert.match(source('forensics-server/spatial_gpu_child.py'), new RegExp(`REFERENCE_COMMIT='${GSPLAT_COMMIT}'`));
});

test('PR5 D frozen profile remains exact', () => {
  const probeLimits = forensicAnalyzerResources('spatial-runtime-probe');
  assert.equal(probeLimits.ramBytes, 17179869184);
  assert.equal(probeLimits.timeoutSeconds, 120);
  assert.equal(probeLimits.gpuProfile.id, FORENSIC_GPU_PROFILE.id);
  assert.equal(probeLimits.gpuProfile.deviceMemoryBudgetBytes, FORENSIC_GPU_PROFILE.deviceMemoryBudgetBytes);
  const train = forensicAnalyzerResources('gaussian-train');
  assert.equal(train.timeoutSeconds, 1800);
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.deviceMemoryBudgetBytes, 8589934592);
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.ramBytes, 17179869184);
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.timeoutSeconds, 1800);
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.maxFileBytes, 32 * 1024 ** 2);
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.cpuEvaluateTimeoutSeconds, 120);
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.iterations, 7000);
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.initialGaussians, 32768);
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.maxGaussians, 131072);
  assert.equal(F5_BOUNDED_3DGS_V2_POLICY.shDegree, 0);
  assert.equal(F5_BOUNDED_ANALYZER_REVISION, '1');
  assert.equal(F5_BOUNDED_3DGS_V2_RECIPE_ID, 'f5-bounded-3dgs/v2');
  assert.match(source('forensics-server/protocol.py'), /'timeoutSeconds':1800 if analyzer=='gaussian-train' else 300 if analyzer=='spatial-render' else 120/);
});

test('PR5 E GPU train output count stays 27', () => {
  assert.equal(GAUSSIAN_TRAIN_OUTPUT_NAME_COUNT, 27);
  const gpu = source('forensics-server/spatial_gpu_child.py');
  assert.doesNotMatch(gpu, /coverage\.json/);
  assert.doesNotMatch(gpu, /instrument-finding\.json/);
  assert.match(source('forensics-server/spatial_train_v2.py'), /v2 GPU train output-name count must remain 27/);
});

test('PR5 F v1 GPU function bodies remain HEAD identities', () => {
  const script = `
import ast, hashlib, pathlib, subprocess
root = pathlib.Path('forensics-server/spatial_gpu_child.py')
work = root.read_text(); head = subprocess.check_output(['git','show','HEAD:forensics-server/spatial_gpu_child.py']).decode()
names = ['initialization','raster','snapshot','train','render']
def bodies(src):
    tree = ast.parse(src); out = {}
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name in names:
            out[node.name] = hashlib.sha256(ast.get_source_segment(src, node).encode()).hexdigest()
    return out
w, h = bodies(work), bodies(head)
print({name: (w[name], w[name]==h[name]) for name in names})
assert all(w[n]==h[n] for n in names)
`;
  const result = spawnSync('python3', ['-c', script], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
});

test('PR5 G DefaultStrategy wrapper omits refine_stop_iter and never nulls strategy', () => {
  const helper = source('forensics-server/spatial_train_v2.py');
  assert.match(helper, /DEFAULT_STRATEGY_V2_KWARGS = \{[^}]*'refine_start_iter': 500/s);
  assert.doesNotMatch(helper, /DEFAULT_STRATEGY_V2_KWARGS = \{[^}]*refine_stop_iter/s);
  assert.match(helper, /GROW_STOP_STEP = 4000/);
  const wrapper = helper.slice(helper.indexOf('def default_strategy_bounded_v2_step_post_backward('), helper.indexOf('def density_rows_for_step('));
  assert.doesNotMatch(wrapper, /strategy = None/);
  assert.doesNotMatch(wrapper, /strategy=None/);
  assert.doesNotMatch(wrapper, /\.step_post_backward\(/);
  assert.match(wrapper, /strategy\._update_state\(/);
  assert.match(wrapper, /if grow_live:/);
  assert.match(wrapper, /_prune_gs\(/);
  assert.match(source('forensics-server/spatial_gpu_probe.py'), /EXPECTED_STRATEGY_KWARGS/);
  assert.match(source('forensics-server/spatial_gpu_probe.py'), /refine_stop_iter stock default is not 15000/);
});

test('PR5 H I no Q-gate execution and no qualification fixture creation', () => {
  for (const rel of [
    'forensics-server/spatial_gpu_probe.py',
    'forensics-server/spatial_gpu_runtime.py',
    'forensics-server/spatial_gpu_child.py',
    'forensics-server/spatial_train_v2.py',
  ]) {
    const text = source(rel);
    assert.doesNotMatch(text, /\bQ-SANITY\b/);
    assert.doesNotMatch(text, /\bQ[1-6]\b/);
    assert.doesNotMatch(text, /f5-q2-elevated-correlated-albedo/);
  }
  assert.equal(existsSync(path.join(ROOT, 'tests/fixtures/f5-q2-elevated-correlated-albedo')), false);
  assert.match(source('forensics-server/spatial_gpu_probe.py'), /v3 runtime identity probe is not F5 scientific qualification/);
  assert.match(source('forensics-server/spatial_gpu_probe.py'), /exercise_v3\(/);
  assert.match(source('forensics-server/provision_spatial.py'), /spatial_train_v3\.py/);
});

test('PR5 J Lane A sealed hashes remain byte-identical', () => {
  assert.equal(sha256('lib/forensics/execution-server.ts'), '5696d8b783194f118c58f060981b219c6ce7cd29e7b355cf564d8b6288e910bd');
  assert.equal(sha256('lib/forensics/analyzer-registry.ts'), '261fdb010986c672f7c242221d9b8e53211d71ccc6add69c34a418d01574760b');
  assert.equal(sha256('forensics-server/protocol.py'), '47a12053dfc23723db973d224083ec7a5ab48f4ed09ae772354c8659e968ea31');
});

test('PR5 K CPU FROZEN_SOURCES remain the PR4 identities', () => {
  assert.equal(sha256('forensics-server/spatial_child.py'), CHILD_PIN);
  assert.equal(sha256('forensics-server/spatial_io.py'), '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2');
  assert.equal(sha256('forensics-server/spatial_dataset.py'), '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a');
  assert.equal(sha256('forensics-server/spatial_math.py'), '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c');
});

test('PR5 L adopted probe proof must carry implementation and environment hashes', () => {
  const runtime = source('forensics-server/spatial_gpu_runtime.py');
  assert.match(runtime, /v2Implementation/);
  assert.match(runtime, /gsplatIdentity/);
  assert.match(runtime, /v2Probe/);
  const probe = source('forensics-server/spatial_gpu_probe.py');
  assert.match(probe, /'analyzerVersion':'1'/);
  assert.match(probe, /'gpuProfileId':'spatial-cuda\/v1'/);
  assert.match(probe, /require_optimizer_alignment\(splats,optimizers,count\)/);
  assert.doesNotMatch(probe, /require_optimizer_alignment\(splats,optimizers,16\)/);
  const server = source('forensics-server/server.py');
  assert.match(server, /max_file_bytes=32\*1024\*\*2\)/);
  assert.doesNotMatch(server, /else 4\*1024\*\*2/);
  assert.match(source('forensics-server/server.py'), /'implementationSha256':manifest\['analyzer'\]\['implementationSha256'\]/);
  assert.match(source('forensics-server/server.py'), /'environmentSha256':manifest\['analyzer'\]\['environmentSha256'\]/);
  assert.match(source('lib/forensics/execution-server.ts'), /action: "qualify"/);
});
