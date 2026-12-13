/**
 * THE VISUALIZE TAB (Visualize plan, step 1), mounted with HTTP intercepted.
 *
 * Held here, through the real components and their real callbacks:
 *   1. Visualize is a tab like any other: in the strip between Runs and
 *      Compare, linkable by `?tab=` (with `&run=` and `&t=`), remembered, and
 *      reached from Runs with the take already open;
 *   2. a finished clip's run card offers it, a still's does not;
 *   3. the tab only ever READS: every request it sends while it opens a take
 *      is a GET, and no module under components/rnd/lab/viz or lib/lab/viz
 *      names another method; and the one clock answers the keyboard (Space
 *      plays and pauses);
 *   4. a field nothing recorded is shown as "not recorded" on the spec card,
 *      never as a blank or a guess;
 *   5. a focused control keeps its keys: Space on a focused button leaves the
 *      clock alone, and the arrows on the view radios move the view, not the
 *      clock (review, 2026-09-27);
 *   6. the flight record card says when a record is not whole: no
 *      execution_start, a node missing, and that the ends check cannot see a
 *      lost node.
 * Save frame and Save loop need a browser (canvas, MediaRecorder); they were
 * driven in headless Chromium, which downloaded a stamped PNG and a WebM and
 * saw no request but GETs.
 *
 * Break-tested 2026-09-27, each mutation made and reverted by hand:
 *   - `fetchLabFlight` sending `method: "POST"` fails test 3 at the mounted
 *     requests; an unused `fetch(url, { method: "DELETE" })` added to
 *     lib/lab/viz/stamp.ts, which the mounted tab never calls, fails it at
 *     the source scan;
 *   - the spec rows printing an empty string for a missing field instead of
 *     "not recorded" fails test 4;
 *   - the Runs hand-off calling `choose("visualize")` without the Run fails
 *     test 1 (the tab opens on the chooser and the link has no `run=`).
 * Break-tested 2026-09-27 (review fixes), each made and reverted:
 *   - the tab's handler reading only INPUT, TEXTAREA and SELECT as their own
 *     (the defect) fails test 5 at Space on the focused button;
 *   - the radio group without its own arrow handler fails test 5 (the view
 *     stays Develop and the clock steps);
 *   - the card leaving out `gaps` fails test 6.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const { LAB_TAB_IDS, labTabFromQuery } = await import("@/lib/lab/lab-tabs");
const { benchModelFromReceipt } = await import("@/lib/lab/viz/bench-model");
const { projectLabFlightSpans } = await import("@/lib/lab/viz/flight-spans");
const { benchSpecRows, benchLine } = await import("@/lib/lab/viz/bench-line");

const RUN = "a1b2c3d4-0000-4000-8000-00000000000a";
const COUNTS = Object.freeze({ executionTemplates: 52, sovereignTemplates: 50, ltxNodeClassesUsed: 18 });
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; delete globalThis.localStorage; });

function receiptOf(graph) {
  return {
    status: "available", runId: RUN, run: null, evidenceEpoch: null, history: [], artifacts: { inputs: [], outputs: [] }, unavailableReason: null, message: null,
    links: { "executed-graph": { state: "present", latestEvent: { payload: { graph, graphSha256: "f".repeat(64) } } } },
  };
}

function bench(overrides = {}) {
  const graph = JSON.parse(readFileSync("templates/ltx25-lab-i2v-two-stage.json", "utf8"));
  return {
    runId: RUN, mode: "i2v", packageId: "ltx25-i2v-two-stage", revisionId: "ltx25-i2v-two-stage@sha256:1", status: "succeeded", runSeed: 424242,
    createdAt: "2026-09-27T00:00:00Z", startedAt: null, finishedAt: null,
    model: benchModelFromReceipt(receiptOf(graph)),
    manifest: { sha256: "c".repeat(64), artifacts: [], totalBytes: 39_709_871_236 },
    output: { sha256: "e".repeat(64), byteLength: 1, mediaKind: "video", probe: { width: 960, height: 512, frames: 121, fps: 24, videoCodec: "h264", pixelFormat: "yuv420p", audioCodec: null }, probeError: null },
    telemetry: { memory: null, engine: null, source: "telemetry_render_attempts.context_json (gpu, engine)" },
    floors: null, memoryPolicy: null, receiptWindow: null,
    ...overrides,
  };
}

function flight(overrides = {}) {
  return {
    runId: RUN, runStatus: "succeeded", record: "none", source: "none", label: "no timeline recorded", provenance: "nothing recorded",
    expiresAt: null, clock: "cockpit", t0: null, events: 0, capped: false, projection: projectLabFlightSpans([]), receiptWindow: null, check: null,
    coverage: { checked: false, basis: "no graph", expected: 0, accounted: 0, missing: [] }, gaps: [],
    ...overrides,
  };
}

function meta() {
  return {
    runId: RUN, outputSha256: "e".repeat(64), version: 1, width: 960, height: 512, frames: 121, probeFrames: 121, fps: 24, pixelFormat: "yuv420p",
    decode: { width: 480, height: 256, filter: "area", pixelFormat: "rgb24" },
    lattice: { gridWidth: 30, gridHeight: 16, latentFrames: 16, grouping: "0, then 8k-7..8k", bytes: 30 * 16 * 16 * 3 },
    atlas: { tileWidth: 240, tileHeight: 128, columns: 15, rows: 9, frames: 121, stride: 1, quality: 85, width: 3600, height: 1152 },
    frameMeans: Array.from({ length: 121 }, () => [10, 20, 30]), luma: Array.from({ length: 121 }, () => 18), meanAbsDelta: [null, ...Array.from({ length: 120 }, () => 1)], computedMs: 1,
  };
}

/** Every request the page sends, answered from fixtures: GETs only would be answered. */
function interceptHttp(flightBody = flight()) {
  const requests = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    requests.push({ url, method });
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    if (url.startsWith("/api/lab/runs?")) return json({ runs: [] });
    if (url.endsWith("/bench")) return json(bench());
    if (url.endsWith("/flight")) return json(flightBody);
    if (url.includes("/pixels?kind=meta")) return json(meta());
    if (url.includes("/pixels?kind=lattice")) return new Response(new Uint8Array(30 * 16 * 16 * 3), { status: 200, headers: { "x-lattice-dims": "16,16,30,3" } });
    return new Response("{}", { status: 404 });
  };
  return requests;
}

