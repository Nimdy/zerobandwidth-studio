/**
 * A BRAND-NEW USER ON THE LAB'S VIDEO TOOLS (owner, 2026-11-15: "we just have to make sure brand new users are able to
 * easily do everything and it's helpful, and the advanced users ... can get laser focus and drill down and tweak stuff
 * as they want"), mounted with HTTP intercepted and fed the real DGX Spark offer.
 *
 * What is held:
 *  - each tool opens on one sentence of what it makes;
 *  - Render stays off until the draft is ready, and while the picture, the words or the clip are missing the line under
 *    it names the next step (the button's title says why) instead of a refusal notice; when ready the line says what
 *    Render makes, by the engine's label and package id, and gives a time only from a finished take on the same package;
 *  - the Advanced area starts closed with its controls mounted (a seed typed there is what Render sends) and summarised,
 *    opens on a press, and is remembered per tool in this browser; a recipe loaded off the defaults opens it without
 *    touching that memory;
 *  - the result pane names each next action in plain words beside its button.
 *
 * Break-tested 2026-11-15 on the Spark, each restored: rendering the Advanced area's children only while it is open
 * fails five of these six tests (the Seed set in the closed area among them); saving the open state when a recipe is
 * loaded fails the loaded-recipe test; taking the newest finished take of any package for the time fails the Text →
 * Video test ("30 s" where "about 6 min" is expected); showing a missing picture as a refusal notice fails the Image →
 * Video test.
 * No GPU, no worker.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => {
  if (previousProfile === undefined) delete process.env.COCKPIT_HARDWARE_PROFILE;
  else process.env.COCKPIT_HARDWARE_PROFILE = previousProfile;
});

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const OFFERS = labModeOffers("dgx-spark");
const I2V = OFFERS.find((offer) => offer.mode === "i2v");
const T2V = OFFERS.find((offer) => offer.mode === "t2v");
const START = "b".repeat(64);
const RUN_ID = "11111111-2222-4333-8444-555555555555";
const LOADED_ID = "33333333-2222-4333-8444-555555555555";
const VIDEO_TAB = ["@/components/rnd/lab/video-tab", "@/components/rnd/lab/picture-well", "@/components/rnd/lab/slot-control"];

/* The page's words as a reader sees them: the harness joins children with spaces, so close them up before punctuation. */
const words = (tree) => renderedText(tree).replace(/\s+/g, " ").replace(/\s+([,.;:)])/g, "$1").replace(/\(\s+/g, "(").replace(/\s*×\s*/g, "×").trim();

const undo = [];
afterEach(() => {
  for (const step of undo.splice(0).reverse()) step();
});

function intercept(handler) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body;
    requests.push({ url: String(url), method: init.method ?? "GET", body: typeof body === "string" ? JSON.parse(body) : body ?? null });
    return handler(String(url), init);
  };
  undo.push(() => { globalThis.fetch = original; });
  return requests;
}

function installStorage() {
  const values = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) },
  });
  undo.push(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
  return values;
}

const ticks = async () => { for (let tick = 0; tick < 10; tick += 1) await new Promise((resolve) => setImmediate(resolve)); };

const listing = (overrides) => ({
  runId: LOADED_ID, mode: "t2v", packageId: "ltx25-lab-t2v-two-stage", prompt: "x", seed: 1, status: "succeeded", starred: false, relation: null,
  createdAt: "2026-11-15T09:00:00Z", startedAt: null, finishedAt: null, output: null, ...overrides,
});

function routes({ runs = [] } = {}) {
  return (url, init) => {
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs, total: runs.length });
    if (url.startsWith("/api/adapters")) return Response.json({ adapters: [] });
    if (url === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: START, ref: { filename: `${START}.png`, subfolder: "lab/inputs", type: "output" }, width: 1920, height: 1080 } });
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: RUN_ID }] }, { status: 202 });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
}

