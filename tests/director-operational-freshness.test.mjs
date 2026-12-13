/**
 * P2 FRESHNESS: EVERY CURRENT-STATE CLAIM A DELIVERED REPLY MAKES IS TRUE WHEN IT IS DELIVERED (owner, 2026-11-27; source
 * at 13be52a6). `conversationAnswer` built a mixed reply's server paragraph from the reading taken BEFORE the model was
 * asked, awaited the model, read the records again, settled only the model's answer, and then put the stale paragraph on
 * top: "From the current project records: version 1 is accepted. Version 2 is a draft waiting for your review." could be
 * delivered after version 2 had been accepted by another request. The paragraph is now settled against the same reread
 * (`settleDirectorOperationalParagraph`): kept when the records did not change, rebuilt from the reread when they did
 * (saying what changed, and that this turn did not make the change), and without any current-state sentence when the
 * reread failed. The turn's own outcome stays `unchanged`: another actor's write is never this turn's.
 *
 * The route tests hold the model's completion open on a promise (`gated`) and change the records while it is "writing",
 * through the real owners on an isolated store (tests/setup.mjs).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const artifactStore = await import("@/lib/projects/planning/artifact-store");
const { filmNotesStageDefinition } = await import("@/lib/projects/planning/stages/film-notes");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const { readDirectorConversation } = await import("@/lib/director/project-conversation-server");
const { readDirectorMessages } = await import("@/lib/projects/director");
const { readLedger } = await import("@/lib/director/service");
const { DIRECTOR_UNCHANGED_WORDS } = await import("@/lib/director/turn-outcome");
const { DIRECTOR_RECORDS_LEAD } = await import("@/lib/director/project-facts");
const { directorOperationalRequest } = await import("@/lib/director/operation-catalogue");
const { DIRECTOR_OPERATIONAL_UNREAD, DIRECTOR_OPERATIONAL_NO_MODEL, directorOperationalParagraph, settleDirectorOperationalParagraph, answerDirectorOperationalRequest } =
  await import("@/lib/director/operational-reply-server");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { POST: headerChat } = await import("@/app/api/director/chat/route");

const CREATIVE = "The ending lands softly; holding on the water a beat longer would let it breathe.";
const MIXED = "Accept the notes and tell me what the ending should feel like.";
const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** The brain at its HTTP boundary; each completion is held until `release()` is called, and `started` resolves when one arrives. */
function gated(context, answer) {
  let release, arrived;
  const gate = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { arrived = resolve; });
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) {
      const body = JSON.parse(init.body);
      seen.completions.push(body);
      arrived();
      await gate;
      if (!body.stream) return Response.json({ choices: [{ message: { content: answer }, finish_reason: "stop" }] });
      const encoder = new TextEncoder(), deltas = answer.split(/(?<=\s)/);
      let at = 0;
      return new Response(new ReadableStream({ pull(controller) {
        if (at < deltas.length) { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: deltas[at++] } }] })}\n\n`)); return; }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`));
        controller.close();
      } }), { headers: { "content-type": "text/event-stream" } });
    }
    throw new Error(`unexpected brain request ${href}`);
  });
  return { seen, started, release: () => release() };
}

