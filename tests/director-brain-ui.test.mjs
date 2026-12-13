import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedText, renderedNodes, clickRendered } from "./component-runtime.mjs";
import { directorTraceFindings, directorTraceNodeStates } from "@/lib/director/turn-trace";
import { brainErrorKind, brainHref, brainLedger, brainReplayStep, brainRouteWords, brainTimeline } from "@/lib/director/turn-trace-view";

/**
 * THE DIRECTOR BRAIN, DRIVEN THROUGH ITS RENDERED CONTROLS (2026-11-29): a turn recorded before live capture is drawn
 * incomplete and never filled in; selecting a node, an event or a finding selects the same event everywhere; the map,
 * timeline and inspector tabs work by keyboard; two turns compare aspect by aspect; the live stream adds a running turn
 * and replaces it with its row when it finishes; and every request is a read, the current-records read only on a press.
 */

const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const CLIENT = ["@/components/director-brain/director-brain", "@/components/director-brain/brain-map", "@/components/director-brain/brain-sequence", "@/components/director-brain/brain-conversation",
  "@/components/director-brain/brain-ui", "@/components/director-brain/brain-workspace", "@/components/director-brain/brain-ring",
  "@/components/director-brain/brain-step-strip", "@/components/director-brain/brain-director-panel",
  "@/components/director-brain/brain-inspector", "@/components/director-brain/brain-compare", "@/components/director-brain/brain-turn-list",
  "@/components/director-brain/use-director-turn-stream", "@/components/director-brain/brain-arch-map", "@/components/director-brain/brain-architecture-view",
  "@/components/director-brain/brain-overview", "@/components/director-brain/brain-routing", "@/components/director-brain/brain-maturity", "@/components/director-brain/brain-copy",
  "@/components/director-brain/brain-semantic-view"];

const LIVE_ID = "11111111-1111-4111-8111-111111111111";
const event = (seq, node, kind, status, basis, t, extra = {}) => ({ seq, at: "2026-11-29T10:00:01.000Z", t, node, kind, status, basis, owner: `lib/director/${node}.ts`, label: `${kind} happened`, ...extra });
const SUMMARY = { branch: "reply", path: "general", routeDecision: "model", routeAnswer: "model", answeredFrom: "model", model: "planner-35b", modelInvoked: true, delivered: true, withheldBy: [], removed: 2, changed: false, httpStatus: 200, error: null };
const LIVE = {
  schema: "director-turn-trace-v1", id: LIVE_ID, surface: "project-conversation", origin: "production", projectId: "p1", requestId: "r1", ledgerId: null, attempt: 1,
  userMessageId: "u1", assistantMessageId: "a1", roomPassId: "rp1", startedAt: "2026-11-29T10:00:00.000Z", finishedAt: "2026-11-29T10:00:01.000Z", durationMs: 1000, state: "complete",
  build: { servedRevision: "abc123", buildId: "b1", slot: "slot-a" }, capture: { version: 1, source: "live", events: 6, dropped: 0, deduped: 0, overheadMs: 1.2 }, summary: SUMMARY,
  events: [
    event(0, "intake", "intake.received", "ok", "observed", 0.4),
    event(1, "interpret", "interpret.head", "ok", "observed", 2, { data: { target: "shot", version: 2 } }),
    event(2, "route", "route.decided", "ok", "observed", 5, { durationMs: 3, rule: "a creative question goes to the model", data: { answer: "model", decision: "model", labels: ["creative"] } }),
    event(3, "model", "model.inference", "ok", "observed", 900, { durationMs: 850 }),
    event(4, "claims", "claims.checked", "changed", "observed", 905, { data: { removed: 2, kinds: "unsupported×2", substantive: true } }),
    event(5, "deliver", "deliver.message", "ok", "recorded", 910, { data: { delivered: true, portions: ["model text (trimmed) + server statement"], leadWriter: null } }),
  ],
};
/* A turn read off its stored messages: its origin was never recorded (2026-12-01), so it is "unknown", never assumed production. */
const RECORDED = {
  ...LIVE, id: "msg:a0", origin: "unknown", surface: "first-reply", requestId: null, attempt: null, userMessageId: "u0", assistantMessageId: "a0", roomPassId: null, build: null, state: "recorded-only", durationMs: 4000,
  capture: { version: 1, source: "message-projection", events: 3, dropped: 0, deduped: 0, overheadMs: null }, summary: { ...SUMMARY, branch: "first-reply", removed: 0 },
  events: [event(0, "intake", "intake.message", "ok", "recorded", null), event(1, "owner", "owner.selected", "ok", "recorded", null), event(2, "deliver", "deliver.message", "ok", "recorded", null)],
};
const rowOf = ({ events: _events, ...row }, preview) => ({ ...row, preview });
/* As the server reads it: an evaluation's words and an unrecorded-origin turn's words are withheld. */
const omittedFor = (trace) => trace.origin === "unknown" ? "origin-unknown" : trace.origin !== "production" ? "evaluation" : null;
const detailOf = (trace, extra = {}) => ({ schema: "director-turn-detail-v1", trace, findings: directorTraceFindings(trace),
  messages: omittedFor(trace) ? { user: null, assistant: null, omitted: omittedFor(trace) }
    : { user: { id: "u1", ts: trace.startedAt, text: "Make the bridge longer." }, assistant: { id: "a1", ts: trace.startedAt, text: "Here is a longer bridge." }, omitted: null },
  awareness: null, current: null, roomPass: trace.roomPassId ? { href: `/api/projects/p1/room-passes?passId=${trace.roomPassId}` } : null, project: { id: "p1", name: "Night Drive" }, ...extra });
