/**
 * EVERY PLACE THAT CHOOSES A TAKE REACHES EVERY TAKE (2026-09-28).
 *
 * Compare's four Selects held the newest 120 takes, Ladders' checkboxes 120,
 * the picture well 24 and the tools' source list 80 (chain windows included),
 * so an older take could not be chosen anywhere but by hand-off. Each now opens
 * the one take picker (the Runs browser in a dialog). What is held:
 *
 *   1. Compare's slot B chooses take #450 of 500 through the real picker, and
 *      no request asks for `limit=120&takes=1`.
 *                                  Break: reinstate the 120-row list.
 *   2. Every request Ladders' picker makes carries its lock (finished takes on
 *      the base's package), so nothing typed can loosen it.
 *                                  Break: drop the lock from the picker.
 *   3. The picture well's "Browse all stills…" is locked to finished stills and
 *      a pick is the same POST /api/lab/inputs { fromRunId }.
 *   4. The source picker with accept="video" locks to finished clips and hands
 *      back the old LabSourceChoice shape.
 *   5. A strip's "All N … takes →" asks for the total and calls onBrowse with
 *      its tool's search.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const { makeRows, server, environment, restoreStubs, runId } = await import("./lab-take-fixtures.mjs");
afterEach(() => restoreStubs());

const PICKER = [
  "@/components/rnd/lab/take-browser/take-picker",
  "@/components/rnd/lab/take-browser/take-browser",
  "@/components/rnd/lab/take-browser/take-grid",
  "@/components/rnd/lab/take-browser/take-tile",
  "@/components/rnd/lab/take-browser/take-search",
  "@/components/rnd/lab/take-browser/take-slot",
];
const text = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const tick = async (n = 8) => { for (let at = 0; at < n; at += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** Give the picker's scroller and grid a size (the harness has no layout), then let effects run. */
function sizer() {
  const scroller = { scrollTop: 0, clientHeight: 560, clientWidth: 1100, addEventListener() {}, removeEventListener() {} };
  const grid = { clientWidth: 1100, getBoundingClientRect: () => ({ top: 200 }) };
  return (tree) => {
    for (const node of renderedNodes(tree, (candidate) => candidate.props?.ref && typeof candidate.props.ref === "object")) {
      if (node.props["data-take-browser"] === "picker") node.props.ref.current = { contains: () => true, querySelector: () => null };
      else if (/overflow-y-auto/.test(node.props.className ?? "") && /scrollbar-gutter/.test(node.props.className ?? "")) node.props.ref.current = scroller;
      else if (node.props.onPointerMove && /relative min-w-0/.test(node.props.className ?? "")) node.props.ref.current = grid;
    }
  };
}

test("1. Compare's slot B chooses take #450 of 500 through the picker, and nothing reads the old newest-120 list", async () => {
  const rows = makeRows(500, { perDay: 25, running: false });
  const api = server(rows);
  const baseHandle = api.handle;
  const recipe = (id) => ({ runId: id, available: true, status: "succeeded", packageId: "ltx25-lab-i2v-two-stage", revisionId: "r", prompt: "p", bindings: [{ slot: "seed", value: 1 }], graphSource: "executed", seeds: [], weights: [], sampling: [], conditioning: [], output: [], other: [], inputs: [], outputs: [], memoryPolicy: null, lastError: null });
  const handle = (url, init = {}) => {
    const detail = /^\/api\/lab\/runs\/([0-9a-f-]{36})$/.exec(url);
    if (detail) {
      api.requests.push({ url, method: "GET", body: null });
      const row = rows.find((entry) => entry.runId === detail[1]);
      return Response.json({ run: { ...row, prompt: row.promptPreview, output: row.output ? { ...row.output, byteLength: 1 } : null }, intent: { inputs: ["c".repeat(64)] } });
    }
    if (url.startsWith("/api/lab/recipe/")) return Response.json({ recipe: recipe(url.split("/").at(-1)) });
    if (url.startsWith("/api/lab/verdicts")) return Response.json({ verdicts: [] });
    return baseHandle(url, init);
  };
  const env = environment(handle);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/compare-tab", ...PICKER] });
  try {
    const { LabCompareTab } = await runtime.load("@/components/rnd/lab/compare-tab");
    const a = rows[0].runId;
    const size = sizer();
    const draw = () => { const tree = runtime.render(LabCompareTab, { initialRuns: [a], onOpenRun() {} }); size(tree); return tree; };
    const settle = async (rounds = 4) => { for (let round = 0; round < rounds; round += 1) { draw(); await runtime.flushEffects(); await tick(); } return draw(); };
    let tree = await settle();
    const slotB = renderedNodes(tree, (node) => node.type === "button" && node.props["aria-label"] === "Run B: choose a take…")[0];
    await clickRendered(slotB);
    tree = await settle(6);
    const [picker] = renderedNodes(tree, (node) => node.props?.["data-take-picker"] === "compare");
    assert.ok(picker, "slot B opened the take picker");
    assert.match(text(picker), /^Choose take B \(and up to 2 more after it\)/);
    assert.match(text(picker), /500 takes/, "the whole library, not the newest 120");
    /* Take #450 by its id, as the artist would find an old one. */
    const target = rows[449];
    const [input] = renderedNodes(picker, (node) => node.type === "input" && node.props.role === "combobox");
    input.props.onChange({ target: { value: `id:${target.runId.slice(0, 8)}`, selectionStart: 11 } });
    renderedNodes(draw(), (node) => node.type === "input" && node.props.role === "combobox")[0].props.onKeyDown({ key: "Enter", preventDefault() {}, currentTarget: {} });
    tree = await settle(6);
    const tiles = renderedNodes(tree, (node) => node.props?.["data-take-tile"] !== undefined && node.props.role === "gridcell");
    assert.deepEqual(tiles.map((node) => node.props["data-take-tile"]), [target.runId], "the search found exactly that take");
    await clickRendered(tiles[0]);
    tree = await settle(2);
    await clickRendered(renderedNodes(tree, (node) => node.type === "button" && /^Choose 1 of 3/.test(text(node)))[0]);
    tree = await settle(4);
    const slotted = renderedNodes(tree, (node) => node.type === "button" && /^Run B:/.test(node.props["aria-label"] ?? ""))[0];
    assert.equal(slotted.props["aria-label"], `Run B: ${target.runId.slice(0, 8)}; choose another`, "take #450 is in slot B");
    assert.ok(api.requests.some((request) => request.url === `/api/lab/runs/${target.runId}`), "and Compare reads it on its own");
    assert.deepEqual(api.requests.filter((request) => /limit=120&takes=1/.test(request.url)).map((request) => request.url), [], "no newest-120 list is read");
    assert.ok(env.history.length === 0, "a picker never writes the address bar");
  } finally {
    runtime.dispose();
  }
});

