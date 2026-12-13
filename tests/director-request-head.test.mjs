/**
 * ONE TURN, ONE SCOPE, ONE TARGET, ONE VERSION (`lib/director/request-head.ts`, docs/notes/director-request-head.md).
 *
 * Protocols 6-8 failed fresh wording because every verb-led reader anchored its verb at the start of the turn and read the
 * target and version on its own: "On Film shots version 2, change shot 12 …" (S5 VB01), "In shot list version 4 make Shot
 * 25 a close-up" (C6 c6-21), "For the second draft, have her …" reached no owner. These tests are built from a variation
 * generator (scope phrases x courtesy x requests, from small word lists) rather than the exposed cells alone, and check
 * that every reader receives the same target and version for one turn, while questions, guidance and drafts of other things
 * keep their paths. No model, store write, GPU or network is reached by the pure parts; the story part uses an isolated store.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { mkProject, mkShot } = await import("./helpers.mjs");
const { planningSha, planningJsonValue } = await import("@/lib/projects/planning/staleness");
const conversation = await import("@/lib/director/project-conversation-server");
const { directorRequestHead } = await import("@/lib/director/request-head");
const { directorCorrectionAsked, directorCorrectionTarget, directorChangeTargetClarification } = await import("@/lib/director/correction-target");
const { directorMessageIntent, directorEditorEntry } = await import("@/lib/director/message-intent");
const { directorQuestionRoute } = await import("@/lib/director/question-route");
const { directorEditSequenceRequested } = await import("@/lib/director/edit-sequence-conversation");
const story = await import("@/lib/director/story-development-server");
const store = await import("@/lib/projects/store");
const { appendDirectorMessage, readDirectorMessages } = await import("@/lib/projects/director");

/* ── the variation generator: small word lists, composed ─────────────────────────────────────────────────────────── */
const product = (...lists) => lists.reduce((rows, list) => rows.flatMap(row => list.map(item => [...row, item])), [[]]);
const cap = text => text.charAt(0).toUpperCase() + text.slice(1);
/** Leads before the scope, the scope's preposition, and what may follow it before the request. */
const OPENERS = ["", "Okay, ", "So "];
const PREPOSITIONS = ["on", "in", "for", "within", "regarding"];
const COURTESY = ["", "please ", "could you ", "can you please ", "I'd like you to "];
/** Correction requests the planning parser reads (verb-led), with what they ask; none names a record of its own. */
const CORRECTIONS = ["fix the harbour so it is foggy", "revise the opening so she waits longer", "change the gate scene so the rain is heavier",
  "correct the ending so the boat leaves at dusk", "rework the middle so the mist lifts slowly", "update the ending so she stays on the jetty"];
/** The waiting Notes version (2), named in ordinary ways: [words, ends with a stated version (a comma may be left out)]. */
const NOTES_V2 = [["Film Notes version 2", true], ["notes version 2", true], ["version 2 of the Film Notes", false], ["the Film Notes v2", true], ["Film notes revision two", true]];
const NOTES_V1 = [["Film Notes version 1", true], ["version 1 of the notes", false], ["the first notes version", true]];
const compose = (opener, preposition, scope, comma, courtesy, request) => `${opener ? opener + preposition : cap(preposition)} ${scope}${comma ? ", " : " "}${courtesy}${request}.`;
function scopedTurns(scopes) {
  const out = [];
  for (const [opener, preposition, [scope, bare], courtesy, request] of product(OPENERS, PREPOSITIONS, scopes, COURTESY, CORRECTIONS)) {
    out.push(compose(opener, preposition, scope, true, courtesy, request));
    if (bare && !courtesy && !opener) out.push(compose(opener, preposition, scope, false, courtesy, request));
  }
  return out;
}
/** The same requests with the version said after them ("… in version 2 of the notes"). */
const tailTurns = (tails) => product(COURTESY, CORRECTIONS, tails).map(([courtesy, request, tail]) => `${cap(courtesy + request)} ${tail}.`);

