import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
// The pinned geometry environment supplies NumPy for the comparator; system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || "python3";

test("SYN-1 reconstruction never reads generator cameras; F4 refuses pose material; oracle scoring joins through image bytes", () => {
  // Intercepted HTTP over a disposable archive: prepare, the governed run with the
  // oracle moved out and every read recorded, then evaluation against a known Sim(3).
  const result = spawnSync(python, ["-B", "-m", "unittest", "discover", "-s", "forensics-server/tests", "-p", "syn1_lego_http_test.py", "-v"], {
    encoding: "utf8", timeout: 120_000, maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" },
  });
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /\nOK\n/);
  assert.match(result.stderr, /Ran 8 tests/);
});
