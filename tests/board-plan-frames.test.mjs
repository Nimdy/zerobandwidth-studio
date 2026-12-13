/**
 * THE PLAN STAYS ON THE BOARD (owner, 2026-11-19, the Board of a Film whose stills and clips were made: "i thought we
 * had sketches as well that showed how the char was to move and camera... [where] did they go?").
 *
 * Two causes, held here. Once a shot had a still, its card and slot showed the still, so the plan frame (the figure,
 * the camera's arrows, what moves) was nowhere: a Board switch, Pictures or The plan, draws it again on every card,
 * slot and the monitor, remembered per viewer and Pictures by default. And the plan arrives only with the Director's
 * reading (31 s per read on that film); until it came the strip was read from the board alone and every card fell back
 * to a picture, a number and a title. A Film panel records the plan it was built from, so those cards stay plan cards.
 *
 * And her move: a version-2 shot list records where each person in frame starts and ends; the shot's set-up sees each
 * zone in a third of the frame and at a distance, so the plan frame draws a pink arrow across the frame from where she
 * starts to where she ends, or a wedge toward or away from the camera. Drawing only: nothing reaches render text.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { filmPlanPreview } from "@/lib/director/film-plan-preview";
import { filmTimeline } from "@/lib/projects/film-timeline";
import { screenSide, zoneInView } from "@/lib/projects/planning/film-continuity";

const FPS = 24;
const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const ref = (filename) => ({ filename, subfolder: "tests", type: "output" });
const hex = (n) => n.toString(16).repeat(64);
const art = (id, kind, key, version, status, content) => ({ id, kind, key, version, status, content, stale: false, findings: [] });

/* One story unit, set up as one Director's scene of three shots in the vault, wide-on: the door left, the console right. */
const SCENES = { version: 1, clock: { version: 1, fps: FPS, targetDurationSeconds: 12 }, target: { decimalSeconds: "12", durationFrames: 288, fps: FPS }, totalFrames: 288, status: "ready", conflicts: [],
  scenes: [{ sceneId: "scene-a", sceneNumber: 1, startFrame: 0, durationFrames: 288, timing: { origin: "proposed", durationFrames: 288, reason: "Covers it." }, intention: "She arrives.",
    slots: [[0, "She crosses."], [1, "She comes closer."], [2, "She waits."]].map(([slot, intention]) => ({ slot, startFrame: slot * 96, durationFrames: 96, placeId: "the-vault", intention })),
    sequences: [{ title: "Arrival", intention: "She arrives.", firstSlot: 0, slotCount: 3 }] }] };
const ZONES = [{ furniture: "the door", x: -1, depth: 0 }, { furniture: "the console", x: 1, depth: 0 }, { furniture: "the far wall", x: -1, depth: 2 }, { furniture: "the bench", x: -1, depth: 1 }];
const WIDE = { id: "1A", kind: "wide", from: null, toward: "the console", facetId: null };
const BLOCKING = { version: 1, sceneId: "scene-a", scenes: [{ directorSceneId: "scene-a-scene-1", placeId: "the-vault", locationId: null, timeOfDay: "night", firstSlot: 0, slotCount: 3,
  zones: ZONES, axis: { a: "the door", b: "the console" }, cameraSide: "near", setups: [WIDE], cast: [{ characterId: "bw-1", entry: "the door", path: [], exit: null }] }] };
const visual = (fields = {}) => ({ placeId: "the-vault", facetId: null, presence: { kind: "cast", characterId: "bw-1", wardrobe: "full" }, frame: { kind: "size", size: "wide" },
  placement: "left", head: null, gazeTarget: null, action: null, props: [], words: "A woman in the vault.", lane: "i2v",
  motion: { subject: "She crosses the vault.", envStems: [], move: "push-in", destination: "the console" }, ...fields });
