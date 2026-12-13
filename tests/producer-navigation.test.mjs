import assert from "node:assert/strict";
import { test } from "node:test";
import { mkProject, mkShot } from "./helpers.mjs";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { readLtxShotWorkflowPackages } from "@/lib/projects/ltx-shot-package-server";

const PRIMARY = ["/projects", "/signal", "/canvas", "/styles"];
/* /runs (every receipt) left the menu 2026-11-12: the Lab's Runs tool is the "Runs" a producer meets. */
/* /about (owner, 2026-11-16): the thank-you and the credits, last in Tools. */
/* /docs and /docs/api (owner, 2026-11-22): the studio guide and the API reference, before About. */
/* /director (2026-11-29): the Director Brain, the Director's turn traces, beside Logs. */
const TOOLS = ["/templates", "/models", "/rnd", "/telemetry", "/logs", "/director", "/system", "/docs", "/docs/api", "/about"];
/** The nav link a path belongs to, worked out here rather than read from the nav: the longest href it is, or is under. */
const owner = (pathname) => [...PRIMARY, ...TOOLS].filter((href) => pathname === href || pathname.startsWith(`${href}/`)).sort((a, b) => b.length - a.length)[0];
const links = (tree) => renderedNodes(tree, (node) => node.type === "a");

async function renderNav(pathname = "/projects") {
  const runtime = await componentRuntime({ pathname });
  const { NavLinks } = await runtime.load("@/components/nav-links");
  return runtime.render(NavLinks, {});
}

function disclosure(tree) {
  const matches = renderedNodes(tree, (node) => node.type === "details");
  assert.equal(matches.length, 1, "inspection pages have one native disclosure");
  const details = matches[0];
  const summaries = renderedNodes(details, (node) => node.type === "summary");
  assert.equal(summaries.length, 1);
  assert.match(renderedText(summaries[0]), /Tools/);
  return { details, summary: summaries[0] };
}

test("creative pages stay visible and every inspection page lives inside the closed Tools disclosure", async (context) => {
  context.mock.method(globalThis, "fetch", async () => assert.fail("navigation rendering must not make requests"));
  const tree = await renderNav();
  const { details } = disclosure(tree);
  assert.ok(!details.props.open, "Tools is collapsed until the producer opens it");
  const toolLinks = links(details);
  assert.deepEqual(toolLinks.map((node) => node.props.href), TOOLS);
  assert.deepEqual(links(tree).filter((node) => !toolLinks.includes(node)).map((node) => node.props.href), PRIMARY);
  for (const node of links(tree)) {
    assert.ok(renderedText(node).trim(), `${node.props.href} has a visible or screen-reader label`);
  }
});

test("the selected route remains indicated on its link and on the Tools door", async () => {
  for (const pathname of [...PRIMARY, ...TOOLS, "/projects/project-one", "/models/model-one", "/docs/other-page"]) {
    const tree = await renderNav(pathname);
    const current = links(tree).filter((node) => node.props["aria-current"] === "page");
    assert.equal(current.length, 1, `${pathname} has exactly one selected page link`);
    assert.equal(current[0].props.href, owner(pathname));
    const { summary } = disclosure(tree);
    assert.equal(/bg-panel-2 text-fg/.test(summary.props.className), TOOLS.includes(current[0].props.href), `${pathname} highlights the containing door`);
    assert.equal(summary.props["aria-current"], undefined, "the disclosure itself is not a page");
  }
  const unknown = await renderNav("/models-extra");
  assert.equal(links(unknown).filter((node) => node.props["aria-current"]).length, 0, "a shared string prefix is not a child route");
  assert.doesNotMatch(disclosure(unknown).summary.props.className, /bg-panel-2 text-fg/);
});

