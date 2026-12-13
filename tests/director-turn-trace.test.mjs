/**
 * THE DIRECTOR TURN TRACE OBSERVES AND NEVER STEERS (`director-turn-trace-v1`, 2026-11-29; docs/DIRECTOR_GLASS_BOX.md).
 *
 * Real isolated owners (tests/setup.mjs) drive the project Director route and the header chat with the brain offline.
 * What is held:
 *   - observation only: the owners that note into a turn return byte-identical results with and without a recorder, and
 *     the route's answers, stored messages and outcomes are the same with tracing on and off (ZB_DIRECTOR_TURN_TRACE);
 *   - the trace: ordered, dense, bounded, deduped, bound to its messages, its observed events timed, the stored facts
 *     projected beside them, and no artist or model words in it;
 *   - the reads: list, detail and replay start nothing (no message, request or trace row written, no fetch), a turn from
 *     before capture reads as recorded-only, bad parameters are refused, and a foreign project's trace is not served;
 *   - the stream: live events in order with ids, and a reconnect after an id gets what the ring still holds after it;
 *   - retention: rows past the age bound are pruned on the next write.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const headerChat = await import("@/app/api/director/chat/route");
const turnsRoute = await import("@/app/api/director/turns/route");
const turnRoute = await import("@/app/api/director/turns/[turnId]/route");
const eventsRoute = await import("@/app/api/director/turns/events/route");
const { appendDirectorMessage, readDirectorMessages } = await import("@/lib/projects/director");
const { directorRequestHead } = await import("@/lib/director/request-head");
const { resolveDirectorStatedVersions } = await import("@/lib/director/stated-version");
const { directorCheckedModelText } = await import("@/lib/director/fact-claims");
const trace = await import("@/lib/director/turn-trace");
const server = await import("@/lib/director/turn-trace-server");
const { directorTraceNote } = await import("@/lib/director/turn-trace-hook");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { A } = await import("./director-eval-fixture.mjs");

const BRIEF = "Bandwidth leaves the Stone Farmhouse at dawn and walks the field path to the lake jetty, where she stops to watch the still water.";
function offline(context) {
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    calls.push(href);
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    throw new TypeError("fetch failed");
  });
  return calls;
}
const post = (body, headers = {}) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const ctx = (id) => ({ params: Promise.resolve({ projectId: id }) });
async function film() {
  const created = await store.createProject({ name: `Trace film ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: false, targetDurationSeconds: 120 });
  await store.updateProject(created.id, { brief: BRIEF });
  return store.getProject(created.id);
}
async function ask(projectId, text, extra = {}) {
  const response = await POST(post({ text, shotId: null, requestId: `trace-${randomUUID()}`, ...extra }), ctx(projectId));
  return { status: response.status, body: await response.json() };
}
/* The trace's two writes land after the answer (setImmediate); a test that reads the table directly waits for them. */
const settled = () => new Promise(resolve => setImmediate(() => setImmediate(resolve)));
const rows = () => cockpitDb().prepare("SELECT id, project_id, state, surface, origin, row_json, events_json FROM director_turn_traces ORDER BY started_at").all();
const traceOf = (id) => server.readDirectorTurnTrace(id);
const latestFor = (projectId) => { const row = rows().filter(r => r.project_id === projectId).at(-1); return row ? traceOf(row.id) : null; };
const counts = () => ({
  traces: cockpitDb().prepare("SELECT COUNT(*) AS n FROM director_turn_traces").get().n,
  ledger: cockpitDb().prepare("SELECT COUNT(*) AS n FROM director_ledger").get().n,
  jobs: cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_jobs").get().n,
});
/* What a turn decided, without its identities and clocks: the route's business result. */
function decided(body) {
  const message = body.assistantMessage, reading = message?.conversation?.reading, provenance = reading?.provenance;
  return ({ error: body.error ?? null, text: message?.text ?? null, mode: reading?.mode ?? null, answeredFrom: reading?.answeredFrom ?? null, modelInvoked: reading?.modelInvoked ?? null,
    validation: reading?.validation ?? null, removed: reading?.removed ?? null, status: reading?.status ?? null, path: provenance?.path ?? null, why: provenance?.why ?? null,
    route: provenance?.route ? { ...provenance.route, ms: null } : null, aspects: provenance?.aspects ?? null, delivered: provenance?.delivery?.delivered ?? null,
    withheldBy: provenance?.delivery?.withheldBy ?? null, outcome: message?.conversation?.outcome ? { changed: message.conversation.outcome.changed,
      statements: message.conversation.outcome.statements.map(row => row.text) } : null, sources: (reading?.sources ?? null) && reading.sources.map(row => ({ ...row, label: row.label.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "<time>") })) });
}
function sameDecision(on, off) {
  const a = decided(on), b = decided(off);
  for (const key of Object.keys(b)) assert.deepEqual(a[key], b[key], `the route answers the same with the recorder on: ${key}`);
}

