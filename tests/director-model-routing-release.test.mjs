/**
 * A STOP OF THE PLANNER NEVER WAITS ON ITS CLIENTS (review of the Director's model routing, 2026-11-24).
 *
 * On SIGTERM llama.cpp b9864 joins its HTTP threads, and a streaming request still reading its prompt sits in
 * `rd.next(req.should_stop)` until its client disconnects. So a Director turn on the 35B, or a Lab prompt, held a
 * SIGTERMed planner alive past the stop script's 30 s and the guardian's 30 s, and the render was REFUSED; the turn's
 * own bound then fired, so its 4B fallback never came. Before any stop (the guardian's release for a render, the System
 * page's Stop and Restart) every in-process planner call is now ended, and nothing new is sent until the stop is done.
 *
 * Held here against a fake planner that behaves as b9864 does: after SIGTERM it refuses new requests and stays alive
 * until every open request's client has disconnected. Its stop waits for the process the way planner-server.sh's
 * `gone` does, scaled from 30 s to STOP_WAIT_MS, and so does the guardian's confirm. A held request ends on its own
 * after HOLD_LIMIT_MS, standing in for the client's own deadline, so a build without the fix fails rather than hangs.
 */
import { afterEach, after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import childProcess from "node:child_process";
import { register, syncBuiltinESMExports } from "node:module";

/* The System service route imports "next/server", as tests/planner-start-guard resolves it. */
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.BRAIN_URL = "http://chat.test";
process.env.BRAIN_PLANNER_URL = "http://planner.test";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const STOP_WAIT_MS = 600, HOLD_LIMIT_MS = 3_000;
const CHAT_MODEL = "Qwen3-4B-Instruct-2507-Q4_K_M.gguf", PLANNER_MODEL = "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf";
const CHAT_ANSWER = "Keep the opening wide and let her walk into it.";
const encoder = new TextEncoder();
const until = async (predicate, what, ms = 5_000) => {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
};
const sse = (text) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
  { headers: { "content-type": "text/event-stream" } });

/* The 35B as b9864 behaves under SIGTERM: alive until its clients disconnect, refusing anything new meanwhile. */
const planner = { alive: true, terminating: false, open: 0, completions: 0, events: [], stops: [] };
planner.revive = () => { planner.alive = true; planner.terminating = false; };
planner.settle = () => { if (planner.terminating && planner.open === 0 && planner.alive) { planner.alive = false; planner.events.push("exited"); } };
planner.sigterm = () => { planner.events.push(`sigterm(open=${planner.open})`); planner.terminating = true; planner.settle(); };
planner.fetch = async (path, init = {}) => {
  if (!planner.alive || planner.terminating) throw new TypeError("fetch failed");
  if (path === "/health") return Response.json({ status: "ok" });
  if (path === "/props") return Response.json({ default_generation_settings: { n_ctx: 65_536 }, total_slots: 1, model_path: `/m/${PLANNER_MODEL}` });
  if (path === "/tokenize") return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
  if (path !== "/v1/chat/completions") throw new Error(`unexpected planner request ${path}`);
  planner.completions += 1; planner.open += 1; planner.events.push("reading");
  const signal = init.signal;
  /* Reading its prompt: nothing is sent until the client disconnects (or, standing in for its deadline, HOLD_LIMIT_MS). */
  return new Response(new ReadableStream({ start(controller) {
    let done = false;
    const end = (why) => { if (done) return; done = true; planner.open -= 1; planner.events.push(why); planner.settle(); controller.error(new DOMException("aborted", "AbortError")); };
    signal?.addEventListener("abort", () => end("client-disconnected"), { once: true });
    setTimeout(() => end("held-to-the-client-deadline"), HOLD_LIMIT_MS);
  } }), { headers: { "content-type": "text/event-stream" } });
};
/* The stop: SIGTERM, then wait for the process as planner-server.sh's `gone` does. */
const stopPlanner = async () => {
  planner.sigterm();
  const deadline = Date.now() + STOP_WAIT_MS;
  while (planner.alive && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
  const ok = !planner.alive;
  planner.stops.push(ok);
  return { ok, output: ok ? "planner brain stopped" : `planner brain still running on :8092 ${STOP_WAIT_MS} ms after it was stopped` };
};
/*
 * NO SCRIPT EVER RUNS (as tests/planner-start-guard stubs it): the route's `planner-server.sh --stop` is the fake's
 * stop above, and any other child process is refused, so nothing here can reach the Spark's own planner.
 */
const realExecFile = childProcess.execFile, realExecFileSync = childProcess.execFileSync;
childProcess.execFile = (command, args, options, callback) => {
  const done = typeof options === "function" ? options : callback;
  if (command !== "bash" || !String(args?.[0] ?? "").endsWith("/brain/planner-server.sh") || args?.[1] !== "--stop") {
    done(new Error(`${command} ${(args ?? []).join(" ")} is not run in this test`), "", "");
    return {};
  }
  void stopPlanner().then((result) => done(result.ok ? null : new Error(result.output), result.ok ? result.output : "", result.ok ? "" : result.output));
  return {};
};
childProcess.execFileSync = (command) => { throw new Error(`${command} is not run in this test`); };
syncBuiltinESMExports();
after(() => { childProcess.execFile = realExecFile; childProcess.execFileSync = realExecFileSync; syncBuiltinESMExports(); });

const chat = { completions: [] };
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.host === "127.0.0.1:8188") return u.pathname === "/queue" ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("Fixture inventory unavailable", { status: 503 });
  if (u.href === "http://127.0.0.1:8092/health") return planner.fetch("/health", init);
  if (u.host === "planner.test") return planner.fetch(u.pathname, init);
  if (u.host === "chat.test") {
    if (u.pathname === "/health") return Response.json({ status: "ok" });
    if (u.pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16_384 }, total_slots: 1, model_path: `/m/${CHAT_MODEL}` });
    if (u.pathname === "/tokenize") return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (u.pathname === "/v1/chat/completions") { chat.completions.push(JSON.parse(init.body)); return sse(CHAT_ANSWER); }
  }
  throw new Error(`only the two fake models may be reached, not ${u.href}`);
};

