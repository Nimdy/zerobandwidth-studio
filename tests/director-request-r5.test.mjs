/**
 * ROUND 5 (I1–I9): ONE INTERPRETATION OF A REQUEST, FROM THE ROUTE TO THE OWNER'S OBJECT AND THE REPLY.
 *
 * G1 (scope, target, version): a scope header with no preposition ("Draft 2 - add …", "Shot list - version 2 - make …",
 * "Film Notes (v3): …"), number words and ordinals ("draft two", "the third shot list"), and several scope phrases in one
 * turn ("On the story, draft 3: …") are read by `directorRequestHead` once; versions resolve against the records that
 * exist; two records or two versions ask one question and start nothing; and the owner's command (the planning job's base
 * version, the story command's binding) and its reply carry the record and version the head bound.
 * G2 (one change vocabulary; Editor routing): a change verb the route's change label reads also reaches the correction ask
 * and the Editor's reader; a typed imperative on one of the cut's own tracks in the Editor reaches the Editor; partial track
 * names resolve against the cut's actual tracks, and words fitting two tracks are asked about.
 * G3 (preservation): constraints the head reads reach the Editor's protection check and are enforced on the produced
 * proposal; an unresolved one is said as such, never claimed as kept.
 * Route turns run through the real route on an isolated store, the brain a fixture at its HTTP boundary; owners' objects are
 * read where they are produced (the planning queue's arguments, the story writer's call, the Editor's card).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { planningSha, planningJsonValue } = await import("@/lib/projects/planning/staleness");
const conversation = await import("@/lib/director/project-conversation-server");
const { directorRequestHead, directorRequestConflictWords } = await import("@/lib/director/request-head");
const { directorCorrectionAsked, directorCorrectionTarget } = await import("@/lib/director/correction-target");
const { directorQuestionRoute } = await import("@/lib/director/question-route");
const { directorEditorEntry } = await import("@/lib/director/message-intent");
const { DIRECTOR_CHANGE_WORDS } = await import("@/lib/director/change-vocabulary");
const request = await import("@/lib/director/edit-sequence-request");
const story = await import("@/lib/director/story-development-server");
const store = await import("@/lib/projects/store");
const authority = await import("@/lib/projects/edit-sequence-authority");
const artifactStore = await import("@/lib/projects/planning/artifact-store");
const { filmNotesStageDefinition } = await import("@/lib/projects/planning/stages/film-notes");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { appendDirectorMessage, readDirectorMessages } = await import("@/lib/projects/director");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

const product = (...lists) => lists.reduce((rows, list) => rows.flatMap(row => list.map(item => [...row, item])), [[]]);
const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const outcome = fn => { try { return { value: fn() }; } catch (error) { return { status: error.status, message: error.message }; } };
const key = target => !target ? null : target.kind === "stage" ? `stage:${target.stage}` : target.kind === "draft" ? `draft:${target.story}` : `${target.kind}:${target.index ?? ""}`;
const versionOf = head => head.version ? `${head.version.select.by}:${head.version.select.version ?? head.version.select.status ?? head.version.select.which}` : null;

/* ── G1, pure: the head ─────────────────────────────────────────────────────────────────────────────────────────────── */
/** [prepositional form, header forms, the record and version they all name]. */
const SCOPES = [
  ["For story draft 2,", ["Story draft 2 -", "Story draft 2:", "Story draft two -", "Story draft (version 2):", "Story draft (v2) -", "Story draft 2,", "The second story draft:"], "draft:true", "number:2"],
  ["For draft 2,", ["Draft 2 -", "Draft two:", "Draft 2,", "Draft #2 -", "The second draft -", "Draft (v2):"], "draft:false", "number:2"],
  ["On Film Notes version 3,", ["Film Notes (v3):", "Film Notes - version 3 -", "The notes (version three):", "Film Notes version three -", "The third notes version:", "Film Notes, version 3:"], "stage:film-notes", "number:3"],
  ["In version 2 of the shot list,", ["Shot list - version 2 -", "Shot list (v2):", "The second shot list:", "Shot list version two -", "The shot list, v2:"], "stage:film-shots", "number:2"],
  ["In version 3 of the angles plan,", ["The angles plan version 3:", "Angles plan - version 3 -"], "stage:film-design-angles", "number:3"],
];
const REQUESTS = ["make the ending quieter", "add a heron at dawn", "have her wait at the jetty", "fix the opening so the boats pass first"];
const COURTESY = ["", "please ", "could you "];