/* ── the planning fixture: Film Notes version 1 accepted, version 2 drafted and waiting (no store) ─────────────────── */
const PID = "request-head-film";
const ts = "2026-11-28T04:00:00.000Z";
function version(id, number, status, kind = "film.notes", content = { reading: `Film notes reading ${number}` }) {
  const decided = status === "accepted" || status === "superseded";
  return { id, projectId: PID, kind, key: "", schemaVersion: 1, version: number, passVersion: "fixture@1", inputs: { "source.film-words:": "a".repeat(64) }, inputsSha: "b".repeat(64),
    content, contentSha: planningSha(content), findings: [], metrics: {}, origin: "brain", model: "fixture", roomPassId: null, planningJobId: `job-${id}`, status, locked: false,
    decidedBy: decided ? "artist" : null, decisionId: null, createdAt: ts, decidedAt: decided ? ts : null, stale: false };
}
function stageRow(stage, kind, versions) {
  const jobs = versions.map(row => ({ id: row.planningJobId, projectId: row.projectId, stage, key: row.key, status: "done", artifactId: row.id, error: null,
    createdAt: row.createdAt, updatedAt: row.createdAt, note: null, inputsSha: row.inputsSha, passVersion: "test", runnerId: null, heartbeatAt: null, attempts: 1 }));
  return { stage, kind, applicable: true, keys: [{ key: "", orphaned: false, jobs }], keysError: null };
}
function film() {
  const project = { ...mkProject([mkShot({ id: "shot-1", index: 1, label: "The gate" }), mkShot({ id: "shot-2", index: 2, label: "The lake" })]), id: PID, kind: "visual", song: null };
  const v1 = version("notes-v1", 1, "accepted"), v2 = version("notes-v2", 2, "draft");
  const snapshot = conversation.projectDirectorConversation({ project, messages: [], stages: [stageRow("film-notes", "film.notes", [v1, v2])], artifacts: [v1, v2] });
  assert.equal(snapshot.question?.binding.artifactId, v2.id, "precondition: Notes version 2 is the question waiting");
  return { project, snapshot, reply: snapshot.question.binding.messageId };
}
const typed = (f, text) => conversation.typedDirectorPlanningCommand(text, f.snapshot, f.reply, { project: f.project, shotId: null });
const outcome = (fn) => { try { return { value: fn() }; } catch (error) { return { status: error.status, message: error.message }; } };

/** What every reader of one turn says its target and version are. */
function readers(text, f) {
  const head = directorRequestHead(text), ask = directorCorrectionAsked(text);
  const targets = ask ? directorCorrectionTarget(ask, f.snapshot.question.binding.stage, { text, shots: f.project.shots }) : null;
  const intent = directorMessageIntent(text, { film: true });
  return { head, ask, targets, intent, route: directorQuestionRoute(text, { film: true }), edit: directorEditSequenceRequested(text, false), planning: outcome(() => typed(f, text)) };
}

