import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const CLIENTS = ["@/components/item-library", "@/components/location-library", "@/components/use-media-render-poll", "@/components/canvas-studio", "@/components/ingredients-gallery"];
const item = (overrides = {}) => ({ id: "item", type: "prop", name: "Glass bell", description: "A glass bell on velvet.", image: null,
  promptId: null, lastRenderRunId: "run-1", imageRunId: null, renderError: null, createdAt: "2026-09-07T12:00:00Z", updatedAt: "2026-09-07T12:00:00Z", ...overrides });
const location = (overrides = {}) => ({ ...item(), id: "location", name: "Quiet hall", description: "A quiet hall at dawn.", config: {}, ...overrides });
const run = (overrides = {}) => ({ id: "run-1", status: "succeeded", promptId: null, recipeId: "item-reference", recipeVersion: "1",
  receiptPath: "/runs/run-1", updatedAt: "2026-09-07T12:00:01Z", bindings: [{ slotId: "prompt", value: "Exact saved prompt" }], ...overrides });

/*
 * THE LOCATION STUDIO (2026-09-29). A location's settings, receipt and record
 * editor live in the studio dialog a grid tile opens, and the studio reads the
 * location's renders when it opens. These tests open it the way the producer
 * does and answer that read without counting it among the calls they hold.
 */
const RENDERS = "/api/locations/location/renders";
async function openStudio(view) {
  await clickRendered(renderedNodes(view.render(), node => node.props?.["data-location-tile"] === "location")[0]);
  await view.runtime.flushEffects();
}

/* The item studio (2026-09-29) is opened the same way, and reads the item's renders when it opens. */
const ITEM_RENDERS = "/api/items/item/renders";
async function openItemStudio(view) {
  await clickRendered(renderedNodes(view.render(), node => node.props?.["data-item-tile"] === "item")[0]);
  view.render();
  await view.runtime.flushEffects();
}

async function library(context, kind, records, effects = false) {
  if (effects) context.mock.timers.enable({ apis: ["setInterval"] });
  const runtime = await componentRuntime({ mountEffects: effects, clientModules: CLIENTS });
  context.after(() => runtime.dispose());
  const Component = (await runtime.load(`@/components/${kind}-library`))[kind === "item" ? "ItemLibrary" : "LocationLibrary"];
  const props = { initial: records };
  return { runtime, render: () => runtime.render(Component, props) };
}

test("a reloaded item card shows its persisted render failure without discarding the current image", async (context) => {
  let opened = false;
  context.mock.method(globalThis, "fetch", async (url) => {
    assert.ok(opened, "initial rendering must not make requests");
    assert.equal(url, ITEM_RENDERS, "opening the studio reads only its renders");
    return Response.json({ entries: [] });
  });
  const current = item({ image: { filename: "accepted.png", subfolder: "items", type: "output" }, imageRunId: "older-run", renderError: "The preview Run was refused by the guardian." });
  const view = await library(context, "item", [current]);
  assert.match(renderedText(view.render()), /last render failed/, "the grid says a render failed without opening anything");
  assert.match(renderedNodes(view.render(), node => node.type === "img")[0].props.src, /accepted.png/, "and keeps the current image");
  opened = true;
  await openItemStudio(view);
  const tree = view.render();
  assert.match(renderedText(tree), /The preview Run was refused by the guardian\./);
  assert.match(renderedText(tree), /Generated reference/);
  assert.equal(renderedNodes(tree, node => node.type === "img")[0].props.alt, current.name);
  assert.match(renderedNodes(tree, node => node.type === "img")[0].props.src, /accepted.png/);
  assert.equal(renderedNodes(tree, node => node.type === "a" && node.props.href === "/runs/run-1").length, 1);
});

test("reloading an item restores its exact Run settings using only the saved Run projection", async (context) => {
  const current = item();
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    assert.equal(options.method ?? "GET", "GET");
    if (url === ITEM_RENDERS) return Response.json({ entries: [] });
    assert.equal(url, "/api/items/item/render");
    calls.push(url);
    return Response.json({ phase: "completed", item: current, run: run(), runId: "run-1" });
  });
  const view = await library(context, "item", [current], true);
  view.render();
  await view.runtime.flushEffects();
  await openItemStudio(view);
  const tree = view.render();
  assert.deepEqual(calls, ["/api/items/item/render"]);
  assert.match(renderedText(tree), /Exact saved prompt/);
  assert.match(renderedText(tree), /item-reference@1 · succeeded/);
  assert.equal(renderedNodes(tree, node => node.type === "summary" && /Last Run declared settings/.test(renderedText(node))).length, 1);
});

