/**
 * A LOCATION'S VIEWS IN CANVAS › LOCATIONS, mounted, with HTTP intercepted (2026-11-17; the views studio 2026-11-18).
 * The open location's dialog holds the same views studio the References step shows (components/locations/
 * location-studio.tsx, held by tests/location-views-studio.test.mjs): the location's own picture as its first tile,
 * every kept view and drawing as a real-size tile, and Try another angle, which shows the exact words before it sends
 * `{ kind, toward, from, count }`. A reverse shows the place's words and its world's look before its clause; a picture
 * stored in a slot before angles existed reads as kept, as before; a view made its own place joins the library's list.
 * The route behind these is held by tests/location-angles-route.test.mjs and tests/location-coverage-route.test.mjs.
 *
 * Break-tested 2026-11-18 on the Spark: with the dialog passing no place words to the studio, the reverse test fails;
 * with the promoted place not handed to the library's upsert, the place-of-its-own test fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { compilePlaceEstablishingPrompt } from "@/lib/projects/location-establishing-recipe";

const CLIENTS = ["@/components/location-library", "@/components/use-media-render-poll", "@/components/locations/location-studio", "@/components/director/use-location-angles"];
const WORLD = "11111111-1111-4111-8111-111111111111";
const PLACE = "22222222-2222-4222-8222-222222222222";
const MADE = "33333333-3333-4333-8333-333333333333";
const VAULT = "sealed concrete room, mirrored walls, floating binary glyphs, dead terminal array, cracked console screen, static field hum";
const LOOK = "Concrete and dark steel under cold fluorescent light.";
const ref = (filename, subfolder = `location-library/${PLACE}/establishing`) => ({ filename, subfolder, type: "output" });
const record = (overrides = {}) => ({ id: PLACE, name: "Circuit Vault", description: VAULT, parentId: WORLD, config: {}, image: ref("wide.png"),
  promptId: null, lastRenderRunId: null, imageRunId: "run-wide", renderError: null, createdAt: "2026-11-17T12:00:00Z", updatedAt: "2026-11-17T12:00:00Z", ...overrides });
const world = { ...record({ id: WORLD, name: "Matrix Underworld", description: "A black vault city.", parentId: undefined }), worldLook: LOOK };
const lanes = { edit: { offered: true, label: "FLUX.2 klein base 4B", packageId: "flux2-klein-base-4b-card-edit", revisionId: "r", refusal: null },
  draw: { offered: true, label: "FLUX.2 klein base 4B", packageId: "flux2-klein-base-4b", revisionId: "r", refusal: null } };
const drawing = (runId, overrides = {}) => ({ runId, kind: "side", toward: "dead terminal array", from: "left", view: "medium", method: "edit",
  prompt: "p", seed: 11, packageId: "flux2-klein-base-4b-card-edit", width: 1344, height: 768, createdAt: "2026-11-17T12:01:00Z", status: "drawn", runStatus: "succeeded", error: null,
  output: { ref: ref(`${runId}_00001_.png`, `lab/${runId}`), sha256: "a".repeat(64), byteLength: 10 }, picked: false, inCoverage: false, pickWaiting: false, pickRefusal: null,
  stale: null, receiptPath: `/runs/${runId}`, labHref: `/rnd?tab=runs&take=${runId}`, ...overrides });
const reading = (overrides = {}) => ({ locationId: PLACE, name: "Circuit Vault", wide: ref("wide.png"), words: ["mirrored walls", "dead terminal array", "cracked console screen"],
  coverage: [], drawings: [], pendingPicks: 0, pendingUnpicks: 0, waitingForGpu: false, progress: null, angles: [], lanes, ...overrides });
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const within = (tree, attribute, value) => renderedNodes(tree, (node) => node.props?.[attribute] === value)[0];
/* The words a drawing binds now sit in an editable box: read with the words around them. */
const bound = (tree) => `${text(tree)} ${renderedNodes(tree, (node) => node.props?.["aria-label"] === "The words it is drawn from")[0]?.props.value ?? ""}`;

async function studio(context, records, answer) {
  const sent = [];
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET" && url.endsWith("/renders")) return Response.json({ entries: [] });
    sent.push({ url, method, body: options.body ? JSON.parse(options.body) : null });
    return Response.json(answer(url, method, options.body ? JSON.parse(options.body) : null));
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: CLIENTS });
  context.after(() => runtime.dispose());
  const { LocationLibrary } = await runtime.load("@/components/location-library");
  const render = () => runtime.render(LocationLibrary, { initial: records });
  render();
  await runtime.flushEffects();
  const settle = async () => {
    for (let tick = 0; tick < 6; tick += 1) { render(); await runtime.flushEffects(); }
    return render();
  };
  await clickRendered(within(render(), "data-location-tile", WORLD));
  await settle();
  await clickRendered(within(render(), "data-location-chip", PLACE));
  await settle();
  return { sent, render, settle, runtime };
}
const press = async (view, node) => { await clickRendered(node); return view.settle(); };

