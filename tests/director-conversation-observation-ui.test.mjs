/** The real shared hook, native CPU only. No private-store access or production I/O. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime } from "./component-runtime.mjs";

const PROJECT = "observation-project";
const TS = "2026-10-23T18:27:00.000Z";
const snapshot = (summary = "Saved current cut.") => ({
  messages: [], question: null, summary,
  state: { artifacts: [], proofs: [], proofAuthorizations: [], planningStages: [], error: null },
});
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function completed(input, previous) {
  const userMessage = { id: `user-${input.requestId}`, ts: TS, role: "user", text: input.text,
    shotId: null, shotLabel: null, conversation: { kind: "reply", source: "artist" } };
  const assistantMessage = { id: `answer-${input.requestId}`, ts: TS, role: "assistant", text: "Current cut read; no edit saved.",
    shotId: null, shotLabel: null, conversation: { kind: "reply", source: "system" } };
  const conversation = { ...previous, messages: [...previous.messages, userMessage, assistantMessage], state: { ...previous.state,
    execution: { requestId: input.requestId, phase: "complete", startedAt: TS, updatedAt: TS,
      userMessageId: userMessage.id, assistantMessageId: assistantMessage.id, retryable: false, input } } };
  return { userMessage, assistantMessage, conversation };
}

async function mounted(context, { consumers = [{ name: "edit", enabled: true }], get, post } = {}) {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const nativeInterval = globalThis.setInterval, nativeClear = globalThis.clearInterval;
  const timers = new Map(), streams = [], requests = [], observed = new Map(), gates = [];
  context.mock.method(globalThis, "setInterval", (run, ms, ...args) => {
    const id = nativeInterval(run, ms, ...args); timers.set(id, ms); return id;
  });
  context.mock.method(globalThis, "clearInterval", id => { timers.delete(id); return nativeClear(id); });
  const originalEvents = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class FakeEventSource {
    // Construction is not an open event. Tests explicitly exercise actual
    // api-client onopen/first-snapshot invalidations rather than hiding them.
    constructor(url) { this.url = url; this.closed = false; streams.push(this); }
    close() { this.closed = true; }
    open() { if (!this.closed) this.onopen?.(); }
    send(receipts) { if (!this.closed) this.onmessage?.({ data: JSON.stringify({ receipts }) }); }
  }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: FakeEventSource });
  const state = { consumers, current: snapshot() };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    assert.equal(new URL(String(url), "http://sandbox").pathname, `/api/projects/${PROJECT}/director`);
    const headers = new Headers(init.headers ?? {});
    const request = { method: init.method ?? "GET", input: init.body ? JSON.parse(init.body) : null, query: new URL(String(url), "http://sandbox").search,
      held: headers.get("x-director-held"), view: headers.get("x-director-read") };
    requests.push(request);
    if (request.method === "POST") {
      assert.ok(post, "No implicit command may be submitted by observation");
      return post(request, state);
    }
    assert.equal(request.method, "GET");
    return get?.(request, state) ?? Response.json(state.current);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true });
  const { useDirectorConversation } = await runtime.load("@/components/director/use-director-conversation");
  function Consumer({ name, enabled, planning }) {
    const reading = useDirectorConversation(PROJECT, enabled, planning ? { planning: true } : undefined);
    observed.set(name, reading);
    return { type: "output", props: { "aria-label": name, children: reading.snapshot?.summary ?? "Unread" } };
  }
  function Harness() {
    return { type: "main", props: { children: state.consumers.map(consumer => ({ type: Consumer, key: consumer.name, props: consumer })) } };
  }
  const draw = () => runtime.render(Harness, {});
  async function settle() {
    for (let turn = 0; turn < 4; turn++) { draw(); await runtime.flushEffects(); }
    return draw();
  }
  async function enabled(name, value) {
    state.consumers = state.consumers.map(row => row.name === name ? { ...row, enabled: value } : row);
    await settle();
  }
  function gate(fallback = () => Response.json(state.current)) {
    const value = deferred(); gates.push({ ...value, fallback }); return value;
  }
  context.after(async () => {
    runtime.dispose();
    // Resolve outstanding fake HTTP before fetch mocks are restored; a failed
    // assertion must never release a command into the real network later.
    for (const value of gates) value.resolve(value.fallback());
    for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve));
    if (originalEvents) Object.defineProperty(globalThis, "EventSource", originalEvents);
    else delete globalThis.EventSource;
  });
  await settle();
  return { state, runtime, streams, requests, timers, draw, settle, enabled, gate,
    reading: (name = "edit") => { draw(); return observed.get(name); },
    gets: () => requests.filter(row => row.method === "GET"), posts: () => requests.filter(row => row.method === "POST"),
    poll: async (milliseconds = 5_000) => { context.mock.timers.tick(milliseconds); await settle(); } };
}

test("a kept hidden conversation starts no network, stream or periodic observation", async context => {
  const view = await mounted(context, { consumers: [{ name: "edit", enabled: false }] });
  assert.equal(view.gets().length, 0);
  assert.equal(view.streams.length, 0);
  assert.equal(view.timers.size, 0);
  await view.poll(15_000);
  assert.equal(view.gets().length, 0);
  assert.equal(view.reading().snapshot, null);
  assert.equal(view.posts().length, 0);
});

test("visible consumers share one observation owner while hidden listeners retain the same cached results", async context => {
  const view = await mounted(context, { consumers: [{ name: "edit", enabled: true }, { name: "operations", enabled: true }] });
  assert.equal(view.gets().length, 1);
  assert.equal(view.streams.length, 1);
  assert.deepEqual([...view.timers.values()], [5_000]);
  await view.enabled("edit", false);
  assert.equal(view.streams[0].closed, false, "another visible consumer retains the shared stream");
  assert.deepEqual([...view.timers.values()], [5_000]);
  view.state.consumers = view.state.consumers.map(row => row.name === "edit" ? { ...row, enabled: true } : row);
  view.draw();
  assert.equal(view.reading("edit").current, true, "a first visible render can use the other consumer's ongoing canonical observation");
  await view.settle();
  assert.equal(view.gets().length, 1, "resuming one consumer does not replace an already active shared owner");
  await view.enabled("edit", false);
  view.state.current = snapshot("A newer observation from the visible surface.");
  view.streams[0].send([{ id: "current-receipt", ts: TS, projectId: PROJECT }]);
  await view.settle();
  assert.equal(view.gets().length, 2);
  assert.equal(view.reading("edit").snapshot.summary, view.reading("operations").snapshot.summary, "hidden listening does not create a second transcript store");
  await view.enabled("operations", false);
  assert.equal(view.streams[0].closed, true);
  assert.equal(view.timers.size, 0);
  await view.poll(15_000);
  assert.equal(view.gets().length, 2);
  await view.enabled("edit", true);
  assert.equal(view.gets().length, 3, "zero-to-one observation starts one fresh activation GET");
  assert.equal(view.streams.length, 2);
  assert.equal(view.streams[1].closed, false);
  assert.deepEqual([...view.timers.values()], [5_000]);
});

test("the first reopen render cannot expose cached material as current before its observation effect starts", async context => {
  const view = await mounted(context);
  const cached = view.reading().snapshot;
  await view.enabled("edit", false);
  const reads = view.gets().length;
  view.state.consumers = [{ name: "edit", enabled: true }];
  view.draw();
  assert.equal(view.gets().length, reads, "the passive watch effect has not started a new GET yet");
  assert.equal(view.reading().current, false, "Send and Enter cannot inherit hidden cached current=true on the reopening render");
  assert.deepEqual(view.reading().snapshot, cached, "the first-paint gate retains the mounted transcript");
  await view.settle();
  assert.equal(view.gets().length, reads + 1);
  assert.equal(view.reading().current, true);
});

test("resuming observation retains cached material but marks it noncurrent and reconnecting until the fresh GET completes", async context => {
  let armed = false, fresh;
  const view = await mounted(context, { get: () => armed ? fresh.promise : undefined });
  view.streams[0].open(); await view.settle();
  assert.equal(view.reading().current, true);
  assert.equal(view.reading().connection, "connected", "resume must replace a genuinely connected prior observation");
  const cached = view.reading().snapshot;
  await view.enabled("edit", false);
  fresh = view.gate(); armed = true;
  await view.enabled("edit", true);
  assert.equal(view.gets().length, 3, "one initial read, one explicit SSE-open invalidation, one fresh resume");
  assert.equal(view.reading().current, false, "cached bindings cannot claim a current observation while resuming");
  assert.equal(view.reading().connection, "reconnecting");
  assert.deepEqual(view.reading().snapshot, cached, "the transcript remains available rather than flashing empty");
  armed = false; fresh.resolve(Response.json(snapshot("Verified after resuming.")));
  await view.settle();
  assert.equal(view.reading().current, true);
  assert.equal(view.reading().snapshot.summary, "Verified after resuming.");
});

test("periodic ticks during a slow current read do not queue a redundant trailing full read", async context => {
  let armed = false, slow;
  const view = await mounted(context, { get: () => armed ? slow.promise : undefined });
  slow = view.gate(); armed = true;
  const reading = view.reading().refresh();
  assert.equal(view.gets().length, 2);
  await view.poll(15_000);
  assert.equal(view.gets().length, 2, "one in-flight GET remains serialized");
  armed = false; slow.resolve(Response.json(view.state.current));
  await reading; await view.settle();
  assert.equal(view.gets().length, 2, "missed timer ticks are not deferred invalidations");
});

test("an actual receipt invalidation during a slow read queues exactly one fresh trailing observation", async context => {
  let armed = false, slow;
  const view = await mounted(context, { get: () => armed ? slow.promise : undefined });
  slow = view.gate(); armed = true;
  const reading = view.reading().refresh();
  const rows = [{ id: "new-receipt", ts: TS, projectId: PROJECT }];
  view.streams[0].send(rows); view.streams[0].send(rows);
  view.streams[0].send([{ id: "newer-receipt", ts: TS, projectId: PROJECT }]);
  assert.equal(view.gets().length, 2);
  armed = false; view.state.current = snapshot("The invalidated state was read again.");
  slow.resolve(Response.json(snapshot("Snapshot taken before the receipt.")));
  await reading; await view.settle();
  assert.equal(view.gets().length, 3);
  assert.equal(view.reading().snapshot.summary, "The invalidated state was read again.");
});

test("SSE open and first receipt snapshots honestly remain invalidations while identical and unrelated snapshots do not", async context => {
  const view = await mounted(context);
  assert.equal(view.gets().length, 1);
  view.streams[0].open(); await view.settle();
  assert.equal(view.gets().length, 2, "the current api-client refreshes on connection open");
  view.streams[0].send([]); await view.settle();
  assert.equal(view.gets().length, 3, "the first receipt identity is an observation, even when empty");
  view.streams[0].send([]);
  view.streams[0].send([{ id: "other-project", ts: TS, projectId: "somewhere-else" }]);
  await view.settle();
  assert.equal(view.gets().length, 3);
  view.streams[0].send([{ id: "this-project", ts: TS, projectId: PROJECT }]); await view.settle();
  assert.equal(view.gets().length, 4);
});

test("hide and reopen while an old GET is in flight rejects its epoch and issues one current activation read", async context => {
  const first = deferred(), fresh = deferred(); let count = 0;
  // Release before the fixture's cleanup drains asynchronous reads and removes mocks.
  context.after(() => { first.resolve(Response.json(snapshot())); fresh.resolve(Response.json(snapshot())); });
  const view = await mounted(context, { get: () => ++count === 1 ? first.promise : count === 2 ? fresh.promise : undefined });
  await view.enabled("edit", false);
  await view.enabled("edit", true);
  assert.equal(view.gets().length, 1, "the previous network operation finishes before the fresh read starts");
  first.resolve(Response.json(snapshot("Obsolete hidden-epoch answer.")));
  await view.settle();
  assert.equal(view.gets().length, 2);
  assert.equal(view.reading().snapshot, null, "the old epoch cannot publish a supposedly current observation");
  fresh.resolve(Response.json(snapshot("Fresh after reopening.")));
  await view.settle();
  assert.equal(view.gets().length, 2);
  assert.equal(view.reading().snapshot.summary, "Fresh after reopening.");
});

test("a POST already submitted before hiding completes once and reopening never duplicates its completion", async context => {
  let command;
  const input = { requestId: "hidden-command", text: "Show me the current cut.", shotId: null };
  const view = await mounted(context, { post: () => command.promise });
  command = view.gate(() => Response.json(completed(input, view.state.current)));
  const sending = view.reading().send(input);
  assert.equal(view.posts().length, 1);
  await view.enabled("edit", false);
  await view.poll(15_000);
  assert.equal(view.gets().length, 1, "a pending command does not restart hidden periodic observation");
  const response = completed(input, view.state.current); view.state.current = response.conversation;
  command.resolve(Response.json(response));
  await sending; await view.settle();
  assert.equal(view.reading().pending, null);
  assert.equal(view.reading().snapshot.messages.filter(row => row.id === response.userMessage.id).length, 1);
  assert.equal(view.reading().snapshot.messages.filter(row => row.id === response.assistantMessage.id).length, 1);
  assert.ok(view.gets().length <= 2, "the command may perform its own one-shot authoritative reconciliation");
  const settledReads = view.gets().length;
  await view.poll(15_000);
  assert.equal(view.gets().length, settledReads);
  await view.enabled("edit", true);
  assert.equal(view.gets().length, settledReads + 1);
  assert.equal(view.posts().length, 1);
  assert.deepEqual(view.reading().snapshot.messages.map(row => row.id), [response.assistantMessage.id, response.userMessage.id], "equal timestamps use the existing stable ID ordering without another bubble");
});

test("a lost acknowledgement hidden from view recovers by its original request and message IDs on reopen without resubmission", async context => {
  let command;
  const input = { requestId: "hidden-lost-ack", text: "Read the current saved cut.", shotId: null };
  const view = await mounted(context, { post: () => command.promise });
  command = view.gate();
  const sending = view.reading().send(input);
  await view.enabled("edit", false);
  const response = completed(input, view.state.current); view.state.current = response.conversation;
  command.reject(new TypeError("The real response was lost after the server recorded it."));
  await sending; await view.settle();
  assert.equal(view.reading().pending.failed, true);
  await view.poll(15_000);
  assert.equal(view.gets().length, 1);
  await view.enabled("edit", true);
  assert.equal(view.gets().length, 2);
  assert.equal(view.posts().length, 1);
  assert.deepEqual(view.posts()[0].input, input);
  assert.equal(view.reading().pending, null);
  assert.equal(view.reading().submission.requestId, input.requestId);
  assert.equal(view.reading().snapshot.messages.filter(row => row.id === response.userMessage.id).length, 1);
  assert.equal(view.reading().snapshot.messages.filter(row => row.id === response.assistantMessage.id).length, 1);
});

test("a hidden command reconciliation cannot leak a queued old-read flag into an extra reopen GET", async context => {
  let armed = false, old, command;
  const input = { requestId: "hidden-follow-up", text: "Read this cut.", shotId: null };
  const view = await mounted(context, { get: () => armed ? old.promise : undefined, post: () => command.promise });
  old = view.gate(); command = view.gate(() => Response.json(completed(input, view.state.current)));
  armed = true;
  const reading = view.reading().refresh();
  const sending = view.reading().send(input);
  await view.enabled("edit", false);
  const response = completed(input, view.state.current); view.state.current = response.conversation;
  command.resolve(Response.json(response)); await view.settle();
  armed = false; old.resolve(Response.json(snapshot("Old pre-command read.")));
  await Promise.all([reading, sending]); await view.settle();
  const settledReads = view.gets().length;
  await view.enabled("edit", true);
  assert.equal(view.gets().length, settledReads + 1, "queued work from an abandoned observation epoch is consumed rather than replayed twice");
  assert.equal(view.posts().length, 1);
  assert.equal(view.reading().snapshot.messages.filter(row => row.id === response.assistantMessage.id).length, 1);
});

// The five-second poll hashes no media (2026-11-19): it carries the last exact reading while the evidence key holds.
const exactStill = { ref: { filename: "opening.png", subfolder: "x", type: "output" }, runId: "still-run", sha256: "a".repeat(64), receiptBound: true, verdict: null, error: null };
const omittedStill = { ...exactStill, sha256: null, receiptBound: false, evidence: "omitted" };
function withEvidence(summary, evidenceKey, polled) {
  const row = { shotId: "shot-a", index: 1, label: "Opening", sourceSha: null, directionRevision: null, sourceError: null, stillPackageId: null,
    still: polled ? omittedStill : exactStill, clip: null };
  return { ...snapshot(summary), state: { ...snapshot().state, retrieval: { projectId: PROJECT, observedAt: TS, sourceSha: "f".repeat(64), evidenceKey,
    shots: [row], ...(polled ? { mediaEvidence: "omitted" } : {}) } } };
}

test("the timer poll reads no media evidence and carries the exact reading while its key holds", async context => {
  const view = await mounted(context, { get: request => Response.json(request.query ? withEvidence("Polled conversation.", "k1", true) : withEvidence("Exact conversation.", "k1", false)) });
  assert.deepEqual(view.gets().map(row => row.query), [""], "activation reads exactly");
  await view.poll();
  assert.deepEqual(view.gets().map(row => row.query), ["", "?mediaEvidence=omit"]);
  const shown = view.reading();
  assert.equal(shown.current, true);
  assert.equal(shown.snapshot.summary, "Polled conversation.", "the poll's conversation is shown");
  assert.equal(shown.snapshot.state.retrieval.mediaEvidence, "carried");
  assert.deepEqual(shown.snapshot.state.retrieval.shots[0].still, exactStill, "with the exact reading's evidence, never the omitted row");
  view.streams[0].send([{ id: "verdict", ts: TS, projectId: PROJECT }]); await view.settle();
  assert.equal(view.gets().at(-1).query, "", "a receipt invalidation reads exactly");
  await view.reading().refresh();
  assert.equal(view.gets().at(-1).query, "", "Refresh reads exactly");
});

test("a poll whose evidence key moved is never shown; the exact reading follows at once", async context => {
  let key = "k1", follow = null;
  const view = await mounted(context, { get: request => request.query ? Response.json(withEvidence("Polled with new media.", key, true))
    : follow ? follow.promise : Response.json(withEvidence("Exact one.", "k1", false)) });
  key = "k2"; follow = view.gate(() => Response.json(withEvidence("Exact two.", "k2", false)));
  await view.poll();
  assert.deepEqual(view.gets().map(row => row.query), ["", "?mediaEvidence=omit", ""]);
  assert.equal(view.reading().snapshot.summary, "Exact one.", "nothing from the poll with moved evidence is displayed");
  assert.deepEqual(view.reading().snapshot.state.retrieval.shots[0].still, exactStill);
  const pending = follow; follow = null;
  pending.resolve(Response.json(withEvidence("Exact two.", "k2", false)));
  await view.settle();
  assert.equal(view.reading().snapshot.summary, "Exact two.");
  await view.poll();
  assert.deepEqual(view.gets().map(row => row.query), ["", "?mediaEvidence=omit", "", "?mediaEvidence=omit"], "the next poll carries the new exact reading");
  assert.equal(view.reading().snapshot.state.retrieval.mediaEvidence, "carried");
});

// The poll names saved quality reviews instead of sending their reports (2026-11-19); only the carry completes them.
const savedReview = (completedAt = TS) => ({ schema: "director-quality-reading-v1", requestId: "render-1", projectId: PROJECT, sourceSha: "9".repeat(64), scope: "movie",
  status: "inconclusive", phase: "Ready", requestedAt: TS, completedAt, error: null, stale: true,
  report: { schema: "director-quality-review-v1", projectId: PROJECT, requestId: "render-1", scope: "movie", sourceSha: "9".repeat(64), status: "inconclusive",
    startedAt: TS, completedAt, requirements: [], findings: [], frames: [], shots: [], passes: [], limitations: [], omissions: [], artistAcceptance: "not-performed",
    sources: [{ id: "board", kind: "board", sourcePath: "project.storyboardBoard", text: "The whole recorded board.", sha256: "8".repeat(64), shotId: null, runId: null }] } });
const reviewTurn = reading => ({ id: "saved-review", ts: TS, role: "assistant", text: "Quality review inconclusive.", shotId: null, shotLabel: null,
  conversation: { kind: "reply", source: "system", qualityReview: reading } });

test("a poll's named reviews are shown as the exact reading's; a name it does not hold is never shown and reads exactly", async context => {
  const { omitSavedQualityReport } = await import("@/lib/director/media-evidence-carry");
  let polledReview = savedReview(), exactSummary = "Exact one.";
  const view = await mounted(context, { get: request => Response.json(request.query
    ? { ...withEvidence("Polled conversation.", "k1", true), messages: [omitSavedQualityReport(reviewTurn(polledReview))] }
    : { ...withEvidence(exactSummary, "k1", false), messages: [reviewTurn(savedReview())] }) });
  await view.poll();
  const shown = view.reading().snapshot;
  assert.equal(shown.summary, "Polled conversation.");
  assert.deepEqual(shown.messages, [reviewTurn(savedReview())], "the saved review, report and all, from the exact reading");
  polledReview = savedReview("2026-10-23T18:28:00.000Z"); exactSummary = "Exact two.";
  await view.poll();
  assert.deepEqual(view.gets().map(row => row.query), ["", "?mediaEvidence=omit", "?mediaEvidence=omit", ""], "an unmatched name reads exactly at once");
  assert.equal(view.reading().snapshot.summary, "Exact two.");
  assert.equal(JSON.stringify(view.reading().snapshot).includes("qualityReviewOmitted"), false, "no name ever reaches a consumer");
});

// THE POLL SENDS WHAT CHANGED (Director defect 6, 2026-11-27): the hook holds the last polled reading, names it, and
// shows exactly what a whole reading would have shown.
test("the timer poll names the reading it holds, gets only what changed, and shows the same reading", async context => {
  const { directorReadingDelta } = await import("@/lib/director/conversation-delta-server");
  const turn = (id, text) => ({ id, ts: TS, role: "assistant", text, shotId: null, shotLabel: null, conversation: { kind: "reply", source: "system" } });
  let polled = { ...withEvidence("Polled conversation.", "k1", true), messages: [turn("a", "First.")] };
  const sent = [];
  const view = await mounted(context, { get: request => {
    if (!request.query) return Response.json(withEvidence("Exact conversation.", "k1", false));
    if (request.held === null) return Response.json(polled);
    const delta = directorReadingDelta(polled, request.held); sent.push(delta);
    return Response.json({ delta });
  } });
  await view.poll();
  assert.deepEqual(view.gets().map(row => [row.query, row.held]), [["", null], ["?mediaEvidence=omit", ""]], "the first poll holds nothing");
  const shown = view.reading().snapshot;
  assert.equal(shown.summary, "Polled conversation.");
  assert.equal(shown.state.retrieval.mediaEvidence, "carried", "the delta's reading is carried like a whole poll");
  assert.deepEqual(shown.state.retrieval.shots[0].still, exactStill);
  await view.poll();
  assert.equal(view.gets().at(-1).held, sent[0].token, "the next poll names the reading it holds");
  assert.deepEqual(Object.keys(sent[1].parts), [], "nothing changed, nothing sent");
  assert.deepEqual(view.reading().snapshot, shown, "and the same reading is shown");
  polled = { ...polled, summary: "A newer summary.", messages: [...polled.messages, turn("b", "Second.")] };
  await view.poll();
  assert.deepEqual(Object.keys(sent[2].parts), ["summary"]);
  assert.deepEqual(sent[2].messages, { kept: 1, rows: [turn("b", "Second.")] });
  assert.equal(view.reading().snapshot.summary, "A newer summary.");
  assert.deepEqual(view.reading().snapshot.messages.map(row => row.id), ["a", "b"]);
});

test("a delta the held reading cannot take is read again holding nothing, and no error is shown", async context => {
  const { directorReadingDelta } = await import("@/lib/director/conversation-delta-server");
  let polled = withEvidence("Polled conversation.", "k1", true), lie = false;
  const view = await mounted(context, { get: request => !request.query ? Response.json(withEvidence("Exact conversation.", "k1", false))
    : request.held === null ? Response.json(polled)
    : Response.json({ delta: lie && request.held ? { ...directorReadingDelta(polled, request.held), messages: { kept: 7, rows: [] } } : directorReadingDelta(polled, request.held) }) });
  await view.poll();
  lie = true; polled = { ...polled, summary: "Read again." };
  await view.poll();
  assert.deepEqual(view.gets().slice(-2).map(row => row.held === "" ? "none" : "token"), ["token", "none"], "the unusable delta is followed by a read that holds nothing");
  assert.equal(view.reading().snapshot.summary, "Read again.");
  assert.equal(view.reading().error, null);
});

test("while a command is pending the poll reads only its progress", async context => {
  let command;
  const input = { requestId: "pending-progress", text: "How should the dawn feel?", shotId: null };
  const progress = { requestId: input.requestId, phase: "answering", startedAt: TS, updatedAt: TS, userMessageId: null, assistantMessageId: null,
    answerPieces: 2, answerChars: 30, answerPreview: "", retryable: false, input };
  const view = await mounted(context, { post: () => command.promise, get: request => request.view === "execution"
    ? Response.json({ schema: "director-execution-reading-v1", execution: progress })
    : Response.json(withEvidence("Exact conversation.", "k1", !!request.query)) });
  command = view.gate(() => Response.json(completed(input, view.state.current)));
  const sending = view.reading().send(input);
  await view.settle();
  const before = view.gets().length;
  await view.poll();
  assert.deepEqual(view.gets().slice(before).map(row => [row.query, row.view]), [["?mediaEvidence=omit", "execution"]]);
  assert.equal(view.reading().execution.phase, "answering");
  assert.equal(view.reading().snapshot.summary, "Exact conversation.", "the rest of the shown reading is untouched");
  command.resolve(Response.json(completed(input, withEvidence("Exact conversation.", "k1", false)))); await sending; await view.settle();
  assert.equal(view.reading().pending, null);
  assert.equal(view.gets().at(-1).view, null, "after the command the reading is whole again");
});

/* UI review, 2026-12-12: the first exact reading of The Last Relay took 2.3 s idle and 10-30 s under load (it hashes every
   still and clip), and Look and References stayed empty until it landed. A planning consumer reads one polled reading
   meanwhile, held apart from `snapshot`, which only an exact reading fills. */
