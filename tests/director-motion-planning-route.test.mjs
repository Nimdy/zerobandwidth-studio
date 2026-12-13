import { test, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { createLtxI2vPromptCandidate } from "@/lib/projects/prompt-candidate-record";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "director-specialist-route-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = path.join(sandbox, "data");
process.env.COMFY_OUTPUT_DIR = path.join(sandbox, "outputs");
const store = await import("@/lib/projects/store");
const director = await import("@/lib/projects/director");
const { cockpitDb } = await import("@/lib/server/sqlite");
let specialistCalls = [], chatCalls = 0, releases = [], entryWaiters = [], hold = false, failure = false, unrelatedFilmQuestion = false;
const waitForCalls = count => specialistCalls.length >= count ? Promise.resolve() : new Promise(resolve => entryWaiters.push({count,resolve}));
const AT = "2026-10-20T20:00:00.000Z", jobId = "single-planning-job";
const candidateFor = (project, shot) => createLtxI2vPromptCandidate({ projectId: project.id, shotId: shot.id,
  shotRevision: shot.updatedAt, sourcePrompt: shot.motionPrompt, keyframe: shot.keyframe,
  keyframeIdentity: { sha256: "a".repeat(64), byteLength: 12 }, id: jobId, issuedAt: AT,
  sourceFields: { initialFraming: { mode: "source-owned" }, action: { mode: "text", text: "The human lowers into a balanced crouch." },
    interaction: { mode: "not-applicable" }, performance: { mode: "not-applicable" }, camera: { mode: "static" },
    audio: { mode: "not-applicable" }, atmosphere: { mode: "source-owned" } } });
mock.module("@/lib/director/motion-planning-server", { namedExports: {
  registerDirectorMotionPlanningPass: () => () => {},
  directorMotionDraftSource: () => { throw new Error("Specialist route cases must not enter literal motion preview issuance."); },
  executeDirectorMotionDraft: async input => {
    // The real specialist owner binds the recorded request before creating a
    // planning job or calling a model. Count only requests that pass that owner.
    director.bindDirectorMotionDraftRequest(input.projectId, input.requestId,
      { shotId: input.shotId, userMessageId: input.userMessageId, sourceSha: "b".repeat(64) });
    specialistCalls.push(input);
    for (const waiter of entryWaiters) if (specialistCalls.length >= waiter.count) waiter.resolve();
    input.onExecution?.({ phase: "waiting-capacity", planningJobId: jobId, retryable: false });
    if (hold) await new Promise(resolve => { releases.push(resolve); });
    if (failure) return { source: "failed", text: "The specialist result was invalid; nothing was saved or rendered.",
      roomPassId: "one-room", planningJobId: jobId, evidence: [], motionProposalError: "Invalid motion draft." };
    const project = await store.getProjectReadOnly(input.projectId), shot = project.shots.find(row => row.id === input.shotId);
    return { source: "director", text: "Here is the proposed motion. Review these exact words before saving.",
      roomPassId: "one-room", planningJobId: jobId, evidence: ["one specialist planning job"], motionCandidate: candidateFor(project, shot) };
  },
} });
mock.module("@/lib/director/conversation-server", { namedExports: { answerDirectorConversation: async () => {
  chatCalls++; return { source: "director", text: "Ordinary 4B advice.", roomPassId: null, evidence: [] };
},
/* The route settles every answer against the reading it takes after it (PT1); this stub's answers are shown as they are. */
settleDirectorAnswer: async ({ answer }) => ({ answer, settled: "kept", failed: answer.source === "failed" || answer.source === "offline", retryable: false }),
/* The Editor clarification's delivery check (V1 closeout, claims): no Editor turn runs here. */
directorCheckedEditorReply: async result => result, readDirectorRecordedClaims: async () => { throw new Error("not read in this test"); },
/* r15: the planning-phase predicate imports this; a Film with Shots never reaches that branch, so no records request here. */
directorTurnRecords: () => ({ request: null }) } });
const realConversation=await import("@/lib/director/project-conversation-server");
mock.module("@/lib/director/project-conversation-server",{namedExports:{...realConversation,readDirectorConversation:async project=>{
  const current=await realConversation.readDirectorConversation(project);
  return unrelatedFilmQuestion?{...current,question:{binding:{messageId:"unrelated-film-question",projectId:project.id,stage:"film-shots",key:"scene-1",artifactId:"old-film-shots",artifactVersion:1,contentSha:"c".repeat(64),inputsSha:"d".repeat(64)},options:[]}}:current;
}}});
const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const text = "Please prepare a corrected motion instruction for this shot. Only Shot 4 should guide his hand. Do not render or change the opening image.";
const ctx = { params: Promise.resolve({ projectId: "specialist-route-project" }) };
const post = body => POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), ctx);
const body = { requestId: "one-source-bound-request", text, shotId: "selected-shot" };

