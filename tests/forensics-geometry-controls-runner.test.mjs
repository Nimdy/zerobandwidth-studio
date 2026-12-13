import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
// The pinned geometry environment supplies NumPy; system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || "python3";

test("F4 calibrated controls rehearse exact repeats, photo ordering, fixed bounds and sticky HTTP failures", () => {
  const result = spawnSync(python, ["-B", "-m", "unittest", "discover", "-s", "forensics-server/tests", "-p", "geometry_controls_http_test.py", "-v"], {
    encoding: "utf8", timeout: 120_000, maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" },
  });
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /\nOK\n/);
});
