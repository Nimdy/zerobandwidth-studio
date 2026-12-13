/**
 * THE FILM AS ONE TIMELINE ON BOARD (owner, 2026-11-18: the "Storyboard board" block sat at the very bottom, under the
 * shot list; "a scene and shot timeline at the top that is the film"; spec P0).
 *
 * Held here: the projection (`filmTimeline`) reads the plan's scenes as ribbons and its shots as slots in film order,
 * joins each slot to its Film panel only on the plan's own address AND frames (a board drawn for another version of the
 * plan lends no sketch, and is counted), to its built Shot by panel or by the plan's metadata, and marks how far each
 * has come (sketch ▸ still ▸ clip ▸ in the cut); the picture a slot shows upgrades from the Director's placeholder to the
 * sketch, the still and the clip. Mounted, the strip chooses a slot and its card together, plays from Space, hosts the
 * board's own tools without the hand reorder a Film board refuses, and writes only through the animatic's existing call.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { filmPlanPreview } from "@/lib/director/film-plan-preview";
import { filmSlotPicture, filmTimeline, filmTimelineRuler, filmTimelineSlotAt } from "@/lib/projects/film-timeline";

const FPS = 24;
const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const ref = (filename) => ({ filename, subfolder: "tests", type: "output" });

/* Two scenes of the story: the first set up as two Director scenes (Arrival, Contact), the second as it stands. */
function scenePlan() {
  const scene = (sceneId, sceneNumber, startFrame, slots, extra = {}) => {
    let at = 0;
    const rows = slots.map(([durationFrames, placeId, intention], slot) => { const row = { slot, startFrame: at, durationFrames, placeId, intention }; at += durationFrames; return row; });
    return { sceneId, sceneNumber, startFrame, durationFrames: at, timing: { origin: "proposed", durationFrames: at, reason: "Covers it." }, intention: `Story scene ${sceneNumber}`, slots: rows, ...extra };
  };
  return { version: 1, clock: { version: 1, fps: FPS, targetDurationSeconds: 20 }, target: { decimalSeconds: "20", durationFrames: 480, fps: FPS }, totalFrames: 384, status: "ready", conflicts: [],
    scenes: [
      scene("scene-a", 1, 0, [[48, "the-vault", "She enters."], [72, "the-vault", "She looks around."], [96, "the-core", "She touches it."]],
        { sequences: [{ title: "Arrival", intention: "She arrives.", firstSlot: 0, slotCount: 2 }, { title: "Contact", intention: "She touches it.", firstSlot: 2, slotCount: 1 }] }),
      scene("scene-b", 2, 216, [[120, "the-core", "Light fills the room."], [48, "the-core", "Quiet."]]),
    ] };
}
const art = (id, kind, key, version, status, content) => ({ id, kind, key, version, status, content, stale: false, findings: [] });
const ARTIFACTS = [art("scenes-1", "film.scenes", "", 1, "accepted", scenePlan()), art("place-v", "film.design.place", "the-vault", 1, "accepted", { locationId: "loc-vault" })];
const preview = () => filmPlanPreview({ artifacts: ARTIFACTS, placeNames: ["The Vault", "The Core"] });

const hex = (n) => n.toString(16).repeat(64);
/* A Film panel's metadata exactly as the projection writes it (`parseFilmPanelMetadata` accepts nothing looser). */
const film = (sceneId, slot, startFrame, durationFrames) => ({ version: 1, timing: "frames", sourceSha256: hex(1), clockSha256: hex(2), castPolicySha256: hex(3), scenePlanSha256: hex(4),
  shotPlanSha256: hex(5), artifactId: "shots-1", sceneId, shotId: `film-shot-${hex(sceneId === "scene-a" ? slot : slot + 8)}`, slot, fps: FPS, startFrame, durationFrames, dialogue: [], coverageLineIds: [] });
const panel = (id, order, sceneNumber, metadata, fields = {}) => ({ id, order, sceneNumber, beat: `Beat ${id}`, sketchPrompt: "", seed: 1, camera: "static", subjectArrows: [], holdSeconds: metadata.durationFrames / FPS,
  film: metadata, plan: { timing: "frames", artifactId: metadata.artifactId, slot: metadata.slot }, art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: "", updatedAt: "", ...fields });
