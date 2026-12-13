/**
 * DECISION RECALL FROM THE CANONICAL RECORDS (#290 P3, reconciled onto deploy 211; docs/DIRECTOR_FOUNDATION.md "P3
 * decision memory — reconciliation"). A typed "What did I decide about …?" is answered by the records path, with the
 * model offline, from the owners that hold each decision (planning artifacts, the story adoption, the Shot record, the
 * receipt verdicts through the state retrieval), never from the conversation window:
 *
 *   1. recalled with an empty conversation window (reconnect, truncation): source, scope, version, standing;
 *   2. current, superseded, proposed and never-accepted stay apart, and a model reply claiming an acceptance is never one;
 *   3. a simulated filmmaker's (agent's) decision is never the artist's;
 *   4. a reason is said only when its record holds one, and "no reason is recorded" otherwise;
 *   5. one Shot's records never answer for another Shot, and a same-named project's records never answer for this one;
 *   6. the answer cites per-Shot evidence items of the P2 contract, scoped to this project;
 *   7. the existing route chooses it (no label changed), the ending is answered from the records, and settling re-reads it.
 *
 * On the live evaluation's 40-Shot test Film (`director-test-film-fixture.mjs`) with records added through the owners'
 * own shapes; no store is written and no model, GPU or network is reachable.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const { testFilm } = await import("./director-test-film-fixture.mjs");
const { answerDirectorConversation, settleDirectorAnswer } = await import("@/lib/director/conversation-server");
const { readDirectorFilmStep } = await import("@/lib/director/film-step-server");
const { readDirectorStateRetrieval } = await import("@/lib/director/project-conversation-server");
const { DIRECTOR_RECORDS_LEAD } = await import("@/lib/director/project-facts");
const { directorQuestionRoute, directorRouteAnswer, directorRouteRecords } = await import("@/lib/director/question-route");
const { directorRecordsAspects } = await import("@/lib/director/records-answer");
const { directorDecisionShotsNamed, directorDecisionRecallAsked, directorDecidedBy } = await import("@/lib/director/decision-recall");
const view = await import("@/lib/director/evidence-view");
const { DIRECTOR_AWARENESS_ENTITY: E, directorAwarenessEvidence, directorReadingEvidenceLines } = view;
const { buildDirectorAwareness } = await import("@/lib/director/awareness");
const { planningSha } = await import("@/lib/projects/planning/staleness");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { evidenceSupports, decodeEvidenceItem } = await import("@/lib/studio/kernel/evidence");

const READ_AT = "2026-11-27T09:14:07.512Z";
const hex = (text) => createHash("sha256").update(text).digest("hex");
const NOTE = "Quieter ending: she stays on the jetty until the light goes.";
/* A valid accepted direction with no image input (the owner's parser and revision): the owner's check passes it. */
const DIRECTION_3 = { version: 1, exactInstruction: "She stands at the end of the jetty, facing the water.", inputs: [], treatment: { mode: "custom", text: "Soft dawn light." },
  compositionText: "She stands at the end of the jetty.", subjectText: "facing the water" };
const STILL_NOTE = "Her face is turned away; keep her facing the water.";
const machine = () => ({ readAt: READ_AT, ledger: { active: 0, thisProject: 0, otherProjects: 0, kinds: [] },
  planning: { queued: 0, running: 0, thisProject: 0, otherProjects: 0 }, holds: [], planner: { workInFlight: false, stopping: false }, error: null });
const hardware = { profileId: "dgx-spark", profileSource: "env", arch: "aarch64", memoryModel: "unified", physicalCapacityBytes: 130661003264,
  observedAt: READ_AT, modelListingReadable: true, memoryPolicy: "studio", memorySwitch: null, packages: [], admission: "not-requested", error: null };

/** A receipt-bound Run whose latest human-verdict event is the given one (the receipt owner's own shape). */
const receiptOf = (projectId, shotId, stage, runId, ref, verdict) => ({ status: "available", run: { id: runId, projectId, shotId, stage },
  artifacts: { outputs: [{ state: "present", identity: { sha256: hex(`${ref.subfolder}/${ref.filename}`), byteLength: 2048, locator: ref } }] },
  links: { "human-verdict": { latestEvent: verdict ? { state: "present", runId, eventId: `evt-${runId}`, recordedAt: verdict.at,
    payload: { artifactSha256: hex(`${ref.subfolder}/${ref.filename}`), verdict: verdict.verdict, actor: verdict.actor, note: verdict.note ?? null } } : null } } });