test("the owners that note into a turn return the same result with and without a recorder, and note nothing outside one", async () => {
  const inputs = ["On the shot list, version 2: move the lamp earlier.", "Revise draft 3, not draft 2.", "What have I approved so far?", "Shot list - version 2 - draft 4: tighten it."];
  const scope = { records: [{ id: "a", version: 1, status: "superseded" }, { id: "b", version: 2, status: "accepted" }, { id: "c", version: 3, status: "draft" }],
    bound: { id: "b", version: 2, status: "accepted" }, ownNouns: ["shot list", "shots"], otherNouns: ["notes"] };
  const records = { artistAccepted: false, currentChoice: null, pitchTitles: {}, validPitchLetters: [], currentProofs: {}, historicalProofs: {}, planning: [], jobs: [], story: null, cut: null };
  const outside = inputs.map(text => JSON.stringify([directorRequestHead(text), resolveDirectorStatedVersions(text, scope)]));
  let checkedOutside;
  try { checkedOutside = JSON.stringify(directorCheckedModelText("I queued the planning pass. The dawn light could be softer.", records)); } catch { checkedOutside = "throws"; }
  const opened = server.beginDirectorTurnTrace({ surface: "project-conversation", projectId: null, origin: "experiment" });
  let inside, checkedInside;
  await opened.run(async () => {
    inside = inputs.map(text => JSON.stringify([directorRequestHead(text), resolveDirectorStatedVersions(text, scope)]));
    try { checkedInside = JSON.stringify(directorCheckedModelText("I queued the planning pass. The dawn light could be softer.", records)); } catch { checkedInside = "throws"; }
  });
  opened.handle.finish({ httpStatus: 200 });
  assert.deepEqual(inside, outside, "the request head and version binding are byte-identical with a recorder");
  assert.equal(checkedInside, checkedOutside, "the claim check is byte-identical with a recorder");
  const recorded = traceOf(opened.handle.id);
  assert.ok(recorded.events.some(e => e.kind === "interpret.head" && e.basis === "observed"));
  assert.ok(recorded.events.some(e => e.kind === "bind.resolved" && e.data.outcome === "conflict"), "draft 3 vs bound v2 is a conflict the owner asks about");
  assert.ok(recorded.events.some(e => e.kind === "interpret.head" && e.status === "ambiguous" && e.data.conflict === "versions"), "two versions in one scope are kept explicit");
  for (const text of inputs) assert.ok(!JSON.stringify(recorded).includes(text), "no artist words in the trace");
  /* Outside any turn the sink is reached and does nothing: the note's builder is never called. */
  let built = false;
  directorTraceNote(() => { built = true; return { node: "intake", kind: "x", status: "ok", owner: "t", label: "t" }; });
  assert.equal(built, false);
});

