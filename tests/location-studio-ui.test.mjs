/**
 * THE LOCATION STUDIO, mounted, with HTTP intercepted (2026-09-29). The grid
 * opens one location's studio; its gallery makes an earlier render the image;
 * a world adds places inside it; a world holding places cannot be deleted from
 * it; and ＋ New location can make a place in a world. The routes and the
 * store behind these are held by tests/location-places-and-renders.test.mjs.
 *
 * A place's default prompt is its own words, then its world's LOOK, never the
 * world's description (MEASURED_REFERENCE §8cl: the description drew nine of
 * the Vault's ten places as the Vault's own corridor). Break-tested
 * 2026-09-29: with `studioDefaultPrompt` joining the parent's description
 * again, "a place carries its world's look" fails; with the klein size
 * dropped, "on the Spark a place is drawn at 1 MP" fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const CLIENTS = ["@/components/location-library", "@/components/use-media-render-poll"];
const WORLD = "11111111-1111-4111-8111-111111111111";
const PLACE = "22222222-2222-4222-8222-222222222222";
const image = (filename) => ({ filename, subfolder: `location-library/${WORLD}/establishing`, type: "output" });
const location = (overrides = {}) => ({ id: WORLD, name: "The vault", description: "A black glass vault under cold light.", config: {}, image: image("second.png"),
  promptId: null, lastRenderRunId: null, imageRunId: "run-2", renderError: null, createdAt: "2026-09-29T12:00:00Z", updatedAt: "2026-09-29T12:00:00Z", ...overrides });
const entry = (runId, filename, overrides = {}) => ({ runId, ref: image(filename), prompt: `prompt ${runId}`, seed: 7, width: 1024, height: 576,
  settledAt: "2026-09-29T12:00:00Z", current: false, sameWords: true, ...overrides });
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");

async function library(context, records, props = {}) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: CLIENTS });
  context.after(() => runtime.dispose());
  const { LocationLibrary } = await runtime.load("@/components/location-library");
  const render = () => runtime.render(LocationLibrary, { initial: records, ...props });
  render();
  await runtime.flushEffects();
  return { runtime, render };
}

/* Click, run the effects that click scheduled (the gallery read), and let their answers land. */
async function open(view, attribute, id) {
  await clickRendered(renderedNodes(view.render(), (node) => node.props?.[attribute] === id)[0]);
  view.render();
  await view.runtime.flushEffects();
  for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  view.render();
}

test("the grid opens a world's studio, whose gallery makes an earlier render the image", async (context) => {
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET" && url === `/api/locations/${WORLD}/renders`) {
      return Response.json({ entries: [entry("run-2", "second.png", { current: true }), entry("run-1", "first.png", { seed: 42 })] });
    }
    sent.push({ url, method, body: options.body ? JSON.parse(options.body) : null });
    return Response.json({ location: location({ image: image("first.png"), imageRunId: "run-1", updatedAt: "2026-09-29T12:05:00Z" }) });
  });
  const view = await library(context, [location()]);
  await open(view, "data-location-tile", WORLD);
  assert.match(text(view.render()), /The vault/);
  assert.match(text(view.render()), /Renders · 2/);
  await open(view, "data-location-render", "run-1");
  assert.match(text(view.render()), /An earlier render/);
  assert.match(text(view.render()), /seed 42/);
  await clickRendered(renderedButton(view.render(), "Use this render"));
  assert.deepEqual(sent, [{ url: `/api/locations/${WORLD}/image`, method: "PUT", body: { runId: "run-1" } }]);
  assert.match(renderedNodes(view.render(), (node) => node.type === "img")[0].props.src, /first\.png/, "the grid tile shows the image the server now holds");
});

test("a render drawn from earlier words is shown, but cannot be made the image", async (context) => {
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    assert.equal(options.method ?? "GET", "GET", "nothing is written");
    return Response.json({ entries: [entry("run-2", "second.png", { current: true }), entry("run-1", "first.png", { sameWords: false })] });
  });
  const view = await library(context, [location()]);
  await open(view, "data-location-tile", WORLD);
  await open(view, "data-location-render", "run-1");
  assert.match(text(view.render()), /drawn from earlier words/);
  assert.equal(renderedButton(view.render(), "Use this render").props.disabled, true);
});

