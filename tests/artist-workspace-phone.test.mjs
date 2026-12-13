import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mountedArtistWorkspace } from "./artist-workspace-harness.mjs";
import { mkProject, mkShot } from "./helpers.mjs";

/**
 * THE WORKSPACE ON A PHONE (Wave 2, 2.12, 2026-09-27).
 *
 * At 390px the project header's actions wrapped onto a row of their own ("Project settings" and a lone
 * "?"), and the Director's next step, which sits beside the stage from xl, followed the whole stage: on
 * Edit about 5,000px down. The header's actions now open from one More button below sm, and a one-line
 * Next bar above the stage tabs (below xl) says the step, what it asks, and leads to its stage and to the
 * whole Director. It runs nothing itself.
 */
const project = () => ({ ...mkProject([mkShot({ id: "s1", index: 0, label: "Unshaped mass" })]), castPolicy: "none", name: "Love Has a Shape" });
const classOf = (node) => node?.props.className ?? "";
const hasClass = (node, cls) => classOf(node).split(/\s+/).includes(cls);

test("below sm the header's actions open from More and close again when one is chosen; from sm they sit inline", async (context) => {
  const client = await mountedArtistWorkspace(context, { search: "?stage=still" });
  const menu = (tree) => renderedNodes(tree, (node) => node.props.id === "project-actions")[0];
  const more = (tree) => renderedNodes(tree, (node) => node.type === "button" && node.props["aria-controls"] === "project-actions")[0];
  let tree = client.draw(project());
  assert.ok(hasClass(more(tree), "sm:hidden"), "More exists only below sm");
  assert.equal(more(tree).props["aria-expanded"], false);
  assert.ok(hasClass(menu(tree), "hidden") && hasClass(menu(tree), "sm:flex"), "closed below sm, inline from sm");
  for (const label of ["Add shot", "Project settings"]) assert.ok(renderedButton(menu(tree), label), `${label} is one of the header's actions`);

  await clickRendered(more(tree));
  tree = client.draw(project());
  assert.equal(more(tree).props["aria-expanded"], true);
  assert.ok(!hasClass(menu(tree), "hidden") && hasClass(menu(tree), "absolute"), "open: a menu under More");
  assert.ok(hasClass(menu(tree), "sm:static") && hasClass(menu(tree), "sm:flex-row"), "from sm the same actions stay inline");

  /* Choosing an action closes the menu (a click that reaches a button inside it). */
  menu(tree).props.onClick({ target: { closest: (selector) => (selector === "button" ? {} : null) } });
  tree = client.draw(project());
  assert.equal(more(tree).props["aria-expanded"], false);
  assert.ok(hasClass(menu(tree), "hidden"));
});

