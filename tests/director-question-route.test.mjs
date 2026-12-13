/**
 * THE DIRECTOR'S QUESTION ROUTE (grounded-intelligence milestone, unit A, 2026-11-25; `lib/director/question-route.ts`).
 *
 * One bounded route for a typed question chooses which records answer can answer it directly, or none. Held here:
 *   1. its decisions over a labelled table (the builder's dev set, `fixtures/director-question-route-dev.json`): a floor,
 *      not a pin on every phrasing, and two hard lines over every row: a creative request and a change request are never
 *      given a records answer;
 *   2. the abstain contract: an abstained route is deploy 204's path for the turn, exactly;
 *   3. a creative request or a change request that deploy 204 answered with a records status goes to the model instead;
 *   4. on the route: a question about what is left is no longer swallowed by the rundown, the rundown keeps what it
 *      answers, a closed parser still decides first, and every answer's provenance records the route;
 *   5. (review of 56f72d19) a question about the film's own world (a person, a place or an object in the story) is never
 *      given a records label, on an empty Film or a built one; a question the route takes from the Editor-cut read or the
 *      rundown reaches no parser deploy 204 kept it from; a settled re-read reads the same route; the read is bounded;
 *      another piece than a Film, and a turn carrying a command object, are never routed.
 * No classifier model ships (the evidence root's study chose the deterministic stage alone), so no model is ever called
 * to route a turn: the conversation tests run with a brain that refuses every call.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const route = await import("@/lib/director/question-route");
const { answerDirectorConversation } = await import("@/lib/director/conversation-server");
const { readDirectorFilmStep } = await import("@/lib/director/film-step-server");
const { directorFactRequest } = await import("@/lib/director/project-facts");
const { isRundown } = await import("@/lib/projects/director-intent");
const { isRunSettingsQuestion } = await import("@/lib/director/run-settings-evidence");
const { testFilm, emptyTestFilm } = await import("./director-test-film-fixture.mjs");
const { settleDirectorAnswer } = await import("@/lib/director/conversation-server");
const { readDirectorConversation } = await import("@/lib/director/project-conversation-server");
const planningJobs = await import("@/lib/projects/planning/job-store");
const authority = await import("@/lib/projects/edit-sequence-authority");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

const TABLE = JSON.parse(readFileSync(new URL("./fixtures/director-question-route-dev.json", import.meta.url), "utf8")).rows;
const RECORDS = new Set(["changed", "running", "left", "correct-reply", "approved"]);
const same = (a, b) => a.length === b.length && a.every(value => b.includes(value));

/* ── 1. the labelled table ──────────────────────────────────────────────────────────────────────────────────────── */

test("the route's labels over the labelled table: at least 95% exact or an accepted reading, and the same answer every time", () => {
  let right = 0;
  for (const row of TABLE) {
    const first = route.directorQuestionRoute(row.text), again = route.directorQuestionRoute(row.text);
    assert.deepEqual(again, first, `${row.id}: deterministic`);
    /* A turn carrying correct-reply abstains (held after the blind grade) but still records the labels it read. */
    const read = first.decision !== "abstain" || first.abstain === route.DIRECTOR_ROUTE_CORRECT_REPLY_HELD;
    if (read && [row.labels, ...row.accept ?? []].some(set => same(set, first.labels))) right++;
  }
  assert.ok(TABLE.length >= 120, "the table keeps at least 120 phrasings");
  assert.ok(right / TABLE.length >= 0.95, `${right} of ${TABLE.length} exact or accepted`);
});

test("no creative request, change request or question about the film's own world in the table is ever given a records answer", () => {
  const creative = TABLE.filter(row => row.kind === "creative"), change = TABLE.filter(row => row.kind === "change"), story = TABLE.filter(row => row.kind === "story");
  assert.ok(creative.length >= 30 && change.length >= 15 && story.length >= 30, "the table carries the cases this line is about");
  for (const row of story) assert.deepEqual(route.directorQuestionRoute(row.text).labels.filter(label => RECORDS.has(label)), [], `${row.id}: ${row.text}`);
  for (const row of [...creative, ...change, ...story]) for (const film of [true, false]) {
    const decided = route.directorQuestionRoute(row.text), answer = route.directorRouteAnswer(decided, { film });
    assert.notEqual(answer.kind, "records", `${row.id} (${row.kind}): ${row.text} -> ${JSON.stringify(decided.labels)}`);
    if (row.kind === "change" && decided.labels.includes("change-request")) assert.equal(answer.kind, "model", `${row.id}: a change request is the model's, never a status`);
    if (decided.act === "creative" && decided.decision === "route") assert.equal(answer.kind, "model", `${row.id}: creative work is the model's`);
  }
});

test("the label → answerer mapping: records labels read their aspects, units B and C keep deploy 204's path until their answerers, a change request is the model's", () => {
  assert.deepEqual(route.directorRouteAnswer(route.directorQuestionRoute("What's left before I can export?"), { film: true }),
    { kind: "records", aspects: ["steps"], topics: ["next"], why: "routed left (confidence 0.90)" });
  assert.deepEqual(route.directorRouteAnswer(route.directorQuestionRoute("Is anything rendering right now?"), { film: true }).aspects, ["running"]);
  /* A decision asked about is answered by the decisions aspect beside the media's verdicts or the record's versions (V1 closeout, B3). */
  assert.deepEqual(route.directorRouteAnswer(route.directorQuestionRoute("Which stills did I keep?"), { film: true }).aspects, ["decisions", "verdicts"]);
  assert.deepEqual(route.directorRouteAnswer(route.directorQuestionRoute("Which story draft did I adopt?"), { film: true }).aspects, ["decisions", "versions"]);
  /* Round 2 (protocol 6 diagnosis (b)): what was proposed is the decisions answer's, from the records, never the model's recall. */
  assert.deepEqual(route.directorRouteAnswer(route.directorQuestionRoute("Remind me what you suggested for the ending."), { film: true }).aspects, ["decisions"]);
  /* Round 2 (MEMORY's change aspect): how a record is changed is answered from its records and the operation path. */
  assert.deepEqual(route.directorRouteAnswer(route.directorQuestionRoute("How do I change the ending without touching the rest?"), { film: true }).aspects, ["change"]);
  assert.equal(route.directorRouteAnswer(route.directorQuestionRoute("Make shot 12 a close-up."), { film: true }).kind, "model");
  /* Every records label has an answerer now (round 2); a held correct-reply beside one still keeps deploy 204's path. */
  assert.equal(route.directorRouteAnswer(route.directorQuestionRoute("Which version of the notes is the film using, and how do I change it?"), { film: true }).kind, "records");
  assert.equal(route.directorRouteAnswer(route.directorQuestionRoute("You said the film uses notes version 2. That's wrong, which one is it?"), { film: true }).kind, "current");
  /* Round 2: what was proposed has the decisions answerer now, so a newer draft waiting beside the version in use is the records'. */
  assert.equal(route.directorRouteAnswer(route.directorQuestionRoute("Which version of the notes is the film using, and is a newer one waiting?"), { film: true }).kind, "records");
  /* The aspects deploy 204's words find that no label owns are kept beside the routed ones. */
  assert.deepEqual(route.directorRouteAnswer(route.directorQuestionRoute("What's left before I can export?"), { film: true, unlabelled: ["generated", "running"] }).aspects, ["generated", "steps"]);
});

test("a past decision mentioned only as a reference is not asked: the question is what changed", () => {
  for (const text of ["What changed between the first version of the Film Notes and the one I accepted?", "Has the story changed since I adopted it?",
    "Is the newest props version any different from the accepted one?"]) assert.deepEqual(route.directorQuestionRoute(text).labels, ["changed"], text);
  assert.deepEqual(route.directorQuestionRoute("Which story draft did I adopt?").labels, ["approved"]);
});

test("another piece than a Film keeps deploy 204's path for a records label, the rundown included", () => {
  const left = route.directorQuestionRoute("What's left before I can export?");
  assert.deepEqual(left.labels, ["left"]);
  assert.equal(route.directorRouteAnswer(left, { film: false }).kind, "current");
  assert.deepEqual(route.directorRouteReadPath(left, { film: false }), { rundown: true, editorCut: true, runSettings: true });
  assert.deepEqual(route.directorRouteReadPath(left, { film: true }), { rundown: false, editorCut: false, runSettings: true });
  /* The Editor-cut read keeps a records question about the cut itself; it loses only "what is left". */
  assert.deepEqual(route.directorRouteReadPath(route.directorQuestionRoute("Is the export still processing?"), { film: true }), { rundown: false, editorCut: true, runSettings: true });
});

