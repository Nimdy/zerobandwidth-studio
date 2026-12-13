/**
 * PASSAGES BETWEEN A FILM'S PLACES (film-design-place@8, owner decision C, 2026-11-23: "The Director should understand
 * entry and exit transitions, room boundaries"). A place names the furniture a person goes through into another place of
 * the chosen pitch (the yard's steel door into the hall, the hall's steel door back out); nothing else connected two
 * sets, so the blocking could not tie the outside's exit to the inside's entry.
 *
 * Held:
 *  - a passage goes through this place's own furniture, word for word, into another place of the chosen pitch: never
 *    furniture it lacks, a place the pitch does not have, this place itself, or one passage twice, and at most six;
 *  - the pitch's setting (look@7) is kept as its id and name are, and a design on the other side of the walls is refused;
 *  - every recorded place (take 7's four, accepted at @5 and by artist edit) reads byte for byte, with no passages added;
 *  - the place prompt names the other places by the pitch's own words, never a library description;
 *  - a library place whose views were drawn for the other side of the walls is reported (LIBRARY-SETTING).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { filmPitchFixture, filmPlaceFixture, filmStyleFixture } from "./film-design-fixture.mjs";
import { parseFilmPlaceProposal, parseFilmPlaceV1, parseFilmStyleProposal, filmPlaceLibrarySettingFinding } from "@/lib/projects/planning/film-design";
import { filmDesignMessages } from "@/lib/projects/planning/prompts/film-design";
import { planningJsonValue, planningSha } from "@/lib/projects/planning/staleness";

const fx = JSON.parse(readFileSync(new URL("./fixtures/film-take7-interiors.json", import.meta.url), "utf8"));

/** A two-place pitch: a yard under open sky, and the hall its steel door opens into. */
function twoPlaces({ settings = true } = {}) {
  const pitch = filmPitchFixture("A", "scene-one");
  const hall = { id: "hall", name: "Hall", oneLine: "A concrete hall with a steel door and a ceiling lamp.", kind: "built", timeOfDay: "night", paletteGroup: "warm", ...(settings ? { setting: "interior" } : {}) };
  const yard = { id: "yard", name: "Yard", oneLine: "A walled yard of packed earth before the hall's steel door.", kind: "built", timeOfDay: "night", paletteGroup: "warm", ...(settings ? { setting: "exterior" } : {}) };
  const value = { ...pitch, places: [yard, hall], story: [{ sceneId: "scene-one", intention: "He crosses the yard and goes into the hall.", placeIds: ["yard", "hall"] }] };
  return { pitch: value, style: parseFilmStyleProposal(filmStyleFixture(), value, ["quick"]).value };
}
const hall = (extra = {}) => ({ ...filmPlaceFixture(), ...extra });
const ok = (result) => { assert.equal(result.ok, true, result.error); return result.value; };
const refused = (result, pattern) => { assert.equal(result.ok, false, "expected a refusal"); assert.match(result.error, pattern); };

test("a passage goes through the place's own furniture into another place of the pitch, and is kept", () => {
  const { pitch, style } = twoPlaces();
  const place = ok(parseFilmPlaceProposal(hall({ passages: [{ placeId: "yard", through: "steel door" }] }), pitch, "hall", style));
  assert.deepEqual(place.passages, [{ placeId: "yard", through: "steel door" }]);
  assert.deepEqual(ok(parseFilmPlaceProposal(hall({ passages: [] }), pitch, "hall", style)).passages, [], "none is an answer too");
  assert.equal(Object.hasOwn(ok(parseFilmPlaceProposal(hall(), pitch, "hall", style)), "passages"), false, "no passages key, no passages: a place designed before @8");
  /* Trimmed like the furniture it names. */
  assert.deepEqual(ok(parseFilmPlaceProposal(hall({ passages: [{ placeId: "yard", through: " steel door " }] }), pitch, "hall", style)).passages, [{ placeId: "yard", through: "steel door" }]);
});