const PAGE = { schema: "director-turns-v1", scope: "project", projectId: "p1", rows: [rowOf(LIVE, "Make the bridge longer."), rowOf(RECORDED, "Start a film about a bridge.")], next: null,
  window: { messages: 12, cut: false }, storage: { rows: 1, bytes: 900, retentionDays: 30, retentionRows: 5000, maxEvents: 200, enabled: true } };

let awarenessFixture = null;
let extraRows = [];
let listRows = null;
const EVAL_ID = "33333333-3333-4333-8333-333333333333";
const EVAL = { ...LIVE, id: EVAL_ID, origin: "evaluation" };
/* r8: a turn whose claim check detailed one rejected verdict (the shape `directorCheckedModelText` records). */
const VERDICT_ID = "44444444-4444-4444-8444-444444444444";
const VERDICT = { ...LIVE, id: VERDICT_ID, capture: { ...LIVE.capture, events: 7 }, events: [...LIVE.events,
  event(6, "claims", "claims.verdict", "changed", "observed", 906, { rule: "record-state/attributive", label: "Unsupported record-state claim about planning:film-notes (record-state/attributive: not-held); removed.",
    refs: [{ kind: "claim-evidence", id: "planning:film-notes", label: "accepted v1; drafts v2; ever accepted v1; rejected none" }],
    data: { claimKind: "record-state", rule: "record-state/attributive", reason: "not-held", asserted: "decided", version: 2, subjects: ["stage:film-notes"], resolvedTo: "planning:film-notes",
      evidenceRead: "read", evidenceHolds: "accepted v1; drafts v2; ever accepted v1; rejected none", result: "unsupported", treatment: "removed", sentenceKey: "1a2b3c4d", sentenceChars: 92 } })] };
/* r9: a verdict that compared several subjects (one beyond the limit), a step verdict, an unresolved one, and a capped check. */
const EVIDENCE_ID = "55555555-5555-4555-8555-555555555555";
const EVIDENCE = { ...LIVE, id: EVIDENCE_ID, capture: { ...LIVE.capture, events: 9 }, events: [...LIVE.events,
  event(6, "claims", "claims.checked", "changed", "observed", 905, { label: "1 sentence removed (director-action×1).", data: { removed: 1, verdicts: 15, verdictsDetailed: 12, verdictsOmitted: 3 } }),
  event(7, "claims", "claims.verdict", "changed", "observed", 906, { rule: "director-action/act-verb", label: "Unsupported director-action claim about planning:film-notes, story (director-action/act-verb: action-claimed); removed.",
    data: { claimKind: "director-action", rule: "director-action/act-verb", reason: "action-claimed", asserted: null, version: null, subjects: ["stage:film-notes", "story", "pitch", "cut", "shot:1"],
      resolvedTo: "planning:film-notes", evidenceRead: "read", evidenceHolds: "accepted none; drafts v1", result: "unsupported", treatment: "removed",
      evidenceRefs: ["planning:film-notes", "story", "pitch", "cut"], evidenceOwners: ["claim ledger: planning step", "claim ledger: story", "claim ledger: pitch", "claim ledger: cut"],
      evidenceReads: ["read", "read", "missing", "unread"], evidenceHoldsAll: ["accepted none; drafts v1", "adopted v2; drafts v1", "no pitch reading in the ledger", "the claim ledger was not read"],
      evidenceOmitted: 1, sentenceKey: "aa11bb22", sentenceChars: 61 } }),
  event(8, "claims", "claims.verdict", "ok", "observed", 907, { rule: "record-state/film-step", label: "Supported record-state claim about film-step (record-state/film-step: position-current); retained.",
    data: { claimKind: "record-state", rule: "record-state/film-step", reason: "position-current", asserted: "position (notes)", version: null, subjects: ["step"], resolvedTo: "film-step", evidenceRead: "read",
      evidenceHolds: "step 1 of 7: Story / Film notes (the words: position (notes))", result: "supported", treatment: "retained", evidenceRefs: ["film-step"], evidenceOwners: ["Film step card"],
      evidenceReads: ["read"], evidenceHoldsAll: ["step 1 of 7: Story / Film notes (the words: position (notes))"], evidenceOmitted: 0, sentenceKey: "cc33dd44", sentenceChars: 61 } }),
  event(9, "claims", "claims.verdict", "ok", "observed", 908, { rule: "source-claim/absent-explanation", label: "Unresolved (the records cannot settle it) source-claim claim about source (source-claim/absent-explanation: source-may-give-a-reason); removed.",
    data: { claimKind: "source-claim", rule: "source-claim/absent-explanation", reason: "source-may-give-a-reason", asserted: null, version: null, subjects: ["source"], resolvedTo: "source", evidenceRead: "read",
      evidenceHolds: "story text 380 chars", result: "unresolved", treatment: "removed", evidenceRefs: ["source"], evidenceOwners: ["the story text and the artist's words"], evidenceReads: ["read"],
      evidenceHoldsAll: ["story text 380 chars"], evidenceOmitted: 0, sentenceKey: "ee55ff66", sentenceChars: 73 } })] };
function answer(url) {
  if (url === "/api/projects") return response({ projects: [{ id: "p1", name: "Night Drive", updatedAt: "2026-11-29T09:00:00.000Z" }] });
  if (url.startsWith("/api/director/turns?")) {
    const origin = new URLSearchParams(url.split("?")[1]).get("origin") ?? "production";
    const rows = [...extraRows, ...(listRows ?? PAGE.rows)].filter((row) => origin === "any" || row.origin === origin);
    return response({ ...PAGE, rows });
  }
  const match = /^\/api\/director\/turns\/([^?]+)\?(.*)$/.exec(url);
  if (match) {
    const id = decodeURIComponent(match[1]), query = new URLSearchParams(match[2]);
    const trace = id === LIVE_ID ? LIVE : id === RECORDED.id ? RECORDED : id === EVAL_ID ? EVAL : id === VERDICT_ID ? VERDICT : id === EVIDENCE_ID ? EVIDENCE : null;
    if (!trace) return response({ error: "No such Director turn." }, 404);
    if (awarenessFixture) return response(detailOf(trace, { awareness: awarenessFixture }));
    return response(detailOf(trace, query.get("current") === "1" ? { current: { readAt: "2026-11-29T11:00:00.000Z", stateSourceSha: "b".repeat(64), turnStateSourceSha: "a".repeat(64), changed: true } } : {}));
  }
  return response({ error: `unexpected ${url}` }, 500);
}

