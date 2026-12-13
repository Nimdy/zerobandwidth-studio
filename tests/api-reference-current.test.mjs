/**
 * THE API REFERENCE IS THE ROUTE SOURCE'S, ALWAYS (2026-11-22).
 *
 * The in-app reference (/docs/api) and docs/API.md are generated from the route files by
 * scripts/generate-api-reference.mjs. What is held here:
 *   1. the committed outputs are byte for byte what the tree generates now, so a route, a method or a comment changed
 *      without regenerating fails here, with the command that fixes it;
 *   2. the generator counts every handler an independent reading of the route files counts;
 *   3. on a fixture tree: a route or method added or removed makes verify fail and name it, the CLI exits 1 and then
 *      0 once written; a handler's adjacent comment is its summary, anything between makes it the file's, and with
 *      neither it is undocumented; every export form Next.js accepts is read; a form it cannot read throws, naming
 *      the file and line, and is never skipped;
 *   4. the page: every control filters, opens or copies what the page holds, and an undocumented handler says so.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ApiReferenceParseError,
  JSON_OUTPUT,
  MARKDOWN_OUTPUT,
  REGENERATE_COMMAND,
  generateApiReference,
  renderApiReference,
  verifyApiReference,
  writeApiReference,
} from "../scripts/generate-api-reference.mjs";
import { codeParts, commentParagraphs, filterApiReference, NO_API_FILTER, readApiReference } from "@/lib/docs/api-reference";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";

const REPO = path.resolve(import.meta.dirname, "..");
const SCRIPT = path.join(REPO, "scripts/generate-api-reference.mjs");

async function fixture(t, files) {
  const root = await mkdtemp(path.join(os.tmpdir(), "api-reference-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await put(root, files);
  return root;
}
async function put(root, files) {
  for (const [name, source] of Object.entries(files)) {
    const filename = path.join(root, name);
    if (source === null) { await rm(filename); continue; }
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, source);
  }
}
const handlersOf = (reference) => reference.routes.flatMap((route) => route.handlers.map((handler) => ({ ...handler, path: route.path })));
const handler = (reference, method, url) => handlersOf(reference).find((entry) => entry.method === method && entry.path === url);
const cli = (root) => spawnSync(process.execPath, [SCRIPT, "verify", "--root", root], { encoding: "utf8" });

// ── 1 and 2: the committed reference is the tree's ──────────────────────────────────────────────────────────────────

test("the committed API reference is exactly what the route source generates", () => {
  const result = verifyApiReference(REPO);
  assert.ok(result.ok, [
    "The API reference is out of date with the routes:",
    ...result.problems.map((problem) => `  ${problem}`),
    ...result.drift.map((line) => `    ${line}`),
    `Regenerate it with: ${REGENERATE_COMMAND}`,
  ].join("\n"));
});

/** An independent count: every name a route file exports as an HTTP method, read with regular expressions, not the AST. */
async function routeFilesIn(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) { if (!entry.name.startsWith("_")) found.push(...await routeFilesIn(full)); }
    else if (/^route\.(ts|tsx|js|jsx)$/.test(entry.name)) found.push(full);
  }
  return found;
}
const METHOD = "GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS";
function exportedMethodNames(source) {
  /* A comment that opens its own line is prose (a `"audio/*"` string inside code must not open one). */
  const code = source.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, "").replace(/^\s*\/\/.*$/gm, "");
  const names = [
    ...[...code.matchAll(new RegExp(`^export\\s+(?:async\\s+)?function\\s+(${METHOD})\\b`, "gm"))].map((match) => match[1]),
    ...[...code.matchAll(new RegExp(`^export\\s+(?:const|let|var)\\s+(${METHOD})\\b`, "gm"))].map((match) => match[1]),
  ];
  for (const [, list] of code.matchAll(/^export\s+(?:const|let|var)\s*\{([^}]*)\}\s*=/gm)) names.push(...list.split(",").map((name) => name.trim().split(":").at(-1).trim()).filter((name) => new RegExp(`^(${METHOD})$`).test(name)));
  for (const [, list] of code.matchAll(/^export\s*\{([^}]*)\}/gm)) names.push(...list.split(",").map((name) => name.trim().split(/\s+as\s+/).at(-1).trim()).filter((name) => new RegExp(`^(${METHOD})$`).test(name)));
  return names;
}

