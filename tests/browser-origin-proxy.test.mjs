import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { register } from "node:module";
import path from "node:path";
import ts from "typescript";
import { PROXY_BODY_LIMIT_BYTES, UNPROXIED_BODY_ROUTES } from "@/lib/server/browser-origin";
import { PRISM_PARITY_MAX_BYTES } from "@/lib/lab/prism-parity-intake-server";
import { addShot, createProject, getProjectReadOnly } from "@/lib/projects/store";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

/**
 * THE PROXY COVERS EVERY ROUTE AND PAGE, AND THE UPLOAD ROUTES IT LEAVES OUT GUARD THEMSELVES (security A2, 2026-11-23).
 *
 * proxy.ts runs lib/server/browser-origin.ts's rule before every route and page its matcher covers. Next copies the
 * body of every request the proxy sees and silently cuts the copy at 10 MB, so the upload routes are left out of the
 * matcher and call the rule themselves, first. Four things keep that true as routes are added:
 *
 *   (a) the real `proxy` export, called with NextRequest across the browser-origin matrix, refuses and passes;
 *   (b) the real matcher, through the matcher helper the installed Next exports (`unstable_doesMiddlewareMatch`;
 *       Next's own docs call it `unstable_doesProxyMatch`, which 16.4.3 does not export), covers every route file and
 *       page except exactly the listed upload routes, in every spelling Next would match;
 *   (c) every route that reads a body the proxy cannot hold intact (multipart, raw bytes, an unbounded stream,
 *       non-JSON text), directly or through a lib helper, is listed, and every handler of a listed route calls the
 *       rule as its first statement with the listed body types;
 *   (d) each listed handler, called with a cross-site request and a valid body, answers 403 without reading the body
 *       or writing anything.
 */
const ROOT = process.cwd();
const { proxy, config } = await import("@/proxy");
const { NextRequest } = await import("next/server.js");
const matcherModule = await import("next/experimental/testing/server.js");
const doesMiddlewareMatch = matcherModule.unstable_doesMiddlewareMatch ?? matcherModule.default?.unstable_doesMiddlewareMatch;

const HANDLER_NAMES = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const LISTED = new Map(UNPROXIED_BODY_ROUTES.map((entry) => [entry.file, entry]));

/* ── (a) the proxy export ─────────────────────────────────────────────────────────────────────────────────────── */

