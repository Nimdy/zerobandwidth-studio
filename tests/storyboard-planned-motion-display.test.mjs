/**
 * A DIRECTOR PANEL'S PLANNED MOVE, DRAWN (2026-09-25).
 *
 * A Director panel keeps `camera: "static"` and no arrows on purpose, and plans
 * its travel in `plan.motion`, which the build turns into the clip. Every
 * surface that drew a panel read only the panel's own camera and arrows, so a
 * board whose clips all travel showed no camera anywhere and captioned every
 * panel "static", and the panel editor offered a camera select that reached no
 * clip. Held here, by behaviour:
 *
 *   - the board draws what the clip is written with, through the build's own
 *     trust rule, including the panels whose words a person edited;
 *   - the red mark sits at the plan's placement and takes no direction;
 *   - nothing is written, and writing the move into the panel instead would
 *     move the board's approval;
 *   - the grid, the sheet, the panel editor and the Director's motion table
 *     all draw it, and neither of the two editing surfaces offers a camera the
 *     clip does not read.
 */
import { register } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAST_NAME, design, spec, timing } from "./fixtures/director-design-fixtures.mjs";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";

/* The panel route imports "next/server", which resolves as "next/server.js" under plain Node (as in camera-destination-reaches-the-clip-text). */
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const store = await import("@/lib/projects/store");
const { PATCH: patchPanel } = await import("../app/api/projects/[projectId]/storyboard-board/panels/[panelId]/route.ts");
const compose = await import("@/lib/projects/planning/compose-panel");
const motion = await import("@/lib/projects/planning/director-motion");
const shotPlan = await import("@/lib/projects/storyboard-shot-plan");
const types = await import("@/lib/projects/storyboard-board-types");
const geometry = await import("@/lib/projects/storyboard-arrow-geometry");
const approval = await import("@/lib/projects/board-approval");

const CHARACTERS = [{ id: "char-zero", name: CAST_NAME }];
const NAMES = CHARACTERS.map((character) => character.name);

/** The Director's composed panel input, with the plan's motion as the shots projection records it. */
function directorInput({ fields = {}, planned = null, plan = {} } = {}) {
  const result = compose.composeDirectorPanel({
    spec: spec(fields),
    design: design(),
    timing: timing(),
    artifactId: "artifact-1",
    runSeed: 7,
    mode: "director",
    castNames: [CAST_NAME],
  });
  assert.equal(result.ok, true, result.ok ? "" : JSON.stringify(result.errors));
  return { ...result.panel, plan: { ...result.panel.plan, ...(planned ? { motion: planned } : {}), lane: "i2v", ...plan } };
}

/** A panel as the Director composes it, as it sits on a board. */
function plannedPanel(id, order, options = {}) {
  return {
    subjectArrows: [],
    art: null,
    artRunId: null,
    lastRunId: null,
    renderError: null,
    createdAt: "2026-09-25T00:00:00.000Z",
    updatedAt: "2026-09-25T00:00:00.000Z",
    ...directorInput(options),
    id,
    order,
  };
}

const castAt = (placement, head = "three-quarter-right") => ({
  presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" },
  frame: { kind: "size", size: "medium" },
  placement,
  head,
  gazeTarget: "the payphone",
  words: "He waits under the canopy, the pumps behind him.",
});

const TURNS = { subject: "he turns slowly toward the payphone", envStems: ["the sodium lamps flicker"], move: "push-in", destination: "the payphone", layers: ["drums"] };

