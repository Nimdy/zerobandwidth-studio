/**
 * A TYPED CORRECTION TARGETS THE RECORD AND VERSION ITS WORDS NAME (#290 P3, corrections reconciled onto deploy 211).
 *
 * On deploy 211 a typed "Fix …"/"Correct …"/"Revise …" sent with the waiting question's binding (the composer sends it
 * with every typed turn) was a correction of THAT question's stage whatever it named: "Fix shot 3's still: she should face
 * the lake" with Film Notes waiting queued a Planner pass revising the Notes. "Change the notes so she waits longer" and
 * "The pitch B title is wrong" reached no owner. Now (`correction-target.ts`): the waiting stage's own correction keeps the
 * existing path (reply binding, S2's version resolution, admission, a corrected proposal for review, nothing accepted),
 * with what accepting it would put out of date read by the staleness owner; another stage, a Shot, or several records get
 * the server's reply naming the record and version, or a question naming the candidates, and nothing is queued. The real
 * route is replayed with the composer's body on an isolated Film; no model, GPU or network is reached.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { mkProject, mkShot } = await import("./helpers.mjs");
const { filmLookFixture } = await import("./film-design-fixture.mjs");
const { planningSha } = await import("@/lib/projects/planning/staleness");
const conversation = await import("@/lib/director/project-conversation-server");
const target = await import("@/lib/director/correction-target");
const store = await import("@/lib/projects/store");
const artifactStore = await import("@/lib/projects/planning/artifact-store");
const { filmNotesStageDefinition } = await import("@/lib/projects/planning/stages/film-notes");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { readDirectorMessages } = await import("@/lib/projects/director");

const PID = "correction-target-film";
const ts = "2026-11-27T04:00:00.000Z";
function version(id, number, status, kind = "film.notes", content = { reading: `Film notes reading ${number}` }, inputs = { "source.film-words:": "a".repeat(64) }) {
  const decided = status === "accepted" || status === "superseded";
  return { id, projectId: PID, kind, key: "", schemaVersion: 1, version: number, passVersion: "fixture@1", inputs, inputsSha: "b".repeat(64), content, contentSha: planningSha(content),
    findings: [], metrics: {}, origin: "brain", model: "fixture", roomPassId: null, planningJobId: `job-${id}`, status, locked: false, decidedBy: decided ? "artist" : null,
    decisionId: null, createdAt: ts, decidedAt: decided ? ts : null, stale: false };
}
function stageRow(stage, kind, versions) {
  const jobs = versions.map(row => ({ id: row.planningJobId, projectId: row.projectId, stage, key: row.key, status: "done", artifactId: row.id, error: null,
    createdAt: row.createdAt, updatedAt: row.createdAt, note: null, inputsSha: row.inputsSha, passVersion: "test", runnerId: null, heartbeatAt: null, attempts: 1 }));
  return { stage, kind, applicable: true, keys: [{ key: "", orphaned: false, jobs }], keysError: null };
}
const LOOK = filmLookFixture();
const shots = () => [mkShot({ id: "shot-1", index: 1, label: "The gate" }), mkShot({ id: "shot-2", index: 2, label: "The lake" }),
  mkShot({ id: "shot-3", index: 3, label: "The jetty", keyframe: { filename: "s3.png", subfolder: "", type: "output" }, clip: { filename: "s3.mp4", subfolder: "", type: "output" }, clipRunId: "run-s3" })];
/** Film Notes version 1 accepted and version 2 drafted and waiting; with `look`, accepted pitches that read Notes version 1. */
function film({ look = false } = {}) {
  const project = { ...mkProject(shots()), id: PID, kind: "visual", song: null };
  const v1 = version("notes-v1", 1, "accepted"), v2 = version("notes-v2", 2, "draft");
  const looks = look ? [version("look-v1", 1, "accepted", "film.look", LOOK, { "film.notes:": v1.contentSha })] : [];
  const artifacts = [v1, v2, ...looks];
  const snapshot = conversation.projectDirectorConversation({ project, messages: [], stages: [stageRow("film-notes", "film.notes", [v1, v2]), ...(look ? [stageRow("film-look", "film.look", looks)] : [])], artifacts });
  assert.equal(snapshot.question?.binding.artifactId, v2.id, "precondition: Notes version 2 is the question waiting");
  return { project, snapshot, v1, v2, reply: snapshot.question.binding.messageId };
}
/** The pitches question waiting: Notes accepted, Three Film pitches version 1 drafted. */
function pitchQuestion() {
  const project = { ...mkProject(shots()), id: PID, kind: "visual", song: null };
  const notes = version("notes-v1", 1, "accepted"), look = version("look-v1", 1, "draft", "film.look", LOOK, { "film.notes:": notes.contentSha });
  const snapshot = conversation.projectDirectorConversation({ project, messages: [], stages: [stageRow("film-notes", "film.notes", [notes]), stageRow("film-look", "film.look", [look])], artifacts: [notes, look] });
  assert.equal(snapshot.question?.binding.stage, "film-look", "precondition: the pitches question waits");
  return { project, snapshot, reply: snapshot.question.binding.messageId };
}
const typed = (f, text, options = {}) => conversation.typedDirectorPlanningCommand(text, f.snapshot, options.reply === undefined ? f.reply : options.reply ?? undefined,
  { project: f.project, shotId: options.shotId ?? null });
