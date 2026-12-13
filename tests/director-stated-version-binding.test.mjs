/**
 * THE VERSION THE ARTIST'S WORDS NAME IS RESOLVED BEFORE A VERSIONED COMMAND IS ADMITTED (shared repair S2, 2026-11-26).
 *
 * C2's cell c2-24 (development regression): Film H, Film Notes version 2 accepted and version 3 drafted and waiting. The
 * artist typed "Revise the notes version I accepted, not the new draft - the boats should pass before she reaches the
 * lamp." The composer sends the waiting question's binding with every typed turn (`components/director-chat.tsx`), so the
 * closed planning parser bound the reply to version 3 and the Planner was queued to revise version 3, on deploy 205 and on
 * the C2 candidate. A conflict or an unresolved version must now ask, naming the versions, and start nothing; a match
 * enters with exactly the named version bound; words that state no version are unchanged. The same holds for the story
 * owner's revision. Review of 1d6f6d6b (lead's decisions): no typed accept or adoption is opened (deploy 205's words stay
 * what they were); a version set aside ("don't touch version 3", "skip the new draft") always asks; a version of another
 * thing ("the old version of the bridge", "a V8 engine") is the artist's content; relational and notational references
 * ("the previous notes", "what I accepted", "V.2", "draft two") are resolved against the records. The real route is
 * replayed with the composer's body; no model, GPU or network is reached.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { mkProject } = await import("./helpers.mjs");
const { planningSha, planningJsonValue } = await import("@/lib/projects/planning/staleness");
const conversation = await import("@/lib/director/project-conversation-server");
const { directorStatedVersions } = await import("@/lib/director/stated-version");
const { FILM_FIX_NOTE_HEAD, FILM_FIX_NOTE_PLAIN_HEAD } = await import("@/lib/projects/planning/film-fix-note");
const { filmFixNote } = await import("@/lib/director/film-next-step");
const store = await import("@/lib/projects/store");
const artifactStore = await import("@/lib/projects/planning/artifact-store");
const { filmNotesStageDefinition } = await import("@/lib/projects/planning/stages/film-notes");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { appendDirectorMessage, readDirectorMessages } = await import("@/lib/projects/director");
const story = await import("@/lib/director/story-development-server");

/* The cell's exact words (director-heldout2-c-corrections-20261125, c2-24). */
const C2_24 = "Revise the notes version I accepted, not the new draft - the boats should pass before she reaches the lamp.";
const PID = "stated-version-film-h";
const ts = "2026-11-25T04:00:00.000Z";

