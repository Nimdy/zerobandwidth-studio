/** Actual sandboxed proof creation: authored card + selected look, with no house composition. */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "casting-proof-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const { STORYBOARD_CASTING_PROOF_DESIGN_MAX_CHARS, STORYBOARD_SKETCH_MEDIA } = await import("@/lib/projects/storyboard-board-types");
const { emptyStoryboardStyleContract } = await import("@/lib/projects/storyboard-style-contract");
const { composeCastingProofDirection } = await import("@/lib/projects/casting-proof-direction");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const LOOK = { filmLook: "deep indigo black void, electric cyan energy, soft violet magenta trails", tags: "Cosmic Wonder, Signal Beings", world: "a void of light" };
const DESCRIPTION = "A wisp being of electric cyan and deep blue light: the body is black glass threaded with luminous cyan circuit lines, the face has two white eyes of light, the crown is a plume of blue plasma, a ring glyph pulses at the chest, the arms end in bright hands, the lower body becomes a tail of cyan ribbons, the edges dissolve into particles.";
const PICTURE = "A medium-close portrait of Zero inside the void, from the crown of plasma to the chest glyph, facing the viewer, the core lighting the face from below, fine particles drifting.";
/* A place's words name no one: the establishing view is the place alone. */
const PLACE_DESCRIPTION = "A vast field of concentric rings of light beneath a starless void, the rings pulsing warm gold in a slow wave, fine cyan trails in the middle distance, a soft purple nebula far off, the edges of every ring breaking into particles and halos.";
const PLACE_PICTURE = "An establishing view across the field of rings from a high vantage, the nearest rings large and bright, the far rings a haze under the nebula, the void above.";

