/**
 * THE EVENT WORDS ARE HELD TO WHAT RENDERED (the set-piece design, 2026-09-26).
 *
 * Every rule a set piece's words are held to (`lintEventWords`: the prose
 * checks every render-bound field gets, and the event's own) must pass the
 * words that measured well: the 24 Worlds Lab night-1 event edits and bridge
 * motions (24/24 continuous transformations at 8 s) and E3, Love Has a Shape
 * #3's own room with one event added (continuous on two seeds). A rule that
 * refuses measured-good words teaches the Director away from the one recipe
 * that worked; the stopped track's sentence-wide RING-AIR refused five of them.
 *
 * And each rule catches the slip it was written for, planted as ONE clause in
 * a clean text. `measuredDefect` in the fixture is the one clause a render
 * showed failing (the city vortex's windows stayed lit), which the removal
 * rule must catch.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const findings = await import("@/lib/projects/planning/planning-findings");
const fixture = JSON.parse(readFileSync(new URL("./fixtures/recipe-event-texts.json", import.meta.url), "utf8"));

/* The Worlds figures are dressed by their words (a red coat), which Director mode would refuse (D5); every other rule is held. */
const OPTIONS = Object.freeze({ names: [], surfaceWordsAllowed: true, openFrame: true, wardrobeAllowed: true });

function lint(row, overrides = {}) {
  const edit = overrides.edit ?? row.edit;
  const motion = overrides.motion ?? row.motion;
  return findings.lintEventWords([
    { path: "change", text: edit, kind: "change" },
    { path: "motion", text: motion, kind: "motion" },
  ], OPTIONS);
}

const row = (id) => fixture.worlds.find((entry) => entry.id === id);

test("the 24 Worlds event texts and E3 pass every event rule clean; the vortex's ignored removal is the one finding", () => {
  assert.equal(fixture.worlds.length, 25);
  for (const entry of fixture.worlds) {
    const codes = [...new Set(lint(entry).map((finding) => finding.code))].sort();
    assert.deepEqual(codes, entry.measuredDefect?.codes ?? [], `${entry.id}: ${JSON.stringify(lint(entry).map((f) => [f.code, f.match]))}`);
  }
});

/* One clause each, planted into a clean text: [rule, the text it goes into, from, to]. */
const PLANTED = [
  ["CRACKS", "leviathan-fog", "edit", "one round eye burning white", "glowing cracks running across its body"],
  ["SIMILE", "leviathan-fog", "edit", "its tail still in the water", "its tail trailing like a comet"],
  ["RING-AIR", "leviathan-fog", "edit", "flat rings of violet light spread across the black water around it", "rings of violet light pulse out through the air around it"],
  ["NAME-CLASH", "e3-love3-wheel-bay", "edit", "the wheel head of the chrome potter's wheel", "the hub of the spinning wheel"],
  ["MUSICWORD", "leviathan-fog", "motion", "the figure's coat stirs in the wind", "the water shakes with the bass"],
  ["EVENT-REMOVAL", "leviathan-fog", "edit", "one round eye burning white", "every window on the far shore is now dark"],
  ["EVENT-CAMERA", "leviathan-fog", "motion", "the figure's coat stirs in the wind", "the camera tilts up to follow it"],
  ["EVENT-RELATION", "leviathan-fog", "edit", "beyond the end of the pier", "above what stands at the end of the pier"],
  ["GRAIN", "leviathan-fog", "edit", "its tail still in the water", "its tail still in the water, fine film grain over everything"],
  ["REF", "leviathan-fog", "edit", "A colossal whale made of", "Use Image 1 and draw a colossal whale made of"],
  ["EVENT-BODY", "leviathan-fog", "motion", "the figure's coat stirs in the wind", "the figure turns and runs back along the pier"],
];

for (const [code, id, field, from, to] of PLANTED) {
  test(`a planted ${code} is caught in words that were otherwise clean`, () => {
    const entry = row(id);
    assert.ok(entry[field].includes(from), `the plant's anchor is in ${id}.${field}`);
    assert.deepEqual(lint(entry).map((finding) => finding.code), [], "clean before the plant");
    const planted = lint(entry, { [field]: entry[field].replace(from, to) });
    assert.ok(planted.some((finding) => finding.code === code), `${code}: ${JSON.stringify(planted.map((f) => [f.code, f.match]))}`);
  });
}

