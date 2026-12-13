/**
 * THE LAB WORKBENCH (owner, 2026-11-11: the R&D Lab as a creative engineering workstation), mounted with HTTP
 * intercepted and the REAL DGX Spark offer.
 *
 * What is held:
 *  - "Load into Draft" puts a Run's closed intent back in the form EXACTLY: a Run rendered from one form, loaded into a
 *    fresh one and rendered again, sends the identical request (Custom on Text → Video; House with its start picture,
 *    found in the input store by its digest, on Image → Video). Loading sends no render and no write;
 *  - a draft the artist has touched is never replaced without a press: "Keep my draft" keeps it, "Replace draft"
 *    replaces it, and Undo puts back exactly what was there (words, seed, size);
 *  - a Run this form cannot reach exactly is refused with its reason and the draft is untouched;
 *  - the Selected Run's "Load into Draft" hands its intent over and sends nothing;
 *  - the Executed Recipe inspector shows the RECEIPT's prompt, not the draft's, in sections a keyboard can move
 *    between, and remembers being hidden in this browser only;
 *  - the primitives say where you are (the last crumb is the page's heading) and keep only the chosen section tab in
 *    the tab order.
 * No GPU, no worker, no ComfyUI.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const OFFERS = labModeOffers("dgx-spark");
const I2V = OFFERS.find((offer) => offer.mode === "i2v");
const T2V = OFFERS.find((offer) => offer.mode === "t2v");
const START = "b".repeat(64);
const RUN_ID = "11111111-2222-4333-8444-555555555555";
const LOADED_ID = "33333333-2222-4333-8444-555555555555";
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
  delete globalThis.localStorage;
});

function intercept(handler) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body;
    requests.push({ url: String(url), method: init.method ?? "GET", body: typeof body === "string" ? JSON.parse(body) : body ?? null });
    return handler(String(url), init);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

function installStorage() {
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    value: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) },
    configurable: true, writable: true,
  });
  return values;
}

const ticks = async () => { for (let tick = 0; tick < 10; tick += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** The routes the form reads; `runs` is what the strip lists (its first is the Selected Run). */
function routes({ runs = [], extra = () => null } = {}) {
  return (url, init) => {
    const answered = extra(url, init);
    if (answered) return answered;
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs, total: runs.length });
    if (url.startsWith("/api/adapters")) return Response.json({ adapters: [] });
    if (url === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: START, ref: { filename: `${START}.png`, subfolder: "lab/inputs", type: "output" }, width: 1920, height: 1080 } });
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: RUN_ID }] }, { status: 202 });
    if (url.startsWith("/api/lab/runs/")) return Response.json({ run: { runId: RUN_ID, status: "queued", packageId: "x", seed: 1, starred: false, createdAt: "2026-11-11T12:00:00Z", startedAt: null, finishedAt: null, relation: null }, intent: null, parent: null, children: [], reproduction: null });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
}

async function mount(mode, handler) {
  installStorage();
  const requests = intercept(handler);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-tab", "@/components/rnd/lab/picture-well", "@/components/rnd/lab/slot-control"] });
  const { LabVideoTab } = await runtime.load("@/components/rnd/lab/video-tab");
  const draw = () => runtime.render(LabVideoTab, { mode, offer: mode === "i2v" ? I2V : T2V, offers: OFFERS, onOpenRun() {}, onCompare() {} });
  const settle = async () => { draw(); await runtime.flushEffects(); await ticks(); draw(); await runtime.flushEffects(); return draw(); };
  await settle();
  return { runtime, draw, settle, requests };
}

