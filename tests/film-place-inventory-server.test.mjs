/**
 * A PLACE BOUND TO A LIBRARY PICTURE CHOOSES ITS FURNITURE FROM WHAT THAT PICTURE SHOWS (`film-design-place@7`,
 * MEASURED_REFERENCE §8dh). Four Seasons take 7's places named a bench for a jetty whose picture has none and a granite
 * slab for a bridge whose benches are wooden, the place reading boxed both, and the stills drew them.
 *
 *   1. With no listing of the picture the place design waits, in plain words on the card; reading the card asks for
 *      nothing; asking for the design asks for the listing.
 *   2. The place reader lists the picture inside the shared reservation, before any reading, with §8dh's question at
 *      its budget, keeps the complete entries of a list cut at the budget, and records the listing once.
 *   3. The design is shown the picture's names and refused (and repaired in the same pass) when its furniture names
 *      anything else; a Fix keeps the chosen picture and chooses from its listing; a place with no library picture is
 *      designed exactly as before; a place designed before @7 is accepted as recorded.
 *   4. A place version whose bound picture's listing lacks a furniture name carries PLACE-PICTURE-FURNITURE.
 * Hermetic: a stubbed planner, a stubbed vision model, isolated stores.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_PLANNER_URL = "http://film-place-inventory.test";
const prompts = [], replies = [];
const { fixture, store, artifacts, accepted } = await import("./film-projection-writer-fixture.mjs");
const locations = await import("@/lib/projects/location-store");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
const stages = await import("@/lib/projects/planning/stages/film-design");
const { filmPlaceStage, filmStyleStage, filmPlaceDecisionInputs } = stages;
const { filmLookStageDefinition } = await import("@/lib/projects/planning/stages/film-look");
const { readFilmLocationSelection } = await import("@/lib/projects/planning/film-design-server");
const { currentFilmStageContext } = await import("@/lib/projects/planning/film-stage-kit");
const { runPlannerStage } = await import("@/lib/projects/planning/stage-kit");
const routes = await import("@/lib/projects/planning/planning-route-server");
const inventory = await import("@/lib/projects/planning/film-place-inventory-server");
const reading = await import("@/lib/projects/planning/film-place-reading-server");
const worker = await import("@/lib/projects/planning/film-place-reading-worker-server");
const pure = await import("@/lib/projects/planning/film-place-inventory");
const { currentPlanningInputShas } = await import("@/lib/projects/planning/sources-server");
const { filmPlanningSourceShas } = await import("@/lib/projects/planning/film-sources-server");
const { acceptedPlanningContentShas } = await import("@/lib/projects/planning/artifact-store");
const { planningArtifactStaleness, planningBaseInput } = await import("@/lib/projects/planning/staleness");
const off = stages.registerFilmDesignStages(); after(off);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64");
const MODEL = "/home/models/Qwen3-VL-8B-Instruct-Q4_K_M.gguf";
/* What the fixture hall's picture shows, as the model lists it: its three marks, with boxes. */
const HALL = '```json\n[\n    {"label": "steel door", "bbox_2d": [700, 300, 760, 800]},\n    {"label": "long bench", "bbox_2d": [100, 500, 300, 700]},\n    {"label": "far stairway", "bbox_2d": [800, 200, 950, 600]}\n]\n```';
/* §8dh L5, verbatim: take 7's jetty, and §8cw's meadow (a bench and a path, nothing else). */
const L5_JETTY = "```json\n[\n    {\"label\": \"path\", \"bbox_2d\": [154, 377, 556, 997]},\n    {\"label\": \"dock\", \"bbox_2d\": [556, 366, 852, 485]},\n    {\"label\": \"lamp\", \"bbox_2d\": [190, 325, 204, 353]},\n    {\"label\": \"lamp\", \"bbox_2d\": [242, 330, 255, 353]},\n    {\"label\": \"lamp\", \"bbox_2d\": [515, 343, 528, 366]},\n    {\"label\": \"lamp\", \"bbox_2d\": [522, 343, 535, 366]},\n    {\"label\": \"lamp\", \"bbox_2d\": [828, 373, 850, 402]},\n    {\"label\": \"lamp\", \"bbox_2d\": [822, 470, 844, 500]},\n    {\"label\": \"bridge\", \"bbox_2d\": [226, 307, 262, 353]}\n]\n```";
const L5_MEADOW = "```json\n[\n    {\"label\": \"bench\", \"bbox_2d\": [575, 692, 688, 857]},\n    {\"label\": \"path\", \"bbox_2d\": [247, 617, 752, 998]}\n]\n```";
/* §8dh L2 on the jetty: one entry until the 1,200-token budget ran out, cut mid-entry (byte for byte the recorded answer). */
const LOOP = "```json\n[\n" + '    {"label": "wooden pier", "bbox_2d": [566, 366, 852, 472]},\n'.repeat(34) + '    {"label": "wood';