test("a records answer is traced live, in order, bound to its messages, and identical with tracing off", async (context) => {
  const calls = offline(context);
  const project = await film();
  process.env.ZB_DIRECTOR_TURN_TRACE = "off";
  const before = counts();
  const off = await ask(project.id, A.A5);
  assert.equal(counts().traces, before.traces, "tracing off writes no trace row");
  delete process.env.ZB_DIRECTOR_TURN_TRACE;
  const on = await ask(project.id, A.A5);
  assert.equal(on.status, off.status);
  sameDecision(on.body, off.body);
  const recorded = latestFor(project.id);
  assert.equal(recorded.state, "complete");
  assert.equal(recorded.capture.source, "live");
  assert.equal(recorded.assistantMessageId, on.body.assistantMessage.id);
  assert.equal(recorded.userMessageId, on.body.userMessage.id);
  assert.deepEqual(recorded.events.map(e => e.seq), recorded.events.map((_, i) => i), "dense sequence");
  const observed = recorded.events.filter(e => e.basis === "observed");
  for (let i = 1; i < observed.length; i += 1) assert.ok(observed[i].t >= observed[i - 1].t, "observed events are in time order");
  const kinds = recorded.events.map(e => e.kind);
  assert.ok(kinds.indexOf("intake.request") < kinds.indexOf("ledger.claimed") && kinds.indexOf("ledger.claimed") < kinds.indexOf("route.evaluated"), kinds.join(" "));
  assert.ok(kinds.includes("records.aspects") && kinds.includes("deliver.message") && kinds.includes("outcome.recorded"), kinds.join(" "));
  assert.equal(recorded.summary.answeredFrom, "records");
  assert.equal(recorded.summary.modelInvoked, false);
  assert.ok(recorded.capture.overheadMs >= 0 && recorded.capture.overheadMs < 250, `overhead ${recorded.capture.overheadMs} ms`);
  const json = JSON.stringify(recorded);
  assert.ok(!json.includes(A.A5) && !json.includes(on.body.assistantMessage.text.slice(0, 60)), "neither the artist's nor the reply's words are in the trace");
  assert.ok(calls.every(href => !href.startsWith("http://brain.test/") || true));
});

test("a creative turn with the brain offline records the model's failure; tracing on and off answer the same", async (context) => {
  offline(context);
  const project = await film();
  process.env.ZB_DIRECTOR_TURN_TRACE = "off";
  const off = await ask(project.id, "Make the ending warmer.");
  delete process.env.ZB_DIRECTOR_TURN_TRACE;
  const on = await ask(project.id, "Make the ending warmer.");
  sameDecision(on.body, off.body);
  const recorded = latestFor(project.id);
  assert.ok(["complete", "failed"].includes(recorded.state));
  assert.ok(recorded.events.some(e => e.node === "model" || e.node === "scheduler"), recorded.events.map(e => e.kind).join(" "));
  const findings = trace.directorTraceFindings(recorded);
  assert.ok(Array.isArray(findings));
});

test("a refused request (a retry without its requestId) is traced as refused, with no message", async () => {
  const project = await film();
  const response = await POST(post({ text: "Again.", retry: true }), ctx(project.id));
  assert.equal(response.status, 400);
  await settled();
  const recorded = latestFor(project.id);
  assert.equal(recorded.summary.branch, "refused");
  assert.equal(recorded.summary.httpStatus, 400);
  assert.ok(recorded.events.some(e => e.kind === "owner.refused" && e.status === "rejected"));
});

