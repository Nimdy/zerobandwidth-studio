/**
 * THROUGH THE DOOR, NOT AROUND IT (film-blocking@3, owner decision C, 2026-11-23: "A character can approach a building,
 * enter it, continue through its established interior, and leave without the story or visual environment unexpectedly
 * changing"). One Director scene that moves from a yard into the room behind its door is blocked as two parts, one per
 * place; the yard's exit and the room's entry are held to the two sides of the door the places' designs record
 * (`film-design-place@8`), and the room opens on a view toward that door.
 *
 * The fixture is a two-place film built from the shared plan and design fixtures: an exterior yard and an interior room,
 * "heavy wooden door" on both sides. Held:
 *  - the right pair passes; a wrong exit or a wrong entry is a block (BLOCK-PASSAGE); a door the picture does not show
 *    is a report, since nobody can be blocked through it;
 *  - no view toward the door they come through is reported (BLOCK-ARRIVAL), unless the view looks away from it;
 *  - two places no passage joins are a cut (BLOCK-HOP, a report); a one-place scene, or two scenes, raise nothing;
 *  - each person says which way the view looks as they enter and leave (entryView, exitView): the @3 decoder asks for
 *    both, the reader takes both or neither, and a blocking made before @3 reads and re-reads byte for byte;
 *  - the blocking stage's check carries it (a deliberate mutation that drops the check fails this file);
 *  - the prompt gives each place its setting and its passages into the unit's other places.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { compileFilmScenePlan, filmDirectorScenes } from "@/lib/projects/planning/film-plan";
import { compileFilmBlockingV2, filmBlockingGenerationSchemaV2, filmMeasuredPlaces, parseFilmBlockingV2 } from "@/lib/projects/planning/film-blocking";
import { blockingPassageFindings } from "@/lib/projects/planning/film-continuity";
import { filmBlockingMessagesV2, FILM_BLOCKING_PASSAGES_INSTRUCTION, FILM_BLOCKING_VIEWS_INSTRUCTION } from "@/lib/projects/planning/prompts/film-plan";
import { planningJsonValue, planningSha } from "@/lib/projects/planning/staleness";
import { filmPlanFixture } from "./film-plan-fixture.mjs";

const { filmBlockingStage } = await import("@/lib/projects/planning/stages/film-plan");
const ok = (result) => { assert.equal(result.ok, true, result.error); return result.value; };
const refused = (result, pattern) => { assert.equal(result.ok, false, "expected a refusal"); if (pattern) assert.match(result.error, pattern); };

/** The yard and the room behind its door, each with its own picture's reading. */
function film({ passages = true, doorInRoomPicture = true } = {}) {
  const m = filmPlanFixture();
  const sceneIds = m.notes.scenes.map((scene) => scene.id);
  const base = { kind: "built", practicalLights: [], timeOfDay: "night", paletteGroupId: "warm", surfaces: ["dry"], allowedSceneIds: sceneIds, facets: [] };
  m.places = [
    { ...base, id: "yard", name: "Yard", setting: "exterior", paragraph: "A walled yard with a wooden gate and a heavy wooden door into the house.", furniture: ["wooden gate", "heavy wooden door"],
      ...(passages ? { passages: [{ placeId: "room", through: "heavy wooden door" }] } : {}) },
    { ...base, id: "room", name: "Room", setting: "interior", paragraph: "A low room with a heavy wooden door to the yard and a stone fireplace.", furniture: ["heavy wooden door", "stone fireplace"],
      ...(passages ? { passages: [{ placeId: "yard", through: "heavy wooden door" }] } : {}) },
  ];
  const proposal = { version: 1, scenes: m.notes.scenes.map((scene, at) => ({ sceneId: scene.id, intention: "He goes in.",
    timing: at === 0 ? { origin: "declared" } : { origin: "proposed", durationFrames: 303, reason: "A proposed pause." },
    sequences: [{ title: at === 0 ? "Going in" : "Inside", intention: at === 0 ? "He crosses the yard and goes in through the door." : "He waits by the fireplace.",
      slots: at === 0 ? [{ durationFrames: 150, placeId: "yard", intention: "He crosses to the door." }, { durationFrames: 151, placeId: "room", intention: "He comes in." }]
        : [{ durationFrames: 150, placeId: "room", intention: "He waits." }, { durationFrames: 153, placeId: "room", intention: "He sits." }] }] })) };
  const plan = ok(compileFilmScenePlan(proposal, m)), unit = plan.scenes[0];
  const measure = (marks) => ({ sha256: "a".repeat(64), pictureSha256: "b".repeat(64), marks });
  const readings = {
    yard: measure([{ furniture: "wooden gate", box: [100, 500, 250, 900] }, { furniture: "heavy wooden door", box: [700, 300, 800, 800] }]),
    room: measure([{ furniture: "heavy wooden door", box: doorInRoomPicture ? [100, 300, 220, 850] : null }, { furniture: "stone fireplace", box: [600, 400, 850, 800] }]),
  };
  return { m, plan, unit, ctx: { unit, directorScenes: filmDirectorScenes(plan), material: m, readings } };
}
/** The @3 answer: out of the yard by its door, into the room by its side of it, seen coming through it. */
function answer(change = () => {}) {
  const value = { version: 2, sceneId: null, scenes: [
    { axis: { a: "wooden gate", b: "heavy wooden door" }, cameraSide: "near", wide: { toward: "heavy wooden door", facetId: null }, views: [],
      cast: [{ characterId: "person-1", entry: "wooden gate", entryView: null, path: [{ slot: 0, zone: "heavy wooden door" }], exit: "heavy wooden door", exitView: "toward" }] },
    { axis: { a: "heavy wooden door", b: "stone fireplace" }, cameraSide: "near", wide: { toward: "heavy wooden door", facetId: null }, views: [],
      cast: [{ characterId: "person-1", entry: "heavy wooden door", entryView: "toward", path: [{ slot: 1, zone: "stone fireplace" }], exit: null, exitView: null }] },
  ] };
  change(value);
  return value;
}
const compiled = (f, value) => ok(compileFilmBlockingV2({ ...value, sceneId: f.unit.sceneId }, f.ctx));
const passage = (findings) => findings.filter((row) => ["BLOCK-PASSAGE", "BLOCK-ARRIVAL", "BLOCK-HOP"].includes(row.code)).map((row) => [row.code, row.severity, row.path, row.match]);