function planner(t) {
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const u = new URL(String(url)); if (u.origin !== process.env.BRAIN_PLANNER_URL) throw new Error(`Unstubbed HTTP forbidden: ${u}`);
    const body = init.body ? JSON.parse(init.body) : null;
    if (u.pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: "/models/film-place.gguf" });
    if (u.pathname === "/tokenize") return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
    if (u.pathname !== "/v1/chat/completions") throw new Error(`Unexpected planner path: ${u}`);
    prompts.push(body.messages.find((entry) => entry.role === "user").content);
    const stream = [{ choices: [{ delta: { content: JSON.stringify(replies.shift()) }, finish_reason: null }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }]
      .map((row) => `data: ${JSON.stringify(row)}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(stream, { headers: { "content-type": "text/event-stream" } });
  });
}

/** The fixture hall as a planner answers it: its marks, each in the paragraph. */
const marked = (place, furniture = ["steel door", "long bench", "far stairway"]) => ({ ...place, setting: "interior",
  paragraph: `A concrete hall with a ${furniture[0]}, a ${furniture[1]}${furniture[2] ? ` and a ${furniture[2]}` : ""} under a ceiling lamp.`, furniture });

/** A library place with a picture of its own bytes, so each test's listing is its own. */
async function libraryPlace(name, description = "A concrete hall with a steel door.") {
  const location = await locations.createLocation({ name: `${name} ${randomUUID()}`, description });
  await locations.updateLocation(location.id, { image: await saveOutputFile(`film-place-inventory/${location.id}`, "source.png", Buffer.concat([PNG, Buffer.from(randomUUID())])) });
  return locations.getLocation(location.id);
}
/** The fixture Film with its chosen pitch's "hall" bound (or not) to a library picture, and a style accepted against that pitch. */
async function boundFilm({ bind = true } = {}) {
  const f = await fixture();
  const location = await libraryPlace("Deep Core Chamber", "A round chamber of humming server pillars.");
  await store.updateProject(f.project.id, { filmLibrary: { locationIds: [location.id], characterIds: [] } });
  let project = await store.getProject(f.project.id);
  const look = structuredClone(f.rows.find((row) => row.kind === "film.look").content);
  if (bind) look.pitches[0].places[0].locationId = location.id;
  accepted(project.id, "film.look", "", look, await filmLookStageDefinition.inputs(project, ""));
  accepted(project.id, "film.design.style", "", f.material.style, await filmStyleStage.inputs(project, ""));
  project = await store.getProject(f.project.id);
  const selection = await readFilmLocationSelection(project, location.id);
  return { f, project, location, selection, keySha: inventory.filmPlaceInventoryKey(selection.image.sha256).keySha };
}
/** A place pass's context as the runner admits it: its inputs (with the version it revises, when it revises one). */
async function passContext(project, base = null) {
  const declared = await filmPlaceStage.inputs(project, "hall", base);
  const context = { ...await currentFilmStageContext(project, "hall", "film-design-place", async () => declared), jobId: randomUUID(), ensurePlanner: async () => {} };
  if (!base) return context;
  const input = planningBaseInput(base);
  return { ...context, inputs: { ...context.inputs, [input.ref]: input.sha }, base: { ...input, artifact: base } };
}
/** The place reader's dependencies: it answers `text` inside a reservation that admits; every call is noted. */
function reader(text = HALL, finish = "stop", overrides = {}) {
  const calls = [], asked = [], state = { inside: false };
  const deps = {
    now: () => new Date("2026-11-22T20:00:00.000Z"),
    reserve: async (ownerId, action) => { calls.push(`reserve ${ownerId.split(":")[0]}`); state.inside = true; try { return { admitted: true, value: await action() }; } finally { state.inside = false; } },
    health: async () => { calls.push("health"); return null; },
    listedModel: async () => { calls.push("model"); return MODEL; },
    picture: async (request) => { calls.push("picture"); assert.ok(state.inside, "the picture is read inside the reservation"); return new Uint8Array(request.picture.byteLength); },
    encode: async (_bytes, instrument) => { asked.push({ encode: instrument }); return { bytes: Buffer.from("jpeg"), width: 1344, height: 768, sourceWidth: 1344, sourceHeight: 768 }; },
    ask: async (input) => { calls.push("ask"); assert.ok(state.inside, "the vision model is asked only inside the shared reservation"); asked.push({ prompt: input.prompt, maxTokens: input.maxTokens, temperature: input.temperature }); return { text, model: MODEL, finish }; },
    log: () => {},
    ...overrides,
  };
  return { deps, calls, asked };
}
/* The tests in this file share one database: an earlier test's queued request is settled so the reader works only this test's. */
function settleOthers() {
  for (const request of inventory.queuedFilmPlaceInventoryRequests()) inventory.updateFilmPlaceInventoryRequest({ ...request, status: "failed", failure: "failed", error: "settled by the test" });
  for (const request of reading.queuedFilmPlaceReadingRequests()) reading.updateFilmPlaceReadingRequest({ ...request, status: "failed", failure: "failed", error: "settled by the test" });
}
/** List the hall's linked picture through the real request and the real reader, answering `text`. */
async function list(project, text = HALL) {
  settleOthers();
  assert.equal(await inventory.requestFilmPlaceInventories(project, ["hall"]), 1);
  assert.equal((await worker.runNextFilmPlaceReading(reader(text).deps)).worked, true);
}
/** Record a listing of one library place's picture directly, the way the reader records one. */
async function record(project, location, text) {
  const selection = await readFilmLocationSelection(project, location.id), { key, keySha } = inventory.filmPlaceInventoryKey(selection.image.sha256);
  const ts = new Date().toISOString(), read = pure.parseFilmPlaceInventoryAnswer(text);
  assert.equal(read.ok, true);
  const request = { schema: "film-place-inventory-request@1", keySha, key, projectId: project.id, placeId: "hall", placeName: "Hall", locationId: location.id,
    picture: { ref: selection.image.ref, sha256: selection.image.sha256, byteLength: selection.image.byteLength }, status: "queued", attempts: 0, retryAfter: null, failure: null, error: null, inventorySha256: null, requestedAt: ts, updatedAt: ts };
  return inventory.recordFilmPlaceInventory(request, { schema: "film-place-inventory@1", key, prompt: pure.FILM_PLACE_INVENTORY_PROMPT, request: { temperature: 0, maxTokens: 1200 },
    picture: { sha256: selection.image.sha256, byteLength: selection.image.byteLength, width: 1, height: 1 }, sent: { format: "jpeg", quality: 90, sha256: "0".repeat(64), byteLength: 1, width: 1, height: 1 },
    model: { listed: "Qwen3-VL-8B-Instruct-Q4_K_M.gguf", answered: null }, answer: text, finish: "stop", read: read.value, durationMs: 1, readAt: ts }, ts);
}
async function placeRow(projectId) {
  const table = (await routes.readPlanningStageTable(projectId)).body.stages.find((row) => row.stage === "film-design-place");
  return table.keys.find((row) => row.key === "hall");
}
const pictureThings = (prompt) => JSON.parse(prompt.split("\n").find((entry) => entry.startsWith("PICTURE_THINGS_JSON: ")).slice("PICTURE_THINGS_JSON: ".length));

test("with no listing of its library picture the place design waits in plain words; a GET asks for nothing; asking for the design asks for the listing", async () => {
  settleOthers();
  const { project, keySha } = await boundFilm();
  const ref = pure.filmPlaceInventoryRef(keySha);
  assert.equal(filmPlaceStage.passVersion, "film-design-place@8");
  const inputs = await filmPlaceStage.inputs(project, "hall");
  assert.equal(Object.hasOwn(inputs, ref), true);
  assert.equal(inputs[ref], null, "no listing: the design's listing input is missing");
  const row = await placeRow(project.id);
  assert.deepEqual(row.missingInputs, [ref]);
  assert.equal(row.missingSummary, "Listing what Hall's picture shows…");
  assert.equal(inventory.filmPlaceInventoryRequest(keySha), null, "reading the card wrote no request");
  /* The press is kept until the listing lands, not refused (wave 2 corr-9). */
  const kept = await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall" });
  assert.deepEqual([kept.status, kept.body.planningJobId, kept.body.waiting?.for, kept.body.waiting?.placeName, kept.body.waiting?.words], [202, null, "listing", "Hall", "Listing what Hall's picture shows…"]);
  const request = inventory.filmPlaceInventoryRequest(keySha);
  assert.deepEqual([request.status, request.placeId, request.placeName, request.key.instrument, request.key.model], ["queued", "hall", "Hall", "film-place-inventory@1", "Qwen3-VL-8B-Instruct-Q4_K_M.gguf"]);
  assert.ok(worker.hasDueFilmPlaceReading(), "the reader has work");
  /* A listing that fails says why and what to do, and asking for the design asks again. */
  assert.equal((await worker.runNextFilmPlaceReading(reader("The hall has a door.").deps)).worked, true);
  const failedRow = await placeRow(project.id);
  assert.match(failedRow.missingSummary, /^Hall's picture could not be listed \(its answer could not be read: the answer is not a list of things.*\); designing Hall again lists it again$/);
  assert.equal(failedRow.missingRetry, true, "a failed listing offers the press that lists it again");
  /* Asking again asks for the listing again, so the press is kept, said as kept (fix round part 2, finding 2). */
  const keptAgain = await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall" });
  assert.deepEqual([keptAgain.status, keptAgain.body.planningJobId, keptAgain.body.waiting?.words], [202, null, "Listing what Hall's picture shows…"]);
  assert.equal(inventory.filmPlaceInventoryRequest(keySha).status, "queued", "asking for the design asked for the listing again");
  assert.equal((await placeRow(project.id)).missingRetry, false, "once queued again there is nothing to press");
  /* A picture that shows nothing to stand at keeps the design waiting, saying so. */
  assert.equal((await worker.runNextFilmPlaceReading(reader("```json\n[]\n```").deps)).worked, true);
  assert.equal(inventory.filmPlaceInventoryForKey(keySha).record.read.things.length, 0);
  assert.equal((await filmPlaceStage.inputs(project, "hall"))[ref], null);
  assert.match((await placeRow(project.id)).missingSummary, /^Hall's picture shows nothing a person could stand at, sit on or walk along/);
  /* A press now is refused, and its words promise nothing: nothing will start by itself (fix round part 2, finding 2). */
  await assert.rejects(routes.queuePlanningRun(project.id, "film-design-place", { key: "hall" }),
    (error) => error.status === 409 && /Nothing was queued\.$/.test(error.message) && !/once|by itself|starts/.test(error.message));
  assert.equal(deferred.waitingPlanningRun(project.id, "film-design-place", "hall"), null, "and nothing is kept");
});

test("the reader lists a picture inside the shared reservation, before any reading, with §8dh's question at its budget, and keeps a looped answer's entries", async () => {
  settleOthers();
  const { project, keySha } = await boundFilm();
  await inventory.requestFilmPlaceInventories(project, ["hall"]);
  const other = await fixture({ pictured: "unread" });
  await reading.requestFilmPlaceReadings(await store.getProject(other.project.id), ["hall"]);
  const ok = reader(LOOP, "length");
  assert.deepEqual(await worker.runNextFilmPlaceReading(ok.deps), { worked: true, deferred: false, nextDueMs: 0 });
  assert.deepEqual(ok.calls, ["health", "reserve film-place-inventory", "picture", "model", "ask"]);
  assert.deepEqual(ok.asked, [{ encode: pure.FILM_PLACE_INVENTORY_INSTRUMENT }, { prompt: pure.FILM_PLACE_INVENTORY_PROMPT, maxTokens: 1200, temperature: 0 }]);
  const saved = inventory.filmPlaceInventoryForKey(keySha);
  assert.deepEqual(saved.record.read.things, [{ label: "wooden pier", box: [566, 366, 852, 472] }]);
  assert.deepEqual([saved.record.read.cut, saved.record.read.repeats, saved.record.finish, saved.record.answer], [true, 33, "length", LOOP]);
  assert.deepEqual([saved.record.model.listed, saved.record.key.pictureSha256], ["Qwen3-VL-8B-Instruct-Q4_K_M.gguf", inventory.filmPlaceInventoryRequest(keySha).picture.sha256]);
  assert.equal(inventory.filmPlaceInventoryRequest(keySha).status, "done");
  assert.equal(reading.filmPlaceReadingForKey(other.picture.keySha), null, "the reading waits its turn");
  /* Recorded once: a second recording under the key keeps the first. */
  assert.equal(inventory.recordFilmPlaceInventory(inventory.filmPlaceInventoryRequest(keySha), { ...saved.record, answer: "other" }, "2026-11-22T21:00:00.000Z").sha256, saved.sha256);
  /* The reading is next, asked its own question at its own budget. Since §8dy (2026-12-06) a reading cut at its budget
     keeps the boxes it completed: here its one mark was boxed before the cut, so nothing is asked again. */
  const cut = reader('```json\n[{"label": "steel door", "bbox_2d": [700, 300, 760, 800]}', "length");
  assert.equal((await worker.runNextFilmPlaceReading(cut.deps)).worked, true);
  assert.deepEqual([cut.asked[0].encode, cut.asked[1].maxTokens, cut.asked[1].temperature], [undefined, undefined, undefined], "the reading's own instrument, as before");
  assert.match(cut.asked[1].prompt, /^Locate each of these things in the image/);
  assert.equal(cut.asked.length, 2, "the one mark was reached before the cut, so no follow-up question");
  assert.deepEqual([reading.filmPlaceReadingRequest(other.picture.keySha).status, reading.filmPlaceReadingRequest(other.picture.keySha).error], ["done", null]);
  const kept = reading.filmPlaceReadingForKey(other.picture.keySha).record;
  assert.deepEqual([kept.read.marks[0].box, kept.cut], [[700, 300, 760, 800], { maxTokens: 700, followUps: [] }]);
  /* A reader that is down holds nothing and is tried again after a pause. */
  const later = await boundFilm();
  await inventory.requestFilmPlaceInventories(later.project, ["hall"]);
  const down = reader(HALL, "stop", { health: async () => "the picture reader is not running; start it from the System page" });
  assert.deepEqual(await worker.runNextFilmPlaceReading(down.deps), { worked: false, deferred: true, nextDueMs: 60_000 });
  assert.deepEqual(down.calls, []);
  assert.deepEqual([inventory.filmPlaceInventoryRequest(later.keySha).failure, inventory.filmPlaceInventoryRequest(later.keySha).attempts], ["unavailable", 1]);
  assert.equal((await placeRow(later.project.id)).missingSummary, "Listing what Hall's picture shows… (waiting: the picture reader is not running; start it from the System page; it is tried again in a few minutes)");
});

test("the design is shown its picture's names and where they stand, and furniture the picture does not show is refused and repaired in the same pass", async (t) => {
  planner(t);
  const { f, project, keySha } = await boundFilm();
  await list(project);
  const listing = inventory.filmPlaceInventoryForKey(keySha);
  const context = await passContext(project);
  assert.equal(context.inputs[pure.filmPlaceInventoryRef(keySha)], listing.sha256, "the pass records the listing it chooses from");
  /* Take 7's mistake: a bench the picture does not have. */
  replies.push(marked(f.material.places[0], ["steel door", "long bench", "fixed bench"]), marked(f.material.places[0]));
  const asked = prompts.length;
  const result = await runPlannerStage(filmPlaceStage, context);
  assert.deepEqual(result.content.furniture, ["steel door", "long bench", "far stairway"]);
  assert.equal(prompts.length - asked, 2, "the answer naming a bench the picture lacks was refused and answered again");
  assert.deepEqual(pictureThings(prompts[asked]), [
    { name: "steel door", where: "on the right, near the viewer" }, { name: "long bench", where: "on the left, in the middle" }, { name: "far stairway", where: "on the right, at the back" }]);
  assert.match(prompts[asked], /furniture lists every one of them, each name copied word for word from PICTURE_THINGS_JSON/);
  assert.ok(prompts.at(-1).includes(`- The furniture names "fixed bench", which this place's picture does not show. A piece of furniture its picture lacks is drawn into every still here. Choose the furniture only from the things its picture shows, each copied word for word and written word for word in the paragraph: "steel door", "long bench" and "far stairway".`), prompts.at(-1).slice(-900));
  assert.equal(result.findings.some((row) => row.code === "PLACE-PICTURE-FURNITURE"), false);
  /* Accepted, it stays current on the listing it recorded, inside a board write's fence too (which holds every recorded
     `source.film-*` input to the project-only sources: why the listing is not one). */
  const draft = artifacts.createPlanningDraft({ projectId: project.id, kind: "film.design.place", key: "hall", schemaVersion: 1, passVersion: filmPlaceStage.passVersion,
    origin: "brain", inputs: context.inputs, content: result.content, findings: result.findings, metrics: result.metrics });
  const decided = await routes.acceptPlanningStageArtifact(project.id, "film-design-place", { artifactId: draft.id });
  assert.equal(decided.body.artifact.status, "accepted");
  assert.equal(decided.body.projection.status, "done", JSON.stringify(decided.body.projection));
  const now = await store.getProject(project.id), current = await currentPlanningInputShas(now);
  assert.deepEqual(planningArtifactStaleness(decided.body.artifact, current).reasons, []);
  const fence = new Map(current);
  for (const key of fence.keys()) if (!key.startsWith("source.")) fence.delete(key);
  for (const [ref, sha] of acceptedPlanningContentShas(project.id)) fence.set(ref, sha);
  for (const key of fence.keys()) if (key.startsWith("source.film-")) fence.delete(key);
  for (const [ref, sha] of filmPlanningSourceShas(now)) fence.set(ref, sha);
  assert.deepEqual(planningArtifactStaleness(decided.body.artifact, fence).reasons, []);
});

test("a picture that shows fewer than three things is designed with every one of them", async (t) => {
  planner(t);
  const { f, project } = await boundFilm();
  await list(project, '```json\n[{"label": "steel door", "bbox_2d": [700, 300, 760, 800]}, {"label": "long bench", "bbox_2d": [100, 500, 300, 700]}]\n```');
  replies.push(marked(f.material.places[0], ["steel door", "long bench"]));
  const asked = prompts.length;
  const result = await runPlannerStage(filmPlaceStage, await passContext(project));
  assert.equal(prompts.length - asked, 1, "two marks are all the picture shows, so two are enough");
  assert.deepEqual(result.content.furniture, ["steel door", "long bench"]);
});

test("a Fix of a place the artist bound to another library picture waits for that picture's listing and chooses from it", async (t) => {
  planner(t);
  settleOthers();
  const { f, project } = await boundFilm({ bind: false });
  const jetty = await libraryPlace("Lake Jetty", "A wooden jetty over a still lake.");
  const selection = await readFilmLocationSelection(project, jetty.id);
  const base = artifacts.createPlanningDraft({ projectId: project.id, kind: "film.design.place", key: "hall", schemaVersion: 1, passVersion: filmPlaceStage.passVersion,
    origin: "artist-edit", inputs: await filmPlaceDecisionInputs(project, "hall"), content: { ...marked(f.material.places[0]), locationId: jetty.id }, findings: [], metrics: { locationSelection: selection } });
  const keySha = inventory.filmPlaceInventoryKey(selection.image.sha256).keySha, ref = pure.filmPlaceInventoryRef(keySha);
  assert.deepEqual(await filmPlaceStage.inputs(project, "hall"), await filmPlaceDecisionInputs(project, "hall"), "a fresh design binds no picture here: the pitch binds none");
  assert.equal((await filmPlaceStage.inputs(project, "hall", base))[ref], null, "the Fix binds the kept picture, so it waits for its listing");
  const kept = await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall", baseArtifactId: base.id, note: "Fix the furniture." });
  assert.equal(kept.body.waiting?.words, "Listing what Hall's picture shows…", "the Fix is kept until the listing lands (wave 2 corr-9)");
  assert.equal(inventory.filmPlaceInventoryRequest(keySha).locationId, jetty.id, "asking for the Fix asked for the kept picture's listing");
  /* This test runs the pass by hand below: the kept Fix is not started by the reader here. */
  assert.equal((await worker.runNextFilmPlaceReading(reader(L5_JETTY, "stop", { resume: async () => {} }).deps)).worked, true);
  const context = await passContext(project, base);
  assert.equal(context.inputs[ref], inventory.filmPlaceInventoryForKey(keySha).sha256);
  replies.push({ ...f.material.places[0], setting: "exterior", paragraph: "A path runs down to a dock, and a bridge stands beyond it under a ceiling lamp.", furniture: ["path", "dock", "bridge"] });
  const result = await runPlannerStage(filmPlaceStage, context);
  assert.equal(result.content.locationId, jetty.id, "the revision is still bound to the picture the artist chose");
  assert.deepEqual(result.content.furniture, ["path", "dock", "bridge"]);
  assert.deepEqual(pictureThings(prompts.at(-1)).map((row) => row.name), ["path", "dock", "lamp on the left", "lamp in the centre", "lamp on the right", "bridge"]);
  assert.match(prompts.at(-1), /furniture lists three to six of them/);
});

test("the runner admits a Fix with the listing of the picture the version it revises keeps, and records it", async (t) => {
  planner(t);
  settleOthers();
  const runner = await import("@/lib/projects/planning/runner"), jobs = await import("@/lib/projects/planning/job-store");
  runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5000, maxAttempts: 3, plannerResidency: { configured: () => false } });
  t.after(() => runner.abandonPlanningRunnerForTests());
  const { f, project } = await boundFilm({ bind: false });
  const jetty = await libraryPlace("Lake Jetty", "A wooden jetty over a still lake.");
  const selection = await readFilmLocationSelection(project, jetty.id);
  const listing = await record(project, jetty, L5_JETTY), ref = pure.filmPlaceInventoryRef(inventory.filmPlaceInventoryKey(selection.image.sha256).keySha);
  const base = artifacts.createPlanningDraft({ projectId: project.id, kind: "film.design.place", key: "hall", schemaVersion: 1, passVersion: filmPlaceStage.passVersion,
    origin: "artist-edit", inputs: await filmPlaceDecisionInputs(project, "hall"), content: { ...marked(f.material.places[0]), locationId: jetty.id }, findings: [], metrics: { locationSelection: selection } });
  replies.push({ ...f.material.places[0], setting: "exterior", paragraph: "A path runs down to a dock, and a bridge stands beyond it under a ceiling lamp.", furniture: ["path", "dock", "bridge"] });
  const queued = await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall", baseArtifactId: base.id, note: "Fix the furniture." });
  let job = null;
  for (let at = 0; at < 1500 && !(job && !["queued", "running"].includes(job.status)); at++) { await new Promise((resolve) => setTimeout(resolve, 5)); job = jobs.getPlanningJob(queued.body.planningJobId); }
  assert.equal(job?.status, "done", job?.error ?? JSON.stringify(job));
  const made = artifacts.getPlanningArtifact(job.artifactId);
  assert.equal(made.inputs[ref], listing.sha256, "the runner resolved the inputs from the version it revises, so the kept picture's listing is recorded");
  assert.equal(made.content.locationId, jetty.id);
  assert.deepEqual(made.content.furniture, ["path", "dock", "bridge"]);
});

