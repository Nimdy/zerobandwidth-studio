/**
 * A PLACE'S KEPT COVERAGE VIEWS REACH ITS STILLS, SPREAD ACROSS ITS SHOTS (2026-11-18, the owner: a location studio
 * with many views; every shot of a place had started from its one picture, so a film's shots of it looked alike).
 *
 * Held here, on isolated data (tests/setup.mjs), through the library's own owners and the still-direction route:
 *   - a still's location input may name a COVERAGE view by its id; one that names a slot or no view parses, validates
 *     and hashes exactly as before (tests/still-location-angles.test.mjs pins those bytes and is left unchanged);
 *   - a project freezes a place's coverage beside its wide, each view by its exact bytes, appended by id and never
 *     replaced or removed, and an edit only when it was made from the very picture the project froze as the wide;
 *   - a film shot binds the kept view its planned part of the place looks toward; the place's other shots take turns
 *     across its wide and its coverage views in shot order, so consecutive shots do not start from one picture;
 *   - the artist-visible summary says which: "Circuit Vault · Side, toward the mirrored walls".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";

const store = await import("@/lib/projects/store");
const locations = await import("@/lib/projects/location-store");
const official = await import("@/lib/projects/casting-official-server");
const planning = await import("@/lib/projects/planning/artifact-store");
const route = await import("@/app/api/projects/[projectId]/shots/[shotId]/still-direction/route");
const authority = await import("@/lib/projects/artist-still-direction-authority");
const { parseStillDirection, parseStillDirectionDraft } = await import("@/lib/projects/artist-still-direction");
const views = await import("@/lib/projects/still-location-view");
const contract = await import("@/lib/projects/project-keyframe-artist-workflow-package-contract");

const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/* ---------------------------------------------------------------------------------------------------------------- *
 * Pure: the origin, the words, the plan.
 * ---------------------------------------------------------------------------------------------------------------- */

const wideRef = { filename: "establishing.png", subfolder: "location-library/vault", type: "output" };
const WIDE = "c".repeat(64);
const oldContent = {
  version: 1, exactInstruction: "Use Image 1 for the place: keep its layout, light, and surfaces.\n\nThe console glows.",
  inputs: [{ role: "composition", origin: { kind: "location", locationId: "vault" }, ref: wideRef, sha256: WIDE, byteLength: 20 }],
  treatment: { mode: "custom", text: "" }, compositionText: "The console glows.", subjectText: "",
};
/* Pinned by tests/still-location-angles.test.mjs at 15e19d9: a wide-only direction still hashes to exactly this. */
const OLD_REVISION = "27e2d0df1374963c38bc24b53924e3c94820baf88d67197c2476cfc9ba508f24";
const ID = "0b8f4c1e-6a4d-4f43-9a51-7f0e2c3d4b5a";

test("a still's location input may name a coverage view by its id, and nothing else new", () => {
  assert.equal(authority.stillDirectionRevision(oldContent), OLD_REVISION, "a wide-only direction hashes as it always did");
  const withView = (view) => ({ ...oldContent, inputs: [{ ...oldContent.inputs[0], origin: { kind: "location", locationId: "vault", view } }] });
  const parse = (content) => parseStillDirection({ ...content, revision: authority.stillDirectionRevision(content), acceptedAt: "2026-11-18T00:00:00.000Z" });
  const coverage = withView(ID);
  assert.deepEqual(parse(coverage)?.inputs[0].origin, { kind: "location", locationId: "vault", view: ID });
  assert.ok(parse(withView("detail")), "a slot still parses");
  for (const view of ["wide", "establishing", "Closer", "run-closer", ID.toUpperCase(), `${ID}x`, "", null]) assert.equal(parse(withView(view)), null, String(view));
  assert.notEqual(authority.stillDirectionRevision(coverage), authority.stillDirectionRevision(withView("medium")), "which view is part of what was accepted");
  const draft = (composition) => ({ version: 1, composition, identities: [], subjectText: "", treatment: { mode: "custom", text: "" }, exactInstruction: "x" });
  assert.ok(parseStillDirectionDraft(draft({ source: "location", text: "x", locationId: "vault", view: ID })));
  assert.equal(parseStillDirectionDraft(draft({ source: "words", text: "x", locationId: "vault", view: ID })), null);
  assert.equal(parseStillDirectionDraft(draft({ source: "location", text: "x", locationId: "vault", view: "wide" })), null);
});

