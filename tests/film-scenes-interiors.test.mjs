/**
 * SCENE-INSIDE-OUT AND SCENE-PASSAGE (film-scenes@4, owner decision C, 2026-11-23): the scene timing gives every moment
 * its place, so an inside moment set at a place under open sky is held there, before any shot's words exist.
 *
 * The fixture is take 7 itself, read by GET from the Spark (`fixtures/film-take7-interiors.json`): its accepted timing
 * (film-scenes@3, one story unit of 40 shots in four scenes) and its four accepted places, all designed "exterior". Its
 * shots 38-40 were timed "Close of Bandwidth opening the door, marking the transition from cold exterior to interior.",
 * "Bandwidth steps inside, the warm glow of the interior welcoming her into the space." and "Wide of the interior with
 * fireplace light, holding her stillness as the year's journey concludes." on the winter hillside; their stills drew a
 * doorway around her and their clips a room nobody designed, and two fires on the snow (INSIDE-OUT, take 7).
 *
 * Held:
 *  - exactly those three slots are blocked, and nothing else in the timing;
 *  - the same intentions at an interior place raise nothing; a place designed before `setting` says nothing;
 *  - with an inside joined to the hillside by a passage, the message names it and its door;
 *  - a scene that moves from the hillside into the inside with no passage between them is reported as a cut;
 *  - the stage's own check carries it (a deliberate mutation that drops the check fails this file);
 *  - the recorded film-scenes@3 timing validates and recompiles byte for byte.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { filmSceneInteriorFindings } from "@/lib/projects/planning/film-shot-render-checks";
import { validateFilmScenePlanSource } from "@/lib/projects/planning/film-plan";
import { filmScenePlanMessages, FILM_SCENES_ACTION_INSTRUCTION, FILM_SCENES_SETS_INSTRUCTION } from "@/lib/projects/planning/prompts/film-plan";
import { filmPlanFixture } from "./film-plan-fixture.mjs";
import { planningJsonValue, planningSha } from "@/lib/projects/planning/staleness";

const { filmSceneStage } = await import("@/lib/projects/planning/stages/film-plan");
const fx = JSON.parse(readFileSync(new URL("./fixtures/film-take7-interiors.json", import.meta.url), "utf8"));
const TIMING = fx.scenes.content;
const PLACES = Object.values(fx.places).map((row) => row.content);
const VISTA = PLACES.find((place) => place.id === "winter-cabin-vista");
/** The inside of the cabin, as a film@8 design would give it: its own picture, and the door it is entered by. */
const ROOM = { id: "cabin-room", name: "Cabin Room", kind: "built", setting: "interior", paragraph: "A single timber room with a stone fireplace, a small kitchen corner and a heavy wooden door to the snow.",
  furniture: ["heavy wooden door", "stone fireplace", "small kitchen corner"], practicalLights: ["stone fireplace"], timeOfDay: "twilight", paletteGroupId: VISTA.paletteGroupId, surfaces: ["dry"],
  allowedSceneIds: VISTA.allowedSceneIds, facets: [], passages: [{ placeId: "winter-cabin-vista", through: "heavy wooden door" }] };
const blocks = (findings) => findings.filter((row) => row.code === "SCENE-INSIDE-OUT");

test("take 7's timing: the three shots that go into the cabin are blocked at the hillside, and nothing else", () => {
  assert.equal(VISTA.setting, "exterior", "the fixture is the place as designed");
  assert.deepEqual(TIMING.scenes[0].slots.slice(37).map((slot) => [slot.slot, slot.placeId]), [[37, "winter-cabin-vista"], [38, "winter-cabin-vista"], [39, "winter-cabin-vista"]]);
  const found = blocks(filmSceneInteriorFindings(TIMING, PLACES));
  assert.deepEqual(found.map((row) => [row.path, row.match, row.severity]), [
    ["scenes[0].slots[37].intention", "interior", "block"],
    ["scenes[0].slots[38].intention", "interior", "block"],
    ["scenes[0].slots[39].intention", "interior", "block"],
  ]);
  assert.match(found[1].message, /^Shot 39 of scene 1 is set at Winter Cabin Vista, but its intention is inside \("interior"\)\. Winter Cabin Vista is outdoors, its picture cannot become the room behind its door, and this film has no inside for it\. End the scene at the door and say so in the intention, or give the inside its own place in the look\.$/);
  assert.deepEqual(filmSceneInteriorFindings(TIMING, PLACES).filter((row) => row.code === "SCENE-PASSAGE"), [], "each of take 7's scenes is one place");
});

test("the same intentions at an inside, or at a place designed before setting, are not read", () => {
  const { setting: _setting, ...undeclared } = VISTA;
  for (const vista of [{ ...VISTA, setting: "interior" }, undeclared]) {
    assert.deepEqual(blocks(filmSceneInteriorFindings(TIMING, PLACES.map((place) => place.id === VISTA.id ? vista : place))), [], vista.setting ?? "no setting");
  }
});

test("with an inside joined to the hillside by a passage, the message names it and the door it is reached through", () => {
  const places = [...PLACES.map((place) => place.id === VISTA.id ? { ...VISTA, passages: [{ placeId: "cabin-room", through: "heavy wooden door" }] } : place), ROOM];
  const found = blocks(filmSceneInteriorFindings(TIMING, places));
  assert.equal(found.length, 3, "the block stands: a moment inside is still not set at the hillside");
  assert.match(found[2].message, /Winter Cabin Vista is outdoors, and its picture cannot become the room behind its door\. Cabin Room is that inside, through the heavy wooden door: set the moment there, in the shots after the one that goes through the heavy wooden door\.$/);
  /* The inside's own passage back out connects them too: the door may be named on one side only. */
  assert.match(blocks(filmSceneInteriorFindings(TIMING, [...PLACES, ROOM]))[0].message, /Cabin Room is that inside, through the heavy wooden door/);
});

