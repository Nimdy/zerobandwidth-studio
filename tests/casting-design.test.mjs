/**
 * A CHARACTER OR PLACE, DESIGNED IN CONVERSATION (#169). The owner,
 * 2026-09-15: "the user can tell the AI Director what should the chars look
 * like... cartoon, human, animals... whatever people can artistically think
 * of... then once those are approved". Held against a sandboxed store with the
 * local brain answered here: the words each candidate is drawn from carry no
 * name; the conversation rewrites a card and never writes over the artist's
 * own edit; three candidates keep their seeds unless asked, a person is drawn
 * portrait; the pick is one of the card's own; a full-body pick becomes the
 * character's front source; and the proposal reads the Bible and the chosen
 * direction.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "casting-design-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const design = await import("@/lib/projects/casting-design");
const server = await import("@/lib/projects/casting-design-server");
const official = await import("@/lib/projects/casting-official-server");
const D = await import("@/lib/projects/directions");
const B = await import("@/lib/projects/project-bible");
const conceptContract = await import("@/lib/projects/storyboard-concept-contract");
const lane = await import("@/lib/projects/storyboard-concept-workflow-package-contract");
const { characterBaselineReadiness, characterIdentityBound } = await import("@/lib/projects/character-source");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const MANIFEST = "# The piece\n\nZero's human form stands in the fracture. Bandwidth is a violet-cyan flow. The grid is an endless lattice of light.\n\n# Scene one\n\nZero waits.\n";
const DIGEST = {
  summary: "",
  characters: [
    { name: "Zero", form: "human", quote: "Zero's human form stands in the fracture." },
    { name: "Bandwidth", form: "violet-cyan flow", quote: "Bandwidth is a violet-cyan flow." },
  ],
  places: [{ name: "The Grid", quote: "The grid is an endless lattice of light." }],
  rules: [], look: [], timing: [], music: [],
};
const STRUCTURES = { directions: ["Episodic discovery arc", "Parallel convergence", "Pure visual montage"].map((name, i) => ({ title: `Title ${"ABC"[i]}`, logline: `Logline ${"ABC"[i]}.`, structure: { name, meaning: "How it unfolds." } })), thinking: "" };
const OPTION = {
  cast: [{ name: "Zero", form: "human" }, { name: "Bandwidth", form: "violet-cyan flow" }],
  world: { world: "A pressure field of black indigo.", staging: "One figure.", light: "A crack of white light.", filmLook: "Digital pressure film, high contrast.", tags: "fracture, pressure" },
  palette: [{ hex: "#000022", role: "world pressure" }, { hex: "#8a2be2", role: "Bandwidth flow" }],
  arc: [{ movement: "Crack", emotion: "dread", seconds: 0, intensity: 5 }],
  frames: [1, 2, 3, 4].map((i) => ({ title: `Frame ${i}`, picture: `A crack of light, moment ${i}.` })),
  thinking: "",
};

/** A piece whose manifest is read and whose Direction A is chosen. */
async function decidedPiece(name = "Cast design") {
  const created = await store.createProject({ name: `${name} ${randomUUID().slice(0, 6)}`, castPolicy: "ensemble" });
  await store.updateProject(created.id, { treatment: MANIFEST, targetDurationSeconds: 60 });
  for (const section of B.projectBibleSections(MANIFEST)) {
    await store.setProjectBibleEntry(created.id, { sectionSha256: section.sha256, title: section.title, digest: section.index === 1 ? DIGEST : B.PROJECT_BIBLE_EMPTY_DIGEST, dropped: [], passId: "p" });
  }
  await store.createStoryboardBoard(created.id, "Board");
  const { structures } = D.parseDirectionStructures(STRUCTURES);
  const known = B.projectBibleCharacters((await store.getProject(created.id)).bible);
  const options = structures.map((structure) => D.parseDirectionOption(OPTION, { ...structure, id: randomUUID() }, { targetSeconds: 60, characters: known }).option);
  const board = await store.setStoryboardDirections(created.id, { options, note: "", bibleSha256: "b".repeat(64) });
  assert.equal((await store.chooseStoryboardDirection(created.id, options[0].id, board.directions.createdAt)).outcome, "chosen");
  return created.id;
}