test("2. every request Ladders' picker makes carries its lock", async () => {
  const rows = makeRows(120, { running: false });
  const api = server(rows);
  const handle = (url, init) => (url.startsWith("/api/lab/ladders") ? Response.json({ ladders: [], templates: [] }) : api.handle(url, init));
  environment(handle);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/ladders-tab", ...PICKER] });
  try {
    const { LabLaddersTab } = await runtime.load("@/components/rnd/lab/ladders-tab");
    const size = sizer();
    const draw = () => { const tree = runtime.render(LabLaddersTab, { offers: [], onOpenRun() {}, onCompare() {} }); size(tree); return tree; };
    const settle = async (rounds = 4) => { for (let round = 0; round < rounds; round += 1) { draw(); await runtime.flushEffects(); await tick(); } return draw(); };
    let tree = await settle();
    await clickRendered(renderedNodes(tree, (node) => node.type === "button" && text(node) === "Choose a take…")[0]);
    tree = await settle(6);
    const [input] = renderedNodes(tree, (node) => node.type === "input" && node.props.role === "combobox");
    input.props.onChange({ target: { value: "-is:succeeded", selectionStart: 13 } });
    renderedNodes(draw(), (node) => node.type === "input" && node.props.role === "combobox")[0].props.onKeyDown({ key: "Enter", preventDefault() {}, currentTarget: {} });
    tree = await settle(6);
    const reads = api.requests.filter((request) => request.url.startsWith("/api/lab/runs") && !request.url.includes("ids="));
    assert.ok(reads.length >= 2, `the picker read facets and pages (${reads.length})`);
    /* The picker's own lock, and -is:trashed after it (2026-09-28): no picker offers a take in the Trash. */
    for (const request of reads) assert.equal(new URL(request.url, "http://x").searchParams.get("lock"), "is:succeeded is:take -is:trashed", `${request.url} carries the lock`);
    assert.ok(reads.some((request) => new URL(request.url, "http://x").searchParams.get("q") === "-is:succeeded"), "the typed search goes as q, beside the lock, never into it");
    assert.match(text(tree), /is:succeeded/, "the lock is drawn as chips");
  } finally {
    runtime.dispose();
  }
});

