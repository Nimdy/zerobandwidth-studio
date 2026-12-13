/**
 * A LAB RUN CARD NEVER DRAWS ITS WORDS OVER ITS PICTURE (owner, 2026-09-27, on the live Spark's
 * Image → Video tab: "AND THE UI IS [BROKEN] ON THE IMAGE TO VIDEO TAB").
 *
 * UI wave 2 (49ac5b6c, "Sibling cards line up") made LabRunCard an AlignedCard: from sm it spans
 * `var(--rows)` rows of its grid and lays its six rows on them (grid-template-rows: subgrid), the take,
 * its facts and its prompt on a nested subgrid inside the select button. `--rows` is set by AlignedCards
 * and by nothing else, and that commit put only the Runs tab's cards in one. The Image, Image → Video and
 * Text → Video tabs kept a plain grid, where `--rows` is unset: `grid-row: span var(--rows)` is invalid at
 * computed-value time and falls back to `auto`, one track, and a subgrid cannot add tracks, so every row
 * was placed in that one track, on top of the picture. Measured on the live Spark by a GET-only browser
 * at 1840x920 (and 1920x1080, 1440x900, 1366x768): the card's `grid-row` computed `auto`, the facts,
 * prompt and actions rows each had exactly the media row's box, and 12 of 12 cards overlapped; at 390x844
 * (under sm, no subgrid) none did.
 *
 * This harness has no layout engine, so the test places the rows with the CSS rules that decide it,
 * read from the classes and styles the tabs actually render (below). The model gives both answers it
 * has been checked against in a browser: the plain grid's collapse (every row in one track), and the
 * Runs tab's AlignedCards (one track per row, zero overlap, measured live).
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { componentRuntime, renderedNodes } from "./component-runtime.mjs";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const OFFERS = labModeOffers("dgx-spark");

/** The owner's five window widths, and the two breakpoints the run grids change at. */
const WIDTHS = [390, 640, 1366, 1440, 1536, 1840, 1920];
const BREAKPOINT = { sm: 640, md: 768, lg: 1024, xl: 1280, "2xl": 1536 };

// ── the rendered classes, at a viewport width ─────────────────────────────────

/** Split a class on its variant colons, never inside an arbitrary value (`[&:not(:empty)]:py-1.5`). */
function variantsOf(token) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const character of token) {
    if (character === "[" || character === "(") depth += 1;
    if (character === "]" || character === ")") depth -= 1;
    if (character === ":" && depth === 0) { parts.push(current); current = ""; } else current += character;
  }
  parts.push(current);
  return { variants: parts.slice(0, -1), utility: parts.at(-1) };
}

const PROPERTIES = {
  display: /^(grid|flex|block|hidden|contents|inline|inline-block|inline-flex|inline-grid)$/,
  rows: /^grid-rows-/,
  span: /^row-span-/,
  columns: /^grid-cols-/,
  minWidth: /^min-w-/,
};

/**
 * The value of each modelled property at `width`: a utility applies when every variant it carries is a
 * breakpoint at or under the width (Tailwind emits them in breakpoint order, so the widest one wins).
 * A state variant (hover, empty, first, an arbitrary selector) is a state this model never enters.
 */
function computed(host, width) {
  const style = {};
  const rank = {};
  for (const token of String(host.node.props?.className ?? "").split(/\s+/).filter(Boolean)) {
    const { variants, utility } = variantsOf(token);
    if (!variants.every((variant) => variant in BREAKPOINT && BREAKPOINT[variant] <= width)) continue;
    const at = Math.max(0, ...variants.map((variant) => BREAKPOINT[variant]));
    for (const [property, pattern] of Object.entries(PROPERTIES)) {
      if (pattern.test(utility) && at >= (rank[property] ?? -1)) { style[property] = utility; rank[property] = at; }
    }
  }
  return style;
}

/** The rendered host elements with their parents (a fragment or an array is no box of its own). */
function hostTree(tree) {
  const hosts = [];
  function walk(node, parent) {
    if (Array.isArray(node)) return node.forEach((child) => walk(child, parent));
    if (!node || typeof node !== "object") return;
    const host = typeof node.type === "string" ? { node, parent, children: [] } : null;
    if (host) { parent?.children.push(host); hosts.push(host); }
    walk(node.props?.children, host ?? parent);
  }
  walk(tree, null);
  return hosts;
}