function installStorage() {
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) }, configurable: true, writable: true });
  return values;
}

const opaque = (tree, component) => renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === component);

test("Visualize is a tab between Runs and Compare, linkable, remembered, and reached from Runs with the take open", async () => {
  assert.equal(LAB_TAB_IDS.indexOf("visualize"), LAB_TAB_IDS.indexOf("runs") + 1);
  assert.equal(LAB_TAB_IDS.indexOf("compare"), LAB_TAB_IDS.indexOf("visualize") + 1);
  assert.equal(labTabFromQuery("visualize"), "visualize");
  const storage = installStorage();
  interceptHttp();
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/lab-shell"] });
  const { LabShell } = await runtime.load("@/components/rnd/lab/lab-shell");
  const draw = () => runtime.render(LabShell, { initialTab: "runs", fromQuery: true, hostLabel: "DGX Spark", modelFactCounts: COUNTS, offers: [] });
  draw();
  await runtime.flushEffects();
  const [runs] = opaque(draw(), "@/components/rnd/lab/runs-tab:LabRunsTab");
  assert.equal(typeof runs.props.onVisualize, "function", "Runs is handed the way into Visualize");
  runs.props.onVisualize(RUN);
  const tree = draw();
  /* The open tool is the grouped tool navigation's link with aria-current="page" (2026-11-11). */
  const [tools] = renderedNodes(tree, (node) => node.type === "nav" && node.props["aria-label"] === "Generation Lab tools");
  const selected = renderedNodes(tools, (node) => node.type === "a" && node.props["aria-current"] === "page");
  assert.equal(selected.length, 1);
  assert.equal(text(selected[0]).trim(), "Visualize");
  const [visualize] = opaque(tree, "@/components/rnd/lab/viz/visualize-lazy:LabVisualizeTabLazy");
  assert.equal(visualize.props.initialRunId, RUN, "the take is already open");
  assert.deepEqual(runtime.navigation.at(-1), { method: "replace", args: [`/rnd?tab=visualize&run=${RUN}`, { scroll: false }] });
  assert.equal(storage.get("zb.rnd.lab.tab"), "visualize");
  runtime.dispose();

  const linked = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/lab-shell"] });
  const shell = await linked.load("@/components/rnd/lab/lab-shell");
  const moment = { regime: "play", frame: 57 };
  const deep = linked.render(shell.LabShell, { initialTab: "visualize", fromQuery: true, hostLabel: "DGX Spark", modelFactCounts: COUNTS, offers: [], visualize: { runId: RUN, partnerId: null, moment } });
  const [fromLink] = opaque(deep, "@/components/rnd/lab/viz/visualize-lazy:LabVisualizeTabLazy");
  assert.equal(fromLink.props.initialRunId, RUN);
  assert.deepEqual(fromLink.props.initialMoment, moment, "the link's moment reaches the clock");
  linked.dispose();
});