test("a place with no library picture is designed exactly as before: no listing, no names, no wait", async (t) => {
  planner(t);
  const { f, project } = await boundFilm({ bind: false });
  assert.deepEqual(await filmPlaceStage.inputs(project, "hall"), await filmPlaceDecisionInputs(project, "hall"));
  assert.deepEqual((await placeRow(project.id)).missingInputs, []);
  replies.push(marked(f.material.places[0], ["steel door", "long bench", "fixed bench"]));
  const asked = prompts.length;
  const result = await runPlannerStage(filmPlaceStage, await passContext(project));
  assert.equal(prompts.length - asked, 1);
  assert.deepEqual(result.content.furniture, ["steel door", "long bench", "fixed bench"]);
  assert.equal(prompts.at(-1).includes("PICTURE_THINGS_JSON"), false, "an unbound place is asked exactly what it was");
});

test("a place designed before @7 is edited and accepted as recorded, without a listing of its picture", async () => {
  const { f, project, selection, location, keySha } = await boundFilm();
  assert.equal(inventory.filmPlaceInventoryForKey(keySha), null);
  const earlier = artifacts.createPlanningDraft({ projectId: project.id, kind: "film.design.place", key: "hall", schemaVersion: 1, passVersion: "film-design-place@6#test",
    origin: "brain", inputs: await filmPlaceDecisionInputs(project, "hall"), content: { ...marked(f.material.places[0]), locationId: location.id }, findings: [], metrics: { locationSelection: selection } });
  /* The artist's own words never wait for a listing, and the edit keeps what its base recorded. */
  const draft = (await routes.savePlanningArtistEdit(project.id, "film-design-place", { mode: "draft", key: "hall", baseArtifactId: earlier.id,
    content: { ...earlier.content, paragraph: `${earlier.content.paragraph} Dust hangs in the air.` } })).body.artifact;
  assert.deepEqual(draft.inputs, earlier.inputs);
  const decided = await routes.acceptPlanningStageArtifact(project.id, "film-design-place", { artifactId: draft.id });
  assert.equal(decided.body.artifact.status, "accepted");
  assert.equal(decided.body.projection.status, "done", JSON.stringify(decided.body.projection));
});