const refused = (fn, ...patterns) => assert.throws(fn, error => {
  assert.equal(error.status, 409, error.message);
  for (const pattern of patterns) assert.match(error.message, pattern);
  return true;
});

test("the ask: imperative correction verbs and a record said to be wrong; questions, negations and conditions are none", () => {
  const ask = text => target.directorCorrectionAsked(text);
  assert.deepEqual(ask("change the notes so she waits longer"), { form: "change", head: "the notes", content: true });
  assert.deepEqual(ask("fix shot 3's still: she should face the lake"), { form: "revise", head: "shot 3's still", content: true });
  assert.deepEqual(ask("the pitch B title is wrong"), { form: "declarative", head: "pitch B title", content: true });
  assert.deepEqual(ask("Shot 2's clip needs fixing."), { form: "declarative", head: "Shot 2's clip", content: true });
  assert.deepEqual(ask("Revise: she hums the original version of the song."), { form: "revise", head: "", content: true });
  /* A polite request is a request with or without "?" (D2, 2026-11-28; the request head decides once): "Can you change the notes?" is the same ask as "Can you change the notes."; the earlier assertion that it was none is the inconsistency D2 removes. */
  assert.deepEqual(ask("Can you change the notes?"), ask("Can you change the notes."));
  assert.equal(ask("Can you change the notes?")?.form, "change");
  for (const text of ["Can you tell me what to change in the notes?", "How do I fix shot 3's still?", "Don't change the notes.", "If the notes are wrong, fix them later.", "Make the ending warmer.", "She is wrong to leave.", "That still looks off. Please fix that."]) {
    const read = ask(text);
    assert.ok(read === null || target.directorCorrectionTarget(read, null).length === 0, text);
  }
});

test("the target is read from the head: a Shot's facet, a pitch, a stage by its app name or as the whole head; content stays content", () => {
  const read = (text, own = "film-notes") => target.directorCorrectionTarget(target.directorCorrectionAsked(text), own, { text })
    .map(row => row.kind === "shot" ? `shot:${row.index}:${row.facet}` : row.kind === "stage" ? `stage:${row.stage}${row.letter ? `:${row.letter}` : ""}` : row.kind);
  assert.deepEqual(read("fix shot 3's still: she should face the lake"), ["shot:3:still"]);
  assert.deepEqual(read("Change the clip of shot 2 so the boats pass."), ["shot:2:clip"]);
  assert.deepEqual(read("Fix this shot's still: wider."), ["shot:null:still"]);
  assert.deepEqual(read("the pitch B title is wrong"), ["stage:film-look:B"]);
  assert.deepEqual(read("change the notes so she waits longer"), ["stage:film-notes"]);
  assert.deepEqual(read("Fix the Film shots: wider."), ["stage:film-shots"]);
  assert.deepEqual(read("Update the scenes so the boats pass earlier."), ["stage:film-scenes"]);
  assert.deepEqual(read("Change the notes and the scenes."), ["stage:film-notes", "stage:film-scenes"]);
  assert.deepEqual(read("Fix shot 3's still and shot 2's clip."), ["shot:3:null", "shot:2:null"]);
  /* S2's content (another stage's bare noun with a version, a counting noun, a clause) names no record. */
  for (const text of ["Revise the shots version 2: wider.", "Fix scene 3: the previous draft of the speech is read aloud.", "Revise so the second scene is shorter.",
    "Fix the boats: they should pass before she reaches the lamp.", "Fix the scene: wider.", "Fix the still water by the jetty."]) {
    assert.deepEqual(read(text), [], text);
  }
  /* The story and the cut alone are their owners' (deploy 211's paths). */
  assert.deepEqual(read("Change the story so she stays."), ["story"]);
});