test("Add a place makes it inside the world and opens it there", async (context) => {
  const sent = [];
  const place = location({ id: PLACE, name: "The chamber", description: "One plinth under a spotlight.", parentId: WORLD, image: null, imageRunId: null });
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET") return Response.json({ entries: [] });
    sent.push({ url, method, body: JSON.parse(options.body) });
    return Response.json({ location: place });
  });
  const view = await library(context, [location()]);
  await open(view, "data-location-tile", WORLD);
  assert.match(text(view.render()), /No places yet/);
  await clickRendered(renderedButton(view.render(), "＋ Add a place"));
  renderedNodes(view.render(), (node) => node.type === "input" && node.props.placeholder === "The artifact chamber")[0].props.onChange({ target: { value: "The chamber" } });
  renderedNodes(view.render(), (node) => node.type === "input" && String(node.props.placeholder).startsWith("a sealed chamber"))[0].props.onChange({ target: { value: "One plinth under a spotlight." } });
  await clickRendered(renderedButton(view.render(), "Add place"));
  assert.deepEqual(sent, [{ url: "/api/locations", method: "POST", body: { name: "The chamber", description: "One plinth under a spotlight.", parentId: WORLD } }]);
  await view.runtime.flushEffects();
  assert.match(text(view.render()), /A place in The vault/, "the new place opens in the same dialog");
  assert.equal(renderedNodes(view.render(), (node) => node.props?.["data-location-chip"] === PLACE)[0].props["aria-selected"], true, "its chip is the one selected");
  const prompt = renderedNodes(view.render(), (node) => node.type === "textarea")[0].props.value;
  assert.match(prompt, /^One plinth under a spotlight\., wide cinematic establishing shot/, "a world with no look: the place's own words, then the Recipe's clauses");
  assert.doesNotMatch(prompt, /black glass vault/, "never the world's description, which is a room of its own");
  assert.match(text(view.render()), /The vault ?, which has no look yet, so this place is drawn from its own words only/);
});

test("Add a place offers places read from the world's words and, without a look, a look to save; nothing is written until a press", async (context) => {
  const sent = [];
  const ideas = [
    { name: "Data Vein Corridor", description: "narrow passage, stacked server racks, humming conduits" },
    { name: "Bell Ledge", description: "broken ledge, cracked bell, rope coils" },
    { name: "Reliquary", description: "small vaulted chamber, sealed caskets" },
  ];
  const look = "black glass and cold light, still air";
  const place = location({ id: PLACE, name: ideas[0].name, description: ideas[0].description, parentId: WORLD, image: null, imageRunId: null });
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET" && url === "/api/brain/status") return Response.json({ online: true });
    if (method === "GET") return Response.json({ entries: [] });
    const body = JSON.parse(options.body);
    sent.push({ url, method, body });
    if (url === "/api/brain/suggest") return Response.json({ result: body.kind === "place-in-world" ? { places: ideas } : { look } });
    if (url === `/api/locations/${WORLD}` && method === "PATCH") return Response.json({ location: location({ worldLook: body.worldLook }) });
    return Response.json({ location: place });
  });
  const view = await library(context, [location()]);
  await open(view, "data-location-tile", WORLD);
  await clickRendered(renderedButton(view.render(), "＋ Add a place"));
  assert.match(text(view.render()), /The vault has no look yet, so a new place carries only its own words and will not match the world's style/);

  await clickRendered(renderedButton(view.render(), "✨ Suggest places"));
  await view.runtime.flushEffects();
  assert.deepEqual(sent.at(-1), { url: "/api/brain/suggest", method: "POST", body: { kind: "place-in-world", context: { world: "The vault", worldDescription: "A black glass vault under cold light.", worldLook: "", places: [] } } }, "the world's own words, its look and its places, nothing else");
  const offered = renderedNodes(view.render(), (node) => node.props?.["data-place-idea"] !== undefined);
  assert.equal(offered.length, 3);
  await clickRendered(offered[0]);
  assert.equal(renderedNodes(view.render(), (node) => node.type === "input" && node.props.placeholder === "The artifact chamber")[0].props.value, "Data Vein Corridor");
  assert.equal(renderedNodes(view.render(), (node) => node.type === "input" && String(node.props.placeholder).startsWith("a sealed chamber"))[0].props.value, ideas[0].description);

  await clickRendered(renderedButton(view.render(), "✨ Suggest a look from its words"));
  await view.runtime.flushEffects();
  assert.equal(sent.at(-1).body.kind, "world-look");
  const box = renderedNodes(view.render(), (node) => node.props?.["aria-label"] === "The vault's look")[0];
  assert.equal(box.props.value, look);
  assert.equal(sent.filter((request) => request.method === "PATCH").length, 0, "a suggested look is not saved until pressed");
  box.props.onChange({ target: { value: "black glass, cold blue light" } });
  await clickRendered(renderedButton(view.render(), "Save as the world's look"));
  await view.runtime.flushEffects();
  assert.deepEqual(sent.at(-1), { url: `/api/locations/${WORLD}`, method: "PATCH", body: { worldLook: "black glass, cold blue light" } }, "the look as edited, through the location's own PATCH");
  assert.match(text(view.render()), /Every place in The vault carries its look: black glass, cold blue light/);

  await clickRendered(renderedButton(view.render(), "Add place"));
  assert.deepEqual(sent.at(-1), { url: "/api/locations", method: "POST", body: { name: "Data Vein Corridor", description: ideas[0].description, parentId: WORLD } });
});

