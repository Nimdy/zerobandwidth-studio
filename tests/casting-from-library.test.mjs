/**
 * A LIBRARY RECORD ON THE BOARD (2026-09-06): the casting room made a person
 * official by creating a record from a proof, and the proposal dropped a name
 * the library already held, so a piece remade after its people were built had
 * no way to cast them. A character or a place from the library becomes an
 * official card with no proof, the record's id as officialId; a re-proposal
 * keeps it; the same record twice is refused. Broken on purpose (bottom).
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "casting-from-library-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const locations = await import("@/lib/projects/location-store");
const official = await import("@/lib/projects/casting-official-server");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  delete process.env.COCKPIT_DB_PATH;
});

test("a library character and a library place become official cards on a new board, with no proof, and survive a re-proposal", async () => {
  const zero = await characters.createCharacter({ name: "Zero", description: "A signal wisp of cyan filament; below the hips, ribbons of light." });
  const ocean = await locations.createLocation({ name: "The Ocean of Rings", description: "A field of concentric rings of light under a starless void." });
  const project = await store.createProject({ name: `Remake ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");

  const placed = await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, characterId: zero.id });
  assert.equal(placed.outcome, "added");
  assert.equal(placed.kind, "character");
  assert.equal(placed.officialId, zero.id, "the card's officialId is the library record's id, never a new character");
  const place = await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: ocean.id });
  assert.equal(place.outcome, "added");
  assert.equal(place.officialId, ocean.id);

  let board = (await store.getProject(project.id)).storyboardBoard;
  const card = board.casting.find((c) => c.officialId === zero.id);
  assert.ok(card, "Zero is on the board");
  assert.equal(card.status, "kept");
  assert.equal(card.proofConceptId, null, "no proof: the record's own picture is its proof");
  assert.equal(card.name, "Zero");
  assert.match(card.description, /signal wisp/, "the library's own description rides on the card");
  assert.equal((await characters.listCharacters()).length, 1, "no second Zero was created");

  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, characterId: zero.id })).outcome, "already-on-the-board");
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, characterId: randomUUID() })).outcome, "no-record");
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: randomUUID(), characterId: zero.id })).outcome, "no-project");
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id })).outcome, "no-record", "exactly one record is named");

  // The Director's next proposal keeps the official cards and drops a proposed card of the same name.
  board = await store.setStoryboardCasting(project.id, [
    { kind: "character", name: "Zero", role: "the being", description: "a proposed twin, thin words but a card", picture: "a proposed picture" },
    { kind: "place", name: "The Void", role: "where it begins", description: "an empty dark", picture: "a dark frame" },
  ], "");
  assert.deepEqual(board.casting.filter((c) => c.officialId).map((c) => c.name).sort(), ["The Ocean of Rings", "Zero"], "the official cards survive the proposal");
  assert.equal(board.casting.filter((c) => c.name === "Zero").length, 1, "a proposed twin of an official name is not added");
  assert.ok(board.casting.some((c) => c.name === "The Void" && c.officialId === null), "an ordinary proposal still lands beside them");

  // And a proposed card of the same name gives way when the record arrives afterwards.
  const other = await characters.createCharacter({ name: "Bandwidth", description: "A waveform being." });
  await store.setStoryboardCasting(project.id, [{ kind: "character", name: "Bandwidth", role: "the friend", description: "proposed", picture: "proposed" }], "");
  await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, characterId: other.id });
  board = (await store.getProject(project.id)).storyboardBoard;
  assert.deepEqual(board.casting.filter((c) => c.name === "Bandwidth").map((c) => c.officialId), [other.id], "one Bandwidth card, the library's");
});

test("placing a library place freezes its establishing image onto the project", async () => {
  const beach = await locations.createLocation({ name: "Neon Beach", description: "Night sand and neon." });
  const image = { filename: "establishing.png", subfolder: `location-library/${beach.id}`, type: "output" };
  const folder = path.join(process.env.COMFY_OUTPUT_DIR, image.subfolder);
  await fs.mkdir(folder, { recursive: true });
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  await fs.writeFile(path.join(folder, image.filename), bytes);
  await locations.updateLocation(beach.id, { image });
  const project = await store.createProject({ name: `Place freeze ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const placed = await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: beach.id });
  assert.equal(placed.outcome, "added");
  const frozen = (await store.getProject(project.id)).locationDescriptors[beach.id];
  assert.equal(frozen.image.filename, "establishing.png");
  assert.equal(frozen.byteLength, 8);
  assert.equal(frozen.artifactSha256.length, 64);
});

async function locationImage(location, filename, text) {
  const ref = { filename, subfolder: `location-library/${location.id}`, type: "output" };
  const bytes = Buffer.from(text);
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename), bytes);
  await locations.updateLocation(location.id, { image: ref });
  return { ref, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length };
}

async function locationBoard() {
  const project = await store.createProject({ name: `Exact place ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  return project;
}

test("an exact location-image selection refuses ref, hash, length and source-byte drift before adding a card or descriptor", async () => {
  const location = await locations.createLocation({ name: "Exact corridor", description: "A concrete corridor." });
  const expected = await locationImage(location, "selected.png", "the selected establishing bytes");
  const project = await locationBoard(), before = await store.getProject(project.id);
  const add = (expectedLocationImage) => official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: location.id, expectedLocationImage });
  for (const wrong of [
    { ...expected, ref: { ...expected.ref, filename: "other.png" } },
    { ...expected, sha256: "0".repeat(64) },
    { ...expected, byteLength: expected.byteLength + 1 },
    null,
  ]) {
    await assert.rejects(add(wrong), error => error instanceof store.StoryboardBoardConflictError);
    assert.deepEqual(await store.getProject(project.id), before, "refusal preserves the complete project");
  }
  const file = path.join(process.env.COMFY_OUTPUT_DIR, expected.ref.subfolder, expected.ref.filename);
  await fs.writeFile(file, "different bytes at the selected ref");
  await assert.rejects(add(expected), error => error instanceof store.StoryboardBoardConflictError);
  assert.deepEqual(await store.getProject(project.id), before);
  await locationImage(location, "selected.png", "the selected establishing bytes");
  assert.equal((await add(expected)).outcome, "added");
  assert.deepEqual((await store.getProject(project.id)).locationDescriptors[location.id], {
    name: location.name, description: location.description, image: expected.ref, artifactSha256: expected.sha256, byteLength: expected.byteLength,
  });
});

test("the already-on-board path checks actual frozen image bytes and never substitutes a changed library image", async () => {
  const location = await locations.createLocation({ name: "Frozen corridor", description: "original place" });
  const expected = await locationImage(location, "original.png", "original frozen establishing bytes");
  const project = await locationBoard();
  await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: location.id, expectedLocationImage: expected });
  const replacement = await locationImage(location, "replacement.png", "new library establishing bytes");
  await locations.updateLocation(location.id, { name: "Renamed library corridor" });
  const before = await store.getProject(project.id);
  const add = (expectedLocationImage) => store.addStoryboardCastingCardFromLibrary(project.id, {
    kind: "place", officialId: location.id, name: location.name, description: "", role: "", expectedLocationImage,
  });
  assert.equal((await add(expected)).outcome, "already-on-the-board");
  for (const wrong of [replacement, null]) await assert.rejects(add(wrong), error => error instanceof store.StoryboardBoardConflictError);
  const file = path.join(process.env.COMFY_OUTPUT_DIR, expected.ref.subfolder, expected.ref.filename);
  await fs.writeFile(file, "tampered frozen source bytes");
  await assert.rejects(add(expected), error => error instanceof store.StoryboardBoardConflictError);
  await fs.rm(file);
  await assert.rejects(add(expected), error => error instanceof store.StoryboardBoardConflictError);
  assert.deepEqual(await store.getProject(project.id), before, "all refusals leave the original descriptor and card untouched");
});

test("an explicitly imageless selection and sameNameStands preserve their existing casting authority", async () => {
  const location = await locations.createLocation({ name: "Imageless corridor", description: "A corridor awaiting its establishing image." });
  const project = await locationBoard();
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: location.id, expectedLocationImage: null })).outcome, "added");
  const expected = await locationImage(location, "later.png", "the library gained an image");
  const before = await store.getProject(project.id);
  await assert.rejects(official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: location.id, expectedLocationImage: null }),
    error => error instanceof store.StoryboardBoardConflictError);
  assert.deepEqual(await store.getProject(project.id), before);
  const other = await locationBoard();
  await store.setStoryboardCasting(other.id, [{ kind: "place", name: location.name, role: "", description: "artist proposal", picture: "artist's image" }], "");
  const standing = await store.getProject(other.id);
  const add = (expectedLocationImage) => official.placeLibraryRecordOnStoryboardCasting({ projectId: other.id, locationId: location.id, sameNameStands: true, expectedLocationImage });
  assert.equal((await add(expected)).outcome, "name-on-the-board");
  assert.deepEqual(await store.getProject(other.id), standing);
  await assert.rejects(add(null), error => error instanceof store.StoryboardBoardConflictError);
  assert.deepEqual(await store.getProject(other.id), standing);
});

test("a caller may name the card's role (the Director's Presence does); left out, the library's own label stays", async () => {
  const moss = await characters.createCharacter({ name: "Moss", description: "" });
  const fern = await characters.createCharacter({ name: "Fern", description: "" });
  const project = await store.createProject({ name: `Role ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, characterId: moss.id, role: "Cast by the Director in Presence." })).outcome, "added");
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, characterId: fern.id })).outcome, "added");
  const casting = (await store.getProject(project.id)).storyboardBoard.casting;
  assert.equal(casting.find((card) => card.officialId === moss.id).role, "Cast by the Director in Presence.");
  assert.equal(casting.find((card) => card.officialId === fern.id).role, "From the library, as the piece names them.");
});

test("a caller that only adds (the Director's Presence) leaves a same-named card standing, where the artist's own add replaces a proposal", async () => {
  const { storyboardCastingCardNamed } = await import("@/lib/projects/storyboard-board-types");
  const reed = await characters.createCharacter({ name: "Reed", description: "A tall reed of light." });
  const project = await store.createProject({ name: `Only adding ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  /* A card being designed under the library's name, as "Design a new one instead" leaves one, beside a place of that name. */
  const board = await store.setStoryboardCasting(project.id, [
    { kind: "character", name: "reed ", role: "", description: "A new Reed, being designed.", picture: "The whole figure." },
    { kind: "place", name: "Marsh", role: "", description: "A marsh.", picture: "The marsh, wide." },
  ], "");
  const before = JSON.stringify(board.casting);
  const stood = await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, characterId: reed.id, role: "Cast by the Director in Presence.", sameNameStands: true });
  assert.equal(stood.outcome, "name-on-the-board");
  assert.equal(JSON.stringify((await store.getProject(project.id)).storyboardBoard.casting), before, "nothing is removed and nothing is added");

  /* A place of the same name is not in a person's way. */
  const marsh = await characters.createCharacter({ name: "Marsh", description: "" });
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, characterId: marsh.id, sameNameStands: true })).outcome, "added");
  assert.deepEqual((await store.getProject(project.id)).storyboardBoard.casting.filter((card) => card.name === "Marsh").map((card) => card.kind).sort(), ["character", "place"]);

  /* The artist's own add is unchanged: the proposal gives way to the record. */
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, characterId: reed.id })).outcome, "added");
  assert.deepEqual((await store.getProject(project.id)).storyboardBoard.casting.filter((card) => card.name.trim().toLowerCase() === "reed").map((card) => card.officialId), [reed.id]);

  /* The one rule: kind, name trimmed in any case, and a dropped card does not stand. */
  const card = (o) => ({ kind: "character", name: "Reed", status: "proposed", officialId: null, ...o });
  assert.equal(storyboardCastingCardNamed([card({ name: "  REED " })], "character", "reed")?.name, "  REED ");
  assert.equal(storyboardCastingCardNamed([card({ status: "dropped" })], "character", "Reed"), null);
  assert.equal(storyboardCastingCardNamed([card({ kind: "place" })], "character", "Reed"), null);
  assert.equal(storyboardCastingCardNamed([card({})], "character", "  "), null, "an empty name matches nothing");
});

/*
 * BREAKS WATCHED FAIL (2026-09-06), each restored after:
 *  - the store writing officialId: null → "the card's officialId is the library record's id"
 *  - the store not filtering a proposed card of the same name → "one Bandwidth card"
 */