test("PLACE-PICTURE-FURNITURE: a place bound to a listed picture that does not show its furniture is held to the picture's names", async () => {
  const { f, project } = await boundFilm({ bind: false });
  const meadow = await libraryPlace("Meadow", "A meadow with a bench by a path."), hall = await libraryPlace("Hall", "A concrete hall."), cellar = await libraryPlace("Cellar", "A cellar.");
  await record(project, meadow, L5_MEADOW);
  await record(project, hall, HALL);
  const draft = async () => artifacts.createPlanningDraft({ projectId: project.id, kind: "film.design.place", key: "hall", schemaVersion: 1, passVersion: filmPlaceStage.passVersion,
    origin: "brain", inputs: await filmPlaceStage.inputs(project, "hall"), content: marked(f.material.places[0]) });
  const select = async (from, location) => (await routes.savePlanningArtistEdit(project.id, "film-design-place", { mode: "draft", key: "hall", baseArtifactId: from.id,
    content: { ...from.content, locationId: location.id }, locationSelection: await readFilmLocationSelection(project, location.id) })).body.artifact;
  const edit = async (from, content) => (await routes.savePlanningArtistEdit(project.id, "film-design-place", { mode: "draft", key: "hall", baseArtifactId: from.id, content })).body.artifact;
  /* The meadow shows a bench and a path: the hall's steel door, long bench and far stairway are none of them. A Canvas
     selection changes only the location, so the block is recorded on the draft, which it keeps from acceptance. */
  const chosen = await select(await draft(), meadow);
  const block = chosen.findings.find((row) => row.code === "PLACE-PICTURE-FURNITURE");
  assert.equal(block?.severity, "block", JSON.stringify(chosen.findings));
  assert.equal(block.message, `${meadow.name}'s picture does not show "steel door", "long bench" and "far stairway". This place's furniture is where its people stand, and a piece its picture lacks is drawn into every still here. Name its furniture from what the picture shows ("bench", "path", "near end of the path" and "far end of the path"), writing each word for word in the paragraph, or choose another location.`);
  await assert.rejects(routes.acceptPlanningStageArtifact(project.id, "film-design-place", { artifactId: chosen.id }), (error) => error.status === 409 && /PLACE-PICTURE-FURNITURE/.test(error.message));
  /* The artist's own words on that draft are held to the same names: furniture it lacks refuses the edit... */
  await assert.rejects(edit(chosen, { ...chosen.content, paragraph: `${chosen.content.paragraph} Dust hangs in the air.` }),
    (error) => error.status === 422 && error.message.includes(`picture does not show "steel door", "long bench" and "far stairway"`));
  /* ...and furniture from its names is saved clean. */
  const named = await edit(chosen, { ...chosen.content, setting: "exterior", paragraph: "A worn path crosses the meadow to a bench under a ceiling lamp, from the near end of the path to the far end of the path.",
    furniture: ["bench", "path", "near end of the path", "far end of the path"] });
  assert.equal(named.findings.some((row) => row.code === "PLACE-PICTURE-FURNITURE"), false, JSON.stringify(named.findings));
  /* A picture that shows the furniture says nothing, and a picture not yet listed says nothing. */
  assert.equal((await select(await draft(), hall)).findings.some((row) => row.code === "PLACE-PICTURE-FURNITURE"), false, "the hall's picture shows the hall's furniture");
  assert.equal((await select(await draft(), cellar)).findings.some((row) => row.code === "PLACE-PICTURE-FURNITURE"), false, "nothing is known of a picture not yet listed");
});

