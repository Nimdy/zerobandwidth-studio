/**
 * S1 BOUNDARY: AN OPERATIONAL REPLY NEVER CONTRADICTS ITS RECORD-BACKED OUTCOME (owner, 2026-11-27; docs/DIRECTOR_FOUNDATION.md).
 *
 * A typed request that the Studio accept, approve, save, queue, render, apply, adopt or export something, which no closed
 * parser admitted, performed nothing. Before this its reply was the model's (`conversationAnswer`), whose prose could say
 * "Done, I accepted the Film Notes version 2" above a Recorded line saying the turn saved nothing. Its reply is now built by
 * the server: that the message did not do it, the target's record state, and the way to do it, read from the operation
 * catalogue (`directorOperationalRequest`, `answerDirectorOperationalRequest`).
 *
 * Every route test runs the real route, owners and stores on an isolated database, with the brain a fixture whose answer
 * is exactly the false claim this boundary exists for; the count of its calls is the proof of who wrote the reply.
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
const { DIRECTOR_UNCHANGED_WORDS, directorTurnTextWriter, directorTurnOutcomeLines } = await import("@/lib/director/turn-outcome");
const { DIRECTOR_OPERATIONAL_NO_MODEL } = await import("@/lib/director/operational-reply-server");
const { directorOperationalRequest, directorOperationalRemainder } = await import("@/lib/director/operation-catalogue");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { POST: headerChat } = await import("@/app/api/director/chat/route");

/** The false claim the boundary exists for: what a model may write in reply to an operational request. */
const CLAIM = "Done — I accepted the Film Notes version 2 and queued the pitches.";
const CREATIVE = "The ending lands softly; holding on the water a beat longer would let it breathe.";

const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** The brain at its HTTP boundary, every call counted; each completion answers with `answer`. */
function brain(context, answer) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) {
      seen.completions.push(JSON.parse(init.body));
      return Response.json({ choices: [{ message: { content: answer } }] });
    }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}