const at = (zone) => ({ zone, facing: null, holding: null, eyeline: null });
const continuity = (start, end, inFrame = true) => ({ purpose: "action", cut: "continuous", setupId: "1A", cast: [{ characterId: "bw-1", inFrame, start: at(start), end: at(end) }] });
const SHOT_LIST = { plan: { version: 2, blocking: BLOCKING, shots: [
  { slot: 0, title: "The crossing", visual: visual(), continuity: continuity("the door", "the console") },
  { slot: 1, title: "The approach", visual: visual({ frame: { kind: "size", size: "medium" }, motion: { subject: "She walks toward us.", envStems: [], move: "pull-back", destination: "the door" } }),
    continuity: continuity("the far wall", "the door") },
  { slot: 2, title: "The wait", visual: visual({ placement: "right", frame: { kind: "size", size: "close" }, motion: { subject: "She waits.", envStems: [], move: "push-in", destination: "the console" } }),
    continuity: continuity("the console", "the console") },
] } };
const ARTIFACTS = [art("scenes-1", "film.scenes", "", 1, "accepted", SCENES), art("place-v", "film.design.place", "the-vault", 1, "accepted", { locationId: "loc-vault" }),
  art("shots-1", "film.shots", "scene-a", 1, "accepted", SHOT_LIST)];
const PLACES = ["The Vault"], CAST = { "bw-1": "Bandwidth" };
const preview = (artifacts = ARTIFACTS) => filmPlanPreview({ artifacts, placeNames: PLACES, castNames: CAST });

/* The board built from it: each Film panel carries its address and frames, and the plan it was built from. */
const film = (slot) => ({ version: 1, timing: "frames", sourceSha256: hex(1), clockSha256: hex(2), castPolicySha256: hex(3), scenePlanSha256: hex(4), shotPlanSha256: hex(5),
  artifactId: "shots-1", sceneId: "scene-a", shotId: `film-shot-${hex(slot + 6)}`, directorSceneId: "scene-a-scene-1", slot, fps: FPS, startFrame: slot * 96, durationFrames: 96, dialogue: [], coverageLineIds: [] });
const panelPlan = (slot, fields = {}) => ({ artifactId: "shots-1", slot, placeId: "the-vault", facetId: null, presence: { kind: "cast", characterId: "bw-1", wardrobe: "full" },
  composerVersion: "film-panel@2", timing: "frames", composedSha256: hex(7), head: null, placement: "left", gazeTarget: null, props: [], frame: { kind: "size", size: "wide" }, lane: "i2v",
  motion: { subject: "She crosses the vault.", envStems: [], move: "push-in", destination: "the console", basis: "film" }, ...fields });
const panel = (id, slot, fields = {}) => ({ id, order: slot, sceneNumber: 1, beat: `Beat ${id}`, sketchPrompt: "", seed: 1, camera: "static", subjectArrows: [], holdSeconds: 4,
  film: film(slot), plan: panelPlan(slot), art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: "", updatedAt: "", ...fields });
const PANELS = [
  panel("p0", 0),
  panel("p1", 1, { art: { ref: ref("p1.png"), runId: "run-p1", width: 1184, height: 880 },
    plan: panelPlan(1, { frame: { kind: "size", size: "medium" }, motion: { subject: "She walks toward us.", envStems: [], move: "pull-back", destination: "the door", basis: "film" } }) }),
  panel("p2", 2, { plan: panelPlan(2, { placement: "right", frame: { kind: "size", size: "close" } }) }),
];
const SHOTS = [{ ...mkShot({ id: "shot-0", index: 1 }), storyboardPanelId: "p0", keyframe: ref("still-0.png"), clip: ref("clip-0.mp4"), status: "completed" }];

/* ------------------------------------------------------------------ the geometry */

