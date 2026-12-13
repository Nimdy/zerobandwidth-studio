/**
 * ADVANCED MODE (#153): every Shot and every hand control without the
 * Director, built on today's owners: the still editor, the shared render
 * queue and the scoped Shot and scene routes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mountedArtistWorkspace } from "./artist-workspace-harness.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { artistDirection, artistIdentityInput } from "./artist-direction-fixture.mjs";

const leaf = (tree, name) => renderedNodes(tree, n => n.props.component === name);
const stageOf = tree => renderedNodes(tree, n => n.props["data-stage"])[0]?.props["data-stage"];
const readsOnly = (url, init = {}) => {
  assert.equal(init.method ?? "GET", "GET", "switching modes and stages writes nothing");
  if (String(url).endsWith("/active-work")) return Response.json({ shots: [] });
  throw new Error(`unexpected request ${url}`);
};

test("Advanced replaces the Director with a production rail and one Shot overview, without duplicating the render queue", async context => {
  const project = { ...mkProject([mkShot({ id: "s1", index: 0, sceneNumber: 1 }), mkShot({ id: "s2", index: 1, sceneNumber: 2 })]), castPolicy: "none", brief: "a paper city" };
  const client = await mountedArtistWorkspace(context, { search: "?stage=still", handle: readsOnly, clientModules: ["@/components/advanced/shot-overview", "@/components/advanced/shot-inspector"] });
  let tree = client.draw(project); await client.runtime.flushEffects(); tree = client.draw(project);
  assert.equal(stageOf(tree), "still");
  assert.equal(leaf(tree, "@/components/director/director-sidebar:DirectorSidebar").length, 1, "Director mode is the default");
  assert.equal(leaf(tree, "@/components/project-render-queue:ProjectRenderQueue").length, 1);

  const mode = renderedNodes(tree, n => n.props["aria-label"] === "Workspace mode")[0];
  await renderedButton(mode, "Advanced").props.onClick();
  tree = client.draw(project);
  assert.equal(leaf(tree, "@/components/director/director-sidebar:DirectorSidebar").length, 0, "Advanced has no Director");
  const rail = renderedNodes(tree, n => n.type === "aside" && n.props["aria-label"] === "Production rail")[0];
  assert.ok(rail, "the production rail is present");
  assert.equal(leaf(rail, "@/components/activity-log:ActivityLog").length, 1);
  const queues = leaf(tree, "@/components/project-render-queue:ProjectRenderQueue");
  assert.equal(queues.length, 1, "one render queue: the rail's, with both verbs");
  assert.equal(queues[0].props.only, undefined);
  assert.ok(renderedNodes(rail, n => n.props.id === "project-render-budget").length === 1, "render defaults live in the rail");
  assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Shot overview").length, 1);
  assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Shots in film order").length, 0, "the Director mode strip is replaced, not doubled");
  assert.equal(leaf(tree, "@/components/shot-creative-editor:ShotCreativeEditor").length, 1, "the still editor stays the only still author");
  assert.equal(renderedNodes(tree, n => n.type === "button" && renderedText(n) === "Plan with Director").length, 0);
});

test("keyboard: 1–7 open stages, ? lists the keys, and nothing fires while typing", async context => {
  const project = { ...mkProject([]), castPolicy: "none" };
  const client = await mountedArtistWorkspace(context, { handle: readsOnly });
  let tree = client.draw(project); await client.runtime.flushEffects();
  const key = client.listeners.get("keydown");
  assert.equal(typeof key, "function");
  key({ key: "4", target: { tagName: "BODY" } });
  tree = client.draw(project);
  assert.equal(stageOf(tree), "board");
  key({ key: "2", target: { tagName: "TEXTAREA" } });
  tree = client.draw(project);
  assert.equal(stageOf(tree), "board", "typing a digit into a field is words, not navigation");
  key({ key: "?", target: { tagName: "BODY" } });
  tree = client.draw(project);
  const dialog = renderedNodes(tree, n => n.props.role === "dialog" && n.props["aria-label"] === "Keyboard shortcuts")[0];
  assert.match(renderedText(dialog), /1\s+Brief[\s\S]*7\s+Edit/);
  key({ key: "Escape", target: { tagName: "BODY" } });
  assert.equal(renderedNodes(client.draw(project), n => n.props.role === "dialog").length, 0);
});

async function overview(context, project, handler) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => { requests.push({ url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null }); return handler(String(url), init); });
  const runtime = await componentRuntime({ clientModules: ["@/components/advanced/shot-overview"] });
  context.after(() => runtime.dispose());
  const { ShotOverview } = await runtime.load("@/components/advanced/shot-overview");
  const state = { project, selected: [] };
  const draw = () => runtime.render(ShotOverview, { project: state.project, selectedShotId: null, onSelect: id => state.selected.push(id), onProjectUpdated: next => { state.project = next; } });
  return { draw, requests, state };
}

test("the overview groups Shots by scene and adds or reorders through the scoped routes", async context => {
  const shots = [mkShot({ id: "a", index: 0, sceneNumber: 1, label: "Open" }), mkShot({ id: "b", index: 1, sceneNumber: 2, label: "Reach" }), mkShot({ id: "c", index: 2, sceneNumber: 0, label: "Loose" })];
  const project = { ...mkProject(shots), castPolicy: "none" };
  const client = await overview(context, project, (url, init) => {
    if (url.endsWith("/shots") && init.method === "POST") return Response.json({ shot: mkShot({ id: "new", index: 3, sceneNumber: JSON.parse(init.body).sceneNumber }) }, { status: 201 });
    // As the route does: scenes renumbered and the Shots re-flowed into the new order.
    if (url.endsWith("/scenes/reorder")) return Response.json({ project: { ...project, shots: [{ ...shots[1], index: 0, sceneNumber: 1 }, { ...shots[0], index: 1, sceneNumber: 2 }, shots[2]] } });
    throw new Error(`unexpected ${url}`);
  });
  let tree = client.draw();
  const text = renderedText(tree);
  assert.ok(text.indexOf("Scene 1") < text.indexOf("Scene 2") && text.indexOf("Scene 2") < text.indexOf("Ungrouped"), "scenes in film order, ungrouped last");

  /* The slate's button says "+ Add shot"; its name says which scene. */
  await clickRendered(renderedNodes(tree, n => n.type === "button" && n.props["aria-label"] === "Add shot to scene 2")[0]);
  assert.deepEqual(client.requests.at(-1), { url: "/api/projects/p/shots", method: "POST", body: { sceneNumber: 2 } });
  assert.deepEqual(client.state.selected, ["new"], "the new Shot is selected for its editor");

  tree = client.draw();
  await clickRendered(renderedButton(tree, "Add scene"));
  assert.deepEqual(client.requests.at(-1).body, { sceneNumber: 3 }, "a new scene is the next scene number");

  tree = client.draw();
  const later = renderedNodes(tree, n => n.props["aria-label"] === "Move scene 1 later")[0];
  await clickRendered(later);
  assert.deepEqual(client.requests.at(-1), { url: "/api/projects/p/scenes/reorder", method: "POST", body: { order: [2, 1, 3] } }, "the scene added above is part of the order");
  assert.equal(client.state.project.shots[0].id, "b", "the reordered project from the route is shown");
  tree = client.draw();
  await clickRendered(renderedNodes(tree, n => n.props["aria-label"] === "Move scene 2 earlier")[0]);
  assert.deepEqual(client.requests.at(-1).body, { order: [2, 1] }, "moving earlier swaps with the scene before");
});