test("generated scopes naming the waiting Notes version: every reader reads one request, one record and one version, and the correction enters bound to it", () => {
  const f = film(), turns = [...scopedTurns(NOTES_V2), ...tailTurns(["in version 2 of the notes", "in Film Notes version 2", "on version 2 of the Film Notes"])];
  assert.ok(turns.length >= 400, `the generator composes ${turns.length} turns`);
  const misses = [];
  for (const text of turns) {
    const r = readers(text, f), why = [];
    if (r.head.target?.kind !== "stage" || r.head.target.stage !== "film-notes") why.push(`head target ${JSON.stringify(r.head.target)}`);
    if (r.head.version?.select.by !== "number" || r.head.version.select.version !== 2) why.push(`head version ${JSON.stringify(r.head.version?.select)}`);
    if (!r.ask) why.push("no correction ask");
    else {
      if (JSON.stringify(r.ask.scope) !== JSON.stringify(r.head.target)) why.push(`ask scope ${JSON.stringify(r.ask.scope)}`);
      if (r.targets.length !== 1 || r.targets[0].kind !== "stage" || r.targets[0].stage !== "film-notes") why.push(`correction targets ${JSON.stringify(r.targets)}`);
    }
    if (r.edit) why.push("read as an edit of the cut");
    if (r.intent.parts.some(part => part.target === "cut")) why.push(`intent ${r.intent.kind}`);
    /* The route reads the request as it reads the same words with no scope (its own verb list decides "request" or "ask"). */
    const bare = directorQuestionRoute(directorRequestHead(text).clause, { film: true });
    if (r.route.act !== bare.act || r.route.labels.join() !== bare.labels.join()) why.push(`route ${r.route.act}/${r.route.labels} vs unscoped ${bare.act}/${bare.labels}`);
    const command = r.planning.value;
    if (command?.kind !== "request-correction" || command.binding.artifactVersion !== 2 || command.note !== text) why.push(`planning ${JSON.stringify(r.planning).slice(0, 160)}`);
    if (why.length) misses.push(`${text} -> ${why.join("; ")}`);
  }
  assert.deepEqual(misses.slice(0, 12), [], `${misses.length} of ${turns.length} generated turns`);
});

test("generated bare version scopes ('In version 2, …', '… in the second version'): the turn is read exactly as its request without the scope", () => {
  const f = film(), BARE = [["version 2", true], ["the second version", true], ["v2", true], ["revision 2", true]];
  const turns = [...scopedTurns(BARE).map(text => [text, null]), ...product(COURTESY, CORRECTIONS).map(([courtesy, request]) => [`${cap(courtesy + request)} in version 2.`, null])];
  const misses = [];
  for (const [text] of turns) {
    const head = directorRequestHead(text), alone = outcome(() => typed(f, cap(head.request) + (/[.!?]$/.test(head.request) ? "" : ".")));
    const got = outcome(() => typed(f, text)), why = [];
    if (head.target !== null || head.version?.select.version !== 2) why.push(`head ${JSON.stringify([head.target, head.version?.select])}`);
    /* The same command, bound to the same version, carrying the artist's whole words; or the same refusal. */
    const same = got.value?.kind === alone.value?.kind && got.value?.binding?.artifactVersion === alone.value?.binding?.artifactVersion && got.status === alone.status;
    if (!same) why.push(`${JSON.stringify(got).slice(0, 120)} vs unscoped ${JSON.stringify(alone).slice(0, 120)}`);
    if (/^(?:fix|revise|correct)\b/.test(head.request) && got.value?.kind !== "request-correction") why.push("a Fix/Revise/Correct did not enter");
    if (why.length) misses.push(`${text} -> ${why.join("; ")}`);
  }
  assert.ok(turns.length >= 300, `${turns.length} turns`);
  assert.deepEqual(misses.slice(0, 12), [], `${misses.length} of ${turns.length}`);
});

test("generated scopes naming another Notes version ask which, naming both versions, and start nothing; the clarification reads the same version", () => {
  const f = film(), turns = scopedTurns(NOTES_V1).filter((_, at) => at % 3 === 0);
  const misses = [];
  for (const text of turns) {
    const r = readers(text, f), why = [];
    if (r.head.version?.select.version !== 1) why.push(`head version ${JSON.stringify(r.head.version?.select)}`);
    if (r.planning.status !== 409 || !/version 1/.test(r.planning.message) || !/version 2/.test(r.planning.message)) why.push(`planning ${JSON.stringify(r.planning).slice(0, 200)}`);
    if (why.length) misses.push(`${text} -> ${why.join("; ")}`);
  }
  assert.ok(turns.length >= 50, `${turns.length} turns`);
  assert.deepEqual(misses.slice(0, 12), [], `${misses.length} of ${turns.length}`);
});

