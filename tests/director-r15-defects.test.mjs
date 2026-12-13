/**
 * r15 DEFECTS (2026-11-30). Through the real route with the semantic reader stubbed (`setDirectorSemanticForTests`, as in
 * the r14 tests), the real Editor proposal path with a stub model, and the adapters alone against synthetic records:
 *   - an agreement ("yes that's the one, use it") with no story draft to use, or after a draft that was not written, is
 *     answered plainly with an offer to write one: no writer call and no card; read as a new story request with nothing
 *     asked in its own words, it is a card, never a direct draft; agreement turns and presses stay out of the story note;
 *   - a story the outline check refuses after its repair says that no story was drafted and what still waits;
 *   - "that clip" / "it" in an Editor request is the cut's one clip, or the selected clip, when nothing else is named;
 *     with several clips and none selected it is asked about, naming them, before any model;
 *   - a mixed request does one operation and says the rest is pending, in the artist's words;
 *   - a named go-ahead resolves only to a waiting card of that target; another target is one question.
 * The model's own reading is measured live, never here. Not a qualification measure.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
const intent = await import("@/lib/director/semantic-shot-intent");
const server = await import("@/lib/director/semantic-shot-server");
const studio = await import("@/lib/director/semantic-studio");
const { directorStoryIdeaNote } = await import("@/lib/director/first-conversation");
const editApi = await import("@/lib/director/edit-sequence-conversation");
const editRequest = await import("@/lib/director/edit-sequence-request");
const pure = await import("@/lib/projects/edit-sequence");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { projectTimelineEditExpected } = await import("@/lib/projects/timeline-edit-authority");
after(() => server.setDirectorSemanticForTests(null));

const SHA = (c) => c.repeat(64);
const NO_ARGS = intent.DIRECTOR_STUDIO_NO_ARGS;
const reading = (fields) => ({ agreesToPending: false, operation: "studio", studioKind: null, args: { ...NO_ARGS }, requests: [], shot: null, shotEvidence: "none", targetWords: "", candidates: [],
  changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields });
/* A single-character Film's draft: one character, two places, each named in the outline; and one whose outline never names the places. */
const GOOD = { title: "Coming Home", outline: "Mara walks the lane to the Farmhouse and stops at the Kitchen Door without going in.",
  characters: [{ name: "Mara", role: "a woman returning home", design: "the daughter who left" }],
  locations: [{ name: "Farmhouse", description: "Her childhood home." }, { name: "Kitchen Door", description: "The door she does not open." }] };
const UNGROUNDED = { ...GOOD, outline: "Mara walks the lane to her childhood home and stops at the door without going in." };
const WRITER = "Propose an original fictional film story";