async function mount(mode, handler) {
  const requests = intercept(handler);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: VIDEO_TAB });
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
const intro = (tree) => node(tree, (entry) => entry.props?.["data-lab-intro"] === true, "the tool's opening sentence");
const lineUnderRender = (tree, mode) => node(tree, (entry) => entry.props?.id === `lab-${mode}-render-plan`, "the line under Render");
const advancedToggle = (tree, mode) => node(tree, (entry) => entry.type === "button" && entry.props["aria-controls"] === `lab-${mode}-advanced`, "the Advanced toggle");
const advancedArea = (tree, mode) => node(tree, (entry) => entry.props?.id === `lab-${mode}-advanced`, "the Advanced area");
const byLabel = (tree, label) => node(tree, (entry) => entry.props?.["aria-label"] === label, label);
const posted = (client) => client.requests.filter((request) => request.url === "/api/lab/runs" && request.method === "POST");

test("Image → Video for a new user: Render stays off and names the next step until a picture and words are in, then says what it makes", async () => {
  const client = await mount("i2v", routes());
  try {
    let tree = client.draw();
    assert.equal(words(intro(tree)), "Makes a short video that starts from your picture: add the picture, say what should happen, then press Render.");
    assert.equal(lineUnderRender(tree, "i2v").props["data-lab-render-plan"], "next");
    assert.match(words(lineUnderRender(tree, "i2v")), /^Next: add a start picture in step 1: drop or paste one, or pick a Lab still/);
    const render = renderedButton(tree, "Render");
    assert.equal(render.props.disabled, true, "nothing to render yet");
    assert.equal(render.props.title, "Add a start picture: image to video starts from it.", "the button says why");
    assert.equal(render.props["aria-describedby"], "lab-i2v-render-plan");
    assert.equal(renderedNodes(tree, (entry) => entry.props?.role === "status" && /Add a start picture/.test(words(entry))).length, 0, "a missing picture is a next step, not a refusal notice");
    for (const step of ["Start picture", "What should happen", "Who's in it", "Length and shape"]) assert.ok(words(tree).includes(step), `the step "${step}" is up front`);

    const [well] = renderedNodes(client.draw(), (entry) => entry.type === "input" && entry.props.type === "file");
    await well.props.onChange({ target: { files: [new File([new Uint8Array([1, 2, 3])], "still.png", { type: "image/png" })] } });
    await ticks();
    tree = await client.settle();
    assert.equal(words(lineUnderRender(tree, "i2v")), "Next: say what should happen, in step 2.");
    assert.equal(renderedButton(tree, "Render").props.disabled, true);
    assert.match(words(tree), /The shape follows your picture: 1920×1088\./);

    node(client.draw(), (entry) => entry.props?.id === "lab-i2v-prompt", "prompt box").props.onChange({ target: { value: "rain begins" } });
    tree = await client.settle();
    const ready = lineUnderRender(tree, "i2v");
    assert.equal(ready.props["data-lab-render-plan"], "ready");
    const seed = byLabel(tree, "Seed").props.value;
    assert.equal(words(ready), `Render makes one take, 5 s at 1920×1088, on LTX 2.5 two-stage · INT8 (production) · House, seed ${seed}. It waits behind any production work in the one GPU queue. ltx25-i2v-two-stage`);
    assert.doesNotMatch(words(ready), /took/, "no time is said before one is measured");
    assert.equal(renderedButton(tree, "Render").props.disabled, false);
    assert.equal(renderedButton(tree, "Render").props.title, undefined);
    await clickRendered(renderedButton(tree, "Render"));
    const [request] = posted(client);
    assert.equal(request.body.packageId, "ltx25-i2v-two-stage", "the engine the line named");
    assert.deepEqual(request.body.seeds, [seed], "and the seed it named");
    assert.equal(request.body.prompt, "rain begins");
  } finally {
    client.runtime.dispose();
  }
});

