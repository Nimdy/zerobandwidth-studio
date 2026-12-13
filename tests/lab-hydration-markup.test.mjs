/**
 * THE R&D LAB'S FIRST PAINT IS THE SERVER'S MARKUP.
 *
 * /rnd renders its tab on the server, and React hydrates that HTML by
 * rendering it again in the browser and requiring the same text. On
 * 2026-09-27 Image → Video, Text → Video, Image and Ladders threw React #418
 * (args[]=text) on every load: each form rolled its starting seed with
 * Math.random while rendering, so the server's HTML printed one seed (the
 * Preview submission's `"seeds": [...]`, Ladders' "then N") and the browser's
 * first render another. Video → Video and Prompt had the same roll in their
 * Seed box's `value`, which React re-sets instead of throwing.
 *
 * Each tab is rendered here from the page itself (app/rnd/page.tsx, with the
 * Spark's real offers) twice as React renders it on the server and while
 * hydrating, with a different Math.random and Date.now each time, standing
 * for the server's clock and dice and the browser's. The markup, every text
 * node and attribute, must be identical. Then hydration finishes and each
 * seeded form must show the seed it rolled, the one its Render sends.
 *
 * It holds the text React compares, not the browser: layout, locale and
 * timezone formatting are not simulated, and a component loaded as an opaque
 * leaf (outside components/rnd/lab) is compared by its props only.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => {
  if (previousProfile === undefined) delete process.env.COCKPIT_HARDWARE_PROFILE;
  else process.env.COCKPIT_HARDWARE_PROFILE = previousProfile;
});

const { LAB_TABS } = await import("@/lib/lab/lab-tabs");

/* Every Lab component executes, so a new one is held without being listed; the Runs browser's folder too (2026-09-28), and the Train tab's (the Training Studio, 2026-09-28). */
const LAB_MODULES = ["", "take-browser/", "train/"].flatMap((folder) => readdirSync(new URL(`../components/rnd/lab/${folder}`, import.meta.url))
  .filter((name) => name.endsWith(".tsx") || (folder === "train/" && /^use-.*\.ts$/.test(name)))
  .map((name) => `@/components/rnd/lab/${folder}${name.replace(/\.tsx$/, "")}`));
const CLIENT_MODULES = ["@/app/rnd/page", ...LAB_MODULES];

/** Markup as React compares it: element, attributes (handlers are not markup), text. */
function markup(node) {
  if (Array.isArray(node)) return node.map(markup).join("");
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  const { children, ...props } = node.props;
  const attributes = Object.entries(props)
    .filter(([, value]) => typeof value !== "function" && value !== undefined)
    .map(([name, value]) => ` ${name}=${JSON.stringify(value, (_key, inner) => typeof inner === "function" ? "[function]" : inner)}`)
    .join("");
  const type = typeof node.type === "symbol" ? "" : String(node.type);
  return `<${type}${attributes}>${markup(children)}</${type}>`;
}

/** The text nodes alone, in order: what React #418 (args[]=text) compares. */
function textNodes(node, into = []) {
  if (Array.isArray(node)) node.forEach((child) => textNodes(child, into));
  else if (typeof node === "string" || typeof node === "number" || typeof node === "bigint") into.push(String(node));
  else if (node && typeof node === "object") textNodes(node.props.children, into);
  return into;
}

function firstDifference(server, client) {
  let at = 0;
  while (at < server.length && server[at] === client[at]) at += 1;
  return `server …${server.slice(Math.max(0, at - 120), at + 60)}…\n    client …${client.slice(Math.max(0, at - 120), at + 60)}…`;
}

/** Render the page's tab as React does on the server or while hydrating, with these dice and this clock. */
async function hydratingPass(tab, { random, now }) {
  const realRandom = Math.random;
  const realNow = Date.now;
  Math.random = random;
  Date.now = now;
  try {
    const runtime = await componentRuntime({ hydrating: true, clientModules: CLIENT_MODULES });
    const { default: RndPage } = await runtime.load("@/app/rnd/page");
    const page = await RndPage({ searchParams: Promise.resolve({ tab }) });
    const draw = () => runtime.render(() => page);
    return { runtime, tree: draw(), draw };
  } finally {
    Math.random = realRandom;
    Date.now = realNow;
  }
}

const SERVER = { random: () => 0.1234, now: () => Date.parse("2026-09-27T12:00:00Z") };
const BROWSER = { random: () => 0.8765, now: () => Date.parse("2026-09-27T16:00:09Z") };
/* randomLabSeed(): floor(random() * 2147483647). */
const BROWSER_SEED = Math.floor(0.8765 * 2_147_483_647);
const SERVER_SEED = Math.floor(0.1234 * 2_147_483_647);

