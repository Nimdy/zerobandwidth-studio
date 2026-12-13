/**
 * The `character-reference@1` Recipe.
 *
 * WHY IT EXISTS. Characters were the last generation lane with no Generation
 * Receipt, and not merely by omission: the legacy route created no
 * `cockpit_jobs` row, and `generation_receipt_events` carries
 * `FOREIGN KEY (run_id) REFERENCES cockpit_jobs(id)` — so a receipt for a
 * character view was structurally impossible. There was nothing to join on.
 *
 * WHY IT IS A RECIPE AND NOT A PACKAGE. `z-image-turbo` is already registered
 * and pinned, and its slot table matches what the legacy builder wrote. The
 * promotion adds a Recipe, not a template — so no bytes move, no SHA moves, and
 * nothing needs re-qualifying.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CHARACTER_REFERENCE_DIMS,
  CHARACTER_REFERENCE_MAX_DESCRIPTION_LENGTH,
  CHARACTER_REFERENCE_VIEWS,
  asCharacterReferenceRecipeView,
  characterReferenceOutputPrefix,
  compileCharacterReferencePrompt,
  isCharacterReferenceRecipeView,
} from "@/lib/projects/character-reference-recipe";
import { VIEW_DIMS, viewPrompt } from "@/lib/projects/character-config";

test("the Recipe reproduces the legacy tiles byte for byte", () => {
  /*
   * THE LOAD-BEARING TEST OF THE WHOLE PROMOTION.
   *
   * The claim that justifies reusing the pinned package rather than shipping a
   * new one is "same compiled graph, same output, nothing to re-qualify". If the
   * Recipe's prompt or dimensions differ from what the tiles produced by even a
   * character, that claim is false and the promotion silently changes what every
   * producer's reference pack looks like.
   */
  const description = "woman, late 20s, dark curly hair, white eyelet dress";
  for (const view of CHARACTER_REFERENCE_VIEWS) {
    assert.equal(
      compileCharacterReferencePrompt(description, view),
      viewPrompt(description, view),
      `${view}: the Recipe must compile the legacy prompt exactly`,
    );
    assert.deepEqual(
      CHARACTER_REFERENCE_DIMS[view],
      VIEW_DIMS[view],
      `${view}: pinned dimensions must match the legacy render size`,
    );
  }
});

test("screen graphics are stripped on the positive side, where it works", () => {
  // The package samples at cfg≈1, which makes a trailing "no text, no watermark"
  // inert. A description mentioning a logo therefore burns one into the
  // reference, and every later render inherits it, because identity is the
  // reference. Stripping the description is the only chokepoint that works.
  const compiled = compileCharacterReferencePrompt("woman in a band-logo t-shirt", "body");
  assert.doesNotMatch(compiled.split(", full-body")[0], /logo/i);
  // The inert trailing guard is still emitted — harmless, and it is what the
  // legacy path emitted, which this Recipe must match exactly.
  assert.match(compiled, /no text, no watermark, no logo$/);
});

test("front is an alias for body, and nothing else narrows", () => {
  // The Studio renamed the producer-facing slot; the two carry identical framing,
  // so offering both would put two names on one render. Stored legacy `front`
  // records still read.
  assert.equal(asCharacterReferenceRecipeView("front"), "body");
  assert.equal(asCharacterReferenceRecipeView("headshot"), "headshot");
  assert.equal(isCharacterReferenceRecipeView("front"), false);
  assert.equal(isCharacterReferenceRecipeView("3q-left"), false);
  assert.deepEqual([...CHARACTER_REFERENCE_VIEWS], ["headshot", "body", "side", "back"]);
});

test("a description that cannot fit is refused before it is truncated", () => {
  // Silently trimming would make the receipt describe a prompt the producer
  // never wrote. The bound is derived from the longest framing clause, so it
  // holds for every view rather than just the one that was tested.
  assert.ok(CHARACTER_REFERENCE_MAX_DESCRIPTION_LENGTH > 1_000);
  const tooLong = "a".repeat(CHARACTER_REFERENCE_MAX_DESCRIPTION_LENGTH + 1);
  assert.throws(() => compileCharacterReferencePrompt(tooLong, "body"), /at most/);
  assert.throws(() => compileCharacterReferencePrompt("   ", "body"));
  for (const view of CHARACTER_REFERENCE_VIEWS) {
    const atLimit = "a".repeat(CHARACTER_REFERENCE_MAX_DESCRIPTION_LENGTH);
    assert.ok(compileCharacterReferencePrompt(atLimit, view).length <= 2_000, view);
  }
});

test("output lands where the library already reads", () => {
  // The legacy route wrote under character-library/<id>/<view>; the packaged Run
  // must too, or an adopted view points at a path nothing serves.
  assert.equal(characterReferenceOutputPrefix("abc", "side"), "character-library/abc/side");
});