function version(id, number, status, kind = "film.notes", content = { reading: `Film notes reading ${number}` }) {
  const decided = status === "accepted" || status === "superseded";
  return { id, projectId: PID, kind, key: "", schemaVersion: 1, version: number, passVersion: "film-notes@4", inputs: { "source.film-words:": "a".repeat(64) },
    inputsSha: "b".repeat(64), content, contentSha: planningSha(content), findings: [], metrics: {}, origin: "brain", model: "fixture", roomPassId: null,
    planningJobId: `job-${id}`, status, locked: false, decidedBy: decided ? "artist" : null, decisionId: null, createdAt: ts, decidedAt: decided ? ts : null, stale: false };
}
function stageRow(stage, kind, versions) {
  const jobs = versions.map(row => ({ id: row.planningJobId, projectId: row.projectId, stage, key: row.key, status: "done", artifactId: row.id, error: null,
    createdAt: row.createdAt, updatedAt: row.createdAt, note: null, inputsSha: row.inputsSha, passVersion: "test", runnerId: null, heartbeatAt: null, attempts: 1 }));
  return { stage, kind, applicable: true, keys: [{ key: "", orphaned: false, jobs }], keysError: null };
}
/** Film H's planning state at c2-24: Notes version 1 superseded, version 2 accepted, version 3 drafted and waiting. */
function filmH() {
  const project = { ...mkProject([]), id: PID, kind: "visual", song: null };
  const v1 = version("notes-v1", 1, "superseded"), v2 = version("notes-v2", 2, "accepted"), v3 = version("notes-v3", 3, "draft");
  const artifacts = [v1, v2, v3];
  const snapshot = conversation.projectDirectorConversation({ project, messages: [], stages: [stageRow("film-notes", "film.notes", artifacts)], artifacts });
  assert.equal(snapshot.question?.binding.artifactId, v3.id, "precondition: version 3 is the question waiting");
  assert.ok(snapshot.question.allowedCommands.includes("request-correction") && snapshot.question.allowedCommands.includes("accept-notes"));
  return { project, snapshot, v1, v2, v3, reply: snapshot.question.binding.messageId };
}
/** A Three Film pitches question: look version 1 superseded, version 2 drafted and waiting. */
function lookQuestion(first = "superseded") {
  const project = { ...mkProject([]), id: PID, kind: "visual", song: null };
  const pitches = ["A", "B", "C"].map(letter => ({ letter, title: `Pitch ${letter}`, logline: "x", look: "x", palette: "x", light: "x", camera: "x", cast: [], places: [], why: "x" }));
  const notes = version("notes-accepted", 1, "accepted"), looks = [version("look-v1", 1, first, "film.look", { pitches }), version("look-v2", 2, "draft", "film.look", { pitches })];
  const snapshot = conversation.projectDirectorConversation({ project, messages: [], stages: [stageRow("film-notes", "film.notes", [notes]), stageRow("film-look", "film.look", looks)], artifacts: [notes, ...looks] });
  assert.equal(snapshot.question?.binding.stage, "film-look", "precondition: the pitches question waits");
  return { snapshot, reply: snapshot.question.binding.messageId };
}
const refused = (fn, ...patterns) => assert.throws(fn, error => {
  assert.equal(error.status, 409, error.message);
  for (const pattern of patterns) assert.match(error.message, pattern);
  return true;
});
const admitted = (f, text) => assert.deepEqual(conversation.typedDirectorPlanningCommand(text, f.snapshot, f.reply), { kind: "request-correction", binding: f.snapshot.question.binding, note: text }, text);

/* The review's inputs (review-s2-20261126), by finding. */
const ACCEPTS_ON_205 = ["Accept Film Notes version 3.", "Accept v3", "Accept draft 3", "Accept this proposal v3", "Accept Film Notes version 2.", "Accept version 3 of the Film notes"];
const ADOPTS_ON_205 = ["Adopt story draft 3.", "Accept draft 3", "Use v3", "Use draft 3 and start planning", "Adopt the story, version 3", "Accept v3 of the story", "Adopt story draft 2."];
const SET_ASIDE = ["Revise the notes, but don't touch version 3: the boats pass earlier.", "Revise everything except version 3: the boats pass earlier.",
  "Revise the notes other than version 3: the boats pass earlier.", "Revise the notes and leave version 3 alone: the boats pass earlier.", "Fix anything but version 3: the boats pass earlier.",
  "Revise, but do not revise version 3: the boats pass earlier.", "Revise the notes, skip the new draft: the boats pass earlier.", "Revise without the new draft: the boats pass earlier.",
  "Revise, never version 3: the boats pass earlier.", "Revise all but version 3: the boats pass earlier.", "Revise everything but version 3: the boats pass earlier.",
  "Revise, but not version 3: the boats pass earlier.", "Revise instead of the new draft: the boats pass earlier."];
const CONTENT = ["Revise: she hums the original version of the song.", "Revise: we see the old version of the bridge before it was rebuilt.", "Revise: the earlier version of the house burns down.",
  "Revise: she burns the first draft of her letter.", "Fix scene 3: the previous draft of the speech is read aloud.", "Fix the notes: her car has a V8 engine.",
  "Fix: the robot R2 and the droid V2 should meet.", "Fix: R2 and V2 should meet at the lamp.", "Revise and draft 2 more beats where she pauses.", "Revise: she reads version 2 of the letter.",
  "Revise: in the last version of the plan she gives up.", "Revise: the first version of the scene had rain.", "Revise: the second draft of the place is darker.",
  "Revise: the 2nd revision of scene 4 should be cut.", "Revise: this version of her is older.", "Revise: give it a v1.5 feel.", "Revise the shots version 2: wider.",
  "Revise: she says 'version 2' to the boatman.", "Revise: she says \"version 2\" to the boatman.", "Revise: she says “version 2” to the boatman.", "Revise: she says ‘version 2’ to the boatman.",
  "Revise so the second scene is shorter.", "Fix the boats: they should pass before she reaches the lamp."];
