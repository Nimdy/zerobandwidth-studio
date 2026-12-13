import { test } from "node:test";
import assert from "node:assert/strict";
import {
  interpretFeedback,
  isExplicitMutationCommand,
  resolveTargets,
} from "@/lib/projects/director-intent";
import { mkShot } from "./helpers.mjs";

const shot = mkShot({ label: "Shot 3" });

test("duration/trim intent is refused, NOT folded into the render prompt", () => {
  for (const phrase of [
    "I only have the first 3 seconds of that clip",
    "trim it",
    "make it shorter",
    "cut it down to 5 seconds",
    "the clip is too long",
    "I want a 4 second version",
  ]) {
    const plan = interpretFeedback(phrase, shot);
    assert.equal(plan.action, "reply", `"${phrase}" should reply, not edit_prompt`);
    assert.equal(plan.promptNote, null, `"${phrase}" must not become a prompt note`);
  }
});

test("only exact prompt-append syntax becomes a prompt recommendation", () => {
  const plan = interpretFeedback("append to prompt: warmer lighting and rain", shot);
  assert.equal(plan.action, "edit_prompt");
  assert.equal(plan.promptNote, "warmer lighting and rain");
});

test("declarative quality complaints remain observations, not inferred render plans", () => {
  for (const phrase of [
    "@Shot 3 lip sync looks off",
    "@Shot 3 her face looks wrong",
    "@Shot 3 this looks like a cartoon",
    "@Shot 3 this is awful",
    "@Shot 3 fix the lip sync",
    "@Shot 3 make the lighting warmer and add rain",
  ]) {
    assert.equal(isExplicitMutationCommand(phrase), false);
    const plan = interpretFeedback(phrase, shot);
    assert.equal(plan.action, "reply", `"${phrase}" must stay read-only`);
    assert.equal(plan.promptNote, null, `"${phrase}" must not leak into the prompt`);
    assert.equal(plan.stage, null, `"${phrase}" must not infer a render stage`);
  }
});

test("a method switch is no longer a command the Director can propose", () => {
  /*
   * "switch to lip-sync" used to return a `set_method` plan. Lip-sync ran on
   * WAN 2.2 S2V, deleted in ab87ed5, and admission refuses the method, so the
   * Director was offering a choice between the lane that works and one that
   * fails closed. Asserting the PLAN rather than the source text, per the
   * project's rule that source-text scanners read prose as code.
   */
  for (const phrase of [
    "switch the method to lip sync",
    "switch this to motion",
    "convert it to lipsync",
    "make this shot lip-sync",
  ]) {
    assert.equal(
      interpretFeedback(phrase, shot).action,
      "reply",
      `"${phrase}" must no longer produce a method switch`,
    );
    assert.equal(interpretFeedback(phrase, shot).method, null, `"${phrase}" must propose no method`);
  }
});

test("explicit operator commands still produce unapplied plan inputs", () => {
  for (const phrase of [
    "please rerender this",
    "regenerate the keyframe",
    "append to prompt: warmer lighting",
  ]) {
    assert.equal(isExplicitMutationCommand(phrase), true, `"${phrase}" is an explicit command`);
    assert.notEqual(interpretFeedback(phrase, shot).action, "reply");
  }
});

test("a multi-shot group is named as one; a bare all/every/everything elsewhere in the words is no target (owner's turn, 2026-12-01)", () => {
  const shots = [1, 2, 3, 4].map(index => ({ id: `s${index}`, index, method: index === 4 ? "lipsync" : "motion", energy: index === 2 ? "peak" : "low" }));
  const ids = (text) => resolveTargets(text, shots);
  /* The owner's words: one Shot named, "everything else" is what to keep. */
  assert.deepEqual(ids("Shot 3's opening still is bad. She looks like a giant. Make her realistically proportioned to the environment and regenerate it. Keep everything else the same."), []);
  assert.deepEqual(ids("keep all the motion, just darken the sky"), []);
  assert.deepEqual(ids("that's all, thanks"), []);
  assert.deepEqual(ids("make every shot warmer"), ["s1", "s2", "s3", "s4"]);
  assert.deepEqual(ids("redo all of them"), ["s1", "s2", "s3", "s4"]);
  assert.deepEqual(ids("make all the peak shots warmer"), ["s2"]);
  assert.deepEqual(ids("all lip-sync shots need a closer frame"), ["s4"]);
  assert.deepEqual(ids("all motion shots, slower"), ["s1", "s2", "s3"]);
  assert.deepEqual(ids("shots 2-3 darker"), ["s2", "s3"]);
});