function node(tree, predicate, label) {
  const [found] = renderedNodes(tree, predicate);
  assert.ok(found, `no ${label}`);
  return found;
}
const promptBox = (tree, mode) => node(tree, (entry) => entry.props?.id === `lab-${mode}-prompt`, "prompt box");
const byLabel = (tree, label) => node(tree, (entry) => entry.props?.["aria-label"] === label, label);
const posted = (client) => client.requests.filter((request) => request.url === "/api/lab/runs" && request.method === "POST");
const writes = (client) => client.requests.filter((request) => request.method !== "GET");
const opaque = (tree, component) => node(tree, (entry) => entry.type === "opaque-component" && entry.props.component === component, component);
const RESULT = "@/components/rnd/lab/video-result:LabVideoResult";

/** The closed intent a posted Render body is, as the Run detail route returns it. */
const intentOf = (body) => ({ mode: body.mode, packageId: body.packageId, expectedRevision: body.expectedRevision, prompt: body.prompt, negativePrompt: body.negativePrompt, inputs: body.inputs, slotValues: body.slotValues, seed: body.seeds[0] });
const listing = (mode, packageId) => ({ runId: LOADED_ID, mode, packageId, prompt: "x", seed: 1, status: "succeeded", starred: false, relation: null, createdAt: "2026-11-11T12:00:00Z", output: null });

async function renderOnce(mode, prepare) {
  const client = await mount(mode, routes());
  try {
    await prepare(client);
    await clickRendered(renderedButton(await client.settle(), "Render"));
    const [body] = posted(client).map((request) => request.body);
    assert.ok(body, "the first form rendered");
    return body;
  } finally {
    client.runtime.dispose();
  }
}