test("a place carries its world's look after its own words, in full view", async (context) => {
  context.mock.method(globalThis, "fetch", async () => Response.json({ entries: [] }));
  const look = "Concrete and dark steel under cold fluorescent light.";
  const place = location({ id: PLACE, name: "The chamber", description: "One plinth under a spotlight.", parentId: WORLD, image: null, imageRunId: null });
  const view = await library(context, [location({ worldLook: look }), place]);
  await open(view, "data-location-tile", WORLD);
  assert.match(text(view.render()), /Look carried into its places: Concrete and dark steel/);
  await open(view, "data-location-chip", PLACE);
  const prompt = renderedNodes(view.render(), (node) => node.type === "textarea")[0].props.value;
  assert.match(prompt, /^One plinth under a spotlight\., Concrete and dark steel under cold fluorescent light\., wide cinematic establishing shot/);
  assert.doesNotMatch(prompt, /black glass vault/);
  assert.match(text(view.render()), /In The vault · look: Concrete and dark steel/);
});

test("a world's look is written in its Edit form and saved with it; a place's form has no look", async (context) => {
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET") return Response.json({ entries: [] });
    sent.push({ url, method, body: JSON.parse(options.body) });
    return Response.json({ location: location({ worldLook: "Concrete and steel." }) });
  });
  const place = location({ id: PLACE, name: "The chamber", description: "One plinth under a spotlight.", parentId: WORLD });
  const view = await library(context, [location(), place]);
  await open(view, "data-location-tile", WORLD);
  await clickRendered(renderedButton(view.render(), "Edit record"));
  const lookField = () => renderedNodes(view.render(), (node) => node.type === "textarea" && String(node.props.placeholder ?? "").startsWith("What its places share"))[0];
  lookField().props.onChange({ target: { value: "Concrete and steel." } });
  await clickRendered(renderedButton(view.render(), "Save"));
  assert.deepEqual(sent, [{ url: `/api/locations/${WORLD}`, method: "PATCH",
    body: { name: "The vault", description: "A black glass vault under cold light.", worldLook: "Concrete and steel." } }]);
  await open(view, "data-location-chip", PLACE);
  await clickRendered(renderedButton(view.render(), "Edit record"));
  assert.equal(lookField(), undefined, "a place holds no look of its own");
});

test("on the Spark a place is drawn at 1 MP (1344x768), elsewhere at 1024x576", async (context) => {
  for (const [kleinPlates, width, height] of [[true, 1344, 768], [false, 1024, 576]]) {
    const sent = [];
    context.mock.method(globalThis, "fetch", async (url, options = {}) => {
      const method = options.method ?? "GET";
      if (method === "GET") return Response.json({ entries: [] });
      sent.push(JSON.parse(options.body));
      return Response.json({ phase: "queued", location: location({ promptId: "run-3", lastRenderRunId: "run-3" }), runId: "run-3", run: null });
    });
    const view = await library(context, [location()], { kleinPlates });
    await open(view, "data-location-tile", WORLD);
    await clickRendered(renderedButton(view.render(), "Render again"));
    assert.deepEqual([sent[0].width, sent[0].height], [width, height], `kleinPlates=${kleinPlates}`);
    context.mock.restoreAll();
  }
});

