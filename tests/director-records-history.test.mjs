/**
 * RECORDS HISTORY (V1 closeout round 2; diagnosis of protocol 6, B4 classes 3, 4 and 5). A question about how the film got
 * where it is is answered from the records that hold its history, with the model offline:
 *
 *   1. every version of a step with its standing (an older draft "never accepted, and not rejected"), to the minute;
 *   2. the planning passes: the last one, a failed one with its recorded error and the pass after it;
 *   3. a named Shot's take stack (read on demand for that Shot only): counts, times, which still the clip came from,
 *      what is current, and that no reason for a redo is recorded;
 *   4. "last session": the Studio records none, said first, then the latest work by time; no session is invented;
 *   5. the movie quality review: a model reading, its time, and that it is out of date;
 *   6. a judgment asked of the Director, or creative work naming a record, still goes to the model;
 *   7. the answer cites the records it read (planning passes, the take stack) through the evidence contract;
 *   8. the cut's own approval is a record ("has the final cut been approved" is not "no record holds a decision").
 *
 * On the live evaluation's test Film (`director-test-film-fixture.mjs`) with records added in their owners' own shapes,
 * isolated store data (tests/setup.mjs); no store is written and no model, GPU or network is reachable.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.BRAIN_URL = "http://brain.test";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const { testFilm } = await import("./director-test-film-fixture.mjs");
const { answerDirectorConversation } = await import("@/lib/director/conversation-server");
const { readDirectorFilmStep } = await import("@/lib/director/film-step-server");
const { DIRECTOR_RECORDS_LEAD } = await import("@/lib/director/project-facts");
const { DIRECTOR_AWARENESS_ENTITY: E } = await import("@/lib/director/evidence-view");
const { directorRecordsHistoryAsked, directorWithoutFilmName } = await import("@/lib/director/records-history");
const { directorRecordsAspects } = await import("@/lib/director/records-answer");

const READ_AT = "2026-11-27T09:14:07.512Z";
const at = (hour, minute) => `2026-11-26T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:31.000Z`;
const machine = () => ({ readAt: READ_AT, ledger: { active: 0, thisProject: 0, otherProjects: 0, kinds: [] },
  planning: { queued: 0, running: 0, thisProject: 0, otherProjects: 0 }, holds: [], planner: { workInFlight: false, stopping: false }, error: null });
const NOTE = "Take every colour out of the grade sentence.";
const ERROR = "The planner brain is not running at http://127.0.0.1:8092.";
const sha = (n) => String(n).repeat(64).slice(0, 64);

/**
 * The test Film with a history: Film style lock v1 and v2 Planner drafts never accepted, v3 accepted by the artist at
 * 12:53; four passes (v1, a failed pass, v2 from guidance, v3); a stale inconclusive movie quality review; Shot 4 with three
 * still Runs and one clip Run made from the first still, its current still the newest and no current clip.
 */
