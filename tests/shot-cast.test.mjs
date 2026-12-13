import { test } from "node:test";
import assert from "node:assert/strict";
import { shotCastCharacterIds, shotCharacterId, shotFeaturesCharacter } from "@/lib/projects/prompt";

/*
 * CAST HAS ONE OWNER (#58, 2026-09-01): the shot's own list. The chain this
 * replaced ran shot -> scene cast -> project lead behind a per-shot toggle --
 * six writers of one fact. These pin that nothing is inherited any more.
 */
test("cast: a shot's cast is exactly its own list, and absent reads as empty", () => {
  assert.deepEqual(shotCastCharacterIds({ castMemberIds: ["ava", "leo"] }), ["ava", "leo"]);
  assert.deepEqual(shotCastCharacterIds({ castMemberIds: ["ava", "", "leo"] }), ["ava", "leo"], "blanks are dropped");
  assert.deepEqual(shotCastCharacterIds({ castMemberIds: [] }), []);
  assert.deepEqual(shotCastCharacterIds({}), [], "absent is empty; there is nothing left to inherit from");
});

test("cast: the primary is the first id, and 'features a character' is derived from the list", () => {
  assert.equal(shotCharacterId({ castMemberIds: ["ava", "leo"] }), "ava");
  assert.equal(shotCharacterId({ castMemberIds: [] }), null);
  assert.equal(shotCharacterId({}), null);
  assert.equal(shotFeaturesCharacter({ castMemberIds: ["ava"] }), true);
  assert.equal(shotFeaturesCharacter({ castMemberIds: [] }), false);
  assert.equal(shotFeaturesCharacter({}), false);
});

test("cast: the deleted fields are ignored even when a stored record still carries them", () => {
  /* A record written before #58 may carry the toggle; it decides nothing now. */
  assert.deepEqual(shotCastCharacterIds({ includeCharacter: false, castMemberIds: ["x"] }), ["x"]);
  assert.deepEqual(shotCastCharacterIds({ includeCharacter: true }), []);
});
