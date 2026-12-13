/**
 * EVERY TIMELINE CHANGE IS A PROPOSAL (Editor mode's main view, P10), mounted on isolated data with the real routes.
 * Held: a drag of a shot (or an edge, or the blade) before Accept writes nothing at all; with an editable plan the
 * proposal is a P2 plan draft, and Review and Accept send exactly the Board's own request (`structure: {base, ops}`,
 * read-only first); with built Shots and no plan it is a P3 Shot order proposal, and "Review and accept" sends exactly
 * its operations, the card's accept being the one press that changes the order. A hold cannot change without a plan,
 * and the blade's Review and Refuse write nothing.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { fixture, projectAll, store, artifacts } from "./film-projection-writer-fixture.mjs";
import { filmEditorShotVisual, FILM_EDITOR_FRAMINGS } from "@/lib/projects/film-editor-model";

const planningRoute = await import("@/app/api/projects/[projectId]/planning/[stage]/route");
const proposalsRoute = await import("@/app/api/projects/[projectId]/director/proposals/route");
const executeRoute = await import("@/app/api/director/execute/route");
const { registerFilmPlanStages } = await import("@/lib/projects/planning/stages/film-plan");
const off = registerFilmPlanStages(); after(off);

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function waitFor(fn, what) { for (let n = 0; n < 1500; n++) { if (fn()) return; await new Promise((resolve) => setTimeout(resolve, 10)); } assert.ok(fn(), typeof what === "function" ? what() : what); }
const accepted = (projectId, kind, key = "") => artifacts.currentAcceptedPlanningArtifact(projectId, kind, key);
const MODULES = ["@/components/editor/film-editor", "@/components/editor/film-editor-outline", "@/components/editor/film-editor-monitor", "@/components/editor/film-editor-inspector",
  "@/components/editor/film-editor-export", "@/components/editor/film-editor-parts", "@/components/editor/film-editor-live", "@/components/editor/film-editor-timeline",
  "@/components/editor/film-editor-proposal", "@/components/editor/film-editor-words", "@/components/director/film-plan-board", "@/components/director/use-director-conversation"];

function snapshotArtifacts(projectId) {
  return ["film.scenes", "film.shots", "film.design.place"].flatMap((kind) => artifacts.listPlanningArtifactsOfKind(projectId, kind))
    .filter((row) => row.status === "accepted").map((row) => ({ ...row, stale: false }));
}

async function mount(context, projectId) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const listeners = [], oldWindow = globalThis.window;
  globalThis.window = { addEventListener: (name, fn) => listeners.push([name, fn]), removeEventListener: (name, fn) => { const at = listeners.findIndex((row) => row[0] === name && row[1] === fn); if (at >= 0) listeners.splice(at, 1); } };
  context.after(() => { if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  const writes = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const address = new URL(String(url), "http://sandbox"), path = address.pathname, method = init.method ?? "GET";
    if (method !== "GET") {
      writes.push({ method, path, body: init.body ? JSON.parse(init.body) : null });
      const request = new Request(`http://sandbox${path}`, { method, headers: { "content-type": "application/json" }, body: init.body });
      if (method === "PUT" && path === `/api/projects/${projectId}/planning/film-scenes`) return planningRoute.PUT(request, { params: Promise.resolve({ projectId, stage: "film-scenes" }) });
      if (method === "PUT" && path === `/api/projects/${projectId}/planning/film-shots`) return planningRoute.PUT(request, { params: Promise.resolve({ projectId, stage: "film-shots" }) });
      if (method === "POST" && path === `/api/projects/${projectId}/director/proposals`) return proposalsRoute.POST(request, { params: Promise.resolve({ projectId }) });
      if (method === "POST" && path === "/api/director/execute") return executeRoute.POST(request);
      assert.fail(`no other write: ${method} ${path}`);
    }
    const project = await store.getProject(projectId);
    if (path === `/api/projects/${projectId}/director`) return Response.json({ messages: [], question: null, summary: "", project,
      state: { planningStages: [], proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null, artifacts: snapshotArtifacts(projectId),
        story: { sourceSha: "s", proposal: null, adoption: null, stale: false, adoptedProposal: { binding: {}, roomPassId: null, content: { title: "T", outline: "O", characters: [], locations: [{ name: "Hall", description: "" }] } } } } });
    if (path === `/api/projects/${projectId}/storyboard-board`) return Response.json({ board: project.storyboardBoard, staleSketchPanelIds: [], staleStillShotIds: [], sketchEngines: null, handEditedPanelIds: [], libraryNames: [] });
    if (path === `/api/projects/${projectId}`) return Response.json({ project });
    if (path === `/api/projects/${projectId}/active-work`) return Response.json({ shots: [] });
    if (path === "/api/queue") return Response.json({ items: [] });
    if (path === "/api/telemetry") return Response.json({ renders: [] });
    if (/\/shots\/[^/]+\/takes$/.test(path)) return Response.json({ runs: [] });
    if (path === `/api/projects/${projectId}/director/proposals`) return Response.json({ proposals: [] });
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: MODULES });
  context.after(() => runtime.dispose());
  const { FilmEditor } = await runtime.load("@/components/editor/film-editor");
  const state = { project: await store.getProject(projectId) };
  const props = () => ({ project: state.project, characters: [], locations: [], lens: "still", shot: null, onLens() {}, onClose() {}, onSelectShot() {}, onShotUpdated() {},
    onProjectUpdated: (next) => { state.project = next; }, onOpenHelp() {} });
  const draw = () => runtime.render(() => ({ type: FilmEditor, props: props() }), {});
  for (let i = 0; i < 10; i++) { draw(); await runtime.flushEffects(); await tick(); }
  return { draw, writes, state, runtime };
}
const one = (tree, attribute, value) => renderedNodes(tree, (node) => value === undefined ? node.props?.[attribute] !== undefined : node.props?.[attribute] === value)[0];
const slots = (tree) => renderedNodes(tree, (node) => node.props?.["data-film-slot"] !== undefined);
/** The timeline's pixels a second, read from a slot's width (a slot is its seconds' width less 3 px of gutter). */
const ppsOf = (tree, seconds) => (slots(tree)[0].props.style.width + 3) / seconds;
const x = (pps, seconds) => 14 + seconds * pps;
/** A drag of a slot's body from one pointer x to another (the strip's own pixels): the real pointer handlers, in order. */
async function dragSlot(draw, number, fromX, toX, extra = {}) {
  const hit = () => one(draw(), "data-film-slot-hit", number);
  const event = (clientX) => ({ button: 0, pointerId: 7, clientX, altKey: false, currentTarget: {}, stopPropagation() {}, preventDefault() {}, ...extra });
  hit().props.onPointerDown(event(fromX));
  draw();
  hit().props.onPointerMove(event((fromX + toX) / 2));
  draw();
  hit().props.onPointerMove(event(toX));
  draw();
  hit().props.onPointerUp(event(toX));
  for (let i = 0; i < 3; i++) { draw(); await tick(); }
}