/** A custom property as CSS inherits it: the element's own inline style, else the nearest ancestor's. */
function customProperty(host, name) {
  for (let at = host; at; at = at.parent) {
    const value = at.node.props?.style?.[name];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

/** How many tracks of its grid an element spans. `span var(--rows)` with `--rows` unset is invalid at
 *  computed-value time, so grid-row falls back to `auto`: one track. */
function rowSpan(host, width) {
  const span = computed(host, width).span;
  if (!span) return 1;
  const fixed = /^row-span-(\d+)$/.exec(span);
  if (fixed) return Number(fixed[1]);
  const variable = /^row-span-\((--[\w-]+)\)$/.exec(span);
  assert.ok(variable, `unmodelled row span ${span}`);
  const value = Number(customProperty(host, variable[1]));
  return Number.isInteger(value) && value > 0 ? value : 1;
}

const isGrid = (host, width) => computed(host, width).display === "grid";
/** A subgrid only where its parent is a grid; elsewhere `subgrid` is `none` and the rows stack in tracks of their own. */
const isSubgrid = (host, width) => isGrid(host, width) && computed(host, width).rows === "grid-rows-subgrid" && !!host.parent && isGrid(host.parent, width);

/**
 * Place a card's rows on the tracks it has. A subgrid has no implicit tracks: an item auto-placed past its
 * last track is placed in the last track (CSS Grid 2, subgrid), which is the collapse seen live. A row inside
 * an item that is not itself a subgrid flows inside that item (stacked), so it shares the item's tracks
 * without covering its siblings. Returns each `data-row` with its tracks and the grid item that holds it.
 */
function placeRows(card, width) {
  const placed = [];
  const namedIn = (host, range, item) => {
    if (host.node.props?.["data-row"]) placed.push({ name: host.node.props["data-row"], range, item });
    for (const child of host.children) namedIn(child, range, item);
  };
  function lay(container, first, count) {
    let cursor = 0;
    for (const child of container.children) {
      if (computed(child, width).display === "hidden") continue;
      const span = rowSpan(child, width);
      const range = [first + Math.min(cursor, count - 1), first + Math.min(cursor + span - 1, count - 1)];
      cursor += span;
      if (isSubgrid(child, width)) {
        if (child.node.props?.["data-row"]) placed.push({ name: child.node.props["data-row"], range, item: child });
        lay(child, range[0], range[1] - range[0] + 1);
      } else namedIn(child, range, child);
    }
  }
  const tracks = isSubgrid(card, width) ? rowSpan(card, width) : Infinity;
  lay(card, 0, tracks);
  return { tracks, placed };
}

/** Two rows drawn over each other: different grid items in a shared track. */
const overlaps = (a, b) => a.item !== b.item && a.range[0] <= b.range[1] && a.range[1] >= b.range[0];

/** Why an element could be wider than its grid column, or null. A track with a zero minimum never grows past
 *  its share (Tailwind's grid-cols-N is repeat(N, minmax(0, 1fr))); in any other track the item's own
 *  automatic minimum (its widest word or picture) can push it out, unless the item is min-w-0. */
function columnOverflow(host, width) {
  const parent = host.parent;
  if (!parent || !isGrid(parent, width)) return null;
  const columns = computed(parent, width).columns;
  const zeroMinimum = columns && (/^grid-cols-\d+$/.test(columns)
    || /^grid-cols-\[(minmax\(0,[^_]+\)_?)+\]$/.test(columns));
  if (zeroMinimum || computed(host, width).minWidth === "min-w-0") return null;
  return `<${host.node.type} class="${host.node.props?.className ?? ""}"> in ${columns ? `a ${columns}` : "an implicit auto"} column without min-w-0`;
}

/** Every run card in a rendered tab, checked at every width. */
function checkRunGrid(tree, rowNames, label) {
  const hosts = hostTree(tree);
  const cards = hosts.filter((host) => host.node.type === "article" && hostTree(host.node).some((inner) => inner.node.props?.["data-row"] === "media"));
  assert.ok(cards.length >= 2, `${label}: the run cards rendered (${cards.length})`);
  const root = hosts[0];
  for (const width of WIDTHS) {
    for (const card of cards) {
      const { tracks, placed } = placeRows(card, width);
      assert.deepEqual(placed.map((row) => row.name), [...rowNames], `${label} @${width}: every row rendered, in order`);
      const media = placed.find((row) => row.name === "media");
      const over = placed.filter((row) => row !== media && overlaps(row, media)).map((row) => row.name);
      assert.deepEqual(over, [], `${label} @${width}px: ${over.join(", ")} drawn in the picture's track (the card has ${tracks} track${tracks === 1 ? "" : "s"} for ${rowNames.length} rows)`);
      for (const [index, row] of placed.entries()) {
        const shared = placed.filter((other, otherIndex) => otherIndex !== index && overlaps(other, row)).map((other) => other.name);
        assert.deepEqual(shared, [], `${label} @${width}px: ${row.name} shares a track with ${shared.join(", ")}`);
      }
      /* The grid cannot overflow its column: the card in its grid, and every box from the grid up to the tab. */
      for (let at = card; at && at !== root; at = at.parent) {
        const reason = columnOverflow(at, width);
        assert.equal(reason, null, `${label} @${width}px: ${reason}`);
      }
    }
  }
}

// ── the tabs, mounted with the Lab's list route answered ─────────────────────

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});
function intercept(runs) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith("/api/lab/runs?") && (init.method ?? "GET") === "GET") return Response.json({ runs });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
  restoreFetch = () => { globalThis.fetch = original; };
}

