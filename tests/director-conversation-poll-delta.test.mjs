/**
 * THE POLL SENDS WHAT CHANGED (Director defect 6, 2026-11-27). Take 7's five-second poll was 2.5 MB of planning
 * versions, transcript and project although nothing had changed, and about 1 s of server time, most of it re-reading
 * the project and every planning input once per Film stage key.
 *
 * Through the real route on a sandbox Film: a poll naming the reading it holds gets only what changed, and the delta
 * applied to that reading is exactly the whole reading; a new turn arrives alone; request progress arrives, scrubbed,
 * by the delta and by the execution-only read; withheld words stay withheld; an unknown token costs bytes, not truth.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const store = await import("@/lib/projects/store");
const { GET } = await import("@/app/api/projects/[projectId]/director/route");
const { appendDirectorMessage, beginDirectorRequest, recordDirectorConversationExecution } = await import("@/lib/projects/director");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { applyDirectorReadingDelta, DIRECTOR_HELD_READING_HEADER, DIRECTOR_READ_VIEW_HEADER } = await import("@/lib/director/conversation-delta");
const { directorReadingDelta } = await import("@/lib/director/conversation-delta-server");
const { withPlanningReadScope } = await import("@/lib/projects/planning/read-scope");
const { currentPlanningInputShas } = await import("@/lib/projects/planning/sources-server");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");

const turn = (role, text) => ({ role, shotId: null, shotLabel: null, text });
async function film(context) {
  // The hardware facts read ComfyUI's listing; this fixture reaches no engine.
  context.mock.method(globalThis, "fetch", async () => { throw new Error("This fixture reaches no engine or model."); });
  const created = await store.createProject({ name: `Poll delta ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks from the farmhouse to the jetty at dawn and watches the still water." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const notes = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId,
    headings: [], narratives: ["L1"], dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  artifacts.createPlanningDraft({ projectId: created.id, key: "", schemaVersion: 1, origin: "brain", model: "fixture-planner-35b",
    kind: "film.notes", passVersion: "film-notes@4", inputs: { "source.film-words:": notes.notes.sourceSha256 }, content: notes });
  await store.addShot(created.id, { label: "Opening", durationSeconds: 4, prompt: "A held opening." });
  await appendDirectorMessage(created.id, turn("user", "How should the dawn feel?"));
  await appendDirectorMessage(created.id, turn("assistant", "Quiet. Let the water settle before she arrives."));
  const context_ = { params: Promise.resolve({ projectId: created.id }) };
  const get = (headers = {}) => GET(new Request("http://sandbox/director?mediaEvidence=omit", { headers }), context_);
  return { id: created.id, get, whole: async () => (await get()).json(),
    poll: async held => { const response = await get({ [DIRECTOR_HELD_READING_HEADER]: held }); const text = await response.text();
      return { response, bytes: Buffer.byteLength(text), delta: JSON.parse(text).delta }; } };
}
/* Two reads differ in when they were read; everything else must be equal. */
function unstamped(reading) {
  const copy = structuredClone(reading);
  if (copy.state.retrieval) { delete copy.state.retrieval.observedAt; if (copy.state.retrieval.hardware) delete copy.state.retrieval.hardware.observedAt; }
  return copy;
}

test("a held reading is sent only what changed, and the delta applied to it is the whole reading", async context => {
  const f = await film(context);
  const whole = await f.whole();
  assert.ok(whole.state.artifacts.length && whole.state.planningStages.length && whole.state.retrieval && whole.project, "the fixture reads planning, retrieval and project");
  const first = await f.poll("");
  assert.equal(first.response.status, 200);
  assert.match(first.response.headers.get("vary"), /x-director-held/i, "no cache answers a whole read with a delta");
  assert.deepEqual(first.delta.messages.kept, 0);
  const held = applyDirectorReadingDelta(null, first.delta);
  assert.deepEqual(unstamped(held), unstamped(whole), "a poll that holds nothing gets the whole reading");
  const again = await f.poll(first.delta.token), now = await f.whole();
  assert.deepEqual(Object.keys(again.delta.parts), [], "nothing changed, so no part is sent");
  assert.deepEqual(again.delta.messages, { kept: whole.messages.length, rows: [] });
  assert.ok(again.bytes < 2_048 && again.bytes * 10 < first.bytes, `an unchanged poll is small (${again.bytes} bytes against ${first.bytes})`);
  const applied = applyDirectorReadingDelta(held, again.delta);
  assert.deepEqual(unstamped(applied), unstamped(now));
  assert.equal(applied.state.retrieval.observedAt, again.delta.stamps["state.retrieval:observedAt"], "the reading still says when it was read");
});

