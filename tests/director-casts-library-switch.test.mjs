import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { CAST_IDS, DEFAULT_ANSWERS, installPlannerStub, presenceAnswerForC } from "./director-planner-stub.mjs";

/**
 * A PIECE WITH NO LIBRARY CAST (owner, 2026-09-25: "a music video with no
 * official characters or locations; the storyboard, sketches and animations
 * are whatever the AI Director thinks").
 *
 * `Project.directorCastsLibrary === false` hides the existing character
 * library from the Director's casting while still letting it cast people made
 * FOR THIS PIECE: the look and presence may cast exactly the characters made
 * official from this project's own proofs, and nothing else -- not a library
 * record placed on its board. The names no picture may carry (W22) stay the
 * whole library's. The switch is recorded as who the piece may cast
 * (`source.castable`), by the two passes that cast and by nothing else.
 *
 * Through the real runtime -- the planning routes, the runner, the artifact
 * store, the project store, the character library and the casting room's
 * official step in an isolated data directory -- with only the planner stubbed
 * (`director-planner-stub.mjs`). The switch is set through the project PATCH
 * route, the way the artist sets it.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-casts-library-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const planner = installPlannerStub(DEFAULT_ANSWERS);

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const official = await import("@/lib/projects/casting-official-server");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { buildSongReading } = await import("@/lib/projects/song-reading");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const sources = await import("@/lib/projects/planning/sources");
const contracts = await import("@/lib/projects/contracts");
const { validateCreateProjectInput, validateProjectPatch } = await import("@/lib/projects/validate");

runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3 });

after(async () => {
  planner.restore();
  runner.abandonPlanningRunnerForTests();
  await fs.rm(sandbox, { recursive: true, force: true });
});

async function waitFor(predicate, label, timeoutMs = 15_000) {
  const start = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function runStage(projectId, stage, key = "", fresh = false) {
  const queued = await routes.queuePlanningRun(projectId, stage, { key, ...(fresh ? { fresh: true } : {}) });
  const job = await waitFor(() => {
    const row = jobs.getPlanningJob(queued.body.planningJobId);
    return row && !["queued", "running"].includes(row.status) ? row : null;
  }, `${stage}${key ? `:${key}` : ""}`);
  return { job, artifact: job.artifactId ? artifacts.getPlanningArtifact(job.artifactId) : null };
}

const lookPrompts = (projectId) => cockpitDb()
  .prepare("SELECT prompt_json FROM room_passes WHERE project_id = ? AND pass = 'pitches' ORDER BY ts, call_index")
  .all(projectId)
  .map((row) => JSON.parse(row.prompt_json)[1].content);

/** The look prompt's library block, one line per castable character. */
function libraryLines(prompt) {
  const block = prompt.slice(prompt.indexOf("=== THE CHARACTER LIBRARY (for casting only) ==="));
  return block.slice(0, block.indexOf("\n\n")).split("\n").slice(2);
}

/* The install's library, as the owner's is shaped: a human and a light-being, both recorded. */
const wren = await characters.createCharacter({ name: "Wren", description: "" });
await characters.updateCharacter(wren.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
const wisp = await characters.createCharacter({ name: "Wren Wisp", description: "" });
await characters.updateCharacter(wisp.id, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });

const made = [];
afterEach(async () => {
  while (made.length) await store.deleteProject(made.pop());
});

const TREATMENT = "A slow song about keeping watch. The lead waits through the night for a signal that finally comes.";

async function projectWithSong(extra = {}) {
  const project = await store.createProject({ name: `Library ${randomUUID().slice(0, 8)}`, ...extra });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-24T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Test Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment: TREATMENT });
  return store.getProject(project.id);
}

/** The artist's switch, through the route the workspace calls. */
async function patchProject(projectId, body) {
  const { register } = await import("node:module");
  register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
  const route = await import("@/app/api/projects/[projectId]/route");
  return route.PATCH(
    new Request("http://sandbox/api/projects", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId }) },
  );
}