const runId = (index) => `${String(index).padStart(8, "0")}-2222-4333-8444-555555555555`;
/** A finished take, a failure with its error (a row only some cards fill) and a queued one: the three shapes a line of cards mixes. */
function runs(mode, mediaKind) {
  const base = {
    mode, packageId: mediaKind === "video" ? "ltx25-lab-i2v-two-stage" : "z-image-turbo", sourceSha256: "b".repeat(64), seed: 77,
    parentRunId: null, relation: null, variedKnob: null, starred: false, tags: [], note: "", settledAt: null,
    createdAt: "2026-09-27T12:00:00Z", updatedAt: "2026-09-27T12:00:00Z", startedAt: null, finishedAt: null, memoryPolicy: null,
  };
  const output = { ref: { filename: mediaKind === "video" ? "lab_00001_.mp4" : "lab_00001_.png", subfolder: "lab", type: "output" }, sha256: "c".repeat(64), byteLength: 10, mediaKind };
  return [
    { ...base, runId: runId(1), status: "succeeded", lastError: null, output, prompt: "He stops walking and lifts his head toward the glowing lattice sphere above him. The red and blue points of light drift down around him like slow embers." },
    { ...base, runId: runId(2), status: "failed", lastError: "The guardian refused: not enough free memory.", output: null, prompt: "create a unworldly matrix world" },
    { ...base, runId: runId(3), status: "queued", lastError: null, output: null, prompt: "A weathered man with long wavy dirty-blond hair, seen in a close-up." },
    { ...base, runId: runId(4), status: "succeeded", lastError: null, output, prompt: "create a unworldly matrix world" },
  ];
}

async function rowNamesOf(runtime) {
  const { LAB_RUN_CARD_ROWS } = await runtime.load("@/components/rnd/lab/run-card");
  assert.ok(Array.isArray(LAB_RUN_CARD_ROWS) && LAB_RUN_CARD_ROWS.length >= 3, "the run card's own row list");
  return LAB_RUN_CARD_ROWS;
}

/*
 * THE VIDEO TABS' TAKES ARE RAIL TILES (2026-12-10, lab-workbench.tsx). Image → Video and Text → Video lay no run card
 * since the workbench: every take is one poster tile in the takes rail, so no card's rows can be drawn over its take
 * there. What is held instead: no run card renders, every take is a tile, and nothing from a tile up to the tab can be
 * pushed wider than its column, at every width.
 */
