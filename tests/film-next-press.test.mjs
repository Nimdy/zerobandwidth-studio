/**
 * ONE OBVIOUS NEXT PRESS, WITH ITS COST, FROM EVERY STAGE (owner, 2026-11-18, testing his own film: "the user experience
 * right now is [what] am I waiting for... [very] intuitive for brand new USERS").
 *
 * Three defects held here. The film's next-step card said "Approve and build · Review and approve the current board, then
 * Build." with no button while both buttons sat in the build panel at the bottom of the page: the card now carries the
 * press (Approve the board, then Build N shots, each "no GPU"), pressed through the build panel that owns it, from any
 * stage. "Sketch the board · GPU · 17 to draw" was counted as waiting on the artist in the Board's dock, though a Film's
 * stills are never drawn from a sketch: on a Film board the dock neither counts nor offers it (nor "Bind stills from the
 * board"), and the timeline's Board tools carry it as optional. Still, before any Shot exists, was a dead end ("Build the
 * board or add a shot to begin."): it now says what is left and leads with the film's next step.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";
import { filmBoardBuildState, filmNextStep } from "@/lib/director/film-next-step";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const key = (fields = {}) => ({ key: "", status: "accepted", acceptedId: "a", acceptedVersion: 1, acceptedOrigin: "planner", draftIds: [], locked: false, stale: false, staleReasons: [], staleSummary: [],
  findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keyed = false) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed, choosable: false, keysError: null, keys: [key()] });
/* Every Film planning stage accepted: what is left is production. */
const STAGES = ["film-notes", "film-look", "film-design-style", "film-design-presence", "film-design-place", "film-design-props", "film-scenes", "film-shots"].map((stage) => row(stage, stage === "film-design-place"));
const APPROVE = { id: "approve", label: "Approve and build", ask: "Review and approve the current board, then Build.", stage: "board" };
const STILLS = { id: "stills", label: "Stills", ask: "Make each shot's still.", stage: "still" };

test("the card carries Approve, then Build, each saying it costs no GPU, from Board and from Still alike", () => {
  for (const tab of ["board", "still"]) {
    const approve = filmNextStep({ stages: STAGES, question: null, tab, later: APPROVE, board: { approved: false, panels: 17, unbuilt: 17 } });
    assert.deepEqual([approve.title, approve.primary], ["Approve the shot list", { label: "Approve the board · no GPU", action: { kind: "board", verb: "approve" } }], tab);
    assert.match(approve.body, /^Read its 17 shots on the board\. .* Both are planning only, with no GPU\.$/);
    const build = filmNextStep({ stages: STAGES, question: null, tab, later: APPROVE, board: { approved: true, panels: 17, unbuilt: 17 } });
    assert.deepEqual([build.title, build.primary], ["Build the 17 shots", { label: "Build 17 shots · no GPU", action: { kind: "board", verb: "build" } }], tab);
  }
  const rest = filmNextStep({ stages: STAGES, question: null, tab: "board", later: APPROVE, board: { approved: true, panels: 17, unbuilt: 5 } });
  assert.deepEqual([rest.title, rest.primary.label], ["Build the remaining 5 shots", "Build 5 shots · no GPU"]);
  /* Built: the next step is the stills, and from Board its press is the way there. */
  const built = filmNextStep({ stages: STAGES, question: null, tab: "board", later: STILLS, board: { approved: true, panels: 17, unbuilt: 0 } });
  assert.deepEqual(built.primary, { label: "Open Stills", action: { kind: "open", tab: "still" } });
  /* A board's build state never borrows another step's press. */
  assert.equal(filmNextStep({ stages: STAGES, question: null, tab: "still", later: STILLS, board: { approved: false, panels: 17, unbuilt: 17 } }).primary, null);
});

