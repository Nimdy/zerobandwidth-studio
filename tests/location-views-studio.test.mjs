/**
 * A LOCATION'S VIEWS STUDIO, mounted, with HTTP intercepted (owner, 2026-11-18: "keep this one? what if I want them
 * all... and maybe more? ... maybe I would want 8 more different concepts and then I might want them to be its own
 * location later too"). Every finished drawing has an "In the film" toggle that sends exactly the drawing's Run, the
 * digest of the picture shown and the pick, and never waits for the GPU; "4 more like this" draws four of exactly that
 * drawing's view; a target the vocabulary refuses is refused with its words and nothing is sent; a view made its own
 * place sends exactly its Run, its digest and the name; the studio says when picks wait for the GPU; the drawing on the
 * GPU shows its own sampler steps and a queued one its place in line. The routes behind these are held by
 * tests/location-coverage-route.test.mjs.
 *
 * Break-tested 2026-11-18 on the Spark: with the toggle always sending picked true, the pick test fails; with "4 more
 * like this" drawing one, its test fails; with the composer's press no longer closed by the vocabulary's refusal, the
 * low-angle test fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const CLIENTS = ["@/components/locations/location-studio", "@/components/director/use-location-angles"];
const PLACE = "22222222-2222-4222-8222-222222222222";
const SHA = "a".repeat(64);
const SHB = "b".repeat(64);
const ref = (filename, subfolder = `location-library/${PLACE}`) => ({ filename, subfolder, type: "output" });
const lane = { offered: true, label: "FLUX.2 klein base 4B", packageId: "flux2-klein-base-4b-card-edit", revisionId: "r", refusal: null };
const drawing = (runId, fields = {}) => ({ runId, kind: "side", toward: "dead terminal array", from: "left", view: "medium", method: "edit", prompt: `p ${runId}`, seed: 11,
  packageId: "flux2-klein-base-4b-card-edit", width: 1344, height: 768, createdAt: "2026-11-18T01:00:00.000Z", status: "drawn", runStatus: "succeeded", error: null,
  output: { ref: ref(`${runId}_00001_.png`, `lab/${runId}`), sha256: SHA, byteLength: 10 }, picked: false, inCoverage: false, pickWaiting: false, pickRefusal: null,
  stale: null, receiptPath: `/runs/${runId}`, labHref: `/rnd?tab=runs&take=${runId}`, ...fields });
const reading = (fields = {}) => ({ locationId: PLACE, name: "Circuit Vault", wide: ref("wide.png"), words: ["mirrored walls", "dead terminal array", "low angle"],
  coverage: [], drawings: [], pendingPicks: 0, pendingUnpicks: 0, waitingForGpu: false, progress: null, angles: [], lanes: { edit: lane, draw: { ...lane, packageId: "flux2-klein-base-4b" } }, ...fields });
const text = (tree) => renderedText(tree).replace(/\s+/g, " ").trim();
const within = (tree, attribute, value) => renderedNodes(tree, (node) => node.props?.[attribute] === value)[0];
/* The words a drawing binds now sit in an editable box: read with the words around them. */
const bound = (tree) => `${text(tree)} ${renderedNodes(tree, (node) => node.props?.["aria-label"] === "The words it is drawn from")[0]?.props.value ?? ""}`;

class Events {
  static all = [];
  constructor(url) { this.url = url; this.closed = false; Events.all.push(this); }
  close() { this.closed = true; }
  emit(type, data) { this.onmessage?.({ data: JSON.stringify({ type, data }) }); }
}

async function studio(context, answer, props = {}) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Events.all = [];
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    sent.push({ method, url: String(url), body });
    return Response.json(answer(String(url), method, body));
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: CLIENTS });
  context.after(() => runtime.dispose());
  const { LocationViewsStudio } = await runtime.load("@/components/locations/location-studio");
  const render = () => runtime.render(LocationViewsStudio, { locationId: PLACE, ...props });
  const settle = async () => {
    for (let tick = 0; tick < 6; tick += 1) { render(); await runtime.flushEffects(); }
    return render();
  };
  await settle();
  return { sent, render, settle, writes: () => sent.filter((entry) => entry.method !== "GET") };
}
const press = async (view, node) => { await clickRendered(node); return view.settle(); };