test("a finished clip's run card offers Visualize; a still's does not", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/run-card"] });
  const { LabRunCard } = await runtime.load("@/components/rnd/lab/run-card");
  const opened = [];
  const clip = { runId: RUN, mode: "i2v", packageId: "p", sourceSha256: "", prompt: "a placeholder", seed: 1, parentRunId: null, relation: null, variedKnob: null, starred: false, tags: [], note: "", settledAt: null, createdAt: "", updatedAt: "", status: "succeeded", lastError: null, startedAt: null, finishedAt: null, output: { ref: { filename: "x.mp4", subfolder: "video/lab", type: "output" }, sha256: "e", byteLength: 1, mediaKind: "video" }, memoryPolicy: null };
  await clickRendered(renderedButton(runtime.render(LabRunCard, { run: clip, onVisualize: (runId) => opened.push(runId) }), "Visualize"));
  assert.deepEqual(opened, [RUN]);
  const still = { ...clip, output: { ...clip.output, mediaKind: "image" } };
  assert.equal(renderedNodes(runtime.render(LabRunCard, { run: still, onVisualize: () => undefined }), (node) => node.type === "button" && text(node).trim() === "Visualize").length, 0);
  runtime.dispose();
});

function sourceFiles(directory) {
  const found = [];
  for (const entry of readdirSync(directory)) {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) found.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry)) found.push(full);
  }
  return found;
}

/** HTTP methods a module names in its code (string literals and `method:` values), not in its comments. */
export function namedMethods(source, filename) {
  const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, filename.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const visit = (node) => {
    if (ts.isStringLiteralLike(node) && /^(POST|PUT|PATCH|DELETE)$/i.test(node.text)) found.push(node.text);
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === "method"
      && !(ts.isStringLiteralLike(node.initializer) && node.initializer.text.toUpperCase() === "GET")) found.push(node.initializer.getText());
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return found;
}