const profiles = await import("@/lib/system/hardware/profiles");
profiles.resetRuntimePolicyCache();
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const routing = await import("@/lib/director/model-routing");
const residency = await import("@/lib/projects/planner-residency");
const { brainChatResult, brainBudgetSnapshot, BrainError } = await import("@/lib/brain/client");
const yieldRegistry = await import("@/lib/brain/planner-yield");

/* Nothing here may reach the real planner-server.sh: the seam's start and stop are tripwires, and every stop is the fake's. */
const TRIPWIRES = { startPlanner: async () => { throw new Error("nothing here starts the planner"); },
  stopPlanner: async () => { throw new Error("nothing here stops the real planner"); } };
/* The guardian's own release and the System page's stop, on the fake: its process, its stop, real short sleeps. */
const GUARDIAN = { ...TRIPWIRES, configured: () => true, livePlanningPasses: () => [], plannerResident: async () => planner.alive, stopPlanner,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 10))), stopConfirmMs: STOP_WAIT_MS, now: () => Date.now() };
residency.setPlannerResidencyForTests(TRIPWIRES);
routing.setDirectorModelRoutingForTests({ mode: "on", lanes: ["general", "first-conversation", "story", "editor"] });
after(() => { routing.setDirectorModelRoutingForTests(null); residency.setPlannerResidencyForTests(null); });
afterEach(async () => {
  await until(() => brainBudgetSnapshot("planner").inFlightTokens === 0 && brainBudgetSnapshot("chat").inFlightTokens === 0 && planner.open === 0, "calls to settle", HOLD_LIMIT_MS + 2_000);
  assert.equal(yieldRegistry.plannerStopping(), false, "no stop is left holding the planner");
  planner.revive(); planner.events.length = 0; planner.stops.length = 0; planner.completions = 0; chat.completions.length = 0;
});