const P = {
  pushIn: plannedPanel("push-in", 0, { fields: castAt("left"), planned: TURNS }),
  /* Nobody in shot: the subject line is the one the clip leaves out. */
  pullBack: plannedPanel("pull-back", 1, { planned: { subject: "a figure walks in", envStems: [], move: "pull-back", destination: "the pumps", layers: [] } }),
  noDestination: plannedPanel("no-destination", 2, { fields: castAt("right"), planned: { subject: "he breathes out slowly", envStems: [], move: "push-in", destination: null, layers: [] } }),
  forbidden: plannedPanel("forbidden", 3, { fields: castAt("centre"), planned: { subject: "the camera holds perfectly still on him", envStems: [], move: "push-in", destination: "the payphone", layers: [] } }),
  named: plannedPanel("named", 4, { fields: castAt("centre"), planned: { subject: `${CAST_NAME} turns toward the pumps`, envStems: [], move: "pull-back", destination: "the pumps", layers: [] } }),
  /* The store stamped an edit to the words: the build moves this panel by its own fields. */
  wordsEdited: plannedPanel("words-edited", 5, { fields: castAt("left"), planned: TURNS, plan: { artistEdits: ["sketchPrompt"] } }),
};
/* Words changed through a writer that stamped nothing: only the server's hash can tell. */
P.hashEdited = { ...plannedPanel("hash-edited", 6, { fields: castAt("left"), planned: TURNS }), sketchPrompt: "A man by the pumps, his own way." };
const HAND = {
  id: "hand", order: 7, sceneNumber: 1, beat: "Arrival", sketchPrompt: "A man walks onto the forecourt.", seed: 5,
  camera: "push-in", holdSeconds: 4, subjectArrows: [{ id: "arrow-1", from: { x: 0.2, y: 0.6 }, to: { x: 0.5, y: 0.6 }, note: "" }],
  art: null, artRunId: null, lastRunId: null, renderError: null,
  createdAt: "2026-09-25T00:00:00.000Z", updatedAt: "2026-09-25T00:00:00.000Z",
};

function boardOf(panels) {
  return { version: 1, title: "Board", panels, casting: [], sceneCast: [], styleContract: null };
}

const ALL = [P.pushIn, P.pullBack, P.noDestination, P.forbidden, P.named, P.wordsEdited, P.hashEdited, HAND];

test("the board's arrows are the clip's move: the display and the build read one plan by one rule", () => {
  const handEditedPanelIds = compose.storyboardHandEditedPanelIds(ALL);
  assert.deepEqual(handEditedPanelIds, ["words-edited", "hash-edited"], "the fixture: the server's hash finds both edits");
  const built = shotPlan.planStoryboardShots({ board: boardOf(ALL), characters: CHARACTERS, handEditedPanelIds });
  const display = (panel) => motion.storyboardPanelMotionDisplay(panel, { names: NAMES, handEditedPanelIds, next: motion.storyboardNextPanel(ALL, panel) });
  for (const panel of ALL.filter((entry) => entry.plan)) {
    const shown = display(panel);
    const clip = built.shots.find((shot) => shot.panelId === panel.id).motionPrompt;
    assert.equal(/The view pushes slowly in/.test(clip), shown.camera === "push-in", `${panel.id}: blue push-in arrows iff the clip pushes in`);
    assert.equal(/The view pulls slowly back/.test(clip), shown.camera === "pull-back", `${panel.id}: blue pull-back arrows iff the clip pulls back`);
    const said = clip.toLowerCase().includes(panel.plan.motion.subject.toLowerCase());
    assert.equal(shown.plannedMark.length > 0, said, `${panel.id}: a red mark iff the clip says the subject's action`);
    if (shown.source === "plan") assert.equal(shown.clipText, clip, `${panel.id}: the words under the panel are the clip's words`);
  }
  /* Absolute, so a change to the shared rule cannot pass by moving both sides together. */
  const summary = Object.fromEntries(ALL.map((panel) => {
    const shown = display(panel);
    return [panel.id, [shown.source, shown.camera, shown.target, shown.plannedMark.map((arrow) => arrow.from.x)[0] ?? null]];
  }));
  assert.deepEqual(summary, {
    "push-in": ["plan", "push-in", "the payphone", 0.25],
    "pull-back": ["plan", "pull-back", "the pumps", null],
    "no-destination": ["plan", "static", null, 0.75],
    forbidden: ["plan", "push-in", "the payphone", null],
    named: ["plan", "pull-back", "the pumps", null],
    "words-edited": ["panel", "static", null, null],
    "hash-edited": ["panel", "static", null, null],
    hand: ["panel", "push-in", null, null],
  });
  for (const id of ["words-edited", "hash-edited"]) {
    assert.doesNotMatch(built.shots.find((shot) => shot.panelId === id).motionPrompt, /The view/, `${id}: the artist's words, so no planned camera sentence`);
  }
  assert.equal(
    display(P.pushIn).clipText,
    "He turns slowly toward the payphone. The sodium lamps flicker. The view pushes slowly in toward the payphone.",
  );
  /* A hand panel's arrows and move pass through untouched; its motion line shows as it always did. */
  assert.equal(display(HAND).subjectArrows, HAND.subjectArrows);
  assert.equal(display(HAND).clipText, null);
  /*
   * Without the server's list (the browser cannot hash), the store's own mark
   * still demotes a stamped edit, and only the unstamped one reads as planned:
   * which is why the board GET now returns the list.
   */
  assert.equal(motion.storyboardPanelMotionDisplay(P.wordsEdited, { names: NAMES }).source, "panel");
  assert.equal(motion.storyboardPanelMotionDisplay(P.hashEdited, { names: NAMES }).camera, "push-in");
});