/**
 * The test Film with a decision behind every row: Film notes v1 superseded, v2 accepted by the artist from a correction,
 * v3 a model draft waiting; the look accepted by the simulated filmmaker; story draft 1 adopted by the turn `adopter`
 * sent, draft 2 waiting; Shot 2's still kept by the artist (no note), Shot 3's still sent back by the artist with a note,
 * its clip kept by the simulated filmmaker, and its opening and motion instructions saved. A Director reply in the chat
 * claims an acceptance and a board approval that no record holds.
 */
async function decisionFilm({ projectId: forcedId = null, adopter = "artist", decisions = true, edit = (shot) => shot } = {}) {
  const base = await testFilm();
  const projectId = forcedId ?? base.project.id;
  const at = (minute) => `2026-11-27T08:${String(minute).padStart(2, "0")}:00.000Z`;
  const shots = base.project.shots.map((plain) => {
    const shot = edit(plain);
    if (!decisions) return shot;
    if (shot.index === 2) return { ...shot, keyframeRunId: "run-still-2" };
    if (shot.index !== 3) return shot;
    return { ...shot, keyframeRunId: "run-still-3", clip: { filename: "clip-3.mp4", subfolder: projectId, type: "output" }, clipRunId: "run-clip-3",
      stillDirection: { ...DIRECTION_3, revision: stableJsonSha256(DIRECTION_3), acceptedAt: at(20) },
      promptAuthorship: { version: 1, authorship: "guided", candidateId: "cand3a7f2b19", candidateSha256: hex("candidate-3"), acceptedPromptSha256: hex("prompt-3"), acceptedAt: at(25) } };
  });
  const notes = (version, status, extra = {}) => ({ id: `notes-${version}`, projectId, kind: "film.notes", key: "", version, schemaVersion: 1, passVersion: "film-notes@1", inputs: {},
    inputsSha: "a".repeat(64), content: { version }, contentSha: planningSha({ version }), findings: [], metrics: {}, origin: "brain", model: null, roomPassId: null,
    planningJobId: null, status, locked: false, decidedBy: null, decisionId: null, createdAt: at(version), decidedAt: null, stale: false, ...extra });
  const artifacts = decisions ? [notes(1, "superseded", { decidedBy: "artist", decidedAt: at(5) }), notes(2, "accepted", { decidedBy: "artist", decidedAt: at(10) }), notes(3, "draft"),
    { ...notes(1, "accepted", { decidedBy: "agent", decidedAt: at(12) }), id: "look-1", kind: "film.look" }] : [];
  const job = { id: "job-notes-2", projectId, stage: "film-notes", key: "", inputsSha: "a".repeat(64), passVersion: "film-notes@1", status: "succeeded", runnerId: null, heartbeatAt: null,
    attempts: 1, artifactId: "notes-2", error: null, createdAt: at(8), updatedAt: at(9), note: NOTE, baseArtifactId: "notes-1", linkedExisting: false };
  const planningStages = base.production.state.planningStages.map((stage) => !decisions ? stage
    : stage.stage === "film-notes" ? { ...stage, keys: [{ ...stage.keys[0], status: "accepted", acceptedId: "notes-2", acceptedVersion: 2, acceptedOrigin: "brain", draftIds: ["notes-3"], jobs: [job] }] }
    : stage.stage === "film-look" ? { ...stage, keys: [{ ...stage.keys[0], status: "accepted", acceptedId: "look-1", acceptedVersion: 1, acceptedOrigin: "brain", missingSummary: null }] } : stage);
  const binding = (revision) => ({ projectId, messageId: `story-msg-${revision}`, revision, contentSha: hex(`story-${revision}`), sourceSha: hex("story-source") });
  const content = (title, outline) => ({ title, outline, characters: [], locations: [] });
  const adopted = { binding: binding(1), content: content("First Light", "She leaves the farmhouse at dawn and ends on the jetty, alone, as the water stills."), roomPassId: null };
  const waiting = { binding: binding(2), content: content("Second Light", "She leaves at dusk instead."), roomPassId: null };
  const story = decisions ? { sourceSha: hex("story-source"), proposal: waiting, adoption: { kind: "adopt", proposalMessageId: "story-msg-1", contentSha: hex("story-1"), sourceSha: hex("story-source"), planningJobId: null },
    adoptedProposal: adopted, stale: false } : base.production.state.story;
  const messages = decisions ? [
    { id: "story-msg-1", role: "assistant", text: "Story draft 1.", shotId: null, shotLabel: null, ts: at(1), conversation: { kind: "reply", source: "advisor", story: adopted } },
    { id: "artist-adopt-1", role: "user", text: "Adopt draft 1.", shotId: null, shotLabel: null, ts: at(2), conversation: { kind: "reply", source: adopter } },
    { id: "story-msg-2", role: "assistant", text: "Story draft 2.", shotId: null, shotLabel: null, ts: at(3), conversation: { kind: "reply", source: "advisor", story: waiting } },
    { id: "director-request:aa11:assistant", role: "assistant", text: "I have accepted Film notes version 3 for you, and you approved the board.", shotId: null, shotLabel: null, ts: at(30),
      conversation: { kind: "reply", source: "advisor", reading: { mode: "creative", sources: [], timings: {}, modelInvoked: true, provenance: { path: "general" } } } },
  ] : [];
  const project = { ...base.project, id: projectId, shots,
    ...(decisions ? { directorStoryAdoption: { version: 1, proposalMessageId: "story-msg-1", contentSha: hex("story-1"), sourceSha: hex("story-source"),
      userMessageId: "artist-adopt-1", requestId: "adopt-1", adoptedAt: at(2), planningJobId: null } } : {}) };
  const verdicts = { "run-still-2": { verdict: "approved", actor: "human", at: at(40) }, "run-still-3": { verdict: "rejected", actor: "human", at: at(41), note: STILL_NOTE },
    "run-clip-3": { verdict: "approved", actor: "agent", at: at(42) } };
  const receipts = Object.fromEntries(project.shots.flatMap((shot) => [[shot.keyframeRunId, "keyframe", shot.keyframe], [shot.clipRunId, "clip", shot.clip]]
    .filter(([runId]) => runId).map(([runId, stage, ref]) => [runId, receiptOf(projectId, shot.id, stage, runId, ref, verdicts[runId])])));
  const state = { ...base.production.state, planningStages, artifacts, story,
    production: { ...base.production.state.production, shots: project.shots.map((shot) => ({ id: shot.id, index: shot.index, label: shot.label, still: shot.keyframe,
      stillRunId: shot.keyframeRunId ?? null, clip: shot.clip, clipRunId: shot.clipRunId ?? null })) } };
  const production = { ...base.production, messages, state };
  state.retrieval = await readDirectorStateRetrieval(project, production, {
    identify: async (ref) => ({ sha256: hex(`${ref.subfolder}/${ref.filename}`), byteLength: 2048 }),
    receipt: (runId) => { if (!receipts[runId]) throw new Error("no Run"); return receipts[runId]; },
    manualClipReview: () => null, jobs: () => ({ jobs: [], error: null }), planningJobs: () => ({ jobs: [], error: null }), hardware: async () => hardware, productionAuthorizations: async () => [] });
  return { project, production, messages };
}

