/**
 * THE FILM LOOK USES THE FILM'S LIBRARY (look@6, owner 2026-11-16: "if I didnt
 * have a location created already... then the colors gnerating make sense... but
 * I do have locations created"). The real Film look stage against a stubbed
 * planner: the picked places reach the prompt with the colours measured from
 * their pictures, a pitch place may bind only one of them, a changed pick makes
 * the look stale, and the screen's three placeholders fill from the streaming
 * answer and empty again when a retake starts. Hermetic; no GPU, no render.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { filmLookFixture } from "./film-design-fixture.mjs";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "film-look-library-"));
const data = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = data; process.env.ZB_TEST_INGREDIENTS_DATA_DIR = data;
process.env.COCKPIT_DB_PATH = path.join(data, "cockpit.db"); process.env.BRAIN_PLANNER_URL = "http://film-look-library.test";
await fs.mkdir(data, { recursive: true });
const previousFetch = globalThis.fetch, encoder = new TextEncoder();
/** Answers the planner returns, oldest first; an empty queue answers with the fixture. */
const answers = [];
let characterId;
function fixtureAnswer(sceneId) {
  const answer = filmLookFixture(sceneId);
  for (const pitch of answer.pitches) { pitch.idea += ` Choice ${pitch.letter} proposes its own view.`; pitch.cast[0].characterId = characterId; pitch.keyFrames[0].characterId = characterId; }
  return answer;
}
/** The answer as llama.cpp streams it: one content delta per piece, a few milliseconds apart, so every piece is read on its own. */
function streamed(text) {
  const closes = [], depthAt = []; let depth = 0, inString = false, escaped = false;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (inString) { if (escaped) escaped = false; else if (char === "\\") escaped = true; else if (char === "\"") inString = false; continue; }
    if (char === "\"") inString = true; else if (char === "{" || char === "[") depth++; else if (char === "}" || char === "]") { depth--; if (char === "}" && depth === 2) closes.push(at + 1); }
    depthAt.push(depth);
  }
  /* Cut halfway into each pitch and right after each one closes. */
  const cuts = [...new Set([...closes.flatMap((end, index) => [Math.floor(((index ? closes[index - 1] : 0) + end) / 2), end])])].sort((a, b) => a - b);
  const pieces = cuts.map((end, index) => text.slice(index ? cuts[index - 1] : 0, end)).concat(text.slice(cuts.at(-1)));
  return new Response(new ReadableStream({
    async start(controller) {
      const send = (delta) => controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }] })}\n\n`));
      send({ reasoning_content: "thinking" });
      for (const piece of pieces) { if (piece) send({ content: piece }); await new Promise((resolve) => setTimeout(resolve, 5)); }
      controller.enqueue(encoder.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'));
      controller.close();
    },
  }), { headers: { "content-type": "text/event-stream" } });
}
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url)); if (u.origin !== process.env.BRAIN_PLANNER_URL) throw new Error(`Unstubbed HTTP forbidden: ${u}`);
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: "/models/film-look-library.gguf" });
  if (u.pathname === "/tokenize") return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
  if (u.pathname !== "/v1/chat/completions") throw new Error(`Unexpected planner path: ${u}`);
  const user = body.messages.find((entry) => entry.role === "user").content;
  const notes = JSON.parse(user.split("\n").find((line) => line.startsWith("RECORDED_FILM_NOTES_JSON: ")).slice("RECORDED_FILM_NOTES_JSON: ".length));
  const answer = answers.length ? answers.shift() : fixtureAnswer(notes.notes.scenes[0].id);
  return streamed(JSON.stringify(answer));
};
const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const locations = await import("@/lib/projects/location-store");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
const registry = await import("@/lib/projects/planning/registry");
const routes = await import("@/lib/projects/planning/planning-route-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const sources = await import("@/lib/projects/planning/sources-server");
const words = await import("@/lib/projects/planning/film-sources");
const pages = await import("@/lib/projects/planning/film-notes");
const { FILM_ARTIFACT_KINDS, FILM_SOURCE_REFS } = await import("@/lib/projects/planning/film-types");
const { planningArtifactStaleness } = await import("@/lib/projects/planning/staleness");
const { FILM_LIBRARY_REF } = await import("@/lib/projects/planning/film-library");
const { parseFilmLookV1 } = await import("@/lib/projects/planning/film-look-types");
const { parseFilmLookProposal, filmLookLibraryPlaceError } = await import("@/lib/projects/planning/film-look");
const { filmLookMessages, FILM_LOOK_ANCHORS_INSTRUCTION } = await import("@/lib/projects/planning/prompts/film-look");
const { namedColour } = await import("@/lib/projects/planning/named-colours");
const { recentTraceReceipts } = await import("@/lib/trace/runtime");
const { filmLookStageDefinition: definition, registerFilmLookStage } = await import("@/lib/projects/planning/stages/film-look");
const { runPlannerStage } = await import("@/lib/projects/planning/stage-kit");
assert.ok(registry.planningPass("film-look"));
const unregister = registerFilmLookStage();
const actor = await characters.createCharacter({ name: "Fixture Actor", description: "" }); characterId = actor.id;
await characters.updateCharacter(actor.id, { castForm: { embodiment: "human", form: "a man", pronoun: "he" } });
after(async () => { unregister(); globalThis.fetch = previousFetch; await fs.rm(sandbox, { recursive: true, force: true }); });

/** The owner's library, in miniature: a world with three places, each with a picture of known colours. */
async function picture(redRows) {
  const raw = Buffer.alloc(64 * 64 * 3);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) raw.set(y < redRows ? [0xC0, 0x27, 0x2D] : [0x1F, 0x47, 0xA8], (y * 64 + x) * 3);
  return sharp(raw, { raw: { width: 64, height: 64, channels: 3 } }).png().toBuffer();
}
async function place(name, parentId) {
  const record = await locations.createLocation({ name, description: `${name}: wet concrete under neon.`, parentId });
  await locations.updateLocation(record.id, { image: await saveOutputFile(`film-look-library/${record.id}`, "source.png", await picture(45)) });
  return locations.getLocation(record.id);
}
const world = await locations.createLocation({ name: "Matrix Underworld", description: "A world under the city." });
await locations.updateLocation(world.id, { worldLook: "wet neon on black glass" });
const nook = await place("Neon Gutter Nook", world.id), core = await place("Deep Core Chamber", world.id), vault = await place("Glitch Vault Corner", world.id);

async function fixture({ picks = [nook.id, core.id] } = {}) {
  const created = await store.createProject({ name: `Film Look Library ${randomUUID()}`, kind: "visual", castPolicy: "single" });
  await store.updateProject(created.id, { treatment: "SCENE 1\r\nSPEAKER:  Stay here.\r\n", brief: "", filmLibrary: { locationIds: picks, characterIds: [] } });
  const project = await store.getProject(created.id), raw = words.filmWordsSource(project), page = pages.filmNotesPages(raw)[0];
  const notes = pages.mergeFilmNotesPages([pages.parseFilmNotesPage({ version: 1, pageId: page.pageId,
    headings: [{ text: "SCENE 1", occurrence: 0 }], dialogue: [{ speaker: { text: "SPEAKER:", occurrence: 0 }, spoken: { text: "  Stay here.", occurrence: 0 } }], durations: [], ambiguities: [] }, page, raw)], raw);
  const note = artifacts.createPlanningDraft({ projectId: project.id, kind: FILM_ARTIFACT_KINDS.notes, key: "", schemaVersion: 1, passVersion: "film-notes@1", origin: "brain", inputs: { [FILM_SOURCE_REFS.words]: notes.notes.sourceSha256 }, content: notes });
  artifacts.acceptPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.notes, note.id, { decidedBy: "fixture-artist" });
  const inputs = await definition.inputs(project, "");
  const context = { projectId: project.id, project, stage: "film-look", key: "", jobId: randomUUID(), inputs,
    readInput: (ref) => ref === "film.notes:" ? artifacts.getPlanningArtifact(note.id) : null, signal: new AbortController().signal, ensurePlanner: async () => {} };
  return { project, notes, inputs, context, sceneId: notes.notes.scenes[0].id };
}
const parsed = (answer, material) => { const result = parseFilmLookProposal(answer, material); assert.equal(result.ok, true, result.error); return result.value; };
const draft = (f, content, extra = {}) => artifacts.createPlanningDraft({ projectId: f.project.id, kind: "film.look", key: "", schemaVersion: 1, passVersion: definition.passVersion, origin: "brain", inputs: f.inputs, content, ...extra });

test("the look reads the film's library: picked places with measured colours in the prompt, a locationId only from the selection, anchors defined", async () => {
  assert.equal(definition.passVersion, "film-look@9");
  const f = await fixture(), material = await definition.gather(f.context);
  assert.deepEqual(material.library.places.map((row) => [row.locationId, row.name, row.world, row.worldLook, row.source]), [
    [nook.id, "Neon Gutter Nook", "Matrix Underworld", "wet neon on black glass", "picked"], [core.id, "Deep Core Chamber", "Matrix Underworld", "wet neon on black glass", "picked"]]);
  assert.deepEqual(material.library.places[0].measuredPalette, [{ name: "red", share: 0.7 }, { name: "cobalt", share: 0.3 }], "measured by code from the place's own picture");
  const prompt = filmLookMessages(material, null)[1].content;
  const line = prompt.split("\n").find((entry) => entry.startsWith("FILM_LIBRARY_JSON: "));
  assert.ok(line, "the library reaches the planner"); assert.deepEqual(JSON.parse(line.slice("FILM_LIBRARY_JSON: ".length)), material.library);
  assert.doesNotMatch(line, /#[0-9a-f]{3,8}/i, "names and shares only: a hex is never offered to a model");
  assert.match(prompt, /Stage the source scenes in these library places/); assert.match(prompt, /Take that place's paletteGroup colours from its measuredPalette names/);
  assert.match(prompt, /Propose a new place, without locationId, only for a scene no library place fits/);
  assert.ok(prompt.includes(FILM_LOOK_ANCHORS_INSTRUCTION)); assert.match(FILM_LOOK_ANCHORS_INSTRUCTION, /two to four concrete physical things.*never a character's name or a place's name/);
  const placeSchema = definition.jsonSchema(material, null).properties.pitches.items.properties.places.items;
  assert.deepEqual(placeSchema.properties.locationId, { enum: [nook.id, core.id] }); assert.equal(placeSchema.required.includes("locationId"), false);

  const bare = await definition.gather((await fixture({ picks: [] })).context);
  assert.deepEqual(bare.library, { places: [], characters: [] });
  const barePrompt = filmLookMessages(bare, null)[1].content;
  assert.equal(barePrompt.includes("FILM_LIBRARY_JSON"), false, "a film with no library is asked what it always was, plus the anchor definition");
  assert.ok(barePrompt.includes(FILM_LOOK_ANCHORS_INSTRUCTION));
  assert.equal(Object.hasOwn(definition.jsonSchema(bare, null).properties.pitches.items.properties.places.items.properties, "locationId"), false);

  await store.updateProject(f.project.id, { filmLibrary: { locationIds: [nook.id], characterIds: [] } });
  await assert.rejects(definition.gather({ ...f.context, project: await store.getProject(f.project.id) }), /library picks changed after this pass was admitted/);
});

test("a pitch place binds only a library place in this film's selection; an older version without the field reads as it was", async () => {
  const f = await fixture(), material = await definition.gather(f.context);
  const answer = fixtureAnswer(f.sceneId); answer.pitches[0].places[0].locationId = nook.id;
  const bound = parsed(answer, material);
  assert.equal(bound.pitches[0].places[0].locationId, nook.id); assert.equal(Object.hasOwn(bound.pitches[1].places[0], "locationId"), false);
  assert.equal(definition.check(bound, material).findings.some((row) => row.code === "LIBRARY-PLACE"), false);
  assert.ok(definition.check(bound, material).findings.some((row) => row.code === "LIBRARY-PALETTE" && row.severity === "report"),
    "an amber pitch for a red-and-cobalt place is reported beside it, never refused");

  const outside = structuredClone(answer); outside.pitches[1].places[0].locationId = vault.id;
  const refused = definition.check(parsed(outside, material), material).findings.filter((row) => row.code === "LIBRARY-PLACE");
  assert.deepEqual(refused.map((row) => [row.severity, row.path]), [["block", "pitches[1].places[0].locationId"]]);
  assert.match(refused[0].message, /Film pitch B binds Hall to library location .*not one of this film's library places/);
  assert.equal(filmLookLibraryPlaceError(bound, new Set([nook.id])), null);
  assert.match(filmLookLibraryPlaceError(bound, new Set()), /Film pitch A binds Hall/);

  /* The gate the anchor definition exists to stop tripping stays exactly as it was: a cast name in an anchor is render-bound and refused. */
  const named = structuredClone(answer); named.pitches[2].anchors = ["Fixture Actor"];
  assert.ok(definition.check(parsed(named, material), material).findings.some((row) => row.code === "W22" && row.path === "pitches[2].anchors[0]" && row.severity !== "report"));

  const old = parseFilmLookV1(filmLookFixture(f.sceneId));
  assert.equal(old.ok, true); assert.equal(JSON.stringify(old.value).includes("locationId"), false);
  const nulled = structuredClone(answer); nulled.pitches[0].places[0].locationId = null;
  assert.equal(Object.hasOwn(parsed(nulled, material).pitches[0].places[0], "locationId"), false, "null is a new place, stored without the field");
  const malformed = structuredClone(answer); malformed.pitches[0].places[0].locationId = "../escape";
  assert.match(parseFilmLookProposal(malformed, material).error, /locationId must be a library location id/);
});

test("acceptance and an artist edit refuse a pitch bound outside the selection, and keep a bound one exactly", async () => {
  const f = await fixture(), material = await definition.gather(f.context);
  const answer = fixtureAnswer(f.sceneId); answer.pitches[0].places[0].locationId = nook.id; answer.pitches[1].places[0].locationId = vault.id;
  const content = parsed(answer, material), artifact = draft(f, content);
  await assert.rejects(routes.acceptPlanningStageArtifact(f.project.id, "film-look", { artifactId: artifact.id, choice: "B", acknowledge: "Fixture artist reviewed this proposal." }),
    (error) => error.status >= 400 && error.status < 500 && /not one of this film's library places/.test(error.message));
  const edit = await registry.planningPass("film-look").artistEdit({ projectId: f.project.id, project: f.project, key: "", content: { ...content, chosen: "A" }, artifact });
  assert.match(edit.error, /not one of this film's library places/, "an artist edit cannot carry the binding in either");
  const accepted = await routes.acceptPlanningStageArtifact(f.project.id, "film-look", { artifactId: artifact.id, choice: "A", acknowledge: "Fixture artist reviewed this proposal." });
  assert.equal(accepted.body.artifact.content.chosen, "A"); assert.equal(accepted.body.artifact.content.pitches[0].places[0].locationId, nook.id);
  assert.equal(accepted.body.artifact.inputs[FILM_LIBRARY_REF], f.inputs[FILM_LIBRARY_REF]); assert.equal(accepted.body.stale, false);
});

test("a look made before picks stays acceptable until the artist picks, and is then stale and refused", async () => {
  const f = await fixture({ picks: [] }), material = await definition.gather(f.context), content = parsed(fixtureAnswer(f.sceneId), material);
  const legacyInputs = { ...f.inputs }; delete legacyInputs[FILM_LIBRARY_REF];
  const legacy = draft(f, content, { passVersion: "film-look@5", inputs: legacyInputs });
  const accepted = await routes.acceptPlanningStageArtifact(f.project.id, "film-look", { artifactId: legacy.id, choice: "B", acknowledge: "Fixture artist reviewed this proposal." });
  assert.equal(accepted.body.stale, false, "with nothing picked, a look@5 read exactly what look@6 records");
  assert.equal(Object.hasOwn(accepted.body.artifact.inputs, FILM_LIBRARY_REF), false, "its history is not rewritten");

  await store.updateProject(f.project.id, { filmLibrary: { locationIds: [core.id], characterIds: [] } });
  const project = await store.getProject(f.project.id), now = await sources.currentPlanningInputShas(project);
  assert.deepEqual(planningArtifactStaleness(artifacts.getPlanningArtifact(accepted.body.artifact.id), now).reasons.map((row) => [row.input, row.reason]), [[FILM_LIBRARY_REF, "changed"]]);
  const row = (await routes.readPlanningStageTable(f.project.id)).body.stages.find((stage) => stage.stage === "film-look").keys[0];
  assert.equal(row.status, "stale", "the planning table reads the look as out of date"); assert.ok(row.staleReasons.some((reason) => reason.input === FILM_LIBRARY_REF));
  const another = draft(f, content, { passVersion: "film-look@5", inputs: legacyInputs });
  await assert.rejects(routes.acceptPlanningStageArtifact(f.project.id, "film-look", { artifactId: another.id, choice: "A", acknowledge: "Fixture artist reviewed this proposal." }),
    (error) => error.status >= 400 && error.status < 500);
  assert.equal(artifacts.getPlanningArtifact(another.id).status, "draft");
});

test("the three placeholders fill as each pitch closes in the stream, and empty again when the retake starts", async () => {
  const f = await fixture();
  const first = fixtureAnswer(f.sceneId); first.pitches[0].places[0].locationId = vault.id; first.pitches[1].places[0].locationId = nook.id;
  const second = fixtureAnswer(f.sceneId); second.pitches[0].places[0].locationId = nook.id;
  answers.push(first, second);
  const result = await runPlannerStage(definition, f.context);
  assert.equal(result.metrics.retakes, 1, "the binding outside the selection was refused and retaken");
  assert.equal(result.content.pitches[0].places[0].locationId, nook.id); assert.equal(result.content.chosen, null);
  assert.equal(artifacts.listPlanningArtifactVersions(f.project.id, "film.look", "").length, 0, "the pass saves and accepts nothing itself");

  const progress = recentTraceReceipts(5_000, { projectId: f.project.id, jobId: f.context.jobId }).reverse()
    .filter((receipt) => receipt.kind === "planning.execution" && receipt.meta.stage === "film-look" && receipt.meta.callIndex !== null).map((receipt) => receipt.meta);
  /* Grouped by the attempt the screen reads beside them: the first row of attempt 2 is published before its call starts. */
  const calls = [1, 2].map((attempt) => progress.filter((meta) => meta.attempt === attempt));
  assert.equal(progress.filter((meta) => meta.attempt !== 1 && meta.attempt !== 2).length, 0);
  for (const [index, metas] of calls.entries()) {
    assert.ok(metas.every((meta) => Array.isArray(meta.provisionalPitches)), "the look reports what it has written on every row of the attempt");
    const lengths = metas.map((meta) => meta.provisionalPitches.length);
    assert.equal(lengths[0], 0, `attempt ${index + 1} starts empty`);
    assert.deepEqual([...new Set(lengths)], [0, 1, 2, 3], `attempt ${index + 1} publishes each pitch as it closes, in order`);
    assert.ok(metas.every((meta) => meta.maxAttempts === 3));
    assert.ok(metas.filter((meta) => meta.provisionalPitches.length).every((meta) => meta.callIndex === index), "a pitch is only ever shown under the attempt whose call wrote it");
  }
  const onePitch = calls[0].find((meta) => meta.provisionalPitches.length === 1).provisionalPitches[0];
  assert.deepEqual(onePitch, { letter: "A", title: "Door A", logline: "A watcher waits for an answer.", medium: { phrase: "photographic film still" },
    palette: [{ name: "amber", hex: namedColour("amber").hex, role: "the lamp" }], places: [{ name: "Hall", locationId: null }], keyFrameTitles: ["Waiting"], unvalidated: true },
    "unvalidated, hex from the vocabulary, and a binding outside the film's library shown as none");
  assert.equal(calls[0].at(-1).provisionalPitches[1].places[0].locationId, nook.id);
  assert.deepEqual(calls[1].at(-1).provisionalPitches.map((pitch) => [pitch.letter, pitch.places[0].locationId]), [["A", nook.id], ["B", null], ["C", null]]);
  assert.ok(progress.every((meta) => typeof meta.answerPreview === "string"), "the text preview is unchanged beside them");
});
