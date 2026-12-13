/**
 * THE TAKE ON THE WORKBENCH'S STAGE IS SEEN WHOLE (owner, 2026-12-10, screenshots at 1885x945: the effect's wipe was
 * 435x246 px, 1:1 drew both videos in a strip at the top of a black frame, and the page scrolled under sticky columns).
 *
 * What is held (2026-12-11, owner: "add the bottom text into a info dialog box with a I or ? for people to click for
 * the details"): from xl the stage never scrolls. It is a flex column its take fills; a job's card is its title with
 * ⓘ Details, a stall or a failure, the wipe and Stop or Resume; a Run's take is the take, Use this frame and What next
 * in one row. Every fact they say about themselves (windows, package, words, files, hashes, lineage, the reproduction
 * check, the admission, what the buttons do) moved into Details, none dropped; off the stage a card shows it inline.
 * Real sizes are judged in a browser with the takes playing (the owner's window and three others); these hold the
 * structure that made them wrong.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const OFFERS = labModeOffers("dgx-spark");
const SHA = "b".repeat(64);
const RUN_ID = "11111111-2222-4333-8444-555555555555";
const FIT = "max(14rem, calc(100cqh - 8rem))";
const ticks = async () => { for (let tick = 0; tick < 10; tick += 1) await new Promise((resolve) => setImmediate(resolve)); };

let restore = [];
afterEach(() => { for (const undo of restore.splice(0).reverse()) undo(); });
function intercept(handler) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => handler(String(url), init);
  restore.push(() => { globalThis.fetch = original; });
}

/** Every node of the tree in document order, so "comes before" can be asked of two of them. */
function order(tree) {
  const nodes = [];
  const walk = (node) => {
    if (node === null || node === undefined || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    nodes.push(node);
    walk(node.props?.children);
  };
  walk(tree);
  return nodes;
}
const at = (tree, predicate, label) => {
  const index = order(tree).findIndex(predicate);
  assert.ok(index >= 0, `no ${label}`);
  return index;
};

const file = (filename) => ({ ref: { filename, subfolder: "video/lab", type: "output" }, sha256: SHA, byteLength: 1024 });
const chain = {
  chainId: "33333333-4444-4555-8666-777777777777", tool: "v2v", engine: "deblur", status: "completed", step: "done", stopRequested: false,
  label: "Deblur · 1088px", sourceLabel: "upload 15cd0933", sourceKind: "upload",
  source: { ref: { filename: "source.mp4", subfolder: "lab/inputs", type: "output" }, sha256: SHA, mediaKind: "video", width: 960, height: 544, frames: 121 },
  spec: { version: 1, label: "Deblur · 1088px", target: null, model: null, finalize: "output", geometry: null, firstWindowOnly: true, output: { subfolder: "video/lab", stem: "source.deblur", container: "mp4" }, planSha256: SHA },
  windows: [{ index: 0, startFrame: 0, frames: 121, status: "completed", runId: RUN_ID }], windowsDone: 1,
  result: { output: file("source.deblur.mp4"), playable: { ...file("source.deblur.mp4"), mediaKind: "video" } },
  error: null, stalled: false, createdAt: "2026-12-10T12:00:00Z", updatedAt: "2026-12-10T12:30:00Z",
};

/** The dialog (the one Modal, an opaque leaf here that carries its children) and what is outside it. */
const isDialog = (node) => node?.type === "opaque-component" && String(node.props?.component).endsWith(":Modal");
function outside(tree, predicate) {
  const found = [];
  const walk = (node) => {
    if (node === null || node === undefined || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (isDialog(node)) return;
    if (predicate(node)) found.push(node);
    walk(node.props?.children);
  };
  walk(tree);
  return found;
}
const dialogs = (tree) => renderedNodes(tree, isDialog);
const textOf = (node) => renderedText(node).replace(/\s+/g, " ").trim();
/** The innermost element that says it (its ancestors say it too). */
const says = (pattern) => (node) => {
  if (!pattern.test(textOf(node))) return false;
  const children = [node.props?.children].flat(Infinity).filter((child) => child && typeof child === "object");
  return !children.some((child) => pattern.test(textOf(child)));
};

const STAGE_FILL = ["xl:flex", "xl:flex-col", "xl:[&>*]:flex-1", "xl:[&>*]:min-h-0"];
/** The viewer on a stage fills it from xl: the picture box takes what the tools, the transport and the actions leave. */
const FILLS = ["xl:flex-1", "xl:aspect-auto", "xl:max-h-none"];

test("THE STAGE NEVER SCROLLS: it is a flex column its take fills, with no cap on every video in it", async () => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/lab-workbench"] });
  try {
    const { LabWorkbench } = await runtime.load("@/components/rnd/lab/lab-workbench");
    const tree = runtime.render(LabWorkbench, { id: "v2v", draft: null, stage: null, rail: null });
    const [stage] = renderedNodes(tree, (node) => node.props?.["data-lab-column"] === "stage");
    assert.ok(stage, "a stage column");
    const classes = String(stage.props.className).split(/\s+/);
    for (const name of STAGE_FILL) assert.ok(classes.includes(name), `the stage is a flex column its child fills (${name})`);
    assert.ok(!classes.some((name) => name.includes("[&_video]")), "no blanket rule on every video: it squeezed the 1:1 frame's layers");
    assert.ok(!classes.some((name) => name.includes("data-lab-stage-media")), "no fixed height subtracted for chrome: the picture takes the room that is left");
    assert.doesNotMatch(String(renderedNodes(tree, (node) => node.props?.["data-lab-workbench"] === "v2v")[0].props.className), /sticky/, "no held columns");
  } finally {
    runtime.dispose();
  }
});

test("a job's card on the stage is its title with ⓘ Details, the wipe filling the stage, and nothing else; its windows, package, words and files are in the dialog; off the stage all of it is inline", async () => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/chain-card", "@/components/rnd/lab/lab-transport"] });
  const model = { expectedRevision: "ltx25-ic-lora-pixel-upscaler-x2@sha256:" + "c".repeat(64), seed: 424242, promptFrom: "your words, as typed", prompt: "A woman in a long green coat", outputSize: { width: 1920, height: 1088 }, largestWindowPositions: 32640, ceiling: { positions: 32640, status: "unmeasured" } };
  const rich = { ...chain, spec: { ...chain.spec, model }, result: { ...chain.result, sourceCheck: { unchanged: true } } };
  try {
    const { LabChainCard } = await runtime.load("@/components/rnd/lab/chain-card");
    /* On the stage. */
    const draw = () => runtime.render(LabChainCard, { chain: rich, fitHeight: FIT });
    let tree = draw();
    const [card] = renderedNodes(tree, (node) => node.props?.["data-chain-card"] === "stage");
    assert.ok(card && /xl:flex-1/.test(card.props.className) && /xl:min-h-0/.test(card.props.className), "the card fills the stage");
    const viewport = () => renderedNodes(draw(), (node) => node.props?.["data-lab-viewer-viewport"] !== undefined)[0];
    const box = viewport();
    for (const name of FILLS) assert.ok(String(box.props.className).split(/\s+/).includes(name), `the picture box fills what is left (${name})`);
    assert.deepEqual(box.props.style, { "--lab-aspect": "1920 / 1088", "--lab-fit-h": FIT }, "below xl it keeps the result's shape and the stage's cap");
    for (const press of ["1:1", "2:1", "Fill", "Fit"]) {
      await clickRendered(renderedButton(draw(), press));
      assert.deepEqual(viewport().props.style, box.props.style, `${press} zooms the picture inside the box, never the box`);
    }
    const said = [
      ["the windows", (node) => node.props?.["data-chain-windows"] !== undefined],
      ["the package and its words", (node) => node.props?.["data-chain-package"] !== undefined],
      ["the files", (node) => node.props?.["data-chain-files"] !== undefined],
    ];
    tree = draw();
    for (const [label, predicate] of said) assert.equal(outside(tree, predicate).length, 0, `${label}: not on the stage`);
    const details = renderedButton(tree, "Details") ?? renderedNodes(tree, (node) => node.type === "button" && node.props?.["aria-label"] === "Details")[0];
    assert.ok(details, "an ⓘ Details button in the card's title");
    assert.equal(details.props["aria-haspopup"], "dialog");
    let [dialog] = dialogs(tree);
    assert.equal(dialog.props.open, false, "closed until asked");
    for (const [label, predicate] of said) assert.equal(renderedNodes(dialog, predicate).length, 1, `${label}: in Details`);
    const words = textOf(dialog);
    assert.match(words, /w\s*1\s+0\s*\+\s*121/, "Details lists window 1 and its frames");
    for (const fact of ["1 of 1 window", "package ltx25-ic-lora-pixel-upscaler-x2@sha256:", "seed 424242", "words bound: your words, as typed", "A woman in a long green coat", "result source.deblur.mp4", "source re-hashed after the job: unchanged", `job ${chain.chainId}`]) {
      assert.ok(words.includes(fact), `Details says "${fact}"`);
    }
    await clickRendered(renderedNodes(draw(), (node) => node.type === "button" && node.props?.["aria-label"] === "Details")[0]);
    [dialog] = dialogs(draw());
    assert.equal(dialog.props.open, true, "the button opens it");
    dialog.props.onClose();
    assert.equal(dialogs(draw())[0].props.open, false, "Escape, the backdrop or Close shut it (the Modal returns the focus to the button)");

    /* Off the stage (the shelf, the take browser): all of it inline, the windows before the wipe, as before. */
    const shelf = runtime.render(LabChainCard, { chain: rich });
    assert.equal(dialogs(shelf).length, 0, "no dialog off the stage");
    for (const [label, predicate] of said) assert.equal(outside(shelf, predicate).length, 1, `${label}: inline off the stage`);
    const wipe = at(shelf, (node) => node.props?.["aria-label"] === "Wipe between the source and the result", "wipe");
    assert.ok(at(shelf, (node) => node.type === "ol", "window list") < wipe, "on a shelf the windows come first");
    const shelfBox = renderedNodes(shelf, (node) => node.props?.["data-lab-viewer-viewport"] !== undefined)[0];
    assert.deepEqual(shelfBox.props.style, { "--lab-aspect": "1920 / 1088", "--lab-fit-h": "70vh" });
    assert.ok(!String(shelfBox.props.className).includes("xl:flex-1"), "off the stage the box keeps the result's shape at every width");
  } finally {
    runtime.dispose();
  }
});

