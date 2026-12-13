/**
 * THE PROJECT HEADER FOLDS (owner, 2026-11-22: "we should be able to collapse this section anytime yeah? gives back more
 * real estate if needed"). On Edit at 1920×1080 the hero and the reel took about 300px above the cut.
 *
 * Held here, mounted in the workspace with its real hero, reel, bar and keys:
 *   1. the header folds into one slim bar and opens again: folded, the bar carries the project's title, the seven stages,
 *      Director | Advanced, Add shot, Project settings, Editor mode, the key list and the way back, and each one works;
 *   2. the choice is kept in this browser under one key, across reloads, stages and projects, and a restore is not
 *      animated;
 *   3. storage that refuses (a throwing getter, throwing reads and writes) leaves the header expanded and the fold
 *      working for this visit;
 *   4. folded, the stepper still moves the workspace, its frames lit and checked as the reel's are, and H folds and
 *      opens it (never while typing);
 *   5. the folded bar is the same on every stage, and so is the page around it;
 *   6. the change is animated only on the artist's press: the leaving hero stays drawn, inert and hidden from assistive
 *      tech, until its transition ends; under reduced motion it changes at once.
 * Nothing here writes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";

const STAGES = ["Brief", "Look", "References", "Board", "Still", "Motion", "Edit"];
const KEY = "zb-workspace-header";
const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const classes = (node) => String(node?.props.className ?? "").split(/\s+/).filter(Boolean);
const project = (extra = {}) => ({ ...mkProject([mkShot({ id: "s1", index: 1, label: "Arrival" })]), castPolicy: "none", name: "Deep Core", ...extra });

const hero = (tree) => renderedNodes(tree, (node) => node.type === "header" && node.props["data-workspace-hero"] !== undefined)[0];
const bar = (tree) => renderedNodes(tree, (node) => node.props["data-workspace-bar"] !== undefined)[0];
const reels = (tree) => renderedNodes(tree, (node) => node.type === "nav" && node.props["aria-label"] === "Production stages");
const main = (tree) => renderedNodes(tree, (node) => node.type === "main")[0];
const slot = (tree) => renderedNodes(tree, (node) => node.props["data-workspace-head-slot"] !== undefined)[0];
const stageOf = (tree) => renderedNodes(tree, (node) => node.props["data-stage"])[0]?.props["data-stage"];
/** The one button an artist reaches by this name: its aria-label, else its words. */
function control(tree, name) {
  const found = renderedNodes(tree, (node) => node.type === "button" && (node.props["aria-label"] ?? flat(node)) === name);
  assert.equal(found.length, 1, `one ${JSON.stringify(name)} button, saw ${found.length}`);
  return found[0];
}
const frames = (nav) => renderedNodes(nav, (node) => node.type === "button");
/** A control as the artist meets it: its name, its look and whether it presses. */
const controlsOf = (node) => renderedNodes(node, (child) => child.type === "button")
  .map((child) => ({ name: child.props["aria-label"] ?? flat(child), className: child.props.className, disabled: !!child.props.disabled }));

/**
 * One browser this test owns: its address, its storage (or storage that refuses: `refuse` is "getter" or "calls"), its
 * reduced-motion answer and every keydown listener; reads are answered and a write is recorded. `mount` opens the
 * workspace in it, as a page load does, after letting the previous page go.
 */
