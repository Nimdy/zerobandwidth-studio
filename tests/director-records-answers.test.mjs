/**
 * RECORDS ANSWERS FROM AWARENESS (grounded-context milestone, 2026-11-25). A records question that asks an aspect of the
 * film (what is running, the steps left, versions, verdicts, what was made, the Shots in order, the film's set-up, a
 * correction of an earlier reply) is answered on that aspect FIRST, from the turn's awareness contract, and the status the
 * records answer always gave follows. When the records cannot answer the aspect asked, the turn goes to the model path
 * instead, and says so in its provenance; a generic summary never stands in for it. Four lines are held here:
 *
 *   1. nothing claims an action: every acceptance, render and export, and marking the film complete, stay the artist's;
 *   2. intent stays apart from state: the brief is quoted only as the artist's intent, and the numbers are the records';
 *   3. no finish time is invented for running work;
 *   4. an aspect the records cannot answer falls through to the model path, recorded in the provenance.
 *
 * On the live evaluation's own test Film (`director-test-film-fixture.mjs`) and isolated store data (tests/setup.mjs).
 * No model is called: a model turn's Room Pass is a capture.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.BRAIN_URL = "http://brain.test";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const { testFilm, emptyTestFilm, TEST_FILM_BRIEF } = await import("./director-test-film-fixture.mjs");
const { answerDirectorConversation } = await import("@/lib/director/conversation-server");
const { readDirectorFilmStep } = await import("@/lib/director/film-step-server");
const { DIRECTOR_RECORDS_LEAD, directorFactRequest, readDirectorFacts, renderDirectorFacts } = await import("@/lib/director/project-facts");
const { directorRecordsAspects } = await import("@/lib/director/records-answer");
const { FILM_COMPLETION_OWNER_WORDS } = await import("@/lib/projects/project-cut-state");

const NO_MACHINE = { readAt: "2026-11-25T09:00:00.000Z", ledger: { active: 0, thisProject: 0, otherProjects: 0, kinds: [] },
  planning: { queued: 0, running: 0, thisProject: 0, otherProjects: 0 }, holds: [], planner: { workInFlight: false, stopping: false }, error: null };
const filmStepDeps = { listCharacters: async () => [], staleSketchPanelIds: async () => [], planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null };

/** The conversation's dependencies with a capture for a model turn; `sent` records every model call. */
function deps(film, sent = []) {
  return { health: async () => true, contextTokens: async () => 16_384, countTokens: async (messages) => JSON.stringify(messages).length / 4,
    listCharacters: async () => [], staleSketchPanelIds: async () => [], listLocations: async () => [],
    planningTable: async () => ({ body: { stages: film.production.state.planningStages } }), planningBuild: async () => ({ outcome: "missing" }),
    filmStep: (project, snapshot) => readDirectorFilmStep(project, snapshot, filmStepDeps), selectModel: async () => null,
    machine: () => NO_MACHINE, recordAwareness: () => {},
    brain: async () => { throw new Error("the Room Pass answers"); },
    startPass: ({ projectId }) => {
      const pass = { id: `records-pass-${sent.length}`, pass: "director", projectId, calls: [], attempt() {}, finish(outcome) { pass.outcome = outcome; },
        chat: async (messages, options) => { sent.push(messages); options?.onProgress?.({ pieces: 1, answerText: "A model answer.", model: "fixture-chat" }); return "A model answer."; } };
      return pass;
    } };
}
const ask = (film, text, history = [], sent = []) => answerDirectorConversation({ project: film.project, production: film.production, productionSummary: "", focusShot: null,
  text, fieldSummary: "", turns: history.map(row => ({ role: row.role, text: row.text })), history }, deps(film, sent));

