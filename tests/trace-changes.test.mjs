import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import childProcess from "node:child_process";
import { register, syncBuiltinESMExports } from "node:module";
import { cockpitDb } from "@/lib/server/sqlite";
import { recentTraceReceipts } from "@/lib/trace/runtime";
import { subscribeDirectorConversation } from "@/lib/api-client";

// Match the existing native route fixtures; raw Node resolves this Next entry with its extension.
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const { GET } = await import("@/app/api/trace/events/route");

const PROJECT = "trace-changes-project";
const OTHER = "trace-changes-other";
const MARKER = "large metadata remains available in the full Glass Box ";
const LARGE = MARKER.repeat(4096);
let seeded = false;
function fixture() {
  const db = cockpitDb();
  if (seeded) return db;
  db.exec("BEGIN");
  const insert = db.prepare(`INSERT INTO cockpit_trace_events
    (id,ts,source,kind,level,project_id,shot_id,job_id,prompt_id,message,path_json,meta_json)
    VALUES (?,?, 'director','director.message','info',?,NULL,?,?, 'saved change','[]',?)`);
  for (let index = 0; index < 500; index++) {
    // Ten inserts share each timestamp, so the public rowid tie-break matters.
    const ts = new Date(Date.UTC(2031, 0, 1) + Math.floor(index / 10) * 1000).toISOString();
    insert.run(`trace-change-${String(index).padStart(4, "0")}`, ts,
      index % 2 === 0 ? PROJECT : OTHER,
      index % 4 === 0 ? "trace-changes-job-a" : "trace-changes-job-b", null,
      JSON.stringify({ original: index === 498 ? LARGE : `metadata-${index}` }));
  }
  const stamp = "2031-01-02T00:00:00.000Z";
  db.prepare(`INSERT INTO cockpit_jobs
    (id,kind,job_class,status,project_id,shot_id,prompt_id,payload_json,result_json,created_at,updated_at)
    VALUES ('trace-owner-job','render-stage','gpu','succeeded',?,'trace-owner-shot','trace-main-prompt','{}',?,?,?)`)
    .run(PROJECT, JSON.stringify({ segments: [{ promptId: "trace-owned-segment" }] }), stamp, stamp);
  // Job-only full trace resolves this null project through its existing prompt-owner map.
  insert.run("trace-change-null-owner", stamp, null, "trace-only-job", "trace-owned-segment", JSON.stringify({ original: LARGE }));
  db.exec("COMMIT");
  seeded = true;
  return db;
}

function environment(context) {
  const timers = new Map(), probes = { fetch: [], gpu: 0, projectReads: 0 };
  let serial = 0;
  context.mock.method(globalThis, "setInterval", (callback, milliseconds) => {
    const timer = { id: ++serial, callback, milliseconds };
    timers.set(timer.id, timer);
    return timer;
  });
  context.mock.method(globalThis, "clearInterval", timer => timers.delete(timer?.id));
  context.mock.method(globalThis, "fetch", async url => {
    probes.fetch.push(String(url));
    return Response.json({}, { status: 503 });
  });
  context.mock.method(childProcess, "execFile", (file, args, options, done) => {
    assert.equal(file, "nvidia-smi", "the fixture never starts a native service or process");
    probes.gpu++;
    queueMicrotask(() => done(new Error("fixture GPU stats unavailable"), "", ""));
    return {};
  });
  syncBuiltinESMExports();
  context.after(() => { context.mock.restoreAll(); syncBuiltinESMExports(); });
  const readFile = fs.promises.readFile;
  context.mock.method(fs.promises, "readFile", async function (file, ...args) {
    if (String(file).endsWith("/db.json")) probes.projectReads++;
    return readFile.call(this, file, ...args);
  });
  return { timers, probes };
}

async function stream(context, query) {
  const abort = new AbortController();
  const response = await GET(new Request(`http://fixture/api/trace/events?${query}`, { signal: abort.signal }));
  assert.equal(response.headers.get("Content-Type"), "text/event-stream");
  const reader = response.body.getReader();
  context.after(() => { abort.abort(); void reader.cancel().catch(() => {}); });
  return {
    abort, reader,
    async next() {
      const part = await reader.read();
      assert.equal(part.done, false);
      const frame = new TextDecoder().decode(part.value);
      assert.match(frame, /^data: /);
      return JSON.parse(frame.slice(6).trim());
    },
  };
}
const identities = rows => rows.map(({ id, ts, projectId }) => ({ id, ts, projectId }));
const settle = () => new Promise(resolve => setImmediate(resolve));

for (const jobId of [null, "trace-changes-job-a"]) {
  test(`Director change feed matches the first 80 full SQL receipts${jobId ? " with a job scope" : ""} and omits expensive full state`, async context => {
    fixture();
    const scope = { projectId: PROJECT, ...(jobId ? { jobId } : {}) };
    const expected = identities(recentTraceReceipts(160, scope).slice(0, 80));
    assert.equal(expected.length, 80);
    assert.deepEqual(expected.slice(0, 3).map(row => row.id), jobId
      ? ["trace-change-0496", "trace-change-0492", "trace-change-0488"]
      : ["trace-change-0498", "trace-change-0496", "trace-change-0494"]);
    const { probes } = environment(context);
    const query = new URLSearchParams({ view: "changes", projectId: PROJECT, ...(jobId ? { jobId } : {}) });
    const feed = await stream(context, query);
    const value = await feed.next();
    assert.deepEqual(Object.keys(value), ["receipts"], "invalidation needs identities, not the full Glass Box state");
    assert.deepEqual(value.receipts, expected, "timestamp ties, order, project and job filtering must remain exact");
    for (const row of value.receipts) assert.deepEqual(Object.keys(row).sort(), ["id", "projectId", "ts"]);
    assert.equal(JSON.stringify(value).includes(MARKER), false);
    assert.equal(probes.projectReads, 0, "the change signal must not read every project and Editor history");
    assert.deepEqual(probes.fetch, [], "the change signal must not probe brain or ComfyUI");
    assert.equal(probes.gpu, 0, "the change signal must not probe the GPU");
    feed.abort.abort();
    assert.equal((await feed.reader.read()).done, true);
  });
}

