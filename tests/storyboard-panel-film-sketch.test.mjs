/**
 * A FILM PANEL'S SKETCH, END TO END ON THE SERVER (`film-sketch@N`, issue #255). Held here:
 *   - the one decider (`resolveFilmPanelSketch`): a Film panel whose place the project keeps a picture of is drawn over
 *     that picture on the DGX Spark, with the people its plan puts in frame where the blocking stands them; elsewhere, or
 *     with no picture, or with words a person replaced, it is drawn from its words; any other panel is not its business;
 *   - admission over the place's picture: the picture frozen as Image 1 by its hash, the klein edit graph, the plan in
 *     words and the board's drawing medium, never the style's film treatment or the place's paragraph, at the project's
 *     canvas and the panel's seed; refused on a machine without the graph, and refused when the words carry a name;
 *   - admission from the words: the board's engine, the drawing medium in the slot the film treatment used to fill;
 *   - the claim: the store composes the same sha from the facts the snapshot carries, the worker's adapter replays them,
 *     and the staleness read derives the sha the panel was claimed under; a non-Film panel is drawn as before;
 *   - a new sketch records `film-sketch@2`, and an `film-sketch@1` sketch reads as it was recorded: its words, its sha
 *     (pinned from the tree before @2), its payload, its claim and its adoption, byte for byte; it reads stale once the
 *     panel would be drawn under @2;
 *   - the describe GET: what a new draw records (@2, through the real route), and the drawn sketch read back from its
 *     own sha, whose planned-size line follows the version, size and facing it was drawn with, never the plan or
 *     composer now: a close from behind drawn framing first under @2 carries none, the same close drawn under @1 does.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { register } from "node:module";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

/* The render route imports "next/server", which this runner resolves only by its file name. */
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const C = await import("@/lib/projects/storyboard-panel-workflow-package-contract");
const T = await import("@/lib/projects/storyboard-board-types");
const S = await import("@/lib/projects/film-board-sketch");
const R = await import("@/lib/projects/film-board-sketch-server");
const SERVER = await import("@/lib/projects/storyboard-panel-workflow-package-server");
const store = await import("@/lib/projects/store");
const ADAPTERS = await import("@/lib/projects/workflow-package-resource-adapter");
const KLEIN = await import("@/lib/comfy/flux2-klein-4b-edit");

const sha = (text) => createHash("sha256").update(text).digest("hex");
const PLACE_SHA = "c".repeat(64);
const SHOT_ID = `film-shot-${"6".repeat(64)}`;
const AT = "2026-11-22T00:00:00.000Z";
/* A Film style's treatment is film prose, which in the medium slot drew photographs (take 7, 5 of 5). */
const TREATMENT = "The visual treatment follows a steady, observational rhythm, allowing seasonal changes and environmental textures to unfold naturally.";
const CONTRACT = { version: 3, world: "The world unfolds through slow seasonal cycles.", staging: "", light: "Light arrives as a soft, diffused wash.", filmLook: "The grade preserves natural tonal separation.", tags: "naturalistic documentary photography", styleTags: TREATMENT };
const PARAGRAPH = "A low profile of weathered stone blocks rises from a meadow, a heavy wooden door at the rear wall behind a wooden gate, a wooden bench near the far corner.";
const WORDS = `She stands at the heavy wooden door, looking toward the wooden gate as dawn light catches the damp earth. ${PARAGRAPH}`;
const PLACE_REF = { filename: "farm.png", subfolder: "location-library/loc-1", type: "output" };

const META = { version: 1, timing: "frames", sourceSha256: "1".repeat(64), clockSha256: "2".repeat(64), castPolicySha256: "3".repeat(64), scenePlanSha256: "4".repeat(64),
  shotPlanSha256: "5".repeat(64), artifactId: "shots-a", sceneId: "scene-1", shotId: SHOT_ID, slot: 0, fps: 25, startFrame: 0, durationFrames: 150, dialogue: [], coverageLineIds: [] };
const PLAN = { artifactId: "shots-a", slot: 0, placeId: "farmhouse", facetId: null, presence: { kind: "cast", characterId: "char-1", wardrobe: "full" }, composerVersion: "film-panel@11",
  timing: "frames", composedSha256: sha(WORDS), head: null, placement: "centre", gazeTarget: null, props: [], referent: "The woman", frame: { kind: "size", size: "wide" }, lane: "i2v" };
