/**
 * "HOW LONG IS…" IS ANSWERED FROM THE RECORDS, NOT THE MUSIC-VIDEO RUNDOWN (wave 2, FR5, 2026-11-23).
 *
 * On deploy 194 "How long is this film going to run?" was a rundown: on a Film still being planned it answered "No
 * stored shots in this scope." with a 0:00 energy arc, and on the baseline's 40-shot Film "40 shots · 3:20 · 40/40
 * rendered", while the record said 3:00. Length is now a records topic, and a Film with no Shots never gets the
 * stored-shot rundown at all.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { isRundown } = await import("@/lib/projects/director-intent");
const { A } = await import("./director-eval-fixture.mjs");

function brain(context, answer = "A plan in words.") {
  const seen = { completions: 0 };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions++; return Response.json({ choices: [{ message: { content: answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
async function film(shots = 0) {
  const created = await store.createProject({ name: `Length film ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 180 });
  await store.updateProject(created.id, { brief: "Bandwidth walks from the farmhouse to the lake.", treatment: "Bandwidth walks from the farmhouse to the lake and watches the water." });
  for (let at = 0; at < shots; at++) await store.addShot(created.id, { label: `Shot ${at + 1}`, prompt: "the lake" });
  return { id: created.id, context: { params: Promise.resolve({ projectId: created.id }) } };
}
const ask = async (f, text) => (await (await POST(post({ text, shotId: null, requestId: `length-${randomUUID()}` }), f.context)).json()).assistantMessage;

test("a length question is not a rundown", () => {
  for (const text of [A.A2, A.ST1, "Is it long enough?", "Is the video too long?"]) assert.equal(isRundown(text), false, text);
  for (const text of ["give me a rundown", "rundown of shots 3-7", "how's the video looking", "What's the plan?"]) assert.equal(isRundown(text), true, text);
});

test("on a Film being planned and on a built Film, 'how long' is the target from the records, never the stored-shot rundown", async (context) => {
  for (const shots of [0, 2]) {
    const seen = brain(context), f = await film(shots);
    const first = await ask(f, A.A2);
    assert.equal(first.report, undefined, `${shots} shots: no rundown report`);
    assert.equal(first.conversation.reading.mode, "records");
    assert.match(first.text, /The film's target length is 3:00 \(180 seconds\)\./);
    assert.doesNotMatch(first.text, /No stored shots/);
    await store.updateProject(f.id, { targetDurationSeconds: 30 });
    const now = await ask(f, A.ST1);
    assert.match(now.text, /The film's target length is 0:30 \(30 seconds\)\./, "the target after the edit");
    assert.doesNotMatch(now.text, /No stored shots/);
    assert.equal(seen.completions, 0, "no model is asked for a recorded length");
    context.mock.restoreAll();
  }
});

test("a rundown phrasing on a Film with no Shots goes to the conversation, not 'No stored shots'; a project with Shots keeps its rundown", async (context) => {
  const seen = brain(context), empty = await film(0);
  const plan = await ask(empty, "What's the plan?");
  assert.equal(plan.report, undefined);
  assert.doesNotMatch(plan.text, /No stored shots in this scope/);
  assert.equal(seen.completions, 1, "the model answers it");
  const built = await film(2);
  const rundown = await ask(built, "give me a rundown");
  assert.equal(rundown.report?.kind, "rundown", "a Film with Shots keeps the rundown");
});
