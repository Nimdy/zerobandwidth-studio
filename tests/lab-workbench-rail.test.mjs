/**
 * THE LAB VIDEO WORKBENCH, mounted with HTTP intercepted (owner, 2026-12-10: "users have to scroll to select new
 * videos... we need to overhaul this").
 *
 * What is held:
 *   - the takes rail: a click opens a take, ↓/↑ and J/K step through them (Home and End to the ends), the selected tile
 *     is the one lit; a rail with a recipe remembers Takes or Recipe in this browser, read only after mount;
 *   - the clip bin: every tile makes the very choice the dropdown's option made (the same descriptor, label, kind and
 *     preview), and Retake's bin (projectSources={false}) never reads the projects;
 *   - Video → Video's panes share one clip: a clip chosen in one is the clip of the next pane opened, a pane that cannot
 *     take its kind keeps its own and says why, a pane is read only once it is opened, and switching keeps every draft.
 * No GPU, no worker, no ffmpeg; no route is answered but the ones each test names.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const retake = await import("@/lib/lab/lab-retake");

const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const id = (n) => `${String(n).repeat(8)}-2222-4333-8444-555555555555`;
const CLIP_SHA = "c".repeat(64);

let restore = [];
afterEach(() => { for (const undo of restore.splice(0).reverse()) undo(); });

function intercept(handler) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body ?? null;
    requests.push({ url: String(url), method: init.method ?? "GET", body });
    return handler(String(url), init);
  };
  restore.push(() => { globalThis.fetch = original; });
  return requests;
}

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key) => values.has(key) ? values.get(key) : null, setItem: (key, value) => { values.set(key, String(value)); }, removeItem: (key) => { values.delete(key); } },
  });
  restore.push(() => { if (original) Object.defineProperty(globalThis, "localStorage", original); else delete globalThis.localStorage; });
  return values;
}

function one(tree, predicate, label) {
  const found = renderedNodes(tree, predicate);
  assert.equal(found.length, 1, `exactly one ${label} (found ${found.length})`);
  return found[0];
}

const run = (n, overrides = {}) => ({
  runId: id(n), mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", status: "succeeded", seed: 100 + n, prompt: `take ${n}`, starred: false, tags: [], note: "",
  relation: null, variedKnob: null, lastError: null, createdAt: "2026-12-10T10:00:00Z", startedAt: "2026-12-10T10:00:00Z", finishedAt: "2026-12-10T10:01:00Z",
  output: { ref: { filename: `lab_${n}.mp4`, subfolder: "lab", type: "output" }, sha256: "a".repeat(64), byteLength: 10, mediaKind: "video" },
  ...overrides,
});

// ── the takes rail ──────────────────────────────────────────────────────────────

test("the rail: a click opens a take, the arrows and J/K step through them, Home and End go to the ends, and the selected tile is lit", async () => {
  const runtime = await componentRuntime({ clientModules: [] });
  try {
    const { LabTakesRail, LabRunRailTile } = await runtime.load("@/components/rnd/lab/lab-workbench");
    const { jsx } = await runtime.load("react/jsx-runtime");
    const runs = [run(1), run(2, { status: "running", output: null, finishedAt: null }), run(3, { starred: true })];
    let selected = runs[0].runId;
    const chosen = [];
    const select = (key) => { chosen.push(key); selected = key; };
    const draw = () => runtime.render(LabTakesRail, {
      id: "t", title: "Your latest takes", selected, onSelect: select, empty: "nothing yet",
      items: runs.map((entry) => ({ key: entry.runId, tile: jsx(LabRunRailTile, { run: entry, selected: entry.runId === selected, now: null, onSelect: select }) })),
    });
    const lit = () => renderedNodes(draw(), (node) => node.type === "button" && node.props["data-rail-run"] && node.props["aria-pressed"] === true).map((node) => node.props["data-rail-run"]);
    assert.equal(renderedNodes(draw(), (node) => node.props?.["data-rail-run"]).length, 3, "one tile per take");
    assert.deepEqual(lit(), [runs[0].runId], "the selected take is the one lit");
    assert.equal(renderedNodes(draw(), (node) => node.props?.role === "tablist").length, 0, "a rail with no recipe has no tabs");
    assert.match(text(draw()), /on the GPU/, "a take still rendering says so in place of a poster");

    await clickRendered(one(draw(), (node) => node.type === "button" && node.props["data-rail-run"] === runs[1].runId, "second tile"));
    assert.deepEqual(chosen, [runs[1].runId], "a click opens that take");
    assert.deepEqual(lit(), [runs[1].runId]);

    const press = (key) => {
      let prevented = false;
      one(draw(), (node) => node.props?.["data-lab-rail-list"] !== undefined, "rail list").props.onKeyDown({ key, preventDefault() { prevented = true; } });
      return prevented;
    };
    assert.equal(press("ArrowDown"), true);
    assert.equal(selected, runs[2].runId, "↓ steps to the next take");
    assert.equal(press("k"), true);
    assert.equal(selected, runs[1].runId, "K steps back");
    press("J");
    assert.equal(selected, runs[2].runId, "J steps on");
    const before = chosen.length;
    press("ArrowDown");
    assert.equal(chosen.length, before, "past the last take nothing is chosen again");
    press("Home");
    assert.equal(selected, runs[0].runId, "Home goes to the newest");
    press("ArrowUp");
    assert.equal(selected, runs[0].runId, "and ↑ stops there");
    press("End");
    assert.equal(selected, runs[2].runId, "End goes to the oldest shown");
    const settled = chosen.length;
    assert.equal(press("x"), false, "any other key is left to the page");
    assert.equal(chosen.length, settled);
    assert.deepEqual(lit(), [runs[2].runId]);
  } finally {
    runtime.dispose();
  }
});

test("the rail's Takes · Recipe tab is remembered in this browser, read only after mount, and Takes is the default", async () => {
  const values = storage();
  const load = async () => {
    const runtime = await componentRuntime({ mountEffects: true, clientModules: [] });
    const { LabTakesRail, LAB_RAIL_TAB_KEY, useLabRailTab } = await runtime.load("@/components/rnd/lab/lab-workbench");
    const { jsx } = await runtime.load("react/jsx-runtime");
    function Host({ withRecipe = true }) {
      const [tab, setTab] = useLabRailTab();
      return jsx(LabTakesRail, {
        id: "t", title: "Your latest takes", selected: id(1), onSelect() {}, empty: "nothing yet",
        items: [{ key: id(1), tile: jsx("button", { type: "button", children: "a take" }) }],
        ...(withRecipe ? { recipe: jsx("p", { children: "The recipe that made it" }) } : {}),
        tab, onTabChange: setTab,
      });
    }
    return { runtime, Host, LAB_RAIL_TAB_KEY };
  };
  const showing = (tree) => renderedNodes(tree, (node) => node.props?.["data-lab-rail-recipe"] !== undefined).length === 1 ? "recipe"
    : renderedNodes(tree, (node) => node.props?.["data-lab-rail-list"] !== undefined).length === 1 ? "takes" : "neither";

  let { runtime, Host, LAB_RAIL_TAB_KEY } = await load();
  try {
    assert.equal(LAB_RAIL_TAB_KEY, "zb.rnd.lab.rail");
    runtime.render(Host, {});
    await runtime.flushEffects();
    assert.equal(showing(runtime.render(Host, {})), "takes", "a new browser starts on Takes");
    await clickRendered(one(runtime.render(Host, {}), (node) => node.props?.["data-lab-rail-tab"] === "recipe", "Recipe tab"));
    assert.equal(values.get(LAB_RAIL_TAB_KEY), "recipe", "the choice is kept in this browser");
    const tree = runtime.render(Host, {});
    assert.equal(showing(tree), "recipe");
    assert.match(text(tree), /The recipe that made it/);
    assert.equal(one(tree, (node) => node.props?.["data-lab-rail-tab"] === "recipe", "Recipe tab").props["aria-selected"], true);
  } finally {
    runtime.dispose();
  }

  ({ runtime, Host } = await load());
  try {
    assert.equal(showing(runtime.render(Host, {})), "takes", "the server's paint never guesses this browser's choice");
    await runtime.flushEffects();
    assert.equal(showing(runtime.render(Host, {})), "recipe", "a reload opens on the tab last chosen");
    assert.equal(showing(runtime.render(Host, { withRecipe: false })), "takes", "a rail with no recipe always shows its takes");
    await clickRendered(one(runtime.render(Host, {}), (node) => node.props?.["data-lab-rail-tab"] === "takes", "Takes tab"));
    assert.equal(values.get("zb.rnd.lab.rail"), "takes");
  } finally {
    runtime.dispose();
  }
});

// ── the clip bin ────────────────────────────────────────────────────────────────

const SHOT_CLIP = { filename: "s1.mp4", subfolder: "video/between-us", type: "output" };
const SHOT_STILL = { filename: "s1.png", subfolder: "keyframes/between-us", type: "output" };
const EXPORT_REF = { filename: "between-us.mp4", subfolder: "exports", type: "output" };
const LAB_CLIP = { runId: id(7), mode: "i2v", mediaKind: "video", ref: { filename: "lab_7.mp4", subfolder: "lab", type: "output" }, prompt: "She turns toward the lamp and the rain keeps falling past the glass beside her.", createdAt: "2026-12-10T10:00:00Z" };
const LAB_STILL = { runId: id(8), mode: "image", mediaKind: "image", ref: { filename: "lab_8.png", subfolder: "lab", type: "output" }, prompt: "a still", createdAt: "2026-12-10T10:00:00Z" };
const LISTING = {
  projects: [{ projectId: "p1", name: "Between Us", export: { ref: EXPORT_REF, createdAt: "2026-12-10T09:00:00Z" }, shots: [{ shotId: "s1", label: "Walkway", clip: SHOT_CLIP, clipRunId: null, keyframe: SHOT_STILL }] }],
  labRuns: [LAB_CLIP, LAB_STILL],
};

test("every tile in the clip bin makes the very choice the dropdown's option made, by tab", async () => {
  const requests = intercept((url) => {
    if (url === "/api/lab/sources") return Response.json(LISTING);
    throw new Error(`unexpected ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/source-picker"] });
  try {
    const { LabSourcePicker } = await runtime.load("@/components/rnd/lab/source-picker");
    const chosen = [];
    const draw = () => runtime.render(LabSourcePicker, { accept: "video", value: null, onChange: (choice) => chosen.push(choice), idPrefix: "t" });
    draw();
    await runtime.flushEffects();
    for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    const tab = (name) => one(draw(), (node) => node.type === "button" && node.props["data-source-tab"] === name, `${name} tab`);
    const tiles = () => renderedNodes(draw(), (node) => node.type === "button" && node.props["data-source-choice"]).map((node) => node.props["data-source-choice"]);
    assert.deepEqual(renderedNodes(draw(), (node) => node.props?.["data-source-tab"]).map((node) => node.props["data-source-tab"]), ["lab", "shots", "exports", "upload"]);
    assert.equal(tab("lab").props["aria-selected"], true, "Lab clips first when it has any");
    assert.deepEqual(tiles(), [`lab-run:${LAB_CLIP.runId}`], "a clip tool lists Lab clips only, not stills");

    await clickRendered(one(draw(), (node) => node.props?.["data-source-choice"] === `lab-run:${LAB_CLIP.runId}`, "Lab clip tile"));
    await clickRendered(tab("shots"));
    assert.deepEqual(tiles(), ["shot-clip:p1:s1"], "each shot with a clip, under its project");
    assert.match(text(draw()), /Between Us/);
    await clickRendered(one(draw(), (node) => node.props?.["data-source-choice"] === "shot-clip:p1:s1", "shot tile"));
    await clickRendered(tab("exports"));
    await clickRendered(one(draw(), (node) => node.props?.["data-source-choice"] === "export:p1", "export tile"));

    assert.deepEqual(chosen, [
      { descriptor: { kind: "lab-run", runId: LAB_CLIP.runId }, label: `Lab i2v · ${LAB_CLIP.runId.slice(0, 8)} · ${LAB_CLIP.prompt.slice(0, 48)}`, mediaKind: "video", preview: LAB_CLIP.ref },
      { descriptor: { kind: "shot-clip", projectId: "p1", shotId: "s1" }, label: "Between Us · Walkway", mediaKind: "video", preview: SHOT_CLIP },
      { descriptor: { kind: "export", projectId: "p1" }, label: "Between Us · export", mediaKind: "video", preview: EXPORT_REF },
    ], "the descriptors, labels and previews the old options carried");
    assert.deepEqual(requests.map((request) => request.url), ["/api/lab/sources"], "choosing reads and writes nothing");
  } finally {
    runtime.dispose();
  }
});

test("Retake's bin (projectSources={false}) lists Lab clips and Upload only, never reads the projects, and a Lab clip is the same choice", async () => {
  const listed = run(7, { prompt: LAB_CLIP.prompt, output: { ref: LAB_CLIP.ref, sha256: "a".repeat(64), byteLength: 10, mediaKind: "video" } });
  const requests = intercept((url) => {
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs: [listed], total: 1 });
    throw new Error(`unexpected ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/source-picker"] });
  try {
    const { LabSourcePicker } = await runtime.load("@/components/rnd/lab/source-picker");
    const chosen = [];
    const draw = () => runtime.render(LabSourcePicker, { accept: "video", projectSources: false, value: null, onChange: (choice) => chosen.push(choice), idPrefix: "r" });
    draw();
    await runtime.flushEffects();
    for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    draw();
    await runtime.flushEffects();
    assert.deepEqual(renderedNodes(draw(), (node) => node.props?.["data-source-tab"]).map((node) => node.props["data-source-tab"]), ["lab", "upload"]);
    await clickRendered(one(draw(), (node) => node.props?.["data-source-choice"] === `lab-run:${listed.runId}`, "Lab clip tile"));
    assert.deepEqual(chosen, [{ descriptor: { kind: "lab-run", runId: listed.runId }, label: `Lab i2v · ${listed.runId.slice(0, 8)} · ${LAB_CLIP.prompt.slice(0, 48)}`, mediaKind: "video", preview: LAB_CLIP.ref }]);
    assert.equal(requests.some((request) => request.url.startsWith("/api/lab/sources")), false, "the projects are never listed");
    assert.deepEqual(requests.map((request) => request.url), [`/api/lab/runs?lock=${encodeURIComponent("is:succeeded is:video -mode:research")}&limit=24&count=1`], "its Lab clips are read once, under the picker's lock");
  } finally {
    runtime.dispose();
  }
});

// ── Video → Video: one clip across the panes ────────────────────────────────────

const V2V_OFFER = {
  mode: "v2v", label: "Video → Video", outputMediaKind: "video",
  engines: [
    { id: "deblur", label: "Deblur", note: "", encoderDisclosure: "", offeredHere: true, refusal: null, packages: [null, { packageId: "ltx25-ic-lora-deblur", revisionId: "r" }] },
    { id: "deblur-crf12", label: "Deblur · CRF 12 save", note: "", encoderDisclosure: "", offeredHere: true, refusal: null, packages: [null, { packageId: "ltx25-ic-lora-deblur-crf12", revisionId: "r2" }] },
  ],
};
const RETAKE_PACKAGE = "ltx25-lab-retake";
const RETAKE_OFFER = {
  mode: "retake", label: "Retake", outputMediaKind: "video",
  engines: [{
    id: "ltx-retake", label: "LTX 2.5 retake · INT8 distilled (Lab)", note: "", encoderDisclosure: "Gemma reads your words.", negativeGuidance: "inert", negativeHint: null, presetFamily: "distilled", offeredHere: true, refusal: null,
    packages: [null, {
      packageId: RETAKE_PACKAGE, revisionId: `${RETAKE_PACKAGE}@sha256:${"e".repeat(64)}`, displayName: "retake", derivedSlotIds: [], hasNegativeSlot: false,
      slots: [{ id: "sampler", rule: {}, description: "", house: "euler" }, { id: "saveCrf", rule: {}, description: "", house: 23 }, { id: "bitDepth", rule: {}, description: "", house: 8 }],
    }],
  }],
};
const RETAKE_READ = {
  clip: { sha256: CLIP_SHA, byteLength: 10, ref: { filename: `${CLIP_SHA}.mp4`, subfolder: "lab/inputs", type: "output" }, width: 1920, height: 1088, frames: 121, fps: 24, seconds: 121 / 24, hasAudio: true, videoCodec: "h264", audioCodec: "aac" },
  clipRefusal: null,
  boundaries: retake.labRetakeBoundaries({ frames: 121, fps: 24 }),
  ceiling: { positions: 99_960, status: "measured", note: "" },
  plan: null,
  refusal: null,
};
const V2V_PLAN = {
  source: { key: "shot-clip:p1:s1", label: "Between Us · Walkway", kind: "shot-clip", mediaKind: "video", sha256: "b".repeat(64), byteLength: 10, facts: { width: 1920, height: 1088, frames: 121, fps: 24, audioCodec: "aac" } },
  engine: { id: "deblur", label: "Deblur", packageId: "ltx25-ic-lora-deblur", revisionId: "r", triggerHint: "DEBLUR", convention: "x" },
  prompt: { bytes: 1, sha256: "b".repeat(64) }, slotValues: { shortSide: 544, loraStrength: 1 }, outputSize: { width: 960, height: 544 },
  windows: [{ index: 0, startFrame: 0, frames: 121 }], windowFrames: 121, largestWindowPositions: 7920,
  ceiling: { positions: 8236, status: "measured", note: "" }, silentSource: false, outputFolder: "video/between-us", refusal: null, planSha256: "d".repeat(64),
};

test("Video → Video's panes share one clip: a pane opened takes the clip chosen in another, refuses a kind it cannot take in words, and keeps every draft", async () => {
  storage();
  const requests = intercept((url, init) => {
    const method = init.method ?? "GET";
    if (url === "/api/lab/sources") return Response.json(LISTING);
    if (url === "/api/lab/v2v" && method === "GET") return Response.json({ chains: [] });
    if (url === "/api/lab/v2v/plan") return Response.json({ plan: V2V_PLAN });
    if (url.startsWith("/api/lab/runs?") && method === "GET") return Response.json({ runs: [], total: 0 });
    if (url === "/api/lab/inputs" && method === "POST") return Response.json({ input: { sha256: CLIP_SHA, byteLength: 10, extension: "mp4", mediaKind: "video", ref: RETAKE_READ.clip.ref, width: 1920, height: 1088 } });
    if (url === "/api/lab/retake/plan" && method === "POST") return Response.json(RETAKE_READ);
    throw new Error(`unexpected ${method} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-to-video-tab", "@/components/rnd/lab/retake-panel", "@/components/rnd/lab/source-picker", "@/components/rnd/lab/chain-card", "@/components/rnd/lab/chain-shelf", "@/components/rnd/lab/slot-control"] });
  try {
    const { LabVideoToVideoTab } = await runtime.load("@/components/rnd/lab/video-to-video-tab");
    const draw = () => runtime.render(LabVideoToVideoTab, { offer: V2V_OFFER, retakeOffer: RETAKE_OFFER, offers: [V2V_OFFER, RETAKE_OFFER] });
    const settle = async () => { for (let pass = 0; pass < 5; pass += 1) { draw(); await runtime.flushEffects(); for (let tick = 0; tick < 4; tick += 1) await new Promise((resolve) => setImmediate(resolve)); } };
    const pane = (name) => renderedNodes(draw(), (node) => node.props?.["data-lab-v2v-pane"] === name)[0] ?? null;
    const openPane = async (name) => { await clickRendered(one(draw(), (node) => node.props?.role === "tab" && node.props.id === `lab-v2v-pane-tab-${name}`, `${name} pane tab`)); await settle(); };
    const chosenIn = (name) => renderedNodes(pane(name), (node) => node.props?.["data-lab-source-chosen"]).map((node) => node.props["data-lab-source-chosen"]);
    const pickIn = async (name, tab, key) => {
      const [change] = renderedNodes(pane(name), (node) => node.type === "button" && renderedText(node).trim() === "Change");
      if (change) await clickRendered(change);
      await clickRendered(one(pane(name), (node) => node.type === "button" && node.props["data-source-tab"] === tab, `${name}'s ${tab} tab`));
      await clickRendered(one(pane(name), (node) => node.type === "button" && node.props["data-source-choice"] === key, `${name}'s ${key} tile`));
      await settle();
    };
    await settle();

    assert.equal(pane("retake"), null, "a pane not yet opened is not mounted");
    assert.equal(requests.some((request) => request.url.includes("mode=retake")), false, "and reads nothing");

    one(pane("effect"), (node) => node.props?.id === "lab-v2v-prompt", "effect words").props.onChange({ target: { value: "keep the street soft" } });
    await pickIn("effect", "shots", "shot-clip:p1:s1");
    assert.deepEqual(chosenIn("effect"), ["shot-clip:p1:s1"]);

    /* A shot's clip is no clip for a retake: the pane keeps its own (none) and says why; nothing is copied. */
    await openPane("retake");
    assert.ok(pane("retake"), "opening the pane mounts it");
    assert.equal(pane("effect").props.hidden, true, "the effect pane is hidden, not unmounted");
    assert.deepEqual(chosenIn("retake"), []);
    assert.match(text(one(pane("retake"), (node) => node.props?.["data-lab-share-note"] !== undefined, "share note")), /The clip chosen in another pane is a shot's clip; a retake takes an uploaded clip or a Lab take, so this draft keeps its own\./);
    assert.equal(requests.some((request) => request.url === "/api/lab/inputs"), false, "nothing is copied for a clip the pane cannot take");

    /* Back on the effect: its words and clip are as left. A Lab take chosen there is the retake's clip too. */
    await openPane("effect");
    assert.equal(pane("retake").props.hidden, true, "the retake pane stays mounted, hidden");
    assert.equal(one(pane("effect"), (node) => node.props?.id === "lab-v2v-prompt", "effect words").props.value, "keep the street soft", "switching panes keeps the draft");
    assert.deepEqual(chosenIn("effect"), ["shot-clip:p1:s1"]);
    await pickIn("effect", "lab", `lab-run:${LAB_CLIP.runId}`);
    assert.equal(requests.some((request) => request.url === "/api/lab/inputs"), false, "a pane out of sight copies nothing");

    await openPane("retake");
    assert.deepEqual(chosenIn("retake"), [`lab-run:${LAB_CLIP.runId}`], "the retake holds the clip chosen in the effect pane");
    assert.equal(renderedNodes(pane("retake"), (node) => node.props?.["data-lab-share-note"] !== undefined).length, 0, "with no note");
    assert.deepEqual(requests.filter((request) => request.url === "/api/lab/inputs").map((request) => request.body), [{ fromRunId: LAB_CLIP.runId }], "copied in by the use-as-input path, by its Run id, as a pick in the pane itself would");
    assert.ok(requests.some((request) => request.url === "/api/lab/retake/plan" && request.body.inputSha256 === CLIP_SHA), "and read by its digest");

    /* The other way: a clip uploaded in the retake is the effect's clip when it is opened again. */
    const file = one(pane("retake"), (node) => node.type === "input" && node.props.type === "file", "retake file input");
    await file.props.onChange({ target: { files: [new File([new Uint8Array([1, 2, 3])], "take.mp4", { type: "video/mp4" })] } });
    await settle();
    await openPane("effect");
    assert.deepEqual(chosenIn("effect"), [`upload:${CLIP_SHA}`], "the effect holds the clip uploaded in the retake");
    assert.equal(one(pane("effect"), (node) => node.props?.id === "lab-v2v-prompt", "effect words").props.value, "keep the street soft", "its words untouched");
    assert.equal(requests.some((request) => request.method === "POST" && (request.url === "/api/lab/v2v" || request.url === "/api/lab/runs")), false, "sharing a clip renders nothing");
  } finally {
    runtime.dispose();
  }
});