const ZERO = { kind: "character", name: "Zero", role: "The one who waits.", description: "Zero is a lean young man in a grey coat.", picture: "Zero stands full length in the fracture, whole figure.", subject: "a lean young man in a grey coat", form: "human", bibleQuote: "Zero's human form stands in the fracture." };
const GRID = { kind: "place", name: "The Grid", role: "Where it opens.", description: "The Grid is an endless lattice of light.", picture: "The Grid seen wide, empty.", subject: "an endless lattice of light" };

async function withCards(projectId, cards = [ZERO, GRID]) {
  const board = await store.setStoryboardCasting(projectId, cards, "");
  return Object.fromEntries(board.casting.map((card) => [card.name, card.id]));
}

async function land(projectId, conceptId) {
  const concept = (await store.getProject(projectId)).storyboardBoard.concepts.find((c) => c.id === conceptId);
  const snapshot = conceptContract.storyboardConceptSourceSnapshot(projectId, concept);
  const sha = conceptContract.storyboardConceptSourceSha256(snapshot);
  const runId = randomUUID();
  assert.equal((await store.claimStoryboardConceptRender(projectId, conceptId, runId, sha)).outcome, "claimed");
  assert.equal((await store.adoptStoryboardConceptRender(projectId, conceptId, runId, sha, { ref: { filename: `${conceptId}.png`, subfolder: "storyboard/x", type: "output" }, width: snapshot.width, height: snapshot.height })).outcome, "adopted");
}

test("a candidate is drawn from the card's words with its name said as what it is, and the look's own style", () => {
  const board = { styleContract: { styleTags: "grain, halation" } };
  const look = { filmLook: "Digital pressure film.", tags: "fracture, pressure, luminous" };
  const person = design.composeCastingCandidateDirection({ ...ZERO, description: "Zero's coat is grey. Zero waits." }, board, look);
  assert.equal(person.title, "Zero", "the name is the title, a label");
  assert.deepEqual(person.target, ["a lean young man in a grey coat"]);
  assert.equal(person.design, "The lean young man in a grey coat stands full length in the fracture, whole figure.\nThe lean young man in a grey coat's coat is grey. The lean young man in a grey coat waits.", "the name never reaches the words the model reads: it is said as the card's subject");
  assert.deepEqual(person.style, ["Digital pressure film.", "grain, halation"]);
  assert.deepEqual(person.tags, ["fracture", "pressure", "luminous"]);
  const formed = design.composeCastingCandidateDirection({ ...ZERO, subject: "" }, board, look);
  assert.deepEqual(formed.target, ["the human"], "no subject: the form the direction casts");
  assert.match(formed.design, /^The human stands/);
  const unformed = design.composeCastingCandidateDirection({ ...ZERO, form: null, subject: "" }, board, look);
  assert.deepEqual(unformed.target, ["the subject"], "no form and no subject: the subject, never the name");
  assert.match(unformed.design, /^The subject stands/);
  assert.match(design.composeCastingCandidateDirection({ ...GRID, subject: "" }, board, look).design, /^The place seen wide, empty\./);
  assert.deepEqual(design.composeCastingCandidateDirection({ ...ZERO, subject: "Zero as a robot" }, board, look).target, ["The human as a robot"], "a name in the subject is said as the form");
});

test("a card is grounded in what the Bible says and the form the chosen direction casts it in", () => {
  const bible = { version: 1, entries: [{ sectionSha256: "s", title: "t", digest: { ...DIGEST, characters: [...DIGEST.characters, { name: "Zero", form: "wisp", quote: "Zero's wisp form is light." }] }, dropped: [], passId: "p", readAt: "" }] };
  assert.deepEqual(design.castingCardGrounding({ kind: "character", name: "Zero" }, bible, { cast: [{ name: "Zero", form: "wisp" }] }), { form: "wisp", bibleQuote: "Zero's wisp form is light." }, "the direction's cast form, and the quote that says it");
  assert.deepEqual(design.castingCardGrounding({ kind: "character", name: "Zero" }, bible, { cast: [] }), { form: null, bibleQuote: "Zero's human form stands in the fracture." }, "two forms and no cast form: none chosen for the artist");
  assert.deepEqual(design.castingCardGrounding({ kind: "character", name: "bandwidth" }, bible, null), { form: "violet-cyan flow", bibleQuote: "Bandwidth is a violet-cyan flow." }, "the Bible's only form");
  assert.deepEqual(design.castingCardGrounding({ kind: "place", name: "The Grid" }, bible, null), { form: null, bibleQuote: "The grid is an endless lattice of light." });
});