test("the watch asks for the listing of every picture a place is linked or bound to, only for a Film whose shots are not built", async () => {
  settleOthers();
  const { f, project, keySha } = await boundFilm();
  const built = { ...project, shots: [{ id: "built-shot" }] };
  assert.equal(await worker.discoverFilmPlaceInventories(async () => [built]), 0, "a built Film is not listed");
  assert.equal(inventory.filmPlaceInventoryRequest(keySha), null);
  assert.equal(await worker.discoverFilmPlaceInventories(async () => [project]), 1, "an unbuilt Film is");
  assert.equal(inventory.filmPlaceInventoryRequest(keySha).status, "queued");
  assert.equal(await worker.discoverFilmPlaceInventories(async () => [project]), 0, "one request per picture");
  /* A draft bound to another picture is a picture a Fix would keep: it is listed too. */
  const jetty = await libraryPlace("Lake Jetty", "A wooden jetty over a still lake.");
  const selection = await readFilmLocationSelection(project, jetty.id);
  artifacts.createPlanningDraft({ projectId: project.id, kind: "film.design.place", key: "hall", schemaVersion: 1, passVersion: filmPlaceStage.passVersion,
    origin: "artist-edit", inputs: await filmPlaceDecisionInputs(project, "hall"), content: { ...marked(f.material.places[0]), locationId: jetty.id }, findings: [], metrics: { locationSelection: selection } });
  assert.equal(await worker.discoverFilmPlaceInventories(async () => [project]), 1);
  assert.equal(inventory.filmPlaceInventoryRequest(inventory.filmPlaceInventoryKey(selection.image.sha256).keySha).locationId, jetty.id);
});

/*
 * A FIX WAITING FOR ITS PICTURE'S LISTING IS KEPT AND STARTS BY ITSELF (wave 2 corr-9, 2026-11-24; the evaluation's F10:
 * FIX-PLACE2b was refused while Lake Jetty's picture was listed, and the identical FIX-PLACE2c had to be pressed again).
 */
const deferred = await import("@/lib/projects/planning/planning-deferred-run-server");
test("a press waiting only for its picture's listing is kept (202 with waiting), one per stage and key; a failed listing still refuses", async () => {
  settleOthers();
  const { project, keySha } = await boundFilm();
  const first = await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall", note: "Make the door wider." });
  assert.deepEqual([first.status, first.body.planningJobId, first.body.waiting.for, first.body.waiting.placeName], [202, null, "listing", "Hall"]);
  const row = deferred.waitingPlanningRun(project.id, "film-design-place", "hall");
  assert.deepEqual([row.note, row.fresh, row.baseArtifactId, row.waitingFor, row.keyShas], ["Make the door wider.", false, null, "listing", [keySha]]);
  assert.deepEqual((await placeRow(project.id)).waitingRun, { for: "listing", requestedAt: row.requestedAt, words: "Listing what Hall's picture shows…", placeNames: ["Hall"], what: "refresh" },
    "the card reads it, and what waits: a press with no base and no new take is a refresh");
  await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall", note: "Make the door narrower.", fresh: true });
  const replaced = deferred.waitingPlanningRunsFor(keySha).filter((run) => run.projectId === project.id);
  assert.deepEqual(replaced.map((run) => [run.note, run.fresh]), [["Make the door narrower.", true]], "a later press for the same stage and key replaces the earlier one");
  /* The listing fails: the kept press is dropped with a line in the log, in the artist's words. */
  const logged = [];
  const resume = (sha, settled) => deferred.resumeDeferredPlanningRuns(sha, settled, { log: (_p, line) => logged.push(line) });
  assert.equal((await worker.runNextFilmPlaceReading(reader("The hall has a door.", "stop", { resume }).deps)).worked, true);
  assert.equal(deferred.waitingPlanningRun(project.id, "film-design-place", "hall"), null, "a failed listing drops the run that waited on it");
  assert.match(logged.join("\n"), /^Your earlier Film places · Hall press was not started: its picture could not be read/);
  assert.doesNotMatch(logged.join("\n"), /film-design-place|· hall\b/, "no stage id or raw key reaches the log");
  /* A press after a failed listing asks for the listing again, so it is kept too, and said as kept (fix round part 2, finding 2). */
  const again = await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall" });
  assert.deepEqual([again.status, again.body.planningJobId, again.body.waiting?.for, again.body.waiting?.words], [202, null, "listing", "Listing what Hall's picture shows…"]);
  assert.ok(deferred.waitingPlanningRun(project.id, "film-design-place", "hall"), "kept, not refused");
  assert.equal(inventory.filmPlaceInventoryRequest(keySha).status, "queued", "and it asked for the listing again");
  /* If that retry fails too, the kept press is dropped with why, as before. */
  assert.equal((await worker.runNextFilmPlaceReading(reader("The hall has a door.", "stop", { resume }).deps)).worked, true);
  assert.equal(deferred.waitingPlanningRun(project.id, "film-design-place", "hall"), null);
});