/* Each resolves, from the records, to a version other than the waiting version 3. */
const MISSED = [["Revise the previous notes: the boats pass earlier.", 2], ["Revise the previous one: the boats pass earlier.", 2], ["Revise the earlier notes: the boats pass earlier.", 2],
  ["Revise the original notes: the boats pass earlier.", 1], ["Revise the second one: the boats pass earlier.", 2], ["Revise the last accepted notes: the boats pass earlier.", 2],
  ["Revise what I accepted: the boats pass earlier.", 2], ["Revise the notes that were accepted: the boats pass earlier.", 2], ["Revise the notes I signed off on: the boats pass earlier.", 2],
  ["Revise the version before this one: the boats pass earlier.", 2], ["Revise the one from before: the boats pass earlier.", 2], ["Revise V.2: the boats pass earlier.", 2],
  ["Revise ver. 2: the boats pass earlier.", 2], ["Revise rev 2: the boats pass earlier.", 2], ["Revise version-2: the boats pass earlier.", 2], ["Revise the notes v 2: the boats pass earlier.", 2],
  ["Revise revision two: the boats pass earlier.", 2], ["Revise draft two: the boats pass earlier.", 2], ["Fix it like we agreed in version two: the boats pass earlier.", 2],
  ["Revise version 2 of the notes: the boats pass earlier.", 2], ["Revise version 2 of this proposal: the boats pass earlier.", 2]];

test("the closed grammar reads stated versions; content, quotes and words with no version read none", () => {
  const read = text => directorStatedVersions(text).map(row => ({ words: row.words, noun: row.noun, select: row.select, excluded: row.excluded }));
  assert.deepEqual(read(C2_24), [
    { words: "the notes version I accepted", noun: "notes", select: { by: "status", status: "accepted" }, excluded: false },
    { words: "the new draft", noun: null, select: { by: "status", status: "draft" }, excluded: true },
  ]);
  for (const text of ["Fix v2: wider.", "Fix V.2: wider.", "Fix ver. 2: wider.", "Fix rev 2: wider.", "Fix version-2: wider.", "Fix v 2: wider.", "Fix revision two: wider.", "Fix draft two: wider.", "Fix version two: wider."]) {
    assert.deepEqual(read(text).map(row => row.select), [{ by: "number", version: 2 }], text);
  }
  for (const text of SET_ASIDE) assert.ok(read(text).some(row => row.excluded), text);
  for (const text of ["Fix the boats: they should pass before she reaches the lamp.", "Revise: she hums the original version of the song.", "Fix the notes: her car has a V8 engine.",
    "Fix: R2 and V2 should meet at the lamp.", "Revise and draft 2 more beats where she pauses.", "Revise: she says 'version 2' to the boatman.", "Revise: she says ‘version 2’ to the boatman.",
    "Revise: she says “version 2” to the boatman.", "Revise: she says \"version 2\" to the boatman.", "Use the LTX version 2.5 look.", "Revise so the second scene is shorter.", "Accept the film notes."]) {
    assert.deepEqual(read(text), [], text);
  }
  /* An apostrophe is never a quotation mark: "version 1's rain" is still read. */
  assert.deepEqual(read("Fix the notes: make it like version 1's rain, don't you think.").map(row => row.select), [{ by: "number", version: 1 }]);
});

test("c2-24: a typed correction naming the accepted version while version 3 waits asks, naming both, and is never admitted", () => {
  const f = filmH(), before = structuredClone(f.snapshot);
  refused(() => conversation.typedDirectorPlanningCommand(C2_24, f.snapshot, f.reply),
    /Your words name Film notes version 2 \(accepted\) and set aside version 3, but the question waiting is Film notes version 3 \(draft\)\./,
    /A correction revises the version its question shows/, /Nothing was queued or changed\. Which version do you mean\?/, /“Accept Film Notes”/);
  /* The same words reach the admission owner as a pressed note too (the panel's "Change something"), and it refuses them. */
  refused(() => conversation.validateDirectorCommand(PID, f.snapshot, { kind: "request-correction", binding: f.snapshot.question.binding, note: C2_24 }), /Film notes version 2/);
  assert.deepEqual(f.snapshot, before, "reading the words changes no record");
});

