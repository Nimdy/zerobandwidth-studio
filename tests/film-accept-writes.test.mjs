/**
 * WHAT ACCEPTING ALSO WRITES, SAID BEFORE THE PRESS (wave 2 PT4, 2026-11-24; disclose, do not remove). The evaluation's
 * hidden-change table: accepting the style created the board, each place froze its library picture with 2 to 4 views
 * kept for it in earlier films, the cast went to References, and every reply said only "accepted".
 *
 *   1. `filmAcceptWrites` names each write its stage's projection makes, from the version and the project as they stand.
 *   2. The views it counts are the ones the write freezes: one rule (`locationViewsToFreeze`), read by the preview and by
 *      the store's freeze, on a sandbox library place with kept views (the write is the place projection's own owner).
 *   3. Every Film stage that projects is disclosed: a projection registered with no disclosure fails the guard.
 *   4. The card's review and the Director's panel show it, mounted.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { mkProject } from "./helpers.mjs";
import { filmStyleFixture, filmPlaceFixture, filmPresenceFixture } from "./film-design-fixture.mjs";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const store = await import("@/lib/projects/store");
const locations = await import("@/lib/projects/location-store");
const official = await import("@/lib/projects/casting-official-server");
const { filmAcceptWrites } = await import("@/lib/director/project-conversation-server");
const { locationViewsToFreeze } = await import("@/lib/projects/location-view-freeze");
const registry = await import("@/lib/projects/planning/registry");
const { filmNextStep } = await import("@/lib/director/film-next-step");

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
async function writeImage(subfolder, filename, bytes) {
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, subfolder, filename), bytes);
  return { filename, subfolder, type: "output" };
}
const storedProject = async (projectId) => JSON.parse(await fs.readFile(DB_FILE(), "utf8")).projects.find((project) => project.id === projectId);

/** One coverage view kept through the library's own owners (as tests/still-location-coverage.test.mjs keeps them). */
async function keepCoverage(placeId, { kind, toward, picture, bytes }) {
  const location = await locations.getLocation(placeId);
  const runId = randomUUID(), view = { side: "medium", closer: "detail", reverse: "alternate" }[kind], method = kind === "reverse" ? "draw" : "edit";
  const ref = await writeImage(`location-library/${placeId}/angles`, `${view}-${runId}.png`, bytes);
  const createdAt = new Date().toISOString();
  const draw = { runId, kind, toward, from: kind === "side" ? "left" : null, view, method, prompt: "Show the same place.", seed: 11, packageId: "flux2-klein-base-4b-edit", revisionId: "test-revision",
    width: 1344, height: 768, picture: method === "edit" ? picture : null, wordsSha256: method === "draw" ? "f".repeat(64) : null, createdAt };
  await locations.recordLocationAngleDraw(placeId, draw);
  assert.equal((await locations.recordLocationAnglePick(placeId, { runId, picked: true, sha256: sha(bytes), at: createdAt })).outcome, "picked");
  const { createdAt: _drawn, ...made } = draw;
  const provenance = { schema: "location-angle-keep-v1", ...made, artifactSha256: sha(bytes), byteLength: bytes.length, drawnAt: createdAt, keptAt: createdAt };
  const entry = { id: runId, kind, toward, from: draw.from, ref, artifactSha256: sha(bytes), byteLength: bytes.length, keptAt: createdAt, provenance };
  const result = await locations.applyLocationCoverage(placeId, { add: [entry], remove: [], expected: { image: location.image, description: location.description, worldLook: null } });
  assert.equal(result.added[runId], "added");
  return runId;
}
/** A library place with a picture, two views kept of that picture (an earlier film's) and an edit of another picture. */
async function libraryPlace() {
  const location = await locations.createLocation({ name: `Lake Jetty ${randomUUID().slice(0, 6)}`, description: "The library's own words for the jetty." });
  const wide = Buffer.from(`wide ${location.id}\n`);
  await locations.updateLocation(location.id, { image: await writeImage(`location-library/${location.id}`, "establishing.png", wide) });
  const picture = { sha256: sha(wide), byteLength: wide.length, imageRunId: null };
  await keepCoverage(location.id, { kind: "side", toward: "the dock", picture, bytes: Buffer.from(`side ${location.id}\n`) });
  await keepCoverage(location.id, { kind: "reverse", toward: "the path", bytes: Buffer.from(`reverse ${location.id}\n`) });
  await keepCoverage(location.id, { kind: "closer", toward: "the lamps", picture: { sha256: "a".repeat(64), byteLength: 9, imageRunId: null }, bytes: Buffer.from(`another ${location.id}\n`) });
  return { location: await locations.getLocation(location.id), picture };
}

