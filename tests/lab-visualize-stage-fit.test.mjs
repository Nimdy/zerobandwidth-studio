/**
 * THE VISUALIZE STAGE FITS ITS COLUMN AND HOLDS STILL (2026-09-27).
 *
 * The owner on the live Lab, Visualize, one take, at ~1520 wide: "this window
 * needs ui adjustments its always trying to scroll and resizing", his arrow on
 * a scrollbar nub at the stage's top-right corner and the stage's own footer
 * reading "adaptive: glow off, half the points, 1x pixels".
 *
 * Measured against the live Spark in headless Chromium with scrollbars shown:
 *   - the stage column was STICKY_MEDIA (max height, overflow-y auto) round a
 *     picture sized from its width alone (aspect-video). At 1520x860 its
 *     content was 23 px taller than the column, so a wheel over the stage
 *     scrolled the column's own 23 px and the page did not move;
 *   - at 1520x884 the content sat within a scrollbar's width of the max
 *     height, and every relayout flipped it: no scrollbar, the picture 895 px
 *     wide, too tall, a scrollbar, 885 px, fits, no scrollbar. 436 flips of
 *     the stage's size in 25 s, the canvas reallocated at each;
 *   - the adaptive quality decided on the MEAN of sixty frame gaps, so the
 *     churn, one stall, a hidden tab or the take's own opening each cost a
 *     level that never came back.
 * Now, from the stage-fit variant up (xl and 43rem tall, app/globals.css), the
 * column is a FIXED height and the picture is the one thing in it that gives,
 * fitted to the column's width and to the height its controls leave; the
 * quality reads the median of a window of the frames' own timestamps, two slow
 * windows in a row, over gaps that are frames at all, starting over when the
 * take's data arrives (lib/lab/viz/frame-pace.ts).
 *
 * What is held here, through the real components and Tailwind's own compiler:
 *   1. the column's height is given, never its content's: a fixed height under
 *      the header, no max height, a flex column that is its picture's
 *      inline-size container; and it reaches no lower than its grid row does at
 *      the page's scroll end (--page-end, the main column's padding, the Lab
 *      shell's own dropped), or sticky pushes it up under the header there;
 *   1b. ONE flex column holds every row: the column's only child may shrink to
 *      it, the wrappers down to the picture are display: contents, and no row
 *      but the picture's fit box can shrink under its own content, so at the
 *      floor the column scrolls and nothing paints over the next row;
 *   2. the picture's height comes from the column's WIDTH at the take's
 *      shape and gives way (a size container with a floor) to what is under
 *      it, and its width is the smaller of the width and the height it is
 *      given at the take's shape: derived from both dimensions;
 *   3. every one of those classes compiles to the declaration it names, under
 *      the stage-fit media query (Tailwind compiles an unknown class to
 *      nothing, silently);
 *   4. the stage's shape is the take's, between a square and 21:9;
 *   5. the frame pace: a stall, a hidden tab, the opening's slow window and a
 *      scene change cost nothing, and a stage that really draws at 30 fps
 *      still steps down;
 *   6. a frame is timed by its own timestamp.
 * The layout itself needs a browser; it was measured before and after at
 * 1280x800, 1366x600, 1366x768, 1440x900, 1520x860, 1520x884, 1920x1080 and
 * 390x844 (and Block view, and full screen) with the real components mounted
 * against the live take.
 *
 * Review of the first cut (2026-09-27), each measured in the browser against
 * the live take and now held here:
 *   - the column ended at the radio bar (52 px up) while its grid row ends
 *     96 px up at the scroll's end (main's 4rem, the shell's 2rem), so the
 *     last 44 px of scroll pushed it under the header, the readout hidden
 *     (1440x900, 1920x1080);
 *   - the wrappers were nested flex boxes allowed to shrink (min-h-0): at the
 *     picture's floor they gave way under their own rows, which painted over
 *     the transport (1280x688, reduced motion: 33 px, the first button
 *     unclickable) while the column reported no overflow;
 *   - removing min-h-0 from one wrapper brought the owner's inner scrollbar
 *     back (1520x860: 33 px) and every test here still passed: nothing held
 *     the chain between the column and the picture.
 *
 * Break-tested 2026-09-27, each mutation made and reverted:
 *   - the column back on the STICKY_MEDIA recipe fails 1 (and 3);
 *   - the column ending at the radio bar again, main's padding a literal
 *     pb-16, and the shell keeping its pb-8 under a held stage each fail 1c;
 *   - stage-fit:min-h-0 off the column's child, stage-fit:contents off either
 *     wrapper, the wrappers back as shrinkable flex boxes, and min-h-0 on the
 *     stage's tag row each fail 1b;
 *   - the picture back on aspect-video, and the fit box's height without
 *     cqw, each fail 2 (and 3);
 *   - the stage-fit variant removed from globals.css fails 3 (every class
 *     compiles to nothing);
 *   - medianGap returning the mean fails 5 at the stall; PACE_CONFIRM 1 fails
 *     it at the opening; restartFramePace forgetting only the last frame fails
 *     it at the scene change;
 *   - frameTime ignoring document.timeline (callback time) fails 6.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { componentRuntime, renderedNodes } from "./component-runtime.mjs";

const { benchModelFromReceipt } = await import("@/lib/lab/viz/bench-model");
const { projectLabFlightSpans } = await import("@/lib/lab/viz/flight-spans");
const { stageAspect, STAGE_ASPECT_RANGE } = await import("@/lib/lab/viz/stage-plan");
const { createFramePace, noteFrame, breakFramePace, restartFramePace, frameTime, PACE_WINDOW, PACE_CONFIRM, PACE_GAP_MAX_MS } = await import("@/lib/lab/viz/frame-pace");

const RUN = "a1b2c3d4-0000-4000-8000-00000000000b";
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function bench() {
  const graph = JSON.parse(readFileSync("templates/ltx25-lab-i2v-two-stage.json", "utf8"));
  const receipt = {
    status: "available", runId: RUN, run: null, evidenceEpoch: null, history: [], artifacts: { inputs: [], outputs: [] }, unavailableReason: null, message: null,
    links: { "executed-graph": { state: "present", latestEvent: { payload: { graph, graphSha256: "f".repeat(64) } } } },
  };
  return {
    runId: RUN, mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", revisionId: "ltx25-lab-i2v-two-stage@sha256:1", status: "succeeded", runSeed: 77,
    createdAt: "2026-09-27T00:00:00Z", startedAt: null, finishedAt: null,
    model: benchModelFromReceipt(receipt),
    manifest: { sha256: "c".repeat(64), artifacts: [], totalBytes: 1 },
    output: { sha256: "e".repeat(64), byteLength: 1, mediaKind: "video", probe: { width: 1920, height: 1088, frames: 121, fps: 24, videoCodec: "h264", pixelFormat: "yuv420p", audioCodec: null }, probeError: null },
    telemetry: { memory: null, engine: null, source: "x" },
    floors: null, memoryPolicy: null, receiptWindow: null,
  };
}

function meta() {
  return {
    runId: RUN, outputSha256: "e".repeat(64), version: 1, width: 1920, height: 1088, frames: 121, probeFrames: 121, fps: 24, pixelFormat: "yuv420p",
    decode: { width: 480, height: 272, filter: "area", pixelFormat: "rgb24" },
    lattice: { gridWidth: 60, gridHeight: 34, latentFrames: 16, grouping: "0, then 8k-7..8k", bytes: 60 * 34 * 16 * 3 },
    atlas: { tileWidth: 240, tileHeight: 136, columns: 15, rows: 9, frames: 121, stride: 1, quality: 85, width: 3600, height: 1224 },
    frameMeans: Array.from({ length: 121 }, () => [10, 20, 30]), luma: Array.from({ length: 121 }, () => 18), meanAbsDelta: [null, ...Array.from({ length: 120 }, () => 1)], computedMs: 1,
  };
}

function interceptHttp() {
  globalThis.fetch = async (input) => {
    const url = String(input);
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    if (url.startsWith("/api/lab/runs?")) return json({ runs: [] });
    if (url.endsWith("/bench")) return json(bench());
    if (url.endsWith("/flight")) {
      return json({
        runId: RUN, runStatus: "succeeded", record: "none", source: "none", label: "no timeline recorded", provenance: "nothing recorded",
        expiresAt: null, clock: "cockpit", t0: null, events: 0, capped: false, projection: projectLabFlightSpans([]), receiptWindow: null, check: null,
        coverage: { checked: false, basis: "no graph", expected: 0, accounted: 0, missing: [] }, gaps: [],
      });
    }
    if (url.includes("/pixels?kind=meta")) return json(meta());
    if (url.includes("/pixels?kind=lattice")) return new Response(new Uint8Array(60 * 34 * 16 * 3), { status: 200, headers: { "x-lattice-dims": "16,34,60,3" } });
    return new Response("{}", { status: 404 });
  };
}

/** The real tab and the real stage, with the take read from fixtures. */
async function mountStage(t) {
  interceptHttp();
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/visualize-tab", "@/components/rnd/lab/viz/viz-stage"] });
  t.after(() => runtime.dispose());
  const { LabVisualizeTab } = await runtime.load("@/components/rnd/lab/viz/visualize-tab");
  const props = { initialRunId: RUN, initialMoment: { regime: "make", seconds: 3 } };
  for (let round = 0; round < 4; round += 1) {
    runtime.render(LabVisualizeTab, props);
    await runtime.flushEffects();
  }
  return runtime.render(LabVisualizeTab, props);
}