test("a delayed location receipt read cannot overwrite a record saved while it was loading", async (context) => {
  const original = location();
  const updated = { ...original, name: "Renamed after loading began", updatedAt: "2026-09-07T12:01:00Z" };
  let finishRead;
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (url === RENDERS) return Response.json({ entries: [] });
    if (url === "/api/locations/location/render") {
      assert.equal(options.method ?? "GET", "GET");
      return new Promise(resolve => { finishRead = resolve; });
    }
    assert.equal(url, "/api/locations/location");
    assert.equal(options.method, "PATCH");
    assert.equal(JSON.parse(options.body).name, updated.name);
    return Response.json({ location: updated });
  });
  const view = await library(context, "location", [original], true);
  view.render();
  await view.runtime.flushEffects();
  assert.equal(typeof finishRead, "function");
  await openStudio(view);
  await clickRendered(renderedButton(view.render(), "Edit record"));
  const name = renderedNodes(view.render(), node => node.type === "input" && node.props.value === original.name)[0];
  name.props.onChange({ target: { value: updated.name } });
  await clickRendered(renderedButton(view.render(), "Save"));
  assert.match(renderedText(view.render()), /Renamed after loading began/);
  finishRead(Response.json({ phase: "completed", location: original, runId: "run-1", run: run({ recipeId: "location-establishing" }) }));
  await view.runtime.flushEffects();
  assert.match(renderedText(view.render()), /Renamed after loading began/, "a late read is not authority to revert the saved edit");
  assert.match(renderedText(view.render()), /Exact saved prompt/, "the same historical Run evidence can still load");
});

test("an unchanged location can learn the image adopted while its receipt projection was loading", async (context) => {
  const original = location();
  const adopted = { ...original, image: { filename: "new-wide.png", subfolder: "locations", type: "output" }, imageRunId: "run-1", updatedAt: "2026-09-07T12:01:00Z" };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (url === RENDERS) return Response.json({ entries: [] });
    assert.equal(url, "/api/locations/location/render");
    assert.equal(options.method ?? "GET", "GET");
    return Response.json({ phase: "completed", location: adopted, runId: "run-1", run: run({ recipeId: "location-establishing" }) });
  });
  const view = await library(context, "location", [original], true);
  view.render();
  await view.runtime.flushEffects();
  assert.match(renderedNodes(view.render(), node => node.type === "img")[0].props.src, /new-wide.png/);
  await openStudio(view);
  assert.match(renderedText(view.render()), /Generated establishing image/);
});

test("a delayed item receipt cannot replace a newer Run admitted from the card", async (context) => {
  const original = item();
  let finishRead;
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (url === ITEM_RENDERS) return Response.json({ entries: [] });
    assert.equal(url, "/api/items/item/render");
    const method = options.method ?? "GET";
    calls.push(method);
    if (method === "GET") return new Promise(resolve => { finishRead = resolve; });
    assert.equal(method, "POST");
    assert.deepEqual(JSON.parse(options.body), { prompt: original.description, width: 1024, height: 1024 }, "the studio sends the exact settings it shows");
    return Response.json({ phase: "queued", item: { ...original, lastRenderRunId: "run-2", promptId: "run-2" }, runId: "run-2",
      run: run({ id: "run-2", status: "queued", receiptPath: "/runs/run-2", bindings: [{ slotId: "prompt", value: "New Run settings" }] }) });
  });
  const view = await library(context, "item", [original], true);
  view.render();
  await view.runtime.flushEffects();
  await openItemStudio(view);
  await clickRendered(renderedButton(view.render(), "✨ Render preview"));
  assert.match(renderedText(view.render()), /New Run settings/);
  finishRead(Response.json({ phase: "completed", item: original, runId: "run-1", run: run() }));
  await view.runtime.flushEffects();
  assert.match(renderedText(view.render()), /New Run settings/);
  assert.doesNotMatch(renderedText(view.render()), /Exact saved prompt/);
  assert.deepEqual(calls, ["GET", "POST"]);
});