test("the summary says which kept view: its angle and what it looks toward; a slot and the wide read as before", () => {
  const frozen = { coverage: [{ id: ID, kind: "side", toward: "mirrored walls" }] };
  assert.equal(views.stillLocationSummary("Circuit Vault", ID, frozen), "Circuit Vault · Side, toward the mirrored walls");
  assert.equal(views.stillLocationSummary("Circuit Vault", ID, { views: [{ view: ID, kind: "reverse", toward: "the sealed entrance" }] }), "Circuit Vault · Reverse, toward the sealed entrance");
  assert.equal(views.stillLocationSummary("Circuit Vault", ID), "Circuit Vault · Kept view", "a view the caller cannot describe is never named as another");
  assert.equal(views.stillLocationSummary("Circuit Vault", "detail", frozen), "Circuit Vault · Closer view");
  assert.equal(views.stillLocationSummary("Circuit Vault", null), "Circuit Vault · Wide view");
  assert.equal(views.stillLocationViewLabel(ID, frozen), "Side, toward the mirrored walls");
  assert.equal(views.stillLocationViewPhrase(ID, frozen), "Side view toward the mirrored walls");
  assert.equal(views.stillLocationViewPhrase("alternate"), "Reverse view");
});

const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", C = "33333333-3333-4333-8333-333333333333";
const place = (entries) => ({ locationId: "vault", name: "Circuit Vault", views: entries });
const side = { view: A, kind: "side", toward: "mirrored walls" };
const reverse = { view: B, kind: "reverse", toward: "the sealed entrance" };
const closer = { view: C, kind: "closer", toward: "cracked console screen" };
const PLAN = [{ kind: "closer", facetId: "console", toward: "the cracked console screen" }];

test("a planned part binds the kept view looking at its thing, then the slot view, then any of its kind; never another kind", () => {
  assert.deepEqual(views.plannedStillLocationView({ angles: PLAN, facetId: "console", location: place([{ view: "detail" }, side, closer]) }),
    { locationId: "vault", name: "Circuit Vault", kind: "closer", view: C, reason: null, chosen: "planned", summary: "Circuit Vault · Closer, toward the cracked console screen" });
  assert.deepEqual(views.plannedStillLocationView({ angles: PLAN, facetId: "console", location: place([{ view: "detail" }, side]) }),
    { locationId: "vault", name: "Circuit Vault", kind: "closer", view: "detail", reason: null }, "a slot view reads exactly as before");
  const elsewhere = { view: C, kind: "closer", toward: "the dead terminal array" };
  assert.equal(views.plannedStillLocationView({ angles: PLAN, facetId: "console", location: place([side, elsewhere]) }).view, C, "a closer view of another thing is still a closer view");
  assert.deepEqual(views.plannedStillLocationView({ angles: PLAN, facetId: "console", location: place([side, reverse]) }),
    { locationId: "vault", name: "Circuit Vault", kind: "closer", view: null, reason: "not drawn yet" });
});

test("the place's shots take turns across its wide and its kept views in shot order; with none kept every shot reads as before", () => {
  const shots = ["s1", "s2", "s3", "s4", "s5", "s6"].map((shotId) => ({ shotId, facetId: shotId === "s3" ? "console" : null, angles: PLAN }));
  const spread = views.spreadStillLocationViews({ location: place([side, reverse, closer]), shots });
  assert.deepEqual(shots.map((shot) => spread.get(shot.shotId).view), [null, A, C, B, C, null],
    "the wide first, then each kept view in turn; the planned part takes its own; never the picture of the shot before");
  assert.deepEqual([spread.get("s2").chosen, spread.get("s3").chosen, spread.get("s1").chosen], ["spread", "planned", undefined]);
  assert.equal(spread.get("s4").summary, "Circuit Vault · Reverse, toward the sealed entrance");
  /* The turn would hand the shot after a planned one that very picture: it takes the next instead. */
  const turns = views.spreadStillLocationViews({ location: place([closer, side]), shots: [null, "console", null].map((facetId, at) => ({ shotId: `t${at}`, facetId, angles: PLAN })) });
  assert.deepEqual(["t0", "t1", "t2"].map((shotId) => turns.get(shotId).view), [null, C, A]);
  const legacyOnly = place([{ view: "detail" }, { view: "alternate" }]);
  const before = views.spreadStillLocationViews({ location: legacyOnly, shots });
  for (const shot of shots) {
    assert.deepEqual(before.get(shot.shotId), views.plannedStillLocationView({ angles: shot.angles, facetId: shot.facetId, location: legacyOnly }), shot.shotId);
  }
});