test("a job's stall and a failure stay on the stage; a finished job's note joins its Details", async () => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/chain-card", "@/components/rnd/lab/lab-transport"] });
  try {
    const { LabChainCard } = await runtime.load("@/components/rnd/lab/chain-card");
    const stalled = runtime.render(LabChainCard, { chain: { ...chain, status: "running", step: "windows", stalled: true }, fitHeight: FIT });
    assert.equal(outside(stalled, (node) => node.props?.["data-chain-stalled"] !== undefined).length, 1, "a stall is said on the stage");
    assert.ok(outside(stalled, (node) => node.type === "button" && textOf(node) === "Resume").length === 1, "with Resume beside it");
    const failed = runtime.render(LabChainCard, { chain: { ...chain, status: "failed", error: "The guardian refused: 31 GB free, 34 GB needed." }, fitHeight: FIT });
    assert.equal(outside(failed, (node) => node.type === "p" && /guardian refused/.test(textOf(node))).length, 1, "a failure is said on the stage");
    const noted = runtime.render(LabChainCard, { chain: { ...chain, error: "The last window was shorter than the others." }, fitHeight: FIT });
    assert.equal(outside(noted, (node) => node.type === "p" && /shorter than the others/.test(textOf(node))).length, 0, "a finished job's note is not on the stage");
    assert.match(textOf(dialogs(noted)[0]), /shorter than the others/, "it is in Details");
  } finally {
    runtime.dispose();
  }
});