test("a page under another page lights only itself: on /docs/api only API is lit, not Docs as well", async () => {
  /* /docs/api is a page under /docs. A prefix test alone lights both, so the menu would say two pages are open. */
  for (const [pathname, lit] of [["/docs/api", "/docs/api"], ["/docs/api/routes", "/docs/api"], ["/docs", "/docs"], ["/docs/editor", "/docs"]]) {
    const tree = await renderNav(pathname);
    const { details, summary } = disclosure(tree);
    const current = links(details).filter((node) => node.props["aria-current"] === "page");
    assert.deepEqual(current.map((node) => node.props.href), [lit], `${pathname} lights ${lit} alone`);
    assert.match(summary.props.className, /bg-panel-2 text-fg/, `${pathname} is behind the Tools door, which is lit`);
    const label = renderedText(current[0]).trim();
    assert.equal(label, lit === "/docs" ? "Docs" : "API");
  }
  const { activeNavHref } = await (await componentRuntime({ pathname: "/" })).load("@/components/nav-links");
  assert.equal(activeNavHref("/docs/api"), "/docs/api");
  assert.equal(activeNavHref("/docs-extra"), null, "a shared string prefix is not a child route");
});

test("Escape closes Tools and returns focus, while following a link closes it without cancelling navigation", async () => {
  const tree = await renderNav("/models");
  const { details } = disclosure(tree);
  let focused = 0;
  let prevented = 0;
  let stopped = 0;
  const element = { open: true, querySelector: (selector) => {
    assert.equal(selector, "summary");
    return { focus: () => { focused += 1; } };
  } };
  const keyEvent = (key) => ({ key, currentTarget: element, preventDefault: () => { prevented += 1; }, stopPropagation: () => { stopped += 1; } });
  details.props.onKeyDown(keyEvent("Tab"));
  assert.equal(element.open, true, "Tab keeps the native disclosure available for traversal");
  assert.equal(prevented, 0);
  details.props.onKeyDown(keyEvent("Escape"));
  assert.equal(element.open, false, "Escape dismisses the open disclosure");
  assert.equal(focused, 1, "focus returns to the summary");
  assert.equal(prevented, 1);
  assert.equal(stopped, 1);

  for (const link of links(details)) {
    element.open = true;
    link.props.onClick({ currentTarget: { closest: (selector) => {
      assert.equal(selector, "details");
      return element;
    } }, preventDefault: () => assert.fail("an inspection link must keep its normal navigation") });
    assert.equal(element.open, false, `${link.props.href} closes the disclosure after selection`);
  }
});

test("the artist workspace mounts the durable still and motion verbs in their matching stages without automatic production", async (context) => {
  context.mock.method(globalThis, "fetch", async () => assert.fail("stage navigation must not admit work"));
  const runtime = await componentRuntime({ clientModules: ["@/components/project-render-queue"] });
  const { ProjectWorkspace } = await runtime.load("@/components/project-workspace");
  const project = mkProject([mkShot({ sceneNumber: 1 })]);
  const props = { initialProject: project, ltxWorkflowPackages: await readLtxShotWorkflowPackages() };
  let tree = runtime.render(ProjectWorkspace, props);
  for (const [stage, visible, absent] of [["Still", /^Generate all stills/, /^Animate all/], ["Motion", /^Animate all/, /^Generate all stills/]]) {
    await clickRendered(renderedButton(tree, stage));
    tree = runtime.render(ProjectWorkspace, props);
    assert.equal(renderedButton(tree, stage).props["aria-current"], "step");
    const buttons = renderedNodes(tree, node => node.type === "button");
    const verb = buttons.filter(node => visible.test(renderedText(node).trim()));
    assert.equal(verb.length, 1, `${stage} mounts its existing durable verb exactly once`);
    assert.equal(typeof verb[0].props.onClick, "function");
    assert.equal(buttons.filter(node => absent.test(renderedText(node).trim())).length, 0, `${stage} does not expose the other stage's verb`);
    assert.equal(buttons.filter(node => /^(?:Workshop|Produce|Render everything)$/.test(renderedText(node).trim())).length, 0, "legacy automatic production is not offered");
  }
});
