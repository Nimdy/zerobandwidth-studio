/**
 * THE FILM'S LIBRARY (owner, 2026-11-16: "if people already have locations
 * like I do... I should be able to add them so it knows"). The artist's picks
 * are written through the project PATCH, resolved with the adopted story's
 * bindings by one resolver, measured from each place's own picture, and
 * recorded by the Film look so a changed pick makes it stale. Hermetic: the
 * stores and the ComfyUI output root are this file's sandbox; nothing renders.
 */
import { register } from "node:module";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "film-library-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = sandbox; process.env.ZB_TEST_INGREDIENTS_DATA_DIR = sandbox;
process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");
after(async () => { await fs.rm(sandbox, { recursive: true, force: true }); });

const store = await import("@/lib/projects/store");
const locations = await import("@/lib/projects/location-store");
const characters = await import("@/lib/projects/character-store");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
const { validateProjectPatch } = await import("@/lib/projects/validate");
const { filmLibrarySelection, filmLibraryPicksShapeError, filmLibraryPlanningDigest, FILM_LIBRARY_REF, FILM_LIBRARY_LIMITS } = await import("@/lib/projects/planning/film-library");
const { measureNamedPalette, nearestNamedColour } = await import("@/lib/projects/planning/film-library-palette");
const { measureLibraryImagePalette, filmLibrarySourceSha } = await import("@/lib/projects/planning/film-library-server");
const { planningArtifactStaleness, planningAbsentInputDigest, planningRecordedInput, planningSha } = await import("@/lib/projects/planning/staleness");
const { planningCastableDigest, planningCastDigest } = await import("@/lib/projects/planning/sources");
const sources = await import("@/lib/projects/planning/sources-server");
const projectRoute = await import("@/app/api/projects/[projectId]/route");
const libraryRoute = await import("@/app/api/projects/[projectId]/film-library/route");
const { filmLookStageDefinition } = await import("@/lib/projects/planning/stages/film-look");

const RED = [0xC0, 0x27, 0x2D], COBALT = [0x1F, 0x47, 0xA8];
/** A lossless 64x64 picture: `redRows` rows of the vocabulary's red, the rest its cobalt. 64 px is the measured size, so no resampling blends a row. */
async function picture(redRows) {
  const raw = Buffer.alloc(64 * 64 * 3);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) raw.set(y < redRows ? RED : COBALT, (y * 64 + x) * 3);
  return sharp(raw, { raw: { width: 64, height: 64, channels: 3 } }).png().toBuffer();
}
async function placeWithPicture(name, { parentId, redRows = 45, description = `${name}, as the artist made it.` } = {}) {
  const location = await locations.createLocation({ name, description, ...(parentId ? { parentId } : {}) });
  const ref = await saveOutputFile(`film-library-test/${location.id}`, "source.png", await picture(redRows));
  await locations.updateLocation(location.id, { image: ref });
  return locations.getLocation(location.id);
}
const patch = (projectId, body) => projectRoute.PATCH(new Request("http://sandbox/api/projects", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ projectId }) });
const read = async (projectId) => { const response = await libraryRoute.GET(new Request("http://sandbox/api"), { params: Promise.resolve({ projectId }) }); return { status: response.status, body: await response.json() }; };
const film = async () => { const created = await store.createProject({ name: `Film library ${randomUUID()}`, kind: "visual", castPolicy: "ensemble" });
  await store.updateProject(created.id, { treatment: "SCENE 1\nShe waits under the neon.\n" }); return store.getProject(created.id); };