test("the reference counts every handler the route files export, no more and no fewer", async () => {
  const reference = generateApiReference(REPO);
  const files = await routeFilesIn(path.join(REPO, "app"));
  const expected = new Map();
  for (const file of files) {
    const methods = exportedMethodNames(await readFile(file, "utf8"));
    if (methods.length) expected.set(path.relative(REPO, file).split(path.sep).join("/"), methods.sort());
  }
  const generated = new Map(reference.routes.map((route) => [route.file, route.handlers.map((entry) => entry.method).sort()]));
  assert.deepEqual(generated, expected);
  assert.equal(reference.counts.handlers, [...expected.values()].flat().length);
  assert.equal(reference.counts.routes, files.length);
  const { handler: own, file, none } = reference.counts.documented;
  assert.equal(own + file + none, reference.counts.handlers, "every handler is described by its own comment, its file's, or not at all");
});

// ── 3: the generator on a fixture tree ──────────────────────────────────────────────────────────────────────────────

const THINGS = `/**
 * Things in the studio. A second sentence the summary leaves out.
 */
import { handlers } from "./impl";

export const dynamic = "force-dynamic";

/** GET — list every thing, newest first. Then \`more\` detail. */
export async function GET() {}

/**
 * Create one thing; \`name\` is required.
 */
// a line comment between the block and the export
export async function POST() {}

export const DELETE = handlers.DELETE;
`;

