import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const ZERO = "2026-10-13T22:00:00.000Z";
const MODEL = "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf";
const clientModules = ["@/components/director/director-live-panel", "@/components/director/use-planning-execution"];
const job = (patch = {}) => ({ id: "job-one", projectId: "project-one", stage: "film-look", key: "", status: "running",
  inputsSha: "frozen-inputs", passVersion: "film-look@3", runnerId: "existing-runner", heartbeatAt: ZERO,
  attempts: 9, artifactId: null, error: null, createdAt: ZERO, updatedAt: ZERO, linkedExisting: false, ...patch });
const receipt = (patch = {}, meta = {}) => ({ id: "trace-one", ts: "2026-10-13T22:00:10.000Z", source: "planning", kind: "planning.execution",
  projectId: "project-one", jobId: "job-one", message: "Existing planner observation", meta: {
    version: 1, stage: "film-look", key: "", roomPassId: "room-one", jobAttempt: 9, page: 0, pageCount: 3, attempt: 2,
    callIndex: 1, calls: 2, retakes: 1, repair: false, phase: "writing", answerPieces: 8, thinkingPieces: 17,
    answerChars: 612, answerPreview: '{"pitches": [{"title": "Provisional proposal"}]}', answerPreviewTruncated: false,
    model: MODEL, updatedAt: "2026-10-13T22:00:10.000Z", provisional: true, ...meta }, ...patch });
const stages = (entry, acceptedId = null) => [{ stage: entry.stage, kind: "film.look", keys: [{ key: entry.key,
  status: entry.status === "queued" || entry.status === "running" ? entry.status : acceptedId ? "accepted" : entry.status === "done" ? "draft" : entry.status === "failed" ? "failed" : "ready",
  jobs: [entry], acceptedId }] }];
const text = view => renderedText(view.render()).replace(/\s+/g, " ");
const button = (view, label) => renderedButton(view.render(), label);

function browser(context, available = true) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  const streams = [];
  class Events {
    constructor(url) { this.url = url; this.closed = false; streams.push(this); }
    close() { this.closed = true; }
    send(receipts) { this.onmessage?.({ data: JSON.stringify({ receipts }) }); }
    open() { this.onopen?.({}); }
    drop() { this.onerror?.({}); }
  }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: available ? Events : undefined });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  const timers = new Map(); let next = 0;
  context.mock.method(globalThis, "setInterval", (run, ms) => { const id = ++next; timers.set(id, { run, ms }); return id; });
  context.mock.method(globalThis, "clearInterval", id => { timers.delete(id); });
  context.mock.method(Date, "now", () => Date.parse("2026-10-13T22:00:30.000Z"));
  return { streams, timers, tick(ms) { for (const timer of [...timers.values()]) if (timer.ms === ms) timer.run(); } };
}

