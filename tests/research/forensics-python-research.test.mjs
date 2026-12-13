import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";

// The frozen F5 research modules of forensics-server/tests (research-modules.json), EXPERIMENTAL / UNQUALIFIED, each
// under the interpreter production runs its code with (#51), exactly as the supported composites run theirs
// (tests/forensics-python-service.test.mjs). These composites are recorded red. Under npm run test:research each
// share also writes one result per test and subtest (--results), which the runner compares with
// tests/research/EXPECTED_FAILURES.json, so a new inner failure cannot hide behind a composite that is already red.
const SCIENCE_PYTHON = process.env.FORENSICS_TEST_PYTHON || "python3";
const RUNNER = "forensics-server/tests/interpreter_share.py";

function share(python, name) {
  const results = process.env.ZB_RESEARCH_RESULTS_DIR;
  return spawnSync(python, ["-B", RUNNER, name, ...(results ? ["--results", path.join(results, `${name}.json`)] : [])], {
    encoding: "utf8", timeout: 120_000, maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" },
  });
}

test("F5 research Python regressions on the service interpreter (frozen lane)", () => {
  const result = share("python3", "research-service");
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /\nOK\n/);
});

test("F5 research Python regressions on the science interpreter (frozen lane)", () => {
  const result = share(SCIENCE_PYTHON, "research-science");
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /\nOK\n/);
});
