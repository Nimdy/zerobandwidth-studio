/**
 * A STORY TOLD IN SEASONS SHOWS EACH ONE (owner, 2026-12-04: "there needs to be 4 scenes because this is a spring summer fall
 * winter ... a better color palette as well"). The words are that film's own story; its looks had two places for four seasons,
 * so two seasons were drawn in one palette.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { filmStorySeasons, filmSeasonFindings } = await import("@/lib/projects/planning/film-seasons");
const { filmLookGenerationSchema, filmLookAlikeFindings, filmLookSharedColoursMax } = await import("@/lib/projects/planning/film-look");
const { filmLookMessages } = await import("@/lib/projects/planning/prompts/film-look");

const STORY = "In spring, Bandwidth walks along the edge of the Fjord of Sildal. In summer, she climbs to the top of Hvervárgata Crag. In fall, she returns to the Fjord of Sildal, the trees turning red and gold. In winter, she descends to Hvervárgata Crag, and listens to the silence as snow falls steadily. Each season, Bandwidth explores a new place.";
const words = (text) => filmStorySeasons(text).map((season) => season.word);
const material = (treatment, places = []) => ({ notes: { notes: { scenes: [{ id: "scene-one" }], source: { treatment, brief: "" } } }, cast: { characters: [] }, styles: { styles: [] }, colourNames: ["amber"], library: { places, characters: [] } });

test("seasons are read from the artist's words, in order, and a verb is not a season", () => {
  assert.deepEqual(words(STORY), ["spring", "summer", "fall", "winter"]);
  assert.deepEqual(words("Spring, summer, fall, winter."), ["spring", "summer", "fall", "winter"]);
  assert.deepEqual(words("From winter through spring to summer, leaves fall and shadows fall across the snow."), ["winter", "spring", "summer"]);
  assert.deepEqual(words("She waits at the harbour one winter night."), [], "one season is a setting");
  assert.deepEqual(words(""), []);
});

test("the planner is told, and its answer has room for, a place, colours and a key frame for each season", () => {
  const ask = (entry) => filmLookMessages(entry, null)[1].content, shape = (entry) => filmLookGenerationSchema(entry).properties.pitches.items.properties;
  assert.match(ask(material(STORY)), /The source names these seasons: spring, summer, fall, winter\./);
  assert.match(ask(material(STORY)), /at most 4 colour names may appear in all three/);
  assert.deepEqual([shape(material(STORY)).keyFrames.minItems, shape(material(STORY)).places.minItems, shape(material(STORY)).palette.minItems], [4, 4, 8]);
  const plain = material("She waits at the harbour.");
  assert.doesNotMatch(ask(plain), /SEASONS:/);
  assert.match(ask(plain), /at most one colour name may appear in all three/);
  assert.deepEqual([shape(plain).keyFrames.minItems, shape(plain).places.minItems, shape(plain).palette.minItems], [1, 1, 1]);
  const bound = material(STORY, [{ locationId: "loc-1", name: "Fjord", world: null, worldLook: null, description: "", source: "picked", measuredPalette: null }]);
  assert.equal(shape(bound).places.minItems, 1, "a library place may serve two seasons");
});

test("a look with a season missing, or two seasons in one palette, is asked again once and never stops a choice", () => {
  const seasons = filmStorySeasons(STORY);
  const pitch = (rows, extra = {}) => ({ letter: "A", places: rows.map(([, place, group]) => ({ id: place, name: place, paletteGroup: group, ...extra })), keyFrames: rows.map(([title, place]) => ({ title, placeId: place })) });
  const read = (rows, extra) => filmSeasonFindings({ pitches: [pitch(rows, extra)] }, seasons);
  const own = [["Spring Return", "fjord-spring", "a"], ["Summer Peak", "crag-summer", "b"], ["Autumn Shift", "fjord-autumn", "c"], ["Winter Silence", "crag-winter", "d"]];
  assert.deepEqual(read(own), [], "autumn is fall");
  /* The owner's film: the fjord in spring and autumn, the crag in summer and winter. */
  const shared = own.map(([title], at) => [title, at % 2 ? "crag" : "fjord", at % 2 ? "warm" : "cool"]);
  const [finding] = read(shared);
  assert.deepEqual([finding.code, finding.severity, finding.retake], ["FILM-SEASONS", "gate", "once"]);
  assert.match(finding.message, /gives spring, summer, fall, winter the same colours/);
  assert.deepEqual(read(shared, { locationId: "loc" }), [], "a library place keeps its own colours");
  assert.match(read(own.slice(0, 3))[0].message, /no key frame for winter/);
  assert.deepEqual(filmSeasonFindings({ pitches: [pitch(own.slice(0, 1))] }, filmStorySeasons("In summer she remembers winter.")), [], "two may be a memory");
});

test("looks of four seasons may share a colour for each, and no more", () => {
  const look = (names) => ({ pitches: ["A", "B", "C"].map((letter) => ({ letter, places: [], palette: [...names, `own ${letter}`].map((name) => ({ name })) })) });
  const max = filmLookSharedColoursMax(filmStorySeasons(STORY));
  assert.deepEqual(filmLookAlikeFindings(look(["white", "moss", "amber", "red"]), undefined, max), []);
  assert.equal(filmLookAlikeFindings(look(["white", "moss", "amber", "red", "slate"]), undefined, max).length, 1);
  assert.equal(filmLookAlikeFindings(look(["white", "moss"]), undefined).length, 1, "any other film: one");
});

test("the story card says the film moves through its seasons, not that it is one continuous piece", async () => {
  const { filmNotesPlainLines } = await import("@/lib/director/film-next-step");
  const read = (treatment) => filmNotesPlainLines({ notes: { source: { treatment }, scenes: [{ order: 0, source: { field: "treatment", start: 0, end: treatment.length }, heading: null, dialogue: [], duration: null }] } }, 180)[0];
  assert.equal(read(STORY), "It moves through spring, summer, fall and winter. Each season gets its own place, colours and pictures.");
  assert.equal(read("She waits at the harbour."), "One scene, the whole story in one continuous piece.");
});