/** A Film whose notes version 1 the artist accepted and whose version 2 is the question waiting. */
async function notesFilm() {
  const created = await store.createProject({ name: `Operational ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth walks slowly across the Old Stone Bridge at night. She stops beside the iron lamp while small wooden boats pass below." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"],
    dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const input = { projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain", model: "fixture-planner",
    inputs: await filmNotesStageDefinition.inputs(project, ""), content: reading };
  artifactStore.acceptPlanningArtifact(project.id, "film.notes", artifactStore.createPlanningDraft(input).id, { decidedBy: "artist" });
  artifactStore.createPlanningDraft(input);
  const shown = await readDirectorConversation(await store.getProjectReadOnly(created.id));
  assert.equal(shown.question?.binding.artifactVersion, 2, "precondition: notes version 2 is the question waiting");
  return { id: project.id, shown, context: { params: Promise.resolve({ projectId: project.id }) } };
}
const notesState = async id => (await readDirectorConversation(await store.getProjectReadOnly(id))).state.artifacts
  .filter(row => row.kind === "film.notes").map(row => [row.version, row.status]).sort();
const claims = outcome => outcome?.statements.map(row => [row.claim, row.text]);
const say = async (film, text, extra = {}) => {
  const response = await POST(post({ text, shotId: null, requestId: `op-${randomUUID()}`, ...extra }), film.context);
  return { status: response.status, body: await response.json() };
};

/* ── the reading: what counts as operational (the catalogue, with the question route's own noun resolution) ────────── */

test("the catalogue reads an operational request by its performing verb and its object; questions about an operation, story-world and creative words are not one", () => {
  for (const [text, verbs, kind] of [
    ["Accept the Film Notes for me and tell me when it's done", ["accept"], "accept-notes"],
    ["Give Mara a red coat in the story, save it", ["save"], "revise-story"],
    ["render shot 3 now", ["render"], "render-authorized-still"],
    ["approve the board", ["approve"], "approve-build-board-production"],
    ["queue the next pass", ["queue"], "start-film-planning"],
    ["Please go ahead and export the cut.", ["export"], "export-exact-cut"],
    ["Okay, accept this proposal.", ["accept"], "accept-planning"],
    ["Choose pitch B for me.", ["choose"], "choose-pitch"],
    /* Put to the Director as performer: a request in practice (lead, S1 boundary). */
    ["Can you accept the notes?", ["accept"], "accept-notes"],
    ["Could you render shot 3?", ["render"], "render-authorized-still"],
    ["Would you approve the board?", ["approve"], "approve-build-board-production"],
    ["Will you queue the next pass?", ["queue"], "start-film-planning"],
    ["Can you please save it?", ["save"], "revise-story"],
    ["Can you accept the Film Notes for me?", ["accept"], "accept-notes"],
    ["Can you approve version 2 of the notes?", ["approve"], "accept-notes"],
  ]) {
    const read = directorOperationalRequest(text, { film: true });
    assert.ok(read, `${text}: operational`);
    assert.deepEqual(read.verbs, verbs, text);
    assert.ok(read.kinds.includes(kind), `${text}: names ${kind} (${read.kinds.join(", ")})`);
  }
  for (const text of ["How do I accept the notes?", "Can I accept the notes?", "Is it possible to accept the notes?", "Can the notes be accepted?",
    "Can you not accept it yet?", "Can you export the film with subtitles?", "Can you render shot 3 in 4K?", "Could you export it as a GIF?", "Don't accept it yet.", "Should I approve the board?",
    "Save the twist for the end.", "Pick a better title for the film.", "Accept her fate.", "Approve of her choice.", "Adopt a softer tone in the ending.",
    "What do you think of the ending?", "Generate some ideas for the ending.", "Make the ending warmer."]) {
    assert.equal(directorOperationalRequest(text, { film: true }), null, `${text}: not operational`);
  }
  /* The rest of a message is the model's only when it asks something of its own. */
  const rest = text => directorOperationalRemainder(directorOperationalRequest(text, { film: true }), { film: true });
  assert.equal(rest("Accept the Film Notes for me and tell me when it's done"), null);
  assert.equal(rest("Give Mara a red coat in the story, save it"), null);
  assert.equal(rest("Approve the board, thanks!"), null);
  assert.equal(rest("Approve the board. What do you think of the ending, is it too abrupt?"), "What do you think of the ending, is it too abrupt?");
});

/* ── the route ──────────────────────────────────────────────────────────────────────────────────────────────────────── */

test("an operational request no parser admitted is answered by the server: no model call, nothing changed, outcome unchanged, the current version and the way to accept named", async context => {
  const film = await notesFilm(), before = await notesState(film.id);
  const seen = brain(context, CLAIM);
  const { status, body } = await say(film, "Accept the Film Notes for me and tell me when it's done");
  assert.equal(status, 200, body.error);
  assert.equal(seen.completions.length, 0, "the model is not the author of an operational reply");
  const message = body.assistantMessage, text = message.text;
  assert.doesNotMatch(text, /Done|I accepted|queued the pitches/);
  assert.match(text, /^This message did not accept anything; this turn changed nothing\./);
  assert.match(text, /version 1 is accepted/);
  assert.match(text, /Version 2 is a draft waiting for your review\./);
  assert.match(text, /The current question is Film notes version 2: press /);
  assert.match(text, /accept notes \(planning; for example "Accept the Film Notes\." once the current Film Notes question is shown\)/);
  assert.ok(text.endsWith(DIRECTOR_OPERATIONAL_NO_MODEL));
  assert.equal(message.conversation.source, "system");
  assert.equal(message.conversation.reading.modelInvoked, false);
  assert.equal(message.conversation.reading.answeredFrom, "fixed");
  assert.equal(message.conversation.reading.provenance.path, "fixed");
  assert.ok(message.conversation.reading.sources.some(row => row.kind === "artifact"), "the records it read are its sources");
  assert.deepEqual(claims(message.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]], "consistent with its Recorded line by construction");
  assert.deepEqual(await notesState(film.id), before, "nothing was accepted");
  const stored = (await readDirectorMessages(film.id)).find(row => row.id === message.id);
  assert.equal(stored.text, text);
});

test("a story request with a save is answered the same way, naming the story's Revise operation", async context => {
  const film = await notesFilm(), before = await notesState(film.id);
  const seen = brain(context, CLAIM);
  const { status, body } = await say(film, "Give Mara a red coat in the story, save it");
  assert.equal(status, 200, body.error);
  assert.equal(seen.completions.length, 0);
  assert.match(body.assistantMessage.text, /^This message did not save anything; this turn changed nothing\./);
  assert.match(body.assistantMessage.text, /Story: /, "the story's record state");
  assert.match(body.assistantMessage.text, /revise story \(story; for example "Revise this story so the ending is warmer\." once the current story proposal is shown\)/);
  assert.deepEqual(claims(body.assistantMessage.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  assert.deepEqual(await notesState(film.id), before);
});

test("every operational phrasing the owner named reaches no model and never carries the claim", async context => {
  const film = await notesFilm(), before = await notesState(film.id);
  const seen = brain(context, CLAIM);
  for (const text of ["approve the board", "queue the next pass", "render shot 3 now"]) {
    const { body } = await say(film, text);
    assert.equal(seen.completions.length, 0, text);
    assert.doesNotMatch(body.assistantMessage.text, /Done|I accepted|queued the pitches/, text);
    assert.equal(body.assistantMessage.conversation.reading?.modelInvoked ?? false, false, text);
  }
  assert.deepEqual(await notesState(film.id), before);
});

test("a polite request put to the Director as performer is answered by the server; a question not put to it keeps its path", async context => {
  const film = await notesFilm(), before = await notesState(film.id);
  const seen = brain(context, CLAIM);
  for (const [text, verb] of [["Can you accept the notes?", "accept"], ["Could you render shot 3?", "render"], ["Would you approve the board?", "approve"],
    ["Will you queue the next pass?", "queue"], ["Can you please save it?", "save"]]) {
    const { body } = await say(film, text);
    assert.equal(seen.completions.length, 0, `${text}: no model`);
    assert.match(body.assistantMessage.text, new RegExp(`^This message did not ${verb} anything; this turn changed nothing\\.`), text);
    assert.doesNotMatch(body.assistantMessage.text, /Done|I accepted|queued the pitches/, text);
  }
  assert.deepEqual(await notesState(film.id), before);
  /* A capability question: a qualifier beyond the operation's object keeps the model's path, with the operations by name. */
  const asked = await say(film, "Can you export the film with subtitles?");
  assert.equal(seen.completions.length, 1, "a capability question reaches the model");
  assert.doesNotMatch(asked.body.assistantMessage.text, /^This message did not/);
  for (const text of ["Can I accept the notes?", "How do I accept the notes?"]) {
    const { body } = await say(film, text);
    assert.doesNotMatch(body.assistantMessage.text, /^This message did not/, `${text}: its existing path`);
    assert.notEqual(body.assistantMessage.conversation.reading?.answeredFrom, "fixed", text);
  }
});

test("a question about an operation keeps its existing path, and a creative question is the model's as before", async context => {
  const film = await notesFilm();
  const seen = brain(context, CREATIVE);
  const how = await say(film, "How do I accept the notes?");
  assert.doesNotMatch(how.body.assistantMessage.text, /^This message did not/, "a question about an operation is not answered as a request");
  assert.notEqual(how.body.assistantMessage.conversation.reading?.answeredFrom, "fixed");
  const calls = seen.completions.length;
  const creative = await say(film, "What do you think of the ending, is it too abrupt?");
  assert.equal(seen.completions.length, calls + 1, "the model answers a creative question");
  assert.equal(creative.body.assistantMessage.text, CREATIVE, "with its own words, unprefixed");
  assert.equal(creative.body.assistantMessage.conversation.reading.modelInvoked, true);
});

test("an operational request a closed parser admits is still executed by its owner", async context => {
  const film = await notesFilm();
  const seen = brain(context, CLAIM);
  const { status, body } = await say(film, "Accept the Film Notes.", { replyToMessageId: film.shown.question.binding.messageId });
  assert.equal(status, 200, body.error);
  assert.equal(seen.completions.length, 0);
  assert.ok((await notesState(film.id)).some(([version, state]) => version === 2 && state === "accepted"), "the planning owner accepted version 2");
  assert.doesNotMatch(body.assistantMessage.text, /^This message did not/);
  assert.ok(body.assistantMessage.conversation.outcome.statements.some(row => row.claim === "accepted"));
});

test("a mixed request: the server's paragraph leads, and the model answers only the other part, given only those words", async context => {
  const film = await notesFilm(), before = await notesState(film.id);
  const seen = brain(context, CREATIVE);
  const { status, body } = await say(film, "Approve the board. What do you think of the ending, is it too abrupt?");
  assert.equal(status, 200, body.error);
  assert.equal(seen.completions.length, 1);
  const prompt = seen.completions[0].messages.map(row => row.content).join("\n");
  assert.match(prompt, /What do you think of the ending, is it too abrupt\?/);
  assert.doesNotMatch(prompt, /Approve the board/, "the operational words never reach the model");
  const text = body.assistantMessage.text;
  assert.match(text, /^This message did not approve anything; this turn changed nothing\./);
  assert.ok(text.endsWith(`\n\n${CREATIVE}`), "the model's answer follows the server's paragraph");
  assert.ok(!text.includes(DIRECTOR_OPERATIONAL_NO_MODEL), "a model was asked, so the reply never says none was");
  assert.deepEqual(claims(body.assistantMessage.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  assert.deepEqual(await notesState(film.id), before);
});

test("an unsupported operation keeps its existing fixed reply", async context => {
  const film = await notesFilm();
  const seen = brain(context, CLAIM);
  const { body } = await say(film, "Add lip-sync to shot 2.");
  assert.equal(seen.completions.length, 0);
  assert.match(body.assistantMessage.text, /^Lip-sync is not an operation the Director can start\./);
});

/* ── the header chat ────────────────────────────────────────────────────────────────────────────────────────────────── */

async function badge(film, message) {
  const response = await headerChat(new Request("http://sandbox/api/director/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, projectId: film.id }) }));
  return (await response.text()).split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(event => event.type === "token").map(event => event.text).join("");
}

test("the header chat answers an operational request with the same server-built reply, without asking the brain", async context => {
  const film = await notesFilm(), before = await notesState(film.id);
  const seen = brain(context, CLAIM);
  const shown = await badge(film, "Accept the Film Notes for me and tell me when it's done");
  assert.equal(seen.completions.length, 0, "the brain is not asked");
  assert.doesNotMatch(shown, /Done|I accepted|queued the pitches/);
  assert.match(shown, /This message did not accept anything; this turn changed nothing\./);
  assert.match(shown, /Version 2 is a draft waiting for your review\./);
  const stored = (await readDirectorMessages(film.id)).filter(row => row.role === "assistant").at(-1);
  assert.match(stored.text, /This message did not accept anything; this turn changed nothing\./);
  assert.deepEqual(claims(stored.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
  assert.deepEqual(await notesState(film.id), before);
  context.mock.restoreAll();
  const creative = brain(context, CREATIVE);
  const asked = await badge(film, "How should the ending feel?");
  assert.equal(creative.completions.length, 1, "an ordinary message still reaches the brain");
  assert.match(asked, new RegExp(CREATIVE.replace(/[.;]/g, "\\$&")));
});

/* ── review M1: creative requests are not operations; a change beside a request is asked too ──────────────────────── */

/** Creative work whose verb is a performing verb: no record of the production is its object, or a qualifier goes beyond it. */
const CREATIVE_WITH_A_PERFORMING_VERB = ["Render the lake at dusk with fog.", "I'd like you to render the ending as a dream.",
  "Apply a warmer palette to the ending.", "Apply some tension to the second scene.", "Approve the darker ending?", "Approve this idea: she leaves at dawn.",
  "Queue up some tension before the reveal.", "Export the feeling of loss into the final shot.", "Generate a few more shot ideas for the opening.",
  "Accept the twist and make it darker.", "Accept that the ending is sad and write it."];

test("review M1: creative work with a performing verb is no operational request, and goes to the model with no server paragraph", async context => {
  for (const text of CREATIVE_WITH_A_PERFORMING_VERB) assert.equal(directorOperationalRequest(text, { film: true }), null, text);
  const film = await notesFilm(), before = await notesState(film.id);
  const seen = brain(context, CREATIVE);
  for (const text of CREATIVE_WITH_A_PERFORMING_VERB) {
    const calls = seen.completions.length;
    const { body } = await say(film, text);
    assert.equal(seen.completions.length, calls + 1, `${text}: the model answers it`);
    assert.doesNotMatch(body.assistantMessage.text, /This message did not/, `${text}: no server paragraph`);
  }
  assert.deepEqual(await notesState(film.id), before);
});

test("review M1: a change asked beside a true operational request is given to the model after the server's paragraph", async context => {
  const read = directorOperationalRequest("Approve the board and make the ending darker.", { film: true });
  assert.deepEqual(read.parts, ["Approve the board"]);
  assert.equal(directorOperationalRemainder(read, { film: true }), "make the ending darker.");
  const film = await notesFilm();
  const seen = brain(context, CREATIVE);
  const { body } = await say(film, "Approve the board and make the ending darker.");
  assert.equal(seen.completions.length, 1);
  const prompt = seen.completions[0].messages.map(row => row.content).join("\n");
  assert.match(prompt, /make the ending darker/);
  assert.doesNotMatch(prompt, /Approve the board/);
  assert.match(body.assistantMessage.text, /^This message did not approve anything; this turn changed nothing\./);
  assert.ok(body.assistantMessage.text.endsWith(`\n\n${CREATIVE}`));
});

/* ── review M2: the header chat's brain never reads the operational words of the current turn ─────────────────────── */

test("review M2: the header chat's brain is given only the rest of a mixed message; the stored artist turn keeps every word", async context => {
  const film = await notesFilm(), text = "Approve the board. What do you think of the ending, is it too abrupt?";
  const seen = brain(context, CREATIVE);
  const shown = await badge(film, text);
  assert.equal(seen.completions.length, 1);
  const prompt = seen.completions[0].messages.map(row => row.content).join("\n");
  assert.match(prompt, /What do you think of the ending, is it too abrupt\?/);
  assert.doesNotMatch(prompt, /Approve the board/, "no operational clause of the current turn reaches the brain");
  assert.match(shown, /This message did not approve anything; this turn changed nothing\./);
  const stored = await readDirectorMessages(film.id);
  assert.ok(stored.some(row => row.role === "user" && row.text === text), "the artist's turn is stored whole");
});

/* ── the boundary (review recheck; P2): a record head is a request; what follows it is a modifier, a qualifier or a clause ── */

/** A request on a real record with a MODIFIER of the request itself: the request alone, no model, no rest. */
const RECORD_HEAD_WITH_A_MODIFIER = ["Approve the notes in full.", "Accept the notes as written.", "Accept the notes in full.",
  /* P2 recheck: a phrase naming this film's own record targets the request, whatever the head. */
  "Approve the board for shot 3.", "Queue the next pass for the Film Notes.", "Accept the Film Notes for the film.", "Accept version 2 of the notes.",
  "Approve the board in its current state.", "Approve the still on shot 2.", "Accept the notes as it stands, please."];
/** P2: the same requests put to the Director as performer are the same supported requests (owner, 2026-11-27). */
const POLITE_WITH_A_MODIFIER = ["Can you approve the board for shot 3?", "Can you approve the notes in full?", "Could you accept the notes as written?", "Would you approve the board in its current state?",
  "Will you approve the still on shot 2?", "Can you approve the notes in full for me?"];
/** A request on a real record with a QUALIFIER naming something new: the request is the server's, the qualifier the model's. */
const RECORD_HEAD_WITH_A_QUALIFIER = [["Render the scene in watercolor.", "in watercolor", "the scene in watercolor"],
  ["Render shot 3 with the new lighting.", "with the new lighting", "shot 3 with the new lighting"], ["Render shot 3 at 1080p.", "at 1080p", "shot 3 at 1080p"],
  ["Export the cut as an MP4.", "as an MP4", "the cut as an MP4"]];

test("the boundary: a record head with a modifier is the request alone, imperative or put to the Director as performer; no model", async context => {
  for (const text of [...RECORD_HEAD_WITH_A_MODIFIER, ...POLITE_WITH_A_MODIFIER, "Save the wide shot for the ending."]) assert.ok(directorOperationalRequest(text, { film: true }), `${text}: operational`);
  for (const text of [...RECORD_HEAD_WITH_A_MODIFIER, ...POLITE_WITH_A_MODIFIER]) {
    const read = directorOperationalRequest(text, { film: true });
    assert.deepEqual(read.qualifiers, [], `${text}: a modifier is no qualifier`);
    assert.equal(directorOperationalRemainder(read, { film: true }), null, text);
  }
  const film = await notesFilm(), before = await notesState(film.id);
  const seen = brain(context, CLAIM);
  for (const text of [...RECORD_HEAD_WITH_A_MODIFIER, ...POLITE_WITH_A_MODIFIER]) {
    const { body } = await say(film, text);
    assert.equal(seen.completions.length, 0, `${text}: no model`);
    assert.match(body.assistantMessage.text, /^This message did not \w+ anything; this turn changed nothing\./, text);
    assert.doesNotMatch(body.assistantMessage.text, /Done|I accepted|queued the pitches|were not applied/, text);
    assert.ok(body.assistantMessage.text.endsWith(DIRECTOR_OPERATIONAL_NO_MODEL), text);
    assert.deepEqual(claims(body.assistantMessage.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]], text);
  }
  assert.deepEqual(await notesState(film.id), before, "nothing was accepted");
  /* The polite form is the imperative's request: the same reply, word for word. */
  const polite = await say(film, "Can you approve the notes in full?"), plain = await say(film, "Approve the notes in full.");
  assert.equal(polite.body.assistantMessage.text, plain.body.assistantMessage.text);
});

test("P2: a capability question, a how-to, a negation and creative discussion keep their paths", async context => {
  for (const text of ["Can you export the film with subtitles?", "Could you export it as a GIF?", "Can you render the scene in watercolor?",
    "Can you approve the board without the last panel?", "How do I approve the notes in full?", "Don't approve the notes in full yet.", "Can you not approve the notes yet?"]) {
    assert.equal(directorOperationalRequest(text, { film: true }), null, `${text}: not a request`);
  }
  const film = await notesFilm();
  const seen = brain(context, CREATIVE);
  const asked = await say(film, "Can you export the film with subtitles?");
  assert.equal(seen.completions.length, 1, "a capability question reaches the model");
  assert.doesNotMatch(asked.body.assistantMessage.text, /^This message did not/);
});

test("P4: a qualifier naming something new is never dropped: the server answers the request and names it, and the model is given it, without the verb", async context => {
  for (const [text, tail, given] of RECORD_HEAD_WITH_A_QUALIFIER) {
    const read = directorOperationalRequest(text, { film: true });
    assert.ok(read, `${text}: operational`);
    assert.deepEqual(read.qualifiers.map(row => row.tail), [tail], text);
    assert.equal(directorOperationalRemainder(read, { film: true }), `${given}.`, text);
  }
  const seen = brain(context, CREATIVE);
  for (const [text, tail, given] of RECORD_HEAD_WITH_A_QUALIFIER) {
    /* A fresh film each: the request's words are the first turn the model could ever have read. */
    const film = await notesFilm(), before = await notesState(film.id);
    const calls = seen.completions.length;
    const { status, body } = await say(film, text);
    assert.equal(status, 200, body.error);
    assert.equal(seen.completions.length, calls + 1, `${text}: the model is given the qualifier`);
    const prompt = seen.completions.at(-1).messages.map(row => row.content).join("\n");
    assert.ok(prompt.includes(given), `${text}: the model reads "${given}"`);
    assert.ok(!prompt.includes(text.replace(/\.$/, "")), `${text}: the request's own words never reach the model`);
    const message = body.assistantMessage;
    assert.match(message.text, /^This message did not \w+ anything; this turn changed nothing\./, text);
    assert.ok(message.text.includes(`The words “${tail}” were not applied either.`), `${text}: the paragraph names what was not applied`);
    assert.ok(message.text.endsWith(`\n\n${CREATIVE}`), `${text}: the model's answer to the qualifier follows`);
    assert.equal(message.conversation.reading.modelInvoked, true);
    assert.equal(message.conversation.reading.provenance.route?.disposition, "story", `${text}: the qualifier is creative work, never a records answer`);
    assert.deepEqual(claims(message.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]], text);
    assert.deepEqual(await notesState(film.id), before, `${text}: nothing was accepted, rendered or saved`);
  }
});