async function boardWith(kind) {
  const project = await store.createProject({ name: `Proof ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const set = await store.setStoryboardCasting(project.id, [{ kind, name: kind === "character" ? "Zero" : "The Void", role: "The one the piece is about.", description: kind === "character" ? DESCRIPTION : PLACE_DESCRIPTION, picture: kind === "character" ? PICTURE : PLACE_PICTURE }], "");
  return { project, cardId: set.casting[0].id };
}

test("a character proof keeps the authored picture and description without adding a pose or construction", async () => {
  const { project, cardId } = await boardWith("character");
  const ensured = await store.ensureStoryboardCastingProof(project.id, cardId, LOOK);
  assert.equal(ensured.outcome, "created");
  const concept = ensured.board.concepts.find(c => c.id === ensured.conceptId);
  assert.equal(concept.design, `${PICTURE}\n${DESCRIPTION}`);
  assert.deepEqual(concept.target, ["Zero"]);
  assert.deepEqual(concept.tags, ["Cosmic Wonder", "Signal Beings"]);
  assert.deepEqual(concept.style, [LOOK.filmLook]);
});

test("a proof carries both selected style fields regardless of the board's sketch medium", async () => {
  for (const medium of STORYBOARD_SKETCH_MEDIA) {
    const { project, cardId } = await boardWith("character");
    const style = { ...emptyStoryboardStyleContract(), filmLook: LOOK.filmLook, styleTags: "flat gouache, plain pigment" };
    const updated = await store.updateStoryboardBoardStyleContract(project.id, style, "drawn", medium.id);
    assert.equal(updated.outcome, "saved");
    const ensured = await store.ensureStoryboardCastingProof(project.id, cardId, LOOK);
    assert.equal(ensured.board.sketchMedium, medium.id, "the test actually stores the selected medium");
    const concept = ensured.board.concepts.find(c => c.id === ensured.conceptId);
    assert.deepEqual(concept.style, [LOOK.filmLook, style.styleTags], medium.id);
    assert.ok(!concept.style.includes(medium.clause));
  }
});

test("a place proof retains authored people and exclusions without forcing an establishing view", async () => {
  const project = await store.createProject({ name: `Authored place ${randomUUID().slice(0,8)}` });
  await store.createStoryboardBoard(project.id, "Board");
  const picture = "A flat painted diagram. A small figure marks the scale.";
  const description = "A water body without a horizon. The space is not a being. Her reflection is absent.";
  const board = await store.setStoryboardCasting(project.id, [{ kind: "place", name: "Space", role: "The setting", picture, description }], "");
  const ensured = await store.ensureStoryboardCastingProof(project.id, board.casting[0].id, LOOK);
  const concept = ensured.board.concepts.find(c => c.id === ensured.conceptId);
  assert.equal(concept.design, `${picture}\n${description}`);
  assert.deepEqual(concept.target, ["Space"]);
  assert.deepEqual(concept.tags, ["Cosmic Wonder", "Signal Beings"]);
  assert.deepEqual(concept.style, [LOOK.filmLook]);
});

test("a click while the Run is admitted but not yet claimed answers drawing and keeps the seed", async () => {
  const { project, cardId } = await boardWith("character");
  const first = await store.ensureStoryboardCastingProof(project.id, cardId, LOOK);
  const seed = first.board.concepts.find((c) => c.id === first.conceptId).seed;
  /* The ledger says a Run is admitted for this concept; nothing has claimed it yet, so artRunId is still null. */
  const admitted = (conceptId) => conceptId === first.conceptId;
  const second = await store.ensureStoryboardCastingProof(project.id, cardId, LOOK, admitted);
  assert.equal(second.outcome, "drawing", "admitted counts as drawing");
  assert.equal(second.conceptId, first.conceptId);
  assert.equal(second.board.concepts.find((c) => c.id === first.conceptId).seed, seed, "the seed under the admitted Run is untouched");
  /* Without a Run in the ledger, asking again reseeds, as Draw again should. */
  const third = await store.ensureStoryboardCastingProof(project.id, cardId, LOOK, () => false);
  assert.equal(third.outcome, "reseeded");
  assert.notEqual(third.board.concepts.find((c) => c.id === first.conceptId).seed, seed);
});


test("a blank proof look remains unspecified instead of inheriting a drawing medium", async () => {
  const { project, cardId } = await boardWith("character");
  const ensured = await store.ensureStoryboardCastingProof(project.id, cardId, { filmLook: "", tags: "", world: "" });
  const concept = ensured.board.concepts.find(c => c.id === ensured.conceptId);
  assert.deepEqual(concept.style, []);
  assert.deepEqual(concept.tags, []);
  assert.equal(concept.design, `${PICTURE}\n${DESCRIPTION}`);
});

test("human, filament, painted and abstract proof cards retain their own picture and construction", async () => {
  for (const fixture of [
    { kind: "character", name: "Mara", picture: "A distant woman in profile.", description: "Broad shoulders, square jaw, wool coat.", filmLook: "cinematic photography", styleTags: "soft daylight" },
    { kind: "character", name: "Thread", picture: "An amber loop in the upper left.", description: "A single filament, frayed at one end.", filmLook: "luminous line art", styleTags: "plain surfaces" },
    { kind: "character", name: "Paper", picture: "A blue oval above a red rectangle.", description: "A flat painted figure.", filmLook: "gouache", styleTags: "visible brush marks" },
    { kind: "place", name: "Void", picture: "Indigo pressure without ground or horizon.", description: "An abstract volume.", filmLook: "abstract", styleTags: "soft colour fields" },
  ]) {
    const project = await store.createProject({ name: fixture.name });
    await store.createStoryboardBoard(project.id, "Board");
    await store.updateStoryboardBoardStyleContract(project.id, { ...emptyStoryboardStyleContract(), styleTags: fixture.styleTags }, "drawn", "graphite");
    const board = await store.setStoryboardCasting(project.id, [{ ...fixture, role: "The subject" }], "");
    const ensured = await store.ensureStoryboardCastingProof(project.id, board.casting[0].id, { filmLook: fixture.filmLook, tags: fixture.kind, world: "Unrelated staging must not override this picture." });
    const concept = ensured.board.concepts.find(c => c.id === ensured.conceptId);
    assert.equal(concept.design, `${fixture.picture}\n${fixture.description}`);
    assert.deepEqual(concept.target, [fixture.name]);
    assert.deepEqual(concept.style, [fixture.filmLook, fixture.styleTags]);
  }
});

test("proof direction preserves text bytes within the existing bound and retains both long selected style fields", () => {
  const picture = "Her reflection.\n  A figure remains small.";
  const description = "A water body; no horizon.";
  const filmLook = Array.from({ length: 15 }, (_, i) => `colour ${i}`).join(", ");
  const result = composeCastingProofDirection({ name: "Space", picture, description }, { styleContract: { styleTags: "flat pigment" } }, { filmLook, tags: "abstract", world: "" });
  assert.equal(result.design, `${picture}\n${description}`);
  assert.deepEqual(result.style, [filmLook, "flat pigment"]);
  const capped = composeCastingProofDirection({ name: "n".repeat(90), picture: "p".repeat(700), description: "d".repeat(1400) }, { styleContract: null }, { filmLook: "", tags: "1,2,3,4,5,6,7", world: "" });
  assert.equal(capped.title.length, 60);
  assert.equal(capped.design.length, STORYBOARD_CASTING_PROOF_DESIGN_MAX_CHARS);
  assert.deepEqual(capped.tags, ["1", "2", "3", "4", "5", "6"]);
});
