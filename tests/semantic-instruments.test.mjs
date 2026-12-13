import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = mkdtempSync(path.join(os.tmpdir(), "cockpit-semantic-instruments-"));
const fakePython = path.join(tmp, "fake-python.mjs");

writeFileSync(
  fakePython,
  `#!/usr/bin/env node
const target = process.argv[2] ?? "";
const mode = process.env.ZB_SEMANTIC_INSTRUMENT_FAKE ?? "ok";
if (target.endsWith("inspect_clip.py")) {
  if (mode === "motion-malformed") {
    console.log(JSON.stringify({
      ok: true,
      frames: "121",
      fps: 24,
      seconds: 5.04,
      width: 960,
      height: 544,
      motionMean: 4.5,
      faceMotionMean: 3.25,
      perSecondMotion: [4.1, 4.9],
      deadSeconds: 0,
      maxJumps: [],
      colorSpread: 6.2,
      colorJumpMax: 3.1,
    }));
  } else {
    console.log(JSON.stringify({
      ok: true,
      frames: 121,
      fps: 24,
      seconds: 5.04,
      width: 960,
      height: 544,
      motionMean: 4.5,
      faceMotionMean: 3.25,
      perSecondMotion: [4.1, 4.9],
      deadSeconds: 0,
      maxJumps: [{ frame: 12, sec: 0.5, diff: 9.2 }],
      colorSpread: 6.2,
      colorJumpMax: 3.1,
    }));
  }
} else {
  console.log(JSON.stringify({ ok: false, error: "unexpected instrument" }));
}
`,
  "utf8",
);
chmodSync(fakePython, 0o755);

process.env.COCKPIT_PYTHON = fakePython;

const { inspectClip, recordClipTelemetry } = await import("@/lib/qa/telemetry");

after(() => {
  delete process.env.COCKPIT_PYTHON;
  delete process.env.ZB_SEMANTIC_INSTRUMENT_FAKE;
  rmSync(tmp, { recursive: true, force: true });
});

test("the motion instrument boundary keeps strict parsing and advisory failure semantics (identity and composition went with InsightFace, 2026-12-06)", async () => {
  process.env.ZB_SEMANTIC_INSTRUMENT_FAKE = "ok";
  const motion = await inspectClip("/fixture/clip.mp4");
  assert.equal(motion.frames, 121);
  assert.equal(motion.maxJumps[0].frame, 12);

  process.env.ZB_SEMANTIC_INSTRUMENT_FAKE = "motion-malformed";
  await assert.rejects(
    inspectClip("/fixture/clip.mp4"),
    /invalid frames/,
  );
  assert.equal(
    await recordClipTelemetry(
      "fixture-project",
      "fixture-shot",
      { filename: "clip.mp4", subfolder: "fixture", type: "output" },
    ),
    null,
    "the established advisory telemetry wrapper must continue degrading malformed output to null",
  );
});