test("a kept press is settled when its resume was cut short: a picture recorded without a resume, a pass created without a settle (fix round part 2, finding 1)", async () => {
  settleOthers();
  const { project, location } = await boundFilm();
  await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall", note: "Make the door wider." });
  const kept = deferred.waitingPlanningRun(project.id, "film-design-place", "hall");
  assert.ok(kept);
  /* Gap 1: the listing is recorded, and the process stops before the reader's resume. */
  await record(project, location, HALL);
  assert.equal((await placeRow(project.id)).waitingRun, undefined, "nothing is missing now: the card does not say it starts by itself");
  const seen = [];
  const queue = async (...args) => { seen.push(args); return { status: 202, body: { planningJobId: `job-${seen.length}` } }; };
  /* Other tests' kept rows share this database: only this project's are read here. The reader's own pass reconciles first. */
  const mine = () => seen.filter((row) => row[0] === project.id);
  settleOthers();
  await worker.runNextFilmPlaceReading(reader(HALL, "stop", { reconcile: () => deferred.reconcileDeferredPlanningRuns({ queue, log: () => {} }) }).deps);
  assert.deepEqual(mine().map((row) => row[2]), [{ key: "hall", note: "Make the door wider.", fresh: false }], "the reconciliation starts it through the owner");
  assert.equal(deferred.waitingPlanningRun(project.id, "film-design-place", "hall"), null);
  /* Gap 2: the owner created the pass, and the process stopped before it settled the kept row. */
  const at = new Date(Date.now() + 5_000).toISOString();
  deferred.deferPlanningRun({ projectId: project.id, stage: "film-design-place", key: "hall", note: "Make it taller.", fresh: true, baseArtifactId: null,
    waitingFor: "listing", keyShas: kept.keyShas, placeNames: ["Hall"], words: "Listing what Hall's picture shows…", requestedAt: at });
  const second = await deferred.reconcileDeferredPlanningRuns({ queue, log: () => {}, jobSince: (_p, _s, _k, since) => since === at ? { id: "job-made-before-the-stop" } : null });
  assert.deepEqual([second.settled.includes("job-made-before-the-stop"), mine().length], [true, 1], "settled to the pass it got, never queued twice");
  assert.equal(deferred.waitingPlanningRun(project.id, "film-design-place", "hall"), null);
});

test("accepting the version a kept Fix would correct drops the Fix, and the accept says so; a Fix never runs against a version you accepted (fix round part 2, finding 3)", async () => {
  settleOthers();
  const { f, project, keySha } = await boundFilm();
  const draft = artifacts.createPlanningDraft({ projectId: project.id, kind: "film.design.place", key: "hall", schemaVersion: 1, passVersion: filmPlaceStage.passVersion,
    origin: "artist-edit", inputs: await filmPlaceDecisionInputs(project, "hall"), content: marked(f.material.places[0]), findings: [], metrics: {} });
  const kept = await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall", note: "Fix it.", fresh: true, baseArtifactId: draft.id });
  assert.equal(kept.body.planningJobId, null);
  const accept = await routes.acceptPlanningStageArtifact(project.id, "film-design-place", { artifactId: draft.id });
  assert.equal(deferred.waitingPlanningRun(project.id, "film-design-place", "hall"), null, "the kept Fix is dropped");
  assert.match(accept.body.droppedKept, /^The fix you asked for, waiting for its picture, was dropped: you accepted version \d+, so there is no draft left for it to correct\.$/);
  /* And a Fix kept against a version that was accepted some other way is dropped when it resumes, never run against it. */
  deferred.deferPlanningRun({ projectId: project.id, stage: "film-design-place", key: "hall", note: "Fix it again.", fresh: true, baseArtifactId: draft.id,
    waitingFor: "listing", keyShas: [keySha], placeNames: ["Hall"], words: "Listing what Hall's picture shows…", requestedAt: new Date(Date.now() + 1000).toISOString() });
  const logged = [], seen = [];
  await deferred.resumeDeferredPlanningRuns(keySha, { kind: "done" }, { queue: async (...args) => { seen.push(args); return { body: { planningJobId: "x" } }; }, latest: () => draft.id, log: (_p, line) => logged.push(line) });
  assert.equal(seen.length, 0, "not started");
  assert.match(logged[0], /^Your earlier Film places · Hall press was not started: you accepted version \d+, so there is no draft left for it to correct\.$/);
});

test("the reader starts a kept press exactly once through the same owner, never against a version that is no longer the latest", async () => {
  settleOthers();
  const { f, project, keySha } = await boundFilm();
  await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall", note: "Make the door wider." });
  const pressed = deferred.waitingPlanningRun(project.id, "film-design-place", "hall");
  const seen = [], resumes = [];
  const queue = async (...args) => { seen.push(args); return { status: 202, body: { planningJobId: `job-${seen.length}` } }; };
  /* The reader calls the resume right after it records the listing. */
  const resume = async (sha, settled) => { resumes.push([sha, settled.kind]); return deferred.resumeDeferredPlanningRuns(sha, settled, { queue, log: () => {} }); };
  assert.equal((await worker.runNextFilmPlaceReading(reader(HALL, "stop", { resume }).deps)).worked, true);
  assert.deepEqual(resumes, [[keySha, "done"]]);
  assert.deepEqual(seen, [[project.id, "film-design-place", { key: "hall", note: "Make the door wider.", fresh: false }, { requestedAt: pressed.requestedAt }]],
    "the exact run, through the planning owner, with the kept row's identity for its last check");
  assert.equal(deferred.waitingPlanningRun(project.id, "film-design-place", "hall"), null, "settled: it is no longer waiting");
  assert.deepEqual(await deferred.resumeDeferredPlanningRuns(keySha, { kind: "done" }, { queue, log: () => {} }), [], "a second landing starts nothing");
  assert.equal(seen.length, 1, "one press, one pass");
  /* A kept Fix whose base is no longer the place's latest version is dropped, never started against the newer one. */
  const base = artifacts.createPlanningDraft({ projectId: project.id, kind: "film.design.place", key: "hall", schemaVersion: 1, passVersion: filmPlaceStage.passVersion,
    origin: "artist-edit", inputs: await filmPlaceDecisionInputs(project, "hall"), content: marked(f.material.places[0]), findings: [], metrics: {} });
  const keep = (requestedAt) => deferred.deferPlanningRun({ projectId: project.id, stage: "film-design-place", key: "hall", note: "Fix it.", fresh: true, baseArtifactId: base.id,
    waitingFor: "listing", keyShas: [keySha], placeNames: ["Hall"], words: "Listing what Hall's picture shows…", requestedAt });
  keep(new Date().toISOString());
  const logged = [];
  assert.deepEqual(await deferred.resumeDeferredPlanningRuns(keySha, { kind: "done" }, { queue, latest: () => "a-newer-version", log: (_p, line) => logged.push(line) }), []);
  assert.equal(seen.length, 1, "not started");
  assert.match(logged[0], /^Your earlier Film places · Hall press was not started: a newer version was written since\.$/);
  /* The same Fix against its still-latest base starts, with that base. */
  const later = new Date(Date.now() + 1000).toISOString();
  keep(later);
  assert.deepEqual(await deferred.resumeDeferredPlanningRuns(keySha, { kind: "done" }, { queue, latest: () => base.id, log: () => {} }), ["job-2"]);
  assert.deepEqual(seen[1], [project.id, "film-design-place", { key: "hall", note: "Fix it.", fresh: true, baseArtifactId: base.id }, { requestedAt: later }]);
});

/*
 * FIX ROUND 3, PART 2 (2026-11-24). A: an accept drops every press kept for its stage and key, a new take or a refresh as
 * well as a fix, and a no-base press resumed after an accept it predates is dropped. B: an accept that lands while a kept
 * press resumes refuses it at the owner, with no await between the check and the create. E: the owner's refusal reaches
 * the log in the artist's words while the ledger keeps it as it was. F: a press kept again although its pictures are in
 * hand is dropped once, never resumed in a loop.
 */
