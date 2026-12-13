/** THE ACTIVITY FEED IN THE ARTIST'S WORDS (owner, 2026-12-05: Advanced "never updated"). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { activityWords } from "@/lib/director/activity-words";

test("the feed's record lines are said plainly, and a line it does not know is kept as written", () => {
  assert.equal(activityWords("Planning pass done · film-scenes · draft v1"), "The Director wrote your scenes.");
  assert.equal(activityWords("Planning pass queued · film-design-angles"), "The Director started on your new angles.");
  assert.equal(activityWords("Accepted · film-design-props · v2"), "You accepted your props.");
  assert.equal(activityWords("Accepted · film-design-place · fjord-of-sildal-in-spring · v3"), "You accepted Fjord of sildal in spring.");
  assert.equal(activityWords("Planning pass failed · film-blocking · scene-1 · No usable answer in 3 attempts"), "The Director could not finish your blocking for Scene 1: No usable answer in 3 attempts");
  assert.equal(activityWords("Read where things stand in Fjord of Sildal in spring's picture: 2 of 2 found, in 128 s"), "Looked at Fjord of Sildal in spring's picture: found 2 of 2 things to stand at.");
  assert.equal(activityWords("Shots reordered on the timeline."), "Shots reordered on the timeline.");
});

/* Owner's Advanced screenshot, 2026-12-07: "You accepted your shot list for Scene 1e387678b85ff19b148a4b97336c58e275026a814e7ea9717d1aed7dcf6c87b8-1." */
test("a Film scene keyed by its source hash is said as its number", () => {
  const key = "scene-1e387678b85ff19b148a4b97336c58e275026a814e7ea9717d1aed7dcf6c87b8-1";
  assert.equal(activityWords(`Accepted · film-shots · ${key} · v5`), "You accepted your shot list for Scene 1.");
  assert.equal(activityWords(`Planning pass done · film-shots · ${key}`), "The Director wrote your shot list for Scene 1.");
  assert.equal(activityWords("Accepted · film-design-place · scene-garden · v1"), "You accepted Scene garden.", "a slug that only begins with scene is a name");
});
