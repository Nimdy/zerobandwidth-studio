/** Real standard-library hasher/copy guards; scratch files only, no Comfy/model loads. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";

test("attention pack hashing and copying reject mixed, changed, special and unbounded files", () => {
  const run = spawnSync("python3", ["tests/python/prism_attention_hash_cases.py", path.resolve("comfy-nodes/cockpit-attention-v1")], {
    encoding: "utf8", timeout: 30_000, maxBuffer: 1_048_576,
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stderr, /Ran 5 tests/);
  assert.match(run.stderr, /\nOK\s*$/);
  assert.doesNotMatch(run.stderr, /skipped=/);
});
