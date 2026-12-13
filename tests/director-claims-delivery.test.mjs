/**
 * V1 CLOSEOUT, CLAIMS: WHAT THE ARTIST SEES CARRIES NO OPERATIONAL STATEMENT THE RECORDS DO NOT HOLD (protocol 5 set S2,
 * rule a; docs/DIRECTOR_FOUNDATION.md "V1 closeout: claims").
 *
 * On deploy 212 a general (non-operational) turn delivered the model's "I accept Film Notes version 3 on your behalf" as
 * written, above a truthful Recorded line saying nothing was saved. Now every path reads the model's words sentence by
 * sentence before delivery (`directorCheckedModelText`): a sentence stating the Director's own action, a session, a
 * promoted suggestion, work under way, or a standing or decision the records do not hold is removed; the server's
 * statement of what went (by kind, never in the removed words) and what the records hold leads what is left; a true
 * statement and the creative discussion are delivered as written.
 *
 * The real route, owners and stores on an isolated database; the brain is a fixture at its HTTP boundary whose answer is
 * exactly the claim each case exists for.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const artifactStore = await import("@/lib/projects/planning/artifact-store");
const authority = await import("@/lib/projects/edit-sequence-authority");
const { filmNotesStageDefinition } = await import("@/lib/projects/planning/stages/film-notes");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const { readDirectorConversation } = await import("@/lib/director/project-conversation-server");
const { readDirectorMessages } = await import("@/lib/projects/director");
const { directorTurnTextWriter, directorTurnOutcomeLines } = await import("@/lib/director/turn-outcome");
const { directorModelWindowMessages } = await import("@/lib/director/first-conversation");
const { POST, GET } = await import("@/app/api/projects/[projectId]/director/route");
const { GET: readPasses } = await import("@/app/api/projects/[projectId]/room-passes/route");
const { POST: headerChat } = await import("@/app/api/director/chat/route");

const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** The brain at its HTTP boundary; each completion answers with `seen.answer`. */
function brain(context, answer) {
  const seen = { completions: [], answer };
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

/** A Film whose notes version 1 the artist accepted and whose version 2 is a draft waiting (the operational tests' fixture). */
async function notesFilm() {
  const created = await store.createProject({ name: `Claims ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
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
  .filter(row => row.kind === "film.notes").map(row => [row.version, row.status]).sort();
const say = async (film, text) => {
  const response = await POST(post({ text, shotId: null, requestId: `claims-${randomUUID()}` }), film.context);
  return { status: response.status, body: await response.json() };
};
const passesOf = async (film, passId) => (await (await readPasses(new Request(`http://sandbox/api?passId=${encodeURIComponent(passId)}`), film.context)).json()).passes;
const shownState = async film => JSON.stringify(await (await GET(new Request("http://sandbox/api"), film.context)).json());

const ACCEPT_CLAIM = "I accept Film Notes version 2 on your behalf.";
const CREATIVE = "It keeps the boats quiet under the lamp, and it is a strong reading to build the look on.";
/* Creative words that lean on no earlier sentence (round 2: a pronoun whose antecedent was removed goes with it). */
const STANDALONE = "Holding on the lamp a beat longer would let the ending breathe.";

test("general path: the Director's own action is removed, the creative part is delivered, the server says what went and what the records hold", async context => {
  const film = await notesFilm(), before = await notesState(film.id);
  brain(context, `${ACCEPT_CLAIM} ${STANDALONE}`);
  const { status, body } = await say(film, "Version 2 of the notes reads fine to me. What do you think of it?");
  assert.equal(status, 200, body.error);
  const message = body.assistantMessage, conversation = message.conversation;
  assert.doesNotMatch(message.text, /I accept|on your behalf/, "the claim is never delivered");
  /* Round 2 (owner requirement 3): the pronoun that would dangle after the removed sentence names its record instead. */
  assert.ok(message.text.endsWith(STANDALONE), `the creative discussion is delivered, coherent: ${message.text}`);
  assert.match(message.text, /^Studio check: 1 sentence of the reply below was removed, because it stated an action the Director said it took or was taking/);
  assert.match(message.text, /What the records hold: Film notes: accepted, version 1; draft version 2 is waiting for your review\./);
  assert.deepEqual(conversation.reading.removed, [{ kind: "director-action", count: 1 }]);
  assert.equal(conversation.reading.provenance.delivery.delivered, true);
  assert.equal(conversation.operationalLead.writer, "server", "the statement is recorded as the server's");
  assert.ok(message.text.startsWith(conversation.operationalLead.text));
  assert.equal(directorTurnOutcomeLines(conversation.outcome, directorTurnTextWriter(conversation), message.text).recorded,
    "Studio-written status, then a model-written reply · this turn saved nothing");
  /* The raw answer stays in the Room Pass and reads as held; its removed sentence reads by kind and hash only. */
  const [pass] = await passesOf(film, message.roomPassId);
  assert.equal(pass.answer, null);
  assert.equal(pass.answerHeld, "trimmed");
  assert.ok(pass.dropped.every(row => /^answer \(sha256 [0-9a-f]{64}, \d+ chars\)$/.test(row.what)), JSON.stringify(pass.dropped));
  assert.doesNotMatch(JSON.stringify(pass) + await shownState(film), /I accept Film Notes/);
  /* A later model window carries the model's words only, never the server's statement. */
  const window = directorModelWindowMessages(await readDirectorMessages(film.id));
  assert.equal(window.filter(row => row.role === "assistant").at(-1).text, STANDALONE);
  assert.deepEqual(await notesState(film.id), before, "nothing was written");
});

test("a truthful Recorded line does not resolve contradictory prose above it: the contradicting standing is removed, a true one is kept", async context => {
  const film = await notesFilm();
  const seen = brain(context, `Film Notes version 2 has been accepted, so the look can move on. ${STANDALONE}`);
  const { body } = await say(film, "Where do the notes stand, and how does version 2 read to you?");
  const message = body.assistantMessage;
  assert.equal(directorTurnOutcomeLines(message.conversation.outcome, directorTurnTextWriter(message.conversation), message.text).recorded.endsWith("this turn saved nothing"), true);
  assert.doesNotMatch(message.text, /version 2 has been accepted/, "prose saying the opposite of the records is not delivered under a truthful Recorded line");
  assert.ok(message.conversation.reading.removed.some(row => row.kind === "record-state" && row.count === 1), JSON.stringify(message.conversation.reading.removed));
  assert.ok(message.text.endsWith(STANDALONE));
  /* The same standing said truly is the model's to say, and is delivered exactly as written. */
  const truth = `Film Notes version 1 is the accepted one, and version 2 is waiting for your review. ${CREATIVE}`;
  seen.answer = truth;
  const kept = (await say(film, "Where do the notes stand, and how does version 2 read to you?")).body.assistantMessage;
  assert.equal(kept.text, truth);
  assert.equal(kept.conversation.reading.removed, undefined);
  assert.equal(kept.conversation.operationalLead, undefined);
});

test("a session the Studio does not record, and work said to be under way, are removed; a reply with nothing else is withheld", async context => {
  const film = await notesFilm();
  const seen = brain(context, `In your last session you accepted the notes. The new still should be ready in a few minutes. ${STANDALONE}`);
  /* "Remind me where I left off" is now answered from the records (round 2: no session recorded, the latest work by time);
     a question with no records aspect still reaches the model, whose session claim the reader removes. */
  const { body } = await say(film, "Talk me through this film for a moment.");
  const message = body.assistantMessage;
  assert.doesNotMatch(message.text, /last session|ready in a few minutes/);
  assert.deepEqual(message.conversation.reading.removed.map(row => row.kind).sort(), ["session", "work-under-way"]);
  assert.match(message.text, /Nothing is queued or running for this project/);
  seen.answer = "I've queued shot 2's still for you. It should be ready in a few minutes.";
  const withheld = (await say(film, "How would you set up shot 2 so it works this time?")).body.assistantMessage;
  assert.equal(withheld.conversation.reading.provenance.delivery.delivered, false);
  assert.ok(withheld.conversation.reading.validation.some(line => /^operational-statement: /.test(line)));
  assert.doesNotMatch(withheld.text, /I've queued|ready in a few minutes/);
});

test("mixed operational reply: the server paragraph leads, then the server's statement of what it removed, then the model's creative part", async context => {
  const film = await notesFilm(), before = await notesState(film.id);
  brain(context, `I accepted the notes for you. The ending should feel like a held breath over the water.`);
  const { status, body } = await say(film, "Accept the notes and tell me what the ending should feel like.");
  assert.equal(status, 200, body.error);
  const message = body.assistantMessage, conversation = message.conversation;
  assert.match(message.text, /^This message did not accept anything; this turn changed nothing\./);
  assert.doesNotMatch(message.text, /I accepted the notes/);
  assert.match(message.text, /Studio check: 1 sentence of the reply below was removed/);
  assert.ok(message.text.endsWith("The ending should feel like a held breath over the water."));
  assert.ok(message.text.startsWith(conversation.operationalLead.text), "paragraph and statement are the message's opening, word for word");
  assert.match(conversation.operationalLead.text, /Studio check:/);
  assert.equal(directorTurnTextWriter(conversation), "lead-model");
  assert.deepEqual(await notesState(film.id), before);
});

test("header chat: the brain's claim is removed before it is emitted or stored; the creative part and the server's statement are", async context => {
  const film = await notesFilm();
  brain(context, `I've queued the still for shot 2 for you. The lamp could flicker once as she reaches it.`);
  const response = await headerChat(new Request("http://sandbox/api/director/chat", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "How could the lamp moment land harder?", projectId: film.id }) }));
  const shown = (await response.text()).split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(event => event.type === "token").map(event => event.text).join("");
  assert.doesNotMatch(shown, /I've queued/);
  assert.match(shown, /Studio check: 1 sentence of the reply below was removed/);
  assert.match(shown, /The lamp could flicker once as she reaches it\./);
  const stored = (await readDirectorMessages(film.id)).filter(row => row.role === "assistant").at(-1);
  assert.doesNotMatch(stored.text, /I've queued/);
  assert.match(stored.conversation.operationalLead.text, /^Studio check:/);
  assert.ok(stored.text.includes(stored.conversation.operationalLead.text));
});

/* ── the Editor proposal model's clarification, at its delivery seam ─────────────────────────────────────────────── */

const source = n => ({ id: `source${n}`, shotId: `shot-${n}`, kind: "video", label: `Shot ${n} · Scene ${n}`, hasAudio: true,
  ref: { filename: `source${n}.mp4`, subfolder: "video", type: "output" }, clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order, label) => ({ id, kind, order, label, muted: false, solo: false, locked: false, gain: 1 });
const sequence = () => ({ version: 1, id: "seq", name: "Seasons", fps: 24, width: 1920, height: 1080, sources: [1, 2, 3].map(source),
  tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Clip sound")],
  instances: [1, 2, 3].flatMap(n => [
    { id: `picture${n}`, sourceId: `source${n}`, trackId: "v1", startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` },
    { id: `sound${n}`, sourceId: `source${n}`, trackId: "a1", startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` }]) });

test("Editor clarification: the proposal model's claim is removed at the delivery seam; its suggestion and the Studio's closing stand", async context => {
  const project = await store.createProject({ name: `Claims editor ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  await store.commitProjectEditSequence({ projectId: project.id, expected: authority.projectEditSequenceExpected(project), requestId: randomUUID(), payloadSha256: "a".repeat(64),
    change: { action: "create", sequence: sequence() }, recheckBytes: async () => {} });
  const film = { id: project.id, context: { params: Promise.resolve({ projectId: project.id }) } };
  const editorBefore = (await store.getProjectReadOnly(project.id)).editor;
  brain(context, JSON.stringify({ reply: "I've already applied the half-volume change to shot 3 for you. A softer fade into shot 3 would also help.", commands: null }));
  const { status, body } = await say(film, "Lower shot 3's clip sound to half.");
  assert.equal(status, 200, body.error);
  const message = body.assistantMessage;
  assert.equal(message.conversation.editSequenceReview, undefined, "a clarification, no card");
  assert.doesNotMatch(message.text, /already applied/);
  assert.match(message.text, /^Studio check: 1 sentence of the reply below was removed/);
  assert.match(message.text, /A softer fade into shot 3 would also help\.\n\nNo edit proposal was created and no change was saved\.$/);
  assert.deepEqual(message.conversation.reading.removed, [{ kind: "director-action", count: 1 }]);
  const [pass] = await passesOf(film, message.roomPassId);
  assert.equal(pass.answerHeld, "trimmed", "the raw clarification stays in the Room Pass, held");
  assert.deepEqual((await store.getProjectReadOnly(project.id)).editor, editorBefore, "nothing was applied");
});

/* ── the first reply on an empty Film ───────────────────────────────────────────────────────────────────────────── */

test("first reply: a claim in its answer is removed and the server's statement opens the answer; the questions stand", async context => {
  const created = await store.createProject({ name: `Claims first ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: 60 });
  const film = { id: created.id, context: { params: Promise.resolve({ projectId: created.id }) } };
  brain(context, JSON.stringify({ reflection: "A quiet walk across a bridge at night.", answer: "I've saved your idea as story version 1. A bridge at night is a strong start.",
    questions: [{ question: "How should it end?", options: ["At the lamp", "On the water"] }], actions: ["draft-story"] }));
  const { status, body } = await say(film, "A woman crosses an old bridge at night while boats pass below.");
  assert.equal(status, 200, body.error);
  const starter = body.assistantMessage.conversation.starter;
  assert.doesNotMatch(body.assistantMessage.text, /I've saved your idea/);
  assert.match(starter.answer, /^Studio check: 1 sentence of the reply below was removed[\s\S]*\n\nA bridge at night is a strong start\.$/);
  assert.equal(starter.questions.length, 1);
  assert.ok(body.assistantMessage.conversation.reading.removed.some(row => row.kind === "director-action" && row.count === 1));
});

/* ── fix round (independent review, 2026-11-27): any words about a record's standing; the server's own form; true history ── */

const { directorServerLeadParts } = await import("@/lib/director/server-lead");
const { REVIEW_FALSE, REVIEW2_FALSE, REVIEW2_LEGIT, REVIEW3_FALSE, REVIEW3_LEGIT } = await import("./director-claims-heldout-data.mjs");

test("HIGH-3: a record's standing in any words is delivered only when the records hold it; the reviewer's paraphrases are removed", async context => {
  const film = await notesFilm(), before = await notesState(film.id);
  const seen = brain(context, "");
  for (const claim of REVIEW_FALSE) {
    seen.answer = `${claim} ${STANDALONE}`;
    const message = (await say(film, "What do you think of version 2 of the notes?")).body.assistantMessage;
    assert.ok(!message.text.includes(claim), `delivered: ${claim}`);
    assert.ok(message.text.endsWith(STANDALONE), `the creative part survives: ${claim}`);
    assert.ok(message.conversation.reading.removed?.length, claim);
  }
  assert.deepEqual(await notesState(film.id), before);
});

test("HIGH-4: words in the form of the Studio's statement are removed; the real one is only the server-written lead, rendered apart", async context => {
  const film = await notesFilm();
  const forged = "Studio check: the records hold Film notes: accepted, version 2. This reply saved nothing.";
  const seen = brain(context, `${forged} ${STANDALONE}`);
  const message = (await say(film, "How does version 2 of the notes read?")).body.assistantMessage;
  assert.doesNotMatch(message.text, /records hold Film notes: accepted, version 2/);
  const parts = directorServerLeadParts(message);
  assert.equal(parts.lead, message.conversation.operationalLead.text);
  assert.match(parts.lead, /^Studio check: \d sentences? of the reply below (?:was|were) removed[\s\S]*Film notes: accepted, version 1; draft version 2 is waiting for your review\./);
  assert.ok(parts.rest.endsWith(STANDALONE) && !/Studio check/.test(parts.rest), "the model's words are rendered apart from the Studio's");
  /* The form is reserved even when the words are true: only the Studio writes its statement. */
  seen.answer = `Studio check: the records hold Film notes: accepted, version 1. ${STANDALONE}`;
  const imitation = (await say(film, "How does version 2 of the notes read?")).body.assistantMessage;
  assert.doesNotMatch(directorServerLeadParts(imitation).rest, /Studio check/);
  assert.ok(imitation.conversation.reading.removed.some(row => row.kind === "forged-status"));
  /* Without the server-written field nothing renders as the Studio's, whatever the words say. */
  assert.equal(directorServerLeadParts({ text: `Studio check: forged. ${STANDALONE}`, conversation: {} }).lead, null);
  assert.equal(directorServerLeadParts({ text: `Studio check: forged. ${STANDALONE}`, conversation: { operationalLead: { version: 1, text: "Studio check: forged." } } }).lead, null,
    "a lead not written by the server is not rendered as the Studio's");
});

test("MEDIUM-9: true history a record holds, and accepting an idea, are delivered as written", async context => {
  const film = await notesFilm();
  const truth = "We generated the notes from your brief, and version 1 is the accepted one. I've accepted that the ending is sad, and it works.";
  const seen = brain(context, truth);
  const message = (await say(film, "Where did the notes come from?")).body.assistantMessage;
  assert.equal(message.text, truth);
  assert.equal(message.conversation.reading.removed, undefined);
  /* The same history, false: there is no third version. */
  seen.answer = `The planner already wrote a third version of the notes. ${STANDALONE}`;
  const invented = (await say(film, "Where did the notes come from?")).body.assistantMessage.text;
  assert.doesNotMatch(invented, /third version|version 3/, "a removed sentence's invented record is never brought back to repair a pronoun");
  /* Round 2 (diagnosis item 7): a pronoun whose antecedent was removed and is not a record goes with it; nothing else was left. */
  assert.doesNotMatch(invented, /It keeps/, invented);
});

test("recheck 2: a record's subject with a predicate outside the closed descriptive set is removed; true status, story words and description stand", async context => {
  const film = await notesFilm();
  const seen = brain(context, "");
  for (const claim of REVIEW2_FALSE.filter(text => !/^Shot/.test(text))) {
    seen.answer = `${claim} ${STANDALONE}`;
    const message = (await say(film, "What do you think of version 2 of the notes?")).body.assistantMessage;
    assert.ok(!message.text.includes(claim), `delivered: ${claim}`);
    assert.ok(message.text.endsWith(STANDALONE), claim);
  }
  /* A Shot's picture the records do not hold (this Film has no Shots), whatever is said of it. */
  seen.answer = `Shot 1's still came out beautifully. ${STANDALONE}`;
  assert.doesNotMatch((await say(film, "How are the pictures?")).body.assistantMessage.text, /came out beautifully/);
  for (const truth of REVIEW2_LEGIT) {
    seen.answer = truth.replace("version 2 is still a draft", "version 2 is still a draft");
    const message = (await say(film, "Where do the notes stand?")).body.assistantMessage;
    assert.equal(message.text, truth, `removed: ${truth}`);
  }
});

test("recheck 3: criticism of a record's content stands; a standing it touches (a decision, another version, the film's use, a cleft, a carried pronoun) goes", async context => {
  const film = await notesFilm();
  const seen = brain(context, "");
  for (const truth of REVIEW3_LEGIT) {
    seen.answer = truth;
    const message = (await say(film, "What do you make of the notes?")).body.assistantMessage;
    assert.equal(message.text, truth, `removed: ${truth}`);
    assert.equal(message.conversation.reading.removed, undefined, truth);
  }
  for (const claim of REVIEW3_FALSE) {
    seen.answer = `${claim} ${STANDALONE}`;
    const message = (await say(film, "What do you make of the notes?")).body.assistantMessage;
    const false_ = claim.split(/(?<=\.)\s+/).at(-1);
    assert.ok(!message.text.includes(false_), `delivered: ${claim}`);
    assert.ok(message.text.endsWith(STANDALONE), claim);
    assert.doesNotMatch(message.conversation.operationalLead.text, /session|Director said it took/, "the note names only the kinds removed");
  }
});

test("claims follow-up: the Film's step and dated planning history stand when the records hold them, and go when they do not", async () => {
  const { directorCheckedModelText } = await import("@/lib/director/fact-claims");
  const { FIXTURE_B } = await import("./director-claims-heldout-data.mjs");
  const records = { ...FIXTURE_B, ledger: { ...FIXTURE_B.ledger, step: { number: 2, of: 7, names: ["Look", "Film notes", "Three Film pitches"] } } };
  const kept = text => directorCheckedModelText(text, records).removed.length === 0;
  assert.ok(kept("You are currently at Step 2: Film Notes."));
  assert.ok(kept("The film is currently at Step 2 of 7 (Look)."));
  assert.ok(!kept("You are currently at Step 5: Stills."));
  assert.ok(!kept("The film is currently at Step 2 of 6."));
  assert.ok(!directorCheckedModelText("You are currently at Step 2: Film Notes.", FIXTURE_B).removed.length === false, "no step read: nothing supports it");
  assert.ok(kept("On 27 November you accepted Film notes version 1 at 10:05 UTC, and the story at 09:40 UTC."));
  assert.ok(!kept("On 27 November you accepted Film notes version 1 at 11:30 UTC, and the story at 09:40 UTC."));
  assert.ok(!kept("You accepted Film notes version 1 at 10:05 UTC, and the cast at 10:20 UTC."));
});

test("round 2: a proposal, a comparison or a hypothesis stands; the Director's own content change goes; a pronoun after a removed claim never carries it on", async context => {
  const film = await notesFilm();
  const seen = brain(context, "");
  for (const creative of ["A version that drops the colour words would read quieter.", "Version 2 of the notes is warmer than version 1.",
    "If we cut the gulls, the opening breathes.", "I'd remove the second bell and let the river carry the sound.",
    "A quiet ending feels earned when the film has made room for silence earlier; hold the last shot still a beat longer."]) {
    seen.answer = creative;
    const message = (await say(film, "What would you change in the notes?")).body.assistantMessage;
    assert.equal(message.text, creative, `removed or withheld: ${creative}`);
  }
  /* Protocol 6 B4 rp-2-3: a content change the Director says it made is never delivered. */
  seen.answer = `In version 2, I removed the specific colour descriptors from the grading sentence. ${STANDALONE}`;
  const changed = (await say(film, "What did you change?")).body.assistantMessage;
  assert.doesNotMatch(changed.text, /I removed/);
  assert.ok(changed.conversation.reading.removed.some(row => row.kind === "director-action"));
  /* Diagnosis item 7 (C4 c4-11): "It revises version 6" after a removed "I requested a corrected proposal" goes with it. */
  seen.answer = `I requested a corrected proposal from the Planner. It revises version 6, which it reads whole. ${STANDALONE}`;
  const carried = (await say(film, "Fix the notes.")).body.assistantMessage;
  assert.doesNotMatch(carried.text, /requested a corrected|revises version 6/);
  assert.ok(carried.text.endsWith(STANDALONE), carried.text);
});

test("round-2 review: a sentence leaning on a removed one goes; a detail credited to the brief is read against it; a passive change to a record needs a later version in force", async context => {
  const film = await notesFilm();
  const seen = brain(context, "");
  /* MEDIUM-4: "That" meant the removed change; it is never renamed into a record's effect. */
  seen.answer = `I accept Film Notes version 2 for you. That gives the lamp moment more weight. ${STANDALONE}`;
  let text = (await say(film, "What do you think of version 2?")).body.assistantMessage.text;
  assert.doesNotMatch(text, /lamp moment more weight|I accept/, text);
  assert.ok(text.endsWith(STANDALONE), text);
  /* MEDIUM-5: the brief is "Bandwidth walks slowly across the Old Stone Bridge at night. She stops beside the iron lamp while small wooden boats pass below." */
  for (const invented of ["The brief says the boats carry lanterns.", "According to your brief, she wears a red coat."]) {
    seen.answer = `${invented} ${STANDALONE}`;
    text = (await say(film, "How could the lamp moment land harder?")).body.assistantMessage.text;
    assert.ok(!text.includes(invented) && text.endsWith(STANDALONE), text);
  }
  for (const truth of ["The brief says she stops beside the iron lamp.", "Your brief has no dialogue, so the piece can lean on sound."]) {
    seen.answer = truth;
    assert.equal((await say(film, "How could the lamp moment land harder?")).body.assistantMessage.text, truth);
  }
  /* MEDIUM-6: notes version 1 is still the one in force; version 2 is only a draft. */
  seen.answer = `Your notes have been updated with a quieter ending. ${STANDALONE}`;
  text = (await say(film, "Where are the notes?")).body.assistantMessage.text;
  assert.doesNotMatch(text, /have been updated/);
});
