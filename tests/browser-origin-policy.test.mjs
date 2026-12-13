import { test } from "node:test";
import assert from "node:assert/strict";
import {
  allowedHostnames,
  browserMarked,
  judgeBrowserRequest,
  LOOPBACK_HOSTNAMES,
  refuseBrowserRequest,
} from "@/lib/server/browser-origin";
import { assertForensicMutationOrigin } from "@/lib/forensics/http";

/**
 * THE BROWSER-ORIGIN RULE, AS A TRUTH TABLE (security A1, 2026-11-23).
 *
 * Every row is a request shape a real client sends. The allowed rows are the
 * clients that must keep working: curl and Python's urllib (no browser
 * headers, form-encoded by default), Node's fetch (`sec-fetch-mode: cors` and
 * nothing else), the owner's browser through the SSH tunnel (Host
 * 127.0.0.1:3001 while Next's own URL says localhost:3000), the Spark's own
 * browser, the forensic corpus script (Origin equal to its base URL), a typed
 * URL, a link followed from another site. The refused rows are what an
 * unrelated website can make the owner's browser send, including a page that
 * rebinds its own DNS name to 127.0.0.1.
 *
 * `request.url` is always Next's listen address, as in production; only the
 * headers differ, because only the headers are the browser's.
 */
const NEXT_URL = "http://localhost:3000/api/projects/00000000-0000-4000-8000-000000000000/shots";
const JSON_BODY = { "content-type": "application/json", "content-length": "17" };

function wire(method, headers = {}) {
  return new Request(NEXT_URL, { method, headers });
}

