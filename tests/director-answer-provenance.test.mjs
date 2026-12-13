/**
 * WHERE A DIRECTOR ANSWER CAME FROM (wave 2 step 3, owner requirement 5). Every answer records which model answered and
 * why it was the one (or that none did), the authoritative context it got with its records' versions and shas, latency
 * and token counts, and whether it was shown or withheld and by which check. It lives on the chat row's reading and is
 * never shown to the artist. Read through the real route with the brain faked at its HTTP boundary.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { DIRECTOR_CHAT_MODEL_SELECTION, directorWithheldBy, directorAnswerProvenance, directorProvenanceRecords } = await import("@/lib/director/answer-provenance");
const { componentRuntime, renderedText } = await import("./component-runtime.mjs");
const { mkProject } = await import("./helpers.mjs");

function fakeBrain(context, answer) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href === "http://127.0.0.1:8188/queue") return Response.json({ queue_running: [], queue_pending: [] });
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/provenance-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: answer }, finish_reason: "stop" }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
async function built() {
  const created = await store.createProject({ name: `Provenance ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty.", treatment: "She walks from the farmhouse to the jetty and watches the still water." });
  await store.addShot(created.id, { label: "The jetty", prompt: "the jetty" });
  return { id: created.id, ctx: { params: Promise.resolve({ projectId: created.id }) } };
}

test("a model answer records its model and why, its context, latency and tokens, and that it was shown", async context => {
  const f = await built();
  fakeBrain(context, "Keep the opening wide and let her walk into it.");
  const body = await (await POST(post({ requestId: randomUUID(), text: "Suggest how the first shot should open." }), f.ctx)).json();
  const reading = body.assistantMessage.conversation.reading, record = reading.provenance;
  assert.equal(record.version, 1);
  assert.equal(record.path, "general");
  assert.match(record.why, /creative answer/);
  assert.deepEqual(record.model, { id: "provenance-chat-4b.gguf", role: "chat", selection: DIRECTOR_CHAT_MODEL_SELECTION }, "the endpoint's own model, and the rule that chose it");
  assert.deepEqual(record.operation, { kind: "creative", maxTokens: 600 });
  assert.equal(record.context.stateSourceSha, reading.stateSourceSha, "the state reading it was given");
  assert.ok(record.context.records.some(row => row.kind === "project" && row.id === f.id));
  assert.ok(record.context.records.some(row => row.kind === "state-retrieval" && row.id === reading.stateSourceSha));
  assert.ok(record.context.sections.length > 0 && record.context.sections.every(row => typeof row.tokens === "number"), "the pack's sections");
  assert.ok(record.tokens.prompt > 0);
  assert.equal(typeof record.latency.answerMs, "number");
  assert.deepEqual(record.delivery, { delivered: true, withheldBy: [], stoppedBy: null, truncated: false });
});

test("a withheld model answer records the check that withheld it", async context => {
  const f = await built();
  fakeBrain(context, "Use the Stillness preset with holdFrames: 3 on the opening.");
  const body = await (await POST(post({ requestId: randomUUID(), text: "Suggest how the first shot should open." }), f.ctx)).json();
  const record = body.assistantMessage.conversation.reading.provenance;
  assert.equal(record.delivery.delivered, false);
  assert.deepEqual(record.delivery.withheldBy, ["invented-setting"]);
  assert.equal(record.model.id, "provenance-chat-4b.gguf", "a withheld answer still names the model that wrote it");
});

test("a records answer and a fixed reply record that no model answered, and what they were read from", async context => {
  const f = await built();
  const brain = fakeBrain(context, "unused");
  const records = await (await POST(post({ requestId: randomUUID(), text: "What stage are we on, and what have I approved so far?" }), f.ctx)).json();
  const fixed = await (await POST(post({ requestId: randomUUID(), text: "Can you generate music for this film?" }), f.ctx)).json();
  assert.equal(brain.completions.length, 0, "precondition: no model was asked");
  const read = records.assistantMessage.conversation.reading.provenance, catalogue = fixed.assistantMessage.conversation.reading.provenance;
  assert.equal(read.path, "records");assert.equal(read.model, null);assert.equal(read.operation, null);assert.equal(read.tokens, null);
  assert.match(read.why, /records question \(.*next.*\)/);
  assert.equal(read.delivery.delivered, true);
  assert.equal(catalogue.path, "fixed");assert.equal(catalogue.model, null);
  assert.deepEqual(catalogue.context.records, [{ kind: "operation-catalogue", id: "music-generation" }]);
});

test("the check names come from the reading's own validation lines", () => {
  assert.deepEqual(directorWithheldBy(["Unsupported or contradictory setting/value: holdFrames: 3", "pitch-acceptance: The recorded pitch acceptance is false", "craft-citation: §8zz"]),
    ["invented-setting", "pitch-acceptance", "craft-citation"]);
});

test("the artist never sees the provenance record: the reply and its Sources and timing show none of it", async context => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: class { close() {} } });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);context.mock.method(globalThis, "clearInterval", () => {});
  const provenance = { version: 1, path: "general", why: "PRIVATE-WHY a creative answer", model: { id: "PRIVATE-MODEL-q4.gguf", role: "chat", selection: { rule: "PRIVATE-RULE", reason: "PRIVATE-REASON" } },
    operation: { kind: "creative", maxTokens: 600 }, context: { stateSourceSha: "b".repeat(64), records: [{ kind: "artifact", id: "artifact-1", version: 2, contentSha: "PRIVATESHA".padEnd(64, "c") }],
      sections: [{ id: "production", status: "whole", shown: 1, total: 1, tokens: 1234 }] }, latency: { answerMs: 4321, firstWordMs: 1111, inferenceMs: 3333 },
    tokens: { prompt: 2468, answerPieces: 97, reasoning: 0 }, delivery: { delivered: true, withheldBy: [], stoppedBy: null, truncated: false } };
  const message = { id: "provenance-answer", ts: "2026-11-24T10:00:00.000Z", role: "assistant", shotId: null, shotLabel: null, text: "Keep the opening wide.",
    conversation: { kind: "reply", source: "advisor", reading: { mode: "creative", modelInvoked: true, status: "completed", sources: [], timings: { answerMs: 4321 }, validation: [], provenance } } };
  const project = { ...mkProject([]), id: "provenance-project", kind: "visual", song: null, treatment: "She walks to the jetty." };
  context.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if (path.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (path.endsWith("/director")) return Response.json({ messages: [message], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null }, project });
    return Response.json({ project });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(DirectorChat, { project, selectedShot: null, onClearSelection() {}, onProjectUpdated() {} });
  let text = "";
  for (let tick = 0; tick < 100 && !text.includes("Keep the opening wide."); tick++) { draw(); await runtime.flushEffects(); text = renderedText(draw()); await new Promise(resolve => setImmediate(resolve)); }
  assert.ok(text.includes("Keep the opening wide."), "precondition: the reply is shown");
  assert.ok(text.includes("Sources and timing"), "precondition: its Sources and timing are rendered");
  for (const secret of ["PRIVATE-MODEL", "PRIVATE-RULE", "PRIVATE-REASON", "PRIVATE-WHY", "PRIVATESHA", "2468", "1234"]) {
    assert.ok(!text.includes(secret), `the provenance's ${secret} is not shown to the artist`);
  }
});

/*
 * BOUNDED BY THE PROJECT'S PLANNING VERSIONS, NOT ITS SHOTS (review decision, 2026-11-24). Each Shot's Run receipts are a
 * count and a sha over their ids; the rows stay on the reading's sources. A 40-Shot Film with a still and a clip on each
 * and ten planning versions, then the same Film at 400 Shots.
 */