test("out of the yard by its door and into the room by the same door, seen coming through it: nothing to say", () => {
  const f = film(), blocking = compiled(f, answer());
  assert.deepEqual(blocking.scenes.map((scene) => [scene.placeId, scene.directorSceneId === blocking.scenes[0].directorSceneId]), [["yard", true], ["room", true]], "one Director scene, two places");
  assert.deepEqual(passage(blockingPassageFindings(blocking, f.m.places)), []);
});

test("a wrong exit or a wrong entry is a block; the message names the door", () => {
  const f = film();
  const exit = blockingPassageFindings(compiled(f, answer((v) => { v.scenes[0].cast[0].exit = "wooden gate"; v.scenes[0].cast[0].path = [null]; })), f.m.places);
  assert.deepEqual(passage(exit), [["BLOCK-PASSAGE", "block", "scenes[0].cast", "wooden gate"]]);
  assert.match(exit.find((row) => row.code === "BLOCK-PASSAGE").message, /^In Yard, someone who goes on into Room leaves by "wooden gate", but the way into Room is "heavy wooden door"\. Give them that as their exit/);
  const entry = blockingPassageFindings(compiled(f, answer((v) => { v.scenes[1].cast[0].entry = "stone fireplace"; v.scenes[1].cast[0].path = [null]; })), f.m.places);
  assert.deepEqual(passage(entry), [["BLOCK-PASSAGE", "block", "scenes[1].cast", "stone fireplace"]]);
  assert.match(entry[0].message, /^In Room, someone who comes in from Yard enters by "stone fireplace", but the way in from Yard is "heavy wooden door"\./);
});

