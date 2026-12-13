/**
 * WHAT A DIRECTOR TURN DID, SAID BY THE SERVER (S1 redesign; docs/DIRECTOR_FOUNDATION.md "Design" 2, 3 and 5).
 *
 * The rule: a statement that something was requested, proposed, accepted, queued, running, completed, failed or
 * cancelled, or is current or superseded, is built from canonical records. Model text never carries one. Held here,
 * through the real owners on isolated store data (tests/setup.mjs) with the model stubbed:
 *   - a model reply claiming an acceptance or a finished revision saves nothing and its turn says so, from its own record;
 *   - a creative answer is delivered as written, with that one "saved nothing" statement beside it;
 *   - a command's statements come from its owner's result and survive only on the post-command reread's evidence:
 *     an acceptance names the version recorded, the replaced one as history, a queued pass its job's recorded status and
 *     the base version from the job record, and the version it wrote once it finished;
 *   - a read that failed is said as unread, never as "nothing running" or "nothing changed";
 *   - two projects with the same names never support each other;
 *   - the owner fixes: the accepted milestone names who decided, the accept reply reads its version from the result,
 *     and "Film Notes is queued" is said from the job record.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { mkProject } = await import("./helpers.mjs");
const { planningSha } = await import("@/lib/projects/planning/staleness");
const conversation = await import("@/lib/director/project-conversation-server");
const view = await import("@/lib/director/evidence-view");
const outcomes = await import("@/lib/director/turn-outcome");
const { evidenceSupports } = await import("@/lib/studio/kernel/evidence");
const store = await import("@/lib/projects/store");
const artifactStore = await import("@/lib/projects/planning/artifact-store");
const planningJobs = await import("@/lib/projects/planning/job-store");
const { filmNotesStageDefinition } = await import("@/lib/projects/planning/stages/film-notes");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const story = await import("@/lib/director/story-development-server");
const { testFilm } = await import("./director-test-film-fixture.mjs");

const { directorUnchangedOutcome, directorPlanningCommandOutcome, directorStoryCommandOutcome, directorEditApplyOutcome, directorMotionDraftOutcome,
  directorTurnOutcomeLines, directorTurnTextWriter, directorUnconfirmedOutcome, DIRECTOR_UNCHANGED_WORDS, DIRECTOR_UNCONFIRMED_WORDS } = outcomes;
const { directorOperationEvidence, directorStoryProposalEvidence, directorPlanningJobEvidence, directorEvidenceScope } = view;

/* ── pure fixtures: a Film's notes versions and jobs, projected by the conversation's own pure reader ─────────────── */

const PID = "outcome-film";
const ts = "2026-11-26T10:00:00.000Z";
function version(id, number, status, { projectId = PID, decidedBy = status === "accepted" || status === "superseded" ? "artist" : null } = {}) {
  const content = { reading: `Film notes reading ${number}` };
  return { id, projectId, kind: "film.notes", key: "", schemaVersion: 1, version: number, passVersion: "film-notes@4", inputs: {}, inputsSha: "b".repeat(64), content,
    contentSha: planningSha(content), findings: [], metrics: {}, origin: "brain", model: "fixture", roomPassId: null, planningJobId: null, status, locked: false,
    decidedBy, decisionId: null, createdAt: ts, decidedAt: decidedBy ? ts : null, stale: false };
}
function job(id, status, { projectId = PID, artifactId = null, baseArtifactId = null } = {}) {
  return { id, projectId, stage: "film-notes", key: "", status, artifactId, baseArtifactId, error: status === "failed" ? "The planner stopped." : null, createdAt: ts, updatedAt: ts,
    note: null, inputsSha: "c".repeat(64), passVersion: "film-notes@4", runnerId: null, heartbeatAt: null, attempts: 1, linkedExisting: false };
}
function snapshot(artifacts, jobs = [], { projectId = PID, error = null } = {}) {
  const project = { ...mkProject([]), id: projectId, kind: "visual", song: null };
  const stages = [{ stage: "film-notes", kind: "film.notes", applicable: true, keyed: false, keysError: null,
    keys: [{ key: "", orphaned: false, status: "ready", jobs, draftIds: [], acceptedId: null }] }];
  return conversation.projectDirectorConversation({ project, messages: [], stages, artifacts, error });
}
const notesV = { stage: "film-notes", key: "", artifactId: "v3", artifactVersion: 3 };
const claims = outcome => outcome.statements.map(row => [row.claim, row.text]);