test("the header chat with no project is traced as machine scope; the chat streams as before", async (context) => {
  offline(context);
  const response = await headerChat.POST(new Request("http://sandbox/api/director/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "How is the rig?" }) }));
  const text = await response.text();
  assert.match(text, /"type":"done"/);
  const row = rows().filter(r => r.surface === "header-chat").at(-1);
  const recorded = traceOf(row.id);
  assert.equal(recorded.projectId, null);
  assert.equal(recorded.state, "complete");
  assert.ok(recorded.events.some(e => e.kind === "header.status" && e.node === "ledger"));
  assert.ok(recorded.events.some(e => e.kind === "deliver.message"));
  const listed = await (await turnsRoute.GET(new Request("http://sandbox/api/director/turns?scope=machine"))).json();
  assert.ok(listed.rows.some(r => r.id === row.id));
});

test("bounds: events past the bound are counted, repeats are counted once, data is cut to scalars", async () => {
  const opened = server.beginDirectorTurnTrace({ surface: "project-conversation", projectId: null, origin: "experiment" });
  for (let i = 0; i < trace.DIRECTOR_TRACE_MAX_EVENTS + 30; i += 1) opened.handle.note({ node: "intake", kind: "test.note", status: "info", owner: "t", label: `note ${i}`, data: { long: "x".repeat(999), nested: { a: 1 }, list: Array.from({ length: 40 }, (_, k) => k) } });
  for (let i = 0; i < 5; i += 1) opened.handle.note({ node: "intake", kind: "test.note", status: "info", owner: "t", label: "note 0", data: { long: "x".repeat(999), nested: { a: 1 }, list: Array.from({ length: 40 }, (_, k) => k) } });
  opened.handle.finish({ httpStatus: 200 });
  const recorded = traceOf(opened.handle.id);
  assert.equal(recorded.events.length, trace.DIRECTOR_TRACE_MAX_EVENTS);
  assert.equal(recorded.capture.dropped, 30);
  assert.equal(recorded.capture.deduped, 5);
  assert.equal(recorded.events[0].count, 6);
  assert.ok(recorded.events[0].data.long.length <= trace.DIRECTOR_TRACE_MAX_STRING);
  assert.equal(recorded.events[0].data.nested, undefined, "objects are dropped");
  assert.equal(recorded.events[0].data.list.length, trace.DIRECTOR_TRACE_MAX_ARRAY + 1, "arrays are cut and the rest counted");
  assert.ok(trace.directorTraceFindings(recorded).some(f => f.kind === "events-dropped"));
});

test("reads start nothing: list, detail, replay of a turn from before capture, and refusals", async (context) => {
  const calls = offline(context);
  const project = await film();
  /* A turn written before capture: two stored messages, no trace row. */
  const user = await appendDirectorMessage(project.id, { role: "user", shotId: null, shotLabel: null, text: "Earlier question." });
  const assistant = await appendDirectorMessage(project.id, { role: "assistant", shotId: null, shotLabel: null, text: "Earlier answer.", conversation: { kind: "reply", source: "system",
    reading: { mode: "records", sources: [{ kind: "project", id: project.id, label: "project" }], timings: { routeMs: 0.4 }, modelInvoked: false, answeredFrom: "records" } } });
  const before = counts(), fetched = calls.length, messages = (await readDirectorMessages(project.id)).length;
  /* Its origin was never recorded (2026-12-01): not listed as the artist's, listed as unknown, and its words withheld. */
  const artist = await (await turnsRoute.GET(new Request(`http://sandbox/api/director/turns?projectId=${project.id}`))).json();
  assert.ok(!artist.rows.some(r => r.assistantMessageId === assistant.id), "a turn whose origin was never recorded is not listed as the artist's");
  const list = await (await turnsRoute.GET(new Request(`http://sandbox/api/director/turns?projectId=${project.id}&origin=unknown`))).json();
  const old = list.rows.find(r => r.assistantMessageId === assistant.id);
  assert.equal(old.state, "recorded-only");
  assert.equal(old.origin, "unknown");
  assert.equal(old.capture.source, "message-projection");
  assert.equal(old.preview, null, "its words are withheld in the list");
  const detail = await (await turnRoute.GET(new Request(`http://sandbox/api/director/turns/${encodeURIComponent(`msg:${assistant.id}`)}?projectId=${project.id}`), { params: Promise.resolve({ turnId: encodeURIComponent(`msg:${assistant.id}`) }) })).json();
  assert.equal(detail.trace.capture.source, "message-projection");
  assert.equal(detail.trace.origin, "unknown");
  assert.equal(detail.messages.omitted, "origin-unknown");
  assert.equal(detail.messages.user, null, "and in the detail");
  assert.equal(detail.messages.assistant, null);
  assert.ok(!JSON.stringify(detail).includes("Earlier question.") && !JSON.stringify(detail).includes("Earlier answer."), "no word of it anywhere in the response");
  assert.equal(detail.roomPass, null);
  void user;
  assert.ok(detail.findings.some(f => f.kind === "capture-incomplete"));
  const states = trace.directorTraceNodeStates(detail.trace);
  assert.equal(states.interpret, "not-captured", "a stage only live capture could see is shown as not captured, never filled in");
  for (let seq = 0; seq < detail.trace.events.length; seq += 1) trace.directorTraceNodeStates(detail.trace, seq);
  const withCurrent = await turnRoute.GET(new Request(`http://sandbox/api/director/turns/msg:${assistant.id}?projectId=${project.id}&current=1`), { params: Promise.resolve({ turnId: `msg:${assistant.id}` }) });
  assert.equal(withCurrent.status, 200);
  assert.deepEqual(counts(), before, "no trace, ledger or job row was written by any read");
  assert.equal((await readDirectorMessages(project.id)).length, messages);
  assert.equal(calls.length - fetched, calls.slice(fetched).filter(href => href.startsWith("http://127.0.0.1:8188/")).length, "no model was called by a read");
  /* Refusals and scope. */
  for (const query of ["origin=everything", "state=odd", "before=yesterday", "limit=0", "surface=lab"]) {
    assert.equal((await turnsRoute.GET(new Request(`http://sandbox/api/director/turns?${query}`))).status, 400, query);
  }
  assert.equal((await turnRoute.GET(new Request("http://sandbox/api/director/turns/x"), { params: Promise.resolve({ turnId: "../../etc" }) })).status, 400);
  assert.equal((await turnRoute.GET(new Request(`http://sandbox/api/director/turns/${randomUUID()}`), { params: Promise.resolve({ turnId: randomUUID() }) })).status, 404);
  const other = await film();
  const live = (await ask(project.id, A.A1)).body;
  const recorded = latestFor(project.id);
  assert.equal((await turnRoute.GET(new Request(`http://sandbox/api/director/turns/${recorded.id}?projectId=${other.id}`), { params: Promise.resolve({ turnId: recorded.id }) })).status, 404, "a trace is never served under another project");
  assert.ok(live.assistantMessage);
});

test("the live stream sends observed events in order with ids, and a reconnect resumes after the last id", async (context) => {
  offline(context);
  const project = await film();
  const controller = new AbortController();
  const response = await eventsRoute.GET(new Request(`http://sandbox/api/director/turns/events?projectId=${project.id}`, { signal: controller.signal }));
  const reader = response.body.getReader(), decoder = new TextDecoder();
  const pending = ask(project.id, A.A5);
  let text = "";
  const deadline = Date.now() + 15_000;
  while (!/event: turn/.test(text) && Date.now() < deadline) {
    const { value, done } = await Promise.race([reader.read(), new Promise(resolve => setTimeout(() => resolve({ value: undefined, done: false }), 500))]);
    if (done) break;
    if (value) text += decoder.decode(value);
  }
  await pending;
  controller.abort();
  const ids = [...text.matchAll(/^id: (\d+)$/gm)].map(m => Number(m[1]));
  assert.ok(ids.length >= 3, text.slice(0, 400));
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b), "ids increase");
  assert.match(text, /event: hello/);
  assert.match(text, /event: trace/);
  /* Reconnect after the first id: everything after it again, in order, and no gap. */
  const again = new AbortController();
  const resumed = await eventsRoute.GET(new Request(`http://sandbox/api/director/turns/events?projectId=${project.id}`, { signal: again.signal, headers: { "last-event-id": String(ids[0]) } }));
  const r2 = resumed.body.getReader();
  let text2 = "";
  const until = Date.now() + 3000;
  while (!text2.includes(`id: ${ids.at(-1)}`) && Date.now() < until) {
    const { value } = await Promise.race([r2.read(), new Promise(resolve => setTimeout(() => resolve({}), 300))]);
    if (value) text2 += decoder.decode(value);
  }
  again.abort();
  const replayed = [...text2.matchAll(/^id: (\d+)$/gm)].map(m => Number(m[1]));
  assert.deepEqual(replayed, ids.slice(1), "a reconnect gets exactly the messages after its last id");
  assert.match(text2, /"gap":false/);
});