test("a pick sends exactly PUT /api/locations/<id>/angles/picks with the drawing's Run, the digest shown and picked, and an un-pick sends picked false", async (context) => {
  let current = reading({ drawings: [drawing("run-2", { output: { ref: ref("run-2.png", "lab/run-2"), sha256: SHB, byteLength: 9 } }), drawing("run-1")] });
  const view = await studio(context, (url, method, body) => {
    if (method === "PUT") {
      current = reading({ drawings: [drawing("run-2", { picked: body.picked, inCoverage: false, pickWaiting: body.picked, output: { ref: ref("run-2.png", "lab/run-2"), sha256: SHB, byteLength: 9 } }), drawing("run-1")],
        pendingPicks: body.picked ? 1 : 0, waitingForGpu: body.picked });
      return { outcome: body.picked ? "picked" : "unpicked", runId: body.runId, picked: body.picked, inCoverage: false, waitingForGpu: body.picked, reading: current };
    }
    return current;
  });
  let tree = view.render();
  assert.equal(renderedNodes(tree, (node) => node.props?.["data-location-pick"]).length, 2, "every finished drawing has its toggle");
  tree = await press(view, renderedNodes(within(tree, "data-location-view", "run-2"), (node) => node.type === "button" && text(node) === "＋ Use in my film")[0]);
  assert.deepEqual(view.writes(), [{ method: "PUT", url: `/api/locations/${PLACE}/angles/picks`, body: { runId: "run-2", sha256: SHB, picked: true } }]);
  const picked = within(tree, "data-location-view", "run-2");
  assert.match(text(picked), /In my film ✓/);
  assert.match(text(picked), /Saved · added when the GPU is free/);
  assert.equal(renderedNodes(picked, (node) => node.props?.["data-location-pick"])[0].props["aria-pressed"], true, "the toggle says it is on");
  tree = await press(view, renderedNodes(picked, (node) => node.props?.["data-location-pick"])[0]);
  assert.deepEqual(view.writes().at(-1), { method: "PUT", url: `/api/locations/${PLACE}/angles/picks`, body: { runId: "run-2", sha256: SHB, picked: false } });
  assert.match(text(within(tree, "data-location-view", "run-2")), /＋ Use in my film/);
});

test("4 more like this sends exactly count 4 with the drawing's own kind, toward and from", async (context) => {
  const view = await studio(context, (url, method) => method === "POST"
    ? { location: { id: PLACE }, draw: drawing("run-new", { status: "drawing", output: null }), draws: [], refused: null }
    : reading({ drawings: [drawing("run-1", { kind: "side", toward: "mirrored walls", from: "right" }), drawing("run-0", { kind: "closer", toward: "dead terminal array", from: null, view: "detail" })] }));
  const tile = within(view.render(), "data-location-view", "run-1");
  await press(view, renderedNodes(tile, (node) => node.type === "button" && /^Draw 4 more like it/.test(text(node)))[0]);
  assert.deepEqual(view.writes(), [{ method: "POST", url: `/api/locations/${PLACE}/angles`, body: { kind: "side", toward: "mirrored walls", from: "right", count: 4 } }]);
  const closer = within(view.render(), "data-location-view", "run-0");
  await press(view, renderedNodes(closer, (node) => node.type === "button" && /^Draw 4 more like it/.test(text(node)))[0]);
  assert.deepEqual(view.writes().at(-1).body, { kind: "closer", toward: "dead terminal array", from: null, count: 4 }, "a closer names no wall");
});