test("the tab only reads: every request it sends is a GET, and no Visualize module names another method", async () => {
  const requests = interceptHttp();
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/visualize-tab"] });
  const { LabVisualizeTab } = await runtime.load("@/components/rnd/lab/viz/visualize-tab");
  const props = { initialRunId: RUN, initialMoment: { regime: "make", seconds: 3 } };
  for (let round = 0; round < 4; round += 1) {
    runtime.render(LabVisualizeTab, props);
    await runtime.flushEffects();
  }
  const tree = runtime.render(LabVisualizeTab, props);
  assert.ok(opaque(tree, "@/components/rnd/lab/viz/viz-stage:VizStage").length === 1, "the stage mounts once the bench, flight and pixels have arrived");
  const urls = requests.map((request) => request.url.split("&v=")[0]);
  for (const expected of ["/api/lab/runs?limit=60&takes=1", `/api/lab/runs/${RUN}/bench`, `/api/lab/runs/${RUN}/flight`, `/api/lab/runs/${RUN}/pixels?kind=meta`, `/api/lab/runs/${RUN}/pixels?kind=lattice`]) {
    assert.ok(urls.includes(expected), `requested ${expected}`);
  }
  assert.deepEqual([...new Set(requests.map((request) => request.method))], ["GET"], `only GETs: ${JSON.stringify(requests)}`);

  /* The keyboard drives the one clock: Space plays, Space pauses. */
  const root = renderedNodes(tree, (node) => typeof node.props?.onKeyDown === "function")[0];
  const press = (key) => root.props.onKeyDown({ key, target: { tagName: "DIV" }, preventDefault() {}, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false });
  const playButton = () => renderedNodes(runtime.render(LabVisualizeTab, props), (node) => node.type === "button" && node.props["aria-pressed"] !== undefined && /^(Play|Pause)$/.test(text(node).trim()))[0];
  assert.equal(text(playButton()).trim(), "Play", "a deep-linked moment does not start by itself");
  press(" ");
  assert.equal(text(playButton()).trim(), "Pause");
  press(" ");
  assert.equal(text(playButton()).trim(), "Play");
  runtime.dispose();

  const scanned = [...sourceFiles("components/rnd/lab/viz"), ...sourceFiles("lib/lab/viz")];
  assert.ok(scanned.length >= 20, `the scope is real: ${scanned.length} files`);
  const offenders = scanned.flatMap((file) => namedMethods(readFileSync(file, "utf8"), file).map((method) => `${file}: ${method}`));
  assert.deepEqual(offenders, [], "a Visualize module names a method other than GET");
});

test("a field nothing recorded prints 'not recorded' on the spec card, in the rows and in the line", async () => {
  const empty = bench();
  const rows = benchSpecRows(empty);
  for (const label of ["ComfyUI", "PyTorch", "Device", "Memory policy", "ComfyUI window", "MemAvailable", "SwapFree lowest", "Load floor", "Host floor"]) {
    const row = rows.find((entry) => entry.label === label);
    assert.equal(row.value, "not recorded", `${label}: not recorded`);
    assert.equal(row.recorded, false);
  }
  assert.match(benchLine(empty), /ComfyUI not recorded · torch not recorded · device not recorded · policy not recorded · ComfyUI window not recorded · MemAvailable not recorded/);
  const full = bench({ telemetry: { memory: { preSubmitMemAvailableMb: 120_682, minMemAvailableMb: 45_168, minMemFreeMb: 1, minSwapFreeMb: 4_137, memorySamples: 153, peakInUseMb: 122_408, peaksAreBoxWide: true, drawdownMb: 75_514 }, engine: { comfyuiVersion: "0.34.0", pytorchVersion: "2.11.0+cu130", pythonVersion: "3.12.3", device: "cuda:0 NVIDIA GB10 : native", argv: "--gpu-only" }, source: "x" } });
  assert.match(benchSpecRows(full).find((row) => row.label === "MemAvailable").value, /117\.9 GiB at submit → 44\.1 GiB lowest \(drew 73\.7 GiB, box-wide\)/, "the plan's own quote: 120,682 - 45,168 MiB = 73.7 GiB");

  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/spec-card"] });
  const { SpecCard } = await runtime.load("@/components/rnd/lab/viz/spec-card");
  const card = text(runtime.render(SpecCard, { bench: empty }));
  assert.match(card, /ComfyUI not recorded/);
  assert.match(card, /Copy benchmark line/);
  runtime.dispose();
});

/* The tab's clock runs on timers in Node: a failed assertion must still dispose it, or the test process never exits. */
async function openTake(t, flightBody) {
  interceptHttp(flightBody);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/visualize-tab"] });
  const { LabVisualizeTab } = await runtime.load("@/components/rnd/lab/viz/visualize-tab");
  const props = { initialRunId: RUN, initialMoment: { regime: "make", seconds: 3 } };
  for (let round = 0; round < 4; round += 1) {
    runtime.render(LabVisualizeTab, props);
    await runtime.flushEffects();
  }
  t.after(() => runtime.dispose());
  return { runtime, draw: () => runtime.render(LabVisualizeTab, props) };
}