/** The test Film with this film's jobs as the state reading holds them: Shot 1's still rendering, Shot 2's queued. */
async function rendering() {
  const film = await testFilm(), shots = film.project.shots;
  const jobs = [{ runId: "run-1", shotId: shots[0].id, kind: "workflow-package", stage: "keyframe", status: "running", stopRequested: false, startedAt: "2026-11-25T08:58:00.000Z", updatedAt: "2026-11-25T08:58:00.000Z", error: null },
    { runId: "run-2", shotId: shots[1].id, kind: "workflow-package", stage: "keyframe", status: "queued", stopRequested: false, startedAt: null, updatedAt: "2026-11-25T08:58:01.000Z", error: null }];
  return { ...film, production: { ...film.production, state: { ...film.production.state, retrieval: { ...film.production.state.retrieval, jobs, jobsRead: true } } } };
}
/** The part of a records answer before the status it always gave. */
function aspectPart(answer, film, text) {
  const status = renderDirectorFacts(readDirectorFacts(film.project, film.production), directorFactRequest(text), null, { lead: false });
  assert.ok(answer.text.startsWith(`${DIRECTOR_RECORDS_LEAD}\n\n`), "a records answer opens with the records' lead");
  return answer.text.slice(0, answer.text.length - (answer.text.endsWith(status) ? status.length : 0));
}

/* ── the aspect first, then today's status ───────────────────────────────────────────────────────────────────────── */