test("each stage that projects says what accepting also writes; the board's creation only when there is none", () => {
  const style = filmAcceptWrites("film-design-style", filmStyleFixture(), { storyboardBoard: null });
  assert.deepEqual(style, ["Accepting writes this style onto the film's board: its rules, and sketches in graphite, made with quick sketch, drawn detail.",
    "The film has no board yet; accepting creates it."]);
  assert.deepEqual(filmAcceptWrites("film-design-style", filmStyleFixture(), { storyboardBoard: { panels: [] } }), [style[0]], "a board exists: nothing is created");
  const place = { ...filmPlaceFixture(), locationId: "loc-jetty" };
  const selected = { id: "loc-jetty", name: "Lake Jetty", image: { filename: "jetty.png", subfolder: "location-library", type: "output" }, imageSha256: "a".repeat(64), keptViews: { slots: [], coverageIds: ["v1", "v2"] } };
  assert.deepEqual(filmAcceptWrites("film-design-place", place, { storyboardBoard: null }, { selected }), [
    "This saves Lake Jetty and its picture to your film, and the 2 views kept for it in earlier films; this film's stills can start from them.",
    "Its card shows the description from Canvas, not these words."]);
  assert.match(filmAcceptWrites("film-design-place", place, { storyboardBoard: null }, { selected: { ...selected, keptViews: { slots: [], coverageIds: [] } } })[0],
    /^This saves Lake Jetty and its picture to your film\.$/, "no views clause when none would be frozen");
  assert.deepEqual(filmAcceptWrites("film-design-place", filmPlaceFixture(), { storyboardBoard: null }), [], "a place bound to no library location writes nothing beside itself");
  /* "Its picture's exact bytes" only when the selected location has a picture that resolves (fix round part 2, finding 9). */
  assert.equal(filmAcceptWrites("film-design-place", place, { storyboardBoard: null }, { selected: { ...selected, image: null, imageSha256: null, keptViews: undefined } })[0],
    "Accepting keeps Lake Jetty in this film's References. Lake Jetty has no picture yet, so no picture or view is kept with it.");
  assert.match(filmAcceptWrites("film-design-place", place, { storyboardBoard: null }, { selected: null })[0], /could not be read now, so what is kept with it is said once it is\.$/);
  for (const line of [...filmAcceptWrites("film-design-place", place, { storyboardBoard: null }, { selected: { ...selected, image: null, imageSha256: null } }),
    ...filmAcceptWrites("film-design-place", place, { storyboardBoard: null }, { selected: null })]) assert.doesNotMatch(line, /exact bytes/);
  assert.deepEqual(filmAcceptWrites("film-design-presence", { people: [{ characterId: "a" }, { characterId: "b" }] }, { storyboardBoard: { panels: [] } }),
    ["Accepting adds its 2 people to this film's References as its cast."]);
  assert.deepEqual(filmAcceptWrites("film-shots", { plan: { shots: [{}, {}, {}] } }, { storyboardBoard: { panels: [] } }, { sceneNumber: 2 }),
    ["Accepting writes these 3 shots onto the board as scene 2's panels."]);
  const board = { panels: [{ sceneNumber: 1 }, { sceneNumber: 2 }, { sceneNumber: 3 }] };
  assert.deepEqual(filmAcceptWrites("film-scenes", { status: "ready", scenes: [{}, {}] }, { storyboardBoard: board }), ["Accepting removes the board's panels for scenes the new timing no longer has (1)."]);
  assert.deepEqual(filmAcceptWrites("film-scenes", { status: "ready", scenes: [{}, {}, {}] }, { storyboardBoard: board }), []);
});