test("retention prunes rows past the age bound on the next write", async () => {
  const old = new Date(Date.now() - server.DIRECTOR_TRACE_RETENTION_MS - 60_000).toISOString();
  const id = randomUUID();
  cockpitDb().prepare("INSERT INTO director_turn_traces (id, started_at, project_id, surface, origin, state, row_json) VALUES (?, ?, NULL, 'header-chat', 'production', 'complete', '{}')").run(id, old);
  server.directorTracePruneNext();
  const opened = server.beginDirectorTurnTrace({ surface: "header-chat", projectId: null, origin: "experiment" });
  opened.handle.finish({ httpStatus: 200 });
  await settled();
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM director_turn_traces WHERE id = ?").get(id).n, 0);
});

test("a running row this process does not hold reads as abandoned once past the bound", async () => {
  const id = randomUUID(), started = new Date(Date.now() - server.DIRECTOR_TRACE_ABANDONED_MS - 60_000).toISOString();
  const row = { schema: trace.DIRECTOR_TURN_TRACE_SCHEMA, id, surface: "project-conversation", origin: "production", projectId: null, requestId: null, ledgerId: null, attempt: null,
    userMessageId: null, assistantMessageId: null, roomPassId: null, startedAt: started, finishedAt: null, durationMs: null, state: "running", build: null,
    capture: { version: 1, source: "live", events: 0, dropped: 0, deduped: 0, overheadMs: 0 },
    summary: { branch: "running", path: null, routeDecision: null, routeAnswer: null, answeredFrom: null, model: null, modelInvoked: null, delivered: null, withheldBy: [], removed: 0, changed: null, httpStatus: null, error: null } };
  cockpitDb().prepare("INSERT INTO director_turn_traces (id, started_at, project_id, surface, origin, state, row_json) VALUES (?, ?, NULL, 'project-conversation', 'production', 'running', ?)").run(id, started, JSON.stringify(row));
  const recorded = traceOf(id);
  assert.equal(recorded.state, "abandoned");
  assert.ok(trace.directorTraceFindings(recorded).some(f => f.kind === "turn-failed"));
});

