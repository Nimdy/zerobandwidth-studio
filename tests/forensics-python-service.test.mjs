import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// Each forensics-server/tests module runs under the interpreter production runs its code with (#51): the service on
// system python3, standard library only; geometry and spatial-CPU science in the frozen geometry environment, which
// FORENSICS_TEST_PYTHON selects (scripts/forensics-test-env.py provisions a test copy on the Spark).
// The service and science shares are the supported product's portable part: the science share needs NumPy and Pillow
// only. The science modules that import pycolmap (geometry-interpreter.json) are the geometry share, which runs in the
// mandatory Spark qualification lane (tests/spark/forensics-python-geometry.test.mjs, npm run test:spark), because
// pycolmap 3.13.0 is pinned for linux-aarch64 only. The frozen F5 research modules (research-modules.json) run as the
// research-service and research-science shares in tests/research/ (npm run test:research), on the same interpreters,
// compared with tests/research/EXPECTED_FAILURES.json. The service modules that run the installed Forensics tool capsule
// (capsule-modules.json) are the capsule share, in the Spark lane (tests/spark/forensics-python-capsule.test.mjs), because
// the public CI has no Forensics runtime (2026-12-13). Together the six shares run every module once.
const SCIENCE_PYTHON = process.env.FORENSICS_TEST_PYTHON || "python3";
const RUNNER = "forensics-server/tests/interpreter_share.py";

function share(python, name) {
  return spawnSync(python, ["-B", RUNNER, name], {
    encoding: "utf8", timeout: 120_000, maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" },
  });
}

test("forensic Python protocol, service lifecycle and science projection regressions on the service interpreter", () => {
  const result = share("python3", "service");
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /\nOK\n/);
});

test("forensic geometry and spatial CPU science regressions on the science interpreter", () => {
  const result = share(SCIENCE_PYTHON, "science");
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stderr, /\nOK\n/);
});

test("the interpreter shares, the capsule share included, run every forensics-server/tests module exactly once", () => {
  const listed = spawnSync("python3", ["-B", RUNNER, "--list"], { encoding: "utf8" });
  assert.equal(listed.status, 0, listed.stderr);
  const shares = JSON.parse(listed.stdout);
  const { all, service, capsule, science, geometry } = shares;
  const research = [...shares["research-service"], ...shares["research-science"]];
  assert.ok(all.length > 0 && service.length > 0 && capsule.length > 0 && science.length > 0 && geometry.length > 0);
  assert.ok(shares["research-service"].length > 0 && shares["research-science"].length > 0);
  assert.deepEqual([...service, ...capsule, ...science, ...geometry, ...research].sort(), all);
  assert.equal(new Set([...service, ...capsule, ...science, ...geometry, ...research]).size, all.length);
});