const PANEL = { id: "panel-f", order: 0, sceneNumber: 1, beat: "Dawn at the door", sketchPrompt: WORDS, seed: 1043639570, camera: "static", holdSeconds: 6, shotSize: "wide",
  subjectPlacement: "centred", subjectArrows: [], plan: PLAN, film: META, art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: AT, updatedAt: AT };
const PLACE_CARD = { id: "card-place", kind: "place", name: "Farmhouse", role: "", description: "", picture: "", status: "kept", proofConceptId: null, officialId: "loc-1", createdAt: AT, updatedAt: AT };
const CAST_CARD = { id: "card-cast", kind: "character", name: "Bandwidth", role: "", description: "", picture: "", status: "kept", proofConceptId: null, officialId: "char-1", createdAt: AT, updatedAt: AT };
const board = (over = {}) => ({ version: 1, id: "board-f", title: "Four Seasons", panels: [PANEL], styleContract: CONTRACT, sketchEngine: "flux2-klein-base",
  sketchMedium: "graphite-spot-colour", sketchFidelity: "drawn", sketchFigures: "people", casting: [PLACE_CARD, CAST_CARD], createdAt: AT, updatedAt: AT, ...over });
const PROJECT = { id: "proj-film-sketch", name: "Film sketch", kind: "visual", castPolicy: "single", width: 1920, height: 1088, fps: 25, shots: [], song: null,
  castDescriptors: { "char-1": { name: "Bandwidth" } },
  locationDescriptors: { "loc-1": { name: "Farmhouse", image: PLACE_REF, artifactSha256: PLACE_SHA, byteLength: 1234 } } };

const PLACE = { id: "farmhouse", name: "Farmhouse", kind: "built", paragraph: PARAGRAPH, practicalLights: [], furniture: ["heavy wooden door", "wooden gate", "wooden bench"],
  timeOfDay: "dawn", paletteGroupId: null, surfaces: ["dry"], facets: [], locationId: "loc-1", allowedSceneIds: ["scene-1"] };
const PRESENCE = { embodiment: "human", people: [{ characterId: "char-1", pronoun: "she", form: "a woman", wardrobe: null }], nonPerson: [] };
const shots = (start = { zone: "heavy wooden door", facing: "wooden gate", holding: null, eyeline: "wooden gate" }, zones = ["heavy wooden door", "wooden gate", "wooden bench"]) => ({
  plan: { version: 2, blocking: { version: 2, sceneId: "scene-1", scenes: [{ directorSceneId: "scene-1-scene-1", placeId: "farmhouse", locationId: "loc-1", timeOfDay: "dawn", firstSlot: 0, slotCount: 1,
    zones: zones.map((furniture, x) => ({ furniture, x: x - 1, depth: 1 })), axis: { a: "heavy wooden door", b: "wooden gate" }, cameraSide: "near",
    setups: [{ id: "1A", kind: "wide", from: null, toward: "wooden gate", facetId: null }], cast: [], reading: { sha256: "7".repeat(64), pictureSha256: PLACE_SHA, marks: [] }, unseen: [] }] },
  shots: [{ id: SHOT_ID, slot: 0, continuity: { purpose: "establish", cut: "scene-start", setupId: "1A", cast: [{ characterId: "char-1", inFrame: true, start, end: start }] } }] },
});
const readers = (over = {}) => R.filmPanelSketchReaders({
  artifact: (id) => (id === "shots-a" ? { projectId: PROJECT.id, kind: "film.shots", content: over.shots ?? shots() } : null),
  accepted: (_project, kind, key) => (kind === "film.design.place" && key === "farmhouse" ? { content: over.place ?? PLACE } : kind === "film.design.presence" ? { content: over.presence ?? PRESENCE } : null),
  hardwareProfileId: () => over.profile ?? "dgx-spark",
});
/* What a sketch drawn now records (@2), and what one drawn under @1 recorded. */
const PLACE_FACTS = { composer: "film-sketch@2", place: { locationId: "loc-1", sha256: PLACE_SHA, byteLength: 1234, extension: "png" },
  people: [{ form: "a woman", pronoun: "she", stand: "heavy wooden door", toward: "wooden gate" }] };
