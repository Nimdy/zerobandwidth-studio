/**
 * THE STUDIO GUIDE STAYS TRUE TO THE STUDIO (/docs, 2026-11-22).
 *
 * A user guide is a list of claims about other files, and every one of them rots the day its file changes. These
 * tests read the guide's data (lib/docs/studio-guide.ts) against the owners of what it claims, imported rather than
 * copied: the app's pages on disk, the workspace's stage registry, the Lab's tab registry and the one shortcut table
 * with the handlers that answer it. A new page, stage, Lab tool or key binding that the guide does not match fails
 * here, and so does a guide link to a page that is gone.
 *
 * /docs/api is the one link allowed without a page behind it: the API reference is built beside this guide and lands
 * with it at integration.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { GUIDE_API_HREF, STUDIO_GUIDE, guideAnchors, guideHrefs, searchGuide } from "@/lib/docs/studio-guide";
import { ARTIST_STAGES } from "@/lib/projects/artist-workspace-stage";
import { LAB_TABS, labTabFromQuery } from "@/lib/lab/lab-tabs";
import { CANVAS_TABS } from "@/lib/projects/resource-kinds";
import { SHORTCUTS, SHORTCUT_CONTEXTS, shortcutFor } from "@/lib/projects/workspace-shortcuts";
import { FILM_PATH } from "@/lib/director/film-next-step";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
/* Links the guide may carry before their page exists in this tree, each with why. */
const EXPECTED_AT_INTEGRATION = new Map([[GUIDE_API_HREF, "the API reference, built beside the guide in app/docs/api"]]);
const entries = STUDIO_GUIDE.flatMap((section) => section.entries);

/** The page file that serves an app path, or null. Route groups and dynamic segments are not linked by the guide. */
function pageFor(route) {
  const file = path.join(ROOT, "app", route === "/" ? "" : route.slice(1), "page.tsx");
  return existsSync(file) ? file : null;
}

test("every link in the guide opens a page that exists, at a tab and an anchor that exist", () => {
  const hrefs = guideHrefs();
  assert.ok(hrefs.length >= 20, `the guide links its rooms and tools; found ${hrefs.length}`);
  const anchors = new Set(guideAnchors());
  const problems = [];
  for (const href of hrefs) {
    if (!href.startsWith("/") || href.startsWith("//")) { problems.push(`${href}: not an in-app link`); continue; }
    const url = new URL(href, "http://studio.invalid");
    const route = url.pathname;
    if (EXPECTED_AT_INTEGRATION.has(route)) {
      assert.equal(url.search + url.hash, "", `${href}: ${EXPECTED_AT_INTEGRATION.get(route)} is linked bare`);
      continue;
    }
    if (!pageFor(route)) problems.push(`${href}: app${route}/page.tsx does not exist`);
    for (const [name, value] of url.searchParams) {
      if (route === "/rnd" && name === "tab" && labTabFromQuery(value)) continue;
      if (route === "/canvas" && name === "tab" && CANVAS_TABS.some((tab) => tab.id === value)) continue;
      problems.push(`${href}: ${route} does not read ?${name}=${value}`);
    }
    if (url.hash && !(route === "/docs" && anchors.has(url.hash.slice(1)))) problems.push(`${href}: no anchor ${url.hash} on that page`);
  }
  assert.deepEqual(problems, [], "a guide link must land somewhere real");
});

test("the expected-at-integration link is the API reference and nothing else", () => {
  assert.equal(GUIDE_API_HREF, "/docs/api");
  assert.ok(guideHrefs().includes(GUIDE_API_HREF), "the guide links the API reference");
  assert.deepEqual([...EXPECTED_AT_INTEGRATION.keys()], [GUIDE_API_HREF]);
});

test("every anchor on the page is unique, so a deep link lands in one place", () => {
  const anchors = guideAnchors();
  const doubled = anchors.filter((id, index) => anchors.indexOf(id) !== index);
  assert.deepEqual(doubled, []);
  for (const id of ["editor-mode", "project-flow", "export"]) assert.ok(anchors.includes(id), `#${id} is a deep link the guide promises`);
});