async function browser(context, { values = new Map() } = {}) {
  context.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const settings = { refuse: null, reduced: true };
  const oldWindow = globalThis.window, listeners = [], location = { search: "" };
  const storage = { getItem: (key) => { if (settings.refuse === "calls") throw new Error("storage denied"); return values.get(key) ?? null; },
    setItem: (key, value) => { if (settings.refuse === "calls") throw new Error("storage denied"); values.set(key, String(value)); } };
  const win = { location, history: { state: null, replaceState(_state, _title, url) { location.search = url.includes("?") ? `?${url.split("?")[1]}` : ""; } },
    addEventListener(name, fn) { listeners.push([name, fn]); }, removeEventListener(name, fn) { const at = listeners.findIndex((row) => row[0] === name && row[1] === fn); if (at >= 0) listeners.splice(at, 1); },
    matchMedia: (query) => ({ matches: /prefers-reduced-motion: reduce/.test(query) ? settings.reduced : false }),
    scrollY: 0, scrollTo(options) { scrolls.push(options); win.scrollY = options.top; } };
  const scrolls = [];
  Object.defineProperty(win, "localStorage", { get() { if (settings.refuse === "getter") throw new Error("SecurityError: the operation is insecure"); return storage; } });
  globalThis.window = win;
  /* The document: <html>'s marks (the no-flash script's), what is focused, and its own listeners (a menu's Esc). */
  const oldDocument = globalThis.document, focus = [], docListeners = [];
  const doc = { documentElement: { dataset: {} }, getElementById: () => null, querySelector: (selector) => ({ focus: (options) => focus.push({ selector, options }) }),
    addEventListener(name, fn) { docListeners.push([name, fn]); }, removeEventListener(name, fn) { const at = docListeners.findIndex((row) => row[0] === name && row[1] === fn); if (at >= 0) docListeners.splice(at, 1); } };
  globalThis.document = doc;
  const writes = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    if ((init.method ?? "GET") !== "GET") { writes.push(`${init.method} ${url}`); return Response.json({ error: "no writes here" }, { status: 400 }); }
    return String(url).endsWith("/active-work") ? Response.json({ shots: [] }) : Response.json({ error: "not in this test" }, { status: 404 });
  });
  let runtime = null;
  context.after(() => {
    runtime?.dispose();
    if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
    if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument;
  });
  async function mount({ search = "?stage=still&shot=s1", initial = project(), refuse = null, reduced = true } = {}) {
    runtime?.dispose();
    Object.assign(settings, { refuse, reduced });
    location.search = search;
    runtime = await componentRuntime({ mountEffects: true });
    const own = runtime;
    const { ProjectWorkspace } = await own.load("@/components/project-workspace");
    const draw = () => own.render(ProjectWorkspace, { initialProject: initial, ltxWorkflowPackages: {} });
    const settle = async () => { for (let pass = 0; pass < 3; pass += 1) { draw(); await own.flushEffects(); } return draw(); };
    /* As React does: the press, the render it causes, then that render's effects, then what they changed. */
    const press = async (key, target = { tagName: "BODY" }) => { for (const [name, fn] of [...listeners]) if (name === "keydown") fn({ key, target, preventDefault() {} }); draw(); await own.flushEffects(); return draw(); };
    const click = async (button) => { await clickRendered(button); draw(); await own.flushEffects(); return draw(); };
    return { draw, settle, press, click, first: draw() };
  }
  const docKey = (key) => { for (const [name, fn] of [...docListeners]) if (name === "keydown") fn({ key }); };
  return { mount, values, location, writes, scrolls, scroll: (y) => { win.scrollY = y; }, focus, html: doc.documentElement, docKey };
}