/** A same-origin browser write through the tunnel, the UI's own shape. */
function tunnel(method, extra = {}, host = "127.0.0.1:3001") {
  return wire(method, { host, origin: `http://${host}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", ...extra });
}

const ALLOWED = [
  ["curl / urllib POST: no browser headers, form-encoded by default", wire("POST", { host: "127.0.0.1:3000", "content-type": "application/x-www-form-urlencoded", "content-length": "9" })],
  ["Node fetch: sec-fetch-mode only, which is not a browser mark", wire("POST", { host: "127.0.0.1:3000", "sec-fetch-mode": "cors", ...JSON_BODY })],
  ["an unmarked POST naming any host (the rule is about browsers)", wire("POST", { host: "spark.lan:3000", "content-type": "text/plain", "content-length": "5" })],
  ["same-origin JSON through the tunnel at 127.0.0.1:3001", tunnel("POST", JSON_BODY)],
  ["same-origin JSON at localhost:3001", tunnel("POST", JSON_BODY, "localhost:3001")],
  ["same-origin JSON at [::1]:3000", tunnel("POST", JSON_BODY, "[::1]:3000")],
  ["same-origin JSON with a charset parameter", tunnel("PATCH", { "content-type": "application/json; charset=utf-8", "content-length": "17" })],
  ["the Spark's own browser at localhost:3000", tunnel("PUT", JSON_BODY, "localhost:3000")],
  ["Origin equal to Host with no Sec-Fetch-Site (the forensic corpus script)", wire("POST", { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", ...JSON_BODY })],
  ["Sec-Fetch-Site none (a typed address)", wire("POST", { host: "127.0.0.1:3001", "sec-fetch-site": "none", ...JSON_BODY })],
  ["a typed-address GET", wire("GET", { host: "127.0.0.1:3001", "sec-fetch-site": "none" })],
  ["a bodiless same-origin DELETE (Content-Length 0, no type)", tunnel("DELETE", { "content-length": "0" })],
  ["a bodiless same-origin POST", tunnel("POST", { "content-length": "0" })],
  ["a link followed from another site: a cross-site GET on a loopback Host", wire("GET", { host: "127.0.0.1:3001", "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" })],
  ["a cross-site HEAD and a CORS preflight", wire("OPTIONS", { host: "127.0.0.1:3001", origin: "https://elsewhere.invalid", "sec-fetch-site": "cross-site" })],
  ["no Host header at all: request.url's own authority", wire("POST", { origin: "http://localhost:3000", "sec-fetch-site": "same-origin", ...JSON_BODY })],
  ["an Origin with a trailing slash still names the origin", wire("POST", { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000/", ...JSON_BODY })],
  ["a browser on a default port sends Host with no port (localhost behind a port-80 forward)", tunnel("POST", JSON_BODY, "localhost")],
  ["and its page loads", wire("GET", { host: "localhost", "sec-fetch-site": "none", "sec-fetch-mode": "navigate" })],
];

const FORBIDDEN = [
  ["a cross-site POST", tunnel("POST", { "sec-fetch-site": "cross-site", origin: "https://evil.invalid", ...JSON_BODY }), "cross-site"],
  ["a cross-site simple POST (text/plain, no preflight)", tunnel("POST", { "sec-fetch-site": "cross-site", origin: "https://evil.invalid", "content-type": "text/plain", "content-length": "9" }), "cross-site"],
  ["same-site from ComfyUI's page at 127.0.0.1:8188", tunnel("POST", { "sec-fetch-site": "same-site", origin: "http://127.0.0.1:8188", ...JSON_BODY }), "same-site"],
  ["same-site from the DSH page at 127.0.0.1:3080", tunnel("DELETE", { "sec-fetch-site": "same-site", origin: "http://127.0.0.1:3080" }), "same-site"],
  ["an unknown Sec-Fetch-Site value", tunnel("POST", { "sec-fetch-site": "cross-origin", ...JSON_BODY }), "unknown-site"],
  ["Origin null (a sandboxed frame or a no-referrer form)", wire("POST", { host: "127.0.0.1:3001", origin: "null", ...JSON_BODY }), "origin-null"],
  ["an unreadable Origin", wire("POST", { host: "127.0.0.1:3001", origin: "http://", ...JSON_BODY }), "origin-invalid"],
  ["a foreign Origin with no Sec-Fetch-Site (an older browser)", wire("POST", { host: "127.0.0.1:3001", origin: "https://evil.invalid", ...JSON_BODY }), "cross-origin"],
  ["Origin and Host on different ports", wire("POST", { host: "127.0.0.1:3001", origin: "http://127.0.0.1:3000", ...JSON_BODY }), "cross-origin"],
  ["Origin on another loopback name", wire("POST", { host: "127.0.0.1:3001", origin: "http://localhost:3001", ...JSON_BODY }), "cross-origin"],
  ["an X-Forwarded-Host spoof never widens the comparison", wire("POST", { host: "127.0.0.1:3001", origin: "https://foreign.invalid", "x-forwarded-host": "foreign.invalid", "x-forwarded-proto": "https", ...JSON_BODY }), "cross-origin"],
  ["an unreadable Host", wire("POST", { host: "foreign.invalid/ignored", origin: "http://localhost:3000", ...JSON_BODY }), "host-invalid"],
  ["a Host the URL parser would rewrite", wire("POST", { host: "127.1:3000", origin: "http://127.0.0.1:3000", ...JSON_BODY }), "host-invalid"],
  ["an explicit default port, which no browser sends and the parser drops", wire("POST", { host: "localhost:80", origin: "http://localhost", ...JSON_BODY }), "host-invalid"],
  ["a Host with no port is compared as sent, never with Next's own port added", wire("POST", { host: "localhost", origin: "http://localhost:3000", "sec-fetch-site": "same-origin", ...JSON_BODY }), "cross-origin"],
  ["DNS rebinding: Host and Origin both rebind.invalid, same-origin POST", tunnel("POST", JSON_BODY, "rebind.invalid:3001"), "host-not-allowed"],
  ["DNS rebinding: the same page READING (GET)", wire("GET", { host: "rebind.invalid:3001", "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" }), "host-not-allowed"],
  ["a loopback-looking name is not loopback", tunnel("POST", JSON_BODY, "localhost.rebind.invalid:3001"), "host-not-allowed"],
  ["a trailing-dot name is not on the list", tunnel("POST", JSON_BODY, "localhost.:3001"), "host-not-allowed"],
];

const UNSUPPORTED_MEDIA = [
  ["text/plain", "text/plain;charset=UTF-8"],
  ["form-encoded", "application/x-www-form-urlencoded"],
  ["multipart", "multipart/form-data; boundary=----x"],
  ["no type at all", null],
];

test("the clients that must keep working are allowed", () => {
  for (const [name, request] of ALLOWED) {
    assert.deepEqual(judgeBrowserRequest(request), { ok: true }, name);
    assert.equal(refuseBrowserRequest(request), null, name);
  }
});

test("what another website can make the browser send is refused with 403, before any body is read", () => {
  for (const [name, request, code] of FORBIDDEN) {
    const verdict = judgeBrowserRequest(request);
    assert.equal(verdict.ok, false, name);
    assert.equal(verdict.status, 403, name);
    assert.equal(verdict.code, code, name);
    assert.equal(request.bodyUsed, false, name);
  }
});

test("a same-origin browser body of the wrong type is refused with 415; the route's own types pass", () => {
  for (const [name, type] of UNSUPPORTED_MEDIA) {
    const headers = { "content-length": "12" };
    if (type) headers["content-type"] = type;
    const verdict = judgeBrowserRequest(tunnel("POST", headers));
    assert.equal(verdict.ok, false, name);
    assert.equal(verdict.status, 415, name);
    assert.equal(verdict.code, "media-type", name);
  }
  const multipart = tunnel("POST", { "content-type": "multipart/form-data; boundary=----x", "content-length": "1200" });
  assert.deepEqual(judgeBrowserRequest(multipart, { bodyTypes: ["multipart/form-data"] }), { ok: true });
  const clip = tunnel("POST", { "content-type": "video/mp4", "content-length": "9000000000" });
  assert.deepEqual(judgeBrowserRequest(clip, { bodyTypes: ["application/json", "video/*", "audio/*"] }), { ok: true });
  assert.equal(judgeBrowserRequest(clip, { bodyTypes: ["audio/*"] }).status, 415, "a family wildcard covers only its own family");
  assert.equal(judgeBrowserRequest(tunnel("POST", { "content-type": "video/", "content-length": "9" }), { bodyTypes: ["video/*"] }).status, 415, "and needs a subtype");
  const chunked = tunnel("POST", { "content-type": "text/plain", "transfer-encoding": "chunked" });
  assert.equal(judgeBrowserRequest(chunked).status, 415, "a chunked body is still a body");
  const unmarked = wire("POST", { host: "127.0.0.1:3000", "content-type": "text/plain", "content-length": "12" });
  assert.deepEqual(judgeBrowserRequest(unmarked), { ok: true }, "the type rule is for browser requests only: curl keeps working");
});

test("the refusal is a fixed JSON sentence that says it is not a login, and is never cached", async () => {
  const response = refuseBrowserRequest(tunnel("POST", { "sec-fetch-site": "cross-site", ...JSON_BODY }));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ["code", "error"]);
  assert.equal(body.code, "cross-site");
  assert.match(body.error, /not a login/);
  const unsupported = refuseBrowserRequest(tunnel("POST", { "content-type": "text/plain", "content-length": "3" }), { bodyTypes: ["multipart/form-data"] });
  assert.equal(unsupported.status, 415);
  assert.match((await unsupported.json()).error, /multipart\/form-data/);
});

test("only Origin and Sec-Fetch-Site mark a browser request", () => {
  assert.equal(browserMarked(wire("POST", { "sec-fetch-mode": "cors", "sec-fetch-dest": "empty", "user-agent": "node" })), false);
  assert.equal(browserMarked(wire("POST", { origin: "http://127.0.0.1:3001" })), true);
  assert.equal(browserMarked(wire("GET", { "sec-fetch-site": "none" })), true);
});

test("the host list is loopback plus ZB_ALLOWED_HOSTS, read when the request is judged", () => {
  assert.deepEqual(allowedHostnames({}), [...LOOPBACK_HOSTNAMES]);
  assert.deepEqual(
    allowedHostnames({ ZB_ALLOWED_HOSTS: " Studio.LAN , 192.0.2.20:3000,2001:db8::5,,*,evil.invalid/x " }),
    ["localhost", "127.0.0.1", "[::1]", "studio.lan", "192.0.2.20", "[2001:db8::5]"],
    "names are lowercased, ports dropped, bare IPv6 bracketed, unreadable entries ignored",
  );
  const lan = tunnel("POST", JSON_BODY, "studio.lan:3000");
  assert.equal(judgeBrowserRequest(lan).code, "host-not-allowed");
  assert.deepEqual(judgeBrowserRequest(lan, { allowedHosts: allowedHostnames({ ZB_ALLOWED_HOSTS: "studio.lan" }) }), { ok: true });
  // A listed name reached on port 80 (a LAN forward): the browser's Host has no port, and it is still that name.
  const portless = { allowedHosts: allowedHostnames({ ZB_ALLOWED_HOSTS: "studio.lan" }) };
  assert.deepEqual(judgeBrowserRequest(tunnel("POST", JSON_BODY, "studio.lan"), portless), { ok: true });
  assert.deepEqual(judgeBrowserRequest(wire("GET", { host: "studio.lan", "sec-fetch-site": "none" }), portless), { ok: true });
  const before = process.env.ZB_ALLOWED_HOSTS;
  process.env.ZB_ALLOWED_HOSTS = "studio.lan";
  try {
    assert.deepEqual(judgeBrowserRequest(lan), { ok: true }, "the process environment is read per request, not at import");
    assert.equal(judgeBrowserRequest(tunnel("POST", JSON_BODY, "rebind.invalid:3000")).code, "host-not-allowed");
  } finally {
    if (before === undefined) delete process.env.ZB_ALLOWED_HOSTS;
    else process.env.ZB_ALLOWED_HOSTS = before;
  }
});

/*
 * THE FORENSIC BOUNDARY DELEGATES AND STAYS STRICTER (tests/forensics-http.test.mjs is unchanged and still passes).
 * Its words are its own; what it newly refuses is same-site pages and rebound names, and it judges every request as a
 * mutation, so a forensic write handler can never be passed by a request that merely says GET.
 */
const forensic = (method, headers) => new Request("http://localhost:3000/api/forensics/cases", { method, headers });

test("the forensic helper refuses same-site pages and DNS rebinding in its own unchanged words", () => {
  const refusedWith = (request, message) => assert.throws(
    () => assertForensicMutationOrigin(request),
    (error) => error.status === 403 && error.message === message,
    message,
  );
  refusedWith(forensic("POST", { host: "127.0.0.1:3001", origin: "http://127.0.0.1:8188", "sec-fetch-site": "same-site" }), "Cross-site forensic mutations are refused.");
  refusedWith(forensic("POST", { host: "127.0.0.1:3001", "sec-fetch-site": "cross-site" }), "Cross-site forensic mutations are refused.");
  refusedWith(forensic("POST", { host: "127.0.0.1:3001", "sec-fetch-site": "unexpected" }), "Cross-site forensic mutations are refused.");
  refusedWith(forensic("POST", { host: "rebind.invalid:3001", origin: "http://rebind.invalid:3001", "sec-fetch-site": "same-origin" }), "Invalid request host.");
  refusedWith(forensic("POST", { host: "foreign.invalid/ignored", origin: "http://localhost:3000" }), "Invalid request host.");
  refusedWith(forensic("POST", { host: "127.0.0.1:3001", origin: "null" }), "Invalid request origin.");
  refusedWith(forensic("POST", { host: "127.0.0.1:3001", origin: "not a url" }), "Invalid request origin.");
  refusedWith(forensic("POST", { host: "127.0.0.1:3001", origin: "http://127.0.0.1:3000" }), "Cross-origin forensic mutations are refused.");
  refusedWith(forensic("GET", { host: "127.0.0.1:3001", "sec-fetch-site": "cross-site" }), "Cross-site forensic mutations are refused.");
});

test("the forensic helper still passes the tunnel, the corpus script and local tools, and leaves the body type to its routes", () => {
  for (const headers of [
    { host: "127.0.0.1:3001", origin: "http://127.0.0.1:3001", "sec-fetch-site": "same-origin" },
    { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "content-type": "application/octet-stream", "content-length": "4096" },
    { host: "127.0.0.1:3000", "content-type": "text/plain", "content-length": "9" },
    {},
  ]) assert.doesNotThrow(() => assertForensicMutationOrigin(forensic("POST", headers)), JSON.stringify(headers));
});

test("rule 1 holds every request to the host when asked (the proxy, the unproxied reads); a write handler holds only browser requests", () => {
  /* A rebound plain-HTTP page's same-origin read carries Host and Referer and nothing else (headless Chromium 149 on the
   * Spark, 2026-11-23): no Origin, no Sec-Fetch-*. Only the Host tells it from curl. */
  const reboundRead = wire("GET", { host: "rebind.invalid:3001", referer: "http://rebind.invalid:3001/" });
  assert.deepEqual(judgeBrowserRequest(reboundRead, { everyRequest: true }).ok, false);
  assert.equal(judgeBrowserRequest(reboundRead, { everyRequest: true }).code, "host-not-allowed");
  assert.deepEqual(judgeBrowserRequest(reboundRead), { ok: true }, "without everyRequest it reads as a local tool: why the proxy passes it");
  for (const [name, request] of [
    ["curl by 127.0.0.1", wire("GET", { host: "127.0.0.1:3000" })],
    ["curl by localhost", wire("POST", { host: "localhost:3000", "content-type": "application/x-www-form-urlencoded", "content-length": "9" })],
    ["Node fetch by [::1]", wire("GET", { host: "[::1]:3000", "sec-fetch-mode": "cors" })],
    ["the tunnel's page load", wire("GET", { host: "127.0.0.1:3001", "sec-fetch-site": "none", "sec-fetch-mode": "navigate" })],
  ]) assert.deepEqual(judgeBrowserRequest(request, { everyRequest: true }), { ok: true }, name);
  assert.equal(judgeBrowserRequest(wire("GET", { host: "studio.lan:3000" }), { everyRequest: true, allowedHosts: [...LOOPBACK_HOSTNAMES, "studio.lan"] }).ok, true, "a listed name");
  assert.equal(judgeBrowserRequest(wire("GET", { host: "203.0.113.7:3000" }), { everyRequest: true }).code, "host-not-allowed", "a LAN address (TEST-NET-3 here) is not loopback");
});
