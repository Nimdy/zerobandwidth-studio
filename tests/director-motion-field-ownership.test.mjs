import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { mkProject, mkShot } from "./helpers.mjs";
import { parseDirectorMotionReply } from "@/lib/director/motion-proposal";
import { compileLtxI2vGuideV1 } from "@/lib/projects/prompt-authorship";

const { drafts } = JSON.parse(await fs.readFile(new URL("./fixtures/director-motion-field-authoring-failures.json", import.meta.url), "utf8"));
const shot = mkShot({ id: "field-owner-shot", index: 3, label: "Approach" });
const project = mkProject([shot], { id: "field-owner-project" });
const parse = fields => parseDirectorMotionReply(JSON.stringify({ reply: "Review this proposal before saving. Nothing was rendered.", motionProposal: { fields } }), project, shot, true);

for (const draft of drafts) {
  test(`the Director refuses the observed ${draft.label} without rewriting its fields or compiler history`, () => {
    const before = structuredClone(draft.fields);
    const compiled = compileLtxI2vGuideV1(draft.fields);
    assert.equal(compiled.ok, true, "the shared compiler keeps its historical contract");
    const sentence = draft.fields.camera.text;
    assert.equal(compiled.motionPrompt.split(sentence).length - 1, 2, "the actual failure is preserved verbatim");
    const result = parse(draft.fields);
    assert.equal(result.fields, null, "a repeated complete camera instruction cannot become a Director candidate");
    assert.match(result.error, /camera.*sentence.*action\.text.*camera\.text/i);
    assert.deepEqual(draft.fields, before, "validation must not deduplicate or edit the source fields");
    assert.equal(compileLtxI2vGuideV1(draft.fields).motionPrompt, compiled.motionPrompt);
  });
}

test("shared subject, object and framing vocabulary is valid when the complete sentences differ", () => {
  const fields = structuredClone(drafts[0].fields);
  fields.action.text = "The human lowers into a balanced crouch while extending one hand toward the crystal. His fingertips stop visibly short of its surface. The complete light form hovers to the right of the crystal with dark air beneath it. The cracked crystal stays fixed in the fractured floor.";
  fields.camera.text = "The view preserves the opening composition with the human, complete light form and cracked crystal visible.";
  const result = parse(fields);
  assert.deepEqual(result.fields, fields);
  assert.equal(result.error, undefined);
});

test("identical full sentences remain duplicates across whitespace and capitalization changes", () => {
  const fields = structuredClone(drafts[0].fields);
  fields.camera.text = fields.camera.text.toUpperCase().replaceAll(" ", "  ");
  const result = parse(fields);
  assert.equal(result.fields, null);
  assert.match(result.error, /camera.*sentence.*action\.text.*camera\.text/i);
});

test("matching sentence fragments and numeric movement vocabulary are not full-sentence duplicates", () => {
  const fields = structuredClone(drafts[0].fields);
  fields.action.text = "The human moves 0.5 metres before stopping short of the crystal. His hand and the light form remain visible.";
  fields.camera.text = "The view moves 0.5 metres before stopping with the human and the light form visible.";
  assert.deepEqual(parse(fields).fields, fields);
});

test("a complete camera instruction embedded in an action clause is refused without rewriting the observed output", () => {
  const fields = structuredClone(drafts[0].fields);
  fields.action.text = "The gaunt figure lowers into a balanced crouch on the left, extending one hand toward the crystal while keeping fingertips short of its surface. The shifting light form remains hovering to the right at chest height, separated by dark air, as the view executes a gentle pull-back to keep all elements in frame.";
  fields.camera.text = "The view executes a gentle pull-back to keep all elements in frame.";
  const before = structuredClone(fields), compiled = compileLtxI2vGuideV1(fields);
  assert.equal(compiled.ok, true, "the historical compiler and source output remain intact");
  const result = parse(fields);
  assert.equal(result.fields, null);
  assert.match(result.error, /camera.*sentence.*action\.text.*camera\.text/i);
  assert.deepEqual(fields, before);
  assert.equal(compileLtxI2vGuideV1(fields).motionPrompt, compiled.motionPrompt);
});

test("embedded exact camera wording is recognized across case, whitespace and punctuation boundaries", () => {
  const fields = structuredClone(drafts[0].fields);
  fields.action.text = "The human lowers while the view remains stable and level, preserving the original composition.";
  fields.camera.text = "The view remains stable and level, preserving the original composition.";
  assert.equal(parse(fields).fields, null, "the complete camera wording is repeated inside a clause");
  fields.action.text = "The human lowers; THE  VIEW\nREMAINS STABLE AND LEVEL, PRESERVING THE ORIGINAL COMPOSITION, while his fingertips stop short.";
  assert.equal(parse(fields).fields, null, "wording ends at a comma rather than a full stop");
  fields.action.text = "The human lowers (the view remains stable and level, preserving the original composition).";
  assert.equal(parse(fields).fields, null, "parentheses bound the copied complete instruction");
});

test("camera-related shared vocabulary and incomplete camera wording remain valid", () => {
  const fields = structuredClone(drafts[0].fields);
  fields.action.text = "The human lowers into a balanced crouch and holds his fingertips short of the crystal. The complete light form remains visible on the right at chest height, with dark air beneath it.";
  fields.camera.text = "The view executes a gentle pull-back to keep all elements in frame.";
  assert.deepEqual(parse(fields).fields, fields, "shared physical subjects and visibility language are not a repeated camera instruction");
  fields.action.text = "The human lowers while the view remains stable and level.";
  fields.camera.text = "The view remains stable and level, preserving the original composition.";
  assert.deepEqual(parse(fields).fields, fields, "only part of the complete camera instruction is shared");
  fields.action.text = "The human lowers while the view moves rightward.";
  fields.camera.text = "The view moves right.";
  assert.deepEqual(parse(fields).fields, fields, "a word prefix is not the complete camera wording");
});

test("an explicit static-camera marker and source-owned fields keep the existing compile behavior", () => {
  const fields = structuredClone(drafts[0].fields);
  fields.action.text = "The human lowers into a crouch, stopping with his fingertips visibly short of the crystal.";
  fields.camera = { mode: "static" };
  const compiled = compileLtxI2vGuideV1(fields);
  assert.equal(compiled.ok, true);
  assert.deepEqual(parse(fields).fields, fields);
  assert.equal(compiled.keyframePrompt, "");
});