/* ---------------------------------------------------------------------------------------------------------------- *
 * The real flow: a library place, its kept coverage, a film's shots of it, the still-direction route.
 * ---------------------------------------------------------------------------------------------------------------- */

async function writeImage(subfolder, filename, bytes) {
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, subfolder, filename), bytes);
  return { filename, subfolder, type: "output" };
}

async function editStoredProject(projectId, edit) {
  const db = JSON.parse(await fs.readFile(DB_FILE(), "utf8"));
  edit(db.projects.find((project) => project.id === projectId));
  await fs.writeFile(DB_FILE(), JSON.stringify(db));
}

async function storedProject(projectId) {
  return JSON.parse(await fs.readFile(DB_FILE(), "utf8")).projects.find((project) => project.id === projectId);
}

/** Keep one coverage view through the library's own owners: drawn, picked, and appended with the bytes it names. */
async function keepCoverage(placeId, { kind, toward, picture, bytes }) {
  const location = await locations.getLocation(placeId);
  const runId = randomUUID();
  const view = { side: "medium", closer: "detail", reverse: "alternate" }[kind];
  const method = kind === "reverse" ? "draw" : "edit";
  const ref = await writeImage(`location-library/${placeId}/angles`, `${view}-${runId}.png`, bytes);
  const createdAt = new Date().toISOString();
  const draw = { runId, kind, toward, from: kind === "side" ? "left" : null, view, method, prompt: "Show the same place.", seed: 11,
    packageId: "flux2-klein-base-4b-edit", revisionId: "test-revision", width: 1344, height: 768,
    picture: method === "edit" ? picture : null, wordsSha256: method === "draw" ? "f".repeat(64) : null, createdAt };
  await locations.recordLocationAngleDraw(placeId, draw);
  assert.equal((await locations.recordLocationAnglePick(placeId, { runId, picked: true, sha256: sha(bytes), at: createdAt })).outcome, "picked");
  const { createdAt: _drawn, ...made } = draw;
  const provenance = { schema: "location-angle-keep-v1", ...made, artifactSha256: sha(bytes), byteLength: bytes.length, drawnAt: createdAt, keptAt: createdAt };
  const entry = { id: runId, kind, toward, from: draw.from, ref, artifactSha256: sha(bytes), byteLength: bytes.length, keptAt: createdAt, provenance };
  const result = await locations.applyLocationCoverage(placeId, { add: [entry], remove: [], expected: { image: location.image, description: location.description, worldLook: null } });
  assert.equal(result.added[runId], "added");
  return { id: runId, ref, bytes, kind, toward, from: draw.from };
}

function accept(projectId, kind, key, content) {
  const draft = planning.createPlanningDraft({ projectId, kind, key, schemaVersion: 1, passVersion: "test", inputs: {}, content, origin: "brain" });
  planning.acceptPlanningArtifact(projectId, kind, draft.id, { decidedBy: "test" });
}

const filmPlace = (locationId) => ({
  id: "vault", name: "Circuit Vault", kind: "built", timeOfDay: "night", paletteGroupId: null, surfaces: ["dry"], allowedSceneIds: ["scene-1"],
  paragraph: "A sealed concrete room. A cracked console screen glows beside mirrored walls and the sealed entrance.",
  practicalLights: ["cracked console screen"], furniture: ["mirrored walls"], locationId,
  facets: [{ id: "console", subject: "cracked console screen", paragraph: "The console's cracked screen." }],
});