test("the red mark sits at the plan's placement, points both ways, and takes nothing from the head", () => {
  const at = (placement, head) => motion.storyboardPanelMotionDisplay(
    plannedPanel(`at-${placement}-${head}`, 0, { fields: castAt(placement, head), planned: TURNS }),
    { names: NAMES },
  ).plannedMark;
  for (const [placement, x] of [["left", 0.25], ["right", 0.75], ["centre", 0.5], ["unset", 0.5]]) {
    const [a, b] = at(placement, "three-quarter-right");
    assert.deepEqual(a.from, { x, y: 0.5 }, `${placement}: centred on the placement`);
    assert.deepEqual(b.from, a.from, "both halves start at the subject");
    assert.equal(a.to.y, a.from.y);
    assert.equal(b.to.y, b.from.y);
    assert.ok(Math.abs((a.to.x - a.from.x) + (b.to.x - b.from.x)) < 1e-12, "the two halves mirror each other");
    assert.ok(a.to.x !== a.from.x, "the mark has length");
    for (const half of [a, b]) assert.ok(geometry.storyboardArrowGeometry(half), "the overlay can draw it");
    assert.equal(a.note, "He turns slowly toward the payphone.", "the mark carries the clip's own sentence");
  }
  /* The plan's head disagreed with two of four opened sketches, so no direction is read from it. */
  assert.deepEqual(at("left", "profile-left"), at("left", "profile-right"));
});

test("deriving and drawing the planned move writes nothing, and writing it into the panel would move the approval", async (context) => {
  context.mock.method(globalThis, "fetch", () => assert.fail("drawing a board must not call an API"));
  const freeze = (value) => {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const inner of Object.values(value)) freeze(inner);
    }
    return value;
  };
  const planned = [P.pushIn, P.pullBack, P.noDestination, P.forbidden, P.named].map((panel) => structuredClone(panel));
  const board = freeze(boardOf(planned));
  const project = freeze({ ...mkProject([]), storyboardBoard: board });
  const sha = approval.storyboardBoardContentSha256(project);
  const shots = JSON.stringify(shotPlan.planStoryboardShots({ board, characters: CHARACTERS }).shots);

  /* Frozen all the way down, so any write on these paths throws. */
  const displays = board.panels.map((panel) => motion.storyboardPanelMotionDisplay(panel, { names: NAMES }));
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-sheet"] });
  const { StoryboardSheet } = await runtime.load("@/components/storyboard/storyboard-sheet");
  runtime.render(StoryboardSheet, { project, board, characters: CHARACTERS });

  assert.equal(approval.storyboardBoardContentSha256(project), sha);
  assert.equal(JSON.stringify(shotPlan.planStoryboardShots({ board, characters: CHARACTERS }).shots), shots, "no shot's prompt or clip words moved");
  assert.ok(board.panels.every((panel) => panel.camera === "static" && panel.subjectArrows.length === 0));

  /* WHY THE MOVE IS DERIVED AND NEVER STORED: the panel's camera and arrows are approval content. */
  const withCamera = { ...project, storyboardBoard: { ...board, panels: board.panels.map((panel, index) => ({ ...panel, camera: displays[index].camera })) } };
  assert.notEqual(approval.storyboardBoardContentSha256(withCamera), sha, "storing the planned camera would unapprove the board");
  const withArrows = { ...project, storyboardBoard: { ...board, panels: board.panels.map((panel, index) => ({ ...panel, subjectArrows: displays[index].plannedMark })) } };
  assert.notEqual(approval.storyboardBoardContentSha256(withArrows), sha, "storing the red mark would unapprove the board");
});

