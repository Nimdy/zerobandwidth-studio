/**
 * THE PLAN DRAFT ON THE BOARD (spec §2.1-2.5, P2), mounted: the real film timeline over a real project's planning
 * versions, its requests answered by the real planning route against isolated data. A gesture is a draft in the tray and
 * writes nothing; Review sends exactly the draft (its base versions and its operations) with `previewOnly`; Accept sends
 * the same draft without it; Undo accept sends the accepted base with `undo: true`. Ctrl+Z undoes the draft locally.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { fixture, projectAll, store, artifacts } from "./film-projection-writer-fixture.mjs";

const route = await import("@/app/api/projects/[projectId]/planning/[stage]/route");
const { registerFilmPlanStages } = await import("@/lib/projects/planning/stages/film-plan");
const off = registerFilmPlanStages(); after(off);

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function waitFor(fn, what) { for (let n = 0; n < 1500; n++) { if (fn()) return; await new Promise((resolve) => setTimeout(resolve, 10)); } assert.ok(fn(), typeof what === "function" ? what() : what); }
const accepted = (projectId, kind, key = "") => artifacts.currentAcceptedPlanningArtifact(projectId, kind, key);

/** Every accepted planning version of the project, as the Director's snapshot carries them to the Board. */
function snapshotArtifacts(projectId) {
  return ["film.scenes", "film.shots", "film.design.place"].flatMap((kind) => artifacts.listPlanningArtifactsOfKind(projectId, kind))
    .filter((row) => row.status === "accepted").map((row) => ({ ...row, stale: false }));
}