test("a delayed item receipt cannot regress the terminal projection already learned by polling", async (context) => {
  const original = item({ promptId: "run-1" });
  let finishRead;
  let reads = 0;
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (url === ITEM_RENDERS) return Response.json({ entries: [] });
    assert.equal(url, "/api/items/item/render");
    assert.equal(options.method ?? "GET", "GET");
    if (++reads === 1) return new Promise(resolve => { finishRead = resolve; });
    return Response.json({ phase: "completed", item: { ...original, promptId: null }, runId: "run-1",
      run: run({ updatedAt: "2026-09-07T12:02:00Z" }) });
  });
  const view = await library(context, "item", [original], true);
  view.render();
  await view.runtime.flushEffects();
  context.mock.timers.tick(3000);
  await view.runtime.flushEffects();
  await openItemStudio(view);
  assert.match(renderedText(view.render()), /item-reference@1 · succeeded/);
  finishRead(Response.json({ phase: "queued", item: original, runId: "run-1", run: run({ status: "queued" }) }));
  await view.runtime.flushEffects();
  assert.match(renderedText(view.render()), /item-reference@1 · succeeded/);
  assert.equal(reads, 2);
});

test("Canvas tabs follow the URL and preserve unsaved library drafts across tab changes", async (context) => {
  context.mock.method(globalThis, "fetch", () => assert.fail("tab selection does not submit library data"));
  const runtime = await componentRuntime({ clientModules: CLIENTS, searchParams: "tab=locations" });
  const { CanvasStudio } = await runtime.load("@/components/canvas-studio");
  const props = { characters: [], items: [], locations: [] };
  const render = () => runtime.render(CanvasStudio, props);
  const selected = tree => renderedNodes(tree, node => node.type === "button" && node.props["aria-current"] === "page").map(renderedText);
  assert.match(selected(render())[0], /Locations/);
  const input = renderedNodes(render(), node => node.type === "input" && node.props.placeholder === "Night City Street")[0];
  input.props.onChange({ target: { value: "Unsaved location draft" } });
  const items = renderedNodes(render(), node => node.type === "button" && /Items/.test(renderedText(node)))[0];
  await clickRendered(items);
  assert.deepEqual(runtime.navigation.at(-1), { method: "replace", args: ["/canvas?tab=items", { scroll: false }] });
  runtime.searchParams.set("tab", "items");
  assert.match(selected(render())[0], /Items/);
  runtime.searchParams.set("tab", "locations");
  assert.equal(renderedNodes(render(), node => node.type === "input" && node.props.placeholder === "Night City Street")[0].props.value, "Unsaved location draft");
});

test("an item editor cannot claim to save an empty custom type that its route would ignore", async (context) => {
  context.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, ITEM_RENDERS, "invalid draft must not submit");
    return Response.json({ entries: [] });
  });
  const view = await library(context, "item", [item({ lastRenderRunId: null })]);
  await openItemStudio(view);
  await clickRendered(renderedButton(view.render(), "Edit record"));
  await clickRendered(renderedButton(view.render(), "🧩 custom…"));
  assert.equal(renderedButton(view.render(), "Save").props.disabled, true, "the create and edit forms both require an item type");
});

test("a delayed location receipt cannot replace a newer Run admitted with the card's exact settings", async (context) => {
  const original = location();
  let finishRead;
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (url === RENDERS) return Response.json({ entries: [] });
    assert.equal(url, "/api/locations/location/render");
    const method = options.method ?? "GET";
    calls.push(method);
    if (method === "GET") return new Promise(resolve => { finishRead = resolve; });
    assert.equal(method, "POST");
    assert.deepEqual(JSON.parse(options.body), { prompt: "An empty exact test hall.", seed: 0, width: 1024, height: 576 });
    return Response.json({ phase: "queued", location: { ...original, lastRenderRunId: "run-2", promptId: "run-2" }, runId: "run-2",
      run: run({ id: "run-2", recipeId: "location-establishing", status: "queued", receiptPath: "/runs/run-2", bindings: [{ slotId: "prompt", value: "New location Run settings" }] }) });
  });
  const view = await library(context, "location", [original], true);
  view.render();
  await view.runtime.flushEffects();
  await openStudio(view);
  renderedNodes(view.render(), node => node.type === "textarea" && node.props.rows === 5)[0].props.onChange({ target: { value: "An empty exact test hall." } });
  const numbers = renderedNodes(view.render(), node => node.type === "input" && node.props.type === "number");
  numbers[0].props.onChange({ target: { value: "0" } });
  numbers[1].props.onChange({ target: { value: "1024" } });
  numbers[2].props.onChange({ target: { value: "576" } });
  await clickRendered(renderedButton(view.render(), "Generate establishing image"));
  assert.match(renderedText(view.render()), /New location Run settings/);
  finishRead(Response.json({ phase: "completed", location: original, runId: "run-1", run: run({ recipeId: "location-establishing" }) }));
  await view.runtime.flushEffects();
  assert.match(renderedText(view.render()), /New location Run settings/);
  assert.doesNotMatch(renderedText(view.render()), /Exact saved prompt/);
  assert.deepEqual(calls, ["GET", "POST"]);
});

