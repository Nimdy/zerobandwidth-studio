import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { scanUiApiCalls, unproxiedBodyRoutes } from "../scripts/scan-ui-api-calls.mjs";
import { UNPROXIED_BODY_ROUTES } from "@/lib/server/browser-origin";

async function fixture(t, files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ui-api-wiring-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const [name, source] of Object.entries({ "lib/api-client.ts": "", ...files })) {
    const filename = path.join(root, name); await fs.mkdir(path.dirname(filename), { recursive: true }); await fs.writeFile(filename, source);
  }
  return root;
}

test("API wiring discovers an untracked TypeScript hook reached from a client component", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'import { useRead } from "./use-read"; export function Screen() { useRead(); return <div/>; }',
    "components/use-read.ts": 'export function useRead() { return fetch("/api/missing-hook-route"); }',
  });
  const scanned = scanUiApiCalls(["components/**/*.tsx"], root);
  assert.equal(scanned.problems.length, 1);
  assert.equal(scanned.problems[0].url, "/api/missing-hook-route");
  assert.match(scanned.problems[0].problem, /no route/);
});

test("API wiring resolves nested template URLs and reads the verb only from that fetch's options", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'export function read(projectId) { fetch(`/api/director${projectId ? `?projectId=${projectId}` : ""}`); fetch("/api/other", { method: "POST" }); }',
    "app/api/other/route.ts": "export async function POST() {}",
  });
  const scanned = scanUiApiCalls(["components/**/*.tsx"], root);
  assert.equal(scanned.problems.length, 1, "the nested URL must remain in the closed set");
  assert.equal(scanned.problems[0].url, "/api/director");
  assert.equal(scanned.problems[0].verb, "GET", "a following POST cannot change an earlier GET");
});

test("API wiring resolves lexical constants and imported URL helpers without guessing a route", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'import { sourceUrl as url } from "@/lib/urls"; const endpoint = "/api/outside"; export function read(id) { const endpoint = id ? url(id) : "/api/empty"; fetch(endpoint); }',
    "lib/urls.ts": 'export function sourceUrl(id) { return `/api/workflows/${encodeURIComponent(id)}/source`; }',
    "app/api/workflows/[id]/source/route.ts": "export async function GET() {}",
  });
  const scanned = scanUiApiCalls(["components/**/*.tsx"], root);
  assert.deepEqual(scanned.problems.map(({url, problem}) => ({url, problem})), [{url:"/api/empty", problem:"no route answers this URL"}]);
});

test("API wiring checks every literal union route choice, including a non-default audio slot", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'import { attach } from "@/lib/api-client"; export function Screen() { return <button onClick={() => attach("id", "voiceover")}/>; }',
    "lib/api-client.ts": 'type Slot = "song" | "voiceover"; export function attach(id: string, slot: Slot = "song") { return fetch(`/api/projects/${id}/${slot}`, {method:"POST"}); }',
    "app/api/projects/[id]/song/route.ts": "export const POST = handler;",
  });
  assert.deepEqual(scanUiApiCalls(["components/**/*.tsx"], root).problems.map(({url}) => url), ["/api/projects/@/voiceover"]);
});

test("API wiring follows aliased client wrappers through a barrel but ignores prose and type-only names", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'import { useThing } from "./use-thing"; import type { unused } from "@/lib/api-client"; // unused()\nexport function Screen() { useThing(); return <div title="unused"/>; }',
    "components/use-thing.ts": 'import { load as renamed } from "@/lib/barrel"; export function useThing() { return renamed(); }',
    "lib/barrel.ts": 'export { wrapper as load } from "./api-client";',
    "lib/api-client.ts": 'export type unused = string; export function unused() { return fetch("/api/not-reached"); } function inner() { return fetch("/api/reached"); } export function wrapper() { return inner(); }',
  });
  assert.deepEqual(scanUiApiCalls(["components/**/*.tsx"], root).problems.map(({url}) => url), ["/api/reached"]);
});

test("API wiring rejects commented, string and differently named route exports", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'fetch("/api/false", {method:"POST"});',
    "app/api/false/route.ts": '// export function POST() {}\nconst prose = "export const POST = handler"; export { POST as GET } from "./handler";',
  });
  assert.equal(scanUiApiCalls(["components/**/*.tsx"], root).problems[0]?.problem, "route app/api/false/route.ts exports no POST");
});

