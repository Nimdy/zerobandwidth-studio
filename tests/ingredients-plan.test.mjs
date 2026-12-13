import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSheetPlan, MAX_PANELS } from "@/lib/projects/ingredients-plan";

const ref = (n) => ({ filename: `${n}.png`, subfolder: "", type: "output" });
const item = (id, image) => ({ id, type: "prop", name: id, description: `${id} desc`, image, promptId: null, createdAt: "t", updatedAt: "t" });

test("buildSheetPlan orders panels character → items, and builds the two-part prompt", () => {
  /*
   * The location panel and its descriptor sentence went with #57. The
   * "Reference sheet:" preamble describes the PANELS on the sheet, so a sentence
   * narrating a panel that is not there would be worse than silence. A place is
   * prompt words now and reaches the model through the clip text, where the
   * producer already writes it.
   *
   * The ORDER property is what this test is for and is unchanged: the identity
   * panel leads, context follows.
   */
  const characterSource = { ref: ref("source"), description: "a woman with red hair" };
  const plan = buildSheetPlan({ characterSource, items: [item("prop1", ref("p1"))], action: "she walks" });
  assert.deepEqual(plan.panels.map((p) => p.filename), ["source.png", "p1.png"]);
  assert.ok(plan.prompt.startsWith("Reference sheet: a woman with red hair; prop1 desc."));
  assert.ok(plan.prompt.includes("\n\nGenerated video: she walks"));
});

test("buildSheetPlan uses only the explicitly supplied character source ref", () => {
  const plan = buildSheetPlan({
    characterSource: {
      ref: ref("selected"),
      description: "d",
      image: ref("legacy-image"),
      views: { headshot: ref("legacy-head"), front: ref("legacy-front") },
    },
    items: [],
    action: "",
  });
  assert.deepEqual(plan.panels.map((p) => p.filename), ["selected.png"]);
});

test("buildSheetPlan never promotes a legacy Character-shaped input implicitly", () => {
  const plan = buildSheetPlan({
    character: {
      description: "legacy description",
      image: ref("legacy-image"),
      views: { headshot: ref("legacy-head"), front: ref("legacy-front") },
    },
    items: [],
    action: "",
  });
  assert.deepEqual(plan.panels, []);
  assert.doesNotMatch(plan.prompt, /legacy description/);
});

test("buildSheetPlan skips items without a rendered image", () => {
  const plan = buildSheetPlan({ items: [item("a", null), item("b", ref("b"))], action: "x" });
  assert.deepEqual(plan.panels.map((p) => p.filename), ["b.png"]);
});

test("buildSheetPlan caps panels at MAX_PANELS", () => {
  const items = Array.from({ length: 10 }, (_, i) => item(`i${i}`, ref(`i${i}`)));
  const plan = buildSheetPlan({ items, action: "x" });
  assert.equal(plan.panels.length, MAX_PANELS);
});

test("buildSheetPlan gives graceful defaults when nothing is described", () => {
  const plan = buildSheetPlan({ items: [item("a", ref("a"))], action: "" });
  assert.ok(plan.prompt.includes("Reference sheet: a desc."));
  assert.ok(plan.prompt.includes("Generated video: a cinematic shot, faithful to the reference sheet"));
});

/**
 * Turnarounds on the sheet — the wardrobe arm.
 *
 * Measured 2026-08-17 (Ingredients arm A): a single-panel sheet is a pure face
 * crop filling all 1536x896, because the composer top-anchors a bust-framed
 * headshot to save the face. Identity transferred better than any other lane
 * (identity_anchor 0.6732 vs 0.582 for the start-frame lane) and the WARDROBE
 * did not transfer at all — no garment was on the sheet to copy, so the model
 * invented underwear. The adapter card asks for "close-ups plus turnarounds".
 */
test("turnarounds follow the identity ref, which keeps the hero panel", () => {
  const identity = { filename: "headshot.png", subfolder: "char/x", type: "output" };
  const body = { filename: "body.png", subfolder: "char/x", type: "output" };
  const back = { filename: "back.png", subfolder: "char/x", type: "output" };

  const plan = buildSheetPlan({
    characterSource: { ref: identity, description: "a woman", turnarounds: [body, back] },
    items: [],
    action: "she turns",
  });

  assert.equal(plan.panels[0].filename, "headshot.png", "identity must stay panel 0");
  assert.deepEqual(plan.panels.map((p) => p.filename), ["headshot.png", "body.png", "back.png"]);
});

test("omitting turnarounds reproduces the single-panel sheet arm A validated", () => {
  const identity = { filename: "headshot.png", subfolder: "char/x", type: "output" };
  const plan = buildSheetPlan({
    characterSource: { ref: identity, description: "a woman" },
    items: [],
    action: "she turns",
  });
  assert.deepEqual(plan.panels.map((p) => p.filename), ["headshot.png"]);
});

test("turnarounds respect the panel cap rather than pushing the location off", () => {
  const ref = (n) => ({ filename: `${n}.png`, subfolder: "char/x", type: "output" });
  const plan = buildSheetPlan({
    characterSource: {
      ref: ref("headshot"),
      turnarounds: [ref("a"), ref("b"), ref("c"), ref("d"), ref("e"), ref("f"), ref("g")],
    },
    items: [],
    action: "she turns",
  });
  assert.equal(plan.panels.length, MAX_PANELS);
  assert.equal(plan.panels[0].filename, "headshot.png");
});
