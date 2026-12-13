/**
 * The Items tab must describe what actually happens to an item.
 *
 * Its copy told producers that items are "cast into any project", that style
 * cards become "a project-wide prompt contract when cast", and that "prop cards
 * attach to shots via 🎭 assets". #57 deleted all of that on 2026-08-19: the
 * Items tab is gone from the Caster, `shot.designAssetIds` has no writer, and
 * the shot-assets / project-items / legacy-design-assets blockers were removed
 * from the keyframe policy as structurally unfireable rather than relaxed.
 *
 * A prop is prompt words now. The tab is a reference shelf, and saying so is
 * the difference between a producer typing a prop into a prompt and hunting for
 * a 🎭 assets control that does not exist.
 *
 * Whether the tab survives at all is an open product question on #57. This test
 * asserts only that its copy is honest in the meantime.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const read = (f) => fs.readFile(path.join(process.cwd(), f), "utf8");

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("the Items tab does not advertise an attachment surface that was deleted", async () => {
  const source = stripComments(await read("components/item-library.tsx"));

  assert.doesNotMatch(
    source,
    /cast into any project/,
    "items are not cast into a project any more",
  );
  assert.doesNotMatch(
    source,
    /attach to shots via/,
    "and prop cards do not attach to shots -- that control is gone",
  );
  assert.match(
    source,
    /prompt/i,
    "the copy must point the producer at the thing that DOES work: naming the prop in a prompt",
  );
});

test("the claim it now makes is the one the tree supports", async () => {
  /*
   * Asserted against the deletion rather than the copy, so this fails if items
   * ever become attachable again and the copy is left behind -- the same rot in
   * the opposite direction.
   */
  const caster = stripComments(await read("components/cast/caster.tsx"));
  assert.doesNotMatch(
    caster,
    /designAssetIds/,
    "the Caster must still have no item-writing path; if it regains one, the Items copy has to change back",
  );

  const policy = await read("lib/projects/project-keyframe-plain-policy.ts");
  assert.match(
    policy,
    /STRUCTURALLY UNFIREABLE/,
    "the blockers must still be recorded as removed-because-unreachable, not merely relaxed",
  );
});

test("the attachment fields are gone, and nothing stored needed them", async () => {
  /*
   * INVERTED 2026-08-24, when #57 finished.
   *
   * This asserted the opposite -- that prompt.ts must STILL read stored item ids,
   * because "readers outlive writers on this project by design". That principle
   * is real and protects PRODUCER DATA: a stored record must keep loading after
   * its writer is removed.
   *
   * It does not apply here, and the reason is countable rather than a judgement.
   * When the fields were deleted the store held 0 shots with `designAssetIds`,
   * 0 projects with `itemIds`, 0 with `designAssets`, 0 with `sceneLocations`
   * and 0 with a `location`. There was no reader to outlive, because there was
   * nothing written to read. Keeping a parser for a shape no record has is not
   * compatibility, it is the residue this repo keeps having to re-diagnose.
   *
   * If a stored record HAD carried one, the right move would have been the other
   * one: keep the parser, drop the writer. That is what the snapshot's
   * eligibility keys did -- they stayed as constants so every stored receipt
   * keeps parsing under one parser.
   */
  const types = stripComments(await read("lib/projects/types.ts"));
  for (const gone of ["designAssetIds", "itemIds", "sceneLocations"]) {
    assert.ok(
      !new RegExp(`\\n\\s*${gone}\\??:`).test(types),
      `${gone} must be gone from the Project/Shot types, not merely unwritten`,
    );
  }

  /*
   * And the snapshot keys are the counter-example that proves the rule: they
   * STAY, as constants, because stored receipts carry them.
   */
  const snapshot = await read("lib/projects/project-keyframe-workflow-package-snapshot.ts");
  assert.match(
    snapshot,
    /projectItemIds/,
    "the receipt must keep ASSERTING no items were attached; silence is weaker evidence",
  );
});