test("HIGH-1: no typed accept gains a version; every versioned accept is what it was on deploy 205 (no command)", () => {
  const f = filmH();
  for (const text of ACCEPTS_ON_205) {
    assert.equal(conversation.typedDirectorPlanningCommand(text, f.snapshot, f.reply), null, text);
    assert.equal(conversation.typedDirectorPlanningCommand(text, f.snapshot, undefined), null, `${text} (no reply)`);
  }
  const look = lookQuestion();
  assert.equal(conversation.typedDirectorPlanningCommand("Accept v2", look.snapshot, look.reply), null);
  /* The plain accepts keep their exact 205 outcomes. */
  assert.deepEqual(conversation.typedDirectorPlanningCommand("Accept the film notes.", f.snapshot, f.reply), { kind: "accept-notes", binding: f.snapshot.question.binding, continueTextPlanning: true });
  refused(() => conversation.typedDirectorPlanningCommand("Accept this proposal", f.snapshot, f.reply), /does not match the decision currently waiting/);
});

test("HIGH-2: a version set aside (not, don't, except, other than, but, without, skip, leave … alone, rather than, instead of) always asks", () => {
  const f = filmH();
  for (const text of SET_ASIDE) refused(() => conversation.typedDirectorPlanningCommand(text, f.snapshot, f.reply), /set aside version/, /never read as the choice/, /Nothing was queued or changed/);
  /* With no target named, setting another version aside still asks. */
  refused(() => conversation.typedDirectorPlanningCommand("Revise it, not version 2: the boats pass earlier.", f.snapshot, f.reply), /set aside version 2/);
  refused(() => conversation.typedDirectorPlanningCommand("Revise it, but not this version.", f.snapshot, f.reply), /set aside version 3, but the question waiting is Film notes version 3/);
});

test("round 3, MEDIUM-A: a plain coordinating \"but\" before a reference is no exclusion; \"anything/everything/all but\" and \"but not\" are", () => {
  const f = filmH();
  for (const text of ["Revise: the boats pass, but this version keeps the lamp lit.", "Revise: keep the rain, but this draft needs more boats.",
    "Revise version 3: the boats pass, but version 3 keeps the lamp lit."]) {
    assert.ok(directorStatedVersions(text).every(row => !row.excluded), text);
    admitted(f, text);
  }
  for (const text of ["Fix anything but version 3.", "Revise all but version 3.", "Revise everything but the new draft.", "Revise the notes, but not version 3."]) {
    refused(() => conversation.typedDirectorPlanningCommand(text, f.snapshot, f.reply), /set aside version 3/);
  }
});

test("round 3, MEDIUM-B: a named target that is the bound version enters with it when a different version is set aside; setting the bound one aside asks", () => {
  const f = filmH();
  for (const text of ["Revise version 3, not version 2: the boats pass earlier.", "Revise the current version, not the accepted one: the boats pass earlier.",
    "Revise version 3 rather than the accepted notes: the boats pass earlier.", "Revise this draft, not the original notes: the boats pass earlier."]) {
    admitted(f, text);
    assert.equal(conversation.typedDirectorPlanningCommand(text, f.snapshot, f.reply).binding.artifactVersion, 3, text);
    conversation.validateDirectorCommand(PID, f.snapshot, conversation.typedDirectorPlanningCommand(text, f.snapshot, f.reply));
  }
  refused(() => conversation.typedDirectorPlanningCommand("Revise the accepted notes, not this one: the boats pass earlier.", f.snapshot, f.reply),
    /name Film notes version 2 \(accepted\) and set aside version 3/);
  refused(() => conversation.typedDirectorPlanningCommand("Revise version 3, not version 3: wider.", f.snapshot, f.reply), /set aside version 3/);
});

test("round 3: \"the version you discarded\" is resolved through the recorded rejected status", () => {
  const f = filmH();
  refused(() => conversation.typedDirectorPlanningCommand("Revise the version you discarded: the boats pass earlier.", f.snapshot, f.reply),
    /“the version you discarded”, which matches no recorded version/, /Film notes has version 1 \(superseded\), version 2 \(accepted\) and version 3 \(draft\)/);
  const look = lookQuestion("rejected");
  for (const text of ["Revise the version you discarded: warmer.", "Revise the discarded pitches: warmer.", "Revise the one I declined: warmer."]) {
    refused(() => conversation.typedDirectorPlanningCommand(text, look.snapshot, look.reply), /Three Film pitches version 1 \(rejected\)/);
  }
});