async function acceptedNotes(project) {
  const { artifact } = await runStage(project.id, "song-notes");
  await routes.acceptPlanningStageArtifact(project.id, "song-notes", { artifactId: artifact.id });
}

/*
 * A CHARACTER MADE FOR THIS PIECE, the way the casting room makes one: a
 * card on this project's board, its proof drawn and adopted, then made
 * official -- which creates the library record and marks the card with its
 * id. Only the proof's bytes are faked (no picture was rendered).
 */
const LOOK = { filmLook: "near-black darkness", tags: "Abstract", world: "a void" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
async function characterMadeForThePiece(projectId, name) {
  await store.createStoryboardBoard(projectId, "A board");
  const set = await store.setStoryboardCasting(projectId, [{
    kind: "character", name, role: `${name} in the piece.`,
    description: "A small being of light that tends the rows.",
    picture: "A medium portrait of a small being of light between lattice pylons.",
  }], "");
  const cardId = set.casting.find((card) => card.name === name).id;
  const ensured = await store.ensureStoryboardCastingProof(projectId, cardId, LOOK);
  const concept = ensured.board.concepts.find((c) => c.id === ensured.conceptId);
  const { storyboardConceptSourceSha256, storyboardConceptSourceSnapshot } = await import("@/lib/projects/storyboard-concept-contract");
  const sha = storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(projectId, concept));
  const runId = randomUUID();
  assert.equal((await store.claimStoryboardConceptRender(projectId, concept.id, runId, sha)).outcome, "claimed");
  const art = { ref: { filename: "proof.png", subfolder: "storyboard/x", type: "output" }, width: 1344, height: 768 };
  assert.equal((await store.adoptStoryboardConceptRender(projectId, concept.id, runId, sha, art)).outcome, "adopted");
  const result = await official.createStoryboardCastingOfficial({ projectId, cardId }, { readBytes: async () => new Uint8Array(PNG) });
  assert.equal(result.outcome, "created");
  /* The artist records its form, as for any character the look may cast. */
  await characters.updateCharacter(result.officialId, { castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
  return result.officialId;
}

/* ------------------------------------------------------------ the switch */

test("the switch is set at creation and by PATCH as a planning word, and nothing but a boolean is accepted", async () => {
  assert.equal(validateCreateProjectInput({ name: "No library", directorCastsLibrary: false }), null);
  assert.match(validateCreateProjectInput({ name: "No library", directorCastsLibrary: "no" }), /directorCastsLibrary/);
  assert.match(validateProjectPatch({ directorCastsLibrary: null }), /directorCastsLibrary/);

  const off = await store.createProject({ name: `Created off ${randomUUID().slice(0, 8)}`, directorCastsLibrary: false });
  made.push(off.id);
  assert.equal((await store.getProject(off.id)).directorCastsLibrary, false);
  const plain = await store.createProject({ name: `Created plain ${randomUUID().slice(0, 8)}` });
  made.push(plain.id);
  assert.equal(Object.hasOwn(await store.getProject(plain.id), "directorCastsLibrary"), false, "unanswered is not written");

  assert.equal(contracts.projectPatchIsPlanningOnly({ directorCastsLibrary: false }), true, "it saves while something renders");
  const patched = await patchProject(plain.id, { directorCastsLibrary: false });
  assert.equal(patched.status, 200, await patched.clone().text());
  assert.equal((await store.getProject(plain.id)).directorCastsLibrary, false);
  const refused = await patchProject(plain.id, { directorCastsLibrary: "off" });
  assert.equal(refused.status, 400);
});

test("the switch is who the piece may cast, never the artist's words: the words digest is as before, and the castable digest moves", () => {
  /* Recorded by this code before the switch existed; the switch leaves it where it was, either way. */
  const WORDS = { treatment: "  A slow song about keeping watch.  ", brief: "A brief." };
  const GOLDEN = "d1c9c3fc78b85b8b5abf1ae39871f761d50ea0f73f25caff6cb805a26257a6cb";
  assert.equal(sources.planningDigestSha(sources.planningWordsDigest(WORDS)), GOLDEN);
  assert.equal(sources.planningDigestSha(sources.planningWordsDigest({})), "9fac86758077e7a077935dd551bb8b8aa185e3423b36b07540c44d52bc482542");
  assert.equal(sources.planningDigestSha(sources.planningWordsDigest({ ...WORDS, directorCastsLibrary: true })), GOLDEN);
  assert.equal(
    sources.planningDigestSha(sources.planningWordsDigest({ ...WORDS, directorCastsLibrary: false })),
    GOLDEN,
    "off is not a change of words: the song notes and the style read none of it",
  );
  assert.equal(Object.hasOwn(sources.planningWordsDigest({ ...WORDS, directorCastsLibrary: false }), "libraryOff"), false);

  const library = sources.planningCastDigest([{ id: "a", name: "A", castForm: null }]);
  const on = sources.planningDigestSha(sources.planningCastableDigest({}, library));
  assert.equal(on, sources.planningDigestSha(library), "on is the library itself");
  assert.notEqual(sources.planningDigestSha(sources.planningCastableDigest({ directorCastsLibrary: false }, library)), on, "off moves the castable digest");
  assert.equal(sources.PLANNING_SOURCE_REFS.castable, "source.castable:");
});

test("the castable digest is the library, or exactly the characters made official from this board's own proofs", () => {
  const library = sources.planningCastDigest([
    { id: "a", name: "A", castForm: null },
    { id: "b", name: "B", castForm: null },
    { id: "c", name: "C", castForm: null },
    { id: "d", name: "D", castForm: null },
  ]);
  const card = (patch) => ({ id: randomUUID(), kind: "character", name: "x", status: "kept", officialId: null, proofConceptId: null, ...patch });
  const board = {
    casting: [
      card({ officialId: "a", proofConceptId: "proof-a" }),
      card({ officialId: "b", proofConceptId: "proof-b", status: "dropped" }),
      card({ name: "proposed, never made official", proofConceptId: "proof-x" }),
      card({ kind: "place", officialId: "c", proofConceptId: "proof-c" }),
      card({ officialId: "not-in-the-library", proofConceptId: "proof-y" }),
      /* A library record PLACED on the board (the Director's Presence, "Add a person from the library"): official, but not made for this piece. */
      card({ officialId: "d", role: "Cast by the Director in Presence." }),
    ],
  };
  assert.equal(sources.planningCastableDigest({ storyboardBoard: board }, library), library, "absent: the whole library, untouched");
  assert.equal(sources.planningCastableDigest({ directorCastsLibrary: true, storyboardBoard: board }, library), library);
  assert.deepEqual(sources.planningCastableDigest({ directorCastsLibrary: false, storyboardBoard: board }, library), {
    characters: [{ id: "a", name: "A", castForm: null }],
    pieceOnly: true,
  });
  assert.deepEqual(sources.planningCastableDigest({ directorCastsLibrary: false }, library), { characters: [], pieceOnly: true }, "no board, nobody");
});

/* ------------------------------------------------------------- the look */

test("library off with nothing made for the piece: the look reads an empty library and a library cast is a block", async () => {
  CAST_IDS.human = wren.id;
  CAST_IDS.wisp = wisp.id;
  const project = await projectWithSong({ directorCastsLibrary: false });
  await acceptedNotes(project);
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  const prompt = lookPrompts(project.id)[0];
  assert.deepEqual(libraryLines(prompt), ["The library is empty: every pitch casts by need or casts nobody."]);
  assert.doesNotMatch(prompt, new RegExp(`${wren.id}|${wisp.id}`), "no library id reaches the pitch");
  const blocks = artifact.findings.filter((finding) => finding.code === "CAST" && finding.severity === "block");
  assert.deepEqual(blocks.map((finding) => finding.path).sort(), ["pitches[0].cast[0].characterId", "pitches[2].cast[0].characterId"]);
  assert.match(blocks[0].message, /not a character made for this piece/);
  await assert.rejects(
    routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "C" }),
    /Pitch C casts "[^"]+", which is not a character made for this piece/,
  );
});

