import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('spatial qualification whole-main rehearsal covers sequential stages, plan fences, failures and GET-only recovery', () => {
  const result = spawnSync('python3', ['tests/forensics-spatial-qualifier-rehearsal.py'], { encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 ** 2 });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Ran 9 tests/);
});