const words = (node) => String(node?.props?.className ?? "").split(/\s+/).filter(Boolean);
const one = (tree, predicate, what) => {
  const found = renderedNodes(tree, predicate);
  assert.equal(found.length, 1, `exactly one ${what}`);
  return found[0];
};

function stageNodes(tree) {
  const column = one(tree, (node) => node.props?.["data-stage-column"] !== undefined, "stage column");
  const stage = one(tree, (node) => node.props?.["data-stage"] !== undefined, "stage");
  const fit = one(tree, (node) => node.props?.["data-stage-fit"] !== undefined, "fitted picture box");
  const box = one(fit, (node) => node !== fit && typeof node.type === "string" && words(node).includes("border"), "bordered picture");
  /* The picture: the one element the orbit drag is bound to, where the canvas is mounted. */
  const picture = one(tree, (node) => typeof node.props?.onPointerDown === "function" && typeof node.props?.onPointerCancel === "function", "picture");
  return { column, stage, fit, box, picture };
}

/* The held column's height: from under the header down to the page's end (--page-end, the main column's padding), never below the radio bar's top. */
const HELD_HEIGHT = "stage-fit:h-[calc(100dvh_-_var(--sticky-top)_-_max(var(--page-end),_var(--transport-h)_+_0.75rem))]";
/** A rendered node's element children, in order (text dropped). */
const elementChildren = (node) => [node?.props?.children].flat(Infinity).filter((child) => child && typeof child === "object");
/** The elements from `root` down to `target`, both included, or null. */
function pathTo(root, target) {
  if (root === target) return [root];
  for (const child of elementChildren(root)) {
    const found = pathTo(child, target);
    if (found) return [root, ...found];
  }
  return null;
}
/** A flex container's items at stage-fit: a display: contents child is no box, its own children stand in its place. */
const flexItems = (container) => elementChildren(container).flatMap((child) => (words(child).includes("stage-fit:contents") ? flexItems(child) : [child]));
async function designSystem() {
  const root = process.cwd();
  const { __unstable__loadDesignSystem } = await import(pathToFileURL(path.join(root, "node_modules/@tailwindcss/node/dist/index.mjs")).href);
  return __unstable__loadDesignSystem(readFileSync(path.join(root, "app/globals.css"), "utf8"), { base: root });
}