test("a Text → Video Run loaded into a fresh draft renders the identical request, and loading itself sends nothing", async () => {
  const first = await renderOnce("t2v", async (client) => {
    promptBox(client.draw(), "t2v").props.onChange({ target: { value: "  a lighthouse at dusk,\nthe beam sweeping  " } });
    await client.settle();
    byLabel(client.draw(), "Preset");
    const preset = node(client.draw(), (entry) => entry.props?.role === "radiogroup" && entry.props["aria-label"] === "Preset", "preset");
    await clickRendered(renderedNodes(preset, (entry) => entry.type === "button" && renderedText(entry).trim() === "Custom")[0]);
    byLabel(await client.settle(), "Width").props.onChange({ target: { value: "1280" } });
    byLabel(await client.settle(), "Height").props.onChange({ target: { value: "704" } });
    byLabel(await client.settle(), "Seed").props.onChange({ target: { value: "4242" } });
  });
  assert.equal(first.packageId, "ltx25-lab-t2v-two-stage", "Custom on Text → Video is the Lab fork");

  const client = await mount("t2v", routes({ runs: [listing("t2v", first.packageId)] }));
  try {
    const before = client.requests.length;
    opaque(client.draw(), RESULT).props.onLoadRecipe(LOADED_ID, intentOf(first));
    const tree = await client.settle();
    assert.equal(writes(client).length, 0, "loading posts nothing: no render, no write");
    assert.equal(client.requests.slice(before).length, 0, "and reads nothing for a text-only Run");
    assert.equal(promptBox(tree, "t2v").props.value, first.prompt, "the Run's words, byte for byte");
    assert.equal(byLabel(tree, "Seed").props.value, 4242);
    assert.equal(byLabel(tree, "Width").props.value, 1280);
    assert.match(text(tree), /Loaded Run 33333333's recipe into the Current Draft\. Nothing was rendered/);
    await clickRendered(renderedButton(tree, "Render"));
    assert.deepEqual(posted(client).map((request) => request.body), [first], "Render sends exactly what the Run was admitted with");
  } finally {
    client.runtime.dispose();
  }
});

test("a touched draft is never replaced without a press; Keep keeps it, Replace replaces it, Undo restores it exactly", async () => {
  const first = await renderOnce("t2v", async (client) => {
    promptBox(client.draw(), "t2v").props.onChange({ target: { value: "the Run's words" } });
  });
  const client = await mount("t2v", routes({ runs: [listing("t2v", first.packageId)] }));
  try {
    promptBox(client.draw(), "t2v").props.onChange({ target: { value: "my own words" } });
    byLabel(await client.settle(), "Seed").props.onChange({ target: { value: "777" } });
    byLabel(await client.settle(), "Width").props.onChange({ target: { value: "1408" } });
    let tree = await client.settle();
    const load = () => opaque(client.draw(), RESULT).props.onLoadRecipe(LOADED_ID, intentOf(first));

    load();
    tree = await client.settle();
    assert.equal(promptBox(tree, "t2v").props.value, "my own words", "nothing replaced yet");
    assert.match(text(tree), /Replace the Current Draft with Run 33333333's recipe\?/);
    await clickRendered(renderedButton(tree, "Keep my draft"));
    tree = await client.settle();
    assert.equal(promptBox(tree, "t2v").props.value, "my own words");
    assert.doesNotMatch(text(tree), /Replace the Current Draft/);

    load();
    await clickRendered(renderedButton(await client.settle(), "Replace draft"));
    tree = await client.settle();
    assert.equal(promptBox(tree, "t2v").props.value, "the Run's words");
    assert.equal(byLabel(tree, "Seed").props.value, first.seeds[0]);

    await clickRendered(renderedButton(tree, "Undo"));
    tree = await client.settle();
    assert.equal(promptBox(tree, "t2v").props.value, "my own words", "Undo puts the words back");
    assert.equal(byLabel(tree, "Seed").props.value, 777, "and the seed");
    assert.equal(byLabel(tree, "Width").props.value, 1408, "and the size");
    assert.equal(writes(client).length, 0, "and nothing was ever sent");
  } finally {
    client.runtime.dispose();
  }
});

test("a Run this form cannot reach exactly is refused with its reason, and the draft is untouched", async () => {
  const client = await mount("i2v", routes({ runs: [listing("i2v", "ltx25-a2v")] }));
  try {
    promptBox(client.draw(), "i2v").props.onChange({ target: { value: "keep these" } });
    await client.settle();
    opaque(client.draw(), RESULT).props.onLoadRecipe(LOADED_ID, { mode: "i2v", packageId: "ltx25-a2v", expectedRevision: "ltx25-a2v@sha256:" + "0".repeat(64), prompt: "song words", negativePrompt: null, inputs: [START], slotValues: { width: 768 }, seed: 1 });
    const tree = await client.settle();
    assert.match(text(tree), /Not loaded: this form cannot choose ltx25-a2v with 1 picture here/);
    assert.equal(promptBox(tree, "i2v").props.value, "keep these");
    assert.doesNotMatch(text(tree), /Replace the Current Draft/, "a refusal asks nothing");
    opaque(client.draw(), RESULT).props.onLoadRecipe(LOADED_ID, { mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", expectedRevision: "x", prompt: "", negativePrompt: null, inputs: [], slotValues: {}, seed: 1 });
    assert.match(text(await client.settle()), /Run 33333333 is a t2v take; its recipe loads in its own tool/);

    /* Production's package with one lever moved off House: House would silently send House's value, and no editable preset reaches that package, so it is refused. */
    const production = I2V.engines.flatMap((engine) => engine.packages).find((entry) => entry?.packageId === "ltx25-i2v-two-stage");
    const house = Object.fromEntries(production.slots.map((slot) => [slot.id, slot.house]));
    const lever = production.slots.find((slot) => slot.rule.group === "knob" && typeof slot.house === "number");
    assert.ok(lever, "production has a numeric lever");
    const moved = { mode: "i2v", packageId: production.packageId, expectedRevision: production.revisionId, prompt: "p", negativePrompt: null, inputs: [START], slotValues: { ...house, [lever.id]: lever.house + (lever.rule.step ?? 0.05) }, seed: 1 };
    opaque(client.draw(), RESULT).props.onLoadRecipe(LOADED_ID, moved);
    assert.match(text(await client.settle()), /Not loaded: this form cannot choose ltx25-i2v-two-stage with 1 picture here/);
    /* The same package at a revision this machine no longer offers. */
    opaque(client.draw(), RESULT).props.onLoadRecipe(LOADED_ID, { ...moved, slotValues: house, expectedRevision: `${production.packageId}@sha256:${"0".repeat(64)}` });
    assert.match(text(await client.settle()), /at a revision this machine no longer offers/);
    assert.equal(promptBox(client.draw(), "i2v").props.value, "keep these");
    assert.equal(writes(client).length, 0);
  } finally {
    client.runtime.dispose();
  }
});

test("an Image → Video House Run loads with its start picture found by digest in the input store, and renders identically", async () => {
  const first = await renderOnce("i2v", async (client) => {
    const [well] = renderedNodes(client.draw(), (entry) => entry.type === "input" && entry.props.type === "file");
    await well.props.onChange({ target: { files: [new File([new Uint8Array([1, 2, 3])], "still.png", { type: "image/png" })] } });
    await ticks();
    promptBox(await client.settle(), "i2v").props.onChange({ target: { value: "rain begins" } });
  });
  assert.equal(first.packageId, "ltx25-i2v-two-stage", "House is production's package");
  assert.deepEqual(first.inputs, [START]);

  const views = [];
  const client = await mount("i2v", routes({
    runs: [listing("i2v", first.packageId)],
    extra: (url) => {
      if (!url.startsWith("/api/comfy/view?")) return null;
      views.push(url);
      return url.includes(`filename=${START}.jpg`) ? new Response("jpg", { status: 200 }) : new Response("missing", { status: 404 });
    },
  }));
  try {
    opaque(client.draw(), RESULT).props.onLoadRecipe(LOADED_ID, intentOf(first));
    await client.settle();
    const tree = await client.settle();
    assert.deepEqual(views.map((url) => new URL(url, "http://x").searchParams.get("filename")), [`${START}.png`, `${START}.jpg`], "read-only probes of the store, in order, until the picture is found");
    assert.ok(views.every((url) => url.includes("w=320")), "as thumbnails");
    assert.equal(writes(client).length, 0, "nothing uploaded or copied");
    assert.equal(promptBox(tree, "i2v").props.value, "rain begins");
    await clickRendered(renderedButton(tree, "Render"));
    assert.deepEqual(posted(client).map((request) => request.body), [first], "the same package, words, picture digest, values and seed");
  } finally {
    client.runtime.dispose();
  }
});

test("the Selected Run's Load into Draft hands its intent to the form and sends nothing", async () => {
  const intent = { mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", expectedRevision: "rev", prompt: "fog", negativePrompt: null, inputs: [], slotValues: { width: 1920 }, seed: 9 };
  const requests = intercept((url) => {
    if (url === `/api/lab/runs/${RUN_ID}`) return Response.json({ run: { ...listing("t2v", intent.packageId), runId: RUN_ID, startedAt: null, finishedAt: null }, intent, parent: null, children: [], reproduction: null });
    throw new Error(`unexpected ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-result"] });
  try {
    const { LabVideoResult } = await runtime.load("@/components/rnd/lab/video-result");
    const loaded = [];
    const details = [];
    const draw = () => runtime.render(LabVideoResult, { runId: RUN_ID, offers: OFFERS, onAdmitted() {}, onLoadRecipe: (...args) => loaded.push(args), onDetail: (run) => details.push(run.runId) });
    draw();
    await runtime.flushEffects();
    const tree = draw();
    assert.match(text(tree), /Selected Run/);
    assert.match(text(tree), /not from your Current Draft/, "a historical Run never reads as the draft's");
    await clickRendered(renderedButton(tree, "Load into Draft"));
    assert.deepEqual(loaded, [[RUN_ID, intent]]);
    assert.deepEqual(details, [RUN_ID], "its read is reported for the inspector");
    assert.equal(requests.filter((request) => request.method !== "GET").length, 0);
  } finally {
    runtime.dispose();
  }
});

const RECIPE = {
  runId: RUN_ID, available: true, status: "succeeded", createdAt: "2026-11-11T19:22:00Z", startedAt: "2026-11-11T19:22:10Z", finishedAt: "2026-11-11T19:25:16Z", wallSeconds: 186,
  packageId: "ltx25-lab-t2v-two-stage", revisionId: "ltx25-lab-t2v-two-stage@sha256:" + "a".repeat(64), prompt: "the executed words\n",
  bindings: [{ slot: "prompt", value: "the executed words\n" }, { slot: "width", value: 768 }, { slot: "negativePrompt", value: "" }],
  graphSource: "executed", seeds: [{ nodeId: "1025", classType: "RandomNoise", field: "noise_seed", value: 424242 }],
  weights: [{ nodeId: "1002", classType: "UNETLoader", literals: { unet_name: "ltx.safetensors" } }], sampling: [], conditioning: [], output: [], other: [],
  inputs: [], outputs: [{ role: "output", sha256: "e".repeat(64), mediaKind: "video" }], memoryPolicy: { id: "studio", argv: "--gpu-only" }, lastError: null,
};

test("the inspector shows the receipt's executed prompt in keyboard-reachable sections, and remembers being hidden in this browser only", async () => {
  const storage = installStorage();
  intercept((url) => {
    if (url === `/api/lab/recipe/${RUN_ID}`) return Response.json({ recipe: RECIPE });
    throw new Error(`unexpected ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/run-inspector", "@/components/rnd/lab/recipe-card"] });
  try {
    const { LabRunInspector, readLabInspectorOpen, rememberLabInspectorOpen } = await runtime.load("@/components/rnd/lab/run-inspector");
    let open = true;
    const draw = () => runtime.render(LabRunInspector, { runId: RUN_ID, run: null, open, onOpenChange: (next) => { open = next; rememberLabInspectorOpen(next); } });
    draw();
    await runtime.flushEffects();
    await ticks();
    let tree = draw();
    const tabs = renderedNodes(tree, (entry) => entry.props?.role === "tab");
    assert.deepEqual(tabs.map((tab) => renderedText(tab).trim()), ["Overview", "Recipe", "Execution", "Evidence"]);
    assert.deepEqual(tabs.map((tab) => tab.props.tabIndex), [0, -1, -1, -1], "only the chosen section is in the tab order");
    const [list] = renderedNodes(tree, (entry) => entry.props?.role === "tablist");
    const focused = [];
    const fakeTabs = tabs.map((_, index) => ({ focus: () => focused.push(index) }));
    list.props.onKeyDown({ key: "ArrowRight", preventDefault() {}, currentTarget: { querySelectorAll: () => fakeTabs } });
    tree = draw();
    assert.deepEqual(focused, [1], "ArrowRight moves focus to Recipe");
    assert.match(text(tree), /Executed prompt · what the prompt slot received, byte for byte/);
    const [executed] = renderedNodes(tree, (entry) => entry.type === "pre");
    assert.equal(renderedText(executed), "the executed words\n", "the receipt's bytes, not the form's");
    assert.match(text(tree), /editing the Current Draft never changes it/);

    await clickRendered(renderedNodes(tree, (entry) => entry.type === "button" && /Hide/.test(renderedText(entry)))[0]);
    tree = draw();
    assert.equal(open, false);
    assert.equal(storage.get("zb.rnd.lab.inspector"), "0");
    assert.equal(readLabInspectorOpen(), false);
    const [show] = renderedNodes(tree, (entry) => entry.type === "button" && entry.props["aria-expanded"] === false);
    assert.match(renderedText(show), /Executed Recipe/);
    delete globalThis.localStorage;
    assert.equal(readLabInspectorOpen(), true, "no store, no memory: it opens");
  } finally {
    runtime.dispose();
  }
});

test("the workbench primitives: the last crumb is the page's heading, and Notice announces errors at once and refusals politely", async () => {
  const runtime = await componentRuntime();
  try {
    const { Breadcrumbs, Notice } = await runtime.load("@/components/ui/workbench");
    const tree = runtime.render(Breadcrumbs, { items: [{ label: "Tools" }, { label: "R&D", href: "/rnd" }, { label: "Text → Video" }] });
    const [heading] = renderedNodes(tree, (entry) => entry.type === "h1");
    assert.equal(renderedText(heading).trim(), "Text → Video");
    assert.equal(renderedNodes(heading, (entry) => entry.props?.["aria-current"] === "page").length, 1);
    assert.equal(renderedNodes(tree, (entry) => entry.type === "a" && entry.props.href === "/rnd").length, 1);
    assert.equal(runtime.render(Notice, { tone: "error", children: "x" }).props.role, "alert");
    assert.equal(runtime.render(Notice, { tone: "refusal", announce: "polite", children: "x" }).props.role, "status");
    assert.equal(runtime.render(Notice, { tone: "error", announce: "none", children: "x" }).props.role, undefined, "a record read back is not announced");
  } finally {
    runtime.dispose();
  }
});

test("a Run on the card shows its live trace in place (sampler, node by name from its own graph, GPU, clock); a finished one does not", async () => {
  const running = { ...listing("i2v", "ltx25-lab-i2v-two-stage"), runId: RUN_ID, status: "running", startedAt: "2026-11-11T21:53:39Z", finishedAt: null };
  let detail = { run: running, intent: null, parent: null, children: [], reproduction: null };
  intercept((url) => {
    if (url === `/api/lab/runs/${RUN_ID}`) return Response.json(detail);
    if (url === `/api/lab/recipe/${RUN_ID}`) return Response.json({ recipe: { ...RECIPE, graphSource: "submitted", sampling: [{ nodeId: "1023", classType: "SamplerCustomAdvanced", literals: {} }] } });
    throw new Error(`unexpected ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-result", "@/components/rnd/lab/recipe-card"] });
  try {
    const { LabVideoResult } = await runtime.load("@/components/rnd/lab/video-result");
    const draw = () => runtime.render(LabVideoResult, { runId: RUN_ID, offers: OFFERS, onAdmitted() {} });
    draw();
    await runtime.flushEffects();
    await ticks();
    draw();
    await runtime.flushEffects();
    await ticks();
    let tree = draw();
    const [panel] = renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === "@/components/run-live-status:RunLiveStatus");
    assert.ok(panel, "the live panel, in the Selected Run");
    assert.deepEqual([panel.props.view.phase, panel.props.view.runId, panel.props.view.since], ["rendering", RUN_ID, "2026-11-11T21:53:39Z"]);
    assert.equal(panel.props.nodeLabel("1023"), "SamplerCustomAdvanced", "the relay's node id named from the Run's own compiled graph");
    assert.equal(panel.props.nodeLabel("9999"), null);
    detail = { ...detail, run: { ...running, status: "succeeded", finishedAt: "2026-11-11T21:57:00Z", output: null } };
    runtime.unmount?.();
  } finally {
    runtime.dispose();
  }
  const settled = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-result"] });
  try {
    const { LabVideoResult } = await settled.load("@/components/rnd/lab/video-result");
    const draw = () => settled.render(LabVideoResult, { runId: RUN_ID, offers: OFFERS, onAdmitted() {} });
    draw();
    await settled.flushEffects();
    await ticks();
    assert.equal(renderedNodes(draw(), (node) => node.type === "opaque-component" && node.props.component === "@/components/run-live-status:RunLiveStatus").length, 0, "a settled Run has no live panel");
    assert.match(text(draw()), /This Run ended \(succeeded\) without a take to show/, "and one settled without an output says so instead of looking in progress");
  } finally {
    settled.dispose();
  }
});