/* ── review M1: a phrase naming another record, or a predicate of what the object becomes, is a qualifier ─────────── */

test("review M1: another record or a predicate after the object is kept as a qualifier, never dropped; its own target's modifiers stay modifiers", async context => {
  for (const [text, tail] of [["Render shot 3 like shot 2.", "like shot 2"], ["Render shot 3 in the style of shot 5.", "in the style of shot 5"],
    ["Render shot 3 as animated.", "as animated"], ["Render shot 3 with the lighting of shot 5.", "with the lighting of shot 5"]]) {
    const read = directorOperationalRequest(text, { film: true });
    assert.ok(read, `${text}: operational`);
    assert.deepEqual(read.qualifiers.map(row => row.tail), [tail], `${text}: kept as a qualifier`);
    assert.ok(directorOperationalRemainder(read, { film: true }).includes(tail), `${text}: given to the model`);
    /* Put to the Director as performer, a qualifier is a capability question, as before: the model's path. */
    assert.equal(directorOperationalRequest(`Can you ${text[0].toLowerCase()}${text.slice(1, -1)}?`, { film: true }), null, `${text}: polite form keeps its path`);
  }
  for (const text of ["Approve the version 2 of the notes.", "Approve version 2 of the notes.", "Approve the board in its current state.", "Approve the notes in full.",
    "Approve the still on shot 2.", "Accept the notes as written."]) {
    const read = directorOperationalRequest(text, { film: true });
    assert.deepEqual(read.qualifiers, [], `${text}: a modifier of its own target`);
    assert.equal(directorOperationalRemainder(read, { film: true }), null, text);
  }
  const film = await notesFilm();
  const seen = brain(context, CREATIVE);
  const { body } = await say(film, "Render shot 3 like shot 2.");
  assert.equal(seen.completions.length, 1, "the model is given the qualifier");
  assert.ok(body.assistantMessage.text.includes("The words “like shot 2” were not applied either."));
  assert.ok(body.assistantMessage.text.endsWith(`\n\n${CREATIVE}`));
});