const WORDS_FACTS = { composer: "film-sketch@2", place: null, people: [] };
const PLACE_FACTS_1 = { ...PLACE_FACTS, composer: "film-sketch@1" };
const WORDS_FACTS_1 = { ...WORDS_FACTS, composer: "film-sketch@1" };
/* What the model is given over the place's picture, for this panel: the measured arm's shape with the plan's own facts. */
const placeWords = (plan) => ["Use Image 1 for the place: keep its layout, light, and surfaces.", plan, T.storyboardSketchMediumClause("graphite-spot-colour")].join("\n\n");
/* @2: the stand is named, so no frame position. */
const EXPECTED_PLACE_WORDS = placeWords("A woman stands at the heavy wooden door, facing the viewer and looking toward the wooden gate. She is small in the frame, with the space around her filling most of the picture.");
/* @1, as it bound them. */
const EXPECTED_PLACE_WORDS_1 = placeWords("A woman stands at the heavy wooden door, facing the viewer and looking toward the wooden gate. She is small in the frame, centred, with the space around her filling most of the picture.");
/*
 * The @1 snapshots' sha256, recorded on the tree before @2 (main 43f1a55, `storyboardPanelFilmSourceSha256` of
 * `storyboardPanelFilmSourceSnapshotNow` for this file's fixture, run on the DGX Spark 2026-11-22). Every @1 art token,
 * claim and receipt carries one of these; @2 must reproduce them byte for byte.
 */
const PINNED_1 = {
  placeWide: "cd2c3165e55f8e1442818c46a1df12cd01c263b2aa1d9385128ade040f1862da",
  placeCloseRight: "52e2c9b08b9c320fba264f64799077d2340550937c060d6419702b57a2a6e473",
  words: "798e5c337bd969e62272eb683f5d3450cfa8ed80259bee518ff39bdba6642b39",
};
const CLOSE_RIGHT = { ...PANEL, shotSize: "close", subjectPlacement: "right" };

/* ---------------------------------------------------------------- the one decider */

test("a Film panel whose place the project keeps a picture of is drawn over it, with the plan's people where the blocking stands them", async () => {
  const resolved = await R.resolveFilmPanelSketch(PROJECT, board(), PANEL, readers());
  assert.deepEqual(resolved, { facts: PLACE_FACTS, placeRef: PLACE_REF });
  /* What she faces is furniture or nothing: an eyeline on another person is never written as an id. */
  const eyes = await R.resolveFilmPanelSketch(PROJECT, board(), PANEL, readers({ shots: shots({ zone: "wooden bench", facing: null, holding: null, eyeline: "char-2" }) }));
  assert.deepEqual(eyes.facts.people, [{ form: "a woman", pronoun: "she", stand: "wooden bench", toward: null }]);
  /* Furniture the blocking does not lay out (the picture does not show it) is never stood at. */
  const unseen = await R.resolveFilmPanelSketch(PROJECT, board(), PANEL, readers({ shots: shots({ zone: "stone well", facing: "wooden gate", holding: null, eyeline: null }) }));
  assert.deepEqual(unseen.facts.people, [{ form: "a woman", pronoun: "she", stand: null, toward: "wooden gate" }]);
});

test("elsewhere a Film panel is drawn from its words; the reference engine and every other panel keep their own path", async () => {
  const words = { facts: WORDS_FACTS, placeRef: null };
  assert.deepEqual(await R.resolveFilmPanelSketch(PROJECT, board(), PANEL, readers({ profile: "rtx5090" })), words, "the klein edit graph runs on the DGX Spark only");
  assert.deepEqual(await R.resolveFilmPanelSketch({ ...PROJECT, locationDescriptors: {} }, board(), PANEL, readers()), words, "no picture the project keeps");
  assert.deepEqual(await R.resolveFilmPanelSketch(PROJECT, board(), { ...PANEL, sketchPrompt: `${WORDS} Edited.` }, readers()), words, "words a person replaced: the plan no longer says what the panel shows");
  assert.deepEqual(await R.resolveFilmPanelSketch(PROJECT, board(), PANEL, readers({ presence: { ...PRESENCE, people: [] } })), words, "a person the presence cannot name");
  assert.equal(await R.resolveFilmPanelSketch(PROJECT, board({ sketchEngine: "reference" }), PANEL, readers({ profile: "rtx5090" })), null);
  const { film: _film, ...handPanel } = PANEL;
  assert.equal(await R.resolveFilmPanelSketch(PROJECT, board(), handPanel, readers()), null, "a hand panel is not a Film panel");
});

/* ---------------------------------------------------------------- the snapshot and payload */