test("a new turn is sent alone; a changed turn sends the transcript again", async context => {
  const f = await film(context);
  const first = await f.poll(""), held = applyDirectorReadingDelta(null, first.delta);
  const added = await appendDirectorMessage(f.id, turn("user", "And the jetty?"));
  const next = await f.poll(first.delta.token), whole = await f.whole();
  assert.equal(next.delta.messages.kept, held.messages.length);
  assert.deepEqual(next.delta.messages.rows.map(row => row.id), [added.id]);
  for (const name of ["project", "state.artifacts", "state.planningStages"]) assert.equal(name in next.delta.parts, false, `${name} is unchanged and not sent`);
  assert.deepEqual(unstamped(applyDirectorReadingDelta(held, next.delta)), unstamped(whole));
  // A projection that changes an earlier turn (a question answered, a review re-judged) must reach the client too.
  const edited = { ...whole, messages: whole.messages.map((row, index) => index === 0 ? { ...row, text: `${row.text} (answered)` } : row) };
  const token = directorReadingDelta(whole, null).token, changed = directorReadingDelta(edited, token);
  assert.equal(changed.messages.kept, 0);
  assert.deepEqual(applyDirectorReadingDelta(whole, changed), edited);
});

test("request progress arrives by the delta and by the execution-only read, without the model's provisional words", async context => {
  const f = await film(context);
  const first = await f.poll("");
  const request = beginDirectorRequest(f.id, `poll-${randomUUID()}`, { text: "How should the dawn feel?", shotId: null });
  recordDirectorConversationExecution(request.id, f.id, 1, { phase: "answering", answerPieces: 3, answerChars: 40 });
  // A row written before the progress rule, holding the model's words.
  const row = cockpitDb().prepare("SELECT action_json FROM director_ledger WHERE id = ?").get(request.id), record = JSON.parse(row.action_json);
  record.execution.answerPreview = "PROVISIONAL MODEL WORDS";
  cockpitDb().prepare("UPDATE director_ledger SET action_json = ? WHERE id = ?").run(JSON.stringify(record), request.id);
  const next = await f.poll(first.delta.token), whole = await f.whole();
  assert.equal(next.delta.parts["state.execution"].phase, "answering");
  assert.equal(next.delta.parts["state.execution"].answerPreview, "");
  const only = await f.get({ [DIRECTOR_READ_VIEW_HEADER]: "execution" }), body = await only.json();
  assert.deepEqual(body, { schema: "director-execution-reading-v1", execution: whole.state.execution }, "the same reader as the whole reading's");
  for (const text of [JSON.stringify(next.delta), JSON.stringify(body)]) assert.doesNotMatch(text, /PROVISIONAL MODEL WORDS/);
  assert.equal((await f.get({ [DIRECTOR_READ_VIEW_HEADER]: "everything" })).status, 400);
});

test("withheld words stay withheld in a delta", async context => {
  const f = await film(context);
  const first = await f.poll("");
  const lead = "I withheld my own answer because it referred to a setting that does not exist in this app (legacyknob qzv5: true) and stated a count the project record does not hold (video clips made: 7391; the record says 0). This is the scripted guidance instead.";
  const appended = await appendDirectorMessage(f.id, { ...turn("assistant", `${lead}\n\nNext step: write the brief.`), action: "reply",
    conversation: { kind: "reply", source: "advisor", reading: { mode: "creative", sources: [], timings: {}, modelInvoked: true, status: "completed",
      validation: ["Unsupported or contradictory setting/value: legacyknob_qzv5: true"] } } },
    ["Director authority: advisor", "withheld: Unsupported or invented setting: legacyknob_qzv5: true"]);
  const next = await f.poll(first.delta.token), whole = await f.whole();
  assert.doesNotMatch(JSON.stringify(next.delta), /legacyknob|\b7391\b/i);
  assert.deepEqual(next.delta.messages.rows.find(row => row.id === appended.id), whole.messages.find(row => row.id === appended.id), "the row the whole reading shows");
});

test("an unknown or malformed held token is sent every part", async context => {
  const f = await film(context);
  const whole = await f.whole();
  for (const held of ["d1~0~0000000000000000~", "not a token", `d1~999~${"0".repeat(16)}~${"0".repeat(16)}`]) {
    const { delta } = await f.poll(held);
    assert.deepEqual(Object.keys(delta.parts), delta.names);
    assert.equal(delta.messages.kept, 0);
    assert.deepEqual(unstamped(applyDirectorReadingDelta(null, delta)), unstamped(whole));
  }
});

test("inside one read scope the project's input shas are computed once; a changed copy and a later read compute again", async () => {
  const created = await store.createProject({ name: `Scope ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "A quiet jetty." });
  const project = await store.getProject(created.id);
  const before = await currentPlanningInputShas(project);
  await withPlanningReadScope(async () => {
    const held = await currentPlanningInputShas(project);
    held.set("source.tampered", "x");
    assert.equal((await currentPlanningInputShas(project)).has("source.tampered"), false, "each caller gets its own copy");
    const changed = await currentPlanningInputShas({ ...project, brief: "A loud harbour." });
    assert.deepEqual(await currentPlanningInputShas(project), before);
    assert.notDeepEqual(changed, before, "a changed copy of the project is never answered with another's shas");
  });
  await store.updateProject(created.id, { brief: "A different jetty." });
  assert.notDeepEqual(await currentPlanningInputShas(await store.getProject(created.id)), before, "outside a scope nothing is held");
});
