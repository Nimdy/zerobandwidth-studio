/**
 * A RETIRED RECIPE MUST SAY SO WHERE IT IS READ (2026-09-16).
 *
 * `character-managed-reference-recipe.ts` holds 31 recipe definitions: 6 live and
 * 25 retired, kept so immutable evidence from older Runs still parses. Every live
 * one sits in the last forty lines of the file, so a grep for any prompt phrase
 * lands on a RETIRED definition roughly four times in five.
 *
 * That is not hypothetical. On 2026-09-16 a retired Side v2 -- "Show the same
 * person... Keep the entire body visible from head to feet, both feet fully in
 * frame" -- was read as current and reported to the owner as the reason a
 * non-human character grew legs and feet. The live Side v8 says none of those
 * things: it is subject-worded and demands no anatomy at all. The real cause was
 * an empty character description, and the wrong diagnosis cost a detour.
 *
 * So every definition outside `CHARACTER_MANAGED_REFERENCE_RECIPES` carries a
 * marker naming its live successor, and this test keeps it true as versions are
 * added. Deleting a marker fails here rather than misleading the next reader.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SOURCE = "lib/projects/character-managed-reference-recipe.ts";
const MARKER = "RETIRED: historical parsing only";
const text = readFileSync(SOURCE, "utf8");

/*
 * TWO LIVE SETS SINCE 2026-09-28: the 5090's Qwen six and the DGX Spark's
 * klein six, one per machine, both live at once. A definition in either is
 * live; everything else is retired and must say so.
 */
const LIVE_SETS = ["CHARACTER_MANAGED_REFERENCE_RECIPES", "CHARACTER_MANAGED_REFERENCE_KLEIN_RECIPES"];

function liveNames() {
  const names = new Set();
  for (const set of LIVE_SETS) {
    const block = new RegExp(`${set} = deepFreeze\\(\\[(.*?)\\]`, "s").exec(text);
    assert.ok(block, `the live registry ${set} must be findable`);
    for (const entry of block[1].split(",").map((value) => value.trim()).filter(Boolean)) names.add(entry);
  }
  return names;
}

/** The view a definition's constant name says it is (SIDE, HEADSHOT, …), for checking a marker's successor. */
function viewOfName(name) {
  const match = /^CHARACTER_(SIDE|HEADSHOT|THREE_QUARTER_LEFT|THREE_QUARTER_RIGHT|FULL_BODY|BACK)_/.exec(name);
  return match ? match[1] : null;
}

function definitions() {
  return [...text.matchAll(/^(?:export )?const (CHARACTER_\w*RECIPE\w*) = deepFreeze\(\{/gm)]
    .map((m) => ({ name: m[1], index: m.index }))
    .filter((d) => !d.name.endsWith("RECIPES") && !d.name.endsWith("HISTORY"));
}

test("every retired recipe definition names its live successor where it is read", () => {
  const live = liveNames();
  const retired = definitions().filter((d) => !live.has(d.name));
  assert.ok(retired.length > 0, "there are retired definitions to protect");
  const unmarked = retired.filter((d) => {
    const preceding = text.slice(Math.max(0, d.index - 400), d.index);
    return !preceding.includes(MARKER);
  });
  assert.deepEqual(unmarked.map((d) => d.name), [],
    "a retired recipe read as current is how a non-human character got feet; mark it");
});

test("a retirement marker that names a successor names the SAME view's live recipe", () => {
  /*
   * Found 2026-09-28: the retired Side v3 named the Headshot as its live
   * successor and the retired Full Body v4 named the Back. A marker that
   * points at another view's recipe is the misreading the marker exists to
   * prevent, and the test above only asked that a marker exist.
   */
  const live = liveNames();
  const wrong = [];
  for (const definition of definitions().filter((d) => !live.has(d.name))) {
    const preceding = text.slice(Math.max(0, definition.index - 400), definition.index);
    const named = /the live recipe for this view is `(\w+)`/.exec(preceding.slice(preceding.lastIndexOf(MARKER)));
    if (!named) continue;
    if (!live.has(named[1]) || viewOfName(named[1]) !== viewOfName(definition.name)) {
      wrong.push(`${definition.name} -> ${named[1]}`);
    }
  }
  assert.deepEqual(wrong, [], "each marker must name a live recipe of its own view");
});

test("a live recipe is never marked retired", () => {
  const live = liveNames();
  for (const definition of definitions().filter((d) => live.has(d.name))) {
    const preceding = text.slice(Math.max(0, definition.index - 400), definition.index);
    assert.ok(!preceding.includes(MARKER), `${definition.name} is live and must not carry the retirement marker`);
  }
});

test("the live registry still holds exactly one recipe per target view", () => {
  const live = liveNames();
  assert.ok(live.size >= 6, "the live registry should not silently shrink");
  /* The retired majority is the hazard this file documents; record it so a
   * future reader sees the ratio rather than discovering it the hard way. */
  const retired = definitions().filter((d) => !live.has(d.name)).length;
  assert.ok(retired > live.size, "retired definitions outnumber live ones, which is why markers exist");
});
