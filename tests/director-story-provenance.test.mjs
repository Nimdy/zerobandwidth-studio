/**
 * A STORY PRESS RECORDS WHERE ITS ANSWER CAME FROM (2026-11-24).
 *
 * The live Director evaluation on deploy 198 found the two story presses, three calls to the 4B with one repair, the only
 * model answers with no reading and no provenance; every other model answer had both (22 of 22). The owner requires it
 * on every model-written answer: which model and why, latency, tokens, and whether it was shown or withheld, without
 * showing the artist anything private. The same run found provenance's `firstWordMs` counting the wait for the 4B's
 * capacity while the answer deadline's does not; provenance now names the wait and the first word after it apart.
 *
 * Driven through the real route with the brain faked at its HTTP boundary by a llama-server that streams, reports its
 * model, counts tokens and holds a slot (tests/fake-llama-slots.mjs), on the Spark's one-slot cap.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fakeLlamaServer, fresh, until } from "./fake-llama-slots.mjs";

process.env.BRAIN_URL = "http://chat.test";
/* The Spark's pin: the 4B is capped at its one slot only there (`brainSlotCapped`), so a second caller waits for capacity. */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const BRIEF = "A keeper's daughter rows out from Gull Point Light at dawn to the Grey Wreck on the sandbar, and waits for the tide.";
const REPAIRED_BRIEF = "A ferryman crosses from Gull Point Light to the Grey Wreck at dusk and turns back.";
const STORY = (outline) => JSON.stringify({ title: "Low Tide", outline, characters: [],
  locations: [{ name: "Gull Point Light", description: "A white lighthouse on a rocky point." }, { name: "Grey Wreck", description: "A wreck on the sandbar." }] });
const GOOD = STORY("She rows from Gull Point Light to the Grey Wreck at dawn and waits there as the tide turns.");
/* An outline that names neither place: the owner's check refuses it, and the writer is asked once more. */
const UNGROUNDED = STORY("She rows out at dawn and waits for the tide.");
const GENERAL_REPLY = "Keep the opening wide and let her walk into it.";
const MODEL = "Qwen3-4B-Instruct-2507-Q4_K_M.gguf";

/* `answer` replaces the writer's answer; `completion` makes the completion itself fail ("500", "offline", "timeout"). */
const state = { slowMs: 0, ungrounded: false, answer: null, completion: null };
/** Each completion is named by its last message: the press's note, the owner's repair request, or a general answer's pack. */
function reply(name) {
  if (name === "holder") return "held";
  if (name === BRIEF || name === REPAIRED_BRIEF || name.startsWith("That draft cannot be used yet.")) return state.answer ?? (state.ungrounded || name === REPAIRED_BRIEF ? UNGROUNDED : GOOD);
  return GENERAL_REPLY;
}
const fake = fakeLlamaServer({ slots: 1, propsSlots: 1, held: (name) => name === "holder", reply });
globalThis.fetch = async (url, init = {}) => {
  const href = String(url);
  if (href === "http://127.0.0.1:8188/queue") return Response.json({ queue_running: [], queue_pending: [] });
  if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
  if (new URL(href).pathname === "/health") return Response.json({ status: "ok" });
  if (new URL(href).pathname === "/v1/chat/completions") {
    /* Each completion takes measurable time, so a sum over calls can be told from one call. */
    if (state.slowMs) await new Promise((resolve) => setTimeout(resolve, state.slowMs));
    if (state.completion === "500") return new Response("model exploded", { status: 500 });
    if (state.completion === "offline") throw new TypeError("fetch failed");
    if (state.completion === "timeout") throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  }
  return fake.fetch(url, init);
};
after(() => fake.server.close());

const store = await import("@/lib/projects/store");
const { appendDirectorMessage } = await import("@/lib/projects/director");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
/*
 * This file measures the 4B's own capacity wait. Its fetch answers every /health, the planner's included, so with the
 * DGX routing on a general answer would go to the (faked) 35B and never wait for the 4B's slot. The routed path is
 * covered by director-model-routing*.test.mjs; here the routing is off.
 */
