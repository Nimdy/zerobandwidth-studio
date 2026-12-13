import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
// The pinned geometry environment supplies NumPy for the comparator; system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || "python3";

test("SYN-1b selects the declared TEST-spiral window, keeps every SYN-1 guard and computes its preregistered arc measures", () => {
  // Intercepted HTTP over a disposable spiral archive: prepare, the governed run with the oracle moved out and every read
  // recorded, then evaluation with the arc distribution, adjacency support and decision categories against known geometry.
  const result = spawnSync(python, ["-B", "-m", "unittest", "discover", "-s", "forensics-server/tests", "-p", "syn1b_lego_http_test.py", "-v"], {
    encoding: "utf8", timeout: 180_000, maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" },
  });
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /\nOK\n/);
  assert.match(result.stderr, /Ran 6 tests/);
});