test("per-Shot Run receipts are a count and a sha, so the record does not grow with the Shots", () => {
  const hex = (seed, n = 64) => seed.repeat(n).slice(0, n);
  const film = shots => [{ kind: "project", id: "p-1", label: "Project · Take" },
    ...Array.from({ length: 10 }, (_, index) => ({ kind: "artifact", id: `artifact-${index}`, version: index + 1, label: `Stage v${index + 1}` })),
    ...Array.from({ length: shots }, (_, index) => [{ kind: "receipt", id: `still-run-${index}`, label: `Shot ${index + 1} still` }, { kind: "receipt", id: `clip-run-${index}`, label: `Shot ${index + 1} clip` }]).flat(),
    { kind: "generation-authorization", id: "grant-1", label: "production-stills authorization · active" },
    { kind: "edit-sequence", id: "entry-1", label: "Current Editor sequence · revision 3" },
    { kind: "state-retrieval", id: hex("a"), label: "Current project state" }];
  const artifacts = Array.from({ length: 10 }, (_, index) => ({ id: `artifact-${index}`, contentSha: hex(String(index)) }));
  const sections = Array.from({ length: 12 }, (_, index) => ({ id: `section-${index}`, status: "whole", shown: 1, total: 1, tokens: 300 }));
  const record = shots => directorAnswerProvenance({ path: "general", why: "a creative answer: no records topic and no fixed reply applied, so the model answers from the context pack",
    model: { id: "Qwen3-4B-Instruct-2507-Q4_K_M.gguf" }, operation: { kind: "creative", maxTokens: 600 }, stateSourceSha: hex("a"),
    records: directorProvenanceRecords(film(shots), null, artifacts), sections, timings: { answerMs: 21_000, firstTokenMs: 13_000, inferenceMs: 20_000 },
    tokens: { prompt: 4000, answerPieces: 220, reasoning: 0 }, delivered: true });
  const forty = record(40), fourHundred = record(400);
  assert.ok(forty.context.records.every(row => row.kind !== "receipt"), "no receipt is listed");
  assert.deepEqual(forty.context.counted.map(row => [row.kind, row.count]), [["receipt", 80]]);
  assert.match(forty.context.counted[0].sha256, /^[a-f0-9]{64}$/);
  assert.equal(forty.context.records.length, 14, "the project, ten planning versions, a grant, the cut and the state reading");
  const size = JSON.stringify(forty).length;
  console.log(`provenance bytes: 40 Shots ${size}, 400 Shots ${JSON.stringify(fourHundred).length}, records ${JSON.stringify(forty.context.records).length}`);
  assert.ok(size < 3_500, `${size} bytes at 40 Shots`);
  assert.ok(JSON.stringify(fourHundred).length - size < 10, "ten times the Shots changes only the count");
  const changed = directorAnswerProvenance({ path: "records", why: "x", model: null, records: directorProvenanceRecords(film(40).map(row => row.id === "clip-run-7" ? { ...row, id: "clip-run-7b" } : row)), delivered: true });
  assert.notEqual(changed.context.counted[0].sha256, forty.context.counted[0].sha256, "a different receipt changes the sha");
});