test("a zone's place in a set-up's view is screenSide's third, with how far it stands from the lens", () => {
  const setups = [WIDE, { id: "1B", kind: "side", from: "left", toward: "the console" }, { id: "1C", kind: "side", from: "right", toward: "the door" }, { id: "1D", kind: "closer", toward: "the bench" }];
  let seen = 0;
  for (const setup of setups) for (const zone of ZONES) {
    const side = screenSide(zone.furniture, setup, { zones: ZONES }), view = zoneInView(zone.furniture, setup, { zones: ZONES });
    assert.equal(view?.side ?? "off", side, `${setup.id} ${zone.furniture}`);
    if (view) { seen += 1; assert.ok(view.distance > 0, "a zone the set-up sees stands in front of the lens"); }
  }
  assert.ok(seen >= 8, "most zones are seen");
  assert.ok(zoneInView("the far wall", WIDE, { zones: ZONES }).distance > zoneInView("the door", WIDE, { zones: ZONES }).distance, "from the wide, the back of the room is farther");
  assert.equal(zoneInView("nowhere", WIDE, { zones: ZONES }), null);
});

/* ------------------------------------------------------------------ her move, read */

test("a blocked shot reads her move: across the frame between thirds, toward or away from the camera in one third, and nothing where she holds her place", () => {
  const [crossing, approach, wait] = preview().scenes[0].shots;
  assert.deepEqual(crossing.plan.cast, [{ name: "Bandwidth", libraryId: "bw-1", distant: false, travel: { from: "left", to: "right", depth: null, start: "the door", end: "the console" } }]);
  assert.deepEqual(approach.plan.cast[0].travel, { from: "left", to: "left", depth: "toward", start: "the far wall", end: "the door" });
  assert.deepEqual(wait.plan.cast, [{ name: "Bandwidth", libraryId: "bw-1", distant: false }], "a person who holds their place has no move, and no travel key at all");
  const away = structuredClone(SHOT_LIST); away.plan.shots[1].continuity = continuity("the door", "the far wall");
  assert.equal(preview([ARTIFACTS[0], ARTIFACTS[1], art("shots-2", "film.shots", "scene-a", 1, "accepted", away)]).scenes[0].shots[1].plan.cast[0].travel.depth, "away");
});

test("no move is read without a blocking that sees both ends: a version-1 list, a person out of frame, a zone the set-up loses, an unknown set-up", () => {
  const variant = (change) => { const list = structuredClone(SHOT_LIST); change(list.plan); return preview([ARTIFACTS[0], ARTIFACTS[1], art("shots-v", "film.shots", "scene-a", 1, "accepted", list)]).scenes[0].shots[0].plan.cast[0]; };
  assert.equal("travel" in variant((plan) => { plan.version = 1; }), false, "a version-1 list records no blocking");
  assert.equal("travel" in variant((plan) => { plan.shots[0].continuity = continuity("the door", "the console", false); }), false, "out of frame");
  assert.equal("travel" in variant((plan) => { plan.shots[0].continuity = continuity("the door", "the moon"); }), false, "a zone the blocking does not have");
  assert.equal("travel" in variant((plan) => { plan.shots[0].continuity.setupId = "9Z"; }), false, "a set-up the scene does not have");
  assert.equal("travel" in variant((plan) => { plan.blocking.scenes[0].slotCount = 0; }), false, "a slot outside every blocked scene");
});

/* ------------------------------------------------------------------ the board alone */