class FakeEventSource {
  static instances = [];
  constructor(url) { this.url = url; this.readyState = 0; this.listeners = new Map(); this.closed = false; FakeEventSource.instances.push(this); }
  addEventListener(name, fn) { this.listeners.set(name, fn); }
  emit(name, data, id) { this.listeners.get(name)?.({ data: JSON.stringify(data), lastEventId: id === undefined ? "" : String(id) }); }
  close() { this.closed = true; this.readyState = 2; }
}

async function mount(t, props) {
  FakeEventSource.instances = [];
  const saved = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: FakeEventSource });
  t.after(() => (saved ? Object.defineProperty(globalThis, "EventSource", saved) : delete globalThis.EventSource));
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: CLIENT });
  t.after(() => runtime.dispose());
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { calls.push({ url: String(url), init }); return answer(String(url)); });
  const { DirectorBrain } = await runtime.load(CLIENT[0]);
  /* These tests drive the trace inspector (Developer tools since 2026-12-01); the Director view has its own below. */
  const draw = () => runtime.render(DirectorBrain, { initialView: "developer", initialTool: "trace", ...props });
  const settle = async () => { for (let round = 0; round < 6; round += 1) { draw(); await runtime.flushEffects(); } return draw(); };
  await settle();
  return { runtime, draw, settle, calls };
}
const one = (tree, predicate, what) => { const found = renderedNodes(tree, predicate); assert.equal(found.length, 1, `one ${what}, saw ${found.length}`); return found[0]; };
/* Live Execution reads a turn as a sequence of steps (`brain-execution.ts`): each a visit to one subsystem, in recorded order. */
const steps = (tree) => renderedNodes(tree, (n) => n.type === "li" && n.props["data-brain-step"] !== undefined);
const stepNodes = (tree) => steps(tree).map((n) => n.props["data-brain-step-node"]);
const stepOf = (tree, node) => one(tree, (n) => n.type === "li" && n.props["data-brain-step-node"] === node, `step on ${node}`);
const openStep = async (page, node) => { const button = one(stepOf(page.draw(), node), (n) => n.type === "button" && n.props["aria-expanded"] !== undefined, `${node} step toggle`); if (!button.props["aria-expanded"]) await clickRendered(button); };
const eventRecord = (tree, seq) => one(tree, (n) => n.type === "li" && n.props["data-brain-event"] === seq, `event record ${seq}`);
const connectors = (tree) => renderedNodes(tree, (n) => n.props["data-brain-connector"] !== undefined).map((n) => `${n.props["data-brain-connector"]}:${n.props["data-brain-connector-order"]}:${n.props["data-brain-connector-architecture"]}`);
const tabButton = (tree, label) => one(tree, (n) => n.type === "button" && n.props.role === "tab" && text(n).trim().startsWith(label), `${label} tab`);
const key = (node, name) => node.props.onKeyDown({ key: name, preventDefault() {} });

test("a turn recorded before live capture is drawn incomplete: its origin unknown, its words withheld, stored order only, the live-only stages named not captured, never filled in", async (t) => {
  const page = await mount(t, { initialProject: "p1", initialTurn: RECORDED.id });
  const tree = page.draw();
  assert.deepEqual(stepNodes(tree), ["request", "selected-owner", "delivered"], "only the stages its stored messages record");
  assert.ok(connectors(tree).length === 2 && connectors(tree).every((row) => row.split(":")[1] === "stored"), "a recorded-only turn's order is the stored one, never observed");
  assert.equal(renderedNodes(tree, (n) => n.props["data-brain-partial"] === "recorded-only").length, 1, "the page says the turn is recorded-only");
  const missing = one(tree, (n) => n.props["data-brain-phases-missing"] !== undefined, "not-captured stages");
  for (const part of ["Semantic understanding", "Semantic reading", "Request head", "Version binding"]) assert.ok(text(missing).includes(part), `names ${part} as not captured`);
  assert.match(text(tree), /Origin not recorded/, "its origin is said to be unknown, not production");
  assert.equal(one(tree, (n) => n.props["data-brain-conversation"] !== undefined && n.props["data-brain-conversation-disclosure"] === undefined, "conversation").props["data-brain-conversation"], "origin-unknown", "its words are withheld");
  assert.doesNotMatch(text(tree), /Make the bridge longer/, "no word of it appears anywhere");
  await clickRendered(tabButton(page.draw(), "Checks"));
  assert.equal(renderedNodes(page.draw(), (n) => n.props["data-brain-finding"] === "capture-incomplete").length, 1, "the finding says capture was incomplete");
  assert.ok(page.calls.every(({ init }) => !init?.method), "every request is a read");
});