test("I1/I2: a scope header with no preposition, number words and ordinals bind the record and version the prepositional form binds", () => {
  const misses = [];
  let count = 0;
  for (const [prepositional, headers, record, version] of SCOPES) for (const [header, courtesy, ask] of product(headers, COURTESY, REQUESTS)) {
    const text = `${header} ${courtesy}${ask}.`, head = directorRequestHead(text), base = directorRequestHead(`${prepositional} ${courtesy}${ask}.`);
    count++;
    const why = [];
    if (key(head.target) !== record) why.push(`target ${JSON.stringify(head.target)}`);
    if (versionOf(head) !== version) why.push(`version ${versionOf(head)}`);
    if (head.conflict) why.push(`conflict ${JSON.stringify(head.conflict)}`);
    if (head.request !== base.request) why.push(`request “${head.request}” vs “${base.request}”`);
    if (key(base.target) !== record || versionOf(base) !== version) why.push(`(the prepositional form reads ${key(base.target)} ${versionOf(base)})`);
    if (why.length) misses.push(`${text} -> ${why.join("; ")}`);
  }
  assert.ok(count >= 300, `${count} turns`);
  assert.deepEqual(misses.slice(0, 12), [], `${misses.length} of ${count}`);
  /* "plan version 2": the waiting planning record's version, as a bare version is. */
  for (const text of ["Plan version 2 - make Shot 3 wide.", "In the plan version 2, make Shot 3 wide."]) {
    const head = directorRequestHead(text);
    assert.deepEqual([head.target, versionOf(head), head.request], [null, "number:2", "make Shot 3 wide."], text);
  }
});

test("I3: complementary scopes combine; two records or two versions are one conflict naming both; a question or a non-record is none", () => {
  const combine = [["On the story, draft 3: add a heron at dawn.", "draft:true", "number:3"], ["Film Notes, version 3: fix the ending.", "stage:film-notes", "number:3"],
    ["Shot list - version 2 - make Shot 3 wide.", "stage:film-shots", "number:2"], ["For the shot list, version two: make Shot 3 wide.", "stage:film-shots", "number:2"],
    ["Story - draft 2 - have her wait.", "draft:true", "number:2"], ["On Film Notes version 3, draft 3: fix the ending.", "stage:film-notes", "number:3"]];
  for (const [text, record, version] of combine) {
    const head = directorRequestHead(text);
    assert.deepEqual([key(head.target), versionOf(head), head.conflict], [record, version, null], text);
  }
  const conflicts = [["On the Film Notes, shot list version 2: make Shot 3 wide.", "records", ["the Film Notes", "shot list version 2"]],
    ["Story draft 2 - the Film Notes: add a heron.", "records", ["Story draft 2", "the Film Notes"]],
    ["Draft 2, draft 3: add a heron at dawn.", "versions", ["Draft 2", "draft 3"]], ["Film Notes version 2 - version 3 - fix the ending.", "versions", ["Film Notes version 2", "version 3"]],
    ["For story draft 1, the third draft: have her wait.", "versions", ["story draft 1", "the third draft"]]];
  for (const [text, kind, alternatives] of conflicts) {
    const head = directorRequestHead(text), words = directorRequestConflictWords(text);
    assert.equal(head.conflict?.kind, kind, text);
    assert.deepEqual(head.conflict.alternatives, alternatives, text);
    for (const alternative of alternatives) assert.ok(words.includes(`“${alternative}”`), `${text}: ${words}`);
    assert.match(words, /Nothing was queued or changed\. Which (?:one|version) do you mean\?$/);
  }
  /* A question keeps every word and asks nothing back; words that only look like headers are the artist's. */
  for (const text of ["Draft 2, draft 3: which one is better?", "On the Film Notes, shot list version 2: was Shot 3 wide?", "Note: keep it short.", "Look: she should turn left.",
    "The ending: make it warmer.", "Draft 1 of the poster: make the title bigger.", "Shot 3, she should turn.", "Version 2 of the song: louder.", "In the rain, make her run.",
    "Note: the rain should be heavier.", "Idea: the rain should be heavier.", "Cut: the gull goes."]) {
    const head = directorRequestHead(text);
    assert.equal(head.conflict, null, text);
    if (!/\?$/.test(text)) assert.deepEqual([head.scopes.length, head.target], [0, null], text);
  }
});

/* ── G1, through the planning owner and the route: Film Notes v1 superseded, v2 accepted, v3 drafted and waiting ──── */
const work = projectId => Object.fromEntries(["planning_jobs", "planning_artifacts", "cockpit_jobs", "room_passes"].map(table =>
  [table, Number(cockpitDb().prepare(`SELECT count(*) AS n FROM ${table} WHERE project_id = ?`).get(projectId).n)]));
