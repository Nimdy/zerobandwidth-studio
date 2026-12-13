/**
 * THE PLACE DESIGN STARTS FROM THE LIBRARY PLACE THE CHOSEN PITCH BOUND
 * (film-design-place@3, 2026-11-16). When the accepted Film pitch staged a
 * place in one of the artist's library locations (`locationId`), the place
 * pass's draft comes back linked to that record through the same selection
 * owner an artist's "select location" uses -- a draft the artist still accepts,
 * never accepted by the pass. Hermetic, against a stubbed planner.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_PLANNER_URL = "http://film-place-library.test";
const prompts = [], replies = [];
const { fixture, store, artifacts, accepted } = await import("./film-projection-writer-fixture.mjs");
const locations = await import("@/lib/projects/location-store");
const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
const { filmPlaceStage, filmStyleStage } = await import("@/lib/projects/planning/stages/film-design");
const { filmLookStageDefinition } = await import("@/lib/projects/planning/stages/film-look");
const { readFilmLocationSelection, verifyFilmLocationSelection } = await import("@/lib/projects/planning/film-design-server");
const { currentFilmStageContext } = await import("@/lib/projects/planning/film-stage-kit");
const { runPlannerStage } = await import("@/lib/projects/planning/stage-kit");
const routes = await import("@/lib/projects/planning/planning-route-server");
const { planningBaseInput } = await import("@/lib/projects/planning/staleness");
const inventory = await import("@/lib/projects/planning/film-place-inventory-server");
const { FILM_PLACE_INVENTORY_PROMPT, parseFilmPlaceInventoryAnswer } = await import("@/lib/projects/planning/film-place-inventory");
const PNG =Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64");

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

/** The fixture hall as a planner answers it now: three marks to stand at, each in the paragraph (FILM_PLACE_MARKS_MIN). */
const marked = (place) => ({ ...place, setting: "interior", paragraph: "A concrete hall with a steel door, a long bench and a far stairway under a ceiling lamp.", furniture: ["steel door", "long bench", "far stairway"] });
/**
 * WHAT THE LIBRARY PICTURE SHOWS, LISTED (film-design-place@7): a place linked to a library picture waits for its listing
 * and chooses its furniture from it, so the picture these tests bind is listed as showing the hall's three marks.
 */
const HALL_LISTING = '```json\n[{"label": "steel door", "bbox_2d": [700, 300, 760, 800]}, {"label": "long bench", "bbox_2d": [100, 500, 300, 700]}, {"label": "far stairway", "bbox_2d": [800, 200, 950, 600]}]\n```';
async function listThePicture(project, locationId) {
  const selection = await readFilmLocationSelection(project, locationId), { key, keySha } = inventory.filmPlaceInventoryKey(selection.image.sha256);
  const ts = new Date().toISOString(), read = parseFilmPlaceInventoryAnswer(HALL_LISTING);
  const request = { schema: "film-place-inventory-request@1", keySha, key, projectId: project.id, placeId: "hall", placeName: "Hall", locationId,
    picture: { ref: selection.image.ref, sha256: selection.image.sha256, byteLength: selection.image.byteLength }, status: "queued", attempts: 0, retryAfter: null, failure: null, error: null, inventorySha256: null, requestedAt: ts, updatedAt: ts };
  return inventory.recordFilmPlaceInventory(request, { schema: "film-place-inventory@1", key, prompt: FILM_PLACE_INVENTORY_PROMPT, request: { temperature: 0, maxTokens: 1200 },
    picture: { sha256: selection.image.sha256, byteLength: selection.image.byteLength, width: 1, height: 1 }, sent: { format: "jpeg", quality: 90, sha256: "0".repeat(64), byteLength: 1, width: 1, height: 1 },
    model: { listed: "Qwen3-VL-8B-Instruct-Q4_K_M.gguf", answered: null }, answer: HALL_LISTING, finish: "stop", read: read.value, durationMs: 1, readAt: ts }, ts);
}

/** The fixture Film with its chosen pitch's "hall" bound (or not) to a library location, and a style accepted against that pitch. */
async function boundFilm({ bind = true } = {}) {
  const f = await fixture();
  const location = await locations.createLocation({ name: `Deep Core Chamber ${randomUUID()}`, description: "A round chamber of humming server pillars." });
  await locations.updateLocation(location.id, { image: await saveOutputFile(`film-place-link/${location.id}`, "source.png", PNG) });
  await store.updateProject(f.project.id, { filmLibrary: { locationIds: [location.id], characterIds: [] } });
  let project = await store.getProject(f.project.id);
  const look = structuredClone(f.rows.find((row) => row.kind === "film.look").content);
  if (bind) look.pitches[0].places[0].locationId = location.id;
  accepted(project.id, "film.look", "", look, await filmLookStageDefinition.inputs(project, ""));
  accepted(project.id, "film.design.style", "", f.material.style, await filmStyleStage.inputs(project, ""));
  project = await store.getProject(f.project.id);
  await listThePicture(project, location.id);
  const context = { ...await currentFilmStageContext(project, "hall", "film-design-place", filmPlaceStage.inputs), jobId: randomUUID(), ensurePlanner: async () => {} };
  return { f, project, location: await locations.getLocation(location.id), context };
}

