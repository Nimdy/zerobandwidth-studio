/**
 * SPARK QUALIFICATION LANE (tests/spark/manifest.json, npm run test:spark). The Word check's tokenizer script
 * (lib/qa/trigger_tokens.py), run as a program on a synthetic tokenizer by tests/qa/test_trigger_tokens_text.py. The
 * script imports `transformers`, which lives in the host's QA interpreter (COCKPIT_PYTHON, else ~/cockpit-audio-venv),
 * not in a plain python3, so this test left tests/word-pieces.test.mjs on 2026-12-13: the official CPU CI has no such
 * interpreter. The rest of the Word check's reading stays in the portable suite.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

test("the script's whole-text modes, run as a program on a synthetic tokenizer: the trigger check's pieces, UTF-16 offsets, refusals by code", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { cockpitPythonBin } = await import("@/lib/server/cockpit-python");
  const { stderr } = await promisify(execFile)(cockpitPythonBin(), ["-B", path.join(process.cwd(), "tests", "qa", "test_trigger_tokens_text.py"), path.join(process.cwd(), "lib", "qa", "trigger_tokens.py")], {
    timeout: 120_000, maxBuffer: 1024 * 1024, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", CUDA_VISIBLE_DEVICES: "" },
  });
  assert.match(stderr, /Ran 6 tests/);
  assert.match(stderr, /\nOK\n/);
  assert.doesNotMatch(stderr, /skipped=/);
});