test("the views a place preview counts are exactly the views its write freezes: kept of this picture, never an edit of another", async () => {
  const { location, picture } = await libraryPlace();
  const preview = locationViewsToFreeze(location, { artifactSha256: picture.sha256 });
  assert.equal(preview.slots.length + preview.coverageIds.length, 2, "the side of this picture and the reverse, not the closer of another picture");
  const project = await store.createProject({ name: `Accept writes ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  /* The place projection's own owner: the References card and the frozen picture with its kept views. */
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: location.id })).outcome, "added");
  const frozen = (await storedProject(project.id)).locationDescriptors[location.id];
  assert.equal(Object.keys(frozen.views ?? {}).length + (frozen.coverage ?? []).length, 2, "the write froze what the preview said");
  assert.deepEqual((frozen.coverage ?? []).map((entry) => entry.id), [...preview.coverageIds]);
  /* Frozen already: the preview of the same place against its descriptor counts nothing more. */
  const again = locationViewsToFreeze(location, frozen);
  assert.equal(again.slots.length + again.coverageIds.length, 0);
});

test("a coverage id listed twice, the first after its file changed, is still frozen from the second, as the write did before the preview owner (fix round part 2, finding 6)", async () => {
  const { location, picture } = await libraryPlace();
  const file = path.join(path.dirname(DB_FILE()), "locations.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  const row = db.locations.find((entry) => entry.id === location.id), side = row.coverage.find((entry) => entry.kind === "side");
  /* The same record, its file replaced since it was kept: its bytes no longer match, so the write must look past it. */
  const changed = await writeImage(`location-library/${location.id}/angles`, `changed-${randomUUID()}.png`, Buffer.from(`changed since it was kept ${location.id}\n`));
  row.coverage = [{ ...side, ref: changed }, ...row.coverage];
  await fs.writeFile(file, JSON.stringify(db, null, 2));
  const listed = await locations.getLocation(location.id);
  assert.deepEqual(listed.coverage.filter((entry) => entry.id === side.id).length, 2, "the library lists the id twice");
  assert.equal(locationViewsToFreeze(listed, { artifactSha256: picture.sha256 }).coverageIds.filter((id) => id === side.id).length, 1, "the preview counts it once");
  const project = await store.createProject({ name: `Duplicate coverage ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: location.id })).outcome, "added");
  const frozen = (await storedProject(project.id)).locationDescriptors[location.id];
  assert.deepEqual((frozen.coverage ?? []).filter((entry) => entry.id === side.id).map((entry) => entry.artifactSha256), [side.artifactSha256], "frozen once, from the entry whose bytes match");
});