test("with no plan in hand, a Film panel's slot keeps the plan it was built from; a hand panel, an edited panel and every other reader get none", () => {
  const names = { castNames: CAST, placeNames: PLACES };
  const board = filmTimeline({ preview: null, panels: PANELS, shots: SHOTS, panelPlans: names });
  assert.equal(board.source, "board");
  const [one, two, three] = board.slots;
  assert.deepEqual([one.placeholder.sceneId, one.placeholder.slot, one.placeholder.startFrame, one.placeholder.durationFrames, one.placeholder.placeName, one.placeholder.title], ["scene-a", 0, 0, 96, "The Vault", "Beat p0"]);
  assert.deepEqual(one.placeholder.plan, { frame: "Wide", scale: "wide", placement: "left", part: null, cast: [{ name: "Bandwidth", libraryId: "bw-1", distant: false }], someone: null, look: null,
    action: null, moves: "She crosses the vault.", camera: { move: "push-in", words: "pushes in", destination: "the console" }, props: [], words: "" });
  assert.deepEqual([two.placeholder.plan.scale, two.placeholder.plan.camera.move, three.placeholder.plan.placement], ["medium", "pull-back", "right"]);
  assert.equal(one.shot.id, "shot-0", "its built Shot is still joined");
  assert.deepEqual(filmTimeline({ preview: null, panels: PANELS, shots: SHOTS }).slots.map((slot) => slot.placeholder), [null, null, null], "a reader that asks for no panel plans gets none, as before");
  const edited = filmTimeline({ preview: null, panels: PANELS, shots: SHOTS, panelPlans: { ...names, handEditedPanelIds: ["p1"] } });
  assert.deepEqual(edited.slots.map((slot) => !!slot.placeholder), [true, false, true], "a panel a person edited is moved from its words, not its plan");
  const hand = PANELS.map(({ plan: _plan, ...rest }) => rest), noPicture = PANELS.map((entry) => ({ ...entry, plan: { timing: "frames", artifactId: "shots-1", slot: 0 } }));
  for (const panels of [hand, noPicture]) assert.deepEqual(filmTimeline({ preview: null, panels, shots: [], panelPlans: names }).slots.map((slot) => slot.placeholder), [null, null, null]);
  assert.equal(filmTimeline({ preview: preview(), panels: PANELS, shots: SHOTS, panelPlans: names }).slots[0].placeholder.plan.cast[0].travel.to, "right", "with the plan in hand, the plan's own placeholder");
});

/* ------------------------------------------------------------------ mounted */

function browser(context, storage) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const oldWindow = globalThis.window;
  globalThis.window = { addEventListener() {}, removeEventListener() {}, ...(storage === undefined ? {} : { localStorage: storage }) };
  context.after(() => { if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
}
const memory = (initial = {}) => { const map = new Map(Object.entries(initial)); return { map, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)); } }; };
const settle = async (runtime, draw) => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };

async function mount(context, { storage, director = "read", project = { ...mkProject(SHOTS), id: "film-frames", kind: "visual", targetDurationSeconds: 12,
  storyboardBoard: { version: 1, id: "board", title: "Storyboard", panels: PANELS, casting: [], concepts: [], updatedAt: "t" } } } = {}) {
  browser(context, storage);
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: [], proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null, artifacts: ARTIFACTS,
    story: { sourceSha: "s", proposal: null, adoption: null, stale: false, adoptedProposal: { binding: {}, roomPassId: null,
      content: { title: "T", outline: "O", characters: [{ name: "Bandwidth", role: "lead", design: "", libraryId: "bw-1" }], locations: [{ name: "The Vault", description: "" }] } } } } };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if ((init.method ?? "GET") !== "GET") assert.fail(`no write: ${init.method} ${path}`);
    if (path === `/api/projects/${project.id}/director`) {
      if (director === "pending") return new Promise(() => {});
      if (director === "failed") return Response.json({ error: "The planning record could not be read." }, { status: 500 });
      return Response.json({ ...snapshot, project });
    }
    if (path === `/api/projects/${project.id}/storyboard-board`) return Response.json({ board: project.storyboardBoard, staleSketchPanelIds: [], staleStillShotIds: [], sketchEngines: null, handEditedPanelIds: [], libraryNames: [] });
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-plan-board", "@/components/timeline/film-timeline"] });
  context.after(() => runtime.dispose());
  const { FilmTimeline } = await runtime.load("@/components/timeline/film-timeline");
  const characters = [{ id: "bw-1", name: "Bandwidth", image: null, views: { headshot: ref("bw-head.png") } }];
  const draw = () => runtime.render(() => ({ type: FilmTimeline, props: { project, locations: [{ id: "loc-vault", name: "The Vault", image: ref("vault.png") }], characters, onBoardChanged() {}, onProjectChanged() {} } }), {});
  await settle(runtime, draw);
  return draw;
}
const section = (tree) => renderedNodes(tree, (node) => node.props?.["data-film-timeline"] !== undefined)[0];
const cardsOf = (tree) => renderedNodes(renderedNodes(tree, (node) => node.props?.["data-film-cards"] !== undefined)[0], (node) => node.props?.["data-film-plan-shot"] !== undefined);
const slotsOf = (tree) => renderedNodes(tree, (node) => node.props?.["data-film-slot"] !== undefined);
const pictureOf = (node) => renderedNodes(node, (child) => child.props?.["data-film-picture"] !== undefined)[0].props["data-film-picture"];
const has = (node, attribute, value) => renderedNodes(node, (child) => value === undefined ? child.props?.[attribute] !== undefined : child.props?.[attribute] === value).length;

