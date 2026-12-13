/**
 * A PITCH NAMES ITS PLACES THREE WAYS (2026-11-16). With the film's library in the prompt the live planner wrote a
 * scene's place as "Circuit Vault" and as the library location's id instead of the code id "circuit-vault", and every
 * one cost a repair round: three looks took 18.5 minutes. The parser reads all three as the one place they name, and
 * still refuses a place the pitch does not have.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFilmLookV1 } from "@/lib/projects/planning/film-look-types";
import { filmLookFixture } from "./film-design-fixture.mjs";

const LIBRARY_ID = "e28b8b7b-2e7c-4031-b350-05b17f466614";
function look(storyRef, frameRef) {
  const value = filmLookFixture();
  for (const pitch of value.pitches) {
    pitch.places = [{ ...pitch.places[0], name: "Circuit Vault", locationId: LIBRARY_ID }];
    pitch.story[0].placeIds = [storyRef];
    pitch.keyFrames[0].placeId = frameRef;
  }
  return value;
}

test("a scene and a frame may name their place by its code id, its name or its library location, and all read as the code id", () => {
  for (const [storyRef, frameRef] of [["circuit-vault", "circuit-vault"], ["Circuit Vault", "circuit vault"], [LIBRARY_ID, "Circuit Vault"]]) {
    const parsed = parseFilmLookV1(look(storyRef, frameRef));
    assert.ok(parsed.ok, `${storyRef} / ${frameRef}: ${parsed.ok ? "" : parsed.error}`);
    for (const pitch of parsed.value.pitches) {
      assert.deepEqual(pitch.story[0].placeIds, ["circuit-vault"]);
      assert.equal(pitch.keyFrames[0].placeId, "circuit-vault");
    }
  }
});

test("a place the pitch does not have is still refused, by any name", () => {
  for (const [storyRef, frameRef] of [["Deep Core Chamber", "circuit-vault"], ["circuit-vault", "Deep Core Chamber"], ["e3615ee1-7ac4-4657-9393-ff9c88671ff5", "circuit-vault"]]) {
    const parsed = parseFilmLookV1(look(storyRef, frameRef));
    assert.equal(parsed.ok, false, `${storyRef} / ${frameRef} must be refused`);
  }
});
