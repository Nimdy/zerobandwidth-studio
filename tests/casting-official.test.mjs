/**
 * OFFICIAL, ON THE ARTIST'S WORD (#130, step 4): a card with an approved proof
 * becomes a character whose headshot is the proof's bytes, selected as the
 * source, or a location with the proof as its view; the card is marked with
 * the record's id. Held against a real sandboxed store with the picture file
 * and the hashing faked: refused without a proof, done once, kept official.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "casting-official-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const locations = await import("@/lib/projects/location-store");
const official = await import("@/lib/projects/casting-official-server");
const { characterBaselineReadiness } = await import("@/lib/projects/character-source");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const LOOK = { filmLook: "near-black darkness", tags: "Abstract", world: "a void" };
const card = (kind, name) => ({
  kind, name, role: `${name} in the piece.`,
  description: "Late twenties, slight build, close-cropped dark hair, a long charcoal coat over a plain shirt, thin pale scars of light along the hands and neck; stands very still with the shoulders drawn in.",
  picture: "A medium portrait inside the black hall of glass, the figure standing among hanging panels, one hand half raised toward the nearest panel.",
});
const ART = { ref: { filename: "proof.png", subfolder: "storyboard/x", type: "output" }, width: 1344, height: 768 };

async function boardWith(kind, name, { drawn }) {
  const project = await store.createProject({ name: `Official ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const set = await store.setStoryboardCasting(project.id, [card(kind, name)], "");
  const id = set.casting[0].id;
  const ensured = await store.ensureStoryboardCastingProof(project.id, id, LOOK);
  if (drawn) {
    /* The picture lands the way the worker lands it: claimed under a run, then adopted. */
    const concept = ensured.board.concepts.find((c) => c.id === ensured.conceptId);
    const { storyboardConceptSourceSha256, storyboardConceptSourceSnapshot } = await import("@/lib/projects/storyboard-concept-contract");
    const sha = storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(project.id, concept));
    const runId = randomUUID();
    assert.equal((await store.claimStoryboardConceptRender(project.id, concept.id, runId, sha)).outcome, "claimed");
    assert.equal((await store.adoptStoryboardConceptRender(project.id, concept.id, runId, sha, ART)).outcome, "adopted");
  }
  return { project, cardId: id };
}

/* Only the PROOF'S bytes are faked (no picture was rendered); the copy, the attach and the hashed selection are the real store on the sandboxed output dir. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const fakeFiles = () => ({
  readBytes: async (ref) => { assert.equal(ref.filename, "proof.png", "the proof's own bytes"); return new Uint8Array(PNG); },
});

test("a person's card becomes a character with the proof as its selected headshot source, and reads as ready", async () => {
  const { project, cardId } = await boardWith("character", "Zero", { drawn: true });
  const files = fakeFiles();
  const result = await official.createStoryboardCastingOfficial({ projectId: project.id, cardId }, files);
  assert.equal(result.outcome, "created");
  assert.equal(result.kind, "character");
  assert.equal(result.name, "Zero");
  const character = await characters.getCharacter(result.officialId);
  assert.equal(character.name, "Zero");
  assert.match(character.description, /charcoal coat/);
  assert.match(character.views.headshot.subfolder, /^character-library\//, "the bytes went into the character's own inventory");
  assert.match(character.views.headshot.filename, /^proof-headshot-/, "the proof is the headshot");
  assert.equal(character.sourceArtifact.selectedFrom.view, "headshot", "and the headshot is the selected, hashed source");
  assert.match(character.sourceArtifact.artifactSha256, /^[0-9a-f]{64}$/);
  assert.equal(characterBaselineReadiness(character).ready, true, "READY: the piece can cast this character the moment it exists");
  const board = (await store.getProject(project.id)).storyboardBoard;
  assert.equal(board.casting[0].officialId, result.officialId);
  assert.equal(board.casting[0].status, "kept");
  const again = await official.createStoryboardCastingOfficial({ projectId: project.id, cardId }, files);
  assert.equal(again.outcome, "already-official", "done once");
  assert.equal((await characters.listCharacters()).filter((c) => c.name === "Zero").length, 1, "nothing created twice");
  /* A re-proposal keeps the official card. */
  const reproposed = await store.setStoryboardCasting(project.id, [card("place", "The hall")], "");
  assert.deepEqual(reproposed.casting.map((c) => [c.name, c.officialId !== null]), [["Zero", true], ["The hall", false]]);
  const bare = await characters.createCharacter({ name: "Proof of readiness", description: "" });
  assert.equal(characterBaselineReadiness(bare).ready, false, "a character with no selected headshot is not ready; the official step is what makes one");
});

test("a place's card becomes a location with the proof as its establishing view", async () => {
  const { project, cardId } = await boardWith("place", "The hall", { drawn: true });
  const files = fakeFiles();
  const result = await official.createStoryboardCastingOfficial({ projectId: project.id, cardId }, files);
  assert.equal(result.outcome, "created");
  assert.equal(result.kind, "place");
  const location = await locations.getLocation(result.officialId);
  assert.equal(location.name, "The hall");
  assert.match(location.image.filename, /^proof-/);
  assert.match(location.image.subfolder, /^location-library\//);
  assert.equal((await store.getProject(project.id)).storyboardBoard.casting[0].officialId, result.officialId);
});

test("no proof, no record; no card, no record", async () => {
  const { project, cardId } = await boardWith("character", "Nobody yet", { drawn: false });
  const files = fakeFiles();
  assert.equal((await official.createStoryboardCastingOfficial({ projectId: project.id, cardId }, files)).outcome, "no-proof");
  assert.equal((await characters.listCharacters()).some((c) => c.name === "Nobody yet"), false, "nothing created");
  assert.equal((await official.createStoryboardCastingOfficial({ projectId: project.id, cardId: "missing" }, files)).outcome, "no-card");
  assert.equal((await official.createStoryboardCastingOfficial({ projectId: "missing", cardId }, files)).outcome, "no-project");
});