test("a planning consumer reads one early polled reading while the exact one is slow; it never becomes the snapshot", async context => {
  let slow = null;
  const view = await mounted(context, { consumers: [{ name: "look", enabled: true, planning: true }, { name: "refs", enabled: true, planning: true }, { name: "chat", enabled: true }],
    get: (request) => request.query === "?mediaEvidence=omit" ? Response.json(snapshot("Planning read early.")) : (slow ??= deferred()).promise.then(() => Response.json(snapshot("Exact reading."))) });
  const exact = view.gets().filter(row => row.query === ""), early = view.gets().filter(row => row.query === "?mediaEvidence=omit");
  assert.equal(exact.length, 1, "one exact activation read, as before");
  assert.equal(early.length, 1, "one early read, however many planning panels ask");
  assert.equal(view.reading("look").snapshot, null, "no media evidence is shown from the early reading");
  assert.equal(view.reading("look").early.summary, "Planning read early.");
  assert.equal(view.reading("chat").snapshot, null);
  slow.resolve();
  await view.settle();
  assert.equal(view.reading("look").snapshot.summary, "Exact reading.");
  assert.equal(view.reading("look").early, null, "the early reading is dropped once the exact one is read");
  await view.poll(5_000);
  assert.equal(view.gets().filter(row => row.query === "?mediaEvidence=omit" && row.held === null).length, 1, "no second early read once the snapshot is in hand");
});

test("a consumer that does not read planning asks for no early reading", async context => {
  const view = await mounted(context, { consumers: [{ name: "chat", enabled: true }] });
  assert.deepEqual(view.gets().map(row => row.query), [""]);
  assert.equal(view.reading("chat").early, null);
});