test("one turn never gets two targets: a stage scope is the record and a Shot named in it is that plan's row; a stated part, or another record, asks", () => {
  const f = film();
  /* Film shots is not the waiting Notes: the scope's record is named, never corrected as the Notes, and nothing is queued. */
  for (const [opener, preposition, courtesy] of product(OPENERS, PREPOSITIONS, COURTESY)) {
    const text = compose(opener, preposition, "Film shots version 2", true, courtesy, "change shot 12 so the lamp is already lit in the opening frame");
    const r = readers(text, f);
    assert.deepEqual(r.targets.map(row => [row.kind, row.stage]), [["stage", "film-shots"]], text);
    assert.equal(r.planning.status, 409, text);
    /* S2's lead decision answers first while the Notes question waits: the other artifact's version is named beside the waiting one. */
    assert.match(r.planning.message, /Film shots version 2/, text);
    assert.match(r.planning.message, /Nothing was queued or changed/, text);
    assert.equal(r.edit, false, `${text}: never the Editor's`);
  }
  /* A part of a Shot stated beside the stage, or a second record, is two records: one question, nothing queued. */
  for (const text of ["On Film shots version 2, fix shot 2's still so the lamp is lit.", "On Film shots version 2, fix the Film Notes so the lamp is lit."]) {
    const r = readers(text, f);
    assert.equal(r.targets.length, 2, text);
    assert.equal(r.planning.status, 409, text);
    assert.match(r.planning.message, /Which one do you mean\?/, text);
  }
  /* The clarification gives a version stated inside the scope to the scope's record (c6-21's shape). */
  const clarify = text => directorChangeTargetClarification({ text, question: f.snapshot.question, questionWords: null, artifacts: f.snapshot.state.artifacts,
    stages: [{ stage: "film-notes", kind: "film.notes" }, { stage: "film-shots", kind: "film.shots" }], project: f.project });
  for (const text of ["In shot list version 4 make Shot 2 a close-up.", "In version 4 of the shot list, make Shot 2 a close-up.", "For shot list version 4, please make Shot 2 a close-up."]) {
    assert.equal(directorRequestHead(text).target?.stage, "film-shots", text);
    assert.match(clarify(text) ?? "", /Film shots has no version in this film yet|Your words name “[^”]*version 4[^”]*”, but Film shots has no version/, text);
    assert.equal(directorMessageIntent(text, { film: true }).kind, "change-elsewhere", text);
  }
});

test("must not change: questions keep every word, guidance and creative questions keep their route, and non-record scopes stay the artist's words", () => {
  const SCOPES = ["In the second draft", "On shot 4", "For Film Notes version 2", "In version 2 of the shot list", "About shot 3"];
  const QUESTIONS = ["what does the jetty mean to her?", "how could the light feel warmer?", "was it wide?", "did I accept it?", "why does she stop there?", "should the rain be heavier?"];
  const f = film();
  for (const [scope, question] of product(SCOPES, QUESTIONS)) {
    const text = `${scope}, ${question}`, head = directorRequestHead(text);
    assert.equal(head.asking, true, text);
    assert.equal(head.clause, text, `${text}: nothing removed`);
    assert.equal(head.scopes.length, 0, text);
    assert.equal(directorCorrectionAsked(text), null, text);
    const planning = outcome(() => typed(f, text));
    assert.ok(planning.value === null || planning.value === undefined || planning.status === 409 && !/request-correction/.test(planning.message), text);
  }
  assert.ok(["story", "creative"].includes(directorQuestionRoute("In the second draft, what does the jetty mean to her?", { film: true }).act));
  assert.equal(directorQuestionRoute("On shot 4, how could the light feel warmer?", { film: true }).act, "creative");
  assert.equal(directorEditSequenceRequested("When did the cut last change?", false), false, "fix C's question guard stands");
  for (const text of ["In the rain, make her run.", "On the second draft of the poster, make the title bigger.", "Draft 1 of the poster: make the title bigger.",
    "In the morning scene, make her slower.", "For her coat, use the navy one.", "In the shot list version 4, make Shot 25 a close-up."]) {
    const head = directorRequestHead(text);
    assert.deepEqual([head.scopes.length, head.target, head.clause], [0, null, text], text);
  }
  /* A comparison with an earlier draft at the end is a version said, never a draft to revise. */
  const like = directorRequestHead("Make her laugh like she did in the first draft.");
  assert.equal(like.target, null);
  /* Constraints are read and carried as typed. */
  assert.deepEqual(directorRequestHead("On Film Notes version 2, fix the ending, but keep the rain and leave the waves as they are.").constraints, ["keep the rain and leave the waves as they are"]);
});