test("every stage the guide names is the workspace's, and every stage of the workspace has its entry", () => {
  const stages = ARTIST_STAGES.map((label) => label.toLowerCase());
  const named = entries.filter((entry) => entry.stage !== undefined);
  for (const entry of named) assert.ok(stages.includes(entry.stage), `${entry.id} names a stage the workspace does not have: ${entry.stage}`);
  for (const [index, label] of ARTIST_STAGES.entries()) {
    const stage = stages[index];
    const matches = named.filter((entry) => entry.stage === stage);
    assert.equal(matches.length, 1, `${label} has exactly one entry in the guide`);
    assert.equal(matches[0].id, `stage-${stage}`, `the reel's frame links #stage-${stage}`);
    assert.equal(matches[0].title, label, "the entry is called what the reel calls it");
    assert.ok(matches[0].body.length > 0 && matches[0].buttons?.length, `${label} says what you do there and names its buttons`);
  }
  assert.deepEqual(named.map((entry) => entry.stage), stages, "the stages read in the workspace's order");
  assert.ok(entries.some((entry) => entry.id === "export"), "the reel ends on export, which has its entry");
});

test("the Film steps are the Director's own seven names", () => {
  const filmSteps = entries.find((entry) => entry.id === "film-steps");
  assert.ok(filmSteps, "the guide explains the Film path's step names");
  const words = filmSteps.body.join(" ");
  for (const row of FILM_PATH) assert.ok(words.includes(row.name), `the Director calls ${row.tab} "${row.name}"`);
});

test("every Lab tool has its entry, named as the Lab names it", () => {
  const lab = entries.filter((entry) => entry.labTab !== undefined);
  for (const entry of lab) assert.ok(LAB_TABS.some((tab) => tab.id === entry.labTab), `${entry.id} names a Lab tool that does not exist: ${entry.labTab}`);
  for (const tab of LAB_TABS) {
    const matches = lab.filter((entry) => entry.labTab === tab.id);
    assert.equal(matches.length, 1, `the Lab's ${tab.label} has exactly one entry`);
    assert.equal(matches[0].title, tab.label, "named as the Lab's own tab");
    assert.ok(matches[0].links?.some((link) => link.href === `/rnd?tab=${tab.id}`), `${tab.label} links its own tab`);
  }
});

/** The components that answer keys: every file that asks the shortcut table which row a key press means. */
function keyHandlerSources() {
  const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : full.endsWith(".tsx") ? [full] : [];
  });
  return walk(path.join(ROOT, "components")).map((file) => readFileSync(file, "utf8")).filter((source) => /\bshortcutFor\(/.test(source));
}

test("every key the guide lists is the shortcut table's, means that row where it is live, and has a handler", () => {
  const claimed = entries.flatMap((entry) => (entry.keys ?? []).map((key) => ({ ...key, entry: entry.id })));
  assert.ok(claimed.length >= 20, `the guide lists the keys that matter; found ${claimed.length}`);
  const handlers = keyHandlerSources();
  assert.ok(handlers.length >= 3, "the workspace, the cut and Editor mode each answer keys");
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const key of claimed) {
    const row = SHORTCUTS.find((entry) => entry.action === key.action);
    assert.ok(row, `${key.entry}: ${key.action} is not a row of the shortcut table`);
    assert.equal(key.keys, row.keys, `${key.entry}: the guide says ${key.action} is "${key.keys}", the table says "${row.keys}"`);
    for (const chord of row.chords) {
      const event = { key: chord.key, metaKey: !!chord.mod, ctrlKey: false, shiftKey: !!chord.shift, altKey: !!chord.alt };
      for (const scopes of SHORTCUT_CONTEXTS.filter((context) => context.includes(row.scope))) {
        assert.equal(shortcutFor(event, scopes)?.action, key.action, `${row.keys} means ${key.action} wherever ${row.scope} is live (${scopes.join(", ")})`);
      }
    }
    const answered = new RegExp(`(?:"${escape(key.action)}"|(?<![\\w-])${escape(key.action)})\\s*:|===\\s*"${escape(key.action)}"`);
    assert.ok(handlers.some((source) => answered.test(source)), `${key.entry}: no key handler answers ${key.action}`);
  }
  const groups = new Set(SHORTCUTS.map((row) => row.group));
  for (const entry of entries) for (const group of entry.keyGroups ?? []) assert.ok(groups.has(group), `${entry.id} renders a key group the table does not have: ${group}`);
});