beforeEach(async context => {
  specialistCalls = []; chatCalls = 0; releases = []; entryWaiters = []; hold = false; failure = false; unrelatedFilmQuestion = false;
  context.mock.method(globalThis, "fetch", async () => new Response("Read-only fixture inventory unavailable", { status: 503 }));
  await fs.mkdir(process.env.ZB_TEST_PROJECT_DATA_DIR, { recursive: true });
  const shot = { ...mkShot({ id: "selected-shot", index: 3, label: "Approach", prompt: "The accepted opening.", keyframe: ref("kept.png") }),
    motionPrompt: "The human stands beside the light form.", createdAt: AT, updatedAt: AT };
  const project = mkProject([shot, mkShot({ id: "next-shot", index: 4, label: "Guidance" })],
    { id: "specialist-route-project", kind: "visual", name: "One motion revision", brief: "A human and a light form enter a chamber.", createdAt: AT, updatedAt: AT });
  await fs.writeFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }));
  cockpitDb().prepare("DELETE FROM director_ledger WHERE project_id = ?").run(project.id);
});

test("explicit motion drafting uses the specialist owner and persisted candidate, never the conversational model", async () => {
  const before = await store.getProjectReadOnly("specialist-route-project");
  const response = await post(body), result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(specialistCalls.length, 1); assert.equal(chatCalls, 0);
  assert.equal(result.planningJobId, jobId);
  assert.equal(result.assistantMessage.conversation.source, "planner");
  assert.equal(result.assistantMessage.conversation.jobId, jobId);
  assert.equal(result.assistantMessage.conversation.motionCandidate.id, jobId);
  assert.deepEqual(await store.getProjectReadOnly(before.id), before);
  const reconnected = await (await GET(new Request("http://sandbox/api"), ctx)).json();
  assert.equal(reconnected.messages.find(row => row.id === result.assistantMessage.id).conversation.motionCandidate.id, jobId);
  const replay = await (await post(body)).json();
  assert.equal(replay.replayed, true); assert.equal(specialistCalls.length, 1); assert.equal(chatCalls, 0);
  assert.equal(replay.assistantMessage.id, result.assistantMessage.id);
});

test("a pending reconnect observes the same bound specialist request and preserves one pair of chat turns", { timeout: 10000 }, async context => {
  hold = true;
  const pending = [];
  context.after(async () => { hold = false; for (const release of releases) release(); await Promise.allSettled(pending); });
  const original = post(body); pending.push(original);
  await waitForCalls(1);
  assert.equal(specialistCalls.length, 1, "the canonical POST delegated before waiting");
  const current = await (await GET(new Request("http://sandbox/api"), ctx)).json();
  assert.equal(current.state.execution.planningJobId, jobId);
  assert.equal(current.state.execution.phase, "waiting-capacity");
  const reconnect = post(body); pending.push(reconnect);
  await waitForCalls(2);
  assert.equal(specialistCalls.length, 2, "a second observer attaches to the existing specialist request");
  assert.equal(specialistCalls[1].userMessageId, specialistCalls[0].userMessageId);
  hold = false; for (const release of releases) release();
  const responses = await Promise.all([original, reconnect]);
  assert.ok(responses.every(response => response.status === 200));
  const snapshot = await (await GET(new Request("http://sandbox/api"), ctx)).json();
  assert.equal(snapshot.messages.filter(row => row.role === "user").length, 1);
  assert.equal(snapshot.messages.filter(row => row.conversation?.motionCandidate?.id === jobId).length, 1);
  assert.equal(snapshot.state.execution.retryable, false);
  assert.equal(chatCalls, 0);
});

test("specialist failure is terminal without a 4B fallback, candidate, or retry allowance", async () => {
  failure = true;
  const response = await post(body), result = await response.json();
  assert.equal(response.status, 200); assert.equal(specialistCalls.length, 1); assert.equal(chatCalls, 0);
  assert.equal(result.assistantMessage.conversation.motionCandidate, undefined);
  assert.equal(result.assistantMessage.conversation.motionProposalError, "Invalid motion draft.");
  const snapshot = await (await GET(new Request("http://sandbox/api"), ctx)).json();
  assert.equal(snapshot.state.execution.phase, "failed"); assert.equal(snapshot.state.execution.retryable, false);
  assert.equal((await post({ ...body, retry: true })).status, 409);
  assert.equal(specialistCalls.length, 1); assert.equal(chatCalls, 0);
});

