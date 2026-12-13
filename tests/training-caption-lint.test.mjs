/**
 * THE CAPTION LINT'S NEW KINDS (Training Studio B12, issue #181): advice that
 * underlines, cites its rule, and never refuses or changes a word. Each list
 * or pattern has a caption that fires it and one that must not, so removing a
 * list (or breaking its matcher) fails here.
 *
 * Break-tested 2026-09-28: each exported list emptied in turn (equipment,
 * lighting jargon, negations, relations, label words) and the cast-form and
 * trigger checks disabled; each run was red on its own test, restored.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  lintTrainingCaption, CAPTION_EQUIPMENT_WORDS, CAPTION_LIGHTING_JARGON, CAPTION_NEGATIONS, CAPTION_RELATIONS, CAPTION_LABEL_WORDS,
} = await import("@/lib/training/training-contract");

const kinds = (caption, trigger = "bndw", options = {}) => lintTrainingCaption(caption, trigger, options).map((finding) => `${finding.kind}:${finding.text}`);

test("camera equipment is underlined (a tripod shot drew a tripod), a framing is not", () => {
  assert.ok(CAPTION_EQUIPMENT_WORDS.includes("tripod"));
  assert.deepEqual(kinds("bndw in a locked-off tripod shot on the roof"), ["equipment:tripod"]);
  assert.deepEqual(kinds("bndw on the roof, the framing holds steady"), []);
});

test("lighting jargon is underlined (\"amber key\" drew a key), light named as it looks is not", () => {
  assert.ok(CAPTION_LIGHTING_JARGON.includes("key"));
  assert.deepEqual(kinds("bndw under an amber key and a cold rim light"), ["lighting-jargon:key", "lighting-jargon:rim light"]);
  assert.deepEqual(kinds("bndw lit by the cold blue light of the screens"), []);
});

test("a negation is underlined (\"No hands\" put hands in the shot)", () => {
  assert.ok(CAPTION_NEGATIONS.includes("no"));
  assert.deepEqual(kinds("bndw on the platform, no people, nobody else"), ["negation:no", "negation:nobody"]);
  assert.deepEqual(kinds("bndw alone on the platform"), []);
});

test("a relational destination is underlined (\"what stands above\" drew a man in the ceiling)", () => {
  assert.equal(CAPTION_RELATIONS.length, 2);
  assert.deepEqual(kinds("bndw looks toward what stands above the opening frame"), ["relation:what stands above"]);
  assert.deepEqual(kinds("bndw looks toward the lamps in the ceiling"), []);
});

test("a label or quoted text is underlined (a label in a prompt became a caption)", () => {
  assert.ok(CAPTION_LABEL_WORDS.includes("that says"));
  assert.deepEqual(kinds("bndw beside a sign that says \"EXIT\""), ["label:that says", "label:\"EXIT\""]);
  assert.deepEqual(kinds("bndw beside the exit door"), []);
});

test("the subject's cast form standing where the trigger should, and the trigger missing or doubled", () => {
  assert.deepEqual(kinds("A woman stands on an empty subway platform", "bndw", { castForm: "a woman" }), ["castform-noun:A woman", "trigger-missing:"]);
  assert.deepEqual(kinds("bndw stands where the woman stood", "bndw", { castForm: "a woman" }), ["castform-noun:the woman"]);
  assert.deepEqual(kinds("A woman stands on the platform", "bndw"), ["trigger-missing:"], "no cast form given, no cast-form underline");
  assert.deepEqual(kinds("bndw and bndw on the platform"), ["trigger-twice:bndw"]);
  assert.deepEqual(kinds("bndw's hair in the wind"), ["appearance:hair"], "the trigger once, before a possessive, is fine");
});

test("the lint never refuses and never changes the words", () => {
  const caption = "A woman, no hands, tripod, amber key, \"EXIT\"";
  const findings = lintTrainingCaption(caption, "bndw", { castForm: "a woman" });
  assert.ok(findings.length >= 5);
  for (const finding of findings) {
    if (finding.kind === "trigger-missing") continue;
    assert.equal(caption.slice(finding.start, finding.end), finding.text, "every underline points at the artist's own bytes");
    assert.ok(finding.note.length > 20);
  }
});