test("the Director's revision needs a reply, keeps what it leaves out, and never puts the name in the subject or the picture", () => {
  assert.equal(design.parseCastingCardRevision({ description: "x", picture: "y" }, ZERO), null, "no reply: the artist would not hear what changed");
  const kept = design.parseCastingCardRevision({ reply: "Made him a cartoon." }, ZERO);
  assert.equal(kept.revision.description, ZERO.description);
  assert.equal(kept.revision.picture, ZERO.picture.replace("Zero", "The lean young man in a grey coat"));
  const named = design.parseCastingCardRevision({ reply: "Done.", subject: "Zero as a cartoon robot kid", picture: "Zero's round head gleams.", description: "Zero is a cartoon robot kid." }, ZERO);
  assert.equal(named.revision.subject, "The human as a cartoon robot kid", "capitalised where the name opened the phrase");
  assert.equal(named.revision.picture, "The human as a cartoon robot kid's round head gleams.", "the picture names the design as the new subject says it");
  const robot = design.parseCastingCardRevision({ reply: "Done.", subject: "a small cartoon robot", picture: "Zero, the whole robot, head to feet." }, ZERO);
  assert.equal(robot.revision.picture, "The small cartoon robot, the whole robot, head to feet.", "a design changed in talk is named as it is now, not as the manifest's form");
  assert.equal(named.revision.description, "Zero is a cartoon robot kid.", "the description is the record's words and keeps the name");
  assert.deepEqual(named.dropped.map((drop) => drop.what), ["the subject: Zero", "the picture: Zero"]);
});

test("talking to a card rewrites its words from the direction and the manifest, keeps the talk, and refuses an official card", async () => {
  const projectId = await decidedPiece();
  const ids = await withCards(projectId);
  const prompts = [];
  const brain = async (messages) => {
    prompts.push(messages);
    return JSON.stringify({ reply: prompts.length === 1 ? "Zero is a small cartoon robot now; the manifest's human is gone, as you asked." : "Gave him a red scarf.", subject: "a small cartoon robot", description: "A small cartoon robot with a round head.", picture: "The whole small robot from head to feet on a plain ground." });
  };
  const first = await server.talkToCastingCard(projectId, ids.Zero, "make him a cartoon robot", { brain });
  assert.equal(first.reply, "Zero is a small cartoon robot now; the manifest's human is gone, as you asked.");
  assert.equal(first.card.subject, "a small cartoon robot");
  assert.equal(first.card.description, "A small cartoon robot with a round head.");
  assert.deepEqual(first.card.conversation.map((turn) => [turn.from, turn.text]), [["artist", "make him a cartoon robot"], ["director", first.reply]]);
  assert.match(prompts[0][1].content, /THE CHOSEN DIRECTION: A · Title A/);
  assert.match(prompts[0][1].content, /Cast in this direction: Zero \(human\); Bandwidth \(violet-cyan flow\)/);
  assert.match(prompts[0][1].content, /What the manifest says: "Zero's human form stands in the fracture\."/);
  assert.match(prompts[0][1].content, /THE ARTIST NOW: make him a cartoon robot/);
  const second = await server.talkToCastingCard(projectId, ids.Zero, "add a red scarf", { brain });
  assert.match(prompts[1][1].content, /The talk so far:\nARTIST: make him a cartoon robot\nDIRECTOR: Zero is a small cartoon robot now/, "the next message reads the talk before it");
  assert.equal(second.reply, "Gave him a red scarf.", "the reply is kept verbatim");
  assert.deepEqual(second.dropped, [{ what: "the card's words", reason: "the Director's answer left them exactly as they were; say what should change, or edit the words" }], "a reply that says it changed the card while its words came back the same is named for what it did");
  assert.equal(first.dropped.length, 0, "a real rewrite carries no such note");

  await store.markStoryboardCastingCardOfficial(projectId, ids.Zero, "character-1");
  await assert.rejects(server.talkToCastingCard(projectId, ids.Zero, "taller", { brain }), (error) => error.status === 409 && /is official/.test(error.message));
  await assert.rejects(server.talkToCastingCard(projectId, ids["The Grid"], "   ", { brain }), (error) => error.status === 400);
});

