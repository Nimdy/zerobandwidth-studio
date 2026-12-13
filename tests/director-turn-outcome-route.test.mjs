/**
 * THE TURN OUTCOME THROUGH THE REAL ROUTE, WITH ITS OWNERS WRAPPED (S1 review H1 and L7, 2026-11-27).
 *
 * H1: the route may say a refused command "saved nothing" only when it refused before the command's owner was called.
 * Once the planning or story owner ran, a later throw (the owner's own after its write, the reread, the reply's write)
 * can follow a saved change; the refusal then says the change could not be confirmed, never "nothing".
 * L7: the story, Editor-apply and motion-draft outcomes are wired on the real route.
 *
 * The owners are the real ones, wrapped through `mock.module` before the route is imported: a wrapper can throw AFTER
 * the real owner wrote, and a queue writes a real planning job record without waking the runner. No model, GPU or
 * network is reached (the stub fetch refuses everything).
 */
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const artifactStore = await import("@/lib/projects/planning/artifact-store");
const planningJobs = await import("@/lib/projects/planning/job-store");
const { filmNotesStageDefinition } = await import("@/lib/projects/planning/stages/film-notes");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const realConversation = await import("@/lib/director/project-conversation-server");
const realStory = await import("@/lib/director/story-development-server");
const realEdit = await import("@/lib/director/edit-sequence-conversation");
const realMotion = await import("@/lib/director/motion-planning-server");
const { DIRECTOR_UNCHANGED_WORDS, DIRECTOR_UNCONFIRMED_WORDS, directorRefusedCommandOutcome } = await import("@/lib/director/turn-outcome");
const { planningSha, planningJsonValue } = await import("@/lib/projects/planning/staleness");
const { appendDirectorMessage, readDirectorMessages } = await import("@/lib/projects/director");

/* What each wrapper does this test: throw after the real owner wrote, or not. */
const after = { planning: false, story: false };
/* A write an owner makes outside the records sha, then a throw, in place of the owner (recheck LOWs). */
const inject = { planning: null, story: null };
/** A queue that writes a real planning job record (the store's own writer) without waking the planning runner. */
const queue = async (projectId, stage, options) => ({ status: 202, body: { planningJobId: planningJobs.createPlanningJob({ projectId, stage, key: options.key,
  inputsSha: "f".repeat(64), passVersion: `${stage}@outcome-route` }).id } });
const motionDraft = { planningJobId: null };

mock.module("@/lib/director/project-conversation-server", { namedExports: { ...realConversation,
  executeDirectorPlanningCommand: async (...args) => {
    if (inject.planning) { await inject.planning(args[0]); throw new Error("The owner failed after its write."); }
    const result = await realConversation.executeDirectorPlanningCommand(...args);
    if (after.planning) throw new Error("The disk filled after the acceptance was written.");
    return result;
  } } });
mock.module("@/lib/director/story-development-server", { namedExports: { ...realStory,
  executeDirectorStoryCommand: async input => {
    if (inject.story) { await inject.story(input.projectId); throw new Error("The owner failed after its write."); }
    const result = await realStory.executeDirectorStoryCommand(input, { queue, job: planningJobs.getPlanningJob });
    if (after.story) throw new Error("Recording the story's planning job failed after the queue.");
    return result;
  } } });
mock.module("@/lib/director/edit-sequence-conversation", { namedExports: { ...realEdit,
  executeDirectorEditSequenceReview: async input => ({ text: "The reviewed edit is saved: 4.000 seconds.", reading: {},
    editSequenceApplied: { messageId: input.command.reviewMessageId, sourceSha256: input.command.sourceSha256, entryId: "entry-the-history-lacks",
      sequenceSha256: "e".repeat(64), replayed: false } }) } });