async function panel(context, { currentJob = job(), additionalJobs = [], history = [receipt()], available = true, traceRead, stop, artifact, room = [], details = true, variant } = {}) {
  const environment = browser(context, available);
  const state = { currentJob, additionalJobs, history, requests: [], traceError: false, refreshes: 0, acceptedId: null, navigated: [] };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const target = new URL(String(url), "http://sandbox");
    const request = { path: target.pathname, query: target.searchParams, method: options.method ?? "GET", body: options.body ? JSON.parse(options.body) : null };
    state.requests.push(request);
    if (target.pathname === "/api/trace") {
      assert.equal(request.method, "GET");
      if (traceRead) return traceRead(request, state);
      if (state.traceError) throw new TypeError("Connection lost");
      return Response.json({ receipts: state.history });
    }
    if (target.pathname === "/api/queue") {
      assert.equal(request.method, "POST");
      return stop ? stop(request, state) : assert.fail("Only an explicit Stop may write");
    }
    if (target.pathname.endsWith("/planning/film-look")) return Response.json({ versions: artifact ? [artifact] : [], jobs: [state.currentJob] });
    if (target.pathname.endsWith("/room-passes")) return Response.json({ passes: typeof room === "function" ? room(request, state) : room });
    assert.fail(`Unexpected endpoint: ${request.method} ${target.pathname}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules });
  const { DirectorLivePanel } = await runtime.load("@/components/director/director-live-panel");
  const reading = { current: true, stages: null, error: null, build: null, async refresh() { state.refreshes++; } };
  const view = { ...environment, state, runtime, render() {
    reading.stages = stages(state.currentJob, state.acceptedId);
    reading.stages[0].keys[0].jobs.push(...state.additionalJobs);
    return runtime.render(DirectorLivePanel, { project: { id: state.currentJob.projectId, kind: "visual", song: null, shots: [] }, planningTable: reading,
      onNavigate(stage) { state.navigated.push(stage); }, ...(variant ? { variant } : {}) });
  }, async mount() { this.render(); await runtime.flushEffects(); this.render(); await runtime.flushEffects(); } };
  context.after(() => runtime.dispose());
  await view.mount();
  if (details && button(view, "Details")) await clickRendered(button(view, "Details"));
  return view;
}

test("compact Planner status keeps Stop immediate and opens detailed evidence only on request", async context => {
  const view = await panel(context, { details: false });
  assert.match(text(view), /Writing a draft/);
  assert.ok(button(view, "Stop pass"), "stopping does not require opening a technical record");
  const open = button(view, "Details");
  assert.ok(open, "the existing evidence is reachable from the compact strip");
  assert.equal(open.props["aria-expanded"], false);
  /* Owner, 2026-12-06 ("so the user can see the matrix and glass box"): while it runs, the model and the answer as it
     forms are shown without a press, in the live block; the technical record stays behind Details. */
  assert.doesNotMatch(text(view), /Thinking updates|Job ID/);
  const block = renderedNodes(view.render(), node => node.props?.["data-director-at-work"] !== undefined)[0];
  assert.match(renderedText(block).replace(/\s+/g, " "), /Qwen3\.6-35B-A3B-UD-Q4_K_M.*612 written.*unvalidated and unapproved.*Provisional proposal/);
  await clickRendered(open);
  assert.match(text(view), /Qwen3\.6.*Thinking updates 17.*Job ID · job-one/);
  assert.ok(button(view, "Stop pass"), "the open evidence retains the same Stop action");
  await clickRendered(button(view, "Close planner details"));
  assert.doesNotMatch(text(view), /Thinking updates|Job ID/);
  assert.ok(button(view, "Stop pass"));
  assert.ok(view.state.requests.every(request => request.method === "GET"));
});

test("reload reads the actual job's saved progress without another planner admission, and no reasoning outside the live thought window", async context => {
  const view = await panel(context, { history: [receipt({}, { reasoning: "PRIVATE REASONING MUST STAY HIDDEN" })] });
  assert.match(text(view), /Three Film pitches/);
  assert.match(text(view), /Writing a draft/);
  assert.match(text(view), /Planner · Qwen3\.6-35B/);
  assert.match(text(view), /Page 1 of 3.*Attempt 2.*2 calls · 1 retry/);
  assert.doesNotMatch(text(view), /Attempt 9|PRIVATE REASONING/);
  assert.match(text(view), /Thinking updates 17 · answer updates 8 · 612 answer characters/);
  assert.match(text(view), /Provisional answer · unvalidated and unapproved/);
  assert.match(text(view), /Provisional proposal/);
  assert.match(text(view), /Elapsed 0:30.*Job heartbeat 0:30 ago/);
  assert.ok(view.state.requests.every(request => request.method === "GET" && request.path === "/api/trace"));
  assert.equal(view.state.requests[0].query.get("projectId"), "project-one");
  assert.equal(view.state.requests[0].query.get("jobId"), "job-one");
  assert.equal(new URL(view.streams[0].url, "http://sandbox").pathname, "/api/trace/events");
  assert.equal(view.streams.length, 1);
});

test("the live Planner opens its existing Room Pass record with exact job and project scope", async context => {
  const recorded = (passId, prompt, answer) => ({ passId, ts: ZERO, status: "ok", ms: 42, model: MODEL, role: "planner",
    messages: [{ role: "system", content: prompt }, { role: "user", content: "The artist's exact direction." }],
    answer, error: null, summary: null, result: null, dropped: [], reasoning: "PRIVATE RECORD REASONING" });
  const first = recorded("room-one", "Exact first Planner prompt.", "Exact first recorded answer.");
  const second = recorded("room-two", "Exact second Planner prompt.", "Exact second recorded answer.");
  const view = await panel(context, { room(request) {
    assert.equal(request.method, "GET");
    if (request.path === "/api/projects/project-one/room-passes") {
      assert.equal(request.query.get("passId"), "room-one"); return [first];
    }
    assert.equal(request.path, "/api/projects/project-two/room-passes");
    assert.equal(request.query.get("passId"), "room-two"); return [second];
  } });
  assert.match(text(view), /Job ID · job-one.*Room Pass ID · room-one/);
  assert.equal(view.state.requests.filter(request => request.path.endsWith("/room-passes")).length, 0, "the record opens on the artist's request");
  await clickRendered(button(view, "Planner execution record"));
  const disclosure = () => renderedNodes(view.render(), node => node.props["aria-label"] === "Planner execution record")[0];
  assert.ok(disclosure(), "the reused Room Pass reader opens inside Planner activity");
  assert.match(renderedText(disclosure()).replace(/\s+/g, " "), /Model · Qwen3\.6-35B/);
  const contents = renderedNodes(disclosure(), node => node.type === "pre").map(renderedText);
  assert.ok(contents.includes(first.messages[0].content), "the exact bound prompt remains inspectable");
  assert.ok(contents.includes(first.answer), "the recorded answer remains inspectable");
  assert.doesNotMatch(text(view), /PRIVATE RECORD REASONING/);
  await clickRendered(button(view, "Planner execution record"));
  await clickRendered(button(view, "Planner execution record"));
  assert.equal(view.state.requests.filter(request => request.path.endsWith("/room-passes")).length, 1, "the existing disclosure owns its read-once cache");
  view.state.currentJob = job({ id: "job-two", projectId: "project-two" });
  view.state.history = [receipt({ projectId: "project-two", jobId: "job-two" }, { roomPassId: "room-two" })];
  assert.doesNotMatch(text(view), /Exact first Planner prompt|Exact first recorded answer|Room Pass ID · room-one/);
  await view.runtime.flushEffects(); view.render(); await view.runtime.flushEffects();
  await clickRendered(button(view, "Details"));
  assert.match(text(view), /Job ID · job-two/);
  await clickRendered(button(view, "Planner execution record"));
  assert.ok(renderedNodes(disclosure(), node => node.type === "pre").map(renderedText).includes(second.answer));
  assert.doesNotMatch(text(view), /Exact first Planner prompt|Exact first recorded answer/);
  assert.ok(view.state.requests.every(request => request.method === "GET"), "record access cannot admit, stop or accept a pass");
});

test("late reads, old stream snapshots and foreign project events cannot rewind or cross a navigation boundary", async context => {
  let resolveRead;
  const pending = new Promise(resolve => { resolveRead = resolve; });
  const view = await panel(context, { traceRead: request => request.query.get("jobId") === "job-one" ? pending : Response.json({ receipts: [receipt({ projectId: "project-two", jobId: "job-two" }, { answerChars: 900 })] }) });
  context.after(() => { view.runtime.dispose(); resolveRead(Response.json({ receipts: [] })); });
  const firstStream = view.streams[0];
  firstStream.send([receipt({}, { answerChars: 800 })]);
  assert.match(text(view), /800 answer characters/);
  resolveRead(Response.json({ receipts: [receipt({ ts: ZERO }, { answerChars: 1 })] }));
  await view.runtime.flushEffects();
  firstStream.send([receipt({ ts: ZERO }, { answerChars: 2 })]);
  assert.match(text(view), /800 answer characters/);
  firstStream.send([receipt({ projectId: "foreign", jobId: "foreign" }, { model: "Foreign model", answerChars: 999 })]);
  assert.doesNotMatch(text(view), /Foreign model|999 answer characters/);
  view.state.currentJob = job({ id: "job-two", projectId: "project-two" });
  assert.doesNotMatch(text(view), /800 answer characters|Provisional proposal/, "old scope must disappear before effects run");
  await view.runtime.flushEffects();
  view.render(); await view.runtime.flushEffects();
  assert.equal(firstStream.closed, true);
  await clickRendered(button(view, "Details"));
  assert.match(text(view), /900 answer characters/);
  firstStream.send([receipt({}, { answerChars: 1_111 })]);
  assert.doesNotMatch(text(view), /1111 answer characters|1,111 answer characters/);
  view.runtime.dispose();
  assert.ok(view.streams.every(stream => stream.closed));
  assert.equal(view.timers.size, 0);
  assert.ok(view.state.requests.every(request => request.method === "GET"));
});

test("without EventSource, saved trace reads recover after a dropped connection and clean up on unmount", async context => {
  const view = await panel(context, { available: false });
  assert.match(text(view), /612 answer characters/);
  assert.match(text(view), /Stream reconnecting/);
  view.state.traceError = true; view.tick(5_000); await view.runtime.flushEffects();
  assert.match(text(view), /Connection lost/);
  assert.match(text(view), /612 answer characters/);
  view.state.traceError = false;
  view.state.history = [receipt({ ts: "2026-10-13T22:00:20.000Z" }, { answerChars: 1_234, phase: "validating", findings: { block: 0, gate: 3, report: 4 } })];
  view.tick(5_000); await view.runtime.flushEffects();
  assert.match(text(view), /Checking the draft/);
  assert.match(text(view), /1,234 answer characters/);
  assert.match(text(view), /0 blocking · 3 review gates · 4 notes/);
  assert.doesNotMatch(text(view), /Connection lost/);
  view.runtime.dispose();
  assert.equal(view.timers.size, 0);
  assert.ok(view.state.requests.every(request => request.method === "GET"));
});

test("Stop uses only the existing queue owner and waits for durable cancellation before claiming Stopped", async context => {
  let resolveStop;
  const stopped = new Promise(resolve => { resolveStop = resolve; });
  const view = await panel(context, { stop: request => { assert.deepEqual(request.body, { action: "kill", jobId: "job-one" }); return stopped; } });
  context.after(() => { view.runtime.dispose(); resolveStop(Response.json({ killed: false })); });
  const oldButton = button(view, "Stop pass");
  await clickRendered(oldButton); await clickRendered(oldButton);
  assert.equal(view.state.requests.filter(request => request.method === "POST").length, 1);
  assert.match(text(view), /Requesting stop/);
  assert.match(text(view), /Writing a draft/);
  resolveStop(Response.json({ killed: true })); await view.runtime.flushEffects();
  assert.match(text(view), /Stop requested/);
  assert.doesNotMatch(text(view), /Stopped\./);
  assert.equal(view.state.refreshes, 1);
  view.state.currentJob = job({ status: "cancelled", error: "Cancelled by the artist.", updatedAt: "2026-10-13T22:00:40.000Z" });
  assert.match(text(view), /Stopped\. Any partial answer above remains unapproved/);
  await view.runtime.flushEffects();
  assert.equal(view.streams[0].closed, true);
  assert.equal(renderedNodes(view.render(), node => node.type === "button" && renderedText(node).includes("Stop pass")).length, 0);
  assert.ok(view.state.requests.filter(request => request.method === "POST").every(request => request.path === "/api/queue"));
});

test("failed Stop stays retryable while obsolete callbacks cannot cancel another project", async context => {
  let writes = 0;
  const view = await panel(context, { stop: () => { writes++; throw new TypeError("Stop connection lost"); } });
  await clickRendered(button(view, "Stop pass")); await view.runtime.flushEffects();
  assert.match(text(view), /Stop connection lost/);
  assert.ok(button(view, "Stop pass"));
  const obsolete = button(view, "Stop pass");
  view.state.currentJob = job({ id: "job-two", projectId: "project-two" });
  view.render();
  await clickRendered(obsolete);
  assert.equal(writes, 1);
  assert.doesNotMatch(text(view), /Stop connection lost/);
});

test("finished legacy jobs recover final model and call evidence without turning completion into artist approval", async context => {
  const artifact = { id: "artifact-one", roomPassId: "room-one", model: MODEL, status: "draft", metrics: { calls: 3, retakes: 2 } };
  const view = await panel(context, { currentJob: job({ status: "done", artifactId: artifact.id, updatedAt: "2026-10-13T22:17:15.000Z" }), history: [], artifact,
    room: [{ passId: "room-one", ts: ZERO, status: "ok", model: MODEL, role: "planner", callIndex: 0,
      reasoning: "HIDDEN FINAL REASONING", messages: [{ role: "user", content: "Recorded final input." }],
      answer: "Final proposal", ms: 1, error: null, result: null, dropped: [] }] });
  assert.match(text(view), /Draft ready.*Planner · Qwen3\.6-35B/);
  assert.match(text(view), /Elapsed 17:15.*3 calls · 2 retries/);
  assert.match(text(view), /artist review and approval are still required/);
  assert.doesNotMatch(text(view), /HIDDEN FINAL REASONING|Final proposal/);
  assert.equal(view.streams.length, 0);
  await clickRendered(button(view, "Review draft"));
  assert.deepEqual(view.state.navigated, ["look"]);
  assert.ok(view.state.requests.every(request => request.method === "GET"));
  view.state.acceptedId = artifact.id;
  await clickRendered(button(view, "Details"));
  assert.match(text(view), /Accepted proposal.*Artist acceptance is recorded/);
  assert.doesNotMatch(text(view), /approval are still required/);
  await clickRendered(button(view, "Planner execution record"));
  assert.match(text(view), /Recorded final input.*Answer.*Final proposal/);
  assert.doesNotMatch(text(view), /HIDDEN FINAL REASONING/);
  assert.ok(view.state.requests.filter(request => request.path.endsWith("/room-passes")).every(request =>
    request.path === "/api/projects/project-one/room-passes" && request.query.get("passId") === "room-one"));
});

test("malformed activity is ignored and terminal trace observations cannot overrule a running durable job", async context => {
  const view = await panel(context, { currentJob: job({ attempts: 1 }), history: [receipt({}, { provisional: false, model: "Wrong model" })] });
  assert.match(text(view), /Planner is running/);
  assert.doesNotMatch(text(view), /Wrong model|612 answer characters/);
  view.streams[0].send([receipt({}, { phase: "complete", jobAttempt: 1 })]);
  assert.match(text(view), /Updating job status/);
  assert.doesNotMatch(text(view), /Finished proposal/);
  assert.ok(button(view, "Stop pass"));
});

test("the same planning-table owner discovers external jobs while idle and switches to its active cadence", async context => {
  const environment = browser(context);
  let rows = []; const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push({ url, method: options.method ?? "GET" });
    assert.equal(url, "/api/projects/project-one/planning");
    return Response.json({ stages: rows });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true });
  context.after(() => runtime.dispose());
  const { usePlanningTable, PLANNING_POLL_MS } = await runtime.load("@/components/director/use-planning-table");
  let current;
  function Probe({ enabled }) { current = usePlanningTable("project-one", enabled, "unchanged-project-source"); return null; }
  runtime.render(Probe, { enabled: true }); await runtime.flushEffects(); runtime.render(Probe, { enabled: true }); await runtime.flushEffects();
  assert.equal(environment.timers.size, 1);
  assert.equal([...environment.timers.values()][0].ms, 5_000);
  rows = stages(job({ status: "queued" }));
  environment.tick(5_000); await runtime.flushEffects(); runtime.render(Probe, { enabled: true }); await runtime.flushEffects();
  assert.equal(current.stages[0].keys[0].jobs[0].id, "job-one");
  assert.equal(environment.timers.size, 1, "one table owner, not a second discovery loop");
  assert.equal([...environment.timers.values()][0].ms, PLANNING_POLL_MS, "its active cadence");
  assert.ok(PLANNING_POLL_MS < 5_000, "faster than the idle discovery it switched from");
  runtime.render(Probe, { enabled: false }); await runtime.flushEffects();
  assert.equal(environment.timers.size, 0);
  assert.ok(requests.every(request => request.method === "GET"));
});

test("slow planning-table reads settle the current heartbeat and completion instead of being superseded by polling", async context => {
  const environment = browser(context);
  const requests = [], pending = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push({ url, method: options.method ?? "GET" });
    assert.equal(url, "/api/projects/project-one/planning");
    if (requests.length === 1) return Response.json({ stages: stages(job()) });
    return new Promise(resolve => pending.push(resolve));
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true });
  context.after(async () => {
    runtime.dispose();
    pending.forEach(resolve => resolve(Response.json({ stages: [] })));
    await runtime.flushEffects();
  });
  const { usePlanningTable, PLANNING_POLL_MS } = await runtime.load("@/components/director/use-planning-table");
  let reading;
  function Probe() { reading = usePlanningTable("project-one", true, "same-source"); return null; }
  const draw = () => runtime.render(Probe, {});
  draw(); await runtime.flushEffects(); draw(); await runtime.flushEffects();
  assert.equal(reading.current, true);
  environment.tick(PLANNING_POLL_MS); await runtime.flushEffects();
  let refreshed = false;
  void reading.refresh().then(() => { refreshed = true; });
  for (let tick = 0; tick < 4; tick++) environment.tick(PLANNING_POLL_MS);
  await runtime.flushEffects();
  assert.equal(refreshed, false, "awaiting refresh must wait for the shared read");
  const requestsBeforeSettlement = requests.length;
  const heartbeatAt = "2026-10-13T22:00:25.000Z";
  pending[0](Response.json({ stages: stages(job({ status: "done", heartbeatAt, artifactId: "draft-one" })) }));
  await runtime.flushEffects(); draw(); await runtime.flushEffects();
  assert.deepEqual({ requests: requestsBeforeSettlement, refreshed, current: reading.current,
    heartbeatAt: reading.stages[0].keys[0].jobs[0].heartbeatAt, status: reading.stages[0].keys[0].jobs[0].status },
  { requests: 2, refreshed: true, current: true, heartbeatAt, status: "done" });
  assert.equal(environment.timers.size, 1);
  assert.equal([...environment.timers.values()][0].ms, 5_000, "the completed job returns to the idle discovery cadence");
  assert.ok(requests.every(request => request.method === "GET"));
});

test("planning-table flights retain lifecycle generations across disable, scope changes and unmount", async context => {
  const environment = browser(context);
  const requests = [], pending = [];
  context.mock.method(globalThis, "fetch", (url, options = {}) => {
    requests.push({ url, method: options.method ?? "GET" });
    return new Promise(resolve => pending.push(resolve));
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true });
  context.after(async () => {
    runtime.dispose();
    pending.forEach(resolve => resolve(Response.json({ stages: [] })));
    await runtime.flushEffects();
  });
  const { usePlanningTable, PLANNING_POLL_MS } = await runtime.load("@/components/director/use-planning-table");
  let reading;
  function Probe({ projectId, enabled }) { reading = usePlanningTable(projectId, enabled, "same-source"); return null; }
  const draw = (projectId = "project-one", enabled = true) => runtime.render(Probe, { projectId, enabled });
  draw(); await runtime.flushEffects();
  draw("project-one", false); await runtime.flushEffects();
  assert.equal(environment.timers.size, 0);
  draw(); await runtime.flushEffects();
  assert.equal(requests.length, 2, "re-enabling the same textual scope needs a fresh generation");
  pending[0](Response.json({ stages: stages(job({ id: "obsolete-disabled-job" })) }));
  await runtime.flushEffects(); draw();
  assert.equal(reading.current, false);
  assert.equal(reading.stages, null);
  let resumed = false;
  void reading.refresh().then(() => { resumed = true; });
  await runtime.flushEffects();
  assert.equal(requests.length, 2, "an obsolete flight's cleanup cannot clear the resumed flight");
  pending[1](Response.json({ stages: stages(job({ id: "resumed-job" })) }));
  await runtime.flushEffects(); draw(); await runtime.flushEffects();
  assert.equal(resumed, true);
  assert.equal(reading.stages[0].keys[0].jobs[0].id, "resumed-job");

  void reading.refresh(); await runtime.flushEffects();
  draw("project-two"); await runtime.flushEffects();
  assert.equal(requests.length, 4, "a new project cannot wait behind another project's flight");
  assert.equal(requests[3].url, "/api/projects/project-two/planning");
  pending[2](Response.json({ stages: stages(job({ id: "obsolete-project-job" })) }));
  await runtime.flushEffects(); draw("project-two");
  assert.equal(reading.stages, null);
  void reading.refresh(); await runtime.flushEffects();
  assert.equal(requests.length, 4);
  pending[3](Response.json({ stages: stages(job({ id: "project-two-job", projectId: "project-two" })) }));
  await runtime.flushEffects(); draw("project-two"); await runtime.flushEffects();
  assert.equal(reading.current, true);
  assert.equal(reading.stages[0].keys[0].jobs[0].id, "project-two-job");

  void reading.refresh(); await runtime.flushEffects();
  runtime.render(() => null, {}); await runtime.flushEffects();
  assert.equal(environment.timers.size, 0, "unmount ends the subscription");
  draw("project-two"); await runtime.flushEffects();
  assert.equal(requests.length, 6);
  pending[4](Response.json({ stages: stages(job({ id: "obsolete-unmounted-job", projectId: "project-two" })) }));
  await runtime.flushEffects(); draw("project-two");
  assert.equal(reading.current, false);
  assert.equal(reading.stages, null);
  pending[5](Response.json({ stages: stages(job({ id: "remounted-job", projectId: "project-two" })) }));
  await runtime.flushEffects(); draw("project-two");
  assert.equal(reading.current, true);
  assert.equal(reading.stages[0].keys[0].jobs[0].id, "remounted-job");
  assert.ok(requests.every(request => request.method === "GET"));
});

test("a resumed worker labels prior progress as saved until the current durable attempt reports", async context => {
  const view = await panel(context);
  assert.match(text(view), /Attempt 2/);
  view.state.currentJob = job({ attempts: 10 });
  assert.match(text(view), /Recovering planner activity/);
  assert.match(text(view), /Saved provisional answer · earlier execution · unapproved/);
  assert.doesNotMatch(text(view), /Attempt 2|612 answer characters/);
  view.streams[0].send([receipt({ id: "trace-current", ts: "2026-10-13T22:00:25.000Z" }, {
    jobAttempt: 10, phase: "preparing", attempt: null, page: null, pageCount: null, callIndex: null,
    calls: 0, retakes: 0, answerPieces: 0, thinkingPieces: 0, answerChars: 0, answerPreview: "", model: null,
  })]);
  assert.match(text(view), /Preparing inputs/);
  assert.doesNotMatch(text(view), /Recovering planner activity|Provisional proposal/);
  assert.ok(view.state.requests.every(request => request.method === "GET"));
});

test("the collapsed Director rail reports durable activity and retains an accessible expand action", async context => {
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/director-sidebar"] });
  context.after(() => runtime.dispose());
  const { DirectorSidebar } = await runtime.load("@/components/director/director-sidebar");
  let expanded = false;
  const props = { project: { id: "project-one", kind: "visual", song: null, shots: [] }, program: { done: 0, total: 5, current: null, steps: [] },
    characters: [], staleSketchPanelIds: [], managedReferenceEngine: "flux2-klein", planning: {}, stage: "brief", selectedShot: null,
    collapsed: true, onCollapsedChange(value) { expanded = !value; }, onNavigate() {}, onClearSelection() {}, onProjectUpdated() {},
    planningTable: { current: true, stages: stages(job()), error: null, build: null, refresh: async () => {} } };
  props.planningTable.stages[0].keys[0].jobs.unshift(job({ id: "newer-queued", status: "queued", createdAt: "2026-10-13T22:01:00.000Z" }));
  const tree = runtime.render(DirectorSidebar, props);
  const expand = renderedNodes(tree, node => node.type === "button" && node.props["aria-expanded"] === false)[0];
  assert.match(expand.props["aria-label"], /Expand Director\. Planner running: Three Film pitches/);
  assert.match(renderedText(tree), /Working/);
  await clickRendered(expand);
  assert.equal(expanded, true);
});

test("a newer queued request cannot hide the running planner or redirect its Stop action", async context => {
  const view = await panel(context, { additionalJobs: [job({ id: "newer-queued", status: "queued", createdAt: "2026-10-13T22:01:00.000Z" })],
    stop: request => { assert.deepEqual(request.body, { action: "kill", jobId: "job-one" }); return Response.json({ killed: true }); } });
  assert.match(text(view), /Writing a draft/);
  assert.doesNotMatch(text(view), /Queued/);
  assert.equal(view.state.requests[0].query.get("jobId"), "job-one");
  await clickRendered(button(view, "Stop pass")); await view.runtime.flushEffects();
  assert.deepEqual(view.state.requests.filter(request => request.method === "POST").map(request => request.body), [{ action: "kill", jobId: "job-one" }]);
});

test("a failed table read preserves the mounted active job and Stop while withholding current guidance until recovery", async context => {
  const environment = browser(context);
  let fail = false;
  let rows = stages(job());
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const target = new URL(String(url), "http://sandbox");
    requests.push({ path: target.pathname, method: options.method ?? "GET" });
    if (target.pathname.endsWith("/planning")) {
      if (fail) throw new TypeError("Job status connection lost");
      return Response.json({ stages: rows });
    }
    if (target.pathname === "/api/trace") return Response.json({ receipts: [receipt()] });
    assert.fail(`Unexpected endpoint: ${target.pathname}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules });
  context.after(() => runtime.dispose());
  const { usePlanningTable, PLANNING_POLL_MS } = await runtime.load("@/components/director/use-planning-table");
  const { DirectorLivePanel } = await runtime.load("@/components/director/director-live-panel");
  let reading;
  function Workspace({ projectId, revision }) {
    reading = usePlanningTable(projectId, true, revision);
    return { type: DirectorLivePanel, props: { project: { id: projectId, kind: "visual", song: null, shots: [] }, planningTable: reading } };
  }
  const draw = (projectId = "project-one", revision = "unchanged") => runtime.render(Workspace, { projectId, revision });
  draw(); await runtime.flushEffects(); draw(); await runtime.flushEffects(); draw();
  const priorRows = reading.stages;
  assert.equal(reading.current, true);
  assert.ok(renderedButton(draw(), "Stop pass"));
  assert.equal(environment.streams.length, 1);
  fail = true;
  environment.tick(PLANNING_POLL_MS); await runtime.flushEffects();
  let tree = draw(); await runtime.flushEffects();
  assert.equal(reading.stages, priorRows, "same-project mounted rows survive a transient read failure");
  assert.equal(reading.current, false, "cached creative status cannot be used as current guidance");
  assert.equal(reading.build, null);
  assert.match(renderedText(tree), /Job status connection lost/);
  assert.ok(renderedButton(tree, "Stop pass"));
  assert.equal(environment.streams[0].closed, false, "the active job remains subscribed while its table read reconnects");
  fail = false;
  rows = stages(job({ heartbeatAt: "2026-10-13T22:00:25.000Z" }));
  environment.tick(PLANNING_POLL_MS); await runtime.flushEffects();
  tree = draw(); await runtime.flushEffects();
  assert.equal(reading.current, true);
  assert.equal(reading.error, null);
  assert.notEqual(reading.stages, priorRows);
  assert.doesNotMatch(renderedText(tree), /Job status connection lost/);
  assert.ok(renderedButton(tree, "Stop pass"));
  assert.equal(environment.streams.length, 1);
  fail = true;
  tree = draw("foreign-project");
  assert.doesNotMatch(renderedText(tree), /Provisional proposal|Writing a draft/);
  await runtime.flushEffects(); tree = draw("foreign-project");
  assert.equal(reading.stages, null, "another project's failure cannot borrow cached rows");
  assert.equal(environment.streams[0].closed, true);
  assert.equal(renderedNodes(tree, node => node.type === "button" && renderedText(node).includes("Stop pass")).length, 0);
  assert.ok(requests.every(request => request.method === "GET"));
});