// ── the stage: the actions a take's card carried ────────────────────────────────

test("the stage carries the card's New seed and Stop: New seed sends the recipe with only the seed changed, Stop kills exactly this Run", async () => {
  const PRISM = "ltx25-lab-prism-i2v-two-stage";
  const intent = { mode: "i2v", packageId: PRISM, expectedRevision: `${PRISM}@sha256:${"e".repeat(64)}`, prompt: "  she turns ", negativePrompt: null, inputs: ["b".repeat(64)], slotValues: { durationSeconds: 5 }, seed: 101 };
  let current = run(1, { packageId: PRISM, status: "running", output: null, finishedAt: null });
  const requests = intercept((url, init) => {
    const method = init.method ?? "GET";
    if (url === `/api/lab/runs/${current.runId}` && method === "GET") return Response.json({ run: current, intent, parent: null, children: [], reproduction: null });
    if (url === "/api/queue" && method === "POST") return Response.json({ killed: true });
    if (url === "/api/lab/runs" && method === "POST") return Response.json({ runs: [{ runId: id(9) }] }, { status: 202 });
    throw new Error(`unexpected ${method} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-result"] });
  try {
    const { LabVideoResult } = await runtime.load("@/components/rnd/lab/video-result");
    const admitted = [];
    const draw = () => runtime.render(LabVideoResult, { runId: current.runId, offers: [], onAdmitted: (ids) => admitted.push(...ids) });
    draw();
    await runtime.flushEffects();
    for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    const button = (words) => renderedNodes(draw(), (node) => node.type === "button" && renderedText(node).trim() === words)[0] ?? null;
    assert.equal(button("New seed"), null, "a take still rendering offers no New seed");
    await clickRendered(button("Stop"));
    assert.deepEqual(requests.filter((request) => request.url === "/api/queue").map((request) => request.body), [{ action: "kill", jobId: current.runId }], "Stop kills exactly this Run through the queue");
    assert.equal(button("Stop requested").props.disabled, true, "and is not sent twice");

    current = run(1, { packageId: PRISM });
    const settled = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-result"] });
    try {
      const { LabVideoResult: Result } = await settled.load("@/components/rnd/lab/video-result");
      const redraw = () => settled.render(Result, { runId: current.runId, offers: [], onAdmitted: (ids) => admitted.push(...ids) });
      redraw();
      await settled.flushEffects();
      for (let tick = 0; tick < 6; tick += 1) await new Promise((resolve) => setImmediate(resolve));
      const press = (words) => renderedNodes(redraw(), (node) => node.type === "button" && renderedText(node).trim() === words)[0] ?? null;
      assert.equal(press("Stop"), null, "a finished take offers no Stop");
      await clickRendered(press("New seed"));
      const [posted] = requests.filter((request) => request.url === "/api/lab/runs" && request.method === "POST");
      assert.ok(posted, "New seed admits a Run");
      const { seeds, ...rest } = posted.body;
      assert.deepEqual(rest, { mode: "i2v", packageId: PRISM, expectedRevision: intent.expectedRevision, prompt: "  she turns ", negativePrompt: null, inputs: intent.inputs, slotValues: intent.slotValues, parentRunId: current.runId, variedKnob: "seed" }, "the recipe as it ran, the words untrimmed, only the seed varied");
      assert.equal(seeds.length, 1);
      assert.deepEqual(admitted, [id(9)], "the new take is handed to the tool to open");
    } finally {
      settled.dispose();
    }
  } finally {
    runtime.dispose();
  }
});
