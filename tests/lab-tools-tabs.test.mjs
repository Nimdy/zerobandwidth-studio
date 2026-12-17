/**
 * THE UPSCALE, VIDEO → VIDEO AND PROMPT TABS, mounted with HTTP intercepted.
 *
 * What is held: every control that writes reaches its own route with the
 * closed body its server parses, and nothing else. Improve sends the plan the
 * page showed and no prompt; Render sends the typed instruction byte for byte
 * with no trained word added; a dropped clip is stored as its raw bytes; the
 * Prompt tab posts the instruction as edited and its answer only fills
 * another tab's box (no render request is made); a chain's Stop and Resume
 * reach their routes. No GPU, no worker, no ffmpeg.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const SHA = "b".repeat(64);
const CHAIN_ID = "22222222-3333-4444-8555-666666666666";
const RUN_ID = "11111111-2222-4333-8444-555555555555";

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

function intercept(handler) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body;
    requests.push({
      url: String(url),
      method: init.method ?? "GET",
      headers: init.headers ?? {},
      body: typeof body === "string" ? JSON.parse(body) : body ?? null,
    });
    return handler(String(url), init);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

async function settle() {
  for (let tick = 0; tick < 12; tick += 1) await new Promise((resolve) => setImmediate(resolve));
}

function field(tree, predicate, label) {
  const [node] = renderedNodes(tree, predicate);
  assert.ok(node, `no ${label}`);
  return node;
}

const LISTING = {
  projects: [{ projectId: "p1", name: "Between Us", export: null, shots: [{ shotId: "s1", label: "Walkway", clip: { filename: "s1.mp4", subfolder: "video/between-us", type: "output" }, clipRunId: null }] }],
  labRuns: [],
};

function chainView(overrides = {}) {
  return {
    chainId: CHAIN_ID, tool: "upscale", engine: "master", status: "running", step: "master", stopRequested: false,
    label: "Upscale 4K · master only", sourceLabel: "Between Us · Walkway", sourceKind: "shot-clip",
    source: { ref: { filename: "x.mp4", subfolder: "lab/inputs", type: "output" }, sha256: SHA, mediaKind: "video", width: 1920, height: 1088, frames: 121 },
    spec: { version: 1, label: "Upscale 4K · master only", target: "4k", model: null, finalize: "master", geometry: { scale: { width: 3840, height: 2176 }, crop: null, output: { width: 3840, height: 2160 }, note: "Lanczos." }, firstWindowOnly: false, output: { subfolder: "video/between-us", stem: "s1.lab", container: "mp4" }, planSha256: SHA },
    windows: [], windowsDone: 0, result: {}, error: null, stalled: true, createdAt: "2026-09-26T12:00:00Z", updatedAt: "2026-09-26T12:00:00Z",
    ...overrides,
  };
}

const PLAN = {
  source: { key: "shot-clip:p1:s1", label: "Between Us · Walkway", kind: "shot-clip", mediaKind: "video", sha256: SHA, byteLength: 10, facts: { width: 1920, height: 1088, frames: 121, fps: 24, audioCodec: "aac" } },
  target: "4k", engine: "master", firstWindowOnly: false,
  engines: [
    { id: "master", label: "Master only (CPU)", note: "10-bit", available: true, refusal: null, unmeasured: false },
    { id: "ltx-pixel-x2", label: "LTX detail x2", note: "x2", available: false, refusal: "only on the DGX Spark", unmeasured: true },
  ],
  unavailable: [{ id: "seedvr2", label: "SeedVR2", missing: ["its weights"] }],
  geometry: { scale: { width: 3840, height: 2176 }, crop: { width: 3840, height: 2160, x: 0, y: 8 }, output: { width: 3840, height: 2160 }, note: "Lanczos to 3840x2176, centre-cropped." },
  model: null,
  master: { encoder: "libx265-main10", container: "mp4", note: "The source's aac audio is copied bit for bit." },
  outputFolder: "video/between-us",
  refusal: null,
  planSha256: "c".repeat(64),
};

test("Improve sends the plan the page showed, with no prompt and no knob", async () => {
  const requests = intercept((url, init) => {
    if (url === "/api/lab/sources") return Response.json(LISTING);
    if (url === "/api/lab/upscale" && (init.method ?? "GET") === "GET") return Response.json({ chains: [] });
    if (url === "/api/lab/upscale/plan") return Response.json({ plan: PLAN });
    if (url === "/api/lab/upscale" && init.method === "POST") return Response.json({ chain: chainView() }, { status: 202 });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/upscale-tab", "@/components/rnd/lab/source-picker", "@/components/rnd/lab/chain-card", "@/components/rnd/lab/chain-shelf"] });
  try {
    const { LabUpscaleTab } = await runtime.load("@/components/rnd/lab/upscale-tab");
    const draw = () => runtime.render(LabUpscaleTab, {});
    draw();
    await runtime.flushEffects();
    /* The clip bin (2026-12-10): its Shots tab, then the shot's tile; the same choice the dropdown's option made. */
    await clickRendered(field(draw(), (node) => node.type === "button" && node.props["data-source-tab"] === "shots", "the bin's Shots tab"));
    await clickRendered(field(draw(), (node) => node.type === "button" && node.props["data-source-choice"] === "shot-clip:p1:s1", "the shot's tile"));
    draw();
    await runtime.flushEffects();
    await settle();
    const tree = draw();
    assert.match(text(tree), /Written beside the source, never over it/);
    await clickRendered(renderedButton(tree, "Improve"));
    const posted = requests.find((request) => request.url === "/api/lab/upscale" && request.method === "POST");
    assert.ok(posted, "Improve reaches the upscale admission");
    assert.deepEqual(Object.keys(posted.body).sort(), ["engine", "firstWindowOnly", "planSha256", "source", "target"]);
    assert.deepEqual(posted.body.source, { kind: "shot-clip", projectId: "p1", shotId: "s1" });
    assert.equal(posted.body.planSha256, "c".repeat(64));
    assert.equal(posted.body.target, "4k");
    assert.equal(posted.body.engine, "master");
    const planned = requests.filter((request) => request.url === "/api/lab/upscale/plan");
    assert.ok(planned.length >= 1, "the plan was asked for before the button");
  } finally {
    runtime.dispose();
  }
});