test("the held column's height is given, never its content's: fixed under the header, no max height, the picture's width container", async (t) => {
  const { column } = stageNodes(await mountStage(t));
  const classes = words(column);
  assert.ok(classes.includes(HELD_HEIGHT), `a fixed height, the space between the header and the page's end: ${classes.join(" ")}`);
  assert.ok(classes.includes("stage-fit:sticky") && classes.includes("stage-fit:top-(--sticky-top)"), "held under the measured header");
  assert.ok(classes.includes("stage-fit:flex") && classes.includes("stage-fit:flex-col"), "a flex column, so the picture can give way to what is under it");
  assert.ok(classes.includes("stage-fit:[container-type:inline-size]"), "the column is the picture's width container (cqw)");
  const heightFromContent = classes.filter((word) => /(?:^|:)max-h-/.test(word));
  assert.deepEqual(heightFromContent, [], "no max height: with one, the content decides whether the column scrolls, and a scrollbar changes the width the picture's height comes from");
  assert.ok(!classes.some((word) => /^xl:(?:sticky|overflow-y-auto)$/.test(word)), "not the STICKY_MEDIA recipe, whose picture sized from its width alone flipped at every relayout");
});

test("the held column reaches no lower than its grid row does at the page's end, so sticky never pushes it under the header", async (t) => {
  /*
   * A sticky box cannot leave its grid row. At the scroll's end the row ends as far above the window's bottom as
   * what follows it: nothing in the tab, the Lab shell's bottom padding, and the main column's. The column ended
   * at the radio bar, 52 px up, where the row ended 96 px up (4rem + 2rem): the last 44 px of scroll pushed it 44 px
   * up under the header, its readout line hidden (1440x900, 1920x1080). Now it ends at --page-end, which IS the main
   * column's padding, and the shell drops its own while it holds a stage.
   */
  const tree = await mountStage(t);
  const { column } = stageNodes(tree);
  const route = pathTo(tree, column);
  assert.equal(route.length, 3, "the tab's root holds the grid, the grid holds the column");
  const [tab, grid] = route;
  assert.ok(words(grid).includes("grid"), `the stage's grid: ${words(grid).join(" ")}`);
  assert.equal(elementChildren(tab).at(-1), grid, "nothing in the tab follows the grid");
  assert.ok(!words(tab).some((word) => /(?:^|:)(?:pb|py|p|mb|my|m)-/.test(word)), `and the tab adds no space under it: ${words(tab).join(" ")}`);
  assert.ok(!words(grid).some((word) => /(?:^|:)(?:pb|py|p|mb|my|m)-/.test(word)), `nor does the grid: ${words(grid).join(" ")}`);

  const main = readFileSync("app/layout.tsx", "utf8").match(/<main className="([^"]*)"/)?.[1];
  assert.ok(main, "app/layout.tsx's <main>");
  assert.deepEqual(main.split(/\s+/).filter((word) => /^(?:pb|py|p|mb|my)-/.test(word)), ["pb-(--page-end)"], "the main column's bottom padding IS --page-end, so the column and the page cannot drift apart");
  assert.match(readFileSync("app/globals.css", "utf8"), /:root\s*\{[^}]*--page-end:\s*4rem;/, "--page-end is set on :root");

  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/lab-shell"] });
  const { LabShell } = await runtime.load("@/components/rnd/lab/lab-shell");
  const shellTree = runtime.render(LabShell, {
    initialTab: "visualize", fromQuery: true, hostLabel: "DGX Spark", modelFactCounts: { executionTemplates: 0, sovereignTemplates: 0, ltxNodeClassesUsed: 0 }, offers: [],
    visualize: { runId: RUN, partnerId: null, moment: null, projectId: null, mode: "take" },
  });
  runtime.dispose();
  const shell = one(shellTree, (node) => node.props !== undefined && "data-lab-shell" in node.props, "Lab shell");
  const shellWords = words(shell);
  assert.ok(shellWords.includes("stage-fit:has-[[data-stage-column]]:pb-0"), `the shell ends at the main column's padding while it holds the stage: ${shellWords.join(" ")}`);
  assert.equal(column.props["data-stage-column"], true, "and the stage column carries the attribute that selector names");

  const design = await designSystem();
  const [pagePad, shellPad, held] = design.candidatesToCss(["pb-(--page-end)", "stage-fit:has-[[data-stage-column]]:pb-0", HELD_HEIGHT]).map((css) => css?.replace(/\s+/g, " "));
  assert.match(pagePad, /padding-bottom: var\(--page-end\)/);
  assert.match(shellPad, /@media \(width >= 80rem\) and \(height >= 43rem\) \{ &:has\(\*:is\(\[data-stage-column\]\)\) \{ padding-bottom: 0;/, shellPad);
  assert.match(held, /height: calc\(100dvh - var\(--sticky-top\) - max\(var\(--page-end\), var\(--transport-h\) \+ 0\.75rem\)\)/, "the column ends at least --page-end above the window's bottom, and never below the radio bar's top");
});

test("one flex column holds every row: only the picture gives, and at its floor the column scrolls where a row once painted over the next", async (t) => {
  /* Reduced motion: its still strip is the tallest row under the picture, the one that took it to its floor at 1280x688. */
  const saved = Object.getOwnPropertyDescriptor(globalThis, "matchMedia");
  globalThis.matchMedia = (query) => ({ matches: /reduce/.test(query), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  t.after(() => { if (saved) Object.defineProperty(globalThis, "matchMedia", saved); else delete globalThis.matchMedia; });
  const tree = await mountStage(t);
  const { column, stage, fit } = stageNodes(tree);
  for (const word of ["stage-fit:flex", "stage-fit:flex-col", "stage-fit:overflow-y-auto"]) assert.ok(words(column).includes(word), `the column: ${word}`);

  const [inner, ...more] = elementChildren(column);
  assert.deepEqual(more, [], "the column holds ONE box: what that box cannot hold overflows into the column's scroll, over nothing");
  const innerWords = words(inner);
  assert.ok(innerWords.includes("flex") && innerWords.includes("flex-col"), `a flex column: ${innerWords.join(" ")}`);
  assert.ok(innerWords.includes("stage-fit:min-h-0"), "which may shrink to the column, or its content's height would decide the column's scroll again (the owner's scrollbar)");
  assert.ok(!innerWords.includes("stage-fit:contents"), "and is a box, the one the rows are laid out in");

  const between = pathTo(inner, fit)?.slice(1, -1);
  assert.ok(between, "the picture is in it");
  assert.ok(between.includes(stage), "through the stage's own box");
  for (const node of between) {
    assert.ok(words(node).includes("stage-fit:contents"), `every box between the column's flex and the picture is display: contents, not a flex box that can give way under its own rows: ${words(node).join(" ")}`);
  }

  const items = flexItems(inner).filter((node) => !words(node).includes("absolute"));
  assert.ok(items.includes(fit), "the picture's fit box is one of the column's rows");
  assert.ok(items.some((node) => node.props?.["aria-label"] === "Transport"), "and so is the transport");
  assert.ok(items.some((node) => /reduced-strip:ReducedStrip$/.test(node.props?.component ?? "")), "and reduced motion's still strip");
  /* A component row is read by its own root element. */
  const roots = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/bench-rail", "@/components/rnd/lab/viz/reduced-strip"] });
  t.after(() => roots.dispose());
  const rowRoot = async (node) => {
    if (node.type !== "opaque-component") return node;
    const [specifier, name] = node.props.component.split(":");
    const { component, ...props } = node.props;
    const rendered = roots.render((await roots.load(specifier))[name], props);
    assert.equal(typeof rendered?.type, "string", `${component} renders one element`);
    return rendered;
  };
  const floors = [];
  for (const item of items) {
    if (item === fit) continue;
    const root = await rowRoot(item);
    const label = item.props?.component ?? item.props?.["aria-label"] ?? words(root).slice(0, 4).join(" ");
    const classes = words(root);
    if (classes.some((word) => /(?:^|:)min-h-/.test(word))) floors.push(`${label}: ${classes.join(" ")}`);
    assert.ok(!classes.some((word) => /(?:^|:)overflow-(?:auto|hidden|scroll|[xy]-(?:auto|hidden|scroll))$/.test(word)), `${label}: a scroll container's minimum height is 0, so it would shrink under its content: ${classes.join(" ")}`);
  }
  assert.deepEqual(floors, [], "no row but the picture's may shrink under its content (min-h-0) or carries a floor of its own");
  assert.ok(words(fit).some((word) => /^stage-fit:min-h-\[\d+(?:\.\d+)?rem\]$/.test(word)), "the picture's fit box, the one row that gives, has the floor");
});

test("the picture is fitted to both dimensions at the take's shape, and nothing else in the stage grows", async (t) => {
  const { column, stage, fit, box, picture } = stageNodes(await mountStage(t));
  /* Space the picture does not take collects under the keys, never between the picture and its transport. */
  const growing = renderedNodes(column, (node) => words(node).some((word) => /^stage-fit:(?:flex-1|flex-auto|grow)$/.test(word)));
  assert.deepEqual(growing.map((node) => words(node).join(" ")), [], "nothing in the held column grows");
  const shape = stage.props.style?.["--stage-aspect"];
  assert.equal(shape, String(1920 / 1088), "the stage's shape is the take's own (1920x1088)");

  const pictureClasses = words(picture);
  assert.ok(pictureClasses.includes("aspect-(--stage-aspect)"), `the picture keeps the take's shape: ${pictureClasses.join(" ")}`);
  assert.ok(!pictureClasses.includes("aspect-video"), "not a fixed 16:9");
  assert.ok(pictureClasses.includes("w-full"), "and fills the box it is given");

  const fitClasses = words(fit);
  const height = fitClasses.find((word) => word.startsWith("stage-fit:h-["));
  assert.ok(height, `the fit box has a height at stage-fit: ${fitClasses.join(" ")}`);
  assert.match(height, /100cqw/, "its height comes from the column's WIDTH");
  assert.match(height, /var\(--stage-aspect\)/, "at the take's shape");
  assert.ok(fitClasses.includes("stage-fit:[container-type:size]"), "it is a size container, so the picture reads its width AND height");
  assert.ok(fitClasses.some((word) => /^stage-fit:min-h-\[\d+(?:\.\d+)?rem\]$/.test(word)), "with a floor");
  assert.ok(!fitClasses.some((word) => /(?:^|:)(?:shrink-0|flex-none)$/.test(word)), "and it may shrink: the one thing in the column that gives");

  const boxClasses = words(box);
  const width = boxClasses.find((word) => word.startsWith("stage-fit:w-["));
  assert.ok(width, `the picture's box has a width at stage-fit: ${boxClasses.join(" ")}`);
  assert.match(width, /^stage-fit:w-\[min\(100cqw,.*100cqh.*var\(--stage-aspect\).*\)\]$/, "the smaller of the width and the height at the take's shape: derived from both");
});

test("every fit class compiles to the declaration it names, under the stage-fit media query", async (t) => {
  const { column, stage, fit, box, picture } = stageNodes(await mountStage(t));
  const design = await designSystem();
  const between = pathTo(column, fit).slice(1, -1);
  const fitWords = [...new Set([column, ...between, fit, box].flatMap(words).filter((word) => word.startsWith("stage-fit:")))];
  assert.ok(fitWords.length >= 16, `the fit is the stage-fit classes: ${fitWords.length}`);
  assert.ok(between.includes(stage));
  const css = design.candidatesToCss([...fitWords, "aspect-(--stage-aspect)"]);
  const dead = [...fitWords, "aspect-(--stage-aspect)"].filter((_, index) => !css[index]);
  assert.deepEqual(dead, [], "a class Tailwind cannot resolve compiles to nothing, silently");
  const byWord = Object.fromEntries([...fitWords, "aspect-(--stage-aspect)"].map((word, index) => [word, css[index]]));
  for (const word of fitWords) assert.match(byWord[word], /@media \(width >= 80rem\) and \(height >= 43rem\)/, `${word} applies from xl and 43rem tall only`);
  const expect = (word, declaration) => assert.ok(byWord[word]?.replace(/\s+/g, " ").includes(declaration), `${word} -> ${declaration}: ${byWord[word]}`);
  expect(words(column).find((word) => word.startsWith("stage-fit:h-[")), "height: calc(100dvh - var(--sticky-top) - max(var(--page-end), var(--transport-h) + 0.75rem))");
  expect("stage-fit:min-h-0", "min-height: 0");
  expect("stage-fit:contents", "display: contents");
  expect("stage-fit:[container-type:inline-size]", "container-type: inline-size");
  expect(words(fit).find((word) => word.startsWith("stage-fit:h-[")), "height: calc((100cqw - 2px) / var(--stage-aspect) + 2px)");
  expect("stage-fit:[container-type:size]", "container-type: size");
  expect(words(box).find((word) => word.startsWith("stage-fit:w-[")), "width: min(100cqw, calc((100cqh - 2px) * var(--stage-aspect) + 2px))");
  assert.match(byWord["aspect-(--stage-aspect)"], /aspect-ratio: var\(--stage-aspect\)/);
  assert.ok(words(picture).includes("aspect-(--stage-aspect)"));
});

test("the stage's shape is the take's, held between a square and 21:9", () => {
  assert.equal(stageAspect({ width: 1920, height: 1088 }), 1920 / 1088);
  assert.equal(stageAspect({ width: 1088, height: 1920 }), STAGE_ASPECT_RANGE.min, "a portrait take on a square stage");
  assert.equal(stageAspect({ width: 3840, height: 1080 }), STAGE_ASPECT_RANGE.max, "a scope wider than 21:9 letterboxed");
  assert.equal(stageAspect({ width: 0, height: 0 }), 16 / 9, "no size: 16:9");
});

/** Feed the pace frames `gaps` apart; count the levels it would give up. */
function levelsLost(gaps, pace = createFramePace(), start = 1_000) {
  let now = start;
  let lost = 0;
  noteFrame(pace, now);
  for (const gap of gaps) { now += gap; if (noteFrame(pace, now)) lost += 1; }
  return lost;
}
const frames = (count, gap) => Array.from({ length: count }, () => gap);

test("the frame pace: a stall, a hidden tab and the take's slow opening cost nothing; a stage that draws at 30 fps steps down", () => {
  /* One stall in a window, in every window: the old mean of sixty was 20.4 ms, over the line, at each. */
  const stalled = Array.from({ length: 6 }, () => [...frames(PACE_WINDOW - 1, 16.7), 240]).flat();
  assert.equal(levelsLost(stalled), 0, "a 240 ms stall in each window of 60 Hz frames is not a slow stage");

  /* A hidden tab: no frames for five seconds, then 60 Hz again. */
  assert.equal(levelsLost([...frames(30, 16.7), 5_000, ...frames(300, 16.7)]), 0, "the absence is not a frame");
  assert.ok(5_000 > PACE_GAP_MAX_MS);

  /* The take opening: a window of 30 fps while the frames decode and the textures upload, then 60 Hz. */
  assert.equal(levelsLost([...frames(PACE_WINDOW, 33.3), ...frames(PACE_WINDOW * 5, 16.7)]), 0, "one slow window at the opening costs nothing");

  /* A stage that really cannot keep up. */
  assert.equal(levelsLost(frames(PACE_WINDOW * PACE_CONFIRM, 33.3)), 1, "30 fps sustained over two windows gives up a level");
  assert.equal(levelsLost(frames(PACE_WINDOW * PACE_CONFIRM * 3, 33.3)), 3, "and keeps giving them up");

  /* A pause or an off-screen stage breaks the run: its first frame back starts a gap afresh. */
  const pace = createFramePace();
  levelsLost(frames(10, 16.7), pace);
  breakFramePace(pace);
  assert.equal(levelsLost(frames(PACE_WINDOW * 3, 16.7), pace, 90_000), 0, "a pause of any length is not a gap");

  /* The take's frames arriving mid-opening: a slow window before them and one after are two scenes, not two in a row. */
  const opening = createFramePace();
  assert.equal(levelsLost(frames(PACE_WINDOW, 33.3), opening), 0);
  restartFramePace(opening);
  assert.equal(levelsLost([...frames(PACE_WINDOW, 33.3), ...frames(PACE_WINDOW * 4, 16.7)], opening, 200_000), 0, "the count starts again with the scene");
  const unbroken = createFramePace();
  assert.equal(levelsLost(frames(PACE_WINDOW * 2, 33.3), unbroken), 1, "where the same two slow windows in one scene cost a level");
});

test("a frame is timed by its own timestamp, not by when the stage's callback got the thread", (t) => {
  /* Headless on the fitted stage: 567 frames, median 16.7 ms by timestamp and 19.3 ms by callback time, 21-25 ms in
     the opening windows, which alone cost the glow at 4.4 s. During an animation frame document.timeline reads the
     frame's timestamp. */
  const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
  t.after(() => { if (saved) Object.defineProperty(globalThis, "document", saved); else delete globalThis.document; });
  Object.defineProperty(globalThis, "document", { value: { timeline: { currentTime: 1234.5 } }, configurable: true, writable: true });
  assert.equal(frameTime(), 1234.5);
  Object.defineProperty(globalThis, "document", { value: { timeline: { currentTime: null } }, configurable: true, writable: true });
  assert.equal(typeof frameTime(), "number", "outside a frame, the clock");
  assert.notEqual(frameTime(), 1234.5);
});
