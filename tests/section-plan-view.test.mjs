import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

/**
 * THE SECTION PLAN READS ON A DESK AND ON A PHONE (2026-09-27).
 *
 * On the board the owner looked at, the Set piece column was empty in every row, "the-drying-loft"
 * broke over three lines at its hyphens and "124.66 s" wrapped under its own number; at 390px the
 * table was a 48rem box scrolling sideways with no hint. A column no section fills is left out and
 * named under the table, every cell carries its column's head (a phone shows each section as a card
 * of label and value from it), numbers keep one line and a place id never breaks.
 */
function section(index, extra = {}) {
  return {
    sectionIndex: index, name: index === 0 ? "Verse 1" : "Chorus", sceneNumber: index + 1, startSeconds: 124.66 * index,
    bars: 4, barSeconds: 2.07, slots: [{ bars: 2 }, { bars: 2 }], placeIds: ["the-drying-loft", "the-clay-bench"],
    energyRole: "build", lane: "i2v", intent: "", propStates: [], ...extra,
  };
}

async function draw(plan) {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/planning-card", "@/components/director/pitch-look-board"] });
  const { SectionsView } = await runtime.load("@/components/director/planning-card");
  return { tree: runtime.render(SectionsView, { plan }), runtime };
}

test("a column no section fills is left out and named, and every cell carries its column's head for the phone's cards", async (context) => {
  const { tree, runtime } = await draw({ sections: [section(0), section(1)], storyObject: null, runSeed: 7 });
  context.after(() => runtime.dispose());
  const heads = renderedNodes(tree, (node) => node.type === "th").map((node) => renderedText(node).trim());
  assert.deepEqual(heads, ["Section", "Scene", "Start", "Bars", "Slots (bars)", "Holds (s)", "Places", "Energy", "Lane"]);
  assert.match(renderedText(tree).replace(/\s+/g, " "), /Empty in every section, so not shown: Set piece, Story, Intent ?\./);
  const rows = renderedNodes(tree, (node) => node.type === "tr").slice(1);
  for (const row of rows) {
    const cells = renderedNodes(row, (node) => node.type === "td");
    assert.deepEqual(cells.map((cell) => cell.props["data-label"]), heads, "each value says which column it is");
  }
  const start = renderedNodes(rows[1], (node) => node.type === "td" && node.props["data-label"] === "Start")[0];
  assert.match(start.props.className, /\bwhitespace-nowrap\b/);
  assert.equal(renderedText(start).trim(), "124.66 s");
  const places = renderedNodes(rows[0], (node) => node.type === "td" && node.props["data-label"] === "Places")[0];
  const ids = renderedNodes(places, (node) => node.type === "span" && /\bwhitespace-nowrap\b/.test(node.props.className ?? "")).map((node) => renderedText(node).trim());
  assert.deepEqual(ids, ["the-drying-loft", "the-clay-bench"], "a place id never breaks at its hyphens");
  const table = renderedNodes(tree, (node) => node.type === "table")[0];
  assert.match(table.props.className, /max-sm:block/);
  assert.doesNotMatch(table.props.className, /(^|\s)min-w-\[48rem\]/, "the 48rem floor holds from sm only, so a phone never scrolls sideways");
});

test("a column one section fills is shown for every section", async (context) => {
  const piece = { scale: "medium", kind: "reveal", name: "The kiln opens", placeId: "the-kiln", facetId: null };
  const { tree, runtime } = await draw({ sections: [section(0), section(1, { setPiece: piece })], storyObject: null });
  context.after(() => runtime.dispose());
  const heads = renderedNodes(tree, (node) => node.type === "th").map((node) => renderedText(node).trim());
  assert.ok(heads.includes("Set piece"));
  assert.doesNotMatch(renderedText(tree), /Empty in every section[^.]*Set piece/);
  assert.match(renderedText(tree), /medium · reveal · The kiln opens · the-kiln/);
});

/*
 * THE WORDS' COLUMNS TAKE THEIR WIDTH FROM THE TABLE'S OWN BOX (2026-09-27). Story, Intent and Set piece were given
 * readable minimums from `sm`, a VIEWPORT breakpoint, and the Board's column is far narrower than the viewport: at
 * 1440 the table came out 1,153px wide in a 978px column (at 1280, 818), with Intent behind a sideways scroll and no
 * fade, where before it fit. The minimums now answer to the table's own box (a container query), the table scrolls
 * in a box of its own with the edge fade when it must, and a section's number keeps its dot while its name may wrap.
 */
test("Story, Intent and Set piece take their readable width only where the table's own box has it, and a section's number keeps its dot", async (context) => {
  const piece = { scale: "medium", kind: "reveal", name: "The kiln opens", placeId: "the-kiln", facetId: null };
  const plan = { sections: [section(0, { intent: "Silent anticipation", setPiece: piece, propStates: [{ propId: "clay", state: "a raw lump" }] }), section(1)], storyObject: "clay", runSeed: 7 };
  const { tree, runtime } = await draw(plan);
  context.after(() => runtime.dispose());
  const table = renderedNodes(tree, (node) => node.type === "table")[0];
  const box = renderedNodes(tree, (node) => [node.props.children].flat(Infinity).includes(table))[0];
  assert.match(box.props.className, /(^|\s)@container(\s|$)/, "the table's own box is the container its columns ask");
  assert.match(box.props.className, /\bscroll-fade-x\b/, "and it scrolls sideways itself, with the edge fade, when it must");
  const row = renderedNodes(tree, (node) => node.type === "tr")[1];
  const cell = (head) => renderedNodes(row, (node) => node.type === "td" && node.props["data-label"] === head)[0];
  for (const head of ["Set piece", "Story", "Intent"]) {
    assert.ok(cell(head), `${head} is shown`);
    const widths = cell(head).props.className.split(/\s+/).filter((name) => /min-w-/.test(name));
    assert.ok(widths.length > 0, `${head} keeps a readable width where there is room`);
    for (const width of widths) assert.match(width, /^@min-\[\d+rem\]:min-w-/, `${head}: ${width} answers to the table's box, not the screen`);
  }
  const name = cell("Section");
  assert.doesNotMatch(name.props.className, /(^|\s)whitespace-nowrap(\s|$)/, "a section's name may wrap where the table is narrow");
  const number = renderedNodes(name, (node) => node.type === "span" && /\bwhitespace-nowrap\b/.test(node.props.className ?? ""))[0];
  assert.equal(renderedText(number).replace(/\s+/g, " ").trim(), "1 ·", "its number keeps its dot");
  assert.match(renderedText(name).replace(/\s+/g, " "), /1 · Verse 1/);
});