test("a focused control keeps its keys: Space presses the button, the arrows move the view, and neither touches the clock", async (t) => {
  const { draw } = await openTake(t);
  const keyOn = (tree) => renderedNodes(tree, (node) => typeof node.props?.onKeyDown === "function" && node.props["aria-label"]?.startsWith("Visualize one take"))[0];
  let prevented = 0;
  const press = (key, target) => keyOn(draw()).props.onKeyDown({ key, target, preventDefault() { prevented += 1; }, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false });
  const playLabel = () => text(renderedNodes(draw(), (node) => node.type === "button" && node.props["aria-pressed"] !== undefined && /^(Play|Pause)$/.test(text(node).trim()))[0]).trim();

  const button = { tagName: "BUTTON", getAttribute: () => null };
  press(" ", button);
  assert.equal(playLabel(), "Play", "Space on a focused button is the button's: the clock did not start");
  assert.equal(prevented, 0, "and the tab did not cancel the button's own press");
  press("ArrowRight", button);
  assert.equal(prevented, 0, "an arrow on a focused button is the button's too");
  press(" ", { tagName: "DIV", getAttribute: () => null });
  assert.equal(playLabel(), "Pause", "Space on the tab itself plays");
  press(" ", { tagName: "DIV", getAttribute: () => null });

  const radios = () => renderedNodes(draw(), (node) => node.type === "button" && node.props.role === "radio");
  const group = renderedNodes(draw(), (node) => node.props?.role === "radiogroup")[0];
  assert.deepEqual(radios().map((radio) => radio.props.tabIndex), [0, -1, -1], "one tab stop: the checked view");
  const radioTarget = { tagName: "BUTTON", getAttribute: (name) => (name === "role" ? "radio" : null) };
  let groupPrevented = false;
  prevented = 0;
  group.props.onKeyDown({ key: "ArrowRight", target: radioTarget, preventDefault() { groupPrevented = true; } });
  press("ArrowRight", radioTarget);
  assert.deepEqual(radios().map((radio) => radio.props["aria-checked"]), [false, true, false], "ArrowRight moved the view to Film");
  assert.ok(groupPrevented);
  assert.equal(prevented, 0, "and the tab's own handler left the arrow alone, so the clock did not step");
});