test("a refused add is shown and nothing is selected", async context => {
  const project = { ...mkProject([mkShot({ id: "a", index: 0, sceneNumber: 1 })]), castPolicy: "none" };
  const client = await overview(context, project, () => Response.json({ error: "This project is being edited elsewhere." }, { status: 409 }));
  await clickRendered(renderedButton(client.draw(), "Add shot"));
  assert.match(renderedText(client.draw()), /being edited elsewhere/);
  assert.deepEqual(client.state.selected, []);
});

test("the inspector shows the exact accepted instruction, its images in order, and the motion text the clip uses", async context => {
  const runtime = await componentRuntime({ clientModules: ["@/components/advanced/shot-inspector"] }); context.after(() => runtime.dispose());
  const { ShotInspector } = await runtime.load("@/components/advanced/shot-inspector");
  const instruction = "Use Image 1 for the place.\n\nKeep her dress and face from Image 1.";
  const project = { ...mkProject([]), castDescriptors: { c1: { name: "Bandwidth", description: "" } } };
  const accepted = { ...mkShot({ id: "s", index: 4, sceneNumber: 2, prompt: "old keyframe words" }), motionPrompt: "She walks into the water.", stillDirection: artistDirection([artistIdentityInput], instruction) };
  const tree = runtime.render(ShotInspector, { project, shot: accepted });
  const text = renderedText(tree);
  assert.ok(renderedNodes(tree, n => renderedText(n) === instruction).length > 0, "the instruction is shown verbatim");
  assert.match(text, /Image\s+1\s+·\s+identity · Bandwidth, identity source/);
  assert.match(text, /She walks into the water\./);
  assert.doesNotMatch(text, /old keyframe words/, "separated motion text wins over the keyframe words");
  const unaccepted = renderedText(runtime.render(ShotInspector, { project, shot: { ...mkShot({ id: "t", prompt: "" }), motionPrompt: "" } }));
  assert.match(unaccepted, /Not accepted yet/);
});

test("the overview is one dense grid: each scene opens on a slate tile and its shots follow in the same grid, never a row per scene", async context => {
  /* 43 Shots in 12 scenes took ~2,700px before the Still editor (2026-09-26): each scene held a full row of tiles, however few it had. */
  const shots = [
    mkShot({ id: "a", index: 0, sceneNumber: 1, label: "Open" }), mkShot({ id: "b", index: 1, sceneNumber: 1, label: "Turn" }),
    mkShot({ id: "c", index: 2, sceneNumber: 2, label: "Reach" }), mkShot({ id: "d", index: 3, sceneNumber: 0, label: "Loose" }),
  ];
  const client = await overview(context, { ...mkProject(shots), castPolicy: "none" }, () => { throw new Error("no request"); });
  const tree = client.draw();
  const grids = renderedNodes(tree, n => /\bgrid-cols-\[repeat\(auto-fill/.test(n.props.className ?? ""));
  assert.equal(grids.length, 1, "one grid holds every scene");
  const groups = renderedNodes(grids[0], n => n.props.role === "group");
  assert.deepEqual(groups.map(n => n.props["aria-label"]), ["Scene 1", "Scene 2", "Ungrouped"]);
  assert.ok(groups.every(n => n.props.className === "contents"), "a scene's slate and tiles are cells of the one grid");
  const tiles = (group) => renderedNodes(group, n => n.type === "button" && typeof n.props["aria-pressed"] === "boolean").length;
  assert.deepEqual(groups.map(tiles), [2, 1, 1], "each scene's shots follow its slate");
  assert.match(renderedText(groups[0]).replace(/\s+/g, " "), /Scene 1 .*2 shots .*\+ Add shot/);
  assert.equal(renderedNodes(groups[0], n => n.type === "button" && n.props["aria-label"] === "Add shot to scene 1").length, 1, "the slate's add names its scene");
});