test("a chip-built angle refuses low angle with the vocabulary's words and sends nothing", async (context) => {
  const view = await studio(context, () => reading());
  await press(view, renderedButton(view.render(), "＋ Draw another angle"));
  let composer = within(view.render(), "data-location-composer", "");
  assert.ok(composer, "Try another angle opens the composer");
  await press(view, within(composer, "data-angle-word", "low angle"));
  composer = within(view.render(), "data-location-composer", "");
  assert.equal(text(within(composer, "data-location-composer-problem", "")), "\"low angle\" was measured and does not work. Name a thing to look toward instead.");
  const drawButton = renderedNodes(composer, (node) => node.type === "button" && /^Draw 4 pictures · about 8 min$/.test(text(node)))[0];
  assert.equal(drawButton.props.disabled, true, "the press is closed while the vocabulary refuses it");
  await press(view, within(composer, "data-angle-word", "dead terminal array"));
  composer = within(view.render(), "data-location-composer", "");
  assert.equal(within(composer, "data-location-composer-problem", ""), undefined);
  assert.match(bound(composer), /Show the same place from a different position: standing close to the left wall, looking diagonally across the floor toward the dead terminal array/,
    "the exact words it binds are shown before the press");
  assert.deepEqual(view.writes(), [], "nothing is sent while choosing");
});

/*
 * OUT IN THE OPEN (2026-11-19): a side view of an open meadow drew a wall, because the measured words stand in a room.
 * Where the view stands is the artist's statement, never guessed: Indoors is the default and the measured words.
 * Break-tested on the Spark: "4 more like this" dropping the drawing's setting, and the composer not sending Outdoors,
 * each fail this test.
 */
test("Outdoors in the composer shows and sends the open-ground words; an outdoor drawing's 4 more keeps its setting; Indoors sends none", async (context) => {
  const view = await studio(context, (url, method) => method === "POST"
    ? { location: { id: PLACE }, draw: drawing("run-new", { status: "drawing", output: null }), draws: [], refused: null }
    : reading({ drawings: [drawing("run-out", { kind: "side", toward: "dead terminal array", from: "right", setting: "exterior" })] }));
  const tile = within(view.render(), "data-location-view", "run-out");
  assert.match(text(tile), /^\s*From the right(?!.*wall)/, "no place is said to have a wall");
  await press(view, renderedNodes(tile, (node) => node.type === "button" && /^Draw 4 more like it/.test(text(node)))[0]);
  assert.deepEqual(view.writes(), [{ method: "POST", url: `/api/locations/${PLACE}/angles`, body: { kind: "side", toward: "dead terminal array", from: "right", setting: "exterior", count: 4 } }]);

  await press(view, renderedButton(view.render(), "＋ Draw another angle"));
  let composer = within(view.render(), "data-location-composer", "");
  assert.ok(within(composer, "data-location-setting", ""), "a side view asks where it stands");
  await press(view, within(composer, "data-angle-word", "dead terminal array"));
  composer = within(view.render(), "data-location-composer", "");
  assert.match(bound(composer), /standing close to the left wall, looking diagonally across the floor toward the dead terminal array/, "Indoors is the default: the measured words");
  await press(view, renderedNodes(composer, (node) => node.type === "button" && text(node) === "Outdoors")[0]);
  composer = within(view.render(), "data-location-composer", "");
  assert.match(bound(composer), /Show the same place from a different position: seen from well to the left, looking diagonally across the ground toward the dead terminal array, which now sits in the right third of the frame\./);
  assert.doesNotMatch(bound(composer), /\bwall\b|\bfloor\b|\broom\b/, "nothing outdoors names a wall, a floor or a room");
  assert.equal(view.writes().length, 1, "nothing is sent while choosing");
  await press(view, renderedNodes(composer, (node) => node.type === "button" && /^Draw 4 pictures · about 8 min$/.test(text(node)))[0]);
  assert.deepEqual(view.writes().at(-1), { method: "POST", url: `/api/locations/${PLACE}/angles`, body: { kind: "side", toward: "dead terminal array", from: "left", setting: "exterior", count: 4 } });

  await press(view, renderedButton(view.render(), "＋ Draw another angle"));
  composer = within(view.render(), "data-location-composer", "");
  await press(view, renderedNodes(composer, (node) => node.type === "button" && text(node) === "Close up")[0]);
  composer = within(view.render(), "data-location-composer", "");
  assert.equal(within(composer, "data-location-setting", ""), undefined, "a closer names no room, so it asks nothing");
  await press(view, within(composer, "data-angle-word", "dead terminal array"));
  composer = within(view.render(), "data-location-composer", "");
  await press(view, renderedNodes(composer, (node) => node.type === "button" && /^Draw 4 pictures · about 8 min$/.test(text(node)))[0]);
  assert.deepEqual(view.writes().at(-1).body, { kind: "closer", toward: "dead terminal array", from: null, count: 4 }, "no setting is sent where none was stated");
});