test("the caption names the clip's move and where the view travels; a hand panel's caption is unchanged", () => {
  const pushIn = motion.storyboardPanelMotionDisplay(P.pushIn, { names: NAMES });
  assert.equal(types.storyboardPanelCaption(P.pushIn, pushIn.camera), `#1 ${P.pushIn.beat} | slow push-in`);
  assert.equal(types.storyboardPanelCaption(P.pushIn), `#1 ${P.pushIn.beat} | static`, "the stored field reads as it always did");
  assert.equal(motion.storyboardPanelMotionCaption(P.pushIn, pushIn), `#1 ${P.pushIn.beat} | slow push-in toward the payphone`);
  const pullBack = motion.storyboardPanelMotionDisplay(P.pullBack, { names: NAMES });
  assert.equal(motion.storyboardPanelMotionCaption(P.pullBack, pullBack), `#2 ${P.pullBack.beat} | slow pull-back from the pumps`);
  const still = motion.storyboardPanelMotionDisplay(P.noDestination, { names: NAMES });
  assert.equal(motion.storyboardPanelMotionCaption(P.noDestination, still), `#3 ${P.noDestination.beat} | static`);
  const hand = motion.storyboardPanelMotionDisplay(HAND, { names: NAMES });
  assert.equal(motion.storyboardPanelMotionCaption(HAND, hand), types.storyboardPanelCaption(HAND));
});

const overlaysIn = (tree) => renderedNodes(tree, (node) => String(node.props.component).endsWith(":StoryboardArrowOverlay"));

test("the sheet draws each Director panel's planned move and prints the clip's words under it", async (context) => {
  context.mock.method(globalThis, "fetch", () => assert.fail("the sheet reads; it never calls an API"));
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-sheet"] });
  const { StoryboardSheet } = await runtime.load("@/components/storyboard/storyboard-sheet");
  const board = boardOf([P.pushIn, P.pullBack, P.wordsEdited, HAND]);
  const tree = runtime.render(StoryboardSheet, { project: mkProject([]), board, characters: CHARACTERS });
  const overlays = overlaysIn(tree);
  assert.deepEqual(overlays.map((node) => node.props.camera), ["push-in", "pull-back", "static", "push-in"]);
  assert.deepEqual(overlays[0].props.subjectArrows.map((arrow) => arrow.id), ["plan-subject-a", "plan-subject-b"]);
  assert.deepEqual(overlays[1].props.subjectArrows, [], "nobody in shot: no mark");
  assert.deepEqual(overlays[3].props.subjectArrows, HAND.subjectArrows);
  assert.match(renderedText(tree), /He turns slowly toward the payphone\. The sodium lamps flicker\. The view pushes slowly in toward the payphone\./);
});