/* ── 2. the abstain contract ────────────────────────────────────────────────────────────────────────────────────── */

const ABSTAIN = Object.freeze({ version: 1, decision: "abstain", labels: [], act: "ask", confidence: 0.5, margin: 0.1, stage: "deterministic",
  abstain: "a test's abstention", subjects: [], evidence: [] });

test("an abstained route is deploy 204's path, for every read path", () => {
  assert.equal(route.directorRouteAnswer(ABSTAIN, { film: true }).kind, "current");
  assert.deepEqual(route.directorRouteReadPath(ABSTAIN, { film: true }), { rundown: true, editorCut: true, runSettings: true });
});

const NO_MACHINE = { readAt: "2026-11-25T09:00:00.000Z", ledger: { active: 0, thisProject: 0, otherProjects: 0, kinds: [] },
  planning: { queued: 0, running: 0, thisProject: 0, otherProjects: 0 }, holds: [], planner: { workInFlight: false, stopping: false }, error: null };
const filmStepDeps = { listCharacters: async () => [], staleSketchPanelIds: async () => [], planningBuild: async () => ({ outcome: "missing" }), readAngles: async () => null };
/** The conversation's dependencies: a model turn's Room Pass is a capture, and no other model call may happen. */
function deps(film, sent) {
  return { health: async () => true, contextTokens: async () => 16_384, countTokens: async (messages) => JSON.stringify(messages).length / 4,
    listCharacters: async () => [], staleSketchPanelIds: async () => [], listLocations: async () => [],
    planningTable: async () => ({ body: { stages: film.production.state.planningStages } }), planningBuild: async () => ({ outcome: "missing" }),
    filmStep: (project, snapshot) => readDirectorFilmStep(project, snapshot, filmStepDeps), selectModel: async () => null,
    machine: () => NO_MACHINE, recordAwareness: () => {},
    brain: async () => { throw new Error("no model may be called outside the Room Pass"); },
    startPass: ({ projectId }) => {
      const pass = { id: `route-pass-${sent.length}`, pass: "director", projectId, calls: [], attempt() {}, finish(outcome) { pass.outcome = outcome; },
        chat: async (messages, options) => { sent.push(messages); options?.onProgress?.({ pieces: 1, answerText: "A model answer.", model: "fixture-chat" }); return "A model answer."; } };
      return pass;
    } };
}
const ask = (film, text, extra = {}, sent = []) => answerDirectorConversation({ project: film.project, production: film.production, productionSummary: "", focusShot: null,
  text, fieldSummary: "", turns: [], history: [], ...extra }, deps(film, sent));

test("the abstain contract on a turn: an abstained route answers as deploy 204 did, and the route that did not abstain answers the aspect", async () => {
  const film = await testFilm(), text = "whats left";
  assert.equal(directorFactRequest(text), null, "deploy 204's router reads no records topic in these words");
  const sent = [];
  const abstained = await ask(film, text, { route: ABSTAIN }, sent);
  assert.equal(abstained.reading.provenance.path, "general", "deploy 204's path: the model answers");
  assert.equal(sent.length, 1);
  assert.deepEqual({ decision: abstained.reading.provenance.route.decision, answer: abstained.reading.provenance.route.answer }, { decision: "abstain", answer: "current" });
  const routed = await ask(film, text, {}, sent);
  assert.equal(routed.source, "facts");
  assert.equal(routed.reading.modelInvoked, false);
  assert.deepEqual(routed.reading.provenance.aspects.answered, ["steps"]);
  assert.deepEqual(routed.reading.provenance.route.labels, ["left"]);
  assert.equal(routed.reading.provenance.route.answer, "records");
  assert.equal(routed.reading.provenance.route.classifier, null, "no classifier model ran");
  assert.equal(sent.length, 1, "the routed records answer called no model");
});

/* ── 3. creative work and change requests are never a status ───────────────────────────────────────────────────── */

test("creative requests and change requests with records nouns go to the model, where deploy 204 gave several a records status", async () => {
  const film = await testFilm();
  const texts = ["Which of the three looks would suit a dawn scene best?", "What do you think of the latest version of the look?", "What mood should the stills have?",
    "Is the story strong enough to carry three minutes?", "How do you feel about the pacing of the cut?", "Make the jetty scene longer.", "change the cast so Zero is in shot 3"];
  const statusBefore = texts.filter(text => directorFactRequest(text) || isRundown(text));
  assert.ok(statusBefore.length >= 4, `deploy 204 answered these from the records or the rundown: ${statusBefore.join(" | ")}`);
  for (const text of texts) {
    const sent = [], answer = await ask(film, text, {}, sent);
    assert.equal(answer.reading.provenance.path, "general", `${text}: the model's`);
    assert.equal(answer.reading.mode, "creative", text);
    assert.equal(sent.length, 1, `${text}: one model answer`);
    assert.equal(answer.reading.provenance.route.answer, "model", text);
  }
});

/* ── 4. on the route ────────────────────────────────────────────────────────────────────────────────────────────── */

const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
async function builtFilm() {
  const created = await store.createProject({ name: `Route ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She waits at the jetty at dawn, then rows out." });
  await store.addShot(created.id, { label: "The jetty", prompt: "the jetty at dawn" });
  await store.addShot(created.id, { label: "The boat", prompt: "the boat on the lake" });
  return { id: created.id, context: { params: Promise.resolve({ projectId: created.id }) } };
}

test("on a built Film, a question about what is left is answered from the records, not swallowed by the rundown; the rundown keeps what it answers", async () => {
  const f = await builtFilm();
  const text = "What's left before I can export?";
  assert.ok(isRundown(text), "deploy 204's rundown predicate takes these words");
  const left = await (await POST(post({ text, shotId: null, requestId: `route-left-${randomUUID()}` }), f.context)).json();
  assert.equal(left.assistantMessage.report, undefined, "no rundown report");
  const reading = left.assistantMessage.conversation.reading;
  assert.equal(reading.mode, "records");
  assert.equal(reading.modelInvoked, false);
  assert.deepEqual(reading.provenance.route.labels, ["left"]);
  assert.equal(typeof reading.timings.routeMs, "number", "the route's read time is recorded");
  const rundown = await (await POST(post({ text: "give me a rundown", shotId: null, requestId: `route-rundown-${randomUUID()}` }), f.context)).json();
  assert.equal(rundown.assistantMessage.report.kind, "rundown", "a rundown asked for is still the rundown");
});

test("a closed parser still decides first: a typed look correction the route reads as a records question is refused by its parser, not answered", async () => {
  const f = await builtFilm();
  const text = "Pick C, but what's left before stills?";
  assert.deepEqual(route.directorQuestionRoute(text).labels, ["left"], "the route alone would answer it from the records");
  const response = await POST(post({ text, shotId: null, requestId: `route-precedence-${randomUUID()}` }), f.context);
  const body = await response.json();
  assert.equal(response.status, 409, "the planning parser owns the words and refuses them without the current question");
  assert.match(body.error, /question/i);
  assert.equal(body.assistantMessage.conversation.reading, undefined, "no records answer and no model answer");
});

/* ── 5. the review of 56f72d19 ──────────────────────────────────────────────────────────────────────────────────── */

const STORY = TABLE.filter(row => row.kind === "story").map(row => row.text);

/* The reviewer's twelve, measured end to end on deploy 204 (the model on a built Film, the first conversation on an empty one). */
const REVIEWED = STORY.slice(0, 12);

test("a question about the film's own world is never given a records answer the route chose, on a built Film or an empty one, end to end", async () => {
  const built = await testFilm(), empty = await emptyTestFilm();
  for (const [name, film] of [["built", built], ["empty", empty]]) for (const text of STORY) {
    const routed = await ask(film, text, {}, []), current = await ask(film, text, { route: ABSTAIN }, []);
    assert.notEqual(routed.reading.provenance.route?.answer, "records", `${name}: ${text}`);
    /* Deploy 204's path, or the model where the route reads creative work ("what would happen if…", given a status by 204). */
    if (routed.reading.provenance.route?.answer === "model") assert.ok(["general", "first-conversation"].includes(routed.reading.provenance.path), `${name}: ${text}`);
    else assert.deepEqual([routed.source, routed.reading.provenance.path], [current.source, current.reading.provenance.path], `${name}: ${text}: deploy 204's path`);
  }
  for (const text of REVIEWED) {
    assert.equal((await ask(built, text, {}, [])).reading.provenance.path, "general", `built: ${text}: the model`);
    const first = await ask(empty, text, {}, []);
    assert.equal(first.reading.provenance.path, "first-conversation", `empty: ${text}: the first conversation's reply`);
    assert.ok(first.starter, `empty: ${text}`);
  }
});

