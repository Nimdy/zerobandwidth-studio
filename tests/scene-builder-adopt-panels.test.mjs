/**
 * A REVIEWED SCENE BUILDER PLAN BECOMES PANELS (#61): the mapping from a plan
 * item to a board panel, and the two matchers that give an adopted panel its
 * camera arrow and framing chip from the planner's own words.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const BT = await import("@/lib/projects/storyboard-board-types");
const ADOPT = await import("@/lib/projects/scene-builder-adopt-server");

test("camera words match the board's move vocabulary, and static is the honest default", () => {
  const cases = [
    ["The camera slowly pushes toward the signal, then holds.", "push-in"],
    ["Slow dolly in on her face.", "push-in"],
    ["The camera pulls back to reveal the hall.", "pull-back"],
    ["A slow pull-back that stops at the doorway.", "pull-back-stops"],
    ["The camera cranes up and tilts up to the ceiling.", "crane-tilt-up"],
    ["Tilt up from the floor to the window.", "tilt-up"],
    ["The camera tracks alongside her down the corridor.", "lateral-tracking"],
    ["A slow pan across the skyline.", "lateral-tracking"],
    ["The camera descends while pushing in.", "descent-push-in"],
    ["A faint drift, nothing more.", "micro-drift"],
    ["The camera remains static.", "static"],
    ["Locked off. The camera holds its framing throughout.", "static"],
    ["", "static"],
    [undefined, "static"],
  ];
  for (const [text, want] of cases) {
    assert.equal(BT.storyboardCameraMoveFromText(text), want, JSON.stringify(text));
    assert.ok(BT.isStoryboardCameraMoveId(BT.storyboardCameraMoveFromText(text)), "every answer is a real move id");
  }
});

test("framing words match the board's shot sizes, and an unknown framing sets nothing", () => {
  assert.equal(BT.storyboardShotSizeFromText("wide cinematic frame"), "wide");
  assert.equal(BT.storyboardShotSizeFromText("an establishing shot of the plaza"), "wide");
  assert.equal(BT.storyboardShotSizeFromText("medium shot, waist up"), "medium");
  assert.equal(BT.storyboardShotSizeFromText("close-up on her hands"), "close");
  assert.equal(BT.storyboardShotSizeFromText("head and shoulders, tight"), "close");
  assert.equal(BT.storyboardShotSizeFromText("full-body figure against the wall"), "full");
  assert.equal(BT.storyboardShotSizeFromText("extreme close-up of the dial"), "detail");
  assert.equal(BT.storyboardShotSizeFromText("cinematic"), undefined);
  assert.equal(BT.storyboardShotSizeFromText(""), undefined);
});

test("a plan item becomes a panel: label to beat, keyframe prompt to sketch, timing to hold, words to chips", () => {
  const item = {
    id: "i1", sceneId: "s1", sceneNumber: 3, order: 2, start: 12.5, end: 20.5,
    label: "The reveal", purpose: "develop", action: "She turns.",
    framing: "medium shot", camera: "The camera pulls back slowly.", mood: "tense", energy: "mid",
    featuresCharacter: true,
    prompt: "legacy prompt", keyframePrompt: "Medium shot. She stands at the rail, the city behind her.",
    motionPrompt: "She turns toward the camera.",
  };
  assert.deepEqual(ADOPT.sceneBuilderPlanItemToPanel(item), {
    beat: "The reveal",
    sketchPrompt: "Medium shot. She stands at the rail, the city behind her.",
    sceneNumber: 3,
    holdSeconds: 8,
    camera: "pull-back",
    shotSize: "medium",
  });
  /* A stored V1 plan without a keyframe prompt falls back to its legacy prompt; an over-long take clamps to the measured safe hold. */
  const legacy = ADOPT.sceneBuilderPlanItemToPanel({ ...item, keyframePrompt: undefined, start: 0, end: 30, label: "  " });
  assert.equal(legacy.sketchPrompt, "legacy prompt");
  assert.equal(legacy.beat, "Scene 3 · 2");
  assert.ok(legacy.holdSeconds <= 16.04 + 1e-9, `a 30s item clamps to the measured-safe hold, got ${legacy.holdSeconds}`);
});
