/**
 * A PLACE'S KEPT ANGLES REACH THE STILL (2026-11-17, the owner: every library location had one picture, and every shot
 * of a film set in a place started its still from it, so the shots of a place looked alike).
 *
 * Held here, on isolated data (tests/setup.mjs):
 *   - a project freezes a place's KEPT angles beside its wide, each by its own bytes, and never replaces one;
 *   - a still's location input may name a view; one that names none reads, validates and hashes exactly as before;
 *   - a named view is held to its own bytes, refuses in plain words when changed or missing, and never falls back to
 *     the wide;
 *   - a film shot's draft binds the view the Director's locations plan gives its part of the place when the project
 *     holds it kept, and otherwise the wide, saying so when an angle is planned but not drawn yet.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { mkShot } from "./helpers.mjs";

const store = await import("@/lib/projects/store");
const locations = await import("@/lib/projects/location-store");
const official = await import("@/lib/projects/casting-official-server");
const planning = await import("@/lib/projects/planning/artifact-store");
const route = await import("@/app/api/projects/[projectId]/shots/[shotId]/still-direction/route");
const authority = await import("@/lib/projects/artist-still-direction-authority");
const { parseStillDirection, parseStillDirectionDraft } = await import("@/lib/projects/artist-still-direction");
const { plannedStillLocationView, stillLocationSummary } = await import("@/lib/projects/still-location-view");
const contract = await import("@/lib/projects/project-keyframe-artist-workflow-package-contract");
const directions = await import("@/lib/projects/artist-still-direction-server");
const { composeUnattendedStillInstruction } = await import("@/lib/projects/artist-still-direction");

const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/* ---------------------------------------------------------------------------------------------------------------- *
 * Old records: a direction and its receipt from before angles existed.
 * ---------------------------------------------------------------------------------------------------------------- */

const wideRef = { filename: "establishing.png", subfolder: "location-library/vault", type: "output" };
const closerRef = { filename: "detail-run-closer.png", subfolder: "location-library/vault/angles", type: "output" };
const WIDE = "c".repeat(64), CLOSER = "d".repeat(64);
const descriptor = (views) => ({ name: "Circuit Vault", description: "Sealed concrete room.", image: wideRef, artifactSha256: WIDE, byteLength: 20, ...(views ? { views } : {}) });
const board = { panels: [], casting: [{ kind: "place", officialId: "vault", name: "Circuit Vault" }] };
const oldProject = { id: "project", locationDescriptors: { vault: descriptor() }, storyboardBoard: board, shots: [] };
const viewsProject = { ...oldProject, locationDescriptors: { vault: descriptor({ detail: { ref: closerRef, artifactSha256: CLOSER, byteLength: 30, runId: "run-closer" } }) } };
const oldContent = {
  version: 1, exactInstruction: "Use Image 1 for the place: keep its layout, light, and surfaces.\n\nThe console glows.",
  inputs: [{ role: "composition", origin: { kind: "location", locationId: "vault" }, ref: wideRef, sha256: WIDE, byteLength: 20 }],
  treatment: { mode: "custom", text: "" }, compositionText: "The console glows.", subjectText: "",
};
/* Computed by the code at 15e19d9, before any of this existed: an old direction must keep hashing to exactly these. */
const OLD_REVISION = "27e2d0df1374963c38bc24b53924e3c94820baf88d67197c2476cfc9ba508f24";
const OLD_RECEIPT_SOURCE_SHA = "554739cfaaaac69661fce934257996b6fef93ee4cb1a2c04b03453b19c66d3ce";
const OLD_EXPECTED = "723221cfceacb706ab61984319d60b05a5fa24e0155c82cfcfbc2bfda138b62b";
const OLD = { ...oldContent, revision: OLD_REVISION, acceptedAt: "2026-11-01T00:00:00.000Z" };
const oldShot = { ...mkShot({ id: "shot", prompt: oldContent.exactInstruction, width: 1344, height: 768 }), castMemberIds: [], stillDirection: OLD };