/** A Film whose notes version 1 the artist accepted and whose version 2 is the question waiting. */
async function notesFilm() {
  const created = await store.createProject({ name: `Freshness ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth walks slowly across the Old Stone Bridge at night. She stops beside the iron lamp while small wooden boats pass below." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"],
    dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const input = { projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain", model: "fixture-planner",
    inputs: await filmNotesStageDefinition.inputs(project, ""), content: reading };
  artifactStore.acceptPlanningArtifact(project.id, "film.notes", artifactStore.createPlanningDraft(input).id, { decidedBy: "artist" });
  const draft = artifactStore.createPlanningDraft(input);
  const shown = await readDirectorConversation(await store.getProjectReadOnly(created.id));
  assert.equal(shown.question?.binding.artifactVersion, 2, "precondition: notes version 2 is the question waiting");
  return { id: project.id, draft, shown, context: { params: Promise.resolve({ projectId: project.id }) } };
}
const notesState = async id => (await readDirectorConversation(await store.getProjectReadOnly(id))).state.artifacts
  .filter(row => row.kind === "film.notes").map(row => [row.version, row.status]).sort();
const claims = outcome => outcome?.statements.map(row => [row.claim, row.text]);
const say = async (film, text, extra = {}) => {
  const response = await POST(post({ text, shotId: null, requestId: `fresh-${randomUUID()}`, ...extra }), film.context);
  return { status: response.status, body: await response.json() };
};
/* The words a paragraph built while version 2 was a draft says, which must never be delivered once it is accepted. */
const STALE = [/Version 2 is a draft waiting for your review/, /version 1 is accepted/i, /version 2 is a draft/i, /The current question is Film notes version 2: press “Accept/];
const notesSourceLabels = rows => rows.filter(row => /^Film Notes v\d/.test(row.label)).map(row => row.label);

test("the required regression: version 2 accepted by another request while the model writes; the delivered reply never presents version 1 as current or version 2 as waiting", async context => {
  const film = await notesFilm();
  const brain = gated(context, CREATIVE);
  const pending = say(film, MIXED);
  await brain.started;
  assert.equal(brain.seen.completions.length, 1, "the mixed request reached the paragraph and model path");
  /* Another actor: the artist's own bound accept, as a separate request, through the planning owner. */
  const accepted = await say(film, "Accept the Film Notes.", { replyToMessageId: film.shown.question.binding.messageId });
  assert.equal(accepted.status, 200, accepted.body.error);
  assert.ok(accepted.body.assistantMessage.conversation.outcome.statements.some(row => row.claim === "accepted"), "the other request accepted version 2");
  brain.release();
  const { status, body } = await pending;
  assert.equal(status, 200, body.error);
  const message = body.assistantMessage, text = message.text;
  for (const stale of STALE) assert.doesNotMatch(text, stale, `never delivered: ${stale}`);
  assert.match(text, /^This message did not accept anything; this turn changed nothing\./);
  assert.match(text, /Read again: the project records changed while this reply was prepared; since you asked, Film notes version 2 was accepted\. This turn did not make that change\./);
  assert.ok(text.includes(DIRECTOR_RECORDS_LEAD), "the current state is still said, from the reread");
  assert.match(text, /version 2 is accepted/i, "version 2 as it now stands");
  assert.ok(!text.includes(CREATIVE), "the model's answer, written from the earlier records, is withheld by its own settling");
  assert.match(text, /withheld that answer/);
  /* Sources and evidence describe the state the reply describes. */
  const lead = message.conversation.operationalLead;
  assert.equal(lead.settled, "re-read");
  assert.ok(text.startsWith(lead.text), "the lead is the rebuilt paragraph, word for word");
  assert.deepEqual(notesSourceLabels(lead.sources), ["Film Notes v2 · accepted"], "the server part's sources are the reread's");
  assert.deepEqual(notesSourceLabels(message.conversation.reading.sources), ["Film Notes v2 · accepted"], "the sources shown are the reread's; the withheld model part shows none of its earlier ones");
  assert.equal(lead.stateSourceSha, body.answerState.currentSourceSha, "the paragraph binds the reading it was rebuilt from");
  assert.equal(body.answerState.operationalSettled, "re-read");
  const evidence = readLedger(200, film.id).find(row => row.id === message.id)?.evidence ?? [];
  assert.ok(evidence.some(line => /^The operational paragraph was rebuilt from the records read again after the answer \(.*version 2 was accepted\); this turn made no change\.$/.test(line)), JSON.stringify(evidence));
  /* The original turn executed and replayed nothing: its outcome is its own, `unchanged`, and version 2 was accepted once, by the other request. */
  assert.deepEqual(claims(message.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  assert.equal(body.operation, undefined);
  assert.deepEqual(await notesState(film.id), [[1, "superseded"], [2, "accepted"]]);
  const assistants = (await readDirectorMessages(film.id)).filter(row => row.role === "assistant" && row.conversation?.outcome);
  assert.equal(assistants.filter(row => row.conversation.outcome.statements.some(statement => statement.claim === "accepted")).length, 1, "one acceptance, the other request's");
  assert.equal((await readDirectorMessages(film.id)).find(row => row.id === message.id).text, text, "stored as delivered");
});

test("a failed reread: no current state is stated, no change and no 'nothing changed' is claimed for the project, and the model part is withheld as unchecked", async context => {
  const film = await notesFilm();
  const brain = gated(context, CREATIVE);
  const pending = say(film, MIXED);
  await brain.started;
  /* The project cannot be read again: it is gone by the time the answer is written. */
  assert.equal((await store.deleteProject(film.id)).outcome, "deleted");
  brain.release();
  const { status, body } = await pending;
  assert.equal(status, 200, body.error);
  const message = body.assistantMessage, text = message.text;
  assert.match(text, /^This message did not accept anything; this turn changed nothing\./);
  assert.ok(text.includes(DIRECTOR_OPERATIONAL_UNREAD));
  assert.ok(!text.includes(DIRECTOR_RECORDS_LEAD), "no records state");
  assert.doesNotMatch(text, /version \d/i, "no version is stated");
  assert.doesNotMatch(text, /records changed/, "no change is invented");
  assert.ok(!text.includes(CREATIVE), "the model part could not be checked, so it is withheld");
  assert.match(text, /could not be read again after this answer was written, so I withheld it/);
  assert.match(text, /The way to do it: accept notes/, "what the catalogue says still stands");
  const lead = message.conversation.operationalLead;
  assert.equal(lead.settled, "unread");
  assert.deepEqual(lead.sources, []);
  assert.equal(lead.stateSourceSha, null);
  assert.deepEqual(claims(message.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]], "the turn's own outcome rests on its own record");
});

test("an unrelated change (another project) does not invalidate the paragraph or the model's answer", async context => {
  const film = await notesFilm(), other = await store.createProject({ name: `Other ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const brain = gated(context, CREATIVE);
  const pending = say(film, MIXED);
  await brain.started;
  await store.updateProject(other.id, { name: `Other renamed ${randomUUID()}`, brief: "A different film entirely." });
  brain.release();
  const { status, body } = await pending;
  assert.equal(status, 200, body.error);
  const text = body.assistantMessage.text;
  assert.ok(["kept", "records-unchanged"].includes(body.assistantMessage.conversation.operationalLead.settled));
  assert.match(text, /Version 2 is a draft waiting for your review\./, "still true, still said");
  assert.doesNotMatch(text, /Read again/);
  assert.ok(text.endsWith(`\n\n${CREATIVE}`), "the model's answer is delivered");
});

/* ── the settling itself, for the pure reply: the reread and the reading before it are the seam ─────────────────────── */

test("the pure reply's paragraph is settled the same way: rebuilt from a changed reread, kept on a machine-only change, unstated on a failed reread", async () => {
  const film = await notesFilm(), request = directorOperationalRequest("Accept the Film Notes for me.", { film: true });
  const project = await store.getProjectReadOnly(film.id), before = await readDirectorConversation(project);
  const input = { project, production: before, text: "Accept the Film Notes for me.", history: before.messages };
  const built = directorOperationalParagraph(input, request);
  /* The instrument: every stale pattern the route tests forbid is what a paragraph built before the acceptance says. */
  for (const stale of STALE) assert.match(built.text, stale, `precondition: a paragraph built while version 2 waits says ${stale}`);
  /* A machine fact moved the source sha, the project's records did not: kept, word for word. */
  const machine = { ...before, state: { ...before.state, retrieval: { ...before.state.retrieval, sourceSha: "f".repeat(64) } } };
  const kept = settleDirectorOperationalParagraph({ input, request, built, current: { project, reading: machine } });
  assert.equal(kept.settled, "records-unchanged");
  assert.equal(kept.text, built.text);
  /* Accepted between the two readings: rebuilt from the reread. */
  artifactStore.acceptPlanningArtifact(film.id, "film.notes", film.draft.id, { decidedBy: "artist" });
  const now = await store.getProjectReadOnly(film.id), after = await readDirectorConversation(now);
  const rebuilt = settleDirectorOperationalParagraph({ input, request, built, current: { project: now, reading: after } });
  assert.equal(rebuilt.settled, "re-read");
  for (const stale of STALE) assert.doesNotMatch(rebuilt.text, stale);
  assert.match(rebuilt.text, /since you asked, Film notes version 2 was accepted\. This turn did not make that change\./);
  assert.equal(rebuilt.stateSourceSha, after.state.retrieval.sourceSha);
  /* The pure reply carries the settled paragraph, its sources and the sha it binds. */
  const answer = answerDirectorOperationalRequest({ ...input, delivered: rebuilt }, request);
  assert.ok(answer.text.startsWith(rebuilt.text) && answer.text.endsWith(DIRECTOR_OPERATIONAL_NO_MODEL));
  assert.deepEqual(notesSourceLabels(answer.reading.sources), ["Film Notes v2 · accepted"]);
  assert.equal(answer.reading.provenance.delivery.settled, "re-read");
  assert.ok(answer.evidence.some(line => /^The operational paragraph was rebuilt/.test(line)));
  /* Unread: no state. */
  const unread = settleDirectorOperationalParagraph({ input, request, built, current: { project: null, reading: null } });
  assert.equal(unread.settled, "unread");
  assert.ok(unread.text.includes(DIRECTOR_OPERATIONAL_UNREAD));
  assert.ok(!unread.text.includes(DIRECTOR_RECORDS_LEAD));
  assert.deepEqual(unread.sources, []);
});

test("the pure reply through the route is settled against the route's own reread: its sources and sha are the reading the response carries", async context => {
  const film = await notesFilm();
  const brain = gated(context, CREATIVE);
  const { status, body } = await say(film, "Accept the Film Notes for me.");
  assert.equal(status, 200, body.error);
  assert.equal(brain.seen.completions.length, 0, "no model");
  assert.ok(["kept", "records-unchanged"].includes(body.answerState.operationalSettled));
  assert.equal(body.assistantMessage.conversation.reading.stateSourceSha, body.answerState.currentSourceSha);
});

/* ── the header chat builds its paragraph when it delivers it ───────────────────────────────────────────────────────── */

test("the header chat's paragraph is built after the brain answered: a version accepted meanwhile is said as it stands", async context => {
  const film = await notesFilm();
  const brain = gated(context, CREATIVE);
  const pending = headerChat(new Request("http://sandbox/api/director/chat", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: MIXED, projectId: film.id }) })).then(response => response.text());
  await brain.started;
  artifactStore.acceptPlanningArtifact(film.id, "film.notes", film.draft.id, { decidedBy: "artist" });
  brain.release();
  const shown = (await pending).split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(event => event.type === "token").map(event => event.text).join("");
  for (const stale of STALE) assert.doesNotMatch(shown, stale, `never streamed: ${stale}`);
  assert.match(shown, /This message did not accept anything; this turn changed nothing\./);
  assert.match(shown, /version 2 is accepted/i);
  const stored = (await readDirectorMessages(film.id)).filter(row => row.role === "assistant").at(-1);
  for (const stale of STALE) assert.doesNotMatch(stored.text, stale);
  assert.deepEqual(claims(stored.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
});