for (const mode of ["i2v", "t2v"]) {
  test(`${mode === "i2v" ? "Image → Video" : "Text → Video"}: every take is one rail tile, no run card, and the rail stays in its column`, async () => {
    const listed = runs(mode, "video");
    intercept(listed);
    const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-tab", "@/components/rnd/lab/run-card", "@/components/rnd/lab/picture-well", "@/components/rnd/lab/slot-control"] });
    try {
      const { LabVideoTab } = await runtime.load("@/components/rnd/lab/video-tab");
      const props = { mode, offer: OFFERS.find((offer) => offer.mode === mode), offers: OFFERS, onOpenRun() {}, onCompare() {} };
      runtime.render(LabVideoTab, props);
      await runtime.flushEffects();
      const hosts = hostTree(runtime.render(LabVideoTab, props));
      const cards = hosts.filter((host) => host.node.type === "article" && hostTree(host.node).some((inner) => inner.node.props?.["data-row"] === "media"));
      assert.equal(cards.length, 0, "no run card renders on the tab");
      const tiles = hosts.filter((host) => host.node.props?.["data-rail-run"]);
      assert.deepEqual(tiles.map((host) => host.node.props["data-rail-run"]), listed.map((run) => run.runId), "every take is one tile, in the listed order (newest first)");
      const root = hosts[0];
      for (const width of WIDTHS) {
        for (const tile of tiles) {
          for (let at = tile; at && at !== root; at = at.parent) {
            const reason = columnOverflow(at, width);
            assert.equal(reason, null, `the ${mode} tab @${width}px: ${reason}`);
          }
        }
      }
    } finally {
      runtime.dispose();
    }
  });
}

const IMAGE_OFFER = {
  mode: "image", label: "Image", outputMediaKind: "image",
  engines: [{ id: "z-image-turbo", label: "Z-Image Turbo", note: "8 steps", encoderDisclosure: "Qwen3-4B chat template.", offeredHere: true, refusal: null, packages: [{ packageId: "z-image-turbo", revisionId: `z-image-turbo@sha256:${"1".repeat(64)}` }] }],
};

test("Image: no run card draws its facts, prompt or actions over its picture, and the grid stays in its column", async () => {
  intercept(runs("image", "image"));
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/image-tab", "@/components/rnd/lab/run-card", "@/components/rnd/lab/style-scene", "@/components/rnd/lab/change-one-thing"] });
  try {
    const { LabImageTab } = await runtime.load("@/components/rnd/lab/image-tab");
    const props = { offer: IMAGE_OFFER, handoff: [], onHandoffConsumed() {}, onOpenRun() {} };
    runtime.render(LabImageTab, props);
    await runtime.flushEffects();
    checkRunGrid(runtime.render(LabImageTab, props), await rowNamesOf(runtime), "the Image tab");
  } finally {
    runtime.dispose();
  }
});

/* The control: run cards laid in AlignedCards as the tool tabs lay them (the Runs tab did since 49ac5b6c, and measured
   clean on the live Spark; since 2026-09-28 Runs is the take browser and holds no run card). A model that failed it
   would be wrong about the fix, not the bug. */
test("the control: run cards in AlignedCards pass the same placement, and a clip's media row is its poster, never a <video>", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/run-card"] });
  try {
    const { LabRunCard, LAB_RUN_CARD_ROWS } = await runtime.load("@/components/rnd/lab/run-card");
    const { AlignedCards } = await runtime.load("@/components/ui/primitives");
    const cards = runs("i2v", "video").map((run) => ({ type: LabRunCard, key: run.runId, props: { run, onSelect() {} } }));
    const Aligned = () => ({ type: AlignedCards, key: null, props: { rows: LAB_RUN_CARD_ROWS.length, from: "sm", wrap: true, className: "gap-x-2 sm:grid-cols-2 2xl:grid-cols-3", children: cards } });
    const tree = runtime.render(Aligned, {});
    checkRunGrid(tree, LAB_RUN_CARD_ROWS, "run cards in AlignedCards");
    assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 0, "no card holds a player: the take plays once it is opened");
    const posters = renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === "@/components/rnd/lab/take-browser/take-poster:LabTakePoster");
    assert.equal(posters.length, 2, "each finished clip draws its poster");
    assert.ok(posters.every((poster) => poster.props.mode === "i2v"), "an i2v take rests on its last frame (the poster's own rule for i2v)");
  } finally {
    runtime.dispose();
  }
});