const { PlanningError } = await import("@/lib/projects/planning/artifact-store");
const { planningStageName, planningInputWords } = await import("@/lib/projects/planning/planning-card-model");
const { cockpitDb } = await import("@/lib/server/sqlite");
const keptRow = (projectId) => JSON.parse(cockpitDb().prepare("SELECT action_json FROM director_ledger WHERE id = ?").get(`planning-deferred-run:${projectId}:film-design-place:hall`).action_json);
const placeDraft = async (f, project) => artifacts.createPlanningDraft({ projectId: project.id, kind: "film.design.place", key: "hall", schemaVersion: 1, passVersion: filmPlaceStage.passVersion,
  origin: "artist-edit", inputs: await filmPlaceDecisionInputs(project, "hall"), content: marked(f.material.places[0]), findings: [], metrics: {} });

test("accepting a stage and key drops every press kept for it, a new take as well as a fix, says which, and a resume drops one pressed before an accept (fix round 3, part 2 A)", async () => {
  settleOthers();
  const { f, project, keySha } = await boundFilm();
  const draft = await placeDraft(f, project);
  const take = await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall", fresh: true });
  assert.equal(take.body.planningJobId, null, "a new take, kept for the picture's listing");
  assert.equal((await placeRow(project.id)).waitingRun.what, "new take", "the card names what waits");
  const accept = await routes.acceptPlanningStageArtifact(project.id, "film-design-place", { artifactId: draft.id });
  assert.equal(deferred.waitingPlanningRun(project.id, "film-design-place", "hall"), null, "the kept new take is dropped");
  assert.match(accept.body.droppedKept, /^The new take you asked for, waiting for its picture, was dropped: you accepted version \d+\.$/);
  assert.deepEqual([deferred.deferredRunWhat({ baseArtifactId: "x", fresh: true }), deferred.deferredRunWhat({ baseArtifactId: null, fresh: true }), deferred.deferredRunWhat({ baseArtifactId: null, fresh: false })],
    ["fix", "new take", "refresh"]);
  /* A refresh pressed before that accept, and kept some other way, is dropped when it resumes: it never runs after the choice. */
  const decidedAt = accept.body.artifact.decidedAt;
  const keep = (requestedAt) => deferred.deferPlanningRun({ projectId: project.id, stage: "film-design-place", key: "hall", note: null, fresh: false, baseArtifactId: null,
    waitingFor: "listing", keyShas: [keySha], placeNames: ["Hall"], words: "Listing what Hall's picture shows…", requestedAt });
  keep(new Date(Date.parse(decidedAt) - 60_000).toISOString());
  const seen = [], logged = [];
  const queue = async (...args) => { if (args[0] === project.id) seen.push(args); return { body: { planningJobId: `job-${seen.length}` } }; };
  await deferred.resumeDeferredPlanningRuns(keySha, { kind: "done" }, { queue, log: (id, line) => { if (id === project.id) logged.push(line); } });
  assert.equal(seen.length, 0, "not started");
  assert.match(logged[0], /^Your earlier Film places · Hall press was not started: you accepted version \d+ after you pressed it\.$/);
  /* One pressed after the accept still starts. */
  keep(new Date(Date.parse(decidedAt) + 60_000).toISOString());
  await deferred.resumeDeferredPlanningRuns(keySha, { kind: "done" }, { queue, log: () => {} });
  assert.equal(seen.length, 1, "a press made after the accept is the artist's own");
});

test("an accept that lands at the owner's entry while a kept press resumes refuses it there: no pass is made against the version just accepted (fix round 3, part 2 B)", async (t) => {
  const jobs = await import("@/lib/projects/planning/job-store");
  const passes = (projectId) => jobs.listPlanningJobs(projectId, { stage: "film-design-place", key: "hall" });
  t.after(async () => { for (const id of made) jobs.cancelPlanningJob(id); (await import("@/lib/projects/planning/runner")).abandonPlanningRunnerForTests(); });
  const made = [];
  /* The reviewer's method: the artist's accept lands as the resume enters the planning owner, after its own base checks. */
  const race = async (accept) => {
    settleOthers();
    const { f, project, location } = await boundFilm();
    const draft = await placeDraft(f, project);
    await routes.queuePlanningRun(project.id, "film-design-place", { key: "hall", note: "Fix it.", fresh: true, baseArtifactId: draft.id });
    const kept = deferred.waitingPlanningRun(project.id, "film-design-place", "hall");
    assert.ok(kept, "the Fix is kept for the listing");
    await record(project, location, HALL);
    const before = passes(project.id).length, entered = [];
    const queue = async (projectId, stage, body, resume) => {
      if (projectId !== project.id) return { body: { planningJobId: null } };
      entered.push(resume);
      await accept(project, draft);
      return routes.queuePlanningRun(projectId, stage, body, undefined, resume);
    };
    const started = await deferred.resumeDeferredPlanningRuns(kept.keyShas[0], { kind: "done" }, { queue, log: () => {} });
    made.push(...passes(project.id).slice(0, passes(project.id).length - before).map((job) => job.id));
    return { project, kept, entered, started, created: passes(project.id).length - before };
  };
  /* Through the accept route, which also drops the row. */
  const routed = await race((project, draft) => routes.acceptPlanningStageArtifact(project.id, "film-design-place", { artifactId: draft.id }));
  assert.deepEqual(routed.entered, [{ requestedAt: routed.kept.requestedAt }], "the owner was handed the kept row's identity");
  assert.deepEqual([routed.started, routed.created], [[], 0], "no pass against the version just accepted");
  assert.equal(deferred.waitingPlanningRun(routed.project.id, "film-design-place", "hall"), null);
  /* An accept that does not drop the row (straight through the store): the owner's own check finds the base accepted and settles it. */
  const stored = await race((project, draft) => artifacts.acceptPlanningArtifact(project.id, "film.design.place", draft.id, { decidedBy: "artist" }));
  assert.deepEqual([stored.started, stored.created], [[], 0], "the owner refuses it on its own check");
  const row = keptRow(stored.project.id);
  assert.equal(row.status, "dropped");
  assert.match(row.reason, /you accepted version \d+, so there is no draft left for it to correct/);
});

test("a kept press the owner refuses is said in the artist's words in the log, and the ledger row keeps the owner's own refusal (fix round 3, part 2 E)", async () => {
  const run = { stage: "film-design-place", key: "hall", placeNames: ["Hall"] }, words = { stageName: planningStageName, inputWords: planningInputWords };
  assert.equal(deferred.deferredRunRefusalWords('film-design-place has no key "hall" now; its upstream names "barn", "yard".', run, words), "Hall is no longer part of the plan");
  assert.equal(deferred.deferredRunRefusalWords("film.design.place:hall version 3 is locked. Unlock it before running this pass again.", run, words),
    "Film places · Hall version 3 is locked; unlock it before pressing again");
  assert.equal(deferred.deferredRunRefusalWords("film.design.place:hall version 2 was superseded; revise a current version instead.", run, words), "version 2 was replaced by a newer one");
  assert.equal(deferred.deferredRunRefusalWords("film-design-place does not apply to this piece's current source. Its earlier versions remain readable.", run, words),
    "Film places does not apply to this piece's current source. Its earlier versions remain readable");
  assert.equal(deferred.deferredRunRefusalWords("film-design-place cannot revise a recorded version; run it without baseArtifactId.", run, words), "the planning owner refused it");
  settleOthers();
  const { project, keySha } = await boundFilm();
  deferred.deferPlanningRun({ projectId: project.id, stage: "film-design-place", key: "hall", note: "Fix it.", fresh: true, baseArtifactId: null,
    waitingFor: "listing", keyShas: [keySha], placeNames: ["Hall"], words: "Listing what Hall's picture shows…", requestedAt: new Date().toISOString() });
  const raw = 'film-design-place has no key "hall" now; its upstream names "barn".', logged = [];
  await deferred.resumeDeferredPlanningRuns(keySha, { kind: "done" }, {
    queue: async (projectId) => { if (projectId === project.id) throw new PlanningError(raw, 409); return { body: { planningJobId: null } }; },
    accepted: () => null, log: (id, line) => { if (id === project.id) logged.push(line); } });
  assert.deepEqual(logged, ["Your earlier Film places · Hall press was not started: Hall is no longer part of the plan."]);
  assert.doesNotMatch(logged.join("\n"), /film-design-place|film\.design|"hall"/, "no stage id or raw key reaches the log");
  assert.deepEqual([keptRow(project.id).status, keptRow(project.id).reason], ["dropped", raw.replace(/[.!]$/, "")], "the ledger row keeps the refusal as it was");
});