test("over the place's picture: the klein edit graph, Image 1 the picture by its hash, the plan and the drawing medium, never the treatment or the paragraph", () => {
  const source = C.storyboardPanelFilmSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board(), panel: PANEL, film: PLACE_FACTS });
  assert.equal(source.form, "place");
  assert.equal(source.composedPrompt, EXPECTED_PLACE_WORDS);
  assert.doesNotMatch(source.composedPrompt, /observational rhythm|Rendered entirely as The visual|weathered stone blocks|Bandwidth|bndwdth/);
  assert.deepEqual([source.width, source.height, source.seed], [1920, 1088, 1043639570], "the still's raster and the shot's seed, as measured");
  assert.equal(source.packageRevision, KLEIN.FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_REVISION);
  const RUN = "0f1e2d3c-4b5a-4678-9abc-def012345678";
  const payload = C.createStoryboardPanelFilmSketchPayload({ runId: RUN, source });
  const bound = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  assert.equal(bound.get("referenceImage"), `zerobandwidth-runs/${RUN}/source-image-0-${PLACE_SHA}.png`);
  assert.equal(payload.package.artifactId, "flux2-klein-base-4b-edit");
  assert.equal(payload.recipe.id, C.STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID);
  assert.equal(payload.resource.type, C.STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE, "the same resource: the same claim, adoption and staleness");
  assert.equal(C.assertStoryboardPanelSketchPayload(structuredClone(payload)).recipe.id, C.STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID, "the shared parser reads it back");
  /* A tampered selector, a picture the snapshot does not name, words over a picture or a picture with no form: refused. */
  const tampered = structuredClone(payload);
  tampered.bindings.find((binding) => binding.slotId === "referenceImage").value = `zerobandwidth-runs/${RUN}/source-image-0-${"d".repeat(64)}.png`;
  assert.throws(() => C.assertStoryboardPanelSketchPayload(tampered), /exact source-image ordinal-zero Run input selector/);
  const moved = structuredClone(payload);
  moved.resource.sourceSnapshot.facts.place.sha256 = "d".repeat(64);
  assert.throws(() => C.assertStoryboardPanelSketchPayload(moved), /does not match its SHA-256|selector/);
  const misnamed = structuredClone(payload);
  misnamed.resource.sourceSnapshot.form = "words";
  assert.throws(() => C.assertStoryboardPanelSketchPayload(misnamed), /malformed, names another package/);
});

test("from the words: the board's engine, the panel's words, the drawing medium where the film treatment drew photographs", () => {
  const source = C.storyboardPanelFilmSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board(), panel: PANEL, film: WORDS_FACTS });
  assert.equal(source.form, "words");
  assert.ok(source.composedPrompt.startsWith(WORDS.replace(/[.\s]+$/, "")), "today's words, the place's paragraph included: there is no picture to carry the place");
  assert.ok(source.composedPrompt.includes(T.storyboardSketchMediumClause("graphite-spot-colour")), "the board's drawing medium");
  assert.doesNotMatch(source.composedPrompt, /Rendered entirely as The visual|observational rhythm/, "never the style's film treatment");
  /* The quick lane, for every other board, composes what it always did: the treatment in the medium slot. */
  assert.match(T.composeStoryboardSketchPrompt(WORDS, CONTRACT, "drawn", PANEL, "graphite-spot-colour"), /Rendered entirely as The visual treatment follows/);
  assert.equal(source.packageRevision, C.storyboardPanelWordsSketchPackageFor("flux2-klein-base").expectedRevisionId);
  assert.deepEqual([source.width, source.height], [T.storyboardPanelRaster(PROJECT).width, T.storyboardPanelRaster(PROJECT).height], "today's panel raster");
  const quick = C.storyboardPanelFilmSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board({ sketchEngine: "quick" }), panel: PANEL, film: WORDS_FACTS });
  assert.equal(quick.packageRevision, C.STORYBOARD_PANEL_SKETCH_PACKAGE_REVISION);
  const payload = C.createStoryboardPanelFilmSketchPayload({ runId: randomUUID(), source });
  assert.ok(!payload.bindings.some((binding) => binding.slotId === "referenceImage"));
  assert.equal(C.assertStoryboardPanelSketchPayload(structuredClone(payload)).package.artifactId, "flux2-klein-base-4b");
  assert.equal(C.storyboardPanelFilmSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board({ sketchEngine: "reference" }), panel: PANEL, film: WORDS_FACTS }), null);
});

