/**
 * DECISION RECALL THROUGH THE REAL DIRECTOR ROUTE (#290 P3; docs/DIRECTOR_FOUNDATION.md "P3 decision memory —
 * reconciliation"). The real POST route, owners and stores on an isolated database, the model OFFLINE (every brain
 * request fails): a Film whose notes were accepted by the artist through the planning store, never in its conversation,
 * so the transcript the turn reads holds no trace of the decision (a reconnect after the window lost it).
 *
 *   - "Why did I accept the notes?" is answered from planning_artifacts with its version, who decided, its standing and
 *     "no reason is recorded", and the draft waiting is never said to be accepted;
 *   - the turn starts and saves nothing: its outcome is unchanged and the planning records are byte-identical;
 *   - a replay of the same request returns the same reply and writes no second answer;
 *   - another project with the same name answers from its own records only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const store = await import("@/lib/projects/store");
const artifactStore = await import("@/lib/projects/planning/artifact-store");
const { filmNotesStageDefinition } = await import("@/lib/projects/planning/stages/film-notes");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const { readDirectorConversation } = await import("@/lib/director/project-conversation-server");
const { readDirectorMessages } = await import("@/lib/projects/director");
const { DIRECTOR_UNCHANGED_WORDS } = await import("@/lib/director/turn-outcome");
const { DIRECTOR_RECORDS_LEAD } = await import("@/lib/director/project-facts");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
/** The model and every other network service are offline; the count of brain calls proves who wrote the reply. */
function offline(context) {
  const seen = { brain: 0 };
  context.mock.method(globalThis, "fetch", async url => {
    const href = String(url);
    if (href.startsWith("http://brain.test/")) { seen.brain++; throw new TypeError("fetch failed"); }
    if (href.endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    return new Response("unavailable", { status: 503 });
  });
  return seen;
}
/** A Film with Film notes version 1 accepted by the artist through the planning store, and version 2 a draft waiting. */
async function notesFilm(name) {
  const created = await store.createProject({ name, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth walks slowly across the Old Stone Bridge at night. She stops beside the iron lamp while small wooden boats pass below." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"],
    dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const input = { projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain", model: "fixture-planner",
    inputs: await filmNotesStageDefinition.inputs(project, ""), content: reading };
  artifactStore.acceptPlanningArtifact(project.id, "film.notes", artifactStore.createPlanningDraft(input).id, { decidedBy: "artist" });
  artifactStore.createPlanningDraft(input);
  return { id: project.id, context: { params: Promise.resolve({ projectId: project.id }) } };
}
const notesState = async id => (await readDirectorConversation(await store.getProjectReadOnly(id))).state.artifacts
  .filter(row => row.kind === "film.notes").map(row => [row.version, row.status, row.decidedBy, row.contentSha]).sort();
const claims = outcome => outcome?.statements.map(row => [row.claim, row.text]);
const say = async (film, text, requestId = `recall-${randomUUID()}`) => {
  const response = await POST(post({ text, shotId: null, requestId }), film.context);
  return { status: response.status, body: await response.json() };
};

test("after a reconnect, the notes decision is recalled from its record through the real route with the model offline, and the turn changes nothing", async context => {
  const seen = offline(context);
  const name = `Decision recall ${randomUUID()}`;
  const film = await notesFilm(name), before = await notesState(film.id);
  assert.equal((await readDirectorMessages(film.id)).length, 0, "precondition: the conversation holds no trace of the decision");
  const requestId = `recall-${randomUUID()}`;
  const { status, body } = await say(film, "Why did I accept the notes?", requestId);
  assert.equal(status, 200);
  assert.equal(seen.brain, 0, "no model was asked");
  const message = body.assistantMessage, text = message.text;
  assert.ok(text.startsWith(`${DIRECTOR_RECORDS_LEAD}\n\n`), text);
  assert.match(text, /Film notes: version 1 was accepted by you on \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC, current\. No reason is recorded with it: its record holds the version, who accepted it and when\./);
  assert.doesNotMatch(text, /version 2 (?:was |is )?accepted/, "the draft waiting is never an acceptance");
  assert.equal(message.conversation.reading.provenance.path, "records");
  assert.ok(message.conversation.reading.provenance.aspects.answered.includes("decisions"));
  const cited = message.conversation.reading.evidence.refs.filter(row => row.entity.kind === "planning" && row.kind === "decision");
  assert.deepEqual(cited.map(row => [row.entity.id, row.entity.version, row.origin, row.source.owner]), [["film-notes:", 1, "human", "planning_artifacts"]]);
  assert.equal(message.conversation.reading.evidence.scope.containerId, film.id);
  /* A records read grants no authority: nothing saved, started or accepted. */
  assert.deepEqual(claims(message.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  assert.deepEqual(await notesState(film.id), before, "the planning records are unchanged");
  /* A replay of the same request answers once. */
  const rows = (await readDirectorMessages(film.id)).length;
  const replay = await say(film, "Why did I accept the notes?", requestId);
  assert.equal(replay.body.assistantMessage.id, message.id, "the replay returns the recorded reply");
  assert.equal((await readDirectorMessages(film.id)).length, rows, "and writes no second answer");
  /* Another project with the same name and no decision answers from its own records only. */
  const twin = await store.createProject({ name, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(twin.id, { brief: "Bandwidth walks slowly across the Old Stone Bridge at night." });
  const other = await say({ id: twin.id, context: { params: Promise.resolve({ projectId: twin.id }) } }, "Why did I accept the notes?");
  assert.equal(seen.brain, 0);
  assert.doesNotMatch(other.body.assistantMessage.text, /version 1 was accepted by you/, "the other film's acceptance is never this film's");
  assert.equal(other.body.assistantMessage.conversation.reading?.evidence?.scope.containerId ?? twin.id, twin.id);
});