test("an explicit other-Shot draft cannot be silently rebound or sent to the 4B", async () => {
  const response = await post({ ...body, text: "Prepare corrected motion for Shot 4." }), result = await response.json();
  assert.equal(specialistCalls.length, 0); assert.equal(chatCalls, 0);
  assert.equal(result.assistantMessage.conversation.motionCandidate, undefined);
  assert.match(result.assistantMessage.text, /selected|Shot|scope/i);
});

test("a one-Shot fresh motion draft preserves all earlier drafts without treating all history as a group target", async () => {
  const before = await store.getProjectReadOnly("specialist-route-project");
  const request = { ...body, requestId: "fresh-motion-preserve-all-history", text: "Please draft one new motion instruction for Shot 3, Instability Sensed, from its approved opening and the following physical requirements. Keep all earlier drafts as history. The human lowers from standing into a balanced crouch while extending one hand toward the central cracked crystal. His fingertips finish visibly short of the crystal's surface, holding a clear air gap without contact. The cracked crystal stays fixed in the fractured floor for the entire shot. The complete flowing light-being hovers to the crystal's right, at the human's original standing chest height, recognizable and visibly separated from the crystal and floor by dark air. The view keeps the human, floor-bound crystal and entire hovering form visible in the accepted opening composition; describe that framing once. The hand-guiding adjustment belongs only to the following shot. Keep that next shot unchanged. Add no appearance descriptions, objects or extra actions. Return one draft for review, without saving or rendering." };
  const response = await post(request), result = await response.json();
  assert.equal(response.status, 200); assert.equal(specialistCalls.length, 1); assert.equal(chatCalls, 0);
  assert.equal(specialistCalls[0].shotId, "selected-shot"); assert.equal(specialistCalls[0].text, request.text);
  assert.equal(result.assistantMessage.conversation.motionCandidate.shotId, "selected-shot");
  assert.deepEqual(await store.getProjectReadOnly(before.id), before, "all Shots and saved instructions remain unchanged");
  const replay = await (await post(request)).json();
  assert.equal(replay.replayed, true); assert.equal(specialistCalls.length, 1);
  assert.equal(replay.assistantMessage.id, result.assistantMessage.id);
});

test("an explicit Shot 4 draft uses its matching source-bound request context without changing either Shot", async () => {
  await store.updateShot("specialist-route-project", "next-shot", { keyframe: ref("following-opening.png"), motionPrompt: "The light form prepares the following adjustment." });
  const before = await store.getProjectReadOnly("specialist-route-project");
  const request = { ...body, requestId: "explicit-shot-four-motion-draft", shotId: "next-shot", text: "Please draft one new motion instruction for Shot 4. Keep all previous drafts as history. Do not save or render." };
  const response = await post(request), result = await response.json();
  assert.equal(response.status, 200); assert.equal(specialistCalls.length, 1); assert.equal(chatCalls, 0);
  assert.equal(specialistCalls[0].shotId, "next-shot");
  assert.equal(result.assistantMessage.conversation.motionCandidate.shotId, "next-shot");
  assert.deepEqual(await store.getProjectReadOnly(before.id), before);
});

test("a raw Shot 3 request context cannot be rebound to an explicit valid Shot 4 draft", async () => {
  await store.updateShot("specialist-route-project", "next-shot", { keyframe: ref("following-opening.png"), motionPrompt: "The light form prepares the following adjustment." });
  const before = await store.getProjectReadOnly("specialist-route-project");
  const response = await post({ ...body, requestId: "conflicting-frozen-shot-context", text: "Please draft one new motion instruction for Shot 4. Keep all previous drafts as history. Do not save or render." });
  const result = await response.json();
  assert.equal(specialistCalls.length, 0); assert.equal(chatCalls, 0);
  assert.equal(result.assistantMessage?.conversation?.motionCandidate, undefined);
  assert.match(result.error ?? result.assistantMessage?.text ?? "", /selected|Shot|scope|context|recorded|rebound/i);
  assert.equal(director.readDirectorMotionDraftRequest(before.id, "conflicting-frozen-shot-context").motionDraft, undefined,
    "canonical binding refuses before any planning admission or specialist completion");
  assert.deepEqual(await store.getProjectReadOnly(before.id), before);
});

test("a group motion draft still refuses specialist admission", async () => {
  const before = await store.getProjectReadOnly("specialist-route-project");
  await post({ ...body, requestId: "actual-multiple-shots-motion-draft", text: "Please draft motion instructions for Shots 3 and 4. Do not save or render." });
  assert.equal(specialistCalls.length, 0); assert.equal(chatCalls, 0);
  assert.deepEqual(await store.getProjectReadOnly(before.id), before);
});