/* ── the real route, with the reader stubbed ────────────────────────────────────────────────────────────────────────── */
async function route(context) {
  const store = await import("@/lib/projects/store");
  const { POST } = await import("@/app/api/projects/[projectId]/director/route");
  const created = await store.createProject({ name: `r15 ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  const completions = [];
  let writer = () => GOOD;
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { const body = JSON.parse(init.body); completions.push(body);
      return Response.json({ choices: [{ message: { content: JSON.stringify(JSON.stringify(body.messages).includes(WRITER) ? writer() : GOOD) } }] }); }
    throw new Error(`unexpected request ${href}`);
  });
  let next = null;
  const set = (fields) => { next = fields; server.setDirectorSemanticForTests({ select: async () => ({ role: "planner", basis: "planner-idle", reason: "" }), sleep: async () => undefined, waitMs: 10,
    brain: async () => JSON.stringify(reading(next)) }); };
  const call = async (body) => { const response = await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId: created.id }) }); return { status: response.status, json: await response.json() }; };
  const say = async (text, body = {}) => (await call({ text, shotId: null, requestId: `r15-${randomUUID()}`, ...body })).json;
  const press = async (message) => { const card = message.conversation.semanticProposal;
    return call({ text: card.button, requestId: `r15-${randomUUID()}`, command: card.command, semanticPress: { proposalMessageId: message.id, commandSha: card.commandSha } }); };
  const writerCalls = () => completions.filter(body => JSON.stringify(body.messages).includes(WRITER));
  return { id: created.id, store, set, say, press, project: async () => store.getProject(created.id), writerCalls, setWriter: (fn) => { writer = fn; } };
}
const flagOn = () => { const before = process.env.ZB_DIRECTOR_SEMANTIC; process.env.ZB_DIRECTOR_SEMANTIC = "on"; return () => { if (before === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = before; }; };

/* ── 2. "yes, use it" with no draft to use ─────────────────────────────────────────────────────────────────────────── */
test("an agreement with no story draft to use is answered plainly with an offer to write one: no writer call and no card, however it names what it agrees to", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "discuss" });
    await r.say("I want to make a film about a woman coming home.");
    for (const studioKind of [null, "adopt-story", "propose-story"]) {
      r.set({ operation: "confirm", agreesToPending: true, studioKind });
      const yes = await r.say("yes that's the one, use it");
      assert.equal(r.writerCalls().length, 0, `${studioKind}: the story writer never runs on an agreement`);
      assert.equal(yes.assistantMessage.conversation.semanticProposal, undefined, `${studioKind}: no card`);
      assert.match(yes.assistantMessage.text, /^There is no story draft to use: none has been drafted yet, so nothing is waiting for you to adopt\. Ask me to write the story and I'll draft one for you to read first\. Nothing was changed\.$/, studioKind);
    }
    assert.equal((await r.project()).treatment ?? "", "", "nothing written");
  } finally { restore(); }
});

test("after a refused draft: the reply says no story was drafted and why; a yes finds nothing to use; the same words misread as a story request are a card, never the writer", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.setWriter(() => UNGROUNDED);
    r.set({ studioKind: "propose-story", requests: ["can you write it up as a story"] });
    const failed = await r.say("got an idea, a woman coming home to her family farm. can you write it up as a story?");
    assert.equal(r.writerCalls().length, 2, "the answer and its one repair");
    assert.equal(failed.assistantMessage.text, "No story was drafted: the writer proposed “Farmhouse” and “Kitchen Door” but its story never used them. Nothing is waiting for you to adopt; ask again for a draft.");
    const calls = failed.assistantMessage.conversation.reading.provenance.calls;
    assert.deepEqual(calls.map(call => call.outcome), ["refused", "refused"]);
    for (const call of calls) assert.match(call.why, /^The outline must name every proposed character and location so Film Notes can ground them in the approved story\. Missing from the outline: "Farmhouse", "Kitchen Door"\.$/);

    r.set({ operation: "confirm", agreesToPending: true });
    const yes = await r.say("yes that's the one, use it");
    assert.match(yes.assistantMessage.text, /^There is no story draft to use: the last one was not drafted, so nothing is waiting for you to adopt\./);
    assert.equal(yes.assistantMessage.conversation.semanticProposal, undefined);

    /* app-cand-965e2fe4: read as propose-story with its premise from the earlier turn and nothing asked in its own words. */
    r.set({ studioKind: "propose-story", args: { ...NO_ARGS, premise: "a woman coming home to her family farm" }, requests: [] });
    const misread = await r.say("yes that's the one, use it");
    assert.equal(r.writerCalls().length, 2, "no writer call: a card, never a direct draft");
    const card = misread.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "propose-story", misread.assistantMessage.text);
    assert.match(card.command.note, /a woman coming home to her family farm/, "the artist's own idea stays the note");
    assert.doesNotMatch(card.command.note, /that's the one|use it/, "agreement turns never enter the story note");
  } finally { restore(); }
});

test("a waiting draft 1 and a draft 2 that was not written: the failure and a later yes both say draft 1 is still the one waiting; no card", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ studioKind: "propose-story", requests: ["Write me a story about a woman coming home"] });
    const first = await r.say("Write me a story about a woman coming home.");
    assert.ok(first.assistantMessage.conversation.story, first.assistantMessage.text);
    r.setWriter(() => UNGROUNDED);
    r.set({ studioKind: "propose-story", requests: ["write another one"] });
    const offer = await r.say("Please write another one.");
    const pressed = await r.press(offer.assistantMessage);
    assert.equal(pressed.json.assistantMessage.text, "No new story was drafted: the writer proposed “Farmhouse” and “Kitchen Door” but its story never used them. Story draft 1, shown earlier, is still the one waiting for your decision; ask again for a new draft.");
    r.set({ operation: "confirm", agreesToPending: true, studioKind: "adopt-story" });
    const yes = await r.say("yes that's the one, use it");
    assert.match(yes.assistantMessage.text, /^The last story draft I tried was not written, so there is no new draft to use\. Story draft 1, shown earlier, is still the one waiting for your decision: say “adopt story draft 1”/);
    assert.equal(yes.assistantMessage.conversation.semanticProposal, undefined, "no adopt card on an agreement to a draft that was not written");
    assert.equal((await r.project()).directorStoryAdoption, undefined);
  } finally { restore(); }
});

test("the story note leaves out presses and turns their reading recorded as agreement; the artist's ideas stay", () => {
  const ts = "2026-11-30T00:00:00.000Z";
  const user = (id, text, conversation) => ({ id, ts, role: "user", shotId: null, shotLabel: null, text, ...(conversation ? { conversation } : {}) });
  const reply = (id, decision, agreesToPending = false) => ({ id, ts, role: "assistant", shotId: null, shotLabel: null, text: "ok",
    conversation: { kind: "reply", source: "system", semantic: { version: 5, interpretedBy: "model", operation: decision === "confirm" ? "confirm" : "studio", shot: null, agreesToPending, decision, owner: null, reason: null, model: null, roomPassId: null, ms: 1 } } });
  const messages = [user("u1", "A film about a lighthouse keeper who finds a message in a bottle."), reply("a1", "pass"),
    user("u2", "yes that's the one, use it"), reply("a2", "confirm", true),
    user("u3", "Yes, let's go with that story."), reply("a3", "studio", true),
    user("u4", "Write a new story draft", { semanticPress: { proposalMessageId: "card", commandSha: SHA("a") } }), reply("a4", "studio"),
    user("u5", "Make her the keeper's daughter."), reply("a5", "pass")];
  assert.equal(directorStoryIdeaNote(messages).note, "A film about a lighthouse keeper who finds a message in a bottle.\n\nMake her the keeper's daughter.");
});

test("review r15 (finding 8): an agreement turn keeps the requests its reading quoted from it; only a bare agreement is dropped", () => {
  const ts = "2026-11-30T00:00:00.000Z";
  const user = (id, text) => ({ id, ts, role: "user", shotId: null, shotLabel: null, text });
  const reply = (id, requests, agrees = true) => ({ id, ts, role: "assistant", shotId: null, shotLabel: null, text: "ok",
    conversation: { kind: "reply", source: "system", semantic: { version: 5, interpretedBy: "model", operation: agrees ? "confirm" : "discuss", shot: null, agreesToPending: agrees,
      decision: agrees ? "confirm" : "pass", requests, owner: null, reason: null, model: null, roomPassId: null, ms: 1 } } });
  const messages = [user("u1", "A film about a lighthouse keeper who finds a message in a bottle."), reply("a1", [], false),
    user("u2", "Yes, and make her the keeper's daughter."), reply("a2", ["make her the keeper's daughter"]),
    user("u3", "yes that's the one, use it"), reply("a3", []),
    user("u4", "Sure, go on."), reply("a4", ["set it in winter"])];
  assert.equal(directorStoryIdeaNote(messages).note, "A film about a lighthouse keeper who finds a message in a bottle.\n\nmake her the keeper's daughter",
    "the agreeing turn's own request stays; a bare agreement and a quote the turn never said are dropped");
});

test("review r15 (finding 6): a story is drafted directly only when this message asks for a story; any other request in it takes the card path", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "discuss" });
    await r.say("I want to make a film about a woman coming home.");
    r.set({ studioKind: "propose-story", requests: ["add a dog to it"] });
    const other = await r.say("Also add a dog to it.");
    assert.equal(r.writerCalls().length, 0, "no writer call: the request is not a story request");
    assert.equal(other.assistantMessage.conversation.semanticProposal?.kind, "propose-story", other.assistantMessage.text);
    assert.doesNotMatch(other.assistantMessage.conversation.semanticProposal.command.note, /add a dog/, "the turn's words stay out of the card's note");
    r.set({ studioKind: "propose-story", requests: ["write it up as a story"] });
    const asked = await r.say("Now write it up as a story.");
    assert.ok(asked.assistantMessage.conversation.story, asked.assistantMessage.text);
    assert.equal(r.writerCalls().length, 1, "a request naming a story is drafted directly");
  } finally { restore(); }
});

test("review r15 (finding 7): with a draft waiting, a yes read as a new draft gets that draft's adopt card; an explicit “adopt it” after a later failed attempt gets it too; nothing is adopted by typing", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ studioKind: "propose-story", requests: ["Write me a story about a woman coming home"] });
    const first = await r.say("Write me a story about a woman coming home.");
    assert.ok(first.assistantMessage.conversation.story, first.assistantMessage.text);
    r.set({ operation: "confirm", agreesToPending: true, studioKind: "propose-story" });
    const yes = await r.say("yes, go with that");
    const card = yes.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "adopt-story", yes.assistantMessage.text);
    assert.equal(card.command.binding.revision, 1);
    assert.match(yes.assistantMessage.text, /^A yes does not write a new story draft\. Story draft 1 is the one waiting for your decision; if it is the one you mean, here is its card\./);
    assert.equal(r.writerCalls().length, 1, "no writer call");
    assert.equal((await r.project()).directorStoryAdoption, undefined, "nothing adopted by the yes");
    /* A fresh Film: draft 1, then a later attempt that drafts nothing; an explicit adoption of the waiting draft is its card,
       never a phrase to type (no adopt card was offered before, so nothing is merely re-presented). */
    const r2 = await route(context);
    r2.set({ studioKind: "propose-story", requests: ["Write me a story about a woman coming home"] });
    assert.ok((await r2.say("Write me a story about a woman coming home.")).assistantMessage.conversation.story);
    r2.setWriter(() => UNGROUNDED);
    r2.set({ studioKind: "propose-story", requests: ["write another story"] });
    const offer = await r2.say("Please write another story.");
    assert.match((await r2.press(offer.assistantMessage)).json.assistantMessage.text, /^No new story was drafted/);
    r2.set({ operation: "confirm", agreesToPending: true, studioKind: "adopt-story" });
    const adopt = await r2.say("adopt it");
    const adoptCard = adopt.assistantMessage.conversation.semanticProposal;
    assert.equal(adoptCard?.kind, "adopt-story", adopt.assistantMessage.text);
    assert.equal(adoptCard.command.binding.revision, 1);
    assert.doesNotMatch(adopt.assistantMessage.text, /say “adopt story draft 1”/);
    assert.equal((await r2.project()).directorStoryAdoption, undefined, "a card; nothing adopted before its press");
  } finally { restore(); }
});

/* ── 4. mixed requests ─────────────────────────────────────────────────────────────────────────────────────────────── */
test("a mixed request does one operation and says the rest is pending, in the artist's words; the rest is never done", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    /* Words no typed owner claims, so the reading takes the turn. */
    r.set({ studioKind: "propose-story", requests: ["write up a story about a woman coming home", "make the film three minutes"] });
    const drafted = await r.say("Can you write up a story about a woman coming home, and make the film three minutes?");
    assert.ok(drafted.assistantMessage.conversation.story, drafted.assistantMessage.text);
    assert.match(drafted.assistantMessage.text, /\n\nAs I read it, you also asked “make the film three minutes”; that is not done yet, since I do one thing per turn\. Say when you want it next\.$/);
    assert.equal((await r.project()).targetDurationSeconds, 30, "the length is not changed");
    /* A card turn says it too; nothing of the rest runs. */
    r.set({ studioKind: "configure-film-intake", args: { ...NO_ARGS, seconds: 120 }, requests: ["make it two minutes", "write the ending again"] });
    const card = await r.say("Actually make it two minutes and write the ending again.");
    assert.equal(card.assistantMessage.conversation.semanticProposal?.kind, "configure-film-intake");
    assert.match(card.assistantMessage.text, /As I read it, you also asked “write the ending again”; that is not done yet/);
    assert.equal(r.writerCalls().length, 1, "no second writer call");
  } finally { restore(); }
});

test("pending words: only requests after the one done, without repeats; a paraphrase is named without quote marks", () => {
  const text = "Write the story, make it three minutes and add a dog.";
  assert.equal(intent.directorSemanticPendingWords({ requests: ["Write the story"] }, text), "");
  assert.equal(intent.directorSemanticPendingWords({ requests: [] }, text), "");
  assert.equal(intent.directorSemanticPendingWords({ requests: ["Write the story", "write the story.", "make it three minutes", "add a dog"] }, text),
    "As I read it, you also asked “make it three minutes” and “add a dog”; those are not done yet, since I do one thing per turn. Say when you want them next.");
  assert.match(intent.directorSemanticPendingWords({ requests: ["Write the story", "set the length to 180 seconds"] }, text), /^As I read it, you also asked set the length to 180 seconds;/);
  assert.deepEqual(intent.directorSemanticRequests({ requests: ["Write the story", "something from an earlier turn"] }, text), ["Write the story"], "only quotes of this message");
  assert.ok(intent.DIRECTOR_SEMANTIC_SCHEMA.required.includes("requests"));
  assert.equal(intent.DIRECTOR_SEMANTIC_SCHEMA.properties.requests.maxItems, 4);
  assert.deepEqual(intent.parseDirectorSemanticReading(JSON.stringify(reading({ requests: ["a", " ", 3, "b"] }))).reading.requests, ["a", "b"]);
});

/* ── 3. the Editor's "that clip" ───────────────────────────────────────────────────────────────────────────────────── */
const PLANNER = Object.freeze({ role: "planner", basis: "planner-idle", reason: "test: the 35B loaded and idle" });
const video = (n, label) => ({ id: `source${n}`, shotId: `shot-${n}`, kind: "video", label: `Shot ${n} · ${label}`, hasAudio: true,
  ref: { filename: `s${n}.mp4`, subfolder: "v", type: "output" }, clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 1, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const audio = (id, label, seconds) => ({ id, shotId: null, kind: "audio", label, hasAudio: true, ref: { filename: `${id}.wav`, subfolder: "a", type: "output" },
  clipRunId: null, sha256: "c".repeat(64), byteLength: 1, frameCount: seconds * 48000, fpsNumerator: 48000, fpsDenominator: 1 });
const track = (id, kind, order, label) => ({ id, kind, order, label, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame, inFrame, outFrame, extra = {}) => ({ id, sourceId, trackId, startFrame, inFrame, outFrame, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...extra });
const LABELS = ["Dawn Pier", "Ferry Deck", "Market Stairs"];
/** `count` 5 s Shots with their own sound, and a Score under all of it. */
function cut(count) {
  const shots = Array.from({ length: count }, (_, i) => i + 1);
  return { version: 1, id: "seq", name: "Harbour", fps: 24, width: 1920, height: 1080,
    sources: [...shots.map(n => video(n, LABELS[n - 1])), audio("score", "Harbour Score", 30)],
    tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Clip sound"), track("a2", "audio", 1, "A2 · Score")],
    instances: shots.flatMap((n) => [clip(`picture${n}`, `source${n}`, "v1", (n - 1) * 120, 0, 120, { linkedId: `l${n}` }), clip(`sound${n}`, `source${n}`, "a1", (n - 1) * 120, 0, 120, { linkedId: `l${n}` })])
      .concat([clip("score1", "score", "a2", 0, 0, 720000)]) };
}
const update = (instanceId, patch) => ({ kind: "update", instanceId, patch });
function editorTurn(sequence, commands) {
  const state = { calls: 0 };
  const reading = () => ({ editor: { revision: 3, cursor: "entry", exports: [], history: [], requests: [] }, sequence, expected: "b".repeat(64), sources: [], plan: pure.planEditSequence(sequence) });
  return { state, deps: { read: async () => reading(), contextTokens: async () => 16_384, countTokens: async () => 1000, selectModel: async () => PLANNER,
    brain: async () => { state.calls += 1; return JSON.stringify({ reply: "Done.", commands }); }, pass: (_input, { brain }) => ({ id: "pass", chat: brain, finish: () => {} }),
    execute: async () => { throw new Error("a proposal reached the edit owner"); } } };
}
const ask = (text, selectedInstanceId = null) => ({ projectId: "project", requestId: "edit-request", userMessageId: "artist", messageId: "proposal", text,
  ...(selectedInstanceId ? { editorContext: { version: 1, sequenceId: "seq", revision: 3, entryId: "entry", expected: "b".repeat(64), frame: 0, selectedInstanceId, sourceSelection: null } } : {}) });
const target = (text, sequence, selection = null) => editRequest.directorEditRequestReading(text, sequence, selection).clauses[0].target;
const check = (text, sequence, commands, selection = null) => editRequest.directorEditRequestCheck({ text, before: sequence, after: commands.reduce(pure.applyEditSequenceCommand, sequence), commands, selection });

test("Editor: in a cut of one clip, 'that clip', 'the clip' and 'it' are that clip, and a draft that changes it is not 'Not resolved'", async () => {
  const one = cut(1);
  for (const text of ["Make that clip quieter.", "Make the clip quieter.", "Make it quieter."])
    assert.deepEqual(target(text, one), { kind: "shots", shots: [1], scoped: true, words: "the only clip in the cut" }, text);
  assert.deepEqual([...Object.values(check("Make that clip quieter.", one, [update("sound1", { gain: 0.5 })]))].map(rows => rows.length), [0, 0, 0], "requested, resolved, nothing else");
  const { state, deps } = editorTurn(one, [{ kind: "update", instanceId: "sound1", patch: { gain: 0.5 } }]);
  const offered = await editApi.proposeDirectorEditSequence(ask("Make that clip quieter."), deps);
  assert.equal(state.calls, 1);
  assert.match(offered.text, /^Proposed edit:/, offered.text);
  /* Conflicting evidence: another track or Shot named, so the one clip is not assumed. */
  assert.equal(target("Lower the score track and make it quieter.", one).kind, "tracks");
  assert.deepEqual(editRequest.directorEditRequestReading("Leave the score track alone and make it quieter.", one).clauses[0].target, { kind: "none" });
  assert.deepEqual(target("Make it quieter, like shot 2.", one), { kind: "none" }, "a Shot named elsewhere is conflicting evidence");
});

test("Editor: with several clips, a selected clip is the referent; with none selected it is asked about once, naming the clips, before any model; never chosen", async () => {
  const three = cut(3);
  assert.deepEqual(target("Make it quieter.", three, { selectedInstanceId: "sound2" }), { kind: "shots", shots: [2], scoped: true, words: "the selected clip" });
  assert.deepEqual(target("Make that clip quieter.", three, { selectedInstanceId: "sound2" }), { kind: "shots", shots: [2], scoped: true, words: "the selected clip" });
  for (const [text, words] of [["Make that clip quieter.", "that clip"], ["Make the clip quieter.", "the clip"], ["Fade it out over a second.", "it"]]) {
    assert.deepEqual(target(text, three), { kind: "none", referent: words }, `${text}: never one of the three`);
    assert.deepEqual(editRequest.directorEditRequestReading(text, three).ambiguousReferents,
      [{ words, clips: ["Shot 1 (“Dawn Pier”)", "Shot 2 (“Ferry Deck”)", "Shot 3 (“Market Stairs”)"] }]);
    const { state, deps } = editorTurn(three, [{ kind: "update", instanceId: "sound2", patch: { gain: 0.5 } }]);
    const asked = await editApi.proposeDirectorEditSequence(ask(text), deps);
    assert.equal(state.calls, 0, `${text}: no model is asked to pick the clip`);
    assert.equal(asked.editSequenceReview, null);
    assert.equal(asked.text, `“${words}” could be any clip in this cut, and none is selected: Shot 1 (“Dawn Pier”), Shot 2 (“Ferry Deck”) or Shot 3 (“Market Stairs”). Which clip do you mean? Name its Shot, or select it in the Editor and ask again.\n\nNo edit proposal was created and no change was saved.`);
  }
  /* A Shot named earlier in the request is what "it" points back to, as before. */
  assert.deepEqual(editRequest.directorEditRequestReading("Shot 3 is too loud. Turn it down.", three).clauses.at(-1).target.shots, [3]);
  assert.deepEqual(editRequest.directorEditRequestReading("Shot 3 is too loud. Turn it down.", three).ambiguousReferents, []);
  const { state, deps } = editorTurn(three, [{ kind: "update", instanceId: "sound2", patch: { gain: 0.5 } }]);
  assert.match((await editApi.proposeDirectorEditSequence(ask("Make it quieter.", "sound2"), deps)).text, /^Proposed edit:/);
  assert.equal(state.calls, 1);
});

/* ── 5. named confirmations ────────────────────────────────────────────────────────────────────────────────────────── */
const P = "p-r15";
const film = (fields = {}) => ({ id: P, name: "Home", kind: "visual", song: null, shots: [], brief: "", treatment: "", targetDurationSeconds: 120, castPolicy: "ensemble", updatedAt: "2026-11-29T00:00:00.000Z", fps: 24, ...fields });
const snap = (fields = {}, state = {}) => ({ messages: [], question: null, summary: "", ...fields,
  state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, ...state } });
const ctx = (fields = {}) => ({ project: film(), snapshot: snap(), history: [], selectedShot: null, text: "", ...fields });
const assistant = (id, conversation) => ({ id, ts: "2026-11-29T00:00:00.000Z", role: "assistant", shotId: null, shotLabel: null, text: "", conversation: { kind: "reply", source: "system", ...conversation } });
function twoShotCut() {
  const clipRef = { filename: "c.mp4", subfolder: "video", type: "output" };
  const shot = (n, label) => ({ id: `s${n}`, index: n, label, clip: clipRef, clipRunId: `run${n}`, clipEdit: null, durationSeconds: 5, audioStart: null, audioEnd: null });
  const project = film({ shots: [shot(2, "Gate"), shot(4, "Porch")], timelineEditMode: { version: 1, fps: 24 } });
  const edit = (n) => ({ version: 1, source: { ref: clipRef, clipRunId: `run${n}`, sha256: SHA("9"), byteLength: 1000, frameCount: 121, fpsNumerator: 24, fpsDenominator: 1 }, inFrame: 0, outFrame: 121, holdFrames: 0, outputFps: 24 });
  const material = { messageId: "cut1", projectId: P, expected: projectTimelineEditExpected(project), mode: { version: 1, fps: 24 }, source: { fps: 24, timelineEditMode: null, shots: [] },
    edits: [{ shotId: "s2", number: 2, label: "Gate", expected: "x", edit: edit(2) }, { shotId: "s4", number: 4, label: "Porch", expected: "y", edit: edit(4) }], totalSeconds: 242 / 24, enabled: true, exportSource: { kind: "fixture" } };
  return { project, review: { ...material, sourceSha256: stableJsonSha256(material) } };
}

test("named go-ahead: a waiting trim for Shot 2 never answers 'yes, the trim for shot 4'; the matching Shot, or none named, resolves to it", () => {
  const { project, review } = twoShotCut(), history = [assistant("cut1", { cutReview: review })];
  const built = studio.directorStudioBuild("trim-exact-take", { ...NO_ARGS, shotNumber: 2, amountSeconds: 0.5, edge: "end" }, ctx({ project, history, text: "Take half a second off the end of shot 2." }));
  assert.equal(built.command.shotId, "s2", JSON.stringify(built));
  const c = ctx({ project, history });
  const named = (text, shotNumber = null, shot = null) => studio.directorStudioNamedTarget({ ...NO_ARGS, shotNumber }, text, shot);
  assert.equal(studio.directorStudioTargetMismatch(built.command, named("yes, the trim for shot 4", 4, 4), c),
    "The card waiting is the trim for Shot 2 (“Gate”), but your words name Shot 4. Which Shot do you mean? A typed yes does not do either; say which and I'll show its card.");
  assert.equal(studio.directorStudioTargetMismatch(built.command, named("yes, the trim for shot 2", 2, 2), c), null);
  assert.equal(studio.directorStudioTargetMismatch(built.command, named("yes, do the trim"), c), null, "nothing named: the waiting card");
  /* A number the reading gives that this message does not write as a Shot is not a named target. */
  assert.equal(studio.directorStudioTargetMismatch(built.command, named("yes, half a second is right", 4, 4), c), null);
  assert.equal(named("yes, shot 2 and shot 4", 2, 4).number, -1, "two Shots named");
  assert.match(studio.directorStudioTargetMismatch(built.command, named("yes, shot 2 and shot 4", 2, 4), c), /your words name more than one Shot/);
});

test("named go-ahead: a pitch, a place and a panel are compared with the waiting card's own", () => {
  const binding = { messageId: "q9", projectId: P, stage: "film-pitches", key: "", artifactId: "pitches-1", artifactVersion: 1, contentSha: SHA("1"), inputsSha: SHA("2") };
  const option = (value) => ({ value, label: `Pitch ${value}`, detail: "", blockers: [] });
  const pitches = snap({ question: { binding, options: [option("A"), option("B"), option("C")], blocked: false, status: "draft", allowedCommands: ["choose-pitch", "request-correction"] } });
  const pickA = studio.directorStudioBuild("choose-pitch", NO_ARGS, ctx({ snapshot: pitches, text: "Let's go with A." }));
  assert.equal(pickA.command.choice, "A");
  const target = (text, placeName = null) => studio.directorStudioNamedTarget({ ...NO_ARGS, placeName }, text, null);
  assert.equal(studio.directorStudioTargetMismatch(pickA.command, target("yes, pitch B"), ctx({ snapshot: pitches })),
    "The card waiting is to choose pitch A, but your words name pitch B. Which pitch do you mean? A typed yes does not do either; say which and I'll show its card.");
  assert.equal(studio.directorStudioTargetMismatch(pickA.command, target("yes, pitch A"), ctx({ snapshot: pitches })), null);
  assert.equal(studio.directorStudioTargetMismatch(pickA.command, target("yes"), ctx({ snapshot: pitches })), null);
  /* A place: the card's library place or the place the question asks about match; another place is asked about. */
  const candidate = (id, name) => ({ id, name, description: "", image: null, sourceSha: SHA(id.at(-1)), imageSha256: null, byteLength: null, reason: "" });
  const question = { binding: { ...binding, messageId: "q1", stage: "film-design-place", key: "home" }, options: [], blocked: false, status: "draft", allowedCommands: ["select-location", "create-location", "request-correction"],
    locationChoice: { placeId: "home", name: "Childhood home", paragraph: "", selected: null, worlds: [], candidates: [candidate("loc1", "Stone Farmhouse Kitchen"), candidate("loc3", "Harbour Wall")] } };
  const command = { kind: "select-location", binding: question.binding, locationId: "loc1", sourceSha: SHA("1") };
  const located = ctx({ snapshot: snap({ question }) });
  assert.match(studio.directorStudioTargetMismatch(command, target("yes, use the harbour wall", "the harbour wall"), located), /^The card waiting is to use “Stone Farmhouse Kitchen” for Childhood home, but your words name “the harbour wall”\. Which place do you mean\?/);
  assert.equal(studio.directorStudioTargetMismatch(command, target("yes, the farmhouse kitchen", "the farmhouse kitchen"), located), null);
  assert.equal(studio.directorStudioTargetMismatch(command, target("yes, for the childhood home", "the childhood home"), located), null);
  /* A panel. */
  const panel = (number) => ({ panelId: `panel-${number}`, number, panelSha256: SHA(String(number)), instruction: "She waits." });
  const board = assistant("b1", { boardProductionReview: { schema: "director-board-production-v1", messageId: "b1", contentSha256: SHA("b"), findingsSha256: SHA("f"), panels: [panel(1), panel(2), panel(3)] } });
  const words = { kind: "edit-board-panel-words", binding: { messageId: "b1", contentSha256: SHA("b"), findingsSha256: SHA("f") }, panelId: "panel-2", panelSha256: SHA("2"), words: "She runs." };
  const boardCtx = ctx({ project: film({ storyboardBoard: { panels: [] } }), history: [board] });
  assert.match(studio.directorStudioTargetMismatch(words, studio.directorStudioNamedTarget({ ...NO_ARGS, shotNumber: 3 }, "yes, panel 3", null), boardCtx), /^The card waiting is the new picture words for panel 2, but your words name panel 3\./);
  assert.equal(studio.directorStudioTargetMismatch(words, studio.directorStudioNamedTarget({ ...NO_ARGS, shotNumber: 2 }, "yes, panel 2", null), boardCtx), null);
});

test("route: 'yes, the trim for shot 2' with the trim card for Shot 1 waiting asks which, never shows that card; 'yes, the trim for shot 1' shows it again", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    const { appendDirectorMessage, readDirectorMessages } = await import("@/lib/projects/director");
    const { readDirectorConversation } = await import("@/lib/director/project-conversation-server");
    const { directorCommandSha } = await import("@/lib/director/semantic-basis");
    for (const label of ["Gate", "Porch"]) await r.store.addShot(r.id, { label, prompt: "A still.", motionPrompt: `Motion of ${label}.` });
    for (const shot of (await r.project()).shots)
      await r.store.updateShot(r.id, shot.id, { clip: { filename: `clip-${shot.index}.mp4`, subfolder: "r15-fixture", type: "output" }, clipRunId: `run-${shot.index}`, status: "completed" });
    const project = await r.project();
    /* The cut as shown (its material bound by its hash and to the project's current takes), in use. */
    const cutId = randomUUID();
    const edit = (shot) => ({ version: 1, source: { ref: shot.clip, clipRunId: shot.clipRunId, sha256: SHA("9"), byteLength: 1000, frameCount: 121, fpsNumerator: 24, fpsDenominator: 1 }, inFrame: 0, outFrame: 121, holdFrames: 0, outputFps: 24 });
    const material = { messageId: cutId, projectId: r.id, expected: projectTimelineEditExpected(project), mode: { version: 1, fps: 24 }, source: { fps: 24, timelineEditMode: null, shots: [] },
      edits: [...project.shots].sort((a, b) => a.index - b.index).map(shot => ({ shotId: shot.id, number: shot.index, label: shot.label, expected: "x", edit: edit(shot) })), totalSeconds: 242 / 24, enabled: true, exportSource: { kind: "fixture" } };
    await appendDirectorMessage(r.id, { role: "assistant", shotId: null, shotLabel: null, text: "The cut.", conversation: { kind: "reply", source: "system", cutReview: { ...material, sourceSha256: stableJsonSha256(material) } } }, undefined, { id: cutId });
    /* The trim card for Shot 1, as the Studio writes it. */
    const ctx = { project, snapshot: await readDirectorConversation(project), history: await readDirectorMessages(r.id, 1000), selectedShot: null, text: "Take half a second off the end of shot 1." };
    const built = studio.directorStudioBuild("trim-exact-take", { ...NO_ARGS, shotNumber: 1, amountSeconds: 0.5, edge: "end" }, ctx);
    assert.equal(built.command?.kind, "trim-exact-take", JSON.stringify(built));
    const card = studio.directorStudioCard(built.command, ctx), commandSha = directorCommandSha(built.command);
    await appendDirectorMessage(r.id, { role: "assistant", shotId: null, shotLabel: null, text: `I can do this for you: ${card.title}.`,
      conversation: { kind: "reply", source: "system", semanticProposal: { version: 1, kind: built.kind, command: built.command, commandSha, title: card.title, lines: [...card.lines], button: card.button, roomPassId: null } } });
    r.set({ operation: "confirm", agreesToPending: true, studioKind: "trim-exact-take", shot: 2, shotEvidence: "number", args: { ...NO_ARGS, shotNumber: 2 } });
    const other = await r.say("yes, the trim for shot 2");
    assert.equal(other.assistantMessage.conversation.semanticProposal, undefined, "never the Shot 1 card");
    assert.equal(other.assistantMessage.text, "The card waiting is the trim for Shot 1 (“Gate”), but your words name Shot 2. Which Shot do you mean? A typed yes does not do either; say which and I'll show its card.");
    r.set({ operation: "confirm", agreesToPending: true, studioKind: "trim-exact-take", shot: 1, shotEvidence: "number", args: { ...NO_ARGS, shotNumber: 1 } });
    const same = await r.say("yes, the trim for shot 1");
    assert.equal(same.assistantMessage.conversation.semanticProposal?.commandSha, commandSha, same.assistantMessage.text);
    assert.match(same.assistantMessage.text, /^Here is the card again: Trim Shot 1 \(“Gate”\)'s take\./);
    assert.deepEqual((await r.project()).shots.map(shot => shot.clipEdit ?? null), [null, null], "nothing trimmed by a typed yes");
  } finally { restore(); }
});

test("r15 journey: \"Write it up for me.\" asks for the story (a draft is written directly); \"make it 30 seconds\" alone is not a story request (card)", async () => {
  const studio = await import("@/lib/director/semantic-studio");
  const intent = await import("@/lib/director/semantic-shot-intent");
  const P = "proj-write-it-up", SHA64 = "5".repeat(64);
  const film = { id: P, name: "Home", kind: "visual", song: null, shots: [], brief: "A lighthouse keeper's daughter.", treatment: "", targetDurationSeconds: 90, castPolicy: "ensemble", updatedAt: "2026-11-30T00:00:00.000Z", fps: 24 };
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null,
    story: { sourceSha: SHA64, proposal: null, adoption: null, adoptedProposal: null, stale: false } } };
  const build = (text, requests) => studio.directorStudioBuild("propose-story", intent.DIRECTOR_STUDIO_NO_ARGS, { project: film, snapshot, history: [], selectedShot: null, text, requests });
  const write = build("Write it up for me.", ["Write it up for me"]);
  assert.equal(write.command?.kind, "propose-story", JSON.stringify(write));
  assert.equal(write.asCard, undefined, "written directly: the message asks for the story");
  const length = build("make it 30 seconds", ["make it 30 seconds"]);
  assert.equal(length.asCard, true, "not a story request: the card path");
});
