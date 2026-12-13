/**
 * EACH KIND OF DIRECTOR ANSWER HAS ITS OWN OUTPUT LIMIT (wave 2 step 3, owner requirement 4). The U3 replay cut 4 of the
 * 35B's 8 complex (X) answers at 600 tokens and U2 cut 2 of the 4B's 4; no other kind came near its limit. The limits
 * are read from the probe set the measurements used, and through the real route with the brain faked at its HTTP
 * boundary.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

process.env.BRAIN_URL = "http://brain.test";

const { DIRECTOR_ANSWER_BUDGETS, directorAnswerOperation, directorPlanRequest } = await import("@/lib/director/answer-budgets");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

const PROBES = JSON.parse(readFileSync(new URL("../scripts/director-probes/probes-v2.json", import.meta.url), "utf8")).probes;

test("the measured complex asks are plans; no other measured ask is", () => {
  const plans = PROBES.filter(probe => probe.class === "X");
  assert.equal(plans.length, 2, "precondition: the two X probes the replay cut");
  for (const probe of plans) assert.equal(directorAnswerOperation(probe.text), "plan", probe.text);
  for (const probe of PROBES.filter(row => row.class !== "X" && row.text !== "$brief")) assert.equal(directorPlanRequest(probe.text), false, probe.text);
  assert.equal(directorAnswerOperation("How would you make the whole film stronger? Suggest the first change you would make."), "creative",
    "one change for the whole film is a suggestion, not a plan (take 7's built-Film turn, 214 and 357 tokens)");
  assert.equal(directorAnswerOperation("Suggest how to make the ending feel warmer while keeping her outfit and the order of the places unchanged."), "creative");
  assert.equal(directorAnswerOperation("Explain the current step in plain words."), "factual");
  /* Review, 2026-11-24: a yes-or-no question about a break and a single ask after a remark are not plans. */
  for (const text of ["Is there a continuity break?", "Every scene feels too dark; can you improve it?"]) assert.equal(directorPlanRequest(text), false, text);
  for (const text of ["Fix the continuity between the farmhouse and the field.", "Every scene is too dark: what would you change in each, and how?"]) assert.equal(directorPlanRequest(text), true, text);
});

test("only the plan's limit is raised, and it holds every measured plan answer", () => {
  assert.deepEqual({ ...DIRECTOR_ANSWER_BUDGETS }, { factual: 600, creative: 600, plan: 1200, starter: 700 });
  const finished = [184, 297, 348, 394, 576, 579], cutAt = 600;
  assert.ok(DIRECTOR_ANSWER_BUDGETS.plan >= 2 * Math.max(...finished), "twice the longest finished plan");
  assert.ok(DIRECTOR_ANSWER_BUDGETS.plan > cutAt, "above the limit that cut six of twelve");
  const factualMax = 269, creativeMax = 381;
  assert.ok(DIRECTOR_ANSWER_BUDGETS.factual >= 2 * factualMax && DIRECTOR_ANSWER_BUDGETS.creative >= 1.5 * creativeMax, "the unchanged limits hold their measured answers");
});

function fakeBrain(context) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href === "http://127.0.0.1:8188/queue") return Response.json({ queue_running: [], queue_pending: [] });
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: "Keep the opening wide and let her walk into it." } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("through the route, a plan asks the model for its own limit and a suggestion for the unchanged one", async context => {
  const created = await store.createProject({ name: `Budgets ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty.", treatment: "She walks from the farmhouse to the jetty and watches the still water." });
  await store.addShot(created.id, { label: "The jetty", prompt: "the jetty" });
  const ctx = { params: Promise.resolve({ projectId: created.id }) };
  const brain = fakeBrain(context);
  const plan = await (await POST(post({ requestId: randomUUID(), text: "Recommend an ordered plan to fix this film's weakest shots, starting with the most important." }), ctx)).json();
  const creative = await (await POST(post({ requestId: randomUUID(), text: "Suggest how the first shot should open." }), ctx)).json();
  assert.deepEqual(brain.completions.map(body => body.max_tokens), [1200, 600]);
  assert.equal(plan.assistantMessage.text, "Keep the opening wide and let her walk into it.");
  assert.equal(creative.assistantMessage.text, "Keep the opening wide and let her walk into it.");
});
