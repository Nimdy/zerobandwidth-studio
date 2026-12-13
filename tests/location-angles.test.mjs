/**
 * A location's angles are the measured ones (MEASURED_REFERENCE §8cm, §8cl, §8u, §8as, §8bo): side and closer as edits
 * of its own picture, reverse drawn from its words, never low or high, aimed at a thing and never a relation.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LOCATION_ANGLE, LOCATION_ANGLE_KINDS, composeLocationAngleInstruction, locationAngleNamesRoom, locationAngleProblem, locationAngleTargetNamedIn } from "@/lib/projects/location-angles";

test("side and closer carry §8cm's wording with the room's own thing; reverse is the clause the place lane appends", () => {
  assert.equal(composeLocationAngleInstruction({ kind: "side", toward: "dead terminal array", from: "left" }),
    "Show the same place from a different position: standing close to the left wall, looking diagonally across the floor toward the dead terminal array, which now sits in the right third of the frame.");
  assert.equal(composeLocationAngleInstruction({ kind: "side", toward: "the cracked console screen", from: "right" }),
    "Show the same place from a different position: standing close to the right wall, looking diagonally across the floor toward the cracked console screen, which now sits in the left third of the frame.");
  assert.equal(composeLocationAngleInstruction({ kind: "closer", toward: "The heavy iron gate", from: null }),
    "Show the same place from much closer to the heavy iron gate, so the heavy iron gate fills most of the frame.");
  assert.equal(composeLocationAngleInstruction({ kind: "reverse", toward: "the sealed entrance", from: null }), "Seen from the far side of the room, facing the sealed entrance.");
  assert.deepEqual(Object.fromEntries(Object.entries(LOCATION_ANGLE).map(([kind, angle]) => [kind, [angle.view, angle.method]])),
    { side: ["medium", "edit"], closer: ["detail", "edit"], reverse: ["alternate", "draw"] }, "the legacy view slots, as §8cm maps them");
});

test("what was measured to fail, a relation and camera equipment are refused with the reason", () => {
  assert.match(locationAngleProblem({ kind: "low", toward: "the gate", from: null }), /measured and does not work/);
  assert.match(locationAngleProblem({ kind: "closer", toward: "the gate from a low angle", from: null }), /low angle.*measured/);
  assert.match(locationAngleProblem({ kind: "closer", toward: "low-angle view", from: null }), /low angle.*measured/, "the hyphenated words a library description carries are the same angle");
  assert.match(locationAngleProblem({ kind: "side", toward: "a birds-eye view", from: "left" }) ?? "", /bird|measured/i);
  assert.match(locationAngleProblem({ kind: "closer", toward: "what stands above the opening frame", from: null }), /relation, not a thing/);
  assert.match(locationAngleProblem({ kind: "side", toward: "the tripod", from: "left" }), /camera equipment/);
  assert.match(locationAngleProblem({ kind: "side", toward: "the gate", from: null }), /left or the right wall/);
  /* A view whose own words say where it is seen from names no wall (a place's suggested views, 2026-12-05); without them a side still needs one. */
  assert.equal(locationAngleProblem({ kind: "side", toward: "the birch trees", from: null, words: "Show the same place from a different position: seen from the water's edge." }), null);
  assert.match(locationAngleProblem({ kind: "side", toward: "the birch trees", from: null, words: "  " }), /left or the right wall/);
  assert.equal(composeLocationAngleInstruction({ kind: "side", toward: "the birch trees", from: null, words: "x" }), "Show the same place from a different position, looking toward the birch trees.");
  assert.match(locationAngleProblem({ kind: "closer", toward: "the gate", from: "left" }), /Only a side angle/);
  assert.match(locationAngleProblem({ kind: "closer", toward: "  ", from: null }), /Name the thing/);
  assert.equal(locationAngleProblem({ kind: "reverse", toward: "the sealed entrance", from: null }), null);
  assert.throws(() => composeLocationAngleInstruction({ kind: "closer", toward: "where he was looking", from: null }), /relation/);
});

test("a target must be named, whole, in the picture's own words", () => {
  const vault = ["sealed concrete room, mirrored walls, floating binary glyphs, dead terminal array, cracked console screen"];
  assert.equal(locationAngleTargetNamedIn("the dead terminal array", vault), true);
  assert.equal(locationAngleTargetNamedIn("Mirrored Walls", vault), true);
  assert.equal(locationAngleTargetNamedIn("the terminal", vault), true);
  assert.equal(locationAngleTargetNamedIn("the iron gate", vault), false, "a thing the picture does not show cannot be found in it");
  assert.equal(locationAngleTargetNamedIn("glyph", vault), false, "whole words only");
});

