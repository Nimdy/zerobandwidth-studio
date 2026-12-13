import { test } from "node:test";
import assert from "node:assert/strict";
import { GET } from "@/app/api/comfy/events/route";
import { ensureTraceComfyBridge, recentTraceReceipts } from "@/lib/trace/runtime";
import { COCKPIT_CLIENT_ID } from "@/lib/comfy/config";
import { subscribeComfyEvents } from "@/lib/comfy/events";
import { queuePrompt, queuePromptWithId, queueTemplatePrompt } from "@/lib/comfy/client";
import { compileGuardedTemplate, sha256Hex } from "@/lib/comfy/template-parity";
import { cockpitDb } from "@/lib/server/sqlite";

const turn = () => new Promise((resolve) => setImmediate(resolve));

// Match Comfy's clientId map: a new socket replaces the old one; closing
// either removes the id. Delivery goes only to the currently mapped socket.
function server(t) {
  const sockets = [];
  const clients = new Map();
  const intervals = [];
  const startInterval = globalThis.setInterval;
  const stopInterval = globalThis.clearInterval;
  t.mock.method(globalThis, "setInterval", (...args) => {
    const timer = startInterval(...args);
    intervals.push(timer);
    return timer;
  });
  class Socket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = Socket.CONNECTING;
    constructor(url) {
      this.url = url;
      this.clientId = new URL(url).searchParams.get("clientId");
      sockets.push(this);
    }
    open() {
      this.readyState = Socket.OPEN;
      clients.set(this.clientId, this);
      this.onopen?.({});
    }
    close() { this.readyState = Socket.CLOSING; }
    finishClose() {
      this.readyState = Socket.CLOSED;
      clients.delete(this.clientId);
      this.onclose?.({});
    }
    receive(data) { this.onmessage?.({ data }); }
  }
  const originalSocket = globalThis.WebSocket;
  globalThis.WebSocket = Socket;
  t.after(() => {
    for (const interval of intervals) stopInterval(interval);
    const transport = globalThis.__zerobandwidthComfyEvents;
    if (transport?.retry) clearTimeout(transport.retry);
    for (const socket of sockets) {
      socket.onclose = null;
      socket.finishClose();
    }
    globalThis.WebSocket = originalSocket;
    delete globalThis.__zerobandwidthTraceRuntime;
    delete globalThis.__zerobandwidthComfyEvents;
  });
  return {
    sockets,
    openPending() { for (const socket of sockets) if (socket.readyState === Socket.CONNECTING) socket.open(); },
    send(message) { clients.get(COCKPIT_CLIENT_ID)?.receive(JSON.stringify(message)); },
  };
}

async function browser(t) {
  const abort = new AbortController();
  const response = await GET(new Request("http://cockpit/api/comfy/events", { signal: abort.signal }));
  const messages = [];
  const reader = response.body.getReader();
  const done = (async () => {
    while (true) {
      const part = await reader.read();
      if (part.done) return;
      for (const line of new TextDecoder().decode(part.value).split("\n")) {
        if (line.startsWith("data: ")) messages.push(JSON.parse(line.slice(6)));
      }
    }
  })();
  t.after(async () => { abort.abort(); await reader.cancel(); await done; });
  return { messages, abort, reader, done };
}

test("two real SSE requests and trace receive the same prompt-targeted execution through one upstream", async (t) => {
  const upstream = server(t);
  const first = await browser(t);
  upstream.openPending();
  assert.equal(upstream.sockets[0]?.readyState, 1, "the fake Comfy socket really opened");
  const second = await browser(t);
  upstream.openPending();
  ensureTraceComfyBridge();
  upstream.openPending();
  const start = { type: "execution_start", data: { prompt_id: "fanout-prompt" } };
  const progress = { type: "progress", data: { prompt_id: "fanout-prompt", node: "13", value: 7, max: 20 } };
  const terminal = { type: "executing", data: { prompt_id: "fanout-prompt", node: null } };
  upstream.send(start);
  upstream.send(progress);
  upstream.send(terminal);
  await turn();
  for (const stream of [first, second]) {
    assert.deepEqual(stream.messages.filter((m) => m.data), [start, progress, terminal], "every browser receives exact prompt ids and terminal null");
  }
  assert.equal(recentTraceReceipts().filter((r) => r.kind === "comfy.execution_start" && r.promptId === "fanout-prompt").length, 1);
  assert.equal(upstream.sockets.length, 1, "trace and both browsers share the submitting client id");
});