test("the Director never writes over the artist's own edit made while it was writing", async () => {
  const projectId = await decidedPiece("Stale talk");
  const ids = await withCards(projectId);
  let calls = 0;
  const brain = async () => {
    calls += 1;
    /* The artist saves their own words while the brain writes. */
    await server.editCastingCardWords(projectId, ids.Zero, { description: "The artist's own words: a tall woman in white." });
    return JSON.stringify({ reply: "Rewrote it.", subject: "a robot", description: "A robot.", picture: "The whole robot." });
  };
  await assert.rejects(server.talkToCastingCard(projectId, ids.Zero, "a robot", { brain }), (error) => error.status === 409 && /your edit stands/.test(error.message));
  assert.equal(calls, 1);
  const card = (await store.getProject(projectId)).storyboardBoard.casting.find((entry) => entry.id === ids.Zero);
  assert.equal(card.description, "The artist's own words: a tall woman in white.");
  assert.equal(card.conversation, undefined, "nothing of the refused rewrite is kept");
});

test("three candidates: portrait for a person, their own seeds kept unless asked, the new words drawn again, nothing reseeded under a Run, and klein only on the Spark", async () => {
  const projectId = await decidedPiece("Candidates");
  const ids = await withCards(projectId);
  await assert.rejects(server.castingCandidateConcepts(projectId, ids.Zero, { engine: "flux2-klein" }, { hardwareProfileId: () => "rtx5090" }), (error) => error.status === 409 && /runs only on/.test(error.message));
  const spark = { hardwareProfileId: () => "dgx-spark", admitted: () => false };
  const first = await server.castingCandidateConcepts(projectId, ids.Zero, {}, spark);
  assert.equal(first.engine, "flux2-klein-card", "klein base at high quality by default where it runs");
  assert.equal(first.conceptIds.length, 3);
  assert.deepEqual(first.toDraw, first.conceptIds);
  const conceptsOf = async () => { const board = (await store.getProject(projectId)).storyboardBoard; return first.conceptIds.map((id) => board.concepts.find((c) => c.id === id)); };
  let drawn = await conceptsOf();
  assert.ok(drawn.every((c) => c.raster === "portrait" && c.engine === "flux2-klein-card" && c.role === "character" && c.castingCardId === ids.Zero));
  assert.equal(new Set(drawn.map((c) => c.seed)).size, 3, "three seeds");
  assert.ok(drawn.every((c) => !c.target.join(" ").includes("Zero") && !c.design.includes("Zero")));
  const payload = lane.createStoryboardConceptPreviewPayload({ projectId, concept: drawn[0] });
  assert.deepEqual([payload.resource.sourceSnapshot.width, payload.resource.sourceSnapshot.height], [768, 1344], "the whole figure fills the height");

  for (const id of first.conceptIds) await land(projectId, id);
  const again = await server.castingCandidateConcepts(projectId, ids.Zero, {}, spark);
  assert.deepEqual(again.toDraw, [], "drawn from these words already: nothing to draw");
  assert.deepEqual((await conceptsOf()).map((c) => c.seed), drawn.map((c) => c.seed));

  await store.pickStoryboardCastingCandidate(projectId, ids.Zero, first.conceptIds[1]);
  await server.editCastingCardWords(projectId, ids.Zero, { picture: "The whole figure in a red scarf." });
  const reworded = await server.castingCandidateConcepts(projectId, ids.Zero, {}, spark);
  assert.deepEqual(reworded.toDraw, first.conceptIds, "every candidate drawn from earlier words is drawn again with the new ones");
  assert.equal((await store.getProject(projectId)).storyboardBoard.casting.find((c) => c.id === ids.Zero).proofConceptId, null, "the picked picture is gone, so is the pick");

  const inFlight = first.conceptIds[0];
  const one = await server.castingCandidateConcepts(projectId, ids.Zero, { index: 2, redraw: true }, { ...spark, admitted: (id) => id === inFlight });
  assert.deepEqual(one.toDraw, [first.conceptIds[2]], "one index: that one alone");
  const all = await server.castingCandidateConcepts(projectId, ids.Zero, { redraw: true }, { ...spark, admitted: (id) => id === inFlight });
  assert.ok(!all.toDraw.includes(inFlight), "a candidate with a Run admitted is never reseeded under it");

  const place = await server.castingCandidateConcepts(projectId, ids["The Grid"], { engine: "z-image-turbo" }, spark);
  const grid = (await store.getProject(projectId)).storyboardBoard.concepts.find((c) => c.id === place.conceptIds[0]);
  assert.equal(grid.raster, undefined, "a place stays landscape, its snapshot the lane's original");
  assert.equal(grid.engine, undefined, "Z-Image concepts carry no engine key");
});