test("a world holding places cannot be deleted from its studio, and its places are listed there", async (context) => {
  context.mock.method(globalThis, "fetch", async () => Response.json({ entries: [] }));
  const place = location({ id: PLACE, name: "The chamber", parentId: WORLD });
  const view = await library(context, [location(), place]);
  assert.equal(renderedNodes(view.render(), (node) => node.props?.["data-location-tile"] !== undefined).length, 1, "the grid shows the world, not its place");
  assert.match(text(view.render()), /1 place/);
  await open(view, "data-location-tile", WORLD);
  assert.equal(renderedButton(view.render(), "Delete").props.disabled, true);
  assert.match(text(view.render()), /A world is deleted after its places/);
  assert.deepEqual(renderedNodes(view.render(), (node) => node.props?.["data-location-chip"] !== undefined).map((node) => node.props["data-location-chip"]), [WORLD, PLACE], "the world first, then its place");
});

test("＋ New location can make a place inside a world", async (context) => {
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET") return Response.json({ entries: [] });
    sent.push({ url, method, body: JSON.parse(options.body) });
    return Response.json({ location: location({ id: PLACE, name: "Corridor", description: "A long dark corridor.", parentId: WORLD, image: null, imageRunId: null }) });
  });
  const view = await library(context, [location()]);
  await clickRendered(renderedButton(view.render(), "＋ New location"));
  const inside = renderedNodes(view.render(), (node) => node.type === "select"
    && renderedNodes(node, (option) => option.type === "option").some((option) => text(option) === "A new world of its own"))[0];
  inside.props.onChange({ target: { value: WORLD } });
  renderedNodes(view.render(), (node) => node.type === "input" && node.props.placeholder === "Night City Street")[0].props.onChange({ target: { value: "Corridor" } });
  renderedNodes(view.render(), (node) => node.type === "input" && String(node.props.placeholder).startsWith("rain-soaked"))[0].props.onChange({ target: { value: "A long dark corridor." } });
  await renderedNodes(view.render(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
  await view.runtime.flushEffects();
  assert.deepEqual(sent, [{ url: "/api/locations", method: "POST", body: { name: "Corridor", description: "A long dark corridor.", parentId: WORLD } }]);
  assert.match(text(view.render()), /A place in The vault/, "and opens straight into its studio");
});

test("clicking a place swaps the dialog's content in place, and the world's chip goes back", async (context) => {
  const reads = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    assert.equal(options.method ?? "GET", "GET", "switching writes nothing");
    reads.push(url);
    return Response.json({ entries: [] });
  });
  const place = location({ id: PLACE, name: "The chamber", description: "One plinth under a spotlight.", parentId: WORLD, image: image("chamber.png"), imageRunId: "run-9" });
  const view = await library(context, [location(), place]);
  await open(view, "data-location-tile", WORLD);
  assert.match(text(view.render()), /A world · 1 place/);
  await open(view, "data-location-chip", PLACE);
  assert.match(text(view.render()), /A place in The vault/);
  assert.match(text(view.render()), /The chamber/);
  assert.equal(renderedNodes(view.render(), (node) => node.props?.["data-location-chip"] === PLACE)[0].props["aria-selected"], true);
  assert.equal(renderedNodes(view.render(), (node) => node.props?.["data-location-chip"] === WORLD)[0].props["aria-selected"], false);
  assert.match(renderedNodes(view.render(), (node) => node.type === "textarea")[0].props.value, /One plinth under a spotlight\./, "the place's own settings, not the world's");
  assert.deepEqual(renderedNodes(view.render(), (node) => node.props?.["data-location-chip"] !== undefined).map((node) => node.props["data-location-chip"]), [WORLD, PLACE],
    "the strip is the same one: the world is still first and in view");
  await open(view, "data-location-chip", WORLD);
  assert.match(text(view.render()), /A world · 1 place/, "back at the world");
  assert.deepEqual(reads, [`/api/locations/${WORLD}/renders`, `/api/locations/${PLACE}/renders`, `/api/locations/${WORLD}/renders`]);
});
