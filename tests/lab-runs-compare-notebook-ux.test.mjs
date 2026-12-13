/**
 * RUNS, COMPARE AND THE NOTEBOOK FOR SOMEONE WHO HAS NEVER SEEN THEM (owner, 2026-11-15: "we just have to make
 * sure brand new users are able to easily do everything and it's helpful, and the advanced users ... can get
 * laser focus and drill down"). Held through the real components (HTTP, the window and the scroller stood in for,
 * tests/lab-take-fixtures.mjs). Each has a break that turns it red:
 *
 *   1. Every example search is the grammar's own: one term, no diagnostic; a press adds exactly its text, pressed
 *      again takes it out, Clips and Stills replace each other and one after: range stands at a time; a tag with
 *      a space is quoted by the grammar's writer.   Break: drop `replaces` (Clips then Stills ANDs to nothing).
 *   2. The Runs toolbar shows them; a press types and commits the text, the grid follows, the chip reads the text
 *      back as on, and "Every filter (?)" opens the key sheet, which lists the same examples first.
 *                                                   Break: write the label instead of the text.
 *   3. A search that finds nothing offers each of its terms to take out (the rest kept as typed) and Clear the
 *      search, beside the server's hints.           Break: remove every term, or none.
 *   4. A Lab with no take says where takes come from, a link to each tool that makes one; a picker with a lock
 *      says what it shows instead.                  Break: the old one line.
 *   5. Engine, Engine family, Made from and Note wait behind More filters, open when pressed (remembered), and
 *      open by themselves while one of them is in the search, with the button held.
 *                                                   Break: hide them while one is chosen.
 *   6. Runs opens on one sentence: what it is for and what to do first. The Notebook too, and each of its cards
 *      opens its section.
 *   7. An empty Compare is a guide, not two empty panes: what it is for, a button that opens the picker for two to
 *      four takes, and a link to each tool that sends takes here; with one take it asks for a second.
 *                                                   Break: draw the empty panes.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const { parseLabTakeQuery } = await import("@/lib/lab/lab-take-query");
const { makeRows, server, restoreStubs, mountBrowser, runId } = await import("./lab-take-fixtures.mjs");
afterEach(() => restoreStubs());

const CTX = { tz: "UTC", now: new Date("2026-11-15T12:00:00Z") };
const text = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const byData = (tree, name, value) => renderedNodes(tree, (node) => node.props?.[name] !== undefined && (value === undefined || node.props[name] === value));
const tiles = (tree) => renderedNodes(tree, (node) => node.props?.["data-take-tile"] !== undefined && node.props.role === "gridcell");
const opaque = (tree, component) => renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === component);

async function searchModule() {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/take-browser/take-search"] });
  return { runtime, ...(await runtime.load("@/components/rnd/lab/take-browser/take-search")) };
}

test("1. every example search is the grammar's own, and a press adds, removes or replaces exactly its text", async () => {
  const { runtime, LAB_TAKE_EXAMPLES, labTakeToggleExample, labTakeExampleOn, labTakeExamplesFor } = await searchModule();
  try {
    assert.ok(LAB_TAKE_EXAMPLES.length >= 5, "the toolbar has examples to show");
    for (const example of LAB_TAKE_EXAMPLES) {
      const parsed = parseLabTakeQuery(example.q, CTX);
      assert.deepEqual(parsed.diagnostics, [], `${example.q} is a real search, with no diagnostic`);
      assert.equal(parsed.terms.length, 1, `${example.q} is one term`);
      assert.equal(labTakeToggleExample("", CTX, example), example.q, `${example.label} types exactly ${example.q}`);
      assert.equal(labTakeToggleExample(example.q, CTX, example), "", `${example.label} pressed again takes it out`);
      assert.equal(labTakeToggleExample(`seam ${example.q} "the lamp"`, CTX, example), `seam "the lamp"`, "and keeps the rest as typed");
    }
    const named = (id) => LAB_TAKE_EXAMPLES.find((example) => example.id === id);
    assert.equal(labTakeToggleExample(labTakeToggleExample("seam", CTX, named("clips")), CTX, named("stills")), "seam is:image", "a clip is never also a still: Stills replaces Clips");
    assert.equal(labTakeToggleExample("after:2w seam", CTX, named("recent")), "seam after:3d", "one after: range at a time");
    assert.equal(labTakeToggleExample("-after:2w seam", CTX, named("recent")), "-after:2w seam after:3d", "a negated range is the artist's, and stays");
    assert.equal(labTakeExampleOn("is:starred mode:i2v", CTX, named("starred")), true, "typed is:starred lights Starred");
    assert.equal(labTakeExampleOn("status:failed", CTX, named("no-failed")), false, "status:failed is not Hide failed");
    const withTag = labTakeExamplesFor({ tags: [{ value: "two words", count: 3 }, { value: "keeper", count: 9 }] });
    const tag = withTag.at(-1);
    assert.equal(tag.q, 'tag:"two words"', "the first tag, quoted by the grammar's own writer");
    assert.deepEqual(parseLabTakeQuery(tag.q, CTX).diagnostics, []);
    assert.equal(labTakeExamplesFor(null).length, LAB_TAKE_EXAMPLES.length, "no tag chip before the facets are read");
  } finally {
    runtime.dispose();
  }
});

test("2. the Runs toolbar shows the examples; a press types the text and commits it, and Every filter opens the key sheet on them", async () => {
  const rows = makeRows(60, { running: false });
  const client = await mountBrowser({ handle: server(rows).handle });
  try {
    let tree = client.draw();
    const [row] = byData(tree, "data-take-examples");
    assert.ok(row, "the example row is in the toolbar");
    const chip = (current, id) => byData(current, "data-take-example", id)[0];
    assert.equal(text(chip(tree, "clips")), "Clips is:video", "it names what it finds and shows what it types");
    assert.equal(chip(tree, "clips").props["aria-pressed"], false);
    await clickRendered(chip(tree, "clips"));
    tree = await client.settle(4);
    assert.deepEqual(client.events.query.at(-1), ["is:video", true], "the exact text, committed");
    assert.equal(chip(tree, "clips").props["aria-pressed"], true, "the chip reads the text back as on");
    assert.ok(tiles(tree).length > 0 && tiles(tree).every((node) => rows.find((entry) => entry.runId === node.props["data-take-tile"]).output.mediaKind === "video"), "the grid holds clips only");
    await clickRendered(chip(tree, "clips"));
    tree = await client.settle(4);
    assert.deepEqual(client.events.query.at(-1), ["", true], "pressed again, it comes out");

    await clickRendered(renderedNodes(tree, (node) => node.type === "button" && text(node) === "Every filter (?)")[0]);
    tree = client.draw();
    const [sheet] = opaque(tree, "@/components/ui/overlay:Modal").filter((node) => node.props.labelledBy === "take-key-sheet-title");
    assert.equal(sheet.props.open, true, "the key sheet opens");
    const [examples] = byData(sheet, "data-take-key-sheet-examples");
    for (const q of ["starred", "is:video", "is:image", "after:3d", "-status:failed", "has:note"]) assert.match(text(examples), new RegExp(q.replace(/[-:]/g, "\\$&")), `the sheet lists ${q}`);
  } finally {
    client.runtime.dispose();
  }
});

test("3. a search that finds nothing offers each term to take out, the rest kept, or Clear the search", async () => {
  const rows = makeRows(60, { running: false });
  const client = await mountBrowser({ handle: server(rows).handle, props: { query: "seam is:video glowz" } });
  try {
    let tree = client.draw();
    const [zero] = byData(tree, "data-take-zero");
    assert.ok(zero, "nothing matched");
    const [widen] = byData(zero, "data-take-widen");
    assert.deepEqual(byData(widen, "data-take-widen-term").map((node) => node.props["data-take-widen-term"]), ["seam", "is:video", "glowz"], "every term, as typed");
    assert.match(text(widen), /Every word and filter has to match/);
    assert.match(text(zero), /Trash/, "and that deleted takes are not searched");
    await clickRendered(byData(widen, "data-take-widen-term", "glowz")[0]);
    tree = await client.settle(4);
    assert.deepEqual(client.events.query.at(-1), ["seam is:video", true], "only that term came out");
    assert.ok(tiles(tree).length > 0, "and takes are found again");
  } finally {
    client.runtime.dispose();
  }
  const again = await mountBrowser({ handle: server(rows).handle, props: { query: "glowz" } });
  try {
    const tree = again.draw();
    assert.equal(byData(tree, "data-take-widen-term").length, 0, "one term: nothing to take out but the search itself");
    await clickRendered(byData(tree, "data-take-clear-search")[0]);
    assert.deepEqual(again.events.query.at(-1), ["", true], "Clear the search empties it");
  } finally {
    again.runtime.dispose();
  }
});

test("4. a Lab with no take says where takes come from, with a link to each tool; a locked picker says what it shows", async () => {
  const client = await mountBrowser({ handle: server([]).handle });
  try {
    const [empty] = byData(client.draw(), "data-take-empty");
    assert.ok(empty, "the empty Lab is said");
    assert.match(text(empty), /^No takes yet/);
    const links = renderedNodes(empty, (node) => node.type === "a").map((node) => [text(node), node.props.href]);
    assert.deepEqual(links, [["Image", "/rnd?tab=image"], ["Image → Video", "/rnd?tab=i2v"], ["Text → Video", "/rnd?tab=t2v"]]);
  } finally {
    client.runtime.dispose();
  }
  const picker = await mountBrowser({ handle: server([]).handle, props: { variant: "picker", syncUrl: false, max: 1, lock: "is:image", lockLabel: "finished stills" } });
  try {
    const tree = picker.draw();
    assert.equal(byData(tree, "data-take-empty").length, 0, "a picker sends nobody away");
    assert.match(text(tree), /Nothing to choose yet: this picker shows only finished stills\./);
  } finally {
    picker.runtime.dispose();
  }
});

test("5. Engine, Engine family, Made from and Note wait behind More filters, and open by themselves while one is chosen", async () => {
  const rows = makeRows(30, { running: false });
  const client = await mountBrowser({ handle: server(rows).handle });
  try {
    const rail = (current) => renderedNodes(current, (node) => node.type === "nav" && node.props["aria-label"] === "Filters")[0];
    const more = (current) => byData(rail(current), "data-take-more-filters")[0];
    const toggle = (current) => renderedNodes(more(current), (node) => node.type === "button" && node.props["aria-expanded"] !== undefined)[0];
    let tree = client.draw();
    assert.equal(toggle(tree).props["aria-expanded"], false);
    assert.doesNotMatch(text(rail(tree)), /Made from|Engine family/, "closed at first");
    assert.match(text(rail(tree)), /Tool .*Status .*Starred .*Tags/, "the everyday filters stay in view");
    await clickRendered(toggle(tree));
    tree = client.draw();
    assert.equal(toggle(tree).props["aria-expanded"], true);
    assert.match(text(more(tree)), /Engine .*Engine family .*Made from .*originals .*variations of another take .*remakes of another take .*Note/);
    assert.equal(globalThis.localStorage.getItem("zb.rnd.lab.takes.more-filters"), "1", "remembered in this browser");
  } finally {
    client.runtime.dispose();
  }
  const chosen = await mountBrowser({ handle: server(rows).handle, props: { query: "is:variant" } });
  try {
    const tree = chosen.draw();
    const [rail] = renderedNodes(tree, (node) => node.type === "nav" && node.props["aria-label"] === "Filters");
    const [section] = byData(rail, "data-take-more-filters");
    const [button] = renderedNodes(section, (node) => node.type === "button" && node.props["aria-expanded"] !== undefined);
    assert.equal(button.props["aria-expanded"], true, "a chosen filter is never hidden");
    assert.equal(button.props.disabled, true, "and cannot be folded away while it is chosen");
    const variant = renderedNodes(section, (node) => node.type === "button" && /^variations of another take/.test(text(node)))[0];
    assert.equal(variant.props["aria-pressed"], true, "the chosen value reads as on");
  } finally {
    chosen.runtime.dispose();
  }
});

test("6. Runs and the Notebook open on one sentence; each Notebook card opens its section", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/runs-tab", "@/components/rnd/lab/notebook-tab"] });
  try {
    const { LabRunsTab, LAB_RUNS_INTRO } = await runtime.load("@/components/rnd/lab/runs-tab");
    const runs = runtime.render(LabRunsTab, { query: "", onQueryChange() {}, take: null, onTakeChange() {}, onUseAsInput() {} });
    assert.equal(text(byData(runs, "data-lab-intro", "runs")[0]), LAB_RUNS_INTRO);
    assert.match(LAB_RUNS_INTRO, /compare/, "it says what to do first, compare included");
    assert.equal(opaque(runs, "@/components/rnd/lab/take-browser/take-browser:LabTakeBrowser")[0].props.variant, "library", "and the browser is under it, unchanged");

    const { LabNotebookTab, LAB_NOTEBOOK_INTRO } = await runtime.load("@/components/rnd/lab/notebook-tab");
    const draw = () => runtime.render(LabNotebookTab, { modelFactCounts: {} });
    let tree = draw();
    assert.equal(text(byData(tree, "data-lab-intro", "notebook")[0]), LAB_NOTEBOOK_INTRO);
    assert.deepEqual(byData(tree, "data-notebook-card").map((node) => node.props["data-notebook-card"]), ["findings", "facts", "interference", "camera"]);
    assert.equal(opaque(tree, "@/components/rnd/rnd-register:RndRegister").length, 0, "nothing opens by itself");
    await clickRendered(byData(tree, "data-notebook-card", "findings")[0]);
    tree = draw();
    assert.equal(opaque(tree, "@/components/rnd/rnd-register:RndRegister").length, 1, "the card opened the findings");
    assert.equal(byData(tree, "data-notebook-card").length, 0, "and the cards gave way to it");
    assert.equal(renderedButton(tree, "Findings").props["aria-pressed"], true, "the section row says which is open");
  } finally {
    runtime.dispose();
  }
});

test("7. an empty Compare is a guide that opens the picker and names every way in; one take asks for a second", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/compare-tab"] });
  try {
    const { LabCompareTab, LAB_COMPARE_INTRO } = await runtime.load("@/components/rnd/lab/compare-tab");
    const draw = (initialRuns) => runtime.render(LabCompareTab, { initialRuns, onOpenRun() {} });
    let tree = draw([]);
    const [guide] = byData(tree, "data-compare-empty");
    assert.ok(guide, "the empty stage is the guide");
    assert.equal(byData(tree, "data-compare-pane").length, 0, "not two empty panes");
    assert.equal(text(byData(guide, "data-lab-intro", "compare")[0]), LAB_COMPARE_INTRO);
    assert.deepEqual(renderedNodes(guide, (node) => node.type === "a").map((node) => [text(node), node.props.href]), [["Runs", "/rnd?tab=runs"], ["Image → Video", "/rnd?tab=i2v"], ["Ladders", "/rnd?tab=ladders"]]);
    for (const label of ["Compare with parent", "Compare with the parent", "Compare with the take"]) assert.match(text(guide), new RegExp(label), `it names the ${label} button as it reads`);
    const picker = () => opaque(draw([]), "@/components/rnd/lab/take-browser/take-picker:LabTakePicker")[0];
    assert.equal(picker().props.open, false);
    await clickRendered(renderedButton(guide, "Choose two to four takes…"));
    assert.equal(picker().props.open, true, "the button opens the picker");
    assert.equal(picker().props.title, "Choose two to four takes to compare (A first)");
    assert.equal(picker().props.max, 4);

    /* A fresh mount: the chosen takes are read from initialRuns once, as the shell hands them over. */
    runtime.dispose();
    const one = runId(1);
    tree = draw([one]);
    assert.equal(byData(tree, "data-compare-empty").length, 0, "one take: the stage holds it");
    assert.deepEqual(byData(tree, "data-compare-pane").map((node) => node.props["data-compare-pane"]), ["A"]);
    assert.match(text(byData(tree, "data-compare-next")[0]), /Now choose a second take/);
  } finally {
    runtime.dispose();
  }
});