test("library off: the look offers exactly the character made for this piece, and refuses a library character not on the board", async () => {
  const project = await projectWithSong({ directorCastsLibrary: false });
  const orrin = await characterMadeForThePiece(project.id, "Orrin");
  CAST_IDS.human = wren.id;
  CAST_IDS.wisp = orrin;
  await acceptedNotes(project);
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  const prompt = lookPrompts(project.id)[0];
  assert.deepEqual(libraryLines(prompt), [`- id ${orrin} · Orrin · light-being · form "a small being of light" · it`], "exactly the piece's own");
  /* Pitch A casts the library's Wren, who is not on this board; pitch C casts Orrin. */
  const blocks = artifact.findings.filter((finding) => finding.code === "CAST" && finding.severity === "block");
  assert.deepEqual(blocks.map((finding) => finding.path), ["pitches[0].cast[0].characterId"]);
  assert.equal(artifact.content.pitches[2].cast[0].form, "a small being of light", "the piece's own character, with its recorded form");
  const accepted = await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "C" });
  assert.equal(accepted.body.artifact.content.chosen, "C");
  await assert.rejects(
    routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "A" }),
    new RegExp(`Pitch A casts "${wren.id}", which is not a character made for this piece`),
  );

  /* Presence holds the same line: Orrin is castable; the names no picture may carry are still the whole library's. */
  const presence = await runStage(project.id, "design-presence");
  assert.equal(presence.job.status, "done", presence.job.error ?? "");
  assert.ok(!presence.artifact.findings.some((finding) => finding.code === "CAST"), JSON.stringify(presence.artifact.findings));
  assert.deepEqual(presence.artifact.content.people.map((person) => person.characterId), [orrin]);
  await routes.acceptPlanningStageArtifact(project.id, "design-presence", { artifactId: presence.artifact.id });
});