const drawn = (id) => ({ ref: ref(`${id}.png`), runId: `run-${id}`, width: 1184, height: 880 });
const PANELS = [
  panel("a0", 0, 1, film("scene-a", 0, 0, 48), { art: drawn("a0") }),
  panel("a1", 1, 1, film("scene-a", 1, 48, 72), { art: drawn("a1") }),
  panel("a2", 2, 1, film("scene-a", 2, 120, 96), { renderError: "the GPU refused" }),
  panel("b0", 3, 2, film("scene-b", 0, 216, 120)),
  /* Drawn for another version of the plan: the same address, other frames. */
  panel("b1", 4, 2, film("scene-b", 1, 336, 60), { art: drawn("b1") }),
];
const SHOTS = [
  { ...mkShot({ id: "shot-a0", index: 1 }), storyboardPanelId: "a0", keyframe: ref("still-a0.png"), clip: ref("clip-a0.mp4"), status: "completed" },
  { ...mkShot({ id: "shot-b0", index: 2 }), film: film("scene-b", 0, 216, 120), keyframe: ref("still-b0.png"), clip: null, status: "draft" },
  { ...mkShot({ id: "hand", index: 3 }), keyframe: null, clip: null },
];
const SEQUENCE = { sources: [{ id: "src-a0", kind: "video", shotId: "shot-a0" }, { id: "src-gone", kind: "video", shotId: "shot-b0" }], instances: [{ id: "i1", sourceId: "src-a0" }] };

test("the plan reads as ribbons of the Director's scenes, its shots as slots in film order, a story scene's start marked", () => {
  const timeline = filmTimeline({ preview: preview(), panels: PANELS, shots: SHOTS, staleSketchPanelIds: ["a1"], sequence: SEQUENCE });
  assert.equal(timeline.source, "plan");
  assert.deepEqual([timeline.status, timeline.version, timeline.fps, timeline.totalSeconds, timeline.targetSeconds, timeline.fit], ["accepted", 1, FPS, 16, 20, "short"]);
  assert.deepEqual(timeline.ribbons.map((ribbon) => [ribbon.number, ribbon.title, ribbon.startSeconds, ribbon.seconds, ribbon.unitStart, ribbon.boardScene, ribbon.slots.map((slot) => slot.number)]),
    [[1, "Arrival", 0, 5, false, 1, [1, 2]], [2, "Contact", 5, 4, false, 1, [3]], [3, null, 9, 7, true, 2, [4, 5]]]);
  assert.deepEqual(timeline.ribbons.map((ribbon) => [ribbon.id, ribbon.unit]), [["scene-a-scene-1", "scene-a"], ["scene-a-scene-2", "scene-a"], ["scene-b-scene-1", "scene-b"]],
    "each ribbon is a Director's scene by its id; a timing recorded before scene ids reads them from the unit and place");
  assert.deepEqual(timeline.slots.map((slot) => [slot.number, slot.startSeconds, slot.seconds, slot.sceneId, slot.unitId, slot.slot, slot.placeholder.what]),
    [[1, 0, 2, "scene-a-scene-1", "scene-a", 0, "She enters."], [2, 2, 3, "scene-a-scene-1", "scene-a", 1, "She looks around."], [3, 5, 4, "scene-a-scene-2", "scene-a", 2, "She touches it."],
      [4, 9, 5, "scene-b-scene-1", "scene-b", 0, "Light fills the room."], [5, 14, 2, "scene-b-scene-1", "scene-b", 1, "Quiet."]]);
});