test("an old direction and its receipt read and validate byte-identically, beside a place that now holds kept angles", () => {
  assert.equal(authority.stillDirectionRevision(oldContent), OLD_REVISION, "the revision of a direction stored before views");
  for (const project of [oldProject, viewsProject]) {
    const parsed = parseStillDirection(structuredClone(OLD));
    assert.equal(JSON.stringify(parsed), JSON.stringify(OLD), "it parses to exactly its stored bytes");
    assert.equal(authority.stillDirectionInputConflict(project, oldShot, OLD), null, "and binds the wide it always bound");
    assert.deepEqual(authority.initialStillDirectionDraft(project, oldShot).composition, { source: "location", text: "The console glows.", locationId: "vault" },
      "reopening it names no view");
    const source = contract.createProjectKeyframeArtistSourceSnapshot(project, oldShot);
    assert.equal(contract.projectKeyframeArtistSourceSha256(source), OLD_RECEIPT_SOURCE_SHA, "its Run source hashes as it did before views");
    const reread = contract.parseProjectKeyframeArtistSourceSnapshot(JSON.parse(JSON.stringify(source)));
    assert.equal(JSON.stringify(reread.direction), JSON.stringify(OLD), "the receipt reader reads the stored direction back byte for byte");
  }
  /* A descriptor frozen before views reads exactly as before: no views key on its option, and the same source proof. */
  const [option] = authority.stillLocationOptions(oldProject);
  assert.deepEqual(Object.keys(option), ["locationId", "name", "ref", "sha256", "byteLength"]);
  const fresh = { ...oldShot, stillDirection: undefined };
  assert.equal(authority.stillDirectionExpected(oldProject, fresh), OLD_EXPECTED, "an unviewed project's source proof is the one it always had");
});

test("a view is a kept angle's slot, named with its place, and nothing else", () => {
  const withOrigin = (origin) => ({ ...oldContent, inputs: [{ ...oldContent.inputs[0], origin }] });
  const parse = (content) => parseStillDirection({ ...content, revision: authority.stillDirectionRevision(content), acceptedAt: OLD.acceptedAt });
  const closer = withOrigin({ kind: "location", locationId: "vault", view: "detail" });
  assert.deepEqual(parse(closer), { ...closer, revision: authority.stillDirectionRevision(closer), acceptedAt: OLD.acceptedAt });
  for (const view of ["establishing", "wide", "Closer", null, ""]) assert.equal(parse(withOrigin({ kind: "location", locationId: "vault", view })), null, String(view));
  assert.equal(parse(withOrigin({ kind: "location", locationId: "vault", view: "detail", extra: 1 })), null);
  assert.notEqual(authority.stillDirectionRevision(closer), OLD_REVISION, "a view is part of what was accepted");

  const draft = (composition) => ({ version: 1, composition, identities: [], subjectText: "", treatment: { mode: "custom", text: "" }, exactInstruction: "x" });
  assert.ok(parseStillDirectionDraft(draft({ source: "location", text: "x", locationId: "vault", view: "medium" })));
  assert.equal(parseStillDirectionDraft(draft({ source: "location", text: "x", view: "medium" })), null, "a view names its place");
  assert.equal(parseStillDirectionDraft(draft({ source: "words", text: "x", locationId: "vault", view: "medium" })), null, "only a location composition has a view");
  assert.equal(parseStillDirectionDraft(draft({ source: "location", text: "x", locationId: "vault", view: "establishing" })), null);
});