test("API wiring reports opaque URLs and methods explicitly and inventories external requests", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'function read(endpoint, options) { fetch(endpoint); fetch(undefined); fetch("/api/known", options); fetch("https://example.test/data"); }',
    "app/api/known/route.ts": "export function GET() {}",
  });
  const scanned = scanUiApiCalls(["components/**/*.tsx"], root);
  assert.equal(scanned.problems.filter(({problem}) => /URL could not/.test(problem)).length, 2);
  assert.equal(scanned.problems.filter(({problem}) => /HTTP method/.test(problem)).length, 1);
  assert.equal(scanned.calls.filter(({classification}) => classification === "external").length, 1);
  assert.equal(scanned.calls.length, 4, "every network expression has a disposition");
});

test("API wiring covers browser-qualified fetch, aliases, EventSource and re-exported hook owners", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'import { useRead } from "./barrel"; export function Screen() { useRead(); }',
    "components/barrel.ts": 'export { useRead } from "@/lib/browser-requests";',
    "lib/browser-requests.ts": 'const request = globalThis.fetch; export function useRead() { request("/api/aliased"); window.fetch("/api/qualified"); new EventSource("/api/events"); }',
  });
  const scanned = scanUiApiCalls(["components/**/*.tsx"], root);
  assert.deepEqual(scanned.problems.map(({url}) => url).sort(), ["/api/aliased", "/api/events", "/api/qualified"]);
});

test("API wiring respects options spread order and retains prior method when a spread has no method", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'const headers = {headers:{accept:"json"}}; function read(unknown) { const options = {method:"POST", ...headers}; fetch("/api/known", options); fetch("/api/known", {method:"POST", ...unknown}); fetch("/api/known", {...unknown, method:"POST"}); }',
    "app/api/known/route.ts": "export const POST = handler;",
  });
  const scanned = scanUiApiCalls(["components/**/*.tsx"], root);
  const methods = scanned.problems.filter(({ problem }) => /HTTP method could not/.test(problem));
  assert.equal(methods.length, 1);
  // The POST that spreads an unknown object could carry any body inside it: a write's body is classified, never assumed.
  assert.deepEqual(scanned.problems.filter((problem) => !methods.includes(problem)).map(({ problem }) => problem),
    ["request body could not be classified statically"]);
});

test("API wiring resolves arrow client functions and ignores type-only dependency trees", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'import { read } from "@/lib/api-client"; import type { Config } from "@/lib/unused"; export const Screen = () => <button onClick={read}/>;',
    "lib/api-client.ts": 'export const read = () => fetch("/api/arrow");',
    "lib/unused.ts": 'export type Config = string; fetch("/api/not-in-browser");',
  });
  assert.deepEqual(scanUiApiCalls(["components/**/*.tsx"], root).problems.map(({url}) => url), ["/api/arrow"]);
});

test("API wiring uses Next segment precedence instead of counting later static segments", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'fetch("/api/a/b/c", {method:"POST"});',
    "app/api/a/[middle]/[last]/route.ts": "export function GET() {}",
    "app/api/[first]/b/c/route.ts": "export function POST() {}",
  });
  assert.equal(scanUiApiCalls(["components/**/*.tsx"], root).problems[0]?.problem, "route app/api/a/[middle]/[last]/route.ts exports no POST");
});

test("API wiring accepts actual function, constant and aliased re-export handlers", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'fetch("/api/function"); fetch("/api/constant",{method:"POST"}); fetch("/api/alias",{method:"PATCH"});',
    "app/api/function/route.ts": "export async function GET() {}",
    "app/api/constant/route.ts": "export const POST: Handler = handlers.POST;",
    "app/api/alias/route.ts": 'export { update as PATCH } from "./handler";',
  });
  assert.deepEqual(scanUiApiCalls(["components/**/*.tsx"], root).problems, []);
});

test("API wiring covers destructured browser fetch aliases", async (t) => {
  const root = await fixture(t, {"components/screen.tsx": 'const { fetch: request } = window; request("/api/missing", {method:"POST"});'});
  const scanned = scanUiApiCalls(["components/**/*.tsx"], root);
  assert.equal(scanned.problems.length, 1);
  assert.equal(scanned.problems[0].url, "/api/missing");
  assert.equal(scanned.problems[0].verb, "POST");
});

test("API wiring covers TypeScript wrappers around the browser fetch callee", async (t) => {
  const root = await fixture(t, {"components/screen.tsx": '(window.fetch as typeof fetch)("/api/missing", {method:"POST"});'});
  const scanned = scanUiApiCalls(["components/**/*.tsx"], root);
  assert.equal(scanned.problems.length, 1);
  assert.equal(scanned.problems[0].url, "/api/missing");
  assert.equal(scanned.problems[0].verb, "POST");
});

test("API wiring follows a literal dynamic local import to its request owner", async (t) => {
  const root = await fixture(t, {
    "components/screen.tsx": 'async function open() { const { load } = await import("@/lib/load"); return load(); }',
    "lib/load.ts": 'export function load() { return fetch("/api/missing", {method:"POST"}); }',
  });
  const scanned = scanUiApiCalls(["components/**/*.tsx"], root);
  assert.equal(scanned.problems.length, 1);
  assert.equal(scanned.problems[0].url, "/api/missing");
  assert.equal(scanned.problems[0].verb, "POST");
});