test("a slot takes its Film panel only at the plan's own address and frames, its Shot by panel or by the plan's metadata, and counts what it cannot place", () => {
  const timeline = filmTimeline({ preview: preview(), panels: PANELS, shots: SHOTS, staleSketchPanelIds: ["a1"], sequence: SEQUENCE });
  const [one, two, three, four, five] = timeline.slots;
  assert.deepEqual([one.panel?.id, two.panel?.id, three.panel?.id, four.panel?.id, five.panel], ["a0", "a1", "a2", "b0", null], "b1 holds other frames: it lends no sketch");
  assert.deepEqual([one.shot?.id, four.shot?.id, two.shot], ["shot-a0", "shot-b0", null], "a0's Shot by its panel, b0's by the plan's metadata");
  assert.equal(one.planShotId, `film-shot-${hex(0)}`);
  assert.equal(one.key, `film-shot-${hex(0)}`, "keyed by the plan's own shot id once a panel carries it");
  assert.equal(five.key, "scene-b:1");
  assert.deepEqual([timeline.unplacedPanels, timeline.unplacedShots], [1, 1], "the other version's panel and the hand-added Shot are counted, not hidden");
  assert.deepEqual([one.steps, two.steps, three.steps, four.steps, five.steps], [
    { sketch: "done", still: "done", clip: "done", cut: "done" },
    { sketch: "redraw", still: "none", clip: "none", cut: "none" },
    { sketch: "failed", still: "none", clip: "none", cut: "none" },
    { sketch: "none", still: "done", clip: "none", cut: "none" },
    { sketch: "none", still: "none", clip: "none", cut: "none" },
  ]);
  const rendering = filmTimeline({ preview: preview(), panels: PANELS, shots: [{ ...SHOTS[1], status: "rendering" }], sequence: null });
  assert.equal(rendering.slots[3].steps.clip, "working", "a Shot with a still on the GPU is animating");
  assert.equal(filmTimeline({ preview: preview(), panels: PANELS, shots: SHOTS, sequence: null }).slots[0].steps.cut, "none", "no cut, nothing in it");
});

test("the picture upgrades itself: the placeholder, then the sketch, the still and the clip (whose poster is its still)", () => {
  const timeline = filmTimeline({ preview: preview(), panels: PANELS, shots: SHOTS, sequence: null });
  const [one, two, three, four] = timeline.slots;
  assert.deepEqual(filmSlotPicture(one), { kind: "clip", ref: ref("still-a0.png") });
  assert.deepEqual(filmSlotPicture(one, "still"), { kind: "still", ref: ref("still-a0.png") }, "Still shows the still");
  assert.deepEqual(filmSlotPicture(two), { kind: "sketch", ref: ref("a1.png") });
  assert.deepEqual(filmSlotPicture(three), { kind: "placeholder", ref: null }, "a failed sketch leaves the Director's placeholder");
  assert.deepEqual(filmSlotPicture(four), { kind: "still", ref: ref("still-b0.png") }, "a still replaces a missing sketch");
  assert.deepEqual(filmSlotPicture({ panel: null, shot: { keyframe: null, clip: ref("handoff.mp4") } }), { kind: "clip", ref: null }, "a clip with no still of its own has no poster");
});

test("with no plan in hand the board's own panels are the timeline, a ribbon per run of one scene; with neither there is none", () => {
  const hand = (id, order, sceneNumber, holdSeconds) => ({ id, order, sceneNumber, beat: id, holdSeconds, art: null, renderError: null });
  const timeline = filmTimeline({ preview: null, panels: [hand("x", 0, 1, 2), hand("y", 1, 1, 3.5), hand("z", 2, 2, 4)], shots: [] });
  assert.equal(timeline.source, "board");
  assert.deepEqual(timeline.ribbons.map((ribbon) => [ribbon.number, ribbon.timing, ribbon.startSeconds, ribbon.seconds, ribbon.slots.map((slot) => [slot.number, slot.key, slot.startSeconds, slot.seconds])]),
    [[1, "board", 0, 5.5, [[1, "x", 0, 2], [2, "y", 2, 3.5]]], [2, "board", 5.5, 4, [[3, "z", 5.5, 4]]]]);
  assert.equal(timeline.totalSeconds, 9.5);
  assert.equal(filmTimeline({ preview: null, panels: [], shots: SHOTS }), null);
});

test("the playhead holds the shot it has reached, and the ruler keeps six to twelve marks", () => {
  const slots = [{ startSeconds: 0, seconds: 2 }, { startSeconds: 2, seconds: 3 }, { startSeconds: 5, seconds: 4 }];
  assert.deepEqual([0, 1.99, 2, 4.5, 9, 30].map((at) => filmTimelineSlotAt(slots, at)), [0, 0, 1, 1, 2, 2]);
  assert.equal(filmTimelineSlotAt([], 3), -1);
  assert.deepEqual(filmTimelineRuler(16), [0, 2, 4, 6, 8, 10, 12, 14, 16]);
  assert.deepEqual(filmTimelineRuler(180), [0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180]);
  for (const total of [7, 45, 300, 1800]) { const marks = filmTimelineRuler(total).length; assert.ok(marks >= 4 && marks <= 13, `${total}s: ${marks} marks`); }
});