/*
 * THE DIRECTOR THINKING OUT LOUD (owner, 2026-11-16: "we need to have more feedback so the User does just see
 * thinking... its okay to show if possible the aucal thoughts and processes firing off"). One line while collapsed;
 * one press shows the steps with their times, the newest thoughts and the answer forming; the choice is remembered.
 */
function rememberedChoice(context) {
  const stored = new Map();
  const storage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => { stored.set(key, String(value)); } };
  const hadWindow = Object.hasOwn(globalThis, "window"), previousWindow = globalThis.window;
  globalThis.window = { localStorage: storage, addEventListener() {}, removeEventListener() {} };
  context.after(() => { if (hadWindow) globalThis.window = previousWindow; else delete globalThis.window; });
  return stored;
}
const thinkingToggle = view => renderedNodes(view.render(), node => node.type === "button" && String(node.props["aria-controls"] ?? "").startsWith("planner-thinking-"))[0];
const thinkingBody = view => renderedNodes(view.render(), node => node.props["aria-label"] === "The Director's thinking")[0];

test("the planning pass thinks out loud: one line collapsed, steps, thoughts and the forming answer one press away, remembered", async context => {
  const stored = rememberedChoice(context);
  const sodium = { letter: "A", title: "The Sodium Hour", logline: "", medium: { phrase: "" }, palette: [], places: [], keyFrameTitles: [], unvalidated: true };
  const THOUGHT = "Look B should lean on the sodium light under the bridge, not the neon; the notes say the river is the only colour.";
  const pass = { pageCount: 1, page: 0, attempt: 1, calls: 1, callIndex: 0, retakes: 0, maxAttempts: 3, answerPreview: "", answerChars: 0, answerPieces: 0 };
  const history = [
    receipt({ id: "row-6", ts: "2026-10-13T22:00:22.000Z" }, { ...pass, phase: "writing", thinkingPreview: "x".repeat(4_001), thinkingChars: 9_999, provisionalPitches: [] }),
    receipt({ id: "row-5", ts: "2026-10-13T22:00:20.000Z" }, { ...pass, phase: "writing", provisionalPitches: [sodium], thinkingPreview: THOUGHT, thinkingChars: 5_200,
      answerPreview: '{"pitches":[{"letter":"A","title":"The Sodium Hour"', answerChars: 51, answerPieces: 12 }),
    receipt({ id: "row-4", ts: "2026-10-13T22:00:12.000Z" }, { ...pass, phase: "writing", provisionalPitches: [], thinkingPreview: THOUGHT, thinkingChars: 5_200, answerPieces: 1 }),
    receipt({ id: "row-3", ts: "2026-10-13T22:00:06.000Z" }, { ...pass, phase: "thinking", provisionalPitches: [], thinkingPreview: "Three worlds,", thinkingChars: 13 }),
    receipt({ id: "row-2", ts: "2026-10-13T22:00:04.000Z" }, { ...pass, phase: "reading", provisionalPitches: [] }),
    receipt({ id: "row-1", ts: "2026-10-13T22:00:02.000Z" }, { ...pass, phase: "preparing", roomPassId: null, calls: 0, attempt: null, page: null, pageCount: null, callIndex: null }),
  ];
  const view = await panel(context, { details: false, history });

  assert.equal(thinkingToggle(view).props["aria-expanded"], false, "collapsed by default");
  assert.match(text(view), /Thinking… Writing look B/, "one line: the shimmering header and the step in progress");
  assert.equal(renderedNodes(thinkingToggle(view), node => String(node.props.className ?? "").includes("zb-ws-think") && renderedText(node) === "Thinking…").length, 1);
  assert.equal(thinkingBody(view), undefined);
  assert.doesNotMatch(text(view), /Reading your story notes|Thoughts/);
  /* Owner, 2026-12-06 ("so the user can see the matrix and glass box"): the thoughts and the forming answer stream in the
     live block without a press; the steps stay one press away. */
  const block = () => renderedText(renderedNodes(view.render(), node => node.props?.["data-director-at-work"] !== undefined)[0]).replace(/\s+/g, " ");
  assert.match(block(), /5,200 thought.*thinking › … ?Look B should lean on the sodium light/);
  assert.match(block(), /The answer as it forms · unvalidated and unapproved \{"pitches":\[\{"letter":"A","title":"The Sodium Hour"/);
  assert.doesNotMatch(block(), /xxxx|9,999/, "a row carrying more than the thought window is malformed and ignored");
  assert.ok(button(view, "Stop pass") && button(view, "Details"), "Stop and Details stay where they were");

  await clickRendered(thinkingToggle(view));
  assert.equal(thinkingToggle(view).props["aria-expanded"], true);
  assert.equal(stored.get("zb-director-thinking"), "open", "the choice is remembered for this viewer");
  const opened = renderedText(thinkingBody(view)).replace(/\s+/g, " ");
  assert.match(opened, /Three Film pitches/);
  assert.match(opened, /Waiting for the planner 0:02 Getting the planner ready 0:02 Reading your story notes 0:02 Thinking it through 0:06 Writing look A “The Sodium Hour” 0:08 Writing look B 0:10/,
    "every step in order with its own time, the look named once it closed");
  const current = renderedNodes(thinkingBody(view), node => node.type === "li" && node.props["aria-current"] === "step");
  assert.deepEqual(current.map(node => [node.props["data-step-state"], renderedText(node).replace(/\s+/g, " ").trim()]), [["current", "Writing look B 0:10"]]);
  assert.equal(renderedNodes(current[0], node => String(node.props.className ?? "").includes("zb-ws-breathe")).length, 1, "the step in progress pulses");
  assert.doesNotMatch(opened, /sodium light|The answer as it forms/, "while it runs, the words stream once, in the live block");

  await clickRendered(thinkingToggle(view));
  assert.equal(stored.get("zb-director-thinking"), "closed");
  assert.equal(thinkingBody(view), undefined);
  assert.match(text(view), /Thinking… Writing look B/);

  stored.set("zb-director-thinking", "open");
  view.runtime.dispose();
  view.render(); await view.runtime.flushEffects(); view.render(); await view.runtime.flushEffects();
  assert.equal(thinkingToggle(view).props["aria-expanded"], true, "a returning viewer finds it the way they left it");
  assert.match(renderedText(thinkingBody(view)).replace(/\s+/g, " "), /Writing look B 0:10/);
  assert.ok(view.state.requests.every(request => request.method === "GET"), "showing the thinking reads; it never writes");
});

test("a finished pass keeps its steps, settled in the job's words, and nothing shimmers", async context => {
  rememberedChoice(context);
  const done = job({ status: "done", artifactId: null, updatedAt: "2026-10-13T22:01:40.000Z" });
  const history = [
    receipt({ id: "end", ts: "2026-10-13T22:01:39.000Z" }, { phase: "complete", pageCount: 1, calls: 1, attempt: 1, thinkingPreview: "The last thing it thought.", thinkingChars: 26 }),
    receipt({ id: "think", ts: "2026-10-13T22:00:09.000Z" }, { phase: "thinking", pageCount: 1, calls: 1, attempt: 1, thinkingPreview: "The last thing it thought.", thinkingChars: 26 }),
  ];
  const view = await panel(context, { details: false, currentJob: done, history });
  assert.match(text(view), /Draft ready · review required/);
  assert.equal(renderedNodes(view.render(), node => String(node.props.className ?? "").includes("zb-ws-think")).length, 0, "nothing shimmers once it has finished");
  await clickRendered(thinkingToggle(view));
  const opened = renderedText(thinkingBody(view)).replace(/\s+/g, " ");
  assert.match(opened, /Earlier steps are no longer in the live record/);
  assert.match(opened, /Thinking it through 1:30 Done 0:00/);
  assert.match(opened, /Thoughts 26 characters The last thing it thought\./);
  assert.ok(view.state.requests.every(request => request.method === "GET"));
});

/* Owner, 2026-12-06: the live block is the standard wherever the artist waits on the Director (the Film card, the Now
   strip): the Director at work, its own Stop and Details, and nothing at all once no pass runs. */
test("the block variant is the Director at work with its own Stop and Details, and is absent once the pass has finished", async context => {
  const view = await panel(context, { details: false, variant: "block" });
  const tree = view.render();
  assert.equal(tree.props["aria-label"], "Director live");
  const block = renderedNodes(tree, node => node.props?.["data-director-at-work"] !== undefined)[0];
  assert.equal(block.props["data-director-at-work"], "writing", "the face follows the recorded phase");
  assert.match(renderedText(block).replace(/\s+/g, " "), /Director · live Writing three looks for your film Writing a draft · part 1 of 3 · 0:30 Stop pass Details Qwen3\.6-35B-A3B-UD-Q4_K_M.*612 written.*Provisional proposal/);
  assert.ok(renderedButton(block, "Stop pass") && renderedButton(block, "Details"), "Stop and Details sit on the block's own line");
  assert.equal(renderedNodes(tree, node => node.props?.["aria-label"] === "The Director's thinking").length, 0, "the panel's own header is not repeated");
  await clickRendered(renderedButton(block, "Details"));
  assert.match(text(view), /Job ID · job-one/, "Details opens the same record as the panel's");
  assert.ok(view.state.requests.every(request => request.method === "GET"));

  const finished = await panel(context, { details: false, variant: "block", currentJob: job({ status: "done" }) });
  assert.equal(finished.render(), null, "no pass under way, nothing shown");
});