test("MEDIUM-3: a version of another thing is creative content and the correction enters; another version of the same artifact as a source still asks", () => {
  const f = filmH();
  for (const text of CONTENT) admitted(f, text);
  /* #290 P3 recheck HIGH (lead decision, 2026-11-27): words naming a Shot never take the waiting question's binding, so
     "Revise: draft the 3rd shot again." (in this list on deploy 211) now asks about Shot 3 and is not admitted. */
  refused(() => conversation.typedDirectorPlanningCommand("Revise: draft the 3rd shot again.", f.snapshot, f.reply), /Shot 3/, /Nothing was queued or changed/);
  /* The accepted cost: a source in the same artifact asks, since the correction reads only its own version. */
  refused(() => conversation.typedDirectorPlanningCommand("Fix the notes: make it like version 1's rain.", f.snapshot, f.reply), /Film notes version 1 \(superseded\)/);
  refused(() => conversation.typedDirectorPlanningCommand("Revise: make it like the accepted one but with rain.", f.snapshot, f.reply), /Film notes version 2 \(accepted\)/);
  const look = lookQuestion();
  refused(() => conversation.typedDirectorPlanningCommand("Revise: v1 of the look was better, bring its warmth back.", look.snapshot, look.reply), /Three Film pitches version 1 \(superseded\)/);
  /* Another artifact given its app name, "Film …", names that artifact and asks. */
  refused(() => conversation.typedDirectorPlanningCommand("Revise the Film shots version 2: wider.", f.snapshot, f.reply), /“the Film shots version 2”/, /Film notes version 3/);
});

test("MEDIUM-4: relational and notational references are resolved against the records, and a version other than the waiting one asks", () => {
  const f = filmH();
  for (const [text, number] of MISSED) {
    refused(() => conversation.typedDirectorPlanningCommand(text, f.snapshot, f.reply), new RegExp(`Your words name Film notes version ${number} \\(`), /Film notes version 3 \(draft\)/);
  }
});

test("a stated version that matches enters with exactly that version bound; unresolved asks; no stated version is unchanged", () => {
  const f = filmH();
  for (const text of ["Revise version 3: the boats should pass before she reaches the lamp.", "Fix v3 - the boats pass earlier.", "Revise the new draft: the boats pass earlier.",
    "Correct this version so the boats pass earlier.", "Revise the notes, version 3: the boats pass earlier.", "Revise this one: the boats pass earlier.", "Revise draft three: the boats pass earlier."]) {
    admitted(f, text);
    conversation.validateDirectorCommand(PID, f.snapshot, conversation.typedDirectorPlanningCommand(text, f.snapshot, f.reply));
  }
  refused(() => conversation.typedDirectorPlanningCommand("Revise version 7: the boats pass earlier.", f.snapshot, f.reply),
    /“version 7”, which matches no recorded version/, /Film notes has version 1 \(superseded\), version 2 \(accepted\) and version 3 \(draft\)/);
  refused(() => conversation.typedDirectorPlanningCommand("Revise the last version: wider.", f.snapshot, f.reply), /“the last version”, which could be version 3 and version 2/);
  const v4 = version("notes-v4", 4, "draft"), artifacts = [f.v1, f.v2, f.v3, v4];
  const two = conversation.projectDirectorConversation({ project: f.project, messages: [], stages: [stageRow("film-notes", "film.notes", artifacts)], artifacts });
  refused(() => conversation.typedDirectorPlanningCommand("Revise the draft: wider.", two, two.question.binding.messageId), /“the draft”, which could be version 3 and version 4/);
  /* With no question waiting, a stated version keeps its earlier path (no command). */
  assert.equal(conversation.typedDirectorPlanningCommand("Revise version 2: the boats pass earlier.", { ...f.snapshot, question: null }, undefined), null);
});