test("the sha moves with what changes the drawing, and a panel without facts is drawn under the sha it always was", () => {
  const now = (panel = PANEL, over = {}, film = PLACE_FACTS) => C.storyboardPanelSketchSourceSha256Now({ project: PROJECT, projectNobody: false, board: board(over), panel, referenceCast: null, film });
  const base = now();
  assert.equal(now(), base);
  assert.notEqual(now({ ...PANEL, seed: 7 }), base, "the seed");
  assert.notEqual(now({ ...PANEL, shotSize: "medium" }), base, "the size");
  assert.notEqual(now(PANEL, { sketchMedium: "graphite" }), base, "the medium");
  assert.notEqual(now(PANEL, {}, { ...PLACE_FACTS, place: { ...PLACE_FACTS.place, sha256: "e".repeat(64) } }), base, "a new place picture");
  assert.equal(now({ ...PANEL, sketchPrompt: "other words" }), base, "over the picture the panel's words are not drawn");
  assert.notEqual(now({ ...PANEL, sketchPrompt: "other words" }, {}, WORDS_FACTS), now(PANEL, {}, WORDS_FACTS), "from the words, they are");
  const quick = C.storyboardPanelSketchSourceSha256Now({ project: PROJECT, projectNobody: false, board: board(), panel: PANEL, referenceCast: null });
  assert.equal(quick, C.storyboardPanelWordsSourceSha256(C.storyboardPanelWordsSourceSnapshot(C.storyboardPanelQuickSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board(), panel: PANEL }), "flux2-klein-base")),
    "no facts: the board's engine, exactly as before");
});

/* ---------------------------------------------------------------- admission */

function fakes(over = {}) {
  const calls = { staged: [], discarded: [], captured: null };
  return { calls, deps: {
    getBoard: async () => board(over.board ?? {}),
    getProject: async () => over.project ?? PROJECT,
    activeJob: () => null,
    latestJob: () => null,
    sourcePath: (ref) => `/fake/${ref.subfolder}/${ref.filename}`,
    stageInput: async (input) => { calls.staged.push(input); return { runId: input.runId, role: input.role, ordinal: input.ordinal, mediaKind: "image", sha256: input.expectedSource.sha256, byteLength: input.expectedSource.byteLength, extension: input.extension, filename: "f", subfolder: "s", relativePath: "s/f", locator: { filename: "f", subfolder: "s", type: "input" } }; },
    discardInput: async (prepared) => { calls.discarded.push(prepared.role); },
    createAdmitting: ({ payload }) => { calls.captured = payload; throw new Error("captured; the ledger is not written by this test"); },
    filmSketch: over.filmSketch ?? ((project, b, panel) => R.resolveFilmPanelSketch(project, b, panel, readers(over.readers ?? {}))),
    libraryNames: async () => ["Bandwidth"],
    hardwareProfileId: () => over.profile ?? "dgx-spark",
  } };
}
const ADMIT = { projectId: PROJECT.id, panelId: PANEL.id };

test("admission over the place's picture freezes it as Image 1, binds the plan's words, and sweeps it when the ledger write fails", async () => {
  const { calls, deps } = fakes();
  await assert.rejects(() => SERVER.admitStoryboardPanelSketch(ADMIT, deps), /could not be initialized/);
  assert.deepEqual(calls.staged.map((staged) => [staged.role, staged.ordinal, staged.expectedSource.sha256, staged.expectedSource.byteLength, staged.sourcePath]),
    [["source-image", 0, PLACE_SHA, 1234, "/fake/location-library/loc-1/farm.png"]]);
  const payload = calls.captured, bound = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  assert.equal(payload.recipe.id, C.STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID);
  assert.equal(payload.package.artifactId, "flux2-klein-base-4b-edit");
  assert.equal(bound.get("referenceImage"), `zerobandwidth-runs/${calls.staged[0].runId}/source-image-0-${PLACE_SHA}.png`);
  assert.equal(bound.get("prompt"), EXPECTED_PLACE_WORDS);
  assert.deepEqual(calls.discarded, ["source-image"], "the broom: a failed ledger write leaves no Run-owned bytes behind");
  /* The staleness read derives exactly the sha the panel was claimed under. */
  assert.equal(await SERVER.storyboardPanelCurrentSourceSha256(PROJECT, board(), PANEL, { filmSketch: deps.filmSketch }), payload.resource.sourceSha256);
});