test("an arrival no view looks toward is reported, unless the view looks away from the door", () => {
  const f = film();
  const unseen = (view) => answer((v) => { v.scenes[1].wide.toward = "stone fireplace"; v.scenes[1].cast[0].entryView = view; });
  assert.deepEqual(passage(blockingPassageFindings(compiled(f, unseen("toward")), f.m.places)), [["BLOCK-ARRIVAL", "report", "scenes[1].setups", "heavy wooden door"]]);
  assert.deepEqual(passage(blockingPassageFindings(compiled(f, unseen(null)), f.m.places)), [["BLOCK-ARRIVAL", "report", "scenes[1].setups", "heavy wooden door"]]);
  assert.deepEqual(passage(blockingPassageFindings(compiled(f, unseen("away")), f.m.places)), [], "the view looks into the room from beside the door");
  /* A closer view toward the door is a view toward it. */
  const closer = answer((v) => { v.scenes[1].wide.toward = "stone fireplace"; v.scenes[1].views = [{ kind: "closer", from: null, toward: "heavy wooden door", facetId: null }]; });
  assert.deepEqual(passage(blockingPassageFindings(compiled(f, closer), f.m.places)), []);
});

test("a door the picture does not show is a report, never a block nobody could answer", () => {
  const f = film({ doorInRoomPicture: false });
  const blocking = compiled(f, answer((v) => { v.scenes[1] = { ...v.scenes[1], axis: { a: "stone fireplace", b: "person-1" }, wide: { toward: "stone fireplace", facetId: null },
    cast: [{ ...v.scenes[1].cast[0], entry: "stone fireplace", path: [null] }] }; }));
  assert.deepEqual(blocking.scenes[1].unseen, ["heavy wooden door"]);
  const found = blockingPassageFindings(blocking, f.m.places);
  assert.deepEqual(passage(found), [["BLOCK-PASSAGE", "report", "scenes[1].cast", "stone fireplace"]]);
  assert.match(found[0].message, /which its picture does not show, so nobody can be blocked through it/);
});

test("two places no passage joins are a cut; a one-place scene and a move between two scenes raise nothing", () => {
  const f = film({ passages: false });
  assert.deepEqual(passage(blockingPassageFindings(compiled(f, answer()), f.m.places)), [["BLOCK-HOP", "report", "scenes[1]", "yard > room"]]);
  const g = film(), blocking = compiled(g, answer());
  assert.deepEqual(passage(blockingPassageFindings({ scenes: [blocking.scenes[1]] }, g.m.places)), [], "one place");
  const split = { scenes: [blocking.scenes[0], { ...blocking.scenes[1], directorSceneId: "another-scene", cast: [{ ...blocking.scenes[1].cast[0], entry: "stone fireplace" }] }] };
  assert.deepEqual(passage(blockingPassageFindings(split, g.m.places)), [], "parts of two Director scenes are a cut in time");
});

test("entryView and exitView: the @3 decoder asks for both, the reader takes both or neither, and a blocking made before reads byte for byte", () => {
  const f = film();
  const person = (schema) => schema.properties.scenes.prefixItems[0].properties.cast.prefixItems[0].anyOf[1].properties;
  assert.deepEqual(person(filmBlockingGenerationSchemaV2({ ...f.ctx, entryExitViews: true })).entryView, { enum: [null, "toward", "away"] });
  assert.deepEqual(person(filmBlockingGenerationSchemaV2({ ...f.ctx, entryExitViews: true })).exitView, { enum: [null, "toward", "away"] });
  assert.ok(person(filmBlockingGenerationSchemaV2({ ...f.ctx, entryExitViews: true })) && Object.hasOwn(person(filmBlockingGenerationSchemaV2(f.ctx)), "entryView") === false, "@2's decoder is unchanged");
  const blocking = compiled(f, answer());
  assert.deepEqual(blocking.scenes.map((scene) => scene.cast.map((row) => [row.entryView, row.exitView])), [[[null, "toward"]], [["toward", null]]]);
  assert.equal(planningSha(planningJsonValue(ok(parseFilmBlockingV2(blocking, f.ctx)))), planningSha(planningJsonValue(blocking)), "an @3 blocking re-reads byte for byte");
  /* Before @3: no keys, nothing added. */
  const before = compiled(f, answer((v) => { for (const scene of v.scenes) for (const row of scene.cast) { delete row.entryView; delete row.exitView; } }));
  assert.equal(before.scenes.flatMap((scene) => scene.cast).some((row) => Object.hasOwn(row, "entryView") || Object.hasOwn(row, "exitView")), false);
  assert.equal(planningSha(planningJsonValue(ok(parseFilmBlockingV2(before, f.ctx)))), planningSha(planningJsonValue(before)));
  /* Both or neither, and only the three values. */
  refused(compileFilmBlockingV2({ ...answer((v) => { delete v.scenes[0].cast[0].exitView; }), sceneId: f.unit.sceneId }, f.ctx), /exitView/);
  refused(compileFilmBlockingV2({ ...answer((v) => { v.scenes[0].cast[0].entryView = "behind"; }), sceneId: f.unit.sceneId }, f.ctx), /entryView/);
});