test("a portrait raster is the only size a concept adds; any other is refused", async () => {
  const projectId = await decidedPiece("Raster");
  const ids = await withCards(projectId);
  const { conceptIds } = await server.castingCandidateConcepts(projectId, ids.Zero, { engine: "z-image-turbo" }, { hardwareProfileId: () => "rtx5090", admitted: () => false });
  const concept = (await store.getProject(projectId)).storyboardBoard.concepts.find((c) => c.id === conceptIds[0]);
  const payload = lane.createStoryboardConceptPreviewPayload({ projectId, concept });
  const squashed = structuredClone(payload);
  squashed.resource.sourceSnapshot.width = 768;
  squashed.resource.sourceSnapshot.height = 768;
  squashed.resource.sourceSha256 = conceptContract.storyboardConceptSourceSha256(squashed.resource.sourceSnapshot);
  squashed.bindings = squashed.bindings.map((binding) => (binding.slotId === "height" ? { ...binding, value: 768 } : binding));
  assert.throws(() => lane.assertStoryboardConceptPreviewPayload(squashed), /pinned to 1344x768, or 768x1344/);
  const crossed = structuredClone(payload);
  crossed.bindings = crossed.bindings.map((binding) => (binding.slotId === "width" ? { ...binding, value: 1344 } : binding.slotId === "height" ? { ...binding, value: 768 } : binding));
  assert.throws(() => lane.assertStoryboardConceptPreviewPayload(crossed), /pinned/, "the bindings must match the snapshot's raster");
});