test("admission refuses a sketch whose words carry a name, before anything is staged", async () => {
  const named = fakes({ readers: { shots: shots({ zone: "Bandwidth's bench", facing: null, holding: null, eyeline: null }, ["heavy wooden door", "wooden gate", "Bandwidth's bench"]) } });
  await assert.rejects(() => SERVER.admitStoryboardPanelSketch(ADMIT, named.deps), (error) => error.status === 409 && /name Bandwidth\./.test(error.message));
  assert.equal(named.calls.staged.length, 0);
  assert.equal(named.calls.captured, null);
});

test("admission over the place's picture is refused by name on a machine without the klein edit graph", async () => {
  /* The decider already draws from the words there; this is the last door, should facts arrive from elsewhere. */
  const elsewhere = fakes({ profile: "rtx5090", filmSketch: async () => ({ facts: PLACE_FACTS, placeRef: PLACE_REF }) });
  await assert.rejects(() => SERVER.admitStoryboardPanelSketch(ADMIT, elsewhere.deps), (error) => error.status === 409 && /klein base edit/.test(error.message));
  assert.equal(elsewhere.calls.staged.length, 0);
});

test("admission from the words draws on the board's engine with its drawing medium, and stages nothing", async () => {
  const words = fakes({ filmSketch: async () => ({ facts: WORDS_FACTS, placeRef: null }) });
  await assert.rejects(() => SERVER.admitStoryboardPanelSketch(ADMIT, words.deps), /could not be initialized/);
  assert.equal(words.calls.staged.length, 0);
  assert.equal(words.calls.captured.recipe.id, C.STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID);
  assert.equal(words.calls.captured.package.artifactId, "flux2-klein-base-4b");
  const prompt = new Map(words.calls.captured.bindings.map((binding) => [binding.slotId, binding.value])).get("prompt");
  assert.ok(prompt.endsWith(T.storyboardSketchMediumClause("graphite-spot-colour")));
  assert.doesNotMatch(prompt, /Rendered entirely as The visual|observational rhythm/);
  /* A panel that is not a Film panel is drawn exactly as before. */
  const hand = fakes({ filmSketch: async () => null });
  await assert.rejects(() => SERVER.admitStoryboardPanelSketch(ADMIT, hand.deps), /could not be initialized/);
  assert.equal(hand.calls.captured.recipe.id, C.STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_ID);
});

/* ---------------------------------------------------------------- the claim */

test("the store claims under the facts the snapshot carries, and the worker's adapter replays them", async () => {
  const project = { ...PROJECT, id: `proj-${randomUUID().slice(0, 8)}`, storyboardBoard: board() };
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  const runId = randomUUID();
  const source = C.storyboardPanelFilmSourceSnapshotNow({ project, projectNobody: false, board: project.storyboardBoard, panel: PANEL, film: PLACE_FACTS });
  const payload = C.createStoryboardPanelFilmSketchPayload({ runId, source });
  /* Without the facts the store derives the board engine's sha: the claim diverges rather than draw over another panel's art. */
  assert.equal((await store.claimStoryboardPanelRender(project.id, PANEL.id, runId, payload.resource.sourceSha256, {})).outcome, "diverged");
  const run = { id: runId, projectId: project.id, shotId: null, stage: null, resourceType: "storyboard-panel", resourceId: PANEL.id };
  assert.equal((await ADAPTERS.STORYBOARD_PANEL_WORKFLOW_PACKAGE_RESOURCE_ADAPTER.claim({ payload, run })).outcome, "claimed");
  assert.equal((await store.claimStoryboardPanelRender(project.id, PANEL.id, runId, payload.resource.sourceSha256, { film: PLACE_FACTS })).outcome, "already-owned");
});

/* ---------------------------------------------------------------- film-sketch@2, and @1 as it was recorded */

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=", "base64");
/** This file's project, holding the board with this one panel, written to the isolated store (its id is in the pinned shas). */
async function storeWith(panel) {
  const project = { ...PROJECT, storyboardBoard: board({ panels: [panel] }) };
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  return project;
}
/** A sketch settled through the store's own claim and adoption with these facts, as the worker's adapter hands them in. */
async function drawUnder(project, panel, facts) {
  const runId = randomUUID();
  const source = C.storyboardPanelFilmSourceSnapshotNow({ project, projectNobody: false, board: project.storyboardBoard, panel, film: facts });
  const payload = C.createStoryboardPanelFilmSketchPayload({ runId, source });
  const run = { id: runId, projectId: project.id, shotId: null, stage: null, resourceType: "storyboard-panel", resourceId: panel.id };
  assert.equal((await ADAPTERS.STORYBOARD_PANEL_WORKFLOW_PACKAGE_RESOURCE_ADAPTER.claim({ payload, run })).outcome, "claimed");
  const { saveOutputFile } = await import("@/lib/comfy/comfy-io");
  const ref = await saveOutputFile("storyboard", `panel-${runId}.png`, new Uint8Array(PNG));
  assert.equal((await store.adoptStoryboardPanelRender(project.id, panel.id, runId, payload.resource.sourceSha256, { ref, width: source.width, height: source.height }, undefined, { film: facts })).outcome, "adopted");
  return { payload, panel: (await store.getProject(project.id)).storyboardBoard.panels.find((row) => row.id === panel.id) };
}

