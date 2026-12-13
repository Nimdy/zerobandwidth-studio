/**
 * PITCH-INSIDE (film-look@7, owner decision C, 2026-11-23): a story that goes inside needs a place that is an inside.
 *
 * Four Seasons take 7's story ended "She steps forward, opens the door, and enters the cabin. The warmth inside welcomes
 * her, the light glowing softly from the fireplace and kitchen. She stands in the center of the room", and all four of
 * its places were outdoors, so the scene timing set the room and the fire on the hillside (INSIDE-OUT found them only at
 * the shot list, after the film's places were fixed). The pitch is the one moment a place is free to add.
 *
 * The fixture is take 7 itself, read by GET from the Spark (`fixtures/film-take7-interiors.json`): its accepted notes
 * (the story's words) and its accepted look v2 (film-look@6, no setting). Held:
 *  - the story's own words with an outdoors-only pitch give one PITCH-INSIDE block per pitch, at its story row, and none
 *    once that scene has a place whose setting is "interior";
 *  - going in alone ("opens the door, and enters the cabin") and a fire outdoors ("a campfire on the shore") give none;
 *  - the stage's own check carries it (a deliberate mutation that drops the check fails this file);
 *  - the recorded look@6 reads and validates byte for byte, with no setting added.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installPlannerStub } from "./director-planner-stub.mjs";
import { createFilmNotes, createFilmSourceSpan } from "@/lib/projects/planning/film-sources";
import { filmNotesPages } from "@/lib/projects/planning/film-notes";
import { filmLookInteriorFindings } from "@/lib/projects/planning/film-look";
import { parseFilmLookV1 } from "@/lib/projects/planning/film-look-types";
import { indoorWordIn, insideOutWordIn } from "@/lib/projects/planning/film-shot-render-checks";
import { planningJsonValue, planningSha } from "@/lib/projects/planning/staleness";

const planner = installPlannerStub({});
after(() => planner.restore());
const { filmLookStageDefinition } = await import("@/lib/projects/planning/stages/film-look");

const fx = JSON.parse(readFileSync(new URL("./fixtures/film-take7-interiors.json", import.meta.url), "utf8"));
const TREATMENT = fx.notes.content.notes.source.treatment;

/** Notes over one story scene of `treatment` (take 7's own shape: the whole story, one scene). */
function notesOf(treatment) {
  const source = { version: 1, treatment, brief: "" };
  const notes = createFilmNotes(source, [{ source: createFilmSourceSpan(source, "treatment", 0, treatment.length), heading: null, duration: null, dialogue: [] }], []);
  return { version: 1, notes, coverage: { pageChars: 6000, pages: filmNotesPages(source) } };
}
/** Take 7's accepted look as a new answer would carry it: each place states its setting (all four are outdoors). */
function lookOf(notes, setting = "exterior") {
  const look = structuredClone(fx.look.content);
  const sceneId = notes.notes.scenes[0].id;
  for (const pitch of look.pitches) {
    pitch.places = pitch.places.map((place) => ({ ...place, setting }));
    pitch.story = pitch.story.map((row) => ({ ...row, sceneId }));
    pitch.keyFrames = pitch.keyFrames.map((frame) => ({ ...frame, sceneId }));
  }
  const parsed = parseFilmLookV1({ ...look, chosen: null });
  assert.equal(parsed.ok, true, parsed.error);
  return parsed.value;
}
const inside = (findings) => findings.filter((row) => row.code === "PITCH-INSIDE");