const NEXT_URL = "http://localhost:3000/api/projects/00000000-0000-4000-8000-000000000000/shots";
const next = (method, headers = {}, url = NEXT_URL) => new NextRequest(url, { method, headers });
const tunnel = (method, extra = {}, host = "127.0.0.1:3001") =>
  next(method, { host, origin: `http://${host}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", ...extra });
const JSON_BODY = { "content-type": "application/json", "content-length": "64" };

async function refusal(response) {
  assert.ok(response instanceof Response, "a refusal is a Response the proxy hands back to Next");
  assert.equal(response.headers.get("cache-control"), "no-store");
  return { status: response.status, ...(await response.json()) };
}

test("(a) the proxy passes the Studio's own pages, the tunnel and local tools through untouched", () => {
  for (const [name, request] of [
    ["the UI's JSON write through the tunnel", tunnel("POST", JSON_BODY)],
    ["the Spark's own browser", tunnel("PATCH", JSON_BODY, "localhost:3000")],
    ["a bodiless same-origin DELETE", tunnel("DELETE", { "content-length": "0" })],
    ["curl's default form-encoded POST", next("POST", { host: "127.0.0.1:3000", "content-type": "application/x-www-form-urlencoded", "content-length": "9" })],
    ["Node fetch's JSON POST", next("POST", { host: "127.0.0.1:3000", "sec-fetch-mode": "cors", ...JSON_BODY })],
    ["a page load through the tunnel", next("GET", { host: "127.0.0.1:3001", "sec-fetch-site": "none", "sec-fetch-mode": "navigate" }, "http://localhost:3000/projects")],
    ["a link followed from another website", next("GET", { host: "127.0.0.1:3001", "sec-fetch-site": "cross-site" }, "http://localhost:3000/projects")],
    ["an RSC navigation fetch", next("GET", { host: "127.0.0.1:3001", "sec-fetch-site": "same-origin", rsc: "1" }, "http://localhost:3000/projects")],
    ["a body of exactly the 10 MiB the proxy copies intact", tunnel("POST", { "content-type": "application/json", "content-length": String(PROXY_BODY_LIMIT_BYTES) })],
    ["a GET's declared length is not copied, so not limited", next("GET", { host: "127.0.0.1:3000", "content-length": String(PROXY_BODY_LIMIT_BYTES * 4) })],
  ]) assert.equal(proxy(request), undefined, name);
});

test("(a) the proxy refuses another website's writes, rebound names and the wrong body type in fixed JSON", async () => {
  for (const [name, request, status, code] of [
    ["a cross-site simple POST", tunnel("POST", { "sec-fetch-site": "cross-site", origin: "https://evil.invalid", "content-type": "text/plain", "content-length": "9" }), 403, "cross-site"],
    ["same-site from ComfyUI's port", tunnel("POST", { "sec-fetch-site": "same-site", origin: "http://127.0.0.1:8188", ...JSON_BODY }), 403, "same-site"],
    ["Origin null", next("POST", { host: "127.0.0.1:3001", origin: "null", ...JSON_BODY }), 403, "origin-null"],
    ["a foreign Origin from an older browser", next("POST", { host: "127.0.0.1:3001", origin: "https://evil.invalid", ...JSON_BODY }), 403, "cross-origin"],
    ["an Origin/Host port mismatch", next("DELETE", { host: "127.0.0.1:3001", origin: "http://127.0.0.1:3000" }), 403, "cross-origin"],
    ["a rebound name writing", tunnel("POST", JSON_BODY, "rebind.invalid:3001"), 403, "host-not-allowed"],
    ["a rebound name reading a page", next("GET", { host: "rebind.invalid:3001", "sec-fetch-site": "same-origin" }, "http://localhost:3000/projects"), 403, "host-not-allowed"],
    ["a rebound name reading an API", next("GET", { host: "rebind.invalid:3000", "sec-fetch-site": "same-origin" }, "http://localhost:3000/api/health"), 403, "host-not-allowed"],
    /* The shapes a real browser sends from a rebound plain-HTTP page: no Fetch Metadata at all on a read, Origin only on
     * a write (headless Chromium 149 on the Spark, 2026-11-23). Only the Host can refuse the read. */
    ["a rebound page's real same-origin read of a page (Host and Referer only)", next("GET", { host: "rebind.invalid:3001", referer: "http://rebind.invalid:3001/" }, "http://localhost:3000/projects"), 403, "host-not-allowed"],
    ["a rebound page's real same-origin read of the API (Host and Referer only)", next("GET", { host: "rebind.invalid:3001", referer: "http://rebind.invalid:3001/" }, "http://localhost:3000/api/projects"), 403, "host-not-allowed"],
    ["a rebound page's real write (Origin, no Fetch Metadata)", next("POST", { host: "rebind.invalid:3001", origin: "http://rebind.invalid:3001", ...JSON_BODY }), 403, "host-not-allowed"],
    ["a rebound name asking the image optimizer for a picture", next("GET", { host: "rebind.invalid:3000", "sec-fetch-site": "same-origin" }, "http://localhost:3000/_next/image?url=%2Fapi%2Fcomfy%2Fview&w=64&q=75"), 403, "host-not-allowed"],
    ["the UI's write sent as text/plain", tunnel("POST", { "content-type": "text/plain;charset=UTF-8", "content-length": "17" }), 415, "media-type"],
    ["the UI's write sent as a form", tunnel("PUT", { "content-type": "application/x-www-form-urlencoded", "content-length": "17" }), 415, "media-type"],
    ["multipart to a JSON route", tunnel("POST", { "content-type": "multipart/form-data; boundary=x", "content-length": "1700" }), 415, "media-type"],
  ]) {
    const answer = await refusal(proxy(request));
    assert.equal(answer.status, status, name);
    assert.equal(answer.code, code, name);
    assert.match(answer.error, /not a login/, name);
  }
});

test("(a) a Server Action from the Studio's own page passes with the body Next's client encodes; nothing else gains it", async () => {
  const PAGE = "http://localhost:3000/projects";
  const page = (extra) => ({ host: "127.0.0.1:3001", origin: "http://127.0.0.1:3001", "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", ...extra });
  const action = (extra) => page({ "next-action": "7f3a9c", accept: "text/x-component", ...extra });
  for (const [name, headers] of [
    ["an action's text/plain argument list", action({ "content-type": "text/plain;charset=UTF-8", "content-length": "40" })],
    ["an action's FormData", action({ "content-type": "multipart/form-data; boundary=x", "content-length": "900" })],
  ]) assert.equal(proxy(next("POST", headers, PAGE)), undefined, name);
  const refusedAs = async (request, status, code) => {
    const answer = await refusal(proxy(request));
    assert.equal(answer.status, status);
    assert.equal(answer.code, code);
  };
  await refusedAs(next("POST", action({ "sec-fetch-site": "cross-site", origin: "https://evil.invalid", "content-type": "text/plain", "content-length": "40" }), PAGE), 403, "cross-site");
  await refusedAs(next("POST", action({ "content-type": "text/plain", "content-length": "40" }), "http://localhost:3000/api/projects"), 415, "media-type");
  await refusedAs(next("POST", page({ "content-type": "text/plain", "content-length": "40" }), PAGE), 415, "media-type");
});

test("(a) a body the proxy would silently cut is refused whole: 413 past 10 MiB, 411 without a length", async () => {
  for (const [name, request] of [
    ["a same-origin JSON write one byte past the copy limit", tunnel("POST", { "content-type": "application/json", "content-length": String(PROXY_BODY_LIMIT_BYTES + 1) })],
    ["a local tool's 12 MB JSON POST", next("POST", { host: "127.0.0.1:3000", "content-type": "application/json", "content-length": String(12 * 1024 * 1024) })],
    ["a large DELETE body", next("DELETE", { host: "127.0.0.1:3000", "content-length": String(64 * 1024 * 1024) })],
  ]) {
    const answer = await refusal(proxy(request));
    assert.equal(answer.status, 413, name);
    assert.equal(answer.code, "body-too-large", name);
  }
  const chunked = await refusal(proxy(next("POST", { host: "127.0.0.1:3000", "content-type": "application/json", "transfer-encoding": "chunked" })));
  assert.equal(chunked.status, 411);
  assert.equal(chunked.code, "length-required");
  const crossSiteAndHuge = await refusal(proxy(tunnel("POST", { "sec-fetch-site": "cross-site", origin: "https://evil.invalid", "content-type": "text/plain", "content-length": String(PROXY_BODY_LIMIT_BYTES * 2) })));
  assert.equal(crossSiteAndHuge.status, 403, "where a request came from is judged before its size");
});

/* ── (b) the matcher ──────────────────────────────────────────────────────────────────────────────────────────── */

function walk(directory, name) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return walk(full, name);
    return entry.name === name ? [path.relative(ROOT, full).split(path.sep).join("/")] : [];
  });
}

const routeFiles = walk(path.join(ROOT, "app", "api"), "route.ts").sort();
const pageFiles = walk(path.join(ROOT, "app"), "page.tsx").sort();

/** A URL Next would route to this file: each dynamic segment filled with a sample value. */
function sampleUrl(file) {
  const segments = file.split("/").slice(1, -1).map((segment) => (/^\[.+\]$/.test(segment) ? "a1b2c3" : segment));
  return `/${segments.join("/")}`;
}

/** What Next does at run time: the proxy runs when the matcher accepts the raw path OR its decoded form. */
function proxyRuns(pathAndQuery) {
  const url = `http://localhost:3000${pathAndQuery}`;
  if (doesMiddlewareMatch({ config, url })) return true;
  const pathname = new URL(url).pathname;
  let decoded = pathname;
  try { decoded = decodeURIComponent(pathname); } catch { return false; }
  return decoded !== pathname && doesMiddlewareMatch({ config, url: `http://localhost:3000${decoded}` });
}

test("(b) the matcher is one literal path pattern, as Next requires", () => {
  assert.equal(typeof doesMiddlewareMatch, "function", "next/experimental/testing/server exports unstable_doesMiddlewareMatch");
  assert.equal(Array.isArray(config.matcher) ? config.matcher.length : 1, 1);
  const source = readFileSync(path.join(ROOT, "proxy.ts"), "utf8");
  assert.doesNotMatch(source, /export const config\s*=\s*\{[^}]*\$\{/s, "no interpolation: Next reads the matcher from the source");
  assert.doesNotMatch(source, /\bruntime\s*:/, "Next 16 runs proxy.ts in Node.js only; setting a runtime fails the build");
});

test("(b) every API route and page runs behind the proxy except exactly the listed upload routes", () => {
  assert.ok(routeFiles.length > 300, `the walk reached ${routeFiles.length} route files; it should reach every route`);
  assert.ok(pageFiles.length > 15, `the walk reached ${pageFiles.length} pages`);
  for (const file of LISTED.keys()) assert.ok(routeFiles.includes(file), `${file} is listed but does not exist`);
  const wrong = [];
  for (const file of [...routeFiles, ...pageFiles]) {
    const expected = !LISTED.has(file);
    if (proxyRuns(sampleUrl(file)) !== expected) wrong.push(`${file} (${sampleUrl(file)}): proxy ${expected ? "should" : "should not"} run`);
  }
  assert.deepEqual(wrong, []);
});

test("(b) a listed route spelled any other way still meets the proxy; only Next's assets and the radio shelf skip it", () => {
  for (const file of LISTED.keys()) {
    const url = sampleUrl(file);
    const last = url.lastIndexOf("/") + 1;
    for (const variant of [
      `${url}/`,                                                        // Next redirects this before the proxy, but if not, it is covered
      `${url.slice(0, last)}%${url.charCodeAt(last).toString(16)}${url.slice(last + 1)}`, // a percent-encoded letter
      url.toUpperCase(),
      `${url}.json`,
      `${url}/extra`,
    ]) assert.equal(proxyRuns(variant), true, `${variant} must not slip past the proxy`);
  }
  for (const covered of [
    "/", "/api/health", "/logo.png", "/projects/a1b2c3/storyboard-sheet", "/projects.rsc",
    "/_next/image?url=%2Fapi%2Fcomfy%2Fview&w=64&q=75", "/api/projects/a%2Fb/shots", "/api/lab/inputs-other",
    "/api/projects/p/song/reading", "/api/characters/adopted-pictures",
  ]) assert.equal(proxyRuns(covered), true, covered);
  for (const skipped of [
    "/_next/static/chunks/main.js", "/_next/static/css/app.css", "/__nextjs_original-stack-frames", "/favicon.ico",
    "/icon.svg", "/ZeroBandwidth_Radio/track-01.mp3",
  ]) assert.equal(proxyRuns(skipped), false, skipped);
});

/* ── (c) classification ───────────────────────────────────────────────────────────────────────────────────────── */

/**
 * Reads that stream a bounded JSON body. The proxy holds a body this small intact, so these routes stay behind it.
 * Each entry is a reviewed decision with its bound; a new stream reader that is not here must be listed instead.
 */
const BOUNDED_JSON_STREAMS = new Map([
  ["lib/forensics/http.ts", "readForensicJson: application/json from every client, 32 KiB by default"],
  ["lib/forensics/oracle-reconciliation-server.ts", "application/json from every client, 32 KiB"],
  ["app/api/forensics/cases/[id]/reports/route.ts", "a case-report selection: application/json, 32 KiB"],
  ["app/api/forensics/cases/[id]/lineage/route.ts", "a lineage declaration: application/json, 32 KiB"],
  ["app/api/forensics/cases/[id]/investigation/route.ts", "an investigator revision: application/json, 32 KiB"],
  ["app/api/forensics/cases/[id]/investigator-reports/route.ts", "a report selection: application/json, 32 KiB"],
  ["app/api/lab/runs/[id]/prism/parity/route.ts", `a parity verdict's original JSON bytes, at most PRISM_PARITY_MAX_BYTES (${PRISM_PARITY_MAX_BYTES})`],
]);
const READ_KINDS = { formData: "multipart", arrayBuffer: "bytes", blob: "bytes", body: "stream", text: "text", json: "json" };
const astCache = new Map();

function astOf(file) {
  if (!astCache.has(file)) {
    astCache.set(file, ts.createSourceFile(file, readFileSync(path.join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
  }
  return astCache.get(file);
}

function resolveModule(specifier) {
  if (!specifier.startsWith("@/lib/")) return null;
  const stem = specifier.slice(2);
  return [`${stem}.ts`, `${stem}/index.ts`].find((candidate) => existsSync(path.join(ROOT, candidate))) ?? null;
}

/** Names this module imports from each repository lib module. */
function importsOf(ast) {
  const imported = new Map();
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly) continue;
    const module = resolveModule(statement.moduleSpecifier.text);
    const bindings = statement.importClause?.namedBindings;
    if (!module || !bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) if (!element.isTypeOnly) imported.set(element.name.text, module);
  }
  return imported;
}

function isRequestParameter(node, ast) {
  return ts.isParameter(node) && ts.isIdentifier(node.name)
    && (/\b(Next)?Request\b/.test(node.type?.getText(ast) ?? "") || /^_?(request|req)$/.test(node.name.text));
}

function enclosingFunction(node) {
  let owner = node.parent;
  while (owner && !ts.isFunctionLike(owner)) owner = owner.parent;
  return owner ?? node.getSourceFile();
}

const JSON_PARSE = /JSON\.parse\(|\bparse[A-Z]\w*\(|\.parseRequest\(|\breadAgentJson\(/;

/** This module's own functions that parse JSON, by name (`function requestObject(raw) { ... JSON.parse(raw) ... }`). */
function localJsonParsers(ast) {
  const names = new Set();
  (function visit(node) {
    const named = ts.isFunctionDeclaration(node) ? node.name?.text
      : ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isFunctionLike(node.initializer) ? node.name.text : null;
    if (named && JSON_PARSE.test(node.getText(ast))) names.add(named);
    ts.forEachChild(node, visit);
  })(ast);
  return names;
}

/** Text read from a request and handed to a JSON parser (inline or a local helper) in the same function is a JSON body. */
function parsesJson(fn, ast) {
  const text = fn.getText(ast);
  return JSON_PARSE.test(text) || [...localJsonParsers(ast)].some((name) => new RegExp(`\\b${name}\\(`).test(text));
}

/**
 * Every way this module reads a request body, and the lib modules it hands a request (or a whole handler) to.
 * A request is a parameter typed Request/NextRequest or named request/req.
 */
function moduleReads(file, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const ast = astOf(file);
  const requestNames = new Set();
  (function collect(node) {
    if (isRequestParameter(node, ast)) requestNames.add(node.name.text);
    ts.forEachChild(node, collect);
  })(ast);
  const imported = importsOf(ast);
  const reads = [];
  const delegated = new Set();
  const isRequest = (node) => (ts.isIdentifier(node) && requestNames.has(node.text))
    || (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "clone"
      && ts.isIdentifier(node.expression.expression) && requestNames.has(node.expression.expression.text));
  (function visit(node) {
    if (ts.isPropertyAccessExpression(node) && isRequest(node.expression) && READ_KINDS[node.name.text]) {
      let kind = READ_KINDS[node.name.text];
      if (kind === "text") kind = parsesJson(enclosingFunction(node), ast) ? "json" : "text";
      if (kind === "stream" && BOUNDED_JSON_STREAMS.has(file)) kind = "bounded-json-stream";
      reads.push({ kind, file });
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && imported.has(node.expression.text)
      && node.arguments.some((argument) => isRequest(argument))) delegated.add(imported.get(node.expression.text));
    ts.forEachChild(node, visit);
  })(ast);
  // A handler exported as `export const POST = factory(...)` or `= handlers.POST` takes its request inside lib.
  const followed = new Set();
  for (const statement of ast.statements) {
    if (!ts.isVariableStatement(statement) || !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !HANDLER_NAMES.includes(declaration.name.text) || !declaration.initializer) continue;
      followed.add(declaration);
      (function names(node) {
        if (ts.isIdentifier(node)) {
          if (imported.has(node.text)) delegated.add(imported.get(node.text));
          for (const local of ast.statements) {
            if (!ts.isVariableStatement(local)) continue;
            for (const d of local.declarationList.declarations) {
              if (!ts.isIdentifier(d.name) || d.name.text !== node.text || !d.initializer || followed.has(d)) continue;
              followed.add(d);
              names(d.initializer);
            }
          }
        }
        ts.forEachChild(node, names);
      })(declaration.initializer);
    }
  }
  for (const module of delegated) reads.push(...moduleReads(module, seen));
  return reads;
}

const NEEDS_LISTING = new Set(["multipart", "bytes", "stream", "text"]);

test("(c) every route that reads a body the proxy cannot hold intact is listed, and every listed route reads one", () => {
  const unlisted = [];
  const stale = [];
  for (const file of routeFiles) {
    const kinds = new Set(moduleReads(file).map((read) => read.kind));
    const needs = [...kinds].filter((kind) => NEEDS_LISTING.has(kind));
    if (needs.length && !LISTED.has(file)) unlisted.push(`${file} reads ${needs.join(", ")}`);
    if (!needs.length && LISTED.has(file)) stale.push(file);
  }
  assert.deepEqual(unlisted, [], "list the route in UNPROXIED_BODY_ROUTES (and proxy.ts's matcher) and guard it in-route, or read JSON");
  assert.deepEqual(stale, [], "a listed route that reads no upload should be behind the proxy again");
  // The classifier sees what it must: the helper-owned uploads and the bounded streams.
  const kindsOf = (file) => new Set(moduleReads(file).map((read) => read.kind));
  assert.ok(kindsOf("app/api/projects/[projectId]/song/route.ts").has("multipart"), "attachAudioSlot's form is found through project-audio-route.ts");
  assert.ok(kindsOf("app/api/projects/[projectId]/edit-sequence/audio/route.ts").has("multipart"), "and edit-audio-import-server.ts's");
  assert.ok(kindsOf("app/api/forensics/cases/route.ts").has("bounded-json-stream"), "readForensicJson is a bounded JSON stream");
  assert.ok(kindsOf("app/api/system/host-logs/journal/route.ts").has("text"), "a text/plain log is not JSON");
  assert.ok(kindsOf("app/api/agent/generate-image/route.ts").has("json"), "the agent API's text is parsed as JSON (readAgentJson)");
  assert.ok(!kindsOf("app/api/agent/generate-image/route.ts").has("text"));
  for (const [file, reason] of BOUNDED_JSON_STREAMS) {
    assert.ok(moduleReads(file).some((read) => read.kind === "bounded-json-stream"), `${file} (${reason}) no longer streams a body; drop it here`);
  }
  assert.ok(PRISM_PARITY_MAX_BYTES < PROXY_BODY_LIMIT_BYTES, "the parity verdict fits the proxy's copy");
});

function exportedHandlers(ast) {
  const handlers = [];
  for (const statement of ast.statements) {
    const exported = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    if (ts.isFunctionDeclaration(statement) && HANDLER_NAMES.includes(statement.name?.text)) handlers.push(statement);
    else if (ts.isVariableStatement(statement)
      && statement.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && HANDLER_NAMES.includes(d.name.text))) handlers.push(statement);
  }
  return handlers;
}

/** `const refused = refuseBrowserRequest(<request>, opts?); if (refused) return refused;` as the first two statements. */
function guardOf(fn, ast) {
  const [first, second] = fn.body.statements;
  const request = fn.parameters[0]?.name.getText(ast);
  if (!first || !ts.isVariableStatement(first)) return null;
  const [declaration] = first.declarationList.declarations;
  const call = declaration?.initializer;
  if (!ts.isIdentifier(declaration.name) || !call || !ts.isCallExpression(call) || call.expression.getText(ast) !== "refuseBrowserRequest") return null;
  if (call.arguments[0]?.getText(ast) !== request) return null;
  const name = declaration.name.text;
  if (!second || !ts.isIfStatement(second) || second.expression.getText(ast) !== name
    || !/^(\{\s*)?return\s+\w+;?(\s*\})?$/.test(second.thenStatement.getText(ast)) || !second.thenStatement.getText(ast).includes(name)) return null;
  const options = call.arguments[1];
  if (!options) return { bodyTypes: null };
  const property = ts.isObjectLiteralExpression(options) && options.properties.find((p) => p.name?.getText(ast) === "bodyTypes");
  if (!property || !ts.isArrayLiteralExpression(property.initializer)) return { bodyTypes: "unreadable" };
  return { bodyTypes: property.initializer.elements.map((element) => (ts.isStringLiteral(element) ? element.text : "unreadable")) };
}

test("(c) every handler of a listed route runs the rule first, with exactly the listed body types", () => {
  const problems = [];
  for (const [file, entry] of LISTED) {
    const ast = astOf(file);
    const handlers = exportedHandlers(ast);
    const writes = new Set();
    for (const handler of handlers) {
      if (!ts.isFunctionDeclaration(handler)) { problems.push(`${file}: export its handlers as functions so the first statement can be checked`); continue; }
      const method = handler.name.text;
      if (WRITE_METHODS.has(method)) writes.add(method);
      if (file === "app/api/forensics/cases/[id]/evidence/route.ts" && method === "POST") {
        const [first] = handler.body.statements;
        const call = first && ts.isTryStatement(first) ? first.tryBlock.statements[0] : null;
        if (!call || call.getText(ast) !== `assertForensicMutationOrigin(${handler.parameters[0].name.getText(ast)});`) {
          problems.push(`${file} POST: the first statement must be assertForensicMutationOrigin(request)`);
        }
        continue;
      }
      const guard = guardOf(handler, ast);
      if (!guard) { problems.push(`${file} ${method}: the first statement must be refuseBrowserRequest(request, ...) and return its refusal`); continue; }
      if (WRITE_METHODS.has(method)) {
        const listed = entry.methods[method];
        if (!listed) problems.push(`${file} ${method}: not in UNPROXIED_BODY_ROUTES`);
        else if (JSON.stringify([...(guard.bodyTypes ?? ["application/json"])].sort()) !== JSON.stringify([...listed].sort())) {
          problems.push(`${file} ${method}: guards ${JSON.stringify(guard.bodyTypes)} but lists ${JSON.stringify(listed)}`);
        }
      }
    }
    for (const method of Object.keys(entry.methods)) if (!writes.has(method)) problems.push(`${file}: lists ${method}, which it does not export`);
  }
  assert.deepEqual(problems, []);
});

/* ── (d) behaviour of each listed handler ─────────────────────────────────────────────────────────────────────── */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Every file under the test's isolated data root, with its hash: nothing a refused request does may change it. */
function snapshot() {
  const root = path.dirname(process.env.ZB_TEST_PROJECT_DATA_DIR);
  const files = {};
  (function visit(directory) {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (statSync(full).isFile()) files[path.relative(root, full)] = sha(readFileSync(full));
    }
  })(root);
  return files;
}

/** A body each declared type of a listed route would accept. */
function validBody(type) {
  if (type === "multipart/form-data") {
    const form = new FormData();
    for (const field of ["image", "file", "audio", "video", "midi", "files"]) form.append(field, new File([PNG], "probe.png", { type: "image/png" }));
    for (const [field, value] of Object.entries({ view: "front", laneId: "lead", label: "probe", roles: "scene-board", scope: "project", batchId: randomUUID() })) form.append(field, value);
    return { body: form, headers: {} };
  }
  if (type === "application/json") return { body: JSON.stringify({ from: "cast" }), headers: { "content-type": "application/json" } };
  if (type === "text/plain") return { body: "2026-11-23T00:00:00 probe\n", headers: { "content-type": "text/plain" } };
  const media = type.endsWith("/*") ? `${type.slice(0, -1)}mp4` : type;
  return { body: PNG, headers: { "content-type": media, "x-forensic-filename": "probe.bin" } };
}

function crossSite(url, method, type) {
  const { body, headers } = validBody(type);
  const request = new Request(url, {
    method,
    body,
    headers: { host: "127.0.0.1:3001", origin: "https://evil.invalid", "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors", ...headers },
  });
  return request;
}

test("(d) each listed handler refuses a cross-site write with a valid body before reading it, and writes nothing", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("a refused request must never reach ComfyUI or any service"); });
  const project = await createProject({ name: "Browser-origin probe", ltxRenderBudgetId: "native" });
  const shot = await addShot(project.id, { prompt: "A probe shot." });
  const projectBefore = await getProjectReadOnly(project.id);
  const params = { projectId: project.id, shotId: shot.id, id: randomUUID(), trackId: randomUUID() };
  // Import every handler first, so whatever a module does when it loads is not counted as a write.
  const routes = new Map();
  for (const file of LISTED.keys()) routes.set(file, await import(`@/${file.replace(/\.ts$/, "")}`));
  const before = snapshot();
  let calls = 0;
  for (const [file, entry] of LISTED) {
    const route = routes.get(file);
    const url = `http://localhost:3000${sampleUrl(file).replace(/a1b2c3/g, (_match, offset, whole) => (whole.slice(0, offset).endsWith("/shots/") ? shot.id : project.id))}`;
    for (const [method, types] of Object.entries(entry.methods)) {
      for (const type of types) {
        const request = crossSite(url, method, type);
        for (const reader of ["formData", "json", "text", "arrayBuffer", "blob"]) {
          t.mock.method(request, reader, async () => assert.fail(`${file} ${method} read its body before refusing a cross-site request`));
        }
        const response = await route[method](request, { params: Promise.resolve(params) });
        calls += 1;
        assert.equal(response.status, 403, `${file} ${method} ${type}`);
        assert.equal(request.bodyUsed, false, `${file} ${method} ${type}: the body stream was opened`);
        const answer = await response.json();
        if (file.startsWith("app/api/forensics/")) assert.equal(answer.error, "Cross-site forensic mutations are refused.");
        else assert.equal(answer.code, "cross-site", `${file} ${method}`);
      }
    }
    if (typeof route.GET === "function") {
      const rebound = new Request(url, { method: "GET", headers: { host: "rebind.invalid:3001", "sec-fetch-site": "same-origin" } });
      const response = await route.GET(rebound, { params: Promise.resolve(params) });
      assert.equal(response.status, 403, `${file} GET from a rebound name`);
      assert.equal((await response.json()).code, "host-not-allowed");
    }
  }
  assert.ok(calls >= 25, `exercised ${calls} write handlers`);
  assert.deepEqual(snapshot(), before, "a refused request changed the isolated data");
  assert.deepEqual(await getProjectReadOnly(project.id), projectBefore);
});

test("(d) a listed route enforces its own body types for the Studio's pages (415), as the proxy does elsewhere", async () => {
  const song = await import("@/app/api/projects/[projectId]/song/route");
  const voices = await import("@/app/api/voices/route");
  const journal = await import("@/app/api/system/host-logs/journal/route");
  const sameOrigin = (url, method, type) => new Request(url, {
    method, body: "x".repeat(12),
    headers: { host: "127.0.0.1:3001", origin: "http://127.0.0.1:3001", "sec-fetch-site": "same-origin", "content-type": type, "content-length": "12" },
  });
  const params = { params: Promise.resolve({ projectId: randomUUID() }) };
  for (const [handler, request] of [
    [song.POST, sameOrigin("http://localhost:3000/api/projects/x/song", "POST", "text/plain")],
    [song.PATCH, sameOrigin("http://localhost:3000/api/projects/x/song", "PATCH", "multipart/form-data; boundary=x")],
    [voices.POST, sameOrigin("http://localhost:3000/api/voices", "POST", "application/json")],
    [journal.POST, sameOrigin("http://localhost:3000/api/system/host-logs/journal", "POST", "application/json")],
  ]) {
    const response = await handler(request, params);
    assert.equal(response.status, 415);
    assert.equal((await response.json()).code, "media-type");
    assert.equal(request.bodyUsed, false);
  }
});