function offline(context) {
  const seen = [];
  context.mock.method(globalThis, "fetch", async url => {
    seen.push(String(url));
    if (String(url).startsWith("http://127.0.0.1:8188/")) return new Response("unavailable", { status: 503 });
    throw new TypeError("fetch failed");
  });
  return seen;
}
async function notesFilm() {
  const created = await store.createProject({ name: `Round 5 notes ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth walks slowly across the Old Stone Bridge at night. She stops beside the iron lamp while small wooden boats pass below." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"],
    dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const input = { projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain", model: "fixture-planner",
    inputs: await filmNotesStageDefinition.inputs(project, ""), content: reading };
  const v1 = artifactStore.acceptPlanningArtifact(project.id, "film.notes", artifactStore.createPlanningDraft(input).id, { decidedBy: "fixture-artist" }).artifact;
  const v2 = artifactStore.acceptPlanningArtifact(project.id, "film.notes", artifactStore.createPlanningDraft(input).id, { decidedBy: "fixture-artist" }).artifact;
  const v3 = artifactStore.createPlanningDraft(input);
  const shown = await conversation.readDirectorConversation(await store.getProjectReadOnly(created.id));
  assert.equal(shown.question?.binding.artifactId, v3.id, "precondition: Notes version 3 is the question waiting");
  return { id: project.id, project: await store.getProjectReadOnly(created.id), v1, v2, v3, shown, reply: shown.question.binding.messageId, context: { params: Promise.resolve({ projectId: project.id }) } };
}
/** The planning owner's queue, stubbed at its seam: what a correction would queue, and for which base version. */
async function queuedFor(f, text) {
  const command = conversation.typedDirectorPlanningCommand(text, f.shown, f.reply, { project: f.project, shotId: null });
  const queued = [], deps = { correct: async (...args) => { queued.push(args); return { body: { planningJobId: "job-fixture" } }; },
    accept: async () => { throw new Error("nothing is accepted here"); }, table: async () => { throw new Error("no continuation here"); } };
  const result = await conversation.executeDirectorPlanningCommand(f.id, f.shown, command, deps);
  return { command, queued, result };
}
const routeTurn = async (f, text) => {
  const response = await POST(post({ text, shotId: null, requestId: `r5-${randomUUID()}`, replyToMessageId: f.reply }), f.context);
  return { status: response.status, body: await response.json() };
};

test("I4/I5: header, parenthetical and number-word scopes on the waiting Notes enter bound to version 3, and the queued job revises exactly that version", async () => {
  const f = await notesFilm();
  for (const text of ["Film Notes (v3): fix the ending so the boats pass first.", "Film Notes - version three - fix the ending so the boats pass first.",
    "The notes (version 3): please fix the ending so the boats pass first.", "On the Film Notes, version 3: fix the ending so the boats pass first."]) {
    const command0 = outcome(() => conversation.typedDirectorPlanningCommand(text, f.shown, f.reply, { project: f.project, shotId: null }));
    assert.equal(command0.value?.kind, "request-correction", `${text}: ${JSON.stringify(command0).slice(0, 300)}`);
    const { command, queued, result } = await queuedFor(f, text);
    assert.equal(command.binding.artifactVersion, 3, text);
    assert.equal(command.note, text, `${text}: the artist's words, whole`);
    assert.deepEqual(queued, [[f.id, "film-notes", { key: "", note: text, fresh: true, baseArtifactId: f.v3.id }]], text);
    assert.match(result.text, /It revises version 3/, text);
  }
});

test("I3/I4/I5 through the route: two versions, a missing version and another record's version each ask once, naming the records, and start nothing", async context => {
  const seen = offline(context), f = await notesFilm(), before = work(f.id);
  const cases = [
    /* Two versions of one record. */
    ["Film Notes version 2 - version 3 - fix the ending so the boats pass first.", [/two versions: “Film Notes version 2” and “version 3”/, /Which version do you mean\?/]],
    /* A version that does not exist: the clarification lists the ones that do, never another version. */
    ["Film Notes (v7): fix the ending so the boats pass first.", [/“v7” \(version 7\), which matches no recorded version/, /version 1 \(superseded\), version 2 \(accepted\) and version 3 \(draft\)/]],
    ["Film Notes version seven - fix the ending so the boats pass first.", [/matches no recorded version/, /version 3 \(draft\)/]],
    /* The scope's version is the scope's record's, never the waiting Notes' (I5). */
    ["Shot list - version 2 - fix Shot 3 so it is wide.", [/Shot list version 2/]],
  ];
  for (const [text, patterns] of cases) {
    const { status, body } = await routeTurn(f, text), reply = body.assistantMessage.text;
    assert.equal(status, 409, `${text}: ${reply}`);
    for (const pattern of patterns) assert.match(reply, pattern, text);
    assert.match(reply, /Nothing was queued or changed/, text);
    assert.doesNotMatch(reply, /Film notes version 2 \(accepted\), but the question waiting/, `${text}: the scope's version was given to the Notes`);
    assert.equal(body.operation, undefined, text);
    assert.deepEqual(work(f.id), before, `${text}: no planning job, version, GPU job or Room pass`);
  }
  assert.ok(!seen.some(url => url.startsWith("http://brain.test/")), "no model was called");
  const after = await conversation.readDirectorConversation(await store.getProjectReadOnly(f.id));
  assert.equal(after.question.binding.messageId, f.reply, "the same question still waits");
});

