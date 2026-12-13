import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

test("artifact acquisition, fresh database initialization and Voice isolation preserve existing state", () => {
  const result = spawnSync("python3", ["tests/python/installation_artifact_cases.py"], {
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /Ran 15 tests/);
  assert.match(result.stderr, /\nOK\s*$/);
});