async function historyFilm() {
  const base = await testFilm();
  const projectId = base.project.id;
  const style = (version, status, extra = {}) => ({ id: `style-${version}`, projectId, kind: "film.design.style", key: "", version, schemaVersion: 1, passVersion: "film-design-style@1",
    inputs: {}, inputsSha: "a".repeat(64), content: { version }, contentSha: sha(version), findings: [], metrics: {}, origin: "brain", model: null, roomPassId: null,
    planningJobId: null, status, locked: false, decidedBy: null, decisionId: null, createdAt: at(12, 10 * version), decidedAt: null, stale: false, ...extra });
  const artifacts = [style(1, "draft"), style(2, "draft"), style(3, "accepted", { decidedBy: "artist", decidedAt: at(12, 53) })];
  const job = (id, status, artifactId, created, updated, extra = {}) => ({ id, projectId, stage: "film-design-style", key: "", inputsSha: "a".repeat(64), passVersion: "film-design-style@1",
    status, runnerId: null, heartbeatAt: null, attempts: 1, artifactId, error: null, createdAt: created, updatedAt: updated, note: null, baseArtifactId: null, linkedExisting: false, ...extra });
  const jobs = [job("job-1", "done", "style-1", at(12, 9), at(12, 10)), job("job-fail", "failed", null, at(12, 14), at(12, 15), { error: ERROR }),
    job("job-2", "done", "style-2", at(12, 18), at(12, 20), { note: NOTE }), job("job-3", "done", "style-3", at(12, 28), at(12, 30))];
  const planningStages = base.production.state.planningStages.map((stage) => stage.stage === "film-design-style"
    ? { ...stage, keys: [{ ...stage.keys[0], status: "accepted", acceptedId: "style-3", acceptedVersion: 3, acceptedOrigin: "brain", draftIds: ["style-1", "style-2"], missingSummary: null, jobs }] } : stage);
  const shots = base.project.shots.map((shot) => shot.index === 4 ? { ...shot, keyframeRunId: "still-c", clip: null, clipRunId: null } : shot);
  const project = { ...base.project, shots, finalCut: { ref: { filename: "test-film-master.mp4", subfolder: projectId, type: "output" }, createdAt: at(14, 2), enhanced: false, clipCount: 40 },
    finalCutApproved: false };
  const qualityReview = { schema: "director-quality-reading-v1", requestId: "qr-1", projectId, sourceSha: "b".repeat(64), scope: { kind: "movie" }, status: "inconclusive",
    phase: "Ready for evidence review; no creative changes applied", requestedAt: at(13, 1), completedAt: at(13, 17), report: null, error: null, stale: true };
  const messages = [{ id: "artist-1", role: "user", text: "Lock the style.", shotId: null, shotLabel: null, ts: at(12, 8), conversation: { kind: "reply", source: "artist" } },
    { id: "director-accepted:style-3", role: "assistant", text: "Film style lock version 3 was accepted.", shotId: null, shotLabel: null, ts: at(12, 53), conversation: { kind: "milestone", source: "artist" } }];
  const production = { ...base.production, messages, state: { ...base.production.state, planningStages, artifacts, qualityReview } };
  const shot4 = shots.find((shot) => shot.index === 4);
  const run = (runId, kind, created, extra = {}) => ({ runId, kind, status: "succeeded", createdAt: created, finishedAt: created, output: null, sha256: sha(runId.length), byteLength: 1,
    seed: 7, admittedSeed: 7, packageId: null, seconds: null, error: null, fromStillSha256: null, receipt: true, ...extra });
  const takes = { [shot4.id]: [run("still-c", "still", at(11, 24), { sha256: "c".repeat(64) }), run("clip-a", "clip", at(8, 2), { fromStillSha256: "a".repeat(64) }),
    run("still-bb", "still", at(11, 12), { sha256: "b".repeat(64) }), run("still-a", "still", at(7, 34), { sha256: "a".repeat(64) })] };
  return { project, production, messages, takes };
}

const filmStepDeps = { listCharacters: async () => [], staleSketchPanelIds: async () => [], planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null };
/** MODEL OFFLINE for a records answer; a model turn's Room Pass is a capture (`sent`). `reads` logs every take-stack read. */
function deps(film, { sent = [], reads = [] } = {}) {
  return { health: async () => true, contextTokens: async () => 16_384, countTokens: async (messages) => JSON.stringify(messages).length / 4,
    listCharacters: async () => [], staleSketchPanelIds: async () => [], listLocations: async () => [],
    planningTable: async () => ({ body: { stages: film.production.state.planningStages } }), planningBuild: async () => ({ outcome: "missing" }),
    filmStep: (project, snapshot) => readDirectorFilmStep(project, snapshot, filmStepDeps), selectModel: async () => null, machine, recordAwareness: () => {},
    shotTakes: (projectId, shotId) => { reads.push({ projectId, shotId }); return { runs: film.takes[shotId] ?? [] }; },
    brain: async () => { throw new Error("the Room Pass answers"); },
    startPass: ({ projectId }) => {
      const pass = { id: `history-pass-${sent.length}`, pass: "director", projectId, calls: [], attempt() {}, finish(outcome) { pass.outcome = outcome; },
        chat: async (messages, options) => { sent.push(messages); options?.onProgress?.({ pieces: 1, answerText: "A model answer.", model: "fixture-chat" }); return "A model answer."; } };
      return pass;
    } };
}
const ask = (film, text, options = {}) => answerDirectorConversation({ project: film.project, production: film.production, productionSummary: "", focusShot: null, text, fieldSummary: "",
  turns: film.messages.map((row) => ({ role: row.role, text: row.text })), history: film.messages }, deps(film, options));