test("a live turn reads as its steps in recorded order; connectors claim order and architecture only, never a hand-off; a step's event, a finding and the inspector select the same event", async (t) => {
  const page = await mount(t, { initialProject: "p1", initialTurn: LIVE_ID });
  let tree = page.draw();
  assert.deepEqual(stepNodes(tree), ["request", "head", "question-route", "model-calls", "claims", "delivered"]);
  /* Only between consecutive steps; observed only when both were recorded live; the architecture said apart. */
  assert.deepEqual(connectors(tree), ["1>2:observed:forward", "2>3:observed:forward", "3>4:observed:none", "4>5:observed:forward", "5>6:stored:none"]);
  assert.equal(renderedNodes(tree, (n) => n.props["data-brain-handoff-note"] !== undefined).length, 1);
  assert.match(text(one(tree, (n) => n.props["data-brain-handoff-note"] !== undefined, "hand-off note")), /records no hand-off between owners, so none is claimed/);
  const phases = renderedNodes(tree, (n) => n.props["data-brain-phase"] !== undefined).map((n) => n.props["data-brain-phase"]);
  assert.deepEqual(phases, ["request", "understanding", "routing", "models", "delivery"], "only the regions it went through, in order");

  await openStep(page, "question-route");
  const route = eventRecord(page.draw(), 2);
  assert.match(text(route), /a creative question goes to the model/, "an open step shows its complete event: label, rule, data");
  assert.match(text(route), /answer\s*model/);
  await clickRendered(one(route, (n) => n.type === "button" && /Inspect/.test(text(n)), "Inspect"));
  tree = page.draw();
  assert.match(text(one(tree, (n) => n.props["data-brain-inspect"] === "event", "event view")), /a creative question goes to the model/, "the inspector shows the rule");
  assert.equal(one(eventRecord(tree, 2), (n) => n.type === "button" && n.props["aria-pressed"] !== undefined, "Inspect").props["aria-pressed"], true, "and the step marks it selected");

  await clickRendered(tabButton(page.draw(), "Checks"));
  const finding = one(page.draw(), (n) => n.props["data-brain-finding"] === "claims-removed", "claims finding");
  await clickRendered(one(finding, (n) => n.type === "button" && text(n).trim() === "#5", "the finding's event"));
  await page.settle();
  tree = page.draw();
  assert.equal(one(stepOf(tree, "claims"), (n) => n.type === "button" && n.props["aria-expanded"] !== undefined, "claims toggle").props["aria-expanded"], true, "the finding's step opens");
  assert.equal(one(eventRecord(tree, 4), (n) => n.type === "button" && n.props["aria-pressed"] !== undefined, "Inspect").props["aria-pressed"], true, "with its event selected");
  assert.equal(tabButton(tree, "Inspect").props["aria-selected"], true, "and the inspector shows it");
});

test("the reply is set apart by who wrote it, from the delivery record; the artist's words are whole", async (t) => {
  const page = await mount(t, { initialProject: "p1", initialTurn: LIVE_ID });
  const tree = page.draw();
  const voices = renderedNodes(tree, (n) => n.props["data-brain-voice"] !== undefined).map((n) => n.props["data-brain-voice"]);
  assert.deepEqual(voices.slice(0, 2), ["artist", "mixed"], "the artist, then one part the record names as model text plus a server statement, not given to either");
  assert.match(text(tree), /recorded as “model text \(trimmed\) \+ server statement”/, "the attribution quotes the record, not a guess");
  assert.match(text(tree), /Make the bridge longer\./);
});

test("the inspector's tabs and the architecture map work by keyboard", async (t) => {
  const page = await mount(t, { initialProject: "p1", initialTurn: LIVE_ID });
  key(tabButton(page.draw(), "Inspect"), "ArrowRight");
  assert.equal(tabButton(page.draw(), "Semantic").props["aria-selected"], true, "→ moves to the next tab");
  key(tabButton(page.draw(), "Semantic"), "End");
  assert.equal(tabButton(page.draw(), "Conversation").props["aria-selected"], true);

  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: CLIENT });
  t.after(() => runtime.dispose());
  const { BrainArchitectureView } = await runtime.load("@/components/director-brain/brain-architecture-view");
  const draw = () => runtime.render(BrainArchitectureView, {});
  const row = (tree, key2) => one(tree, (n) => n.type === "button" && n.props["data-brain-arch-select"] === key2, `row ${key2}`);
  assert.equal(renderedNodes(draw(), (n) => n.props["data-brain-arch-row"] !== undefined).length, 9, "collapsed: one row per group");
  key(row(draw(), "group:understanding"), "ArrowRight");
  assert.equal(row(draw(), "group:understanding").props["aria-expanded"], true, "→ expands a group");
  assert.ok(renderedNodes(draw(), (n) => n.props["data-brain-arch-row"] === "node:semantic-reading").length === 1, "its subsystems are rows now");
  key(row(draw(), "group:understanding"), "ArrowLeft");
  assert.equal(row(draw(), "group:understanding").props["aria-expanded"], false, "← collapses it");
});

test("two turns compare aspect by aspect, the differing rows marked in words", async (t) => {
  const page = await mount(t, { initialProject: "p1", initialTurn: LIVE_ID, initialCompare: RECORDED.id });
  const tree = page.draw();
  const row = (aspect) => one(tree, (n) => n.props["data-brain-compare-row"] === aspect, `${aspect} row`);
  assert.equal(row("branch").props["data-same"], "false");
  assert.match(text(row("branch")), /differs/);
  assert.equal(row("binding").props["data-same"], "false", "a captured binding against one that was not captured");
  assert.match(text(row("binding")), /not captured/);
  assert.equal(row("outcome").props["data-same"], "true");
  assert.doesNotMatch(text(row("outcome")), /differs/);
  assert.ok(renderedNodes(tree, (n) => n.props["data-brain-path-only"] === "").length > 0, "nodes only one turn visited are marked");
});

