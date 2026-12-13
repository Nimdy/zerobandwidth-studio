/**
 * HOW THE PANELS ARE DRAWN, ON THE BOARD (#165). The engine picker offers what
 * the board read says this machine draws with, always shows the board's own
 * engine, saves through the contract's PATCH with the board's contract,
 * fidelity and medium unchanged, says a refusal in words, and holds still
 * while a panel sketches.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const CONTRACT = { version: 3, world: "a void of light", staging: "the place alone", light: "", filmLook: "neon steelwave", tags: "Cosmic", styleTags: "" };
const panel = (over = {}) => ({ id: "p1", order: 0, sceneNumber: 1, beat: "b", sketchPrompt: "a walkway", seed: 1, camera: "static", art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: "", updatedAt: "", ...over });
const board = (over = {}) => ({ id: "board", title: "Board", panels: [panel()], styleContract: CONTRACT, sketchFidelity: "loose", sketchMedium: "zb-filament", createdAt: "", updatedAt: "", ...over });
const LABELS = ["quick sketch", "sketch from the reference sheet", "FLUX.2 klein", "FLUX.2 klein base", "Z-Image Base"];

async function picker(context, props, handler = () => { throw new Error("no request expected"); }) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null };
    requests.push(call);
    return handler(call);
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-sketch-engine-picker"] });
  context.after(() => runtime.dispose());
  const { StoryboardSketchEnginePicker } = await runtime.load("@/components/storyboard/storyboard-sketch-engine-picker");
  const state = { board: props.board, changed: [] };
  const draw = () => runtime.render(StoryboardSketchEnginePicker, { projectId: "p", disabled: false, ...props, board: state.board, onBoardChanged: (next) => { state.changed.push(next); state.board = next; } });
  return { draw, requests, state };
}
const offered = (tree) => renderedNodes(tree, (node) => node.type === "button").map((node) => renderedText(node).replace(/\s+/g, " ").trim()).filter((text) => LABELS.includes(text));

test("the picker offers only what this machine draws with, and always shows the board's own engine", async (context) => {
  const before = await picker(context, { board: board(), engines: null });
  /* Only the quick sketch draws on every machine since `reference` was scoped
   * to the 5090 with its Qwen packages (2026-09-23). */
  assert.deepEqual(offered(before.draw()), ["quick sketch"], "before the board read arrives, only what every machine draws");
  const spark = await picker(context, { board: board(), engines: ["quick", "reference", "flux2-klein", "flux2-klein-base", "z-image-base"] });
  assert.deepEqual(offered(spark.draw()), LABELS);
  const carried = await picker(context, { board: board({ sketchEngine: "z-image-base" }), engines: ["quick", "reference"] });
  const tree = carried.draw();
  assert.deepEqual(offered(tree), ["quick sketch", "sketch from the reference sheet", "Z-Image Base"], "a board on a Spark engine read on the 5090 still shows where it is");
  assert.equal(renderedButton(tree, "Z-Image Base").props["aria-pressed"], true);
  assert.match(renderedText(tree), /DGX Spark only, for the sketch comparison/, "the current engine's hint is written out, not only a tooltip");
});

test("choosing an engine saves it on the contract's PATCH with the board's own contract, fidelity and medium, and says what goes stale", async (context) => {
  const saved = board({ sketchEngine: "flux2-klein" });
  const client = await picker(context, { board: board({ panels: [panel({ art: { ref: { filename: "a.png", subfolder: "s", type: "output" } } }), panel({ id: "p2" })] }), engines: ["quick", "reference", "flux2-klein"] }, (call) => {
    assert.equal(`${call.method} ${call.url}`, "PATCH /api/projects/p/storyboard-board");
    return Response.json({ board: saved });
  });
  let tree = client.draw();
  assert.match(renderedText(tree), /Changing the style, the figures or the engine marks the drawn panel out of date; the sketch pass redraws it\./);
  await clickRendered(renderedButton(tree, "FLUX.2 klein"));
  const { storyboardBoardStyleContract } = await import("@/lib/projects/storyboard-board-types");
  assert.deepEqual(client.requests.map((r) => r.body), [{ styleContract: storyboardBoardStyleContract(board()), sketchFidelity: "loose", sketchMedium: "zb-filament", sketchEngine: "flux2-klein" }], "the board's contract as it reads, unchanged; no styleConfirmed");
  assert.deepEqual(client.state.changed.at(-1), saved);
  tree = client.draw();
  assert.equal(renderedButton(tree, "FLUX.2 klein").props["aria-pressed"], true);
});