/*
 * Four Seasons take 5, 2026-11-20: the meadow's "Try another angle" opened on Indoors, though the place's own design says
 * it is outdoors. On References the composer starts where the place's design says it stands; in Canvas, and for a place
 * whose design states none, it starts Indoors as before. Break-tested on the Spark: with the composer always starting
 * Indoors again, the outdoor test fails.
 */
const meadowPlan = (setting) => ({ placeName: "Blossom Meadow", recommended: null, suggested: 1, since: null, ...(setting ? { setting } : {}),
  suggestions: [{ id: "m:1", kind: "closer", label: "Closer", toward: "mirrored walls", from: null, why: "", drawn: 0, drawable: true, ...(setting ? { setting } : {}) }] });
const whereItStands = (tree, label) => renderedNodes(within(tree, "data-location-setting", ""), (node) => node.type === "button" && text(node) === label)[0];

test("Try another angle starts Outdoors for a place whose design says it is outdoors, and sends it", async (context) => {
  const view = await studio(context, (url, method) => method === "POST"
    ? { location: { id: PLACE }, draw: drawing("run-new", { status: "drawing", output: null }), draws: [], refused: null } : reading(), { plan: meadowPlan("exterior") });
  await press(view, renderedButton(view.render(), "＋ Draw another angle"));
  let composer = within(view.render(), "data-location-composer", "");
  assert.equal(whereItStands(composer, "Outdoors").props["aria-checked"], true, "an outdoor place starts Outdoors");
  assert.equal(whereItStands(composer, "Indoors").props["aria-checked"], false);
  await press(view, within(composer, "data-angle-word", "dead terminal array"));
  composer = within(view.render(), "data-location-composer", "");
  assert.match(bound(composer), /seen from well to the left, looking diagonally across the ground toward the dead terminal array/, "the open-ground words, shown before the press");
  await press(view, renderedNodes(composer, (node) => node.type === "button" && /^Draw 4 pictures · about 8 min$/.test(text(node)))[0]);
  assert.deepEqual(view.writes(), [{ method: "POST", url: `/api/locations/${PLACE}/angles`, body: { kind: "side", toward: "dead terminal array", from: "left", setting: "exterior", count: 4 } }]);
});

test("Try another angle starts Indoors for a place whose design states no setting", async (context) => {
  const view = await studio(context, () => reading(), { plan: meadowPlan(null) });
  await press(view, renderedButton(view.render(), "＋ Draw another angle"));
  const composer = within(view.render(), "data-location-composer", "");
  assert.equal(whereItStands(composer, "Indoors").props["aria-checked"], true, "with nothing stated, the measured room words");
});

