import { test } from "node:test";
import assert from "node:assert/strict";
import { pickShotEdit, SHOT_EDIT_FIELDS } from "@/lib/projects/contracts";

test("pickShotEdit: keeps config fields, strips render bookkeeping", () => {
  const picked = pickShotEdit({
    label: "V1",
    prompt: "a shot",
    seed: 7,
    boundaryMode: "continue-from-last-frame",
    // render state a browser must NOT be able to set:
    status: "approved",
    stage: "done",
    keyframe: { filename: "hack.png", subfolder: "", type: "output" },
    clip: { filename: "x.mp4", subfolder: "", type: "output" },
    output: { filename: "x.mp4", subfolder: "", type: "output" },
    promptId: "pid",
    error: null,
    keyframePromptId: "pid",
    audioStart: 0,
  });
  assert.deepEqual(picked, { label: "V1", prompt: "a shot", seed: 7, boundaryMode: "continue-from-last-frame" });
  for (const k of ["status", "stage", "keyframe", "clip", "output", "promptId", "error", "keyframePromptId", "audioStart"]) {
    assert.equal(k in picked, false, `${k} must be stripped`);
  }
});

test("pickShotEdit: ignores unknown keys, allows all editable fields", () => {
  assert.deepEqual(pickShotEdit({ bogus: 1, __proto__: {} }), {});
  const all = Object.fromEntries(SHOT_EDIT_FIELDS.map((k) => [k, k === "includeCharacter" || k === "promptEnhance" || k === "useProjectNegative" ? true : 1]));
  assert.deepEqual(Object.keys(pickShotEdit(all)).sort(), [...SHOT_EDIT_FIELDS].sort());
});
