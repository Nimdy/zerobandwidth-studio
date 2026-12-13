/**
 * NO SHIPPED EFFECT DRAFT MAY CONTAIN A NEGATION.
 *
 * The clean-plate draft used to read "...with no people, no humans, no figures,
 * and no body parts such as arms, hands or legs anywhere in the frame" — five
 * negations and a list of body-part nouns, on a stack where cfg is 1 and a
 * negation is therefore just the word, present (§8w, §8ad).
 *
 * Measured through that adapter on 2026-09-21, one variable, same seed:
 *
 *   "completely empty, no people"                 a figure appears, walking
 *                                                 away down the tunnel
 *   "deserted: bare wet asphalt ... an empty road" genuinely empty
 *
 * The effect's own hint already said "Describe the empty place, not a removal
 * command". The draft directly below it did the opposite, and shipped.
 *
 * So this runs the SHIPPED drafts through the repo's own measured advisories
 * rather than a bespoke word list. If the negation rule improves, this improves
 * with it; if a new draft reintroduces the mistake, this fails before a producer
 * spends a render finding out.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { CLIP_EFFECTS } = await import("@/lib/projects/clip-effects");
const { applyAdvisories, COMPOSITION_RULES } = await import("@/lib/projects/prompt-advisories");

const SCENE = "an underpass at night with concrete pillars and a wet road";

test("every shipped effect draft survives the measured advisories", () => {
  const offenders = [];
  for (const effect of CLIP_EFFECTS) {
    const draft = effect.draft(SCENE);
    for (const advisory of applyAdvisories(draft, COMPOSITION_RULES)) {
      offenders.push(`${effect.id} [${advisory.code}] matched "${advisory.match}"`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `a shipped draft trips the rules this repo measured:\n  ${offenders.join("\n  ")}`,
  );
});

test("the clean-plate draft describes an empty place rather than a removal", () => {
  /*
   * Pinned specifically, because this is the one that was measured putting a
   * person INTO the plate. The hint has always said it; now the draft has to
   * agree with the hint.
   */
  const effect = CLIP_EFFECTS.find((e) => e.id === "clean-plate");
  assert.ok(effect);
  const draft = effect.draft(SCENE);
  assert.doesNotMatch(draft, /\bno people\b|\bno humans\b|\bno figures\b|\bno body\b/i);
  assert.match(draft, /empty|bare|deserted/i, "it still has to ask for an empty place");
  assert.match(
    effect.hint,
    /not a removal command/i,
    "the hint states the rule the draft must follow",
  );
});

test("the advisories are actually reaching the drafts", () => {
  /*
   * A linter pointed at nothing passes forever. This proves the wiring by
   * running a KNOWN-BAD draft through the same path and requiring it to fire —
   * the exact sentence that shipped, so the test fails if the negation rule
   * itself ever stops recognising it.
   */
  const shipped = "An empty clean plate of the exact same location, with no people anywhere in the frame.";
  const found = applyAdvisories(shipped, COMPOSITION_RULES).map((a) => a.code);
  assert.ok(found.includes("negation"), "the negation rule must still catch the wording that shipped");
});
