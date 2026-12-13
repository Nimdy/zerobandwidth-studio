/**
 * The storyboard importer, and the one Shot it must never mint.
 *
 * There was no test file for this module. That is how `inferMethod` kept
 * returning `"lipsync"` for a performance shot long after the lane that could
 * render lip-sync was deleted.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { bridgeStoryboardShots, parseStoryboard } from "@/lib/projects/storyboard";

test("no importer can mint a Shot the render lane refuses", async () => {
  /*
   * THE DEFECT. `inferMethod` matched /sings?|singing|performance|lip-sync/ and
   * returned `"lipsync"`. Lip-sync ran on WAN 2.2 S2V, whose template was deleted
   * on 2026-08-18, and admission refuses the method under
   * `PUBLIC_ALPHA_LEGACY_MOTION_ENABLED = false`. So importing a board that said
   * "she sings to camera" produced a Shot that looked ordinary and 409'd the
   * moment the producer pressed Generate.
   *
   * `bridgeStoryboardShots` forced "motion" only when the project had NO audio,
   * so a music-video project with a track slipped through. Both sibling importers
   * already hard-coded "motion"; this one was missed.
   *
   * Asserted over the exact vocabulary that used to trigger it, and over the
   * bridge in both directions, so the hole cannot reopen on either side.
   */
  // The importer's own timeline syntax: `## MM:SS-MM:SS - Title`, then a block.
  const performanceBoard = [
    "## 00:00-00:08 - Streetlight",
    "she sings directly to camera under the streetlight",
    "",
    "## 00:08-00:16 - Rooftop",
    "singing into the wind on the rooftop",
    "",
    "## 00:16-00:24 - Band",
    "performance shot, full band, wide",
    "",
    "## 00:24-00:32 - Neon",
    "lip-sync close-up, neon reflections",
    "",
    "## 00:32-00:40 - Insert",
    "lip sync insert",
  ].join("\n");

  const parsed = parseStoryboard(performanceBoard);
  assert.ok(parsed.shots.length > 0, "the fixture must actually produce shots");
  for (const shot of parsed.shots) {
    assert.equal(shot.method, "motion", `"${shot.prompt.slice(0, 40)}" minted ${shot.method}`);
  }

  for (const hasAudio of [true, false]) {
    for (const kind of ["music-video", "visual"]) {
      const bridged = bridgeStoryboardShots(parsed.shots, { hasAudio, kind });
      for (const shot of bridged) {
        assert.equal(shot.method, "motion", `hasAudio=${hasAudio} kind=${kind}`);
      }
    }
  }
});

test("a shot with a person in it and nobody named is REPORTED, not silently uncast", async () => {
  /*
   * The silent shape: `featuresCharacter` is set either by a NAME matching the
   * project's library or by the prose heuristic. When prose says somebody is
   * present and no name matched, the shot is built with a person in it and an
   * empty cast, and nothing said so -- the same failure that had a producer bind
   * cast by hand 24 times over, only quieter, because the shot looks finished.
   */
  const board = [
    "## 0:00-0:12 - Alone at the window",
    "She stands at the window watching the rain, her face lit from the street below.",
    "",
    "## 0:12-0:24 - The empty room",
    "Dust turns in a shaft of light. Nothing moves.",
  ].join("\n");

  const parsed = parseStoryboard(board, { characters: [] });
  const peopled = parsed.shots.filter((shot) => shot.featuresCharacter);
  assert.ok(peopled.length >= 1, "the window row must read as having a person in it");
  assert.ok(
    peopled.every((shot) => shot.castMemberIds.length === 0),
    "an empty library can cast nobody, which is the precondition for the warning",
  );

  const warning = parsed.warnings.find((text) => /uncast/.test(text));
  assert.ok(warning, `expected an uncast warning, got: ${JSON.stringify(parsed.warnings)}`);
  assert.match(warning, /name nobody in this project's character library/);
  assert.match(warning, /Alone at the window/, "the warning must name rows, not just count them");
});

test("naming somebody in the library casts them and raises no uncast warning", async () => {
  // The other half: the warning must not fire when the import worked. A guard
  // that cries on success gets ignored on failure.
  const board = [
    "## 0:00-0:12 - Bandwidth at the window",
    "Bandwidth stands at the window watching the rain.",
  ].join("\n");

  const parsed = parseStoryboard(board, {
    characters: [{ id: "char-bandwidth", name: "Bandwidth" }],
  });
  assert.deepEqual(
    parsed.shots.map((shot) => shot.castMemberIds),
    parsed.shots.map(() => ["char-bandwidth"]),
    "a named library character must be cast",
  );
  assert.equal(
    parsed.warnings.find((text) => /uncast/.test(text)),
    undefined,
    "a successful cast match must not warn",
  );
});

test("an unpeopled board raises no uncast warning at all", async () => {
  // A landscape board is legitimately castless; warning on it would train the
  // producer to ignore the channel.
  const parsed = parseStoryboard(
    ["## 0:00-0:12 - The empty room", "Dust turns in a shaft of light. Nothing moves."].join("\n"),
    { characters: [] },
  );
  assert.equal(parsed.warnings.find((text) => /uncast/.test(text)), undefined);
});