test("the live stream adds a running turn, swaps it for its row when it finishes, re-reads after a gap and closes with the page", async (t) => {
  const page = await mount(t, { initialProject: "p1" });
  assert.equal(FakeEventSource.instances.length, 1, "one stream");
  const source = FakeEventSource.instances[0];
  assert.match(source.url, /^\/api\/director\/turns\/events\?/);
  assert.equal(new URL(source.url, "http://x").searchParams.get("projectId"), "p1");
  source.readyState = 1; source.onopen();
  assert.equal(one(page.draw(), (n) => n.props["data-brain-connection"] !== undefined, "connection").props["data-brain-connection"], "connected");
  assert.equal(renderedNodes(page.draw(), (n) => n.props["data-brain-idle"] === "").length, 1, "idle: no turn selected or running");

  const lists = () => page.calls.filter(({ url }) => url.startsWith("/api/director/turns?")).length;
  const before = lists();
  source.emit("hello", { latest: 7, gap: true, after: 3 });
  await page.settle();
  assert.equal(renderedNodes(page.draw(), (n) => n.props["data-brain-gap"] === "").length, 1, "a gap is said");
  assert.equal(lists(), before + 1, "and the list is read again, once");

  const running = "22222222-2222-4222-8222-222222222222";
  source.emit("trace", { id: 8, type: "event", traceId: running, projectId: "p1", origin: "production", event: event(0, "intake", "intake.received", "ok", "observed", 0.3) }, 8);
  source.emit("trace", { id: 9, type: "event", traceId: running, projectId: "p1", origin: "production", event: event(1, "route", "route.decided", "ok", "observed", 4) }, 9);
  const runningRow = one(page.draw(), (n) => n.props["data-brain-running"] === running, "running turn");
  assert.match(text(runningRow), /Running now 2 events so far/);
  await clickRendered(runningRow);
  await page.settle();
  assert.deepEqual(stepNodes(page.draw()), ["request", "question-route"], "the running turn fills in as its events arrive");

  const reads = page.calls.filter(({ url }) => url.startsWith(`/api/director/turns/${running}`)).length;
  const { events: _events, ...finished } = { ...LIVE, id: running, state: "complete" };
  extraRows = [{ ...finished, preview: "Words the list carries" }];
  t.after(() => { extraRows = []; });
  const listsBeforeTurn = lists();
  source.emit("turn", { id: 10, type: "turn", traceId: running, projectId: "p1", origin: "production", row: finished }, 10);
  await page.settle();
  assert.equal(renderedNodes(page.draw(), (n) => n.props["data-brain-running"] === running).length, 0, "no longer listed as running");
  const finishedRow = one(page.draw(), (n) => n.props["data-brain-row"] === running, "the finished row");
  assert.equal(lists(), listsBeforeTurn + 1, "the project's list is read once more, for the row's words");
  assert.match(text(finishedRow), /Words the list carries/, "the finished row carries the artist's words, not a guess that there were none");
  assert.equal(page.calls.filter(({ url }) => url.startsWith(`/api/director/turns/${running}`)).length, reads + 1, "its stored record is read once more");

  page.runtime.dispose();
  assert.equal(source.closed, true, "leaving the page closes the stream");
  assert.ok(page.calls.every(({ init }) => !init?.method), "every request is a read");
});

test("the current records are read only on a press, the historical reading stays, and the Room Pass is a link that is never fetched", async (t) => {
  const page = await mount(t, { initialProject: "p1", initialTurn: LIVE_ID });
  assert.equal(page.calls.filter(({ url }) => url.includes("current=1")).length, 0, "nothing reads the current records by itself");
  await clickRendered(tabButton(page.draw(), "Evidence"));
  const evidence = one(page.draw(), (n) => n.props["data-brain-evidence"] === "", "evidence view");
  assert.equal(renderedNodes(evidence, (n) => n.props["data-brain-qualification"] === "").length, 1, "it says a trace is not qualification");
  assert.equal(one(evidence, (n) => n.props["data-brain-ledger"] === "proposed", "proposed step").props["data-count"], 0);
  assert.equal(one(evidence, (n) => n.props["data-brain-portions"] !== undefined, "portions").props["data-brain-portions"], "model text (trimmed) + server statement");
  await clickRendered(one(page.draw(), (n) => n.type === "button" && text(n).trim() === "Compare with the current records", "current button"));
  await page.settle();
  assert.equal(page.calls.filter(({ url }) => url.includes("current=1")).length, 1, "one read on the press");
  assert.equal(one(page.draw(), (n) => n.props["data-brain-current"] !== undefined, "current verdict").props["data-brain-current"], "changed");
  assert.ok(stepNodes(page.draw()).includes("claims"), "the historical turn is still the one drawn");

  await clickRendered(tabButton(page.draw(), "Conversation"));
  const link = one(page.draw(), (n) => n.type === "a" && text(n).trim() === "Model calls (Room Pass)", "Room Pass link");
  assert.equal(link.props.href, "/api/projects/p1/room-passes?passId=rp1");
  assert.equal(page.calls.filter(({ url }) => url.includes("room-passes")).length, 0, "the raw calls are never fetched");
});

test("the view model keeps a turn's gaps: sequence order without times, time order with them, replay over stored events, one deep link", () => {
  const recorded = brainTimeline(RECORDED);
  assert.equal(recorded.mode, "sequence");
  assert.deepEqual(recorded.items.map((item) => [item.startMs, item.endMs]), [[null, null], [null, null], [null, null]]);
  const live = brainTimeline(LIVE);
  assert.equal(live.mode, "time");
  const model = live.items.find((item) => item.seq === 3);
  assert.equal(model.startMs, 50, "a bar reaches back from its time by its duration");
  assert.equal(model.endMs, 900);
  assert.equal(brainTimeline({ ...LIVE, events: [...LIVE.events, event(6, "outcome", "outcome.recorded", "ok", "recorded", null)] }).mode, "sequence", "one untimed event makes the whole turn sequence-ordered");
  assert.equal(directorTraceNodeStates(RECORDED, Infinity).bind, "not-captured");
  assert.equal(brainReplayStep(LIVE, null, -1), 4);
  assert.equal(brainReplayStep(LIVE, 2, 1), 3);
  assert.equal(brainReplayStep(LIVE, 0, -1), 0);
  assert.deepEqual(brainLedger(LIVE).map((step) => step.events.length), [1, 0, 0, 0, 0]);
  assert.equal(brainHref({ scope: { kind: "project", projectId: "p1" }, turn: "msg:a0", compare: LIVE_ID }), `/director?project=p1&turn=msg%3Aa0&compare=${LIVE_ID}`);
  assert.equal(brainHref({ scope: { kind: "machine" }, turn: null }), "/director?scope=machine");
});

