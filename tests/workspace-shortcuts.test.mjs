/**
 * THE KEYS, IN ONE TABLE (spec §5.1, P5): no key means two things in scopes that are live together; each key resolves to
 * its one row where it is live; nothing acts while typing; and the mounted workspace acts on the table: E opens Editor
 * mode on Still, Motion and Edit, 4–7 then choose its lens (not the stage), Esc closes it, and `?` lists every row.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { SHORTCUTS, SHORTCUT_CONTEXTS, shortcutConflicts, shortcutFor, shortcutScopes, shortcutTyping } from "@/lib/projects/workspace-shortcuts";

test("no key means two things where its scopes are live together, and the check itself catches a doubled key", () => {
  assert.deepEqual(shortcutConflicts(), []);
  const doubled = [...SHORTCUTS, { ...SHORTCUTS.find(row => row.action === "tool-blade"), action: "snap" }];
  assert.deepEqual(shortcutConflicts(doubled), ["b: tool-blade and snap"], "a second meaning for B is reported");
  /* Stage digits and Editor mode's lens digits share keys and are never live together. */
  assert.ok(!SHORTCUT_CONTEXTS.some(context => context.includes("stages") && context.includes("layer")));
  for (const row of SHORTCUTS) {
    const context = SHORTCUT_CONTEXTS.find(scopes => scopes.includes(row.scope));
    for (const chord of row.chords) assert.equal(shortcutFor({ key: chord.key, metaKey: chord.mod, shiftKey: chord.shift, altKey: chord.alt }, context)?.action, row.action, `${row.keys} is ${row.action}`);
  }
});

test("each key resolves to its row only where it is live", () => {
  const closed = shortcutScopes({ layer: false, cut: true }), open = shortcutScopes({ layer: true, cut: true });
  assert.equal(shortcutFor({ key: "4" }, closed).action, "stage-board");
  assert.equal(shortcutFor({ key: "4" }, open).action, "lens-board", "in Editor mode 4–7 choose the lens");
  assert.equal(shortcutFor({ key: "1" }, open), null, "the stages are not keys inside Editor mode");
  assert.equal(shortcutFor({ key: "e" }, open), null);
  assert.equal(shortcutFor({ key: "k" }, closed).action, "shuttle-stop");
  assert.equal(shortcutFor({ key: "k", metaKey: true }, closed).action, "split");
  assert.equal(shortcutFor({ key: "K", ctrlKey: true }, closed).action, "split");
  assert.equal(shortcutFor({ key: "l", metaKey: true }, closed).action, "link");
  assert.equal(shortcutFor({ key: "Delete", shiftKey: true }, closed).action, "ripple-delete");
  assert.equal(shortcutFor({ key: "z", metaKey: true, shiftKey: true }, closed).action, "redo");
  assert.equal(shortcutFor({ key: "?", shiftKey: true }, closed).action, "help");
  assert.equal(shortcutFor({ key: "b" }, shortcutScopes({ layer: false, cut: false })), null, "the blade is a key only where the cut is on screen");
  assert.equal(shortcutFor({ key: "s" }, closed).action, "snap", "S is snap now; B is the blade");
  assert.equal(shortcutTyping({ tagName: "TEXTAREA" }), true);
  assert.equal(shortcutTyping({ tagName: "DIV", closest: selector => selector.includes("input") ? {} : null }), true, "inside a field's own wrapper");
  assert.equal(shortcutTyping({ tagName: "BODY" }), false);
  assert.ok(SHORTCUTS.every(row => !/render|generate|queue/i.test(row.label)), "no key queues GPU work");
});

async function workspace(context, project, search) {
  const oldWindow = globalThis.window, listeners = [], location = { search };
  globalThis.window = { location, history: { state: null, replaceState(_state, _title, url) { location.search = url.includes("?") ? `?${url.split("?")[1]}` : ""; } },
    addEventListener(name, fn) { listeners.push([name, fn]); }, removeEventListener(name, fn) { const at = listeners.findIndex(row => row[0] === name && row[1] === fn); if (at >= 0) listeners.splice(at, 1); } };
  context.mock.timers.enable({ apis: ["setInterval"] });
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    assert.equal(init.method ?? "GET", "GET", "keys write nothing");
    return String(url).endsWith("/active-work") ? Response.json({ shots: [] }) : Response.json({ error: "not in this test" }, { status: 404 });
  });
  const runtime = await componentRuntime({ mountEffects: true });
  context.after(() => { runtime.dispose(); if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
  const draw = () => runtime.render(ProjectWorkspace, { initialProject: project, ltxWorkflowPackages: {} });
  const press = async key => { for (const [name, fn] of [...listeners]) if (name === "keydown") fn({ key, target: { tagName: "BODY" }, preventDefault() {} }); await runtime.flushEffects(); return draw(); };
  draw(); await runtime.flushEffects();
  return { draw, press, location };
}
const layerOf = tree => renderedNodes(tree, node => node.props.component === "@/components/editor/editor-mode-layer:EditorModeLayer")[0];
const stageOf = tree => renderedNodes(tree, node => node.props["data-stage"])[0]?.props["data-stage"];

test("E opens Editor mode over the stage, 4–7 choose its lens, Esc closes it, and the address says so", async context => {
  const project = { ...mkProject([mkShot({ id: "s1", index: 1, sceneNumber: 1 })]), castPolicy: "none" };
  const { draw, press, location } = await workspace(context, project, "?stage=still&shot=s1");
  assert.equal(layerOf(draw()), undefined);
  let tree = await press("e");
  assert.equal(layerOf(tree).props.lens, "still", "opened from Still, on Still's lens");
  assert.equal(layerOf(tree).props.shot.id, "s1", "with the stage's shot");
  assert.match(location.search, /editor=1/); assert.match(location.search, /lens=still/);
  tree = await press("6");
  assert.equal(layerOf(tree).props.lens, "motion", "6 is the Motion lens inside Editor mode");
  assert.match(location.search, /lens=motion/);
  tree = await press("7");
  assert.equal(layerOf(tree).props.lens, "edit");
  assert.equal(stageOf(tree), "still", "and the stage under it did not change");
  tree = await press("Escape");
  assert.equal(layerOf(tree), undefined);
  assert.doesNotMatch(location.search, /editor=/);
  tree = await press("7");
  assert.equal(stageOf(tree), "edit", "closed, 7 is the Edit stage again");
  assert.equal(layerOf(await press("1")), undefined); assert.equal(stageOf(draw()), "brief");
  assert.equal(layerOf(await press("e")), undefined, "Editor mode opens from Still, Motion and Edit, not from Brief");
});

test("? lists every row of the one table, bright where it is live", async context => {
  const project = { ...mkProject([mkShot({ id: "s1", index: 1 })]), castPolicy: "none" };
  const { press } = await workspace(context, project, "?stage=still&shot=s1");
  const tree = await press("?");
  const dialog = renderedNodes(tree, node => node.props.role === "dialog" && node.props["aria-label"] === "Keyboard shortcuts")[0];
  const rows = renderedNodes(dialog, node => node.props["data-shortcut"]);
  assert.deepEqual(rows.map(node => node.props["data-shortcut"]).sort(), SHORTCUTS.map(row => row.action).sort());
  assert.equal(rows.find(node => node.props["data-shortcut"] === "editor-open").props["data-live"], "");
  assert.equal(rows.find(node => node.props["data-shortcut"] === "tool-blade").props["data-live"], undefined, "the cut's keys are dimmed where the cut is not on screen");
  assert.match(renderedText(dialog), /1\s+Brief[\s\S]*7\s+Edit/);
});