test("a named view binds its own frozen bytes, refuses when they change or are gone, and never becomes the wide", () => {
  const draft = { ...authority.initialStillDirectionDraft(viewsProject, { ...oldShot, stillDirection: undefined }), composition: { source: "location", text: "x", locationId: "vault", view: "detail" } };
  const [input] = authority.unresolvedStillDirectionInputs(viewsProject, oldShot, draft);
  assert.deepEqual(input, { role: "composition", origin: { kind: "location", locationId: "vault", view: "detail" }, ref: closerRef });

  const content = { ...oldContent, inputs: [{ ...input, sha256: CLOSER, byteLength: 30 }] };
  const accepted = { ...content, revision: authority.stillDirectionRevision(content), acceptedAt: OLD.acceptedAt };
  const shot = { ...oldShot, stillDirection: accepted };
  assert.equal(authority.stillDirectionInputConflict(viewsProject, shot, accepted), null);
  assert.equal(authority.initialStillDirectionDraft(viewsProject, shot).composition.view, "detail", "reopening keeps the accepted view");

  const changed = { ...viewsProject, locationDescriptors: { vault: descriptor({ detail: { ref: closerRef, artifactSha256: "e".repeat(64), byteLength: 30, runId: "run-closer" } }) } };
  assert.equal(authority.stillDirectionInputConflict(changed, shot, accepted), "The Closer view of Circuit Vault changed. Review the place again.");
  assert.equal(authority.stillDirectionInputConflict(oldProject, shot, accepted),
    "This still uses the Closer view of Circuit Vault, which this project no longer holds. Choose the place's view again.",
    "the wide standing unchanged does not stand in for the view");
  assert.throws(() => contract.createProjectKeyframeArtistSourceSnapshot(changed, shot), /Closer view of Circuit Vault changed/, "admission refuses it too");

  assert.throws(() => authority.unresolvedStillDirectionInputs(oldProject, oldShot, draft),
    /Circuit Vault has no Closer view kept for this project/, "a draft naming a view the project lacks is refused, not drawn from the wide");
});

test("the planned view: a shot's own part of the place, the first kept in the plan's order, else the wide and why", () => {
  const location = { locationId: "vault", name: "Circuit Vault", views: [{ view: "detail" }] };
  const angles = [{ kind: "side", facetId: "console" }, { kind: "closer", facetId: "console" }, { kind: "reverse", facetId: null }];
  assert.deepEqual(plannedStillLocationView({ angles, facetId: "console", location }),
    { locationId: "vault", name: "Circuit Vault", kind: "closer", view: "detail", reason: null }, "the side is not kept, so the kept closer of the same part");
  assert.deepEqual(plannedStillLocationView({ angles, facetId: "console", location: { ...location, views: [] } }),
    { locationId: "vault", name: "Circuit Vault", kind: "side", view: null, reason: "not drawn yet" });
  assert.deepEqual(plannedStillLocationView({ angles, facetId: "array", location }),
    { locationId: "vault", name: "Circuit Vault", kind: null, view: null, reason: null }, "an unmapped part is the wide");
  assert.deepEqual(plannedStillLocationView({ angles, facetId: null, location: { ...location, views: [{ view: "alternate" }] } }).view, null,
    "the main view stays on the wide, even beside an angle of no part in particular");
  assert.equal(stillLocationSummary("Circuit Vault", "detail"), "Circuit Vault · Closer view");
  assert.equal(stillLocationSummary("Circuit Vault", null), "Circuit Vault · Wide view");
});

