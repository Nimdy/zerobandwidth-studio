import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";

const exec = promisify(execFile);
test("tiny decoder source protocol, offline setup and bounded readers refuse invalid evidence without importing a model", async () => {
  const { stdout, stderr } = await exec("python3", ["-B", path.resolve("tests/qa/test_prism_tiny_preview.py"), path.resolve("lib/qa/prism_tiny_preview.py")], { timeout: 15000, maxBuffer: 1024 * 1024, env: { ...process.env, CUDA_VISIBLE_DEVICES: "" } });
  assert.match(stderr, /Ran 9 tests/);
  assert.match(stderr, /OK/);
  assert.doesNotMatch(stderr, /skipped|expected failure|unexpected success/i);
  assert.equal(stdout, "");
});