test("every Lab tab's hydrating render prints the server's markup, whatever the dice and clock say", async () => {
  const mismatches = [];
  for (const { id } of LAB_TABS) {
    const server = await hydratingPass(id, SERVER);
    const client = await hydratingPass(id, BROWSER);
    try {
      const serverMarkup = markup(server.tree);
      const clientMarkup = markup(client.tree);
      /* The tools are navigation links since the 2026-11-11 redesign, and the chosen one renders in its labelled region. */
      assert.ok(serverMarkup.includes(`data-lab-tool="${id}"`), `${id}: the page rendered its tool region`);
      assert.ok(serverMarkup.length > 2_000, `${id}: the tab rendered more than its shell`);
      const serverText = textNodes(server.tree).join("\u241f");
      const clientText = textNodes(client.tree).join("\u241f");
      if (serverText !== clientText) mismatches.push(`${id}: a TEXT node differs (React #418, args[]=text)\n    ${firstDifference(serverText, clientText)}`);
      else if (serverMarkup !== clientMarkup) mismatches.push(`${id}: an attribute differs\n    ${firstDifference(serverMarkup, clientMarkup)}`);
      else if (serverMarkup.includes(String(SERVER_SEED))) mismatches.push(`${id}: the server printed its own random seed`);
    } finally {
      server.runtime.dispose();
      client.runtime.dispose();
    }
  }
  assert.deepEqual(mismatches, [], `the hydrating render is not the server's HTML:\n${mismatches.join("\n")}`);
});

function seedBox(tree) {
  const boxes = renderedNodes(tree, (node) => node.type === "input" && (node.props["aria-label"] === "Seed" || /-seed$/.test(node.props.id ?? "")));
  assert.equal(boxes.length, 1, "one Seed box");
  return boxes[0];
}

function preview(tree) {
  const [pre] = renderedNodes(tree, (node) => node.type === "pre");
  assert.ok(pre, "the Preview submission");
  return renderedText(pre);
}

test("once hydrated, each seeded form shows the seed it rolled, and the Preview carries that seed", async () => {
  for (const tab of ["i2v", "t2v", "image"]) {
    const client = await hydratingPass(tab, BROWSER);
    try {
      assert.equal(seedBox(client.tree).props.value, "", `${tab}: no seed is printed while hydrating`);
      client.runtime.finishHydration();
      const tree = client.draw();
      assert.equal(seedBox(tree).props.value, BROWSER_SEED, `${tab}: the browser's roll is in the Seed box`);
      assert.deepEqual(JSON.parse(preview(tree)).seeds, [BROWSER_SEED], `${tab}: the Preview submission sends the seed on show`);
    } finally {
      client.runtime.dispose();
    }
  }
  for (const tab of ["v2v", "prompt"]) {
    const client = await hydratingPass(tab, BROWSER);
    try {
      assert.equal(seedBox(client.tree).props.value, "", `${tab}: no seed is printed while hydrating`);
      client.runtime.finishHydration();
      assert.equal(seedBox(client.draw()).props.value, BROWSER_SEED, `${tab}: the browser's roll is in the Seed box`);
    } finally {
      client.runtime.dispose();
    }
  }
  const ladders = await hydratingPass("ladders", BROWSER);
  try {
    const seedsLine = (tree) => renderedNodes(tree, (node) => node.type === "span" && renderedText(node).startsWith("Seeds: the take's own seed"))
      .map((node) => renderedText(node).replace(/\s+/g, " ").trim());
    assert.deepEqual(seedsLine(ladders.tree), ["Seeds: the take's own seed, then 1 more, rolled when the page loads"]);
    ladders.runtime.finishHydration();
    assert.deepEqual(seedsLine(ladders.draw()), [`Seeds: the take's own seed, then ${BROWSER_SEED}`]);
  } finally {
    ladders.runtime.dispose();
  }
});

test("the Runs browser's first paint (with a search in its link) prints no clock, zone, dice or count, and is more than its shell", async () => {
  const pass = async (dice) => {
    const realRandom = Math.random;
    const realNow = Date.now;
    Math.random = dice.random;
    Date.now = dice.now;
    try {
      const runtime = await componentRuntime({ hydrating: true, clientModules: CLIENT_MODULES });
      const { default: RndPage } = await runtime.load("@/app/rnd/page");
      const page = await RndPage({ searchParams: Promise.resolve({ tab: "runs", q: "mode:i2v seam", take: "3cf31d8f-f816-4ad7-be94-a649e7d2542c" }) });
      return { runtime, tree: runtime.render(() => page) };
    } finally {
      Math.random = realRandom;
      Date.now = realNow;
    }
  };
  const server = await pass(SERVER);
  const client = await pass(BROWSER);
  try {
    assert.equal(markup(client.tree), markup(server.tree));
    const [browser] = renderedNodes(server.tree, (node) => node.props?.["data-take-browser"] === "library");
    assert.ok(browser, "the Runs tab is the take browser");
    assert.ok(markup(browser).length > 2_000, "its toolbar, rail and search render on the server");
    const [input] = renderedNodes(browser, (node) => node.type === "input" && node.props.role === "combobox");
    assert.equal(input.props.value, "seam", "the link's search is in the box (the finished qualifier is a chip)");
    assert.doesNotMatch(renderedText(browser), /as of|\d{1,3},\d{3} takes|\d+ in flight/, "no count or clock before mount");
  } finally {
    server.runtime.dispose();
    client.runtime.dispose();
  }
});