test("the same project with the switch absent casts from the whole library, exactly as before", async () => {
  const project = await projectWithSong();
  const orrin = await characterMadeForThePiece(project.id, "Orrin Two");
  CAST_IDS.human = wren.id;
  CAST_IDS.wisp = wisp.id;
  await acceptedNotes(project);
  const { job, artifact } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  const lines = libraryLines(lookPrompts(project.id)[0]);
  for (const id of [wren.id, wisp.id, orrin]) assert.ok(lines.some((line) => line.includes(id)), `${id} is offered`);
  assert.ok(!artifact.findings.some((finding) => finding.code === "CAST"), JSON.stringify(artifact.findings));
  const accepted = await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "A" });
  assert.equal(accepted.body.artifact.content.chosen, "A", "a library cast is a legal look");
});

test("library off: a library name in render-bound words is still caught, though the library is not offered", async () => {
  CAST_IDS.human = wren.id;
  CAST_IDS.wisp = wisp.id;
  const project = await projectWithSong({ directorCastsLibrary: false });
  await acceptedNotes(project);
  const named = DEFAULT_ANSWERS.look();
  named.pitches[1].worldSentence = "A paper kiln where Wren folds the night into cranes.";
  planner.queue("look", named);
  const { job } = await runStage(project.id, "look");
  assert.equal(job.status, "done", job.error ?? "");
  const [first, retake] = lookPrompts(project.id);
  assert.deepEqual(libraryLines(first), ["The library is empty: every pitch casts by need or casts nobody."]);
  assert.match(retake, /"pitches\[1\]\.worldSentence" names Wren\b/, "W22 reads the whole library's names");
});