test("the flight record card says when a record is not whole, and what the ends check cannot see", async (t) => {
  const projection = projectLabFlightSpans([
    { tMs: 5, type: "executing", nodeId: "1000", value: null, max: null, payload: {} },
    { tMs: 900, type: "executing", nodeId: "1023", value: null, max: null, payload: {} },
    { tMs: 9_000, type: "execution_success", nodeId: null, value: null, max: null, payload: {} },
  ]);
  const incomplete = flight({
    record: "incomplete", source: "live", label: "flight record · live · incomplete", provenance: "Written by the Lab flight recorder. Not whole.",
    events: 3, projection,
    coverage: { checked: true, basis: "outputs", expected: 44, accounted: 2, missing: ["1105", "1111"] },
    gaps: ["ComfyUI's execution_start was not recorded, so the record may have lost its first messages", "42 of the 44 nodes the graph had to run never appear (1105, 1111)"],
    receiptWindow: { acceptedAt: "", terminalAt: "", ms: 9_300 },
    check: { receiptWindowMs: 9_300, spanSumMs: 8_995, deltaMs: 305, toleranceMs: 1_000, agrees: true },
  });
  const { draw } = await openTake(t, incomplete);
  const card = text(renderedNodes(draw(), (node) => node.type === "section" && node.props["aria-label"] === "Flight record")[0]);
  assert.match(card, /flight record · live · incomplete/);
  assert.match(card, /execution_start NOT recorded/);
  assert.match(card, /2 of 44 nodes; missing 1105, 1111/);
  assert.match(card, /Not whole: ComfyUI's execution_start was not recorded/);
  assert.match(card, /It sees the record's two ends, not whether every node is in it/, "the ends check no longer reads as a clean bill");
  assert.doesNotMatch(card, /they agree within a second/);
});

/*
 * A TAKE DELETED PERMANENTLY, BY LINK (review of 2026-09-28: `?tab=visualize&run=<purged>` drew a full stage
 * from its receipt with a blank film face and "no timeline recorded", and nothing said it was deleted).
 * Break-tested: the bench route without its 410 (tests/lab-delete-consumers.test.mjs 8), and the tab without
 * the "deleted" branch (red here: the stage mounts, and no notice).
 */
test("a take deleted permanently shows one notice in the bench route's words, and no stage", async () => {
  const requests = interceptHttp();
  const inner = globalThis.fetch;
  const said = `Deleted permanently on 2026-09-28: its clip, flight record and telemetry are gone. Its receipt stays at /runs/${RUN}.`;
  globalThis.fetch = async (input, init = {}) => {
    if (String(input).endsWith("/bench")) {
      requests.push({ url: String(input), method: "GET" });
      return new Response(JSON.stringify({ error: said, code: "deleted", purgedAt: "2026-09-28T16:36:52.176Z" }), { status: 410, headers: { "content-type": "application/json" } });
    }
    return inner(input, init);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/visualize-tab"] });
  const { LabVisualizeTab } = await runtime.load("@/components/rnd/lab/viz/visualize-tab");
  const props = { initialRunId: RUN };
  for (let round = 0; round < 4; round += 1) {
    runtime.render(LabVisualizeTab, props);
    await runtime.flushEffects();
  }
  const tree = runtime.render(LabVisualizeTab, props);
  const [notice] = renderedNodes(tree, (node) => node.props?.["data-viz-deleted"] !== undefined);
  assert.ok(notice, "one notice");
  assert.ok(text(notice).includes(said), text(notice));
  assert.equal(opaque(tree, "@/components/rnd/lab/viz/viz-stage:VizStage").length, 0, "no stage built from the receipt");
  assert.doesNotMatch(text(tree), /no timeline recorded/);
  assert.equal(renderedNodes(tree, (node) => node.props?.role === "radiogroup").length, 0, "no stage views to choose between");
  runtime.dispose();
});

/*
 * THE TAB'S ENTRY, FOR A FIRST VISIT (2026-11-15): with no take open in the one-take view it says what Visualize
 * shows and how a take gets there, above whatever is still loading; with a take open, or in Film or Machine mode, it
 * says nothing, so the held stage keeps every row it is fitted to.
 */
test("with no take open, Visualize's entry says what it shows and how to pick a take; with one open it adds nothing above the stage", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/visualize-lazy"] });
  try {
    const { LabVisualizeTabLazy } = await runtime.load("@/components/rnd/lab/viz/visualize-lazy");
    const intro = (tree) => renderedNodes(tree, (node) => node.props?.["data-visualize-intro"] !== undefined);
    const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
    let tree = runtime.render(LabVisualizeTabLazy, { initialRunId: null, mode: "take" });
    assert.equal(intro(tree).length, 1);
    assert.match(text(intro(tree)[0]), /shows how one finished clip was made, step by step, .* it changes nothing\. Pick a take below, or open one in Runs and press Open in Visualize\./);
    assert.match(text(tree), /Loading Visualize…/, "above whatever is still loading");
    tree = runtime.render(LabVisualizeTabLazy, { initialRunId: null });
    assert.equal(intro(tree).length, 1, "the one-take view is the default mode");
    for (const props of [{ initialRunId: "3cf31d8f-f816-4ad7-be94-a649e7d2542c", mode: "take" }, { initialRunId: null, mode: "film" }, { initialRunId: null, mode: "machine" }]) {
      assert.equal(intro(runtime.render(LabVisualizeTabLazy, props)).length, 0, JSON.stringify(props));
    }
  } finally {
    runtime.dispose();
  }
});