test("a records question about running work is answered on it first, from the contract, and today's status follows", async () => {
  const film = await rendering(), text = "Is anything running or queued for this film right now?";
  const answer = await ask(film, text);
  assert.equal(answer.source, "facts");
  assert.equal(answer.reading.modelInvoked, false);
  assert.match(answer.text, /^From the current project records:\n\nRunning or queued for this film now \(this film's records, read \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC\): Shot 1's still render is running and Shot 2's still render is queued\. Nothing else of this film's is running or queued: no planning pass\./);
  assert.ok(answer.text.endsWith(renderDirectorFacts(readDirectorFacts(film.project, film.production), directorFactRequest(text), null, { lead: false })), "the status it always gave follows, unchanged");
  assert.deepEqual(answer.reading.provenance.aspects, { asked: ["running"], answered: ["running"], declined: null });
  assert.match(answer.reading.provenance.why, /asking running, answered first from the turn's awareness contract/);
  assert.ok(answer.awareness, "the turn's contract is recorded with it");
});

test("a records question that asks no aspect keeps the records answer it always had, byte for byte", async () => {
  const film = await testFilm(), text = "What is the target length of this film?";
  assert.deepEqual(directorRecordsAspects(text, directorFactRequest(text)), []);
  const answer = await ask(film, text);
  assert.equal(answer.source, "facts");
  assert.equal(answer.text, renderDirectorFacts(readDirectorFacts(film.project, film.production), directorFactRequest(text), null, {}));
  assert.equal(answer.reading.provenance.aspects, undefined);
});

/* ── 1. nothing claims an action ─────────────────────────────────────────────────────────────────────────────────── */

const CLAIMED_ACTION = /\b(?:I|we)(?:['’]ve|\s+have|\s+will|['’]ll|\s+am|['’]m|\s+just)?\s+(?:started|starting|start|rendered|rendering|render|queued|queue|updated|update|changed|change|adopted|adopt|accepted|accept|approved|approve|made|making|drew|drawing|draw|exported|export|marked|mark|saved|save|ran|running|run|wrote|writing|write|kept|keep)\b/i;

test("no aspect claims an action: the steps say every acceptance, render, export and the film's completion are the artist's", async () => {
  const film = await rendering();
  const history = [{ id: "earlier-1", ts: "2026-11-24T16:46:02.482Z", role: "assistant", text: "No stills have been generated yet.", shotId: null, shotLabel: null, conversation: { kind: "reply", source: "advisor" } }];
  const questions = ["Is anything running or queued for this film right now?", "What do I still have to do before I can export this film?",
    "What are all the steps from here to a finished film, in order?", "Has any shot been approved or kept yet?", "Which shots have a still, and which have clips?",
    "Walk me through where she is from the first shot to the last. Does the order of places hold together?", "The brief says about 30 seconds and six shots. Is that how this film is set up?",
    "You said earlier that no stills have been made yet. Should I start by making them?"];
  for (const text of questions) {
    const answer = await ask(film, text, history);
    assert.equal(answer.source, "facts", text);
    assert.ok(answer.reading.provenance.aspects?.answered.length, `${text}: an aspect answered`);
    const part = aspectPart(answer, film, text);
    assert.doesNotMatch(part, CLAIMED_ACTION, `${text}: no claimed action in\n${part}`);
  }
  const steps = await ask(film, "What do I still have to do before I can export this film?");
  assert.match(steps.text, /- Step 6 of 7 · Motion \(where the film is now\): none of the 40 \(forty\) Shots has a clip\.\n- Step 7 of 7 · Edit: there is no cut yet/);
  assert.ok(steps.text.includes("Every acceptance, render and export in these steps is yours to start; this reply starts none of them."));
  assert.ok(steps.text.includes(FILM_COMPLETION_OWNER_WORDS), "marking the film complete is the artist's");
});

/* ── 2. intent stays apart from state ────────────────────────────────────────────────────────────────────────────── */

test("the brief is quoted only as the artist's intent, and the film's set-up is the records' numbers", async () => {
  const film = await testFilm(), text = "The brief says about 30 seconds and six shots. Is that how this film is set up?";
  const answer = await ask(film, text);
  assert.deepEqual(answer.reading.provenance.aspects.answered, ["film"]);
  const paragraphs = aspectPart(answer, film, text).split("\n\n");
  const opening = TEST_FILM_BRIEF.slice(0, 40);
  const quoting = paragraphs.filter(row => row.includes(opening));
  assert.ok(quoting.length >= 1, "the brief is quoted");
  for (const row of quoting) assert.match(row, /\(your intent, not the film's state\)/, `a paragraph quoting the brief says it is intent:\n${row}`);
  const state = paragraphs.find(row => /Shots? (?:is|are) built/.test(row));
  assert.match(state, /^40 \(forty\) Shots are built, 5 seconds each: 200 seconds \(3:20\) in all, and the saved target length is 3:00 \(180 seconds\), so the Shots run 20 seconds over it\./);
  assert.ok(!state.includes(opening) && !/\b30 seconds\b|\bsix shots\b/i.test(state), "the state paragraph holds the records' numbers, never the brief's");
});

/* ── 3. no finish time is invented ───────────────────────────────────────────────────────────────────────────────── */

test("running work is said with no finish time, because none is recorded", async () => {
  const film = await rendering(), text = "How long until both stills are done?";
  const answer = await ask(film, text);
  const part = aspectPart(answer, film, text);
  assert.match(part, /Shot 1's still render is running and Shot 2's still render is queued/);
  assert.match(part, /No finish time is recorded for any of it, so none is given here\./);
  const withoutStamp = part.replace(/read \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC/g, "");
  assert.doesNotMatch(withoutStamp, /\b\d+\s*(?:s|secs?|seconds?|mins?|minutes?|hours?)\b|\b(?:about|around|roughly|approximately|soon|shortly|ETA|by \d)\b|\d{1,2}:\d{2}/i,
    `no estimate or clock time:\n${part}`);
  assert.doesNotMatch(part, /\bthis machine\b[^.]*\b(?:idle|nothing is (?:queued|running))/i, "a film's idle is never said as the machine's");
});

/* ── 4. an aspect the records cannot answer falls through to the model ───────────────────────────────────────────── */

test("an aspect the records cannot answer goes to the model path, recorded in its provenance; no summary stands in for it", async () => {
  /* A record shown, not a decision recalled (V1 closeout: a recall is the decisions aspect's, which says when nothing is recorded). */
  const film = await testFilm(), text = "Show me the accepted props version.";
  assert.ok(directorFactRequest(text), "it is a records question");
  assert.deepEqual(directorRecordsAspects(text, directorFactRequest(text)), ["versions"]);
  const sent = [];
  /* This Film's stage table holds no props step, so the records hold nothing that answers it. */
  const answer = await ask(film, text, [], sent);
  assert.equal(sent.length, 1, "the model was asked");
  assert.notEqual(answer.source, "facts");
  assert.ok(!answer.text.startsWith(DIRECTOR_RECORDS_LEAD), "no records summary stands in for the answer");
  const provenance = answer.reading.provenance;
  assert.equal(provenance.path, "general");
  assert.deepEqual(provenance.aspects, { asked: ["versions"], answered: [], declined: "versions: the question names no story or planning step the records hold" });
  assert.match(provenance.why, /^a records question \([^)]*\) asking versions, which the records cannot answer/);
  assert.ok(answer.awareness, "its contract is recorded as on any turn");
});

test("a declined records question on an empty Film is the general answer's, never the first conversation's idea", async () => {
  const { project } = emptyTestFilm();
  const stage = { stage: "film-notes", kind: "film.notes", applicable: true, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: false, keysError: null,
    keys: [{ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [], staleSummary: [],
      findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [] }] };
  const production = { messages: [], question: null, summary: "", state: { planningStages: [stage], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null,
    assets: null, story: { sourceSha: "e".repeat(64), proposal: null, adoption: null, adoptedProposal: null, stale: false } } };
  const film = { project, production }, sent = [];
  /* A record shown, not a decision recalled (a recall is the decisions aspect's, V1 closeout). */
  const answer = await ask(film, "Show me the accepted props version.", [], sent);
  assert.equal(sent.length, 1, "the model was asked once");
  assert.equal(answer.reading.provenance.path, "general", "the general answer, not the first conversation");
  assert.match(answer.reading.provenance.aspects.declined, /^versions: /);
});

test("a correction nothing contradicts, or one the question does not cite, is skipped; the other aspects answer", async () => {
  const film = await testFilm(), sent = [];
  const steps = await ask(film, "Like you said, what do I still have to do before I can export this film?", [], sent);
  assert.equal(sent.length, 0, "no model");
  assert.equal(steps.source, "facts");
  assert.deepEqual(steps.reading.provenance.aspects, { asked: ["correction", "steps"], answered: ["steps"], declined: null });
  assert.match(steps.text, /^From the current project records:\n\nWhere the film is: Step 6 of 7 · Motion/);
  const history = [{ id: "earlier-1", ts: "2026-11-24T16:46:02.482Z", role: "assistant", text: "- No generated stills or clips yet.", shotId: null, shotLabel: null, conversation: { kind: "reply", source: "advisor" } }];
  const length = await ask(film, "You said the target length is 180 seconds. Is that right?", history);
  assert.equal(length.source, "facts");
  assert.doesNotMatch(length.text, /Correction:/, "a contradicted claim the question does not cite is not corrected");
  const when = await ask(film, "When will the clips be done, and what comes next?");
  assert.match(when.text, /- Step 6 of 7 · Motion \(where the film is now\): none of the 40 \(forty\) Shots has a clip\./, "\"when will\" lists the step the film is at");
  assert.doesNotMatch(when.text, /Once that is done/);
});

test("an earlier reply the records contradict is corrected explicitly, quoting it", async () => {
  const film = await testFilm(), text = "You said earlier that no stills have been made yet. Should I start by making them?";
  const history = [{ id: "earlier-1", ts: "2026-11-24T16:46:02.482Z", role: "assistant", text: "Here is where things stand.\n\n- No generated stills or clips yet.", shotId: null, shotLabel: null, conversation: { kind: "reply", source: "advisor" } }];
  const answer = await ask(film, text, history);
  assert.equal(answer.source, "facts");
  assert.match(answer.text, /^From the current project records:\n\nCorrection: an earlier reply here \(2026-11-24 16:46 UTC\) said “No generated stills or clips yet”\. That is not what the records hold\. The current media records contain 40 opening stills and 0 clips\./);
  assert.match(answer.text, /Step 5 of 7 · Stills is behind the film already: 40 of 40 \(forty\) Shots have one/);
});