test("aborting one SSE leaves another browser and trace live; joining does not replay old progress", async (t) => {
  const upstream = server(t);
  const first = await browser(t);
  const second = await browser(t);
  ensureTraceComfyBridge();
  upstream.openPending();
  upstream.send({ type: "progress", data: { prompt_id: "old-prompt", value: 1, max: 2 } });
  await turn();
  first.abort.abort();
  await first.done;
  assert.equal(upstream.sockets[0].readyState, 1, "one request never closes the shared socket");
  const late = await browser(t);
  await turn();
  assert.deepEqual(late.messages, [{ type: "cockpit_connected" }], "connection state only; no historical progress replay");
  const event = { type: "execution_success", data: { prompt_id: "remaining-prompt" } };
  upstream.send(event);
  await turn();
  assert.deepEqual(second.messages.at(-1), event);
  assert.deepEqual(late.messages.at(-1), event);
  assert.equal(first.messages.some((message) => message.data?.prompt_id === "remaining-prompt"), false);
  assert.equal(recentTraceReceipts().filter((r) => r.kind === "comfy.success" && r.promptId === "remaining-prompt").length, 1);
});

test("cancel and abort release the last SSE, waiting for its close before a new fixed-id socket", async (t) => {
  const upstream = server(t);
  const first = await browser(t);
  const second = await browser(t);
  upstream.openPending();
  await first.reader.cancel();
  assert.equal(upstream.sockets[0].readyState, 1);
  second.abort.abort();
  assert.equal(upstream.sockets[0].readyState, 2, "last subscriber closes upstream");
  const third = await browser(t);
  assert.equal(upstream.sockets.length, 1, "do not race Comfy's old close against new registration");
  upstream.sockets[0].finishClose();
  assert.equal(upstream.sockets.length, 2);
  upstream.openPending();
  const event = { type: "execution_start", data: { prompt_id: "after-drain" } };
  upstream.send(event);
  await turn();
  assert.deepEqual(third.messages.at(-1), event, "old close did not erase the new submitting client");
});

test("upstream failure closes SSE for EventSource retry and a replacement request resumes targeted delivery", async (t) => {
  const upstream = server(t);
  const first = await browser(t);
  upstream.openPending();
  upstream.sockets[0].onerror({});
  upstream.sockets[0].finishClose();
  await first.done;
  assert.deepEqual(first.messages.at(-1), { type: "cockpit_error", message: "ComfyUI socket error." });
  const next = await browser(t);
  upstream.openPending();
  const event = { type: "executing", data: { prompt_id: "reconnected", node: "12" } };
  upstream.send(event);
  await turn();
  assert.deepEqual(next.messages.at(-1), event);
});

test("shared reconnect waits once, stops when no longer needed, and ignores obsolete socket callbacks", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const upstream = server(t);
  let active = true;
  const messages = [];
  let closes = 0;
  const release = subscribeComfyEvents({ onMessage: (m) => messages.push(m), onClose: () => closes++, shouldReconnect: () => active });
  upstream.openPending();
  const old = upstream.sockets[0];
  old.finishClose();
  t.mock.timers.tick(2999);
  assert.equal(upstream.sockets.length, 1);
  t.mock.timers.tick(1);
  assert.equal(upstream.sockets.length, 2);
  upstream.openPending();
  old.receive(JSON.stringify({ type: "execution_success", data: { prompt_id: "obsolete" } }));
  old.onclose({});
  old.onopen({});
  old.onerror({});
  const current = { type: "progress", data: { prompt_id: "current", value: 2, max: 3 } };
  upstream.send(current);
  assert.deepEqual(messages, [current]);
  assert.equal(closes, 1, "obsolete close cannot disconnect current listeners");
  upstream.sockets[1].finishClose();
  active = false;
  t.mock.timers.tick(3000);
  assert.equal(upstream.sockets.length, 2, "work ending during backoff suppresses retry");
  release();
  t.mock.timers.tick(6000);
  assert.equal(upstream.sockets.length, 2);
});