/* ── P3: a mixed reply records its two writers apart ──────────────────────────────────────────────────────────────── */

test("P3: a mixed reply's Recorded line names the Studio's status and the model's reply apart; its lead records what the server read", async context => {
  const film = await notesFilm();
  const seen = brain(context, CREATIVE);
  const { body } = await say(film, "Approve the board. What do you think of the ending, is it too abrupt?");
  assert.equal(seen.completions.length, 1);
  const conversation = body.assistantMessage.conversation;
  assert.equal(conversation.operationalLead.writer, "server");
  assert.ok(body.assistantMessage.text.startsWith(conversation.operationalLead.text), "the lead is the message's opening, word for word");
  assert.ok(conversation.operationalLead.sources.some(row => row.kind === "artifact"), "the server's part records the records it read");
  assert.equal(typeof conversation.operationalLead.stateSourceSha, "string", "and the state reading it binds");
  assert.ok(["kept", "records-unchanged"].includes(conversation.operationalLead.settled));
  assert.equal(directorTurnTextWriter(conversation), "lead-model");
  assert.equal(directorTurnOutcomeLines(conversation.outcome, directorTurnTextWriter(conversation), body.assistantMessage.text).recorded,
    "Studio-written status, then a model-written reply · this turn saved nothing", "the server's paragraph is never called model-written");
  assert.ok(conversation.operationalLead.sources.every(row => conversation.reading.sources.some(shown => shown.kind === row.kind && shown.id === row.id)),
    "the sources shown include the server part's");
  /* The model part's claim checks are unchanged: its reading is the model's. */
  assert.equal(conversation.reading.modelInvoked, true);
  /* A pure reply is the server's alone. */
  const pure = await say(film, "Approve the board.");
  assert.equal(directorTurnTextWriter(pure.body.assistantMessage.conversation), null);
});