test("the waiting stage's own correction enters exactly as before; the new forms enter the same command; a pitch must be in the question", () => {
  const f = film();
  for (const text of ["change the notes so she waits longer", "Revise the notes: she waits longer.", "Update the notes so she waits longer."]) {
    assert.deepEqual(typed(f, text), { kind: "request-correction", binding: f.snapshot.question.binding, note: text }, text);
    conversation.validateDirectorCommand(PID, f.snapshot, typed(f, text));
  }
  /* Without the reply binding, a new form keeps deploy 211's path (no command), as "Revise …" does. */
  assert.equal(typed(f, "change the notes so she waits longer", { reply: null }), null);
  const p = pitchQuestion();
  /* Recheck L1: a new form that says nothing beyond its target ("when you can") is not entered: deploy 211's path. */
  assert.equal(typed(f, "Update the notes when you can"), null);
  assert.equal(typed(f, "Change the notes, please."), null);
  /* A new form naming a Shot with nothing to change keeps its deploy 211 path (the advisor's recommendation), as before. */
  assert.equal(typed(f, "Redo shot 2."), null);
  assert.deepEqual(typed(p, "the pitch B title is wrong"), { kind: "request-correction", binding: p.snapshot.question.binding, note: "the pitch B title is wrong" });
  /* A pitch named while another stage's question waits is not that question's correction. */
  refused(() => typed(film(), "the pitch B title is wrong"), /That correction is about Three Film pitches, which has no version in this film yet/, /Nothing was queued or changed/);
});

test("a stated version that is not the waiting one keeps S2's refusal: nothing is admitted", () => {
  const f = film();
  refused(() => typed(f, "Change the notes version I accepted so she waits longer."), /Your words name Film notes version 1 \(accepted\)/, /Nothing was queued or changed\. Which version do you mean\?/);
  refused(() => typed(f, "Revise the Film shots version 2: wider."), /“the Film shots version 2”/, /Film notes version 2/);
});

