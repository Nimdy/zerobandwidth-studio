import assert from "node:assert/strict";
import { test } from "node:test";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

/**
 * THE BOARD'S OWN STEPS ARE ON THE DOCK'S LINE (2026-09-27). On Board the planning dock, closed by default, also
 * holds "Sketch the board" and "Bind stills from the board", the one control that binds the built shots' stills
 * from their panels. The dock's line and its Review count were built from the planning stages alone, so once those
 * were accepted it read "… accepted" with a quiet Open over a board whose stills were never bound, and nothing said
 * that anything waited on the artist. The panels still to draw and the stills still to bind are said on the line and
 * counted in its Review; a still bound from its panel's current drawing is not.
 */
const model = await import("@/lib/projects/planning/planning-card-model");
const HEX = "a".repeat(64);

function panel(id, order, { art = true, landing = null } = {}) {
  return {
    id, order, sceneNumber: 1, beat: id, sketchPrompt: `words of ${id}`, holdSeconds: 2,
    plan: { landing, artistEdits: [] },
    art: art ? { ref: ref(`${id}.png`, "storyboard"), runId: `run-${id}`, width: 1024, height: 576 } : null,
  };
}
/** A still direction bound from a panel's drawing, as `bindDirectorStills` writes it. */
function boundFrom(panelId, runId) {
  return {
    version: 1, exactInstruction: "A lump of clay on the wheel.", compositionText: "", subjectText: "",
    treatment: { mode: "custom", text: "" }, revision: HEX, acceptedAt: "2026-09-27T00:00:00.000Z",
    inputs: [{ role: "composition", origin: { kind: "drawing", panelId, runId }, ref: ref(`${panelId}.png`, "storyboard"), sha256: HEX, byteLength: 10 }],
  };
}
function board(shots) {
  const project = mkProject(shots);
  project.storyboardBoard = { version: 1, panels: [panel("a", 0), panel("b", 1), panel("c", 2), panel("d", 3, { art: false })], concepts: [] };
  return project;
}
const shotOf = (id, panelId, extra = {}) => ({ ...mkShot({ id }), storyboardPanelId: panelId, ...extra });

test("a built shot's still waits on the bind until it is bound from its panel's current drawing", () => {
  const project = board([
    shotOf("s-a", "a"), // never bound
    shotOf("s-b", "b", { stillDirection: boundFrom("b", "run-b") }), // bound from b's drawing
    shotOf("s-c", "c", { stillDirection: boundFrom("c", "run-older") }), // bound from an older drawing of c
    shotOf("s-d", "d"), // its panel is not drawn yet: it waits on the sketch first
    shotOf("s-x", null), // not from the board
  ]);
  assert.equal(model.directorStillsToBind(project, []), 2, "a and c");
  assert.equal(model.directorStillsToBind(project, ["a"]), 1, "a's drawing is stale: it is sketched again before it binds");
});

const dockClass = (tree) => renderedNodes(tree, (node) => node.props["aria-label"] === "Director planning")[0].props.className;
async function mountDock(t, project) {
  const accepted = (key = "") => ({ key, status: "accepted", acceptedId: "v1", acceptedVersion: 1, acceptedOrigin: "planner", draftIds: [], locked: false, stale: false, staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [] });
  const row = (stage, order, keyed, keys) => ({ stage, kind: stage, passVersion: "1", schemaVersion: 1, order, keyed, choosable: false, keysError: null, keys });
  t.mock.method(globalThis, "fetch", async (url) => {
    const { pathname } = new URL(String(url), "http://sandbox");
    if (pathname === "/api/projects/p/planning") return Response.json({ projectId: "p", stages: [row("section-plan", 1, false, [accepted()]), row("shots", 2, true, [accepted("0")]), row("revise-panel", 3, true, [accepted("0")])] });
    if (pathname.startsWith("/api/projects/p/planning/")) return Response.json({ stage: "x", kind: "x", key: "", versions: [], jobs: [] });
    if (pathname === "/api/projects/p/director/stills/bind") return Response.json({ engines: [], defaultEngine: null });
    if (pathname === "/api/gpu/busy") return Response.json({ busy: null });
    throw new Error(`no request expected: ${pathname}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/planning-card", "@/components/director/pitch-look-board"] });
  t.after(() => runtime.dispose());
  const { PlanningCard } = await runtime.load("@/components/director/planning-card");
  const props = { project, characters: [], focus: "board", staleSketchPanelIds: [], docked: true, onProjectUpdated() {}, onBoardChanged() {} };
  const draw = () => runtime.render(PlanningCard, props);
  for (let tick = 0; tick < 40; tick += 1) {
    draw(); await runtime.flushEffects();
    if (/Section plan/.test(renderedText(draw()))) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const tree = draw();
  const status = renderedNodes(tree, (node) => node.props["aria-label"] === "Planning status")[0];
  const toggle = renderedNodes(tree, (node) => node.type === "button" && node.props["aria-controls"] === "planning-dock-board")[0];
  return { tree, status, toggle };
}

test("on Board, with every planning stage accepted, the dock's line says the panels to draw and the stills to bind, and its Review counts them", async (t) => {
  const waiting = await mountDock(t, board([shotOf("s-a", "a"), shotOf("s-b", "b", { stillDirection: boundFrom("b", "run-b") })]));
  const line = renderedText(waiting.status).replace(/\s+/g, " ");
  assert.match(line, /Section plan accepted/, "the stages as before");
  assert.match(line, /From the board 1 panel to draw, 1 still to bind/, "and what the board's own steps wait on");
  assert.match(renderedText(waiting.toggle).replace(/\s+/g, " "), /Review \(2\)/);
  assert.match(dockClass(waiting.tree), /border-accent/, "and the line is lit, as it is for a stage that waits");

  /* Everything drawn and bound: nothing waits, and the line is quiet again. */
  const settled = board([shotOf("s-a", "a", { stillDirection: boundFrom("a", "run-a") })]);
  settled.storyboardBoard.panels = settled.storyboardBoard.panels.filter((entry) => entry.art);
  const quiet = await mountDock(t, settled);
  assert.doesNotMatch(renderedText(quiet.status), /From the board/);
  assert.equal(renderedText(quiet.toggle).trim(), "Open");
  assert.doesNotMatch(dockClass(quiet.tree), /border-accent/);
});