test("HMR shares the socket, replaces a named listener, and an old cleanup cannot remove its successor", async (t) => {
  const upstream = server(t);
  const oldMessages = [];
  const currentMessages = [];
  const releaseOld = subscribeComfyEvents({ onMessage: (m) => oldMessages.push(m) }, "test-owner");
  upstream.openPending();
  const reloaded = await import(`../lib/comfy/events.ts?hmr=${Date.now()}`);
  const releaseNew = reloaded.subscribeComfyEvents({ onMessage: (m) => currentMessages.push(m) }, "test-owner");
  releaseOld();
  assert.equal(upstream.sockets[0].readyState, 1);
  const event = { type: "execution_start", data: { prompt_id: "new-owner" } };
  upstream.send(event);
  assert.deepEqual(oldMessages, []);
  assert.deepEqual(currentMessages, [event]);
  assert.equal(upstream.sockets.length, 1);
  releaseNew();
  assert.equal(upstream.sockets[0].readyState, 2);
});

test("real trace bridge remains a single subscriber across repeated start and module reevaluation", async (t) => {
  const upstream = server(t);
  ensureTraceComfyBridge();
  upstream.openPending();
  ensureTraceComfyBridge();
  const reloaded = await import(`../lib/trace/runtime.ts?hmr=${Date.now()}`);
  reloaded.ensureTraceComfyBridge();
  upstream.send({ type: "execution_start", data: { prompt_id: "trace-hmr" } });
  assert.equal(recentTraceReceipts().filter((r) => r.kind === "comfy.execution_start" && r.promptId === "trace-hmr").length, 1);
  assert.equal(upstream.sockets.length, 1);
});

test("only supported JSON events fan out intact, and a broken subscriber cannot starve others", (t) => {
  const upstream = server(t);
  const seen = [];
  const releaseBroken = subscribeComfyEvents({ onMessage: () => { throw new Error("stream closed"); } });
  const release = subscribeComfyEvents({ onMessage: (m) => seen.push(m) });
  upstream.openPending();
  for (const value of [new Uint8Array([1, 2]), "not-json", "null", "[]", JSON.stringify({ type: "preview" })]) upstream.sockets[0].receive(value);
  const events = ["status", "progress", "progress_state", "executing", "executed", "execution_start", "execution_cached", "execution_success", "execution_error", "execution_interrupted"]
    .map((type) => ({ type, data: { prompt_id: `prompt-${type}`, node: null, exact: { nested: 1 } } }));
  for (const event of events) upstream.send(event);
  assert.deepEqual(seen, events);
  releaseBroken();
  release();
});

test("already-aborted requests never subscribe or leave heartbeat timers", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const upstream = server(t);
  const abort = new AbortController();
  abort.abort();
  const response = await GET(new Request("http://cockpit/api/comfy/events", { signal: abort.signal }));
  const reader = response.body.getReader();
  t.after(() => reader.cancel());
  assert.equal(upstream.sockets.length, 0);
  assert.equal((await reader.read()).done, true);
});