test("the measured palette bins every pixel to the nearest vocabulary name, with the vocabulary's hex and an approximate share", async () => {
  assert.deepEqual(nearestNamedColour(...RED), { name: "red", hex: "#C0272D" });
  assert.deepEqual(nearestNamedColour(...COBALT), { name: "cobalt", hex: "#1F47A8" });
  const { data, info } = await sharp(await picture(45)).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual(measureNamedPalette(new Uint8Array(data), info.channels).map(({ name, hex, share, measuredHex }) => ({ name, hex, share, measuredHex })), [
    { name: "red", hex: "#C0272D", share: 0.7, measuredHex: "#C0272D" },
    { name: "cobalt", hex: "#1F47A8", share: 0.3, measuredHex: "#1F47A8" },
  ], "45 of 64 rows red (0.703) and 19 cobalt (0.297), reported to two decimals");
  /* A colour off the vocabulary is named by its nearest entry; the hex stays the vocabulary's, the mean what was measured. */
  const offVocabulary = new Uint8Array(4 * 3).fill(0); for (let at = 0; at < 4; at++) offVocabulary.set([0xC4, 0x2A, 0x30], at * 3);
  assert.deepEqual(measureNamedPalette(offVocabulary, 3), [{ name: "red", hex: "#C0272D", share: 1, measuredHex: "#C42A30" }]);
  /* Transparent pixels are not part of the picture. */
  assert.deepEqual(measureNamedPalette(new Uint8Array([...RED, 255, ...COBALT, 0]), 4).map((row) => row.name), ["red"]);
});

test("a library picture is measured once per exact image hash, and a changed picture is measured again", async () => {
  const place = await placeWithPicture("Measured Nook");
  const first = await measureLibraryImagePalette(place.image);
  assert.equal(first.method, "measured"); assert.match(first.imageSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(first.colours.map((row) => [row.name, row.share]), [["red", 0.7], ["cobalt", 0.3]]);
  /* The same bytes under another name share the measurement by hash. */
  const copy = await saveOutputFile(`film-library-test/${randomUUID()}`, "copy.png", await picture(45));
  assert.deepEqual(await measureLibraryImagePalette(copy), first);
  /* A new picture in the same file has a new hash and new colours. */
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, place.image.subfolder, place.image.filename), await picture(0));
  const changed = await measureLibraryImagePalette(place.image);
  assert.notEqual(changed.imageSha256, first.imageSha256);
  assert.deepEqual(changed.colours.map((row) => [row.name, row.share]), [["cobalt", 1]]);
  /* No picture, or one that cannot be read, has no measurement: never a guess. */
  assert.equal(await measureLibraryImagePalette(null), null);
  assert.equal(await measureLibraryImagePalette({ filename: "missing.png", subfolder: "film-library-test", type: "output" }), null);
});