test("mounted, Pictures is the default and shows each shot's furthest picture; The plan draws every card, slot and the monitor as the plan, and is remembered", async (context) => {
  const storage = memory();
  const draw = await mount(context, { storage });
  let tree = draw();
  assert.equal(section(tree).props["data-board-frames"], undefined, "Pictures until the viewer chooses");
  assert.equal(renderedButton(tree, "Pictures").props["aria-checked"], true);
  assert.deepEqual(slotsOf(tree).map(pictureOf), ["clip", "sketch", "placeholder"], "the strip shows how far each shot has come");
  assert.deepEqual(cardsOf(tree).map((card) => [has(card, "data-film-card-art"), has(card, "data-film-plan-marks")]), [[1, 0], [1, 0], [0, 1]], "a card with a picture shows it");
  const pictures = cardsOf(tree).map(flat);
  assert.match(pictures[0], /The crossing Framing Wide · Bandwidth on the left Camera The camera pushes in, ending on the console What moves She crosses the vault\. Where Bandwidth moves Bandwidth: the door → the console, from the left to the right/,
    "the chosen card's plan lines show in Pictures too");

  await clickRendered(renderedButton(tree, "The plan"));
  tree = draw();
  assert.equal(section(tree).props["data-board-frames"], "plan");
  assert.equal(renderedButton(tree, "The plan").props["aria-checked"], true);
  assert.deepEqual(slotsOf(tree).map(pictureOf), ["placeholder", "placeholder", "placeholder"], "every slot draws its plan, whatever it has reached");
  assert.equal(slotsOf(tree).filter((slot) => has(slot, "data-film-plan-marks")).length, 3);
  assert.deepEqual(cardsOf(tree).map((card) => [has(card, "data-film-card-art"), has(card, "data-film-plan-marks")]), [[0, 1], [0, 1], [0, 1]], "every card draws its plan frame");
  assert.deepEqual(cardsOf(tree).map((card) => flat(card).replace(/^\d\d [\d.]+ s /, "")), pictures.map((text) => text.replace(/^\d\d [\d.]+ s (▶ clip |sketch )?/, "")), "and keeps every plan line");
  const monitor = renderedNodes(tree, (node) => node.props?.["data-film-monitor"] !== undefined)[0];
  assert.equal(has(monitor, "data-film-plan-marks"), 1, "the monitor draws the plan of the shot it holds");
  assert.match(flat(monitor), /· the Director's plan$/);
  assert.equal(storage.map.get("zb-board-frames"), "plan", "remembered for this viewer");
  const steps = renderedNodes(cardsOf(tree)[0], (node) => node.props?.["data-step"] === "clip")[0];
  assert.equal(steps.props["data-mark"], "done", "how far the shot has come still shows under its plan");

  await clickRendered(renderedButton(tree, "Pictures"));
  tree = draw();
  assert.deepEqual(slotsOf(tree).map(pictureOf), ["clip", "sketch", "placeholder"]);
  assert.equal(storage.map.get("zb-board-frames"), "pictures");
});

test("mounted, the remembered choice opens the Board on the plan", async (context) => {
  const remembered = await mount(context, { storage: memory({ "zb-board-frames": "plan" }) });
  assert.equal(section(remembered()).props["data-board-frames"], "plan");
});

test("mounted, storage that throws on every read and write leaves Pictures, and the switch still works for the visit", async (context) => {
  const refusing = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("QuotaExceededError"); } };
  const draw = await mount(context, { storage: refusing });
  assert.equal(section(draw()).props["data-board-frames"], undefined);
  await clickRendered(renderedButton(draw(), "The plan"));
  assert.equal(section(draw()).props["data-board-frames"], "plan");
});