const routing = await import("@/lib/director/model-routing");
routing.setDirectorModelRoutingForTests({ mode: "off" });
after(() => routing.setDirectorModelRoutingForTests(null));
const { GET: roomPasses } = await import("@/app/api/projects/[projectId]/room-passes/route");
const { executeDirectorStoryCommand, directorStoryFailure } = await import("@/lib/director/story-development-server");
const { BrainError } = await import("@/lib/brain/client");
const { roomPassMissing, summarize } = await import("../scripts/director-probes.mjs");
const { directorStorySourceSha } = await import("@/lib/projects/director-story-source");
const { DIRECTOR_DRAFT_BRIEF_TEXT } = await import("@/lib/director/first-conversation");
const { DIRECTOR_CHAT_MODEL_SELECTION } = await import("@/lib/director/answer-provenance");
const { brainChat, brainBudgetSnapshot } = await import("@/lib/brain/client");

const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
async function film(brief) {
  const created = await store.createProject({ name: `Story provenance ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief });
  return { id: created.id, ctx: { params: Promise.resolve({ projectId: created.id }) } };
}
/** The Draft the story press, as the panel posts it: its words, and the propose-story command with the brief as the note. */
async function press(f, note) {
  const sourceSha = directorStorySourceSha(await store.getProjectReadOnly(f.id));
  return { sourceSha, response: POST(post({ text: DIRECTOR_DRAFT_BRIEF_TEXT, requestId: `press-${randomUUID()}`, command: { kind: "propose-story", sourceSha, note } }), f.ctx) };
}

test("a story press's reply carries its reading and provenance: the model and why, the reason, latency and tokens", async () => {
  await fresh(fake.server, brainBudgetSnapshot, 1);
  const f = await film(BRIEF), { sourceSha, response } = await press(f, BRIEF);
  const body = await (await response).json();
  assert.ok(body.assistantMessage.conversation.story, "precondition: a draft was proposed");
  const reading = body.assistantMessage.conversation.reading;
  assert.ok(reading, "the story reply has a reading");
  assert.equal(reading.modelInvoked, true); assert.equal(reading.status, "completed"); assert.equal(reading.stateSourceSha, sourceSha);
  const record = reading.provenance;
  assert.equal(record.path, "story");
  assert.match(record.why, /story proposal \(propose-story\)/);
  assert.deepEqual(record.model, { id: MODEL, role: "chat", selection: DIRECTOR_CHAT_MODEL_SELECTION }, "the endpoint's own model and the rule that chose it");
  assert.deepEqual(record.operation, { kind: "story", maxTokens: 2400 });
  assert.equal(record.context.stateSourceSha, sourceSha);
  assert.ok(record.context.records.some((row) => row.kind === "project" && row.id === f.id));
  for (const field of ["answerMs", "firstWordMs", "inferenceMs", "capacityWaitMs", "firstWordAfterWaitMs"]) assert.equal(typeof record.latency[field], "number", field);
  assert.ok(record.tokens.prompt > 0 && record.tokens.answerPieces > 0, JSON.stringify(record.tokens));
  assert.deepEqual(record.delivery, { delivered: true, withheldBy: [], stoppedBy: null, truncated: null });
  assert.deepEqual(record.calls.map(({ purpose, outcome, why }) => ({ purpose, outcome, why })), [{ purpose: "answer", outcome: "accepted", why: null }]);
  assert.equal(record.calls[0].tokens.prompt, record.tokens.prompt);
});

test("a repaired press records both calls: the first refused and why, the repair accepted, and latency over both", async () => {
  await fresh(fake.server, brainBudgetSnapshot, 1);
  state.slowMs = 40;
  try {
    const f = await film(REPAIRED_BRIEF), { response } = await press(f, REPAIRED_BRIEF);
    const body = await (await response).json();
    assert.ok(body.assistantMessage.conversation.story, "precondition: the repair's draft was proposed");
    assert.equal(fake.server.started.length, 2, "precondition: two calls to the writer");
    const record = body.assistantMessage.conversation.reading.provenance;
    assert.deepEqual(record.calls.map(({ purpose, outcome }) => ({ purpose, outcome })), [{ purpose: "answer", outcome: "refused" }, { purpose: "repair", outcome: "accepted" }]);
    assert.match(record.calls[0].why, /The outline must name every proposed character and location/, "why, in the check's own plain words");
    assert.equal(record.calls[1].why, null);
    const [first, second] = record.calls.map((call) => call.latency.callMs);
    assert.ok(first >= 35 && second >= 35, `each call took its time (${first}, ${second} ms)`);
    assert.ok(Math.abs(record.latency.inferenceMs - (first + second)) <= 2, `inference is both calls (${record.latency.inferenceMs} against ${first} + ${second})`);
    assert.ok(record.latency.answerMs >= record.latency.inferenceMs - 1, "the answer's latency covers both");
    assert.equal(record.tokens.prompt, record.calls[0].tokens.prompt + record.calls[1].tokens.prompt, "tokens summed over the calls");
    assert.equal(record.delivery.delivered, true);
  } finally { state.slowMs = 0; }
});

test("an answer that waited for capacity names the wait apart from its first word, a story press's and a general answer's", async () => {
  /** Holds the 4B's one slot for `ms` while `ask` runs, then lets it go; returns the asked answer's provenance and reading. */
  const behindHolder = async (ask, ms) => {
    await fresh(fake.server, brainBudgetSnapshot, 1);
    const holder = brainChat([{ role: "user", content: "holder" }], { maxTokens: 50 });
    await until(() => fake.server.started.includes("holder"), "the holder to take the slot");
    const answered = ask();
    /* The asked call is waiting in the client for the slot; it waits `ms` more before the holder lets go. */
    await until(() => brainBudgetSnapshot().waiting > 0, "the asked call to wait for capacity", 20_000);
    await new Promise((resolve) => setTimeout(resolve, ms));
    fake.server.release("holder");
    await holder;
    const body = await (await answered).json();
    return { reading: body.assistantMessage.conversation.reading, record: body.assistantMessage.conversation.reading.provenance };
  };
  const story = await film(BRIEF);
  const { record } = await behindHolder(async () => (await press(story, BRIEF)).response, 150);
  assert.equal(record.path, "story");
  const latency = record.latency;
  assert.ok(latency.capacityWaitMs >= 120, `the wait is named (${latency.capacityWaitMs} ms)`);
  assert.ok(latency.firstWordAfterWaitMs < latency.capacityWaitMs, `the first word after the wait leaves the wait out (${latency.firstWordAfterWaitMs} ms)`);
  assert.ok(latency.firstWordMs >= latency.capacityWaitMs, "firstWordMs keeps its old meaning, the wait included");
  assert.equal(record.calls[0].latency.capacityWaitMs, latency.capacityWaitMs);

  const general = await film(BRIEF);
  await store.updateProject(general.id, { treatment: "She rows from the lighthouse to the wreck and waits for the tide." });
  await store.addShot(general.id, { label: "The wreck", prompt: "the wreck" });
  const answer = await behindHolder(() => POST(post({ requestId: randomUUID(), text: "Suggest how the first shot should open.", shotId: null }), general.ctx), 150);
  assert.equal(answer.record.path, "general", "precondition: a general model answer");
  assert.ok(answer.record.latency.capacityWaitMs >= 120, `the general answer's wait is named (${answer.record.latency.capacityWaitMs} ms)`);
  assert.equal(answer.record.latency.firstWordAfterWaitMs, Math.round(answer.reading.answerDeadline.firstWordMs), "the first word after the wait is the deadline's own measure");
  assert.ok(answer.record.latency.firstWordMs >= answer.record.latency.capacityWaitMs, "and firstWordMs still includes the wait");
});

/** Sends the press with the fake's answer or completion overridden; returns the route's status and body. */
async function pressWith(override) {
  await fresh(fake.server, brainBudgetSnapshot, 1);
  Object.assign(state, override);
  try { const f = await film(BRIEF), response = await (await press(f, BRIEF)).response; return { f, status: response.status, body: await response.json() }; }
  finally { Object.assign(state, { ungrounded: false, answer: null, completion: null }); }
}
/** What the app reads back for a reply's Room Pass, as the probe harness reads it. */
async function passesOf(f, passId) {
  return (await (await roomPasses(new Request(`http://sandbox/api?passId=${encodeURIComponent(passId)}`), f.ctx)).json()).passes;
}

test("a story the checks refused after its repair is withheld, and its reply still records both calls and its Room Pass", async () => {
  /* The answer and its repair both come back naming no place. */
  const { f, status, body } = await pressWith({ ungrounded: true });
  assert.ok(!body.assistantMessage.conversation.story, "precondition: no draft was proposed");
  assert.equal(status, 422, "the refusal's status, as before");
  /* Review of cadc719d: the withheld reply lost its Room Pass, so "What the Director read" was gone where it matters most. */
  const passId = body.assistantMessage.roomPassId;
  assert.ok(passId, "the refusal reply names the Room Pass its calls were written to");
  const passes = await passesOf(f, passId);
  assert.ok(passes.length >= 2, `the app reads both calls back from it (${passes.length})`);
  const reading = body.assistantMessage.conversation.reading;
  assert.equal(roomPassMissing(reading, passes), false, "the probe harness does not count it as a missing Room Pass");
  assert.equal(summarize([{ class: "P", expectedPath: "closed-command", stratum: "quiet", clientMs: 1000, source: "system", reply: body.assistantMessage.text, reading,
    missingRoomPass: roomPassMissing(reading, passes), grade: { items: [], claimed: [] } }]).all.missingRoomPass, 0, "nor does its summary");
  const record = body.assistantMessage.conversation.reading.provenance;
  assert.equal(record.path, "story");
  assert.deepEqual(record.calls.map(({ purpose, outcome }) => ({ purpose, outcome })), [{ purpose: "answer", outcome: "refused" }, { purpose: "repair", outcome: "refused" }]);
  assert.deepEqual({ delivered: record.delivery.delivered, withheldBy: record.delivery.withheldBy }, { delivered: false, withheldBy: ["story-format"] });
  assert.equal(body.assistantMessage.text, body.error, "the artist reads the same refusal as before");
});

/*
 * REVIEW OF cadc719d, 2: AN ANSWER THAT CANNOT BE READ LOST ALL ITS PROVENANCE. `extractJson` throws a plain Error (no JSON
 * at all) or a SyntaxError (JSON cut off), and a model error other than offline or a timeout is a BrainError; each was
 * rethrown with no record. Each call is now recorded as failed, with a plain reason, and the artist's words and the
 * status are exactly what they were: the route's fixed sentence for an untyped error, the model error's own for a
 * BrainError, and 409 for both.
 */
test("an answer that cannot be read, or a model error, is recorded as a failed call, with the artist's words and status as before", async () => {
  const cases = [
    { name: "prose", override: { answer: "Here is a quiet story about a keeper's daughter who rows out at dawn." }, text: "The requested action could not be completed.", why: /held no JSON for a story/ },
    { name: "cut-off JSON", override: { answer: '{"title":"Low Tide","outline":"She rows out","characters":[],"locations":[{"name":"Gull Point Light","description":"A white lighthouse."}' },
      text: "The requested action could not be completed.", why: /cut off or malformed/ },
    { name: "a 500 from the model", override: { completion: "500" }, text: "Brain error 500: model exploded", why: /call to the model failed/ },
  ];
  for (const { name, override, text, why } of cases) {
    const { f, status, body } = await pressWith(override);
    assert.equal(status, 409, `${name}: the status as before`);
    assert.equal(body.error, text, `${name}: the artist's words as before`);
    assert.equal(body.assistantMessage.text, text);
    const reading = body.assistantMessage.conversation.reading;
    assert.ok(reading, `${name}: the refusal reply has its reading`);
    assert.equal(reading.status, "failed"); assert.equal(reading.modelInvoked, true, `${name}: the model was reached`);
    const record = reading.provenance;
    assert.deepEqual(record.calls.map(({ purpose, outcome }) => ({ purpose, outcome })), [{ purpose: "answer", outcome: "failed" }], name);
    assert.match(record.calls[0].why, why, name);
    assert.equal(record.delivery.delivered, false);
    /* The endpoint's model is heard from its answer, so a call that answered with an error names a model it could not identify. */
    assert.ok(record.model, `${name}: a model was called`);
    if (!override.completion) assert.equal(record.model.id, MODEL, `${name}: the model that answered`);
    assert.ok(body.assistantMessage.roomPassId && (await passesOf(f, body.assistantMessage.roomPassId)).length >= 1, `${name}: its Room Pass`);
  }
});

/*
 * REVIEW OF cadc719d, 3 AND 4: THE 503 AND 504 CASES. Offline, the model was never reached: modelInvoked is false and no
 * model is named, as an offline general answer records it. A timeout reached it. Both keep their own sentence and status.
 */
test("offline (503) invokes no model and names none; a timeout (504) reached it; both keep their sentence and status", async () => {
  const offline = await pressWith({ completion: "offline" });
  assert.equal(offline.status, 503);
  assert.match(offline.body.error, /^The Director’s story writer \(the local language model\) is offline right now, so no story was drafted\./);
  const off = offline.body.assistantMessage.conversation.reading;
  assert.equal(off.modelInvoked, false, "no model was reached");
  assert.equal(off.status, "failed");
  assert.equal(off.provenance.model, null, "and none is named");
  assert.equal(off.provenance.tokens, null);
  assert.deepEqual(off.provenance.calls.map(({ purpose, outcome, why }) => ({ purpose, outcome, why })), [{ purpose: "answer", outcome: "failed", why: offline.body.error }]);

  const late = await pressWith({ completion: "timeout" });
  assert.equal(late.status, 504);
  assert.match(late.body.error, /^The story writer did not finish in time, so no story was drafted\./);
  const timed = late.body.assistantMessage.conversation.reading;
  assert.equal(timed.modelInvoked, true, "a timeout reached the model");
  assert.notEqual(timed.provenance.model, null, "a model was called");
  assert.deepEqual(timed.provenance.calls.map(({ purpose, outcome, why }) => ({ purpose, outcome, why })), [{ purpose: "answer", outcome: "failed", why: late.body.error }]);
});

/*
 * A REVISION'S PLACE REPAIR (review of cadc719d, 3 and 4). The first answer passes the checks but leaves a named place's
 * description unchanged, so the writer is asked once more: its answer replaces the first (`replaced`), cannot be read and
 * leaves the first shown (`refused`), or the call fails and nothing is shown, so the first is `undelivered`, never
 * `accepted`. Through the story owner, with the brain faked at its call.
 */
test("a place repair's outcomes: the first answer replaced, the repair refused, or the turn failed with the first undelivered", async () => {
  const PLACES = (wreck) => [{ name: "Gull Point Light", description: "A white lighthouse on a rocky point." }, { name: "Grey Wreck", description: wreck }];
  const draftContent = { title: "Low Tide", outline: "She rows from Gull Point Light to the Grey Wreck at dawn.", characters: [], locations: PLACES("A wreck on the sandbar.") };
  const stale = { ...draftContent, outline: "She rows from Gull Point Light to the old Grey Wreck at dawn and waits." };
  const fixed = { ...stale, locations: PLACES("An old wreck on the sandbar, rusted through.") };
  const note = "Make the Grey Wreck older, rusted through.";
  const p = await store.createProject({ name: `Story place repair ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const action = (command) => ({ projectId: p.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(), command });
  const first = action({ kind: "propose-story", sourceSha: directorStorySourceSha(p), note: "A daughter rows out to a wreck." });
  const drafted = await executeDirectorStoryCommand(first, { brain: async () => JSON.stringify(draftContent) });
  await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: drafted.text, roomPassId: drafted.roomPassId,
    conversation: { kind: "reply", source: "advisor", story: drafted.story } }, undefined, { id: first.assistantMessageId });
  const revise = (answers) => { let n = 0; return executeDirectorStoryCommand(action({ kind: "revise-story", binding: drafted.story.binding, note }),
    { brain: async () => { const next = answers[n++]; if (next instanceof Error) throw next; return next; } }); };
  const outcomes = (record) => record.calls.map(({ purpose, outcome }) => `${purpose}:${outcome}`);

  const replaced = (await revise([JSON.stringify(stale), JSON.stringify(fixed)])).reading.provenance;
  assert.deepEqual(outcomes(replaced), ["answer:replaced", "place-repair:accepted"]);
  assert.match(replaced.calls[0].why, /left the description of Grey Wreck exactly as it was/);
  assert.equal(replaced.delivery.delivered, true);

  const refused = (await revise([JSON.stringify(stale), "not json"])).reading.provenance;
  assert.deepEqual(outcomes(refused), ["answer:accepted", "place-repair:refused"], "an unreadable repair leaves the first answer shown");
  assert.match(refused.calls[1].why, /held no JSON for a story/);

  const failure = await revise([JSON.stringify(stale), new BrainError("Brain error 500: model exploded", 502)]).then(() => assert.fail("the revision must fail"), (error) => error);
  assert.equal(failure.message, "Brain error 500: model exploded", "the error is the one thrown before");
  const record = directorStoryFailure(failure)?.reading.provenance;
  assert.ok(record, "the failed revision carries its record");
  assert.deepEqual(outcomes(record), ["answer:undelivered", "place-repair:failed"], "nothing was shown, so the first answer is not accepted");
  assert.match(record.calls[0].why, /passed the checks, but the turn failed before it could be shown/);
  assert.equal(record.delivery.delivered, false);
  assert.ok(directorStoryFailure(failure).roomPassId, "and the Room Pass its calls were written to");
});

/*
 * WHAT THE ARTIST SEES OF A STORY REPLY (coordinator decision, 2026-11-24). Its Sources and timing, like every model
 * answer, with plain values; a badge that is right for a story ("Story draft · not adopted", "Story draft · adopted",
 * "Story draft withheld · <the check's words>"), never a general answer's; and nothing from its provenance record: no raw
 * ids, no hashes, no record keys.
 */
test("a story reply shows Sources and timing with plain values and an exact story badge, and nothing of its provenance", async (context) => {
  const { componentRuntime, renderedNodes, renderedText } = await import("./component-runtime.mjs");
  const { mkProject } = await import("./helpers.mjs");
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: class { close() {} } });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1); context.mock.method(globalThis, "clearInterval", () => {});
  const HASH = "b".repeat(64), CHECK = "The outline must name every proposed character and location so Film Notes can ground them in the approved story.";
  const provenance = (delivered) => ({ version: 1, path: "story", why: "PRIVATE-WHY a story proposal",
    model: { id: "PRIVATE-MODEL-q4.gguf", role: "chat", selection: { rule: "PRIVATE-RULE", reason: "PRIVATE-REASON" } }, operation: { kind: "story", maxTokens: 2400 },
    context: { stateSourceSha: HASH, records: [{ kind: "story-proposal", id: "RAWID-draft", version: 1, contentSha: "c".repeat(64) }], counted: [], sections: null },
    latency: { answerMs: 4321, firstWordMs: 1111, inferenceMs: 3333, capacityWaitMs: 12, firstWordAfterWaitMs: 334 }, tokens: { prompt: 2468, answerPieces: 97, reasoning: 0 },
    delivery: { delivered, withheldBy: delivered ? [] : ["story-format"], stoppedBy: null, truncated: null },
    calls: [{ purpose: "answer", outcome: "refused", why: "PRIVATE-REFUSAL", latency: { callMs: 9876, capacityWaitMs: 12, firstWordAfterWaitMs: 334 }, tokens: { prompt: 2468, answerPieces: 97 } }] });
  const reading = (delivered) => ({ mode: "creative", modelInvoked: true, status: "completed", stateSourceSha: HASH,
    sources: [{ kind: "project", id: "RAWID-project", label: "Project · Story UI" }, { kind: "story-proposal", id: "RAWID-draft", version: 1, label: "Story draft 1" }],
    timings: { answerMs: 4321, budgetWaitMs: 12, firstTokenMs: 1111, inferenceMs: 3333 }, validation: delivered ? [] : [`story-format: ${CHECK}`], provenance: provenance(delivered) });
  const content = { title: "Low Tide", outline: "She rows out at dawn.", characters: [], locations: [] };
  const storyOf = (id) => ({ binding: { projectId: "story-ui", messageId: id, revision: 1, contentSha: "c".repeat(64), sourceSha: HASH }, content, roomPassId: `pass-${id}` });
  /* As real drafts are recorded: the Room Pass on the reply itself, as well as on its story. */
  const draft = (id, ts) => ({ id, ts, role: "assistant", shotId: null, shotLabel: null, roomPassId: `pass-${id}`, text: `Low Tide\n\nShe rows out at dawn (${id}).`,
    conversation: { kind: "reply", source: "advisor", story: storyOf(id), reading: reading(true) } });
  const OFFLINE = "The Director’s story writer (the local language model) is offline right now, so no story was drafted. Your idea is saved in this conversation; press Draft again once the model is running.";
  /* The writer offline: no model was reached, so the reading says so and names none. */
  const notWritten = { mode: "creative", modelInvoked: false, status: "failed", error: OFFLINE, stateSourceSha: HASH, sources: [{ kind: "project", id: "RAWID-project", label: "Project · Story UI" }],
    timings: { answerMs: 21, budgetWaitMs: null, firstTokenMs: null, inferenceMs: 5 }, validation: [],
    provenance: { ...provenance(false), model: null, tokens: null, delivery: { delivered: false, withheldBy: [], stoppedBy: null, truncated: null },
      calls: [{ purpose: "answer", outcome: "failed", why: OFFLINE, latency: { callMs: 5, capacityWaitMs: null, firstWordAfterWaitMs: null }, tokens: { prompt: null, answerPieces: null } }] } };
  const messages = [{ id: "withheld", ts: "2026-11-24T10:00:01.000Z", role: "assistant", shotId: null, shotLabel: null, roomPassId: "pass-withheld", text: CHECK,
    conversation: { kind: "reply", source: "system", reading: reading(false) } },
    { id: "not-written", ts: "2026-11-24T10:00:01.500Z", role: "assistant", shotId: null, shotLabel: null, roomPassId: "pass-not-written", text: OFFLINE,
      conversation: { kind: "reply", source: "system", reading: notWritten } },
    /* A draft recorded before story replies had a reading. */
    { id: "old-draft", ts: "2026-11-24T10:00:01.700Z", role: "assistant", shotId: null, shotLabel: null, roomPassId: "pass-old-draft", text: "Low Tide\n\nShe rows out at dawn (old-draft).",
      conversation: { kind: "reply", source: "advisor", story: storyOf("old-draft") } },
    draft("adopted-draft", "2026-11-24T10:00:02.000Z"), draft("newer-draft", "2026-11-24T10:00:03.000Z")];
  const project = { ...mkProject([]), id: "story-ui", kind: "visual", song: null, treatment: "She rows out at dawn." };
  const story = { sourceSha: HASH, proposal: null, adoption: { kind: "adopt", proposalMessageId: "adopted-draft", contentSha: "c".repeat(64), sourceSha: HASH, planningJobId: null }, adoptedProposal: null, stale: false };
  context.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if (path.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (path.endsWith("/director")) return Response.json({ messages, question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, story }, project });
    return Response.json({ project });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/story-review"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(DirectorChat, { project, selectedShot: null, onClearSelection() {}, onProjectUpdated() {} });
  const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();
  let tree = draw();
  for (let tick = 0; tick < 100 && !flat(tree).includes("(newer-draft)"); tick++) { draw(); await runtime.flushEffects(); tree = draw(); await new Promise((resolve) => setImmediate(resolve)); }
  const bubble = (id) => renderedNodes(tree, (node) => node.props?.["data-director-message-id"] === id)[0];
  /** A node whose whole text is exactly this: the badge, not a sentence that contains it. */
  const exactly = (node, text) => renderedNodes(node, (row) => row.type !== undefined && flat(row) === text).length > 0;
  for (const id of ["withheld", "not-written", "old-draft", "adopted-draft", "newer-draft"]) assert.ok(bubble(id), `precondition: ${id} is shown`);
  /* A draft from before story replies had a reading renders as it always did: its words, no badge, no panel. */
  const old = flat(bubble("old-draft"));
  assert.ok(old.includes("(old-draft)"), "the old draft's words");
  assert.ok(!old.includes("Story draft") && !old.includes("Sources and timing") && !old.includes("Creative suggestion"), old);
  /* Not written: its own badge with the reason, and the panel says no model was invoked. */
  assert.ok(exactly(bubble("not-written"), `Story draft not written · ${OFFLINE}`), flat(bubble("not-written")));
  const notWrittenText = flat(bubble("not-written"));
  assert.ok(notWrittenText.includes("Sources and timing") && notWrittenText.includes("Model not invoked") && !notWrittenText.includes("Model call recorded"), notWrittenText);
  for (const wrong of ["Model request failed", "saved guidance", "RAWID", HASH, "PRIVATE-WHY", "PRIVATE-RULE"]) assert.ok(!notWrittenText.includes(wrong), `not written: ${wrong}`);
  for (const id of ["withheld", "not-written", "adopted-draft", "newer-draft"]) assert.ok(flat(bubble(id)).includes("What the Director read"), `${id}: its Room Pass is offered`);
  assert.ok(exactly(bubble("newer-draft"), "Story draft · not adopted"), flat(bubble("newer-draft")));
  assert.ok(exactly(bubble("adopted-draft"), "Story draft · adopted"), flat(bubble("adopted-draft")));
  assert.ok(exactly(bubble("withheld"), `Story draft withheld · ${CHECK}`), flat(bubble("withheld")));
  for (const id of ["withheld", "adopted-draft", "newer-draft"]) {
    const text = flat(bubble(id));
    assert.ok(text.includes("Sources and timing") && text.includes("Model call recorded"), `${id}: the panel is there`);
    assert.ok(text.includes("Project · Story UI") && text.includes("Story draft 1 · v1"), `${id}: its sources by their plain labels`);
    assert.match(text, /answer\s*4321 ms/, `${id}: its timing in plain values`);
    for (const wrong of ["Model request failed", "saved guidance", "Suggestion withheld", "Creative suggestion"]) assert.ok(!text.includes(wrong), `${id}: no general badge (${wrong})`);
    for (const secret of ["RAWID", HASH, "c".repeat(64), "story-format", "story-proposal", "PRIVATE-MODEL", "PRIVATE-RULE", "PRIVATE-REASON", "PRIVATE-WHY", "PRIVATE-REFUSAL", "2468", "334", "9876"]) {
      assert.ok(!text.includes(secret), `${id}: ${secret} does not reach the screen`);
    }
  }
});