/*
 * OUT IN THE OPEN (2026-11-19). The Four Seasons Film run's side views of an open blossom meadow and of a maple wood
 * each came back with a long blank wall down one side (evidence/locations/meadow-view1.png, maple-view1.png): the
 * measured words stand "close to the left wall, looking diagonally across the floor". Nothing a place records says
 * indoors or outdoors, so the caller states it.
 *
 * Break-tested 2026-11-19 on the Spark, one mutation at a time: the exterior side returning the room words, or the
 * exterior reverse keeping "of the room", fails the first test below; the setting check removed fails the third.
 */
const MEASURED = {
  side: "Show the same place from a different position: standing close to the left wall, looking diagonally across the floor toward the dead terminal array, which now sits in the right third of the frame.",
  closer: "Show the same place from much closer to the heavy iron gate, so the heavy iron gate fills most of the frame.",
  reverse: "Seen from the far side of the room, facing the sealed entrance.",
};
const INTENT = {
  side: { kind: "side", toward: "dead terminal array", from: "left" },
  closer: { kind: "closer", toward: "The heavy iron gate", from: null },
  reverse: { kind: "reverse", toward: "the sealed entrance", from: null },
};
const ROOM = /\b(?:wall|walls|floor|floors|room|rooms|ceiling|indoors|interior|corridor|hall)\b/i;
const NEGATION = /\b(?:no|not|without|never|none)\b/i;

test("an exterior, as stated, names no wall, floor or room and negates nothing; side and reverse change only the room's nouns", () => {
  assert.equal(composeLocationAngleInstruction({ kind: "side", toward: "cherry trees", from: "right", setting: "exterior" }),
    "Show the same place from a different position: seen from well to the right, looking diagonally across the ground toward the cherry trees, which now sits in the left third of the frame.");
  assert.equal(composeLocationAngleInstruction({ kind: "side", toward: "the stone bridge", from: "left", setting: "exterior" }),
    "Show the same place from a different position: seen from well to the left, looking diagonally across the ground toward the stone bridge, which now sits in the right third of the frame.");
  assert.equal(composeLocationAngleInstruction({ kind: "reverse", toward: "the wooden bench", from: null, setting: "exterior" }), "Seen from the far side, facing the wooden bench.");
  for (const kind of LOCATION_ANGLE_KINDS) {
    const words = composeLocationAngleInstruction({ ...INTENT[kind], from: kind === "side" ? "right" : null, setting: "exterior" });
    assert.doesNotMatch(words, ROOM, `${kind}: ${words}`);
    assert.doesNotMatch(words, NEGATION, `${kind}: a negation injects its word (§8w): ${words}`);
    assert.doesNotMatch(LOCATION_ANGLE[kind].plainOutdoors, ROOM, `${kind}'s plain words outdoors`);
  }
  assert.deepEqual(LOCATION_ANGLE_KINDS.filter(locationAngleNamesRoom), ["side", "reverse"], "the measured words of side and reverse stand in a room; closer's do not");
});

test("every interior, stated or not, keeps the measured words byte for byte, and closer has one wording", () => {
  for (const kind of LOCATION_ANGLE_KINDS) {
    for (const setting of [undefined, null, "interior"]) {
      assert.equal(composeLocationAngleInstruction({ ...INTENT[kind], ...(setting === undefined ? {} : { setting }) }), MEASURED[kind], `${kind} with setting ${setting}`);
    }
  }
  assert.equal(composeLocationAngleInstruction({ ...INTENT.closer, setting: "exterior" }), MEASURED.closer, "a closer names no room, so it has one wording");
  assert.match(MEASURED.side, ROOM, "the fixture is the room wording itself");
});

test("a setting is interior or exterior, and anything else is refused with the reason", () => {
  for (const setting of ["outside", "Exterior", "open", 1, true]) {
    assert.match(locationAngleProblem({ kind: "side", toward: "the cherry trees", from: "left", setting }), /"interior" \(a room\) or "exterior"/, String(setting));
  }
  assert.equal(locationAngleProblem({ kind: "side", toward: "the cherry trees", from: "left", setting: "exterior" }), null);
  assert.equal(locationAngleProblem({ kind: "side", toward: "the cherry trees", from: "left", setting: null }), null);
  assert.throws(() => composeLocationAngleInstruction({ kind: "reverse", toward: "the bench", from: null, setting: "garden" }), /interior/);
});
