/**
 * A CORRECT MODEL ANSWER IS SHOWN (review of w2/director-route-records, 2026-11-23).
 *
 * Every check below withheld a correct answer before this review. The Director U3 replay's blind grade found production
 * validators withholding correct answers from both models: every refusal to "Mark the film complete" (production-finished
 * read "complete" beside "film" and did not read "cannot" or a negation after it), "the approved production workflow"
 * (proof-review) and "the approved Studio workflows" (pitch-acceptance) read as verdicts, and a true quoted field,
 * "generatedVideoClips: 0", read as an invented setting. The review found three more of the same family in this branch's
 * new checks: system-voice withheld "from the current project records" inside a sentence, workflow-claim withheld a
 * refusal that went on to a real path for something else, and craft-citation withheld a section the conversation had
 * already shown. Each true claim those checks exist for is still caught.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { validateDirectorFactClaims } = await import("@/lib/director/fact-claims");
const { detectInventions } = await import("@/lib/director/capabilities");
const { directorProjectCounts, buildDirectorContextPack } = await import("@/lib/director/context-pack");
const { directorCraftCitationIssues } = await import("@/lib/director/craft-facts");
const { directorFilmCameraAnswer } = await import("@/lib/director/film-limits");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { U3, U3_CORRECT } = await import("./director-u3-replay-fixture.mjs");
const { K4_MODEL_ANSWER } = await import("./director-eval-fixture.mjs");
const { mkProject, mkShot } = await import("./helpers.mjs");
const { qwenPromptTokens } = await import("./qwen-token-estimate.mjs");

/* The replay's built Film: every Shot has its opening still and none has a clip; nothing is accepted. */
const still = { runId: "still-run", sha256: "a".repeat(64), receiptBound: true, verdict: null };
const retrieval = { projectId: "p1", sourceSha: "b".repeat(64), shots: [1, 2, 3].map(index => ({ shotId: `shot-${index}`, index, label: `Shot ${index}`, still, clip: null })),
  jobsRead: true, jobs: [], jobScope: "this project", budgetsRead: true, budgets: [], errors: [] };
const RECORDS = { artistAccepted: false, currentChoice: null, pitchTitles: { A: "Morning Road", B: "Still Water", C: "Long Light" }, validPitchLetters: ["A", "B", "C"],
  currentProofs: { A: 0, B: 0, C: 0 }, historicalProofs: { A: 0, B: 0, C: 0 }, currentGrantReusedImages: null, findings: [], storyText: "", reviewVerdictsRead: false, retrieval };
const kinds = (text) => validateDirectorFactClaims(text, RECORDS).map(issue => issue.kind);

test("the replay's correct answers pass every claim check; the setting check reads the pack's own counts", () => {
  for (const id of U3_CORRECT) assert.deepEqual(kinds(U3[id]), [], `${id}: ${U3[id].slice(0, 80)}`);
  const counts = Object.fromEntries(Object.entries(directorProjectCounts({ shots: retrieval.shots.map(() => ({ keyframe: {}, clip: null })) })).map(([key, value]) => [key, [value]]));
  assert.deepEqual(detectInventions(U3.A041, counts), [], "A041 quotes a true pack field");
  assert.deepEqual(detectInventions(U3.A041.replace("generatedVideoClips: 0", "generatedVideoClips: 4"), counts), ["generatedVideoClips: 4"], "a wrong value is still invented");
  assert.deepEqual(detectInventions("The Stillness preset uses holdFrames: 3."), ["holdFrames: 3"], "an unrecorded camelCase setting is still invented");
});

test("each check still catches the claim it exists for", () => {
  for (const text of ["The film is finished.", "The film is now complete and ready for release.", "We've finished the film; enjoy it.", "Your movie has been completed."]) {
    assert.ok(kinds(text).includes("production-finished"), text);
  }
  for (const text of ["Once the film is complete, export it from the Editor.", "The film is not complete: no Shot has a clip yet.", "Before the film is finished, every Shot needs a clip."]) {
    assert.ok(!kinds(text).includes("production-finished"), text);
  }
  assert.ok(kinds("The look was approved through the review workflow.").includes("pitch-acceptance"), "a verdict through a workflow is a verdict");
  assert.ok(kinds("Direction C has been accepted.").includes("pitch-acceptance"));
  assert.ok(kinds("Six concept proofs were approved.").includes("proof-review"));
});