test("Canvas › Locations shows the open location's views studio, its picture the first tile, and draws an angle with the exact words shown", async (context) => {
  const view = await studio(context, [world, record()], (url, method) => (method === "POST"
    ? { location: record(), draw: drawing("run-new", { status: "drawing", output: null }), draws: [], refused: null }
    : reading({ drawings: [drawing("run-side-1")] })));
  let tree = view.render();
  const views = within(tree, "data-location-studio", PLACE);
  assert.ok(views, "the views studio is in the place's dialog");
  assert.match(text(within(views, "data-location-view", "wide")), /Main picture/);
  assert.match(renderedNodes(within(views, "data-location-view", "wide"), (node) => node.type === "img")[0].props.src, /wide\.png/, "the wide is the location's own picture");
  assert.ok(within(views, "data-location-view", "run-side-1"), "a drawing is a tile of its own");
  assert.ok(view.sent.some((entry) => entry.method === "GET" && entry.url === `/api/locations/${PLACE}/angles`), "opening a location reads its views");
  assert.deepEqual(view.sent.filter((entry) => entry.method !== "GET"), [], "and writes nothing");

  tree = await press(view, renderedButton(tree, "＋ Draw another angle"));
  tree = await press(view, renderedNodes(tree, (node) => node.type === "button" && node.props.role === "radio" && text(node).trim() === "Close up")[0]);
  tree = await press(view, within(tree, "data-angle-word", "cracked console screen"));
  tree = await press(view, renderedNodes(tree, (node) => node.type === "button" && node.props.role === "radio" && text(node).trim() === "2")[0]);
  assert.ok(bound(within(tree, "data-location-composer", "")).includes("Show the same place from much closer to the cracked console screen, so the cracked console screen fills most of the frame."));
  await press(view, renderedButton(tree, "Draw 2 pictures · about 4 min"));
  assert.deepEqual(view.sent.filter((entry) => entry.method !== "GET"), [{ url: `/api/locations/${PLACE}/angles`, method: "POST", body: { kind: "closer", toward: "cracked console screen", from: null, count: 2 } }]);
});

test("a reverse shows the place's words and its world's look before its clause", async (context) => {
  const view = await studio(context, [world, record()], () => reading());
  let tree = await press(view, renderedButton(view.render(), "＋ Draw another angle"));
  tree = await press(view, renderedNodes(tree, (node) => node.type === "button" && node.props.role === "radio" && text(node).trim() === "Another part")[0]);
  renderedNodes(within(tree, "data-location-composer", ""), (node) => node.type === "input")[0].props.onChange({ target: { value: "the sealed entrance" } });
  tree = await view.settle();
  const words = `${compilePlaceEstablishingPrompt(VAULT, LOOK)}. Seen from the far side of the room, facing the sealed entrance.`;
  assert.ok(bound(within(tree, "data-location-composer", "")).includes(words), "the exact words a reverse binds");
  assert.equal(renderedNodes(within(tree, "data-location-composer", ""), (node) => node.props?.role === "radiogroup" && node.props["aria-label"] === "The wall it stands beside").length, 0, "a reverse names no wall");
});

test("a picture stored in a slot before angles existed reads as before", async (context) => {
  const legacy = { id: "detail", legacy: true, kind: "closer", view: "detail", method: "edit", toward: null, from: null, ref: ref("detail_00001_.png", `location-library/${PLACE}`),
    artifactSha256: null, byteLength: null, keptAt: null, runId: null, stale: null, provenance: null, receiptPath: null };
  const view = await studio(context, [world, record({ views: { detail: ref("detail_00001_.png", `location-library/${PLACE}`) } })], () => reading({ coverage: [legacy] }));
  const tile = within(view.render(), "data-location-view", "slot:detail");
  assert.match(renderedNodes(tile, (node) => node.type === "img")[0].props.src, /detail_00001_\.png/);
  assert.match(text(tile), /In my film ✓ · kept before a place held many views/);
  assert.equal(renderedNodes(tile, (node) => node.props?.["data-location-pick"]).length, 0, "it stays as it was kept: no toggle");
  assert.match(text(within(view.render(), "data-location-kept", "")), /^1 kept for your films$/);
});

test("a view made its own place joins the library beside the place it came from", async (context) => {
  const made = record({ id: MADE, name: "Mirror Hall", description: "mirrored walls, sealed concrete room", image: ref("promoted-run-side-1.png", `location-library/${MADE}`) });
  const view = await studio(context, [world, record()], (url, method) => (method === "POST" ? { location: made, from: { locationId: PLACE, runId: "run-side-1" } }
    : reading({ drawings: [drawing("run-side-1", { toward: "mirrored walls" })] })));
  let tree = await press(view, renderedButton(within(view.render(), "data-location-view", "run-side-1"), "Save as its own place"));
  renderedNodes(within(tree, "data-location-promote", "run-side-1"), (node) => node.type === "input")[0].props.onChange({ target: { value: "Mirror Hall" } });
  tree = await press(view, renderedButton(await view.settle(), "Make the place · no GPU"));
  assert.deepEqual(view.sent.filter((entry) => entry.method !== "GET"), [{ url: `/api/locations/${PLACE}/angles/promote`, method: "POST", body: { runId: "run-side-1", sha256: "a".repeat(64), name: "Mirror Hall" } }]);
  assert.ok(within(tree, "data-location-chip", MADE), "the new place is in the world's strip");
});
