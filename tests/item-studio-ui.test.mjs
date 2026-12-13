/**
 * THE ITEM STUDIO, mounted, with HTTP intercepted (2026-09-29). The grid opens
 * one item's studio; its gallery makes an earlier render the image; a render
 * from earlier words cannot be used; Render preview sends the exact settings
 * the studio shows; and a new item opens straight into its studio. The routes
 * and store behind these are held by tests/item-renders.test.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const CLIENTS = ["@/components/item-library", "@/components/use-media-render-poll"];
const CHEST = "33333333-3333-4333-8333-333333333333";
const image = (filename) => ({ filename, subfolder: `item-library/${CHEST}/reference`, type: "output" });
const chest = (overrides = {}) => ({ id: CHEST, type: "prop", name: "The golden chest", description: "An ornate golden chest with a heavy lid.", image: image("second.png"),
  promptId: null, lastRenderRunId: null, imageRunId: "run-2", renderError: null, createdAt: "2026-09-29T12:00:00Z", updatedAt: "2026-09-29T12:00:00Z", ...overrides });
const entry = (runId, filename, overrides = {}) => ({ runId, ref: image(filename), prompt: `prompt ${runId}`, seed: 7, width: 1024, height: 1024,
  settledAt: "2026-09-29T12:00:00Z", current: false, sameWords: true, ...overrides });
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");

async function library(context, records) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: CLIENTS });
  context.after(() => runtime.dispose());
  const { ItemLibrary } = await runtime.load("@/components/item-library");
  const render = () => runtime.render(ItemLibrary, { initial: records });
  render();
  await runtime.flushEffects();
  return { runtime, render };
}

/* Click, render, run the effects that click scheduled (the gallery read), and let their answers land. */
async function open(view, attribute, id) {
  await clickRendered(renderedNodes(view.render(), (node) => node.props?.[attribute] === id)[0]);
  view.render();
  await view.runtime.flushEffects();
  for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  view.render();
}

test("the grid opens an item's studio, whose gallery makes an earlier render the image", async (context) => {
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET" && url === `/api/items/${CHEST}/renders`) {
      return Response.json({ entries: [entry("run-2", "second.png", { current: true }), entry("run-1", "first.png", { seed: 42 })] });
    }
    sent.push({ url, method, body: options.body ? JSON.parse(options.body) : null });
    return Response.json({ item: chest({ image: image("first.png"), imageRunId: "run-1", updatedAt: "2026-09-29T12:05:00Z" }) });
  });
  const view = await library(context, [chest()]);
  await open(view, "data-item-tile", CHEST);
  assert.match(text(view.render()), /The golden chest/);
  assert.match(text(view.render()), /Renders · 2/);
  await open(view, "data-item-render", "run-1");
  assert.match(text(view.render()), /An earlier render/);
  assert.match(text(view.render()), /seed 42/);
  await clickRendered(renderedButton(view.render(), "Use this render"));
  assert.deepEqual(sent, [{ url: `/api/items/${CHEST}/image`, method: "PUT", body: { runId: "run-1" } }]);
  assert.match(renderedNodes(view.render(), (node) => node.type === "img")[0].props.src, /first\.png/, "the grid tile shows the image the server now holds");
});

test("an item render drawn from earlier words is shown, but cannot be made the image", async (context) => {
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    assert.equal(options.method ?? "GET", "GET", "nothing is written");
    return Response.json({ entries: [entry("run-2", "second.png", { current: true }), entry("run-1", "first.png", { sameWords: false })] });
  });
  const view = await library(context, [chest()]);
  await open(view, "data-item-tile", CHEST);
  await open(view, "data-item-render", "run-1");
  assert.match(text(view.render()), /drawn from earlier words/);
  assert.equal(renderedButton(view.render(), "Use this render").props.disabled, true);
});

test("Render preview again sends the exact prompt, seed and size the studio shows", async (context) => {
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET") return Response.json({ entries: [] });
    sent.push({ url, method, body: JSON.parse(options.body) });
    return Response.json({ phase: "queued", item: chest({ promptId: "run-3", lastRenderRunId: "run-3" }), runId: "run-3", run: null });
  });
  const view = await library(context, [chest()]);
  await open(view, "data-item-tile", CHEST);
  renderedNodes(view.render(), (node) => node.type === "textarea" && node.props.rows === 5)[0].props.onChange({ target: { value: "The golden chest, lid shut, on black velvet." } });
  renderedNodes(view.render(), (node) => node.type === "input" && node.props.type === "number")[0].props.onChange({ target: { value: "17" } });
  await clickRendered(renderedButton(view.render(), "↻ Render preview again"));
  assert.deepEqual(sent, [{ url: `/api/items/${CHEST}/render`, method: "POST", body: { prompt: "The golden chest, lid shut, on black velvet.", seed: 17, width: 1024, height: 1024 } }]);
});

test("a new item opens straight into its studio", async (context) => {
  const made = chest({ id: "44444444-4444-4444-8444-444444444444", name: "Key", description: "A small brass key.", image: null, imageRunId: null });
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET") return Response.json({ entries: [] });
    assert.equal(url, "/api/items");
    return Response.json({ item: made });
  });
  const view = await library(context, [chest()]);
  await clickRendered(renderedButton(view.render(), "+ Add item"));
  renderedNodes(view.render(), (node) => node.type === "input" && node.props.placeholder === "Cracked gold telephone")[0].props.onChange({ target: { value: "Key" } });
  renderedNodes(view.render(), (node) => node.type === "input" && String(node.props.placeholder).startsWith("vintage rotary"))[0].props.onChange({ target: { value: "A small brass key." } });
  await renderedNodes(view.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  view.render();
  await view.runtime.flushEffects();
  assert.match(text(view.render()), /Key A small brass key\..*✨ Render preview/, "its studio is open, ready to render");
});