test("Text → Video: the next step names Surprise me, and a time is said only from a finished take on the same package", async () => {
  const runs = [
    listing({ runId: "aaaaaaaa-2222-4333-8444-555555555555", packageId: "ltx25-lab-dev-t2v-two-stage", startedAt: "2026-11-15T10:00:00Z", finishedAt: "2026-11-15T10:00:30Z" }),
    listing({ runId: "bbbbbbbb-2222-4333-8444-555555555555", packageId: "ltx25-lab-t2v-two-stage", startedAt: "2026-11-15T09:00:00Z", finishedAt: "2026-11-15T09:06:12Z" }),
  ];
  const client = await mount("t2v", routes({ runs }));
  try {
    let tree = client.draw();
    assert.equal(words(intro(tree)), "Makes a short video from your words alone: describe the shot (or press ✦ Surprise me for one), then press Render.");
    assert.equal(words(lineUnderRender(tree, "t2v")), "Next: describe the shot in step 1, or press ✦ Surprise me for one.");
    assert.equal(renderedButton(tree, "Render").props.disabled, true);

    node(client.draw(), (entry) => entry.props?.id === "lab-t2v-prompt", "prompt box").props.onChange({ target: { value: "a lighthouse at dusk, waves" } });
    tree = await client.settle();
    const seed = byLabel(tree, "Seed").props.value;
    assert.equal(words(lineUnderRender(tree, "t2v")), `Render makes one take, 5 s at 1920×1088, on LTX 2.5 two-stage · INT8 (Lab text to video) · House, seed ${seed}. It waits behind any production work in the one GPU queue; your last take on this engine took about 6 min once it started. ltx25-lab-t2v-two-stage`);

    byLabel(client.draw(), "Lane").props.onChange({ target: { value: "dev" } });
    tree = await client.settle();
    assert.match(words(lineUnderRender(tree, "t2v")), /your last take on this engine took 30 s once it started\. ltx25-lab-dev-t2v-two-stage$/, "the dev package's own take, not the newest of any");

    byLabel(client.draw(), "Lane").props.onChange({ target: { value: "observed" } });
    tree = await client.settle();
    assert.doesNotMatch(words(lineUnderRender(tree, "t2v")), /took/, "no finished take on this package: no time");
    assert.equal(posted(client).length, 0, "the line is said, nothing is sent");
  } finally {
    client.runtime.dispose();
  }
});

test("the Advanced area starts closed with its controls mounted and summarised, opens on a press, and is remembered per tool in this browser", async () => {
  const stored = installStorage();
  let client = await mount("t2v", routes());
  try {
    let tree = client.draw();
    assert.equal(advancedToggle(tree, "t2v").props["aria-expanded"], false);
    assert.equal(advancedArea(tree, "t2v").props.hidden, true, "closed for a new user");
    for (const label of ["Lane", "Preset", "Width", "Frame rate", "Seed", "Seeds to render"]) {
      assert.equal(renderedNodes(advancedArea(tree, "t2v"), (entry) => entry.props?.["aria-label"] === label).length, 1, `${label} waits in the closed area, mounted`);
    }
    assert.equal(renderedNodes(advancedArea(tree, "t2v"), (entry) => entry.type === "pre").length, 1, "the exact request is there too");
    for (const label of ["Length in seconds", "Who's in it"]) {
      assert.equal(renderedNodes(advancedArea(tree, "t2v"), (entry) => entry.props?.["aria-label"] === label).length, 0, `${label} stays up front`);
    }
    const seed = byLabel(tree, "Seed").props.value;
    assert.match(words(tree), new RegExp(`Now: LTX 2\\.5 two-stage · INT8 \\(Lab text to video\\) · House · 1920×1088 at 24 fps · seed ${seed}`), "the closed area says what it holds");

    /* A value set while the area is closed is what Render sends. */
    byLabel(tree, "Seed").props.onChange({ target: { value: "4242" } });
    node(client.draw(), (entry) => entry.props?.id === "lab-t2v-prompt", "prompt box").props.onChange({ target: { value: "a lighthouse at dusk" } });
    tree = await client.settle();
    assert.match(words(tree), /· seed 4242/);
    await clickRendered(renderedButton(tree, "Render"));
    assert.deepEqual(posted(client)[0].body.seeds, [4242]);
    assert.equal(stored.has("zb.rnd.lab.t2v.advanced"), false, "nothing is remembered until the artist presses it");

    await clickRendered(advancedToggle(client.draw(), "t2v"));
    tree = client.draw();
    assert.equal(advancedToggle(tree, "t2v").props["aria-expanded"], true);
    assert.equal(advancedArea(tree, "t2v").props.hidden, false);
    assert.equal(stored.get("zb.rnd.lab.t2v.advanced"), "1");
    assert.doesNotMatch(words(tree), /Now: LTX/, "an open area shows its controls, not its summary");
  } finally {
    client.runtime.dispose();
  }

  client = await mount("t2v", routes());
  try {
    assert.equal(advancedArea(client.draw(), "t2v").props.hidden, false, "open again on the next visit");
  } finally {
    client.runtime.dispose();
  }
  client = await mount("i2v", routes());
  try {
    assert.equal(advancedArea(client.draw(), "i2v").props.hidden, true, "Image → Video keeps its own");
    await clickRendered(advancedToggle(client.draw(), "i2v"));
    await clickRendered(advancedToggle(client.draw(), "i2v"));
    assert.equal(stored.get("zb.rnd.lab.i2v.advanced"), "0", "closing is remembered too");
    assert.equal(stored.get("zb.rnd.lab.t2v.advanced"), "1");
  } finally {
    client.runtime.dispose();
  }
});