const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
async function turnOnThe35B() {
  const created = await store.createProject({ name: `Release ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty.", treatment: "She walks from the farmhouse to the jetty and watches the still water." });
  await store.addShot(created.id, { label: "The jetty", prompt: "the jetty" });
  const turn = POST(post({ requestId: randomUUID(), text: "Suggest how the first shot should open." }), { params: Promise.resolve({ projectId: created.id }) }).then((response) => response.json());
  await until(() => planner.open === 1, "the turn to be reading its prompt on the 35B");
  /* Wrapped: an async function returning the promise itself would wait for the whole turn. */
  return { turn };
}
/* The turn let go before SIGTERM, so the planner exited at once, long before the turn's own deadline. */
const LET_GO_FIRST = ["reading", "client-disconnected", "sigterm(open=0)", "exited"];
const attempts = (body) => body.assistantMessage.conversation.reading.provenance.model.attempts.map(({ role, outcome, cause }) => [role, outcome, cause]);

test("a render's release ends a turn still reading its prompt on the 35B: the planner stops at once, the render is admitted, and the 4B answers saying released", async () => {
  const { turn } = await turnOnThe35B();
  const started = Date.now();
  const outcome = await residency.releasePlannerForRender({ workload: "still", runId: "fixture-still" }, () => undefined, GUARDIAN);
  const tookMs = Date.now() - started;
  assert.equal(outcome.action, "released", "the render is admitted");
  assert.ok(tookMs < STOP_WAIT_MS, `released in ${tookMs} ms, inside the stop script's own wait`);
  assert.deepEqual(planner.events, LET_GO_FIRST, "the turn let go before SIGTERM, so the planner exited at once");
  const body = await turn;
  assert.equal(body.assistantMessage.text, CHAT_ANSWER, "the turn's 4B answer arrived, inside its deadline");
  assert.deepEqual(attempts(body), [["planner", "stopped", "released"], ["chat", "answered", undefined]]);
  assert.equal(chat.completions.length, 1);
});

test("a Lab prompt on the planner when it is released ends at once with plain words, and a call made during the stop is never sent", async () => {
  const lab = brainChatResult([{ role: "user", content: "a Lab prompt" }], { role: "planner", thinking: false, maxTokens: 50 });
  await until(() => planner.open === 1, "the Lab prompt reading its prompt");
  let during = null;
  const guardian = { ...GUARDIAN, stopPlanner: async () => {
    during = brainChatResult([{ role: "user", content: "sent during the stop" }], { role: "planner", maxTokens: 50 }).then(() => "answered", (error) => error);
    return stopPlanner();
  } };
  const outcome = await residency.releasePlannerForRender({ workload: "clip", runId: "fixture-clip" }, () => undefined, guardian);
  assert.equal(outcome.action, "released");
  await assert.rejects(lab, (error) => error instanceof BrainError && error.code === "not-running"
    && error.message === "The planner brain was released for a clip, so this call to it was stopped and nothing it wrote was used.");
  const refused = await during;
  assert.ok(refused instanceof BrainError && refused.code === "not-running" && /released for a clip/.test(refused.message), String(refused));
  assert.equal(planner.completions, 1, "the call made during the stop reached nothing");
});

test("the System page's Stop ends the turn first: the planner stops at once, and the 4B answers saying the planner stopped", async () => {
  const { turn } = await turnOnThe35B();
  const started = Date.now();
  const result = await residency.stopPlannerFromSystemPage(GUARDIAN);
  assert.equal(result.ok, true, result.output);
  assert.ok(Date.now() - started < STOP_WAIT_MS);
  assert.deepEqual(planner.stops, [true]);
  assert.deepEqual(planner.events, LET_GO_FIRST);
  const body = await turn;
  assert.deepEqual(attempts(body), [["planner", "stopped", "went-away"], ["chat", "answered", undefined]]);
});

test("the System page's Stop, through its own route, ends the turn first: the route answers at once and the 4B answers the turn", async () => {
  const { turn } = await turnOnThe35B();
  const { POST: service } = await import("@/app/api/system/service/route");
  /* The route's own path: the residency owner's defaults, its stop the (stubbed) planner-server.sh --stop. */
  residency.setPlannerResidencyForTests({ startPlanner: TRIPWIRES.startPlanner });
  try {
    const started = Date.now();
    const response = await service(new Request("http://127.0.0.1:3000/api/system/service", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "planner", action: "stop" }) }));
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.ok(Date.now() - started < STOP_WAIT_MS, "the stop was not held by the turn");
    assert.deepEqual(planner.stops, [true]);
    assert.deepEqual(planner.events, LET_GO_FIRST);
  } finally {
    residency.setPlannerResidencyForTests(TRIPWIRES);
  }
  assert.deepEqual(attempts(await turn), [["planner", "stopped", "went-away"], ["chat", "answered", undefined]]);
});

/* The guard's two modes: shadow, and active (option B, active on main since d07e241), which has its own Restart path. */
for (const mode of ["shadow", "active"]) {
  test(`the System page's Restart in the guard's ${mode} mode ends the turn before its stop, then starts the planner through the guardian`, async () => {
    const { turn } = await turnOnThe35B();
    let starts = 0;
    const restart = { ...GUARDIAN, mode, plannerUp: async () => planner.alive && !planner.terminating,
      startPlanner: async () => { starts += 1; planner.revive(); return { ok: true, output: "planner brain online" }; },
      activeLedgerJobs: () => [], activeLabDrivers: () => [], comfyReturnPending: async () => false, readPoolGiB: async () => 100,
      readHostMemory: async () => null, comfyEmptySince: async () => null };
    assert.equal(residency.plannerGuardActive(restart), mode === "active", "precondition: the guard's mode");
    const started = Date.now();
    const result = await residency.startPlannerFromSystemPage("restart", restart);
    assert.equal(result.ok, true, result.output);
    assert.ok(Date.now() - started < STOP_WAIT_MS, "the restart was not held by the turn");
    assert.deepEqual(planner.stops, [true], "its stop came back at once");
    assert.deepEqual(planner.events, LET_GO_FIRST);
    assert.equal(starts, 1, "and the guarded start ran once");
    const body = await turn;
    assert.deepEqual(attempts(body), [["planner", "stopped", "went-away"], ["chat", "answered", undefined]]);
  });
}