/*
 * A FIRST VISIT TO UPSCALE (2026-11-15): one sentence on what it does, numbered steps, the engine under Advanced, and
 * Improve lit only when the plan is ready, with the line above it saying why not (described by it) until then.
 */
test("Upscale says what it does and what to do first; Improve lights only with a ready plan and says why not until then", async () => {
  let refuse = true;
  intercept((url, init) => {
    if (url === "/api/lab/sources") return Response.json(LISTING);
    if (url === "/api/lab/upscale" && (init.method ?? "GET") === "GET") return Response.json({ chains: [] });
    if (url === "/api/lab/upscale/plan") return Response.json({ plan: refuse ? { ...PLAN, refusal: "This source is already 4K.", planSha256: null } : PLAN });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/upscale-tab", "@/components/rnd/lab/source-picker", "@/components/rnd/lab/chain-card", "@/components/rnd/lab/chain-shelf"] });
  try {
    const { LabUpscaleTab } = await runtime.load("@/components/rnd/lab/upscale-tab");
    const draw = () => runtime.render(LabUpscaleTab, {});
    draw();
    await runtime.flushEffects();
    let tree = draw();
    assert.match(text(tree), /Make a bigger copy of a clip or a picture\. It is written as a new file beside the original, which is never changed\./);
    assert.match(text(tree), /1 The clip or picture/);
    assert.match(text(tree), /2 How big/);
    assert.match(text(tree), /Nothing upscaled yet\. Choose a clip or a picture, pick 2x or 4K and press Improve/, "the empty list says what will appear there");
    const improve = () => renderedButton(draw(), "Improve");
    const why = (current) => renderedNodes(current, (node) => node.props?.id === "lab-upscale-why")[0] ?? null;
    assert.equal(improve().props.disabled, true, "nothing chosen: not lit");
    assert.equal(text(why(tree)).trim(), "Choose a clip or a picture first (step 1).");
    assert.equal(improve().props["aria-describedby"], "lab-upscale-why", "and the reason is read with the button");
    const [engine] = renderedNodes(tree, (node) => node.type === "details");
    assert.match(text(renderedNodes(engine, (node) => node.type === "summary")[0]), /Advanced · engine: Master only/);
    assert.notEqual(engine.props.open, true, "the engine is advanced, closed until opened");

    /* The clip bin (2026-12-10): its Shots tab, then the shot's tile; the same choice the dropdown's option made. */
    await clickRendered(field(draw(), (node) => node.type === "button" && node.props["data-source-tab"] === "shots", "the bin's Shots tab"));
    await clickRendered(field(draw(), (node) => node.type === "button" && node.props["data-source-choice"] === "shot-clip:p1:s1", "the shot's tile"));
    draw();
    await runtime.flushEffects();
    await settle();
    tree = draw();
    assert.equal(text(why(tree)).trim(), "This source is already 4K.", "the plan's refusal in its own words");
    assert.match(why(tree).props.className, /\btext-warm\b/);
    assert.equal(improve().props.disabled, true);

    refuse = false;
    await clickRendered(renderedNodes(draw(), (node) => node.type === "button" && node.props["aria-pressed"] === false && /^2x/.test(text(node).trim()))[0]);
    draw();
    await runtime.flushEffects();
    await settle();
    tree = draw();
    assert.equal(why(tree), null, "ready: nothing to explain");
    assert.equal(improve().props.disabled, false, "lit");
    assert.equal(improve().props["aria-describedby"], undefined);
    assert.match(text(tree), /What will happen This 1920x1088 clip becomes 3840x2160, on the CPU\./);
  } finally {
    runtime.dispose();
  }
});

test("a dropped or chosen clip is stored as its raw bytes, and the well hands back its digest", async () => {
  const requests = intercept((url, init) => {
    if (url === "/api/lab/sources") return Response.json(LISTING);
    if (url === "/api/lab/inputs" && init.method === "POST") {
      return Response.json({ input: { sha256: SHA, byteLength: 3, extension: "mp4", mediaKind: "video", ref: { filename: `${SHA}.mp4`, subfolder: "lab/inputs", type: "output" }, width: 1920, height: 1088 } });
    }
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/source-picker"] });
  try {
    const { LabSourcePicker } = await runtime.load("@/components/rnd/lab/source-picker");
    const chosen = [];
    const draw = () => runtime.render(LabSourcePicker, { accept: "video", value: null, onChange: (choice) => chosen.push(choice), idPrefix: "t" });
    draw();
    await runtime.flushEffects();
    const clip = new File([new Uint8Array([1, 2, 3])], "take.mp4", { type: "video/mp4" });
    /* The whole clip bin takes a drop (2026-12-10), not only its Upload label. */
    const well = field(draw(), (node) => node.props?.["data-lab-clip-bin"] !== undefined && typeof node.props.onDrop === "function", "drop well");
    await well.props.onDrop({ preventDefault() {}, dataTransfer: { files: [clip] } });
    await settle();
    const upload = requests.find((request) => request.url === "/api/lab/inputs");
    assert.equal(upload.method, "POST");
    assert.equal(upload.headers["Content-Type"], "video/mp4", "a clip goes as raw bytes with its own video type, streamed to disk by the route");
    assert.equal(upload.body, clip);
    assert.deepEqual(chosen.at(-1).descriptor, { kind: "upload", sha256: SHA });
    await field(draw(), (node) => node.type === "input" && node.props.type === "file", "file input").props.onChange({ target: { files: [clip] } });
    await settle();
    assert.equal(requests.filter((request) => request.url === "/api/lab/inputs").length, 2);
  } finally {
    runtime.dispose();
  }
});

test("Render sends the typed instruction byte for byte, with no trained word added", async () => {
  const typed = "  keep the street soft;\nno change to the lamp  ";
  const requests = intercept((url, init) => {
    if (url === "/api/lab/sources") return Response.json(LISTING);
    if (url === "/api/lab/v2v" && (init.method ?? "GET") === "GET") return Response.json({ chains: [] });
    if (url === "/api/lab/v2v/plan") {
      return Response.json({ plan: {
        source: PLAN.source, engine: { id: "deblur", label: "Deblur", packageId: "ltx25-ic-lora-deblur", revisionId: "r", triggerHint: "DEBLUR", convention: "x" },
        prompt: { bytes: 1, sha256: SHA }, slotValues: { shortSide: 544, loraStrength: 1 }, outputSize: { width: 960, height: 544 },
        windows: [{ index: 0, startFrame: 0, frames: 121 }], windowFrames: 121, largestWindowPositions: 7920,
        ceiling: { positions: 8236, status: "measured", note: "" }, silentSource: false, outputFolder: "video/between-us", refusal: null, planSha256: "d".repeat(64),
      } });
    }
    if (url === "/api/lab/v2v" && init.method === "POST") return Response.json({ chain: chainView({ tool: "v2v" }) }, { status: 202 });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const offer = {
    mode: "v2v", label: "Video → Video", outputMediaKind: "video",
    engines: [
      { id: "deblur", label: "Deblur", note: "", encoderDisclosure: "", offeredHere: true, refusal: null, packages: [null, { packageId: "ltx25-ic-lora-deblur", revisionId: "r" }] },
      { id: "deblur-crf12", label: "Deblur · CRF 12 save", note: "", encoderDisclosure: "", offeredHere: true, refusal: null, packages: [null, { packageId: "ltx25-ic-lora-deblur-crf12", revisionId: "r2" }] },
    ],
  };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-to-video-tab", "@/components/rnd/lab/source-picker", "@/components/rnd/lab/chain-card", "@/components/rnd/lab/chain-shelf"] });
  try {
    const { LabVideoToVideoTab } = await runtime.load("@/components/rnd/lab/video-to-video-tab");
    const draw = () => runtime.render(LabVideoToVideoTab, { offer });
    draw();
    await runtime.flushEffects();
    /* The clip bin (2026-12-10): its Shots tab, then the shot's tile; the same choice the dropdown's option made. */
    await clickRendered(field(draw(), (node) => node.type === "button" && node.props["data-source-tab"] === "shots", "the bin's Shots tab"));
    await clickRendered(field(draw(), (node) => node.type === "button" && node.props["data-source-choice"] === "shot-clip:p1:s1", "the shot's tile"));
    field(draw(), (node) => node.props?.id === "lab-v2v-prompt", "instruction").props.onChange({ target: { value: typed } });
    field(draw(), (node) => node.props?.id === "lab-v2v-seed", "seed").props.onChange({ target: { value: "77" } });
    draw();
    await runtime.flushEffects();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await settle();
    const tree = draw();
    assert.match(text(tree), /Trained word: DEBLUR ?\. Type it yourself if you want it; the Lab never inserts it\./);
    await clickRendered(renderedButton(tree, "Render"));
    const posted = requests.find((request) => request.url === "/api/lab/v2v" && request.method === "POST");
    assert.ok(posted, "Render reaches the Video → Video admission");
    assert.equal(posted.body.prompt, typed, "the typed bytes, untrimmed, no trained word");
    const { LAB_MODES } = await import("@/lib/lab/lab-modes");
    const unmeasured = LAB_MODES.v2v.latentCeiling.status === "unmeasured";
    assert.deepEqual(Object.keys(posted.body).sort(), ["engineId", ...(unmeasured ? ["firstWindowOnly"] : []), "loraStrength", "planSha256", "prompt", "seed", "shortSide", "source"], "the first-window box is sent only while the ceiling is unmeasured");
    if (unmeasured) assert.equal(posted.body.firstWindowOnly, true, "checked by default: the one watched window");
    assert.equal(posted.body.engineId, "deblur", "House is the default save");
    assert.equal(posted.body.seed, 77);
    assert.equal(requests.find((request) => request.url === "/api/lab/v2v/plan").body.shortSide, null, "no size chosen: the plan is asked for the clip's own");
    assert.equal(posted.body.shortSide, 544);
    assert.equal(posted.body.planSha256, "d".repeat(64));
  } finally {
    runtime.dispose();
  }
});

test("the Prompt tab posts the instruction as edited, and its answer only fills another tab's box", async () => {
  const PRESETS = (await import("@/lib/lab/prompt-presets")).LAB_PROMPT_PRESETS;
  const answer = { textRunId: RUN_ID, task: "describe-image", presetId: "describe-image-reproduce", presetVersion: 1, instruction: "x", instructionSha256: SHA, engineRole: "vlm", endpoint: "http://127.0.0.1:8091", model: "vlm", params: { seed: 5 }, input: {}, status: "succeeded", output: "A red field at dusk.", reasoning: null, finishReason: "stop", error: null, durationMs: 1000, createdAt: "2026-09-26T12:00:00Z" };
  const requests = intercept((url, init) => {
    if (url === "/api/lab/prompt" && (init.method ?? "GET") === "GET") return Response.json({ presets: PRESETS, health: { chat: true, planner: false, vlm: true }, runs: [] });
    if (url === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: SHA, byteLength: 3, extension: "png", mediaKind: "image", ref: { filename: `${SHA}.png`, subfolder: "lab/inputs", type: "output" }, width: 4, height: 4 } });
    if (url === "/api/lab/prompt" && init.method === "POST") return Response.json({ run: answer });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/prompt-tab"] });
  try {
    const { LabPromptTab } = await runtime.load("@/components/rnd/lab/prompt-tab");
    const handed = [];
    const draw = () => runtime.render(LabPromptTab, {
      onUseInImage: (words) => handed.push(["image", words]),
      onUseInImageToVideo: (words) => handed.push(["i2v", words]),
      onUseInTextToVideo: (words) => handed.push(["t2v", words]),
      onUseInVideo: (words) => handed.push(["video", words]),
    });
    draw();
    await runtime.flushEffects();
    await field(draw(), (node) => node.type === "input" && node.props.type === "file", "picture input").props.onChange({ target: { files: [new File([new Uint8Array([1])], "p.png", { type: "image/png" })] } });
    await settle();
    const edited = `${PRESETS.find((preset) => preset.id === "describe-image-reproduce").instruction} Name the lens colour.`;
    field(draw(), (node) => node.props?.["aria-label"] === "The instruction the model receives", "instruction").props.onChange({ target: { value: edited } });
    await clickRendered(renderedButton(draw(), "Describe"));
    const posted = requests.find((request) => request.url === "/api/lab/prompt" && request.method === "POST");
    assert.equal(posted.body.instruction, edited, "exactly the edited instruction");
    assert.deepEqual(posted.body.input, { kind: "image", sha256: SHA });
    assert.equal(posted.body.engine, "vlm");
    const tree = draw();
    await clickRendered(renderedButton(tree, "Use in Image"));
    /* A description is rendered from Image → Video and Text → Video, not only from an effect's instruction box. */
    await clickRendered(renderedButton(draw(), "Use in Image → Video"));
    await clickRendered(renderedButton(draw(), "Use in Text → Video"));
    await clickRendered(renderedButton(draw(), "Use in Video → Video"));
    assert.deepEqual(handed, [["image", "A red field at dusk."], ["i2v", "A red field at dusk."], ["t2v", "A red field at dusk."], ["video", "A red field at dusk."]]);
    assert.match(text(draw()), /In the Video → Video box, for you to edit\. Nothing was rendered\./);
    assert.equal(requests.some((request) => request.url.startsWith("/api/lab/runs") || request.url.startsWith("/api/lab/v2v")), false, "the answer is never sent to a render");
  } finally {
    runtime.dispose();
  }
});

/*
 * A WORD TEST READING THAT STOPPED SHORT (2026-11-22) is in the Prompt tab's recorded answers with what the reader had
 * written. It leads with why it failed, and nothing offers to hand it on.
 */
test("a recorded reading that stopped short shows why first, then what it had written, and is never handed on", async () => {
  const PRESETS = (await import("@/lib/lab/prompt-presets")).LAB_PROMPT_PRESETS;
  const stopped = { textRunId: RUN_ID, task: "describe-clip", presetId: "word-test-objects", presetVersion: 1, instruction: "x", instructionSha256: SHA, engineRole: "vlm", endpoint: "http://127.0.0.1:8091", model: null, params: { seed: 241 }, input: {}, status: "failed", output: "woman\njetty\ntree\ntree", reasoning: null, finishReason: "length", error: "The vision model ran out of its 600-token budget before finishing; its partial answer was not used.", durationMs: 1000, createdAt: "2026-11-22T12:00:00Z" };
  intercept((url, init) => {
    if (url === "/api/lab/prompt" && (init.method ?? "GET") === "GET") return Response.json({ presets: PRESETS, health: { chat: true, planner: false, vlm: true }, runs: [stopped] });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/prompt-tab"] });
  try {
    const { LabPromptTab } = await runtime.load("@/components/rnd/lab/prompt-tab");
    const draw = () => runtime.render(LabPromptTab, { onUseInImage() {}, onUseInVideo() {} });
    draw();
    await runtime.flushEffects();
    assert.match(text(draw()), /describe-clip\s*The vision model ran out of its 600-token budget/, "the list leads with why it failed");
    const [recorded] = renderedNodes(draw(), (node) => node.type === "button" && /^describe-clip/.test(renderedText(node).trim()));
    await clickRendered(recorded);
    const shown = field(draw(), (node) => node.props?.["aria-label"] === "The model's answer (read only)", "answer").props.value;
    assert.equal(shown, "The vision model ran out of its 600-token budget before finishing; its partial answer was not used.\n\nWhat it had written before it stopped:\nwoman\njetty\ntree\ntree");
    assert.equal(renderedNodes(draw(), (node) => node.type === "button" && /^Use in/.test(renderedText(node).trim())).length, 0, "nothing offers to hand it on");
  } finally {
    runtime.dispose();
  }
});

/*
 * A FIRST VISIT TO PROMPT (2026-11-15): one sentence on what it does, the steps, the instruction, engine and sampling
 * under Advanced (on the page, closed, and saying when the instruction was edited), and Describe lit only when the
 * request is complete, with the line above it saying what is missing.
 */
test("Prompt says what it does and what to do first; Describe lights only when the picture is there, the instruction and engine are Advanced", async () => {
  const PRESETS = (await import("@/lib/lab/prompt-presets")).LAB_PROMPT_PRESETS;
  intercept((url, init) => {
    if (url === "/api/lab/prompt" && (init.method ?? "GET") === "GET") return Response.json({ presets: PRESETS, health: { chat: true, planner: false, vlm: true }, runs: [] });
    if (url === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: SHA, byteLength: 3, extension: "png", mediaKind: "image", ref: { filename: `${SHA}.png`, subfolder: "lab/inputs", type: "output" }, width: 4, height: 4 } });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/prompt-tab"] });
  try {
    const { LabPromptTab } = await runtime.load("@/components/rnd/lab/prompt-tab");
    const draw = () => runtime.render(LabPromptTab, { onUseInImage() {}, onUseInVideo() {} });
    draw();
    await runtime.flushEffects();
    let tree = draw();
    assert.match(text(tree), /Turn a picture or a clip into words that could make it again, or tidy words you wrote\./);
    assert.match(text(tree), /1 What to do .* 2 The picture .* 3 What kind of words/);
    assert.match(text(tree), /Nothing asked yet\. The answer appears here\./, "the empty answer says what will appear there");
    assert.match(text(tree), /None yet\. Every answer is kept here/);
    const why = (current) => renderedNodes(current, (node) => node.props?.id === "lab-prompt-why")[0] ?? null;
    assert.equal(renderedButton(tree, "Describe").props.disabled, true, "no picture: not lit");
    assert.equal(text(why(tree)).trim(), "Add the picture to describe (step 2).");
    assert.match(why(tree).props.className, /\btext-muted\b/, "what is still needed is an instruction, not a fault");
    assert.equal(renderedButton(tree, "Describe").props["aria-describedby"], "lab-prompt-why");
    /* The exact instruction, the engine and the sampling are on the page, closed under Advanced. */
    const advanced = () => renderedNodes(draw(), (node) => node.type === "details")[0];
    const summary = () => text(renderedNodes(advanced(), (node) => node.type === "summary")[0]).trim();
    assert.notEqual(advanced().props.open, true);
    assert.equal(summary(), "Advanced · the engine, sampling and the exact instruction");
    for (const id of ["lab-prompt-engine", "lab-prompt-temperature", "lab-prompt-max", "lab-prompt-seed"]) {
      assert.equal(renderedNodes(advanced(), (node) => node.props?.id === id).length, 1, `${id} is under Advanced`);
    }
    const instruction = field(advanced(), (node) => node.props?.["aria-label"] === "The instruction the model receives", "instruction");
    instruction.props.onChange({ target: { value: `${instruction.props.value} Name the lens.` } });
    assert.equal(summary(), "Advanced · the engine, sampling and the exact instruction (edited)", "an edit is said on the closed summary");

    await field(draw(), (node) => node.type === "input" && node.props.type === "file", "picture input").props.onChange({ target: { files: [new File([new Uint8Array([1])], "p.png", { type: "image/png" })] } });
    await settle();
    tree = draw();
    assert.equal(why(tree), null);
    assert.equal(renderedButton(tree, "Describe").props.disabled, false, "the picture is there: lit");
  } finally {
    runtime.dispose();
  }
});

test("a chain's Stop and Resume reach their own routes, and a clip result hands itself to a tool", async () => {
  const requests = intercept((url, init) => {
    if (url === `/api/lab/chains/${CHAIN_ID}/stop` && init.method === "POST") return Response.json({ chain: chainView({ stopRequested: true }) });
    if (url === `/api/lab/chains/${CHAIN_ID}/resume` && init.method === "POST") return Response.json({ chain: chainView({ stalled: false }) });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/chain-card", "@/components/rnd/lab/run-card"] });
  try {
    const { LabChainCard } = await runtime.load("@/components/rnd/lab/chain-card");
    const changed = [];
    const draw = () => runtime.render(LabChainCard, { chain: chainView(), onChanged: (next) => changed.push(next) });
    /* A stalled chain says in plain words what that means and what each button does. */
    assert.match(text(draw()), /Nothing is working on this now, usually because the server restarted while it ran\. Resume carries it on from the last finished step; Stop ends it here\./);
    assert.equal(renderedNodes(runtime.render(LabChainCard, { chain: chainView({ stalled: false }) }), (node) => node.props?.["data-chain-stalled"] !== undefined).length, 0, "and only a stalled one");
    await clickRendered(renderedButton(draw(), "Stop"));
    await clickRendered(renderedButton(draw(), "Resume"));
    assert.deepEqual(requests.map((request) => `${request.method} ${request.url}`), [`POST /api/lab/chains/${CHAIN_ID}/stop`, `POST /api/lab/chains/${CHAIN_ID}/resume`]);
    assert.equal(changed[0].stopRequested, true);

    const { LabRunCard } = await runtime.load("@/components/rnd/lab/run-card");
    const sent = [];
    const run = {
      runId: RUN_ID, mode: "v2v", packageId: "ltx25-ic-lora-deblur", sourceSha256: SHA, prompt: "x", seed: 1, parentRunId: null, relation: null, variedKnob: null,
      starred: false, tags: [], note: "", settledAt: null, createdAt: "2026-09-26T12:00:00Z", updatedAt: "2026-09-26T12:00:00Z", status: "succeeded", lastError: null,
      startedAt: null, finishedAt: null, output: { ref: { filename: "w.mp4", subfolder: `video/lab/${RUN_ID}`, type: "output" }, sha256: SHA, byteLength: 1, mediaKind: "video" }, memoryPolicy: null,
    };
    const card = () => runtime.render(LabRunCard, { run, onSendClip: (tool, runId) => sent.push([tool, runId]) });
    await clickRendered(renderedButton(card(), "Upscale this"));
    await clickRendered(renderedButton(card(), "Video → Video"));
    assert.deepEqual(sent, [["upscale", RUN_ID], ["v2v", RUN_ID]]);
    assert.equal(requests.length, 2, "handing a clip to a tool is a tab switch, not a request");
  } finally {
    runtime.dispose();
  }
});

/* Finished jobs: the newest first, each with one window that is its own Run (owner, 2026-12-09). */
const shelfChain = (n, overrides = {}) => chainView({
  chainId: `22222222-3333-4444-8555-${String(n).padStart(12, "0")}`, tool: "v2v", engine: "day-to-night", status: "completed", step: "done", stalled: false,
  label: `Day to night · 544px #${n}`, sourceLabel: "The Last Relay · shot 24",
  windows: [{ index: 0, startFrame: 0, frames: 121, status: "completed", runId: `11111111-2222-4333-8444-${String(n).padStart(12, "0")}`, error: null }], windowsDone: 1,
  createdAt: `2026-12-09T17:${String(59 - n).padStart(2, "0")}:00Z`,
  ...overrides,
});
const chainTiles = (tree) => renderedNodes(tree, (node) => node.props?.["data-chain-tile"] !== undefined);
const openChain = (tree) => renderedNodes(tree, (node) => node.props?.["data-chain-open"] !== undefined).map((node) => node.props["data-chain-open"]);

test("a tool's results are one open job and a tile for each: the newest opens, a click opens another, a job started here opens itself", async () => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/chain-shelf"] });
  try {
    const { LabChainShelf } = await runtime.load("@/components/rnd/lab/chain-shelf");
    const chains = [shelfChain(1), shelfChain(2), shelfChain(3)];
    let follow = null;
    const draw = () => runtime.render(LabChainShelf, { chains, follow, onChanged() {}, empty: "nothing yet" });
    let tree = draw();
    await runtime.flushEffects();
    tree = draw();
    assert.deepEqual(chainTiles(tree).map((node) => node.props["data-chain-tile"]), chains.map((chain) => chain.chainId), "every job is a tile, newest first");
    assert.deepEqual(openChain(tree), [chains[0].chainId], "one job is open: the newest");
    const cards = renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === "@/components/rnd/lab/chain-card:LabChainCard");
    assert.equal(cards.length, 1, "one full card with its wipe, not one per job");
    assert.equal(cards[0].props.chain.chainId, chains[0].chainId);
    assert.deepEqual(chainTiles(tree).map((node) => node.props["aria-pressed"]), [true, false, false], "the open job's tile says so");
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-take-poster"] !== undefined || node.props?.component === "@/components/rnd/lab/take-browser/take-poster:LabTakePoster").length, 3, "each finished tile draws its first window's poster");

    await clickRendered(chainTiles(draw())[2]);
    assert.deepEqual(openChain(draw()), [chains[2].chainId], "a click opens that job");

    follow = chains[1].chainId;
    draw();
    await runtime.flushEffects();
    assert.deepEqual(openChain(draw()), [chains[1].chainId], "a job just started here opens itself");

    const running = shelfChain(9, { status: "running", step: "windows", windows: [{ index: 0, startFrame: 0, frames: 121, status: "rendering", runId: null, error: null }], windowsDone: 0 });
    const runningTree = runtime.render(LabChainShelf, { chains: [running], onChanged() {}, empty: "nothing yet" });
    assert.match(text(chainTiles(runningTree)[0]), /0 of 1 window/, "a running job says how far it got, with no poster yet");
    assert.equal(text(runtime.render(LabChainShelf, { chains: [], onChanged() {}, empty: "nothing yet" })).trim(), "nothing yet");
  } finally {
    runtime.dispose();
  }
});

test("Runs is the one list: no separate jobs shelf above it, and no read of the jobs of its own", async () => {
  const requests = intercept((url, init) => { throw new Error(`unexpected ${init.method ?? "GET"} ${url}`); });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/runs-tab"] });
  try {
    const { LabRunsTab } = await runtime.load("@/components/rnd/lab/runs-tab");
    const draw = () => runtime.render(LabRunsTab, { query: "", onQueryChange() {}, take: null, onTakeChange() {}, onUseAsInput() {} });
    draw();
    await runtime.flushEffects();
    await settle();
    const tree = draw();
    assert.deepEqual(requests, [], "the jobs are rows of the take list (lab-take-search: each job's first window), not a second read");
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-runs-chains"] !== undefined).length, 0);
    assert.doesNotMatch(text(tree), /Video → Video and Upscale results/);
    assert.equal(renderedNodes(tree, (node) => node.props?.component === "@/components/rnd/lab/take-browser/take-browser:LabTakeBrowser").length, 1);
  } finally {
    runtime.dispose();
  }
});

test("a take that stands for an Upscale or Video → Video job opens that job, with its wipe, after the dwell; before it, or unread, the take's own frames", async () => {
  const chain = shelfChain(4);
  let answer = () => Response.json({ chain });
  const requests = intercept((url) => url === `/api/lab/chains/${chain.chainId}` ? answer() : new Response("no", { status: 404 }));
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/take-browser/take-chain-job"] });
  try {
    const { LabTakeChainJob } = await runtime.load("@/components/rnd/lab/take-browser/take-chain-job");
    const fallback = "the take's own frames";
    const cards = (tree) => renderedNodes(tree, (node) => node.props?.component === "@/components/rnd/lab/chain-card:LabChainCard");
    let tree = runtime.render(LabTakeChainJob, { chainId: chain.chainId, ready: false, fallback });
    await runtime.flushEffects();
    await settle();
    tree = runtime.render(LabTakeChainJob, { chainId: chain.chainId, ready: false, fallback });
    assert.equal(requests.length, 0, "stepping through the grid asks nothing");
    assert.match(text(tree), /the take's own frames/);
    runtime.render(LabTakeChainJob, { chainId: chain.chainId, ready: true, fallback });
    await runtime.flushEffects();
    await settle();
    tree = runtime.render(LabTakeChainJob, { chainId: chain.chainId, ready: true, fallback });
    assert.equal(cards(tree).length, 1, "the job's full card, the before/after wipe in it");
    assert.equal(cards(tree)[0].props.chain.chainId, chain.chainId);
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-take-chain-job"] === chain.chainId).length, 1);
  } finally {
    runtime.dispose();
  }
  answer = () => new Response("gone", { status: 404 });
  const unread = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/take-browser/take-chain-job"] });
  try {
    const { LabTakeChainJob } = await unread.load("@/components/rnd/lab/take-browser/take-chain-job");
    unread.render(LabTakeChainJob, { chainId: chain.chainId, ready: true, fallback: "frames" });
    await unread.flushEffects();
    await settle();
    assert.equal(text(unread.render(LabTakeChainJob, { chainId: chain.chainId, ready: true, fallback: "frames" })).trim(), "frames", "a job that cannot be read leaves the take as it is");
  } finally {
    unread.dispose();
  }
});
