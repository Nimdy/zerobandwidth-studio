/**
 * THE FILM CARD'S STEP, READ ON THE SERVER (wave 2, FR1, 2026-11-23).
 *
 * The records answers chose "next" from the planning table on their own and named Film design style while the card
 * read "Step 1 of 7 · Story" (A5). `readDirectorFilmStep` reads the card's own step from the owners the page reads:
 * the stage table the conversation already read, the board's build preview, the Director program from the one helper
 * the conversation also calls, and each planned place's angle reading, never the angles route's pick sweep. Then the
 * card's step on its own tab, so its press is the one the card shows there.
 *
 * Fixtures for the views step are the ones `tests/film-angle-pictures.test.mjs` drives the card with.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const store = await import("@/lib/projects/store");
const locations = await import("@/lib/projects/location-store");
const { readDirectorFilmStep, directorProgramFromReads } = await import("@/lib/director/film-step-server");
const { readProgram } = await import("@/lib/director/conversation-server");
const { filmCardStep, filmStepWords, filmStoryStep } = await import("@/lib/director/film-next-step");
const { readDirectorConversation } = await import("@/lib/director/project-conversation-server");
const { mkProject } = await import("./helpers.mjs");

const SHA = "d".repeat(64);
const PLAN = { version: 1, places: [
  { placeId: "matrix-underworld", angles: [] },
  { placeId: "ltx-2-5-chamber", recommended: { shots: 7, views: 3, why: "she crosses the room twice" }, angles: [
    { id: "ltx-2-5-chamber:1", kind: "side", toward: "dead terminal array", from: "left", facetId: null, why: "She edges along the wall.", instruction: "…" },
    { id: "ltx-2-5-chamber:2", kind: "closer", toward: "cracked console screen", from: null, facetId: "plinth", why: "The light first moves here.", instruction: "…" },
  ] },
] };
const artifacts = (projectId, locationId = "loc-vault") => [
  { id: "angles-1", projectId, kind: "film.design.angles", key: "", status: "accepted", stale: false, version: 1, content: PLAN, findings: [] },
  { id: "pa", projectId, kind: "film.design.place", key: "ltx-2-5-chamber", status: "accepted", stale: false, version: 7, content: { locationId }, findings: [] },
  { id: "pb", projectId, kind: "film.design.place", key: "matrix-underworld", status: "accepted", stale: false, version: 2, content: { locationId: "loc-mu" }, findings: [] },
];
const lane = (offered = true) => ({ offered, label: "", packageId: null, revisionId: null, refusal: offered ? null : "This machine does not draw edits." });
const ref = (name) => ({ filename: name, subfolder: "location-library", type: "output" });
const reading = (fields = {}, id = "loc-vault") => ({ locationId: id, name: id === "loc-vault" ? "Circuit Vault" : "Matrix Underworld", wide: ref("wide.png"),
  words: ["dead terminal array", "cracked console screen"], coverage: [], drawings: [], pendingPicks: 0, pendingUnpicks: 0, waitingForGpu: false, progress: null, angles: [],
  lanes: { edit: lane(), draw: lane() }, ...fields });
const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const stageRow = (stage, keys, keyed = false) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed, choosable: false, keysError: null, keys });
const accepted = (id, fields = {}) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1, ...fields });
const STAGES = [stageRow("film-notes", [accepted("n")]), stageRow("film-look", [accepted("l")]), stageRow("film-design-style", [accepted("s")]), stageRow("film-design-presence", [accepted("c")]),
  stageRow("film-design-place", [accepted("pa", { key: "ltx-2-5-chamber" }), accepted("pb", { key: "matrix-underworld" })], true), stageRow("film-design-props", [accepted("props")]),
  stageRow("film-design-angles", [accepted("angles-1")]), stageRow("film-scenes", [key({ status: "ready" })])];
const story = { adoptedProposal: { content: { characters: [], locations: [{ name: "LTX 2.5 Chamber", description: "" }, { name: "Matrix Underworld", description: "" }] } } };
const film = (fields = {}) => ({ ...mkProject([]), id: `film-step-${randomUUID()}`, name: "Bandwidth and the Pulse", kind: "visual", song: null, targetDurationSeconds: 180, ...fields });
const snapshotOf = (project, locationId) => ({ messages: [], question: null, summary: "",
  state: { planningStages: STAGES, proofs: [], proofAuthorizations: [], preference: null, error: null, story, assets: null, artifacts: artifacts(project.id, locationId) } });
const quiet = { listCharacters: async () => [], staleSketchPanelIds: async () => [] };

test("at the views step the reader returns exactly the card's step on its own tab, with the card's own GPU press", async () => {
  const project = film(), snapshot = snapshotOf(project);
  const read = await readDirectorFilmStep(project, snapshot, { ...quiet, readAngles: async (id) => id === "loc-vault" ? reading() : null });
  assert.equal(read.error, null);
  const program = directorProgramFromReads(project, [], { staleSketchPanelIds: [], planningStages: STAGES, planningBuild: null, planningError: null });
  const card = filmCardStep({ project, snapshot, stages: STAGES, program, tab: "references", angleReadings: { "loc-vault": reading() }, build: null });
  assert.deepEqual(read.step, card, "the card's step, read from the same inputs");
  assert.equal(read.step.title, "Draw more angles of your places");
  assert.equal(read.step.primary.action.kind, "draw-angles");
  assert.match(read.step.primary.label, /^Yes, draw them · GPU/, "on its own tab, the press is the GPU draw, never 'Open References'");
  assert.equal(filmStepWords(read.step), "Step 3 of 7 · Cast and places");
  assert.equal(read.question, null);
  assert.ok(read.readMs >= 0);
});

test("an empty Film read from the real store is at its first step, the story, as its card says", async () => {
  const created = await store.createProject({ name: `Empty film ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 180 });
  await store.updateProject(created.id, { brief: "Bandwidth leaves the farmhouse at dawn and walks to the lake." });
  const project = await store.getProject(created.id);
  const read = await readDirectorFilmStep(project, await readDirectorConversation(project));
  assert.equal(read.error, null);
  assert.equal(filmStepWords(read.step), "Step 1 of 7 · Story");
  assert.equal(read.step.title, filmStoryStep().title);
});

/* A location whose un-pick waits to leave its coverage: the GET angles route's sweep would write it; this read must not. */
const pendingLocation = (id) => {
  const provenance = { schema: "location-angle-keep-v1", runId: "run-1", kind: "reverse", toward: "dead terminal array", from: null, view: "alternate", method: "draw", prompt: "p",
    seed: 1, packageId: "p", revisionId: "r", width: 1344, height: 768, picture: null, wordsSha256: null, artifactSha256: SHA, byteLength: 10, drawnAt: "2026-11-18T01:00:00.000Z", keptAt: "2026-11-18T02:00:00.000Z" };
  return { id, name: "Circuit Vault", description: "sealed concrete room, dead terminal array", parentId: null, image: ref("wide.png"), views: {}, viewProvenance: {},
    coverage: [{ id: "run-1", kind: "reverse", toward: "dead terminal array", from: null, ref: ref("kept-run-1.png"), artifactSha256: SHA, byteLength: 10, keptAt: provenance.keptAt, provenance }],
    angleDraws: [{ runId: "run-1", kind: "reverse", toward: "dead terminal array", from: null, view: "alternate", method: "draw", prompt: "p", seed: 1, packageId: "p", revisionId: "r",
      width: 1344, height: 768, picture: null, wordsSha256: null, createdAt: "2026-11-18T01:00:00.000Z", picked: false, pickedAt: "2026-11-18T03:00:00.000Z", pickedSha256: SHA }],
    createdAt: "2026-11-18T00:00:00.000Z", updatedAt: "2026-11-18T03:00:00.000Z" };
};