test("a recipe loaded off the defaults opens Advanced, and this browser's memory of it is left alone", async () => {
  /* A real closed intent: Custom on Text → Video, rendered once from a first form. */
  const first = await mount("t2v", routes());
  let body;
  try {
    node(first.draw(), (entry) => entry.props?.id === "lab-t2v-prompt", "prompt box").props.onChange({ target: { value: "fog over the harbour" } });
    await first.settle();
    const preset = node(first.draw(), (entry) => entry.props?.role === "radiogroup" && entry.props["aria-label"] === "Preset", "preset");
    await clickRendered(renderedNodes(preset, (entry) => entry.type === "button" && renderedText(entry).trim() === "Custom")[0]);
    await clickRendered(renderedButton(await first.settle(), "Render"));
    body = posted(first)[0].body;
  } finally {
    first.runtime.dispose();
  }
  assert.equal(body.packageId, "ltx25-lab-t2v-two-stage", "Custom is the Lab fork");

  const stored = installStorage();
  const client = await mount("t2v", routes({ runs: [listing({ packageId: body.packageId })] }));
  try {
    assert.equal(advancedArea(client.draw(), "t2v").props.hidden, true);
    const result = node(client.draw(), (entry) => entry.type === "opaque-component" && entry.props.component === "@/components/rnd/lab/video-result:LabVideoResult", "the Selected Run");
    result.props.onLoadRecipe(LOADED_ID, { mode: body.mode, packageId: body.packageId, expectedRevision: body.expectedRevision, prompt: body.prompt, negativePrompt: body.negativePrompt, inputs: body.inputs, slotValues: body.slotValues, seed: body.seeds[0] });
    const tree = await client.settle();
    assert.match(words(tree), /Loaded Run 33333333's recipe into the Current Draft/);
    assert.equal(advancedArea(tree, "t2v").props.hidden, false, "what was loaded there is in view");
    assert.equal(stored.has("zb.rnd.lab.t2v.advanced"), false, "only the artist's own press is remembered");
    assert.equal(posted(client).length, 0, "loading renders nothing");
  } finally {
    client.runtime.dispose();
  }
});

const V2V_LISTING = {
  projects: [{ projectId: "p1", name: "Between Us", export: null, shots: [{ shotId: "s1", label: "Walkway", clip: { filename: "s1.mp4", subfolder: "video/between-us", type: "output" }, clipRunId: null }] }],
  labRuns: [],
};
const V2V_PLAN = {
  source: { key: "shot-clip:p1:s1", label: "Between Us · Walkway", kind: "shot-clip", mediaKind: "video", sha256: START, byteLength: 10, facts: { width: 1920, height: 1088, frames: 121, fps: 24, audioCodec: "aac" } },
  engine: { id: "deblur", label: "Deblur", packageId: "ltx25-ic-lora-deblur", revisionId: "r", triggerHint: "DEBLUR", convention: "x" },
  prompt: { bytes: 0, sha256: START }, slotValues: { shortSide: 544, loraStrength: 1 }, outputSize: { width: 960, height: 544 },
  windows: [{ index: 0, startFrame: 0, frames: 121 }], windowFrames: 121, largestWindowPositions: 7920,
  ceiling: { positions: 8236, status: "measured", note: "" }, silentSource: false, outputFolder: "video/between-us", refusal: null, planSha256: "d".repeat(64),
};
const V2V_OFFER = {
  mode: "v2v", label: "Video → Video", outputMediaKind: "video",
  engines: [
    { id: "deblur", label: "Deblur", note: "", encoderDisclosure: "", offeredHere: true, refusal: null, packages: [null, { packageId: "ltx25-ic-lora-deblur", revisionId: "r" }] },
    { id: "deblur-crf12", label: "Deblur · CRF 12 save", note: "", encoderDisclosure: "", offeredHere: true, refusal: null, packages: [null, { packageId: "ltx25-ic-lora-deblur-crf12", revisionId: "r2" }] },
  ],
};

test("Video → Video for a new user: one sentence, three steps, the next step until a clip is chosen, and its own remembered Advanced area", async () => {
  const stored = installStorage();
  const requests = intercept((url, init) => {
    if (url === "/api/lab/sources") return Response.json(V2V_LISTING);
    if (url === "/api/lab/v2v" && (init.method ?? "GET") === "GET") return Response.json({ chains: [] });
    if (url === "/api/lab/v2v/plan") return Response.json({ plan: V2V_PLAN });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-to-video-tab", "@/components/rnd/lab/source-picker", "@/components/rnd/lab/chain-card", "@/components/rnd/lab/chain-shelf", "@/components/rnd/lab/slot-control"] });
  try {
    const { LabVideoToVideoTab } = await runtime.load("@/components/rnd/lab/video-to-video-tab");
    const draw = () => runtime.render(LabVideoToVideoTab, { offer: V2V_OFFER });
    draw();
    await runtime.flushEffects();
    await ticks();
    let tree = draw();
    assert.match(words(intro(tree)), /^Makes a new version of a clip you already have, through one effect such as Deblur, Colorize or Day to night: choose the clip, pick the effect, then press Render\.$/);
    for (const step of ["The clip", "The effect", "What the effect should do"]) assert.ok(words(tree).includes(step), `the step "${step}" is up front`);
    assert.match(words(lineUnderRender(tree, "v2v")), /^Next: choose the clip in step 1/);
    assert.equal(renderedButton(tree, "Render").props.disabled, true);
    assert.equal(renderedButton(tree, "Render").props.title, "Choose a clip first.");
    assert.match(words(tree), /Your new clip appears here/);
    assert.equal(advancedArea(tree, "v2v").props.hidden, true, "closed for a new user");
    for (const id of ["lab-v2v-save", "lab-v2v-size", "lab-v2v-strength", "lab-v2v-seed"]) {
      assert.equal(renderedNodes(advancedArea(tree, "v2v"), (entry) => entry.props?.id === id).length, 1, `${id} waits in the closed area, mounted`);
    }
    assert.match(words(tree), /Now: House save · the clip's own size · strength 1 · seed \d+/);

    /* The clip bin (2026-12-10): its Shots tab, then the shot's tile; the same choice the dropdown's option made. */
    await clickRendered(node(draw(), (entry) => entry.type === "button" && entry.props["data-source-tab"] === "shots", "the bin's Shots tab"));
    await clickRendered(node(draw(), (entry) => entry.type === "button" && entry.props["data-source-choice"] === "shot-clip:p1:s1", "the shot's tile"));
    draw();
    await runtime.flushEffects();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await ticks();
    tree = draw();
    assert.equal(renderedButton(tree, "Render").props.disabled, false, "the plan is read: Render lights");
    assert.doesNotMatch(words(lineUnderRender(tree, "v2v")), /Next:/);
    assert.match(words(tree), /Render remakes 121 frames at 1920x1088, generated at 960x544, through Deblur: one window, one Run\./);

    await clickRendered(advancedToggle(tree, "v2v"));
    assert.equal(advancedArea(draw(), "v2v").props.hidden, false);
    assert.equal(stored.get("zb.rnd.lab.v2v.advanced"), "1");
    assert.equal(requests.filter((request) => request.url === "/api/lab/v2v" && request.method === "POST").length, 0, "nothing was rendered");
  } finally {
    runtime.dispose();
  }
});

test("the result pane names each next action in plain words beside its button", async () => {
  const succeeded = {
    runId: RUN_ID, mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", sourceSha256: "d".repeat(64), prompt: "rain begins", seed: 7,
    parentRunId: null, relation: null, variedKnob: null, starred: false, tags: [], note: "", settledAt: "2026-09-26T12:05:00Z",
    createdAt: "2026-09-26T12:00:00Z", updatedAt: "2026-09-26T12:05:00Z", status: "succeeded", lastError: null,
    startedAt: "2026-09-26T12:00:10Z", finishedAt: "2026-09-26T12:05:10Z",
    output: { ref: { filename: "clip_00001_.mp4", subfolder: `video/lab/${RUN_ID}`, type: "output" }, sha256: "e".repeat(64), byteLength: 9_000_000, mediaKind: "video" },
    memoryPolicy: null,
  };
  const intent = { mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", expectedRevision: "rev", prompt: "rain begins", negativePrompt: null, inputs: [START], slotValues: { width: 1920, height: 1088 }, seed: 7 };
  const requests = intercept((url, init) => {
    if (url === `/api/lab/runs/${RUN_ID}` && (init.method ?? "GET") === "GET") return Response.json({ run: succeeded, intent, parent: null, children: [], reproduction: null });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-result"] });
  try {
    const { LabVideoResult } = await runtime.load("@/components/rnd/lab/video-result");
    const handed = [];
    const loaded = [];
    const draw = () => runtime.render(LabVideoResult, { runId: RUN_ID, offers: OFFERS, onAdmitted() {}, onLadder: (id) => handed.push(id), onLoadRecipe: (id) => loaded.push(id) });
    draw();
    await runtime.flushEffects();
    await ticks();
    const tree = draw();
    assert.match(words(tree), /What next/);
    for (const [label, title] of [["Reproduce", /identical recipe again/], ["Change one thing", /exactly one thing moved/], ["Ladder from this take", /several values/], ["Load into Draft", /Nothing renders/]]) {
      assert.match(renderedButton(tree, label).props.title, title, `${label} says what it does`);
    }
    const said = words(tree);
    assert.match(said, /Reproduce renders this exact recipe again/);
    assert.match(said, /Change one thing moves one setting and keeps the rest/);
    assert.match(said, /Ladder from this take tries several values of one setting side by side/);
    assert.match(said, /Send to shot: stop the player on a frame, press Save frame under it, then Send to shot… beside the saved frame/);
    await clickRendered(renderedButton(tree, "Ladder from this take"));
    await clickRendered(renderedButton(draw(), "Load into Draft"));
    assert.deepEqual(handed, [RUN_ID]);
    assert.deepEqual(loaded, [RUN_ID]);
    assert.equal(requests.filter((request) => request.method !== "GET").length, 0, "naming and handing over send nothing");
  } finally {
    runtime.dispose();
  }
});