test("a refusal is said in words and nothing changes; a sketching panel holds the engine and the anchor", async (context) => {
  const client = await picker(context, { board: board(), engines: ["quick", "reference", "flux2-klein"] }, () => Response.json({ error: "\"FLUX.2 klein\" draws only on the DGX Spark, where its weights are installed, and this machine is not a Spark." }, { status: 409 }));
  await clickRendered(renderedButton(client.draw(), "FLUX.2 klein"));
  const tree = client.draw();
  assert.match(renderedText(renderedNodes(tree, (node) => node.props.role === "alert")), /draws only on the DGX Spark/);
  assert.deepEqual(client.state.changed, []);
  const busy = await picker(context, { board: board({ sketchEngine: "reference", panels: [panel({ artRunId: "run-1" })] }), engines: ["quick", "reference"] });
  const held = busy.draw();
  assert.equal(renderedButton(held, "quick sketch").props.disabled, true);
  assert.equal(renderedNodes(held, (node) => node.type === "input" && node.props.type === "file")[0].props.disabled, true);
  assert.match(renderedText(held), /A panel is sketching/);
});

test("the sketch style and the figures are chosen on the same PATCH, each alone, with the board's contract, fidelity and engine untouched", async (context) => {
  const client = await picker(context, { board: board(), engines: ["quick", "reference"] }, (call) => Response.json({ board: board({ sketchMedium: call.body.sketchMedium, ...(call.body.sketchFigures ? { sketchFigures: call.body.sketchFigures } : {}) }) }));
  let tree = client.draw();
  const select = (label) => renderedNodes(tree, (node) => node.props["aria-label"] === label)[0];
  assert.deepEqual(renderedNodes(select("Sketch style"), (node) => node.type === "option").map((node) => node.props.value),
    ["graphite", "graphite-spot-colour", "luminous-line", "colour-illustration", "zb-filament", "storyboard-pencil", "ink-marker", "blue-line-rough", "charcoal-thumbnail"]);
  assert.deepEqual(renderedNodes(select("How figures are drawn"), (node) => node.type === "option").map((node) => node.props.value), ["people", "silhouettes", "wisps"]);
  await select("Sketch style").props.onChange({ target: { value: "storyboard-pencil" } });
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
  tree = client.draw();
  await select("How figures are drawn").props.onChange({ target: { value: "wisps" } });
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
  const { storyboardBoardStyleContract } = await import("@/lib/projects/storyboard-board-types");
  assert.deepEqual(client.requests.map((r) => r.body), [
    { styleContract: storyboardBoardStyleContract(board()), sketchFidelity: "loose", sketchMedium: "storyboard-pencil" },
    { styleContract: storyboardBoardStyleContract(board()), sketchFidelity: "loose", sketchMedium: "storyboard-pencil", sketchFigures: "wisps" },
  ], "the style alone, then the figures alone with the style already saved; no engine is sent");
  tree = client.draw();
  assert.match(renderedText(tree), /Beings of light, like the Zero and Bandwidth sheets/);
});

/*
 * THE SKETCH STYLE, IN SIGHT ON THE FILM BOARD (owner, 2026-12-06: "I didn't see the option in how I wanted the sketches
 * to look in what style"). The deck's own Sketch style saves the medium through the same PATCH, the board's contract and
 * fidelity unchanged, and holds still while a panel sketches.
 */
test("the Film board's Sketch style shows the board's style and saves a new one through the contract's PATCH", async (context) => {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null });
    return Response.json({ board: board({ sketchMedium: "ink-marker" }) });
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-sketch-engine-picker"] });
  context.after(() => runtime.dispose());
  const { FilmSketchStyle } = await runtime.load("@/components/storyboard/storyboard-sketch-engine-picker");
  const changed = [];
  const draw = (over = {}) => runtime.render(FilmSketchStyle, { projectId: "p", board: board({ sketchMedium: "charcoal-thumbnail" }), disabled: false, onBoardChanged: (next) => changed.push(next), ...over });
  let tree = draw();
  const select = renderedNodes(tree, (node) => node.type === "select" && node.props["aria-label"] === "Sketch style")[0];
  assert.equal(select.props.value, "charcoal-thumbnail");
  assert.match(renderedText(select), /Ink and marker/); assert.match(renderedText(select), /Charcoal thumbnail/);
  await select.props.onChange({ target: { value: "ink-marker" } });
  const { storyboardBoardStyleContract } = await import("@/lib/projects/storyboard-board-types");
  assert.deepEqual(requests.map((r) => `${r.method} ${r.url}`), ["PATCH /api/projects/p/storyboard-board"]);
  assert.deepEqual(requests[0].body, { styleContract: storyboardBoardStyleContract(board()), sketchFidelity: "loose", sketchMedium: "ink-marker" });
  assert.equal(changed.at(-1).sketchMedium, "ink-marker");
  tree = draw({ board: board({ sketchMedium: "charcoal-thumbnail", panels: [panel({ artRunId: "run-1" })] }) });
  assert.equal(renderedNodes(tree, (node) => node.type === "select" && node.props["aria-label"] === "Sketch style")[0].props.disabled, true, "held while a panel sketches");
});
