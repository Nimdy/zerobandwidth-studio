/**
 * THE PLACEHOLDERS' READER (owner, 2026-11-16: "show the three placeholders and
 * load them as they complete"). Pure: partial streaming JSON in, the pitches
 * that have closed out, unvalidated, with hex looked up by name.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { filmLookFixture } from "./film-design-fixture.mjs";
import { ClosedPitchScanner, filmLookProvisionalReader, provisionalFilmPitches, readProvisionalPitches } from "@/lib/projects/planning/film-look-provisional";
import { namedColour } from "@/lib/projects/planning/named-colours";

const answer = () => {
  const look = { version: 2, pitches: filmLookFixture("scene-one").pitches.map(({ styleId: _id, styleName: _name, ...pitch }) => ({ ...pitch, styleRef: null })), chosen: null };
  look.pitches[0].title = 'A "quoted" title with } and { inside';
  look.pitches[1].palette.push({ name: "made-up glow", role: "invented", group: "warm" }, { name: "Cobalt", role: "the wire", group: "warm" });
  look.pitches[1].places[0].locationId = "picked-place";
  look.pitches[2].places[0].locationId = "another-film's-place";
  look.pitches[2].styleRef = "style-1";
  return JSON.stringify(look, null, 1);
};
const closeOf = (text, letter) => text.indexOf("}", text.indexOf("\"risks\"", text.indexOf(`"letter": "${letter}"`))) + 1;
const context = { locationIds: new Set(["picked-place"]), styles: { styles: [{ id: "s1", name: "Ink", tags: ["ink wash drawing"], styleTags: ["soft paper grain"], proof: true }] } };

test("partial answers: nothing closed, one pitch closed, two closed, all three", () => {
  const text = answer(), endA = closeOf(text, "A"), endB = closeOf(text, "B");
  assert.ok(endA > 0 && endB > endA);
  const count = (part) => new ClosedPitchScanner().push(part).length;
  assert.equal(count(""), 0); assert.equal(count("```json\n{\"version\": 2, \"pitches\": [ {\"letter\": \"A\", \"title\": \"half"), 0);
  assert.equal(count(text.slice(0, endA - 1)), 0, "a pitch one brace short of closing is not shown");
  assert.equal(count(text.slice(0, endA)), 1); assert.equal(count(text.slice(0, endB + 3)), 2); assert.equal(count(text), 3);
  const scanner = new ClosedPitchScanner();
  for (let at = 0; at <= text.length; at += 97) scanner.push(text.slice(0, at));
  assert.equal(scanner.push(text).length, 3, "incremental pushes find the same three, once each");
  assert.deepEqual(provisionalFilmPitches(scanner.push(text), context).map((pitch) => pitch.letter), ["A", "B", "C"]);
  assert.equal(new ClosedPitchScanner().push('{"version":2,"other":[{"letter":"A"}],"pitches":[]}').length, 0, "only the root pitches array holds pitches");
});

test("a closed pitch is shown with the vocabulary's hex, the style's own words, and only this film's library bindings", () => {
  const text = answer();
  const pitches = provisionalFilmPitches(new ClosedPitchScanner().push(text), context);
  assert.equal(pitches[0].title, 'A "quoted" title with } and { inside', "braces inside a string do not close a pitch");
  assert.deepEqual(pitches[1].palette, [{ name: "amber", hex: namedColour("amber").hex, role: "the lamp" }, { name: "cobalt", hex: namedColour("cobalt").hex, role: "the wire" }],
    "a colour outside the vocabulary is left out; a name in it is spelled and coloured by the table");
  assert.deepEqual(pitches[1].places, [{ name: "Hall", locationId: "picked-place" }]);
  assert.deepEqual(pitches[2].places, [{ name: "Hall", locationId: null }], "a binding outside the film's library is shown as none");
  assert.deepEqual(pitches[2].medium, { phrase: "ink wash drawing" }, "a style selector shows the artist style's own medium words");
  assert.deepEqual(pitches[0].keyFrameTitles, ["Waiting"]);
  assert.ok(pitches.every((pitch) => pitch.unvalidated === true));
  assert.deepEqual(readProvisionalPitches(pitches), pitches, "the screen's check accepts what the kit publishes");
  for (const bad of [[{ ...pitches[0], unvalidated: false }], [{ ...pitches[0], letter: "D" }], [{ ...pitches[0], palette: [{ name: "red", hex: "red", role: "" }] }], "x", [1, 2, 3, 4]]) {
    assert.equal(readProvisionalPitches(bad), null, JSON.stringify(bad).slice(0, 80));
  }
});

test("a reader belongs to one call: a new call's text starts from nothing, as the stage kit does at a retake", () => {
  const text = answer(), endB = closeOf(text, "B");
  const read = filmLookProvisionalReader({ library: { places: [{ locationId: "picked-place" }], characters: [] }, styles: context.styles });
  assert.equal(read(text.slice(0, endB)).length, 2);
  assert.equal(read("{\"version\": 2, \"pitches\": [").length, 0, "a text that does not continue the last one is a new answer");
  assert.equal(filmLookProvisionalReader({ styles: { styles: [] } })(text).length, 3);
  assert.deepEqual(provisionalFilmPitches(['{"letter":"A","title":"one"}', '{"letter":"A","title":"again"}', "{not json"]).map((pitch) => pitch.title), ["one"]);
});