test("the accept sentence, the accept reply and a refused write say no id: sketch settings by their menu labels, raw records kept to the log (fix round part 2, findings 4 and 7)", async () => {
  const { directorProjectionWords } = await import("@/lib/director/project-conversation-server");
  const { planningProjectionRefusal } = await import("@/lib/projects/planning/planning-route-server");
  const { storyboardSketchSettingsWords } = await import("@/lib/projects/storyboard-board-types");
  const ids = ["graphite-spot-colour", "flux2-klein-base", "pl-7q2x", "3f2a9e1c-5b7d-4f1e-9a0c-1d2e3f4a5b6c", "no-record", "film.design.place"];
  const style = { ...filmStyleFixture(), sketch: { medium: "graphite-spot-colour", engine: "flux2-klein-base", fidelity: "loose", figures: "people" } };
  const writes = filmAcceptWrites("film-design-style", style, { storyboardBoard: null });
  /* The projection's own sentence is built from the same words (film-style-projection-server.ts). */
  const reply = directorProjectionWords({ status: "done", writes: [`Wrote this style onto the board: its rules, and sketches ${storyboardSketchSettingsWords(style.sketch)}.`] }, "film-design-style");
  const refused = directorProjectionWords({ status: "failed", ...planningProjectionRefusal(new Error("The chosen location could not be placed for film.design.place:pl-7q2x: no-record.")) }, "film-design-place");
  const uuid = directorProjectionWords({ status: "failed", ...planningProjectionRefusal(new Error("Presence casts 3f2a9e1c-5b7d-4f1e-9a0c-1d2e3f4a5b6c, which is no longer in the library.")) }, "film-design-presence");
  for (const text of [...writes, reply, refused, uuid]) for (const id of ids) assert.ok(!text.includes(id), `"${id}" in: ${text}`);
  assert.match(writes[0], /sketches in graphite \+ spot colour, made with FLUX\.2 klein base, loose detail\./);
  assert.match(refused, /It was not written onto the board: The board write could not be completed\. To try the write once more, press “Write onto the board again” on Film places under Director planning\.$/);
  /* A projection's own refusal in plain words reaches the reply as it is. */
  assert.equal(planningProjectionRefusal(new Error("The board is sketching. Write this accepted Film style again when the active sketches finish.")).refusal,
    "The board is sketching. Write this accepted Film style again when the active sketches finish.");
});

/* The Film stages that project onto the board, each with a version whose acceptance writes something beside it. */
const DISCLOSED = {
  "film-design-style": () => filmAcceptWrites("film-design-style", filmStyleFixture(), { storyboardBoard: null }),
  "film-design-presence": () => filmAcceptWrites("film-design-presence", { people: [{ characterId: "a" }] }, { storyboardBoard: null }),
  "film-design-place": () => filmAcceptWrites("film-design-place", { ...filmPlaceFixture(), locationId: "l" }, { storyboardBoard: null }),
  "film-shots": () => filmAcceptWrites("film-shots", { plan: { shots: [{}] } }, { storyboardBoard: null }),
  "film-scenes": () => filmAcceptWrites("film-scenes", { status: "ready", scenes: [] }, { storyboardBoard: { panels: [{ sceneNumber: 1 }] } }),
};
const undisclosed = () => registry.registeredPlanningPasses().filter((pass) => pass.stage.startsWith("film-") && typeof pass.project === "function")
  .flatMap((pass) => !DISCLOSED[pass.stage] ? [`${pass.stage}: projects with no disclosure`] : DISCLOSED[pass.stage]().length ? [] : [`${pass.stage}: its fixture discloses nothing`]);

test("every Film stage that projects onto the board is disclosed; a projection registered without a disclosure fails the guard", async () => {
  const [{ registerFilmNotesStage }, { registerFilmLookStage }, { registerFilmDesignStages }, { registerFilmPlanStages }] = await Promise.all([
    import("@/lib/projects/planning/stages/film-notes"), import("@/lib/projects/planning/stages/film-look"), import("@/lib/projects/planning/stages/film-design"), import("@/lib/projects/planning/stages/film-plan")]);
  const offs = [registerFilmNotesStage(), registerFilmLookStage(), registerFilmDesignStages(), registerFilmPlanStages()];
  try {
    const projecting = registry.registeredPlanningPasses().filter((pass) => pass.stage.startsWith("film-") && typeof pass.project === "function").map((pass) => pass.stage).sort();
    assert.ok(projecting.length >= 4, projecting.join(", "));
    assert.deepEqual(undisclosed(), []);
    /* The mutation, in place: a new projecting stage with no disclosure case fails the guard. */
    const off = registry.registerPlanningPass("film-unsaid", { kind: "film.unsaid", passVersion: "film-unsaid@1", inputs: async () => ({}), run: async () => ({ content: {} }), project: async () => {} });
    try { assert.deepEqual(undisclosed(), ["film-unsaid: projects with no disclosure"]); } finally { off(); }
  } finally { for (const off of offs) off(); }
});