test("turning the library off stales exactly the passes that cast, the look and presence; the guards hold drafts made before it; a plain re-run of presence is a new draft", async () => {
  CAST_IDS.human = wren.id;
  CAST_IDS.wisp = wisp.id;
  const project = await projectWithSong();
  await acceptedNotes(project);
  const { artifact } = await runStage(project.id, "look");
  await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "C" });
  const row = async (stage) => (await routes.readPlanningStageTable(project.id)).body.stages.find((entry) => entry.stage === stage).keys[0];
  /* A presence drafted and accepted while the library was on: it casts the library's being of light, and its findings carry no block. */
  const presence = await runStage(project.id, "design-presence");
  assert.equal(presence.job.status, "done", presence.job.error ?? "");
  assert.ok(!presence.artifact.findings.some((finding) => finding.severity === "block"));
  await routes.acceptPlanningStageArtifact(project.id, "design-presence", { artifactId: presence.artifact.id });
  for (const stage of ["song-notes", "look", "design-presence"]) assert.equal((await row(stage)).status, "accepted", stage);
  /* A second draft under the same answer, never accepted: what the accept guard holds to the new answer below. */
  const draft = await runStage(project.id, "design-presence", "", true);
  assert.notEqual(draft.artifact.id, presence.artifact.id);

  assert.equal((await patchProject(project.id, { directorCastsLibrary: false })).status, 200);
  for (const stage of ["look", "design-presence"]) {
    const stale = await row(stage);
    assert.equal(stale.status, "stale", stage);
    assert.deepEqual(stale.staleReasons.map((reason) => reason.input), ["source.castable:"], `${stage}: stale for who it may cast, and nothing else`);
  }
  assert.equal((await row("song-notes")).status, "accepted", "the song notes read no casting");
  /* The drafts' stored findings are clean, so only the guards stand between them and acceptance now. */
  await assert.rejects(
    routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "A" }),
    new RegExp(`Pitch A cannot be the look: Pitch A casts "${wren.id}", which is not a character made for this piece`),
  );
  await assert.rejects(
    routes.acceptPlanningStageArtifact(project.id, "design-presence", { artifactId: draft.artifact.id }),
    new RegExp(`The chosen pitch breaks cast-follows-the-look: Pitch C casts "${wisp.id}", which is not a character made for this piece`),
  );
  /* A plain run of presence now is a new question, not an old draft linked again, and it carries the same line as its own block. */
  const redrafted = await runStage(project.id, "design-presence");
  assert.equal(redrafted.job.status, "done", redrafted.job.error ?? "");
  assert.ok(![presence.artifact.id, draft.artifact.id].includes(redrafted.artifact.id), "a new draft under the new answer");
  assert.ok(
    redrafted.artifact.findings.some((finding) => finding.code === "CAST" && finding.severity === "block" && /not a character made for this piece/.test(finding.message)),
    JSON.stringify(redrafted.artifact.findings),
  );

  assert.equal((await patchProject(project.id, { directorCastsLibrary: true })).status, 200);
  /* The drafts made meanwhile are listed as drafts; what matters is that the accepted versions read current again. */
  assert.equal((await row("look")).status, "accepted", "on reads exactly as never asked");
  const back = await row("design-presence");
  assert.deepEqual([back.acceptedId, back.stale], [presence.artifact.id, false], "presence: on reads exactly as never asked");
  const again = await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "A" });
  assert.equal(again.body.artifact.content.chosen, "A");
});

