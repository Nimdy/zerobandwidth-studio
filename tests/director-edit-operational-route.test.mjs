/**
 * P2 — AN OPERATIONAL REQUEST ON THE EDITOR'S PATH GETS THE SERVER'S REPLY (owner, 2026-11-27; docs/DIRECTOR_FOUNDATION.md,
 * "Editor path not classified"). "Apply the trim to shot 3", "Approve this edit": no card press and no typed confirmation
 * right after its card admitted it, so it performed nothing. Before this the words went to the Editor's proposal model,
 * whose clarification could state operational status. Now the reply's operational part is built by the server from the
 * Editor's records (`directorEditOperationalReply`): the sequence and revision, the card the conversation shows with its
 * hash and standing, and the way to do it. A creative request keeps the proposal path; a bare "yes" after the server's
 * reply keeps E4 (the card is shown again, nothing is applied); the server's reply replays exactly.
 *
 * The real route, owners and stores on an isolated database; the brain is a fixture at its HTTP boundary whose calls are
 * counted, which is the proof of who wrote each reply.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const authority = await import("@/lib/projects/edit-sequence-authority");
const api = await import("@/lib/director/edit-sequence-conversation");
const { DIRECTOR_UNCHANGED_WORDS } = await import("@/lib/director/turn-outcome");
const { DIRECTOR_OPERATIONAL_NO_MODEL } = await import("@/lib/director/operational-reply-server");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

const source = (n) => ({ id: `source${n}`, shotId: `shot-${n}`, kind: "video", label: `Shot ${n} · Scene ${n}`, hasAudio: true,
  ref: { filename: `source${n}.mp4`, subfolder: "video", type: "output" }, clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order, label) => ({ id, kind, order, label, muted: false, solo: false, locked: false, gain: 1 });
const sequence = () => ({ version: 1, id: "seq", name: "Seasons", fps: 24, width: 1920, height: 1080, sources: [1, 2, 3].map(source),
  tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Clip sound")],
  instances: [1, 2, 3].flatMap((n) => [
    { id: `picture${n}`, sourceId: `source${n}`, trackId: "v1", startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` },
    { id: `sound${n}`, sourceId: `source${n}`, trackId: "a1", startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` }]) });
const HALF_SOUND = JSON.stringify({ reply: "Shot 3's clip sound at half.", commands: [{ kind: "update", instanceId: "sound3", patch: { gain: 0.5 } }] });

const post = (body) => new Request("http://sandbox/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const claims = (outcome) => outcome?.statements.map((row) => [row.claim, row.text]);

/** The brain at its HTTP boundary, every completion counted; it answers with `brain.answer`. */
function brain(context) {
  const seen = { completions: [], answer: HALF_SOUND };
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

/** A film with an Editor sequence, and its card: the proposal model's offered review of a creative request. */
async function editorFilm(context) {
  const seen = brain(context);
  const project = await store.createProject({ name: `Editor operational ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  await store.commitProjectEditSequence({ projectId: project.id, expected: authority.projectEditSequenceExpected(project), requestId: randomUUID(), payloadSha256: "a".repeat(64),
    change: { action: "create", sequence: sequence() }, recheckBytes: async () => {} });
  const ctx = { params: Promise.resolve({ projectId: project.id }) };
  const say = async (text, extra = {}) => {
    const response = await POST(post({ requestId: `edit-op-${randomUUID()}`, text, ...extra }), ctx);
    return { status: response.status, body: await response.json() };
  };
  /* The creative request: the proposal path, exactly as before (one model call, a validated card offered). */
  const proposed = await say("Lower shot 3's clip sound to half.");
  assert.equal(proposed.status, 200, proposed.body.error);
  assert.equal(seen.completions.length, 1, "a creative edit request is the proposal model's");
  const card = proposed.body.assistantMessage.conversation.editSequenceReview;
  assert.ok(card, `the proposal is offered as a card: ${proposed.body.assistantMessage.text}`);
  assert.match(proposed.body.assistantMessage.text, /^Proposed edit: /);
  return { project, ctx, seen, say, card, binding: { messageId: card.messageId, sourceSha256: card.sourceSha256 } };
}
const editorOf = async (id) => (await store.getProjectReadOnly(id)).editor;

test("the reading: an operational request on the Editor's path, and what keeps the proposal path", () => {
  for (const text of ["Apply the trim to shot 3.", "Approve this edit.", "Please export the sequence.", "Can you save these changes?", "Accept the proposal."])
    assert.ok(api.directorEditOperationalRequest(text), `"${text}" is an operational request`);
  for (const text of ["Trim shot 3 by a second.", "Apply a one-second fade to shot 3.", "Make the ending feel slower.", "Turn shot 3's clip sound down to half.",
    "Fade shot 2 out over a second."])
    assert.equal(api.directorEditOperationalRequest(text), null, `"${text}" asks for an edit and keeps the proposal path`);
  assert.equal(api.directorEditOperationalRequest("Apply the trim to shot 3.").rest, null, "its target is the request's, not a second ask");
  assert.equal(api.directorEditOperationalRequest("Approve this edit and fade shot 3 out over one second.").rest, "fade shot 3 out over one second.");
  assert.deepEqual(api.directorEditOperationalRequest("Approve this edit, thanks.").rest, null);
});

test("with a card pending, an operational request gets the server's reply naming the card; nothing is applied and no model is asked", async (context) => {
  const f = await editorFilm(context), before = await editorOf(f.project.id);
  for (const [text, verb] of [["Apply the trim to shot 3.", "apply"], ["Approve this edit.", "approve"]]) {
    const { status, body } = await f.say(text, { editSequenceReview: f.binding });
    assert.equal(status, 200, body.error);
    const message = body.assistantMessage, reply = message.text;
    assert.equal(f.seen.completions.length, 1, `${text}: the model was not asked`);
    assert.ok(reply.startsWith(`This message did not ${verb} anything; this turn changed nothing.`), reply);
    assert.match(reply, /The Editor's records: the sequence “Seasons” is at revision \d+, 15\.000 seconds at 24 fps; this exact edit has no exported master\./);
    assert.ok(reply.includes(`Open in this conversation: the edit proposal for “Lower shot 3's clip sound to half.” (1 operation; proposal ${f.binding.sourceSha256.slice(0, 12)}), drafted against this revision and not applied.`), reply);
    assert.match(reply, /press “Apply proposed edit” on that card\. A typed “yes” confirms a card only when it answers the card itself, so a “yes” after this reply shows the card again and applies nothing/);
    assert.ok(reply.endsWith(DIRECTOR_OPERATIONAL_NO_MODEL), reply);
    if (verb === "approve") assert.match(reply, /“Approve this master” in the Editor/);
    assert.equal(message.conversation.reading.modelInvoked, false);
    assert.equal(message.conversation.reading.answeredFrom, "fixed");
    assert.ok(message.conversation.reading.sources.some((row) => row.kind === "edit-proposal" && row.id === f.binding.sourceSha256), "the card's full hash is a source");
    assert.equal(message.conversation.editSequenceReview, undefined, "the card is named, not offered again: a bare yes after this reply is not answering a card");
    assert.equal(message.conversation.operationalLead.text, reply);
    assert.deepEqual(claims(message.conversation.outcome), [["unchanged", DIRECTOR_UNCHANGED_WORDS]]);
    assert.deepEqual(await editorOf(f.project.id), before, `${text}: nothing applied`);
  }
});

test("the server's reply replays exactly, and a bare yes after it keeps E4: the card is shown again and nothing is applied", async (context) => {
  const f = await editorFilm(context), before = await editorOf(f.project.id);
  const body = { requestId: `edit-op-${randomUUID()}`, text: "Apply the trim to shot 3.", editSequenceReview: f.binding };
  const first = await (await POST(post(body), f.ctx)).json();
  const again = await (await POST(post(body), f.ctx)).json();
  assert.equal(again.replayed, true);
  assert.equal(again.assistantMessage.id, first.assistantMessage.id);
  assert.equal(again.assistantMessage.text, first.assistantMessage.text);
  assert.equal(again.conversation.messages.filter((row) => row.id === first.assistantMessage.id).length, 1);
  assert.equal(f.seen.completions.length, 1, "replay asked no model");
  const yes = await f.say("Yes", { editSequenceReview: f.binding });
  assert.equal(yes.status, 200, yes.body.error);
  assert.match(yes.body.assistantMessage.text, /^Your reply follows a later message, so I did not apply the earlier edit proposal\./);
  assert.equal(yes.body.assistantMessage.conversation.editSequenceReview.sourceSha256, f.binding.sourceSha256, "the same card, its exact hash");
  assert.equal(yes.body.assistantMessage.conversation.editSequenceApplied, undefined);
  assert.deepEqual(await editorOf(f.project.id), before, "a bare yes after the server's reply applied nothing");
  assert.equal(f.seen.completions.length, 1);
});

/* Review M2: in the Editor's context, a request about another record ("…of the story", "…to the Film Notes") is not the
   Editor's, though its head ("version", "changes") is a word the Editor also uses: the established boundary answers it. */
test("in the Editor's context, a request about another record goes to the general operational reply, not the Editor's", async (context) => {
  for (const text of ["Approve this edit.", "Apply the trim to shot 3."]) assert.equal(api.directorEditorOperationalWords(text), true, text);
  const others = ["Accept the latest version of the story.", "Accept the changes to the Film Notes."];
  for (const text of others) assert.equal(api.directorEditorOperationalWords(text), false, text);
  const f = await editorFilm(context);
  /* A Film past its first conversation (it has a Shot), so the general path is the one deploy 210 answers these on. */
  await store.addShot(f.project.id, { label: "Opening" });
  f.seen.answer = "A reply about the rest of the message.";
  const before = await editorOf(f.project.id);
  for (const text of others) {
    const { status, body } = await f.say(text, { editSequenceReview: f.binding });
    assert.equal(status, 200, body.error);
    const message = body.assistantMessage, lead = message.conversation.operationalLead?.text ?? "";
    /* The general path answers it as it would anywhere else. The story request is the established boundary's operational
       reply; "the changes to the Film Notes" has a head ("changes") that boundary does not read as a record, so it keeps
       that path's own answer (its limit, not the Editor's). */
    if (text.includes("story")) assert.ok(lead.startsWith("This message did not accept anything; this turn changed nothing."), `${text}: the general operational paragraph leads: ${message.text}`);
    assert.doesNotMatch(message.text, /The Editor's records|Open in this conversation|Apply proposed edit/, `${text}: no Editor card text`);
    assert.equal(message.conversation.editSequenceReview, undefined);
  }
  assert.deepEqual(await editorOf(f.project.id), before);
});

test("a card drafted against an earlier sequence is named as one that cannot be applied", async (context) => {
  const f = await editorFilm(context);
  const current = await store.getProjectReadOnly(f.project.id);
  await store.commitProjectEditSequence({ projectId: f.project.id, expected: authority.projectEditSequenceExpected(current), requestId: randomUUID(), payloadSha256: "c".repeat(64),
    change: { action: "commands", commands: [{ kind: "rename", name: "Seasons recut" }] }, recheckBytes: async () => {} });
  const { status, body } = await f.say("Approve the changes.", { editSequenceReview: f.binding });
  assert.equal(status, 200, body.error);
  const reply = body.assistantMessage.text;
  assert.equal(f.seen.completions.length, 1);
  assert.match(reply, /the sequence “Seasons recut” is at revision/);
  assert.ok(reply.includes(`(1 operation; proposal ${f.binding.sourceSha256.slice(0, 12)}). It was drafted against an earlier version of the sequence, so applying it would be refused; it is not applied.`), reply);
  assert.match(reply, /ask for the edit you want; it comes back as a proposal card/);
});

test("an edit asked beside the request: the server's paragraph leads, and the proposal model is given only the other words", async (context) => {
  const f = await editorFilm(context);
  f.seen.answer = JSON.stringify({ reply: "Which track should the fade be on?", commands: null });
  const { status, body } = await f.say("Approve this edit and fade shot 3 out over one second.", { editSequenceReview: f.binding });
  assert.equal(status, 200, body.error);
  assert.equal(f.seen.completions.length, 2, "the proposal model answered the edit");
  const sent = f.seen.completions[1].messages.at(-1).content;
  assert.ok(sent.endsWith("Artist request:\nfade shot 3 out over one second."), sent);
  assert.ok(!/approve/i.test(sent), "the model never reads the operational words");
  const message = body.assistantMessage;
  assert.ok(message.text.startsWith("This message did not approve anything; this turn changed nothing."), message.text);
  assert.ok(message.text.startsWith(message.conversation.operationalLead.text), "the lead is the server's paragraph");
  assert.ok(!message.conversation.operationalLead.text.includes("Which track"), "the model's words are not the lead");
});