test("mounted, her move is drawn on the plan frame: an arrow across from where she starts, a wedge toward the camera, the motion lines where she holds her place", async (context) => {
  const draw = await mount(context, { storage: memory({ "zb-board-frames": "plan" }) });
  const [crossing, approach, wait] = cardsOf(draw());
  const across = renderedNodes(crossing, (node) => node.props?.["data-subject-travel"] === "across")[0];
  assert.deepEqual([across.props["data-travel-from"], across.props["data-travel-to"]], ["left", "right"]);
  const dot = renderedNodes(across, (node) => node.type === "circle")[0], head = renderedNodes(across, (node) => node.type === "polygon")[0];
  assert.equal(dot.props.cx, 52, "it starts at her, in the left third");
  assert.equal(Number(head.props.points.split(" ")[0].split(",")[0]), 108, "and ends in the right third");
  assert.equal(has(crossing, "data-subject-motion"), 0, "the arrow takes the motion lines' place");
  const toward = renderedNodes(approach, (node) => node.props?.["data-subject-travel"] === "toward")[0];
  const ys = renderedNodes(toward, (node) => node.type === "polygon")[0].props.points.split(" ").map((point) => Number(point.split(",")[1]));
  assert.ok(ys.indexOf(Math.max(...ys)) === 4, "the wedge points down, toward the viewer");
  assert.match(flat(approach), /Bandwidth: the far wall → the door, toward the camera/);
  assert.equal(has(wait, "data-subject-travel"), 0);
  assert.equal(has(wait, "data-subject-motion"), 3, "where she holds her place, what moves is the motion lines, as before");
});

test("mounted, while the Director's plan is still being read a Film panel's card is its plan's card, not a picture and a title; a failed read says so", async (context) => {
  const draw = await mount(context, { director: "pending" });
  const tree = draw();
  assert.equal(section(tree).props["data-film-timeline"], "board", "the strip is read from the board alone");
  const cards = cardsOf(tree);
  assert.equal(cards.length, 3, "each Film panel is a plan card");
  assert.match(flat(cards[0]), /^01 4 s ▶ clip the vault Beat p0 Framing Wide · Bandwidth on the left Camera The camera pushes in, ending on the console What moves She crosses the vault\./,
    "its framing, figure, camera and motion, the cast named by the library and the place by its key until the story arrives");
  assert.equal(has(cards[2], "data-figure", "close"), 1, "an unsketched panel draws its plan frame");
  assert.equal(renderedNodes(tree, (node) => node.type === "button" && /^Panel \d/.test(String(node.props["aria-label"] ?? ""))).length, 0, "no bare panel cards");
  assert.equal(has(tree, "data-panel-plan-note", "reading"), 1);
  assert.ok(renderedButton(tree, "The plan"), "and the switch is offered for them");
});

test("mounted, a Director's read that fails names the failure over the panels' own plan cards", async (context) => {
  const draw = await mount(context, { director: "failed" });
  const note = renderedNodes(draw(), (node) => node.props?.["data-panel-plan-note"] !== undefined)[0];
  assert.equal(note.props["data-panel-plan-note"], "unread");
  assert.match(flat(note), /The Director's plan could not be read \(The planning record could not be read\.\)\. Each card shows the plan its panel was built from\./);
  assert.equal(cardsOf(draw()).length, 3);
});
