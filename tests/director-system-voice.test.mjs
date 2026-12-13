/**
 * A MODEL ANSWER NEVER SPEAKS IN THE RECORDS' VOICE (wave 2, cap-system-voice, 2026-11-23).
 *
 * Every records answer opens "From the current project records:", and every fixed catalogue reply closes "Nothing was
 * started or saved, and no model was asked." Both are true of the turns that carry them and false of anything a model
 * writes. The 4B read its earlier records answers verbatim and copied the lead (3 of the evaluation's 10 general-pack
 * model answers; K4 opened with it and then invented an "audio design" stage). So the pack strips both phrases from the
 * saved assistant turns the model reads, deterministically, and a model reply that still carries either is withheld.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { buildDirectorContextPack, directorTurnForModel } = await import("@/lib/director/context-pack");
const { DIRECTOR_RECORDS_LEAD } = await import("@/lib/director/project-facts");
const { DIRECTOR_NO_MODEL_SENTENCE, directorUnsupportedOperationReply } = await import("@/lib/director/operation-catalogue");
const { validateDirectorFactClaims } = await import("@/lib/director/fact-claims");
const { mkProject, mkShot } = await import("./helpers.mjs");
const { qwenPromptTokens } = await import("./qwen-token-estimate.mjs");

/* The evaluation's own turns (its log, rows 29-34; private development evidence). */
const { K, K4_MODEL_ANSWER } = await import("./director-eval-fixture.mjs");
const K1 = K.K1;
const K1_RECORDS = `${DIRECTOR_RECORDS_LEAD}\n\nThe project retains its legacy Shot timeline; its frame-edit mode is not enabled.\n\nNo saved master is recorded. A saved frame cut and generated clips are separate from a completed export.`;
const RECORDS = { artistAccepted: null, currentChoice: null, pitchTitles: {}, validPitchLetters: [], currentProofs: {}, historicalProofs: {}, currentGrantReusedImages: null,
  findings: [], storyText: "", reviewVerdictsRead: false };

const project = { ...mkProject([mkShot({ id: "shot-1", index: 1, label: "Opening" })]), id: "system-voice-pack", name: "System voice", kind: "visual", song: null };
const retrieval = { projectId: project.id, sourceSha: "a".repeat(64), projectSourceSha: "b".repeat(64), artifacts: [], shots: [], jobsRead: true, jobs: [], jobScope: "this project",
  budgetsRead: true, budgets: [], hardware: { profileId: "dgx-spark", packages: [], admission: "not-requested" }, errors: [] };
const production = { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, retrieval } };

test("the model reads the records answers and the fixed replies without the system's voice, and every other byte as saved", async () => {
  const fixed = directorUnsupportedOperationReply("lip-sync");
  const fallback = `The Director is advising. No action was applied. A model reply is unavailable; the current project records were read.\n\n${DIRECTOR_RECORDS_LEAD}\n\nNo current accepted Film place was verified in the planning stage records.`;
  const turns = [{ role: "user", text: K1 }, { role: "assistant", text: K1_RECORDS }, { role: "user", text: "Add lip-sync to shot 2" }, { role: "assistant", text: fixed },
    { role: "user", text: "From the current project records: what is next?" }, { role: "assistant", text: fallback }];
  const pack = await buildDirectorContextPack({ project, production, productionSummary: "", program: null, focusShot: null, turns, hardwareProfileId: "dgx-spark",
    message: "How should the ending of this film feel?" }, { countTokens: qwenPromptTokens, budgetTokens: 4096 });
  const assistant = pack.messages.filter(message => message.role === "assistant").map(message => message.content);
  assert.equal(assistant.length, 3, "every saved assistant turn is read");
  assert.equal(assistant[0], K1_RECORDS.slice(`${DIRECTOR_RECORDS_LEAD}\n\n`.length), "the records answer, less its lead, byte for byte");
  assert.match(assistant[0], /No saved master is recorded\./);
  assert.equal(assistant[1], fixed.slice(0, -DIRECTOR_NO_MODEL_SENTENCE.length).trimEnd(), "the fixed reply, less its closing sentence");
  assert.match(assistant[1], /^Lip-sync is not an operation the Director can start\./);
  assert.ok(assistant[2].includes("the current project records were read.\n\nNo current accepted Film place"), "a lead in the middle of a fallback is taken out too");
  for (const content of assistant) {
    assert.ok(!content.includes(DIRECTOR_RECORDS_LEAD), content);
    assert.doesNotMatch(content, /no model was asked/i, content);
  }
  const user = pack.messages.filter(message => message.role === "user").map(message => message.content);
  assert.ok(user.includes("From the current project records: what is next?"), "the artist's own words are never touched");
  assert.ok(user.includes(K1));
  assert.equal(directorTurnForModel(turns[1]), directorTurnForModel({ ...turns[1] }), "the same stored turn always reads the same");
});

