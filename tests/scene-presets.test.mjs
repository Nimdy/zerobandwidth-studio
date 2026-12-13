import { test } from "node:test";
import assert from "node:assert/strict";

import {
  SCENE_PRESETS,
  SCENE_PRESET_HISTORY,
  SCENE_PRESET_MAX_SECONDS,
  offerableScenePresets,
  scenePresetDraft,
  scenePresetForIdentity,
} from "@/lib/projects/scene-presets";
import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";

/**
 * A preset is a starting pair of prompts and nothing else. These tests pin the
 * three traps this repo has already paid for, not the prose.
 */

test("every preset stays inside the model horizon, and the ceiling is imported", () => {
  // Not a hand-copied number. MAX_SHOT_SECONDS was once a second copy of this
  // and drifted to 2.3's 5.04s ceiling while the engine had no such limit.
  assert.equal(SCENE_PRESET_MAX_SECONDS, LTX25_MAX_SECONDS);
  for (const entry of SCENE_PRESETS) {
    assert.ok(entry.takeSeconds > 0 && entry.takeSeconds <= SCENE_PRESET_MAX_SECONDS, entry.id);
  }
});

test("a preset that carries nobody names nobody, and one that does describes geometry", () => {
  for (const entry of SCENE_PRESETS) {
    if (entry.requiresCast === "none") {
      assert.equal(entry.keyframe.subject, null, `${entry.id} must carry no subject`);
      assert.equal(entry.locksIdentity, false, `${entry.id} holds no face to lock`);
    }
  }
  /*
   * The measured rule: on a sheet lane the sheet supplies the person, and naming
   * one in the KEYFRAME scored identity_anchor 0.218 — below the 0.343 stranger
   * floor — against 0.512 for a place-only prompt. So a cast preset's subject
   * states where a figure stands and how large it is, never who it is.
   */
  const cast = SCENE_PRESETS.filter((entry) => entry.requiresCast !== "none");
  assert.ok(cast.length > 0, "at least one preset must exercise the cast path");
  for (const entry of cast) {
    assert.ok(entry.keyframe.subject, `${entry.id} must place the figure`);
    assert.match(entry.keyframe.subject, /figure/i);
    assert.doesNotMatch(entry.keyframe.subject, /\b(?:woman|man|girl|boy|she|he|her|his)\b/i);
  }
});

test("no preset text carries a label-like token", () => {
  /*
   * The vendor's own caveat is that on-screen text is unreliable and titles,
   * labels and logos belong in post. Measured here: a cast NAME reaching a prompt
   * as a bare word rendered a "zbw" logotype with no people in frame. Negatives
   * cannot save it — both clip templates run CFGGuider at cfg 1, where the
   * guidance delta is zero and the negative is not evaluated.
   */
  const banned = /\b(?:title|caption|subtitle|watermark|logo|logotype|label|text overlay|on-screen text)\b/i;
  for (const entry of SCENE_PRESETS) {
    const draft = scenePresetDraft(entry);
    assert.doesNotMatch(draft.keyframePrompt, banned, entry.id);
    assert.doesNotMatch(draft.motionPrompt, banned, entry.id);
  }
});

test("preset text follows the vendor's structural rules", () => {
  for (const entry of SCENE_PRESETS) {
    const draft = scenePresetDraft(entry);
    for (const [half, text] of [["keyframe", draft.keyframePrompt], ["motion", draft.motionPrompt]]) {
      // "Write your prompt as a single flowing paragraph."
      assert.doesNotMatch(text, /\n/, `${entry.id} ${half} must be one paragraph`);
      // "Aim for roughly 4-8 descriptive sentences" across the pair; each half
      // carries part of that budget, so neither may be a single clause.
      assert.ok(text.trim().length > 60, `${entry.id} ${half} is too thin to be descriptive`);
      assert.match(text.trim(), /[.!?]$/, `${entry.id} ${half} must end a sentence`);
    }
    // Element 6 is mandatory: every preset says something about sound, because a
    // shot that describes no audio still generates some.
    assert.ok(entry.motion.audio.trim().length > 0, `${entry.id} must describe its audio`);
    // Element 5: the camera clause says how AND when, and where it ends.
    assert.match(entry.motion.camera, /camera/i, entry.id);
  }
});

test("presets are offered only where they are legal", () => {
  const forSilent = offerableScenePresets("none");
  assert.ok(forSilent.length > 0);
  assert.ok(
    forSilent.every((entry) => entry.requiresCast === "none"),
    "a silent visual piece must not be offered a preset whose shot needs a person",
  );
  // Offering one would advertise a shot `assertProjectAllowsCast` refuses.
  assert.equal(offerableScenePresets("single").length, SCENE_PRESETS.length);
});

test("retired presets stay resolvable, unknown ones do not", () => {
  // The registry/history split, same as CHARACTER_MANAGED_REFERENCE_RECIPES and
  // LTX_OFFERED_RENDER_BUDGET_IDS: a Shot stamped by a retired preset must still
  // be able to explain where its words came from.
  assert.ok(SCENE_PRESET_HISTORY.length >= SCENE_PRESETS.length);
  for (const entry of SCENE_PRESETS) {
    assert.equal(scenePresetForIdentity({ id: entry.id, version: 1 }), entry);
  }
  assert.equal(scenePresetForIdentity({ id: "establishing-exterior", version: 2 }), null);
  assert.equal(scenePresetForIdentity({ id: "no-such-preset", version: 1 }), null);
  assert.equal(scenePresetForIdentity({ id: 7, version: 1 }), null);
});

test("the draft splits by stage, matching where the compiler sends each element", () => {
  const [establishing] = SCENE_PRESETS;
  const draft = scenePresetDraft(establishing);
  // Elements 1 and 2 describe the START FRAME.
  assert.ok(draft.keyframePrompt.includes(establishing.keyframe.shot));
  assert.ok(draft.keyframePrompt.includes(establishing.keyframe.scene));
  // Elements 3, 5, 6 describe the CLIP.
  assert.ok(draft.motionPrompt.includes(establishing.motion.action));
  assert.ok(draft.motionPrompt.includes(establishing.motion.camera));
  assert.ok(draft.motionPrompt.includes(establishing.motion.audio));
  // And the halves do not bleed into each other.
  assert.ok(!draft.keyframePrompt.includes(establishing.motion.camera));
  assert.ok(!draft.motionPrompt.includes(establishing.keyframe.scene));
});