/* The model must reject what the browser showed, or its passes above prove nothing: the same card, in the
   plain grid the Video tab had, with every row collapsed into the picture's track. */
test("the placement model rejects a run card in a plain grid (the layout the live Spark drew)", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/run-card"] });
  try {
    const { LabRunCard, LAB_RUN_CARD_ROWS } = await runtime.load("@/components/rnd/lab/run-card");
    const cards = runs("i2v", "video").map((run) => ({ type: LabRunCard, key: run.runId, props: { run, onSelect() {} } }));
    const Plain = () => ({ type: "div", key: null, props: { className: "grid gap-2 sm:grid-cols-2 2xl:grid-cols-3", children: cards } });
    assert.throws(() => checkRunGrid(runtime.render(Plain, {}), LAB_RUN_CARD_ROWS, "a plain grid"),
      /a plain grid @640px: facts, prompt, error, actions, message drawn in the picture's track \(the card has 1 track for 6 rows\)/);
  } finally {
    runtime.dispose();
  }
});

// ── every aligned card, wherever it is written ───────────────────────────────

/**
 * The defect was a caller, not the card: 49ac5b6c moved one of LabRunCard's three grids into AlignedCards.
 * So every AlignedCard, and every component whose root is one (LabRunCard, the pitch and direction cards),
 * must be written as a direct child of AlignedCards, through a `.map` or a condition but no other box.
 */
test("every AlignedCard and every component that renders one sits directly in AlignedCards", async () => {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".tsx")) files.push(full);
    }
  }
  for (const directory of ["components", "app"]) await walk(path.join(process.cwd(), directory));
  const elements = [];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const tagOf = (node) => (ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName).getText(syntax);
    const visit = (node) => {
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        let parent = null;
        let component = null;
        for (let at = node.parent; at; at = at.parent) {
          if (ts.isJsxAttribute(at)) { parent = "(an attribute)"; break; }
          if (ts.isJsxElement(at)) { parent = tagOf(at); break; }
        }
        for (let at = node.parent; at && !component; at = at.parent) {
          if (ts.isFunctionDeclaration(at) && at.name) component = at.name.text;
          else if ((ts.isArrowFunction(at) || ts.isFunctionExpression(at)) && ts.isVariableDeclaration(at.parent) && ts.isIdentifier(at.parent.name)) component = at.parent.name.text;
        }
        elements.push({ file: path.relative(process.cwd(), file), line: syntax.getLineAndCharacterOfPosition(node.getStart(syntax)).line + 1, tag: tagOf(node), parent, component });
      }
      ts.forEachChild(node, visit);
    };
    visit(syntax);
  }
  const cards = new Set(["AlignedCard"]);
  for (let grew = true; grew;) {
    grew = false;
    for (const element of elements) {
      if (cards.has(element.tag) && element.parent === null && element.component && !cards.has(element.component)) { cards.add(element.component); grew = true; }
    }
  }
  /* The sweep finds what is known to be there, or its empty answer below proves nothing. */
  for (const known of ["LabRunCard", "PitchCard", "DirectionCard"]) assert.ok(cards.has(known), `${known} is found as a card (its root is an AlignedCard)`);
  const placed = elements.filter((element) => cards.has(element.tag) && element.parent !== null);
  const runCardFiles = new Set(placed.filter((element) => element.tag === "LabRunCard").map((element) => element.file));
  /* The Image tab's; the Video tabs lay rail tiles, not run cards, since the workbench (2026-12-10). */
  for (const file of ["components/rnd/lab/image-tab.tsx"]) {
    assert.ok(runCardFiles.has(file), `LabRunCard's grid in ${file} is found`);
  }
  const astray = placed.filter((element) => element.parent !== "AlignedCards").map((element) => `${element.file}:${element.line} <${element.tag}> in <${element.parent}>`);
  assert.deepEqual(astray, [], "an aligned card outside AlignedCards spans one track and draws every row over its first");
});