test("the reading is read-only: no pick is applied through the location owner, and a real location is unchanged", async () => {
  const project = film(), snapshot = snapshotOf(project);
  const writes = [];
  const spy = (name) => async () => { writes.push(name); throw new Error(`${name} is a write`); };
  const read = await readDirectorFilmStep(project, snapshot, { ...quiet, angles: { getLocation: async (id) => id === "loc-vault" ? pendingLocation(id) : null, labRun: () => null,
    fence: spy("fence"), applyCoverage: spy("applyCoverage"), recordPick: spy("recordPick"), recordDraw: spy("recordDraw"), createLocation: spy("createLocation") } });
  assert.deepEqual(writes, [], "no write through the location owner");
  assert.equal(read.error, null);
  assert.ok(read.step, "the views were read through the owner's own reader");

  const place = await locations.createLocation({ name: `Circuit Vault ${randomUUID()}`, description: "sealed concrete room, dead terminal array" });
  const runId = randomUUID();
  await locations.recordLocationAngleDraw(place.id, { ...pendingLocation(place.id).angleDraws[0], runId, picked: undefined, pickedAt: undefined, pickedSha256: undefined });
  const picked = await locations.recordLocationAnglePick(place.id, { runId, picked: true, sha256: SHA, at: "2026-11-23T00:00:00.000Z" });
  assert.ok(picked.location, picked.outcome);
  const before = await locations.getLocation(place.id);
  const real = await readDirectorFilmStep(project, snapshotOf(project, place.id), quiet);
  assert.equal(real.error, null);
  assert.deepEqual(await locations.getLocation(place.id), before, "a location with a pending pick is byte-for-byte what it was");
});

test("the reader's program is the conversation's program for the same inputs", async () => {
  const created = await store.createProject({ name: `Board film ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 60 });
  await store.updateProject(created.id, { brief: "A short walk." });
  await store.createStoryboardBoard(created.id, "Board");
  const project = await store.getProject(created.id);
  const preview = { outcome: "ready", approved: true, builtPanelIds: [], plan: { version: 1, shots: [] } };
  const deps = { ...quiet, planningBuild: async () => preview };
  const fromConversation = await readProgram(project, { ...deps, planningTable: async () => ({ body: { stages: STAGES } }) });
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: STAGES, proofs: [], proofAuthorizations: [], preference: null, error: null, story: null, assets: null, artifacts: [] } };
  const read = await readDirectorFilmStep(project, snapshot, { ...deps, readAngles: async () => null });
  assert.deepEqual(read.program, fromConversation, "one helper, one program");
  assert.match(read.program.steps.find((step) => step.id === "approve").ask, /^Build the remaining board panels/, "the build preview reached the program");
});

test("a piece that is not planned as a Film, or a snapshot of another project, has no film step", async () => {
  const sung = film({ song: { ref: ref("song.mp3"), name: "song.mp3", durationSeconds: 30, source: "upload", attachedAt: "2026-11-23T00:00:00.000Z" } });
  assert.equal(await readDirectorFilmStep(sung, snapshotOf(sung), quiet), null);
  const project = film(), other = snapshotOf(film());
  assert.equal(await readDirectorFilmStep(project, other, quiet), null);
  assert.equal(await readDirectorFilmStep(project, null, quiet), null);
});

test("a read that fails is a fixed sentence, never the raw error", async () => {
  const project = film();
  const read = await readDirectorFilmStep(project, snapshotOf(project), { ...quiet, listCharacters: async () => { throw new Error("/home/someone/secret path exploded"); } });
  assert.equal(read.step, null);
  assert.equal(read.error, "This film's step could not be read just now; the card on its page shows it.");
});