test("a new sketch records film-sketch@2; an @1 sketch's words, sha, payload, claim and adoption read as they were recorded", async () => {
  assert.equal((await R.resolveFilmPanelSketch(PROJECT, board(), PANEL, readers())).facts.composer, "film-sketch@2", "what a sketch drawn now records");
  /* @1 facts compose @1's words, and the snapshots digest to the shas recorded before @2 existed. */
  const wide1 = C.storyboardPanelFilmSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board(), panel: PANEL, film: PLACE_FACTS_1 });
  assert.equal(wide1.composedPrompt, EXPECTED_PLACE_WORDS_1);
  assert.equal(wide1.composer, "film-sketch@1");
  assert.equal(C.storyboardPanelFilmSourceSha256(wide1), PINNED_1.placeWide);
  const close1 = C.storyboardPanelFilmSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board(), panel: CLOSE_RIGHT, film: PLACE_FACTS_1 });
  assert.equal(C.storyboardPanelFilmSourceSha256(close1), PINNED_1.placeCloseRight);
  assert.match(close1.composedPrompt, /She fills the frame from the shoulders up, at the right third of the frame\./);
  assert.equal(C.storyboardPanelFilmSourceSha256(C.storyboardPanelFilmSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board(), panel: PANEL, film: WORDS_FACTS_1 })), PINNED_1.words);
  /* The same panel under @2: its own words, its own sha. */
  const wide2 = C.storyboardPanelFilmSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board(), panel: PANEL, film: PLACE_FACTS });
  assert.equal(wide2.composedPrompt, EXPECTED_PLACE_WORDS);
  assert.notEqual(C.storyboardPanelFilmSourceSha256(wide2), PINNED_1.placeWide);
  /* An @1 payload (a receipt's, or a Run queued before @2) still parses, and a claim and adoption under it land. */
  const project = await storeWith(CLOSE_RIGHT);
  const { payload, panel } = await drawUnder(project, CLOSE_RIGHT, PLACE_FACTS_1);
  assert.equal(C.assertStoryboardPanelSketchPayload(structuredClone(payload)).resource.sourceSha256, PINNED_1.placeCloseRight);
  assert.equal(payload.recipe.version, C.STORYBOARD_PANEL_FILM_SKETCH_RECIPE_VERSION, "the recipe keeps its version: the snapshot already names its composer");
  assert.equal(panel.art.sourceSha256, PINNED_1.placeCloseRight, "the art keeps @1's token");
  /* Drawn under @1, it reads stale now: the panel would be drawn under @2, with words that no longer carry the right third. */
  const current = await SERVER.storyboardPanelCurrentSourceSha256(project, project.storyboardBoard, panel, { filmSketch: (p, b, row) => R.resolveFilmPanelSketch(p, b, row, readers()) });
  assert.notEqual(current, panel.art.sourceSha256);
  assert.equal(current, C.storyboardPanelFilmSourceSha256(C.storyboardPanelFilmSourceSnapshotNow({ project, projectNobody: false, board: project.storyboardBoard, panel: CLOSE_RIGHT, film: PLACE_FACTS })));
});

