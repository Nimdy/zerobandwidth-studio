import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
// The pinned geometry environment supplies NumPy; system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || "python3";

test("F4 qualification full-main HTTP rehearsal preserves receipts, UNKNOWN and sticky refusal", () => {
  // Separate from the small service unit suite: this rehearses sequential
  // admissions and invokes the real JS canonical owner over original fixtures.
  // All HTTP and FFmpeg preparation are intercepted inside disposable roots.
  const result = spawnSync(python, ["-B", "-m", "unittest", "discover", "-s", "forensics-server/tests", "-p", "geometry_http_qualification_test.py", "-v"], {
    encoding: "utf8", timeout: 120_000, maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" },
  });
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /\nOK\n/);
});