test("the header folds into one slim bar and opens again; folded, the bar carries the title, the seven stages, the header's actions and the way back, and each one works", async (context) => {
  const page = await browser(context);
  const ws = await page.mount();
  let tree = await ws.settle();
  assert.ok(hero(tree), "expanded: the hero");
  assert.equal(bar(tree), undefined, "and no bar");
  assert.equal(reels(tree).length, 1);
  assert.equal(reels(tree)[0].props["data-compact"], undefined, "the full reel");
  assert.equal(main(tree).props["data-workspace-header"], "expanded");
  assert.ok(classes(main(tree)).includes("[--stage-nav-h:4rem]"), "the reel's own pinned height");
  const fold = control(hero(tree), "Collapse the project header");
  assert.equal(fold.props["aria-expanded"], true);
  assert.match(fold.props.title, /\(H\)/, "its key is named where it is pressed");
  const statuses = frames(reels(tree)[0]).map((node) => node.props["data-status"]);

  tree = await ws.click(fold);
  assert.deepEqual(page.focus, [{ selector: "[data-workspace-bar] [data-head-toggle]", options: { preventScroll: true } }], "focus follows the press to the bar's chevron, since the one pressed has left");
  assert.equal(page.html.dataset.zbWsHead, "collapsed", "<html> carries the choice the no-flash script reads");
  assert.equal(hero(tree), undefined, "folded: the hero is gone");
  assert.ok(classes(slot(tree)).includes("grid-rows-[0fr]"), "its slot is closed");
  const folded = bar(tree);
  assert.ok(folded, "the slim bar is drawn");
  assert.equal(folded.type, "header");
  assert.equal(main(tree).props["data-workspace-header"], "collapsed");
  assert.ok(classes(main(tree)).includes("[--stage-nav-h:3rem]") && !classes(main(tree)).includes("[--stage-nav-h:4rem]"), "the bar's 3rem is the pinned height, so what pins below sits under it");
  assert.ok(classes(folded).includes("md:h-(--stage-nav-h)") && classes(folded).includes("md:sticky") && classes(folded).includes("md:top-(--header-h)"), "the bar pins where the reel pins, at that height");

  const titles = renderedNodes(tree, (node) => node.type === "h1");
  assert.equal(titles.length, 1, "one page title");
  assert.equal(flat(titles[0]), "Deep Core");
  assert.ok(renderedNodes(folded, (node) => node === titles[0]).length === 1, "and it is the bar's");
  assert.equal(reels(tree).length, 1, "one stepper");
  const stepper = reels(folded)[0];
  assert.ok(stepper, "the stepper is in the bar");
  assert.equal(stepper.props["data-compact"], "");
  assert.deepEqual(frames(stepper).map(flat), STAGES, "the seven stages by name");
  assert.equal(renderedNodes(stepper, (node) => node.props["data-step"] !== undefined).length, 7, "each with its numbered node");
  assert.equal(control(stepper, "Still").props["aria-current"], "step", "the stage on is lit");
  assert.deepEqual(frames(stepper).map((node) => node.props["data-status"]), statuses, "done and next as the reel reads them, checkmarks kept");

  const names = controlsOf(folded).map((row) => row.name).filter((name) => !STAGES.includes(name));
  assert.deepEqual(names, ["Director", "Advanced", "More project actions", "Add shot", "Project settings", "Open Editor mode", "Keyboard shortcuts", "Expand the project header"]);
  assert.equal(renderedNodes(folded, (node) => node.props.role === "group" && node.props["aria-label"] === "Workspace mode").length, 1, "Director | Advanced");

  /* Every control in it does what it does in the hero. */
  tree = await ws.click(control(bar(tree), "Project settings"));
  assert.match(flat(tree), /Video size/, "Project settings opens the project's defaults");
  assert.equal(flat(control(bar(tree), "Close settings")), "Close settings");
  tree = await ws.click(control(bar(tree), "Keyboard shortcuts"));
  assert.equal(renderedNodes(tree, (node) => node.props.role === "dialog" && node.props["aria-label"] === "Keyboard shortcuts").length, 1, "? lists the keys");
  assert.ok(renderedNodes(tree, (node) => node.props["data-shortcut"] === "header").length === 1, "H is in that list");
  tree = await ws.click(control(bar(tree), "Keyboard shortcuts"));
  tree = await ws.click(control(bar(tree), "Open Editor mode"));
  assert.equal(renderedNodes(tree, (node) => node.props.component === "@/components/editor/editor-mode-layer:EditorModeLayer").length, 1, "Editor mode opens from the bar on Still");
  assert.match(page.location.search, /editor=1/);
  tree = await ws.press("Escape");
  const more = control(bar(tree), "More project actions");
  assert.equal(more.props["aria-expanded"], false);
  tree = await ws.click(more);
  assert.equal(control(bar(tree), "More project actions").props["aria-expanded"], true, "More opens the folded actions where the bar is narrow");
  assert.ok(!classes(renderedNodes(tree, (node) => node.props.id === "workspace-bar-actions")[0]).includes("hidden"));
  page.docKey("Escape");
  await new Promise((resolve) => setImmediate(resolve));
  tree = ws.draw();
  assert.equal(control(bar(tree), "More project actions").props["aria-expanded"], false, "Esc closes it");
  assert.ok(classes(renderedNodes(tree, (node) => node.props.id === "workspace-bar-actions")[0]).includes("hidden"));
  tree = await ws.click(control(bar(tree), "Advanced"));
  assert.equal(control(bar(tree), "Advanced").props["aria-pressed"], true, "Director | Advanced switches from the bar");
  assert.equal(renderedNodes(tree, (node) => node.type === "aside" && node.props["aria-label"] === "Production rail").length, 1);
  tree = await ws.click(control(bar(tree), "Director"));

  assert.deepEqual(page.scrolls, [], "folding leaves the page where it is");
  const expand = control(bar(tree), "Expand the project header");
  assert.equal(expand.props["aria-expanded"], false);
  page.scroll(900);
  tree = await ws.click(expand);
  assert.deepEqual(page.scrolls, [{ top: 0, behavior: "auto" }], "opened from a scrolled page, the page returns to its top so the header is on screen (at once under reduced motion)");
  assert.equal(page.focus.at(-1).selector, "[data-workspace-hero] [data-head-toggle]", "and focus follows to the hero's chevron");
  assert.equal(page.html.dataset.zbWsHead, "expanded");
  assert.ok(hero(tree), "opened: the hero again");
  assert.equal(bar(tree), undefined);
  assert.equal(reels(tree)[0].props["data-compact"], undefined, "and the full reel");
  assert.ok(classes(slot(tree)).includes("grid-rows-[1fr]"));
  assert.ok(classes(main(tree)).includes("[--stage-nav-h:4rem]"));
  assert.deepEqual(page.writes, [], "folding and every press here wrote nothing");
});