const filmStepDeps = { listCharacters: async () => [], staleSketchPanelIds: async () => [], planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null };
/** MODEL OFFLINE: health says no, and any brain, pass or tokenizer call fails the turn loudly. */
const offline = (film) => ({ health: async () => false, contextTokens: async () => { throw new Error("no tokenizer"); }, countTokens: async () => { throw new Error("no tokenizer"); },
  listCharacters: async () => [], staleSketchPanelIds: async () => [], listLocations: async () => [],
  planningTable: async () => ({ body: { stages: film.production.state.planningStages } }), planningBuild: async () => ({ outcome: "missing" }),
  filmStep: (project, snapshot) => readDirectorFilmStep(project, snapshot, filmStepDeps), selectModel: async () => null,
  machine, recordAwareness: () => {},
  brain: async () => { throw new Error("the model is offline"); }, startPass: () => { throw new Error("the model is offline"); } });
const inputOf = (film, text, history) => ({ project: film.project, production: film.production, productionSummary: "", focusShot: null, text, fieldSummary: "",
  turns: history.map((row) => ({ role: row.role, text: row.text })), history });
/** The conversation's records path; `history` is the window the turn read (empty: reconnect after truncation). */
const ask = (film, text, { history = [] } = {}) => answerDirectorConversation(inputOf(film, text, history), offline(film));
function fromRecords(answer) {
  assert.equal(answer.source, "facts", `a records answer, not ${answer.source}: ${answer.reading?.provenance?.why}`);
  assert.equal(answer.reading.modelInvoked, false);
  assert.equal(answer.reading.provenance.path, "records");
  assert.ok(answer.text.startsWith(`${DIRECTOR_RECORDS_LEAD}\n\n`));
  return answer.text;
}
const decisionsPart = (answer) => answer.reading.provenance.aspects?.answered?.includes("decisions");
const refsOf = (answer, aspect = "decisions") => {
  const evidence = answer.reading.evidence, row = evidence.aspects.find((entry) => entry.aspect === aspect);
  return row ? row.refs.map((index) => evidence.refs[index]) : [];
};