test("a delayed location receipt cannot regress a terminal Run already learned by polling", async (context) => {
  const original = location({ promptId: "run-1" });
  let finishRead;
  let reads = 0;
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (url === RENDERS) return Response.json({ entries: [] });
    assert.equal(url, "/api/locations/location/render");
    assert.equal(options.method ?? "GET", "GET");
    if (++reads === 1) return new Promise(resolve => { finishRead = resolve; });
    return Response.json({ phase: "completed", location: { ...original, promptId: null, updatedAt: "2026-09-07T12:02:00Z" }, runId: "run-1",
      run: run({ recipeId: "location-establishing", updatedAt: "2026-09-07T12:02:00Z" }) });
  });
  const view = await library(context, "location", [original], true);
  view.render();
  await view.runtime.flushEffects();
  context.mock.timers.tick(3000);
  await view.runtime.flushEffects();
  await openStudio(view);
  assert.match(renderedText(view.render()), /location-establishing@1 · succeeded/);
  finishRead(Response.json({ phase: "queued", location: original, runId: "run-1", run: run({ recipeId: "location-establishing", status: "queued" }) }));
  await view.runtime.flushEffects();
  assert.match(renderedText(view.render()), /location-establishing@1 · succeeded/);
  assert.equal(reads, 2);
});

/* THE RENDERS SHELF'S WORDS (UI review 2026-12-12): retakes, effects and longer takes share this store, and the
   reference-sheet pause is said in plain words only where a reference-sheet clip is on the shelf. */
test("the Renders shelf names what it holds and says the reference-sheet pause only over a reference-sheet clip", async (context) => {
  const clip = { filename: "take.mp4", subfolder: "clips", type: "output" };
  const effect = { id: "e", promptId: "p", prompt: "She lifts the lantern.", video: clip, status: "completed", effectId: "retake", effectLabel: "Retaken stretch" };
  const sheet = { id: "s", promptId: "q", prompt: "Reference sheet: a. Generated video: She walks.", video: clip, status: "completed", panels: 3, characterName: "Bandwidth" };
  for (const [records, paused] of [[[effect], false], [[effect, sheet], true]]) {
    context.mock.method(globalThis, "fetch", async (url) => { assert.equal(url, "/api/canvas/ingredients"); return Response.json({ renders: records }); });
    const runtime = await componentRuntime({ mountEffects: true, clientModules: CLIENTS });
    try {
      const { IngredientsGallery, RENDERS_BLURB, RENDERS_PAUSED_WORDS } = await runtime.load("@/components/ingredients-gallery");
      runtime.render(IngredientsGallery, {});
      await runtime.flushEffects();
      const tree = runtime.render(IngredientsGallery, {});
      const words = renderedText(tree);
      assert.equal(renderedNodes(tree, (node) => node.props?.blurb === RENDERS_BLURB).length, 1, "the shelf says what it holds");
      assert.match(RENDERS_BLURB, /retakes/);
      assert.doesNotMatch(words, /sovereign workflow|baseline recovery|Clips made from a reference sheet/i, "no engineering sentence and no wrong blurb");
      assert.equal(renderedNodes(tree, (node) => node.props?.["data-renders-paused"] !== undefined).length, paused ? 1 : 0);
      assert.equal(words.includes(RENDERS_PAUSED_WORDS), paused);
      assert.match(words, /Retaken stretch/);
      assert.match(words, /made from a clip/);
    } finally { runtime.dispose(); context.mock.restoreAll(); }
  }
});