mock.module("@/lib/director/motion-planning-server", { namedExports: { ...realMotion,
  executeDirectorMotionDraft: async input => {
    motionDraft.planningJobId = planningJobs.createPlanningJob({ projectId: input.projectId, stage: "director-motion", key: input.shotId, inputsSha: "a".repeat(64),
      passVersion: "director-motion@outcome-route" }).id;
    return { text: "A motion draft for review.", source: "director", roomPassId: null, evidence: ["fixture specialist"], planningJobId: motionDraft.planningJobId };
  } } });
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const claims = outcome => outcome?.statements.map(row => [row.claim, row.text]);
function offline(context) {
  context.mock.method(globalThis, "fetch", async url => {
    if (String(url).startsWith("http://127.0.0.1:8188/")) return new Response("unavailable", { status: 503 });
    throw new TypeError("fetch failed");
  });
}
/** Film notes version 1 accepted by the artist, version 2 drafted and waiting. */
async function storedFilm() {
  const created = await store.createProject({ name: `Outcome route ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth walks slowly across the Old Stone Bridge at night. She stops beside the iron lamp while small wooden boats pass below." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"],
    dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const input = { projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain", model: "fixture-planner",
    inputs: await filmNotesStageDefinition.inputs(project, ""), content: reading };
  artifactStore.acceptPlanningArtifact(project.id, "film.notes", artifactStore.createPlanningDraft(input).id, { decidedBy: "artist" });
  artifactStore.createPlanningDraft(input);
  const shown = await realConversation.readDirectorConversation(await store.getProjectReadOnly(created.id));
  assert.equal(shown.question?.binding.artifactVersion, 2, "precondition: Notes version 2 is the question waiting");
  return { id: project.id, shown, context: { params: Promise.resolve({ projectId: project.id }) } };
}
const notesState = async id => (await realConversation.readDirectorConversation(await store.getProjectReadOnly(id))).state.artifacts
  .filter(row => row.kind === "film.notes").map(row => [row.version, row.status]).sort();

test("H1: a command refused before its owner was called says it saved nothing", async context => {
  offline(context);
  const f = await storedFilm(), before = await notesState(f.id);
  const stale = { ...f.shown.question.binding, contentSha: "0".repeat(64) };
  const response = await POST(post({ text: "Accept these notes.", shotId: null, requestId: `before-${randomUUID()}`, command: { kind: "accept-notes", binding: stale } }), f.context);
  const body = await response.json();
  assert.notEqual(response.status, 200);
  assert.deepEqual(claims(body.assistantMessage.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  assert.deepEqual(await notesState(f.id), before, "nothing was accepted");
  assert.deepEqual(before, [[1, "accepted"], [2, "draft"]]);
});

test("H1: the planning owner accepted, then the turn threw: the refusal never says \"saved nothing\"", async context => {
  offline(context);
  const f = await storedFilm();
  after.planning = true;
  try {
    const response = await POST(post({ text: "Accept these notes.", shotId: null, requestId: `after-${randomUUID()}`, command: { kind: "accept-notes", binding: f.shown.question.binding } }), f.context);
    const body = await response.json();
    assert.equal(response.status, 409);
    const outcome = body.assistantMessage.conversation.outcome;
    assert.deepEqual(claims(outcome), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
    assert.ok(!outcome.statements.some(row => row.claim === "unchanged"), "the write happened; the turn never says nothing");
    assert.equal(outcome.changed, false);
    assert.ok((await notesState(f.id)).some(([version, status]) => version === f.shown.question.binding.artifactVersion && status === "accepted"),
      "precondition of the regression: the owner's acceptance was written");
  } finally { after.planning = false; }
});

test("L7 story: start Film Notes through the route states the queued pass from its job record; a throw after the queue never says nothing", async context => {
  offline(context);
  const created = await store.createProject({ name: `Outcome story ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty and watches the still water." });
  const routeContext = { params: Promise.resolve({ projectId: created.id }) };
  const sourceSha = (await realStory.readDirectorStory(await store.getProjectReadOnly(created.id))).sourceSha;
  const response = await POST(post({ text: "Start Film Notes.", shotId: null, requestId: `story-${randomUUID()}`, command: { kind: "start-film-planning", sourceSha } }), routeContext);
  const body = await response.json();
  assert.equal(response.status, 200, body.error);
  const jobId = body.operation.planningJobId;
  assert.equal(planningJobs.getPlanningJob(jobId).status, "queued");
  assert.match(body.assistantMessage.text, /^Film Notes is queued through the existing Planner\./);
  assert.deepEqual(claims(body.assistantMessage.conversation.outcome), [["queued", "Film notes: a planning pass is queued."]]);
  assert.equal(body.assistantMessage.conversation.outcome.statements[0].subject.id, jobId);
  planningJobs.cancelPlanningJob(jobId);
  after.story = true;
  try {
    const failed = await (await POST(post({ text: "Start Film Notes.", shotId: null, requestId: `story-after-${randomUUID()}`, command: { kind: "start-film-planning", sourceSha } }), routeContext)).json();
    assert.deepEqual(claims(failed.assistantMessage.conversation.outcome), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
    assert.equal(planningJobs.listPlanningJobs(created.id, { stage: "film-notes" }).filter(row => row.status === "queued").length, 1, "precondition: the second queue wrote its job");
  } finally { after.story = false; }
});

test("L7 edit apply: the outcome reads the Editor as reread, and an entry the history lacks is never said as saved", async context => {
  offline(context);
  const created = await store.createProject({ name: `Outcome edit ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const body = await (await POST(post({ text: "Apply this edit.", shotId: null, requestId: `edit-${randomUUID()}`,
    command: { kind: "apply-edit-sequence-review", reviewMessageId: "review-message", sourceSha256: "d".repeat(64) } }), { params: Promise.resolve({ projectId: created.id }) })).json();
  const outcome = body.assistantMessage.conversation.outcome;
  assert.ok(outcome, "the apply carries an outcome");
  assert.deepEqual(outcome.statements, []);
  assert.deepEqual(outcome.unsupported, [{ claim: "completed", subject: { kind: "edit-entry", id: "entry-the-history-lacks", version: null }, reason: "no-entity" }]);
  assert.equal(outcome.changed, false);
});

test("L7 motion draft: the specialist's pass is stated from its job record as the route reread it", async context => {
  offline(context);
  const created = await store.createProject({ name: `Outcome motion ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const shot = await store.addShot(created.id, { label: "The rail", prompt: "the rail" });
  await store.updateShot(created.id, shot.id, { keyframe: { filename: "rail.png", subfolder: "", type: "output" } });
  const body = await (await POST(post({ text: "Please prepare a corrected motion instruction for this shot, without rendering or changing its opening image.", shotId: shot.id,
    requestId: `motion-${randomUUID()}` }), { params: Promise.resolve({ projectId: created.id }) })).json();
  assert.ok(motionDraft.planningJobId, "precondition: the wrapped specialist owner ran");
  const outcome = body.assistantMessage.conversation.outcome;
  assert.deepEqual(claims(outcome), [["queued", "The motion specialist's pass is queued."]]);
  assert.equal(outcome.statements[0].subject.id, motionDraft.planningJobId);
});

/* ── H1 refined: an owner that ran and refused is judged by the records, before and after ───────────────────────── */

test("H1 refined: the story owner's S2 version-conflict refusal changed no record, so it says it saved nothing, on the two reads", async context => {
  offline(context);
  const created = await store.createProject({ name: `Outcome drafts ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth leaves the Stone Farmhouse at dawn and walks to the jetty at the lake." });
  const p = await store.getProjectReadOnly(created.id), drafts = [];
  for (const revision of [1, 2, 3]) {
    const content = { title: `Still Water ${revision}`, outline: `Bandwidth leaves Stone Farmhouse. She walks to Lake Jetty and waits ${revision} breaths.`,
      characters: [{ name: "Bandwidth", role: "walks", design: "A woman in a coat.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }],
      locations: [{ name: "Stone Farmhouse", description: "A farmhouse." }, { name: "Lake Jetty", description: "A jetty." }] };
    const messageId = randomUUID();
    const proposal = { binding: { projectId: p.id, messageId, revision, contentSha: planningSha(planningJsonValue(content)), sourceSha: realStory.directorStorySourceSha(p) }, content, roomPassId: null };
    await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: `Story draft ${revision}.`, conversation: { kind: "reply", source: "advisor", story: proposal } }, undefined, { id: messageId });
    drafts.push(proposal);
  }
  assert.equal((await realStory.readDirectorStory(p, await readDirectorMessages(p.id, 1000))).proposal.binding.revision, 3, "precondition: draft 3 waits");
  const response = await POST(post({ text: "Make it like draft 2's ending.", shotId: null, requestId: `s2-${randomUUID()}`,
    command: { kind: "revise-story", binding: drafts[2].binding, note: "Make it like draft 2's ending." } }), { params: Promise.resolve({ projectId: p.id }) });
  const body = await response.json();
  assert.equal(response.status, 409);
  assert.match(body.assistantMessage.text, /Nothing was queued or changed/, "precondition: the owner's own S2 refusal, after the owner was called");
  const outcome = body.assistantMessage.conversation.outcome;
  assert.deepEqual(claims(outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  const [before, after, compared] = outcome.evidence;
  assert.deepEqual([before.kind, after.kind, compared.kind], ["state", "state", "derived"], "the basis is the two records reads and their comparison, not a self-assertion");
  assert.equal(before.source.sha256, after.source.sha256);
  assert.deepEqual(compared.derivation.parents, [before.id, after.id]);
  assert.deepEqual(outcome.statements[0].evidence, [compared.id]);
});

test("H1 refined: records that differ, or a read that failed, are never said as nothing", () => {
  const turn = { owner: "director_ledger:request", ref: "director-request:x" }, a = "a".repeat(64), b = "b".repeat(64), at = "2026-11-27T10:00:00.000Z";
  const d = "d".repeat(64), e = "e".repeat(64);
  const outcome = (before, after) => directorRefusedCommandOutcome({ projectId: "p", turn, before: before && { digest: d, ...before }, after: after && { digest: d, ...after } });
  assert.deepEqual(claims(outcome({ recordsSha: a, readAt: at }, { recordsSha: a, readAt: at, digest: e })), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]], "a write outside the records sha");
  assert.deepEqual(claims(outcome({ recordsSha: a, readAt: at }, { recordsSha: a, readAt: at, digest: null })), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]], "the digest unread");
  assert.deepEqual(claims(outcome({ recordsSha: a, readAt: at }, { recordsSha: a, readAt: at })), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  assert.deepEqual(claims(outcome({ recordsSha: a, readAt: at }, { recordsSha: b, readAt: at })), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]], "changed: a write, or another actor's");
  assert.deepEqual(claims(outcome({ recordsSha: a, readAt: at }, null)), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]], "the reread failed");
  assert.deepEqual(claims(outcome(null, { recordsSha: a, readAt: at })), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]], "no pre-command reading");
  assert.deepEqual(claims(outcome({ recordsSha: "not-a-sha", readAt: at }, { recordsSha: "not-a-sha", readAt: at })), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]], "no sha is invented");
});

/* ── recheck LOWs: owner writes outside the records sha are never "saved nothing" ────────────────────────────────── */

async function refusedAfter(f, injectWrite, which = "planning") {
  inject[which] = injectWrite;
  try {
    const body = which === "planning"
      ? { text: "Accept these notes.", shotId: null, requestId: `low-${randomUUID()}`, command: { kind: "accept-notes", binding: f.shown.question.binding } }
      : { text: "Start Film Notes.", shotId: null, requestId: `low-${randomUUID()}`, command: { kind: "start-film-planning", sourceSha: f.sourceSha } };
    const response = await POST(post(body), f.context);
    assert.equal(response.status, 409);
    return (await response.json()).assistantMessage.conversation.outcome;
  } finally { inject[which] = null; }
}

test("LOW 1: a kept press written by the owner before it threw is never said as nothing", async context => {
  offline(context);
  const { deferPlanningRun } = await import("@/lib/projects/planning/planning-deferred-run-server");
  const f = await storedFilm();
  const outcome = await refusedAfter(f, async projectId => deferPlanningRun({ projectId, stage: "film-notes", key: "", note: "Pass the boats first.", fresh: true,
    baseArtifactId: null, waitingFor: "listing", keyShas: ["a".repeat(64)], placeNames: ["Old Stone Bridge"], words: "Listing the bridge.", requestedAt: new Date().toISOString() }));
  assert.deepEqual(claims(outcome), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
});

test("LOW 2: a planning job created and settled before the reread is never said as nothing", async context => {
  offline(context);
  const f = await storedFilm();
  let jobId = null;
  const outcome = await refusedAfter(f, async projectId => {
    jobId = planningJobs.createPlanningJob({ projectId, stage: "film-notes", key: "", inputsSha: "9".repeat(64), passVersion: "film-notes@low-2" }).id;
    planningJobs.cancelPlanningJob(jobId);
  });
  assert.equal(planningJobs.getPlanningJob(jobId).status, "cancelled", "precondition: the job left the active set before the reread");
  assert.deepEqual(claims(outcome), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
});

test("LOW 3: an adoption that changed only the story marker is never said as nothing", async context => {
  offline(context);
  const created = await store.createProject({ name: `Outcome marker ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { treatment: "She walks to the jetty and watches the still water." });
  const project = await store.getProjectReadOnly(created.id), sourceSha = realStory.directorStorySourceSha(project);
  const f = { sourceSha, context: { params: Promise.resolve({ projectId: created.id }) } };
  const outcome = await refusedAfter(f, async projectId => {
    const saved = await store.adoptProjectStoryIfCurrent(projectId, sourceSha, { title: project.name, outline: project.treatment },
      { proposalMessageId: "story-message", contentSha: "c".repeat(64), userMessageId: "artist-turn", requestId: "adopt-request" });
    assert.equal(saved.outcome, "saved");
    assert.equal(realStory.directorStorySourceSha(saved.project), sourceSha, "precondition: only the marker changed, not the story source");
  }, "story");
  assert.deepEqual(claims(outcome), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
});
