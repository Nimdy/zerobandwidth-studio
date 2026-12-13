/**
 * WHICH MODEL ANSWERS A DIRECTOR TURN (wave 2 U6; owner decisions, 2026-11-24), through the real Director route on the
 * DGX Spark profile, with BOTH models faked at their HTTP boundary: the 4B on chat.test and the 35B planner on
 * planner.test, whose /health the residency owner reads at 127.0.0.1:8092 as it does on the Spark. Each fake runs one
 * slot as `-np 1` does: a second completion waits for the first. Nothing real is reachable.
 *
 *   - routing on, the 35B loaded and idle: the 35B answers, thinking off, with the turn's own limit and temperature;
 *   - the 35B not loaded (down, or still mapping its model): the 4B answers, and nothing starts the planner;
 *   - a planning pass queued or running, or anything on the GPU ledger: the 4B answers, the planner is not asked;
 *   - the 35B goes away mid-answer (crashed, or released for a render): the 4B answers once, both attempts recorded;
 *   - a planning pass needs the planner mid-answer: the turn gives way BEFORE the pass's request is sent;
 *   - routing off: exactly today's turn, nothing read about the planner;
 *   - the RTX 5090 and generic profiles: the 4B always, nothing read about the planner, even switched on;
 *   - the first conversation, a story press and the Editor's proposal are routed the same way;
 *   - the Editor's lane AS SHIPPED (C2E): the 35B proposes from the whole timeline, through the same validation and the
 *     artist's review; the turn's own bound ends it with no other model; planner work, the guardian's release and a
 *     render make it give way to ONE 4B proposal;
 *   - the same turn on either model reads the same pack, records and validators, and is offered the same operations.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://chat.test";
process.env.BRAIN_PLANNER_URL = "http://planner.test";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const encoder = new TextEncoder();
const CHAT_MODEL = "Qwen3-4B-Instruct-2507-Q4_K_M.gguf", PLANNER_MODEL = "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf";
const CHAT_ANSWER = "Keep the opening wide and let her walk into it.";
const PLANNER_ANSWER = "Open wide on the farmhouse and let her walk out of it toward the jetty.";
const STORY = (outline) => JSON.stringify({ title: "Low Tide", outline, characters: [],
  locations: [{ name: "Gull Point Light", description: "A white lighthouse on a rocky point." }, { name: "Grey Wreck", description: "A wreck on the sandbar." }] });
const STORY_BRIEF = "A keeper's daughter rows out from Gull Point Light at dawn to the Grey Wreck on the sandbar, and waits for the tide.";
const STORY_GOOD = STORY("She rows from Gull Point Light to the Grey Wreck at dawn and waits there as the tide turns.");
const STARTER = { reflection: "You want a short film about a keeper's daughter waiting for the tide.",
  questions: [{ question: "How should the dawn feel?", options: ["Cold and still", "Warm and hopeful"] }], actions: ["draft-story"] };

const until = async (predicate, what, ms = 5_000) => {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
};

/**
 * One llama-server at its HTTP boundary, one slot. `script(body, n)` plans completion n: `{ text }` answers it,
 * streamed in pieces; `{ text, crash: true }` sends the first piece and then drops the connection, as a stopped or
 * crashed server does; `{ text, hold: true }` sends the first piece and then waits until the caller aborts. An abort
 * ends the request with the signal's own reason, as the runtime's fetch does (a client timeout is a TimeoutError).
 * `events` is the order things happened: arrive, start, abort, crash, done.
 */