test("take 7's story goes inside with only outdoor places: one PITCH-INSIDE block on each pitch's story row", () => {
  assert.match(TREATMENT, /enters the cabin\. The warmth inside welcomes her, the light glowing softly from the fireplace and kitchen\. She stands in the center of the room/,
    "the fixture is take 7's story as accepted");
  const notes = notesOf(TREATMENT), look = lookOf(notes);
  const found = inside(filmLookInteriorFindings(look, notes));
  assert.deepEqual(found.map((row) => [row.path, row.match, row.severity]), [
    ["pitches[0].story[0].placeIds", "fireplace", "block"],
    ["pitches[1].story[0].placeIds", "fireplace", "block"],
    ["pitches[2].story[0].placeIds", "fireplace", "block"],
  ]);
  /* The artist reads it: the scene, the words, the pitch and its places, and both ways on. */
  assert.match(found[0].message, /^Scene 1 of the story goes inside \("fireplace"\), but pitch A sets it only in Stone Farmhouse, Summer Lake Jetty, Maple Forest Bridge, Winter Cabin Vista, which are not an inside\./);
  assert.match(found[0].message, /Give the inside its own place, with setting "interior", and list it in this scene's placeIds; or end the scene at the door\.$/);
  assert.doesNotMatch(found[0].message, /MEASURED_REFERENCE|§|take 7/, "no repository references");
});

test("an interior place in that scene clears its pitch; a pitch without one is still held", () => {
  const notes = notesOf(TREATMENT), look = structuredClone(lookOf(notes));
  const room = { id: "cabin-room", name: "Cabin Room", oneLine: "The single room behind the cabin's heavy wooden door, a stone fireplace and a small kitchen", kind: "built",
    setting: "interior", timeOfDay: "twilight", paletteGroup: look.pitches[0].places[3].paletteGroup, scale: "room" };
  look.pitches[0] = { ...look.pitches[0], places: [...look.pitches[0].places, room], story: look.pitches[0].story.map((row) => ({ ...row, placeIds: [...row.placeIds, room.id] })) };
  const parsed = parseFilmLookV1(look); assert.equal(parsed.ok, true, parsed.error);
  assert.deepEqual(inside(filmLookInteriorFindings(parsed.value, notes)).map((row) => row.path), ["pitches[1].story[0].placeIds", "pitches[2].story[0].placeIds"]);
  /* A one-scene story holds every place its pitch names, as the place designs read it: the room need not be on the row. */
  const unlisted = structuredClone(look); unlisted.pitches[0].story = fx.look.content.pitches[0].story.map((row) => ({ ...row, sceneId: notes.notes.scenes[0].id }));
  assert.deepEqual(inside(filmLookInteriorFindings(parseFilmLookV1(unlisted).value, notes)).map((row) => row.path), ["pitches[1].story[0].placeIds", "pitches[2].story[0].placeIds"]);
});

test("going in, and a fire outdoors, are not being inside", () => {
  for (const words of [
    "She steps forward, opens the door, and enters the cabin.",
    "She walks to the shore, where a campfire on the shore crackles beside the water.",
    "Light glows inside the cabin as she reaches the door.",
    "The frame leaves room above her head as she walks the road.",
  ]) {
    const notes = notesOf(words);
    assert.deepEqual(inside(filmLookInteriorFindings(lookOf(notes), notes)), [], words);
  }
  /* The grammar is INSIDE-OUT's, without the fire words: one owner for both. */
  assert.equal(indoorWordIn("Firelight plays on the snow."), null);
  assert.equal(insideOutWordIn("Firelight plays on the snow."), "Firelight");
  assert.equal(indoorWordIn("She stands inside the old timber cabin."), insideOutWordIn("She stands inside the old timber cabin."));
  assert.equal(indoorWordIn("A kettle sits on the kitchen stove.", ["kitchen stove"]), null, "a place's own names are its own vocabulary");
});

test("the look stage's check carries PITCH-INSIDE beside its other checks", () => {
  const notes = notesOf(TREATMENT), look = lookOf(notes);
  const material = { notes, cast: { characters: [], pieceOnly: true }, styles: { styles: [] }, colourNames: [], libraryNames: [] };
  const { findings } = filmLookStageDefinition.check(look, material);
  assert.deepEqual(inside(findings).map((row) => `${row.code}:${row.severity}:${row.path}`), [
    "PITCH-INSIDE:block:pitches[0].story[0].placeIds", "PITCH-INSIDE:block:pitches[1].story[0].placeIds", "PITCH-INSIDE:block:pitches[2].story[0].placeIds"]);
  assert.equal(filmLookStageDefinition.passVersion, "film-look@9");
});

test("a pitch written before look@7 states no setting and is not read, so an artist's edit of a recorded look is checked as before", () => {
  const notes = notesOf(TREATMENT), recorded = structuredClone(fx.look.content);
  for (const pitch of recorded.pitches) { pitch.story = pitch.story.map((row) => ({ ...row, sceneId: notes.notes.scenes[0].id })); pitch.keyFrames = pitch.keyFrames.map((frame) => ({ ...frame, sceneId: notes.notes.scenes[0].id })); }
  const parsed = parseFilmLookV1(recorded); assert.equal(parsed.ok, true, parsed.error);
  assert.deepEqual(inside(filmLookInteriorFindings(parsed.value, notes)), []);
  /* The draft-edit path runs the stage's own check (`saveFilmDraftEdit`), where a block refuses the edit. */
  const material = { notes, cast: { characters: [], pieceOnly: true }, styles: { styles: [] }, colourNames: [], libraryNames: [] };
  assert.deepEqual(inside(filmLookStageDefinition.check(parsed.value, material).findings), []);
});

test("take 7's recorded look@6 reads and validates byte for byte, with no setting added", () => {
  assert.equal(fx.look.passVersion, "film-look@6#request-guidance@1#chosen");
  const content = fx.look.content, parsed = parseFilmLookV1(content);
  assert.equal(parsed.ok, true, parsed.error);
  assert.equal(planningSha(planningJsonValue(content)), fx.look.contentSha, "the fixture is the accepted version's exact content");
  assert.equal(planningSha(planningJsonValue(parsed.value)), fx.look.contentSha, "read back exactly as recorded");
  assert.equal(parsed.value.pitches.flatMap((pitch) => pitch.places).some((place) => Object.hasOwn(place, "setting")), false);
  assert.equal(filmLookStageDefinition.validate(content), null);
});