test("change feed reads fresh identities on each send and stops its timer on abort", async context => {
  const db = fixture(), { timers, probes } = environment(context);
  const feed = await stream(context, new URLSearchParams({ view: "changes", projectId: PROJECT }));
  const before = await feed.next();
  assert.deepEqual(Object.keys(before), ["receipts"]);
  await settle();
  assert.equal(timers.size, 1);
  const timer = [...timers.values()][0];
  assert.equal(timer.milliseconds, 1500, "preserve the existing delivery cadence");
  db.prepare(`INSERT INTO cockpit_trace_events
    (id,ts,source,kind,level,project_id,message,meta_json)
    VALUES ('trace-fresh-change','2031-01-03T00:00:00.000Z','director','director.message','info',?,'fresh saved change','{}')`).run(PROJECT);
  await timer.callback();
  const after = await feed.next();
  assert.equal(after.receipts[0].id, "trace-fresh-change", "no TTL or previous response may hide a new durable change");
  assert.equal(after.receipts.length, 80);
  feed.abort.abort();
  assert.equal((await feed.reader.read()).done, true);
  assert.equal(timers.size, 0);
  assert.deepEqual(probes.fetch, []);
  assert.equal(probes.gpu, 0);
});

test("default, unknown-view and job-only requests preserve the full Glass Box and prompt-owner enrichment", async context => {
  fixture();
  environment(context);
  for (const query of [
    new URLSearchParams({ projectId: PROJECT }),
    new URLSearchParams({ view: "unknown", projectId: PROJECT }),
    new URLSearchParams({ view: "changes", jobId: "trace-only-job" }),
    new URLSearchParams({ view: "changes" }),
  ]) {
    const feed = await stream(context, query);
    const value = await feed.next();
    assert.ok(Array.isArray(value.nodes) && Array.isArray(value.edges) && Array.isArray(value.signals));
    assert.ok(value.stats && value.bridge, "the existing full trace stays available");
    if (!query.has("projectId")) {
      const owned = value.receipts.find(row => row.id === "trace-change-null-owner");
      assert.equal(owned?.projectId, PROJECT, "job-only/unscoped full traces retain existing correlation");
      assert.equal(owned?.shotId, "trace-owner-shot");
      assert.equal(owned?.meta.original, LARGE, "full metadata and historical bytes remain available");
    }
    feed.abort.abort();
    assert.equal((await feed.reader.read()).done, true);
  }
});

test("change-feed stream cancellation removes the existing timer without another snapshot", async context => {
  fixture();
  const { timers, probes } = environment(context);
  const feed = await stream(context, new URLSearchParams({ view: "changes", projectId: PROJECT }));
  await feed.next();
  await settle();
  assert.equal(timers.size, 1);
  await feed.reader.cancel();
  assert.equal(timers.size, 0);
  assert.deepEqual(probes.fetch, []);
  assert.equal(probes.gpu, 0);
});

test("Director subscription asks for change identities and preserves filtering, deduplication, reconnect and close", context => {
  const streams = [], events = [];
  class FakeEventSource {
    constructor(url) { this.url = url; this.closes = 0; streams.push(this); }
    close() { this.closes++; }
    receive(value) { this.onmessage?.({ data: typeof value === "string" ? value : JSON.stringify(value) }); }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: FakeEventSource });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, "EventSource", previous);
    else delete globalThis.EventSource;
  });
  const close = subscribeDirectorConversation(PROJECT, { onChange: () => events.push("change"), onConnection: state => events.push(state) });
  assert.equal(streams.length, 1);
  const feed = streams[0], url = new URL(feed.url, "http://fixture");
  assert.equal(url.pathname, "/api/trace/events");
  assert.equal(url.searchParams.get("view"), "changes");
  assert.equal(url.searchParams.get("projectId"), PROJECT);
  feed.onopen();
  assert.deepEqual(events, ["connected", "change"]);
  const row = { id: "receipt-one", ts: "2031-01-01T00:00:00.000Z", projectId: PROJECT };
  feed.receive({ receipts: [row, { id: "other", ts: "earlier", projectId: OTHER }] });
  assert.equal(events.filter(value => value === "change").length, 2);
  feed.receive({ receipts: [row, { id: "other-new", ts: "later", projectId: OTHER }] });
  feed.receive("interrupted SSE JSON"); feed.receive({ receipts: null }); feed.receive({ error: "trace snapshot failed" });
  assert.equal(events.filter(value => value === "change").length, 2, "unchanged own receipts and malformed/foreign changes do not repeat the durable GET");
  feed.receive({ receipts: [{ ...row, ts: "2031-01-01T00:00:01.000Z" }] });
  assert.equal(events.filter(value => value === "change").length, 3);
  feed.onerror(); feed.onopen();
  assert.deepEqual(events.slice(-3), ["reconnecting", "connected", "change"], "reconnect always refreshes durable state, even with unchanged receipts");
  feed.receive({ receipts: [{ ...row, ts: "2031-01-01T00:00:01.000Z" }] });
  assert.equal(events.filter(value => value === "change").length, 4);
  close();
  assert.equal(feed.closes, 1);
});