test("a look or presence made before the castable input existed is held to it through the library it read: off stales it, on leaves it, and nothing else is held", async () => {
  const { planningArtifactStaleness, planningImpliedInputs } = await import("@/lib/projects/planning/staleness");
  const { DIRECTOR_KINDS } = await import("@/lib/projects/planning/stages/shared");
  assert.deepEqual(planningImpliedInputs().map((rule) => [...rule.kinds]), [[DIRECTOR_KINDS.look, DIRECTOR_KINDS.presence]], "the two passes that cast");
  const LIBRARY = "a".repeat(64);
  const PIECE_ONLY = "b".repeat(64);
  const older = (kind) => ({ kind, key: "", inputs: { "source.cast:": LIBRARY, "source.words:": "c".repeat(64) } });
  const now = (castable) => new Map([["source.cast:", LIBRARY], ["source.words:", "c".repeat(64)], ["source.castable:", castable]]);
  for (const kind of [DIRECTOR_KINDS.look, DIRECTOR_KINDS.presence]) {
    assert.deepEqual(planningArtifactStaleness(older(kind), now(LIBRARY)), { stale: false, reasons: [] }, `${kind}: on, as it was made`);
    assert.deepEqual(planningArtifactStaleness(older(kind), now(PIECE_ONLY)).reasons.map((reason) => reason.input), ["source.castable:"], `${kind}: off`);
  }
  assert.equal(planningArtifactStaleness(older(DIRECTOR_KINDS.notes), now(PIECE_ONLY)).stale, false, "the song notes cast nobody");
  assert.equal(planningArtifactStaleness(older(DIRECTOR_KINDS.style), now(PIECE_ONLY)).stale, false, "nor does the style");
  /* One that recorded it is held to what it recorded, once. */
  const recorded = { kind: DIRECTOR_KINDS.look, key: "", inputs: { "source.cast:": LIBRARY, "source.castable:": LIBRARY } };
  assert.deepEqual(planningArtifactStaleness(recorded, now(PIECE_ONLY)).reasons.map((reason) => reason.input), ["source.castable:"]);
});

test("a library character the Director's Presence placed on the board is not made for this piece: with the library off it is not castable", async () => {
  CAST_IDS.human = wren.id;
  CAST_IDS.wisp = wisp.id;
  const project = await projectWithSong();
  await acceptedNotes(project);
  const { artifact } = await runStage(project.id, "look");
  await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "C" });
  const presence = await runStage(project.id, "design-presence");
  await routes.acceptPlanningStageArtifact(project.id, "design-presence", { artifactId: presence.artifact.id });
  const placed = (await store.getProject(project.id)).storyboardBoard.casting.find((card) => card.officialId === wisp.id);
  assert.ok(placed, "the accepted Presence put the library's being of light on the roster");
  assert.equal(placed.proofConceptId, null, "placed from the library, not drawn and made here");

  assert.equal((await patchProject(project.id, { directorCastsLibrary: false })).status, 200);
  const { planningCastLibrary } = await import("@/lib/projects/planning/sources-server");
  assert.deepEqual(sources.planningCastableDigest(await store.getProject(project.id), await planningCastLibrary()), { characters: [], pieceOnly: true });
  const look = await runStage(project.id, "look");
  assert.equal(look.job.status, "done", look.job.error ?? "");
  const prompts = lookPrompts(project.id);
  assert.deepEqual(libraryLines(prompts[prompts.length - 1]), ["The library is empty: every pitch casts by need or casts nobody."]);
  await assert.rejects(
    routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "C" }),
    new RegExp(`Pitch C casts "${wisp.id}", which is not a character made for this piece`),
  );
});

test("library off: a library name in presence's render-bound words is still caught, though the library is not offered", async () => {
  const project = await projectWithSong({ directorCastsLibrary: false });
  const orrin = await characterMadeForThePiece(project.id, "Orrin Three");
  CAST_IDS.human = wren.id;
  CAST_IDS.wisp = orrin;
  await acceptedNotes(project);
  const { artifact } = await runStage(project.id, "look");
  await routes.acceptPlanningStageArtifact(project.id, "look", { artifactId: artifact.id, choice: "C" });
  const before = planner.completionsFor("design-presence").length;
  planner.queue("design-presence", presenceAnswerForC({
    nonPerson: [{ name: "the lead voice", renderedAs: "a thread of cyan current climbing past Wren", phrases: ["current climbing the lattice"] }],
  }));
  const presence = await runStage(project.id, "design-presence");
  assert.equal(presence.job.status, "done", presence.job.error ?? "");
  const prompts = planner.completionsFor("design-presence").slice(before).map((entry) => entry.body.messages[1].content);
  assert.equal(prompts.length, 2, "the name asks a retake");
  assert.match(prompts[1], /"nonPerson\[0\]\.renderedAs" names Wren\b/, "W22 reads the whole library's names, not only who the piece may cast");
  assert.deepEqual(presence.artifact.content.people.map((person) => person.characterId), [orrin]);
});