test("legacy fixed-id sockets can close after migration without deleting new prompt delivery", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const upstream = server(t);
  const legacy = new WebSocket("ws://comfy/ws?clientId=zerobandwidth-cockpit");
  legacy.open();
  let oldRetries = 0;
  const oldRetry = () => { oldRetries++; };
  legacy.onclose = oldRetry;
  globalThis.__zerobandwidthTraceRuntime = {
    signals: [], lastProgressAt: 0, lastComfyNode: new Map(),
    bridge: { ws: legacy, retry: setTimeout(oldRetry, 3000), online: true },
  };
  const stream = await browser(t);
  upstream.openPending();
  ensureTraceComfyBridge();
  assert.equal(legacy.readyState, 2, "legacy trace socket retired while idle");
  legacy.finishClose();
  t.mock.timers.tick(3000);
  assert.equal(oldRetries, 0, "legacy close and pending retry cannot reopen the old transport");
  assert.notEqual(COCKPIT_CLIENT_ID, "zerobandwidth-cockpit", "new shared client id is isolated from untracked legacy browsers");

  const submitted = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const body = JSON.parse(init.body);
    submitted.push(body);
    return Response.json({ prompt_id: body.prompt_id ?? `prompt-${submitted.length}`, number: submitted.length });
  });
  const graph = { "1": { class_type: "TestSource", inputs: { text: "fixture" } } };
  await queuePrompt(graph);
  await queuePromptWithId(graph, "chosen-prompt");
  const compiled = compileGuardedTemplate(graph, { rawSourceSha256: sha256Hex("fixture"), slots: [] });
  await queueTemplatePrompt(graph, compiled, { promptId: "template-prompt" });
  assert.deepEqual(submitted.map((body) => body.client_id), Array(3).fill(COCKPIT_CLIENT_ID), "ordinary, explicit-id, and guarded submitters use the same canonical id");
  const event = { type: "execution_start", data: { prompt_id: submitted[2].prompt_id } };
  upstream.send(event);
  await turn();
  assert.deepEqual(stream.messages.at(-1), event, "delayed old-id close cannot erase new prompt progress");
  assert.equal(recentTraceReceipts().filter((r) => r.kind === "comfy.execution_start" && r.promptId === "template-prompt").length, 1);
});

test("real trace bridge retries while a sandbox job is active and stops retrying when it settles", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const upstream = server(t);
  const db = cockpitDb();
  const stamp = new Date().toISOString();
  db.prepare("INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, payload_json, result_json, created_at, updated_at) VALUES ('trace-active-fixture', 'render-stage', 'gpu', 'queued', 'fixture-project', '{}', '{}', ?, ?)").run(stamp, stamp);
  t.after(() => db.prepare("DELETE FROM cockpit_jobs WHERE id = 'trace-active-fixture'").run());
  ensureTraceComfyBridge();
  upstream.openPending();
  upstream.sockets[0].finishClose();
  t.mock.timers.tick(3000);
  assert.equal(upstream.sockets.length, 2, "active ledger work reconnects even without a browser");
  upstream.openPending();
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded' WHERE id = 'trace-active-fixture'").run();
  upstream.sockets[1].finishClose();
  t.mock.timers.tick(10000);
  assert.equal(upstream.sockets.length, 2, "idle trace does not keep retrying a down server");
});

test("a constructor failure reports and closes SSE, releasing its subscription before a later request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const upstream = server(t);
  const workingSocket = globalThis.WebSocket;
  globalThis.WebSocket = class extends workingSocket { constructor() { throw new Error("offline"); } };
  const failed = await browser(t);
  await failed.done;
  assert.deepEqual(failed.messages, [{ type: "cockpit_error", message: "Cannot reach ComfyUI." }]);
  globalThis.WebSocket = workingSocket;
  t.mock.timers.tick(15000);
  assert.equal(upstream.sockets.length, 0, "closed request has no reconnect or heartbeat work");
  const next = await browser(t);
  upstream.openPending();
  await turn();
  assert.deepEqual(next.messages, [{ type: "cockpit_connected" }]);
  next.abort.abort();
  assert.equal(upstream.sockets[0].readyState, 2, "failed constructor left no ghost subscription holding this socket");
});