test("the describe read: the words and composer a new draw records, and the drawn sketch read back from its own sha", async () => {
  const describe = (panel, over = {}) => SERVER.describeStoryboardPanelSketch(PROJECT.id, panel.id, { ...fakes(over).deps, getBoard: async () => board({ panels: [panel] }) });
  /* Not drawn: what a draw now would bind, under @2. */
  assert.deepEqual(await describe(PANEL), { form: "place", instruction: EXPECTED_PLACE_WORDS, composer: "film-sketch@2", drawn: null });
  const art = (sourceSha256) => ({ ref: { filename: "panel.png", subfolder: "storyboard", type: "output" }, width: 1920, height: 1088, runId: randomUUID(), sourceSha256, settledAt: AT });
  /* Drawn under @1 as a close: described by @1 and the size it was drawn with, while a new draw would be @2. */
  const old = await describe({ ...CLOSE_RIGHT, art: art(PINNED_1.placeCloseRight) });
  assert.equal(old.composer, "film-sketch@2");
  assert.match(old.instruction, /She fills the frame from the shoulders up\.\n/, "a new draw: no right third beside the named stand");
  assert.deepEqual(old.drawn, { composer: "film-sketch@1", form: "place", sizeLine: "Planned close: the sketch shows where she stands, not how close the shot is." });
  /* Drawn under @2 as a wide: no size line. */
  const wide2 = C.storyboardPanelFilmSourceSha256(C.storyboardPanelFilmSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board(), panel: PANEL, film: PLACE_FACTS }));
  assert.deepEqual((await describe({ ...PANEL, art: art(wide2) })).drawn, { composer: "film-sketch@2", form: "place", sizeLine: null });
  /* Drawn as a wide under @1, the plan now a close: the sketch is not described by the plan it was not drawn from. */
  assert.equal((await describe({ ...CLOSE_RIGHT, art: art(PINNED_1.placeWide) })).drawn, null);
  /* A sketch from another engine, or a picture that changed since: nothing reproduces its sha. */
  assert.equal((await describe({ ...CLOSE_RIGHT, art: art("9".repeat(64)) })).drawn, null);
  /* A close from behind: a new draw is framed first; drawn so under @2 it carries no size line, drawn under @1 (the size sentence) it does. */
  const BACK_CLOSE = { ...PANEL, shotSize: "close", plan: { ...PLAN, head: "from-behind" } };
  assert.equal((await describe(BACK_CLOSE)).instruction,
    placeWords("A close view of a woman's head and shoulders, filling the frame. She stands at the heavy wooden door, seen from behind, looking toward the wooden gate."));
  const backSha = (facts) => C.storyboardPanelFilmSourceSha256(C.storyboardPanelFilmSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board(), panel: BACK_CLOSE, film: facts }));
  assert.deepEqual((await describe({ ...BACK_CLOSE, art: art(backSha(PLACE_FACTS)) })).drawn, { composer: "film-sketch@2", form: "place", sizeLine: null });
  assert.deepEqual((await describe({ ...BACK_CLOSE, art: art(backSha(PLACE_FACTS_1)) })).drawn,
    { composer: "film-sketch@1", form: "place", sizeLine: "Planned close: the sketch shows where she stands, not how close the shot is." });
  /* Drawn from its words: no size line, whatever it planned. */
  const words1 = await describe({ ...CLOSE_RIGHT, art: art(C.storyboardPanelFilmSourceSha256(C.storyboardPanelFilmSourceSnapshotNow({ project: PROJECT, projectNobody: false, board: board(), panel: CLOSE_RIGHT, film: WORDS_FACTS_1 }))) },
    { filmSketch: async () => ({ facts: WORDS_FACTS, placeRef: null }) });
  assert.deepEqual([words1.form, words1.composer, words1.drawn], ["words", "film-sketch@2", { composer: "film-sketch@1", form: "words", sizeLine: null }]);
});

test("the describe GET, through the route: a new draw records film-sketch@2, and the drawn sketch says so", async () => {
  const route = await import("@/app/api/projects/[projectId]/storyboard-board/panels/[panelId]/render/route");
  const { NextRequest } = await import("next/server.js");
  const project = await storeWith(PANEL);
  const get = async () => {
    const response = await route.GET(new NextRequest(`http://cockpit.test/api/projects/${project.id}/storyboard-board/panels/${PANEL.id}/render?describe=1`),
      { params: Promise.resolve({ projectId: project.id, panelId: PANEL.id }) });
    assert.equal(response.status, 200);
    return (await response.json()).filmSketch;
  };
  /* The suite's machine has no klein edit graph, so the one decider draws this Film panel from its words (`resolveFilmPanelSketch`). */
  const before = await get();
  assert.deepEqual([before.form, before.composer, before.drawn], ["words", "film-sketch@2", null]);
  const facts = (await R.resolveFilmPanelSketch(project, project.storyboardBoard, PANEL)).facts;
  assert.deepEqual(facts, WORDS_FACTS);
  await drawUnder(project, PANEL, facts);
  const after = await get();
  assert.deepEqual(after.drawn, { composer: "film-sketch@2", form: "words", sizeLine: null }, "the new draw, read back from its own sha");
  assert.equal(after.instruction, before.instruction);
});