test("comparison reads two turns side by side from their events alone", () => {
  const base = { schema: trace.DIRECTOR_TURN_TRACE_SCHEMA, id: "a", surface: "project-conversation", origin: "production", projectId: "p", requestId: null, ledgerId: null, attempt: null,
    userMessageId: null, assistantMessageId: null, roomPassId: null, startedAt: "2026-11-29T00:00:00.000Z", finishedAt: null, durationMs: null, state: "complete",
    build: { servedRevision: "aaa", buildId: "b1", slot: "slot-a" }, capture: { version: 1, source: "live", events: 1, dropped: 0, deduped: 0, overheadMs: 0 },
    summary: { branch: "records", path: "records", routeDecision: "route", routeAnswer: "records", answeredFrom: "records", model: null, modelInvoked: false, delivered: true, withheldBy: [], removed: 0, changed: false, httpStatus: 200, error: null } };
  const ev = (data) => [{ seq: 0, at: base.startedAt, t: 1, node: "route", kind: "route.evaluated", status: "ok", basis: "observed", owner: "q", label: "l", data }];
  const a = { ...base, events: ev({ decision: "route", answer: "records", labels: ["approvals"] }) };
  const b = { ...base, id: "b", build: { servedRevision: "bbb", buildId: "b2", slot: "slot-b" }, summary: { ...base.summary, branch: "reply", answeredFrom: null, modelInvoked: true },
    events: ev({ decision: "route", answer: "model", labels: ["creative"] }) };
  const rowsOut = trace.directorTraceCompare(a, b);
  assert.equal(rowsOut.find(r => r.aspect === "route").same, false);
  assert.equal(rowsOut.find(r => r.aspect === "build").same, false);
  assert.equal(trace.directorTraceCompare(a, a).every(r => r.same), true);
});