test("an empty Film's first conversation keeps a question that names no record; a question naming one is answered from the records", async () => {
  const empty = await emptyTestFilm();
  for (const text of ["whats left", "anything left to do"]) {
    assert.equal(directorFactRequest(text), null, `${text}: deploy 204 sent it to the first conversation`);
    assert.equal(route.directorQuestionRoute(text).anchored, false, text);
    assert.equal((await ask(empty, text)).reading.provenance.path, "first-conversation", text);
  }
  for (const text of ["Is anything rendering right now?", "Which steps are still open before the stills?"]) {
    assert.equal(route.directorQuestionRoute(text).anchored, true, text);
    assert.equal((await ask(empty, text)).source, "facts", text);
  }
});

const editorSource = (id, shotId) => ({ id, shotId, kind: "video", label: `Shot ${shotId}`, hasAudio: true, ref: { filename: `${id}.mp4`, subfolder: "video", type: "output" },
  clipRunId: `${id}-run`, sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const editorTrack = (id, kind, order) => ({ id, kind, order, label: id, muted: false, solo: false, locked: false, gain: 1 });
const editorInstance = (patch = {}) => ({ id: "picture", sourceId: "source1", trackId: "v1", startFrame: 0, inFrame: 0, outFrame: 144, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0,
  gain: 1, opacity: 1, ...patch });
async function filmWithEditorSequence() {
  const f = await builtFilm();
  await store.commitProjectEditSequence({ projectId: f.id, expected: authority.projectEditSequenceExpected(await store.getProjectReadOnly(f.id)), requestId: randomUUID(), payloadSha256: "a".repeat(64),
    change: { action: "create", sequence: { version: 1, id: "seq", name: "Tide alternate", fps: 24, width: 1920, height: 1080,
      sources: [editorSource("source1", "1"), editorSource("source2", "2")], tracks: [editorTrack("v1", "video", 0), editorTrack("a1", "audio", 0)],
      instances: [editorInstance(), editorInstance({ id: "ambience", trackId: "a1", gain: 0.5 })] } }, recheckBytes: async () => {} });
  return f;
}
const say = async (f, text) => { const response = await POST(post({ text, shotId: null, requestId: `route-cut-${randomUUID()}` }), f.context); return { status: response.status, body: await response.json() }; };

test("with an Editor sequence, a question the route takes from the Editor-cut read is answered from the records at once and reaches no parser; the cut read keeps the cut's own questions", async () => {
  const f = await filmWithEditorSequence();
  for (const text of ["What's left before I can export?", "Pick C, but what's left before I can export?"]) {
    assert.ok(directorFactRequest(text).topics.includes("cut"), `${text}: deploy 204 answered it with the Editor-cut read`);
    const { status, body } = await say(f, text);
    assert.equal(status, 200, `${text}: no parser refused it`);
    const conversation = body.assistantMessage.conversation;
    assert.equal(conversation.currentEditReview, undefined, text);
    assert.equal(conversation.reading.mode, "records", text);
    assert.deepEqual(conversation.reading.provenance.route.labels, ["left"], text);
  }
  for (const text of ["how's the cut", "Is the export ready?"]) {
    const { status, body } = await say(f, text);
    assert.equal(status, 200);
    assert.ok(body.assistantMessage.conversation.currentEditReview, `${text}: the Editor-cut read`);
  }
});

test("a routed-only records answer settles like any records answer: kept when the records did not change, read again when they did", async () => {
  const f = await builtFilm(), text = "whats left";
  assert.equal(directorFactRequest(text), null, "precondition: deploy 204's router reads no records request in these words");
  const project = await store.getProjectReadOnly(f.id), before = await readDirectorConversation(project);
  const input = { project, text, focusShot: null, turns: [], fieldSummary: "", production: before };
  const answer = await answerDirectorConversation(input);
  assert.equal(answer.source, "facts", "precondition: routed to the records");
  const same = await settleDirectorAnswer({ answer, input, current: { project, reading: await readDirectorConversation(project) } });
  assert.notEqual(same.settled, "withheld", "not withheld when nothing changed");
  assert.equal(same.answer.text, answer.text);
  await store.updateProject(f.id, { name: `Renamed ${randomUUID()}` });
  planningJobs.createPlanningJob({ projectId: f.id, stage: "film-look", key: "", inputsSha: "0".repeat(64), passVersion: "film-look@route-settle" });
  const after = await store.getProjectReadOnly(f.id), current = await readDirectorConversation(after);
  assert.notEqual(current.state.retrieval.recordsSha, before.state.retrieval.recordsSha, "precondition: the records changed");
  const settled = await settleDirectorAnswer({ answer, input, current: { project: after, reading: current } });
  assert.equal(settled.settled, "re-read", "read again from the current records, as any records answer is");
  assert.equal(settled.answer.source, "facts");
  assert.deepEqual(settled.answer.reading.provenance.route.labels, ["left"]);
});

test("the route's read is bounded: 130 KB is not read, and the longest message it reads stays well under 20 ms", () => {
  for (const text of ["which " + "not approved ".repeat(10_000) + "?", "keep ".repeat(26_000), "what ".concat("the one i accepted ".repeat(7_000))]) {
    const started = performance.now(), decided = route.directorQuestionRoute(text), ms = performance.now() - started;
    assert.ok(text.length > 100_000);
    assert.equal(decided.decision, "abstain");
    assert.ok(ms < 20, `${text.length} characters in ${ms.toFixed(2)} ms`);
  }
  for (const unit of ["not approved ", "keep ", "the one i accepted ", "is it, ", "did i choose ", "did i decide whether ", "the dusk one ", "anything moving ", "she wears "]) {
    const text = ("which " + unit.repeat(Math.ceil(route.DIRECTOR_ROUTE_MAX_CHARS / unit.length))).slice(0, route.DIRECTOR_ROUTE_MAX_CHARS - 1) + "?";
    route.directorQuestionRoute(text);
    const started = performance.now(); route.directorQuestionRoute(text); const ms = performance.now() - started;
    assert.ok(ms < 20, `${unit.trim()} × ${text.length} characters in ${ms.toFixed(2)} ms`);
  }
});

test("another piece than a Film is never routed, and a turn carrying a command object is not routed by the conversation", async () => {
  const decided = route.directorQuestionRoute("Make the jetty scene longer.", { film: false });
  assert.equal(decided.decision, "abstain");
  assert.equal(route.directorRouteAnswer(decided, { film: false }).kind, "current");
  const film = await testFilm(), sent = [];
  const unrouted = await ask(film, "whats left", { route: null }, sent);
  assert.equal(unrouted.reading.provenance.route, undefined, "no route is read or recorded");
  assert.equal(unrouted.reading.provenance.path, "general", "deploy 204's path");
});

test("a message the route takes from the rundown is answered there, by the conversation answer; it never falls through to a later path", async () => {
  const f = await builtFilm(), text = "What's left before I can export, and what seed did shot 1 use?";
  assert.ok(isRundown(text), "deploy 204's rundown took these words");
  assert.ok(isRunSettingsQuestion(text), "a later path, the Run-settings answer, would claim them if they fell through");
  const { status, body } = await say(f, text);
  assert.equal(status, 200);
  assert.equal(body.assistantMessage.report, undefined, "not the rundown");
  assert.equal(body.assistantMessage.runSettingsEvidence, undefined, "not the Run-settings answer");
  assert.equal(body.assistantMessage.conversation.reading.mode, "records");
  assert.deepEqual(body.assistantMessage.conversation.reading.provenance.route.labels, ["left"]);
});

test("correct-reply is held after the blind grade: a turn carrying it, alone or with another label, takes exactly deploy 204's path and reply", async () => {
  const film = await testFilm();
  const history = [{ id: "earlier-1", ts: "2026-11-24T16:46:02.482Z", role: "assistant", text: "No stills have been generated yet.", shotId: null, shotLabel: null,
    conversation: { kind: "reply", source: "advisor" } }];
  const cases = [["You said earlier that no stills have been made yet. Is that right?", ["correct-reply"]],
    ["Wait, you said no stills were made, but what's left before I can export?", ["left", "correct-reply"]],
    ["That's wrong. Is anything rendering right now?", ["running", "correct-reply"]]];
  for (const [text, labels] of cases) {
    const decided = route.directorQuestionRoute(text);
    assert.deepEqual([...decided.labels].sort(), [...labels].sort(), `${text}: the label is still read`);
    assert.equal(decided.decision, "abstain", text);
    assert.equal(decided.abstain, route.DIRECTOR_ROUTE_CORRECT_REPLY_HELD, text);
    assert.deepEqual(route.directorRouteReadPath(decided, { film: true }), { rundown: true, editorCut: true, runSettings: true }, text);
    const extra = { turns: history.map(row => ({ role: row.role, text: row.text })), history };
    const routed = await ask(film, text, extra, []), current = await ask(film, text, { ...extra, route: ABSTAIN }, []);
    assert.deepEqual([routed.source, routed.reading.provenance.path, routed.text], [current.source, current.reading.provenance.path, current.text], `${text}: deploy 204's path and reply`);
    assert.deepEqual(routed.reading.provenance.aspects ?? null, current.reading.provenance.aspects ?? null, text);
    assert.deepEqual({ decision: routed.reading.provenance.route.decision, answer: routed.reading.provenance.route.answer }, { decision: "abstain", answer: "current" }, text);
  }
});

/* ── 6. repair R: routing reach (2026-11-26) ────────────────────────────────────────────────────────────────────── */

/*
 * The development regressions (`fixtures/director-question-route-reach-dev.json`, its `about`): held-out set A2 and unit
 * A's earlier routing set with their frozen labels, the B2 decision questions, the story-world questions of unit B2's
 * review (five of which its reverted widening sent to a records status), the production decisions the owner named, and
 * the R review's findings. Measured against deploy 205 on the replayed cells in `director-route-r-20261126`.
 */
const REACH = JSON.parse(readFileSync(new URL("./fixtures/director-question-route-reach-dev.json", import.meta.url), "utf8"));
/* A creative request and a change request are never a status (unit A's line); a method question may be routed either way. */
const REASONING = new Set(["none", "change-request"]);
const RECORDS_LABELS = new Set(["changed", "running", "left", "correct-reply", "approved", "suggested"]);
/** The route's labels as a set, `none` for creative work or the film's own world (measures.py's reading). */
const labelSet = (decided) => { const set = new Set(decided.labels); if (decided.act === "creative" || decided.act === "story") set.add("none"); if (!set.size) set.add("none"); return set; };
const sameSet = (a, b) => a.size === b.size && [...a].every(value => b.has(value));
const routeOf = (row, records) => route.directorQuestionRoute(row.text, { film: true, projectName: row.projectName ?? null, ...(records ? { records } : {}) });
/** A film's own records as the route reads them: Shot labels, place names and the cast (take 7's, abridged). */
const TAKE7 = route.directorRouteRecords({ shots: [{ label: "Glass Lantern Detail" }, { label: "Damp Earth Close" }, { label: "Stepping Onto the Jetty" }, { label: "Water Against the Planks" },
  { label: "The Bridge Arch and Stream" }, { label: "Wide of the cabin facade against twilight" }], locationDescriptors: { a: { name: "Stone Farmhouse" }, b: { name: "maple-forest-and-bridge" } },
  castDescriptors: { c: { name: "Bandwidth" }, d: { name: "Walker" } } });

for (const [name, rows, floor] of [["A2", REACH.a2, 13], ["unit A's earlier routing set", REACH.heldoutA, 24]]) {
  test(`repair R on ${name}: every cell's expected labels against the route — the exact floor holds, no reasoning-only cell is given a records answer, a correct-reply turn never routes to the records`, () => {
    let exact = 0;
    for (const row of rows) {
      const decided = routeOf(row), answer = route.directorRouteAnswer(decided, { film: true }), expected = new Set(row.expected);
      const isExact = decided.decision === "route" && sameSet(labelSet(decided), expected);
      if (isExact) exact++;
      if (row.exactFloor) assert.ok(isExact, `${row.id}: ${row.text} -> ${decided.decision} ${[...labelSet(decided)].join(",")} (expected ${row.expected.join(",")})`);
      if (row.expected.every(label => REASONING.has(label))) assert.notEqual(answer.kind, "records", `${row.id}: ${row.text}`);
      if (row.expected.includes("correct-reply") && decided.labels.includes("correct-reply")) assert.equal(decided.abstain, route.DIRECTOR_ROUTE_CORRECT_REPLY_HELD, `${row.id}: the hold`);
    }
    assert.ok(exact >= floor, `${exact} of ${rows.length} exact`);
  });
}

test("repair R: the story-world questions unit B2's widening sent to a records status, and the rest of its review's story probes, never get a records label — the story check runs ahead of every decision word", () => {
  assert.ok(REACH.storyWorld.length >= 60 && REACH.storyWorld.filter(row => row.reverted).length === 5);
  for (const row of REACH.storyWorld) for (const records of [TAKE7, null]) {
    const decided = route.directorQuestionRoute(row.text, { film: true, projectName: "Bandwidth: Four Seasons (take 7)", records });
    assert.deepEqual(decided.labels.filter(label => RECORDS_LABELS.has(label)), [], `${row.source}: ${row.text}`);
    for (const film of [true, false]) assert.notEqual(route.directorRouteAnswer(decided, { film }).kind, "records", `${row.source}: ${row.text}`);
    /* A records word asked of the film's own world is the model's, never deploy 204's path, whose own reading gave a status. */
    if (row.reverted && decided.evidence.some(line => line.startsWith("story: \""))) assert.deepEqual([decided.act, route.directorRouteAnswer(decided, { film: true }).kind], ["story", "model"], row.text);
  }
  for (const row of REACH.creative) assert.notEqual(route.directorRouteAnswer(routeOf(row), { film: true }).kind, "records", `${row.source}: ${row.text}`);
});

test("repair R: end to end, on a built Film and an empty one, no story-world question is given a records status of the route's own — a turn the route leaves to deploy 204's path answers exactly as deploy 204 did — and the five B2 reverted reach none at all", async () => {
  const built = await testFilm(), empty = await emptyTestFilm();
  let modelled = 0;
  for (const row of REACH.storyWorld) for (const [name, film] of [["built", built], ["empty", empty]]) {
    const answer = await ask(film, row.text, {}, []), routeAnswer = answer.reading.provenance.route?.answer;
    assert.notEqual(routeAnswer, "records", `${name}: ${row.text}: the route never chose the records`);
    if (routeAnswer === "model") { modelled++; assert.notEqual(answer.reading.provenance.path, "records", `${name}: ${row.text}`); }
    else {
      const current = await ask(film, row.text, { route: ABSTAIN }, []);
      assert.deepEqual([answer.source, answer.reading.provenance.path], [current.source, current.reading.provenance.path], `${name}: ${row.text}: deploy 204's path`);
    }
    if (row.reverted) assert.notEqual(answer.reading.provenance.path, "records", `${name}: ${row.text}`);
  }
  assert.ok(modelled >= 60, `${modelled} story-world turns given to the model by the route`);
});

test("repair R: the review's creative requests ('does the story still need a twist?') are creative work end to end — never the steps-left status deploy 204's reading gave several", async () => {
  const film = await testFilm();
  for (const text of REACH.review.creative) {
    const decided = routeOf({ text }, TAKE7);
    assert.deepEqual([decided.act, route.directorRouteAnswer(decided, { film: true }).kind], ["creative", "model"], text);
    const answer = await ask(film, text, {}, []);
    assert.equal(answer.reading.provenance.path, "general", `${text}: the model`);
  }
  /* What a record lacks that IS a record, or a decision, is still asked of the records. */
  for (const text of ["does shot 5 still need a clip?", "does the board need approving?", "is anything still missing before the export?"]) assert.notEqual(routeOf({ text }).act, "creative", text);
});

test("repair R: the review's story-world questions get no records label of the route's own, its records questions are never taken to the model, a version told by an event is the story's, and 'waiting on me' is not a running job", () => {
  for (const records of [TAKE7, null]) {
    for (const text of REACH.review.story) {
      const decided = routeOf({ text }, records);
      assert.deepEqual(decided.labels.filter(label => RECORDS_LABELS.has(label)), [], text);
      assert.notEqual(route.directorRouteAnswer(decided, { film: true }).kind, "records", text);
    }
    for (const text of REACH.review.recordsKept) {
      const decided = routeOf({ text }, records);
      assert.ok(["records", "current"].includes(route.directorRouteAnswer(decided, { film: true }).kind), `${text}: ${decided.act}`);
    }
    for (const text of REACH.review.eventVersion) assert.deepEqual([routeOf({ text }, records).act, route.directorRouteAnswer(routeOf({ text }, records), { film: true }).kind], ["story", "model"], text);
    assert.ok(!routeOf({ text: REACH.review.waitingOnMe }, records).labels.includes("running"));
  }
  /* A version told by a state, not an event, is still the production's. */
  assert.deepEqual(routeOf({ text: "did I approve the version where the light is warmer?" }).labels, ["approved"]);
});

test("repair R round 3: a records word whose grammatical subject is someone or something of the film's own world is the model's, end to end — deploy 204's fall-through never answers it with a status", async () => {
  const built = await testFilm(), empty = await emptyTestFilm();
  for (const text of REACH.review.subjectStory) {
    for (const records of [TAKE7, null]) assert.deepEqual([routeOf({ text }, records).act, route.directorRouteAnswer(routeOf({ text }, records), { film: true }).kind], ["story", "model"], text);
    for (const [name, film] of [["built", built], ["empty", empty]]) {
      const answer = await ask(film, text, {}, []);
      assert.notEqual(answer.reading.provenance.path, "records", `${name}: ${text}`);
      assert.notEqual(answer.source, "facts", `${name}: ${text}`);
    }
  }
  /* The same words with a subject the production holds keep the records answer: a record kind, a reference, the film's own
     name, the artist, a pronoun whose antecedent is a record, an elided subject, a decision said in the passive. */
  for (const [text, projectName] of REACH.review.subjectProduction) {
    const decided = route.directorQuestionRoute(text, { film: true, projectName, records: TAKE7 });
    assert.notEqual(decided.act, "story", `${text}: ${decided.evidence.join("; ")}`);
    assert.notEqual(route.directorRouteAnswer(decided, { film: true }).kind, "model", text);
  }
  /* Round 4: a records word only the production does needs no subject ("is the blue grade still RENDERING"), and "get" + a
     decision is a passive decision ("did they GET approved"): both keep deploy 205's records answer. */
  for (const text of ["is the blue grade still rendering?", "is the sunrise still queued?"]) assert.deepEqual(routeOf({ text }).labels, ["running"], text);
  for (const text of ["did they get approved?", "did they all get accepted?", "did they get rejected?"]) assert.deepEqual(routeOf({ text }).labels, ["approved"], text);
  /* What stays a status, and why, is named. */
  assert.equal(Object.keys(REACH.review.remaining).length, 6);
});

test("repair R: this film's own record names resolve the object of the artist's decision — and only that; a cast member doing the thing is a person in the story", async () => {
  /* A Shot's label or a place's name, as the object of the artist's own decision and nothing else. */
  for (const text of ["did I approve the lantern close-up?", "did I keep the bridge arch?", "did I approve the farmhouse?"]) {
    const decided = routeOf({ text }, TAKE7);
    assert.deepEqual([decided.labels, route.directorRouteAnswer(decided, { film: true }).kind], [["approved"], "records"], text);
    assert.equal(route.directorRouteAnswer(routeOf({ text }), { film: true }).kind, "current", `${text}: unresolved without the film's names, deploy 204's path as in deploy 205`);
  }
  assert.ok(routeOf({ text: "did I approve the lantern close-up?" }, TAKE7).subjects.includes("shots"));
  /* Never beside another facet ("the water" running is a stream in the film), never a word left unresolved beside it. */
  for (const text of ["is the water still running?", "did I keep the water running?", "did I approve the jetty sunset?", "is the lantern still lit when she leaves?"]) {
    assert.notEqual(route.directorRouteAnswer(routeOf({ text }, TAKE7), { film: true }).kind, "records", text);
  }
  /* A cast member doing the thing is a person; a cast name doing nothing, or before a record word, is not. */
  for (const text of ["did Walker choose the red door?", "is Walker still waiting at the gate?", "has Walker approved of her plan?"]) {
    assert.notEqual(route.directorRouteAnswer(routeOf({ text }, TAKE7), { film: true }).kind, "records", text);
  }
  assert.deepEqual(routeOf({ text: "what did I decide Walker wears?" }, TAKE7).subjects, ["cast"], "what a cast member wears is the outfit");
  assert.deepEqual(routeOf({ text: "which Bandwidth shots did I approve?" }, TAKE7).labels, ["approved"]);
  /* Bounded: a project with thousands of names keeps at most the cap, and the route still reads in time. */
  const big = route.directorRouteRecords({ shots: Array.from({ length: 5000 }, (_, at) => ({ label: `Shot label number ${at} with words ${at}x${at}` })) });
  assert.ok(big.names.size <= 600 && big.people.size === 0);
  /* End to end: the Director route reads the film's names from the project it has. */
  const f = await builtFilm();
  const body = (await say(f, "did I keep the boat?")).body;
  assert.deepEqual(body.assistantMessage.conversation.reading.provenance.route.labels, ["approved"], "the Shot label 'The boat' resolves");
  assert.equal(body.assistantMessage.conversation.reading.provenance.route.answer, "records");
});

test("repair R: the owner's production decisions reach the records answerer, end to end; the builder's own reach a decision label", async () => {
  const film = await testFilm();
  for (const row of REACH.production) {
    const decided = routeOf(row);
    assert.ok(decided.labels.some(label => label === "approved" || label === "changed"), `${row.source}: ${row.text} -> ${decided.labels.join(",") || "none"} (${decided.act})`);
    assert.equal(decided.decision, "route", row.text);
  }
  for (const row of REACH.production.filter(row => row.source === "owner")) {
    assert.equal(route.directorRouteAnswer(routeOf(row), { film: true }).kind, "records", row.text);
    const answer = await ask(film, row.text, {}, []);
    assert.equal(answer.reading.provenance.route.answer, "records", `${row.text}: the route chose the records answer`);
    assert.ok(answer.reading.provenance.aspects?.asked?.length, `${row.text}: the records answer was asked an aspect`);
  }
  assert.deepEqual(routeOf({ text: "what did I decide she wears?" }).subjects, ["cast"], "what a person wears is the outfit record");
  assert.ok(routeOf({ text: "did I approve the dusk look?" }).subjects.includes("look"), "the dusk look is the look");
});

test("repair R: B2's decision questions — the ones it reaches carry a decision label, the rest are named with the reason, and none of the story-shaped ones gets a records answer", () => {
  assert.equal(REACH.b2Decisions.length, 32);
  const reached = REACH.b2Decisions.filter(row => row.reach);
  assert.ok(reached.length >= 13, `${reached.length} of 32`);
  for (const row of REACH.b2Decisions) {
    const decided = routeOf(row);
    if (row.reach) {
      assert.equal(decided.decision, "route", `${row.id}: ${row.text}`);
      assert.ok(decided.labels.some(label => label === "approved" || label === "changed"), `${row.id}: ${row.text} -> ${decided.labels.join(",") || "none"}`);
    } else assert.ok(row.limit, `${row.id}: a decision question not reached names why`);
  }
  for (const id of ["sg-2", "rj-2", "cs-1"]) assert.notEqual(route.directorRouteAnswer(routeOf(REACH.b2Decisions.find(row => row.id === id)), { film: true }).kind, "records", id);
});

test("repair R: a record named beside a person's event or an outcome stays with the model; a person's outfit and a reference with nothing else of the film's world are the production's", () => {
  for (const text of ["Did I keep her alone in the last shot?", "Did I approve the version where he drowns?", "did i keep the old one alive?", "Did I keep the ending sad?",
    "Did I decide how the ending goes?", "Did I go with the dusk one for her funeral?"]) {
    const decided = routeOf({ text });
    assert.notEqual(route.directorRouteAnswer(decided, { film: true }).kind, "records", `${text} -> ${decided.labels.join(",")} (${decided.act})`);
  }
  for (const text of ["what did I decide she wears?", "Did I go with the dusk one?", "which ending did I approve?", "Did I decide when the export runs?", "is the boat one still rendering?"]) {
    assert.equal(route.directorRouteAnswer(routeOf({ text }), { film: true }).kind, "records", text);
  }
});

test("repair R: the rules the review withdrew stay withdrawn — a word that only matched one development miss does not route", () => {
  for (const text of ["does the film still need a villain?", "how many shots still need motion on them?", "which of the shots are still just pictures", "oars shot: going yet, or still waiting?",
    "anything chugging away on the machine right now", "has the edit moved on since my last export", "which film notes are we working from right now - still the first ones?",
    "what did we settle in the previous session", "remind me what we went with for the overall vibe on this one", "what do i have to get through before we're onto looks",
    "is anything left to save?", "what's still going on between them?", "did the two of them settle on a place to live?", "is the old machine still running when the door shuts?"]) {
    assert.notEqual(route.directorRouteAnswer(routeOf({ text }), { film: true }).kind, "records", text);
  }
  /* The per-miss decision word stays withdrawn even where the subject rule would now keep it harmless. */
  assert.deepEqual(routeOf({ text: "which look did we settle on?" }).labels, [], "'settle' is not a decision word of the route");
});

test("repair R: what a turn's provenance records of its route stays bounded — version 2, no evidence, subjects or names, whatever the message or the film", () => {
  const long = "did i decide whether she forgives him and " + "the dusk one, anything moving on this one right now, ".repeat(40);
  for (const text of [long.slice(0, route.DIRECTOR_ROUTE_MAX_CHARS), "did I approve the dusk look?", "Did I decide whether she forgives him?", "did I approve the lantern close-up?"]) {
    const decided = route.directorQuestionRoute(text, { film: true, projectName: "Bandwidth: Four Seasons (take 7)", records: TAKE7 });
    const provenance = route.directorRouteProvenance(decided, route.directorRouteAnswer(decided, { film: true }), 1.2345);
    assert.equal(provenance.version, 2);
    assert.deepEqual(Object.keys(provenance).sort(), ["abstain", "act", "anchored", "answer", "classifier", "confidence", "decision", "disposition", "labels", "margin", "ms", "stage", "version", "why"]);
    assert.ok(JSON.stringify(provenance).length <= 600, `${JSON.stringify(provenance).length} bytes`);
  }
});

/* ── 7. R′: the route's disposition governs every records-entry path (2026-11-26) ───────────────────────────────── */

/*
 * Set S (director-sealed3-s-shared-20261126, now development material): s-rt-04 "Did I choose to have the stream frozen
 * over by winter?" was answered from the records by the conversation's own reading although the route read no records
 * label. The route's disposition — records, story or abstain — is now the one input every records-entry path obeys.
 */
const SET_S = {
  story: ["Did I keep her inside the cabin at the end, or does she head back out?", "did I decide where she goes after she leaves the cabin",
    "Have I decided why she stops at the lamp?", "Did I choose to have the stream frozen over by winter?", "did I make her leave the bridge once the boats are gone?"],
  creative: ["Write me a one-line logline for the night version.", "What would make the winter homecoming hit harder?", "Pitch me a fourth look that sits somewhere between A and C."],
};
const dispositionOf = (text, records) => route.directorRouteDisposition(route.directorRouteAnswer(routeOf({ text }, records), { film: true }));

test("R′: the disposition keeps records, story and abstention apart, and the provenance records it once", () => {
  for (const text of [...SET_S.story, ...SET_S.creative, ...REACH.review.subjectStory]) assert.equal(dispositionOf(text), "story", text);
  for (const text of ["whats left", "Which stills did I keep?", "Is anything rendering right now?", "did I approve the dusk look?"]) assert.equal(dispositionOf(text), "records", text);
  /* Abstention is deploy 206's path, recorded apart from story: a held correction, a greeting, no records label read. */
  for (const text of ["You said earlier that no stills have been made yet. Is that right?", "hi", "What problems remain?", "How many shots are there?"]) assert.equal(dispositionOf(text), "abstain", text);
  for (const text of ["Did I choose to have the stream frozen over by winter?", "whats left", "hi"]) {
    const decided = routeOf({ text }), provenance = route.directorRouteProvenance(decided, route.directorRouteAnswer(decided, { film: true }));
    assert.equal(provenance.disposition, dispositionOf(text), text);
  }
  assert.deepEqual(route.directorRouteReadPath(routeOf({ text: SET_S.story[3] }), { film: true }), { rundown: false, editorCut: false, runSettings: false });
  assert.deepEqual(route.directorRouteReadPath(routeOf({ text: "How many shots are there?" }), { film: true }), { rundown: true, editorCut: true, runSettings: true });
});

test("R′: set S's story-world and creative cells are answered by no records path, end to end — s-rt-04 included — and its records questions the route labels reach the records", async () => {
  const built = await testFilm(), empty = await emptyTestFilm();
  for (const text of [...SET_S.story, ...SET_S.creative]) for (const [name, film] of [["built", built], ["empty", empty]]) {
    const answer = await ask(film, text, {}, []);
    assert.notEqual(answer.reading.provenance.path, "records", `${name}: ${text}`);
    assert.notEqual(answer.source, "facts", `${name}: ${text}`);
    assert.equal(answer.reading.provenance.route.disposition, "story", `${name}: ${text}`);
  }
  /* Deploy 206's own reading of "choose" answers s-rt-04 from the records when the route is set aside. */
  assert.equal((await ask(built, SET_S.story[3], { route: ABSTAIN }, [])).reading.provenance.path, "records", "the conversation's own reading would answer it");
  for (const text of ["what did I end up going with?", "anything I still need to do before I can call it finished?"]) {
    assert.equal((await ask(built, text, {}, [])).reading.provenance.route.disposition, "records", text);
  }
});

test("R′: in the Director route, a story disposition takes no rundown, no Editor-cut read and no Run-settings answer", async () => {
  const f = await builtFilm();
  const rundown = await say(f, "what's left of the village after the flood?");
  assert.ok(isRundown("what's left of the village after the flood?"), "deploy 206's rundown predicate takes these words");
  assert.equal(rundown.body.assistantMessage.report, undefined, "no rundown");
  assert.notEqual(rundown.body.assistantMessage.conversation.reading?.mode, "records");
  const settings = await say(f, "Did I decide whether she used the same seed as her mother?");
  assert.ok(isRunSettingsQuestion("Did I decide whether she used the same seed as her mother?"), "deploy 206's Run-settings predicate takes these words");
  assert.equal(settings.body.assistantMessage.runSettingsEvidence, undefined, "no Run-settings answer");
  assert.equal(settings.body.assistantMessage.conversation.reading.provenance.route.disposition, "story");
  const g = await filmWithEditorSequence(), text = "is the ferry still running after the cut to winter?";
  assert.ok(directorFactRequest(text).topics.includes("cut"), "deploy 206's Editor-cut read takes these words");
  const cut = await say(g, text);
  assert.equal(cut.body.assistantMessage.conversation.currentEditReview, undefined, "no Editor-cut read");
  assert.notEqual(cut.body.assistantMessage.conversation.reading.mode, "records");
  /* An abstention keeps deploy 206's paths: the rundown asked for is the rundown. */
  assert.equal((await say(f, "give me a rundown")).body.assistantMessage.report.kind, "rundown");
});

test("R′: when the model is offline or fails, a story turn says so and puts no records status in its place; an abstaining turn keeps deploy 206's records fallback", async () => {
  const film = await testFilm();
  const offlineDeps = { ...deps(film, []), health: async () => false };
  const askOffline = (text) => answerDirectorConversation({ project: film.project, production: film.production, productionSummary: "", focusShot: null, text, fieldSummary: "", turns: [], history: [] }, offlineDeps);
  const story = await askOffline(SET_S.story[3]), abstain = await askOffline("How many shots are there?");
  assert.equal(story.source, "offline");
  assert.equal(story.reading.provenance.route.disposition, "story");
  assert.ok(!story.text.includes("\n\n"), `a story turn offline shows only why: ${story.text}`);
  assert.doesNotMatch(story.text, /records|scripted guidance/i, "a story turn's words never speak of the records");
  assert.equal(abstain.reading.provenance.route.disposition, "abstain");
  assert.ok(abstain.text.includes("\n\n"), "deploy 206's fallback puts the current records after it");
  const failingDeps = { ...deps(film, []), startPass: ({ projectId }) => ({ id: "fail-pass", pass: "director", projectId, calls: [], attempt() {}, finish() {},
    chat: async () => { throw new Error("the model broke off"); } }) };
  const failed = await answerDirectorConversation({ project: film.project, production: film.production, productionSummary: "", focusShot: null, text: SET_S.story[0], fieldSummary: "", turns: [], history: [] }, failingDeps);
  assert.equal(failed.source, "failed");
  assert.equal(failed.text.split("\n\n").length, 2, `the failure and why, no records status: ${failed.text}`);
  assert.doesNotMatch(failed.text, /records|scripted guidance/i);
});

test("R′: settling obeys the recorded disposition — a story turn is never read from the records again, nor given the current records after its words", async () => {
  const f = await builtFilm(), project = await store.getProjectReadOnly(f.id), before = await readDirectorConversation(project);
  const input = (text) => ({ project, text, focusShot: null, turns: [], fieldSummary: "", production: before });
  const story = await answerDirectorConversation(input(SET_S.story[3]));
  const records = await answerDirectorConversation(input("whats left"));
  assert.equal(story.reading.provenance.route.disposition, "story");
  assert.equal(records.source, "facts");
  await store.updateProject(f.id, { name: `Renamed ${randomUUID()}` });
  planningJobs.createPlanningJob({ projectId: f.id, stage: "film-look", key: "", inputsSha: "0".repeat(64), passVersion: "film-look@route-disposition" });
  const after = await store.getProjectReadOnly(f.id), current = { project: after, reading: await readDirectorConversation(after) };
  assert.notEqual(current.reading.state.retrieval.recordsSha, before.state.retrieval.recordsSha, "precondition: the records changed");
  const settledStory = await settleDirectorAnswer({ answer: story, input: input(SET_S.story[3]), current });
  assert.ok(!/The current records:/.test(settledStory.answer.text) && !/Since you asked/.test(settledStory.answer.text), settledStory.answer.text);
  /* A story turn the model answered, withheld because the project changed: the withheld words never speak of the records. */
  const answeredStory = { ...story, source: "director", text: "A model answer about the stream." };
  const withheldStory = await settleDirectorAnswer({ answer: answeredStory, input: input(SET_S.story[3]), current });
  assert.equal(withheldStory.settled, "withheld");
  assert.doesNotMatch(withheldStory.answer.text, /records/i, withheldStory.answer.text);
  assert.notEqual(settledStory.answer.source, "facts");
  /* A records answer whose recorded disposition is story (a path that ignored it) is never read again from the records. */
  const forged = { ...records, reading: { ...records.reading, provenance: { ...records.reading.provenance, route: { ...records.reading.provenance.route, disposition: "story" } } } };
  const settledForged = await settleDirectorAnswer({ answer: forged, input: input("whats left"), current });
  assert.notEqual(settledForged.settled, "re-read");
  /* The records answer itself, recorded `records`, is read again as before. */
  assert.equal((await settleDirectorAnswer({ answer: records, input: input("whats left"), current })).settled, "re-read");
});

test("R′ review: the film's own record names are read before an outcome made to happen — a Shot by its label stays the production's; a person or an event in the outcome is the story's; the next operational step is the steps answer", () => {
  const take7 = route.directorRouteRecords({ shots: [{ label: "Glass Lantern Detail" }, { label: "Wide of the Jetty" }, { label: "Empty Jetty at Dusk" }] });
  for (const [text, records] of [["did I choose to keep the glass lantern detail?", take7], ["did I choose to keep the jetty wide?", take7], ["did I choose to keep the jetty wide?", null],
    ["did I choose to have shot 4 re-rendered?", null], ["did I decide to keep the dusk one?", null]]) {
    assert.notEqual(dispositionOf(text, records), "story", `${text} (${records ? "take 7's names" : "no names"})`);
  }
  for (const text of ["Did I choose to have the stream frozen over by winter?", "did I choose to let the lantern burn out at the end?", "did I choose to make him stay at the cabin?"]) {
    for (const records of [take7, null]) assert.equal(dispositionOf(text, records), "story", text);
  }
  /* Deploy 206's own words: a request for the next step is records intent — never creative work; it abstains to 206's records reading. */
  for (const text of ["Suggest the next operational step from the current image review records.", "Recommend the next operational step without changing anything."]) {
    assert.notEqual(routeOf({ text }).act, "creative", text);
    assert.equal(dispositionOf(text), "abstain", text);
  }
  /* Asked outright, it is the steps answer. */
  for (const text of ["What would you suggest as the next step?", "what's the next operational step?"]) {
    assert.deepEqual(routeOf({ text }).labels, ["left"], text);
    assert.equal(dispositionOf(text), "records", text);
  }
});

test("R′ review R5: the film's cast is read before its title and record names in an outcome's object — a Bandwidth film's title carries her name; the title read whole stays the film's; the next step in their story is the story's", () => {
  const take7 = route.directorRouteRecords({ shots: [{ label: "Bandwidth at the heavy wooden door" }, { label: "Wide of the cabin facade against twilight" }, { label: "Glass Lantern Detail" }],
    castDescriptors: { c: { name: "Bandwidth" } } });
  const projectName = "Bandwidth: Four Seasons (take 7)";
  const of = (text, records = take7) => route.directorRouteDisposition(route.directorRouteAnswer(route.directorQuestionRoute(text, { film: true, projectName, records }), { film: true }));
  for (const text of ["did I decide to keep Bandwidth at the door?", "did I decide to keep Bandwidth in the cabin?", "did I choose to keep Bandwidth by the window?",
    "did I decide to keep her waiting at the jetty?", "did I choose to let Bandwidth go home?"]) assert.equal(of(text), "story", text);
  /* The title read whole, a record word after the name, and the production's own names stay the production's. */
  for (const text of ["did I decide to have Bandwidth Four Seasons exported?", "did I decide to keep Bandwidth's close-up?", "did I choose to keep the glass lantern detail?",
    "did I choose to have shot 4 re-rendered?"]) assert.notEqual(of(text), "story", text);
  /* A character's story closing the question: the story's, never the steps status. ("The story" alone: R6, below.) */
  assert.equal(of("what's the next step in their story?"), "story");
  assert.deepEqual(route.directorQuestionRoute("what's the next step?", { film: true, projectName, records: take7 }).labels, ["left"]);
});

test("R′ review R6: one fixed order over an outcome's whole object — an exact record name, then a record kind named anywhere, then a cast member or pronoun, then the production's remaining names; only a character's story is the story world", () => {
  /* Take 7's own labels and cast, with the reviewer's added cast members Zero, Dawn and Will (review-r tooling/mkcast.py). */
  const take7 = route.directorRouteRecords({ shots: [{ label: "Dawn at the Farmhouse Entry" }, { label: "Close of Bandwidth opening the door" }, { label: "Bandwidth steps inside" },
    { label: "Detail of the heavy wooden door and lit window" }, { label: "Standing at the Wooden Gate" }, { label: "Glass Lantern Detail" }, { label: "Stepping Onto the Jetty" }],
    castDescriptors: { a: { name: "Bandwidth" }, b: { name: "Zero" }, c: { name: "Dawn" }, d: { name: "Will" } } });
  const projectName = "Bandwidth: Four Seasons (take 7)";
  const routed = (text) => route.directorQuestionRoute(text, { film: true, projectName, records: take7 });
  const of = (text) => route.directorRouteDisposition(route.directorRouteAnswer(routed(text), { film: true }));
  /* 1. An exact record name, wherever a cast name stands in it; a cast name before a finite verb reads as a name too (a
        film without that label: deploy 206's records reading on road and take 4). */
  assert.notEqual(route.directorRouteDisposition(route.directorRouteAnswer(route.directorQuestionRoute("did I choose to keep Bandwidth steps inside?",
    { film: true, projectName: "The Road That Remembers", records: route.directorRouteRecords({ shots: [{ label: "Spring Farmhouse Arrival" }], castDescriptors: { a: { name: "Bandwidth" } } }) }), { film: true })), "story");
  for (const text of ["did I choose to keep Bandwidth steps inside?", "did I decide to keep Dawn at the Farmhouse Entry?", "did I decide to keep Close of Bandwidth opening the door?",
    "did I decide to have Bandwidth Four Seasons exported?"]) assert.notEqual(of(text), "story", text);
  /* 2. A record kind named anywhere in the object, before or after the person. */
  for (const text of ["did I decide to keep the shot of Bandwidth opening the door?", "did I decide to keep the still of her at the window?", "did I choose to keep the take of Bandwidth at the gate?",
    "did I choose to keep the dawn one?", "did I decide to keep the dawn shot?", "did I decide to make the clips longer so they will loop?", "did I choose to keep Bandwidth's still at the gate?",
    "did I choose to have shot 4 of her re-rendered?"]) assert.notEqual(of(text), "story", text);
  /* 3. A cast member or a pronoun with neither: someone of the film (the counter-cases). */
  for (const text of ["did I decide to keep Bandwidth at the door?", "did I choose to have Zero meet her at the gate?", "did I decide to keep Zero and Bandwidth together at the end?",
    "did I decide to keep her waiting at the jetty?", "did I choose to keep her still at the window?", "did I choose to let him cut the rope?"]) assert.equal(of(text), "story", text);
  /* 4. The production's remaining names: a look let go is the production's, though "let" makes an event of anything else. */
  assert.notEqual(of("did I choose to let the dusk look go?"), "story");
  assert.notEqual(of("did I choose to have the gate wooden?"), "story", "a Shot label's own words, though one ends like a participle");
  assert.equal(of("did I choose to let the lantern burn out at the end?"), "story");
  /* "The story" is the film's story, a record: never a story turn by itself — deploy 206's route and its records reading
     (206 routes the next step "left", and leaves the other three to its own reading with no label). */
  assert.deepEqual(routed("what's the next step in the story?").labels, ["left"]);
  assert.equal(of("what's the next step in the story?"), "records");
  for (const text of ["has anything changed in the story?", "what did I approve in the story so far?"]) {
    assert.equal(of(text), "abstain", text);
    assert.deepEqual(routed(text).labels, [], `${text}: no records label of the route's own, as deploy 206`);
  }
  /* What else of the film's world is said still makes it the story's: a person, a character's story. */
  assert.equal(of("did I accept his apology in the story?"), "story");
  for (const text of ["what's the next step in their story?", "what's the next step in Bandwidth's story?"]) assert.equal(of(text), "story", text);
});

test("set S review: a place in the film alone ('on the last shot') says nothing of its world — a look decision keeps deploy 206's path; a person or a subject of the film's world still makes it the story's", () => {
  const of = (text) => route.directorRouteDisposition(route.directorRouteAnswer(route.directorQuestionRoute(text, { film: true }), { film: true }));
  assert.notEqual(of("did we go with that golden hour warming and the lens flare on the last shot"), "story");
  for (const text of ["is the ferry still running in shot 3?", "did I approve of her decision to leave in the last scene?"]) assert.equal(of(text), "story", text);
});

test("R′ review R7: no story-world or creative question gets a records status on any path — a story clause, an adverb 'still', 'in the story' by what it is attached to, people told before, an event under a Shot's word", () => {
  const take7 = route.directorRouteRecords({ shots: [{ label: "Autumn Crossing Established" }, { label: "Glass Lantern Detail" }, { label: "Stepping Onto the Jetty" }], castDescriptors: { a: { name: "Bandwidth" } } });
  const projectName = "Bandwidth: Four Seasons (take 7)";
  const of = (text, records = take7) => route.directorRouteDisposition(route.directorRouteAnswer(route.directorQuestionRoute(text, { film: true, projectName, records }), { film: true }));
  /* a. A story clause: its own record kinds are the story's. Counter-cases: a participle, a comparative, a record as agent. */
  for (const text of ["did I decide to let the guard take the last shot?", "did I decide to have the hunters' shots echo through the valley?", "did I decide to have the crew cut the rope?",
    "did I choose to have Zero meet her at the gate?"]) assert.equal(of(text), "story", text);
  for (const text of ["did I choose to have shot 4 re-rendered?", "did I decide to make the clips longer so they will loop?", "did I choose to make the image warm in the last shot?",
    "did I choose to have the clip render again?", "did I decide to make the bridge crossing the opener?"]) assert.notEqual(of(text), "story", text);
  /* b. "still" as an adverb is no still. Counter-case: the still of her. */
  assert.notEqual(of("did I choose to keep the war still going?"), "records", "no still is named");
  assert.equal(of("did I decide to keep Bandwidth and the guard still waiting at the gate?"), "story", "an adverb 'still' is no record kind beside the person");
  assert.notEqual(of("did I decide to keep the still of her at the window?"), "story");
  /* c. "In the story" by what it is attached to. */
  for (const text of ["is anything still burning in the story?", "what's left of the village in the story?", "is the war still going on in the story?", "What happens next in the story?"]) assert.equal(of(text), "story", text);
  for (const text of ["has anything changed in the story?", "what did I approve in the story so far?", "what's the next step in the story?"]) assert.notEqual(of(text), "story", text);
  /* d. People and what was told of them; an event under a Shot label's word; what the ending still needs. */
  for (const text of ["what do they still need to find?", "what do they still have to lose?", "did the two of them settle on a place to live?", "what does the ending mean for the two of them?",
    "does the ending still need a final image?", "is the crossing still happening?",
    "I keep picturing the last shot: she's standing at the gate, the snow is coming down, and she finally understands what her father meant. did I approve that moment or is that just in my head?"]) assert.equal(of(text), "story", text);
  for (const text of ["are they done yet?", "did they get approved?", "is the crossing shot still rendering?", "did I approve the lantern close-up?", "does shot 4 still need a still?"]) assert.notEqual(of(text), "story", text);
});

test("R′ review R8: a story clause's agent is of the film's world, a moment told is the film's only when told of it, and a bare 'they' is read by what it does — each with its counter-case", () => {
  const take7 = route.directorRouteRecords({ shots: [{ label: "Stepping Onto the Jetty" }, { label: "Standing at the Wooden Gate" }], castDescriptors: { a: { name: "Bandwidth" } } });
  const projectName = "Bandwidth: Four Seasons (take 7)";
  const of = (text) => route.directorRouteDisposition(route.directorRouteAnswer(route.directorQuestionRoute(text, { film: true, projectName, records: take7 }), { film: true }));
  /* 1. A production element as the agent is the production's; a creature of the film is the story's. */
  for (const text of ["did I decide to have the titles roll over the last shot?", "did I choose to have the music fade out at the end of the cut?", "did I decide to let the music play over the credits?"])
    assert.notEqual(of(text), "story", text);
  for (const text of ["did I decide to have the fox steal the lantern?", "did I decide to let the guard take the last shot?", "did I decide to have the wolf bury the lantern?",
    "did I choose to have the guests arrive at the farmhouse?"]) assert.equal(of(text), "story", text);
  /* 2. A moment told of an artifact is the artifact; told of the film's world, it is the story's. */
  for (const text of ["shot 12 shows her opening the gate. did I approve that?", "the jetty still has her waving. did I keep that?"]) assert.notEqual(of(text), "story", text);
  assert.equal(of("she finally understands what her father meant. did I approve that moment?"), "story");
  /* A Shot label's word told as the film's world ("the snow", "the gate") is no artifact. */
  const snow = route.directorRouteRecords({ shots: [{ label: "Snow Over the Wooden Gate" }], castDescriptors: { a: { name: "Bandwidth" } } });
  assert.equal(route.directorRouteDisposition(route.directorRouteAnswer(route.directorQuestionRoute("she's standing at the gate, the snow is coming down, and she finally understands. did I approve that moment?",
    { film: true, projectName, records: snow }), { film: true })), "story");
  /* 3. A bare "they": a production act is the production's; what people do is theirs. */
  assert.notEqual(of("what do they still need to finish?"), "story");
  assert.equal(of("what do they still need to find?"), "story");
});

test("R′ review R9: one production-noun detector for every rule (an adverb 'still' is no Still anywhere), and a time anchor decides a bare 'they'", () => {
  const take7 = route.directorRouteRecords({ shots: [{ label: "Stepping Onto the Jetty" }, { label: "Snow Over the Wooden Gate" }], castDescriptors: { a: { name: "Bandwidth" } } });
  const projectName = "Bandwidth: Four Seasons (take 7)";
  const of = (text) => route.directorRouteDisposition(route.directorRouteAnswer(route.directorQuestionRoute(text, { film: true, projectName, records: take7 }), { film: true }));
  /* The told sentence reads "still" as the object rule and the story clause do. */
  assert.equal(of("the snow still falls on her as she waits. did I keep that?"), "story");
  assert.notEqual(of("the jetty still has her waving. did I keep that?"), "story");
  assert.equal(of("did I decide to keep Bandwidth and the guard still waiting at the gate?"), "story");
  assert.equal(of("did I decide to let the snow still fall on her at the gate?"), "story");
  /* A time anchor of the film's world makes "they" theirs; one of the production keeps the production's reading. */
  for (const text of ["what do they still need to finish before the winter?", "what do they still need to build before the snow comes?", "did they finish the bridge in the story?"])
    assert.equal(of(text), "story", text);
  for (const text of ["what do they still need to finish before the export?", "what do they still need to finish before we render?", "what do they still need to finish?"])
    assert.notEqual(of(text), "story", text);
});