test("the board's build state is the build preview's when read, else the board's own record", () => {
  const board = { panels: [{ id: "p1" }, { id: "p2" }, { id: "p3" }], approvedAt: null };
  const project = { storyboardBoard: board, shots: [{ storyboardPanelId: "p1" }] };
  assert.deepEqual(filmBoardBuildState(project, null), { approved: false, panels: 3, unbuilt: 2, undrawn: 3, drawing: 0 }, "from the Shots' panels");
  assert.deepEqual(filmBoardBuildState(project, { approved: true, builtPanelIds: [] }), { approved: true, panels: 3, unbuilt: 3, undrawn: 3, drawing: 0 }, "the server's judgement wins");
  assert.deepEqual(filmBoardBuildState({ ...project, storyboardBoard: { ...board, approvedAt: "t" } }, null).approved, true);
  assert.equal(filmBoardBuildState({ storyboardBoard: { panels: [] }, shots: [] }, null), null);
});

/* ------------------------------------------------------------------ the card, mounted */

/* Drawn panels: the card offers Approve only once every panel is sketched (storyboard-undrawn-gate covers the sketch press). */
const panel = (id, order) => ({ id, order, sceneNumber: 1, beat: id, sketchPrompt: "", seed: 1, camera: "static", subjectArrows: [], art: { runId: `r-${id}`, ref: { filename: `${id}.png`, subfolder: "", type: "output" }, width: 1024, height: 576, sourceSha256: "0".repeat(64), settledAt: "t" }, artRunId: null, lastRunId: null, renderError: null, createdAt: "", updatedAt: "" });
const film = (fields = {}) => ({ ...mkProject([]), id: "film-p", kind: "visual", brief: "A vault wakes.", treatment: "# The vault\nShe touches it.",
  storyboardBoard: { version: 1, id: "board", title: "Storyboard", panels: [panel("a", 0), panel("b", 1), panel("c", 2)], casting: [], concepts: [], styleContract: { version: 3 }, updatedAt: "t" }, ...fields });

test("mounted, the card's Approve press goes to the board's build panel and writes nothing itself", async (context) => {
  class Events { constructor(url) { this.url = url; } close() {} }
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const project = film();
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if ((init.method ?? "GET") !== "GET") assert.fail(`no write: ${path}`);
    if (path === "/api/projects/film-p/director") return Response.json({ messages: [], question: null, summary: "", project,
      state: { planningStages: STAGES, artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null, story: null } });
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/film-next-step", "@/components/director/use-director-conversation", "@/components/director/use-location-angles"] });
  context.after(() => runtime.dispose());
  const { FilmNextStep } = await runtime.load("@/components/director/film-next-step");
  const step = { id: "approve", label: "Approve and build", stage: "board", done: false, of: null, say: [], ask: APPROVE.ask, cost: "none" };
  const program = { steps: [step], current: step, done: 5, total: 9 };
  const pressed = [], navigated = [];
  const table = { current: true, stages: STAGES, error: null, build: { approved: false, builtPanelIds: [] }, refresh: async () => {} };
  const draw = () => runtime.render(FilmNextStep, { project, table, program, tab: "still", onNavigate: (tab) => navigated.push(tab), onBoardAction: (verb) => pressed.push(verb) });
  for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); }
  const card = renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Your next step")[0];
  assert.match(flat(card), /Approve the shot list Read its 3 shots on the board/);
  await clickRendered(renderedButton(card, "Approve the board · no GPU"));
  assert.deepEqual([pressed, navigated], [["approve"], []], "one press, handed to the board; the card itself approves nothing");
  /* Over Board's timeline the same step reads in two lines, its press and its words kept. */
  const quiet = renderedNodes(runtime.render(FilmNextStep, { project, table, program, tab: "board", slimWhenQuiet: true, onNavigate() {}, onBoardAction() {} }), (node) => node.props?.["aria-label"] === "Your next step")[0];
  assert.equal(quiet.props["data-slim"], "");
  assert.match(flat(quiet), /Approve the shot list Approve the board · no GPU Read its 3 shots on the board/);
});

/* ------------------------------------------------------------------ the build panel answers the card */

/* The hashes of the preview the panel shows; its Approve sends exactly these (Completion Matrix P0 #5). */
const REVIEW = { contentSha256: "c".repeat(64), findingsSha256: "f".repeat(64) };