test("making a view its own place sends exactly its Run, the digest shown and the name", async (context) => {
  const made = [];
  const view = await studio(context, (url, method) => method === "POST"
    ? { location: { id: "33333333-3333-4333-8333-333333333333", name: "Vault Mirror Hall", parentId: "w" }, from: { locationId: PLACE, runId: "run-1" } }
    : reading({ drawings: [drawing("run-1", { toward: "the mirrored walls" })] }), { onPromoted: (location) => made.push(location.id) });
  const tile = () => within(view.render(), "data-location-view", "run-1");
  await press(view, renderedButton(tile(), "Save as its own place"));
  const name = renderedNodes(within(tile(), "data-location-promote", "run-1"), (node) => node.type === "input")[0];
  assert.equal(name.props.value, "Mirrored Walls", "the name starts from the thing it looks toward");
  name.props.onChange({ target: { value: "Vault Mirror Hall" } });
  const tree = await press(view, renderedButton(await view.settle(), "Make the place · no GPU"));
  assert.deepEqual(view.writes(), [{ method: "POST", url: `/api/locations/${PLACE}/angles/promote`, body: { runId: "run-1", sha256: SHA, name: "Vault Mirror Hall" } }]);
  assert.deepEqual(made, ["33333333-3333-4333-8333-333333333333"]);
  assert.match(text(within(tree, "data-location-made", "")), /Vault Mirror Hall is a place of its own now.*Open it in Canvas › Locations.*this film's Look, or in your next film/);
  assert.equal(renderedNodes(within(tree, "data-location-made", ""), (node) => node.type === "a")[0].props.href, "/canvas?tab=locations");
});

test("the waiting-for-GPU line shows while picks wait for the GPU, and leaves once they are kept", async (context) => {
  let current = reading({ coverage: [], drawings: [drawing("run-1", { picked: true, pickWaiting: true })], pendingPicks: 1, waitingForGpu: true });
  const view = await studio(context, (url, method) => method === "POST" ? { location: { id: PLACE }, draw: drawing("n"), draws: [], refused: null } : current);
  let tree = view.render();
  const line = within(tree, "data-location-studio-waiting", "");
  assert.ok(line, "the studio says the pick waits");
  assert.equal(line.props.role, "status");
  assert.match(text(line), /^1 pick saved, added to the film when the GPU is free\.$/);
  assert.match(text(within(tree, "data-location-view", "run-1")), /In my film ✓.*Saved · added when the GPU is free/);
  /* The GPU came free: the next read (here, the one a draw makes) finds the pick kept. */
  current = reading({ coverage: [{ id: "run-1", legacy: false, kind: "side", view: "medium", method: "edit", toward: "dead terminal array", from: "left", ref: ref("kept.png"),
    artifactSha256: SHA, byteLength: 10, keptAt: "2026-11-18T02:00:00.000Z", runId: "run-1", stale: null, provenance: null, receiptPath: "/runs/run-1" }],
    drawings: [drawing("run-1", { picked: true, inCoverage: true })] });
  tree = await press(view, renderedNodes(within(tree, "data-location-view", "run-1"), (node) => node.type === "button" && /^Draw 4 more like it/.test(text(node)))[0]);
  assert.equal(within(tree, "data-location-studio-waiting", ""), undefined);
  assert.match(text(within(tree, "data-location-view", "run-1")), /In my film ✓/);
  assert.doesNotMatch(text(within(tree, "data-location-view", "run-1")), /when the GPU is free/);
});

test("the drawing on the GPU shows its own sampler steps and how long it has run, and a queued one its place in line", async (context) => {
  const started = new Date(Date.now() - 42_000).toISOString();
  const view = await studio(context, () => reading({
    drawings: [drawing("run-q2", { status: "drawing", runStatus: "queued", output: null, createdAt: "2026-11-18T01:02:00.000Z" }),
      drawing("run-q1", { status: "drawing", runStatus: "queued", output: null, createdAt: "2026-11-18T01:01:00.000Z" }),
      drawing("run-gpu", { status: "drawing", runStatus: "running", output: null, createdAt: "2026-11-18T01:00:00.000Z" })],
    progress: { runId: "run-gpu", status: "running", startedAt: started } }));
  assert.equal(Events.all.length, 1, "one subscription, for the drawing on the GPU");
  Events.all[0].emit("progress", { value: 3, max: 4, prompt_id: "someone-else" });
  Events.all[0].emit("progress", { value: 7, max: 20, prompt_id: "run-gpu" });
  const tree = await view.settle();
  const running = within(tree, "data-location-view", "run-gpu");
  assert.match(text(running), /step 7\/20 · 0:4\d/);
  assert.equal(renderedNodes(running, (node) => node.props?.role === "progressbar")[0].props["aria-valuenow"], 7);
  assert.match(text(within(tree, "data-location-view", "run-q1")), /Queued · next in line/);
  assert.match(text(within(tree, "data-location-view", "run-q2")), /Queued · 2nd in line/);
  assert.deepEqual(view.writes(), []);
});

test("the Director's suggestion draws four of exactly the suggested view, its cost on the press", async (context) => {
  const plan = { placeName: "LTX 2.5 Chamber", recommended: { shots: 7, views: 3, why: "she crosses the room twice" }, suggested: 2,
    suggestions: [{ id: "ltx-2-5-chamber:1", kind: "side", label: "Side", toward: "mirrored walls", from: "right", why: "She edges along the wall.", drawn: 0 }] };
  const view = await studio(context, (url, method) => method === "POST" ? { location: { id: PLACE }, draw: drawing("n"), draws: [], refused: null } : reading(), { plan });
  const tree = view.render();
  assert.match(text(within(tree, "data-location-advice", "")), /^About 7 shots happen here\. Use the pictures you like/);
  assert.match(text(within(tree, "data-location-progress", "")), /0 in your film/);
  const chip = within(tree, "data-location-suggestion", "ltx-2-5-chamber:1");
  assert.match(text(chip), /From the right toward the mirrored walls Draw 4 pictures · about 8 min/);
  await press(view, chip);
  assert.deepEqual(view.writes(), [{ method: "POST", url: `/api/locations/${PLACE}/angles`, body: { kind: "side", toward: "mirrored walls", from: "right", count: 4 } }]);
});

/* Four Seasons take 4, 2026-11-20: after deploy 164 the card said "7 places still need a view in the film" while every
   reused place's studio read "1 in your film", counting a view an earlier film kept. */
test("a reused place's studio counts this film's own views, as the card does, and names the earlier film's", async (context) => {
  const kept = (runId, fields = {}) => ({ id: runId, legacy: false, kind: "side", view: "medium", method: "edit", toward: "wooden gate", from: "right", ref: ref(`kept-${runId}.png`),
    artifactSha256: SHA, byteLength: 10, keptAt: "2026-11-19T09:00:00.000Z", runId, stale: null, provenance: null, receiptPath: `/runs/${runId}`, ...fields });
  const suggestion = { id: "farmhouse:1", kind: "closer", label: "Closer", toward: "heavy wooden door", from: null, why: "", drawn: 0 };
  const plan = (since) => ({ placeName: "Stone Farmhouse", recommended: { shots: 4, views: 2, why: "" }, suggested: 1, suggestions: [suggestion], since });
  const earlier = reading({ coverage: [kept("old-1")], drawings: [drawing("old-1", { toward: "wooden gate", from: "right", inCoverage: true, createdAt: "2026-11-19T08:00:00.000Z" })] });
  const reused = await studio(context, () => earlier, { plan: plan("2026-11-20T14:17:45.818Z") });
  assert.equal(text(within(reused.render(), "data-location-progress", "")), "0 in your film · 1 kept from an earlier film");
  const later = reading({ coverage: [kept("old-1"), kept("new-1", { kind: "closer", toward: "heavy wooden door", from: null, keptAt: "2026-11-20T15:00:00.000Z" })] });
  const settled = await studio(context, () => later, { plan: plan("2026-11-20T14:17:45.818Z") });
  assert.equal(text(within(settled.render(), "data-location-progress", "")), "1 in your film · 1 kept from an earlier film");
  const before = await studio(context, () => earlier, { plan: plan(null) });
  assert.equal(text(within(before.render(), "data-location-progress", "")), "1 in your film", "with no plan time, every kept view counts, as before");
});

/* Owner, 2026-12-04, on a close-up of plastic-looking grass: "it should be easy to regenerate", and no way to take it away.
   Owner, 2026-12-05: "the ideas are just meh"; the ideas are four views with room for someone, read from the main picture's words. */
test("a picture is drawn again with one press, removed and brought back, and a view with room for someone is one press", async (context) => {
  const views = [
    { name: "Along the shore", thing: "birch trees", words: "Show the same place from a different position: seen from the water's edge, looking along the shoreline toward the birch trees." },
    { name: "Down to the lake", thing: "the lake", words: "Show the same place from a different position: seen from higher up the grassy slope, looking down the path to the lake." },
    { name: "Out over the water", thing: "the far cliffs", words: "Show the same place from a different position: seen from the shore stones, looking out toward the far cliffs." },
  ];
  const view = await studio(context, (url, method) => url === "/api/brain/suggest" ? { result: { views } }
    : method === "GET" ? reading({ words: ["mirrored walls", "dead terminal array"], pictureWords: "A fjord with birch trees on the shore.", drawings: [drawing("run-1")] })
    : { location: { id: PLACE }, draw: drawing("n"), draws: [], refused: null });
  const button = (label) => renderedNodes(view.render(), (node) => node.type === "button" && text(node) === label)[0];
  await press(view, button("↻ Draw again"));
  await press(view, button("Draw it · about 2 min"));
  await press(view, button("Remove"));
  await press(view, button("Bring it back"));
  await press(view, button("Suggest four views"));
  const ideas = () => within(view.render(), "data-place-view-ideas", "");
  assert.match(text(ideas()), /Along the shore Show the same place from a different position: seen from the water's edge, looking along the shoreline toward the birch trees\. Draw it · about 2 min/, "each view shows the words it binds before the press");
  await press(view, renderedNodes(ideas(), (node) => node.type === "button" && text(node) === "Draw it · about 2 min")[0]);
  assert.equal(renderedNodes(ideas(), (node) => node.type === "button" && text(node) === "Queued ✓").length, 1);
  await press(view, renderedNodes(ideas(), (node) => node.type === "button" && /^Draw all 2 · /.test(text(node)))[0]);
  assert.equal(renderedNodes(ideas(), (node) => node.type === "button" && /^Draw all/.test(text(node))).length, 0, "every view is queued");
  const angles = `/api/locations/${PLACE}/angles`;
  assert.deepEqual(view.writes(), [
    { method: "POST", url: angles, body: { kind: "side", toward: "dead terminal array", from: "left" } },
    { method: "POST", url: "/api/lab/runs/trash", body: { ids: ["run-1"], op: "trash" } },
    { method: "POST", url: "/api/lab/runs/trash", body: { ids: ["run-1"], op: "restore" } },
    { method: "POST", url: "/api/brain/suggest", body: { kind: "place-views", context: { name: "Circuit Vault", words: "A fjord with birch trees on the shore.", things: "mirrored walls, dead terminal array" } } },
    { method: "POST", url: angles, body: { kind: "side", toward: "birch trees", from: null, words: views[0].words } },
    { method: "POST", url: angles, body: { kind: "side", toward: "the lake", from: null, words: views[1].words } },
    { method: "POST", url: angles, body: { kind: "side", toward: "the far cliffs", from: null, words: views[2].words } },
  ]);
});

/* A plan read from words the main picture was redrawn away from named a rock pass over a lake (owner, 2026-12-05). */
test("the Director's suggestions show only what the main picture's words still name", async (context) => {
  const suggestion = (id, toward) => ({ id, kind: "closer", label: "Closer", toward, from: null, why: "", drawn: 0 });
  const plan = { placeName: "Circuit Vault", recommended: null, suggested: 2, suggestions: [suggestion("v:1", "rock formation"), suggestion("v:2", "birch trees")], since: null };
  const view = await studio(context, () => reading({ words: ["path"], pictureWords: "A fjord with birch trees on the shore." }), { plan });
  const shown = renderedNodes(within(view.render(), "data-location-suggestions", ""), (node) => node.type === "button").map(text);
  assert.equal(shown.length, 1, shown.join(" | "));
  assert.match(shown[0], /^Close up toward the birch trees/);
});

/* Owner, 2026-12-05, of a fjord drawn as an ocean beach: "we should have some control on those generations". */
test("a new main picture is drawn from the artist's words, chosen with one press, and a bad one removed", async (context) => {
  const lane = { offered: true, label: "FLUX.2 klein base 4B", refusal: null };
  const done = (runId, sha256) => ({ runId, prompt: "a fjord", createdAt: "2026-12-05T01:00:00.000Z", status: "drawn", error: null, output: { ref: ref(`${runId}.png`, "lab"), sha256, byteLength: 9 }, current: false });
  const pictures = { locationId: PLACE, words: "A narrow coastal inlet.", lane, pictures: [done("p-1", SHA), done("p-2", SHB)] };
  const view = await studio(context, (url) => url.includes("/pictures") ? pictures : url.includes("/angles") && !url.includes("trash") ? reading() : {});
  const button = (label) => renderedNodes(view.render(), (node) => node.type === "button" && text(node) === label)[0];
  await press(view, button("↻ New main picture"));
  const box = renderedNodes(view.render(), (node) => node.props?.["aria-label"] === "The words the picture is drawn from")[0];
  assert.equal(box.props.value, "A narrow coastal inlet.", "it starts from the place's own words");
  box.props.onChange({ target: { value: "A narrow fjord between steep cliffs, a small pebble beach. Soft lens photography." } });
  await view.settle();
  await press(view, button("Draw another · about 60 s"));
  await press(view, renderedNodes(view.render(), (node) => node.type === "button" && text(node) === "Use this one")[0]);
  await press(view, renderedNodes(view.render(), (node) => node.type === "button" && text(node) === "Remove").at(-1));
  const pics = `/api/locations/${PLACE}/pictures`;
  assert.deepEqual(view.writes(), [
    { method: "POST", url: pics, body: { prompt: "A narrow fjord between steep cliffs, a small pebble beach. Soft lens photography.", count: 1 } },
    { method: "PUT", url: pics, body: { runId: "p-1", sha256: SHA } },
    { method: "POST", url: "/api/lab/runs/trash", body: { ids: ["p-2"], op: "trash" } },
  ]);
});

/* Owner, 2026-12-05: "we need to be able to change whatever the input is asking". */
test("a picture is drawn again from the artist's own words, and the composer sends words the artist changed", async (context) => {
  const view = await studio(context, (_url, method) => method === "GET" ? reading({ words: ["mirrored walls"], drawings: [drawing("run-1", { prompt: "Show the same place from much closer to the dead terminal array." })] })
    : { location: { id: PLACE }, draw: drawing("n"), draws: [], refused: null });
  const button = (label) => renderedNodes(view.render(), (node) => node.type === "button" && text(node) === label)[0];
  const box = () => renderedNodes(view.render(), (node) => node.props?.["aria-label"] === "The words it is drawn from")[0];
  await press(view, button("↻ Draw again"));
  assert.equal(box().props.value, "Show the same place from much closer to the dead terminal array.", "it starts from the drawing's own words");
  box().props.onChange({ target: { value: "A real photograph, close to the dead terminal array, its screen cracked." } });
  await view.settle();
  await press(view, button("Draw it · about 2 min"));
  await press(view, button("＋ Draw another angle"));
  await press(view, renderedNodes(view.render(), (node) => node.props?.["data-angle-word"] === "mirrored walls")[0]);
  box().props.onChange({ target: { value: "The mirrored walls, seen up close, in daylight." } });
  await view.settle();
  await press(view, renderedNodes(view.render(), (node) => node.type === "button" && /^Draw 4 pictures/.test(text(node)))[0]);
  const writes = view.writes();
  assert.deepEqual(writes[0].body, { kind: "side", toward: "dead terminal array", from: "left", words: "A real photograph, close to the dead terminal array, its screen cracked." });
  assert.equal(writes[1].body.words, "The mirrored walls, seen up close, in daylight.");
});