function fakeModel(name, { ctx, model }) {
  const m = { name, up: true, health: 200, requests: [], completions: [], events: [], script: null, running: false, waiting: [], onCrash: null };
  const next = () => { m.running = false; const waiter = m.waiting.shift(); if (waiter) waiter(); };
  m.reset = () => { m.up = true; m.health = 200; m.requests.length = 0; m.completions.length = 0; m.events.length = 0; m.script = null; m.onCrash = null; };
  m.fetch = async (path, init = {}) => {
    m.requests.push(path);
    if (!m.up) throw new TypeError("fetch failed");
    if (path === "/health") return new Response("{}", { status: m.health });
    if (path === "/props") return Response.json({ default_generation_settings: { n_ctx: ctx }, total_slots: 1, model_path: `/home/x/cockpit-brain/models/${model}` });
    if (path === "/tokenize") return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (path !== "/v1/chat/completions") throw new Error(`unexpected ${name} request ${path}`);
    const body = JSON.parse(init.body), n = m.completions.push(body), signal = init.signal;
    m.events.push(`arrive:${n}`);
    const plan = (m.script ?? (() => ({ text: "unscripted" })))(body, n);
    /* -np 1: a second completion waits inside the server for the first. */
    if (m.running) {
      await new Promise((resolve, reject) => {
        const go = () => { signal?.removeEventListener("abort", gone); resolve(); };
        const gone = () => { m.waiting.splice(m.waiting.indexOf(go), 1); m.events.push(`abort:${n}`); reject(signal.reason ?? new DOMException("aborted", "AbortError")); };
        m.waiting.push(go);
        signal?.addEventListener("abort", gone, { once: true });
      });
    }
    if (signal?.aborted) { m.events.push(`abort:${n}`); throw signal.reason ?? new DOMException("aborted", "AbortError"); }
    m.running = true;
    m.events.push(`start:${n}`);
    const words = plan.text.match(/.{1,12}/gs) ?? [""];
    const chunk = (delta, finish = null) => encoder.encode(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`);
    return new Response(new ReadableStream({
      async start(controller) {
        let ended = false;
        const end = () => { if (ended) return false; ended = true; next(); return true; };
        let aborted;
        const abortedP = new Promise((resolve) => { aborted = resolve; });
        signal?.addEventListener("abort", () => { if (end()) { m.events.push(`abort:${n}`); controller.error(signal.reason ?? new DOMException("aborted", "AbortError")); } aborted(); }, { once: true });
        controller.enqueue(chunk({ content: words[0] }));
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (ended) return;
        if (plan.crash) { await new Promise((resolve) => setTimeout(resolve, 20)); if (end()) { m.events.push(`crash:${n}`); m.onCrash?.(); controller.error(new TypeError("terminated")); } return; }
        if (plan.hold) { await abortedP; return; }
        for (const word of words.slice(1)) controller.enqueue(chunk({ content: word }));
        controller.enqueue(chunk({}, "stop"));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        if (end()) { m.events.push(`done:${n}`); controller.close(); }
      },
    }), { headers: { "content-type": "text/event-stream" } });
  };
  return m;
}

const chat = fakeModel("chat", { ctx: 16_384, model: CHAT_MODEL });
const planner = fakeModel("planner", { ctx: 65_536, model: PLANNER_MODEL });
const reached = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  reached.push(u.href);
  if (u.host === "127.0.0.1:8188") return u.pathname === "/queue" ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("Fixture inventory unavailable", { status: 503 });
  /* The residency owner reads the planner's service health where the Spark serves it. */
  if (u.href === "http://127.0.0.1:8092/health") return planner.fetch("/health", init);
  if (u.host === "chat.test") return chat.fetch(u.pathname, init);
  if (u.host === "planner.test") return planner.fetch(u.pathname, init);
  throw new Error(`only the two fake models may be reached, not ${u.href}`);
};

const profiles = await import("@/lib/system/hardware/profiles");
profiles.resetRuntimePolicyCache();
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { GET: readPasses } = await import("@/app/api/projects/[projectId]/room-passes/route");
const routing = await import("@/lib/director/model-routing");
const residency = await import("@/lib/projects/planner-residency");
const planningJobs = await import("@/lib/projects/planning/job-store");
const { brainChat, brainChatResult, brainBudgetSnapshot } = await import("@/lib/brain/client");
const { plannerTurnsInFlight, holdPlannerForStop } = await import("@/lib/brain/planner-yield");
const { DIRECTOR_MODEL_ROUTING_LANES } = await import("@/lib/director/model-routing-mode");
const { DIRECTOR_CHAT_MODEL_SELECTION } = await import("@/lib/director/answer-provenance");
const { directorModelRouteWords } = await import("@/lib/director/model-routing-words");
const { answerDirectorConversation } = await import("@/lib/director/conversation-server");
const { directorStorySourceSha } = await import("@/lib/projects/director-story-source");
const { DIRECTOR_DRAFT_BRIEF_TEXT } = await import("@/lib/director/first-conversation");
const editor = await import("@/lib/director/edit-sequence-conversation");
const pureEdit = await import("@/lib/projects/edit-sequence");
const { projectEditSequenceExpected } = await import("@/lib/projects/edit-sequence-authority");
const { cockpitDb } = await import("@/lib/server/sqlite");

/* Nothing in this file may start or stop the planner: both are tripwires. */
const control = { starts: 0, stops: 0 };
const TRIPWIRES = { startPlanner: async () => { control.starts += 1; throw new Error("a Director turn started the planner"); },
  stopPlanner: async () => { control.stops += 1; throw new Error("a Director turn stopped the planner"); } };
residency.setPlannerResidencyForTests(TRIPWIRES);

const ALL_LANES = ["general", "first-conversation", "story", "editor"];
const ON = { mode: "on", lanes: ALL_LANES };
afterEach(async () => {
  routing.setDirectorModelRoutingForTests(null);
  residency.setPlannerResidencyForTests(TRIPWIRES);
  await until(() => brainBudgetSnapshot("chat").inFlightTokens === 0 && brainBudgetSnapshot("planner").inFlightTokens === 0 && plannerTurnsInFlight() === 0, "the calls to settle");
  chat.reset(); planner.reset(); reached.length = 0;
  assert.deepEqual(control, { starts: 0, stops: 0 }, "nothing started or stopped the planner");
});
after(() => { routing.setDirectorModelRoutingForTests(null); residency.setPlannerResidencyForTests(null); });

const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
async function built() {
  const created = await store.createProject({ name: `Routing ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty.", treatment: "She walks from the farmhouse to the jetty and watches the still water." });
  await store.addShot(created.id, { label: "The jetty", prompt: "the jetty" });
  return { id: created.id, ctx: { params: Promise.resolve({ projectId: created.id }) } };
}
async function ask(text = "Suggest how the first shot should open.") {
  const f = await built();
  const body = await (await POST(post({ requestId: randomUUID(), text }), f.ctx)).json();
  return { f, body, reading: body.assistantMessage.conversation.reading, record: body.assistantMessage.conversation.reading.provenance };
}
const answers = (text) => () => ({ text });
const passRows = async (f, passId) => (await (await readPasses(new Request(`http://sandbox/api?passId=${passId}`), { params: Promise.resolve({ projectId: f.id }) })).json()).passes;
const completionsOn = (m) => m.requests.filter((path) => path === "/v1/chat/completions").length;
const plannerRequests = () => planner.requests.slice();

test("routing on, the 35B loaded and idle: the 35B answers with thinking off and the turn's own limit, and says why", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  planner.script = answers(PLANNER_ANSWER); chat.script = answers(CHAT_ANSWER);
  const { f, body, reading, record } = await ask();
  assert.equal(completionsOn(chat), 0, "the 4B was not asked");
  assert.equal(planner.completions.length, 1);
  const sent = planner.completions[0];
  assert.deepEqual(sent.chat_template_kwargs, { enable_thinking: false }, "thinking off, as the evaluation ran it");
  assert.equal(sent.max_tokens, 600, "the creative answer's own limit");
  assert.equal(sent.temperature, 0.6);
  assert.equal(sent.stream, true);
  assert.equal(sent.model, PLANNER_MODEL, "the planner is sent its own model id");
  assert.equal(body.assistantMessage.text, PLANNER_ANSWER);
  assert.equal(record.path, "general");
  assert.deepEqual(record.model, { id: PLANNER_MODEL, role: "planner",
    selection: { rule: "director-model-routing", reason: "The 35B planner model was loaded and idle, so it answered.", basis: "planner-idle" },
    attempts: [{ role: "planner", model: PLANNER_MODEL, outcome: "answered", why: null, callMs: record.model.attempts[0].callMs }] });
  assert.equal(record.delivery.delivered, true);
  assert.deepEqual(record.operation, { kind: "creative", maxTokens: 600 }, "the same per-operation budget");
  assert.equal(typeof reading.timings.modelSelectMs, "number", "the choice is timed while the routing is on");
  assert.equal(reading.answerDeadline.stoppedBy, null);
  assert.equal(directorModelRouteWords(record), "Written by the 35B planner model: it was loaded and idle.");
  const rows = await passRows(f, body.assistantMessage.roomPassId);
  assert.deepEqual(rows.map((row) => [row.role, row.model, row.error]), [["planner", PLANNER_MODEL, null]], "the Room Pass records the call on the planner");
  assert.equal(plannerTurnsInFlight(), 0, "the turn left the planner");
});

test("the 35B not loaded: the 4B answers, and nothing but the planner's /health is asked, so nothing starts it", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  chat.script = answers(CHAT_ANSWER);
  for (const [down, words] of [[{ up: false }, "not loaded"], [{ health: 503 }, "not loaded"]]) {
    Object.assign(planner, down);
    const { record } = await ask();
    assert.deepEqual(plannerRequests(), ["/health"], `${JSON.stringify(down)}: only the residency owner's health read reached the planner`);
    assert.equal(completionsOn(chat), 1);
    assert.equal(chat.completions[0].chat_template_kwargs, undefined, "the 4B is never sent the thinking switch");
    assert.equal(record.model.role, "chat");
    assert.equal(record.model.selection.basis, "planner-not-loaded");
    assert.match(record.model.selection.reason, /not loaded, so the 4B chat model answered\. Nothing started it\./);
    assert.deepEqual(record.model.attempts.map(({ role, outcome }) => [role, outcome]), [["chat", "answered"]]);
    assert.match(directorModelRouteWords(record), new RegExp(words));
    chat.reset(); planner.reset(); chat.script = answers(CHAT_ANSWER);
  }
});

