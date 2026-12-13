import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { F5_BOUNDED_RESOURCE_ENVELOPE } from '@/lib/forensics/spatial-parameters';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const V2_CHILD = 'b359b24ac85f41b5d762e127f4a8c6ee0caeb28ddc639030035db4241b7bae7f';
const V2_HELPER = 'a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583';
const V3_CHILD = 'a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13';
const V3_HELPER = 'e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581';
const LANE_A = {
  'lib/forensics/execution-server.ts': '5696d8b783194f118c58f060981b219c6ce7cd29e7b355cf564d8b6288e910bd',
  'lib/forensics/analyzer-registry.ts': '261fdb010986c672f7c242221d9b8e53211d71ccc6add69c34a418d01574760b',
  'forensics-server/protocol.py': '47a12053dfc23723db973d224083ec7a5ab48f4ed09ae772354c8659e968ea31',
};
const FROZEN_CPU = {
  'forensics-server/spatial_child.py': 'aa78eda8517be43e390308eb82cef7a679617d96f29aa134794d383f3b28fd80',
  'forensics-server/spatial_io.py': '0f03b2e2c5b2e1dcfc0c9f015d52b685a878c1af8d4a90e8b11e28fcc7d222e2',
  'forensics-server/spatial_dataset.py': '9347674f51de060ae4763d93df164f5c2b7b7c9836ba4424eaf85f8260f3a87a',
  'forensics-server/spatial_math.py': '8dbc723d24eda9bf3487fb3c0497099d30f0f98544b7cc094e37de08c6b2944c',
};

function sha256(rel) {
  return createHash('sha256').update(readFileSync(path.join(ROOT, rel))).digest('hex');
}

test('PR5 CUDA sandbox keeps Lane A, CPU freeze, v2 science, and envelope', () => {
  for (const [rel, digest] of Object.entries(LANE_A)) assert.equal(sha256(rel), digest, rel);
  for (const [rel, digest] of Object.entries(FROZEN_CPU)) assert.equal(sha256(rel), digest, rel);
  assert.equal(sha256('forensics-server/spatial_gpu_child.py'), V3_CHILD);
  assert.equal(sha256('forensics-server/spatial_train_v2.py'), V2_HELPER);
  assert.equal(sha256('forensics-server/spatial_train_v3.py'), V3_HELPER);
  const probeSrc = readFileSync(path.join(ROOT, 'forensics-server/spatial_gpu_probe.py'), 'utf8');
  const runtimeSrc = readFileSync(path.join(ROOT, 'forensics-server/spatial_gpu_runtime.py'), 'utf8');
  assert.match(probeSrc, new RegExp(`V2_GPU_CHILD_SHA256='${V2_CHILD}'`));
  assert.match(runtimeSrc, new RegExp(`V2_GPU_CHILD_SHA256='${V2_CHILD}'`));
  assert.match(probeSrc, new RegExp(`V3_GPU_CHILD_SHA256='${V3_CHILD}'`));
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.deviceMemoryBudgetBytes, 8589934592);
  assert.equal(F5_BOUNDED_RESOURCE_ENVELOPE.maxFileBytes, 32 * 1024 * 1024);
  const sandboxSrc = readFileSync(path.join(ROOT, 'forensics-server/sandbox.py'), 'utf8');
  assert.match(sandboxSrc, /def restrict_gpu_syscalls\(/);
  assert.match(sandboxSrc, /SOCK_SEQPACKET_CLOEXEC = 524293/);
  assert.match(runtimeSrc, /def apply_gpu_self_proc\(/);
  assert.match(runtimeSrc, /sandbox\.restrict_gpu_syscalls\(lib\)/);
  assert.doesNotMatch(runtimeSrc, /sandbox\.restrict_syscalls\(lib\)/);
});

test('PR5 CUDA sandbox kernel A-E', () => {
  const result = spawnSync(
    'python3',
    ['-B', '-m', 'unittest', 'discover', '-s', 'forensics-server/tests', '-p', 'test_spatial_gpu_cuda_sandbox.py', '-v'],
    { cwd: ROOT, encoding: 'utf8', timeout: 60000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
