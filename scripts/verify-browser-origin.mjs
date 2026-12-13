#!/usr/bin/env node
/**
 * VERIFY THE BROWSER-ORIGIN RULE ON A RUNNING STUDIO (security A2, 2026-11-23).
 *
 *   node scripts/verify-browser-origin.mjs [base URL]     # default http://127.0.0.1:3000
 *
 * Sends the request shapes a browser and a local tool really send, with the headers set byte for byte (node:http,
 * no dependencies), and prints what the Studio answered against what lib/server/browser-origin.ts and proxy.ts
 * promise. Exits 1 on any mismatch or when the Studio cannot be reached.
 *
 * IT CANNOT WRITE ANYTHING. Every write goes to /api/projects/00000000-0000-4000-8000-000000000000/shots, a project
 * that cannot exist (the Studio mints random v4 UUIDs), with an empty JSON object. A refused request never reaches the
 * handler; an allowed one reaches it and is answered 404 (`addShot` finds no project and writes nothing). Before the
 * first write the script reads that project and stops, sending no write at all, unless the answer is 404.
 *
 * Expected: the allowed reads answer 200; the same-origin, corpus-style and unmarked writes reach the handler (404);
 * cross-site, same-site, Origin-mismatch, Origin-null and foreign-Host requests are refused by the rule (403, with its
 * code); a same-origin write of the wrong body type is refused (415). A local tool sends no browser headers, so the
 * rule never applies to it: that is the "unmarked" row.
 */
import http from "node:http";
import https from "node:https";

const PROBE_PROJECT = "00000000-0000-4000-8000-000000000000";
const WRITE_PATH = `/api/projects/${PROBE_PROJECT}/shots`;

function usage(message) {
  console.error(`${message}\nUsage: node scripts/verify-browser-origin.mjs [base URL, default http://127.0.0.1:3000]`);
  process.exit(2);
}

const raw = process.argv[2] ?? "http://127.0.0.1:3000";
let base;
try { base = new URL(raw); } catch { usage(`Not a URL: ${raw}`); }
if (!/^https?:$/.test(base.protocol) || base.pathname.replace(/\/+$/, "") !== "" || base.search || base.hash) {
  usage(`Give the Studio's base URL only (scheme, host and port): ${raw}`);
}
const origin = base.origin;
const host = base.host;
const port = Number(base.port || (base.protocol === "https:" ? 443 : 80));
const neighbour = `${base.protocol}//${base.hostname}:${port === 65535 ? port - 1 : port + 1}`;
/* A browser names the port only when it is not the scheme's default, so a rebound Host does the same. */
const rebound = base.port ? `rebind.invalid:${base.port}` : "rebind.invalid";

/** One request with exactly these headers; resolves { status, code } or rejects when the Studio cannot be reached. */
function send(method, path, headers, body) {
  const client = base.protocol === "https:" ? https : http;
  const payload = body === undefined ? undefined : Buffer.from(body);
  return new Promise((resolve, reject) => {
    const request = client.request({
      protocol: base.protocol,
      hostname: base.hostname.replace(/^\[|\]$/g, ""),
      port,
      method,
      path,
      headers: { ...headers, ...(payload ? { "content-length": String(payload.length) } : {}) },
      timeout: 20_000,
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        let code = "";
        try { code = JSON.parse(Buffer.concat(chunks).toString("utf8")).code ?? ""; } catch { /* not JSON: no code */ }
        resolve({ status: response.statusCode, code });
      });
    });
    request.on("timeout", () => request.destroy(new Error(`no answer in 20 s from ${origin}${path}`)));
    request.on("error", reject);
    if (payload) request.write(payload);
    request.end();
  });
}