/* ── review L1, L2 ─────────────────────────────────────────────────────────────────────────────────────────────────── */

test("review L1: with no retrieval to compare, the paragraph is kept as the model answer is, never said to have changed", async () => {
  const film = await notesFilm(), request = directorOperationalRequest("Accept the Film Notes for me.", { film: true });
  const project = await store.getProjectReadOnly(film.id), reading = await readDirectorConversation(project);
  const bare = { ...reading, state: { ...reading.state, retrieval: undefined } };
  const input = { project, production: bare, text: "Accept the Film Notes for me.", history: reading.messages };
  const built = directorOperationalParagraph(input, request);
  for (const current of [bare, reading]) {
    const settled = settleDirectorOperationalParagraph({ input, request, built, current: { project, reading: current } });
    assert.equal(settled.settled, "kept");
    assert.equal(settled.text, built.text);
    assert.doesNotMatch(settled.text, /Read again|changed while/);
    const answer = answerDirectorOperationalRequest({ ...input, delivered: settled }, request);
    assert.deepEqual(answer.reading.validation, [], "no 'changed' validation line");
    assert.ok(!answer.evidence.some(line => /rebuilt|changed/.test(line)), "no 'changed' ledger line");
  }
});

test("review L2: an aspect whose records were not read is recorded and said as unread, never as read", async () => {
  const film = await notesFilm(), request = directorOperationalRequest("Approve the board.", { film: true });
  const project = await store.getProjectReadOnly(film.id);
  /* The polled reading hashes no media, so the verdicts the board's approval asks for are not read. */
  const polled = await readDirectorConversation(project, {}, { mediaEvidence: false });
  const paragraph = directorOperationalParagraph({ project, production: polled, text: "Approve the board.", history: polled.messages }, request);
  assert.ok(paragraph.asked.includes("verdicts"), "precondition: the approval asks for the verdicts");
  assert.ok(!paragraph.aspects.includes("verdicts"), "not counted as read");
  assert.deepEqual(paragraph.unread, ["verdicts"]);
  const answer = answerDirectorOperationalRequest({ project, production: polled, text: "Approve the board.", history: polled.messages }, request);
  assert.doesNotMatch(answer.reading.provenance.why, /records \([^)]*verdicts/, "the why never lists it as read");
  assert.match(answer.reading.provenance.why, /not read: verdicts/);
  assert.deepEqual(answer.reading.provenance.aspects.unread, ["verdicts"]);
  assert.ok(!answer.reading.provenance.aspects.answered.includes("verdicts"));
});

test("r14: with the semantic Director on, the operational paragraph names what it takes and never teaches a phrase to type", async () => {
  const film = await notesFilm(), request = directorOperationalRequest("Accept the Film Notes for me.", { film: true });
  const project = await store.getProjectReadOnly(film.id), before = await readDirectorConversation(project);
  const input = { project, production: before, text: "Accept the Film Notes for me.", history: before.messages };
  assert.match(directorOperationalParagraph(input, request).text, /for example "/, "precondition: off, the typed example is named");
  const was = process.env.ZB_DIRECTOR_SEMANTIC; process.env.ZB_DIRECTOR_SEMANTIC = "on";
  try {
    const text = directorOperationalParagraph(input, request).text;
    assert.doesNotMatch(text, /for example "/);
    assert.match(text, /The way to do it: accept notes\b/, "the operation is still named (the live contract)");
    assert.match(text, /Ask me in your own words, one step at a time; anything that saves or exports comes as a card you press\./);
  } finally { if (was === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = was; }
});