async function mount(context, f) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const keys = new Map(), oldWindow = globalThis.window;
  globalThis.window = { addEventListener: (name, fn) => keys.set(name, fn), removeEventListener: (name) => keys.delete(name) };
  context.after(() => { if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  const puts = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const path = new URL(String(url), "http://sandbox").pathname, method = init.method ?? "GET";
    if (method === "PUT" && path === `/api/projects/${f.project.id}/planning/film-scenes`) {
      puts.push(JSON.parse(init.body));
      return route.PUT(new Request(`http://sandbox${path}`, { method, body: init.body }), { params: Promise.resolve({ projectId: f.project.id, stage: "film-scenes" }) });
    }
    if (method !== "GET") assert.fail(`no other write: ${method} ${path}`);
    const project = await store.getProject(f.project.id);
    if (path === `/api/projects/${f.project.id}/director`) return Response.json({ messages: [], question: null, summary: "", project,
      state: { planningStages: [], proofs: [], proofAuthorizations: [], preference: null, error: null, assets: null, artifacts: snapshotArtifacts(f.project.id),
        story: { sourceSha: "s", proposal: null, adoption: null, stale: false, adoptedProposal: { binding: {}, roomPassId: null, content: { title: "T", outline: "O", characters: [], locations: [{ name: "Hall", description: "" }] } } } } });
    if (path === `/api/projects/${f.project.id}/storyboard-board`) return Response.json({ board: project.storyboardBoard, staleSketchPanelIds: [], staleStillShotIds: [], sketchEngines: null, handEditedPanelIds: [], libraryNames: [] });
    if (path === `/api/projects/${f.project.id}`) return Response.json({ project });
    assert.fail(`unexpected GET ${path}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/film-plan-board", "@/components/timeline/film-timeline"] });
  context.after(() => runtime.dispose());
  const { FilmTimeline } = await runtime.load("@/components/timeline/film-timeline");
  const state = { project: await store.getProject(f.project.id) };
  const props = () => ({ project: state.project, locations: [], characters: [], staleSketchPanelIds: [], onBoardChanged() {}, onProjectChanged: (project) => { state.project = project; } });
  const draw = () => runtime.render(() => ({ type: FilmTimeline, props: props() }), {});
  for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); await tick(); }
  await waitFor(() => renderedNodes(draw(), (node) => node.props?.["data-film-slot"] !== undefined).length === 4, "the strip holds the plan's four shots");
  /* The slots draft once the Director's accepted versions have arrived too, which can land a tick after the board's: wait
     for every slot to carry its plan shot and its keys, or a gesture made in between finds nothing to draft. */
  await waitFor(() => { const slots = renderedNodes(draw(), (node) => node.props?.["data-film-slot"] !== undefined);
    return slots.length === 4 && slots.every((node) => node.props["data-draft-key"] && typeof node.props.onKeyDown === "function"); }, "every slot of the strip drafts");
  return { draw, keys, puts, runtime };
}
const tray = (tree) => renderedNodes(tree, (node) => node.props?.["data-film-draft"] !== undefined)[0];
const review = (tree) => renderedNodes(tree, (node) => node.props?.["data-film-draft-review"] !== undefined)[0];
const slot = (tree, number) => renderedNodes(tree, (node) => node.props?.["data-film-slot"] === number)[0];

test("mounted, a moved shot is a draft in the tray; Review and Accept send exactly the draft, and Undo accept restores the plan", async (context) => {
  const f = await fixture(); await projectAll(f);
  const units = f.material.notes.scenes.map((scene) => scene.id), [a, b] = accepted(f.project.id, "film.shots", units[1]).content.plan.shots.map((shot) => shot.id);
  const base = () => ({ scenes: { artifactId: accepted(f.project.id, "film.scenes").id, contentSha: accepted(f.project.id, "film.scenes").contentSha },
    shots: Object.fromEntries(units.map((unit) => [unit, { artifactId: accepted(f.project.id, "film.shots", unit).id, contentSha: accepted(f.project.id, "film.shots", unit).contentSha }])) });
  const first = base(), versions = () => artifacts.listPlanningArtifactsOfKind(f.project.id, "film.scenes").length;
  const { draw, keys, puts } = await mount(context, f);
  assert.equal(tray(draw()), undefined, "no draft, no tray: the Board reads as before");
  assert.equal(slot(draw(), 3).props["data-draft-key"], a, "a slot drags as its plan shot");

  await clickRendered(slot(draw(), 3));
  await clickRendered(renderedButton(draw(), "Later →"));
  let tree = draw();
  assert.match(flat(tray(tree)), /Draft 1 change to the accepted plan \(v1\) Nothing is written until you accept\./);
  assert.match(flat(tray(tree)), /03 “He waits\.” moves within Scene 2, after 04\./);
  assert.match(flat(tray(tree)), /film 0:30\.2 \(unchanged\)/);
  assert.equal(renderedNodes(tree, (node) => node.props?.["data-draft-changed"] !== undefined).length, 1, "the moved slot carries the draft edge");
  assert.deepEqual(puts, [], "a gesture writes nothing");

  keys.get("keydown")({ key: "z", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target: { isContentEditable: false, closest: () => null }, preventDefault() {} });
  assert.equal(tray(draw()), undefined, "Ctrl+Z undoes the draft's change, locally");
  keys.get("keydown")({ key: "z", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true, target: { isContentEditable: false, closest: () => null }, preventDefault() {} });
  assert.match(flat(tray(draw())), /moves within Scene 2, after 04/, "and Shift+Ctrl+Z puts it back");

  await clickRendered(renderedButton(tray(draw()), "Review & accept ▸"));
  await waitFor(() => review(draw()) && /Accept the plan change/.test(flat(review(draw()))) && !/Reading the change/.test(flat(review(draw()))), "the Review arrives");
  const ops = [{ op: "move-shot", shot: a, scene: `${units[1]}-scene-1`, index: 1 }];
  assert.deepEqual(puts, [{ structure: { base: first, ops }, previewOnly: true }], "Review sends the draft's base and operations, read-only");
  tree = draw();
  assert.match(flat(review(tree)), /Review the plan draft 2 of 4 shots change · film 0:30\.2 → 0:30\.2 · your target 0:30\.2/);
  assert.match(flat(review(tree)), /unchanged, byte for byte/);
  assert.equal(versions(), 1);

  await clickRendered(renderedButton(review(tree), "Accept the plan change"));
  await waitFor(() => versions() === 2 && tray(draw()) && /Plan v2 accepted .*Undo accept/.test(flat(tray(draw()))), () => `the accept lands and the tray says so: versions ${versions()}, tray ${tray(draw()) ? flat(tray(draw())) : "none"}, review ${review(draw()) ? flat(review(draw())).slice(0, 300) : "none"}`);
  assert.deepEqual(puts[1], { structure: { base: first, ops } }, "Accept sends the same draft, without previewOnly");
  assert.deepEqual(accepted(f.project.id, "film.shots", units[1]).content.plan.shots.map((shot) => shot.id), [b, a]);

  await clickRendered(renderedButton(tray(draw()), "Undo accept"));
  await waitFor(() => review(draw()) && /Accept the undo/.test(flat(review(draw()))) && !/Reading the change/.test(flat(review(draw()))), "the undo's Review arrives");
  const second = base();
  assert.deepEqual(puts[2], { structure: { base: second, undo: true }, previewOnly: true });
  await clickRendered(renderedButton(review(draw()), "Accept the undo"));
  await waitFor(() => versions() === 3 && /Plan v3 accepted/.test(flat(tray(draw()) ?? "")), "the undo is accepted as a new version, and its board written");
  assert.deepEqual(puts[3], { structure: { base: second, undo: true } });
  assert.equal(accepted(f.project.id, "film.scenes").contentSha, first.scenes.contentSha, "the plan as it was, exactly");
});

test("mounted, a dragged shot drops before the shot it lands on, and a refused draft shows why and cannot be accepted", async (context) => {
  const f = await fixture(); await projectAll(f);
  const units = f.material.notes.scenes.map((scene) => scene.id);
  const { draw, puts } = await mount(context, f);
  const drag = { effectAllowed: "", setData() {} };
  slot(draw(), 2).props.onDragStart({ dataTransfer: drag });
  const target = renderedNodes(draw(), (node) => node.type === "li" && typeof node.props.onDrop === "function")[0];
  const event = { clientX: 5, preventDefault() {}, currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 100 }) } };
  target.props.onDragOver(event);
  renderedNodes(draw(), (node) => node.type === "li" && typeof node.props.onDrop === "function")[0].props.onDrop(event);
  await tick();
  assert.match(flat(tray(draw())), /02 “He waits\.” moves within Scene 1, to its start\./);
  await clickRendered(renderedButton(tray(draw()), "Review & accept ▸"));
  await waitFor(() => review(draw()) && /Not yet/.test(flat(review(draw()))), "the refusal arrives");
  assert.deepEqual(puts[0].structure.ops, [{ op: "move-shot", shot: accepted(f.project.id, "film.shots", units[0]).content.plan.shots[1].id, scene: `${units[0]}-scene-1`, index: 0 }]);
  assert.match(flat(review(draw())), /A line of dialogue would be spoken out of your story's order/);
  assert.equal(renderedButton(review(draw()), "Accept the plan change").props.disabled, true, "a refused draft cannot be accepted");
  await clickRendered(renderedButton(tray(draw()), "Discard"));
  assert.equal(tray(draw()), undefined);
  assert.equal(artifacts.listPlanningArtifactsOfKind(f.project.id, "film.scenes").length, 1, "nothing was written");
});

test("mounted, a draft made before another accept is refused with nothing applied, then redrawn on the plan that stands for the artist to review again", async (context) => {
  const f = await fixture(); await projectAll(f);
  const units = f.material.notes.scenes.map((scene) => scene.id), scenes = () => accepted(f.project.id, "film.scenes");
  const [c, d] = accepted(f.project.id, "film.shots", units[0]).content.plan.shots.map((shot) => shot.id);
  const versions = () => artifacts.listPlanningArtifactsOfKind(f.project.id, "film.scenes").length;
  const { draw, puts } = await mount(context, f);
  const v1 = scenes().id;
  slot(draw(), 3).props.onKeyDown({ key: "ArrowRight", altKey: true, shiftKey: false, preventDefault() {} });
  const base = (row) => ({ scenes: { artifactId: row.id, contentSha: row.contentSha }, shots: Object.fromEntries(units.map((unit) => [unit, { artifactId: accepted(f.project.id, "film.shots", unit).id, contentSha: accepted(f.project.id, "film.shots", unit).contentSha }])) });
  const elsewhere = await route.PUT(new Request("http://sandbox/api", { method: "PUT", body: JSON.stringify({ structure: { base: base(scenes()), ops: [{ op: "set-hold", shot: c, frames: 145 }, { op: "set-hold", shot: d, frames: 156 }] } }) }),
    { params: Promise.resolve({ projectId: f.project.id, stage: "film-scenes" }) });
  assert.equal(elsewhere.status, 200, "meanwhile another change is accepted elsewhere");

  await clickRendered(renderedButton(tray(draw()), "Review & accept ▸"));
  await waitFor(() => review(draw()) && /Nothing was applied/.test(flat(review(draw()))), "the stale refusal arrives");
  assert.equal(puts[0].structure.base.scenes.artifactId, v1, "the draft was sent against the plan it was made on");
  assert.match(flat(review(draw())), /The scene plan changed since your draft \(v1 → v2\)\. Nothing was applied\./);
  assert.equal(versions(), 2, "nothing of the draft was written");
  await waitFor(() => /moved on since this draft was made \(v1 → v2\)/.test(flat(tray(draw()))), "the tray says the plan moved and the strip shows the draft redrawn");

  await clickRendered(renderedButton(tray(draw()), "Review & accept ▸"));
  await waitFor(() => review(draw()) && /Accept the plan change/.test(flat(review(draw()))) && !/Reading the change|Nothing was applied/.test(flat(review(draw()))), "the redrawn Review arrives");
  assert.deepEqual(puts[1], { structure: { base: base(scenes()), ops: puts[0].structure.ops }, previewOnly: true }, "the same operations, against the plan that stands");
  await clickRendered(renderedButton(review(draw()), "Accept the plan change"));
  await waitFor(() => versions() === 3 && /Plan v3 accepted/.test(flat(tray(draw()) ?? "")), "accepted on the plan that stands, and its board written");
});

test("mounted, a change of order alone accepts from the tray, sending exactly the draft", async (context) => {
  const f = await fixture(); await projectAll(f);
  const units = f.material.notes.scenes.map((scene) => scene.id), [a] = accepted(f.project.id, "film.shots", units[1]).content.plan.shots.map((shot) => shot.id);
  const scenes = accepted(f.project.id, "film.scenes"), base = { scenes: { artifactId: scenes.id, contentSha: scenes.contentSha },
    shots: Object.fromEntries(units.map((unit) => [unit, { artifactId: accepted(f.project.id, "film.shots", unit).id, contentSha: accepted(f.project.id, "film.shots", unit).contentSha }])) };
  const { draw, puts } = await mount(context, f);
  slot(draw(), 3).props.onKeyDown({ key: "ArrowRight", altKey: true, shiftKey: false, preventDefault() {} });
  await clickRendered(renderedButton(tray(draw()), "Accept this order"));
  await waitFor(() => artifacts.listPlanningArtifactsOfKind(f.project.id, "film.scenes").length === 2 && /Plan v2 accepted/.test(flat(tray(draw()) ?? "")), "the order is accepted, and its board written");
  assert.deepEqual(puts, [{ structure: { base, ops: [{ op: "move-shot", shot: a, scene: `${units[1]}-scene-1`, index: 1 }] } }], "Alt+→ made the draft; the tray's accept sent it, and nothing else");
});