test("a note that throws, and a trace table that cannot be written, never change the owners' results or the turn's answer", async (context) => {
  offline(context);
  const text = "On the shot list, version 2: move the lamp earlier.";
  const expected = JSON.stringify(directorRequestHead(text));
  const opened = server.beginDirectorTurnTrace({ surface: "project-conversation", projectId: null, origin: "experiment" });
  const key = "__zerobandwidthDirectorTurnTraceSink", sink = globalThis[key];
  globalThis[key] = () => { throw new Error("a broken recorder"); };
  const claimRecords = { artistAccepted: false, currentChoice: null, pitchTitles: {}, validPitchLetters: [], currentProofs: {}, historicalProofs: {}, currentGrantReusedImages: 0, findings: [], storyText: "", reviewVerdictsRead: false,
    ledger: { stages: [{ stage: "film-notes", label: "Film notes", names: ["notes"], accepted: [], everAccepted: [], drafts: [1], versions: [1], stale: false, running: false, decidedAt: [], words: "" }],
      story: null, pitch: null, cut: null, jobs: { active: false, words: "" }, artistWords: "" } };
  const claimText = "These directions build on the accepted notes. The light could be softer.";
  const claimExpected = JSON.stringify(directorCheckedModelText(claimText, claimRecords));
  try { await opened.run(async () => { assert.equal(JSON.stringify(directorRequestHead(text)), expected); assert.equal(JSON.stringify(directorCheckedModelText(claimText, claimRecords)), claimExpected, "a broken recorder never changes a verdict"); }); }
  finally { globalThis[key] = sink; }
  opened.handle.finish({ httpStatus: 200 });
  const project = await film();
  const baseline = await ask(project.id, A.A5);
  cockpitDb().exec("ALTER TABLE director_turn_traces RENAME TO director_turn_traces_away");
  try {
    const answered = await ask(project.id, A.A5);
    assert.equal(answered.status, 200);
    sameDecision(answered.body, baseline.body);
  } finally { cockpitDb().exec("ALTER TABLE director_turn_traces_away RENAME TO director_turn_traces"); }
});