test("the blocking stage's check carries BLOCK-PASSAGE beside its other checks", () => {
  assert.equal(filmBlockingStage.passVersion, "film-blocking@3");
  const f = film(), blocking = compiled(f, answer((v) => { v.scenes[0].cast[0].exit = "wooden gate"; v.scenes[0].cast[0].path = [null]; }));
  const { findings } = filmBlockingStage.check(blocking, { material: f.m, ambiguous: {} });
  assert.deepEqual(findings.filter((row) => row.code === "BLOCK-PASSAGE").map((row) => `${row.code}:${row.severity}:${row.path}`), ["BLOCK-PASSAGE:block:scenes[0].cast"]);
  /* The stage asks the decoder for the views; its reader takes an answer without them, as the @2 fixtures are. */
  const material = { material: f.m, plan: f.plan, sceneId: f.unit.sceneId, readings: f.ctx.readings };
  assert.ok(Object.hasOwn(person3(filmBlockingStage.jsonSchema(material, null)), "entryView"));
  assert.equal(filmBlockingStage.parse({ ...answer((v) => { for (const scene of v.scenes) for (const row of scene.cast) { delete row.entryView; delete row.exitView; } }), sceneId: f.unit.sceneId }, material, null).ok, true);
});
const person3 = (schema) => schema.properties.scenes.prefixItems[0].properties.cast.prefixItems[0].anyOf[1].properties;

test("the blocking prompt gives each place its setting and its passages into the unit's other places", () => {
  const f = film();
  const measured = ok(filmMeasuredPlaces(f.ctx));
  const text = filmBlockingMessagesV2(f.m, f.plan, f.unit.sceneId, measured, null)[1].content;
  const scenes = JSON.parse(text.split("\n").find((line) => line.startsWith("BLOCKING_SCENES_JSON: ")).slice("BLOCKING_SCENES_JSON: ".length));
  assert.deepEqual(scenes.map((row) => [row.placeId, row.place.setting, row.place.passages]), [
    ["yard", "exterior", [{ placeId: "room", through: "heavy wooden door" }]],
    ["room", "interior", [{ placeId: "yard", through: "heavy wooden door" }]],
  ]);
  assert.ok(text.includes(FILM_BLOCKING_PASSAGES_INSTRUCTION) && text.includes(FILM_BLOCKING_VIEWS_INSTRUCTION));
  assert.match(text, /cast:\[null or \{characterId,entry,entryView,path:\[null or \{slot,zone\}\],exit,exitView\}\]/);
  /* A passage into a place this unit does not visit is not offered. */
  const g = film(); g.m.places[0].passages = [...g.m.places[0].passages, { placeId: "cellar", through: "wooden gate" }];
  const other = JSON.parse(filmBlockingMessagesV2(g.m, g.plan, g.unit.sceneId, ok(filmMeasuredPlaces(g.ctx)), null)[1].content.split("\n").find((line) => line.startsWith("BLOCKING_SCENES_JSON: ")).slice("BLOCKING_SCENES_JSON: ".length));
  assert.deepEqual(other[0].place.passages, [{ placeId: "room", through: "heavy wooden door" }]);
});
