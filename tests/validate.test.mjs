import { test } from "node:test";
import assert from "node:assert/strict";
import { renderOutcome, badRef, validateShotPatch } from "@/lib/projects/validate";
import { ref } from "./helpers.mjs";

test("renderOutcome: classifies a poll result terminally", () => {
  assert.equal(renderOutcome({ phase: "completed", output: ref() }), "ok");
  // completed + path-traversal ref → invalid (was the infinite-poll bug)
  assert.equal(renderOutcome({ phase: "completed", output: { filename: "../../etc/passwd", subfolder: "", type: "output" } }), "invalid");
  assert.equal(renderOutcome({ phase: "completed", output: null }), "ok"); // null ref = "no image", terminal
  assert.equal(renderOutcome({ phase: "failed", output: null }), "failed");
  assert.equal(renderOutcome({ phase: "queued", output: null }), "pending");
  assert.equal(renderOutcome({ phase: "rendering", output: null }), "pending");
  // unknown = an accepted prompt ComfyUI no longer has → lost (terminal, not pending)
  assert.equal(renderOutcome({ phase: "unknown", output: null }), "lost");
});

test("badRef: flags path traversal, allows null + clean refs", () => {
  assert.equal(badRef(null), false);
  assert.equal(badRef(ref()), false);
  assert.equal(badRef({ filename: "../x.png", subfolder: "", type: "output" }), true);
  assert.equal(badRef({ filename: "x.png", subfolder: "../y", type: "output" }), true);
  assert.equal(badRef({ subfolder: "", type: "output" }), true); // no filename
});

test("validateShotPatch: rejects out-of-range config, accepts valid", () => {
  assert.equal(validateShotPatch({ energy: "medium", seed: 42 }), null);
  assert.notEqual(validateShotPatch({ energy: "nope" }), null);
  assert.notEqual(validateShotPatch({ width: 100 }), null); // not a multiple of 32
  assert.notEqual(validateShotPatch({ keyframe: { filename: "../e", subfolder: "", type: "output" } }), null);
  assert.notEqual(validateShotPatch({ output: { filename: "../e", subfolder: "", type: "output" } }), null);
  assert.equal(validateShotPatch({ keyframeRunId: "keyframe-run-123" }), null);
  assert.equal(validateShotPatch({ keyframeRunId: null }), null);
  assert.notEqual(validateShotPatch({ keyframeRunId: "" }), null);
  assert.equal(validateShotPatch({ boundaryMode: "continue-from-last-frame" }), null);
  assert.equal(validateShotPatch({ boundaryMode: "hard-cut" }), null);
  assert.equal(validateShotPatch({ boundaryMode: null }), null);
  assert.notEqual(validateShotPatch({ boundaryMode: "teleport" }), null);
  assert.equal(validateShotPatch({ clipRunId: "job-123" }), null);
  assert.equal(validateShotPatch({ clipRunId: null }), null);
  assert.notEqual(validateShotPatch({ clipRunId: "" }), null);
  assert.equal(
    validateShotPatch({
      takes: [{ clip: { filename: "take.mp4", subfolder: "video", type: "output" }, clipRunId: "job-123", createdAt: "2026-07-13T00:00:00.000Z" }],
    }),
    null,
  );
  assert.notEqual(
    validateShotPatch({
      takes: [{ clip: { filename: "take.mp4", subfolder: "video", type: "output" }, clipRunId: "", createdAt: "2026-07-13T00:00:00.000Z" }],
    }),
    null,
  );
});

test("validateShotPatch fails closed on every public prompt and routing field", () => {
  assert.equal(
    validateShotPatch({
      label: "Shot 01",
      section: "Verse",
      useProjectNegative: true,
      negativeOverride: "",
      promptEnhance: false,
      cameraMove: "push-in",
      ltxProse: "The subject walks slowly across frame.",
    }),
    null,
  );

  for (const [field, value] of [
    ["label", 42],
    ["section", []],
    ["useProjectNegative", "yes"],
    ["negativeOverride", {}],
    ["negativeOverride", "bad\0negative"],
    ["promptEnhance", 1],
    ["cameraMove", 42],
    ["cameraMove", "teleport"],
    ["ltxAudio", "maybe"],
    ["ltxProse", "bad\u007fprose"],
  ]) {
    assert.ok(
      validateShotPatch({ [field]: value }),
      `${field} accepted ${JSON.stringify(value)}`,
    );
  }
});