test("the resolver unions the adopted story's bindings and the picks, says where each came from, and lists what no longer resolves", () => {
  const world = { id: "world", name: "Matrix Underworld", description: "A world.", parentId: null, worldLook: "wet neon on black glass", image: null };
  const nook = { id: "nook", name: "Neon Gutter Nook", description: "A gutter of neon.", parentId: "world", image: { filename: "n.png", subfolder: "s", type: "output" } };
  const core = { id: "core", name: "Deep Core Chamber", description: "A chamber.", parentId: "world", image: null };
  const people = [{ id: "bw", name: "Bandwidth", image: null }, { id: "zero", name: "Zero", image: null }];
  const palette = { method: "measured", rule: "r", imageSha256: "a".repeat(64), colours: [{ name: "magenta", hex: "#C22E8A", share: 0.4, measuredHex: "#C22E8A" }] };
  const selection = filmLibrarySelection({ filmLibrary: { locationIds: ["core", "nook", "gone"], characterIds: ["zero"] } },
    { locations: [world, nook, core], characters: people },
    { locations: [{ libraryId: "nook" }, { name: "new place" }], characters: [{ libraryId: "bw" }, { libraryId: "zero" }] },
    new Map([["nook", palette]]));
  assert.deepEqual(selection.locations.map((row) => [row.id, row.source, row.picked, row.kind, row.worldName, row.worldLook]), [
    ["nook", "adopted", true, "place", "Matrix Underworld", "wet neon on black glass"],
    ["core", "picked", true, "place", "Matrix Underworld", "wet neon on black glass"],
  ], "adopted first in the story's order, then picks; a record both adopted and picked is listed once, as adopted and picked");
  assert.deepEqual(selection.locations[0].palette, palette.colours, "the screen reads the measured colours as a plain list");
  assert.deepEqual(selection.locations[0].paletteMeasurement, { method: "measured", rule: "r", imageSha256: "a".repeat(64) });
  assert.deepEqual([selection.locations[1].palette, selection.locations[1].paletteMeasurement], [[], null], "no picture: nothing measured, nothing guessed");
  assert.deepEqual(selection.characters.map((row) => [row.id, row.source, row.picked]), [["bw", "adopted", false], ["zero", "adopted", true]]);
  assert.deepEqual(selection.missing, { locationIds: ["gone"], characterIds: [] });
  const worldPick = filmLibrarySelection({ filmLibrary: { locationIds: ["world"], characterIds: [] } }, { locations: [world, nook], characters: [] });
  assert.deepEqual(worldPick.locations.map((row) => [row.id, row.kind, row.worldName, row.worldLook]), [["world", "world", null, "wet neon on black glass"]],
    "a picked world is the world itself; its places are picked one by one");
  assert.deepEqual(filmLibrarySelection({}, { locations: [world], characters: people }).locations, [], "no picks and no adoption is an empty library");
  /* The picks digest a look records: picks only, and the empty one is exactly what an older look is held to. */
  assert.deepEqual(filmLibraryPlanningDigest(selection).locations.map((row) => row.id), ["nook", "core"]);
  assert.deepEqual(filmLibraryPlanningDigest(selection).missing, { locationIds: ["gone"], characterIds: [] });
  assert.equal(planningSha(filmLibraryPlanningDigest(filmLibrarySelection({}, { locations: [], characters: [] }))), planningSha(planningAbsentInputDigest("film.look", FILM_LIBRARY_REF)));
});

test("the picks' shape is checked before anything is looked up", () => {
  const ok = { locationIds: ["a-1"], characterIds: [] };
  assert.equal(filmLibraryPicksShapeError(ok), null); assert.equal(validateProjectPatch({ filmLibrary: ok }), null);
  for (const [value, pattern] of [
    [null, /must be an object/], [["a"], /must be an object/], [{ locationIds: [] }, /exactly locationIds and characterIds/],
    [{ locationIds: [], characterIds: [], worlds: [] }, /exactly locationIds and characterIds/], [{ locationIds: "a", characterIds: [] }, /must be a list/],
    [{ locationIds: ["a", "a"], characterIds: [] }, /twice/], [{ locationIds: ["../x"], characterIds: [] }, /must be a library id/],
    [{ locationIds: [], characterIds: [7] }, /must be a library id/],
    [{ locationIds: Array.from({ length: FILM_LIBRARY_LIMITS.locations + 1 }, (_, at) => `p${at}`), characterIds: [] }, /at most 24 library places/],
    [{ locationIds: [], characterIds: Array.from({ length: FILM_LIBRARY_LIMITS.characters + 1 }, (_, at) => `c${at}`) }, /at most 12 library characters/],
  ]) assert.match(validateProjectPatch({ filmLibrary: value }), pattern, JSON.stringify(value));
});