/* ── 1. recalled with an empty window ─────────────────────────────────────────────────────────────────────────────── */

test("after a reconnect with an empty conversation window, the notes decision and its recorded reason are recalled from planning_artifacts, model offline", async () => {
  const film = await decisionFilm();
  const what = fromRecords(await ask(film, "What did I decide about the notes?"));
  /* Round 2 (B4 class 5): to the minute, and every version listed with its standing, version 1 included. */
  assert.match(what, /Film notes: version 2 is accepted \(2026-11-27 08:10 UTC\), and it is current\. Version 3 is a draft waiting for your review\. Every version, oldest first:\n- version 1 \(the Planner's draft, [^)]*\): accepted on 2026-11-27 08:05 UTC and later superseded by version 2\.\n- version 2 [^\n]*accepted by you on 2026-11-27 08:10 UTC[^\n]*\n- version 3 [^\n]*a draft, never accepted/);
  const why = await ask(film, "Why did I accept the notes?");
  const text = fromRecords(why);
  assert.ok(decisionsPart(why), "the decisions aspect answered");
  assert.match(text, /Film notes: version 2 was accepted by you on 2026-11-27 08:10 UTC, current\. Its records say: the pass that wrote it carries the correction “Quieter ending: she stays on the jetty until the light goes\.” They record nothing more about why\./);
  /* Source, scope and version: the cited record is planning_artifacts film-notes@2 with its sha, in this project's scope. */
  const cited = refsOf(why).filter((row) => row.entity.kind === E.planning && row.kind === "decision");
  assert.deepEqual(cited.map((row) => [row.entity.id, row.entity.version, row.standing, row.origin, row.source.owner, row.source.revision, row.source.sha256]),
    [["film-notes:", 2, "current", "human", "planning_artifacts", 2, planningSha({ version: 2 })]]);
  assert.equal(why.reading.evidence.scope.containerId, film.project.id);
});

test("what has been decided so far is every recorded decision, each with its standing and who decided, from the records, with no window", async () => {
  const film = await decisionFilm();
  const empty = await ask(film, "What have I decided so far?");
  const text = fromRecords(empty);
  assert.match(text, /Decisions recorded in this film, each from its own record/);
  assert.match(text, /- The story: draft 1 is adopted \(who adopted it is not in the conversation this answer read\) on 2026-11-27 08:02 UTC, and it is the one in force\./,
    "the adopting turn is not in the window: who adopted it is not claimed");
  assert.match(text, /- Story draft 2 is waiting for your review: proposed, not adopted\./);
  assert.match(text, /- Film notes: version 2 accepted by you on 2026-11-27 08:10 UTC, current\./);
  assert.match(text, /- Three Film pitches: version 1 accepted by the simulated filmmaker \(not you\) on 2026-11-27 08:12 UTC/);
  assert.match(text, /- Waiting for your review, proposed and not accepted: Film notes version 3\./);
  assert.match(text, /- 1 \(one\) earlier version was replaced or set aside: history, not current\./);
  assert.match(text, /- Saved on the Shots, and who saved them is not recorded: 1 \(one\) Shot with a saved opening instruction \(3\) and 1 \(one\) Shot with a saved motion instruction \(3\)\.\n/);
  const withWindow = fromRecords(await ask(film, "What have I decided so far?", { history: film.messages }));
  assert.match(withWindow, /- The story: draft 1 is adopted by you on 2026-11-27 08:02 UTC/, "with the adopting turn read, its own record names the artist");
});

/* ── 2. standings apart; model prose is never a decision ──────────────────────────────────────────────────────────── */

test("a draft waiting is proposed, a replaced version is history, and a Director reply claiming an acceptance or a board approval is never reported as one", async () => {
  const film = await decisionFilm();
  for (const history of [[], film.messages]) {
    const text = fromRecords(await ask(film, "What have I decided so far?", { history }));
    assert.doesNotMatch(text, /version 3 (?:is )?accepted|accepted Film notes version 3/i, "the draft is never an acceptance");
    assert.doesNotMatch(text, /The board: approved|you approved the board/i, "no board record: the model's claim is not a decision");
    assert.doesNotMatch(text, /version 1 accepted by you/, "a superseded version is never the current decision");
  }
});

/* ── 3. who decided ───────────────────────────────────────────────────────────────────────────────────────────────── */

test("a simulated filmmaker's decisions are never the artist's: the look, a clip verdict and an adoption the agent's turn made", async () => {
  const film = await decisionFilm({ adopter: "agent" });
  const text = fromRecords(await ask(film, "What have I decided so far?", { history: film.messages }));
  assert.match(text, /- The story: draft 1 is adopted by the simulated filmmaker \(not you\)/);
  assert.match(text, /Three Film pitches: version 1 accepted by the simulated filmmaker \(not you\)/);
  const shot = fromRecords(await ask(film, "What did I decide about shot 3?"));
  assert.match(shot, /Its current clip \(clip-3\.mp4, Run run-clip\): kept by the simulated filmmaker \(not you\) on 2026-11-27 08:42 UTC/);
  assert.equal(directorDecidedBy("artist"), "by you");
  assert.equal(directorDecidedBy("human"), "by you");
  assert.equal(directorDecidedBy(null), "(who decided is not recorded)");
  for (const actor of ["agent", "import", "autopilot", "someone-else"]) assert.match(directorDecidedBy(actor), / \(not you\)$/, actor);
});

/* ── 4. reasons only when recorded ────────────────────────────────────────────────────────────────────────────────── */

test("a reason is said only from the record that holds it; every other decision says no reason is recorded", async () => {
  const film = await decisionFilm();
  const look = fromRecords(await ask(film, "Why did I accept the look?"));
  assert.match(look, /Three Film pitches: version 1 was accepted by the simulated filmmaker \(not you\) on 2026-11-27 08:12 UTC, current\. No reason is recorded with it: its record holds the version, who accepted it and when\./);
  const story = fromRecords(await ask(film, "Why did I adopt the story?"));
  assert.match(story, /Story: draft 1 was adopted \(who adopted it is not in the conversation this answer read\) on 2026-11-27 08:02 UTC\. No reason is recorded with the adoption/);
  const rejected = fromRecords(await ask(film, "Why did I reject shot 3?"));
  assert.match(rejected, /Its current still \(still-3\.png, Run run-stil\): sent back by you on 2026-11-27 08:41 UTC; it is the current verdict on these bytes \(receipt event evt-run-\)\. The note recorded with it: “Her face is turned away; keep her facing the water\.”(?!\.)/);
  const kept = fromRecords(await ask(film, "Why did I keep shot 2?"));
  assert.match(kept, /Its current still \(still-2\.png, Run run-stil\): kept by you on 2026-11-27 08:40 UTC; [^\n]*\. No reason is recorded with it\./);
  assert.doesNotMatch(kept, /Her face is turned away/, "another Shot's note is never this Shot's reason");
  const vague = fromRecords(await ask(film, "Why did I decide that?"));
  assert.match(vague, /Reasons are recorded per decision, and only some decisions carry one: name the step, the story, the board or the Shot/);
  assert.doesNotMatch(vague, /Quieter ending/, "an unbound \"that\" gets no reason picked for it");
});

/* ── 5. isolation ─────────────────────────────────────────────────────────────────────────────────────────────────── */

test("one Shot's records answer only for it, and a same-named project with the same Shot ids answers only from its own records", async () => {
  const film = await decisionFilm();
  const two = await ask(film, "What did I decide about shot 2?");
  const text = fromRecords(two);
  assert.match(text, /Shot 2 \(“[^”]+”\):\n- Opening instruction: none is saved\.\n- Motion instruction: none is saved\.\n- Its current still \(still-2\.png, Run run-stil\): kept by you on 2026-11-27 08:40 UTC/);
  assert.match(text, /- Its current clip: none is made, so there is no verdict\./);
  assert.doesNotMatch(text, /Shot 3 \(|clip-3|Her face|cand3a7f/, "nothing of Shot 3");
  const shot2 = film.project.shots.find((row) => row.index === 2).id;
  assert.ok(refsOf(two).filter((row) => row.entity.kind === E.shotDecision).every((row) => row.entity.id.startsWith(`${shot2}:`)), "cites Shot 2's records only");
  const three = fromRecords(await ask(film, "What did I decide about shot 3?"));
  assert.match(three, /- Opening instruction: saved, accepted on 2026-11-27 08:20 UTC \(revision [0-9a-f]{8}\); it is the Shot's current one, and who saved it is not recorded\./);
  assert.match(three, /- Motion instruction: saved, accepted on 2026-11-27 08:25 UTC \(candidate cand3a7f\); it is the Shot's current one, and who saved it is not recorded\./);
  assert.match(three, /Earlier takes, and any earlier verdict on these takes, are kept in the Shot's take history; this answer reads the current takes' records only\./);
  const none = fromRecords(await ask(film, "What did I decide about shot 41?"));
  assert.match(none, /This film has no Shot 41: it has 40 \(forty\) Shots\./);
  /* The same name and the same Shot ids, another project, with no decisions: nothing of the first film is said or cited. */
  const twin = await decisionFilm({ projectId: "0b5e1c9a-7d2f-4e61-a3b8-5c0f9d2e7a14", decisions: false });
  assert.equal(twin.project.name, film.project.name);
  assert.equal(twin.project.shots[2].id, film.project.shots[2].id, "precondition: the same Shot ids");
  const answer = await ask(twin, "What did I decide about shot 3?");
  const other = fromRecords(answer);
  assert.match(other, /- Opening instruction: none is saved\.\n- Motion instruction: none is saved\.\n- Its current still \(still-3\.png\): its bytes are not bound to a Run receipt, so no verdict can be read for it\./);
  assert.doesNotMatch(other, /Her face|cand3a7f|kept by|sent back by/);
  assert.equal(answer.reading.evidence.scope.containerId, twin.project.id);
  const summary = fromRecords(await ask(twin, "What have I decided so far?"));
  assert.match(summary, /- The story: no draft is adopted\.\n- No planning version is accepted\./);
  /* A reading carrying the first film's retrieval is refused whole by the facts owner: its verdicts are said unread. */
  const foreign = { ...twin, production: { ...twin.production, state: { ...twin.production.state, retrieval: film.production.state.retrieval } } };
  const refused = fromRecords(await ask(foreign, "What did I decide about shot 3?"));
  assert.doesNotMatch(refused, /Her face|sent back by you|kept by/);
});

test("a saved opening instruction the owner's check refuses is said out of date (stale) with its reason, never current, in the Shot answer, the summary and the evidence", async () => {
  /* Shot 3's cast changes after its direction was accepted: the still-direction owner's check refuses it. */
  const film = await decisionFilm({ edit: (shot) => shot.index === 3 ? { ...shot, castMemberIds: ["someone-new"] } : shot });
  const shot3 = film.production.state.retrieval.shots.find((row) => row.index === 3);
  assert.ok(shot3.sourceError, "precondition: the retrieval's still source refused the direction");
  const answer = await ask(film, "What did I decide about shot 3?");
  const text = fromRecords(answer);
  assert.match(text, /- Opening instruction: saved, accepted on 2026-11-27 08:20 UTC \(revision [0-9a-f]{8}\); it is out of date \(stale\): (?:Artist still contract: )?The Shot cast changed[^\n]*, and who saved it is not recorded\./);
  assert.doesNotMatch(text, /Opening instruction:[^\n]*current one/);
  const ref = refsOf(answer).find((row) => row.entity.id === `${shot3.shotId}:still-direction`);
  assert.equal(ref.standing, "stale");
  const summary = fromRecords(await ask(film, "What have I decided so far?"));
  assert.match(summary, /- Saved on the Shots, and who saved them is not recorded: [^\n]*; 1 \(one\) opening instruction is out of date \(stale\): Shot 3\./);
  /* The retrieval not read: never current. */
  const unread = { ...film, production: { ...film.production, state: { ...film.production.state, retrieval: null } } };
  assert.match(fromRecords(await ask(unread, "What did I decide about shot 3?")), /Opening instruction: saved[^\n]*; whether it still stands was not read this turn, and who saved it is not recorded\./);
});

/* ── 6. evidence ──────────────────────────────────────────────────────────────────────────────────────────────────── */

test("the Shot's decision records are evidence items of the P2 contract: who decided as the receipt says, saved instructions as state, decoded strictly", async () => {
  const film = await decisionFilm();
  const answer = await ask(film, "What did I decide about shot 3?");
  const shot3 = film.project.shots.find((row) => row.index === 3).id;
  const refs = refsOf(answer).filter((row) => row.entity.kind === E.shotDecision);
  const byPart = Object.fromEntries(refs.map((row) => [row.entity.id.slice(shot3.length + 1), row]));
  assert.deepEqual(Object.keys(byPart).sort(), ["clip", "motion-instruction", "still", "still-direction"]);
  assert.deepEqual([byPart.still.kind, byPart.still.origin, byPart.still.actor, byPart.still.source.owner, byPart.still.source.ref, byPart.still.source.sha256],
    ["decision", "human", "human", "receipts:verdict", "evt-run-still-3", hex(`${film.project.id}/still-3.png`)]);
  assert.deepEqual([byPart.clip.kind, byPart.clip.origin, byPart.clip.actor], ["decision", "system", "agent"], "the agent's verdict is the system's, with its actor");
  assert.deepEqual([byPart["still-direction"].kind, byPart["still-direction"].origin, byPart["still-direction"].actor, byPart["still-direction"].source.ref], ["state", "system", null, stableJsonSha256(DIRECTION_3)]);
  assert.deepEqual([byPart["motion-instruction"].kind, byPart["motion-instruction"].source.ref, byPart["motion-instruction"].source.sha256], ["state", "cand3a7f2b19", hex("prompt-3")]);
  /* The contract's own rule table: the agent's clip verdict supports no acceptance of the artist's; the artist's still verdict is a current decision. */
  const contract = buildDirectorAwareness({ project: film.project, snapshot: film.production, message: "What did I decide about shot 3?", history: [], machine: machine(), hardwareProfileId: "dgx-spark" });
  const items = directorAwarenessEvidence(contract, { snapshot: film.production, shots: film.project.shots.filter((row) => row.index === 3) });
  for (const row of items.filter((entry) => entry.entity.kind === E.shotDecision)) assert.deepEqual(decodeEvidenceItem(JSON.parse(JSON.stringify(row))), { ok: true, item: row }, row.id);
  const clipItem = items.find((row) => row.entity.id === `${shot3}:clip`);
  assert.equal(evidenceSupports("accepted", [clipItem], view.directorEvidenceScope(film.project.id)).ok, false);
  /* No Shot is projected that the answer did not cite, and none of another project. */
  assert.equal(directorAwarenessEvidence(contract, { snapshot: film.production }).filter((row) => row.entity.kind === E.shotDecision).length, 0);
  const lines = directorReadingEvidenceLines(answer.reading.evidence).find((row) => row.aspect === "Decisions recalled from their records");
  assert.ok(lines?.lines.some((line) => /^A Shot's current still · recorded, by you$/.test(line.label)), JSON.stringify(lines));
});

/* ── 7. the route, the ending, settling ───────────────────────────────────────────────────────────────────────────── */

test("the existing route sends each decision question to the records with no label changed, and the words add the decisions aspect beside the routed ones", async () => {
  const film = await decisionFilm();
  const records = directorRouteRecords(film.project);
  for (const [text, label] of [["What did I decide about shot 3?", "approved"], ["What did I decide about the ending?", "approved"], ["Why did I accept the notes?", "approved"],
    ["What have I decided so far?", "approved"], ["Why did I reject shot 2?", "approved"]]) {
    const route = directorQuestionRoute(text, { film: true, projectName: film.project.name, records });
    assert.deepEqual(route.labels, [label], text);
    const unlabelled = directorRecordsAspects(text, { topics: [], letter: null, latest: false, historical: false });
    const answer = directorRouteAnswer(route, { film: true, unlabelled });
    assert.equal(answer.kind, "records", text);
    assert.ok(answer.aspects.includes("decisions"), `${text}: ${answer.aspects}`);
  }
  /* V1 closeout (B3): every decision of the artist's asked about is a recall, read by the question's structure, not only the
     four shapes deploy 212's lexical gate read; a step or the board named is still answered by the versions or verdicts
     aspect beside it (`directorDecisionRecall` returns nothing of its own then). */
  for (const text of ["What did I decide about the notes?", "Which version of the notes did I accept?", "Is anything rendering?", "Did I approve the board?"]) {
    assert.equal(directorDecisionRecallAsked(text), text !== "Is anything rendering?", text);
  }
  /* A decision asked FOR is never recalled: creative work in a performing verb, and a command on a Shot. */
  for (const text of ["Approve the darker ending?", "Accept that the ending is sad and write it.", "Keep shot 3.", "Approve shot 3's still.", "Decide the ending for me."]) assert.equal(directorDecisionRecallAsked(text), false, text);
  for (const text of ["Did I approve the ending?", "Did I keep shot 3?", "Is shot 3's still kept?", "Why did I reject shot 2?", "List my decisions.", "What decisions have I made?"]) assert.equal(directorDecisionRecallAsked(text), true, text);
  assert.deepEqual(directorDecisionShotsNamed("shots 2 to 4 and shot seven"), [2, 3, 4, 7]);
  assert.deepEqual(directorDecisionShotsNamed("What did I decide for shot 3's clip?"), [3]);
  assert.deepEqual(directorDecisionShotsNamed("the shot list"), []);
});

test("the ending is no record of its own: the answer says so and gives the adopted story and Film notes, from the records, never the model", async () => {
  const film = await decisionFilm();
  const answer = await ask(film, "What did I decide about the ending?");
  const text = fromRecords(answer);
  assert.match(text, /No record holds a decision about the ending by itself: what happens at the end is written in the story and the Film notes, as they stand below\./);
  assert.match(text, /The adopted story, draft 1 \(“First Light”\), adopted \(who adopted it is not in the conversation this answer read\) on 2026-11-27 08:02 UTC, says: “She leaves the farmhouse at dawn and ends on the jetty, alone, as the water stills\.”/);
  assert.match(text, /Film notes version 2 is accepted by you on 2026-11-27 08:10 UTC, current\./);
  const empty = await decisionFilm({ decisions: false });
  assert.match(fromRecords(await ask(empty, "What did I decide about the ending?")), /No story draft is written yet, so none is adopted\.\n\nNo Film notes version is accepted\./);
});

test("settling re-reads a decision answer from the changed records, and withholds it when the records cannot be read", async () => {
  const before = await decisionFilm();
  const input = inputOf(before, "Why did I reject shot 3?", []);
  const answer = await answerDirectorConversation(input, offline(before));
  assert.match(answer.text, /sent back by you/);
  /* The artist keeps Shot 3's still after all: a newer verdict on the same bytes. */
  const after = structuredClone(before);
  const shot3 = after.production.state.retrieval.shots.find((row) => row.index === 3);
  shot3.still.verdict = { ...shot3.still.verdict, eventId: "evt-newer", verdict: "approved", note: null, recordedAt: "2026-11-27T09:00:00.000Z" };
  after.production.state.retrieval.sourceSha = hex("changed");
  after.production.state.retrieval.recordsSha = hex("changed-records");
  const settled = await settleDirectorAnswer({ answer, input, current: { project: after.project, reading: after.production } }, offline(after));
  assert.equal(settled.settled, "re-read");
  assert.match(settled.answer.text, /Its current still \(still-3\.png, Run run-stil\): kept by you on 2026-11-27 09:00 UTC; [^\n]*\. No reason is recorded with it\./);
  assert.doesNotMatch(settled.answer.text, /Her face is turned away/, "the superseded verdict's note is not the current decision's reason");
  const withheld = await settleDirectorAnswer({ answer, input, current: { project: null, reading: null } }, offline(after));
  assert.equal(withheld.settled, "withheld");
});