test("below xl a Next bar above the stage tabs says the Director's step and leads to its stage and to the Director", async (context) => {
  const client = await mountedArtistWorkspace(context, { search: "?stage=still" });
  let tree = client.draw(project()); await client.runtime.flushEffects();
  tree = client.draw(project());
  const bar = (at) => renderedNodes(at, (node) => node.props["data-director-next"] !== undefined)[0];
  assert.ok(bar(tree), "the bar renders in Director mode");
  assert.ok(hasClass(bar(tree), "xl:hidden"), "from xl the sidebar sits beside the stage, so the bar is gone");
  const nodes = renderedNodes(tree, () => true);
  const tabs = renderedNodes(tree, (node) => node.props["aria-label"] === "Production stages")[0];
  assert.ok(nodes.indexOf(bar(tree)) < nodes.indexOf(tabs), "the bar comes before the stage tabs");

  const sidebar = (at) => renderedNodes(at, (node) => String(node.props.component ?? "").endsWith(":DirectorSidebar"))[0];
  const text = renderedText(bar(tree)).replace(/\s+/g, " ");
  const step = /Next · ([^·]+?)(?: · \d+\/\d+)? [A-Z]/.exec(text);
  assert.ok(step, `the bar names the step: ${text}`);
  const { program } = sidebar(tree).props;
  assert.ok(program.current, "the fixture has a current step");
  assert.match(text, new RegExp(`Next · ${program.current.label}`), "the same step the sidebar reads");
  assert.ok(text.includes(program.current.ask), "and what it asks, in the Director's words");

  /* The way to the step's stage, when it is not this one. */
  assert.notEqual(program.current.stage, "still");
  const label = program.current.stage.charAt(0).toUpperCase() + program.current.stage.slice(1);
  await clickRendered(renderedButton(bar(tree), `Open ${label}`));
  tree = client.draw(project());
  assert.equal(renderedNodes(tree, (node) => node.props["data-stage"])[0].props["data-stage"], program.current.stage);
  assert.equal(renderedNodes(bar(tree), (node) => node.type === "button" && /^Open /.test(renderedText(node).trim())).length, 0, "on its own stage the bar offers no Open");

  /* The Director, hidden by its key, is opened by the bar. */
  client.listeners.get("keydown")({ key: "\\", target: { tagName: "BODY" } });
  tree = client.draw(project());
  assert.equal(sidebar(tree).props.collapsed, true, "hidden");
  await clickRendered(renderedNodes(bar(tree), (node) => node.type === "button" && /^Director/.test(renderedText(node).trim()))[0]);
  tree = client.draw(project());
  assert.equal(sidebar(tree).props.collapsed, false, "the bar opens the Director");
  assert.equal(client.requests.filter((request) => (request.options.method ?? "GET") !== "GET").length, 0, "the bar writes nothing");
});

test("the page header's title block has a real flex basis, so on a phone the actions wrap under the title instead of squeezing it", async (context) => {
  /* flex-1 is a 0% basis: the title block never forced a wrap, and at 390px the project's actions kept their row and
     squeezed "Love Has a Shape" to one word a line with its facts under the buttons (2026-09-27, measured in Chromium). */
  const client = await mountedArtistWorkspace(context, { search: "?stage=still" });
  const tree = client.draw(project());
  const header = renderedNodes(tree, (node) => node.type === "header")[0];
  const titleBlock = [header.props.children].flat(Infinity).find((child) => child && typeof child === "object" && renderedNodes(child, (node) => node.type === "h1").length === 1);
  const basis = /(?:^|\s)flex-\[1_1_(\d+(?:\.\d+)?)(rem|px)\](?:\s|$)/.exec(classOf(titleBlock));
  assert.ok(basis && Number(basis[1]) > 0, `the title block grows from a basis wide enough to force the wrap: "${classOf(titleBlock)}"`);
  assert.doesNotMatch(classOf(titleBlock), /(?:^|\s)flex-1(?:\s|$)/);
});

/* UI review 2026-12-12: the header's Add shot moved the page to the new shot's stage without saying so in the address, so
   a reload opened the stage and shot the address still named. Every stage change writes the address. */
test("Add shot opens the new shot's stage and the address says so", async (context) => {
  const created = mkShot({ id: "s2", index: 1, label: "" });
  const client = await mountedArtistWorkspace(context, { search: "?stage=edit", handle: async (url, options) => {
    if ((options.method ?? "GET") === "POST" && url === "/api/projects/p/shots") return Response.json({ shot: created });
    return Response.json({ shots: [] });
  } });
  const start = { ...project(), id: "p" };
  client.draw(start); await client.runtime.flushEffects();
  const menu = renderedNodes(client.draw(start), (node) => node.props.id === "project-actions")[0];
  await clickRendered(renderedButton(menu, "Add shot"));
  await client.runtime.flushEffects();
  const last = client.writes.at(-1)?.url ?? "";
  assert.match(last, /[?&]shot=s2\b/, `the address names the new shot: ${last}`);
  assert.match(last, /[?&]stage=still\b/, "a new shot without a still opens on Still");
});