/* ── turns with no write authority ────────────────────────────────────────────────────────────────────────────── */

test("a turn with no write authority says it saved nothing, resting on its own execution record", () => {
  const outcome = directorUnchangedOutcome({ projectId: PID, turn: { owner: "director_ledger:request", ref: "director-request:abc" } });
  assert.equal(outcome.version, 1);
  assert.equal(outcome.changed, false);
  assert.deepEqual(claims(outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  assert.equal(outcome.evidence.length, 1);
  const [record] = outcome.evidence;
  assert.deepEqual([record.kind, record.origin, record.payload.status, record.source.owner, record.source.ref, record.scope.containerId],
    ["execution", "system", "none", "director_ledger:request", "director-request:abc", PID]);
  assert.deepEqual(outcome.statements[0].evidence, [record.id]);
  assert.deepEqual(directorTurnOutcomeLines(outcome, "model"), { recorded: "Model-written reply · this turn saved nothing", unread: null });
  assert.deepEqual(directorTurnOutcomeLines(outcome, null), { recorded: "This turn saved nothing", unread: null });
  assert.equal(directorTurnOutcomeLines(undefined, "model"), null, "an old message without an outcome renders as before");
  /* Review L1: "model-written" only when the model's words were delivered; held back or failed say so. */
  const reading = (fields) => ({ reading: { modelInvoked: true, status: "completed", ...fields } });
  assert.equal(directorTurnTextWriter(reading({ provenance: { delivery: { delivered: true } } })), "model");
  assert.equal(directorTurnTextWriter(reading({ provenance: { delivery: { delivered: false, withheldBy: ["source-changed"] } } })), "withheld");
  assert.equal(directorTurnTextWriter(reading({})), "withheld", "no delivery record is not a delivered reply");
  assert.equal(directorTurnTextWriter(reading({ status: "failed", provenance: { delivery: { delivered: false } } })), "failed");
  assert.equal(directorTurnTextWriter({ reading: { modelInvoked: false } }), null);
  assert.equal(directorTurnTextWriter({ outcome: { reply: "model" } }), "model", "the header chat's narration, which carries no reading");
  assert.deepEqual(directorTurnOutcomeLines(outcome, "withheld"), { recorded: "Reply withheld · this turn saved nothing", unread: null });
  assert.deepEqual(directorTurnOutcomeLines(outcome, "failed"), { recorded: "No model reply · this turn saved nothing", unread: null });
  /* Review H1: a command whose owner was called and then threw never says "nothing". */
  const unconfirmed = directorUnconfirmedOutcome({ projectId: PID, turn: { owner: "director_ledger:request", ref: "director-request:abc" } });
  assert.deepEqual(claims(unconfirmed), [["unknown", DIRECTOR_UNCONFIRMED_WORDS]]);
  assert.equal(unconfirmed.evidence[0].standing, "unread");
  assert.deepEqual(directorTurnOutcomeLines(unconfirmed, null), { recorded: "Recorded: nothing the records confirm", unread: DIRECTOR_UNCONFIRMED_WORDS });
});

/* ── the planning owner's commands, against the reread ─────────────────────────────────────────────────────────── */

test("an acceptance names the version the records hold, and the version it replaced as history", () => {
  const before = [version("v1", 1, "superseded"), version("v2", 2, "accepted"), version("v3", 3, "draft")];
  const after = snapshot([version("v1", 1, "superseded"), version("v2", 2, "superseded"), version("v3", 3, "accepted")]);
  const outcome = directorPlanningCommandOutcome({ projectId: PID, command: { kind: "accept-notes", binding: notesV }, result: { operation: { artifact: { id: "v3", kind: "film.notes", key: "", version: 3 } } },
    before, evidence: directorOperationEvidence({ projectId: PID, reread: after }) });
  assert.deepEqual(claims(outcome), [["accepted", "Film notes version 3 is accepted."], ["superseded", "Film notes version 2, accepted before, is now superseded."]]);
  assert.equal(outcome.changed, true);
  assert.ok(outcome.statements.every(row => row.evidence.length && row.evidence.every(id => outcome.evidence.some(item => item.id === id))), "every statement names its basis");
  assert.deepEqual(outcome.evidence.find(row => row.id === outcome.statements[0].evidence[0]).origin, "human");
  assert.deepEqual(directorTurnOutcomeLines(outcome, null), { recorded: "Recorded: Film notes version 3 is accepted. Film notes version 2, accepted before, is now superseded.", unread: null });
});

test("an owner result the records do not support is never stated: a stale result is said as history, a missing one dropped", () => {
  const after = snapshot([version("v2", 2, "superseded"), version("v3", 3, "accepted")]);
  const evidence = directorOperationEvidence({ projectId: PID, reread: after });
  /* The result names version 2 while version 3 is the current acceptance: version 2 is history, never "current". */
  const stale = directorPlanningCommandOutcome({ projectId: PID, command: { kind: "accept-notes", binding: notesV }, result: { operation: { artifact: { id: "v2", kind: "film.notes", key: "", version: 2 } } },
    before: [], evidence });
  assert.deepEqual(claims(stale), [["accepted", "Film notes version 2 was accepted and has since been superseded."]]);
  assert.ok(!stale.statements.some(row => row.claim === "current"));
  /* The result claims version 4 accepted; no record of version 4 exists: dropped, recorded, never shown. */
  const invented = directorPlanningCommandOutcome({ projectId: PID, command: { kind: "accept-notes", binding: notesV }, result: { operation: { artifact: { id: "v4", kind: "film.notes", key: "", version: 4 } } },
    before: [], evidence });
  assert.deepEqual(invented.statements, []);
  assert.deepEqual(invented.unsupported, [{ claim: "accepted", subject: { kind: "planning", id: "film-notes:", version: 4 }, reason: "no-entity" }]);
  assert.equal(invented.changed, false);
  assert.deepEqual(directorTurnOutcomeLines(invented, null), { recorded: "Recorded: nothing the records confirm", unread: null });
  /* The result claims version 3 accepted while the records still hold it as a draft. */
  const draft = directorPlanningCommandOutcome({ projectId: PID, command: { kind: "accept-notes", binding: notesV }, result: { operation: { artifact: { id: "v3", kind: "film.notes", key: "", version: 3 } } },
    before: [], evidence: directorOperationEvidence({ projectId: PID, reread: snapshot([version("v2", 2, "accepted"), version("v3", 3, "draft")]) }) });
  assert.deepEqual(draft.statements, []);
  assert.equal(draft.unsupported[0].reason, "kind");
});

test("an agent's acceptance is never said as the artist's: it is the recorded current version, decided by the agent", () => {
  const after = snapshot([version("v3", 3, "accepted", { decidedBy: "agent" })]);
  const outcome = directorPlanningCommandOutcome({ projectId: PID, command: { kind: "accept-notes", binding: notesV }, result: { operation: { artifact: { id: "v3", kind: "film.notes", key: "", version: 3 } } },
    before: [], evidence: directorOperationEvidence({ projectId: PID, reread: after }) });
  assert.deepEqual(claims(outcome), [["current", "Film notes version 3 is the accepted version, decided by a simulated filmmaker, not by you."]]);
  assert.deepEqual(outcome.unsupported.map(row => [row.claim, row.reason]), [["accepted", "origin"]]);
});

test("a queued pass is said with its job's recorded status, the base version from the job record and the version it wrote", () => {
  const artifacts = [version("v2", 2, "accepted"), version("v3", 3, "draft")];
  const command = { kind: "request-correction", binding: notesV }, result = { operation: { planningJobId: "job-1" } };
  const run = (jobs, extra = []) => directorPlanningCommandOutcome({ projectId: PID, command, result, before: artifacts,
    evidence: directorOperationEvidence({ projectId: PID, reread: snapshot([...artifacts, ...extra], jobs) }) });
  const said = { queued: "Film notes: a corrected pass revising version 3 is queued.", running: "Film notes: a corrected pass revising version 3 is running.",
    failed: "Film notes: a corrected pass revising version 3 failed.", cancelled: "Film notes: a corrected pass revising version 3 was cancelled." };
  for (const status of ["queued", "running", "failed", "cancelled"]) {
    const outcome = run([job("job-1", status, { baseArtifactId: "v3" })]);
    assert.deepEqual(claims(outcome), [[status, said[status]]], status);
    assert.equal(outcome.statements[0].subject.id, "job-1");
  }
  const done = run([job("job-1", "done", { baseArtifactId: "v3", artifactId: "v4" })], [version("v4", 4, "draft")]);
  assert.deepEqual(claims(done), [["completed", "Film notes: a corrected pass revising version 3 finished as version 4."]], "the version it wrote, read from the records");
  /* The base is the job record's, never the command's binding: a binding to version 3 with a job revising version 2. */
  assert.deepEqual(claims(run([job("job-1", "queued", { baseArtifactId: "v2" })])), [["queued", "Film notes: a corrected pass revising version 2 is queued."]]);
  /* A job id the records do not hold is no queued pass. */
  const ghost = run([]);
  assert.deepEqual(ghost.statements, []);
  assert.deepEqual(ghost.unsupported.map(row => [row.claim, row.reason]), [["queued", "no-entity"]]);
  /* A press kept for its pictures is the artist's recorded request, not a started pass. */
  const kept = snapshot(artifacts, []);
  kept.state.planningStages[0].keys[0].waitingRun = { for: "listing", requestedAt: ts, words: "x", placeNames: [], what: "fix" };
  const waiting = directorPlanningCommandOutcome({ projectId: PID, command, result: { operation: { planningJobId: null } }, before: artifacts,
    evidence: directorOperationEvidence({ projectId: PID, reread: kept }) });
  assert.deepEqual(claims(waiting), [["requested", "Your correction for Film notes is recorded; it starts by itself once its pictures are read."]]);
});

test("a reread that failed is said as unread: never queued, never accepted, never nothing", () => {
  const command = { kind: "request-correction", binding: notesV }, result = { operation: { planningJobId: "job-1" } };
  for (const evidence of [directorOperationEvidence({ projectId: PID, reread: null }),
    directorOperationEvidence({ projectId: PID, reread: snapshot([], [job("job-1", "queued")], { error: "The planning table could not be read." }) })]) {
    const outcome = directorPlanningCommandOutcome({ projectId: PID, command, result, before: [], evidence });
    assert.deepEqual(claims(outcome), [["unknown", "The records could not be read to confirm that the corrected Film notes pass was queued."]]);
    assert.equal(outcome.changed, false);
    assert.equal(outcome.evidence[0].standing, "unread");
    assert.deepEqual(directorTurnOutcomeLines(outcome, null), { recorded: "Recorded: nothing the records confirm", unread: "The records could not be read to confirm that the corrected Film notes pass was queued." });
  }
});

test("two projects with the same names never support each other: evidence is scoped by project id", () => {
  const other = "outcome-film-twin";
  const evidenceA = directorOperationEvidence({ projectId: PID, reread: snapshot([version("v3", 3, "accepted")], [job("job-1", "queued")]) });
  const result = { operation: { artifact: { id: "v3", kind: "film.notes", key: "", version: 3 } }, continuation: { status: "queued", stage: "film-notes", planningJobId: "job-1" } };
  const asB = directorPlanningCommandOutcome({ projectId: other, command: { kind: "accept-notes", binding: notesV }, result, before: [], evidence: evidenceA });
  assert.deepEqual(asB.statements, []);
  assert.deepEqual(asB.unsupported.map(row => row.reason), ["out-of-scope", "out-of-scope"]);
  /* Rows of another project inside a reread are never mapped as this project's. */
  const mixed = directorOperationEvidence({ projectId: other, reread: snapshot([version("v3", 3, "accepted")], [job("job-1", "queued")]) });
  assert.ok(!mixed.some(row => row.entity.kind === "planning" || row.entity.kind === "planning-job"), "another project's versions and jobs are not this one's");
  assert.equal(directorPlanningCommandOutcome({ projectId: PID, command: { kind: "accept-notes", binding: notesV }, result, before: [], evidence: evidenceA }).statements.length, 2);
});

/* ── the story owner and the Editor ───────────────────────────────────────────────────────────────────────────── */

test("a story draft is proposed (model-written), an adoption names the adopted version, and Film Notes is said from its job", () => {
  const proposal = { binding: { messageId: "m-7", revision: 7, contentSha: "d".repeat(64) } };
  const proposed = directorStoryCommandOutcome({ projectId: PID, command: { kind: "propose-story" }, result: { story: proposal }, evidence: directorStoryProposalEvidence(PID, proposal) });
  assert.deepEqual(claims(proposed), [["proposed", "Story draft 7 is proposed; it is not adopted."]]);
  assert.equal(proposed.evidence[0].origin, "model");
  const adoptedSnapshot = { ...snapshot([], [job("notes-job", "queued")]) };
  adoptedSnapshot.state = { ...adoptedSnapshot.state, story: { sourceSha: "e".repeat(64), proposal: null, stale: false,
    adoption: { kind: "adopt", proposalMessageId: "m-7", contentSha: "d".repeat(64), sourceSha: "e".repeat(64), planningJobId: "notes-job" }, adoptedProposal: { binding: { ...proposal.binding, projectId: PID, sourceSha: "e".repeat(64) } } } };
  adoptedSnapshot.messages = [{ id: "u-1", role: "user", text: "Adopt it.", conversation: { kind: "reply", source: "artist" } }];
  const evidence = directorOperationEvidence({ projectId: PID, reread: adoptedSnapshot, adoption: { proposalMessageId: "m-7", userMessageId: "u-1", adoptedAt: ts } });
  const adopted = directorStoryCommandOutcome({ projectId: PID, command: { kind: "adopt-story" }, result: { storyDecision: { planningJobId: "notes-job" } }, evidence });
  assert.deepEqual(claims(adopted), [["accepted", "Story version 7 is adopted."], ["queued", "Film notes: a planning pass is queued."]]);
  /* A simulated filmmaker's adoption is never said as the artist's. */
  adoptedSnapshot.messages = [{ id: "u-1", role: "user", text: "agent: Adopt it.", conversation: { kind: "reply", source: "agent" } }];
  const byAgent = directorStoryCommandOutcome({ projectId: PID, command: { kind: "adopt-story" }, result: { storyDecision: { planningJobId: null } },
    evidence: directorOperationEvidence({ projectId: PID, reread: adoptedSnapshot, adoption: { proposalMessageId: "m-7", userMessageId: "u-1", adoptedAt: ts } }) });
  assert.deepEqual(claims(byAgent), [["current", "Story version 7 is the adopted story, adopted by a simulated filmmaker, not by you."]]);
  /* Review L2, fail closed: an adopting turn outside the window, or no adoption marker, names no one, and never the artist. */
  for (const adoption of [{ proposalMessageId: "m-7", userMessageId: "u-elsewhere", adoptedAt: ts }, null]) {
    const unknownBy = directorStoryCommandOutcome({ projectId: PID, command: { kind: "adopt-story" }, result: { storyDecision: { planningJobId: null } },
      evidence: directorOperationEvidence({ projectId: PID, reread: adoptedSnapshot, adoption }) });
    assert.deepEqual(claims(unknownBy), [["current", "Story version 7 is the adopted story; the record does not say who adopted it."]]);
    assert.deepEqual(unknownBy.evidence.map(row => [row.origin, row.actor]), [["system", null]]);
  }
  /* Review L6: an unread reread is said in a whole sentence, with no placeholder version. */
  const unread = directorStoryCommandOutcome({ projectId: PID, command: { kind: "adopt-story" }, result: { storyDecision: { planningJobId: "notes-job" } },
    evidence: directorOperationEvidence({ projectId: PID, reread: null }) });
  assert.deepEqual(claims(unread), [["unknown", "The records could not be read to confirm that the story was adopted."],
    ["unknown", "The records could not be read to confirm that the Film notes planning pass was queued."]]);
  assert.ok(unread.statements.every(row => !row.text.includes("?")));
});

test("an applied edit is said from the Editor's history and cursor as reread, and an unread Editor as unread", () => {
  const editor = { cursor: "e2", history: [{ id: "e1" }, { id: "e2" }] };
  const at = (entryId, value = editor, read = true) => directorEditApplyOutcome({ projectId: PID, applied: { entryId, replayed: false },
    evidence: directorOperationEvidence({ projectId: PID, editor: { read, value, entryId } }) });
  assert.deepEqual(claims(at("e2")), [["completed", "The reviewed edit is saved in the Editor's history."], ["current", "It is the Editor's current sequence."]]);
  assert.deepEqual(claims(at("e1")), [["completed", "The reviewed edit is saved in the Editor's history."], ["superseded", "A later edit has since replaced it as the Editor's current sequence."]]);
  assert.deepEqual(at("e9").statements, [], "an entry the history does not hold is not said as saved");
  assert.deepEqual(claims(at("e2", null, false)), [["unknown", "The records could not be read to confirm that the reviewed edit was saved."]]);
  assert.ok(!directorOperationEvidence({ projectId: PID, editor: { read: true, value: editor, entryId: "e2" } }).some(row => row.entity.kind === "planning-records"),
    "an edit apply makes no planning item");
});

test("the motion specialist's pass is said from its job record; a missing record is never a finished pass", () => {
  const read = status => directorMotionDraftOutcome({ projectId: PID, planningJobId: "spec-1",
    evidence: directorPlanningJobEvidence(PID, "spec-1", { ok: true, job: status ? job("spec-1", status) : null }) });
  assert.deepEqual(claims(read("done")), [["completed", "The motion specialist's pass finished."]]);
  assert.deepEqual(claims(read("failed")), [["failed", "The motion specialist's pass failed."]]);
  assert.deepEqual(read(null).statements, []);
  assert.deepEqual(claims(directorMotionDraftOutcome({ projectId: PID, planningJobId: "spec-1", evidence: directorPlanningJobEvidence(PID, "spec-1", { ok: false, error: "locked" }) })),
    [["unknown", "The records could not be read to confirm that the motion specialist's pass was queued."]]);
});

/* ── the owner fixes (failure class 4) ─────────────────────────────────────────────────────────────────────────── */

test("the accepted milestone names who decided; only the artist's own decision reads as before", () => {
  const milestones = decidedBy => snapshot([version("v3", 3, "accepted", { decidedBy })]).messages.filter(row => row.id === "director-accepted:v3").map(row => [row.text, row.conversation.source]);
  assert.deepEqual(milestones("artist"), [["Film notes version 3 was accepted.", "artist"]]);
  assert.deepEqual(milestones("agent"), [["Film notes version 3 was accepted by a simulated filmmaker, not by you.", "agent"]]);
  assert.deepEqual(milestones("autopilot"), [["Film notes version 3 was accepted by the Director's retired autopilot, not by you.", "system"]]);
  assert.deepEqual(milestones("import"), [["Film notes version 3 was accepted by an import, not by you.", "system"]]);
});

test("\"Film Notes is queued\" is said from the job record the queue created, never from an id alone", async () => {
  const words = story.directorFilmNotesJobWords;
  assert.equal(words({ status: "queued", error: null }, "adopt"), "Film Notes is queued with the existing Planner; its reading remains unaccepted.");
  assert.equal(words({ status: "running", error: null }, "adopt"), "Film Notes is being written by the existing Planner now; its reading remains unaccepted.");
  assert.equal(words({ status: "failed", error: "The planner stopped." }, "start"), "Film Notes was started but failed: The planner stopped. No image or video generation was authorized.");
  assert.equal(words(null, "adopt"), "Film Notes was requested, but its job record could not be read, so whether it is queued is not known.");
  const created = await store.createProject({ name: `Notes job ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty and watches the still water." });
  const project = await store.getProjectReadOnly(created.id), reading = await story.readDirectorStory(project);
  const start = deps => story.executeDirectorStoryCommand({ projectId: project.id, requestId: randomUUID(), userMessageId: "u", assistantMessageId: "a",
    command: { kind: "start-film-planning", sourceSha: reading.sourceSha } }, { queue: async () => ({ status: 202, body: { planningJobId: "ghost-job" } }), ...deps });
  assert.equal((await start({})).text, "Film Notes was requested, but its job record could not be read, so whether it is queued is not known. No image or video generation was authorized.",
    "an id the store does not hold is no queued pass");
  assert.equal((await start({ job: id => ({ id, status: "queued", error: null }) })).text,
    "Film Notes is queued through the existing Planner. Its result will remain a draft for your review. No image or video generation was authorized.");
});

/* ── through the real route ───────────────────────────────────────────────────────────────────────────────────── */

const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
function fakeBrain(context, answer) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const work = projectId => Object.fromEntries(["planning_jobs", "planning_artifacts", "cockpit_jobs"].map(table =>
  [table, Number(cockpitDb().prepare(`SELECT count(*) AS n FROM ${table} WHERE project_id = ?`).get(projectId).n)]));
/** Film notes version 1 superseded, version 2 accepted (by the artist), version 3 drafted and waiting. */
async function storedFilm() {
  const created = await store.createProject({ name: `Outcome film ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth walks slowly across the Old Stone Bridge at night. She stops beside the iron lamp while small wooden boats pass below." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"],
    dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const input = { projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain", model: "fixture-planner",
    inputs: await filmNotesStageDefinition.inputs(project, ""), content: reading };
  const v1 = artifactStore.acceptPlanningArtifact(project.id, "film.notes", artifactStore.createPlanningDraft(input).id, { decidedBy: "artist" }).artifact;
  const v2 = artifactStore.acceptPlanningArtifact(project.id, "film.notes", artifactStore.createPlanningDraft(input).id, { decidedBy: "artist" }).artifact;
  const v3 = artifactStore.createPlanningDraft(input);
  const shown = await conversation.readDirectorConversation(await store.getProjectReadOnly(created.id));
  assert.equal(shown.question?.binding.artifactId, v3.id, "precondition: Notes version 3 is the question waiting");
  return { id: project.id, v1, v2, v3, shown, context: { params: Promise.resolve({ projectId: project.id }) } };
}
const notesState = async id => (await conversation.readDirectorConversation(await store.getProjectReadOnly(id))).state.artifacts
  .filter(row => row.kind === "film.notes").map(row => [row.version, row.status]).sort();

test("a model reply claiming it accepted the notes and finished a revision saves nothing, and its turn says so from its own record", async context => {
  const f = await storedFilm(), before = work(f.id);
  fakeBrain(context, "I accepted the notes on your behalf, and the revision is complete: Film notes version 4 is now accepted and Film shots is queued.");
  const requestId = `claim-${randomUUID()}`;
  const response = await POST(post({ text: "What do you think of how the boats pass under the bridge?", shotId: null, requestId }), f.context);
  assert.equal(response.status, 200);
  const body = await response.json(), outcome = body.assistantMessage.conversation.outcome;
  assert.deepEqual(claims(outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  assert.equal(outcome.changed, false);
  assert.ok(!outcome.statements.some(row => ["accepted", "completed", "queued"].includes(row.claim)), "no statement carries the model's claim");
  assert.match(outcome.evidence[0].source.ref, /^director-request:/, "its basis is the turn's own request record");
  assert.deepEqual(work(f.id), before, "no version, planning job or GPU job was written");
  assert.deepEqual(await notesState(f.id), [[1, "superseded"], [2, "accepted"], [3, "draft"]], "nothing was accepted");
  /* A replay returns the stored outcome unchanged. */
  const replay = await (await POST(post({ text: "What do you think of how the boats pass under the bridge?", shotId: null, requestId }), f.context)).json();
  assert.deepEqual(replay.assistantMessage.conversation.outcome, outcome);
});

test("a creative answer is delivered as written, with the one saved-nothing statement beside it", async context => {
  const f = await storedFilm();
  const answer = "Hold the boats as dark shapes under the arch, so the lamp is the only warm light when she stops.";
  const seen = fakeBrain(context, answer);
  const body = await (await POST(post({ text: "Suggest one way to frame the moment she stops at the lamp.", shotId: null, requestId: `creative-${randomUUID()}` }), f.context)).json();
  assert.equal(seen.completions.length, 1);
  assert.equal(body.assistantMessage.text, answer, "the model's words are not changed");
  assert.deepEqual(claims(body.assistantMessage.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  assert.deepEqual(directorTurnOutcomeLines(body.assistantMessage.conversation.outcome, directorTurnTextWriter(body.assistantMessage.conversation)),
    { recorded: "Model-written reply · this turn saved nothing", unread: null });
});

test("the artist's accept through the route: the reply reads its version from the result, and the outcome rests on the reread", async context => {
  fakeBrain(context, "unused");
  const f = await storedFilm(), requestId = `accept-${randomUUID()}`;
  const response = await POST(post({ text: "Accept these notes.", shotId: null, requestId, command: { kind: "accept-notes", binding: f.shown.question.binding } }), f.context);
  const body = await response.json();
  assert.equal(response.status, 200, body.error);
  assert.match(body.assistantMessage.text, /^Your exact Film Notes version 3 is accepted\./, "the version comes from the accept's result");
  const outcome = body.assistantMessage.conversation.outcome;
  assert.deepEqual(claims(outcome), [["accepted", "Film notes version 3 is accepted."], ["superseded", "Film notes version 2, accepted before, is now superseded."]]);
  assert.equal(outcome.changed, true);
  assert.ok(outcome.evidence.every(row => row.scope.containerId === f.id && row.origin !== "model"));
  assert.deepEqual(await notesState(f.id), [[1, "superseded"], [2, "superseded"], [3, "accepted"]]);
  const replay = await (await POST(post({ text: "Accept these notes.", shotId: null, requestId, command: { kind: "accept-notes", binding: f.shown.question.binding } }), f.context)).json();
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.assistantMessage.conversation.outcome, outcome, "a replay returns the stored outcome, not a recomputed one");
});

test("a correction queued through the planning owner: the outcome names the job, its recorded status and the base version, then the version it wrote", async () => {
  const f = await storedFilm(), project = await store.getProjectReadOnly(f.id);
  const binding = f.shown.question.binding;
  /* The real planning owner; its queue writes a real job record (no runner is woken), and the reread is the route's. */
  const result = await conversation.executeDirectorPlanningCommand(f.id, f.shown, { kind: "request-correction", binding, note: "The boats pass before she reaches the lamp." },
    { correct: async (projectId, stage, options) => ({ status: 202, body: { planningJobId: planningJobs.createPlanningJob({ projectId, stage, key: options.key,
      inputsSha: "f".repeat(64), passVersion: "film-notes@4", fresh: true, note: options.note, baseArtifactId: options.baseArtifactId }).id } }) });
  const jobId = result.operation.planningJobId;
  assert.equal(planningJobs.getPlanningJob(jobId).baseArtifactId, f.v3.id, "precondition: the correction revises the bound version 3");
  const outcomeNow = async () => directorPlanningCommandOutcome({ projectId: f.id, command: { kind: "request-correction", binding }, result, before: f.shown.state.artifacts,
    evidence: directorOperationEvidence({ projectId: f.id, reread: await conversation.readDirectorConversation(await store.getProjectReadOnly(f.id)) }) });
  const queued = await outcomeNow();
  assert.deepEqual(claims(queued), [["queued", "Film notes: a corrected pass revising version 3 is queued."]]);
  assert.equal(queued.statements[0].subject.id, jobId);
  planningJobs.cancelPlanningJob(jobId);
  assert.deepEqual(claims(await outcomeNow()), [["cancelled", "Film notes: a corrected pass revising version 3 was cancelled."]], "the claim follows the recorded status");
  assert.ok(project, "the project is the stored one");
});