test("a press kept again although its pictures are in hand is dropped once with why, never resumed in a loop; a resume still waits on (fix round 3, part 2 F)", async () => {
  settleOthers();
  const { project, keySha } = await boundFilm();
  const keep = (requestedAt) => deferred.deferPlanningRun({ projectId: project.id, stage: "film-design-place", key: "hall", note: "Fix it.", fresh: true, baseArtifactId: null,
    waitingFor: "listing", keyShas: [keySha], placeNames: ["Hall"], words: "Listing what Hall's picture shows…", requestedAt });
  keep(new Date().toISOString());
  const calls = [], logged = [];
  /* The owner keeps it again under its own identity: the listing's request is settled, but its record cannot be read. */
  const queue = async (projectId, _stage, _body, resume) => { if (projectId === project.id) { calls.push(resume.requestedAt); keep(resume.requestedAt); } return { body: { planningJobId: null } }; };
  const deps = { queue, accepted: () => null, jobSince: () => null, pictures: (run) => run.projectId === project.id ? { kind: "ready" } : { kind: "waiting" },
    log: (id, line) => { if (id === project.id) logged.push(line); } };
  await deferred.reconcileDeferredPlanningRuns(deps);
  assert.equal(deferred.waitingPlanningRun(project.id, "film-design-place", "hall"), null, "dropped, not kept waiting");
  assert.deepEqual(logged, ["Your earlier Film places · Hall press was not started: its picture's record could not be read, so it could not start; press it again."]);
  await deferred.reconcileDeferredPlanningRuns(deps);
  assert.deepEqual([calls.length, logged.length], [1, 1], "the next pass starts nothing and says nothing again");
  /* A resume that finds the press kept again (another picture still on its way) leaves it waiting: that is a real wait. */
  keep(new Date(Date.now() + 1000).toISOString());
  await deferred.resumeDeferredPlanningRuns(keySha, { kind: "done" }, { queue, accepted: () => null, log: () => {} });
  assert.ok(deferred.waitingPlanningRun(project.id, "film-design-place", "hall"), "a resume is not the reconciliation: it waits on");
});

/* Owner's film, 2026-12-04: places chosen by their look's pictures were written, and drawn, as other places (a dock, a cave, an iron gate). */
test("a new place is written from the picture its look drew of it: its Canvas location is made with that picture, and it may name only what the picture shows", async (t) => {
  settleOthers();
  const homes = await import("@/lib/projects/planning/film-place-home-server");
  const { filmPitchProofBlocks } = await import("@/lib/projects/planning/film-look-proofs");
  const { project } = await boundFilm({ bind: false });
  const pitch = (() => { const look = artifacts.currentAcceptedPlanningArtifact(project.id, "film.look", "").content; return look.pitches.find((row) => row.letter === look.chosen); })();
  assert.equal(await homes.filmPlaceHome(project, pitch.places[0]), undefined, "no picture, no home: written from words as before");
  const at = pitch.keyFrames.findIndex((frame) => frame.placeId === "hall"), bytes = Buffer.concat([PNG, Buffer.from(randomUUID())]);
  const concept = { ...filmPitchProofBlocks(pitch, at), id: `concept-${randomUUID()}`, role: "film-pitch", pitchLetter: pitch.letter, pitchFrameIndex: at, artRunId: null, updatedAt: "2026-12-04T00:00:00Z", art: { ref: await saveOutputFile(`film-place-home/${project.id}`, "look.png", bytes) } };
  const film = { ...project, storyboardBoard: { version: 1, id: "board", panels: [], concepts: [concept] } };
  assert.deepEqual(await homes.ensureFilmPlaceHomes(project.id, { project: async () => film }), { places: ["hall"], failed: null });
  assert.deepEqual((await homes.ensureFilmPlaceHomes(project.id, { project: async () => film })).places, [], "made once");
  const id = await homes.filmPlaceHome(film, pitch.places[0]), home = await locations.getLocation(id);
  assert.equal(home.name, pitch.places[0].name);
  assert.equal(home.filmPlace.conceptId, concept.id);
  const selection = await readFilmLocationSelection(film, id), { keySha } = inventory.filmPlaceInventoryKey(selection.image.sha256);
  assert.equal(selection.image.byteLength, bytes.byteLength, "the look's own bytes");
  assert.deepEqual((await filmPlaceStage.inputs(film, "hall"))[pure.filmPlaceInventoryRef(keySha)], null, "the place waits for its picture to be listed");
  await record(film, home, HALL);
  assert.ok((await filmPlaceStage.inputs(film, "hall"))[pure.filmPlaceInventoryRef(keySha)]);
  /* Another look chosen since: its picture is not the one this place is written from. */
  assert.equal(await homes.filmPlaceHome({ ...film, storyboardBoard: { ...film.storyboardBoard, concepts: [{ ...concept, id: "another" }] } }, pitch.places[0]), undefined);
  assert.equal(await homes.isFilmPlaceHome(project.id, id), true);
});

test("a place already accepted from its words keeps its picture until the artist asks; then its own location takes the look's, outside any other place of the film", async () => {
  const homes = await import("@/lib/projects/planning/film-place-home-server");
  const { filmPitchProofBlocks } = await import("@/lib/projects/planning/film-look-proofs");
  const { project } = await boundFilm({ bind: false });
  const look = artifacts.currentAcceptedPlanningArtifact(project.id, "film.look", "").content, pitch = look.pitches.find((row) => row.letter === look.chosen), at = pitch.keyFrames.findIndex((frame) => frame.placeId === "hall");
  const summer = await libraryPlace("Summer"), winter = await locations.createLocation({ name: "Winter", description: "An iron gate.", parentId: summer.id });
  accepted(project.id, "film.design.place", "hall", { locationId: winter.id }, {});
  const concept = { ...filmPitchProofBlocks(pitch, at), id: `concept-${randomUUID()}`, role: "film-pitch", pitchLetter: pitch.letter, pitchFrameIndex: at, artRunId: null, updatedAt: "2026-12-04T00:00:00Z",
    art: { ref: await saveOutputFile(`film-place-home/${project.id}`, "winter.png", Buffer.concat([PNG, Buffer.from(randomUUID())])) } };
  const film = { ...project, storyboardBoard: { version: 1, id: "board", panels: [], concepts: [concept] } };
  assert.deepEqual((await homes.ensureFilmPlaceHomes(project.id, { project: async () => film })).places, [], "what the artist accepted is left as it is");
  assert.deepEqual((await homes.ensureFilmPlaceHomes(project.id, { accepted: true, project: async () => film, maintain: async (_id, _why, change) => change() })).places, ["hall"]);
  const kept = await locations.getLocation(winter.id);
  assert.ok(kept.image && kept.filmPlace.placeId === "hall", "the same location, with the look's picture");
  assert.doesNotMatch(kept.description, /iron gate/);
  const other = await locations.adoptFilmPlacePicture(winter.id, { image: kept.image, description: kept.description, filmPlace: kept.filmPlace, siblings: [summer.id] });
  assert.equal(other.parentId, undefined, "winter is not inside summer");
});
