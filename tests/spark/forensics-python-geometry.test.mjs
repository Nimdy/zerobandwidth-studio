import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// SPARK QUALIFICATION LANE (tests/spark/manifest.json, npm run test:spark). The forensics-server/tests modules that
// import pycolmap itself (geometry-interpreter.json) run under the pinned geometry interpreter (FORENSICS_TEST_PYTHON:
// the frozen F4 environment, pycolmap 3.13.0 from conda-forge linux-aarch64), as production runs that code. They left
// the science share of tests/forensics-python-service.test.mjs on 2026-12-12, so the portable npm test runs on a
// machine without that interpreter; that test still holds the five shares to every module exactly once.
const SCIENCE_PYTHON = process.env.FORENSICS_TEST_PYTHON || "python3";
const RUNNER = "forensics-server/tests/interpreter_share.py";

test("forensic geometry regressions that need pycolmap, on the pinned geometry interpreter", () => {
  const result = spawnSync(SCIENCE_PYTHON, ["-B", RUNNER, "geometry"], {
    encoding: "utf8", timeout: 300_000, maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" },
  });
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  // A bare OK: unittest prints "OK (skipped=N)" when anything was skipped.
  assert.match(result.stderr, /\nOK\n/);
});