test("a place the chosen pitch bound to a library location comes back as a draft linked to it, with the selection owner's exact provenance", async (t) => {
  planner(t);
  assert.equal(filmPlaceStage.passVersion, "film-design-place@8");
  const { f, project, location, context } = await boundFilm();
  replies.push({ ...marked(f.material.places[0]), locationId: "written-by-the-planner" });
  const result = await runPlannerStage(filmPlaceStage, context);
  const selection = await readFilmLocationSelection(project, location.id);
  assert.equal(result.content.locationId, location.id, "code links the pitch's library place; the planner's own id is dropped");
  assert.deepEqual(result.metrics.locationSelection, selection, "the same provenance an artist's select-location records");
  assert.ok(result.findings.some((row) => row.code === "LIBRARY-PLACE-LINK" && row.severity === "report"));
  const prompt = prompts.at(-1), line = prompt.split("\n").find((entry) => entry.startsWith("LIBRARY_PLACE_JSON: "));
  assert.deepEqual(JSON.parse(line.slice("LIBRARY_PLACE_JSON: ".length)), { locationId: location.id, name: location.name, description: location.description, world: null, worldLook: null });
  assert.match(prompt, /which the chosen pitch staged here/);
  assert.doesNotMatch(prompt, /Its picture is set at/, "a picture whose description names no time is given none");

  const before = artifacts.currentAcceptedPlanningArtifact(project.id, "film.design.place", "hall");
  const draft = artifacts.createPlanningDraft({ projectId: project.id, kind: "film.design.place", key: "hall", schemaVersion: 1, passVersion: filmPlaceStage.passVersion,
    origin: "brain", inputs: context.inputs, content: result.content, findings: result.findings, metrics: result.metrics });
  assert.equal(draft.status, "draft");
  assert.equal(artifacts.currentAcceptedPlanningArtifact(project.id, "film.design.place", "hall").id, before.id, "the pass accepts nothing");
  await verifyFilmLocationSelection(project, location.id, draft.metrics.locationSelection);
  const decided = await routes.acceptPlanningStageArtifact(project.id, "film-design-place", { artifactId: draft.id });
  assert.equal(decided.body.artifact.status, "accepted"); assert.equal(decided.body.artifact.content.locationId, location.id);
  assert.equal(decided.body.projection.status, "done", JSON.stringify(decided.body.projection));
});

test("an unbound place stays an ordinary unlinked design, and a planner-written location id is never kept", async (t) => {
  planner(t);
  const { f, context } = await boundFilm({ bind: false });
  replies.push({ ...marked(f.material.places[0]), locationId: "written-by-the-planner" });
  const result = await runPlannerStage(filmPlaceStage, context);
  assert.equal(Object.hasOwn(result.content, "locationId"), false);
  assert.equal(Object.hasOwn(result.metrics, "locationSelection"), false);
  assert.equal(result.findings.some((row) => row.code === "LIBRARY-PLACE-LINK"), false);
  assert.equal(prompts.at(-1).includes("LIBRARY_PLACE_JSON"), false, "an unbound place is asked exactly what it was");
});

test("a place answered with one mark is repaired in the same pass, so the blocking has somewhere to walk", async (t) => {
  planner(t);
  const { f, context } = await boundFilm({ bind: false });
  replies.push({ ...f.material.places[0] }, marked(f.material.places[0]));
  const asked = prompts.length;
  const result = await runPlannerStage(filmPlaceStage, context);
  assert.deepEqual(result.content.furniture, ["steel door", "long bench", "far stairway"]);
  assert.equal(prompts.length - asked, 2, "the one-mark answer was refused and answered again");
  assert.match(JSON.stringify(prompts.at(-1)), /at least 3 different fixed things/);
});

test("a place answered without its setting is repaired in the same pass; the stated setting is kept for its views", async (t) => {
  planner(t);
  const { f, context } = await boundFilm({ bind: false });
  const { setting: _none, ...unstated } = marked(f.material.places[0]);
  replies.push(unstated, { ...marked(f.material.places[0]), setting: "exterior" });
  const asked = prompts.length;
  const result = await runPlannerStage(filmPlaceStage, context);
  assert.equal(result.content.setting, "exterior");
  assert.equal(prompts.length - asked, 2, "the answer with no setting was refused and answered again");
  assert.match(JSON.stringify(prompts.at(-1)), /states no setting/);
  assert.match(JSON.stringify(prompts[asked]), /setting is \\"exterior\\" when the place is under open sky/, "the place prompt asks for it");
});

