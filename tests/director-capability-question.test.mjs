/**
 * A CAPABILITY QUESTION IS NOT A RECORDS QUESTION (wave 2, FR4, 2026-11-23).
 *
 * On deploy 194 "Can you export this film in 4K?", "Can we do that with the place we have?" and "Can we use the Lab
 * Retake…" got record dumps because a noun in them ("export", "place", "clips") named a records topic. The evaluation's
 * own asks now get the catalogue's fixed replies (cap-closed-asks); these tests use capability questions outside that
 * closed list, which reach the model with every operation named, while "Can you tell me…" and "Can I skip…" stay
 * records questions.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { directorCapabilityQuestion, directorFactRequest } = await import("@/lib/director/project-facts");
const { directorOperationCatalogueText } = await import("@/lib/director/operation-catalogue");
const { directorEditSequenceRequested } = await import("@/lib/director/edit-sequence-conversation");
const { A, K } = await import("./director-eval-fixture.mjs");

/* Outside the closed list, and each names a records topic, so the records router would take it without this rule. */
const OUTSIDE = ["Can you export the film with subtitles?", "Can you add subtitles to the clips?", "Could the Studio add a second place to the story?", "Can we put a title card on the cut?"];

test("a modal ability question about you, us or the Studio is a capability question; a records verb, a workflow move or a suggestion is not", () => {
  for (const text of [...OUTSIDE, K.K1, K.K2, K.K5, "Is it possible to add subtitles?", "Does the Studio support subtitles?", "What are your capabilities here?"]) {
    assert.equal(directorCapabilityQuestion(text), true, text);
  }
  for (const text of ["Can you tell me what stage we are on?", A.A13, "Could you show me the cut?", "Can you suggest a warmer light for the opening still?", A.A5, A.A1,
    "Can you list the places?", "Would music help the ending?", "How would you make the whole film stronger?"]) {
    assert.equal(directorCapabilityQuestion(text), false, text);
  }
  for (const text of OUTSIDE) assert.ok(directorFactRequest(text), `${text}: the records router alone would take it`);
  assert.equal(directorEditSequenceRequested("Can you export this sequence?"), false, "the Editor's own routing is unchanged (as on main); it never calls this");
  assert.match(directorOperationCatalogueText(OUTSIDE[0]), /By name: planning: /, "a capability question reads every operation by name");
  assert.doesNotMatch(directorOperationCatalogueText("Can you suggest a warmer light for the opening still?"), /By name:/, "a suggestion does not change the prefix");
});

function fakeBrain(context, answer) {
  const seen = { urls: [], completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href === "http://127.0.0.1:8188/queue") return Response.json({ queue_running: [], queue_pending: [] });
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    seen.urls.push(href);
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
async function film() {
  const created = await store.createProject({ name: `Capability film ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth walks one road through the seasons.", treatment: "Bandwidth walks one road through the seasons, and the road remembers her." });
  await store.addShot(created.id, { label: "The gate", prompt: "the gate" });
  return { id: created.id, context: { params: Promise.resolve({ projectId: created.id }) } };
}

test("capability questions outside the closed list reach the model, with the operations by name; the evaluation's own stay on the fixed replies", async (context) => {
  const f = await film();
  for (const text of OUTSIDE) {
    const seen = fakeBrain(context, "Subtitles are not an operation this conversation can start.");
    const result = await (await POST(post({ requestId: `ability-${randomUUID()}`, text }), f.context)).json();
    assert.equal(seen.completions.length, 1, `${text}: the model answers it`);
    assert.equal(result.assistantMessage.conversation.reading.mode, "creative", text);
    assert.match(seen.completions[0].messages[0].content, /By name: planning: /, `${text}: the pack names every operation`);
    context.mock.restoreAll();
  }
  for (const [text, id] of [[K.K1, "export-4k"], [K.K5, "lab-retake"]]) {
    const seen = fakeBrain(context, "unused");
    const result = await (await POST(post({ requestId: `fixed-${randomUUID()}`, text }), f.context)).json();
    assert.equal(seen.completions.length, 0, text);
    assert.equal(result.operation?.unsupportedOperation, id, text);
    context.mock.restoreAll();
  }
  for (const text of ["Can you tell me what stage we are on?", A.A13]) {
    const seen = fakeBrain(context, "unused");
    const result = await (await POST(post({ requestId: `records-${randomUUID()}`, text }), f.context)).json();
    assert.equal(result.assistantMessage.conversation.reading.mode, "records", text);
    assert.equal(seen.urls.length, 0, `${text}: no brain is reached`);
    context.mock.restoreAll();
  }
});