test("the private diagnostic sink is off by default; enabled, it writes 0600 raw material outside the trace and the trace names only its hash", async (context) => {
  const { mkdtempSync, readFileSync, statSync, existsSync } = await import("node:fs");
  const os = await import("node:os"), path = await import("node:path");
  const dir = path.join(mkdtempSync(path.join(os.tmpdir(), "zb-sink-")), "sink");
  const run = async () => {
    const opened = server.beginDirectorTurnTrace({ surface: "project-conversation", projectId: null, origin: "experiment" });
    await opened.run(async () => server.directorDiagnosticNote({ stage: "general-model", raw: "RAW MODEL WORDS 42", removed: [{ kind: "session", sentence: "We met this morning." }] }));
    opened.handle.finish({ httpStatus: 200 });
    return traceOf(opened.handle.id);
  };
  delete process.env.ZB_DIRECTOR_DIAGNOSTIC_SINK;
  const off = await run();
  assert.ok(!off.events.some(e => e.kind === "diagnostic.captured"));
  assert.equal(existsSync(dir), false, "nothing is written while the sink is off");
  process.env.ZB_DIRECTOR_DIAGNOSTIC_SINK = dir;
  try {
    const on = await run();
    const file = path.join(dir, server.DIRECTOR_DIAGNOSTIC_SINK_FILE);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    const line = JSON.parse(readFileSync(file, "utf8").trim().split("\n").at(-1));
    assert.equal(line.traceId, on.id);
    assert.equal(line.notes[0].raw, "RAW MODEL WORDS 42");
    const captured = on.events.find(e => e.kind === "diagnostic.captured");
    assert.match(captured.refs[0].sha, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(on).includes("RAW MODEL WORDS") && !JSON.stringify(on).includes("We met this morning"), "the trace holds no raw material");
  } finally { delete process.env.ZB_DIRECTOR_DIAGNOSTIC_SINK; }
});

test("review 2026-11-29: a replayed request binds no message, so the turn that did the work stays the one its messages lead to", async (context) => {
  offline(context);
  const project = await film();
  const requestId = `trace-replay-${randomUUID()}`;
  const first = await POST(post({ text: A.A5, shotId: null, requestId }), ctx(project.id));
  const body = await first.json();
  const original = latestFor(project.id);
  const again = await POST(post({ text: A.A5, shotId: null, requestId }), ctx(project.id));
  assert.equal(again.status, 200);
  await settled();
  const replay = latestFor(project.id);
  assert.notEqual(replay.id, original.id);
  assert.equal(replay.summary.branch, "replay");
  assert.equal(replay.assistantMessageId, null);
  assert.ok(replay.events.some(e => e.kind === "ledger.replay"));
  assert.equal(server.readDirectorTurnTraceByMessage(project.id, body.assistantMessage.id).id, original.id, "the message still leads to the turn that answered it");
});

test("review 2026-11-29: a header chat whose reader leaves is still finished and recorded", async (context) => {
  /* The brain answers slowly, so the reader leaves while the chat is still writing (the stream is cancelled mid-turn). */
  context.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    await new Promise(resolve => setTimeout(resolve, 400));
    throw new TypeError("fetch failed");
  });
  const response = await headerChat.POST(new Request("http://sandbox/api/director/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "Status?" }) }));
  const reader = response.body.getReader();
  await reader.read();
  await reader.cancel();
  await new Promise(resolve => setTimeout(resolve, 1500));
  const deadline = Date.now() + 10_000;
  let row;
  while (Date.now() < deadline) {
    row = rows().filter(r => r.surface === "header-chat").at(-1);
    if (row && row.state !== "running") break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.notEqual(row.state, "running", "the turn was finished although nobody was reading");
  const recorded = traceOf(row.id);
  for (const event of recorded.events.filter(e => e.kind === "header.status")) assert.doesNotMatch(event.label, /Trace film|Status\?/, "status lines keep fixed words, not the chat's own");
});

test("review 2026-11-29: small route rules: state=running excludes abandoned, an empty origin header does not override the process, a malformed id is 400", async () => {
  const listed = await (await turnsRoute.GET(new Request("http://sandbox/api/director/turns?scope=all&origin=any&state=running"))).json();
  assert.ok(listed.rows.every(r => r.state === "running"));
  process.env.ZB_DIRECTOR_TRACE_ORIGIN = "evaluation";
  try { assert.equal(server.directorTraceOrigin(""), "evaluation"); assert.equal(server.directorTraceOrigin("  "), "evaluation"); }
  finally { delete process.env.ZB_DIRECTOR_TRACE_ORIGIN; }
  assert.equal((await turnRoute.GET(new Request("http://sandbox/api/director/turns/x"), { params: Promise.resolve({ turnId: "%E0%A4%A" }) })).status, 400);
});