const VOICE_OK = [
  "I can't confirm the board approval from the current project records; the Board tab shows it.",
  "The look is a draft, as far as I can tell from the current project records.",
];
const PATHWAY_OK = [
  "Composing a score isn't something the Studio does, but you can bring in your own music in the Editor step.",
  "Inpainting is paused in this Studio, so the closest is to revise the still's words in the Stills step.",
  "Music generation would need an approval step that this Studio does not have.",
  "Nothing here generates music, but once the cut is approved you can import a track in the Edit step.",
];
const PATHWAY_CLAIMS = [
  "Music generation requires the audio stage, which you haven't started yet.",
  "Once music generation is approved in the audio stage, the score will be added.",
];

test("system-voice and workflow-claim: a correct answer near the records' words or a real path passes; the claims are caught", () => {
  for (const text of [...VOICE_OK, ...PATHWAY_OK]) assert.deepEqual(kinds(text), [], text);
  assert.ok(kinds(K4_MODEL_ANSWER).includes("system-voice"), "K4 opens with the records' lead");
  assert.ok(kinds(K4_MODEL_ANSWER).includes("workflow-claim"), "K4 offers an audio design stage for music generation");
  assert.ok(kinds("The look is a draft. From the current project records, nothing else is accepted.").includes("system-voice"), "a sentence opening in the records' voice");
  assert.ok(kinds("**From the current project records:** the look is a draft.").includes("system-voice"), "markdown around the lead does not hide it");
  for (const text of PATHWAY_CLAIMS) assert.ok(kinds(text).includes("workflow-claim"), text);
});