async function mountBuildPanel(context, board, request) {
  const writes = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname, method = init.method ?? "GET";
    if (method === "GET" && path === "/api/projects/p/storyboard-board/build") return Response.json({ plan: { shots: board.panels.map((entry, order) => ({ panelId: entry.id, order, beat: entry.beat, sceneNumber: 1, durationSeconds: 2, seed: 1, castMemberIds: [], prompt: "", motionPrompt: null })), warnings: [] },
      approved: !!board.approvedAt, builtPanelIds: [], findings: [], buildRefusals: [], review: REVIEW });
    writes.push({ method, path, body: init.body ? JSON.parse(init.body) : null });
    if (method === "PATCH") return Response.json({ board: { ...board, approvedAt: "now" } });
    if (method === "POST") return Response.json({ shots: [], warnings: [] });
    assert.fail(`unexpected ${method} ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/storyboard/storyboard-build-panel"] });
  context.after(() => runtime.dispose());
  const { StoryboardBuildPanel } = await runtime.load("@/components/storyboard/storyboard-build-panel");
  const draw = (props = {}) => runtime.render(StoryboardBuildPanel, { projectId: "p", board, disabled: false, onBoardChanged() {}, onBuilt() {}, request, ...props });
  for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); }
  return { draw, writes, runtime };
}

test("the build panel presses its own Approve for the card, and its own Build only once approved", async (context) => {
  const board = { version: 1, id: "board", panels: [panel("a", 0), panel("b", 1)], updatedAt: "t", approvedAt: null };
  /* The card's press arrives once the preview is read: the panel's own approval call, naming the review it shows. */
  const approve = await mountBuildPanel(context, board, null);
  assert.deepEqual(approve.writes, [], "mounting approves nothing");
  approve.draw({ request: { id: 1, verb: "approve" } });
  await approve.runtime.flushEffects();
  assert.deepEqual(approve.writes, [{ method: "PATCH", path: "/api/projects/p/storyboard-board",
    body: { approval: true, expectedContentSha256: REVIEW.contentSha256, expectedFindingsSha256: REVIEW.findingsSha256 } }],
  "the panel's own approval call, once, naming the review it shows");

  const early = await mountBuildPanel(context, board, { id: 1, verb: "build" });
  assert.deepEqual(early.writes, [], "Build before approval only opens the panel");
  assert.match(flat(early.draw()), /Approve the board first\./, "open, saying why");

  const ready = await mountBuildPanel(context, { ...board, approvedAt: "t", approval: { contentSha256: "x" } }, { id: 7, verb: "build" });
  assert.deepEqual(ready.writes.map((write) => [write.method, write.path]), [["POST", "/api/projects/p/storyboard-board/build"]], "the panel's own build call");
  ready.draw({ request: { id: 7, verb: "build" } });
  await ready.runtime.flushEffects();
  assert.equal(ready.writes.length, 1, "a request is answered once");
});

test("the build panel's Approve names the review on screen: refused as stale, it reads the current preview and the next press names that one", async (context) => {
  const board = { version: 1, id: "board", panels: [panel("a", 0), panel("b", 1)], updatedAt: "t", approvedAt: null };
  const first = { contentSha256: "1".repeat(64), findingsSha256: "2".repeat(64) }, second = { contentSha256: "3".repeat(64), findingsSha256: "4".repeat(64) };
  const writes = [];
  let moved = false, readsAfterRefusal = 0;
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname, method = init.method ?? "GET";
    if (method === "GET" && path === "/api/projects/p/storyboard-board/build") {
      if (moved) readsAfterRefusal += 1;
      return Response.json({ plan: { shots: [], warnings: [] }, approved: false, builtPanelIds: [], findings: [], buildRefusals: [], review: moved ? second : first });
    }
    const body = JSON.parse(init.body);
    writes.push(body);
    if (body.expectedContentSha256 === first.contentSha256) {
      moved = true;
      return Response.json({ error: "The board changed after its displayed review. Review the current board before approving it. Nothing was approved.", code: "stale-review" }, { status: 409 });
    }
    return Response.json({ board: { ...board, approvedAt: "now" } });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/storyboard/storyboard-build-panel"] });
  context.after(() => runtime.dispose());
  const { StoryboardBuildPanel } = await runtime.load("@/components/storyboard/storyboard-build-panel");
  let request = null;
  const draw = () => runtime.render(StoryboardBuildPanel, { projectId: "p", board, disabled: false, onBoardChanged() {}, onBuilt() {}, request });
  for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); }
  request = { id: 1, verb: "approve" };
  for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); }
  assert.deepEqual(writes, [{ approval: true, expectedContentSha256: first.contentSha256, expectedFindingsSha256: first.findingsSha256 }], "the press named the review it showed");
  assert.match(flat(draw()), /The board changed after its displayed review\. .*Nothing was approved\./, "the refusal is said");
  assert.ok(readsAfterRefusal >= 1, "and the current preview is read again");
  await clickRendered(renderedButton(draw(), "Approve this board"));
  assert.deepEqual(writes[1], { approval: true, expectedContentSha256: second.contentSha256, expectedFindingsSha256: second.findingsSha256 },
    "the next press names the review now on screen");
});

test("with no review read, the build panel's Approve is off and says why; the card's press waits and writes nothing", async (context) => {
  const board = { version: 1, id: "board", panels: [panel("a", 0)], updatedAt: "t", approvedAt: null };
  const writes = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    if ((init.method ?? "GET") !== "GET") { writes.push(init.body); return Response.json({}); }
    return Response.json({ error: "The Film board cannot be verified." }, { status: 409 });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/storyboard/storyboard-build-panel"] });
  context.after(() => runtime.dispose());
  const { StoryboardBuildPanel } = await runtime.load("@/components/storyboard/storyboard-build-panel");
  const draw = () => runtime.render(StoryboardBuildPanel, { projectId: "p", board, disabled: false, onBoardChanged() {}, onBuilt() {}, request: { id: 1, verb: "approve" } });
  for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); }
  assert.deepEqual(writes, [], "no approval without a review on screen");
  const approve = renderedButton(draw(), "Approve this board");
  assert.equal(approve.props.disabled, true);
  assert.match(flat(draw()), /Reading this board's review; Approve binds to the preview above once it shows\./);
  assert.match(flat(draw()), /Nothing was approved\. Review the preview, then press Approve this board\./, "the card's press is answered, not held");
});

/*
 * A CARD PRESS IS NEVER HELD FOR A LATER PREVIEW (review 2026-11-27, HIGH). The press used to be kept until "some"
 * preview answered; the preview is re-read on every board change, so a press made while a Film board could not be
 * verified approved the board as it stood after a panel was added, which the artist never saw. Without the fix this
 * test records a PATCH naming the later board's review.
 */
test("a card press made while no review could be read approves nothing later, when the board changes and its preview reads", async (context) => {
  const before = { version: 1, id: "board", panels: [panel("a", 0)], updatedAt: "t1", approvedAt: null };
  const later = { ...before, panels: [panel("a", 0), panel("b", 1)], updatedAt: "t2" };
  const writes = [];
  let readable = false;
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    if ((init.method ?? "GET") !== "GET") { writes.push(JSON.parse(init.body)); return Response.json({ board: { ...later, approvedAt: "now" } }); }
    if (!readable) return Response.json({ error: "The Film board cannot be verified." }, { status: 409 });
    return Response.json({ plan: { shots: [], warnings: [] }, approved: false, builtPanelIds: [], findings: [], buildRefusals: [], review: REVIEW });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/storyboard/storyboard-build-panel"] });
  context.after(() => runtime.dispose());
  const { StoryboardBuildPanel } = await runtime.load("@/components/storyboard/storyboard-build-panel");
  let board = before;
  const draw = () => runtime.render(StoryboardBuildPanel, { projectId: "p", board, disabled: false, onBoardChanged() {}, onBuilt() {}, request: { id: 1, verb: "approve" } });
  for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); }
  assert.deepEqual(writes, [], "fixture: the press found no review and wrote nothing");
  /* A panel is added; the preview now reads, for the later board. */
  board = later; readable = true;
  for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); }
  assert.deepEqual(writes, [], "the earlier press does not approve the later board");
  const approve = renderedButton(draw(), "Approve this board");
  assert.notEqual(approve.props.disabled, true, "the artist can now press Approve on the review shown");
  await clickRendered(approve);
  assert.deepEqual(writes, [{ approval: true, expectedContentSha256: REVIEW.contentSha256, expectedFindingsSha256: REVIEW.findingsSha256 }], "only that press approves");
});

/* ------------------------------------------------------------------ Still before any Shot, and the press carried to Board */

test("Still before any Shot says what is left, leads with the film's next step, and carries its press to the Board's build panel", async (t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("navigation fetches nothing here"));
  const runtime = await componentRuntime({ clientModules: ["@/components/artist-workspace"] });
  t.after(() => runtime.dispose());
  const { ArtistWorkspace } = await runtime.load("@/components/artist-workspace");
  const project = film();
  const draw = () => runtime.render(ArtistWorkspace, { initialProject: project, characters: [], locations: [], ltxWorkflowPackages: {}, managedReferenceEngine: "qwen" });
  const leaf = (tree, name) => renderedNodes(tree, (node) => node.props?.component === name);
  await clickRendered(renderedButton(renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Production stages")[0], "Still"));
  let tree = draw();
  const [card] = leaf(tree, "@/components/director/film-next-step:FilmNextStep");
  assert.equal(card?.props.tab, "still", "the film's next step leads Still");
  assert.equal(renderedNodes(tree, (node) => node.props?.["data-director-next"] !== undefined).length, 0, "and it is the only next step there");
  const empty = renderedNodes(tree, (node) => node.props?.["data-film-no-shots"] === "still")[0];
  assert.match(flat(empty), /^No shots to make stills for yet Your shot list has 3 planned shots\. Approve it on Board, then build them \(planning only, no GPU\)\. Each shot then waits here for its still\. Open Board →$/);
  assert.doesNotMatch(flat(tree), /Build the board or add a shot to begin/);

  card.props.onBoardAction("approve");
  tree = draw();
  assert.equal(renderedNodes(tree, (node) => node.props?.["data-stage"] === "board").length, 1, "the press goes to Board");
  assert.deepEqual(leaf(tree, "@/components/timeline/film-timeline:FilmTimeline")[0].props.buildRequest, { id: 1, verb: "approve" }, "where the build panel takes it");
  leaf(tree, "@/components/director/film-next-step:FilmNextStep")[0].props.onBoardAction("build");
  assert.deepEqual(leaf(draw(), "@/components/timeline/film-timeline:FilmTimeline")[0].props.buildRequest, { id: 2, verb: "build" }, "each press a new request");

  await clickRendered(renderedButton(renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Production stages")[0], "Motion"));
  const motion = renderedNodes(draw(), (node) => node.props?.["data-film-no-shots"] === "motion")[0];
  await clickRendered(renderedButton(motion, "Open Board →"));
  assert.equal(renderedNodes(draw(), (node) => node.props?.["data-stage"] === "board").length, 1, "and the empty stage's own way there");
});

/* ------------------------------------------------------------------ the dock on a Film board */

test("on a Film board the dock neither counts the sketches as waiting nor offers Sketch the board or Bind stills from the board", async (t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("rendering the dock fetches nothing here"));
  const runtime = await componentRuntime({ clientModules: ["@/components/director/planning-card", "@/components/director/pitch-look-board"] });
  t.after(() => runtime.dispose());
  const { PlanningCard } = await runtime.load("@/components/director/planning-card");
  const table = { current: true, stages: [row("film-scenes"), row("film-shots", true)], error: null, build: null, refresh: async () => {} };
  const tree = runtime.render(PlanningCard, { project: film(), characters: [], focus: "board", staleSketchPanelIds: [], docked: true, guided: true, planningTable: table, onProjectUpdated() {}, onBoardChanged() {} });
  const status = flat(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Planning status")[0]);
  assert.doesNotMatch(status, /From the board|to draw/, "three unsketched Film panels wait on nobody");
  assert.equal(flat(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-controls"] === "planning-dock-board")[0]), "Open");
  const steps = renderedNodes(tree, (node) => node.props?.["aria-label"] === "From the board")[0];
  assert.equal(renderedNodes(steps, (node) => node.type === "button").length, 0, "no Sketch the board, no Bind stills from the board");
  assert.match(flat(steps), /Sketching the board is optional: it draws the board's pictures for the animatic \(Board tools on the timeline, on the GPU\)\. Your stills are made on Still\./);
});
