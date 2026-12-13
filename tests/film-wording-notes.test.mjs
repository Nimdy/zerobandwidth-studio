/**
 * A NOTE ABOUT WORDING NEVER STOPS THE ARTIST (owner, 2026-12-04, of a place held because its water was "holding a smooth
 * sheet": "a NEW user is going to think [what,] how did I break something"). Real problems still do.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { planningFindingStops } = await import("@/lib/projects/planning/finding-stops");
const { lintPlanningProse } = await import("@/lib/projects/planning/planning-findings");

/* The owner's film, Fjord of Sildal in fall, version 1: both sentences were read as hands. */
const OWNERS = ["A wide coastal inlet stretches beneath a pale sky, its surface holding a smooth sheet of sky blue water that mirrors the low horizon.",
  "The shallow inlet holds a glassy sheet of sky blue water that reflects the low horizon in clear detail."];
const hands = (text) => lintPlanningProse([{ path: "paragraph", text, renderBound: true }], { names: [], noPeople: true, emptyPlace: true, noFraming: true, surfaceWordsAllowed: true }).filter((finding) => finding.code === "HANDS").length;

test("a place's words that name nobody have no hands in them; a person in them still does", () => {
  for (const text of OWNERS) assert.equal(hands(text), 0, text);
  assert.equal(hands("She stands by the inlet, holding a lantern."), 1);
  assert.equal(hands("A dancer on the ledge holds a lantern."), 1);
  assert.equal(hands("The inlet is still. A hand grips the rail."), 1, "a hand that is named is one, wherever it is");
});

test("a block stops, a name in every picture's words stops, the plan contradicting its picture stops; a wording note does not", () => {
  const stops = (code, severity) => planningFindingStops({ code, severity, path: "paragraph", message: "m" });
  for (const code of ["HANDS", "MUSICWORD", "SIMILE", "W5", "S7"]) assert.equal(stops(code, "gate"), false, code);
  for (const code of ["RENDER-NAME", "W22", "PLACE-PICTURE-TIME", "ANGLE-TARGET", "A-NEW-CHECK"]) assert.equal(stops(code, "gate"), true, code);
  assert.equal(stops("HANDS", "block"), true);
  assert.equal(stops("RENDER-NAME", "report"), false);
  assert.equal(planningFindingStops(null), false);
});