test("ordinary all/every/each motion targets are not silently narrowed to the focused Shot", async () => {
  const before = await store.getProjectReadOnly("specialist-route-project");
  for (const [index, target] of ["all shots", "every shot", "each shot", "both remaining shots", "all of them"].entries()) {
    const result = await (await post({ ...body, requestId: `grouped-motion-${index}`,
      text: `Please draft motion for ${target}. Do not save or render.` })).json();
    assert.equal(result.assistantMessage.conversation.motionCandidate, undefined);
    assert.match(result.assistantMessage.text, /one exact Shot/);
  }
  assert.equal(specialistCalls.length, 0); assert.equal(chatCalls, 0);
  assert.deepEqual(await store.getProjectReadOnly(before.id), before);
});

test("canonical questions about preparing motion remain 4B advice without specialist admission", async () => {
  for (const [index, text] of ["How should I write a motion instruction?", "Explain how to prepare a motion prompt."].entries()) {
    const response = await post({ ...body, requestId: `motion-advice-${index}`, text }), result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.assistantMessage.text, "Ordinary 4B advice.");
    assert.equal(result.assistantMessage.conversation.motionCandidate, undefined);
  }
  assert.equal(specialistCalls.length, 0); assert.equal(chatCalls, 2);
});

async function showCandidate() {
  const project=await store.getProjectReadOnly("specialist-route-project"),shot=project.shots.find(row=>row.id==="selected-shot");
  return director.appendDirectorMessage(project.id,{role:"assistant",shotId:shot.id,shotLabel:shot.label,text:"Review the current motion proposal.",
    conversation:{kind:"reply",source:"planner",motionCandidate:candidateFor(project,shot)}});
}

test("ordinary feedback on the displayed candidate uses the same Shot specialist and survives replay", async () => {
  const previous=await showCandidate(),before=await store.getProjectReadOnly("specialist-route-project");
  unrelatedFilmQuestion=true;
  const feedback={requestId:"ordinary-candidate-feedback",shotId:"selected-shot",replyToMessageId:"unrelated-film-question",text:"Please fix that. Keep the hand visibly short of the crystal. Preserve continuity with Shot 4."};
  const response=await post(feedback),result=await response.json();
  assert.equal(response.status,200);assert.equal(chatCalls,0);assert.equal(specialistCalls.length,1);
  assert.equal(specialistCalls[0].shotId,"selected-shot");assert.equal(specialistCalls[0].revisionOfMessageId,previous.id);
  assert.equal(result.assistantMessage.conversation.source,"planner");
  assert.deepEqual(await store.getProjectReadOnly(before.id),before);
  const reconnected=await(await GET(new Request("http://sandbox/api"),ctx)).json();
  assert.ok(reconnected.messages.some(row=>row.id===previous.id),"the original candidate remains history");
  assert.ok(reconnected.messages.some(row=>row.id===result.assistantMessage.id));
  const replay=await(await post(feedback)).json();
  assert.equal(replay.replayed,true);assert.equal(specialistCalls.length,1);assert.equal(replay.assistantMessage.id,result.assistantMessage.id);
});

test("feedback without a motion candidate remains conversation and another-Shot feedback cannot trigger inference", async () => {
  await post({requestId:"missing-motion-candidate",text:"That still looks off. Please fix that."});
  assert.equal(specialistCalls.length,0);assert.equal(chatCalls,1);
  await showCandidate();
  await post({requestId:"unfocused-feedback",text:"That still looks off. Please fix that."});
  assert.equal(specialistCalls.length,0);assert.equal(chatCalls,2,"an old candidate in chat is not a selected Shot");
  const result=await(await post({requestId:"wrong-shot-candidate",shotId:"selected-shot",text:"Please fix that for Shot 4."})).json();
  assert.equal(specialistCalls.length,0);assert.equal(chatCalls,2);assert.match(result.assistantMessage.text,/selected|Shot|scope/i);
});

test("candidate questions, declines and save or render commands are not motion revision authorization", async () => {
  await showCandidate();
  for(const[index,text]of ["Why does that repeat the framing?","How would you fix that?","Should I revise this?","Do not fix that.","I don't want you to fix that.","I don’t want you to fix that.","Explain why you would revise this.","Save that.","Render it.","No, keep it as it is."].entries()) {
    await post({requestId:`candidate-no-inference-${index}`,shotId:"selected-shot",text});
  }
  assert.equal(specialistCalls.length,0);
});

test("explicit typed commands retain priority over candidate feedback",async()=>{
  await showCandidate();
  const result=await(await post({requestId:"explicit-command-priority",shotId:"selected-shot",text:"Please fix that.",command:{kind:"unsupported-command"}})).json();
  assert.ok(result.error);assert.equal(specialistCalls.length,0);assert.equal(chatCalls,0);
});