test("the search keeps every word typed and finds a button by its own name", () => {
  assert.deepEqual(searchGuide("").map((section) => section.id), STUDIO_GUIDE.map((section) => section.id), "an empty search is the whole guide");
  assert.deepEqual(searchGuide("   ").map((section) => section.id), STUDIO_GUIDE.map((section) => section.id));
  const onion = searchGuide("onion");
  assert.deepEqual(onion.map((section) => section.id), ["editor-mode"], "Onion is one of Compare's views and nothing else");
  assert.deepEqual(onion[0].entries.map((entry) => entry.id), ["compare"]);
  assert.deepEqual(searchGuide("ONION").map((section) => section.entries.map((entry) => entry.id)), [["compare"]], "case aside");
  const both = searchGuide("interchange FCPXML");
  assert.ok(both.some((section) => section.entries.some((entry) => entry.id === "export")), "every word may sit anywhere in the entry");
  assert.ok(!searchGuide("interchange zzqx").length, "a word found nowhere finds nothing");
  const signal = searchGuide("music room");
  const whole = STUDIO_GUIDE.find((section) => section.id === "signal");
  assert.deepEqual(signal.find((section) => section.id === "signal")?.entries.map((entry) => entry.id), whole.entries.map((entry) => entry.id), "a section whose own words match keeps all its entries");
});

async function renderGuide(context) {
  context.mock.method(globalThis, "fetch", async () => assert.fail("the guide reads nothing from the server"));
  const runtime = await componentRuntime({ clientModules: ["@/components/docs/studio-guide", "@/components/docs/guide-section"] });
  context.after(() => runtime.dispose());
  const { StudioGuide } = await runtime.load("@/components/docs/studio-guide");
  return { render: () => runtime.render(StudioGuide, {}) };
}
const shownEntries = (tree) => renderedNodes(tree, (node) => node.props?.["data-guide-entry"] !== undefined).map((node) => node.props["data-guide-entry"]);

test("the page renders every section and entry as its anchor, and the API card links /docs/api", async (context) => {
  const { render } = await renderGuide(context);
  const tree = render();
  const ids = renderedNodes(tree, (node) => typeof node.props?.id === "string").map((node) => node.props.id);
  for (const anchor of guideAnchors()) assert.equal(ids.filter((id) => id === anchor).length, 1, `#${anchor} is on the page once`);
  assert.deepEqual(shownEntries(tree), entries.map((entry) => entry.id));
  const api = renderedNodes(tree, (node) => node.props?.["data-docs-api-card"] !== undefined);
  assert.equal(api.length, 1);
  assert.equal(api[0].props.href, "/docs/api");
  const reel = renderedNodes(tree, (node) => node.type === "a" && /^#stage-/.test(node.props.href ?? "")).map((node) => node.props.href);
  assert.deepEqual(reel, ARTIST_STAGES.map((label) => `#stage-${label.toLowerCase()}`), "the reel links each stage's entry, in order");
  for (const link of renderedNodes(tree, (node) => node.type === "a")) assert.ok(link.props.href, `${renderedText(link).trim()} goes somewhere`);
  for (const button of renderedNodes(tree, (node) => node.type === "button")) assert.equal(typeof button.props.onClick, "function", `${renderedText(button).trim()} does something`);
});

test("typing filters the sections and entries in place, and Clear brings the whole guide back", async (context) => {
  const { render } = await renderGuide(context);
  const input = () => renderedNodes(render(), (node) => node.type === "input" && node.props.id === "docs-search")[0];
  assert.equal(renderedNodes(render(), (node) => node.type === "button" && renderedText(node).trim() === "Clear").length, 0, "nothing to clear yet");
  input().props.onChange({ target: { value: "Onion" } });
  let tree = render();
  assert.deepEqual(shownEntries(tree), ["compare"], "only the entry the word is in");
  assert.deepEqual(renderedNodes(tree, (node) => node.props?.["data-guide-section"] !== undefined).map((node) => node.props["data-guide-section"]), ["editor-mode"]);
  const contents = renderedNodes(tree, (node) => node.type === "nav" && node.props["aria-label"] === "Contents")[0];
  assert.deepEqual(renderedNodes(contents, (node) => node.type === "a").map((node) => node.props.href), ["#editor-mode"], "the contents list what is shown");
  assert.match(renderedText(tree), /1 of \d+ entries/);
  input().props.onChange({ target: { value: "zzqx nothing" } });
  assert.match(renderedText(render()), /Nothing in the guide matches/);
  const clear = renderedNodes(render(), (node) => node.type === "button" && renderedText(node).trim() === "Clear");
  assert.equal(clear.length, 1);
  await clickRendered(clear[0]);
  tree = render();
  assert.deepEqual(shownEntries(tree), entries.map((entry) => entry.id), "the whole guide is back");
  assert.equal(input().props.value, "");
});