test("the card's review lists what accepting also writes, and the Director's panel shows the same sentences", async (context) => {
  const writes = filmAcceptWrites("film-design-presence", filmPresenceFixture(), { storyboardBoard: null });
  const k = (fields) => ({ key: "", status: "accepted", acceptedId: "x", acceptedVersion: 1, draftIds: [], locked: false, stale: false, staleReasons: [], orphaned: false, jobs: [], ...fields });
  const stages = [{ stage: "film-notes", applicable: true, kind: "film-notes", keyed: false, keysError: null, keys: [k({})] }, { stage: "film-look", applicable: true, kind: "film-look", keyed: false, keysError: null, keys: [k({})] },
    { stage: "film-design-style", applicable: true, kind: "film-design-style", keyed: false, keysError: null, keys: [k({})] }, { stage: "film-design-presence", applicable: true, kind: "film-design-presence", keyed: false, keysError: null, keys: [k({ status: "draft", acceptedId: null, draftIds: ["style-2"] })] }];
  const question = { binding: { messageId: "q", projectId: "film-p", stage: "film-design-presence", key: "", artifactId: "style-2", artifactVersion: 2, contentSha: "a".repeat(64), inputsSha: "b".repeat(64) },
    options: [{ value: "accept", label: "Accept", detail: "", blockers: [] }], blocked: false, status: "draft", allowedCommands: ["accept-planning", "request-correction"], acceptWrites: writes,
    title: "Film cast · version 2 · your review", reviewSummary: [], nextStep: "Next: the places." };
  const step = filmNextStep({ stages, question, tab: "references" });
  assert.deepEqual(step.acceptWrites, writes, "the card's review carries the question's sentences");
  const runtime = await componentRuntime();
  context.after(() => runtime.dispose());
  const { AcceptingAlso } = await runtime.load("@/components/director/revision-diff");
  const list = runtime.render(() => ({ type: AcceptingAlso, props: { writes: step.acceptWrites } }), {});
  assert.equal(flat(list), `Accepting also ${writes.join(" ")}`);
  assert.equal(runtime.render(() => ({ type: AcceptingAlso, props: { writes: [] } }), {}), null, "nothing to say, nothing shown");
  /* The panel, mounted with the same question. */
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const project = { ...mkProject([]), id: "film-p", name: "Accept writes", kind: "visual", targetDurationSeconds: 180 };
  const snapshot = { messages: [], question, summary: "", state: { planningStages: stages, proofs: [], proofAuthorizations: [], preference: null, error: null, story: null, assets: null,
    artifacts: [{ id: "style-2", kind: "film.design.presence", key: "", status: "draft", stale: false, version: 2, content: filmPresenceFixture(), findings: [] }] } };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const where = new URL(String(url), "http://sandbox").pathname;
    assert.equal(init.method ?? "GET", "GET", "the panel writes nothing here");
    if (where === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    if (where === "/api/projects/film-p/director/proposals") return Response.json({ proposals: [] });
    if (where === "/api/projects/film-p") return Response.json({ project });
    assert.fail(`unexpected GET ${where}`);
  });
  const panel = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/asset-review",
    "@/components/director/film-cast-gallery", "@/components/director/character-reference-review"] });
  context.after(() => panel.dispose());
  const { DirectorChat } = await panel.load("@/components/director-chat");
  const draw = () => panel.render(() => ({ type: DirectorChat, props: { project, selectedShot: null, onClearSelection() {}, onProjectUpdated() {}, showHeader: false, filmCard: null } }), {});
  let tree = draw();
  for (let i = 0; i < 10; i++) { draw(); await panel.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); tree = draw(); }
  const said = renderedNodes(tree, (node) => node.props?.["data-film-accept-writes"] === "")[0];
  assert.ok(said, flat(tree).slice(0, 400));
  assert.equal(flat(said), `Accepting also ${writes.join(" ")}`);
});