test("3–4. the picture well's Browse all stills and the tools' A Lab take… are locked, and hand back what they always did", async () => {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    if (String(url) === "/api/lab/inputs") return Response.json({ input: { sha256: "d".repeat(64), ref: { filename: "x.png", subfolder: "lab/inputs", type: "output" }, width: 1, height: 1 } });
    if (String(url).startsWith("/api/lab/runs?")) return Response.json({ runs: [{ runId: runId(7), mode: "image", prompt: "a still", status: "succeeded", output: { ref: { filename: "s.png", subfolder: "lab", type: "output" }, sha256: "a".repeat(64), byteLength: 1, mediaKind: "image" } }], total: 57 });
    if (String(url) === "/api/lab/sources") return Response.json({ projects: [], labRuns: [] });
    throw new Error(`unexpected ${url}`);
  };
  try {
    const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/picture-well", "@/components/rnd/lab/source-picker"] });
    const { LabPictureWell } = await runtime.load("@/components/rnd/lab/picture-well");
    const chosen = [];
    const well = () => runtime.render(LabPictureWell, { label: "Start picture", hint: "", value: null, onChange: (input) => chosen.push(input) });
    well();
    await clickRendered(renderedNodes(well(), (node) => node.type === "button" && text(node) === "a Lab still")[0]);
    let tree = well();
    assert.match(text(tree), /newest 1 of 57/, "the inline list says how many there are");
    const [thumb] = renderedNodes(tree, (node) => node.type === "img" && node.props.alt === `Lab still ${runId(7).slice(0, 8)}`);
    assert.equal(thumb.props.src, `/api/lab/runs/${runId(7)}/poster?w=320`, "a still is drawn from disk (the poster route), never through ComfyUI");
    const [stills] = renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === "@/components/rnd/lab/take-browser/take-picker:LabTakePicker");
    assert.equal(stills.props.lock, "mode:image is:succeeded is:image");
    const inline = requests.find((request) => request.url.startsWith("/api/lab/runs?"));
    assert.equal(new URL(inline.url, "http://x").searchParams.get("lock"), stills.props.lock, "the inline list counts under the picker's own lock, so the two numbers agree (no output-less Run in one and not the other)");
    assert.equal(new URL(inline.url, "http://x").searchParams.get("limit"), "24");
    assert.equal(stills.props.max, 1);
    stills.props.onPick([{ runId: runId(42), mode: "image" }]);
    await tick();
    assert.deepEqual(requests.filter((request) => request.method === "POST"), [{ url: "/api/lab/inputs", method: "POST", body: { fromRunId: runId(42) } }], "the same copy-in by digest as the inline list");
    assert.equal(chosen[0].sha256, "d".repeat(64));

    const { LabSourcePicker } = await runtime.load("@/components/rnd/lab/source-picker");
    const sources = [];
    const source = () => runtime.render(LabSourcePicker, { accept: "video", value: null, onChange: (choice) => sources.push(choice), idPrefix: "up" });
    source();
    await runtime.flushEffects();
    tree = source();
    assert.equal(renderedNodes(tree, (node) => node.type === "optgroup" && node.props.label === "Lab results").length, 0, "the newest-80 optgroup is gone");
    const [clips] = renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === "@/components/rnd/lab/take-browser/take-picker:LabTakePicker");
    assert.equal(clips.props.lock, "is:succeeded is:video -mode:research", "a tool that takes a clip offers only finished clips, never a research take (the server refuses one as a source)");
    const row = makeRows(1, { running: false })[0];
    const clipRow = { ...row, mode: "i2v", output: { ref: { filename: "c.mp4", subfolder: "video/lab", type: "output" }, sha256: "e".repeat(64), mediaKind: "video" } };
    clips.props.onPick([clipRow]);
    assert.deepEqual(sources, [{ descriptor: { kind: "lab-run", runId: clipRow.runId }, label: `Lab i2v · ${clipRow.runId.slice(0, 8)} · ${clipRow.promptPreview.slice(0, 48)}`, mediaKind: "video", preview: clipRow.output.ref }], "the choice the optgroup used to make");
    runtime.dispose();
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("5. a strip's All N … takes → reads the total and opens Runs searching for its tool", async (t) => {
  const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  t.after(() => { if (previousProfile === undefined) delete process.env.COCKPIT_HARDWARE_PROFILE; else process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });
  const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
  const offers = labModeOffers("dgx-spark");
  const requests = [];
  const originalFetch = globalThis.fetch;
  const rows = makeRows(3, { running: false }).map((row) => ({ ...row, mode: "i2v", prompt: row.promptPreview, output: { ...row.output, byteLength: 1 }, memoryPolicy: null, note: "", sourceSha256: "f".repeat(64), updatedAt: row.createdAt }));
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (String(url).startsWith("/api/lab/runs?")) return Response.json({ runs: rows, total: 49 });
    throw new Error(`unexpected ${url}`);
  };
  try {
    const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-tab"] });
    const { LabVideoTab } = await runtime.load("@/components/rnd/lab/video-tab");
    const browsed = [];
    const props = { mode: "i2v", offer: offers.find((offer) => offer.mode === "i2v"), offers, onOpenRun() {}, onCompare() {}, onBrowse: (q) => browsed.push(q) };
    runtime.render(LabVideoTab, props);
    await runtime.flushEffects();
    await tick();
    const tree = runtime.render(LabVideoTab, props);
    assert.ok(requests.includes("/api/lab/runs?mode=i2v&limit=12&count=1"), "the strip asks for the total");
    const link = renderedNodes(tree, (node) => node.type === "button" && /takes →$/.test(text(node)))[0];
    assert.equal(text(link), "All 49 Image → Video takes →");
    await clickRendered(link);
    assert.deepEqual(browsed, ["mode:i2v"]);
    runtime.dispose();
  } finally {
    globalThis.fetch = originalFetch;
  }
});