/* ---------------------------------------------------------------------------------------------------------------- *
 * The real flow: a library place, its kept angles, a film shot of one of its parts, the route.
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

/** Keep one angle through the library's own owners: the draw is recorded, then kept with the bytes it names. */
async function keepAngle(placeId, { view, kind, method = view === "alternate" ? "draw" : "edit", picture, bytes }) {
  const location = await locations.getLocation(placeId);
  const runId = `run-${view}-${randomUUID().slice(0, 8)}`;
  const ref = await writeImage(`location-library/${placeId}/angles`, `${view}-${runId}.png`, bytes);
  const createdAt = new Date().toISOString();
  const draw = { runId, kind, toward: "cracked console screen", from: kind === "side" ? "left" : null, view, method, prompt: "Show the same place.", seed: 11,
    packageId: "flux2-klein-base-4b-edit", revisionId: "test-revision", width: 1344, height: 768,
    picture: method === "edit" ? picture : null, wordsSha256: method === "draw" ? "f".repeat(64) : null, createdAt };
  await locations.recordLocationAngleDraw(placeId, draw);
  const { createdAt: _drawn, ...made } = draw;
  const provenance = { schema: "location-angle-keep-v1", ...made, artifactSha256: sha(bytes), byteLength: bytes.length, drawnAt: createdAt, keptAt: createdAt };
  const kept = await locations.keepLocationAngleView(placeId, { view, ref, provenance, expected: { image: location.image, description: location.description, worldLook: null } });
  assert.equal(kept.outcome, "kept");
  return { ref, bytes, runId };
}

function accept(projectId, kind, key, content) {
  const draft = planning.createPlanningDraft({ projectId, kind, key, schemaVersion: 1, passVersion: "test", inputs: {}, content, origin: "brain" });
  planning.acceptPlanningArtifact(projectId, kind, draft.id, { decidedBy: "test" });
}

const filmPlace = (locationId) => ({
  id: "vault", name: "Circuit Vault", kind: "built", timeOfDay: "night", paletteGroupId: null, surfaces: ["dry"], allowedSceneIds: ["scene-1"],
  paragraph: "A sealed concrete room. A cracked console screen glows beside a dead terminal array.",
  practicalLights: ["cracked console screen"], furniture: ["dead terminal array"], locationId,
  facets: [{ id: "console", subject: "cracked console screen", paragraph: "The console's cracked screen." }, { id: "array", subject: "dead terminal array", paragraph: "The dead terminals." }],
});

/**
 * A film shot of one part of a library place. The place is on the board first (frozen with its wide), and its angles
 * are kept after, as in the References step: the read shows them, and acceptance freezes them.
 */