test("a model reply that speaks as the records or says no model was asked is a system-voice claim; one that mentions the records is not", () => {
  const voiced = (text) => validateDirectorFactClaims(text, RECORDS).filter(issue => issue.kind === "system-voice");
  assert.equal(voiced(K4_MODEL_ANSWER).length, 1);
  assert.equal(voiced("from the CURRENT project records: the look is a draft.").length, 1, "case does not hide it");
  assert.equal(voiced(`The ending holds on the water. ${DIRECTOR_NO_MODEL_SENTENCE}`).length, 1);
  assert.equal(voiced("Nothing was started or saved, and no model was asked.").length, 1);
  for (const text of ["The records show the look is still a draft.", "According to the current records, no place is accepted yet.", "A model could suggest a warmer ending."]) {
    assert.equal(voiced(text).length, 0, text);
  }
});

/* ── The real route, with the brain replaced at its HTTP boundary. ── */
function fakeBrain(context, answer) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href === "http://127.0.0.1:8188/queue") return Response.json({ queue_running: [], queue_pending: [] });
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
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
  const created = await store.createProject({ name: `System voice film ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth walks one road through the seasons.", treatment: "Bandwidth walks one road through the seasons, and the road remembers her." });
  await store.addShot(created.id, { label: "The gate", prompt: "the gate" });
  return { id: created.id, context: { params: Promise.resolve({ projectId: created.id }) } };
}

test("through the route, K4's model answer is withheld for speaking as the records, and a reply closing with the no-model sentence too", async context => {
  const f = await film();
  for (const answer of [K4_MODEL_ANSWER, `A slow fade on the water carries the ending. ${DIRECTOR_NO_MODEL_SENTENCE}`]) {
    const seen = fakeBrain(context, answer);
    const result = await (await POST(post({ requestId: `voice-${randomUUID()}`, text: "How should the ending of this film feel?" }), f.context)).json();
    assert.equal(seen.completions.length, 1, "the model was asked");
    const reading = result.assistantMessage.conversation.reading;
    assert.ok(reading.validation.some(issue => /^system-voice:/.test(issue)), JSON.stringify(reading.validation));
    assert.ok(!result.assistantMessage.text.startsWith(DIRECTOR_RECORDS_LEAD), "the withheld reply is not shown in the records' voice");
    assert.ok(!result.assistantMessage.text.includes(answer.slice(-60)), "the model's words are not shown");
    assert.match(result.assistantMessage.text, /withheld/);
    context.mock.restoreAll();
  }
  const seen = fakeBrain(context, "Let the last shot hold on the still water a beat longer.");
  const result = await (await POST(post({ requestId: `voice-ok-${randomUUID()}`, text: "How should the ending of this film feel?" }), f.context)).json();
  assert.equal(seen.completions.length, 1);
  assert.equal(result.assistantMessage.text, "Let the last shot hold on the still water a beat longer.", "an ordinary answer is shown");
});