/* ── G1, the story owner: drafts 1–3, draft 3 waiting ─────────────────────────────────────────────────────────────── */
async function storyDrafts() {
  const created = await store.createProject({ name: `Round 5 drafts ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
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
  return { project, reading, context: { project, messages, state: null }, route: { params: Promise.resolve({ projectId: p.id }) } };
}

test("I1–I5 story: header and number-word scopes revise the waiting draft with the words whole; another, missing or conflicting draft asks; the writer sees only the admitted one", async context => {
  const s = await storyDrafts(), bound = s.reading.proposal.binding;
  const typed = text => outcome(() => story.typedDirectorStoryCommand(text, s.reading, bound.messageId, s.context));
  for (const text of ["Draft 3 - add a heron at dawn.", "Draft three: add a heron at dawn.", "Story draft (version 3) - have her wait at the jetty.", "On the story, draft 3: add a heron at dawn.",
    "The third draft - please make the ending quieter.", "Story draft (v3): end it at the door."]) {
    assert.deepEqual(typed(text).value, { kind: "revise-story", binding: bound, note: text }, text);
  }
  for (const [text, pattern] of [["Draft two: add a heron at dawn.", /story draft 2 \(earlier\)/], ["Draft 2 - add a heron at dawn.", /story draft 2 \(earlier\)/],
    ["Story draft (version 5) - add a heron.", /which matches no recorded version.*draft 1 \(earlier\), draft 2 \(earlier\) and draft 3 \(waiting\)/],
    ["Draft 2, draft 3: add a heron at dawn.", /two versions: “Draft 2” and “draft 3”/]]) {
    const got = typed(text);
    assert.equal(got.status, 409, `${text}: ${JSON.stringify(got)}`);
    assert.match(got.message, pattern, text);
    assert.match(got.message, /Nothing was queued or changed/, text);
  }
  /* Not a story revision: a draft of something else, a question with a draft header, a heading that is no record. */
  for (const text of ["Draft 1 of the poster: make the title bigger.", "Draft 3: what does the jetty mean to her?", "Note: make the ending quieter."]) {
    assert.ok(typed(text).value?.kind !== "revise-story" && typed(text).status !== 409, text);
  }
  /* The writer is reached for the admitted draft only (its binding is the one the head bound). */
  const calls = [];
  const deps = { brain: async (messages) => { calls.push(messages); throw new Error("stub writer: admitted"); }, queue: async () => { throw new Error("a revision never queues planning"); }, selectModel: async () => null };
  const run = note => story.executeDirectorStoryCommand({ projectId: s.project.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "revise-story", binding: bound, note } }, deps);
  await assert.rejects(run("Draft two: add a heron at dawn."), error => error.status === 409 && /story draft 2 \(earlier\)/.test(error.message));
  assert.equal(calls.length, 0, "no writer for another draft");
  await assert.rejects(run("Draft 3 - add a heron at dawn."), error => !/Nothing was queued or changed/.test(error.message));
  assert.equal(calls.length, 1, "the waiting draft reached its writer");
  assert.ok(JSON.stringify(calls[0]).includes("add a heron at dawn"), "with the artist's words");
  /* Through the route: the conflict asks and nothing is drafted or adopted. */
  const seen = offline(context);
  const response = await POST(post({ text: "Draft 2, draft 3: add a heron at dawn.", shotId: null, requestId: `r5-${randomUUID()}`, replyToMessageId: bound.messageId }), s.route);
  const body = await response.json();
  assert.equal(response.status, 409, body.assistantMessage?.text);
  assert.match(body.assistantMessage.text, /two versions: “Draft 2” and “draft 3”/);
  assert.ok(!seen.some(url => url.startsWith("http://brain.test/")), "no model was called");
  assert.equal((await story.readDirectorStory(await store.getProjectReadOnly(s.project.id), await readDirectorMessages(s.project.id, 1000))).proposal.binding.revision, 3, "no new draft");
});

/* ── G2: one change vocabulary ─────────────────────────────────────────────────────────────────────────────────────── */
test("I6: every change verb the route's change label reads reaches the correction ask with the same target; production and navigation verbs stay theirs", () => {
  const NOT_CORRECTIONS = new Set(["rerender", "regenerate", "undo", "try"]);
  const misses = [];
  for (const verb of DIRECTOR_CHANGE_WORDS) {
    const text = `${verb[0].toUpperCase()}${verb.slice(1)} the harbour scene in the Film Notes so the boats open it.`;
    const route = directorQuestionRoute(text, { film: true }), ask = directorCorrectionAsked(text);
    if (route.act !== "request") misses.push(`${text}: route ${route.act}`);
    if (NOT_CORRECTIONS.has(verb)) { if (ask) misses.push(`${text}: a ${verb} read as a correction`); continue; }
    const targets = ask ? directorCorrectionTarget(ask, "film-notes", { text }) : [];
    if (!ask || targets.length !== 1 || targets[0].stage !== "film-notes") misses.push(`${text}: ask ${JSON.stringify(ask)} targets ${JSON.stringify(targets)}`);
  }
  assert.ok(DIRECTOR_CHANGE_WORDS.length >= 30);
  assert.deepEqual(misses, []);
  /* The Editor's reader reads the same verbs: synonyms of its operations are checked as those operations. */
  const cut = harbour();
  assert.deepEqual(request.directorEditRequestReading("Tighten shot 2 by one second.", cut).clauses.map(row => row.effects), [["shorter"]]);
  assert.deepEqual(request.directorEditRequestReading("Switch shots 2 and 3.", cut).clauses.map(row => row.effects), [["move"]]);
  assert.deepEqual(request.directorEditRequestReading("Set the whole wave bed to 25%.", cut).clauses.map(row => [row.effects, row.target]), [[["level"], { kind: "tracks", trackIds: ["a4"] }]]);
});

test("I6 through the planning owner: a shared-vocabulary verb on the waiting Notes enters bound to it; the cut's, creative and production words do not", async () => {
  const f = await notesFilm();
  for (const text of ["Move the harbour scene first in the Film Notes so the boats open it.", "Rewrite the Film Notes so the boats open it.", "In Film Notes version 3, swap the bridge and the lamp scenes so the lamp comes first.",
    "Add a heron to the Film Notes so the dawn feels alive."]) {
    const { command, queued } = await queuedFor(f, text);
    assert.equal(command?.kind, "request-correction", text);
    assert.equal(queued[0]?.[2].baseArtifactId, f.v3.id, text);
  }
  /* The cut's, creative and production words keep their own paths: no correction, and no question from this parser. */
  for (const text of ["Make the ending warmer.", "Move shot 3 to the end.", "Try a warmer ending.", "Add a heron at dawn.", "Swap shots 2 and 3."]) {
    const got = outcome(() => conversation.typedDirectorPlanningCommand(text, f.shown, f.reply, { project: f.project, shotId: null }));
    assert.deepEqual(got, { value: null }, text);
  }
  const bare = outcome(() => conversation.typedDirectorPlanningCommand("Move the notes.", f.shown, f.reply, { project: f.project, shotId: null }));
  assert.notEqual(bare.value?.kind, "request-correction", "a record named with nothing to change is no correction");
});

/* ── G2/G3: the Editor, through the route ──────────────────────────────────────────────────────────────────────────── */
const uid = (kind, n) => `${kind}${n}a0c-0000-4000-8000-00000000000${n}`;
const video = n => ({ id: uid("5ce0", n), shotId: `shot-${n}`, kind: "video", label: `Shot ${n} · Scene ${n}`, hasAudio: false,
  ref: { filename: `source${n}.mp4`, subfolder: "video", type: "output" }, clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const audio = (id, label) => ({ id, shotId: null, kind: "audio", label, hasAudio: true, ref: { filename: `${id}.wav`, subfolder: "audio", type: "output" },
  clipRunId: null, sha256: "c".repeat(64), byteLength: 100, frameCount: 30 * 48000, fpsNumerator: 48000, fpsDenominator: 1 });
const track = (id, kind, order, label) => ({ id, kind, order, label, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame, outFrame) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 });
/** Three 5 s Shots; the theme on Music; surf on Wave Bed; optionally two rain tracks. */
function harbour({ rain = false } = {}) {
  return { version: 1, id: "5e900000-0000-4000-8000-000000000002", name: "Harbour", fps: 24, width: 1920, height: 1080,
    sources: [video(1), video(2), video(3), audio("theme", "Harbour Theme"), audio("surf", "Surf"), ...(rain ? [audio("rainbed", "Rain"), audio("drops", "Drops")] : [])],
    tracks: [track("v1", "video", 0, "V1 · Picture"), track("a2", "audio", 1, "A2 · Music"), track("a4", "audio", 3, "A4 · Wave Bed"),
      ...(rain ? [track("a5", "audio", 4, "A5 · Rain Bed"), track("a6", "audio", 5, "A6 · Rain Drops")] : [])],
    instances: [1, 2, 3].map(n => clip(uid("1a70", n), uid("5ce0", n), "v1", (n - 1) * 120, 120))
      .concat([clip("theme1", "theme", "a2", 0, 720000), clip("surf1", "surf", "a4", 0, 720000), ...(rain ? [clip("rain1", "rainbed", "a5", 0, 720000), clip("drops1", "drops", "a6", 0, 720000)] : [])]) };
}
function brain(context) {
  const seen = { completions: [], answer: null };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: seen.answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
async function editorFilm(context, sequence = harbour()) {
  const seen = brain(context);
  const project = await store.createProject({ name: `Round 5 editor ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  await store.commitProjectEditSequence({ projectId: project.id, expected: authority.projectEditSequenceExpected(project), requestId: randomUUID(), payloadSha256: "a".repeat(64),
    change: { action: "create", sequence }, recheckBytes: async () => {} });
  const ctx = { params: Promise.resolve({ projectId: project.id }) };
  const editorContext = async () => { const now = await store.getProjectReadOnly(project.id);
    return { version: 1, sequenceId: sequence.id, revision: now.editor.revision, entryId: now.editor.cursor, expected: authority.projectEditSequenceExpected(now), frame: 0, selectedInstanceId: null, sourceSelection: null }; };
  const say = async (text, commands, { inEditor = true } = {}) => {
    seen.answer = JSON.stringify({ reply: "Here is the edit.", commands });
    const before = seen.completions.length;
    const response = await POST(post({ requestId: `r5-${randomUUID()}`, text, ...(inEditor ? { editorContext: await editorContext() } : {}) }), ctx);
    const body = await response.json();
    return { status: response.status, body, text: body.assistantMessage?.text ?? body.error, card: body.assistantMessage?.conversation?.editSequenceReview ?? null, calls: seen.completions.length - before };
  };
  return { project, say };
}
const frames = value => ({ value, unit: "frames" });
const gain = (instanceId, value) => ({ kind: "update", instanceId, patch: { gain: value } });
const fadeIn3 = { kind: "update", instanceId: uid("1a70", 3), patch: { fadeIn: frames(24) } };

test("I7: 'Set the whole wave bed to 25%.' typed in the Editor reaches the Editor's proposal; its check reads the wave bed's level; out of the Editor it is not an edit", async context => {
  const f = await editorFilm(context);
  const right = await f.say("Set the whole wave bed to 25%.", [gain("surf1", 0.25)]);
  assert.equal(right.calls, 1, `one Editor proposal call: ${right.text}`);
  assert.ok(right.card, right.text);
  assert.match(right.text, /^Proposed edit:/);
  const wrong = await f.say("Set the whole wave bed to 25%.", [gain("theme1", 0.25)]);
  assert.equal(wrong.card, null, "a draft that changes the Music, not the wave bed, is not offered");
  assert.match(wrong.text, /“Set the whole wave bed to 25%”/);
  /* The entry decision, pure: in the Editor with the cut's tracks it enters; without them, and for a question or another record, it does not. */
  const cut = harbour(), words = "Set the whole wave bed to 25%.";
  assert.deepEqual([directorEditorEntry(words, { film: true }, cut).decision, directorEditorEntry(words, { film: true }, cut).explicit], ["enter", true]);
  assert.equal(directorEditorEntry(words, { film: true }, null).decision, "decline");
  for (const text of ["What level is the wave bed at?", "Set the mood to melancholy.", "On Film shots version 2, set shot 3 to a wide.", "Maybe set the wave bed to 25%?", "Set the whole wave bed and her coat to blue."])
    assert.notEqual(directorEditorEntry(text, { film: true }, cut).decision === "enter" && directorEditorEntry(text, { film: true }, cut).explicit, true, text);
});

test("I8: partial and plural track names resolve against the cut's own tracks; words fitting two tracks get one question and no model", async context => {
  const cut = harbour({ rain: true }), names = text => request.directorEditTrackMentions(text, cut.tracks).map(row => [row.words, row.trackIds]);
  assert.deepEqual(names("leave the waves as they are"), [["the waves", ["a4"]]]);
  assert.deepEqual(names("turn the whole wave bed down"), [["the whole wave bed", ["a4"]]]);
  assert.deepEqual(names("lower the rain bed and the music"), [["the rain bed", ["a5"]], ["the music", ["a2"]]]);
  assert.deepEqual(names("lower the rain"), [["the rain", ["a5", "a6"]]]);
  assert.deepEqual(names("the sound of the picture"), [], "generic words name no track");
  const f = await editorFilm(context, cut);
  const ambiguous = await f.say("Lower the rain by half.", [gain("rain1", 0.5)]);
  assert.equal(ambiguous.calls, 0, "no model for an ambiguous track");
  assert.equal(ambiguous.card, null);
  assert.match(ambiguous.text, /^“the rain” could be A5 · Rain Bed or A6 · Rain Drops\. Which track do you mean\?/);
  assert.match(ambiguous.text, /No edit proposal was created and no change was saved\./);
  const named = await f.say("Lower the rain bed by half.", [gain("rain1", 0.5)]);
  assert.equal(named.calls, 1);
  assert.ok(named.card, named.text);
  const plural = await f.say("Lower the waves by half.", [gain("theme1", 0.5)]);
  assert.equal(plural.card, null, "“the waves” is the Wave Bed: a draft lowering the Music is not offered");
});

test("I9: constraints in the turn reach the protection check and are enforced on the produced proposal; an unresolved one is said, never claimed", async context => {
  const f = await editorFilm(context), words = "Fade in shot 3 over a second, but leave the music and the waves exactly as they are.";
  /* E4E-11: the waves are the Wave Bed; a draft that lowers it is refused, naming what it would change. */
  const lowers = await f.say(words, [fadeIn3, gain("surf1", 0.5)]);
  assert.equal(lowers.card, null, lowers.text);
  assert.match(lowers.text, /“leave the music and the waves exactly as they are”: this proposal changes the sound those words keep: .*A4 · Wave Bed/);
  assert.ok((await f.say(words, [fadeIn3])).card, "the fade alone is offered");
  /* A bare "keep the music" (no "as it is"): read from the head's constraint and enforced. */
  const kept = await f.say("Fade in shot 3 over a second and keep the music.", [fadeIn3, gain("theme1", 0.5)]);
  assert.equal(kept.card, null, kept.text);
  assert.match(kept.text, /“keep the music”: this proposal changes the sound those words keep/);
  /* Unresolved: said before the proposal, never as kept. */
  const rain = await f.say("Fade in shot 3 over a second, but keep the rain.", [fadeIn3]);
  assert.ok(rain.card, rain.text);
  assert.match(rain.text, /^Not resolved: “keep the rain”: no sound clip or track of this sequence is called “rain”, so those words keep nothing here/);
  const gulls = await f.say("Fade in shot 3 over a second, but leave the music and the gulls as they are.", [fadeIn3, gain("theme1", 0.5)]);
  assert.equal(gulls.card, null, "the music is still kept");
  const gullsOnly = await f.say("Fade in shot 3 over a second, but leave the music and the gulls as they are.", [fadeIn3]);
  assert.match(gullsOnly.text, /^Not resolved: “leave the music and the gulls as they are”: no sound clip or track of this sequence is called “gulls”/);
  assert.match(gullsOnly.text, /called “gulls”, so those words keep nothing here/);
});

/* ── review of the integration (2026-11-28): a record named at the end, and "cut" the verb on a record ─────────────── */
test("review: a record named in a trailing phrase is the request's target, as the scoped form's is; comparisons and plain creative words name none", () => {
  const REQUESTS = [["add a heron at dawn", "to"], ["move the lamp earlier", "in"], ["cut the line about the lake", "from"], ["make the harbour darker", "in"], ["swap the bridge and the lamp", "in"]];
  const RECORDS = [["the notes", "stage:film-notes"], ["the Film Notes", "stage:film-notes"], ["the shot list", "stage:film-shots"], ["the story", "draft:true"], ["draft 2", "draft:false"]];
  const misses = [];
  for (const [[ask, prep], [record, expected], courtesy] of product(REQUESTS, RECORDS, ["", "please ", "can we "])) {
    const text = `${courtesy}${ask} ${prep} ${record}.`, head = directorRequestHead(text), scoped = directorRequestHead(`On ${record}, ${courtesy}${ask}.`);
    if (key(head.target) !== expected || key(scoped.target) !== expected || !head.trailing || versionOf(head) !== versionOf(scoped)) misses.push(`${text} -> ${key(head.target)} ${versionOf(head)} (scoped ${key(scoped.target)} ${versionOf(scoped)})`);
    /* The words stay in the clause; a stated version at the end is the existing tail scope, removed as before. */
    if (!/\d/.test(record) && head.clause !== text) misses.push(`${text}: the words were cut`);
  }
  assert.deepEqual(misses, []);
  for (const text of ["Add a heron at dawn.", "Make her laugh like she did in the first draft.", "Put the lamp in the scene.", "Move the boat to the jetty.", "Fade out the music in the cut.",
    "Make it darker in the morning.", "What changed in the notes?", "Add a heron to the poster."]) assert.equal(directorRequestHead(text).target?.kind === "stage" || directorRequestHead(text).target?.kind === "draft", false, text);
  /* "cut" the verb on a record is no subject "cut"; the cut as a noun and "cut shot 3" are. */
  for (const text of ["can we cut the line about the lake from the notes", "Cut the second paragraph of the story.", "Cut the harbour scene from the shot list."])
    assert.ok(!directorQuestionRoute(text, { film: true }).subjects.includes("cut"), text);
  for (const text of ["Cut shot 3.", "Trim the cut by two seconds.", "Cut the last two seconds of shot 3 in the cut.", "What is in the cut?"])
    assert.ok(directorQuestionRoute(text, { film: true }).subjects.includes("cut"), text);
});

test("review, through the route: a trailing record and 'cut' the verb reach the record's owner bound to its waiting version; no record stays chat", async context => {
  const f = await notesFilm();
  for (const text of ["Add a heron at dawn to the notes.", "Move the lamp earlier in the notes.", "can we cut the line about the lake from the notes"]) {
    const { command, queued, result } = await queuedFor(f, text);
    assert.equal(command?.kind, "request-correction", text);
    assert.equal(command.binding.artifactVersion, 3, text);
    assert.equal(queued[0]?.[2].baseArtifactId, f.v3.id, text);
    assert.match(result.text, /It revises version 3/, text);
  }
  /* Another record named at the end: one precise answer about it, nothing queued. */
  const shots = outcome(() => conversation.typedDirectorPlanningCommand("Add a heron at dawn to the shot list.", f.shown, f.reply, { project: f.project, shotId: null }));
  assert.equal(shots.status, 409);
  assert.match(shots.message, /Film shots/);
  assert.doesNotMatch(shots.message, /Film notes version/);
  assert.deepEqual(outcome(() => conversation.typedDirectorPlanningCommand("Add a heron at dawn.", f.shown, f.reply, { project: f.project, shotId: null })), { value: null });
  /* The real route: the cut verb on the notes reaches the planning owner (a job queued for version 3), never "no cut yet". */
  offline(context);
  const before = work(f.id);
  const { status, body } = await routeTurn(f, "can we cut the line about the lake from the notes");
  assert.doesNotMatch(body.assistantMessage.text, /no cut yet/, body.assistantMessage.text);
  assert.equal(status, 200, body.assistantMessage.text);
  assert.equal(body.operation?.command?.kind ?? body.operation?.kind ?? "request-correction", "request-correction");
  assert.match(body.assistantMessage.text, /version 3/, body.assistantMessage.text);
  assert.equal(work(f.id).planning_jobs, before.planning_jobs + 1, "one planning job queued");
  /* Asked as a question, it reaches the question route: its subject is the notes, never the cut. */
  for (const text of ["Can we cut the line about the lake from the notes?", "Should I cut the second paragraph of the story?"]) {
    const asked = await routeTurn(f, text);
    assert.doesNotMatch(asked.body.assistantMessage?.text ?? asked.body.error, /no cut yet|Editor sequence/, text);
  }
});

test("review, story: 'cut' and a trailing story or draft reach the story owner bound to the waiting draft; the route never answers about the cut", async context => {
  const s = await storyDrafts(), bound = s.reading.proposal.binding;
  const typed = text => outcome(() => story.typedDirectorStoryCommand(text, s.reading, bound.messageId, s.context));
  for (const text of ["Cut the second paragraph of the story.", "Add a heron at dawn to the story.", "Move the jetty scene earlier in draft 3."])
    assert.deepEqual(typed(text).value, { kind: "revise-story", binding: bound, note: text }, text);
  assert.match(typed("Add a heron at dawn to draft 2.").message ?? "", /story draft 2 \(earlier\)/);
  for (const text of ["Add a heron at dawn.", "Make her laugh like she did in the first draft."]) assert.notEqual(typed(text).value?.kind, "revise-story", text);
  const seen = offline(context);
  const response = await POST(post({ text: "Cut the second paragraph of the story.", shotId: null, requestId: `r5-${randomUUID()}`, replyToMessageId: bound.messageId }), s.route);
  const body = await response.json();
  assert.doesNotMatch(body.assistantMessage.text, /no cut yet|Editor sequence/, body.assistantMessage.text);
  assert.ok(seen.some(url => url.startsWith("http://brain.test/")), "the story writer was asked (its model is offline here)");
});

/* ── recheck (2026-11-28): a plural header with no determiner; a polite question naming a record ─────────────────────── */
test("recheck: 'Notes: …' and polite questions naming a record reach the record's owner on the route; headings and genuine questions do not", async context => {
  for (const [text, stage] of [["Notes: cut the line about the lake.", "film-notes"], ["Shot list: make Shot 4 wide.", "film-shots"], ["Scenes: move the bridge first.", "film-scenes"]])
    assert.equal(directorRequestHead(text).target?.stage, stage, text);
  for (const text of ["Note: cut the line about the lake.", "Look: make Shot 4 wide.", "Idea: make the lake colder."]) assert.equal(directorRequestHead(text).target, null, text);
  for (const text of ["Could you set the lamp to blue in the notes?", "In the notes, can we cut the line about the lake?", "Regarding the notes (v2), can we cut the line about the lake?"]) {
    const head = directorRequestHead(text);
    assert.deepEqual([head.asking, head.target?.stage], [false, "film-notes"], text);
  }
  for (const text of ["In the notes, what does the lake mean?", "Can we talk about the notes?", "Could you explain the notes?"]) assert.equal(directorRequestHead(text).asking, true, text);
  offline(context);
  const f = await notesFilm();
  for (const text of ["Notes: cut the line about the lake.", "Could you set the lamp to blue in the notes?", "In the notes, can we cut the line about the lake?"]) {
    const before = work(f.id), { status, body } = await routeTurn(f, text);
    assert.equal(status, 200, `${text}: ${body.assistantMessage?.text}`);
    assert.match(body.assistantMessage.text, /version 3/, text);
    assert.equal(work(f.id).planning_jobs, before.planning_jobs + 1, `${text}: one job queued for the notes`);
  }
  for (const [text, pattern] of [["Regarding the notes (v2), can we cut the line about the lake?", /version 2 \(accepted\), but the question waiting is Film notes version 3/],
    ["Shot list: make Shot 4 wide.", /Film shots/]]) {
    const before = work(f.id), { status, body } = await routeTurn(f, text);
    assert.equal(status, 409, `${text}: ${body.assistantMessage?.text}`);
    assert.match(body.assistantMessage.text, pattern, text);
    assert.deepEqual(work(f.id), before, `${text}: nothing queued`);
  }
  for (const text of ["In the notes, what does the lake mean?", "Note: cut the line about the lake."]) {
    const before = work(f.id), { body } = await routeTurn(f, text);
    assert.deepEqual(work(f.id), before, `${text}: nothing queued (${body.assistantMessage?.text})`);
  }
});
