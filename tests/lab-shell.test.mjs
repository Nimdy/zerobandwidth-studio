/**
 * THE R&D LAB'S TAB SHELL.
 *
 * What is held here, by driving the real component: the tab is linkable
 * (`?tab=` wins), the last tab is remembered in this browser and a blocked
 * store costs only that memory, a tab click rewrites the URL, and a tab whose
 * build step has not landed renders no control at all. The last one matters
 * most: a control that reaches nothing is how the old Bench lost two of its
 * five axes, and "coming soon" buttons would be the same defect with a label.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const { LAB_TABS, LAB_TAB_IDS, LAB_TAB_GROUPS, LAB_LAST_TAB_STORAGE_KEY, LAB_PAGE_BLURB } = await import("@/lib/lab/lab-tabs");

const COUNTS = Object.freeze({ executionTemplates: 52, sovereignTemplates: 50, ltxNodeClassesUsed: 18 });
/* Each built tool is opaque here; the shell only needs an offer to hand each mode. */
const OFFERS = Object.freeze(["image", "i2v", "t2v"].map((mode) => ({ mode, label: mode, outputMediaKind: mode === "image" ? "image" : "video", engines: [] })));

function installStorage(initial = {}, { throws = false } = {}) {
  const values = new Map(Object.entries(initial));
  const writes = [];
  const storage = {
    getItem(key) {
      if (throws) throw new Error("SecurityError: storage is blocked");
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      if (throws) throw new Error("SecurityError: storage is blocked");
      writes.push([key, value]);
      values.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  return { writes, values };
}

afterEach(() => {
  delete globalThis.localStorage;
  delete globalThis.window;
});

/** A window whose address Back and Forward move: `go(search)` sets it and fires popstate, as the browser does. */
function installWindow(search) {
  const listeners = {};
  const view = {
    location: { search },
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    removeEventListener(type, fn) { listeners[type] = (listeners[type] ?? []).filter((entry) => entry !== fn); },
  };
  Object.defineProperty(globalThis, "window", { value: view, configurable: true, writable: true });
  return { go(next) { view.location.search = next; for (const fn of listeners.popstate ?? []) fn({ state: null }); } };
}

async function shell({ initialTab = "i2v", fromQuery = false, runs } = {}) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/lab-shell"] });
  const { LabShell } = await runtime.load("@/components/rnd/lab/lab-shell");
  const draw = () => runtime.render(LabShell, { initialTab, fromQuery, hostLabel: "DGX Spark", modelFactCounts: COUNTS, offers: OFFERS, runs });
  return { runtime, draw };
}

/* The Lab's tools are links in the grouped tool navigation (2026-11-11); the open one carries aria-current="page". */
function toolNav(tree) {
  const [nav] = renderedNodes(tree, (node) => node.type === "nav" && node.props["aria-label"] === "Generation Lab tools");
  assert.ok(nav, "the grouped tool navigation");
  return nav;
}
const toolLinks = (tree) => renderedNodes(toolNav(tree), (node) => node.type === "a");
const toolLabel = (node) => renderedText(node).replace(/soon/, "").trim();
function toolLink(tree, label) {
  const matches = toolLinks(tree).filter((node) => toolLabel(node) === label);
  assert.equal(matches.length, 1, `one tool link ${label}`);
  return matches[0];
}

function selectedTab(tree) {
  const selected = toolLinks(tree).filter((node) => node.props["aria-current"] === "page");
  assert.equal(selected.length, 1, "exactly one tool is the open one");
  return toolLabel(selected[0]);
}

function panel(tree) {
  const [node] = renderedNodes(tree, (candidate) => candidate.type === "section" && candidate.props?.["data-lab-tool"] !== undefined);
  assert.ok(node, "one tool region");
  return node;
}

test("every tool is in exactly one named group, in the owner's grouping, with Image → Video first and default", async () => {
  installStorage();
  /* Grouping cannot hide a tool: each id once, and nothing else. */
  const grouped = LAB_TAB_GROUPS.flatMap((group) => group.tabs);
  assert.deepEqual([...grouped].sort(), [...LAB_TAB_IDS].sort());
  assert.equal(new Set(grouped).size, grouped.length);
  assert.deepEqual(LAB_TAB_GROUPS.map((group) => group.label), ["Create", "Runs", "Analyze", "Research", "Tools"]);

  const client = await shell();
  const tree = client.draw();
  const groups = renderedNodes(toolNav(tree), (node) => node.props?.role === "group");
  assert.deepEqual(groups.map((group) => [group.props["aria-label"], renderedNodes(group, (node) => node.type === "a").map(toolLabel)]), [
    ["Create", ["Image → Video", "Text → Video", "Video → Video", "Image", "Prompt"]],
    ["Runs", ["Runs"]],
    ["Analyze", ["Visualize", "Compare"]],
    ["Research", ["Train", "Ladders", "Words", "Notebook"]],
    ["Tools", ["Upscale", "Engines"]],
  ]);
  /* Each tool is a real link to its own address, so it opens in a new browser tab and is a bookmark. */
  assert.equal(toolLink(tree, "Notebook").props.href, "/rnd?tab=notebook");
  assert.equal(toolLink(tree, "Image → Video").props.href, "/rnd?tab=i2v");
  assert.equal(selectedTab(tree), "Image → Video");
  client.runtime.dispose();
});

test("a modified click on a tool link is the browser's (a new tab), a plain one switches the tool in place", async () => {
  installStorage();
  const client = await shell();
  client.draw();
  await client.runtime.flushEffects();
  let prevented = false;
  toolLink(client.draw(), "Engines").props.onClick({ button: 0, ctrlKey: true, preventDefault() { prevented = true; } });
  assert.equal(prevented, false, "the browser opens the link");
  assert.equal(selectedTab(client.draw()), "Image → Video", "and this page stays where it is");
  assert.equal(client.runtime.navigation.length, 0);
  toolLink(client.draw(), "Engines").props.onClick({ button: 0, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(selectedTab(client.draw()), "Engines");
  client.runtime.dispose();
});

test("a tab that is not built yet renders what it will do and no control at all", async () => {
  installStorage();
  for (const tab of LAB_TABS.filter((entry) => entry.status === "coming")) {
    const client = await shell({ initialTab: tab.id, fromQuery: true });
    const body = panel(client.draw());
    const controls = renderedNodes(body, (node) => ["button", "input", "select", "textarea"].includes(node.type)
      || typeof node.props?.onClick === "function" || typeof node.props?.onChange === "function");
    assert.deepEqual(controls.map((node) => node.type), [], `${tab.label} must carry no control`);
    assert.match(renderedText(body), /Coming in this build/);
    assert.ok(renderedText(body).includes(tab.willDo), `${tab.label} says what it will do`);
    client.runtime.dispose();
  }
});

test("choosing a tab rewrites ?tab= and remembers it in this browser", async () => {
  const storage = installStorage();
  const client = await shell();
  client.draw();
  await client.runtime.flushEffects();
  await clickRendered(toolLink(client.draw(), "Notebook"));
  assert.equal(selectedTab(client.draw()), "Notebook");
  assert.deepEqual(client.runtime.navigation.at(-1), { method: "replace", args: ["/rnd?tab=notebook", { scroll: false }] });
  assert.deepEqual(storage.writes.at(-1), [LAB_LAST_TAB_STORAGE_KEY, "notebook"]);
  client.runtime.dispose();
});

test("arriving without ?tab= opens the remembered tab; a ?tab= link wins over the memory", async () => {
  installStorage({ [LAB_LAST_TAB_STORAGE_KEY]: "engines" });
  const remembered = await shell();
  remembered.draw();
  await remembered.runtime.flushEffects();
  assert.equal(selectedTab(remembered.draw()), "Engines");
  remembered.runtime.dispose();

  const linked = await shell({ initialTab: "notebook", fromQuery: true });
  linked.draw();
  await linked.runtime.flushEffects();
  assert.equal(selectedTab(linked.draw()), "Notebook", "the deep link is not overridden by the memory");
  linked.runtime.dispose();
});

test("a remembered value that is not a tab is ignored", async () => {
  installStorage({ [LAB_LAST_TAB_STORAGE_KEY]: "characters" });
  const client = await shell();
  client.draw();
  await client.runtime.flushEffects();
  assert.equal(selectedTab(client.draw()), "Image → Video");
  client.runtime.dispose();
});

test("blocked storage costs only the memory: the page renders and the tab still switches", async () => {
  installStorage({}, { throws: true });
  const client = await shell();
  client.draw();
  await client.runtime.flushEffects();
  assert.equal(selectedTab(client.draw()), "Image → Video");
  await clickRendered(toolLink(client.draw(), "Engines"));
  assert.equal(selectedTab(client.draw()), "Engines");
  assert.deepEqual(client.runtime.navigation.at(-1).args[0], "/rnd?tab=engines");
  client.runtime.dispose();
});

function opaque(tree, component) {
  const [node] = renderedNodes(tree, (candidate) => candidate.type === "opaque-component" && candidate.props.component === component);
  assert.ok(node, `renders ${component}`);
  return node;
}

test("the page opens on the Image → Video tool, handed its own mode's offer", async () => {
  installStorage();
  const client = await shell();
  const tool = opaque(client.draw(), "@/components/rnd/lab/image-to-video-tab:LabImageToVideoTab");
  assert.equal(tool.props.offer.mode, "i2v");
  assert.equal(tool.props.offers, OFFERS);
  client.runtime.dispose();
});

test("a still sent from Runs lands in Image → Video's start well, and a pair sent to Compare opens it", async () => {
  installStorage();
  const client = await shell({ initialTab: "runs", fromQuery: true });
  const picture = { sha256: "a".repeat(64), ref: { filename: "a.png", subfolder: "lab/inputs", type: "output" }, width: 1920, height: 1080 };
  opaque(client.draw(), "@/components/rnd/lab/runs-tab:LabRunsTab").props.onSendToVideo(picture);
  let tree = client.draw();
  assert.equal(selectedTab(tree), "Image → Video");
  assert.deepEqual(opaque(tree, "@/components/rnd/lab/image-to-video-tab:LabImageToVideoTab").props.handoff, [picture]);
  assert.deepEqual(client.runtime.navigation.at(-1).args[0], "/rnd?tab=i2v");

  opaque(tree, "@/components/rnd/lab/image-to-video-tab:LabImageToVideoTab").props.onCompare("parent-run", "child-run");
  tree = client.draw();
  assert.equal(selectedTab(tree), "Compare");
  const compare = opaque(tree, "@/components/rnd/lab/compare-tab:LabCompareTab");
  assert.deepEqual(compare.props.initialRuns, ["parent-run", "child-run"]);
  client.runtime.dispose();
});

/*
 * THE GROW GUIDE'S WORDS (2026-09-29): Train's Set hands starting words to Image → Video or the Image tab;
 * they land in that tab's box (its promptHandoff), and Text → Video's hand-off keeps its words AND seed.
 * Break-tested: the shell routing only t2v (red: the i2v box is empty).
 */
test("Train's grow guide hands its words to Image → Video's box or the Image tab's, and Text → Video still gets words and seed", async () => {
  installStorage();
  const first = await shell({ initialTab: "train", fromQuery: true });
  const start = { sha256: "c".repeat(64), ref: { filename: "c.png", subfolder: "lab/inputs", type: "output" }, width: 768, height: 1344 };
  opaque(first.draw(), "@/components/rnd/lab/train/train-tab:LabTrainTab").props.onOpenTool("i2v", { prompt: "The view arcs slowly to the left around her", picture: start });
  let tree = first.draw();
  assert.equal(selectedTab(tree), "Image → Video");
  assert.equal(opaque(tree, "@/components/rnd/lab/image-to-video-tab:LabImageToVideoTab").props.promptHandoff, "The view arcs slowly to the left around her");
  assert.deepEqual(opaque(tree, "@/components/rnd/lab/image-to-video-tab:LabImageToVideoTab").props.handoff, [start, null], "her own picture lands in the start well with the words, and no end picture is left over from an earlier draft (the starter takes, 2026-11-12)");
  first.runtime.dispose();

  const turning = await shell({ initialTab: "train", fromQuery: true });
  const end = { ...start, sha256: "d".repeat(64), ref: { filename: "d.png", subfolder: "lab/inputs", type: "output" } };
  opaque(turning.draw(), "@/components/rnd/lab/train/train-tab:LabTrainTab").props.onOpenTool("i2v", { prompt: "She stands with her back to the viewer", picture: start, endPicture: end });
  assert.deepEqual(opaque(turning.draw(), "@/components/rnd/lab/image-to-video-tab:LabImageToVideoTab").props.handoff, [start, end], "turning from facing away lands on her own full body (first and last frame)");
  turning.runtime.dispose();

  const second = await shell({ initialTab: "train", fromQuery: true });
  opaque(second.draw(), "@/components/rnd/lab/train/train-tab:LabTrainTab").props.onOpenTool("image", { prompt: "Replace the person in image 1 with the woman from image 2" });
  tree = second.draw();
  assert.equal(selectedTab(tree), "Image");
  assert.equal(opaque(tree, "@/components/rnd/lab/image-tab:LabImageTab").props.promptHandoff, "Replace the person in image 1 with the woman from image 2");
  second.runtime.dispose();

  const third = await shell({ initialTab: "train", fromQuery: true });
  opaque(third.draw(), "@/components/rnd/lab/train/train-tab:LabTrainTab").props.onOpenTool("t2v", { prompt: "hbandwidth in the rain", seed: 77 });
  tree = third.draw();
  assert.equal(selectedTab(tree), "Text → Video");
  const t2v = opaque(tree, "@/components/rnd/lab/text-to-video-tab:LabTextToVideoTab");
  assert.equal(t2v.props.promptHandoff, "hbandwidth in the rain");
  assert.equal(t2v.props.seedHandoff, 77);
  third.runtime.dispose();
});

test("a finished take handed to Ladders becomes its base, and a ladder row opens up to four takes in Compare", async () => {
  installStorage();
  const client = await shell();
  opaque(client.draw(), "@/components/rnd/lab/image-to-video-tab:LabImageToVideoTab").props.onLadder("liked-take");
  let tree = client.draw();
  assert.equal(selectedTab(tree), "Ladders");
  const ladders = opaque(tree, "@/components/rnd/lab/ladders-tab:LabLaddersTab");
  assert.deepEqual(ladders.props.baseRunIds, ["liked-take"]);
  assert.equal(ladders.props.offers, OFFERS);
  ladders.props.onBaseConsumed();
  tree = client.draw();
  assert.deepEqual(opaque(tree, "@/components/rnd/lab/ladders-tab:LabLaddersTab").props.baseRunIds, [], "the hand-off is consumed once");
  opaque(tree, "@/components/rnd/lab/ladders-tab:LabLaddersTab").props.onCompare(["c1", "a1", "c2", "a2", "extra"]);
  tree = client.draw();
  assert.equal(selectedTab(tree), "Compare");
  assert.deepEqual(opaque(tree, "@/components/rnd/lab/compare-tab:LabCompareTab").props.initialRuns, ["c1", "a1", "c2", "a2"]);
  client.runtime.dispose();
});

test("every tool has the same two-row header: where you are (with Forensics Lab as the sibling), its help one press away, the queue as a chip", async () => {
  installStorage();
  const crumb = "@/components/ui/page-crumb:PageCrumb";
  const queue = "@/components/rnd/lab/queue-drawer:LabQueueDrawer";
  const opaqueAll = (tree, component) => renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === component);
  for (const id of ["i2v", "compare", "runs", "notebook"]) {
    const client = await shell({ initialTab: id, fromQuery: true });
    let tree = client.draw();
    const tab = LAB_TABS.find((entry) => entry.id === id);
    const [header] = renderedNodes(tree, (node) => node.type === "header" && node.props["data-lab-header"] !== undefined);
    assert.ok(header, `${tab.label}: the Lab's header`);
    /* Breadcrumb: Tools / R&D / [Generation Lab | Forensics Lab | Riemann Lab] / the tool, which is the page's heading and current page. */
    const [breadcrumb] = renderedNodes(header, (node) => node.type === "nav" && node.props["aria-label"] === "Breadcrumb");
    const trail = renderedText(breadcrumb).replace(/\s+/g, " ").trim();
    assert.ok(trail.startsWith(`Tools / R&D / Generation Lab Forensics Lab Riemann Lab / ${tab.label}`), trail);
    const [heading] = renderedNodes(breadcrumb, (node) => node.type === "h1");
    assert.equal(renderedText(heading).trim(), tab.label);
    const [forensics] = renderedNodes(breadcrumb, (node) => node.type === "a" && node.props.href === "/rnd/forensics");
    assert.ok(forensics, "the sibling Forensics Lab is one press away");
    const [riemann] = renderedNodes(breadcrumb, (node) => node.type === "a" && node.props.href === "/rnd/riemann");
    assert.ok(riemann, "and so is the sibling Riemann Lab, from the same shared list");
    const [generation] = renderedNodes(breadcrumb, (node) => node.props["aria-current"] === "true");
    assert.equal(renderedText(generation).trim(), "Generation Lab", "the Generation Lab is the one open here");
    /* The sentences are contextual help, not paragraphs: absent until the "?" is pressed, then both are there. */
    assert.equal(opaqueAll(tree, crumb).length, 0, "no page crumb and blurb paragraph");
    assert.ok(!renderedText(tree).includes(tab.blurb), "the tool's sentence is not drawn inline");
    const help = renderedNodes(header, (node) => node.type === "button" && node.props["aria-label"] === `About ${tab.label}`)[0];
    assert.equal(help.props["aria-expanded"], false);
    await clickRendered(help);
    tree = client.draw();
    assert.ok(renderedText(tree).includes(tab.blurb), "pressed, the tool's sentence");
    assert.ok(renderedText(tree).includes(LAB_PAGE_BLURB), "and the Lab's");
    /* The queue is one chip in the header's first row on every tool, its rows opening under that row. */
    const chips = opaqueAll(tree, queue);
    assert.equal(chips.length, 1);
    assert.equal(chips[0].props.compact, true);
    const [row] = renderedNodes(header, (node) => Array.isArray(node.props?.children) && node.props.children.some((child) => child?.props?.component === queue));
    assert.match(row.props.className, /\brelative\b/, "the chip's positioned parent");
    if (["compare", "runs"].includes(id)) {
      const [root] = renderedNodes(tree, (node) => node.props?.["data-lab-shell"] === "compact");
      assert.ok(root && /\bpb-0\b/.test(root.props.className), `${tab.label} fits its stage: the Lab keeps no bottom padding of its own`);
    }
    client.runtime.dispose();
  }
});

test("Runs is compact and keeps its search and open take (?q=, &take=); a strip's All N → and Runs' selection reach Runs and Ladders", async () => {
  installStorage();
  const take = "3cf31d8f-f816-4ad7-be94-a649e7d2542c";
  const client = await shell({ initialTab: "runs", fromQuery: true, runs: { q: "mode:i2v seam", take } });
  let tree = client.draw();
  const crumb = "@/components/ui/page-crumb:PageCrumb";
  assert.equal(renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === crumb).length, 0, "no crumb over the browser");
  assert.ok(renderedNodes(tree, (node) => node.props?.["data-lab-shell"] === "compact").length === 1, "the shell is compact on Runs");
  let runs = opaque(tree, "@/components/rnd/lab/runs-tab:LabRunsTab");
  assert.equal(runs.props.query, "mode:i2v seam");
  assert.equal(runs.props.take, take);
  runs.props.onQueryChange("starred", true);
  runs.props.onTakeChange(null, true);
  tree = client.draw();
  runs = opaque(tree, "@/components/rnd/lab/runs-tab:LabRunsTab");
  assert.deepEqual([runs.props.query, runs.props.take], ["starred", null], "the shell holds them for the next visit");
  /* Away and back: the Runs link carries the search, never Visualize's keys. */
  assert.equal(toolLink(tree, "Runs").props.href, "/rnd?tab=runs&q=starred", "the Runs link itself is the address with its search");
  await clickRendered(toolLink(tree, "Image"));
  await clickRendered(toolLink(client.draw(), "Runs"));
  assert.deepEqual(client.runtime.navigation.at(-1).args[0], "/rnd?tab=runs&q=starred");
  /* A selection sent to Ladders: up to four bases. */
  opaque(client.draw(), "@/components/rnd/lab/runs-tab:LabRunsTab").props.onLadderMany(["a", "b", "c", "d", "e"]);
  tree = client.draw();
  assert.equal(selectedTab(tree), "Ladders");
  assert.deepEqual(opaque(tree, "@/components/rnd/lab/ladders-tab:LabLaddersTab").props.baseRunIds, ["a", "b", "c", "d"]);
  /* A ladder's "Its takes in Runs →": Runs, searching for exactly that, as a new history entry. */
  opaque(tree, "@/components/rnd/lab/ladders-tab:LabLaddersTab").props.onBrowse("ladder:9a1c0000");
  tree = client.draw();
  assert.equal(selectedTab(tree), "Runs");
  assert.equal(opaque(tree, "@/components/rnd/lab/runs-tab:LabRunsTab").props.query, "ladder:9a1c0000");
  assert.deepEqual(client.runtime.navigation.at(-1), { method: "push", args: ["/rnd?tab=runs&q=ladder:9a1c0000", { scroll: false }] });
  client.runtime.dispose();
});

test("Back and Forward show the tab the address names: after a strip's All N →, and after a tab click away from a search", async () => {
  installStorage();
  const history = installWindow("?tab=i2v");
  const client = await shell({ initialTab: "i2v", fromQuery: true });
  const runsTab = "@/components/rnd/lab/runs-tab:LabRunsTab";
  client.draw();
  await client.runtime.flushEffects();
  opaque(client.draw(), "@/components/rnd/lab/image-to-video-tab:LabImageToVideoTab").props.onBrowse("mode:i2v");
  assert.equal(selectedTab(client.draw()), "Runs");
  assert.deepEqual(client.runtime.navigation.at(-1), { method: "push", args: ["/rnd?tab=runs&q=mode:i2v", { scroll: false }] });
  history.go("?tab=i2v");
  let tree = client.draw();
  assert.equal(selectedTab(tree), "Image → Video", "Back shows the tool the address names, not Runs");
  history.go("?tab=runs&q=mode:i2v");
  tree = client.draw();
  assert.equal(selectedTab(tree), "Runs", "and Forward shows Runs again");
  assert.equal(opaque(tree, runsTab).props.query, "mode:i2v", "with its search");

  /* A search committed and a take opened on Runs (the browser pushes them), a click on Compare, then Back. */
  const take = "3cf31d8f-f816-4ad7-be94-a649e7d2542c";
  opaque(tree, runsTab).props.onQueryChange("fog", true);
  opaque(client.draw(), runsTab).props.onTakeChange(take, true);
  await clickRendered(toolLink(client.draw(), "Compare"));
  assert.equal(selectedTab(client.draw()), "Compare");
  history.go(`?tab=runs&q=fog&take=${take}`);
  tree = client.draw();
  assert.equal(selectedTab(tree), "Runs", "Back from Compare shows Runs, as the address says");
  assert.deepEqual([opaque(tree, runsTab).props.query, opaque(tree, runsTab).props.take], ["fog", take]);
  history.go("?tab=runs");
  tree = client.draw();
  assert.deepEqual([opaque(tree, runsTab).props.query, opaque(tree, runsTab).props.take], ["", null], "an address without q or take clears them");
  history.go("");
  assert.equal(selectedTab(client.draw()), "Image → Video", "an address with no tab shows the tab the Lab opened on");
  /* A Visualize address: its take, or its mode and view, as the address names them. */
  const viz = "@/components/rnd/lab/viz/visualize-lazy:LabVisualizeTabLazy";
  history.go(`?tab=visualize&run=${take}`);
  tree = client.draw();
  assert.equal(selectedTab(tree), "Visualize");
  assert.deepEqual([opaque(tree, viz).props.initialRunId, opaque(tree, viz).props.mode], [take, "take"]);
  history.go("?tab=visualize&mode=machine&view=pool");
  tree = client.draw();
  assert.deepEqual([opaque(tree, viz).props.mode, opaque(tree, viz).props.machineView], ["machine", "pool"], "Machine mode's Pool, as the address says");
  client.runtime.dispose();
});

test("Open in Runs opens the take in the whole Lab, not inside the search Runs last held", async () => {
  installStorage();
  const take = "d31818a9-0000-4000-8000-000000000001";
  const client = await shell({ initialTab: "runs", fromQuery: true, runs: { q: "pkg:klein", take: null } });
  await clickRendered(toolLink(client.draw(), "Image → Video"));
  opaque(client.draw(), "@/components/rnd/lab/image-to-video-tab:LabImageToVideoTab").props.onOpenRun(take);
  const tree = client.draw();
  assert.equal(selectedTab(tree), "Runs");
  const runs = opaque(tree, "@/components/rnd/lab/runs-tab:LabRunsTab");
  assert.deepEqual([runs.props.query, runs.props.take], ["", take], "the search is cleared, so the grid holds the take");
  assert.deepEqual(client.runtime.navigation.at(-1), { method: "replace", args: [`/rnd?tab=runs&take=${take}`, { scroll: false }] });
  client.runtime.dispose();
});

test("Train exact checkpoint handoff reaches Text→Video and is consumed once without inventing prompt or seed",async()=>{
  installStorage();const client=await shell({initialTab:"train",fromQuery:true});
  try{
    const handoff={adapterSha256:"ab".repeat(32),adapterStrength:1};
    opaque(client.draw(),"@/components/rnd/lab/train/train-tab:LabTrainTab").props.onOpenTool("t2v",handoff);
    const view=opaque(client.draw(),"@/components/rnd/lab/text-to-video-tab:LabTextToVideoTab");
    assert.deepEqual(view.props.adapterHandoff,handoff);assert.equal(view.props.promptHandoff,null);assert.equal(view.props.seedHandoff,null);
    view.props.onAdapterHandoffConsumed();
    assert.equal(opaque(client.draw(),"@/components/rnd/lab/text-to-video-tab:LabTextToVideoTab").props.adapterHandoff,null);
  }finally{client.runtime.dispose();}
});
test("Train Judge comparison opens the existing Compare workspace with the exact selected Run IDs",async()=>{
  installStorage();const client=await shell({initialTab:"train",fromQuery:true});
  try{
    const runIds=["baseline-run","candidate-run"];
    opaque(client.draw(),"@/components/rnd/lab/train/train-tab:LabTrainTab").props.onOpenTool("compare",{runIds});
    assert.deepEqual(opaque(client.draw(),"@/components/rnd/lab/compare-tab:LabCompareTab").props.initialRuns,runIds);
  }finally{client.runtime.dispose();}
});

/*
 * A FIRST VISIT (owner, 2026-11-15: "brand new users are able to easily do everything"). The "New here?" guide is
 * read from this browser's memory after mount, so the server's markup never depends on it; Got it is remembered
 * inside try/catch like the last tab, and the chip in the header's first row opens it again. Break-tested: with the
 * remembering write removed, the second visit shows the guide again (red); with the memory read on the first render,
 * the first assertion (nothing before mount) is red.
 */
const guideRegion = (tree) => renderedNodes(tree, (node) => node.props?.["data-lab-guide"] !== undefined)[0] ?? null;
const guideChip = (tree) => renderedButton(tree, "New here?");

test("a first visit is shown the New here? guide: what each group is for and three places to start; Got it is remembered, and New here? opens it again", async () => {
  const storage = installStorage();
  const first = await shell();
  const { LAB_GUIDE_STORAGE_KEY } = await first.runtime.load("@/components/rnd/lab/lab-shell");
  let tree = first.draw();
  assert.equal(guideRegion(tree), null, "nothing before mount: the server cannot know this browser's memory");
  assert.equal(guideChip(tree).props["aria-expanded"], false);
  await first.runtime.flushEffects();
  tree = first.draw();
  const guide = guideRegion(tree);
  assert.ok(guide, "a browser that never dismissed it is shown the guide");
  assert.equal(guideChip(tree).props["aria-expanded"], true);
  assert.equal(guideChip(tree).props["aria-controls"], guide.props.id);
  const words = renderedText(guide).replace(/\s+/g, " ");
  for (const group of LAB_TAB_GROUPS) assert.ok(words.includes(group.label), `it says what ${group.label} is for`);
  assert.match(words, /Runs holds everything you made/);
  assert.match(words, /Train teaches the Lab a character/);
  /* One line until asked (2026-12-10): what each group is for is in the page, hidden, and one press shows it. */
  const groups = () => renderedNodes(first.draw(), (node) => node.props?.id === "lab-guide-groups")[0];
  assert.equal(groups().props.hidden, true, "the groups' words wait behind a press, so the guide is one line");
  await clickRendered(renderedButton(tree, "What is each group for?"));
  assert.equal(groups().props.hidden, false, "and that press shows them");
  tree = first.draw();
  /* The three starts are tool switches, as the tool row's links are: the address and the open tool follow. */
  await clickRendered(renderedButton(tree, "Animate a picture in Image → Video"));
  assert.equal(selectedTab(first.draw()), "Image → Video");
  await clickRendered(renderedButton(first.draw(), "Write a shot in Text → Video"));
  assert.equal(selectedTab(first.draw()), "Text → Video");
  await clickRendered(renderedButton(first.draw(), "Make a picture in Image"));
  assert.equal(selectedTab(first.draw()), "Image");
  assert.deepEqual(first.runtime.navigation.at(-1), { method: "replace", args: ["/rnd?tab=image", { scroll: false }] });
  assert.ok(guideRegion(first.draw()), "choosing a start leaves the guide up until it is dismissed");
  await clickRendered(renderedButton(first.draw(), "Got it"));
  assert.equal(guideRegion(first.draw()), null, "Got it closes it");
  assert.deepEqual(storage.writes.at(-1), [LAB_GUIDE_STORAGE_KEY, "dismissed"], "and this browser remembers");
  first.runtime.dispose();

  const next = await shell();
  next.draw();
  await next.runtime.flushEffects();
  tree = next.draw();
  assert.equal(guideRegion(tree), null, "the next visit opens straight onto the tool");
  assert.equal(guideChip(tree).props["aria-expanded"], false);
  await clickRendered(guideChip(tree));
  assert.ok(guideRegion(next.draw()), "New here? opens it again");
  await clickRendered(guideChip(next.draw()));
  assert.equal(guideRegion(next.draw()), null, "and closes it");
  next.runtime.dispose();
});

test("blocked storage costs only the guide's memory: it is shown, Got it closes it for this visit, and the page works", async () => {
  installStorage({}, { throws: true });
  const client = await shell();
  client.draw();
  await client.runtime.flushEffects();
  assert.ok(guideRegion(client.draw()), "a store that cannot be read is a browser that has not dismissed it");
  await clickRendered(renderedButton(client.draw(), "Got it"));
  assert.equal(guideRegion(client.draw()), null);
  await clickRendered(toolLink(client.draw(), "Engines"));
  assert.equal(selectedTab(client.draw()), "Engines");
  client.runtime.dispose();
});

test("the guide does not open by itself over a tool fitted to the window (Compare, Runs, Train); New here? still opens it there", async () => {
  installStorage();
  for (const id of ["compare", "runs", "train"]) {
    const client = await shell({ initialTab: id, fromQuery: true });
    client.draw();
    await client.runtime.flushEffects();
    let tree = client.draw();
    assert.equal(guideRegion(tree), null, `${id}: its stage keeps the rows it is fitted to`);
    await clickRendered(guideChip(tree));
    tree = client.draw();
    assert.ok(guideRegion(tree), `${id}: asked for, it opens`);
    client.runtime.dispose();
  }
});

async function tailwindDesignSystem() {
  const root = process.cwd();
  const { __unstable__loadDesignSystem } = await import(pathToFileURL(path.join(root, "node_modules/@tailwindcss/node/dist/index.mjs")).href);
  return __unstable__loadDesignSystem(readFileSync(path.join(root, "app/globals.css"), "utf8"), { base: root });
}

test("every tool says what it is for in plain words while its link is hovered or keyboard-focused, read with the link, and its ? leads with it", async () => {
  installStorage();
  const client = await shell();
  const { LAB_TAB_PURPOSE } = await client.runtime.load("@/components/rnd/lab/lab-shell");
  let tree = client.draw();
  const nav = toolNav(tree);
  assert.equal(renderedNodes(nav, (node) => node.props?.role === "tooltip").length, LAB_TAB_IDS.length, "one per tool");
  const shownOn = new Set();
  for (const tab of LAB_TABS) {
    const link = toolLink(tree, tab.label);
    const about = link.props["aria-describedby"];
    const [tip] = renderedNodes(nav, (node) => node.props?.id === about);
    assert.ok(about && tip, `${tab.label}: its link is described by its purpose`);
    assert.equal(tip.props.role, "tooltip");
    assert.equal(renderedText(tip).replace(/\s+/g, " ").trim(), `${tab.label}: ${LAB_TAB_PURPOSE[tab.id]}`);
    assert.notEqual(LAB_TAB_PURPOSE[tab.id], tab.blurb, "plain words, not the tool's technical sentence");
    assert.equal(link.props.title, undefined, "no second, native tooltip over it");
    /* Hidden until its own link is hovered or keyboard-focused (never by a click's focus), over the page, not a row. */
    const classes = tip.props.className.split(/\s+/);
    assert.ok(classes.includes("hidden") && classes.includes("absolute"), tip.props.className);
    for (const word of classes.filter((entry) => entry.startsWith("peer-"))) shownOn.add(word);
    assert.ok(link.props.className.split(/\s+/).includes("peer/tool"), "the link is the peer that shows it");
  }
  assert.deepEqual([...shownOn].sort(), ["peer-focus-visible/tool:block", "peer-hover/tool:block"]);
  /* Tailwind compiles a class it cannot resolve to nothing, silently: both variants must be real CSS. */
  const css = (await tailwindDesignSystem()).candidatesToCss([...shownOn].sort());
  assert.match(css[0] ?? "", /:focus-visible[\s\S]*display: block/, "keyboard focus shows it");
  assert.match(css[1] ?? "", /:hover[\s\S]*display: block/, "hover shows it");

  /* The "?" beside the tool's name: the plain line first, then the tool's exact sentence and the Lab's. */
  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-label"] === "About Image → Video")[0]);
  tree = client.draw();
  const [note] = renderedNodes(tree, (node) => node.props?.role === "note");
  const said = renderedText(note).replace(/\s+/g, " ");
  assert.ok(said.indexOf(LAB_TAB_PURPOSE.i2v) >= 0 && said.indexOf(LAB_TAB_PURPOSE.i2v) < said.indexOf(LAB_TABS.find((entry) => entry.id === "i2v").blurb));
  client.runtime.dispose();
});