/** A film of several shots of one library place, each its own board panel planned in that place. */
async function film({ facets = [null, null, null], angles = [] } = {}) {
  const location = await locations.createLocation({ name: `Circuit Vault ${randomUUID().slice(0, 6)}`, description: "Sealed concrete room, mirrored walls, cracked console screen, the sealed entrance." });
  const wideBytes = Buffer.from(`wide ${location.id}\n`);
  await locations.updateLocation(location.id, { image: await writeImage(`location-library/${location.id}`, "establishing.png", wideBytes) });
  const project = await store.createProject({ name: `Coverage ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: location.id })).outcome, "added");
  const shots = [];
  for (const [at, facetId] of facets.entries()) {
    const panel = await store.addStoryboardPanel(project.id, { beat: `Beat ${at}.`, sketchPrompt: "The room." });
    const shot = await store.addShot(project.id, { prompt: `Shot ${at}: she waits in the room.` });
    await editStoredProject(project.id, (stored) => {
      stored.storyboardBoard.panels = stored.storyboardBoard.panels.map((entry) => entry.id === panel.id
        ? { ...entry, plan: { artifactId: "film-shots", slot: at, placeId: "vault", facetId, presence: { kind: "none" }, composerVersion: "film-panel@1", timing: "frames", composedSha256: "0".repeat(64) } }
        : entry);
      stored.shots.find((entry) => entry.id === shot.id).storyboardPanelId = panel.id;
    });
    shots.push(shot);
  }
  accept(project.id, "film.design.place", "vault", filmPlace(location.id));
  accept(project.id, "film.design.angles", "", { version: 1, places: [{ placeId: "vault", angles }] });
  const picture = { sha256: sha(wideBytes), byteLength: wideBytes.length, imageRunId: null };
  const context = (shot) => ({ params: Promise.resolve({ projectId: project.id, shotId: shot.id }) });
  return { location, wideBytes, picture, project, shots, context };
}

const get = async (context) => {
  const response = await route.GET(new Request("http://sandbox/still-direction"), context);
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
};
const send = (method, context, body) => route[method](new Request("http://sandbox/still-direction", {
  method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}), context);
async function previewAndAccept(context, projection) {
  const previewed = await send("POST", context, { expected: projection.expected, draft: projection.draft });
  assert.equal(previewed.status, 200, await previewed.clone().text());
  const { preview } = await previewed.json();
  const accepted = await send("PUT", context, { expected: projection.expected, draft: projection.draft, previewSha256: preview.previewSha256 });
  assert.equal(accepted.status, 200, await accepted.clone().text());
  return { preview, accepted: (await accepted.json()).accepted };
}
const frozenOf = (kept) => ({ id: kept.id, kind: kept.kind, toward: kept.toward, from: kept.from, ref: kept.ref, artifactSha256: sha(kept.bytes), byteLength: kept.bytes.length, runId: kept.id });

test("a place's shots take turns across its wide and its kept views, each says which, and acceptance binds and freezes its exact bytes", async () => {
  const f = await film();
  const wall = await keepCoverage(f.location.id, { kind: "side", toward: "mirrored walls", picture: f.picture, bytes: Buffer.from("side toward the walls\n") });
  const door = await keepCoverage(f.location.id, { kind: "reverse", toward: "the sealed entrance", bytes: Buffer.from("reverse toward the door\n") });
  const before = await storedProject(f.project.id);

  const [first, second, third] = await Promise.all(f.shots.map((shot) => get(f.context(shot))));
  assert.deepEqual(first.plannedLocation, { locationId: f.location.id, name: f.location.name, kind: null, view: null, reason: null }, "the first shot starts from the wide");
  assert.deepEqual(first.draft.composition, { source: "location", text: f.shots[0].prompt }, "the draft every wide shot of a one-place board had");
  assert.deepEqual(second.plannedLocation, { locationId: f.location.id, name: f.location.name, kind: null, view: wall.id, reason: null, chosen: "spread",
    summary: `${f.location.name} · Side, toward the mirrored walls` });
  assert.deepEqual(second.draft.composition, { source: "location", text: f.shots[1].prompt, locationId: f.location.id, view: wall.id });
  assert.equal(second.draft.exactInstruction, `Use Image 1 for the place: keep its layout, light, and surfaces.\n\n${f.shots[1].prompt}`, "the words do not change with the view");
  assert.equal(third.plannedLocation.view, door.id);
  assert.equal(third.plannedLocation.summary, `${f.location.name} · Reverse, toward the sealed entrance`);
  assert.deepEqual(second.options.locations[0].views.map((entry) => [entry.view, entry.kind, entry.toward]), [[wall.id, "side", "mirrored walls"], [door.id, "reverse", "the sealed entrance"]]);
  assert.deepEqual(await storedProject(f.project.id), before, "the reads wrote nothing");

  const { accepted } = await previewAndAccept(f.context(f.shots[1]), second);
  assert.deepEqual(accepted.inputs[0].origin, { kind: "location", locationId: f.location.id, view: wall.id });
  assert.deepEqual(accepted.inputs[0].ref, wall.ref);
  assert.equal(accepted.inputs[0].sha256, sha(wall.bytes));
  assert.equal(accepted.inputs[0].byteLength, wall.bytes.length);
  const frozen = (await storedProject(f.project.id)).locationDescriptors[f.location.id];
  assert.deepEqual(frozen.coverage, [frozenOf(wall), frozenOf(door)], "both kept views frozen by their bytes, in the library's order");
  assert.equal(frozen.views, undefined, "no slot view is invented");
  assert.equal(frozen.artifactSha256, sha(f.wideBytes), "beside the wide it froze when it was placed");

  const again = await get(f.context(f.shots[1]));
  assert.equal(again.status, "ready");
  assert.equal(again.draft.composition.view, wall.id, "reopening keeps the accepted view");
  const project = await store.getProject(f.project.id);
  const shot = project.shots.find((entry) => entry.id === f.shots[1].id);
  const source = contract.createProjectKeyframeArtistSourceSnapshot(project, shot);
  assert.equal(JSON.stringify(contract.parseProjectKeyframeArtistSourceSnapshot(JSON.parse(JSON.stringify(source))).direction), JSON.stringify(shot.stillDirection),
    "the receipt reader reads the direction back byte for byte");
});

test("a frozen coverage view is never replaced or removed, a changed one refuses by name, and an edit of another picture is never frozen", async () => {
  const f = await film({ facets: [null, null] });
  const wall = await keepCoverage(f.location.id, { kind: "side", toward: "mirrored walls", picture: f.picture, bytes: Buffer.from("side toward the walls\n") });
  await previewAndAccept(f.context(f.shots[1]), await get(f.context(f.shots[1])));
  assert.deepEqual((await storedProject(f.project.id)).locationDescriptors[f.location.id].coverage, [frozenOf(wall)]);

  /* The library lets the wall view go, keeps a closer view of the wide, and a side view of a picture this project never froze. */
  assert.equal((await locations.recordLocationAnglePick(f.location.id, { runId: wall.id, picked: false, sha256: sha(wall.bytes), at: new Date().toISOString() })).outcome, "unpicked");
  const location = await locations.getLocation(f.location.id);
  const removed = await locations.applyLocationCoverage(f.location.id, { add: [], remove: [wall.id], expected: { image: location.image, description: location.description, worldLook: null } });
  assert.deepEqual(removed.removed, [wall.id]);
  const console = await keepCoverage(f.location.id, { kind: "closer", toward: "cracked console screen", picture: f.picture, bytes: Buffer.from("closer to the console\n") });
  await keepCoverage(f.location.id, { kind: "side", toward: "mirrored walls", picture: { sha256: "a".repeat(64), byteLength: 9, imageRunId: null }, bytes: Buffer.from("a side of another picture\n") });
  await store.freezeBoardLocationDescriptors(f.project.id);
  assert.deepEqual((await storedProject(f.project.id)).locationDescriptors[f.location.id].coverage, [frozenOf(wall), frozenOf(console)],
    "the frozen view stays, the new one of the wide is appended, the edit of another picture is another room");
  assert.equal((await get(f.context(f.shots[1]))).status, "ready", "the accepted still stays bound");

  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, wall.ref.subfolder, wall.ref.filename), Buffer.from("another picture\n"));
  const projection = await get(f.context(f.shots[1]));
  const previewed = await send("POST", f.context(f.shots[1]), { expected: projection.expected, draft: projection.draft });
  assert.equal(previewed.status, 409);
  assert.equal((await previewed.json()).error, `The Side view toward the mirrored walls of ${f.location.name} changed. Review the place again.`, "never swapped for the wide");
});

test("a shot's planned part binds the kept view that looks at its thing, and the next shot of the place starts elsewhere", async () => {
  const f = await film({ facets: ["console", null], angles: [{ kind: "closer", toward: "cracked console screen", from: null, facetId: "console", why: "Where she looks." }] });
  const near = await keepCoverage(f.location.id, { kind: "closer", toward: "cracked console screen", picture: f.picture, bytes: Buffer.from("closer to the console\n") });
  await keepCoverage(f.location.id, { kind: "side", toward: "mirrored walls", picture: f.picture, bytes: Buffer.from("side toward the walls\n") });
  const planned = await get(f.context(f.shots[0]));
  assert.deepEqual(planned.plannedLocation, { locationId: f.location.id, name: f.location.name, kind: "closer", view: near.id, reason: null, chosen: "planned",
    summary: `${f.location.name} · Closer, toward the cracked console screen` });
  const next = await get(f.context(f.shots[1]));
  assert.equal(next.plannedLocation.view, null, "the wide, not the picture the shot before starts from");
  const { accepted } = await previewAndAccept(f.context(f.shots[0]), planned);
  assert.equal(accepted.inputs[0].sha256, sha(near.bytes));
});

/*
 * A SHOT PLANNED FROM ITS SCENE'S BLOCKING (version 2, 2026-11-19) binds its set-up's kept view as its one angle: two
 * shots from one set-up start from one picture on purpose, so the spread never moves them, and a set-up with nothing
 * kept starts from the wide saying it is not drawn yet. The place's other shots spread exactly as they did without them.
 */
test("a blocked shot binds its set-up's kept view, with no spread, and the place's other shots spread without it", async () => {
  const f = await film({ facets: [null, null, null, null] });
  const close = await keepCoverage(f.location.id, { kind: "closer", toward: "mirrored walls", picture: f.picture, bytes: Buffer.from("closer to the walls\n") });
  const side = await keepCoverage(f.location.id, { kind: "side", toward: "the sealed entrance", picture: f.picture, bytes: Buffer.from("side toward the entrance\n") });
  const shotId = (n) => `film-shot-${String(n).repeat(64)}`;
  const setups = [{ id: "1A", kind: "wide", from: null, toward: "mirrored walls", facetId: null }, { id: "1B", kind: "closer", from: null, toward: "mirrored walls", facetId: null },
    { id: "1C", kind: "side", from: "right", toward: "cracked console screen", facetId: null }];
  const blocking = { version: 1, sceneId: "scene-1", scenes: [{ directorSceneId: "scene-1-scene-1", placeId: "vault", locationId: f.location.id, timeOfDay: "night", firstSlot: 0, slotCount: 4,
    zones: [{ furniture: "mirrored walls", x: 0, depth: 2 }], axis: { a: "mirrored walls", b: "person-1" }, cameraSide: "near", setups, cast: [] }] };
  const continuity = (setupId) => ({ purpose: "action", cut: "continuous", setupId, cast: [] });
  const draft = planning.createPlanningDraft({ projectId: f.project.id, kind: "film.shots", key: "scene-1", schemaVersion: 1, passVersion: "test", inputs: {}, origin: "brain",
    content: { version: 1, plan: { version: 2, blocking, shots: [{ id: shotId(1), continuity: continuity("1B") }, { id: shotId(2), continuity: continuity("1B") }, { id: shotId(3), continuity: continuity("1C") }] }, preview: {} } });
  planning.acceptPlanningArtifact(f.project.id, "film.shots", draft.id, { decidedBy: "test" });
  const metadata = (slot) => ({ version: 1, timing: "frames", sourceSha256: "1".repeat(64), clockSha256: "2".repeat(64), castPolicySha256: "3".repeat(64), scenePlanSha256: "4".repeat(64),
    shotPlanSha256: "5".repeat(64), artifactId: draft.id, sceneId: "scene-1", shotId: shotId(slot + 1), slot, fps: 25, startFrame: slot * 50, durationFrames: 50, dialogue: [], coverageLineIds: [] });
  await editStoredProject(f.project.id, (stored) => {
    for (const [slot, shot] of f.shots.slice(0, 3).entries()) {
      const panelId = stored.shots.find((entry) => entry.id === shot.id).storyboardPanelId;
      stored.storyboardBoard.panels = stored.storyboardBoard.panels.map((entry) => entry.id === panelId ? { ...entry, film: metadata(slot) } : entry);
    }
  });
  const [first, second, third, fourth] = await Promise.all(f.shots.map((shot) => get(f.context(shot))));
  assert.equal(first.plannedLocation.view, close.id, "set-up 1B is the closer view on the walls, kept");
  assert.equal(first.plannedLocation.kind, "closer");
  assert.equal(second.plannedLocation.view, close.id, "the next shot from the same set-up starts from the same picture: no spread");
  assert.deepEqual([third.plannedLocation.kind, third.plannedLocation.view, third.plannedLocation.reason], ["side", null, "not drawn yet"],
    "a set-up whose view is not kept starts from the wide, saying so, and never borrows another target's picture");
  assert.notEqual(third.plannedLocation.view, side.id);
  assert.equal(fourth.plannedLocation.view, null, "the place's one unblocked shot takes the first turn, the wide, as if the blocked shots were not there");
  /* The same project without the blocking: every shot is in the spread, as before. */
  await editStoredProject(f.project.id, (stored) => { for (const panel of stored.storyboardBoard.panels) delete panel.film; });
  const spread = await Promise.all(f.shots.map((shot) => get(f.context(shot))));
  assert.deepEqual(spread.map((row) => row.plannedLocation.view), [null, close.id, side.id, null]);
});