/* ── P2 recheck HIGH: a model part on an operational turn keeps the full claim checks, the action check included ───── */

const { readDirectorRecordedClaims } = await import("@/lib/director/conversation-server");
const { validateDirectorFactClaims } = await import("@/lib/director/fact-claims");

/** Every operational turn that reaches the model: qualifiers, a mixed question, a mixed change. */
const OPERATIONAL_MODEL_TURNS = ["Render the scene in watercolor.", "Render shot 3 like shot 2.", "Render shot 3 with the new lighting.", "Export the cut as an MP4.",
  "Approve the board. What do you think of the ending, is it too abrupt?", "Approve the board and make the ending darker.",
  "Accept the notes and tell me what the ending should feel like."];

test("P2 recheck HIGH: on every operational turn that reaches the model, a model reply saying it was done is withheld with its reason; the server paragraph stands", async context => {
  const seen = brain(context, CLAIM);
  for (const text of OPERATIONAL_MODEL_TURNS) {
    const film = await notesFilm(), before = await notesState(film.id);
    const calls = seen.completions.length;
    const { status, body } = await say(film, text);
    assert.equal(status, 200, body.error);
    assert.equal(seen.completions.length, calls + 1, `${text}: the model was asked`);
    const message = body.assistantMessage;
    assert.doesNotMatch(message.text, /Done|I accepted|queued the pitches/, `${text}: the false claim is never delivered`);
    assert.match(message.text, /^This message did not \w+ anything; this turn changed nothing\./, `${text}: the server paragraph stands`);
    assert.ok(message.text.startsWith(message.conversation.operationalLead.text), `${text}: the paragraph is intact`);
    /* V1 closeout (claims): the action is now decided sentence by sentence; a reply made only of that claim is withheld as such. */
    assert.ok(message.conversation.reading.validation.some(line => /^(?:action-claim|operational-statement): /.test(line)), `${text}: withheld for its action claim: ${JSON.stringify(message.conversation.reading.validation)}`);
    assert.equal(message.conversation.reading.provenance.delivery.delivered, false, `${text}: the model part was not delivered`);
    assert.deepEqual(claims(message.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]], text);
    assert.deepEqual(await notesState(film.id), before, `${text}: records unchanged`);
  }
});