test("the board grid draws the planned move, captions it, and keys the red mark", async (context) => {
  context.mock.method(globalThis, "fetch", () => assert.fail("reading the board must not call an API"));
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-board"] });
  const { StoryboardBoard } = await runtime.load("@/components/storyboard/storyboard-board");
  const project = { ...mkProject([]), storyboardBoard: boardOf([P.pushIn, P.pullBack, P.noDestination, HAND]) };
  const tree = runtime.render(StoryboardBoard, { project, onProjectChanged() {} });
  assert.deepEqual(overlaysIn(tree).map((node) => node.props.camera), ["push-in", "pull-back", "static", "push-in"]);
  const copy = renderedText(tree);
  assert.match(copy, new RegExp(`#1 ${P.pushIn.beat} \\| slow push-in toward the payphone`));
  assert.match(copy, new RegExp(`#2 ${P.pullBack.beat} \\| slow pull-back from the pumps`));
  assert.match(copy, /#8 Arrival \| slow push-in/, "a hand panel captions as it always did");
  assert.match(copy, /The view pushes slowly in toward the payphone\./, "the clip's words sit under the panel");
  assert.match(copy, /the Director planned a movement here/);
});

test("the animatic holds each Director panel with its planned move", async (context) => {
  context.mock.method(globalThis, "fetch", () => assert.fail("watching the animatic must not call an API"));
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-animatic"] });
  const { StoryboardAnimatic } = await runtime.load("@/components/storyboard/storyboard-animatic");
  const props = {
    projectId: "p", project: mkProject([]), board: boardOf([P.pushIn, HAND]), motionNames: NAMES,
    onSelectPanel() {}, onBoardChanged() {}, onProjectChanged() {},
  };
  const watch = renderedNodes(runtime.render(StoryboardAnimatic, props), (node) => node.type === "button" && /Watch/.test(renderedText(node)))[0];
  await clickRendered(watch);
  const tree = runtime.render(StoryboardAnimatic, props);
  const [overlay] = overlaysIn(tree);
  assert.equal(overlay.props.camera, "push-in", "the first held panel is the Director's push-in");
  assert.deepEqual(overlay.props.subjectArrows.map((arrow) => arrow.id), ["plan-subject-a", "plan-subject-b"]);
  assert.match(renderedText(tree), /#1 The forecourt at night \| slow push-in toward the payphone/);
});

/* The PATCH the editor sends answered by an echo, or by `respond` (the real route, below). */
async function editor(context, panel, respond = null) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push(JSON.parse(options.body));
    if (respond) return respond(url, options);
    return Response.json({ panel: { ...panel, ...requests.at(-1) }, board: null });
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-panel-editor"] });
  const { StoryboardPanelEditor } = await runtime.load("@/components/storyboard/storyboard-panel-editor");
  const render = () => runtime.render(StoryboardPanelEditor, {
    projectId: "project", panel, styleContract: null, sketchFidelity: "drawn", sketchMedium: "graphite", sceneSetting: "",
    motionNames: NAMES, onClose() {}, onBoardChanged() {}, onPanelSettled() {},
  });
  const cameraSelect = (tree) => renderedNodes(tree, (node) => node.type === "select" && node.props.id === "storyboard-camera")[0];
  const words = (tree) => renderedNodes(tree, (node) => node.props.id === "storyboard-sketch-prompt")[0];
  return { render, requests, cameraSelect, words };
}

test("the panel editor shows a Director panel's planned move and offers no camera the clip will not read", async (context) => {
  const e = await editor(context, P.pushIn);
  let tree = e.render();
  const [overlay] = overlaysIn(tree);
  assert.equal(overlay.props.camera, "push-in");
  assert.deepEqual(overlay.props.subjectArrows.map((arrow) => arrow.id), ["plan-subject-a", "plan-subject-b"]);
  assert.equal(e.cameraSelect(tree).props.value, "push-in");
  assert.equal(e.cameraSelect(tree).props.disabled, true, "the plan writes this clip, so the select is read-only");
  const copy = renderedText(tree);
  assert.doesNotMatch(copy, /Adds the camera instruction to the clip prompt/, "that promise is false while the plan writes the clip");
  assert.match(copy, /Planned by the Director: slow push-in toward the payphone\./);
  assert.match(copy, /He turns slowly toward the payphone\. The sodium lamps flicker\. The view pushes slowly in toward the payphone\./);

  /* The artist's own words take the panel over: the select opens, and says what is given up. */
  e.words(tree).props.onChange({ target: { value: "A man by the pumps, in my words." } });
  tree = e.render();
  assert.equal(e.cameraSelect(tree).props.disabled, false);
  assert.equal(e.cameraSelect(tree).props.value, "static", "the panel's own camera, which is what the clip reads from then on");
  assert.match(renderedText(tree), /Once you save these words the panel is yours/);
  e.cameraSelect(tree).props.onChange({ target: { value: "pull-back" } });
  /* ...and giving the words back returns the clip to the plan, so the camera chosen meanwhile is not written. */
  e.words(e.render()).props.onChange({ target: { value: P.pushIn.sketchPrompt } });
  tree = e.render();
  assert.equal(e.cameraSelect(tree).props.disabled, true);
  await clickRendered(renderedButton(tree, "Save panel"));
  assert.equal(e.requests.length, 1);
  assert.equal(e.requests[0].camera, "static", "a camera the clip will not read is never stored");
});

test("a hand panel's editor keeps its camera select and its clip promise", async (context) => {
  const e = await editor(context, HAND);
  const tree = e.render();
  assert.equal(e.cameraSelect(tree).props.disabled, false);
  assert.equal(e.cameraSelect(tree).props.value, "push-in");
  assert.deepEqual(overlaysIn(tree)[0].props.subjectArrows, HAND.subjectArrows, "no planned mark on a hand panel");
  assert.match(renderedText(tree), /Adds the camera instruction to the clip prompt/);
});

test("the Director's motion table shows the planned move read-only instead of a camera that reaches no clip", async (context) => {
  context.mock.method(globalThis, "fetch", () => assert.fail("reading the motion table must not call an API"));
  const runtime = await componentRuntime();
  const { GuidedTable } = await runtime.load("@/components/guided/guided-table");
  const shots = [
    { ...mkShot({ id: "planned-shot", index: 1 }), storyboardPanelId: P.pushIn.id },
    { ...mkShot({ id: "hand-shot", index: 2 }), storyboardPanelId: HAND.id },
  ];
  const project = { ...mkProject(shots), storyboardBoard: boardOf([P.pushIn, HAND]) };
  const tree = runtime.render(GuidedTable, {
    project, characters: CHARACTERS, stage: { table: "animate" },
    renderVerbs: { busy: null, watch: null }, onProjectUpdated() {}, onOpenWorkshop() {},
  });
  const select = (id) => renderedNodes(tree, (node) => node.type === "select" && node.props.id === `camera-${id}`)[0];
  assert.equal(select("planned-shot").props.value, "push-in");
  assert.equal(select("planned-shot").props.disabled, true);
  assert.match(select("planned-shot").props.title, /Planned by the Director: slow push-in toward the payphone\./);
  const [plannedLine] = renderedNodes(tree, (node) => node.type === "input" && node.props.value === motion.storyboardPanelMotionDisplay(P.pushIn, { names: NAMES }).clipText);
  assert.ok(plannedLine, "the motion line shows the clip's words from the plan");
  assert.equal(plannedLine.props.disabled, true);
  assert.equal(select("hand-shot").props.value, "push-in");
  assert.equal(select("hand-shot").props.disabled, false, "a hand panel's camera still writes its clip");
});

/*
 * THE EDITOR DECIDES WHO WRITES THE CLIP AS THE STORE WILL STORE THE WORDS
 * (review 2026-09-25). `updateStoryboardPanel` trims the sketch words, so a
 * trailing space saves as the Director's words exactly: no edit is recorded
 * and the plan keeps writing the clip. The editor compared untrimmed, so that
 * one space unlocked the camera select, and the camera picked there was saved
 * onto a panel whose clip never reads it -- stamping "camera" as an artist
 * edit, which moves the approval and makes a recompose ask for confirmation.
 * Through the real route and store, in the test sandbox.
 */
test("a whitespace-only change to a Director panel's words keeps the camera read-only and writes no camera", async (context) => {
  const project = await store.createProject({ name: "Planned move, trailing space" });
  const board = await store.createStoryboardBoard(project.id, "Board");
  const input = directorInput({ fields: castAt("left"), planned: TURNS });
  const written = await store.replaceStoryboardSection(project.id, input.sceneNumber ?? 1, [input], board.updatedAt);
  const [panel] = written.panels;
  assert.equal(motion.storyboardPanelMotionDisplay(panel, { names: NAMES }).source, "plan", "the fixture: a panel the plan writes");
  assert.equal(panel.camera, "static");
  const e = await editor(context, panel, (url, options) => {
    const [, projectId, panelId] = /\/api\/projects\/([^/]+)\/storyboard-board\/panels\/([^/?]+)$/.exec(String(url));
    return patchPanel(
      new Request("http://test", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: options.body }),
      { params: Promise.resolve({ projectId: decodeURIComponent(projectId), panelId: decodeURIComponent(panelId) }) },
    );
  });

  let tree = e.render();
  e.words(tree).props.onChange({ target: { value: `${panel.sketchPrompt}  ` } });
  tree = e.render();
  assert.equal(e.cameraSelect(tree).props.disabled, true, "the words save as the Director's, so the plan still writes the clip");
  assert.equal(e.cameraSelect(tree).props.value, "push-in", "still showing the planned move");
  assert.doesNotMatch(renderedText(tree), /Once you save these words the panel is yours/, "saving these words gives up nothing");
  /* Even a change that reached the select is not written. */
  e.cameraSelect(tree).props.onChange({ target: { value: "pull-back" } });
  await clickRendered(renderedButton(e.render(), "Save panel"));
  assert.equal(e.requests.length, 1);
  assert.equal(e.requests[0].camera, panel.camera, "a camera the clip will not read is never sent");

  const stored = (await store.getStoryboardBoard(project.id)).panels.find((entry) => entry.id === panel.id);
  assert.equal(stored.sketchPrompt, panel.sketchPrompt, "the store trimmed the words back to the Director's");
  assert.equal(stored.camera, "static");
  assert.deepEqual(stored.plan.artistEdits ?? [], [], "no edit is recorded on the plan, so the panel is not artist-touched");
  assert.equal(compose.storyboardPanelArtistTouched(stored), false);
  assert.equal(compose.storyboardPanelArtistEdited(stored), false);
  const built = shotPlan.planStoryboardShots({ board: boardOf([stored]), characters: CHARACTERS }).shots[0];
  assert.equal(built.motionPrompt, motion.storyboardPanelMotionDisplay(P.pushIn, { names: NAMES }).clipText, "the clip is still the plan's");
});