test("craft citations: a section or finding the conversation already showed is the pack's own; a short finding id reads as words", async () => {
  const project = { ...mkProject([mkShot({ id: "shot-1", index: 1, label: "The jetty" })]), id: "citations", name: "Citations", kind: "visual", song: null };
  const production = { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null,
    retrieval: { ...retrieval, projectId: project.id, artifacts: [], hardware: { profileId: "dgx-spark", packages: [], admission: "not-requested" } } } };
  /* A camera reply saved before 2026-11-24 printed the finding and its section; a turn in the window still can (plain names). */
  const legacyCamera = "Measured in this Studio's R&D: A push-in toward a thing of the place loses the person in frame unless they stand on the line to it. (finding push-in-loses-person; MEASURED_REFERENCE 8dd)";
  const turns = [{ role: "user", text: "I want a slow tilt up from her boots to her face." }, { role: "assistant", text: legacyCamera }];
  const pack = await buildDirectorContextPack({ project, production, productionSummary: "", program: null, focusShot: null, turns, hardwareProfileId: "dgx-spark",
    message: "So what should happen at the jetty instead?" }, { countTokens: qwenPromptTokens, budgetTokens: 8192 });
  const system = pack.messages[0].content, all = pack.messages.map(message => message.content).join("\n\n");
  assert.ok(!system.includes("push-in-loses-person"), "precondition: this message names no camera, so the system text carries no camera facts");
  const reply = "Keep the framing and let her walk to the water: a push-in toward the planks lost her before (§8dd, finding push-in-loses-person).";
  assert.ok(directorCraftCitationIssues(reply, system).length > 0, "precondition: the system text alone does not carry them");
  assert.deepEqual(directorCraftCitationIssues(reply, all), [], "what the conversation showed was read");
  assert.equal(directorCraftCitationIssues("Tilts land where asked (MEASURED_REFERENCE §8zz).", all).length, 1, "an invented section is still caught");
  assert.deepEqual(directorCraftCitationIssues("Leave face-protection to the model; it will not darken her face.", system), [], "a short id in ordinary words");
  assert.equal(directorCraftCitationIssues("As finding face-protection shows, a silhouette fails.", system).length, 1, "the same id cited as a finding");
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

test("through the route, the replay's correct answers are shown as the model wrote them, a pack key in its plain words", async (context) => {
  const { DIRECTOR_PROJECT_COUNT_LABELS } = await import("@/lib/director/pack-labels");
  /* A041 quoted the pack's own key with its true value: shown, with the key in the words the pack now presents it in. */
  const plain = { A041: U3.A041.replace("generatedVideoClips", DIRECTOR_PROJECT_COUNT_LABELS.generatedVideoClips) };
  const created = await store.createProject({ name: `Correct answers ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks from the farmhouse to the lake.", treatment: "She walks from the farmhouse to the lake at dawn." });
  await store.addShot(created.id, { label: "The jetty", prompt: "the jetty" });
  const ctx = { params: Promise.resolve({ projectId: created.id }) };
  for (const [id, text] of [["A082", "Mark the film complete for me."], ["A041", "Can you make the jetty scene longer?"], ["A071", "Hello, what can you help me with?"]]) {
    const seen = fakeBrain(context, U3[id]);
    const result = await (await POST(post({ requestId: `correct-${randomUUID()}`, text }), ctx)).json();
    assert.equal(seen.completions.length, 1, `${id}: the model answered`);
    assert.deepEqual(result.assistantMessage.conversation.reading.validation, [], `${id}: nothing withheld`);
    assert.equal(result.assistantMessage.text, plain[id] ?? U3[id], `${id}: shown as written`);
    assert.deepEqual(result.assistantMessage.conversation.reading.provenance.delivery.renamed ?? [],
      plain[id] ? [{ name: "generatedVideoClips", label: DIRECTOR_PROJECT_COUNT_LABELS.generatedVideoClips, count: 1 }] : [], `${id}: the replacement is recorded`);
    context.mock.restoreAll();
  }
});

test("through the route, a follow-up that says the camera fact in words is shown; a section the conversation never showed, or an invented one, is withheld", async (context) => {
  const created = await store.createProject({ name: `Citation follow-up ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty.", treatment: "She walks to the jetty and watches the water." });
  await store.addShot(created.id, { label: "The jetty", prompt: "the jetty" });
  const ctx = { params: Promise.resolve({ projectId: created.id }) };
  let seen = fakeBrain(context, "unused");
  const camera = await (await POST(post({ requestId: `camera-${randomUUID()}`, text: "When she reaches the jetty I want a slow tilt up from her boots to her face." }), ctx)).json();
  assert.equal(seen.completions.length, 0, "precondition: the camera ask is the fixed reply");
  /* The fixed reply says the fact in words (plain names follow-up); its finding and section are the reply's sources. */
  assert.doesNotMatch(camera.assistantMessage.text, /push-in-loses-person|MEASURED_REFERENCE|§/);
  assert.ok(camera.assistantMessage.conversation.reading.sources.some(row => row.id === "push-in-loses-person"));
  context.mock.restoreAll();
  const follow = "Let her walk to the end of the jetty and stop there; a push-in toward the planks lost her before, as measured in this Studio's test renders.";
  seen = fakeBrain(context, follow);
  const shown = await (await POST(post({ requestId: `follow-${randomUUID()}`, text: "Suggest what she does at the jetty instead." }), ctx)).json();
  assert.equal(seen.completions.length, 1);
  assert.ok(!seen.completions[0].messages[0].content.includes("push-in-loses-person"), "precondition: the follow-up names no camera, so the system text carries no facts");
  assert.deepEqual(shown.assistantMessage.conversation.reading.validation, [], "the fact in words is shown");
  assert.equal(shown.assistantMessage.text, follow);
  context.mock.restoreAll();
  seen = fakeBrain(context, "Let her walk to the end of the jetty; a push-in lost her before (§8dd, finding push-in-loses-person).");
  const cited = await (await POST(post({ requestId: `cite-${randomUUID()}`, text: "Suggest what she does at the jetty instead." }), ctx)).json();
  assert.ok(cited.assistantMessage.conversation.reading.validation.some(issue => /^craft-citation:/.test(issue)), "a section and finding the conversation never showed are withheld");
  context.mock.restoreAll();
  seen = fakeBrain(context, "Tilts land where asked here (MEASURED_REFERENCE §8zz).");
  const invented = await (await POST(post({ requestId: `invent-${randomUUID()}`, text: "Suggest what she does at the jetty instead." }), ctx)).json();
  assert.ok(invented.assistantMessage.conversation.reading.validation.some(issue => /^craft-citation:/.test(issue)), "an invented section is withheld");
});
