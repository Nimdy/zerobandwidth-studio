/**
 * HOW TO GROW A SET (owner 2026-09-29: "how do I grow her set... or do we do the r&d image area... idk").
 * lib/training/training-grow-guide.ts, pure. Held: every step says where its method comes from and whom it
 * was measured on; a human gets the turn from every side (§8ci), a light-being gets her own Side and Back
 * first and is told NOT to turn all the way round (§8cg), a kind nothing was measured on says so; the
 * handed words speak of the subject in its own pronouns and name no camera equipment and no looks.
 * Break-tested: the light-being given the human's turn words (red); a drawn subject given the measured
 * sources (red).
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { growGuideSteps } = await import("@/lib/training/training-grow-guide");
const { subjectWords } = await import("@/lib/training/training-subject");

const EQUIPMENT = /\b(tripod|dolly|crane|gimbal|steadicam|slider|jib|camera)\b/i;

test("a human is turned all the way round from her Full Body, measured on Bandwidth, in her own pronouns", () => {
  const steps = growGuideSteps("human", subjectWords("she"), "Bandwidth");
  assert.deepEqual(steps.map((step) => step.action), ["canvas", "i2v", "t2v", "image", "takes"]);
  const turn = steps[1];
  assert.match(turn.words, /^The view arcs slowly to the left around her as she stands still on the plain floor/);
  assert.match(turn.source, /§8ci.*measured on Bandwidth/);
  assert.match(steps[4].body, /check the hands/);
  for (const step of steps) assert.ok(step.source.length > 0, `${step.title} says where it comes from`);
});

test("a light-being starts from her own Side and Back, is never turned all the way round, and gets no hands advisory", () => {
  const steps = growGuideSteps("light-being", subjectWords("she"), "Bandwidth Wisp");
  assert.match(steps[0].body, /only views of her without human legs/);
  assert.match(steps[0].source, /§8cg.*measured on the two wisps/);
  assert.match(steps[1].body, /Do not turn her all the way round/);
  assert.doesNotMatch(steps[1].words, /arcs slowly to the left/, "not the human's turn");
  assert.match(steps[3].body, /CLOSE or medium frame/);
  assert.doesNotMatch(steps[4].body, /hands/);
});

test("a kind nothing was measured on says so, and his and their words agree", () => {
  const drawn = growGuideSteps("drawn", subjectWords("he"), "Zero");
  for (const step of drawn) assert.equal(step.source, "unmeasured for this kind", `${step.title}: ${step.source}`);
  assert.match(drawn[1].words, /around him as he stands still/);
  const them = growGuideSteps("human", subjectWords(null), "Someone");
  assert.match(them[1].words, /around them as they stand still/);
  assert.match(them[4].body, /what they do and wear\), never their face, hair or body/, "plural throughout; the outfit is named since 2026-11-12");
});

test("no handed words name camera equipment, and none describe the subject's looks", () => {
  for (const embodiment of ["human", "light-being", "drawn", "other", null]) {
    for (const step of growGuideSteps(embodiment, subjectWords("she"), "X")) {
      if (!step.words) continue;
      assert.doesNotMatch(step.words, EQUIPMENT, `${embodiment}: ${step.words}`);
      assert.doesNotMatch(step.words, /\b(hair|eyes|face|dress|skin)\b/i, `${embodiment}: ${step.words}`);
    }
  }
});