/* ── the story owner: a draft named as the turn's scope ─────────────────────────────────────────────────────────── */
async function storyDrafts() {
  const created = await store.createProject({ name: `Request head drafts ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth leaves the Stone Farmhouse at dawn and walks to the jetty at the lake." });
  const p = await store.getProjectReadOnly(created.id);
  for (const revision of [1, 2, 3]) {
    const content = { title: `Still Water ${revision}`, outline: `Bandwidth leaves Stone Farmhouse. She walks to Lake Jetty and waits ${revision} breaths.`,
      characters: [{ name: "Bandwidth", role: "walks", design: "A woman in a coat.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }],
      locations: [{ name: "Stone Farmhouse", description: "A farmhouse." }, { name: "Lake Jetty", description: "A jetty." }] };
    const messageId = randomUUID();
    const proposal = { binding: { projectId: p.id, messageId, revision, contentSha: planningSha(planningJsonValue(content)), sourceSha: story.directorStorySourceSha(p) }, content, roomPassId: null };
    await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: `Story draft ${revision}.`, conversation: { kind: "reply", source: "advisor", story: proposal } }, undefined, { id: messageId });
  }
  const project = await store.getProjectReadOnly(p.id), messages = await readDirectorMessages(p.id, 1000), reading = await story.readDirectorStory(project, messages);
  assert.equal(reading.proposal.binding.revision, 3, "precondition: draft 3 waits");
  return { reading, context: { project, messages, state: null } };
}

test("generated draft scopes: the waiting draft is revised with the artist's words; an earlier draft asks naming both; drafts of other things and questions are no revision", async () => {
  const s = await storyDrafts(), bound = s.reading.proposal.binding;
  const typedStory = text => outcome(() => story.typedDirectorStoryCommand(text, s.reading, bound.messageId, s.context));
  const REQUESTS = ["have her wait at the jetty", "make the ending quieter", "let the boat drift away", "end it at the door", "move the wedding to the shore", "add a heron at dawn"];
  const WAITING = ["the third draft", "draft 3", "story draft 3", "the third story draft"], EARLIER = ["the second draft", "draft 2", "story draft 2", "the first draft"];
  const misses = [];
  let count = 0;
  for (const [opener, preposition, courtesy, request] of product(OPENERS, ["for", "in", "on"], ["", "please ", "could you "], REQUESTS)) {
    for (const draft of WAITING) {
      const text = compose(opener, preposition, draft, true, courtesy, request), got = typedStory(text); count++;
      if (got.value?.kind !== "revise-story" || got.value.note !== text || got.value.binding.revision !== 3) misses.push(`${text} -> ${JSON.stringify(got).slice(0, 160)}`);
      else if (directorEditSequenceRequested(text, false)) misses.push(`${text} -> read as an edit`);
    }
    const draft = EARLIER[(count / 4) % EARLIER.length | 0], text = compose(opener, preposition, draft, true, courtesy, request), got = typedStory(text); count++;
    if (got.status !== 409 || !/story draft 3 \(waiting\)/.test(got.message)) misses.push(`${text} -> ${JSON.stringify(got).slice(0, 200)}`);
  }
  assert.ok(count >= 250, `${count} turns`);
  assert.deepEqual(misses.slice(0, 12), [], `${misses.length} of ${count}`);
  /* Not a revision: a question in a draft's scope, a draft of something else, a scope naming a planning record, a comparison. */
  for (const text of ["In the second draft, what does the jetty mean to her?", "For the third draft, should she wait longer?", "On draft 1 of the poster, make the title bigger.",
    "Draft 1 of the poster: make the title bigger.", "For the third draft, fix the Film Notes so the rain is heavier.", "Make her laugh like she did in the first draft."]) {
    const got = typedStory(text);
    assert.ok(got.value?.kind !== "revise-story" && !(got.status === 409 && /story draft/.test(got.message)), `${text} -> ${JSON.stringify(got).slice(0, 200)}`);
  }
});

test("the exposed triggers (protocol 8 S5 VB01, C6 c6-17/c6-21) read as requests scoped to the plan, each reader agreeing", () => {
  const cases = [["On Film shots version 2, change shot 12 so the lamp is already lit in the opening frame.", "film-shots", 2],
    ["In shot list version 4 make Shot 25 a close-up.", "film-shots", 4], ["In version 2 of the shot list, make Shot 9 a wide.", "film-shots", 2],
    /* c6-11 (a regression found by the mechanical replay of an earlier head): "the angles plan" is the stage, never "plan, put …". */
    ["In version 3 of the angles plan, put the bridge on a low angle.", "film-design-angles", 3]];
  for (const [text, stage, number] of cases) {
    const head = directorRequestHead(text);
    assert.equal(head.target?.stage, stage, text);
    assert.equal(head.version?.select.version, number, text);
    assert.match(head.request, /^(?:change|make|put)\b/, text);
    assert.equal(directorQuestionRoute(text, { film: true }).act, "request", text);
    assert.equal(directorEditSequenceRequested(text, false), false, text);
    assert.equal(directorEditorEntry(text, { film: true }).decision, "decline", text);
  }
  const ask = directorCorrectionAsked(cases[0][0]);
  const stages = own => directorCorrectionTarget(ask, own, { text: cases[0][0], shots: [{ index: 12 }] }).map(row => [row.kind, row.stage ?? row.index]);
  assert.deepEqual(stages("film-shots"), [["stage", "film-shots"]]);
  assert.deepEqual(stages(null), [["stage", "film-shots"]], "with no question waiting, the scope's plan is still one record");
});

/* ── D1 and D2 (review of the head, 2026-11-28) ──────────────────────────────────────────────────────────────────── */
test("D2: a polite request is one request with or without '?', for every reader; an information ask stays a question", () => {
  const f = film();
  const POLITE = ["could you ", "can you ", "would you ", "will you ", "can you please ", "please ", "I'd like you to "];
  const VERBS = ["fix", "correct", "revise", "change", "update", "rework", "adjust"];
  const RECORDS = ["the notes", "the Film Notes", "the notes so the harbour is foggy", "the opening so she waits longer"];
  const SCOPES = ["", "In version 2, ", "On Film Notes version 2, "];
  const misses = [];
  let count = 0;
  for (const [scope, polite, verb, record] of product(SCOPES, POLITE, VERBS, RECORDS)) {
    const body = scope ? `${polite}${verb} ${record}` : cap(`${polite}${verb} ${record}`), dot = `${scope}${body}.`, ask = `${scope}${body}?`;
    count += 2;
    const a = readers(dot, f), b = readers(ask, f), why = [];
    if (b.head.asking || a.head.asking) why.push("head asks");
    if (!b.ask || !a.ask || b.ask.head !== a.ask.head || b.ask.form !== a.ask.form) why.push(`ask ${JSON.stringify(b.ask)} vs ${JSON.stringify(a.ask)}`);
    /* The punctuation changes nothing: planning and the route read "?" and "." alike. */
    if (b.planning.value?.kind !== a.planning.value?.kind || b.planning.value?.binding?.artifactVersion !== a.planning.value?.binding?.artifactVersion) why.push(`planning ${JSON.stringify(b.planning).slice(0, 120)} vs ${JSON.stringify(a.planning).slice(0, 120)}`);
    if (b.route.act !== a.route.act || b.route.labels.join() !== a.route.labels.join()) why.push(`route ${b.route.act} vs ${a.route.act}`);
    if (verb === "fix" && b.planning.value?.kind !== "request-correction") why.push("fix not entered");
    if (b.head.request !== a.head.request.replace(/\.$/, "?") && b.head.request.replace(/\?$/, "") !== a.head.request.replace(/\.$/, "")) why.push(`request ${b.head.request}`);
    if (why.length) misses.push(`${ask} -> ${why.join("; ")}`);
  }
  assert.ok(count >= 500, `${count} turns`);
  assert.deepEqual(misses.slice(0, 10), [], `${misses.length} of ${count}`);
  for (const text of ["Could you explain why the light is warm?", "Can you tell me which version is accepted?", "Would it be better to change the notes?", "What could we change in the notes?",
    "Could you show me the Film Notes version 2?", "Can you describe the opening?", "Could you say what the notes changed?", "Could you tell me what to fix in the notes?",
    "In version 2, could you explain why the harbour is foggy?"]) {
    const r = readers(text, f);
    assert.equal(r.head.asking, true, text);
    assert.equal(r.ask, null, text);
    assert.notEqual(r.planning.value?.kind, "request-correction", text);
  }
});

test("D1: a draft scope is the story's only with a number or ordinal, 'story', or a bound card; other drafts are no story revision", async () => {
  const s = await storyDrafts(), card = s.reading.proposal.binding.messageId;
  const typedStory = (text, reply = card) => outcome(() => story.typedDirectorStoryCommand(text, s.reading, reply, s.context));
  /* Any story-revision outcome: the command, or the story owner's refusal of one (unbound reply, another draft). */
  const revisesStory = got => got.value?.kind === "revise-story" || got.status === 409;
  const THINGS = ["the logo darker", "the title bigger", "the border thinner", "the caption shorter", "the background lighter"];
  const OTHER = ["the draft", "my draft", "your draft", "this draft"];
  const misses = [];
  for (const [opener, preposition, scope, verb, thing] of product(OPENERS, ["for", "in", "on"], OTHER, ["make", "have", "turn", "move"], THINGS)) {
    const text = compose(opener, preposition, scope, true, "", `${verb} ${thing}`);
    for (const reply of scope === "this draft" ? [null, "other-message"] : [card, null, "other-message"]) if (revisesStory(typedStory(text, reply))) misses.push(`${text} (reply ${reply}) -> ${JSON.stringify(typedStory(text, reply)).slice(0, 200)}`);
  }
  for (const text of ["For the draft, make the logo darker.", "In my draft, make the title bigger.", "On the draft, make the border thinner.", "Within the draft, add a caption."])
    if (revisesStory(typedStory(text, null))) misses.push(`${text} -> story revision`);
  assert.deepEqual(misses.slice(0, 10), [], `${misses.length} misses`);
  /* Must keep: numbered, ordinal, latest, story, and this draft with the card bound. */
  for (const text of ["For the third draft, have her wait at the jetty.", "In draft 3, make the ending quieter.", "On the latest draft, make the ending quieter.",
    "For the story, make the ending quieter.", "In story draft 3, add a heron at dawn.", "In the third story draft, end it at the door.", "For this draft, make the ending quieter."]) {
    const got = typedStory(text);
    assert.ok(got.value?.kind === "revise-story", `${text} -> ${JSON.stringify(got).slice(0, 160)}`);
  }
  assert.ok(!revisesStory(typedStory("For this draft, make the ending quieter.", null)), "this draft is the story's only while its card is bound");
  for (const text of ["Draft 1 of the poster: make the title bigger.", "On draft 1 of the poster, make the title bigger.", "Use the latest draft.", "Take the first draft."])
    assert.ok(!revisesStory(typedStory(text)), text);
});