test("a route added or a method added after the reference was written fails verify, naming it", async (t) => {
  const root = await fixture(t, { "app/api/things/route.ts": THINGS });
  writeApiReference(root);
  assert.equal(verifyApiReference(root).ok, true);
  assert.equal(cli(root).status, 0, "verify exits 0 on a current reference");

  await put(root, { "app/api/widgets/[widgetId]/route.ts": "/** Read one widget. */\nexport async function GET() {}\n" });
  const added = verifyApiReference(root);
  assert.equal(added.ok, false);
  assert.ok(added.drift.some((line) => line.startsWith("+ GET /api/widgets/[widgetId]")), added.drift.join("\n"));
  const run = cli(root);
  assert.equal(run.status, 1, "verify exits 1 on a stale reference");
  assert.match(run.stdout, new RegExp(`Regenerate with: ${REGENERATE_COMMAND.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));

  writeApiReference(root);
  assert.equal(verifyApiReference(root).ok, true);
  await put(root, { "app/api/widgets/[widgetId]/route.ts": "/** Read one widget. */\nexport async function GET() {}\n/** Rename it. */\nexport async function PATCH() {}\n" });
  const method = verifyApiReference(root);
  assert.equal(method.ok, false);
  assert.ok(method.drift.some((line) => line.startsWith("+ PATCH /api/widgets/[widgetId]")), method.drift.join("\n"));
});

test("a route or a method removed after the reference was written fails verify, naming it", async (t) => {
  const root = await fixture(t, {
    "app/api/things/route.ts": THINGS,
    "app/api/widgets/route.ts": "/** Every widget. */\nexport async function GET() {}\n",
  });
  writeApiReference(root);

  await put(root, { "app/api/widgets/route.ts": null });
  const route = verifyApiReference(root);
  assert.equal(route.ok, false);
  assert.ok(route.drift.some((line) => line.startsWith("- GET /api/widgets")), route.drift.join("\n"));
  assert.equal(cli(root).status, 1);

  writeApiReference(root);
  await put(root, { "app/api/things/route.ts": THINGS.replace("export const DELETE = handlers.DELETE;\n", "") });
  const method = verifyApiReference(root);
  assert.equal(method.ok, false);
  assert.ok(method.drift.some((line) => line.startsWith("- DELETE /api/things")), method.drift.join("\n"));
});

test("a hand edit to either output fails verify, and writing again makes it current", async (t) => {
  const root = await fixture(t, { "app/api/things/route.ts": THINGS });
  writeApiReference(root);
  for (const output of [JSON_OUTPUT, MARKDOWN_OUTPUT]) {
    const original = await readFile(path.join(root, output), "utf8");
    await writeFile(path.join(root, output), `${original} `);
    assert.deepEqual(verifyApiReference(root).problems, [`${output} is out of date with the route source`]);
    writeApiReference(root);
    assert.equal(verifyApiReference(root).ok, true);
  }
});

test("a handler's adjacent comment is its summary; anything between makes the file's comment speak; with neither it says none", async (t) => {
  const root = await fixture(t, {
    "app/api/things/route.ts": THINGS,
    "app/api/bare/route.ts": [
      "/** Parse a body: this documents the helper, never the route. */",
      "function parse() {}",
      "type Ctx = { params: Promise<{ id: string }> };",
      "",
      "/** Only the GET is described. */",
      "export async function GET() {}",
      "",
      "export async function PUT() {}",
      "",
    ].join("\n"),
  });
  const reference = generateApiReference(root);

  const get = handler(reference, "GET", "/api/things");
  assert.equal(get.docSource, "handler");
  assert.equal(get.summary, "List every thing, newest first.", "the first sentence, its own method's prefix dropped");
  assert.equal(get.comment, "GET — list every thing, newest first. Then `more` detail.", "the full comment, as written");
  assert.equal(get.docLine, 8);
  assert.equal(get.line, 9);

  const post = handler(reference, "POST", "/api/things");
  assert.equal(post.docSource, "file", "a // line between the block and the export: not the handler's own");
  assert.equal(post.summary, "Things in the studio.");
  assert.equal(handler(reference, "DELETE", "/api/things").docSource, "file");

  const put = handler(reference, "PUT", "/api/bare");
  assert.equal(put.docSource, "none", "a helper's doc and another handler's doc are not the file's comment");
  assert.equal(put.summary, null);
  assert.equal(put.comment, null);
  assert.equal(handler(reference, "GET", "/api/bare").summary, "Only the GET is described.");

  const route = reference.routes.find((entry) => entry.path === "/api/things");
  assert.equal(route.dynamic, "force-dynamic");
  assert.deepEqual(reference.counts.documented, { handler: 2, file: 2, none: 1 });
});

test("every export form Next.js accepts is read, with the comment above its statement", async (t) => {
  const root = await fixture(t, {
    "app/api/projects/[projectId]/shots/[shotId]/route.ts": [
      'import { handlers, update } from "./impl";',
      "export const runtime = \"nodejs\";",
      "export const maxDuration = 900 as const;",
      "/** Read the shot. */",
      "export const { GET, HEAD } = handlers;",
      "/** Replace the shot. */",
      "export const PUT: Handler = handlers.PUT;",
      "/** Edit the shot. */",
      "export { update as PATCH };",
      "/** Delete the shot. */",
      'export { DELETE } from "./impl";',
      "export type Shot = { id: string };",
      "export interface Ctx { id: string }",
      "",
    ].join("\n"),
    "app/(admin)/api/status/route.ts": "/** Is it up. */\nexport function GET() {}\n",
    "app/api/_lib/route.ts": "export const helper = 1;\n",
  });
  const reference = generateApiReference(root);
  const shot = reference.routes.find((route) => route.path === "/api/projects/[projectId]/shots/[shotId]");
  assert.deepEqual(shot.handlers.map((entry) => [entry.method, entry.form, entry.summary]), [
    ["GET", "const", "Read the shot."],
    ["HEAD", "const", "Read the shot."],
    ["PUT", "const", "Replace the shot."],
    ["PATCH", "export-list", "Edit the shot."],
    ["DELETE", "re-export", "Delete the shot."],
  ]);
  assert.equal(shot.area, "projects/shots");
  assert.deepEqual(shot.params, ["projectId", "shotId"]);
  assert.equal(shot.runtime, "nodejs");
  assert.equal(shot.maxDuration, 900);
  assert.equal(reference.areas.find((area) => area.id === "projects/shots").prefix, "/api/projects/[projectId]/shots");
  assert.ok(reference.routes.some((route) => route.path === "/api/status"), "a route group is not part of the URL");
  assert.ok(!reference.routes.some((route) => route.file.includes("_lib")), "a private folder is not routed");
  assert.equal(reference.counts.handlers, 6);
});

test("an export form it cannot read throws, naming the file and line, and is never skipped", async (t) => {
  const cases = [
    ['export * from "./impl";', 1, /export \*/],
    ["export default function handler() {}", 1, /default export/],
    ["const x = 1;\nexport const helper = x;", 2, /exports `helper`/],
    ["export const [GET] = handlers;", 1, /array destructuring/],
    ["export const { ...rest } = handlers;", 1, /rest or nested/],
    ["const mode = \"force-dynamic\";\nexport const dynamic = mode;", 2, /not a literal/],
    ['export { dynamic } from "./config";', 1, /re-exports segment config/],
    ["export async function GET() {}\nexport { other as GET };", 2, /exports GET twice/],
    ["export class Handler {}", 1, /exports a class/],
    ["export async function GET( {", 1, /does not parse/],
  ];
  for (const [source, line, why] of cases) {
    const root = await fixture(t, { "app/api/odd/route.ts": source, "app/api/fine/route.ts": "export async function GET() {}\n" });
    assert.throws(() => generateApiReference(root), (error) => {
      assert.ok(error instanceof ApiReferenceParseError, `${source}: ${error}`);
      assert.match(error.message, new RegExp(`^app/api/odd/route\\.ts:${line}: `), source);
      assert.match(error.message, why, source);
      return true;
    }, source);
    const run = cli(root);
    assert.equal(run.status, 2, `${source}: the CLI refuses with its own exit code`);
    assert.match(run.stderr, /cannot read a route export: app\/api\/odd\/route\.ts/);
  }
});

test("generation is byte-stable: the same tree writes the same bytes, with no time in them", async (t) => {
  const root = await fixture(t, { "app/api/things/route.ts": THINGS, "app/api/a/route.ts": "export function GET() {}\n" });
  const first = renderApiReference(root).files;
  const second = renderApiReference(root).files;
  assert.deepEqual(first, second);
  assert.doesNotMatch(first[JSON_OUTPUT], /20\d\d-\d\d-\d\dT/);
  assert.deepEqual(JSON.parse(first[JSON_OUTPUT]).routes.map((route) => route.path), ["/api/a", "/api/things"]);
});

// ── 4: the page ─────────────────────────────────────────────────────────────────────────────────────────────────────

test("the page's readings: a filter keeps whole areas in order, a comment keeps its laid-out lines and its code", async (t) => {
  const root = await fixture(t, {
    "app/api/things/route.ts": THINGS,
    "app/api/projects/[projectId]/shots/route.ts": "/** Every shot of the project. */\nexport async function GET() {}\n",
    "app/api/projects/route.ts": "/** Every project. */\nexport async function GET() {}\nexport async function POST() {}\n",
  });
  const reference = readApiReference(generateApiReference(root));
  assert.equal(filterApiReference(reference, NO_API_FILTER).handlers, 6);
  assert.deepEqual(filterApiReference(reference, { ...NO_API_FILTER, method: "POST" }).areas.map((entry) => entry.area.id), ["projects", "things"]);
  assert.deepEqual(filterApiReference(reference, { ...NO_API_FILTER, area: "projects/*" }).areas.map((entry) => entry.area.id), ["projects", "projects/shots"]);
  assert.equal(filterApiReference(reference, { ...NO_API_FILTER, area: "projects" }).handlers, 2);
  assert.equal(filterApiReference(reference, { ...NO_API_FILTER, undescribedOnly: true }).handlers, 1);
  assert.equal(filterApiReference(reference, { ...NO_API_FILTER, query: "SHOTS every" }).handlers, 1, "every word, in the path or the summary, any case");
  assert.equal(filterApiReference(reference, { ...NO_API_FILTER, query: "nothing-matches" }).areas.length, 0);

  assert.deepEqual(commentParagraphs("POST — queue actions.\n{ action: \"kill\" }  stop one\n{ action: \"sweep\" }  sweep\n\nWrapped prose\ncontinues here."), [
    ["POST — queue actions.", "{ action: \"kill\" }  stop one", "{ action: \"sweep\" }  sweep"],
    ["Wrapped prose continues here."],
  ]);
  assert.deepEqual(codeParts("send `{ radio }` or a file"), [{ text: "send ", code: false }, { text: "{ radio }", code: true }, { text: " or a file", code: false }]);
  assert.throws(() => readApiReference({ version: 2, routes: [], areas: [], counts: {} }), /regenerate/);
});

test("on the page every control filters, opens or copies what it holds, and an undocumented handler says so", async (t) => {
  const root = await fixture(t, {
    "app/api/things/route.ts": THINGS,
    "app/api/bare/route.ts": "export async function PUT() {}\n",
    "app/api/projects/[projectId]/shots/route.ts": "/** Every shot of the project. */\nexport async function GET() {}\n",
  });
  const reference = readApiReference(generateApiReference(root));
  const runtime = await componentRuntime({ clientModules: ["@/components/docs/api-reference-browser"] });
  t.after(() => runtime.dispose());
  const { ApiReferenceBrowser } = await runtime.load("@/components/docs/api-reference-browser");
  let tree = runtime.render(ApiReferenceBrowser, { reference });
  const rerender = () => { tree = runtime.render(ApiReferenceBrowser, { reference }); };
  const shown = () => renderedNodes(tree, (node) => node.props?.["data-api-handler"]).map((node) => node.props["data-api-handler"]);
  const one = (predicate, what) => {
    const found = renderedNodes(tree, predicate);
    assert.equal(found.length, 1, `one ${what}, saw ${found.length}`);
    return found[0];
  };
  const all = ["PUT /api/bare", "GET /api/projects/[projectId]/shots", "GET /api/things", "POST /api/things", "DELETE /api/things"];
  assert.deepEqual(shown(), all);
  assert.match(renderedText(tree).replace(/\s+/g, " "), /Showing all 5 handlers in 3 routes/);

  /* The undocumented handler says so in words; the file-described one says where its words came from. */
  const bare = one((node) => node.props?.["data-api-handler"] === "PUT /api/bare", "undocumented row");
  assert.match(renderedText(bare), /No description yet\./);
  const post = one((node) => node.props?.["data-api-handler"] === "POST /api/things", "file-described row");
  assert.match(renderedText(post), /Things in the studio\..*the file's comment/s);

  await clickRendered(one((node) => node.props?.["data-method-filter"] === "POST", "POST chip"));
  rerender();
  assert.deepEqual(shown(), ["POST /api/things"]);
  await clickRendered(one((node) => node.props?.["data-method-filter"] === "all", "Any chip"));
  rerender();

  const search = one((node) => node.type === "input" && node.props["aria-label"] === "Search paths and descriptions", "search field");
  search.props.onChange({ target: { value: "shots" } });
  rerender();
  assert.deepEqual(shown(), ["GET /api/projects/[projectId]/shots"]);
  assert.ok(renderedNodes(tree, (node) => node.type === "mark" && renderedText(node) === "shots").length >= 1, "the search word is marked");
  await clickRendered(one((node) => node.type === "button" && renderedText(node).trim() === "Clear", "Clear"));
  rerender();
  assert.deepEqual(shown(), all);

  const area = one((node) => node.type === "select" && node.props["aria-label"] === "Area", "area dropdown");
  area.props.onChange({ target: { value: "things" } });
  rerender();
  assert.deepEqual(shown(), ["GET /api/things", "POST /api/things", "DELETE /api/things"]);
  area.props.onChange({ target: { value: "all" } });
  rerender();

  await clickRendered(one((node) => node.props?.["data-undescribed-filter"] === "", "Not described chip"));
  rerender();
  assert.deepEqual(shown(), ["PUT /api/bare"]);
  await clickRendered(one((node) => node.props?.["data-undescribed-filter"] === "", "Not described chip"));
  rerender();

  /* The full comment opens under the handler, its backtick span drawn as code. */
  const get = () => one((node) => node.props?.["data-api-handler"] === "GET /api/things", "GET row");
  assert.equal(renderedNodes(get(), (node) => node.type === "code" && renderedText(node) === "more").length, 0);
  const toggles = renderedNodes(get(), (node) => node.type === "button" && node.props["aria-expanded"] === false && renderedText(node).includes("The full comment"));
  assert.equal(toggles.length, 1, "the GET row offers its full comment");
  await clickRendered(toggles[0]);
  rerender();
  assert.equal(renderedNodes(get(), (node) => node.type === "code" && renderedText(node) === "more").length, 1);

  /* Copy path writes the route's URL to the clipboard and says so. */
  const copied = [];
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async (text) => { copied.push(text); } } } });
  t.after(() => (descriptor ? Object.defineProperty(globalThis, "navigator", descriptor) : delete globalThis.navigator));
  await clickRendered(one((node) => node.type === "button" && node.props["aria-label"] === "Copy /api/bare", "Copy path"));
  rerender();
  assert.deepEqual(copied, ["/api/bare"]);
  assert.match(renderedText(one((node) => node.props?.["data-api-route"] === "/api/bare", "bare route")), /Copied/);
});