/* ------------------------------------------------------------------ mounted */

function browser(context) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const keys = new Map();
  const oldWindow = globalThis.window;
  globalThis.window = { addEventListener: (name, fn) => keys.set(name, fn), removeEventListener: (name) => keys.delete(name) };
  context.after(() => { if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  return keys;
}
const settle = async (runtime, draw) => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); } return draw(); };

async function mountTimeline(context, { project, artifacts = ARTIFACTS, posts = [] } = {}) {
  const keys = browser(context);
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: [], proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null, artifacts,
    story: { sourceSha: "s", proposal: null, adoption: null, stale: false, adoptedProposal: { binding: {}, roomPassId: null,
      content: { title: "T", outline: "O", characters: [], locations: [{ name: "The Vault", description: "" }, { name: "The Core", description: "" }] } } } } };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname, method = init.method ?? "GET";
    if (method !== "GET") {
      posts.push({ method, path });
      if (method === "POST" && path === `/api/projects/${project.id}/storyboard-board/animatic`) {
        return Response.json({ board: { ...project.storyboardBoard, updatedAt: "after" }, animatic: { ref: ref("animatic.mp4"), createdAt: "", seconds: 16, panelCount: 5, blankPanels: 2, song: null } });
      }
      assert.fail(`no write: ${method} ${path}`);
    }
    if (path === `/api/projects/${project.id}/director`) return Response.json({ ...snapshot, project });
    if (path === `/api/projects/${project.id}/storyboard-board`) return Response.json({ board: project.storyboardBoard, staleSketchPanelIds: ["a1"], staleStillShotIds: [], sketchEngines: null, handEditedPanelIds: [], libraryNames: [] });
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-plan-board", "@/components/timeline/film-timeline"] });
  context.after(() => runtime.dispose());
  const { FilmTimeline } = await runtime.load("@/components/timeline/film-timeline");
  const calls = { shots: [], boards: [], navigate: [] };
  const props = { project, locations: [{ id: "loc-vault", name: "The Vault", image: ref("vault.png") }], characters: [], staleSketchPanelIds: [],
    onSelectShot: (id) => calls.shots.push(id), onNavigate: (stage) => calls.navigate.push(stage), onBoardChanged: (board) => calls.boards.push(board), onProjectChanged() {},
    buildRequest: { id: 3, verb: "approve" } };
  const draw = () => runtime.render(() => ({ type: FilmTimeline, props }), {});
  await settle(runtime, draw);
  return { runtime, draw, calls, keys, posts };
}
const filmProject = (fields = {}) => ({ ...mkProject(SHOTS), id: "film-p", kind: "visual", targetDurationSeconds: 20,
  storyboardBoard: { version: 1, id: "board", title: "Storyboard", panels: PANELS, casting: [], concepts: [], updatedAt: "before" }, ...fields });
const cards = (tree) => renderedNodes(tree, (node) => node.props?.["data-film-cards"] !== undefined)[0];
const monitor = (tree) => flat(renderedNodes(tree, (node) => node.props?.["data-film-monitor"] !== undefined)[0]);