/*
 * WRITE BODIES (security A2, 2026-11-23). The browser-origin rule refuses a browser body its route does not accept,
 * so the scan classifies every write's body from syntax and checks it against UNPROXIED_BODY_ROUTES, read from the
 * scanned tree's lib/server/browser-origin.ts. These fixtures pin each verdict before the real UI is judged by it.
 */
const ORIGIN_MODULE = `const MULTIPART = "multipart/form-data";
export const UNPROXIED_BODY_ROUTES = Object.freeze([
  { file: "app/api/upload/route.ts", methods: { POST: [MULTIPART, "video/*"] }, reason: "an upload" },
  { file: "app/api/log/route.ts", methods: { POST: ["text/plain"] }, reason: "a log" },
]);`;

test("API wiring classifies each write's body and refuses one its route would refuse", async (t) => {
  const root = await fixture(t, {
    "lib/server/browser-origin.ts": ORIGIN_MODULE,
    "lib/headers.ts": 'export const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };',
    "components/screen.tsx": `import { JSON_HEADERS } from "@/lib/headers";
      const jsonHeaders = { "content-type": "application/json" };
      export async function send(file: File, opaque) {
        await fetch("/api/known", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ a: 1 }) });
        await fetch("/api/known", { method: "PATCH", headers: jsonHeaders, body: "{}" });
        await fetch("/api/known", { method: "DELETE" });
        const form = new FormData(); form.append("file", file);
        await fetch("/api/upload", { method: "POST", body: form });
        await fetch("/api/upload", { method: "POST", headers: { "Content-Type": "video/mp4" }, body: file });
        await fetch("/api/log", { method: "POST", headers: { "content-type": "text/plain" }, body: "line" });
        await fetch("/api/known", { method: "POST", body: JSON.stringify({ missing: "type" }) });
        await fetch("/api/known", { method: "PUT", headers: { "content-type": "text/plain" }, body: "{}" });
        await fetch("/api/known", { method: "POST", body: form });
        await fetch("/api/known", { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file });
        await fetch("/api/upload", { method: "POST", headers: { "content-type": "audio/mpeg" }, body: file });
        await fetch("/api/log", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
        await fetch("/api/known", { method: "POST", headers: jsonHeaders, body: opaque });
      }`,
    "app/api/known/route.ts": "export function POST() {} export function PATCH() {} export function PUT() {} export function DELETE() {}",
    "app/api/upload/route.ts": "export function POST() {}",
    "app/api/log/route.ts": "export function POST() {}",
  });
  const scanned = scanUiApiCalls(["components/**/*.tsx"], root);
  const lines = (fragment) => scanned.problems.filter(({ problem }) => problem.includes(fragment)).map(({ line }) => line);
  assert.deepEqual(scanned.problems.map(({ line }) => line).sort((a, b) => a - b), [11, 12, 13, 14, 15, 16, 17],
    JSON.stringify(scanned.problems.map(({ line, problem }) => ({ line, problem })), null, 1));
  assert.deepEqual(lines("must declare its Content-Type"), [11], "JSON with no type is sent as text/plain");
  assert.deepEqual(lines("accepts application/json, not text/plain"), [12], "a string body to a JSON route must say JSON");
  assert.deepEqual(lines("FormData body goes only to a route in UNPROXIED_BODY_ROUTES"), [13]);
  assert.deepEqual(lines("raw body goes only to a route in UNPROXIED_BODY_ROUTES"), [14]);
  assert.deepEqual(lines("does not accept a raw audio/mpeg body"), [15], "a listed route's own types bound a raw body");
  assert.deepEqual(lines("accepts text/plain, not application/json"), [16]);
  assert.deepEqual(lines("could not be classified"), [17], "an opaque body is a failure, never assumed JSON");
  const bodies = Object.fromEntries(scanned.calls.map((call) => [call.line, call.bodies.join("|")]));
  assert.deepEqual([bodies[4], bodies[5], bodies[6], bodies[8], bodies[9], bodies[10]], ["json", "text", "none", "multipart", "raw", "text"]);
});

test("API wiring reads the real UNPROXIED_BODY_ROUTES from its source, exactly as the module exports it", () => {
  const read = unproxiedBodyRoutes();
  assert.equal(read.size, UNPROXIED_BODY_ROUTES.length);
  for (const entry of UNPROXIED_BODY_ROUTES) assert.deepEqual(read.get(entry.file), entry.methods, entry.file);
});