async function filmShot({ facetId = "console", angles = [{ kind: "closer", toward: "cracked console screen", from: null, facetId: "console", why: "Where she looks." }], keep = ["detail"] } = {}) {
  const place = await locations.createLocation({ name: `Circuit Vault ${randomUUID().slice(0, 6)}`, description: "Sealed concrete room, cracked console screen." });
  const wideBytes = Buffer.from(`wide ${place.id}\n`);
  await locations.updateLocation(place.id, { image: await writeImage(`location-library/${place.id}`, "establishing.png", wideBytes) });
  const project = await store.createProject({ name: `Still angles ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  assert.equal((await official.placeLibraryRecordOnStoryboardCasting({ projectId: project.id, locationId: place.id })).outcome, "added");
  const panel = await store.addStoryboardPanel(project.id, { beat: "The console.", sketchPrompt: "The console glows." });
  const shot = await store.addShot(project.id, { prompt: "The console glows in the dark." });
  await editStoredProject(project.id, (stored) => {
    stored.storyboardBoard.panels = stored.storyboardBoard.panels.map((entry) => entry.id === panel.id
      ? { ...entry, plan: { artifactId: "film-shots", slot: 0, placeId: "vault", facetId, presence: { kind: "none" }, composerVersion: "film-panel@1", timing: "frames", composedSha256: "0".repeat(64) } }
      : entry);
    stored.shots.find((entry) => entry.id === shot.id).storyboardPanelId = panel.id;
  });
  accept(project.id, "film.design.place", "vault", filmPlace(place.id));
  accept(project.id, "film.design.angles", "", { version: 1, places: [{ placeId: "vault", angles }] });
  const picture = { sha256: sha(wideBytes), byteLength: wideBytes.length, imageRunId: null };
  const kept = {};
  for (const view of keep) {
    const kind = { medium: "side", detail: "closer", alternate: "reverse" }[view];
    kept[view] = await keepAngle(place.id, { view, kind, picture, bytes: Buffer.from(`${view} angle of ${place.id}\n`) });
  }
  const context = { params: Promise.resolve({ projectId: project.id, shotId: shot.id }) };
  return { place, wideBytes, project, shot, kept, context };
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

test("a film shot whose part of the place maps to a kept angle binds that view's exact bytes and sha, and its words do not change", async () => {
  const f = await filmShot();
  const closer = f.kept.detail;
  const before = await storedProject(f.project.id);
  assert.equal(before.locationDescriptors[f.place.id].views, undefined, "kept after the place was placed: not frozen yet");

  const projection = await get(f.context);
  assert.deepEqual(projection.plannedLocation, { locationId: f.place.id, name: f.place.name, kind: "closer", view: "detail", reason: null });
  assert.deepEqual(projection.draft.composition, { source: "location", text: f.shot.prompt, locationId: f.place.id, view: "detail" });
  assert.equal(projection.draft.exactInstruction, `Use Image 1 for the place: keep its layout, light, and surfaces.\n\n${f.shot.prompt}`,
    "the instruction is the place line and the shot's words, as for the wide");
  assert.deepEqual(await storedProject(f.project.id), before, "the read wrote nothing");

  const { accepted } = await previewAndAccept(f.context, projection);
  assert.deepEqual(accepted.inputs[0].origin, { kind: "location", locationId: f.place.id, view: "detail" });
  assert.deepEqual(accepted.inputs[0].ref, closer.ref);
  assert.equal(accepted.inputs[0].sha256, sha(closer.bytes));
  assert.equal(accepted.inputs[0].byteLength, closer.bytes.length);
  const frozen = (await storedProject(f.project.id)).locationDescriptors[f.place.id];
  assert.deepEqual(frozen.views, { detail: { ref: closer.ref, artifactSha256: sha(closer.bytes), byteLength: closer.bytes.length, runId: closer.runId } },
    "acceptance froze the kept view, by its bytes and its Run");
  assert.equal(frozen.artifactSha256, sha(f.wideBytes), "beside the wide it froze before");
  assert.equal((await get(f.context)).status, "ready");
});

test("the unattended composer binds the planned view too, through the same preview and accept", async () => {
  /*
   * Driven through the still-direction server's own preview and accept, as the bulk drafter did until its retirement
   * on 2026-11-23: the shot's observed source and planned view, the starting draft, the unattended composition.
   */
  const f = await filmShot();
  const source = await directions.observedStillDirectionSource(f.project.id, f.shot.id);
  const draft = authority.initialStillDirectionDraft(source.project, source.shot, source.plannedLocation);
  const composed = { ...draft, exactInstruction: composeUnattendedStillInstruction(draft) };
  const { preview } = await directions.previewStillDirection(f.project.id, f.shot.id, { expected: source.expected, draft: composed });
  await directions.acceptStillDirection(f.project.id, f.shot.id, { expected: source.expected, draft: composed, previewSha256: preview.previewSha256 });
  const stored = (await storedProject(f.project.id)).shots.find((entry) => entry.id === f.shot.id).stillDirection;
  assert.deepEqual(stored.inputs[0].origin, { kind: "location", locationId: f.place.id, view: "detail" });
  assert.equal(stored.inputs[0].sha256, sha(f.kept.detail.bytes));
});

test("a changed view refuses in plain words, and is not swapped for the wide", async () => {
  const f = await filmShot();
  await previewAndAccept(f.context, await get(f.context));
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, f.kept.detail.ref.subfolder, f.kept.detail.ref.filename), Buffer.from("another picture\n"));
  const projection = await get(f.context);
  assert.equal(projection.status, "ready", "the frozen record itself is unchanged");
  const previewed = await send("POST", f.context, { expected: projection.expected, draft: projection.draft });
  assert.equal(previewed.status, 409);
  assert.match((await previewed.json()).error, new RegExp(`The Closer view of ${f.place.name} changed\\. Review the place again\\.`));
});

test("a part of the place the plan gives no angle binds the wide, as before", async () => {
  const f = await filmShot({ facetId: "array" });
  const projection = await get(f.context);
  assert.deepEqual(projection.plannedLocation, { locationId: f.place.id, name: f.place.name, kind: null, view: null, reason: null });
  assert.deepEqual(projection.draft.composition, { source: "location", text: f.shot.prompt }, "the draft every shot of a one-place board had");
  const { accepted } = await previewAndAccept(f.context, projection);
  assert.deepEqual(accepted.inputs[0].origin, { kind: "location", locationId: f.place.id });
  assert.equal(accepted.inputs[0].sha256, sha(f.wideBytes));
});

test("a planned angle that is not kept yet binds the wide and says it is not drawn yet", async () => {
  const f = await filmShot({ keep: [] });
  const projection = await get(f.context);
  assert.deepEqual(projection.plannedLocation, { locationId: f.place.id, name: f.place.name, kind: "closer", view: null, reason: "not drawn yet" });
  assert.deepEqual(projection.draft.composition, { source: "location", text: f.shot.prompt });
  const { accepted } = await previewAndAccept(f.context, projection);
  assert.equal(accepted.inputs[0].sha256, sha(f.wideBytes));
});

test("a kept angle whose file no longer holds its kept bytes is not offered or frozen, and the still keeps to the wide", async () => {
  const f = await filmShot();
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, f.kept.detail.ref.subfolder, f.kept.detail.ref.filename), Buffer.from("replaced on disk\n"));
  const projection = await get(f.context);
  assert.equal(projection.options.locations[0].views, undefined);
  assert.equal(projection.plannedLocation.view, null);
  assert.deepEqual(projection.draft.composition, { source: "location", text: f.shot.prompt });
  await store.freezeBoardLocationDescriptors(f.project.id);
  assert.equal((await storedProject(f.project.id)).locationDescriptors[f.place.id].views, undefined);
});

test("a frozen view is never replaced, and an edit of another picture of the place is never frozen", async () => {
  const f = await filmShot({ keep: ["detail"] });
  await previewAndAccept(f.context, await get(f.context));
  const frozen = structuredClone((await storedProject(f.project.id)).locationDescriptors[f.place.id]);

  /* The library keeps a new closer view, and a side view drawn from a picture this project never froze. */
  await keepAngle(f.place.id, { view: "detail", kind: "closer", picture: { sha256: sha(f.wideBytes), byteLength: f.wideBytes.length, imageRunId: null }, bytes: Buffer.from("a later closer view\n") });
  await keepAngle(f.place.id, { view: "medium", kind: "side", picture: { sha256: "a".repeat(64), byteLength: 9, imageRunId: null }, bytes: Buffer.from("a side of another picture\n") });
  const reverse = await keepAngle(f.place.id, { view: "alternate", kind: "reverse", bytes: Buffer.from("another part of the place\n") });

  await store.freezeBoardLocationDescriptors(f.project.id);
  const after = (await storedProject(f.project.id)).locationDescriptors[f.place.id];
  assert.deepEqual(after.views.detail, frozen.views.detail, "the frozen closer view stays the one the still bound");
  assert.equal(after.views.medium, undefined, "an edit of another picture is another room");
  assert.deepEqual(after.views.alternate, { ref: reverse.ref, artifactSha256: sha(reverse.bytes), byteLength: reverse.bytes.length, runId: reverse.runId },
    "a reverse is drawn from words and is frozen by its bytes");
  const { views: _views, ...rest } = after;
  const { views: _old, ...restBefore } = frozen;
  assert.deepEqual(rest, restBefore, "the name, words and wide are untouched");
  assert.equal((await get(f.context)).status, "ready", "the accepted still stays bound");
});