test("the event change must say what it is NOW, and asks once", () => {
  const entry = row("leviathan-fog");
  const without = lint(entry, { edit: entry.edit.replace(" now rises", " rises") });
  const now = without.find((finding) => finding.code === "EVENT-NOW");
  assert.ok(now, JSON.stringify(without));
  assert.equal(now.retake, "once");
});

test("the refinements hold their measured cases: a ring flat on a floor, a thing that touches the ground, a drop of rain, light from beneath the salt, a clause-ending colon", () => {
  assert.deepEqual(findings.ringsInAirIn("Rings of pink light roll out across the concrete floor, and shards of clay hang in the air around it."), []);
  assert.deepEqual(findings.ringsInAirIn("Rings of light pulse out through the air."), ["rings ... through the air"]);
  assert.deepEqual(findings.ringsInAirIn("A ring of light hovers around her."), ["ring ... around her"]);
  assert.deepEqual(findings.musicWordsIn("each drop catching teal light"), []);
  assert.deepEqual(findings.musicWordsIn("the light bursts on the drop"), ["the drop"]);
  assert.deepEqual(findings.colonLabelsIn("The field is now lined with fire: tall columns of flame."), []);
  assert.deepEqual(findings.colonLabelsIn("Cold light: a single beam across the hall."), ["Cold light:"]);
  assert.deepEqual(findings.heldLightIn("violet light glows up from beneath the salt", { openFrame: true }), []);
  assert.deepEqual(findings.heldLightIn("violet light glows up from beneath the salt"), ["from beneath"], "near a face it is still a phone");
  const hands = (text) => findings.lintPlanningProse([{ path: "x", text, renderBound: true }]).filter((f) => f.code === "HANDS").map((f) => f.match);
  assert.deepEqual(hands("Where it touches the ground a flat ring of green light bursts outward."), []);
  assert.deepEqual(hands("She touches the rail."), ["touches"]);
});

test("grain from the artist's own style entry is reported, never retaken; from the Director it is a gate", () => {
  const field = [{ path: "finish", text: "Ink on paper, fine film grain.", renderBound: true }];
  const director = findings.lintPlanningProse(field).find((finding) => finding.code === "GRAIN");
  assert.equal(director.severity, "gate");
  const artist = findings.lintPlanningProse(field, { artistWords: true }).find((finding) => finding.code === "GRAIN");
  assert.equal(artist.severity, "report");
  assert.equal(artist.retake, "never");
  assert.deepEqual(findings.grainWordsIn("a calm face rising from the same clay, the same colour and grain"), [], "a material's grain is no film grain");
});

/*
 * TALK ABOUT THE INPUTS IN AN EVENT IS A BLOCK (review of 82b624d5). An
 * event's words are bound unattended -- the change and keeps into the
 * landing's Event Edit, the motion and after into clips -- so a gate, which
 * is accepted in one click after its retake, is not enough; and "the
 * reference image" and "Picture 1's" are talk about the inputs as surely as
 * "Image 1" is.
 */
test("a reference to the inputs in an event's change, keeps, motion or after is a BLOCK, in every spelling", () => {
  const entry = row("leviathan-fog");
  for (const [field, text] of [
    ["change", entry.edit.replace("A colossal whale made of", "The whale from the reference image, made of")],
    ["change", entry.edit.replace("A colossal whale made of", "Picture 1's whale, made of")],
    ["keep", "the pier in image two"],
    ["motion", `${entry.motion} The figure from Image 1 watches.`],
    ["after", "The light from the first picture keeps pulsing."],
  ]) {
    const found = findings.lintEventWords([{ path: field, text, kind: field }], OPTIONS).filter((finding) => finding.code === "REF");
    assert.equal(found.length, 1, `${field}: ${text}`);
    assert.equal(found[0].severity, "block", `${field}: ${text}`);
  }
  /* Elsewhere a REF stays what it was: a gate on a render-bound field. */
  const plain = findings.lintPlanningProse([{ path: "words", text: "The whale from the reference image.", renderBound: true }]).find((finding) => finding.code === "REF");
  assert.equal(plain.severity, "gate");
});