test("with an editable plan, a dragged shot is a plan draft: the drag writes nothing, Review and Accept send exactly the Board's request", async (context) => {
  const f = await fixture(); await projectAll(f);
  const units = f.material.notes.scenes.map((scene) => scene.id), [a] = accepted(f.project.id, "film.shots", units[1]).content.plan.shots.map((shot) => shot.id);
  const base = { scenes: { artifactId: accepted(f.project.id, "film.scenes").id, contentSha: accepted(f.project.id, "film.scenes").contentSha },
    shots: Object.fromEntries(units.map((unit) => [unit, { artifactId: accepted(f.project.id, "film.shots", unit).id, contentSha: accepted(f.project.id, "film.shots", unit).contentSha }])) };
  const { draw, writes } = await mount(context, f.project.id);
  await waitFor(() => slots(draw()).length === 4 && one(draw(), "data-film-slot", 3).props["data-film-slot-key"] === a, "the plan's four shots, slot 3 its plan shot");
  /* A slot's left edge sits 1.5 px inside its start, which is the pointer x of that time; drag 03 to the film's end. */
  const tree = draw(), third = one(tree, "data-film-slot", 3), fourth = one(tree, "data-film-slot", 4);
  assert.equal(one(draw(), "data-film-proposal", "open"), undefined, "no change, no proposal");

  await dragSlot(draw, 3, third.props.style.left - 1.5 + 2, fourth.props.style.left + fourth.props.style.width + 1.5);
  assert.deepEqual(writes, [], "a drag before Accept writes nothing");
  const bar = one(draw(), "data-film-proposal", "open");
  assert.ok(bar, "the proposed change waits in its bar");
  assert.match(flat(bar), /Proposed change · Review and accept/);
  assert.equal(slots(draw()).find((node) => node.props["data-film-slot-key"] === a).props.className.includes("zb-fe-clip-moved"), true, "the moved slot carries the draft's edge");

  await clickRendered(renderedButton(bar, "Review"));
  await waitFor(() => writes.length === 1, "Review asks the planning route for its reading");
  const ops = [{ op: "move-shot", shot: a, scene: `${units[1]}-scene-1`, index: 1 }];
  assert.deepEqual(writes[0], { method: "PUT", path: `/api/projects/${f.project.id}/planning/film-scenes`, body: { structure: { base, ops }, previewOnly: true } });
  assert.equal(artifacts.listPlanningArtifactsOfKind(f.project.id, "film.scenes").length, 1, "Review wrote nothing");

  await clickRendered(renderedButton(one(draw(), "data-film-proposal", "open"), "Accept change"));
  await waitFor(() => artifacts.listPlanningArtifactsOfKind(f.project.id, "film.scenes").length === 2, "Accept records the plan change");
  assert.deepEqual(writes[1], { method: "PUT", path: `/api/projects/${f.project.id}/planning/film-scenes`, body: { structure: { base, ops } } }, "the same draft, without previewOnly");
  assert.equal(accepted(f.project.id, "film.shots", units[1]).content.plan.shots[1].id, a, "the shot is where it was dropped");
});