test("the choice is kept in this browser under one key, across reloads and projects, and a restore is drawn folded at once, not animated", async (context) => {
  const page = await browser(context);
  const { values } = page;
  let ws = await page.mount();
  let tree = await ws.settle();
  assert.equal(values.get(KEY), undefined, "nothing is kept until the artist chooses");
  tree = await ws.click(control(hero(tree), "Collapse the project header"));
  assert.equal(values.get(KEY), "collapsed", "kept under its one key");

  /* A reload: before the choice is read the page is the server's (expanded, marked pending); then the bar, unanimated. */
  ws = await page.mount({ search: "?stage=edit", reduced: false });
  assert.equal(main(ws.first).props["data-ws-head-pending"], "", "the first render is the server's page, marked until the choice is read");
  assert.ok(hero(ws.first));
  tree = await ws.settle();
  assert.equal(main(tree).props["data-ws-head-pending"], undefined, "read");
  assert.ok(bar(tree), "folded after a reload, on another stage");
  assert.equal(hero(tree), undefined, "no hero is drawn to fold away");
  assert.ok(!classes(bar(tree)).includes("zb-ws-swap-in") && !classes(main(tree)).includes("zb-ws-head"), "a restore does not fade or ease");
  assert.ok(!classes(slot(tree)).some((name) => name.startsWith("transition")), "nor does the slot");

  /* Another project, the same viewer: the same choice. */
  ws = await page.mount({ initial: project({ id: "other", name: "Four Seasons" }) });
  tree = await ws.settle();
  assert.ok(bar(tree), "the choice is the viewer's, not one project's");
  assert.equal(flat(renderedNodes(bar(tree), (node) => node.type === "h1")[0]), "Four Seasons");
  tree = await ws.click(control(bar(tree), "Expand the project header"));
  assert.equal(values.get(KEY), "expanded");

  ws = await page.mount();
  tree = await ws.settle();
  assert.ok(hero(tree) && !bar(tree), "opened again after a reload");
});