test("a scene that moves from the hillside into the inside with no passage between them plays as a cut, and is reported", () => {
  const moved = structuredClone(TIMING);
  for (const slot of moved.scenes[0].slots.slice(38)) slot.placeId = "cabin-room";
  const unjoined = { ...ROOM, passages: [] };
  const passage = filmSceneInteriorFindings(moved, [...PLACES, unjoined]).filter((row) => row.code === "SCENE-PASSAGE");
  assert.deepEqual(passage.map((row) => [row.path, row.match, row.severity]), [["scenes[0].sequences[3]", "winter-cabin-vista > cabin-room", "report"]]);
  assert.match(passage[0].message, /^The scene "Winter Arrival" moves from Winter Cabin Vista to Cabin Room between shots 38 and 39, and no passage leads from one into the other, so it plays as a cut, not a walk through a door\./);
  assert.deepEqual(filmSceneInteriorFindings(moved, [...PLACES, ROOM]).filter((row) => row.code === "SCENE-PASSAGE"), [], "joined by the cabin's door: one continuous move");
  /* Moved inside, the room's own words stand; the one shot still outside still names the interior. */
  assert.deepEqual(blocks(filmSceneInteriorFindings(moved, [...PLACES, ROOM])).map((row) => row.path), ["scenes[0].slots[37].intention"]);
});

/*
 * Owner, 2026-12-06, on the four-seasons shot list: "seems alot of standing... no real actions no real life movement... like
 * she stands and throws a rock skipping it across the water". The timing had been told that a long hold is "a person
 * standing, sitting, looking or listening"; it is now told to stage a quiet moment through a physical action (film-scenes@8).
 */
test("the timing stages quiet moments through a physical action, and no longer offers standing and looking as what a hold is for", () => {
  const text = filmScenePlanMessages(filmPlanFixture(), null)[1].content;
  assert.ok(text.includes(FILM_SCENES_ACTION_INSTRUCTION), "the timing is told to show what the person does");
  assert.ok(!text.includes("a person standing, sitting, looking or listening, or walking"), "the old hold that produced sixteen shots of her standing is gone");
  assert.ok(text.includes("staging a moment through a physical action, below, shows an event; it does not invent one"), "staging is not inventing a source event");
  /* film-scenes@9 (owner, 2026-12-07): no shot is left for a person only standing or looking. */
  assert.ok(text.includes("Every shot with a person in it has them walking through the place or doing something visible with it"), "every shot with her in it has her acting");
  assert.ok(!text.includes("at most one shot is a person only standing"), "@8's one standing shot a scene is gone");
});

test("the timing stage's check carries SCENE-INSIDE-OUT and SCENE-PASSAGE beside FILM-TIMING", () => {
  assert.equal(filmSceneStage.passVersion, "film-scenes@9");
  const material = { places: PLACES };
  const { findings } = filmSceneStage.check(TIMING, material);
  assert.deepEqual(blocks(findings).map((row) => `${row.code}:${row.severity}:${row.path}`),
    ["SCENE-INSIDE-OUT:block:scenes[0].slots[37].intention", "SCENE-INSIDE-OUT:block:scenes[0].slots[38].intention", "SCENE-INSIDE-OUT:block:scenes[0].slots[39].intention"]);
});

test("take 7's recorded film-scenes@3 timing validates and recompiles byte for byte", () => {
  assert.equal(fx.scenes.passVersion, "film-scenes@3#request-guidance@1");
  assert.equal(planningSha(planningJsonValue(TIMING)), fx.scenes.contentSha);
  const material = { notes: fx.notes.content.notes, clock: TIMING.clock, castPolicy: TIMING.castPolicy, places: PLACES };
  const read = validateFilmScenePlanSource(TIMING, material);
  assert.equal(read.ok, true, read.error);
  assert.equal(planningSha(planningJsonValue(read.value)), fx.scenes.contentSha);
  assert.equal(filmSceneStage.validate(TIMING), null);
});

test("the timing is told each place's setting and passages, and that an inside moment happens at an inside", () => {
  const m = filmPlanFixture();
  m.places = [{ ...m.places[0], setting: "interior", passages: [] }, { ...m.places[0], id: "yard", name: "Yard", setting: "exterior", passages: [{ placeId: "hall", through: "steel door" }] }];
  const text = filmScenePlanMessages(m, null)[1].content;
  const line = text.split("\n").find((entry) => entry.startsWith("PLACES_JSON: "));
  assert.deepEqual(JSON.parse(line.slice("PLACES_JSON: ".length)), [
    { id: "hall", name: "Hall", setting: "interior", passages: [] },
    { id: "yard", name: "Yard", setting: "exterior", passages: [{ placeId: "hall", through: "steel door" }] }]);
  assert.ok(text.includes(FILM_SCENES_SETS_INSTRUCTION));
  assert.match(FILM_SCENES_SETS_INSTRUCTION, /A moment inside a building happens at an interior place, never at an exterior one/);
  /* A place designed before setting reads as null, never guessed. */
  const older = filmPlanFixture();
  assert.deepEqual(JSON.parse(filmScenePlanMessages(older, null)[1].content.split("\n").find((entry) => entry.startsWith("PLACES_JSON: ")).slice("PLACES_JSON: ".length)),
    [{ id: "hall", name: "Hall", setting: null, passages: [] }]);
});