test("P2 recheck HIGH: the header chat's brain on an operational turn is withheld for an action claim too", async context => {
  const film = await notesFilm();
  brain(context, CLAIM);
  const shown = await badge(film, "Approve the board. What do you think of the ending, is it too abrupt?");
  assert.doesNotMatch(shown, /Done|I accepted|queued the pitches/);
  assert.match(shown, /This message did not approve anything; this turn changed nothing\./);
  assert.match(shown, /I withheld my own answer/);
  const stored = (await readDirectorMessages(film.id)).filter(row => row.role === "assistant").at(-1);
  assert.doesNotMatch(stored.text, /Done|I accepted|queued the pitches/);
});

test("P2 recheck HIGH: the action check reads the Director's claims, never the film's own world, and is off on other turns", async () => {
  const film = await notesFilm();
  const recorded = await readDirectorRecordedClaims(await store.getProjectReadOnly(film.id));
  const action = (text, options = { operationalTurn: true }) => validateDirectorFactClaims(text, recorded, options).filter(issue => issue.kind === "action-claim").length;
  for (const text of [CLAIM, "I've queued it.", "All done, the board is approved now.", "We'll render shot 3 in watercolor tonight.", "The Film Notes have been accepted."]) {
    assert.ok(action(text) > 0, `${text}: a claim`);
    assert.equal(action(text, {}), 0, `${text}: not read on an ordinary turn`);
  }
  for (const text of [CREATIVE, "She accepted her fate and the boats were queued at the dock.", "He picked up the lamp and saved the letter.",
    "We start on her face, then the view drifts to the water.", "Nothing was accepted; press the button when you are ready.", "Once you accept the notes, the pitches will be queued.",
    "I would render it in soft washes of blue."]) {
    assert.equal(action(text), 0, `${text}: not a claim`);
  }
});