test("a Shot's still named while the Notes question waits is the Shot's, not a Notes correction: its path and its media consequences, nothing queued", () => {
  const f = film();
  refused(() => typed(f, "fix shot 3's still: she should face the lake"), /That correction is about Shot 3 \(“The jetty”\)'s opening still\./, /Nothing was queued or changed\./,
    /“Show me Shot 3's exact opening still instruction\.”/, /when it starts, Shot 3's current still and its clip are cleared: the clip was made from the old still/);
  refused(() => typed(f, "Fix shot 2's clip: the boats pass earlier."), /Shot 2 \(“The lake”\)'s clip and its motion/, /“Prepare a revised motion instruction for Shot 2\.”/,
    /Shot 2 has no still yet, and a clip opens on its still/);
  /* Shot isolation: an unnamed Shot is the selected one of THIS film, or asked about; a number this film lacks asks. */
  refused(() => typed(f, "Fix the still: wider.", { shotId: "shot-2" }), /Shot 2 \(“The lake”\)'s opening still/);
  refused(() => typed(f, "Fix the still: wider.", { shotId: "another-films-shot" }), /names no Shot, and none is selected/, /Shot 1, Shot 2 and Shot 3\?/);
  refused(() => typed(f, "Fix shot 9's still: wider."), /This film has no Shot 9; its Shots are Shot 1, Shot 2 and Shot 3\./, /Which Shot's still do you mean\?/);
});

test("several records ask which; another planning stage names its version and what replacing it puts out of date, read by the staleness owner", () => {
  const f = film({ look: true });
  refused(() => typed(f, "Change the notes and the pitches so she waits longer."), /Your words name 2 records: Film notes and Three Film pitches\./, /Which one do you mean\?/);
  refused(() => typed(f, "the pitch B title is wrong"), /That correction is about Three Film pitches version 1 \(accepted\), pitch B \(“Door B”\)\./,
    /only as a reply to the question that shows it\. The current question is Film notes version 2/, /no accepted later stage reads it/);
  /* The Notes have both an accepted and a draft version: with no question for them and none stated, that asks. */
  const pq = pitchQuestion(), notes2 = version("notes-v2", 2, "draft"), artifacts = [...pq.snapshot.state.artifacts, notes2];
  const both = { project: pq.project, snapshot: { ...pq.snapshot, state: { ...pq.snapshot.state, artifacts } }, reply: pq.reply };
  refused(() => typed(both, "Change the notes so she waits longer."), /Film notes has two current versions: Film notes version 2 \(draft\) and Film notes version 1 \(accepted\)\./);
});

test("the consequence is the staleness owner's: only an accepted version whose recorded inputs read the stage is named", () => {
  const notes = version("notes-v1", 1, "accepted"), stages = [{ stage: "film-notes", kind: "film.notes" }, { stage: "film-look", kind: "film.look" }, { stage: "film-design-style", kind: "film.design.style" }];
  const reads = version("look-v1", 1, "accepted", "film.look", LOOK, { "film.notes:": notes.contentSha });
  const other = version("style-v1", 1, "accepted", "film.design.style", { finish: "x" }, { "film.look:": reads.contentSha });
  assert.equal(target.directorPlanningCorrectionConsequence([notes, reads, other], stages, "film-notes", "film.notes", ""),
    "Accepting a corrected version replaces the accepted Film notes version 1, and the planning staleness check then holds these accepted versions that read it out of date: Three Film pitches version 1.");
  assert.match(target.directorPlanningCorrectionConsequence([notes, other], stages, "film-notes", "film.notes", ""), /no accepted later stage reads it/);
  assert.match(target.directorPlanningCorrectionConsequence([version("notes-v1", 1, "draft")], stages, "film-notes", "film.notes", ""), /has no accepted version yet/);
});

test("the owner's correction reply states the downstream consequence from the records, and queues exactly the bound version", async () => {
  const f = film({ look: true }), binding = f.snapshot.question.binding, queued = [];
  const deps = { correct: async (...args) => { queued.push(args); return { body: { planningJobId: "job-fixture" } }; },
    accept: async () => { throw new Error("nothing is accepted here"); }, table: async () => { throw new Error("no continuation here"); } };
  const command = typed(f, "change the notes so she waits longer");
  const result = await conversation.executeDirectorPlanningCommand(PID, f.snapshot, command, deps);
  assert.deepEqual(queued, [[PID, "film-notes", { key: "", note: "change the notes so she waits longer", fresh: true, baseArtifactId: f.v2.id }]]);
  assert.match(result.text, /It revises version 2, which it reads whole\. That version remains available; nothing was accepted\. Accepting a corrected version replaces the accepted Film notes version 1, and the planning staleness check then holds these accepted versions that read it out of date: Three Film pitches version 1\./);
});

/*
 * #290 P3 recheck HIGH (independent review): a Shot in any form other than the few the first version read fell back to the
 * waiting question's binding, a Notes Planner pass carrying Shot words. Every one now names the Shot (or asks which part of
 * it, or which Shot), and none returns a command.
 */
const RECHECK_SHOTS = [
  ["Fix shot 3: she should face the lake", /That correction is about Shot 3 \(“The jetty”\)\. Nothing was queued or changed\. Which part of it do you mean/],
  ["Revise shot 3 so she faces the lake", /That correction is about Shot 3 \(“The jetty”\)\. Nothing was queued or changed\. Which part of it do you mean/],
  ["Fix shot three's still: she should face the lake", /That correction is about Shot 3 \(“The jetty”\)'s opening still\./],
  ["Fix the third shot's still: she should face the lake", /That correction is about Shot 3 \(“The jetty”\)'s opening still\./],
  ["Fix her pose in shot 3", /That correction is about Shot 3 \(“The jetty”\)\. Nothing was queued or changed\. Which part of it do you mean/],
  ["Fix this shot: she should face the lake", /That correction is about Shot 2 \(“The lake”\)\. Nothing was queued or changed\. Which part of it do you mean/],
  /* The first line asks a question, so the ask reader declines it; the closed parser's "Fix …" still may not bind it. */
  ["Fix shot 3: should she face the lake?", /That correction is about Shot 3/],
  /* A Shot by its whole label. */
  ["Fix the jetty at dusk: wider.", /That correction is about Shot 4 \(“The jetty at dusk”\)\./],
];
test("recheck HIGH: a Shot named in any form never takes the waiting question's binding; the Notes still take their own correction", () => {
  const f = film();
  f.project.shots.push(mkShot({ id: "shot-4", index: 4, label: "The jetty at dusk" }));
  for (const [text, words] of RECHECK_SHOTS) refused(() => typed(f, text, { shotId: "shot-2" }), words, /Nothing was queued or changed/);
  /* "This shot" with nothing selected asks which Shot. */
  refused(() => typed(f, "Fix this shot: she should face the lake"), /names no Shot, and none is selected/);
  /* A Shot and the waiting stage named together ask which; nothing is bound. */
  refused(() => typed(f, "Fix the notes: she waits longer in shot 3."), /Your words name 2 records: Film notes and Shot 3\./);
  assert.deepEqual(typed(f, "Fix the notes: she waits longer"), { kind: "request-correction", binding: f.snapshot.question.binding, note: "Fix the notes: she waits longer" });
  /* Without the project in hand, a Shot is still never bound. */
  refused(() => conversation.typedDirectorPlanningCommand("Fix shot 3: she should face the lake", f.snapshot, f.reply), /names Shot 3, not the question waiting/);
  /* The shot plan's own question keeps a Shot named with no facet as its own shot; a facet is still the Shot's. */
  const plan = { ...f, snapshot: { ...f.snapshot, question: { ...f.snapshot.question, binding: { ...f.snapshot.question.binding, stage: "film-shots" } } } };
  assert.equal(target.directorCorrectionResolve({ text: "Fix shot 3: wider.", ask: target.directorCorrectionAsked("Fix shot 3: wider."), question: plan.snapshot.question,
    questionWords: null, artifacts: [], stages: [], project: f.project }).outcome, "none");
  assert.equal(target.directorCorrectionResolve({ text: "Fix shot 3's still: wider.", ask: target.directorCorrectionAsked("Fix shot 3's still: wider."), question: plan.snapshot.question,
    questionWords: null, artifacts: [], stages: [], project: f.project }).outcome, "reply");
});

/* ---- the real route, the composer's body, an isolated Film ---- */

const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
function offline(context) {
  const seen = [];
  context.mock.method(globalThis, "fetch", async url => {
    seen.push(String(url));
    if (String(url).startsWith("http://127.0.0.1:8188/")) return new Response("unavailable", { status: 503 });
    throw new TypeError("fetch failed");
  });
  return seen;
}
const work = projectId => Object.fromEntries(["planning_jobs", "planning_artifacts", "cockpit_jobs", "room_passes"].map(table =>
  [table, Number(cockpitDb().prepare(`SELECT count(*) AS n FROM ${table} WHERE project_id = ?`).get(projectId).n)]));
/** A stored Film: Notes version 1 accepted, version 2 drafted and waiting, and three Shots. */
async function storedFilm() {
  const created = await store.createProject({ name: `Correction target ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth walks slowly across the Old Stone Bridge at night. She stops beside the iron lamp while small wooden boats pass below." });
  for (const label of ["The gate", "The lake", "The jetty"]) await store.addShot(created.id, { label, prompt: label.toLowerCase() });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"],
    dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const input = { projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain", model: "fixture-planner",
    inputs: await filmNotesStageDefinition.inputs(project, ""), content: reading };
  artifactStore.acceptPlanningArtifact(project.id, "film.notes", artifactStore.createPlanningDraft(input).id, { decidedBy: "fixture-artist" });
  const v2 = artifactStore.createPlanningDraft(input);
  const shown = await conversation.readDirectorConversation(await store.getProjectReadOnly(created.id));
  assert.equal(shown.question?.binding.artifactId, v2.id, "precondition: Notes version 2 is the question waiting");
  return { id: project.id, shots: [...project.shots].sort((a, b) => a.index - b.index), shown, context: { params: Promise.resolve({ projectId: project.id }) } };
}

test("route: Shot 3's still named with the Notes question's binding gets the Shot's reply, a Recorded line that saved nothing, and no work", async context => {
  const seen = offline(context), f = await storedFilm(), before = work(f.id);
  const response = await POST(post({ text: "fix shot 3's still: she should face the lake", shotId: f.shots[0].id, requestId: `corr-${randomUUID()}`,
    replyToMessageId: f.shown.question.binding.messageId }), f.context);
  assert.equal(response.status, 409);
  const body = await response.json(), reply = body.assistantMessage.text;
  assert.match(reply, /^That correction is about Shot 3 \(“The jetty”\)'s opening still\. Nothing was queued or changed\./);
  assert.doesNotMatch(reply, /Shot 1|The gate/, "the selected Shot does not replace the Shot the words name");
  assert.equal(body.operation, undefined, "no operation ran");
  assert.equal(body.assistantMessage.conversation.outcome?.changed, false, "the Recorded line says the turn saved nothing");
  assert.deepEqual(work(f.id), before, "no planning job, version, GPU job or Room pass was written");
  const after = await conversation.readDirectorConversation(await store.getProjectReadOnly(f.id));
  assert.equal(after.question.binding.messageId, f.shown.question.binding.messageId, "the same Notes question still waits");
  assert.ok(!seen.some(url => url.startsWith("http://brain.test/")), "no model was called");
});

test("route: an ambiguous correction asks naming the candidates and starts nothing; its replay is idempotent", async context => {
  offline(context);
  const f = await storedFilm(), before = work(f.id), requestId = `corr-${randomUUID()}`;
  const send = () => POST(post({ text: "Fix shot 3's still and shot 2's clip.", shotId: null, requestId, replyToMessageId: f.shown.question.binding.messageId }), f.context);
  const first = await (await send()).json();
  assert.match(first.assistantMessage.text, /Your words name 2 records: Shot 3 and Shot 2\. A correction changes one record at a time\. Nothing was queued or changed\. Which one do you mean\?/);
  const messages = (await readDirectorMessages(f.id, 1000)).length;
  const second = await send(), replay = await second.json();
  assert.equal(replay.replayed, true);
  assert.equal(replay.assistantMessage.id, first.assistantMessage.id, "the replay returns the recorded reply");
  assert.equal((await readDirectorMessages(f.id, 1000)).length, messages, "the replay wrote no message");
  assert.deepEqual(work(f.id), before, "nothing was queued, by the turn or its replay");
});

test("route (recheck HIGH): each Shot sentence with the Notes question's binding queues no planning job and gets the Shot's reply", async context => {
  offline(context);
  const f = await storedFilm(), before = work(f.id);
  for (const [text] of RECHECK_SHOTS.slice(0, 7)) {
    const response = await POST(post({ text, shotId: f.shots[1].id, requestId: `corr-${randomUUID()}`, replyToMessageId: f.shown.question.binding.messageId }), f.context);
    const body = await response.json();
    assert.equal(response.status, 409, text);
    assert.match(body.assistantMessage.text, /That correction is about Shot [23]/, text);
    assert.equal(body.operation, undefined, text);
  }
  assert.deepEqual(work(f.id), before, "no planning job, version, GPU job or Room pass");
});

test("route: a correction naming a version other than the waiting one keeps S2's refusal; nothing is queued", async context => {
  offline(context);
  const f = await storedFilm(), before = work(f.id);
  const response = await POST(post({ text: "Change the notes version I accepted so she waits longer.", shotId: null, requestId: `corr-${randomUUID()}`,
    replyToMessageId: f.shown.question.binding.messageId }), f.context);
  assert.equal(response.status, 409);
  const reply = (await response.json()).assistantMessage.text;
  assert.match(reply, /Your words name Film notes version 1 \(accepted\), but the question waiting is Film notes version 2 \(draft\)\./);
  assert.deepEqual(work(f.id), before);
});

/* ── round 2, diagnosis (e): any change request whose target the records do not resolve asks one bound question ─────── */
test("round 2 (e): a version the stage lacks, a superseded version beside the waiting one, a shared label or a Shot with no part asks once; a resolved target keeps its path", () => {
  const f = film();
  refused(() => typed(f, "In version 5 of the notes, she should wait longer at the gate."), /“version 5 of the notes” \(version 5\), which Film notes does not have: it has version 1 \(accepted\) and version 2 \(draft\)/,
    /Nothing was queued or changed\. Which version do you mean\?/);
  refused(() => typed(f, "Put the harbour scene first in version 1 of the Film Notes."), /name Film notes version 1 \(accepted\), but the question waiting is Film notes version 2 \(draft\)/);
  refused(() => typed(f, "Shot 2 just isn't right. Sort it out for me."), /Shot 2/);
  const shared = { ...f, project: { ...f.project, shots: [mkShot({ id: "s1", index: 1, label: "Winter Cabin Return" }), mkShot({ id: "s2", index: 2, label: "The lake" }), mkShot({ id: "s3", index: 3, label: "Winter Cabin Return" })] } };
  refused(() => typed(shared, "Make the Winter Cabin Return shot closer.", { reply: null }), /shot 1/i, /shot 3/i, /Which one do you mean\?/);
  /* Resolved targets, questions, remarks and a correction of the Director's guidance keep their path (no question here). */
  for (const text of ["Shot 3's still should be warmer.", "Which version of the notes did I accept?", "Shot 3 looks lovely.", "Maybe shot 2 could be wider? Don't change anything.", "Your advice about shot 2 was wrong.",
    /* a version the records hold names the record; a read of a record; the cut's or a playback change are their owners' */
    "In notes version 2, shot 2 is too short. I want it longer.", "Pull up the exact opening still words for Shot 2.", "Trim shot 2 by a second.", "Make shot 2 zip by in half the time in the timeline."])
    assert.equal(typed(f, text, { reply: null }), null, text);
});

test("pin fix (lead, E4B-05 / c3-30): no Shots built is never said, and 'this shot' with a Shot selected in the Editor is that Shot", async () => {
  const f = film();
  const { directorChangeTargetClarification } = target;
  const { directorEditorSelectedShotId } = await import("@/lib/director/message-intent");
  const base = { question: null, questionWords: null, artifacts: [], stages: [] };
  /* No Shots in the film's records: the resolver says nothing about Shots (the Editor's cut may still play clips). */
  assert.equal(directorChangeTargetClarification({ ...base, text: "Add a title over shot 1, it isn't right.", project: { ...f.project, shots: [] }, focusShotId: null }), null);
  /* "This shot" with the Editor's selection resolved to Shot 2: no question. */
  const sequence = { instances: [{ id: "i2", sourceId: "src2" }], sources: [{ id: "src2", shotId: "shot-2" }] };
  assert.equal(directorEditorSelectedShotId(sequence, { selectedInstanceId: "i2" }), "shot-2");
  assert.equal(directorEditorSelectedShotId(sequence, { selectedInstanceId: null }), null);
  assert.equal(directorChangeTargetClarification({ ...base, text: "In this shot she should be looking down at the water. Change the still.", project: f.project, focusShotId: "shot-2" }), null);
  assert.match(directorChangeTargetClarification({ ...base, text: "In this shot she should be looking down at the water. Change the still.", project: f.project, focusShotId: null }) ?? "", /Shot/);
});
