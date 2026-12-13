import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// SPARK QUALIFICATION LANE (tests/spark/manifest.json, npm run test:spark). The forensics-server/tests modules that run
// the installed Forensics tool capsule (capsule-modules.json: the pinned ExifTool and FFmpeg 6.1.1 that provision.py
// writes to forensics-runtime-v1/tool-capsule.json) run on the service interpreter, system python3, as production runs
// them. They left the service share of tests/forensics-python-service.test.mjs on 2026-12-13: the official CPU CI has no
// Forensics runtime, and these modules fail loudly without it rather than skip. That test still holds the six shares to
// every module exactly once.
const RUNNER = "forensics-server/tests/interpreter_share.py";

test("forensic photo normalization regressions that run the installed tool capsule, on the service interpreter", () => {
  const result = spawnSync("python3", ["-B", RUNNER, "capsule"], {
    encoding: "utf8", timeout: 120_000, maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" },
  });
  assert.equal(result.error, undefined, String(result.error));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  // A bare OK: unittest prints "OK (skipped=N)" when anything was skipped.
  assert.match(result.stderr, /\nOK\n/);
});