test("the project PATCH saves picks that name library records, refuses unknown ids saving nothing, and the GET reads them back measured", async () => {
  const project = await film();
  const worldRecord = await locations.createLocation({ name: `Matrix Underworld ${randomUUID()}`, description: "The world." });
  await locations.updateLocation(worldRecord.id, { worldLook: "wet neon on black glass" });
  const nook = await placeWithPicture("Neon Gutter Nook", { parentId: worldRecord.id });
  const person = await characters.createCharacter({ name: `Bandwidth ${randomUUID()}`, description: "" });
  const picks = { locationIds: [nook.id], characterIds: [person.id] };
  const saved = await patch(project.id, { filmLibrary: picks });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.deepEqual((await store.getProject(project.id)).filmLibrary, picks);

  const unknown = await patch(project.id, { filmLibrary: { locationIds: [nook.id, "no-such-place"], characterIds: [] } });
  assert.equal(unknown.status, 400); assert.match((await unknown.json()).error, /no-such-place.*Nothing was saved/);
  const malformed = await patch(project.id, { filmLibrary: { locationIds: [nook.id] } });
  assert.equal(malformed.status, 400);
  assert.deepEqual((await store.getProject(project.id)).filmLibrary, picks, "a refused PATCH writes nothing");

  const view = await read(project.id);
  assert.equal(view.status, 200);
  assert.deepEqual(view.body.picks, picks); assert.deepEqual(view.body.limits, FILM_LIBRARY_LIMITS); assert.equal(view.body.adoptedError, null);
  assert.equal(view.body.locations.length, 1);
  const [entry] = view.body.locations;
  assert.deepEqual([entry.id, entry.name, entry.parentId, entry.worldName, entry.worldLook, entry.source, entry.kind], [nook.id, "Neon Gutter Nook", worldRecord.id, worldRecord.name, "wet neon on black glass", "picked", "place"]);
  assert.deepEqual(entry.image, nook.image);
  assert.equal(entry.paletteMeasurement.method, "measured"); assert.match(entry.paletteMeasurement.imageSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(entry.palette.map((row) => [row.name, row.hex, row.share]), [["red", "#C0272D", 0.7], ["cobalt", "#1F47A8", 0.3]],
    "the shape the Look screen reads: palette [{name, hex, share}]");
  assert.deepEqual(view.body.characters, [{ id: person.id, name: person.name, image: null, source: "picked", picked: true }]);

  await locations.deleteLocation(nook.id);
  assert.deepEqual((await read(project.id)).body.missing, { locationIds: [nook.id], characterIds: [] }, "a deleted pick is reported, never silently dropped");
  assert.equal((await read("no-such-project")).status, 404);
  const cleared = await patch(project.id, { filmLibrary: { locationIds: [], characterIds: [] } });
  assert.equal(cleared.status, 200);
});

test("changing the picks makes a Film look stale, and a look made before picks existed is held to having read none", async () => {
  const project = await film();
  const empty = planningSha(planningAbsentInputDigest("film.look", FILM_LIBRARY_REF));
  const before = await sources.currentPlanningInputShas(project);
  assert.equal(before.get(FILM_LIBRARY_REF), empty, "a Film with no picks reads the empty digest");
  assert.equal(await filmLibrarySourceSha(project), empty);
  assert.equal((await filmLookStageDefinition.inputs(project, ""))[FILM_LIBRARY_REF], empty, "look@6 records the picks");

  const legacy = { kind: "film.look", inputs: { "source.film-words:": before.get("source.film-words:") } };
  const current = { kind: "film.look", inputs: { "source.film-words:": before.get("source.film-words:"), [FILM_LIBRARY_REF]: before.get(FILM_LIBRARY_REF) } };
  assert.equal(planningArtifactStaleness(legacy, before).stale, false, "an older look stays fresh while nothing is picked");
  assert.equal(planningRecordedInput(legacy, FILM_LIBRARY_REF), empty);
  assert.equal(planningRecordedInput({ kind: "film.design.style", inputs: {} }, FILM_LIBRARY_REF), undefined, "only the look is held to the picks");
  assert.equal(planningArtifactStaleness(current, before).stale, false);

  const nook = await placeWithPicture(`Nook ${randomUUID()}`);
  assert.equal((await patch(project.id, { filmLibrary: { locationIds: [nook.id], characterIds: [] } })).status, 200);
  const picked = await sources.currentPlanningInputShas(await store.getProject(project.id));
  assert.notEqual(picked.get(FILM_LIBRARY_REF), empty);
  for (const look of [legacy, current]) {
    const staleness = planningArtifactStaleness(look, picked);
    assert.equal(staleness.stale, true);
    assert.deepEqual(staleness.reasons.map((reason) => [reason.input, reason.reason]), [[FILM_LIBRARY_REF, "changed"]]);
  }
  assert.equal(planningArtifactStaleness({ kind: "film.design.style", inputs: legacy.inputs }, picked).stale, false, "a stage that did not read the picks does not go stale on them");

  /* The measured picture is part of what was recorded: a re-pictured pick moves it too. */
  const recorded = { kind: "film.look", inputs: { [FILM_LIBRARY_REF]: picked.get(FILM_LIBRARY_REF) } };
  const reframed = await saveOutputFile(`film-library-test/${nook.id}`, "second.png", await picture(10));
  await locations.updateLocation(nook.id, { image: reframed });
  const repictured = await sources.currentPlanningInputShas(await store.getProject(project.id));
  assert.equal(planningArtifactStaleness(recorded, repictured).stale, true);

  assert.equal((await patch(project.id, { filmLibrary: { locationIds: [], characterIds: [] } })).status, 200);
  const unpicked = await sources.currentPlanningInputShas(await store.getProject(project.id));
  assert.equal(unpicked.get(FILM_LIBRARY_REF), empty);
  assert.equal(planningArtifactStaleness(legacy, unpicked).stale, false, "unpicking returns to exactly what the older look read");
});

test("a picked character is castable while the library is off, so picking or unpicking one moves who the piece may cast", async () => {
  const library = planningCastDigest([{ id: "a", name: "A", castForm: null }, { id: "b", name: "B", castForm: null }]);
  assert.deepEqual(planningCastableDigest({ directorCastsLibrary: false }, library), { characters: [], pieceOnly: true }, "no picks: unchanged");
  assert.deepEqual(planningCastableDigest({ directorCastsLibrary: false, filmLibrary: { locationIds: [], characterIds: ["b", "gone"] } }, library).characters.map((row) => row.id), ["b"]);
  assert.equal(planningCastableDigest({ filmLibrary: { locationIds: [], characterIds: ["b"] } }, library), library, "with the library on, a pick changes nothing");

  const project = await film();
  await store.updateProject(project.id, { directorCastsLibrary: false });
  const person = await characters.createCharacter({ name: `Pick ${randomUUID()}`, description: "" });
  const before = (await sources.currentPlanningInputShas(await store.getProject(project.id))).get("source.castable:");
  assert.equal((await patch(project.id, { filmLibrary: { locationIds: [], characterIds: [person.id] } })).status, 200);
  const after = (await sources.currentPlanningInputShas(await store.getProject(project.id))).get("source.castable:");
  assert.notEqual(after, before);
  assert.deepEqual((await sources.planningCastableLibrary(await store.getProject(project.id))).characters.map((row) => row.id), [person.id]);
});

test("a removed pick does not count toward the limit, and the kept list is capped at twice it", () => {
  const ids = (n, prefix) => Array.from({ length: n }, (_, at) => `${prefix}${at}`);
  const removed = (list) => Object.fromEntries(list.map((id) => [id, null]));
  const thirty = ids(FILM_LIBRARY_LIMITS.locations + 6, "p");
  assert.equal(filmLibraryPicksShapeError({ locationIds: thirty, characterIds: [], overrides: { locations: removed(thirty.slice(0, 6)) } }), null, "24 in use, 6 removed");
  assert.match(filmLibraryPicksShapeError({ locationIds: thirty, characterIds: [], overrides: { locations: removed(thirty.slice(0, 5)) } }), /at most 24 library places it picked; this has 25/);
  const tooMany = ids(FILM_LIBRARY_LIMITS.locations * 2 + 1, "q");
  assert.match(filmLibraryPicksShapeError({ locationIds: tooMany, characterIds: [], overrides: { locations: removed(tooMany.slice(0, 25)) } }), /keeps at most 48 picked library places, removed ones included/);
  const people = ids(FILM_LIBRARY_LIMITS.characters + 2, "c");
  assert.equal(filmLibraryPicksShapeError({ locationIds: [], characterIds: people, overrides: { characters: removed(people.slice(0, 2)) } }), null);
});
