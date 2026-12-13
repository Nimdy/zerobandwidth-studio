/**
 * AN ANSWER WRITTEN WHILE THE RECORDS CHANGED (wave 2 step 3, PT1). The Director evaluation's A13 was a records answer
 * withheld because a planning draft landed 70 ms after the question; A7's timeout read "records changed"; K5b's finished
 * answer could not be retried. The settling reads the two retrievals the route already makes, on isolated store data
 * (tests/setup.mjs), and calls no model.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const planningJobs = await import("@/lib/projects/planning/job-store");
const { readDirectorConversation } = await import("@/lib/director/project-conversation-server");
const { answerDirectorConversation, settleDirectorAnswer, directorRecordChanges, DIRECTOR_REREAD_NOTE } = await import("@/lib/director/conversation-server");
const { DIRECTOR_SOURCE_CHANGED_NOTE } = await import("@/lib/director/conversation-types");
const { DIRECTOR_RECORDS_LEAD } = await import("@/lib/director/project-facts");
const { appendDirectorMessage } = await import("@/lib/projects/director");
const { startRoomPass } = await import("@/lib/brain/room-pass");
const { emitTrace } = await import("@/lib/trace/runtime");
const { logActivity } = await import("@/lib/projects/activity");

/* No model is reachable: a settled records answer must never need one. */
function noBrain(context) {
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) { assert.equal(init.method ?? "GET", "GET"); return new Response("unavailable", { status: 503 }); }
    throw new Error(`no model, health or tokenizer call is allowed here: ${href}`);
  });
}