test("a planning pass queued or running: the 4B answers and the planner is not asked for anything", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  chat.script = answers(CHAT_ANSWER); planner.script = answers(PLANNER_ANSWER);
  const other = await store.createProject({ name: `Planning elsewhere ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const job = planningJobs.createPlanningJob({ projectId: other.id, stage: "film-notes", key: "", inputsSha: "a".repeat(64), passVersion: "film-notes@4", fresh: true });
  try {
    const queued = await ask();
    assert.deepEqual(plannerRequests(), [], "queued: the planner was not even asked its health");
    assert.equal(queued.record.model.selection.basis, "planning-pass");
    assert.equal(queued.record.model.role, "chat");
    chat.reset(); planner.reset(); chat.script = answers(CHAT_ANSWER);
    const claimed = planningJobs.claimNextPlanningJob(`fixture-runner-${job.id}`, { stages: ["film-notes"], foreignFreshAfter: new Date(0).toISOString() });
    assert.equal(claimed.job?.id, job.id, "precondition: the pass is running");
    const running = await ask();
    assert.deepEqual(plannerRequests(), [], "running: nothing reached the planner");
    assert.equal(running.record.model.selection.basis, "planning-pass");
    assert.equal(completionsOn(chat), 1);
  } finally {
    planningJobs.cancelPlanningJob(job.id);
  }
});

test("a still, a clip or any GPU work on the ledger: the 4B answers, and the planner is not asked", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  for (const [job, basis] of [[{ kind: "render-stage", jobClass: "gpu", resourceType: null, payload: {} }, "renders"],
    [{ kind: "workflow-package", jobClass: "gpu", resourceType: "storyboard-sketch", payload: { engine: "z-image" } }, "gpu-work"]]) {
    residency.setPlannerResidencyForTests({ ...TRIPWIRES, activeLedgerJobs: () => [job] });
    chat.script = answers(CHAT_ANSWER); planner.script = answers(PLANNER_ANSWER);
    const { record } = await ask();
    assert.deepEqual(plannerRequests(), [], `${basis}: nothing reached the planner`);
    assert.equal(record.model.selection.basis, basis);
    assert.equal(record.model.role, "chat");
    chat.reset(); planner.reset();
  }
});

test("the 35B goes away mid-answer: the 4B answers once, inside the turn, and both attempts are recorded", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  planner.script = () => ({ text: PLANNER_ANSWER, crash: true }); chat.script = answers(CHAT_ANSWER);
  const { f, body, reading, record } = await ask();
  assert.deepEqual(planner.events, ["arrive:1", "start:1", "crash:1"], "the 35B wrote and then went away");
  assert.equal(completionsOn(chat), 1, "the 4B answered once");
  assert.equal(body.assistantMessage.text, CHAT_ANSWER);
  assert.equal(chat.completions[0].chat_template_kwargs, undefined);
  assert.deepEqual(chat.completions[0].messages, planner.completions[0].messages, "the 4B read exactly the pack the 35B read");
  assert.equal(chat.completions[0].max_tokens, planner.completions[0].max_tokens);
  assert.equal(chat.completions[0].temperature, planner.completions[0].temperature);
  assert.equal(record.model.role, "chat");
  assert.equal(record.model.id, CHAT_MODEL, "the answer names the model that wrote it");
  assert.equal(record.model.selection.basis, "planner-idle", "the choice was the 35B");
  assert.deepEqual(record.model.attempts.map(({ role, model, outcome, cause }) => ({ role, model, outcome, cause })),
    [{ role: "planner", model: PLANNER_MODEL, outcome: "stopped", cause: "went-away" }, { role: "chat", model: CHAT_MODEL, outcome: "answered", cause: undefined }]);
  assert.equal(record.delivery.delivered, true);
  assert.equal(reading.answerDeadline.stoppedBy, null);
  assert.equal(typeof reading.answerDeadline.firstWordMs, "number", "the deadline read the 4B's own first word");
  assert.ok(reading.timings.firstTokenMs >= record.model.attempts[0].callMs - 1,
    `the first word shown is the 4B's, after the 35B's attempt (${reading.timings.firstTokenMs} ms against ${record.model.attempts[0].callMs} ms)`);
  assert.equal(directorModelRouteWords(record), "The 35B planner model stopped mid-answer, so the 4B chat model wrote this reply.");
  const rows = await passRows(f, body.assistantMessage.roomPassId);
  assert.deepEqual(rows.map((row) => [row.role, row.answer === null]), [["planner", true], ["chat", false]], "the Room Pass has both calls");
});

test("the 35B released for a render mid-answer: the 4B answers, and the attempt says it was released, a pass queued beside it or not", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  let rendering = false;
  /* A stop made outside this process (by hand): the render on the ledger says why, though a pass waits beside it. */
  residency.setPlannerResidencyForTests({ ...TRIPWIRES, activeLedgerJobs: () => rendering ? [{ kind: "render-stage", jobClass: "gpu", resourceType: null, payload: {} }] : [],
    activePlanningPasses: () => rendering ? [{ id: "queued-behind-the-render", status: "queued" }] : [] });
  planner.script = () => ({ text: PLANNER_ANSWER, crash: true }); planner.onCrash = () => { rendering = true; };
  chat.script = answers(CHAT_ANSWER);
  const { record } = await ask();
  assert.deepEqual(record.model.attempts.map(({ role, outcome, cause }) => [role, outcome, cause]), [["planner", "stopped", "released"], ["chat", "answered", undefined]]);
  assert.equal(directorModelRouteWords(record), "The 35B planner model was released for a render mid-answer, so the 4B chat model wrote this reply.");
});

test("a planning pass needs the planner mid-answer: the turn gives way before the pass's request is sent, and the 4B answers", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  const PASS = "the planning pass's own prompt";
  planner.script = (sent) => sent.messages.at(-1).content === PASS ? { text: "the pass's answer" } : { text: PLANNER_ANSWER, hold: true };
  chat.script = answers(CHAT_ANSWER);
  const f = await built();
  const turn = POST(post({ requestId: randomUUID(), text: "Suggest how the first shot should open." }), f.ctx).then((response) => response.json());
  await until(() => planner.events.includes("start:1"), "the turn to be writing on the 35B");
  /* A planning pass's call: a planner call that is not a Director turn. It claims the planner synchronously. */
  const pass = brainChatResult([{ role: "user", content: PASS }], { role: "planner", thinking: false, maxTokens: 50 });
  assert.ok(planner.events.includes("abort:1"), "the turn gave way at once, before the pass's call reached the planner");
  assert.ok(!planner.events.includes("arrive:2"));
  const answered = await pass;
  assert.equal(answered.text, "the pass's answer", "the pass got the planner");
  assert.deepEqual(planner.events.slice(0, 5), ["arrive:1", "start:1", "abort:1", "arrive:2", "start:2"], "the pass never waited behind the turn");
  const body = await turn, record = body.assistantMessage.conversation.reading.provenance;
  assert.equal(body.assistantMessage.text, CHAT_ANSWER);
  assert.deepEqual(record.model.attempts.map(({ role, outcome, cause }) => [role, outcome, cause]), [["planner", "gave-way", "planning-work"], ["chat", "answered", undefined]]);
  assert.equal(directorModelRouteWords(record), "The 35B planner model gave way to a planning pass, so the 4B chat model wrote this reply.");
});

test("planner work already in flight: the turn chooses the 4B and never asks the 35B", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  const PASS = "a planning pass holding the planner";
  planner.script = (sent) => sent.messages.at(-1).content === PASS ? { text: "held", hold: true } : { text: PLANNER_ANSWER };
  chat.script = answers(CHAT_ANSWER);
  const holder = new AbortController();
  const work = brainChatResult([{ role: "user", content: PASS }], { role: "planner", maxTokens: 50, signal: holder.signal }).catch(() => null);
  await until(() => planner.events.includes("start:1"), "the planner work to be running");
  try {
    const { record } = await ask();
    assert.equal(record.model.selection.basis, "planner-busy");
    assert.deepEqual(record.model.attempts.map(({ role, outcome }) => [role, outcome]), [["chat", "answered"]], "the 35B was not tried");
    assert.equal(planner.completions.length, 1, "only the work reached the planner's completions");
  } finally {
    holder.abort();
    await work;
  }
});

test("switching models mid-conversation changes no project fact or permission: the 4B's turn reads what the 35B's read", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  planner.script = answers(PLANNER_ANSWER); chat.script = answers(CHAT_ANSWER);
  const f = await built(), before = await store.getProjectReadOnly(f.id);
  const turn = async (text) => (await (await POST(post({ requestId: randomUUID(), text }), f.ctx)).json()).assistantMessage;
  const first = await turn("Suggest how the first shot should open.");
  planner.up = false;
  const second = await turn("Suggest how the first shot should close.");
  const [a, b] = [first, second].map((message) => message.conversation.reading.provenance);
  assert.deepEqual([a.model.role, b.model.role], ["planner", "chat"], "precondition: the model switched");
  assert.deepEqual(await store.getProjectReadOnly(f.id), before, "no project field moved");
  const facts = (record) => record.context.records.filter((row) => row.kind !== "state-retrieval");
  assert.deepEqual(facts(b), facts(a), "the same records, versions and shas");
  assert.deepEqual(b.operation, a.operation, "the same budget");
  const window = chat.completions[0].messages;
  assert.ok(window.some((message) => message.role === "assistant" && message.content === PLANNER_ANSWER), "the 35B's answer is the 4B's history as plain words");
});

test("lanes: with only the general answer and the first conversation on, a story press stays exactly as before", async () => {
  routing.setDirectorModelRoutingForTests({ mode: "on", lanes: ["general", "first-conversation"] });
  planner.script = answers(PLANNER_ANSWER); chat.script = answers(CHAT_ANSWER);
  const general = await ask();
  assert.equal(general.record.model.role, "planner", "the general answer is routed");
  chat.reset(); planner.reset();
  planner.script = answers(STORY_GOOD); chat.script = answers(STORY_GOOD);
  const created = await store.createProject({ name: `Routing lanes ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: STORY_BRIEF });
  const sourceSha = directorStorySourceSha(await store.getProjectReadOnly(created.id));
  const story = await (await POST(post({ text: DIRECTOR_DRAFT_BRIEF_TEXT, requestId: randomUUID(), command: { kind: "propose-story", sourceSha, note: STORY_BRIEF } }),
    { params: Promise.resolve({ projectId: created.id }) })).json();
  assert.ok(story.assistantMessage.conversation.story, "precondition: a draft");
  assert.deepEqual(plannerRequests(), [], "the story lane read nothing about the planner");
  assert.deepEqual(story.assistantMessage.conversation.reading.provenance.model, { id: CHAT_MODEL, role: "chat", selection: DIRECTOR_CHAT_MODEL_SELECTION }, "today's story provenance");
  assert.deepEqual(Object.keys(chat.completions[0]).sort(), ["max_tokens", "messages", "model", "response_format", "stream", "temperature"]);
});