test("an awareness field's kind is shown as what it holds, never as stale; what changed comes only from changedSince", async (t) => {
  /* `standing` is the KIND of fact a field holds (intent, proposal, decision, history, state, live, declared,
     unverified), fixed per field. Round 1 of the review caught the page calling every one of them "not current". */
  const kinds = ["intent", "proposal", "decision", "history", "state", "live", "declared", "unverified"];
  awarenessFixture = { sha256: "c".repeat(64), stateSourceSha: "d".repeat(64), observedAt: "2026-11-29T10:00:00.000Z", changedSince: [],
    fields: kinds.map((standing, index) => ({ name: `field${index}`, standing, sources: [{ owner: "lib/director/awareness.ts", sha: "e".repeat(64), version: 3 }] })) };
  t.after(() => { awarenessFixture = null; });
  const page = await mount(t, { initialProject: "p1", initialTurn: LIVE_ID });
  await clickRendered(tabButton(page.draw(), "Evidence"));
  const evidence = one(page.draw(), (n) => n.props["data-brain-evidence"] === "", "evidence view");
  assert.doesNotMatch(text(evidence), /not current|stale|out of date|outdated/i, "a kind is not a freshness");
  assert.doesNotMatch(text(evidence), /Changed since/, "nothing changed since: changedSince is empty and no current read was made");
  const field = one(evidence, (n) => n.props["data-brain-awareness-field"] === "field3", "the history field");
  assert.match(text(field), /kind: history/);
  assert.ok(text(field).includes(`lib/director/awareness.ts · v3 · sha ${"e".repeat(64)}`), "its source: owner, version and the FULL sha (no hidden text)");
});

test("what changed since the turn is said from changedSince", async (t) => {
  awarenessFixture = { sha256: "c".repeat(64), stateSourceSha: "d".repeat(64), observedAt: null, changedSince: ["brief"], fields: [{ name: "request", standing: "intent", sources: [] }] };
  t.after(() => { awarenessFixture = null; });
  const page = await mount(t, { initialProject: "p1", initialTurn: LIVE_ID });
  await clickRendered(tabButton(page.draw(), "Evidence"));
  const evidence = one(page.draw(), (n) => n.props["data-brain-evidence"] === "", "evidence view");
  assert.match(text(evidence), /Changed since, by the owners that hold them: brief\./);
  assert.match(text(one(evidence, (n) => n.props["data-brain-awareness-field"] === "request", "request field")), /kind: intent/);
});

test("a row without a preview says no artist words only when the turn had no artist message; a replay says it is one", async (t) => {
  const runtime = await componentRuntime({ clientModules: CLIENT });
  t.after(() => runtime.dispose());
  const { BrainTurnList } = await runtime.load("@/components/director-brain/brain-turn-list");
  const base = rowOf(LIVE, null);
  const rows = [
    { ...base, id: "a", userMessageId: "u9" },
    { ...base, id: "b", userMessageId: null, assistantMessageId: "a9" },
    { ...base, id: "c", projectId: null, surface: "header-chat", userMessageId: null },
    { ...base, id: "d", origin: "evaluation", userMessageId: "u8" },
    { ...base, id: "e", userMessageId: null, assistantMessageId: null, summary: { ...base.summary, branch: "replay" } },
    { ...base, id: "f", userMessageId: null, preview: "Kept words" },
    { ...base, id: "g", origin: "unknown", userMessageId: "u7", capture: { ...base.capture, source: "message-projection" }, state: "recorded-only" },
  ];
  const tree = runtime.render(BrainTurnList, { rows, running: [], selectedId: null, compareId: null, state: "ready", error: null, next: null, windowCut: null, loadingMore: false,
    onSelect() {}, onCompare() {}, onMore() {}, onRetry() {} });
  const words = (id) => one(one(tree, (n) => n.props["data-brain-row"] === id, `row ${id}`), (n) => n.props["data-brain-row-words"] !== undefined, `row ${id} words`);
  assert.equal(words("a").props["data-brain-row-words"], "Words not shown in the list", "a turn with an artist message is never said to have none");
  /* No hover-only text (2026-11-30): why the words are not here is said on the row itself. */
  assert.match(text(one(tree, (n) => n.props["data-brain-row"] === "a", "row a")), /does not carry the words for this turn/, "and says why the words are not here");
  assert.equal(words("b").props["data-brain-row-words"], "No artist words");
  assert.equal(words("c").props["data-brain-row-words"], "No artist words", "a header-chat turn that recorded no message");
  assert.equal(words("d").props["data-brain-row-words"], "Words not shown", "an evaluation turn's words are withheld, not absent");
  const replay = one(tree, (n) => n.props["data-brain-row"] === "e", "replay row");
  assert.match(text(replay), /Replay/);
  assert.match(words("e").props["data-brain-row-words"], /^Replayed request/);
  assert.doesNotMatch(text(replay), /No artist words/);
  assert.equal(words("f").props["data-brain-row-words"], "shown");
  assert.equal(words("g").props["data-brain-row-words"], "Words not shown", "a turn of unrecorded origin is withheld, not assumed to be the artist's");
  assert.match(text(one(tree, (n) => n.props["data-brain-row"] === "g", "row g")), /Origin not recorded/);
});