async function changedFilm() {
  const created = await store.createProject({ name: `Settle ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty and watches the still water." });
  const project = await store.getProjectReadOnly(created.id);
  const before = await readDirectorConversation(project);
  const renamed = `Renamed ${randomUUID()}`;
  await store.updateProject(created.id, { name: renamed });
  planningJobs.createPlanningJob({ projectId: created.id, stage: "film-look", key: "", inputsSha: "0".repeat(64), passVersion: "film-look@settle" });
  const after = await store.getProjectReadOnly(created.id);
  const current = await readDirectorConversation(after);
  return { project, before, after, current, renamed };
}
const inputFor = (project, production, text) => ({ project, text, focusShot: null, turns: [], fieldSummary: "", production });

test("a records answer is read again from the current records, with a note, and no model is asked", async context => {
  noBrain(context);
  const f = await changedFilm();
  assert.notEqual(f.before.state.retrieval.sourceSha, f.current.state.retrieval.sourceSha, "precondition: the records changed");
  const input = inputFor(f.project, f.before, "What project are we currently making?");
  const answer = await answerDirectorConversation(input);
  assert.equal(answer.source, "facts", "precondition: a records question");
  assert.ok(!answer.text.includes(f.renamed), "precondition: the first read names the old project");
  const settled = await settleDirectorAnswer({ answer, input, current: { project: f.after, reading: f.current } });
  assert.equal(settled.settled, "re-read");
  assert.equal(settled.answer.source, "facts");
  assert.ok(settled.answer.text.includes(f.renamed), "the re-read answer names the current project");
  assert.deepEqual(settled.answer.reading.validation, [DIRECTOR_REREAD_NOTE]);
  assert.equal(settled.answer.reading.stateSourceSha, f.current.state.retrieval.sourceSha, "it binds the reading it was read from");
  assert.equal(settled.failed, false);
  const fresh = await answerDirectorConversation(inputFor(f.after, f.current, "What project are we currently making?"));
  assert.equal(settled.answer.text, fresh.text, "the same text the same question answers on the current state");
});

test("a model answer written from the earlier records is withheld, retryable, and says what changed", async context => {
  noBrain(context);
  const f = await changedFilm();
  const answer = { text: "Keep the jetty shot wide so the water reads.", source: "director", roomPassId: "pass-settle", evidence: ["model"],
    reading: { mode: "creative", sources: [], timings: {}, modelInvoked: true, validation: [], status: "completed" } };
  const settled = await settleDirectorAnswer({ answer, input: inputFor(f.project, f.before, "Suggest how to frame the jetty."), current: { project: f.after, reading: f.current } });
  assert.equal(settled.settled, "withheld");
  assert.equal(settled.withheld, "source-changed");
  assert.equal(settled.retryable, true);
  assert.equal(settled.failed, true);
  assert.ok(!settled.answer.text.includes(answer.text), "the earlier answer is not shown as current");
  assert.match(settled.answer.text, /Three Film pitches was queued/, "the queued pass is named in the card's words");
  assert.match(settled.answer.text, /Retry this message for an answer from the current records\./);
  assert.deepEqual(settled.answer.reading.validation, [DIRECTOR_SOURCE_CHANGED_NOTE]);
  assert.equal(settled.answer.roomPassId, "pass-settle", "the raw answer stays in its Room Pass");
});

test("a failed reply keeps its own opening, then the current records without the records' lead", async context => {
  noBrain(context);
  const f = await changedFilm();
  const lead = "Model request failed: Brain did not answer within 180000ms. No model answer was accepted. You can retry this exact message without repeating a production action.";
  const answer = { text: `${lead}\n\nNext step: Story.`, lead, source: "failed", roomPassId: "pass-failed", evidence: [],
    reading: { mode: "creative", sources: [], timings: {}, modelInvoked: true, validation: [], status: "failed", error: "Brain did not answer within 180000ms." } };
  const settled = await settleDirectorAnswer({ answer, input: inputFor(f.project, f.before, "Suggest how to frame the jetty."), current: { project: f.after, reading: f.current } });
  assert.equal(settled.settled, "lead-kept");
  assert.ok(settled.answer.text.startsWith(`${lead}\n\nThe project records changed while I was waiting. The current records:\n\n`));
  assert.ok(settled.answer.text.includes(f.renamed));
  assert.ok(!settled.answer.text.includes(DIRECTOR_RECORDS_LEAD), "records appended after another sentence carry no lead");
  assert.ok(!settled.answer.text.includes("Next step: Story."), "guidance read before the change is not shown");
  assert.equal(settled.retryable, true);
  assert.equal(settled.withheld, undefined);
});

test("with equal sources the answer is returned itself", async context => {
  noBrain(context);
  const created = await store.createProject({ name: `Settle same ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const project = await store.getProjectReadOnly(created.id);
  const reading = await readDirectorConversation(project), again = await readDirectorConversation(project);
  assert.equal(reading.state.retrieval.sourceSha, again.state.retrieval.sourceSha, "precondition: nothing changed");
  const answer = { text: "A suggestion.", source: "director", roomPassId: "pass-same", evidence: [] };
  const settled = await settleDirectorAnswer({ answer, input: inputFor(project, reading, "Suggest a framing."), current: { project, reading: again } });
  assert.equal(settled.answer, answer);
  assert.equal(settled.settled, "kept");
});

/*
 * ROUTINE WRITES DURING A TURN DO NOT MOVE THE SOURCE (review, 2026-11-24): the turn's own chat rows, its Room Pass, its
 * trace and activity rows, and a running planning pass's heartbeat. Only those happen in every turn, so if any of them
 * moved the retrieval's sourceSha every model answer would be withheld. (A planning pass starting or finishing, a draft
 * landing, a render finishing or this machine's model list changing does move it, by design: PT1 keeps that material.)
 */
test("the turn's own rows, its Room Pass, traces and a planning heartbeat leave the source unchanged", async context => {
  noBrain(context);
  const created = await store.createProject({ name: `Settle routine ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty and watches the still water." });
  const job = planningJobs.createPlanningJob({ projectId: created.id, stage: "film-notes", key: "", inputsSha: "1".repeat(64), passVersion: "film-notes@settle-routine" });
  const runner = `settle-routine-${randomUUID()}`;
  const claimed = planningJobs.claimNextPlanningJob(runner, { stages: ["film-notes"], foreignFreshAfter: new Date().toISOString() });
  assert.equal(claimed.job?.id, job.id, "precondition: the pass is running");
  const project = await store.getProjectReadOnly(created.id);
  const before = await readDirectorConversation(project);
  await appendDirectorMessage(created.id, { role: "user", shotId: null, shotLabel: null, text: "Suggest how to frame the jetty." });
  const pass = startRoomPass({ pass: "director", projectId: created.id }, { brain: async () => "Keep it wide." });
  await pass.chat([{ role: "user", content: "Suggest how to frame the jetty." }], { maxTokens: 50 });
  pass.finish({ status: "ok", summary: "answered", result: { promptTokens: 10 } });
  await appendDirectorMessage(created.id, { role: "assistant", shotId: null, shotLabel: null, text: "Keep it wide.", action: "reply", roomPassId: pass.id,
    conversation: { kind: "reply", source: "advisor", reading: { mode: "creative", sources: [], timings: {}, modelInvoked: true, validation: [], status: "completed" } } });
  emitTrace({ source: "director", kind: "conversation-answer", projectId: created.id, message: "Director reply from director", meta: { modelInvoked: true } });
  await logActivity(created.id, "director", "Director · reply");
  assert.equal(planningJobs.heartbeatPlanningJob(job.id, runner), true, "precondition: the pass beat");
  const after = await readDirectorConversation(await store.getProjectReadOnly(created.id));
  assert.equal(after.state.retrieval.sourceSha, before.state.retrieval.sourceSha);
  const answer = { text: "Keep it wide.", source: "director", roomPassId: pass.id, evidence: [] };
  const settled = await settleDirectorAnswer({ answer, input: inputFor(project, before, "Suggest how to frame the jetty."), current: { project, reading: after } });
  assert.equal(settled.settled, "kept"); assert.equal(settled.answer, answer, "the model answer is shown");
});

test("a records answer whose question no longer reads as one is withheld without claiming a Room Pass it never had", async context => {
  noBrain(context);
  const f = await changedFilm();
  const answer = { text: "From the current project records: ...", source: "facts", roomPassId: null, evidence: [],
    reading: { mode: "records", sources: [], timings: {}, modelInvoked: false, validation: [], status: "completed" } };
  const settled = await settleDirectorAnswer({ answer, input: inputFor(f.project, f.before, "Suggest how to frame the jetty."), current: { project: f.after, reading: f.current } });
  assert.equal(settled.settled, "withheld");
  assert.doesNotMatch(settled.answer.text, /Room Pass/, "no model was asked, so nothing was recorded in a Room Pass");
  assert.match(settled.answer.text, /Retry this message/);
});

/*
 * ONLY A CHANGE TO THE PROJECT WITHHOLDS AN ANSWER (review decision, 2026-11-24). This machine's facts (ComfyUI's model
 * listing, the memory policy, the switch hold), a read that failed, and the Director's own internal specialist pass (a
 * motion draft, critic conflict 15) move the retrieval's sourceSha but are not project records.
 */
const hostFacts = (changed) => async () => ({ profileId: "dgx-spark", profileSource: "test", arch: "arm64", memoryModel: "unified", physicalCapacityBytes: 128,
  observedAt: changed ? "2026-11-24T10:00:30.000Z" : "2026-11-24T10:00:00.000Z", modelListingReadable: !changed, memoryPolicy: changed ? "d0" : "studio",
  memorySwitch: { available: !changed, setBy: "guardian", hold: changed ? { since: "2026-11-24T10:00:20.000Z", detail: "a switch failed" } : null },
  packages: [{ id: "ltx25-i2v-two-stage", hostEligible: true, operationalStatus: "sovereign", hostRefusal: null, runtimeRefusal: null, memoryPolicyRequirement: null,
    missingWeights: [], installed: changed ? null : true }], admission: "not-requested", error: changed ? "System/Engines facts could not be read." : null });

test("a model answer written while only this machine's facts and a read error moved is shown as it was written", async context => {
  noBrain(context);
  const created = await store.createProject({ name: `Settle host ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty and watches the still water." });
  const project = await store.getProjectReadOnly(created.id);
  const before = await readDirectorConversation(project, { hardware: hostFacts(false) });
  const after = await readDirectorConversation(project, { hardware: hostFacts(true),
    productionAuthorizations: async () => { throw new Error("Production authorizations could not be read: the store was busy."); } });
  assert.notEqual(after.state.retrieval.sourceSha, before.state.retrieval.sourceSha, "precondition: the whole material moved");
  assert.equal(after.state.retrieval.recordsSha, before.state.retrieval.recordsSha, "the project's own records did not");
  const answer = { text: "Keep the jetty shot wide so the water reads.", source: "director", roomPassId: "pass-host", evidence: ["model"],
    reading: { mode: "creative", sources: [], timings: {}, modelInvoked: true, validation: [], status: "completed",
      provenance: { version: 1, path: "general", why: "test", model: null, operation: null, context: { stateSourceSha: null, records: [], counted: [], sections: null },
        latency: { answerMs: null, firstWordMs: null, inferenceMs: null }, tokens: null, delivery: { delivered: true, withheldBy: [], stoppedBy: null, truncated: null } } } };
  const settled = await settleDirectorAnswer({ answer, input: inputFor(project, before, "Suggest how to frame the jetty."), current: { project, reading: after } });
  assert.equal(settled.settled, "records-unchanged");
  assert.equal(settled.answer.text, answer.text, "the answer is delivered");
  assert.deepEqual(settled.answer.reading.validation, [], "with no withheld note");
  assert.equal(settled.failed, false); assert.equal(settled.withheld, undefined);
  assert.equal(settled.answer.reading.provenance.delivery.settled, "records-unchanged");
  /* A failed reply keeps its own words too, with no "records changed" after them. */
  const failedAnswer = { text: "Model request failed: x", lead: "Model request failed: x", source: "failed", roomPassId: "pass-f", evidence: [] };
  const failedSettled = await settleDirectorAnswer({ answer: failedAnswer, input: inputFor(project, before, "Suggest."), current: { project, reading: after } });
  assert.equal(failedSettled.answer.text, failedAnswer.text);
});

test("the Director's own motion-draft pass starting during a turn is not a project change, and its stage id is never shown", async context => {
  noBrain(context);
  const created = await store.createProject({ name: `Settle internal ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty and watches the still water." });
  const project = await store.getProjectReadOnly(created.id);
  const before = await readDirectorConversation(project);
  planningJobs.createPlanningJob({ projectId: created.id, stage: "director-motion-draft", key: `shot-${randomUUID()}`, inputsSha: "2".repeat(64), passVersion: "director-motion-draft@1" });
  const after = await readDirectorConversation(project);
  assert.notEqual(after.state.retrieval.sourceSha, before.state.retrieval.sourceSha, "precondition: the retrieval sees the pass");
  assert.equal(after.state.retrieval.recordsSha, before.state.retrieval.recordsSha);
  const answer = { text: "Keep the jetty shot wide so the water reads.", source: "director", roomPassId: "pass-internal", evidence: [] };
  const settled = await settleDirectorAnswer({ answer, input: inputFor(project, before, "Suggest how to frame the jetty."), current: { project, reading: after } });
  assert.equal(settled.settled, "records-unchanged"); assert.equal(settled.answer, answer);
  assert.deepEqual(directorRecordChanges(before, after), [], "no clause names director-motion-draft");
});

test("a record change beside a host-fact change still withholds the model answer", async context => {
  noBrain(context);
  const f = await changedFilm();
  const after = await readDirectorConversation(f.after, { hardware: hostFacts(true) });
  assert.notEqual(after.state.retrieval.recordsSha, f.before.state.retrieval.recordsSha, "precondition: the project's records moved");
  const answer = { text: "Keep the jetty shot wide so the water reads.", source: "director", roomPassId: "pass-both", evidence: [] };
  const settled = await settleDirectorAnswer({ answer, input: inputFor(f.project, f.before, "Suggest how to frame the jetty."), current: { project: f.after, reading: after } });
  assert.equal(settled.settled, "withheld"); assert.equal(settled.withheld, "source-changed");
});