function fromRecords(answer, sent) {
  assert.equal(answer.source, "facts", `a records answer, not ${answer.source}: ${answer.reading?.provenance?.why}`);
  assert.equal(answer.reading.modelInvoked, false);
  assert.equal(sent.length, 0, "no model call");
  assert.ok(answer.text.startsWith(`${DIRECTOR_RECORDS_LEAD}\n\n`));
  return answer.text;
}
const refsOf = (answer, aspect) => {
  const evidence = answer.reading.evidence, row = evidence?.aspects.find((entry) => entry.aspect === aspect);
  return row ? row.refs.map((index) => evidence.refs[index]) : [];
};

test("every version of a step is listed with its standing, to the minute: older drafts were never accepted and not rejected", async () => {
  const film = await historyFilm(), sent = [];
  const text = fromRecords(await ask(film, "Which round of the style lock did we end up keeping? I remember going round a couple of times.", { sent }), sent);
  assert.match(text, /Film style lock: version 3 is accepted \(2026-11-26 12:53 UTC\), and it is current\./);
  assert.match(text, /- version 1 \(the Planner's draft, 2026-11-26 12:10 UTC\): a draft, never accepted, and not rejected \(version 3 was accepted by you on 2026-11-26 12:53 UTC\)\./);
  assert.match(text, /- version 2 \(the Planner's draft, 2026-11-26 12:20 UTC\): a draft, never accepted, and not rejected[^\n]*; its pass carried the guidance “Take every colour out of the grade sentence\.” \(recorded 2026-11-26 12:18 UTC\)\./);
  assert.doesNotMatch(text, /version [12][^\n]*(?:was rejected|turned down|set aside)/);
});

test("the planning passes: the last pass by time, and a failed pass with its recorded error and the pass that followed it", async () => {
  const film = await historyFilm();
  const sent = [], last = await ask(film, "What was the last thing the Planner did on this film?", { sent });
  const text = fromRecords(last, sent);
  assert.deepEqual(last.reading.provenance.aspects.answered, ["passes"]);
  assert.match(text, /The last planning pass recorded on this film:\n- Film style lock pass, started 2026-11-26 12:28 UTC: finished 2026-11-26 12:30 UTC; it wrote version 3; version 3 is accepted by you on 2026-11-26 12:53 UTC\./);
  assert.ok(refsOf(last, "passes").some((ref) => ref.entity.kind === E.planningPass && ref.entity.id === "job-3"), "the pass it read is cited");
  const failed = fromRecords(await ask(film, "The style lock came back with nothing at one point. What happened there?", { sent }), sent);
  assert.match(failed, /- Film style lock pass, started 2026-11-26 12:14 UTC: failed 2026-11-26 12:15 UTC; its error: “The planner brain is not running at http:\/\/127\.0\.0\.1:8092\.”; it wrote no version\./);
  assert.match(failed, /- Film style lock pass, started 2026-11-26 12:18 UTC: finished 2026-11-26 12:20 UTC; it wrote version 2[^\n]*it carried the guidance “Take every colour out of the grade sentence\.”/);
});

test("a named Shot's take stack is read for that Shot only: counts, times, the clip's still, what is current, and no reason invented", async () => {
  const film = await historyFilm(), sent = [], reads = [];
  const answer = await ask(film, "Shot 4 got redrawn a few times. Why? And which still is its clip from?", { sent, reads });
  const text = fromRecords(answer, sent);
  const shot4 = film.project.shots.find((shot) => shot.index === 4);
  assert.deepEqual(reads, [{ projectId: film.project.id, shotId: shot4.id }], "only the named Shot's take stack is read");
  assert.match(text, /Shot 4 \(“[^”]+”\), its take history: 3 \(three\) still Runs \(on 2026-11-26 at 07:34, 11:12 and 11:24 UTC\); 1 \(one\) clip Run \(on 2026-11-26 at 08:02 UTC\)\./);
  assert.match(text, /The clip Run \(2026-11-26 08:02 UTC\) was made from the first still \(2026-11-26 07:34 UTC\); it came after 1 \(one\) still Run and before the other 2 \(two\) still Runs\./);
  assert.match(text, /Now: its current still is the newest still \(2026-11-26 11:24 UTC\) and it has no current clip: the clip Run above stays in the take history\./);
  assert.match(text, /Why any take was made again is not recorded: a Run records when it was made and from which still, never a reason\./);
  assert.ok(refsOf(answer, "takes").some((ref) => ref.entity.kind === E.take && ref.entity.id === shot4.id), "the take stack it read is cited");
});

test("'last session' is answered with no session invented: the Studio records none, then the latest work by time, newest first", async () => {
  const film = await historyFilm(), sent = [];
  const answer = await ask(film, "What did we get through in our last session?", { sent });
  const text = fromRecords(answer, sent);
  assert.match(text, /^From the current project records:\n\nThe Studio records no Director sessions: each record carries only its own time/);
  const list = text.slice(text.indexOf("newest first:"));
  assert.ok(list.indexOf("2026-11-26 12:53 UTC") < list.indexOf("2026-11-26 12:08 UTC"), "newest first");
  assert.match(list, /- 2026-11-26 12:08 UTC: you wrote “Lock the style\.”/);
  assert.doesNotMatch(text, /\b(?:in|during) (?:your|our|the) (?:last|previous) session\b/);
});

test("the movie quality review is said as a model reading with its times, and as out of date", async () => {
  const film = await historyFilm(), sent = [];
  const text = fromRecords(await ask(film, "Is the quality review of the whole film still current?", { sent }), sent);
  assert.match(text, /The movie quality review \(requested 2026-11-26 13:01 UTC, completed 2026-11-26 13:17 UTC\): inconclusive/);
  assert.match(text, /It is a model reading of the movie, not your approval\. It is now out of date: it belongs to earlier project sources/);
});

/* Advice, an evaluation or a recommendation that names a record's history (the recheck of ac9b9706, and fresh ones). */
const JUDGMENTS = ["Should I redo shot 3's still again?", "How many takes should shot 2 get?", "Was the planner's last pass any good?", "Did the planner do a good job on the notes?",
  "What should we do differently from last time?", "What's the best way to pick up from where we stopped?", "Is version 2 of the notes an improvement on version 1?",
  "Is it worth running the quality review again?", "Would it help to redraw shot 4 again?", "Was the last quality review worth anything?", "Which of the planner's passes was the best?",
"Do you think the take history shows I'm overworking shot 6?", "Is the latest planning pass better than the first?",
  "What would you change since our last session?", "Should the planner run the style lock again?", "Did the style lock come out right the second time?", "Was redrawing Shot 4 worth it?",
  /* The recheck of eea44ed1: predicates the records do not hold. */
  "Is the latest still the strongest take?", "Did the last pass nail the tone?", "Has the quality review been helpful?", "Was last night's work a step forward?",
  "Did redoing the still pay off?", "How did the last pass turn out?", "Did the planner's last pass miss the point of my brief?"];
test("a judgment asked of the Director, and creative work naming a record, still go to the model", async () => {
  const film = await historyFilm();
  for (const text of ["How does version 2 of the style lock read to you?", "Write a new version of the style lock with warmer light.", "Is the latest style lock version too dark?",
    "The style lock versions should all be warmer.", "Can you make version 2 of the style lock the accepted one?", "I went through the style lock versions yesterday.", ...JUDGMENTS]) {
    const sent = [], answer = await ask(film, text, { sent });
    assert.notEqual(answer.source, "facts", `${text}: ${answer.reading?.provenance?.why}`);
    assert.ok(sent.length >= 1 || answer.reading?.provenance?.path !== "records", `${text} reached the model's path`);
  }
});

test("the cut's own approval is a record: a saved final cut is said as not approved", async () => {
  const film = await historyFilm(), sent = [];
  const text = fromRecords(await ask(film, "Has the final cut been approved?", { sent }), sent);
  assert.match(text, /A final cut file is saved \(test-film-master\.mp4, 40 \(forty\) clips, made on 2026-11-26 14:02 UTC\): it is not approved\./);
  assert.doesNotMatch(text, /No record of this film holds a decision about the cut/);
});

test("how to change something is answered from the records and the catalogue, and changes nothing", async () => {
  const film = await historyFilm(), sent = [];
  const answer = await ask(film, "How do I change the shot list?", { sent });
  const text = fromRecords(answer, sent);
  assert.ok(answer.reading.provenance.aspects.answered.includes("change"));
  assert.match(text, /The Director starts none of these\./);
  assert.match(text, /This reply changed nothing: each change is made by you/);
});

test("a fact about the history reaches the records: when the planner last worked on a step, how many takes a Shot has", async () => {
  const film = await historyFilm(), sent = [];
  fromRecords(await ask(film, "What have I worked on most recently?", { sent }), sent);
  const notes = fromRecords(await ask(film, "When did the planner last work on the style lock?", { sent }), sent);
  assert.match(notes, /The last planning pass recorded on this film:\n- Film style lock pass, started 2026-11-26 12:28 UTC: finished 2026-11-26 12:30 UTC/);
  const count = fromRecords(await ask(film, "How many takes does shot 4 have?", { sent }), sent);
  assert.match(count, /Shot 4 \(“[^”]+”\), its take history: 3 \(three\) still Runs[^;]*; 1 \(one\) clip Run/);
});

test("the history aspects are read from the words, and the film's own name is never a take", () => {
  assert.deepEqual(directorRecordsHistoryAsked("What was the last thing the Planner did on take 6?"), ["passes"]);
  assert.deepEqual(directorRecordsHistoryAsked("Take 6 Shot 1, did that clip get remade at some point?", { projectName: "Bandwidth: Four Seasons (take 6)" }), ["takes"]);
  assert.deepEqual(directorRecordsHistoryAsked("Pick up from where we stopped last night."), ["latest"]);
  assert.deepEqual(directorRecordsHistoryAsked("Is that quality check still current?"), ["review"]);
  assert.deepEqual(directorRecordsHistoryAsked("Which look did I choose?"), []);
  /* Advice or a judgment asks no history, whatever history it names (the structure, not the nouns). */
  assert.deepEqual(directorRecordsHistoryAsked("Was the planner's last pass any good?"), []);
  /* A place named in the story's world is no place record (S3-RT04); named beside its versions it is. */
  const places = { placeNames: ["Lake Jetty", "Maple Forest Bridge"] }, none = { topics: [], letter: null, latest: false, historical: false };
  assert.deepEqual(directorRecordsAspects("What changed on the road between the jetty and the bridge?", none, places), []);
  assert.ok(directorRecordsAspects("Did I ever knock back any of the bridge versions?", none, places).includes("versions"));
  assert.deepEqual(directorRecordsHistoryAsked("Should the planner run the style lock again?"), []);
  assert.deepEqual(directorRecordsHistoryAsked("What's the best way to pick up from where we stopped?"), []);
  assert.deepEqual(directorRecordsHistoryAsked("Earlier today we went over the quality check, right? Pick that back up."), ["review", "latest"]);
  assert.equal(directorWithoutFilmName("On take 4, which round did we keep?", "Bandwidth: Four Seasons (take 4)").includes("take 4"), false);
});