test("the pick is one of the card's own drawn candidates; a full-body pick becomes the character's front source, bound but not yet confirmed", async () => {
  const projectId = await decidedPiece("Pick");
  const ids = await withCards(projectId);
  const { conceptIds } = await server.castingCandidateConcepts(projectId, ids.Zero, { engine: "z-image-turbo" }, { hardwareProfileId: () => "rtx5090", admitted: () => false });
  await assert.rejects(server.pickCastingCandidate(projectId, ids.Zero, conceptIds[0]), (error) => error.status === 409 && /not drawn yet/.test(error.message));
  const grid = await server.castingCandidateConcepts(projectId, ids["The Grid"], { engine: "z-image-turbo" }, { hardwareProfileId: () => "rtx5090", admitted: () => false });
  await land(projectId, grid.conceptIds[0]);
  await assert.rejects(server.pickCastingCandidate(projectId, ids.Zero, grid.conceptIds[0]), (error) => error.status === 409 && /not one of this card's candidates/.test(error.message));
  await land(projectId, conceptIds[1]);
  const { board } = await server.pickCastingCandidate(projectId, ids.Zero, conceptIds[1]);
  assert.equal(board.casting.find((c) => c.id === ids.Zero).proofConceptId, conceptIds[1]);

  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const result = await official.createStoryboardCastingOfficial({ projectId, cardId: ids.Zero }, { readBytes: async () => new Uint8Array(PNG) });
  assert.equal(result.outcome, "created");
  const character = await characters.getCharacter(result.officialId);
  assert.match(character.views.front.filename, /^proof-front-/, "the whole figure is the front");
  assert.equal(character.views.headshot ?? null, null, "never a headshot");
  assert.equal(character.sourceArtifact.selectedFrom.view, "front", "selected, hashed, as the source");
  assert.equal(characterIdentityBound(character), true, "castable on the board and in the build");
  assert.equal(characterBaselineReadiness(character).ready, false, "not confirmed until the artist confirms a Headshot made from it");
  const recipes = await import("@/lib/projects/character-managed-reference-recipe");
  const { characterManagedReferenceSourceReady } = await import("@/lib/projects/character-source");
  assert.equal(characterManagedReferenceSourceReady(recipes.CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE, character), true, "its Headshot can be made from the front, so the studio opens the Headshot workbench for it");
  assert.equal(characterManagedReferenceSourceReady(recipes.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE, character), true, "and its Full Body re-drawn from the front");
});

test("a library record's card can be designed anew, leaving the record in the library; the Director's fit note is kept on it", async () => {
  const projectId = await decidedPiece("Library");
  const bandwidth = await characters.createCharacter({ name: "Bandwidth", description: "A woman in a white dress." });
  const placed = await official.placeLibraryRecordOnStoryboardCasting({ projectId, characterId: bandwidth.id });
  assert.equal(placed.outcome, "added");
  const prompts = [];
  const notes = await server.writeCastingFitNotes(projectId, [{ cardId: placed.cardId, kind: "character", name: "Bandwidth", description: "A woman in a white dress." }], {
    brain: async (messages) => { prompts.push(messages); return JSON.stringify({ fit: "She is human here, but this direction casts Bandwidth as a violet-cyan flow." }); },
  });
  assert.equal(notes.written, 1);
  assert.match(prompts[0][1].content, /THE LIBRARY RECORD: Bandwidth: A woman in a white dress\./);
  assert.match(prompts[0][1].content, /Cast in this direction: .*Bandwidth \(violet-cyan flow\)/);
  let card = (await store.getProject(projectId)).storyboardBoard.casting.find((c) => c.id === placed.cardId);
  assert.equal(card.fitNote, "She is human here, but this direction casts Bandwidth as a violet-cyan flow.");

  await server.redesignCastingCard(projectId, placed.cardId);
  card = (await store.getProject(projectId)).storyboardBoard.casting.find((c) => c.id === placed.cardId);
  assert.equal(card.officialId, null);
  assert.equal(card.status, "proposed");
  assert.equal(card.fitNote, undefined);
  assert.ok(await characters.getCharacter(bandwidth.id), "the library record stays");
  await assert.rejects(server.redesignCastingCard(projectId, placed.cardId), (error) => error.status === 409, "a card not placed from the library is not redesigned this way");
});

test("the proposal reads the Bible's brief and the chosen direction, and each card carries its quote, form and subject", async (context) => {
  const projectId = await decidedPiece("Proposal");
  /* A name the library holds is cast from the library, not designed; this piece's library is empty. */
  for (const character of await characters.listCharacters()) await characters.deleteCharacter(character.id);
  const { POST } = await import("../app/api/projects/[projectId]/storyboard-board/casting/route.ts");
  const prompts = [];
  context.mock.method(globalThis, "fetch", async (url, init) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    const messages = JSON.parse(init.body).messages;
    prompts.push(messages);
    const answer = {
      thinking: "One person and one place.",
      people: [{ name: "Zero", role: "The one who waits.", subject: "a lean young man", description: "A lean young man in grey.", picture: "The whole lean young man, full length." }],
      places: [{ name: "The Grid", role: "Where it opens.", subject: "an endless lattice", description: "An endless lattice of light.", picture: "The lattice seen wide, empty." }],
    };
    return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
  });
  const response = await POST(new Request(`http://sandbox/api/projects/${projectId}/storyboard-board/casting`, { method: "POST", body: "{}" }), { params: Promise.resolve({ projectId }) });
  assert.equal(response.status, 200);
  assert.match(prompts[0][0].content, /SUBJECT: a short phrase saying what the picture is of/);
  assert.match(prompts[0][1].content, /THE CHOSEN DIRECTION: A · Title A/);
  assert.match(prompts[0][1].content, /The manifest, as the Director read it:\nTHE PROJECT BIBLE, briefed/);
  assert.match(prompts[1][0].content, /CRITIC/, "the critic reads the same grounding");
  assert.match(prompts[1][1].content, /THE CHOSEN DIRECTION/);
  const cards = (await store.getProject(projectId)).storyboardBoard.casting;
  const zero = cards.find((c) => c.name === "Zero");
  assert.equal(zero.form, "human");
  assert.equal(zero.bibleQuote, "Zero's human form stands in the fracture.");
  assert.equal(zero.subject, "a lean young man");
  assert.equal(cards.find((c) => c.name === "The Grid").bibleQuote, "The grid is an endless lattice of light.");
});