test("mounted, the board is a strip of the film: ribbons over slots, each slot its picture, and choosing a slot chooses its card", async (context) => {
  const { draw, calls } = await mountTimeline(context, { project: filmProject() });
  let tree = draw();
  assert.equal(renderedNodes(tree, (node) => node.props?.["data-film-timeline"] !== undefined)[0].props["data-film-timeline"], "plan");
  assert.deepEqual(renderedNodes(tree, (node) => node.props?.["data-film-ribbon"] !== undefined).map((node) => flat(node)), ["01 Arrival 0:05 · 2 shots", "02 Contact 0:04 · 1 shot", "03 Scene 3 0:07 · 2 shots"]);
  assert.deepEqual(renderedNodes(tree, (node) => node.props?.["data-film-ribbon"] !== undefined).map((node) => node.props["data-film-scene-id"]), ["scene-a-scene-1", "scene-a-scene-2", "scene-b-scene-1"]);
  const slots = renderedNodes(tree, (node) => node.props?.["data-film-slot"] !== undefined);
  assert.equal(slots.length, 5);
  assert.deepEqual(slots.map((slot) => renderedNodes(slot, (node) => node.props?.["data-film-picture"] !== undefined)[0].props["data-film-picture"]), ["clip", "sketch", "placeholder", "still", "placeholder"]);
  assert.match(slots[1].props["aria-label"], /^Shot 2, Beat a1, 3 s\. Sketch redraw · Still not yet · Clip not yet · In the cut not yet$/);
  assert.match(flat(renderedNodes(tree, (node) => node.type === "header")[0]), /Plan v1 · accepted 0:16 of your 0:20 silent · no song/);

  assert.equal(cards(tree).props["data-film-cards"], 1, "the first scene's cards under the strip");
  await clickRendered(slots[3]);
  tree = draw();
  assert.equal(cards(tree).props["data-film-cards"], 3, "choosing a slot in another scene shows that scene's cards");
  const chosen = renderedNodes(cards(tree), (node) => node.props?.["data-selected"] === true);
  assert.equal(chosen.length, 1);
  assert.match(flat(chosen[0]), /^04 5 s still The Core Beat b0 Light fills the room\./, "and its card is the chosen one, its still in place of the placeholder");
  assert.deepEqual(calls.shots, ["shot-b0"], "a built slot chooses its Shot for the workspace");
  assert.match(monitor(tree), /^04 Beat b0 Scene 3 · 5 s · still/, "the monitor holds the chosen picture");
  await clickRendered(renderedButton(chosen[0], "Its still, on Still →"));
  assert.deepEqual(calls.navigate, ["still"]);

  await clickRendered(renderedNodes(draw(), (node) => node.props?.["data-film-ribbon"] === 2)[0]);
  tree = draw();
  assert.equal(cards(tree).props["data-film-cards"], 2);
  assert.match(monitor(tree), /^03 Beat a2 Contact · 4 s · the Director's placeholder/);
});

test("mounted, Play and Space hold each picture for its length from the playhead", async (context) => {
  const { draw, keys } = await mountTimeline(context, { project: filmProject() });
  assert.ok(renderedButton(draw(), "▶ Play"));
  await clickRendered(renderedNodes(draw(), (node) => node.props?.["data-film-slot"] === 4)[0]);
  assert.equal(renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Playhead")[0].props.value, 9, "choosing a slot moves the playhead to its start");
  let prevented = 0;
  keys.get("keydown")({ key: " ", target: { isContentEditable: false, closest: () => null }, preventDefault: () => { prevented += 1; } });
  assert.ok(renderedButton(draw(), "❚❚ Pause"), "Space plays");
  assert.equal(prevented, 1);
  keys.get("keydown")({ key: " ", target: { isContentEditable: false, closest: (selector) => selector.includes("textarea") ? {} : null }, preventDefault: () => { prevented += 1; } });
  assert.equal(prevented, 1, "never while typing");
  await clickRendered(renderedButton(draw(), "❚❚ Pause"));
  assert.ok(renderedButton(draw(), "▶ Play"));
});

test("mounted, a Film board's tools are the board's own: no hand reorder, the build panel takes the card's press, each scene's cast and setting from its header, the MP4 from the menu", async (context) => {
  const posts = [];
  const project = filmProject();
  const { draw, calls } = await mountTimeline(context, { project, posts });
  const tree = draw();
  const buttons = renderedNodes(tree, (node) => node.type === "button").map((node) => node.props.title ?? flat(node));
  for (const refused of ["Move this panel earlier", "Move this panel later", "Delete this panel", "Add panel"]) assert.ok(!buttons.includes(refused), `${refused} is not offered on a Film board`);
  const leaf = (name) => renderedNodes(tree, (node) => node.props?.component === `@/components/storyboard/${name}`);
  assert.deepEqual(leaf("storyboard-build-panel:StoryboardBuildPanel").map((node) => node.props.request), [{ id: 3, verb: "approve" }], "the card's press reaches the board's build panel");
  assert.equal(leaf("storyboard-sketch-pass:StoryboardSketchPass").length, 1, "the sketch pass is a Board tool");
  assert.match(flat(renderedNodes(tree, (node) => node.type === "details" && /Board tools/.test(flat(node)))[0]),
    /Sketch the board GPU 3 not drawn · about 1 min Each shot's sketch is its plan, drawn in the board's medium over its place's picture where the place has one\. The still is drafted from the place picture; this sketch is the plan\./);
  /* Draw sketches is on the Board itself (issue #255), the same sketch pass as the Board tools' box. */
  const drawAll = renderedNodes(tree, (node) => node.type === "button" && node.props["data-draw-sketches"] !== undefined);
  assert.deepEqual(drawAll.map((node) => [flat(node), node.props["data-draw-sketches"]]), [["Draw 3 sketches · GPU", 3]]);
  /* Under the chosen card, its own sketch's press and line, never a dead "No sketch drawn yet". */
  const own = leaf("film-panel-sketch:FilmPanelSketch");
  assert.equal(own.length, 1, "the chosen card only");
  assert.equal(own[0].props.picture, false, "the card shows the picture; the footer holds the press");
  assert.equal(leaf("storyboard-sketch-engine-picker:StoryboardSketchEnginePicker").length, 1);
  assert.equal(leaf("storyboard-sheet-editor:StoryboardSheetEditor").length, 1);
  const cast = leaf("storyboard-scene-cast:StoryboardSceneCast"), setting = leaf("storyboard-scene-setting:StoryboardSceneSetting");
  assert.deepEqual([cast.map((node) => node.props.sceneNumber), setting.map((node) => node.props.sceneNumber)], [[1], [1]], "the chosen scene's band");
  assert.match(flat(cards(tree)), /Kept for the whole scene of your story this belongs to: scenes 1–2 here\./, "and the popover says it reaches both of the Director's scenes in it");
  assert.match(flat(renderedNodes(tree, (node) => node.props?.["aria-label"] === "What the marks mean" && node.type === "div")[0]), /the camera moves.*something in the shot moves/);

  await clickRendered(renderedButton(draw(), "Render the animatic as an MP4 · CPU"));
  assert.deepEqual(posts, [{ method: "POST", path: "/api/projects/film-p/storyboard-board/animatic" }], "the animatic's own render, and no other write");
  assert.equal(calls.boards.at(-1).updatedAt, "after");
  assert.match(flat(draw()), /Rendered 0:16\.0; 2 unsketched panels shown as a blank card\./);
  assert.match(flat(draw()), /1 panel on the board was drawn for another version of the plan/);
});

test("mounted, with nothing planned the timeline says where the film will appear", async (context) => {
  const { draw } = await mountTimeline(context, { project: { ...mkProject([]), id: "film-p", kind: "visual", storyboardBoard: null }, artifacts: [] });
  const section = renderedNodes(draw(), (node) => node.props?.["data-film-timeline"] !== undefined)[0];
  assert.equal(section.props["data-film-timeline"], "empty");
  assert.match(flat(section), /Your scenes and shots appear here once you accept the timing/);
});

test("the hand board keeps earlier, later, delete and Add panel on a hand board, and offers none of them on a Film board, whose approval refuses a hand reorder", async (t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("rendering the board fetches nothing here"));
  /* The board owns its record from its first paint, so each board is a fresh mount. */
  const titles = async (panels) => {
    const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-board"] });
    t.after(() => runtime.dispose());
    const { StoryboardBoard } = await runtime.load("@/components/storyboard/storyboard-board");
    const tree = runtime.render(StoryboardBoard, { project: { ...mkProject([]), storyboardBoard: { version: 1, id: "board", title: "Storyboard", panels, casting: [], concepts: [], updatedAt: "t" } }, onProjectChanged() {} });
    return renderedNodes(tree, (node) => node.type === "button").map((node) => node.props.title ?? flat(node));
  };
  const hand = PANELS.slice(0, 2).map(({ film: _film, plan: _plan, ...rest }) => rest);
  const handButtons = await titles(hand);
  for (const offered of ["Move this panel earlier", "Move this panel later", "Delete this panel", "Add panel"]) assert.ok(handButtons.includes(offered), `a hand board keeps ${offered}`);
  /* A Film panel is one carrying the plan's frame metadata (`hasFilmBoardPanels`); its visual plan is not needed here. */
  const filmButtons = await titles(PANELS.slice(0, 2).map(({ plan: _plan, ...rest }) => rest));
  for (const refused of ["Move this panel earlier", "Move this panel later", "Delete this panel", "Add panel"]) assert.ok(!filmButtons.includes(refused), `a Film board does not offer ${refused}`);
});