test("storage that refuses leaves the header expanded and the fold working for this visit", async (context) => {
  const page = await browser(context, { values: new Map([[KEY, "collapsed"]]) });
  for (const refuse of ["getter", "calls"]) {
    const ws = await page.mount({ refuse });
    let tree = await ws.settle();
    assert.ok(hero(tree), `${refuse}: expanded by default`);
    assert.equal(main(tree).props["data-ws-head-pending"], undefined, `${refuse}: the choice counts as read`);
    tree = await ws.click(control(hero(tree), "Collapse the project header"));
    assert.ok(bar(tree) && !hero(tree), `${refuse}: it still folds`);
    tree = await ws.press("h");
    assert.ok(hero(tree) && !bar(tree), `${refuse}: and opens`);
  }
  assert.equal(page.values.get(KEY), "collapsed", "a refused store is left as it was");
});

test("folded, the stepper still moves the workspace, and H folds and opens the header, never while typing", async (context) => {
  const page = await browser(context);
  const ws = await page.mount();
  let tree = await ws.settle();
  tree = await ws.press("h");
  assert.ok(bar(tree), "H folds it");
  for (const label of ["Board", "Edit", "Brief", "Still"]) {
    tree = await ws.click(control(reels(bar(tree))[0], label));
    assert.equal(stageOf(tree), label.toLowerCase(), `${label}: the stage opens from the folded stepper`);
    assert.equal(control(reels(bar(tree))[0], label).props["aria-current"], "step", `${label}: lit`);
    assert.match(page.location.search, new RegExp(`stage=${label.toLowerCase()}`), `${label}: and the address says so`);
    assert.ok(bar(tree), `${label}: still folded`);
  }
  tree = await ws.press("h", { tagName: "INPUT" });
  assert.ok(bar(tree), "typing an H folds nothing");
  tree = await ws.press("h");
  assert.ok(hero(tree) && !bar(tree), "H opens it");
  assert.deepEqual(page.focus, [], "a key moves no focus: the artist's focus stays where it was");
  assert.deepEqual(page.writes, []);
});

test("the folded bar is the same on every stage, and so is the page around it", async (context) => {
  const page = await browser(context);
  /* No Shot yet, so Motion draws its empty room rather than a shot's motion controls against installed packages. */
  const ws = await page.mount({ search: "?stage=brief", initial: project({ shots: [] }) });
  let tree = await ws.settle();
  tree = await ws.click(control(hero(tree), "Collapse the project header"));
  const seen = [];
  for (const label of STAGES) {
    tree = await ws.click(control(reels(bar(tree))[0], label));
    assert.equal(stageOf(tree), label.toLowerCase());
    seen.push({ label, bar: bar(tree), main: main(tree), slot: slot(tree), hero: hero(tree), reels: reels(tree) });
  }
  const brief = seen[0];
  for (const stage of seen) {
    assert.ok(stage.bar, `${stage.label}: folded`);
    assert.equal(stage.hero, undefined, `${stage.label}: no hero`);
    assert.equal(stage.reels.length, 1, `${stage.label}: one stepper, the bar's`);
    assert.equal(stage.bar.props.className, brief.bar.props.className, `${stage.label}: the bar laid out as on Brief`);
    assert.deepEqual(controlsOf(stage.bar).filter((row) => !STAGES.includes(row.name)).map(({ name, className }) => ({ name, className })),
      controlsOf(brief.bar).filter((row) => !STAGES.includes(row.name)).map(({ name, className }) => ({ name, className })), `${stage.label}: the same actions, in the same order, at the same size`);
    assert.equal(stage.reels[0].props.className, brief.reels[0].props.className, `${stage.label}: the same stepper`);
    assert.deepEqual(frames(stage.reels[0]).map(flat), STAGES, `${stage.label}: the seven frames`);
    assert.equal(stage.main.props.className, brief.main.props.className, `${stage.label}: the page around it as on Brief`);
    assert.equal(stage.slot.props.className, brief.slot.props.className, `${stage.label}: the hero's slot closed as on Brief`);
  }
  /* Opened on Edit, it is open on every stage. */
  tree = await ws.click(control(bar(tree), "Expand the project header"));
  for (const label of ["Brief", "Board", "Motion"]) {
    tree = await ws.click(control(reels(tree)[0], label));
    assert.ok(hero(tree) && !bar(tree), `${label}: open, as chosen on Edit`);
  }
});

