/**
 * COMPARE LOOKS PRESELECTS ONLY WHAT WAS CHOSEN FOR THE PIECE (#165). The owner
 * opened a board and found three saved looks already selected that did not fit
 * the piece ("none of these styles fit this"). Directions written for this
 * piece are preselected; the house catalog and saved looks are listed, none
 * selected, with a line saying why and where new looks come from.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const stamp = "2026-09-14T00:00:00.000Z";
const CONTRACT = { version: 3, world: "a void", staging: "", light: "", filmLook: "", tags: "", styleTags: "" };
const panel = { id: "p1", order: 0, sceneNumber: 1, beat: "BEFORE EXISTENCE", sketchPrompt: "a void", seed: 1, camera: "static", art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: stamp, updatedAt: stamp };
const board = (over = {}) => ({ version: 1, id: "b", title: "Storyboard", panels: [panel], styleContract: CONTRACT, createdAt: stamp, updatedAt: stamp, ...over });
const candidate = (title) => ({ title, direction: `${title} for this piece`, catalogId: null, catalogName: null, fromSeed: false, contract: { ...CONTRACT, world: title, tags: title } });

async function bakeoff(context, props) {
  context.mock.method(globalThis, "fetch", async (url) => {
    if (String(url) === "/api/styles") return Response.json({ styles: [] });
    throw new Error(`unexpected ${url}`);
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-style-bakeoff"] });
  context.after(() => runtime.dispose());
  const { StoryboardStyleBakeoff } = await runtime.load("@/components/storyboard/storyboard-style-bakeoff");
  return runtime.render(StoryboardStyleBakeoff, { projectId: "p", disabled: false, onBoardChanged: () => {}, ...props });
}

test("with no looks written for the piece, nothing from the catalog is preselected and the board says why", async (context) => {
  const tree = await bakeoff(context, { board: board() });
  assert.match(renderedText(tree), /0\s+selected/);
  assert.match(renderedText(tree), /not looks chosen for this piece, so none is selected/);
});

test("directions written for this piece are preselected, and the catalog note is not shown", async (context) => {
  const tree = await bakeoff(context, { board: board({ styleCandidates: [candidate("Signal in the Void"), candidate("The First Interval"), candidate("Pressure Field")] }) });
  assert.match(renderedText(tree), /3\s+selected/);
  assert.doesNotMatch(renderedText(tree), /not looks chosen for this piece/);
});