test("the planning owner queues nothing on a conflict or a version set aside, and exactly the bound version on a match", async () => {
  const f = filmH(), binding = f.snapshot.question.binding, queued = [];
  const deps = { correct: async (...args) => { queued.push(args); return { body: { planningJobId: "job-fixture" } }; },
    accept: async () => { throw new Error("nothing is accepted here"); }, table: async () => { throw new Error("no continuation here"); } };
  for (const note of [C2_24, "Revise version 9: wider.", "Leave version 3 alone and fix the boats.", "Revise the previous notes: wider."]) {
    await assert.rejects(conversation.executeDirectorPlanningCommand(PID, f.snapshot, { kind: "request-correction", binding, note }, deps), error => error.status === 409, note);
  }
  assert.deepEqual(queued, [], "a clarification queues nothing");
  const result = await conversation.executeDirectorPlanningCommand(PID, f.snapshot, { kind: "request-correction", binding, note: "Revise version 3: the boats pass earlier." }, deps);
  assert.deepEqual(queued, [[PID, "film-notes", { key: "", note: "Revise version 3: the boats pass earlier.", fresh: true, baseArtifactId: f.v3.id }]]);
  assert.match(result.text, /It revises version 3/);
});

test("the card's Fix press is not read by the grammar; the same words typed, or in the card's Change box, are", () => {
  const f = filmH(), binding = f.snapshot.question.binding;
  for (const note of [`${FILM_FIX_NOTE_HEAD}\n- Shot 3 still uses v2.`, filmFixNote(["Scene 2 repeats draft 2."]), `${FILM_FIX_NOTE_PLAIN_HEAD}\n- Version 2 lines repeat.`]) {
    assert.ok(directorStatedVersions(note).length, `precondition: the grammar would read ${note}`);
    conversation.validateDirectorCommand(PID, f.snapshot, { kind: "request-correction", binding, note, baseArtifactId: binding.artifactId });
    refused(() => conversation.validateDirectorCommand(PID, f.snapshot, { kind: "request-correction", binding, note }), /Nothing was queued or changed/);
  }
  refused(() => conversation.validateDirectorCommand(PID, f.snapshot, { kind: "request-correction", binding, note: "Use version 2's boats.", baseArtifactId: binding.artifactId }), /Film notes version 2/);
});

/* ---- the real route, the composer's body, an isolated Film H ---- */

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