test("a deep link to an evaluation turn lists its own origin, and an empty production list says what other turns exist", async (t) => {
  listRows = [rowOf(EVAL, null)];
  t.after(() => { listRows = null; });
  const linked = await mount(t, { initialProject: "p1", initialTurn: EVAL_ID });
  const originSet = (tree) => one(tree, (n) => n.props.role === "radiogroup" && n.props["aria-label"] === "Origin", "origin filter");
  const checked = (tree) => renderedNodes(originSet(tree), (n) => n.props.role === "radio" && n.props["aria-checked"] === true).map((n) => text(n).trim());
  assert.deepEqual(checked(linked.draw()), ["Evaluation"], "the filter follows the linked turn's origin");
  assert.ok(linked.calls.some(({ url }) => url.startsWith("/api/director/turns?") && url.includes("origin=evaluation")));
  assert.equal(one(linked.draw(), (n) => n.props["data-brain-row"] === EVAL_ID, "the linked turn's row").props["data-brain-row"], EVAL_ID);
});

test("an empty production list is not called an empty scope when evaluation turns exist", async (t) => {
  listRows = [rowOf(EVAL, null)];
  t.after(() => { listRows = null; });
  const page = await mount(t, { initialProject: "p1" });
  const empty = one(page.draw(), (n) => n.props["data-brain-empty"] !== undefined, "empty state");
  assert.equal(empty.props["data-brain-empty"], "other-origins");
  assert.match(text(empty), /No artist turns captured here; 1 turn of other or unrecorded origin\./);
  assert.equal(page.calls.filter(({ url }) => url.includes("origin=any") && url.includes("limit=100")).length, 1, "one read says so");
  await clickRendered(one(empty, (n) => n.type === "button" && text(n).trim() === "Show them", "Show them"));
  await page.settle();
  assert.equal(one(page.draw(), (n) => n.props["data-brain-row"] === EVAL_ID, "the evaluation row").props["data-brain-row"], EVAL_ID);
});

test("a 4xx turn's error is the owner's refusal, and a route only evaluated is said as evaluated and not taken", async (t) => {
  const refused = { ...LIVE, state: "complete", summary: { ...SUMMARY, branch: "refused", routeDecision: null, routeAnswer: null, httpStatus: 409, error: "Your words name story draft 1 (earlier)." },
    events: [event(0, "route", "route.evaluated", "ok", "observed", 3, { data: { decision: "route", answer: "current", labels: ["story"] } })] };
  assert.equal(brainErrorKind(refused), "refusal");
  assert.equal(brainErrorKind({ ...refused, summary: { ...refused.summary, httpStatus: 500 } }), "error");
  assert.equal(brainErrorKind({ ...refused, state: "failed" }), "error");
  assert.equal(brainRouteWords(refused), "evaluated: route → current (not taken: the owner's refusal answered)");
  assert.equal(brainRouteWords({ ...refused, summary: { ...refused.summary, branch: "command:edit", httpStatus: 200 } }), "evaluated: route → current (not taken: a typed command answered)");
  assert.equal(brainRouteWords(LIVE), "model → model");
  const runtime = await componentRuntime({ clientModules: CLIENT });
  t.after(() => runtime.dispose());
  const { BrainInspector } = await runtime.load("@/components/director-brain/brain-inspector");
  const tree = runtime.render(BrainInspector, { trace: refused, detail: null, findings: [], states: directorTraceNodeStates(refused, Infinity), selectedSeq: null, selectedNode: null, untilSeq: null,
    tab: "inspect", onTab() {}, onSelectEvent() {}, current: null, currentState: "idle", onCheckCurrent() {} });
  assert.equal(one(tree, (n) => n.props["data-brain-error"] !== undefined, "error line").props["data-brain-error"], "refusal");
  assert.match(text(tree), /Refusal Your words name story draft 1/);
  assert.doesNotMatch(text(tree), /Route not recorded/);
});