/*
 * WHAT A RED ARROW REACHES ON A PANEL THE PLAN WRITES, and the editor's copy
 * worded from it (review 2026-09-25). The clip's words come from the plan and
 * take no arrow; the KEYFRAME composer still reads the panel's arrows, so one
 * arrow on a panel with someone in it places them where it starts. The copy
 * said the arrows "do not change this panel's clip" and "do not reach it",
 * which left an artist believing an arrow does nothing while it changed the
 * built shot's keyframe words. If the build ever stops reading the arrows
 * there, the first half fails and the copy has to change with it.
 */
test("a red arrow on a Director panel reaches the keyframe words and not the clip's, and the editor says so", async (context) => {
  const arrow = { id: "drawn-1", from: { x: 0.2, y: 0.6 }, to: { x: 0.6, y: 0.6 }, note: "" };
  const shotOf = (panel) => shotPlan.planStoryboardShots({ board: boardOf([panel]), characters: CHARACTERS }).shots[0];
  const bare = shotOf(P.pushIn);
  const one = shotOf({ ...P.pushIn, subjectArrows: [arrow] });
  assert.equal(one.motionPrompt, bare.motionPrompt, "the clip's words are the plan's, arrow or not");
  assert.notEqual(one.prompt, bare.prompt, "the keyframe words take the arrow");
  assert.match(one.prompt, /At this first moment the man is at the left of the frame, turned toward the right/);
  assert.doesNotMatch(bare.prompt, /At this first moment/);
  /* Only a lone arrow, and only with someone in the panel. */
  assert.equal(shotOf({ ...P.pushIn, subjectArrows: [arrow, { ...arrow, id: "drawn-2" }] }).prompt, bare.prompt, "two arrows: no placement");
  assert.equal(shotOf({ ...P.pullBack, subjectArrows: [arrow] }).prompt, shotOf(P.pullBack).prompt, "nobody in the panel: no placement");

  const e = await editor(context, P.pushIn);
  const copy = renderedText(e.render()).replace(/\s+/g, " ");
  assert.doesNotMatch(copy, /do not change this panel’s clip/, "an arrow does change the shot, through its keyframe");
  assert.doesNotMatch(copy, /motion line and arrows here do not reach it\./);
  assert.match(copy, /arrows you draw here do not change the clip’s words/);
  assert.match(copy, /A red arrow still reaches the keyframe when it is the only one and someone is in the panel/);
  assert.match(copy, /a lone red arrow reaches only the keyframe/);
});