const JSON_BODY = { "content-type": "application/json" };
const browser = (extra) => ({ host, origin, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", ...extra });

/** [name, method, path, headers, body, expected status, expected refusal code or ""]. */
const CASES = [
  ["read: the Studio's own page", "GET", "/api/health", { host, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" }, undefined, 200, ""],
  ["read: a local tool (no browser headers)", "GET", "/api/health", { host }, undefined, 200, ""],
  /* A real browser sends no Fetch Metadata from a rebound plain-HTTP page: Host and Referer only. */
  ["read: a DNS-rebound page (the headers a real browser sends)", "GET", "/api/health", { host: rebound, referer: `${base.protocol}//${rebound}/` }, undefined, 403, "host-not-allowed"],
  ["read: a DNS-rebound page with Fetch Metadata", "GET", "/api/health", { host: rebound, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" }, undefined, 403, "host-not-allowed"],
  ["write: the Studio's own page (same-origin)", "POST", WRITE_PATH, browser(JSON_BODY), "{}", 404, ""],
  ["write: Origin equal to Host, no Fetch Metadata", "POST", WRITE_PATH, { host, origin, ...JSON_BODY }, "{}", 404, ""],
  ["write: a local tool (unmarked)", "POST", WRITE_PATH, { host, ...JSON_BODY }, "{}", 404, ""],
  ["write: another website (cross-site)", "POST", WRITE_PATH, browser({ origin: "https://evil.invalid", "sec-fetch-site": "cross-site", "content-type": "text/plain" }), "{}", 403, "cross-site"],
  ["write: another port on this machine (same-site)", "POST", WRITE_PATH, browser({ origin: "http://127.0.0.1:8188", "sec-fetch-site": "same-site", ...JSON_BODY }), "{}", 403, "same-site"],
  ["write: an Origin that is not this address", "POST", WRITE_PATH, { host, origin: neighbour, ...JSON_BODY }, "{}", 403, "cross-origin"],
  ["write: Origin null", "POST", WRITE_PATH, { host, origin: "null", ...JSON_BODY }, "{}", 403, "origin-null"],
  ["write: a foreign Host (DNS rebinding)", "POST", WRITE_PATH, { host: rebound, origin: `${base.protocol}//${rebound}`, "sec-fetch-site": "same-origin", ...JSON_BODY }, "{}", 403, "host-not-allowed"],
  ["write: same-origin, wrong body type", "POST", WRITE_PATH, browser({ "content-type": "text/plain;charset=UTF-8" }), "{}", 415, "media-type"],
];

const rows = [];
let failed = 0;
try {
  const probe = await send("GET", `/api/projects/${PROBE_PROJECT}`, { host });
  if (probe.status !== 404) {
    console.error(`Stopped before any write: GET /api/projects/${PROBE_PROJECT} answered ${probe.status}, not 404, so the probe project might exist.`);
    process.exit(1);
  }
  for (const [name, method, path, headers, body, status, code] of CASES) {
    const answer = await send(method, path, headers, body);
    const ok = answer.status === status && (code === "" ? !["cross-site", "same-site", "unknown-site", "origin-null", "origin-invalid", "cross-origin", "host-invalid", "host-not-allowed", "media-type"].includes(answer.code) : answer.code === code);
    if (!ok) failed += 1;
    rows.push([ok ? "ok" : "FAIL", name, `${method} ${path === WRITE_PATH ? "/api/projects/<none>/shots" : path}`, `${status}${code ? ` ${code}` : ""}`, `${answer.status}${answer.code ? ` ${answer.code}` : ""}`]);
  }
} catch (error) {
  console.error(`Could not reach the Studio at ${origin}: ${error.message}`);
  process.exit(1);
}

const header = ["", "case", "request", "expected", "answered"];
const widths = header.map((title, column) => Math.max(title.length, ...rows.map((row) => row[column].length)));
const line = (row) => row.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd();
console.log(`Browser-origin check against ${origin} (Host ${host})`);
console.log(line(header));
console.log(widths.map((width) => "-".repeat(width)).join("  "));
for (const row of rows) console.log(line(row));
console.log(failed ? `\n${failed} of ${rows.length} cases did not match.` : `\nAll ${rows.length} cases matched. This check keeps other websites out of the browser; it is not a login.`);
process.exit(failed ? 1 : 0);