/**
 * A FIX OR A CHANGE KEEPS THE PICTURE THE ARTIST CHOSE (film-design-place@6, Four Seasons take 7, 2026-11-22). The
 * jetty's every Fix and Change came back bound to nothing, so the card asked for the location again after each round,
 * and a Change put the story's "late afternoon" back over a dusk picture that nothing checked until the next Fix.
 */
async function chosenAndRevised({ bind = false, description = "A wooden jetty over a still lake at dusk.", stale = false } = {}) {
  const film = await boundFilm({ bind });
  const chosen = await locations.createLocation({ name: `Lake Jetty ${randomUUID()}`, description });
  await locations.updateLocation(chosen.id, { image: await saveOutputFile(`film-place-link/${chosen.id}`, "source.png", PNG) });
  const selection = await readFilmLocationSelection(film.project, chosen.id);
  const recorded = stale ? { ...selection, sourceSha256: "0".repeat(64) } : selection;
  const base = artifacts.createPlanningDraft({ projectId: film.project.id, kind: "film.design.place", key: "hall", schemaVersion: 1, passVersion: filmPlaceStage.passVersion,
    origin: "artist-edit", inputs: film.context.inputs, content: { ...marked(film.f.material.places[0]), timeOfDay: "dusk", locationId: chosen.id }, findings: [], metrics: { locationSelection: recorded } });
  const input = planningBaseInput(base);
  /* Admitted as the runner admits a revision: its inputs follow the picture it keeps (that picture's listing, @7). */
  const context = { ...film.context, inputs: { ...await filmPlaceStage.inputs(film.project, "hall", base), [input.ref]: input.sha }, base: { ...input, artifact: base } };
  return { ...film, chosen: await locations.getLocation(chosen.id), selection, context };
}

test("a Fix of a place the artist bound to a library picture keeps that picture, and says so", async (t) => {
  planner(t);
  const { f, chosen, selection, context } = await chosenAndRevised();
  replies.push({ ...marked(f.material.places[0]), timeOfDay: "dusk", locationId: "written-by-the-planner" });
  const result = await runPlannerStage(filmPlaceStage, context);
  assert.equal(result.content.locationId, chosen.id, "the revision is still bound to the picture the artist chose");
  assert.deepEqual(result.metrics.locationSelection, selection, "with the provenance the artist's selection recorded");
  const link = result.findings.find((row) => row.code === "LIBRARY-PLACE-LINK");
  assert.match(link?.message ?? "", /^Still linked to your library place Lake Jetty/);
  const line = prompts.at(-1).split("\n").find((entry) => entry.startsWith("LIBRARY_PLACE_JSON: "));
  assert.equal(JSON.parse(line.slice("LIBRARY_PLACE_JSON: ".length)).locationId, chosen.id, "the revision reads the picture's own words");
  assert.match(prompts.at(-1), /which the artist chose for it/);
  assert.match(prompts.at(-1), /Its picture is set at dusk, and every still of this place keeps that light: timeOfDay names dusk, whatever time the chosen pitch gives this place\./,
    "the picture's time is said outright, because a revision is told the source wins and the pitch gave another time");
});

test("a Change that writes a time the kept picture does not show is retaken in the same pass", async (t) => {
  planner(t);
  const { f, chosen, context } = await chosenAndRevised();
  replies.push({ ...marked(f.material.places[0]), timeOfDay: "late afternoon" }, { ...marked(f.material.places[0]), timeOfDay: "dusk" });
  const asked = prompts.length;
  const result = await runPlannerStage(filmPlaceStage, context);
  assert.equal(prompts.length - asked, 2, "the answer that put late afternoon over a dusk picture was refused and answered again");
  assert.match(prompts.at(-1), /its description says \\?"dusk\\?"/, "the retake carries the finding");
  assert.equal(result.content.timeOfDay, "dusk");
  assert.equal(result.content.locationId, chosen.id);
  assert.equal(result.findings.some((row) => row.code === "PLACE-PICTURE-TIME"), false);
});

test("a picture that changed since the artist chose it is not kept, and the pitch's own is never put in its place", async (t) => {
  planner(t);
  const { f, location, context } = await chosenAndRevised({ bind: true, stale: true });
  replies.push({ ...marked(f.material.places[0]), timeOfDay: "dusk" });
  const result = await runPlannerStage(filmPlaceStage, context);
  assert.equal(Object.hasOwn(result.content, "locationId"), false, "the artist chooses again");
  assert.notEqual(result.content.locationId, location.id);
  assert.equal(Object.hasOwn(result.metrics, "locationSelection"), false);
  assert.equal(result.findings.some((row) => row.code === "LIBRARY-PLACE-LINK"), false);
});