/*
 * A PLANNED BRIDGE, ON EVERY SURFACE THAT DRAWS A PANEL (2026-09-25). Whether
 * a bridge lands depends on the NEXT panel, so every caller hands the display
 * the next panel in board order, and each surface shows the lane the build
 * pins: "lands on the next panel" with no push or pull where there is a legal
 * landing, and the two-stage push where there is none (the last panel of its
 * scene). A surface that forgot the next panel would show the push on a shot
 * the build bridges.
 */
test("every surface shows a planned bridge landing on the next panel, and a bridge with nothing to land on pushing in", async (context) => {
  context.mock.method(globalThis, "fetch", () => assert.fail("reading the board must not call an API"));
  const SHARP = { subject: "he turns sharply toward the payphone", envStems: ["the sodium lamps flicker"], move: "push-in", destination: "the payphone", layers: ["drums"] };
  const MEDIUM = { kind: "size", size: "medium" };
  const CLOSE = { kind: "size", size: "close" };
  const bridge = plannedPanel("bridge", 0, { fields: castAt("left"), planned: SHARP, plan: { lane: "bridge", frame: MEDIUM } });
  const landing = plannedPanel("landing", 1, { fields: { ...castAt("left"), frame: CLOSE }, planned: TURNS, plan: { frame: CLOSE } });
  const stranded = plannedPanel("stranded", 2, { fields: castAt("right"), planned: SHARP, plan: { lane: "bridge", frame: MEDIUM } });
  const board = boardOf([bridge, landing, stranded]);
  const built = shotPlan.planStoryboardShots({ board, characters: CHARACTERS }).shots;
  assert.deepEqual(built.map((shot) => shot.ltxPackageId), ["ltx25-i2v-bridge", "ltx25-i2v-two-stage", "ltx25-i2v-two-stage"], "the fixture: the build bridges only the first");
  const lands = `#1 ${bridge.beat} | lands on the next panel`;
  const pushes = `#3 ${stranded.beat} | slow push-in toward the payphone`;

  const project = { ...mkProject([]), storyboardBoard: board };
  const grid = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-board"] });
  const { StoryboardBoard } = await grid.load("@/components/storyboard/storyboard-board");
  const gridTree = grid.render(StoryboardBoard, { project, onProjectChanged() {} });
  assert.deepEqual(overlaysIn(gridTree).map((node) => node.props.camera), ["static", "push-in", "push-in"], "the grid: no push or pull on the bridge");
  assert.ok(renderedText(gridTree).includes(lands), "the grid captions the landing");
  assert.ok(renderedText(gridTree).includes(pushes), "the grid captions the stranded bridge as the push it renders");

  const sheet = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-sheet"] });
  const { StoryboardSheet } = await sheet.load("@/components/storyboard/storyboard-sheet");
  const sheetTree = sheet.render(StoryboardSheet, { project, board, characters: CHARACTERS });
  assert.deepEqual(overlaysIn(sheetTree).map((node) => node.props.camera), ["static", "push-in", "push-in"], "the sheet");
  assert.ok(renderedText(sheetTree).includes(built[0].motionPrompt), "the sheet prints the bridge's clip words");

  const animatic = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-animatic"] });
  const { StoryboardAnimatic } = await animatic.load("@/components/storyboard/storyboard-animatic");
  const animaticProps = { projectId: "p", project, board, motionNames: NAMES, onSelectPanel() {}, onBoardChanged() {}, onProjectChanged() {} };
  const watch = renderedNodes(animatic.render(StoryboardAnimatic, animaticProps), (node) => node.type === "button" && /Watch/.test(renderedText(node)))[0];
  await clickRendered(watch);
  const held = animatic.render(StoryboardAnimatic, animaticProps);
  assert.equal(overlaysIn(held)[0].props.camera, "static", "the animatic holds the bridge with no push");
  assert.ok(renderedText(held).includes(lands), "the animatic");

  /* A runtime per panel: the editor's draft state belongs to the panel it opened on. */
  const editorOf = async (panel, nextPanel) => {
    const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-panel-editor"] });
    const { StoryboardPanelEditor } = await runtime.load("@/components/storyboard/storyboard-panel-editor");
    return renderedText(runtime.render(StoryboardPanelEditor, {
      projectId: "project", panel, nextPanel, styleContract: null, sketchFidelity: "drawn", sketchMedium: "graphite", sceneSetting: "",
      motionNames: NAMES, onClose() {}, onBoardChanged() {}, onPanelSettled() {},
    }));
  };
  assert.match(await editorOf(bridge, landing), /Planned by the Director: bridge onto the next panel\./);
  assert.match(await editorOf(stranded, null), /Planned by the Director: slow push-in toward the payphone\./);
  assert.match(await editorOf(bridge, null), /Planned by the Director: slow push-in toward the payphone\./, "the same bridge with no next panel");

  const tableRuntime = await componentRuntime();
  const { GuidedTable } = await tableRuntime.load("@/components/guided/guided-table");
  const shots = [bridge, landing, stranded].map((panel, index) => ({ ...mkShot({ id: `shot-${panel.id}`, index }), storyboardPanelId: panel.id }));
  const table = tableRuntime.render(GuidedTable, {
    project: { ...mkProject(shots), storyboardBoard: board }, characters: CHARACTERS, stage: { table: "animate" },
    renderVerbs: { busy: null, watch: null }, onProjectUpdated() {}, onOpenWorkshop() {},
  });
  const titleOf = (id) => renderedNodes(table, (node) => node.type === "select" && node.props.id === `camera-shot-${id}`)[0].props.title;
  assert.match(titleOf("bridge"), /Planned by the Director: bridge onto the next panel\./);
  assert.match(titleOf("stranded"), /Planned by the Director: slow push-in toward the payphone\./);
});
