import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

// No installed ML runtime is needed. The Python fixture imports the actual
// bootstrap and observes refusal before the first update, with stdlib doubles.
test('strict continuation guard restores exactly once and refuses unsafe first updates', async () => {
  const script = path.resolve('scripts/trainer/trainer_continuation.py');
  const fixture = path.resolve('tests/fixtures/trainer/continuation_guard_probe.py');
  const { stdout } = await promisify(execFile)('python3', ['-I', '-B', fixture, script], {
    timeout: 15_000, maxBuffer: 128 * 1024, env: { ...process.env, CUDA_VISIBLE_DEVICES: '' },
  });
  const result = JSON.parse(stdout.trim());
  assert.deepEqual(result, {
    cases: 21, failures: 0, errors: 0, skipped: 0,
    scriptSha256: createHash('sha256').update(await readFile(script)).digest('hex'),
    mlRuntimeImported: false,
  });
});