test("a Run's take on the stage is the take, Use this frame and What next in one row; the lineage, file, hashes, admission and the buttons' words are in ⓘ Details; Change one thing opens over the stage", async () => {
  const succeeded = {
    runId: RUN_ID, mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", sourceSha256: "d".repeat(64), prompt: "rain begins", seed: 7,
    parentRunId: null, relation: null, variedKnob: null, starred: false, tags: [], note: "", settledAt: "2026-09-26T12:05:00Z",
    createdAt: "2026-09-26T12:00:00Z", updatedAt: "2026-09-26T12:05:00Z", status: "succeeded", lastError: null,
    startedAt: "2026-09-26T12:00:10Z", finishedAt: "2026-09-26T12:05:10Z",
    output: { ref: { filename: "clip_00001_.mp4", subfolder: `video/lab/${RUN_ID}`, type: "output" }, sha256: "e".repeat(64), byteLength: 9_000_000, mediaKind: "video" },
    memoryPolicy: null,
  };
  const parent = { ...succeeded, runId: "99999999-2222-4333-8444-555555555555", output: null, status: "failed" };
  const reproduction = { of: parent.runId, maxChannelDifference: 0, note: "identical, pixel for pixel" };
  const intent = { mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", expectedRevision: "rev", prompt: "rain begins", negativePrompt: null, inputs: [], slotValues: {}, seed: 7 };
  intercept((url, init) => {
    if (url === `/api/lab/runs/${RUN_ID}` && (init.method ?? "GET") === "GET") return Response.json({ run: { ...succeeded, parentRunId: parent.runId, relation: "retry-of" }, intent, parent, children: [], reproduction });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-result"] });
  try {
    const { LabVideoResult } = await runtime.load("@/components/rnd/lab/video-result");
    const draw = () => runtime.render(LabVideoResult, { runId: RUN_ID, offers: OFFERS, onAdmitted() {}, onOpenRun() {}, onLoadRecipe() {} });
    draw();
    await runtime.flushEffects();
    await ticks();
    const tree = draw();
    const takeNode = renderedNodes(tree, (node) => node.type === "opaque-component" && String(node.props.component).endsWith(":LabTakeFrames"))[0];
    assert.equal(takeNode.props.stage, true, "the take is told it is on the stage (it fills it from xl)");
    const take = at(tree, (node) => node === takeNode, "take");
    const next = at(tree, (node) => node.type === "button" && renderedText(node).trim() === "Reproduce", "What next's first button");
    assert.ok(take < next, "the take, then its buttons");
    const [panel] = renderedNodes(tree, (node) => node.props?.["data-workbench-panel"] === "lab-selected-run");
    assert.ok(panel, "the Selected Run panel");
    assert.equal(outside(tree, (node) => node.type === "button" && /What do these do|Hide what these do/.test(textOf(node))).length, 0, "no words to unfold under the buttons");
    const moved = [
      ["the admission line", (node) => node.type === "p" && /^Admitted /.test(textOf(node))],
      ["the lineage", (node) => node.props?.["data-lab-lineage"] !== undefined],
      ["the file and its hash", (node) => node.props?.["data-lab-take-file"] !== undefined],
      ["the reproduction check", says(/Reproduction of\s*99999999/)],
      ["what the buttons do", (node) => node.props?.id === `lab-next-words-${RUN_ID}`],
    ];
    for (const [label, predicate] of moved) assert.equal(outside(tree, predicate).length, 0, `${label}: not on the stage`);
    const details = dialogs(tree).find((dialog) => /Run 11111111/.test(textOf(dialog)) && /Admitted /.test(textOf(dialog)));
    assert.ok(details, "a Details dialog for the take");
    for (const [label, predicate] of moved) assert.ok(renderedNodes(details, predicate).length >= 1, `${label}: in Details`);
    assert.match(textOf(details), /sha256 eeeeeeeeeeeeeeee · 8\.6 MB/, "the file's hash and size");
    assert.match(textOf(details), /Reproduce renders this exact recipe again/, "the buttons' words");
    assert.match(textOf(details), /identical, pixel for pixel/, "the reproduction's verdict");
    assert.match(textOf(details), /Run 11111111-2222-4333-8444-555555555555 · ltx25-lab-i2v-two-stage · seed 7/);

    /* Change one thing opens over the stage, never under the take. */
    const changeDialog = () => dialogs(draw()).find((dialog) => /Change one thing · Run 11111111/.test(textOf(dialog)));
    assert.equal(changeDialog().props.open, false);
    await clickRendered(renderedButton(draw(), "Change one thing"));
    assert.equal(changeDialog().props.open, true, "the press opens it");
    assert.equal(outside(draw(), (node) => node.type === "opaque-component" && String(node.props.component).endsWith(":LabChangeOneThing")).length, 0, "its form is in the dialog, not on the stage");
  } finally {
    runtime.dispose();
  }
});