test("r8: a rejected claim shows the rule, the standing asserted, the record it resolved to and the evidence that record holds, in Checks and in the inspector", async (t) => {
  const page = await mount(t, { initialProject: "p1", initialTurn: VERDICT_ID });
  await clickRendered(tabButton(page.draw(), "Checks"));
  let tree = page.draw();
  const block = one(tree, (n) => n.props["data-brain-verdict"] === "unsupported", "the verdict under its check");
  const words = text(block);
  for (const part of ["record-state/attributive", "not-held", "decided, version 2", "planning:film-notes", "accepted v1; drafts v2", "removed"]) assert.ok(words.includes(part), `the verdict says ${part}: ${words}`);
  await clickRendered(one(tree, (n) => n.type === "button" && n.props["data-brain-check"] === "claims.verdict", "the verdict's check"));
  tree = page.draw();
  const inspector = one(tree, (n) => n.props["data-brain-inspect"] === "event", "event view");
  assert.match(text(inspector), /The checker's verdict/);
  assert.match(text(inspector), /key\s*1a2b3c4d\s*,\s*92 characters/, "the sentence is a key and a length, never its words");
});

test("r9: a verdict shows every subject it compared with the owner read and how it was had, a step verdict its step, an unresolved verdict as unresolved, and a capped check says it is capped", async (t) => {
  const page = await mount(t, { initialProject: "p1", initialTurn: EVIDENCE_ID });
  await clickRendered(tabButton(page.draw(), "Checks"));
  const tree = page.draw();
  const count = one(tree, (n) => n.props["data-brain-verdict-count"] !== undefined, "the check's verdict count");
  assert.equal(count.props["data-brain-verdict-count"], "12/15");
  assert.match(text(count), /12 of 15 verdicts detailed below; 3 not detailed \(the trace's limit\), so this list is not every verdict/);
  const several = one(tree, (n) => n.props["data-brain-verdict-evidence"] === 5, "the five-subject verdict's evidence");
  const words = text(several);
  for (const part of ["planning:film-notes", "claim ledger: planning step", "story", "adopted v2; drafts v1", "pitch", "missing", "cut", "unread", "1 more subject compared, not detailed"]) assert.ok(words.includes(part), `says ${part}: ${words}`);
  const step = one(tree, (n) => n.props["data-brain-verdict"] === "supported", "the step verdict");
  assert.match(text(step), /film-step.*Film step card.*step 1 of 7: Story \/ Film notes \(the words: position \(notes\)\)/s);
  const unresolved = one(tree, (n) => n.props["data-brain-verdict"] === "unresolved", "the unresolved verdict");
  assert.match(text(unresolved), /unresolved: an interpretation the records cannot settle/);
  assert.doesNotMatch(text(unresolved), /\bsupported\b/);
});

/* ── the Director view (2026-12-01): the ring, the story, the regions ─────────────────────────────────────────────── */

const mountDirector = (t, props) => mount(t, { initialView: "director", ...props });

test("at rest the Director is its eight regions round the request, explained, with nothing invented", async (t) => {
  listRows = [];
  t.after(() => { listRows = null; });
  const page = await mountDirector(t, { initialProject: "p1" });
  const tree = page.draw();
  assert.equal(renderedNodes(tree, (n) => n.props["data-brain-ring-sector"] !== undefined).length, 8, "eight regions");
  assert.equal(renderedNodes(tree, (n) => n.props["data-brain-ring-node"] !== undefined).length, 34, "every part a point, the request at the core");
  assert.equal(renderedNodes(tree, (n) => n.props["data-brain-ring-transition"] !== undefined).length, 0, "no path without a turn");
  assert.equal(renderedNodes(tree, (n) => n.props["data-brain-ring-link"] !== undefined).length, 0, "no connection until something is selected");
  assert.match(text(one(tree, (n) => n.props["data-brain-rest-guide"] !== undefined, "rest guide")), /Nothing has been asked yet/);
  assert.match(text(one(tree, (n) => n.props["data-brain-core"] !== undefined, "core")), /Waiting for the first conversation in this project/);
  assert.match(text(tree), /evolving AI system/, "the concise maturity statement");
  assert.doesNotMatch(text(tree), /12,3\d\d|deploy 23\d|Completion Matrix|ZB_DIRECTOR/, "no engineering record on the Director view");
  await clickRendered(one(tree, (n) => n.type === "button" && n.props["data-brain-guide-region"] === "authority", "authority in the guide"));
  const selected = page.draw();
  assert.ok(renderedNodes(selected, (n) => n.props["data-brain-ring-link"] !== undefined).length > 0, "a selected region draws its own connections");
  assert.ok(renderedNodes(selected, (n) => n.props["data-brain-ring-link"] !== undefined).every((n) => n.props["data-brain-ring-link"].split(">").includes("authority")), "and only its own");
  assert.equal(renderedNodes(selected, (n) => n.props["data-brain-part"] !== undefined).length, 4, "its four parts are listed");
  assert.ok(page.calls.every(({ init }) => !init?.method), "every request is a read");
});

test("a turn is drawn as its recorded path and told as what happened and why, each line by who wrote it", async (t) => {
  const page = await mountDirector(t, { initialProject: "p1", initialTurn: LIVE_ID });
  let tree = page.draw();
  assert.equal(one(tree, (n) => n.props["data-brain-ring"] !== undefined, "ring").props["data-brain-ring-steps"], 6, "the whole turn's six steps");
  assert.deepEqual(renderedNodes(tree, (n) => n.props["data-brain-ring-transition"] !== undefined).map((n) => n.props["data-brain-ring-order"]), ["observed", "observed", "observed", "observed", "stored"], "observed live, then the stored order");
  const chapters = renderedNodes(tree, (n) => n.props["data-brain-story-chapter"] !== undefined).map((n) => n.props["data-brain-story-chapter"]);
  assert.deepEqual(chapters, ["asked", "understood", "read", "chose", "models", "why", "proposed", "executed", "reached"]);
  const chapter = (id) => one(tree, (n) => n.props["data-brain-story-chapter"] === id, `${id} chapter`);
  assert.match(text(chapter("asked")), /Make the bridge longer\./);
  assert.match(text(chapter("why")), /a creative question goes to the model/, "the recorded rule, in the server's words");
  assert.match(text(chapter("proposed")), /Nothing was proposed/);
  assert.equal(one(chapter("reached"), (n) => n.props["data-brain-story-voice"] === "mixed", "the reply").props["data-brain-story-voice"], "mixed", "a reply the record names as model text plus a server statement is given to neither");
  await clickRendered(one(chapter("why"), (n) => n.type === "button" && n.props["data-brain-story-jump"] === 2, "the rule's moment"));
  tree = page.draw();
  assert.equal(one(tree, (n) => n.props["data-brain-ring"] !== undefined, "ring").props["data-brain-ring-steps"], 3, "the ring shows the turn up to that moment");
  assert.equal(one(tree, (n) => n.props["data-brain-ring-node"] === "question-route", "route").props["data-brain-ring-node-state"], "current");
});

test("a turn whose origin was never recorded keeps its words withheld in the story and the core", async (t) => {
  const page = await mountDirector(t, { initialProject: "p1", initialTurn: RECORDED.id });
  const tree = page.draw();
  assert.doesNotMatch(text(tree), /Make the bridge longer|Here is a longer bridge/);
  assert.equal(one(tree, (n) => n.props["data-brain-story-chapter"] === "asked", "asked").props["data-brain-story-state"], "withheld");
  assert.equal(one(tree, (n) => n.props["data-brain-story-chapter"] === "understood", "understood").props["data-brain-story-state"], "not-captured", "how it was read was only visible to a live capture");
  assert.match(text(one(tree, (n) => n.props["data-brain-core"] !== undefined, "core")), /who made this turn was never recorded/);
});