test("the change is animated only on the artist's press: the leaving hero stays drawn, inert, until its transition ends; reduced motion changes it at once", async (context) => {
  const reader = await componentRuntime();
  const { WORKSPACE_HEAD_MOTION_MS } = await reader.load("@/components/workspace/use-workspace-head");
  reader.dispose();
  assert.ok(WORKSPACE_HEAD_MOTION_MS >= 300, "the hero is held at least as long as its own 300ms transition");
  const page = await browser(context);
  const ws = await page.mount({ reduced: false });
  let tree = await ws.settle();
  tree = await ws.click(control(hero(tree), "Collapse the project header"));
  const leaving = renderedNodes(slot(tree), (node) => node.props.inert === true)[0];
  assert.ok(leaving, "while it folds the hero is still drawn, and cannot be pressed");
  assert.equal(leaving.props["aria-hidden"], true, "nor read");
  assert.ok(renderedNodes(leaving, (node) => node.props["data-workspace-hero"] !== undefined).length === 1);
  assert.ok(classes(leaving).includes("overflow-hidden") && classes(leaving).includes("opacity-0"), "it closes and fades under the slot's edge");
  assert.ok(classes(slot(tree)).includes("grid-rows-[0fr]") && classes(slot(tree)).includes("transition-[grid-template-rows]"), "the slot's height eases closed");
  assert.ok(classes(slot(tree)).includes("motion-reduce:transition-none"), "and stays still under reduced motion");
  assert.ok(classes(bar(tree)).includes("zb-ws-swap-in") && classes(main(tree)).includes("zb-ws-head"), "the bar fades in and the pinned height eases");
  context.mock.timers.tick(WORKSPACE_HEAD_MOTION_MS);
  tree = ws.draw();
  assert.equal(hero(tree), undefined, "once closed, the hero is let go");
  assert.equal(renderedNodes(tree, (node) => node.props.inert === true).length, 0);

  tree = await ws.click(control(bar(tree), "Expand the project header"));
  const opening = renderedNodes(slot(tree), (node) => node.props["data-workspace-hero"] !== undefined)[0];
  assert.ok(opening, "opening: the hero is drawn at once");
  assert.equal(renderedNodes(slot(tree), (node) => node.props.inert === true).length, 0, "and can be pressed");
  const inner = [slot(tree).props.children].flat(Infinity).find((child) => child && typeof child === "object");
  assert.ok(classes(inner).includes("overflow-hidden"), "revealed as the slot opens");
  context.mock.timers.tick(WORKSPACE_HEAD_MOTION_MS);
  tree = ws.draw();
  const settled = [slot(tree).props.children].flat(Infinity).find((child) => child && typeof child === "object");
  assert.ok(!classes(settled).includes("overflow-hidden"), "and unclipped once open, so the header's menus can fall past it");

  /* Reduced motion: no leaving hero, at once. */
  const still = await page.mount({ reduced: true });
  tree = await still.settle();
  tree = await still.click(control(hero(tree), "Collapse the project header"));
  assert.equal(hero(tree), undefined, "reduced motion: folded at once");
  assert.equal(renderedNodes(tree, (node) => node.props.inert === true).length, 0);
});