test("with built Shots and no plan, a dragged shot is a Shot order proposal: nothing is written until its card is accepted", async (context) => {
  const project = await store.createProject({ name: "No plan" });
  const ids = [];
  for (const [label, seconds] of [["Arrival", 4], ["Door", 6], ["Departure", 8]]) ids.push((await store.addShot(project.id, { label, prompt: `${label} prompt`, durationSeconds: seconds, sceneNumber: 1 })).id);
  const { draw, writes, state } = await mount(context, project.id);
  await waitFor(() => slots(draw()).length === 3, "three slots");
  const pps = ppsOf(draw(), 4);

  /* An edge changes a hold only on a plan: here it says so, and writes nothing. */
  const edge = renderedNodes(one(draw(), "data-film-slot", 2), (node) => node.props?.className?.includes?.("zb-fe-clip-edge-r"))[0];
  edge.props.onPointerDown({ button: 0, pointerId: 3, clientX: x(pps, 10), stopPropagation() {}, currentTarget: {} });
  draw();
  renderedNodes(one(draw(), "data-film-slot", 2), (node) => node.props?.className?.includes?.("zb-fe-clip-edge-r"))[0].props.onPointerMove({ pointerId: 3, clientX: x(pps, 12), currentTarget: {} });
  draw();
  renderedNodes(one(draw(), "data-film-slot", 2), (node) => node.props?.className?.includes?.("zb-fe-clip-edge-r"))[0].props.onPointerUp({ pointerId: 3, clientX: x(pps, 12), currentTarget: {} });
  draw(); await tick();
  assert.match(flat(one(draw(), "data-film-proposal")), /A hold changes on the film's plan, and this film has no plan to change/);

  await dragSlot(draw, 1, x(pps, 1), x(pps, 17.9));
  assert.deepEqual(writes, [], "a drag before Accept writes nothing");
  const bar = one(draw(), "data-film-proposal", "open");
  assert.match(flat(bar), /Shot 01 “Arrival” → The film · after 03/);
  assert.deepEqual(slots(draw()).map((node) => node.props["data-film-slot-key"]), [`shot:${ids[1]}`, `shot:${ids[2]}`, `shot:${ids[0]}`], "the timeline shows the proposed order");

  await clickRendered(renderedButton(bar, "Review and accept ▸"));
  await waitFor(() => writes.length === 1 && renderedNodes(draw(), (node) => node.type === "button" && /^Accept/.test(flat(node))).length > 0, "the proposal's card arrives");
  assert.deepEqual(writes[0], { method: "POST", path: `/api/projects/${project.id}/director/proposals`, body: { ops: [{ op: "move", shot: ids[0], index: 2 }], origin: "artist" } });
  assert.deepEqual([...(await store.getProject(project.id)).shots].sort((a, b) => a.index - b.index).map((shot) => shot.id), ids, "proposing changed nothing");

  await clickRendered(renderedNodes(draw(), (node) => node.type === "button" && /^Accept/.test(flat(node)))[0]);
  await waitFor(() => writes.length === 2, "the card's accept");
  assert.deepEqual(writes[1].path, "/api/director/execute");
  assert.deepEqual(writes[1].body.decision, "accept");
  assert.deepEqual([...state.project.shots].sort((a, b) => a.index - b.index).map((shot) => shot.id), [ids[1], ids[2], ids[0]], "accepted: the new order");
});

test("moves that cancel out send nothing, and Review and accept says so in the open bar instead of doing nothing", async (context) => {
  const project = await store.createProject({ name: "Back again" });
  const ids = [];
  for (const [label, seconds] of [["Arrival", 4], ["Door", 6], ["Departure", 8]]) ids.push((await store.addShot(project.id, { label, prompt: `${label} prompt`, durationSeconds: seconds, sceneNumber: 1 })).id);
  const { draw, writes } = await mount(context, project.id);
  await waitFor(() => slots(draw()).length === 3, "three slots");
  const pps = ppsOf(draw(), 4);
  await dragSlot(draw, 1, x(pps, 1), x(pps, 17.9));
  const order = () => slots(draw()).map((node) => node.props["data-film-slot-key"]);
  assert.deepEqual(order(), [`shot:${ids[1]}`, `shot:${ids[2]}`, `shot:${ids[0]}`], "proposed: Arrival last");
  /* Arrival dragged back to the front: the film is as it was, with two moves in the bar. */
  const arrival = slots(draw()).find((node) => node.props["data-film-slot-key"] === `shot:${ids[0]}`);
  await dragSlot(draw, arrival.props["data-film-slot"], arrival.props.style.left + 2 * pps, x(pps, 0.2));
  assert.deepEqual(order(), ids.map((id) => `shot:${id}`), "back to the accepted order");
  const bar = one(draw(), "data-film-proposal", "open");
  assert.ok(bar, "the two moves are still proposed");
  await clickRendered(renderedButton(bar, "Review and accept ▸"));
  for (let i = 0; i < 3; i++) { draw(); await tick(); }
  assert.equal(flat(one(draw(), "data-film-proposal-note")), "That puts the film back as it was. Nothing to review.", "the press says why nothing was sent");
  assert.deepEqual(writes, [], "and nothing is sent");
});

test("the blade proposes a split at the playhead, and its Review and Refuse write nothing", async (context) => {
  const project = await store.createProject({ name: "Blade" });
  const ids = [];
  for (const [label, seconds] of [["Arrival", 4], ["Door", 6]]) ids.push((await store.addShot(project.id, { label, prompt: `${label} prompt`, durationSeconds: seconds, sceneNumber: 1 })).id);
  const { draw, writes } = await mount(context, project.id);
  await waitFor(() => slots(draw()).length === 2, "two slots");
  await one(draw(), "data-film-ruler").props.onPointerDown({ button: 0, clientX: x(ppsOf(draw(), 4), 6.5), pointerId: 1, currentTarget: {}, altKey: true });
  await clickRendered(renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Blade: propose splitting the shot at the playhead")[0]);
  const bar = one(draw(), "data-film-proposal", "open");
  assert.match(flat(bar), /Blade: shot 02 “Door” split at \+2\.5 s into two shots/);
  await clickRendered(renderedButton(bar, "Review"));
  assert.match(flat(one(draw(), "data-film-review")), new RegExp(`Sends \\[\\{"op":"split","shot":"${ids[1]}","seconds":2\\.5\\}\\]`));
  assert.deepEqual(writes, [], "the blade and its Review's reading write nothing; Accept would ask for the proposal");
  await clickRendered(renderedButton(one(draw(), "data-film-proposal", "open"), "Refuse"));
  assert.equal(one(draw(), "data-film-proposal", "open"), undefined, "refused: nothing proposed");
});

test("a framing change is a draft of the plan's shot list: nothing is written until its Review, and Accept records exactly the reviewed version", async (context) => {
  const f = await fixture(); await projectAll(f);
  const units = f.material.notes.scenes.map((scene) => scene.id), list = accepted(f.project.id, "film.shots", units[1]), [a] = list.content.plan.shots.map((shot) => shot.id);
  const now = filmEditorShotVisual(list.content, a).frame, choice = FILM_EDITOR_FRAMINGS.find((row) => !(now.kind === "size" && now.size === row.size) && row.size !== "detail");
  const { draw, writes } = await mount(context, f.project.id);
  await waitFor(() => slots(draw()).length === 4 && one(draw(), "data-film-slot", 3).props["data-film-slot-key"] === a, "the plan's shots");
  await clickRendered(one(draw(), "data-film-slot-hit", 3));
  const framing = () => renderedNodes(draw(), (node) => node.props?.role === "radio" && flat(node) === choice.label)[0];
  await waitFor(() => framing() && framing().props.disabled !== true, "the plan holds the shot, so its framing can change");
  await clickRendered(framing());
  assert.match(flat(one(draw(), "data-film-plan-draft")), /A plan change, not applied\./);
  assert.deepEqual(writes, [], "choosing a framing writes nothing");

  await clickRendered(renderedButton(one(draw(), "data-film-plan-draft"), "Review the plan change"));
  await waitFor(() => writes.length === 1 && renderedNodes(draw(), (node) => node.type === "button" && flat(node) === "Accept the plan change · no GPU").length === 1, "the reviewed recomposition");
  assert.equal(writes[0].path, `/api/projects/${f.project.id}/planning/film-shots`);
  assert.deepEqual({ ...writes[0].body, content: undefined }, { key: units[1], baseArtifactId: list.id, content: undefined, previewOnly: true });
  assert.deepEqual(filmEditorShotVisual(writes[0].body.content, a).frame, { kind: "size", size: choice.size }, "only that shot's frame changed in what was sent");
  assert.equal(accepted(f.project.id, "film.shots", units[1]).id, list.id, "Review wrote nothing");

  await clickRendered(renderedButton(draw(), "Accept the plan change · no GPU"));
  await waitFor(() => accepted(f.project.id, "film.shots", units[1]).id !== list.id, "the artist's version is accepted");
  assert.deepEqual({ ...writes[1].body, content: undefined }, { key: units[1], content: undefined, baseArtifactId: list.id });
  assert.deepEqual(filmEditorShotVisual(accepted(f.project.id, "film.shots", units[1]).content, a).frame, { kind: "size", size: choice.size });
  assert.equal(artifacts.listPlanningArtifactsOfKind(f.project.id, "film.shots").filter((row) => row.key === units[1]).length, 2, "the earlier version is kept");
  /* The accept's own follow-up writes (the board's sections, the activity line) finish before the sandbox is removed. */
  await new Promise((resolve) => setTimeout(resolve, 600));
});

test("on a Film with a plan, Review the Shots following the plan opens that proposal with its Accept, never the plan's empty review", async (context) => {
  /* Owner, 2026-12-09: the press showed "Proposed change · Review the proposal." over an empty box, because the bar keyed its
     panel on the plan mode and opened the plan draft's review (nothing to review) instead of the Shot order proposal. */
  const { default: path } = await import("node:path");
  const { drawEveryPanel } = await import("./board-drawn-fixture.mjs");
  const build = await import("@/lib/projects/storyboard-build-server");
  const f = await fixture({ source: true }); await projectAll(f);
  await drawEveryPanel(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), f.project.id);
  try { await store.setStoryboardBoardApproval(f.project.id, true); } catch (error) {
    if (!error.openBlocks) throw error;
    await store.setStoryboardBoardApproval(f.project.id, true, { acknowledge: error.openBlocks.map((row) => ({ code: row.code, panelId: row.panelId ?? null, note: "Explicit artist fixture acknowledgement of this recorded finding." })) });
  }
  assert.equal((await build.buildProjectFromStoryboardBoard(f.project.id)).outcome, "built");
  const units = f.material.notes.scenes.map((scene) => scene.id), [, b] = accepted(f.project.id, "film.shots", units[1]).content.plan.shots.map((shot) => shot.id);
  const scenes = accepted(f.project.id, "film.scenes");
  const base = { scenes: { artifactId: scenes.id, contentSha: scenes.contentSha }, shots: Object.fromEntries(units.flatMap((unit) => {
    const row = accepted(f.project.id, "film.shots", unit); return row ? [[unit, { artifactId: row.id, contentSha: row.contentSha }]] : [];
  })) };
  const moved = await planningRoute.PUT(new Request("http://sandbox/api", { method: "PUT", body: JSON.stringify({ structure: { base, ops: [{ op: "move-shot", shot: b, scene: `${units[1]}-scene-1`, index: 0 }] } }) }),
    { params: Promise.resolve({ projectId: f.project.id, stage: "film-scenes" }) });
  assert.equal(moved.status, 200, "the plan moved; its built Shots did not");

  const { draw, writes } = await mount(context, f.project.id);
  await waitFor(() => renderedNodes(draw(), (node) => node.type === "button" && flat(node) === "Review the Shots following the plan ▸").length === 1, "the Built Shots offer floats over the timeline");
  const offer = one(draw(), "data-film-follow-plan");
  assert.match(offer.props.className, /bg-panel shadow-2xl/, "on the opaque overlay surface, so the timeline does not print through it");
  await clickRendered(renderedButton(offer, "Review the Shots following the plan ▸"));
  await waitFor(() => writes.length === 1 && renderedNodes(draw(), (node) => node.type === "button" && flat(node) === "Accept this change").length === 1, "the proposal's card, with its Accept");
  assert.deepEqual(writes[0], { method: "POST", path: `/api/projects/${f.project.id}/director/proposals`, body: { ops: [{ op: "follow-plan" }], origin: "plan" } });
  assert.match(flat(one(draw(), "data-film-proposal")), /Read it below, then accept or refuse it there\./, "the bar says where to act");

  await clickRendered(renderedButton(draw(), "Accept this change"));
  await waitFor(() => writes.length === 2, "the card's accept");
  assert.equal(writes[1].path, "/api/director/execute");
  assert.equal(writes[1].body.decision, "accept");
  await new Promise((resolve) => setTimeout(resolve, 300));
});