test("a passage through furniture the place lacks, into a place the pitch lacks, into itself, or twice, is refused", () => {
  const { pitch, style } = twoPlaces();
  refused(parseFilmPlaceProposal(hall({ passages: [{ placeId: "yard", through: "iron gate" }] }), pitch, "hall", style), /passages\[0\]\.through names "iron gate", which is not one of this place's furniture word for word/);
  refused(parseFilmPlaceProposal(hall({ passages: [{ placeId: "yard", through: "Steel Door" }] }), pitch, "hall", style), /not one of this place's furniture word for word/);
  refused(parseFilmPlaceProposal(hall({ passages: [{ placeId: "cellar", through: "steel door" }] }), pitch, "hall", style), /leads to "cellar", which is not another place of the chosen pitch \(yard\)/);
  refused(parseFilmPlaceProposal(hall({ passages: [{ placeId: "hall", through: "steel door" }] }), pitch, "hall", style), /leads back into this same place/);
  refused(parseFilmPlaceProposal(hall({ passages: [{ placeId: "yard", through: "steel door" }, { placeId: "yard", through: "steel door" }] }), pitch, "hall", style), /names one passage twice/);
  const seven = Array.from({ length: 7 }, (_, at) => ({ placeId: "yard", through: `door ${at}` }));
  const furnished = hall({ paragraph: `A concrete hall with ${seven.map((row) => row.through).join(", ")} and a ceiling lamp.`, furniture: seven.map((row) => row.through), passages: seven });
  refused(parseFilmPlaceProposal(furnished, pitch, "hall", style), /passages/);
  assert.equal(parseFilmPlaceProposal({ ...furnished, passages: seven.slice(0, 6) }, pitch, "hall", style).ok, true, "six is the most");
});

test("the pitch's setting is kept as its id and name are; a design on the other side of the walls is refused", () => {
  const { pitch, style } = twoPlaces();
  assert.equal(ok(parseFilmPlaceProposal(hall(), pitch, "hall", style)).setting, "interior", "copied from the pitch");
  assert.equal(ok(parseFilmPlaceProposal(hall({ setting: "interior" }), pitch, "hall", style)).setting, "interior");
  refused(parseFilmPlaceProposal(hall({ setting: "exterior" }), pitch, "hall", style), /The chosen pitch has Hall inside walls under a ceiling \(setting "interior"\), and a place design keeps its pitch's setting\./);
  /* A pitch written before look@7 states none: the place's own setting stands, as it always did. */
  const older = twoPlaces({ settings: false });
  assert.equal(ok(parseFilmPlaceProposal(hall({ setting: "exterior" }), older.pitch, "hall", older.style)).setting, "exterior");
  assert.equal(Object.hasOwn(ok(parseFilmPlaceProposal(hall(), older.pitch, "hall", older.style)), "setting"), false);
});

test("take 7's recorded places read byte for byte, with no passages added; its pitch and their designs check as before", () => {
  const pitch = fx.look.content.pitches.find((row) => row.letter === fx.look.content.chosen);
  const style = { paletteGroups: [...new Set(pitch.palette.map((row) => row.group))].map((id) => ({ id })) };
  for (const [key, row] of Object.entries(fx.places)) {
    const read = ok(parseFilmPlaceV1(row.content));
    assert.equal(planningSha(planningJsonValue(row.content)), row.contentSha, `${key}: the fixture is the accepted content`);
    assert.equal(planningSha(planningJsonValue(read)), row.contentSha, `${key}: read back exactly as recorded`);
    assert.equal(Object.hasOwn(read, "passages"), false);
    /* The guard reads every recorded draft or accepted place through the proposal reader against its pitch. */
    assert.equal(planningSha(planningJsonValue(ok(parseFilmPlaceProposal(row.content, pitch, key, style)))), row.contentSha, `${key}: the proposal reader adds nothing`);
  }
});

test("the place prompt names the other places by the pitch's own words, never a library description", () => {
  const { pitch } = twoPlaces();
  const otherPlaces = [{ id: "yard", name: "Yard", setting: "exterior", oneLine: pitch.places[0].oneLine }];
  const prompt = filmDesignMessages("place", { pitch, notes: { version: 1, notes: { scenes: [] } }, designInputs: {}, otherPlaces,
    libraryPlace: { locationId: "loc-1", name: "Concrete Hall", description: "A concrete hall with a steel door.", world: null, worldLook: null } }, null)[1].content;
  const line = prompt.split("\n").find((entry) => entry.startsWith("OTHER_PLACES_JSON: "));
  assert.ok(line, "the other places reach the planner");
  assert.deepEqual(JSON.parse(line.slice("OTHER_PLACES_JSON: ".length)), otherPlaces);
  assert.match(prompt, /passages: for each piece of this place's furniture through which a person goes into another place of OTHER_PLACES_JSON/);
  assert.match(prompt, /never describe the other place in this place's words/);
  /* Only the place pass is asked for passages. */
  assert.equal(filmDesignMessages("props", { pitch, notes: { version: 1, notes: { scenes: [] } }, designInputs: {} }, null)[1].content.includes("OTHER_PLACES_JSON"), false);
});

test("LIBRARY-SETTING: a library place whose kept views were drawn for the other side of the walls is reported", async () => {
  const { filmLocationViewSettings } = await import("@/lib/projects/planning/film-design-server");
  const views = [{ kind: "side", provenance: { setting: "exterior" } }, { kind: "closer", provenance: {} }, { kind: "reverse", provenance: {} }];
  assert.deepEqual(filmLocationViewSettings(views), ["exterior", "interior"], "a reverse asked without a setting has the room wording; a closer view has neither");
  assert.deepEqual(filmLocationViewSettings([{ kind: "closer", provenance: { setting: "exterior" } }]), []);
  const farmhouse = { name: "Stone Farmhouse" };
  const found = filmPlaceLibrarySettingFinding({ setting: "interior" }, farmhouse, ["exterior"]);
  assert.deepEqual([found.code, found.severity, found.path, found.match], ["LIBRARY-SETTING", "report", "setting", "exterior"]);
  assert.match(found.message, /^Stone Farmhouse's kept views were drawn as a place under open sky, and this place is a room inside walls\./);
  assert.equal(filmPlaceLibrarySettingFinding({ setting: "exterior" }, farmhouse, ["exterior"]), null);
  assert.equal(filmPlaceLibrarySettingFinding({}, farmhouse, ["exterior"]), null, "a place designed before setting says nothing");
  assert.equal(filmPlaceLibrarySettingFinding({ setting: "interior" }, null, ["exterior"]), null, "no library place, nothing to report");
});