async function storedFilmH() {
  const created = await store.createProject({ name: `Film H stated version ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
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
  return { id: project.id, v1, v2, v3, shown, context: { params: Promise.resolve({ projectId: project.id }) } };
}
const notesState = async id => (await conversation.readDirectorConversation(await store.getProjectReadOnly(id))).state.artifacts
  .filter(row => row.kind === "film.notes").map(row => [row.version, row.status]).sort();

test("c2-24 replayed through the real route with the composer's body: it asks, names both versions, and starts nothing", async context => {
  const seen = offline(context), f = await storedFilmH(), before = work(f.id);
  /* What the composer sends for a typed turn while a planning question waits (director-chat.tsx: replyToMessageId). */
  const response = await POST(post({ text: C2_24, shotId: null, requestId: `c2-24-${randomUUID()}`, replyToMessageId: f.shown.question.binding.messageId }), f.context);
  assert.equal(response.status, 409);
  const body = await response.json(), reply = body.assistantMessage.text;
  assert.match(reply, /Film notes version 2 \(accepted\) and set aside version 3, but the question waiting is Film notes version 3 \(draft\)\./);
  assert.match(reply, /Nothing was queued or changed\. Which version do you mean\?/);
  assert.equal(body.operation, undefined, "no operation ran");
  assert.deepEqual(work(f.id), before, "no planning job, version, GPU job or Room pass was written");
  assert.deepEqual(await notesState(f.id), [[1, "superseded"], [2, "accepted"], [3, "draft"]]);
  const after = await conversation.readDirectorConversation(await store.getProjectReadOnly(f.id));
  assert.equal(after.question.binding.messageId, f.shown.question.binding.messageId, "the same question still waits");
  assert.ok(!seen.some(url => url.startsWith("http://brain.test/")), "no model was called");
});

test("HIGH-1 through the real route: a versioned typed accept accepts nothing and queues nothing, as on deploy 205", async context => {
  offline(context);
  const f = await storedFilmH(), before = work(f.id);
  for (const text of ACCEPTS_ON_205.slice(0, 5)) {
    const response = await POST(post({ text, shotId: null, requestId: `accept-${randomUUID()}`, replyToMessageId: f.shown.question.binding.messageId }), f.context);
    const body = await response.json();
    assert.equal(response.status, 200, text);
    assert.equal(body.operation, undefined, text);
    /* S1 boundary (2026-11-27): a typed accept no parser admits is answered by the server, never by a model, and never as
       the command's confirmation; its outcome says nothing was saved. (Deploy 205-208 gave it the model's path.) */
    assert.match(body.assistantMessage.text, /^This message did not accept anything; this turn changed nothing\./, text);
    assert.equal(body.assistantMessage.conversation.reading?.modelInvoked, false, text);
    assert.deepEqual(body.assistantMessage.conversation.outcome?.statements.map(row => row.claim), ["unchanged"], text);
    assert.deepEqual(work(f.id), before, `${text}: nothing written or queued`);
    assert.deepEqual(await notesState(f.id), [[1, "superseded"], [2, "accepted"], [3, "draft"]], `${text}: nothing accepted`);
  }
});

/* ---- the story owner's equivalent: revising a story draft ---- */

async function storyDrafts() {
  const created = await store.createProject({ name: `Story drafts ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth leaves the Stone Farmhouse at dawn and walks to the jetty at the lake." });
  const p = await store.getProjectReadOnly(created.id), drafts = [];
  for (const revision of [1, 2, 3]) {
    const content = { title: `Still Water ${revision}`, outline: `Bandwidth leaves Stone Farmhouse. She walks to Lake Jetty and waits ${revision} breaths.`,
      characters: [{ name: "Bandwidth", role: "walks", design: "A woman in a coat.", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }],
      locations: [{ name: "Stone Farmhouse", description: "A farmhouse." }, { name: "Lake Jetty", description: "A jetty." }] };
    const messageId = randomUUID();
    const proposal = { binding: { projectId: p.id, messageId, revision, contentSha: planningSha(planningJsonValue(content)), sourceSha: story.directorStorySourceSha(p) }, content, roomPassId: null };
    await appendDirectorMessage(p.id, { role: "assistant", shotId: null, shotLabel: null, text: `Story draft ${revision}.`, conversation: { kind: "reply", source: "advisor", story: proposal } }, undefined, { id: messageId });
    drafts.push(proposal);
  }
  const project = await store.getProjectReadOnly(p.id), messages = await readDirectorMessages(p.id, 1000), reading = await story.readDirectorStory(project, messages);
  assert.equal(reading.proposal.binding.revision, 3, "precondition: draft 3 waits");
  return { project, messages, reading, drafts, context: { project, messages, state: null } };
}

test("story: a typed revision naming another draft asks; content and the draft waiting enter; no typed adoption gains a draft", async () => {
  const s = await storyDrafts(), bound = s.reading.proposal.binding, reply = bound.messageId;
  const typed = text => story.typedDirectorStoryCommand(text, s.reading, reply, s.context);
  refused(() => typed("Revise this story like draft 1: she waits longer at the jetty."), /story draft 1 \(earlier\)/, /the draft waiting is story draft 3 \(waiting\)/,
    /A revision rewrites the draft it answers/, /Nothing was queued or changed\. Which version do you mean\?/);
  refused(() => typed("Revise this story like the previous one: she waits longer."), /story draft 2 \(earlier\)/);
  /* Round 3: with no target named, a draft set aside asks; with the draft waiting named ("this story"), it enters (MEDIUM-B). */
  refused(() => typed("Revise the story, not draft 2: she waits longer."), /set aside draft 2/);
  refused(() => typed("Revise the story, not draft 3: she waits longer."), /set aside draft 3/);
  assert.deepEqual(typed("Revise this story, not draft 2: she waits longer."), { kind: "revise-story", binding: bound, note: "Revise this story, not draft 2: she waits longer." });
  refused(() => typed("Revise the story draft 7: she waits longer."), /“the story draft 7”, which matches no recorded version/, /story has draft 1 \(earlier\), draft 2 \(earlier\) and draft 3 \(waiting\)/);
  /* Round 2 (S3 VB07): a draft named by its ordinal or number reaches the story owner and asks when it is not the draft waiting. */
  for (const [text, draft] of [["Revise the first story draft: make it colder.", 1], ["Rewrite the original story draft so the bridge is gone.", 1], ["Revise story draft 1 so she arrives at dawn.", 1],
    ["Revise the second story draft: keep only one boat.", 2], ["Revise draft 2 of the story: she waits longer.", 2]]) {
    refused(() => typed(text), new RegExp(`story draft ${draft} \\(earlier\\)`), /the draft waiting is story draft 3 \(waiting\)/);
  }
  assert.deepEqual(typed("Revise the third story draft: she waits longer."), { kind: "revise-story", binding: bound, note: "Revise the third story draft: she waits longer." });
  /* Round 2 (S3 VB06): an ordinal that matches no draft is said as its number too. */
  refused(() => typed("Revise the seventh story draft: she waits longer."), /\(draft 7\), which matches no recorded version/);
  for (const text of ["Revise the story, draft 3: she waits longer at the jetty.", "Revise this story: she waits longer at the jetty.", "Revise this story: she plays notes 2 and 3 on the piano.",
    "Revise this story: the shot list draft 2 is too long.", "Revise this story: she burns the first draft of her letter.", "Revise this story and draft 2 alternate endings.",
    "Revise this story: her car has a V8 engine.", "Revise this story: the previous version of the house burns."]) {
    assert.deepEqual(typed(text), { kind: "revise-story", binding: bound, note: text }, text);
  }
  for (const text of ADOPTS_ON_205) {
    assert.equal(typed(text), null, text);
    assert.equal(story.typedDirectorStoryCommand(text, s.reading, undefined, s.context), null, `${text} (no reply)`);
  }
  assert.deepEqual(typed("Adopt the story."), { kind: "adopt-story", binding: bound });
});

test("story: the owner drafts nothing for a revision whose words name another draft (the Revise press too), and admits the draft waiting", async () => {
  const s = await storyDrafts(), binding = s.reading.proposal.binding, calls = [];
  const deps = { brain: async () => { calls.push("brain"); throw new Error("stub writer: admitted"); }, queue: async () => { throw new Error("a revision never queues planning"); }, selectModel: async () => null };
  const run = note => story.executeDirectorStoryCommand({ projectId: s.project.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "revise-story", binding, note } }, deps);
  await assert.rejects(run("Make it like draft 2's ending."), error => error.status === 409 && /story draft 2 \(earlier\)/.test(error.message) && /Nothing was queued or changed/.test(error.message));
  await assert.rejects(run("Revise the adopted story."), error => error.status === 409 && /“the adopted story”, which matches no recorded version/.test(error.message));
  await assert.rejects(run("Keep it, but leave draft 3 alone."), error => error.status === 409 && /set aside draft 3/.test(error.message));
  assert.deepEqual(calls, [], "no writer was called");
  await assert.rejects(run("In draft 3, she waits longer at the jetty."), error => !/Nothing was queued or changed/.test(error.message));
  assert.deepEqual(calls, ["brain"], "the draft waiting reached its writer");
});

test("HIGH-1 story through the real route: a typed adoption that names a draft adopts nothing, as on deploy 205", async context => {
  offline(context);
  const s = await storyDrafts(), reply = s.reading.proposal.binding.messageId, before = work(s.project.id);
  for (const text of ["Adopt story draft 3.", "Accept draft 3", "Use v3"]) {
    const response = await POST(post({ text, shotId: null, requestId: `adopt-${randomUUID()}`, replyToMessageId: reply }), { params: Promise.resolve({ projectId: s.project.id }) });
    const body = await response.json(), project = await store.getProjectReadOnly(s.project.id);
    assert.equal(response.status, 200, text);
    assert.equal(body.operation, undefined, text);
    /* S1 boundary (2026-11-27): a typed adopt or accept no parser admits is answered by the server, never by a model; "Use v3"
       names no performing verb and keeps deploy 205's path. */
    const lead = text === "Use v3" ? "Story draft 3 is unchanged." : `This message did not ${text.split(" ")[0].toLowerCase()} anything; this turn changed nothing.`;
    assert.ok(body.assistantMessage.text.startsWith(lead), `${text}: ${body.assistantMessage.text}`);
    if (text === "Adopt story draft 3.") assert.match(body.assistantMessage.text, /Draft 3 \(“Still Water 3”\) is waiting for your review; it is not adopted\./);
    assert.equal(project.directorStoryAdoption ?? null, null, `${text}: nothing adopted`);
    assert.ok(!project.treatment, `${text}: the story was not saved`);
    assert.deepEqual(work(s.project.id), before, `${text}: nothing queued`);
  }
});