test("last listener teardown cancels a pending reconnect, and SSE heartbeats stop on cancellation", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const clearRetry = t.mock.method(globalThis, "clearTimeout");
  const clearHeartbeat = t.mock.method(globalThis, "clearInterval");
  const upstream = server(t);
  const release = subscribeComfyEvents({});
  upstream.openPending();
  upstream.sockets[0].finishClose();
  release();
  assert.equal(clearRetry.mock.calls.length, 1, "last listener releases the pending reconnect timer");
  t.mock.timers.tick(3000);
  assert.equal(upstream.sockets.length, 1);
  const abort = new AbortController();
  const signal = abort.signal;
  const remove = t.mock.method(signal, "removeEventListener");
  const response = await GET({ signal });
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  assert.equal(response.headers.get("cache-control"), "no-store, no-transform");
  const reader = response.body.getReader();
  upstream.openPending();
  assert.match(new TextDecoder().decode((await reader.read()).value), /cockpit_connected/);
  t.mock.timers.tick(15000);
  assert.equal(new TextDecoder().decode((await reader.read()).value), ": ping\n\n");
  await reader.cancel();
  assert.equal(clearHeartbeat.mock.calls.length, 1, "cancel releases the live SSE heartbeat timer");
  assert.equal(remove.mock.calls.length, 1, "request abort listener is removed on cancel");
  assert.equal(upstream.sockets[1].readyState, 2);
  t.mock.timers.tick(30000);
  assert.equal((await reader.read()).done, true);
  assert.equal(upstream.sockets.length, 2);
});

test("constructor failure reconnects one shared active subscriber after backoff", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const upstream = server(t);
  const workingSocket = globalThis.WebSocket;
  globalThis.WebSocket = class extends workingSocket { constructor() { throw new Error("offline"); } };
  const errors = [];
  const messages = [];
  const release = subscribeComfyEvents({ onError: (message) => errors.push(message), onMessage: (message) => messages.push(message), shouldReconnect: () => true });
  assert.deepEqual(errors, ["Cannot reach ComfyUI."]);
  globalThis.WebSocket = workingSocket;
  t.mock.timers.tick(4999);
  assert.equal(upstream.sockets.length, 0);
  t.mock.timers.tick(1);
  upstream.openPending();
  assert.equal(upstream.sockets.length, 1);
  const event = { type: "progress_state", data: { prompt_id: "after-offline", nodes: { "12": { state: "running" } } } };
  upstream.send(event);
  assert.deepEqual(messages, [event]);
  release();
});

test("an inherited broker from another transport version drains before reconnecting with the current id", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const upstream = server(t);
  const oldSocket = new WebSocket("ws://comfy/ws?clientId=zerobandwidth-cockpit");
  oldSocket.open();
  let oldRetryCalls = 0;
  globalThis.__zerobandwidthComfyEvents = {
    subscribers: new Map(), ws: oldSocket, closing: false,
    retry: setTimeout(() => oldRetryCalls++, 3000),
    // The initial pre-versioned global broker had no clientId field.
  };
  const page = await browser(t);
  assert.equal(oldSocket.readyState, 2, "HMR retires the inherited transport too");
  assert.equal(upstream.sockets.length, 1, "wait until old socket has actually closed");
  oldSocket.finishClose();
  assert.equal(upstream.sockets.length, 2);
  upstream.openPending();
  t.mock.timers.tick(3000);
  oldSocket.onclose({});
  assert.equal(upstream.sockets.length, 2, "a late inherited callback cannot replace the current socket");
  assert.equal(oldRetryCalls, 0, "retired version's reconnect callback is cancelled");
  const event = { type: "progress", data: { prompt_id: "new-version", value: 1, max: 2 } };
  upstream.send(event);
  await turn();
  assert.deepEqual(page.messages.at(-1), event);
  assert.equal(upstream.sockets[1].clientId, COCKPIT_CLIENT_ID);
});

test("a version change replaces a disconnected broker's old retry callback", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const upstream = server(t);
  let oldRetries = 0;
  globalThis.__zerobandwidthComfyEvents = {
    clientId: "retired-client-id", subscribers: new Map(), ws: null, closing: false,
    retry: setTimeout(() => oldRetries++, 3000),
  };
  const page = await browser(t);
  assert.equal(upstream.sockets.length, 1, "new version does not wait on an obsolete reconnect closure");
  upstream.openPending();
  t.mock.timers.tick(3000);
  await turn();
  assert.equal(oldRetries, 0);
  assert.deepEqual(page.messages, [{ type: "cockpit_connected" }]);
});