test("routing off: exactly today's turn, and nothing at all is asked of the planner", async () => {
  /* Set explicitly: the shipped constant is the activation's, and this pins what "off" still means (the rollback). */
  routing.setDirectorModelRoutingForTests({ mode: "off" });
  chat.script = answers(CHAT_ANSWER); planner.script = answers(PLANNER_ANSWER);
  const { reading, record } = await ask();
  assert.deepEqual(plannerRequests(), [], "not even its health");
  assert.ok(!reached.some((href) => href.includes("8092")), "the residency owner was not read");
  assert.equal(completionsOn(chat), 1);
  assert.deepEqual(Object.keys(chat.completions[0]).sort(), ["max_tokens", "messages", "model", "stream", "temperature"], "the 4B's request is today's");
  assert.equal(chat.completions[0].model, "cockpit-brain");
  assert.deepEqual(record.model, { id: CHAT_MODEL, role: "chat", selection: DIRECTOR_CHAT_MODEL_SELECTION }, "today's provenance, no routing fields");
  assert.equal("modelSelectMs" in reading.timings, false, "today's timings");
  assert.equal(directorModelRouteWords(record), null, "nothing new is shown");
});

test("the RTX 5090 and generic profiles: the 4B always, nothing read about the planner, even with the routing on", async (context) => {
  context.after(() => { process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark"; profiles.resetRuntimePolicyCache(); });
  routing.setDirectorModelRoutingForTests(ON);
  for (const profile of ["rtx5090", "generic-nvidia"]) {
    process.env.COCKPIT_HARDWARE_PROFILE = profile; profiles.resetRuntimePolicyCache();
    chat.script = answers(CHAT_ANSWER); planner.script = answers(PLANNER_ANSWER);
    const { reading, record } = await ask();
    assert.deepEqual(plannerRequests(), [], `${profile}: nothing reached the planner`);
    assert.deepEqual(record.model, { id: CHAT_MODEL, role: "chat", selection: DIRECTOR_CHAT_MODEL_SELECTION }, `${profile}: today's provenance`);
    assert.equal("modelSelectMs" in reading.timings, false);
    assert.deepEqual(Object.keys(chat.completions[0]).sort(), ["max_tokens", "messages", "model", "stream", "temperature"]);
    chat.reset(); planner.reset();
  }
});

test("the first conversation of an empty Film is routed the same way, with its own schema and limit", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  planner.script = answers(JSON.stringify(STARTER));
  const created = await store.createProject({ name: `Routing first ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 120 });
  const body = await (await POST(post({ requestId: randomUUID(), text: "A short film about a keeper's daughter waiting for the tide." }),
    { params: Promise.resolve({ projectId: created.id }) })).json();
  assert.equal(completionsOn(chat), 0);
  const sent = planner.completions[0];
  assert.equal(sent.max_tokens, 700, "the starter's own limit");
  assert.deepEqual(sent.chat_template_kwargs, { enable_thinking: false });
  assert.equal(sent.response_format.type, "json_object");
  assert.ok(sent.response_format.schema.properties.reflection, "the starter's own schema");
  const record = body.assistantMessage.conversation.reading.provenance;
  assert.equal(record.path, "first-conversation");
  assert.equal(record.model.role, "planner");
  assert.deepEqual(body.assistantMessage.conversation.starter.questions, STARTER.questions);
});

test("a story press is routed the same way, and a 35B that goes away hands the call to the 4B inside its 300 s", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  const press = async () => {
    const created = await store.createProject({ name: `Routing story ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
    await store.updateProject(created.id, { brief: STORY_BRIEF });
    const sourceSha = directorStorySourceSha(await store.getProjectReadOnly(created.id));
    return (await (await POST(post({ text: DIRECTOR_DRAFT_BRIEF_TEXT, requestId: randomUUID(), command: { kind: "propose-story", sourceSha, note: STORY_BRIEF } }),
      { params: Promise.resolve({ projectId: created.id }) })).json());
  };
  planner.script = answers(STORY_GOOD);
  const written = await press();
  assert.ok(written.assistantMessage.conversation.story, "precondition: a draft");
  assert.equal(completionsOn(chat), 0);
  assert.equal(planner.completions[0].max_tokens, 2400);
  assert.deepEqual(planner.completions[0].chat_template_kwargs, { enable_thinking: false });
  const record = written.assistantMessage.conversation.reading.provenance;
  assert.equal(record.path, "story");
  assert.deepEqual(record.model.attempts.map(({ purpose, role, outcome }) => [purpose, role, outcome]), [["answer", "planner", "answered"]]);
  chat.reset(); planner.reset();
  planner.script = () => ({ text: STORY_GOOD, crash: true }); chat.script = answers(STORY_GOOD);
  const handed = await press();
  assert.ok(handed.assistantMessage.conversation.story, "the 4B's draft");
  const second = handed.assistantMessage.conversation.reading.provenance;
  assert.equal(second.model.role, "chat");
  assert.deepEqual(second.model.attempts.map(({ purpose, role, outcome }) => [purpose, role, outcome]), [["answer", "planner", "stopped"], ["answer", "chat", "answered"]]);
  assert.deepEqual(second.calls.map(({ purpose, outcome }) => [purpose, outcome]), [["answer", "accepted"]], "one story call, answered");
  assert.deepEqual(chat.completions[0].messages, planner.completions[0].messages);
  assert.deepEqual(chat.completions[0].response_format, planner.completions[0].response_format, "the same schema");
});

test("the Editor's proposal is routed the same way: the 35B proposes, or the 4B within what remains of its 180 s", async () => {
  routing.setDirectorModelRoutingForTests(ON);
  const source = (id, shotId) => ({ id, shotId, kind: "video", label: `Shot ${shotId}`, hasAudio: true, ref: { filename: `${id}.mp4`, subfolder: "video", type: "output" },
    clipRunId: `${id}-run`, sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
  const sequence = { version: 1, id: "seq", name: "Tide", fps: 24, width: 1920, height: 1080, sources: [source("source1", "1")],
    tracks: [{ id: "v1", kind: "video", order: 0, label: "v1", muted: false, solo: false, locked: false, gain: 1 }],
    instances: [{ id: "picture", sourceId: "source1", trackId: "v1", startFrame: 0, inFrame: 0, outFrame: 144, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 }] };
  const reading = { editor: null, sequence, expected: "b".repeat(64), sources: [], plan: pureEdit.planEditSequence(sequence) };
  const calls = [];
  const deps = { read: async () => reading, contextTokens: async () => 16_384, countTokens: async () => 1000,
    brain: async (messages, options) => { calls.push(options); return brainChat(messages, options); },
    pass: (_input, { brain }) => ({ id: "editor-pass", chat: brain, finish: () => {} }) };
  const input = { projectId: "project", requestId: "r", userMessageId: "u", messageId: "m", text: "Which clip should I trim first?" };
  const clarify = JSON.stringify({ reply: "Which clip do you mean?", commands: null });
  planner.script = answers(clarify);
  const proposed = await editor.proposeDirectorEditSequence(input, deps);
  assert.equal(proposed.text.startsWith("Which clip do you mean?"), true);
  assert.equal(planner.completions[0].max_tokens, 1400); assert.equal(planner.completions[0].temperature, 0.1);
  assert.deepEqual(planner.completions[0].chat_template_kwargs, { enable_thinking: false });
  assert.equal(proposed.reading.provenance.path, "editor");
  assert.equal(proposed.reading.provenance.model.role, "planner");
  assert.deepEqual(proposed.reading.provenance.operation, { kind: "edit", maxTokens: 1400 });
  chat.reset(); planner.reset(); calls.length = 0;
  planner.script = () => ({ text: clarify, crash: true }); chat.script = answers(clarify);
  const handed = await editor.proposeDirectorEditSequence(input, deps);
  assert.equal(handed.reading.provenance.model.role, "chat");
  assert.deepEqual(calls.map((options) => options.role), ["planner", "chat"]);
  assert.ok(calls[1].timeoutMs < 180_000 && calls[1].timeoutMs > 170_000, `the 4B had what remained of 180 s (${calls[1].timeoutMs})`);
  assert.deepEqual(chat.completions[0].response_format, planner.completions[0].response_format);
  /* Off: exactly as before, and no provenance on the reading. */
  routing.setDirectorModelRoutingForTests({ mode: "off" });
  chat.reset(); planner.reset(); calls.length = 0; chat.script = answers(clarify);
  const off = await editor.proposeDirectorEditSequence(input, deps);
  assert.equal(off.reading.provenance, undefined);
  assert.deepEqual(plannerRequests(), []);
  assert.equal(calls[0].role, "chat");
  /* On, but not for the Editor's lane: exactly as off. */
  routing.setDirectorModelRoutingForTests({ mode: "on", lanes: ["general", "first-conversation"] });
  chat.reset(); planner.reset(); calls.length = 0; chat.script = answers(clarify);
  const unlisted = await editor.proposeDirectorEditSequence(input, deps);
  assert.equal(unlisted.reading.provenance, undefined, "the Editor lane is not listed");
  assert.deepEqual(plannerRequests(), []);
  assert.deepEqual(calls.map((options) => options.role), ["chat"]);
});

/*
 * THE EDITOR'S LANE AS SHIPPED (unit C2E, 2026-11-25). Nothing here overrides the routing's mode or lanes: the Editor's
 * proposal is routed by the shipped constants and the real residency owner, as on the Spark. What the 35B changes is the
 * endpoint only; the whole timeline it reads, the draft's compile and whole-sequence validation, the artist's review,
 * the turn's own 180 s bound, the give-way to planner work and to the guardian, and the single 4B fallback are the
 * existing owners', each held below with the 35B answering.
 */
const editSource = (n) => ({ id: `source${n}`, shotId: String(n), kind: "video", label: `Shot ${n}`, hasAudio: true, ref: { filename: `source${n}.mp4`, subfolder: "video", type: "output" },
  clipRunId: `source${n}-run`, sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const editInstance = (id, n, trackId) => ({ id, sourceId: `source${n}`, trackId, startFrame: (n - 1) * 144, inFrame: 0, outFrame: 144,
  holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 });
/** Six Shots cut end to end, picture on V1 and each one's sound on A1: a timeline a local edit touches one row of. */
const editTimeline = () => ({ version: 1, id: "seq", name: "Tide", fps: 24, width: 1920, height: 1080, sources: [1, 2, 3, 4, 5, 6].map(editSource),
  tracks: [{ id: "v1", kind: "video", order: 0, label: "V1 · Picture", muted: false, solo: false, locked: false, gain: 1 },
    { id: "a1", kind: "audio", order: 0, label: "A1 · Clip sound", muted: false, solo: false, locked: false, gain: 1 }],
  instances: [1, 2, 3, 4, 5, 6].flatMap((n) => [editInstance(`picture${n}`, n, "v1"), editInstance(`sound${n}`, n, "a1")]) });
function editorTurn(sequence = editTimeline()) {
  const state = { executions: [], finishes: [], brainCalls: [] };
  const deps = { read: async () => ({ editor: null, sequence, expected: "b".repeat(64), sources: [], plan: pureEdit.planEditSequence(sequence) }),
    contextTokens: async () => 16_384, countTokens: async () => 1000,
    brain: (messages, options) => { state.brainCalls.push(options); return brainChat(messages, options); },
    execute: async (...args) => { state.executions.push(args); throw new Error("a proposal reached the edit owner"); },
    pass: (_input, { brain }) => ({ id: "editor-pass", chat: brain, finish: (value) => state.finishes.push(value) }) };
  return { sequence, state, deps };
}
const editAsk = (text = "Turn shot 3's clip sound down to half.") => ({ projectId: "project", requestId: `edit-${randomUUID()}`, userMessageId: "artist-request", messageId: "proposal-message", text });
const editReply = (commands, reply = "Shot 3's clip sound at half.") => JSON.stringify({ reply, commands });
const HALF_SOUND = [{ kind: "update", instanceId: "sound3", patch: { gain: 0.5 } }];
const sentTimeline = (body) => JSON.parse(body.messages.at(-1).content.split("Current sequence:\n")[1].split("\n\nArtist request:\n")[0]);

test("as shipped, the Editor's proposal is the 35B's when it is loaded and idle: the whole timeline, thinking off, its own limit and bound, and only a review", async () => {
  routing.setDirectorModelRoutingForTests(null);
  assert.ok(DIRECTOR_MODEL_ROUTING_LANES.includes("editor"), "the Editor's lane ships listed");
  const { sequence, state, deps } = editorTurn();
  planner.script = answers(editReply(HALF_SOUND)); chat.script = answers(editReply(null, "unused"));
  const result = await editor.proposeDirectorEditSequence(editAsk(), deps);
  assert.equal(completionsOn(chat), 0, "the 4B was not asked");
  assert.equal(planner.completions.length, 1);
  const sent = planner.completions[0];
  assert.deepEqual(sent.chat_template_kwargs, { enable_thinking: false });
  assert.equal(sent.max_tokens, 1400, "the proposal's own limit");
  assert.equal(sent.temperature, 0.1);
  assert.deepEqual(state.brainCalls.map((options) => [options.role, options.timeoutMs]), [["planner", 180_000]], "the proposal's own 180 s bound, not a longer one");
  /* NO OMISSION: the 35B reads every source, track and instance of the current timeline, and may name any of them. */
  const timeline = sentTimeline(sent);
  assert.deepEqual(timeline.sources.map((row) => row[0]), sequence.sources.map((row) => row.id));
  assert.deepEqual(timeline.tracks.map((row) => row[0]), sequence.tracks.map((row) => row.id));
  const idAt = timeline.instanceColumns.indexOf("id");
  assert.deepEqual(timeline.instanceGroups.flatMap((group) => group.rows.map((row) => row[idAt])).sort(), sequence.instances.map((row) => row.id).sort(), "every instance");
  for (const row of sequence.instances) assert.ok(JSON.stringify(sent.response_format).includes(`"${row.id}"`), `the schema allows ${row.id}`);
  /* A review, never a write. */
  assert.deepEqual(result.editSequenceReview.commands, [{ kind: "update", instanceId: "sound3", patch: { gain: 0.5 } }]);
  assert.match(result.text, /Review the exact changes below, then confirm to apply this version\. No edit has been saved\./);
  assert.equal(state.executions.length, 0, "nothing reached the edit owner");
  const record = result.reading.provenance;
  assert.equal(record.path, "editor");
  assert.deepEqual(record.operation, { kind: "edit", maxTokens: 1400 });
  assert.equal(record.model.role, "planner");
  assert.equal(record.model.selection.basis, "planner-idle");
  assert.deepEqual(record.model.attempts.map(({ role, outcome }) => [role, outcome]), [["planner", "answered"]]);
  assert.equal(plannerTurnsInFlight(), 0, "the proposal left the planner");
});

test("validation is unchanged on the 35B: a draft the whole timeline refuses is refused, as on the 4B, and no other model is asked", async () => {
  /* editor2 (2026-11-27): a draft the shared APPLY refuses is said in the server's plain words (no throw, nothing applied);
     a draft the compile refuses still throws in the compile's own words. */
  const drafts = [
    [[{ kind: "move", instanceId: "picture2", start: { value: 0, unit: "frames" } }], /cannot be done: it would make .* overlap the clip beside it/, "collision"],
    [[{ kind: "update", instanceId: "v1", patch: { gain: 0.5 } }], /Choose an existing instance, not a track ID/, null],
    [[{ kind: "split", instanceId: "picture3", at: { value: 72, unit: "frames" } }], /cannot be done: it asks .* for frames or a length/, "invalid-range"],
  ];
  for (const [commands, refusal, code] of drafts) {
    for (const lane of ["35B", "4B"]) {
      routing.setDirectorModelRoutingForTests(lane === "35B" ? null : { mode: "off" });
      planner.script = answers(editReply(commands)); chat.script = answers(editReply(commands));
      const { state, deps } = editorTurn();
      if (code) {
        const result = await editor.proposeDirectorEditSequence(editAsk("Fix shot 2 and shot 3."), deps);
        assert.equal(result.editSequenceReview, null);
        assert.match(result.text, refusal, `${lane}: ${JSON.stringify(commands)}`);
        assert.ok(result.reading.validation.some((line) => line.startsWith(`apply-refused: ${code}:`)));
        assert.equal(state.finishes.at(-1).status, "thin");
      } else {
        await assert.rejects(editor.proposeDirectorEditSequence(editAsk("Fix shot 2 and shot 3."), deps), refusal, `${lane}: ${JSON.stringify(commands)}`);
        assert.equal(state.finishes.at(-1).status, "failed");
      }
      assert.equal(lane === "35B" ? planner.completions.length : completionsOn(chat), 1, `${lane} proposed`);
      assert.equal(lane === "35B" ? completionsOn(chat) : planner.completions.length, 0, `${lane}: a refused draft is not handed to another model`);
      assert.equal(state.executions.length, 0);
      chat.reset(); planner.reset();
    }
  }
});

test("explicit review is still required: the 35B's proposal is applied only by the artist's recorded confirmation of that exact review, once", async () => {
  routing.setDirectorModelRoutingForTests(null);
  planner.script = answers(editReply(HALF_SOUND));
  const { deps } = editorTurn();
  const shown = (await editor.proposeDirectorEditSequence(editAsk(), deps)).editSequenceReview;
  assert.equal(planner.completions.length, 1, "precondition: the 35B proposed");
  const binding = { messageId: shown.messageId, sourceSha256: shown.sourceSha256 };
  const proposed = shown.commands.reduce((value, command) => pureEdit.applyEditSequenceCommand(value, command), shown.sequence);
  const confirm = async (text, { binding: bound = binding, recorded = true } = {}) => {
    const writes = [];
    const rows = [{ id: shown.messageId, role: "assistant", text: "Proposed edit.", conversation: { editSequenceReview: shown } }, ...(recorded ? [{ id: "confirmation", role: "user", text }] : [])];
    const run = editor.executeDirectorEditSequenceReview({ projectId: "project", requestId: "confirmation-request", userMessageId: "confirmation",
      command: { kind: "apply-edit-sequence-review", reviewMessageId: shown.messageId, sourceSha256: bound.sourceSha256 } },
    { messages: async () => rows, request: () => ({ input: { requestId: "confirmation-request", text, editSequenceReview: bound } }),
      execute: async (projectId, payload) => { writes.push(payload); return { sequence: proposed, replayed: false, editor: { requests: [{ id: payload.requestId, entryId: "applied" }] } }; } });
    return { run, writes };
  };
  for (const [text, options] of [["Maybe later", {}], ["Yes, but lower it more", {}], ["Yes", { recorded: false }], ["Yes", { binding: { ...binding, sourceSha256: "f".repeat(64) } }]]) {
    const { run, writes } = await confirm(text, options);
    await assert.rejects(run, Error, `${text} ${JSON.stringify(options)}`);
    assert.equal(writes.length, 0, "no confirmation, no write");
  }
  const { run, writes } = await confirm("Yes, apply this edit.");
  const applied = await run;
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].commands, shown.commands, "exactly the reviewed commands");
  assert.equal(writes[0].expected, shown.expected, "against the reviewed sequence");
  assert.equal(applied.editSequenceApplied.sourceSha256, shown.sourceSha256);
  assert.equal(completionsOn(chat) + planner.completions.length, 1, "confirming asked no model");
});

test("cancellation: the proposal's own bound ends the 35B's call, and no other model is asked", async () => {
  routing.setDirectorModelRoutingForTests(null);
  planner.script = () => ({ text: editReply(HALF_SOUND), hold: true }); chat.script = answers(editReply(HALF_SOUND));
  const { state, deps } = editorTurn();
  /* The 180 s bound, run short: the call's own timeout, as the client reports it (504). Only the bound's length differs. */
  deps.brain = (messages, options) => { state.brainCalls.push(options); return brainChat(messages, { ...options, timeoutMs: 60 }); };
  /* The client's timeout is an unreferenced timer (AbortSignal.timeout); the server's own handles keep a process alive. */
  const alive = setInterval(() => {}, 1_000);
  try {
    await assert.rejects(editor.proposeDirectorEditSequence(editAsk(), deps), /did not answer within 60ms/);
  } finally {
    clearInterval(alive);
  }
  assert.ok(planner.events.includes("abort:1"), "the 35B's call was ended");
  assert.equal(completionsOn(chat), 0, "a turn ended by its own bound is not handed to the 4B");
  assert.deepEqual(state.brainCalls.map((options) => options.role), ["planner"]);
  assert.equal(state.finishes.at(-1).status, "failed");
  assert.equal(state.executions.length, 0);
});

test("preemption: planner work or the guardian's release mid-proposal makes the 35B give way at once, and the 4B proposes once inside what remains of 180 s", async () => {
  routing.setDirectorModelRoutingForTests(null);
  const PASS = "the planning pass's own prompt";
  for (const [interrupt, cause, outcome] of [
    [() => brainChatResult([{ role: "user", content: PASS }], { role: "planner", thinking: false, maxTokens: 50 }), "planning-work", "gave-way"],
    [() => { const release = holdPlannerForStop("released", "The planner brain was released for a clip."); return Promise.resolve().then(release); }, "released", "stopped"],
  ]) {
    planner.script = (sent) => sent.messages.at(-1).content === PASS ? { text: "the pass's answer" } : { text: editReply(HALF_SOUND), hold: true };
    chat.script = answers(editReply(HALF_SOUND));
    const { state, deps } = editorTurn();
    const proposing = editor.proposeDirectorEditSequence(editAsk(), deps);
    await until(() => planner.events.includes("start:1"), "the 35B to be proposing");
    const other = interrupt();
    assert.ok(planner.events.includes("abort:1"), `${cause}: the 35B gave way at once`);
    assert.ok(!planner.events.includes("arrive:2"), `${cause}: before anything else reached the planner`);
    await other;
    const result = await proposing;
    assert.deepEqual(result.editSequenceReview.commands, HALF_SOUND.map((row) => ({ ...row })), `${cause}: the 4B's proposal, validated the same way`);
    assert.equal(completionsOn(chat), 1, `${cause}: the 4B proposed once`);
    assert.deepEqual(chat.completions[0].messages, planner.completions[0].messages, `${cause}: the same whole timeline`);
    assert.deepEqual(chat.completions[0].response_format, planner.completions[0].response_format);
    assert.deepEqual(result.reading.provenance.model.attempts.map(({ role, outcome: done, cause: why }) => [role, done, why]), [["planner", outcome, cause], ["chat", "answered", undefined]]);
    const fallback = state.brainCalls[1];
    assert.ok(fallback.role === "chat" && fallback.timeoutMs < 180_000 && fallback.timeoutMs > 170_000, `${cause}: the 4B had what remained of 180 s (${fallback.timeoutMs})`);
    assert.equal(state.executions.length, 0);
    chat.reset(); planner.reset();
  }
});

test("eligibility: a planning pass queued, or a render on the ledger, sends the Editor's proposal to the 4B and the planner is not asked", async () => {
  routing.setDirectorModelRoutingForTests(null);
  const other = await store.createProject({ name: `Editor elsewhere ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const job = planningJobs.createPlanningJob({ projectId: other.id, stage: "film-notes", key: "", inputsSha: "c".repeat(64), passVersion: "film-notes@4", fresh: true });
  try {
    chat.script = answers(editReply(HALF_SOUND)); planner.script = answers(editReply(HALF_SOUND));
    const queued = await editor.proposeDirectorEditSequence(editAsk(), editorTurn().deps);
    assert.deepEqual(plannerRequests(), [], "a queued pass: nothing reached the planner");
    assert.equal(queued.reading.provenance.model.selection.basis, "planning-pass");
    assert.equal(completionsOn(chat), 1);
  } finally {
    planningJobs.cancelPlanningJob(job.id);
  }
  chat.reset(); planner.reset();
  residency.setPlannerResidencyForTests({ ...TRIPWIRES, activeLedgerJobs: () => [{ kind: "render-stage", jobClass: "gpu", resourceType: null, payload: {} }] });
  chat.script = answers(editReply(HALF_SOUND)); planner.script = answers(editReply(HALF_SOUND));
  const rendering = await editor.proposeDirectorEditSequence(editAsk(), editorTurn().deps);
  assert.deepEqual(plannerRequests(), [], "a render: nothing reached the planner");
  assert.equal(rendering.reading.provenance.model.selection.basis, "renders");
  assert.deepEqual(rendering.reading.provenance.model.attempts.map(({ role, outcome }) => [role, outcome]), [["chat", "answered"]]);
});

test("a single fallback: when the 4B in the 35B's place fails too, the proposal fails, with no third call", async () => {
  routing.setDirectorModelRoutingForTests(null);
  planner.script = () => ({ text: editReply(HALF_SOUND), crash: true }); chat.script = () => ({ text: editReply(HALF_SOUND), crash: true });
  const { state, deps } = editorTurn();
  await assert.rejects(editor.proposeDirectorEditSequence(editAsk(), deps));
  assert.deepEqual(state.brainCalls.map((options) => options.role), ["planner", "chat"], "the 35B, then the 4B once");
  assert.equal(planner.completions.length, 1);
  assert.equal(completionsOn(chat), 1);
  assert.equal(state.finishes.at(-1).status, "failed");
  assert.equal(state.executions.length, 0);
});

/*
 * E3 (2026-11-26, round 3): a validated proposal that misses what the request certainly asks is refused precisely, with
 * the routing exactly C2E's: one proposal call on the turn's model, its single 4B fallback, no repair on any lane.
 */
const TRACK_HALF = [{ kind: "track-settings", trackId: "a1", patch: { gain: 0.5 } }];

test("E3: on the 35B lane an incomplete proposal is refused precisely with one call, and the 4B is not asked", async () => {
  routing.setDirectorModelRoutingForTests(null);
  planner.script = answers(editReply(TRACK_HALF)); chat.script = answers(editReply(HALF_SOUND));
  const { state, deps } = editorTurn();
  const result = await editor.proposeDirectorEditSequence(editAsk(), deps);
  assert.equal(planner.completions.length, 1, "one proposal call");
  assert.equal(completionsOn(chat), 0);
  assert.equal(result.editSequenceReview, null);
  assert.match(result.text, /^I did not offer the edit I drafted, because it does not do what you asked\. “Turn shot 3's clip sound down to half”: Shot 3 is not changed in level\..*The nearest valid edit, which I did not offer: Change A1 · Clip sound: gain 0\.5\./s);
  assert.deepEqual(result.reading.provenance.model.attempts.map(({ purpose, role, outcome }) => [purpose ?? null, role, outcome]), [[null, "planner", "answered"]]);
  assert.deepEqual(state.brainCalls.map((options) => [options.role, options.timeoutMs]), [["planner", 180_000]]);
  assert.equal(state.executions.length, 0);
});

test("E3: a turn that fell back to the 4B keeps its single fallback, is not repaired, and is refused precisely", async () => {
  routing.setDirectorModelRoutingForTests(null);
  planner.script = () => ({ text: editReply(TRACK_HALF), crash: true });
  chat.script = answers(editReply(TRACK_HALF));
  const { state, deps } = editorTurn();
  const result = await editor.proposeDirectorEditSequence(editAsk(), deps);
  assert.deepEqual(state.brainCalls.map((options) => options.role), ["planner", "chat"], "the 35B and its one 4B fallback, as C2E");
  assert.equal(planner.completions.length, 1, "never back to the 35B");
  assert.equal(result.editSequenceReview, null);
  assert.match(result.text, /^I did not offer the edit I drafted, because it does not do what you asked\. “Turn shot 3's clip sound down to half”: Shot 3 is not changed in level\./);
  assert.equal(result.reading.provenance.delivery.delivered, false);
  assert.deepEqual(result.reading.provenance.delivery.withheldBy, ["request-incomplete"]);
  assert.equal(state.executions.length, 0);
});

test("through the route, the ledger says what ran and what it did: the 35B's or the 4B's proposal, a clarification, or a fixed reply with no model", async () => {
  routing.setDirectorModelRoutingForTests(null);
  const project = await store.createProject({ name: `Editor evidence ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  await store.commitProjectEditSequence({ projectId: project.id, expected: projectEditSequenceExpected(project), requestId: randomUUID(), payloadSha256: "a".repeat(64),
    change: { action: "create", sequence: editTimeline() }, recheckBytes: async () => {} });
  const turn = async (text) => {
    const response = await POST(post({ requestId: randomUUID(), text }), { params: Promise.resolve({ projectId: project.id }) });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    const row = cockpitDb().prepare("SELECT evidence_json FROM director_ledger WHERE id=?").get(body.assistantMessage.id);
    /* The ledger leads every chat row with its evidence-epoch marker; the turn's own lines follow it. */
    return { message: body.assistantMessage, evidence: JSON.parse(row.evidence_json).filter((line) => !line.startsWith("director evidence epoch:")) };
  };
  const ASK = "Lower shot 3's clip audio to half.";
  const PROPOSED = "proposed closed source-bound sequence commands; shared pure parser/plan validated; no edit applied.";
  planner.script = answers(editReply(HALF_SOUND)); chat.script = answers(editReply(HALF_SOUND));
  const on35b = await turn(ASK);
  assert.ok(on35b.message.conversation.editSequenceReview, "precondition: a proposal");
  assert.equal(on35b.message.conversation.reading.provenance.model.role, "planner");
  assert.deepEqual(on35b.evidence, [`The 35B planner ${PROPOSED}`]);
  chat.reset(); planner.reset();
  planner.up = false; chat.script = answers(editReply(HALF_SOUND));
  const on4b = await turn(ASK);
  assert.equal(on4b.message.conversation.reading.provenance.model.role, "chat", "precondition: the 35B not loaded, the 4B proposed");
  assert.deepEqual(on4b.evidence, [`The conversational 4B ${PROPOSED}`]);
  chat.reset(); planner.reset();
  planner.script = answers(editReply(null, "Which of the clips do you mean?"));
  const asked = await turn(ASK);
  assert.equal(asked.message.conversation.editSequenceReview, undefined, "precondition: a clarification, no proposal");
  assert.deepEqual(asked.evidence, ["The 35B planner replied without proposing commands (a clarification); no edit applied."]);
  chat.reset(); planner.reset();
  const fixed = await turn("Reverse shot 3.");
  assert.equal(fixed.message.conversation.reading.modelInvoked, false, "precondition: the fixed unsupported-edit reply");
  assert.deepEqual(fixed.evidence, ["A fixed reply from the Editor's own capabilities: no model ran and no commands were proposed; no edit applied."]);
  assert.equal(completionsOn(chat) + planner.completions.length, 0, "the fixed reply asked no model");
});

/*
 * E4 (1), through the route (owner, 2026-11-26): the client binds the latest unapplied card to every turn, as it always
 * has; a bare "yes" after a later reply re-presents that card (its exact review and hash) and applies nothing; the next
 * "yes" answers the card now shown and applies exactly it; naming it applies it at once; the card's own button too.
 */
test("E4 (1) through the route: a bare yes after a refusal shows the earlier card again and applies nothing; the next yes goes to apply exactly it; naming it shows it again; the press applies", async () => {
  routing.setDirectorModelRoutingForTests(null);
  chat.reset(); planner.reset();
  chat.script = answers(editReply(null, "The 4B is not meant to answer here."));
  const { currentEditSequence } = await import("@/lib/projects/edit-sequence-state");
  const gainOf = async (projectId, id) => currentEditSequence((await store.getProject(projectId)).editor).instances.find((row) => row.id === id).gain;
  /* This sandbox holds no source media, so an application reaches the Editor's own write and stops at its byte check
     ("Source Artifact is unavailable."): that is the proof the confirmation was accepted for exactly this review; the
     write itself is covered with a recorded owner in director-edit-confirmation-turns.test.mjs. */
  const APPLY_REACHED = /Source Artifact is unavailable/;
  const open = async () => {
    const project = await store.createProject({ name: `Editor confirmation ${randomUUID()}`, kind: "visual", castPolicy: "none" });
    await store.commitProjectEditSequence({ projectId: project.id, expected: projectEditSequenceExpected(project), requestId: randomUUID(), payloadSha256: "a".repeat(64),
      change: { action: "create", sequence: editTimeline() }, recheckBytes: async () => {} });
    const say = async (text, extra = {}) => {
      const response = await POST(post({ requestId: randomUUID(), text, ...extra }), { params: Promise.resolve({ projectId: project.id }) });
      return { status: response.status, body: await response.json() };
    };
    planner.script = answers(editReply(HALF_SOUND));
    const first = await say("Lower shot 3's clip audio to half.");
    const review = first.body.assistantMessage.conversation.editSequenceReview;
    assert.ok(review, `precondition: a proposal: ${first.body.assistantMessage.text}`);
    const bind = { editSequenceReview: { messageId: review.messageId, sourceSha256: review.sourceSha256 } };
    planner.script = answers(editReply(TRACK_HALF));
    const refused = await say("Lower shot 4's clip audio to half.", bind);
    assert.equal(refused.body.assistantMessage.conversation.editSequenceReview, undefined, "precondition: the new edit was refused");
    return { project, say, review, bind };
  };
  const one = await open();
  const again = await one.say("Yes", one.bind);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.deepEqual(again.body.assistantMessage.conversation.editSequenceReview, one.review, "the same card, the same exact hash");
  assert.equal(again.body.assistantMessage.conversation.editSequenceApplied, undefined);
  assert.match(again.body.assistantMessage.text, /did not apply the earlier edit proposal/);
  assert.equal(await gainOf(one.project.id, "sound3"), 1, "nothing written");
  const answered = await one.say("Yes", one.bind);
  assert.match(answered.body.error ?? "", APPLY_REACHED, "the card now shown is the one answered: it goes to apply");
  const two = await open();
  const named = await two.say("Yes, apply the earlier proposal.", two.bind);
  assert.equal(named.status, 200, JSON.stringify(named.body));
  assert.deepEqual(named.body.assistantMessage.conversation.editSequenceReview, two.review, "naming a card shows the bound card again (review MEDIUM)");
  assert.match(named.body.assistantMessage.text, /words cannot tell me which card you mean/);
  assert.equal(await gainOf(two.project.id, "sound3"), 1, "nothing written");
  const three = await open();
  const pressed = await three.say("Yes", { ...three.bind, command: { kind: "apply-edit-sequence-review", reviewMessageId: three.review.messageId, sourceSha256: three.review.sourceSha256 } });
  assert.match(pressed.body.error ?? "", APPLY_REACHED, "the card's own button goes to apply");
  assert.equal(completionsOn(chat), 0, "no confirmation asked a model");
  /* Review E4b rule 1: a turn with its own operation or question that mentions an earlier edit goes the normal route,
     with the same card bound; it is never answered by showing the bound card again. */
  for (const text of ["Undo the previous edit.", "Make the previous change a one-second fade instead.", "What did the earlier edit change?",
    "Trim shot 5 the same way as the edit above.", "Fade out shot 3 like the original proposal but over one second.", "Can you redo the previous edit on shot 4 too?"]) {
    const four = await open();
    planner.script = answers(editReply(null, "Which edit do you mean?")); chat.script = answers(editReply(null, "Which edit do you mean?"));
    const before = planner.completions.length + completionsOn(chat);
    const own = await four.say(text, four.bind);
    const message = own.body.assistantMessage;
    assert.doesNotMatch(message?.text ?? own.body.error ?? "", /words cannot tell me which card you mean|did not apply the earlier edit proposal/, `${text}: not shown the bound card again`);
    assert.notDeepEqual(message?.conversation?.editSequenceReview, four.review, `${text}: the bound card is not re-presented`);
    assert.equal(await gainOf(four.project.id, "sound3"), 1, `${text}: nothing written`);
    if (text !== "Can you redo the previous edit on shot 4 too?") assert.ok(planner.completions.length + completionsOn(chat) > before, `${text}: the Editor's proposal path ran`);
  }
});

/*
 * FACTS AND PERMISSIONS DO NOT DEPEND ON THE MODEL. The same turn (the same project, history and words) is answered once
 * with each model chosen. Each model is sent byte-identical messages, so the pack, the records it carries, its
 * instructions and the operations it names are the same; the provenance's context is the same; and an answer that
 * names a setting the project does not have is withheld by the same checks on both.
 */
test("the same turn routed to either model reads the same pack, records and validators, and is offered the same operations", async () => {
  const f = await built();
  const project = await store.getProjectReadOnly(f.id);
  const deps = (role, extra = {}) => ({ health: async () => true, contextTokens: async () => 16_384,
    countTokens: async (messages) => Math.ceil(messages.map((row) => row.content).join("\n").length / 4),
    brain: brainChat, startPass: memoryPass, listCharacters: async () => [], staleSketchPanelIds: async () => [], ...extra,
    selectModel: async () => ({ role, basis: role === "planner" ? "planner-idle" : "planner-not-loaded", reason: "fixture" }) });
  const INVENTED = "Use the Stillness preset with holdFrames: 3 on the opening.";
  planner.script = answers(INVENTED); chat.script = answers(INVENTED);
  const general = { project, text: "Suggest how the first shot should open.", focusShot: null, turns: [], fieldSummary: "fields" };
  const onPlanner = await answerDirectorConversation(general, deps("planner")), onChat = await answerDirectorConversation(general, deps("chat"));
  assert.equal(planner.completions.length, 1); assert.equal(chat.completions.length, 1);
  assert.deepEqual(planner.completions[0].messages, chat.completions[0].messages, "the same pack, word for word: its records, instructions and operations");
  for (const key of ["max_tokens", "temperature", "stream"]) assert.equal(planner.completions[0][key], chat.completions[0][key], key);
  const a = onPlanner.reading.provenance, b = onChat.reading.provenance;
  assert.deepEqual(a.context, b.context, "the same records, versions, shas and sections");
  assert.deepEqual(a.operation, b.operation, "the same per-operation budget");
  assert.equal(onPlanner.source, "withheld"); assert.equal(onChat.source, "withheld");
  assert.deepEqual(onPlanner.reading.validation, onChat.reading.validation, "the same checks withheld both");
  assert.deepEqual(a.delivery.withheldBy, b.delivery.withheldBy);
  assert.equal(onPlanner.text, onChat.text, "the same records shown instead");
  assert.deepEqual([a.model.role, b.model.role], ["planner", "chat"], "only the model differs");

  /* The first conversation: the same messages and the same schema, so the same next steps may be offered. */
  chat.reset(); planner.reset();
  const empty = await store.createProject({ name: `Routing first same ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 120 });
  const fresh = await store.getProjectReadOnly(empty.id);
  planner.script = answers(JSON.stringify(STARTER)); chat.script = answers(JSON.stringify(STARTER));
  const idea = { project: fresh, text: "A short film about the tide.", focusShot: null, turns: [], fieldSummary: "fields" };
  const p = await answerDirectorConversation(idea, deps("planner", { listLocations: async () => [] }));
  const c = await answerDirectorConversation(idea, deps("chat", { listLocations: async () => [] }));
  assert.equal(p.reading.provenance.path, "first-conversation");
  assert.deepEqual(planner.completions[0].messages, chat.completions[0].messages);
  assert.deepEqual(planner.completions[0].response_format, chat.completions[0].response_format, "the same allowed next steps");
  assert.deepEqual(p.starter, c.starter, "the same structured reply from the same answer");
});

/* A Room Pass that keeps its calls in memory, for the owner-level comparison above. */
function memoryPass(input, deps) {
  return { id: `pass-${randomUUID()}`, pass: input.pass, projectId: input.projectId, calls: [], attempt: () => {}, finish: () => {},
    chat: (messages, options) => deps.brain(messages, options) };
}
