/**
 * r16 (owner directive, 2026-11-30): THE WHOLE INTENT BEFORE THE OPERATION, CONVERSATIONAL INTENT ACROSS TURNS, TARGETS FROM
 * EVIDENCE, AND THE GO-AHEAD THAT MEANS THE NEWEST CARD. One regression per SET15 defect, on the real route with the 35B
 * reader stubbed (`semantic-planning-fixture.mjs`) and the pure owners driven directly. The model's own reading is measured
 * live, never here; these hold what the application does with a reading:
 *  - s06: a reading that names a choice while its acts carry a change gets the correction card, never the choice;
 *  - s10: a correction carries the earlier requests still wanted, only those the artist actually sent since the question;
 *    a negated statement is read at all;
 *  - s12: a "yes" after a correction card shows that card again and accepts nothing;
 *  - s16: a clip described in words is resolved from the Shot records, and asked about when several fit.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { planningRoute, flagOn } from "./semantic-planning-fixture.mjs";

const intentGate = await import("@/lib/director/semantic-intent");
const intent = await import("@/lib/director/semantic-shot-intent");
const server = await import("@/lib/director/semantic-shot-server");
const { directorMessageIntent } = await import("@/lib/director/message-intent");
const { directorDescribedClip, directorDescribedClipQuestion, directorDescribedClipLead } = await import("@/lib/director/edit-described-clip");
after(() => server.setDirectorSemanticForTests(null));
const NO_ARGS = intent.DIRECTOR_STUDIO_NO_ARGS;
const parts = (...rows) => rows.map(([act, words]) => ({ act, words }));
const records = { approvalRecorded: () => false, proposalRecorded: () => false };

test("the gate: a deciding card needs acceptance, a preference or agreement and no change, condition or deferral; a running card needs a request to run", () => {
  const gate = intentGate.directorIntentGate;
  assert.deepEqual(gate("choose-pitch", parts(["prefers", "nearly there"], ["corrects", "warmer light"])).outcome, "correct");
  assert.deepEqual(gate("choose-pitch", parts(["prefers", "I like the second"])).outcome, "allow");
  assert.deepEqual(gate("choose-pitch", parts(["accepts", "go with B"])).outcome, "allow");
  assert.deepEqual(gate("choose-pitch", parts(["prefers", "B maybe"], ["defers", "not yet"])).outcome, "hold");
  assert.deepEqual(gate("choose-pitch", parts(["asks", "what is B like?"])).outcome, "hold");
  assert.deepEqual(gate("adopt-story", parts(["agrees", "yes"], ["corrects", "but shorter"])).outcome, "correct");
  assert.deepEqual(gate("authorize-production-stills", parts(["prefers", "the stills look good"])).outcome, "hold", "a preference never spends GPU");
  assert.deepEqual(gate("authorize-production-stills", parts(["asks-to-run", "draw them"], ["conditions", "once the notes are fixed"])).outcome, "hold");
  assert.deepEqual(gate("authorize-production-stills", parts(["asks-to-run", "draw them"])).outcome, "allow");
  assert.deepEqual(gate("request-correction", parts(["corrects", "warmer"])).outcome, "allow", "a correction is never withheld for asking a change");
  assert.deepEqual(gate("choose-pitch", []).outcome, "allow", "a reading made before r16 (no acts) is not held");
  /* The schema writes the acts before the operation, and stays small (the 35B grammar refuses large bounds). */
  assert.deepEqual(intent.DIRECTOR_SEMANTIC_SCHEMA.required.slice(0, 4), ["intent", "stillWanted", "agreesToPending", "operation"]);
  assert.ok(JSON.stringify(intent.DIRECTOR_SEMANTIC_SCHEMA).length < 6000);
  /* The prompt defines the acts without any evaluation set's own words. */
  const prompt = intent.directorSemanticMessages({ rows: [], recent: [], text: "hi", focusedShot: null })[0].content;
  assert.match(prompt, /FIRST, before choosing anything, write `intent`/);
  for (const phrase of [/B is close/i, /jetty/i, /morning light/i, /shouldnt be a closeup/i]) assert.doesNotMatch(prompt, phrase);
});

test("the decision: a choice the model named while the acts carry a change becomes the correction, marked withheld; a deferred one is not offered", () => {
  const read = (fields) => intent.parseDirectorSemanticReading(JSON.stringify({ operation: "studio", studioKind: "choose-pitch", args: NO_ARGS, agreesToPending: false, shot: null,
    shotEvidence: "none", targetWords: "", candidates: [], changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields })).reading;
  const mixed = intent.directorSemanticDecision(read({ intent: parts(["prefers", "nearly there"], ["corrects", "warmer"]) }), { shots: [] }, records);
  assert.deepEqual([mixed.kind, mixed.studioKind, mixed.withheld], ["studio", "request-correction", "choose-pitch"]);
  assert.equal(intent.directorSemanticDecision(read({ intent: parts(["prefers", "B"], ["defers", "later"]) }), { shots: [] }, records).kind, "pass");
  assert.deepEqual(intent.directorSemanticDecision(read({ intent: parts(["accepts", "go with B"]) }), { shots: [] }, records).studioKind, "choose-pitch");
  /* Agreement that also asks a change is not a bare go-ahead. */
  const yesBut = intent.directorSemanticDecision(read({ agreesToPending: true, intent: parts(["agrees", "yes"], ["corrects", "warmer"]) }), { shots: [] }, records);
  assert.notEqual(yesBut.kind, "confirm");
  /* Malformed acts are dropped; earlier requests are kept as short strings. */
  const parsed = read({ intent: [{ act: "invents", words: "x" }, { act: "corrects", words: "warmer" }, "nope"], stillWanted: ["the fog", 3] });
  assert.deepEqual(parsed.intent, [{ act: "corrects", words: "warmer" }]);
  assert.deepEqual(parsed.stillWanted, ["the fog"]);
});

test("s06: a pitch preferred and corrected in one message gets the correction card with the artist's words; nothing is chosen, nothing written", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const before = await r.state();
    const words = "Lantern Road is nearly there but give it softer dawn light";
    r.set({ studioKind: "choose-pitch", intent: parts(["prefers", "Lantern Road is nearly there"], ["corrects", "give it softer dawn light"]) });
    const { status, json } = await r.say(words);
    assert.equal(status, 200, JSON.stringify(json.error ?? null));
    const card = json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "request-correction", json.assistantMessage.text);
    assert.equal(card.command.note, words, "the artist's own words, whole");
    assert.match(json.assistantMessage.text, /^I heard “Lantern Road is nearly there”, and you asked for a change, so nothing is chosen yet\./);
    assert.equal(json.assistantMessage.conversation.semantic.withheld, "choose-pitch");
    assert.deepEqual(json.assistantMessage.conversation.semantic.intent.map(row => row.act), ["prefers", "corrects"]);
    assert.deepEqual(await r.state(), before, "nothing written before a press");
    /* A plain preference still gets the choice card (a press, never a typed yes, records it). */
    r.set({ studioKind: "choose-pitch", intent: parts(["prefers", "Lantern Road feels right"]) });
    const chose = await r.say("Lantern Road feels right to me");
    assert.equal(chose.json.assistantMessage.conversation.semanticProposal?.kind, "choose-pitch", chose.json.assistantMessage.text);
    assert.deepEqual(await r.state(), before);
  } finally { restore(); }
});

test("s10: a negated statement is read; a correction carries the earlier requests still wanted, verbatim, and only those the artist sent since the question", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const first = "the lamp scene shouldnt be so dark, and dont drop the boats scene";
    assert.deepEqual([directorMessageIntent(first).kind, directorMessageIntent(first).mood], ["considered", "negated"], "precondition: the word-level classifier calls it negated");
    r.set({ studioKind: "request-correction", intent: parts(["corrects", "the lamp scene shouldnt be so dark"], ["keeps", "dont drop the boats scene"]) });
    const readings = r.counts().readings;
    const one = await r.say(first);
    assert.equal(r.counts().readings, readings + 1, "the negated statement reached the reading");
    assert.equal(one.json.assistantMessage.conversation.semanticProposal?.kind, "request-correction", one.json.assistantMessage.text);
    /* The next turn adds to it; the reading quotes the earlier request, plus one the artist never sent. */
    const second = "also make the bridge crossing slower";
    r.set({ studioKind: "request-correction", intent: parts(["corrects", second]), stillWanted: ["the lamp scene shouldnt be so dark", "make the whole film black and white"] });
    const two = await r.say(second);
    const card = two.json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "request-correction", two.json.assistantMessage.text);
    assert.equal(card.command.note, `${first}\n${second}`, "the earlier message whole, then this one; nothing the artist did not send");
    assert.match(card.lines[0], new RegExp(`with your words: “${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}” and “${second}”`));
    /* The press runs the owner with both requests; the corrected version waits for review. */
    const before = await r.state();
    const pressed = await r.press(two.json.assistantMessage);
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    const jobs = (await r.state()).jobs.filter(row => !before.jobs.some(old => old[0] === row[0]));
    assert.equal(jobs.length, 1, "one correction queued");
    assert.match(jobs[0][2] ?? "", /shouldnt be so dark[\s\S]*bridge crossing slower/);
  } finally { restore(); }
});

test("s10: a request made before the waiting question was asked is never carried (it belongs to an earlier version)", async () => {
  const { directorStillWantedMessages } = await import("@/lib/director/semantic-studio");
  const history = [
    { id: "u0", role: "user", text: "make the fog thicker", conversation: { kind: "reply", source: "typed" } },
    { id: "q1", role: "assistant", text: "Film look version 2 is ready.", conversation: { kind: "reply", source: "system" } },
    { id: "u1", role: "user", text: "the lamp should glow amber", conversation: { kind: "reply", source: "typed" } },
  ];
  const ctx = { snapshot: { question: { binding: { messageId: "q1" } } }, history, text: "and slower too" };
  assert.deepEqual(directorStillWantedMessages(ctx, ["make the fog thicker", "lamp should glow amber"]), ["the lamp should glow amber"]);
  assert.deepEqual(directorStillWantedMessages(ctx, ["glow"]), [], "a one-word quote points at nothing");
  assert.deepEqual(directorStillWantedMessages({ ...ctx, snapshot: { question: null } }, ["lamp should glow amber"]), []);
});

test("s12: a typed yes, or a go-ahead the reading calls agreement, after a correction card shows that card again; nothing is accepted", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ studioKind: "request-correction", intent: parts(["corrects", "the lantern scene wider and lonelier"]) });
    const offered = await r.say("the lantern scene wider and lonelier");
    const card = offered.json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "request-correction", offered.json.assistantMessage.text);
    const before = await r.state();
    const yes = await r.say("yes");
    assert.equal(yes.status, 200, JSON.stringify(yes.json.error ?? null));
    assert.equal(yes.json.assistantMessage.conversation.semanticProposal?.commandSha, card.commandSha, "the same card, the same command");
    assert.match(yes.json.assistantMessage.text, /^Here is the card again: Ask the Planner to correct/);
    assert.deepEqual(await r.state(), before, "nothing accepted or queued");
    r.set({ operation: "confirm", agreesToPending: true, studioKind: null, intent: parts(["agrees", "sure, do that"]) });
    const sure = await r.say("sure, do that");
    assert.equal(sure.json.assistantMessage.conversation.semanticProposal?.commandSha, card.commandSha, sure.json.assistantMessage.text);
    assert.deepEqual(await r.state(), before);
    /* Once pressed, the card is no longer what a yes means. */
    await r.press(sure.json.assistantMessage);
    r.set({ operation: "confirm", agreesToPending: true, studioKind: null, intent: parts(["agrees", "ok"]) });
    const later = await r.say("ok great");
    assert.equal(later.json.assistantMessage.conversation.semanticProposal, undefined, later.json.assistantMessage.text);
  } finally { restore(); }
});

test("s16: a clip described in words is resolved from the Shot records; several fitting are asked about; a verb that is a title word is not a clip", () => {
  const shots = [
    { index: 12, label: "Stepping Onto the Jetty", evidence: ["", "bndwdth walks onto the wooden jetty. Sunlight glints off the lake surface."] },
    { index: 13, label: "Water Against the Planks", evidence: ["", "Gentle ripples disturb the glassy lake surface against the wooden jetty."] },
    { index: 14, label: "Wide of the Jetty", evidence: ["", "Golden wheat stalks ripple along the distant shore. The lake lies still."] },
    { index: 20, label: "Empty Jetty at Dusk", evidence: ["", "bndwdth remains, her stillness holding the quiet space."] },
    { index: 28, label: "Close of boots on wet stone", evidence: ["", "bndwdth shifts her weight forward."] },
    { index: 37, label: "Wide of the cabin facade against twilight", evidence: ["", "Snow drifts past her."] },
  ];
  const lake = directorDescribedClip("swap the sound on the wide of the lake, it should be windier", shots);
  assert.deepEqual([lake.kind, lake.shot, lake.matched], ["resolved", 14, ["wide", "lake"]]);
  assert.match(directorDescribedClipLead(lake), /^I read “wide of the lake” as Shot 14 \(“Wide of the Jetty”\): it is the only clip in this cut whose Shot records contain “wide” and “lake”\./);
  const jetty = directorDescribedClip("make the jetty shot shorter", shots);
  assert.deepEqual([jetty.kind, jetty.shots.map(row => row.index)], ["ambiguous", [12, 14, 20]], "titles first: the Shots called a jetty, not every one whose words mention it");
  /* SET16 t10/t11: the title settles it when only one title holds the words; a word the records never use is passed over. */
  const bench = directorDescribedClip("make the bench shot quieter", [...shots, { index: 15, label: "Resting on the Bench", evidence: [""] }, { index: 16, label: "Glass Lantern Detail", evidence: ["a lantern on the bench"] }]);
  assert.deepEqual([bench.kind, bench.shot, bench.where], ["resolved", 15, "title"]);
  const cabin = directorDescribedClip("fade out the sound on the wide of the snowy cabin", shots);
  assert.deepEqual([cabin.kind, cabin.shot, cabin.words], ["resolved", 37, "wide of the snowy cabin"]);
  assert.match(directorDescribedClipQuestion(jetty), /could be more than one clip in this cut: .*Which clip do you mean\?/);
  const wide = directorDescribedClip("trim the wide of the forest", shots);
  assert.deepEqual([wide.kind, wide.shots.map(row => row.index)], ["ambiguous", [14, 37]], "nothing fits every word: the clips whose titles carry it are named");
  assert.equal(directorDescribedClip("close the gaps between the clips", shots), null, "a verb is not a clip");
  assert.equal(directorDescribedClip("fade the wide of the jetty out on shot 14", shots), null, "a Shot number settles it elsewhere");
  assert.equal(directorDescribedClip("trim the wide of the jetty", shots), null, "a whole title settles it elsewhere");
});

/* ── s16 on the Editor's own path: the records settle the clip, or one question, before any model picks ─────────────── */
const editApi = await import("@/lib/director/edit-sequence-conversation");
const pure = await import("@/lib/projects/edit-sequence");
const PLANNER = Object.freeze({ role: "planner", basis: "planner-idle", reason: "test: the 35B loaded and idle" });
const SHOTS = [
  { id: "shot-1", index: 1, label: "Stepping Onto the Jetty", prompt: "", motionPrompt: "She walks onto the wooden jetty above the lake." },
  { id: "shot-2", index: 2, label: "Wide of the Jetty", prompt: "", motionPrompt: "Wheat ripples along the distant shore; the lake lies still." },
  { id: "shot-3", index: 3, label: "Wide of the cabin facade", prompt: "", motionPrompt: "Snow drifts past the timber steps." },
];
function lakeCut() {
  const video = (shot) => ({ id: `source${shot.index}`, shotId: shot.id, kind: "video", label: `Shot ${shot.index} · ${shot.label}`, hasAudio: true,
    ref: { filename: `s${shot.index}.mp4`, subfolder: "v", type: "output" }, clipRunId: `run${shot.index}`, sha256: "a".repeat(64), byteLength: 1, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
  const track = (id, kind, order, label) => ({ id, kind, order, label, muted: false, solo: false, locked: false, gain: 1 });
  const clip = (id, sourceId, trackId, startFrame) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 });
  return { version: 1, id: "seq", name: "Seasons", fps: 24, width: 1920, height: 1080, sources: SHOTS.map(video),
    tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Clip sound")],
    instances: SHOTS.flatMap((shot, i) => [clip(`picture${shot.index}`, `source${shot.index}`, "v1", i * 120), clip(`sound${shot.index}`, `source${shot.index}`, "a1", i * 120)]) };
}
function lakeTurn() {
  const sequence = lakeCut(), state = { calls: [] };
  return { state, deps: { read: async () => ({ editor: { revision: 3, cursor: "entry", exports: [], history: [], requests: [] }, sequence, expected: "b".repeat(64), sources: [], plan: pure.planEditSequence(sequence) }),
    shots: async () => SHOTS, contextTokens: async () => 16_384, countTokens: async () => 1000, selectModel: async () => PLANNER,
    brain: async (messages) => { state.calls.push(messages); return JSON.stringify({ reply: "Done.", commands: [{ kind: "update", instanceId: "sound2", patch: { gain: 0.5 } }] }); },
    pass: (_input, { brain }) => ({ id: "pass", chat: brain, finish: () => {} }), recorded: async () => null,
    execute: async () => { throw new Error("a proposal reached the edit owner"); } } };
}
const editAsk = (text) => ({ projectId: "project", requestId: "edit-request", userMessageId: "artist", messageId: "proposal", text });

test("s16 (Editor path): words several clips fit are asked about before any model; words one clip's records fit go to the model as that clip, said in the reply", async () => {
  const several = lakeTurn();
  const asked = await editApi.proposeDirectorEditSequence(editAsk("make the jetty shot quieter"), several.deps);
  assert.equal(several.state.calls.length, 0, "no model is asked to pick the clip");
  assert.equal(asked.editSequenceReview, null);
  assert.match(asked.text, /^“jetty” could be more than one clip in this cut: Shot 1 \(“Stepping Onto the Jetty”\) or Shot 2 \(“Wide of the Jetty”\)\. Which clip do you mean\?/);
  const one = lakeTurn();
  const offered = await editApi.proposeDirectorEditSequence(editAsk("make the wide of the lake quieter"), one.deps);
  assert.equal(one.state.calls.length, 1);
  const context = one.state.calls[0].at(-1).content;
  assert.match(context, /"describedTarget":\{"words":"wide of the lake","shot":2,"sourceIds":\["source2"\]\}/, "the model is told the clip the records settled");
  assert.match(one.state.calls[0][0].content, /describedTarget is the clip the artist's words describe/);
  assert.match(offered.text, /^I read “wide of the lake” as Shot 2 \(“Wide of the Jetty”\): it is the only clip in this cut whose Shot records contain “wide” and “lake”\.\n\nProposed edit:/, offered.text);
});

/* ── review r16 findings ──────────────────────────────────────────────────────────────────────────────────────────── */
test("review r16 (1): a go-ahead that also asks a change, a condition or a deferral is not a bare go-ahead; the grammar cannot emit an empty intent", () => {
  const read = (fields) => intent.parseDirectorSemanticReading(JSON.stringify({ operation: "confirm", studioKind: null, args: NO_ARGS, agreesToPending: true, shot: null,
    shotEvidence: "none", targetWords: "", candidates: [], changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields })).reading;
  const film = { shots: [] }, words = { ...records, artistWords: ["yes, adopt it, but make the ending sadder"] };
  const adopt = intent.directorSemanticDecision(read({ studioKind: "adopt-story", intent: parts(["agrees", "yes, adopt it"], ["corrects", "make the ending sadder"]) }), film, words);
  assert.deepEqual([adopt.kind, adopt.studioKind, adopt.withheld], ["studio", "revise-story", "adopt-story"], "an adoption with a change is the story's revision");
  const warmer = intent.directorSemanticDecision(read({ intent: parts(["agrees", "yes"], ["corrects", "but warmer"]) }), film, records);
  assert.deepEqual([warmer.kind, warmer.studioKind], ["studio", "request-correction"], "no kind named, no Shots: the question's correction");
  assert.equal(intent.directorSemanticDecision(read({ intent: parts(["agrees", "yes"], ["conditions", "once I fix the cast"]) }), film, records).kind, "pass");
  assert.equal(intent.directorSemanticDecision(read({ intent: parts(["agrees", "yes"]) }), film, records).kind, "confirm", "a bare go-ahead is still a go-ahead");
  assert.equal(intentGate.DIRECTOR_INTENT_SCHEMA.minItems, 1);
});

test("review r16 (2, 5): a request taken back is not read; a Board decision asked with a change is never sent to the planning question", async () => {
  /* The classifier's own example of a request taken back is flagged; the planning reading admits a negated message only unflagged. */
  const taken = directorMessageIntent("Trim shot 3. Actually, not now.");
  assert.deepEqual([taken.kind, taken.mood, taken.retracted], ["considered", "negated", true]);
  const admitted = (text) => { const read = directorMessageIntent(text); return read.kind === "considered" && read.mood === "negated" && !read.retracted; };
  assert.equal(admitted("Go with pitch B. Actually, not now."), false, "a choice taken back is not read");
  assert.equal(admitted("Trim shot 3. Actually, not now."), false);
  const read = (fields) => intent.parseDirectorSemanticReading(JSON.stringify({ operation: "studio", studioKind: "approve-build-board-production", args: NO_ARGS, agreesToPending: false, shot: null,
    shotEvidence: "none", targetWords: "", candidates: [], changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields })).reading;
  const text = "Approve the board and build the shots, but make panel 2 a wide";
  const board = intent.directorSemanticDecision(read({ intent: parts(["accepts", "Approve the board and build the shots"], ["corrects", "make panel 2 a wide"]) }), { shots: [] }, { ...records, artistWords: [text] });
  assert.equal(board.kind, "clarify", "not a planning correction");
  assert.match(board.question, /^I heard you and the change you asked for \(“make panel 2 a wide”\), so I haven't offered to accept it as it is\. Nothing was changed\./);
});

test("review r16 (3, 4): the resolver runs in the Editor with no clip selected, and quotes the words as typed (plurals, 'this')", async () => {
  const shots = [
    { index: 27, label: "Close of boots on wet stone", evidence: [""] },
    { index: 28, label: "Close of the lantern", evidence: [""] },
    { index: 29, label: "Hands on Knees", evidence: [""] },
  ];
  const boots = directorDescribedClip("trim this close of boots a little", shots);
  assert.deepEqual([boots.kind, boots.shot, boots.words], ["resolved", 27, "close of boots"]);
  const { directorEditRequestReading } = await import("@/lib/director/edit-sequence-request");
  /* The Editor's own path, with its context sent and nothing selected. */
  const one = lakeTurn();
  const context = { version: 1, sequenceId: "seq", revision: 3, entryId: "entry", expected: "b".repeat(64), frame: 0, selectedInstanceId: null, sourceSelection: null };
  const offered = await editApi.proposeDirectorEditSequence({ ...editAsk("make the wide of the lake quieter"), editorContext: context }, one.deps);
  assert.match(offered.text, /^I read “wide of the lake” as Shot 2/, offered.text);
  assert.doesNotMatch(offered.text, /Not resolved/, "the records-settled clip counts as named");
  assert.ok(directorEditRequestReading);
});

test("review r16 (7): carried messages never push a correction past the Planner's limit, and a correction already pressed is not carried again", async () => {
  const { directorStillWantedMessages } = await import("@/lib/director/semantic-studio");
  const long = `the lamp should glow amber ${"and the mist should drift slowly ".repeat(60)}`.trim();
  const history = [
    { id: "q1", role: "assistant", text: "Film look version 2 is ready.", conversation: { kind: "reply", source: "system" } },
    { id: "u1", role: "user", text: long, conversation: { kind: "reply", source: "typed" } },
    { id: "u2", role: "user", text: "the boats should be red", conversation: { kind: "reply", source: "typed" } },
  ];
  const ctx = { snapshot: { question: { binding: { messageId: "q1" } } }, history, text: "and slower too" };
  assert.deepEqual(directorStillWantedMessages(ctx, ["lamp should glow amber", "boats should be red"]), ["the boats should be red"], "the oldest is left out, not the turn refused");
  const pressed = [...history.slice(0, 1), { id: "u3", role: "user", text: "the boats should be red", conversation: { kind: "reply", source: "typed" } },
    { id: "c1", role: "assistant", text: "card", conversation: { kind: "reply", source: "system", semanticProposal: { kind: "request-correction" } } },
    { id: "p1", role: "user", text: "Ask the Planner for this correction", conversation: { kind: "reply", source: "typed", semanticPress: { proposalMessageId: "c1", commandSha: "x" } } }];
  assert.deepEqual(directorStillWantedMessages({ ...ctx, history: pressed }, ["boats should be red"]), [], "already sent");
});

test("SET16 t09: while a correction card waits, a go-ahead the word classifier calls a question ('ok do it') is read, and gets that card again", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    assert.equal(directorMessageIntent("ok do it").kind, "question", "precondition: the word classifier excludes it on its own");
    r.set({ studioKind: "request-correction", intent: parts(["corrects", "make the lantern road palette cooler"]) });
    const offered = await r.say("make the lantern road palette cooler");
    const card = offered.json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "request-correction", offered.json.assistantMessage.text);
    const before = await r.state(), readings = r.counts().readings;
    r.set({ operation: "confirm", agreesToPending: true, studioKind: null, intent: parts(["agrees", "ok do it"]) });
    const ok = await r.say("ok do it");
    assert.equal(r.counts().readings, readings + 1, "the turn was read");
    assert.equal(ok.json.assistantMessage.conversation.semanticProposal?.commandSha, card.commandSha, ok.json.assistantMessage.text);
    assert.deepEqual(await r.state(), before);
    /* A question while the card waits still goes to the model's answer. */
    const asked = await r.say("what would that change exactly?");
    assert.equal(r.counts().readings, readings + 1, "a question is not read");
    assert.equal(asked.json.assistantMessage.conversation.semanticProposal, undefined);
  } finally { restore(); }
});

test("SET16 t05: an earlier turn's request listed under this message's requests is carried (verified), and never makes this message's own request 'not done'", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    r.set({ studioKind: "request-correction", intent: parts(["corrects", "the lantern scene should be wider"]) });
    await r.say("the lantern scene should be wider");
    r.set({ studioKind: "request-correction", intent: parts(["corrects", "add a pause before she leaves the bridge"]), stillWanted: [],
      requests: ["the lantern scene should be wider", "add a pause before she leaves the bridge"] });
    const two = await r.say("and add a pause before she leaves the bridge");
    const card = two.json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "request-correction", two.json.assistantMessage.text);
    assert.equal(card.command.note, "the lantern scene should be wider\nand add a pause before she leaves the bridge");
    assert.doesNotMatch(two.json.assistantMessage.text, /not done yet/, "the card carries this message whole");
    assert.deepEqual(intentGate.directorEarlierQuotes({ stillWanted: ["a"], requests: ["add a pause", "the fog"] }, "and add a pause"), ["a", "the fog"]);
  } finally { restore(); }
});

test("SET15 s12: a bare yes to a question that takes no acceptance in words, with no card waiting, is answered with the question's own decisions, never a 409", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const before = await r.state();
    const yes = await r.say("yes");
    assert.equal(yes.status, 200, JSON.stringify(yes.json.error ?? null));
    assert.match(yes.json.assistantMessage.text, /^Which pitch: A “.+”, B “.+” or C “.+”\? A typed yes does not choose one; nothing was changed\.$/);
    assert.deepEqual(await r.state(), before);
  } finally { restore(); }
});

test("SET15 s14: a Shot an earlier turn settled is the target only when the words point back to it and fit no other Shot; a fresh description is asked about", () => {
  const shots = [3, 7, 11].map(index => ({ id: `s${index}`, index, label: index === 11 ? "Golden Wheat and Still Water" : `Walking ${index}`, keyframe: { filename: "k.png" }, motionPrompt: "x" }));
  const read = (fields) => intent.parseDirectorSemanticReading(JSON.stringify({ operation: "revise-motion", studioKind: null, args: NO_ARGS, agreesToPending: false, shot: 11,
    shotEvidence: "conversation", targetWords: "", candidates: [], changes: ["slower"], keep: [], camera: "unspecified", pace: "slower", mode: "do-now", presupposes: "nothing", declined: [], reason: "",
    intent: [{ act: "corrects", words: "make the motion slower" }], ...fields })).reading;
  const recs = { ...records, earlierShots: [11], artistWords: ["that shot where she walks, can you make the motion slower"] };
  const described = intent.directorSemanticDecision(read({ shotEvidence: "description", targetWords: "that shot where she walks" }), { shots }, recs);
  assert.deepEqual([described.kind, described.reason], ["clarify", intent.DIRECTOR_SEMANTIC_DESCRIPTION_REASON], "a description is confirmed before anything is prepared");
  const several = intent.directorSemanticDecision(read({ candidates: [3, 7, 11] }), { shots }, recs);
  assert.equal(several.kind, "clarify", "words that fit other Shots are not settled by the conversation");
  const back = intent.directorSemanticDecision(read({ targetWords: "it" }), { shots }, { ...recs, artistWords: ["make it slower"] });
  assert.deepEqual([back.kind, back.established], ["owner", "conversation"], "a back-reference to the Shot the conversation is on still works");
});

test("live p3-warmer / N4: a change about the story or anything but the question waiting is not that question's correction; the conversation answers", async (context) => {
  assert.equal(intentGate.directorIntentGate("request-correction", [{ act: "corrects", words: "Make the ending warmer.", about: "story" }]).outcome, "hold");
  assert.equal(intentGate.directorIntentGate("request-correction", [{ act: "corrects", words: "Use the farmhouse kitchen.", about: "other" }]).outcome, "hold");
  assert.equal(intentGate.directorIntentGate("request-correction", [{ act: "corrects", words: "B but cooler", about: "waiting-question" }]).outcome, "allow");
  assert.deepEqual(intentGate.DIRECTOR_INTENT_SCHEMA.items.required, ["act", "about", "words"]);
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const before = await r.state();
    r.set({ studioKind: "request-correction", intent: [{ act: "corrects", words: "Make the ending warmer.", about: "story" }] });
    const warmer = await r.say("Make the ending warmer.");
    assert.equal(warmer.status, 200);
    assert.equal(warmer.json.assistantMessage.conversation.semanticProposal, undefined, "no correction card for a story change");
    /* A choice asked with a change about something else is not turned into this question's correction either. */
    r.set({ studioKind: "choose-pitch", intent: [{ act: "prefers", words: "Lantern Road" }, { act: "corrects", words: "but set it in the farmhouse kitchen", about: "other" }] });
    const kitchen = await r.say("Lantern Road, but set it in the farmhouse kitchen");
    assert.equal(kitchen.json.assistantMessage.conversation.semanticProposal, undefined, kitchen.json.assistantMessage.text);
    assert.deepEqual(await r.state(), before);
  } finally { restore(); }
});

test("SET16 on 1811615: on a Film with no Shots, a change about 'a shot' is about the plan waiting; a go-ahead naming the question's decision with no card waiting gets that decision's card", async (context) => {
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const before = await r.state();
    r.set({ studioKind: "request-correction", intent: [{ act: "corrects", words: "the second beat should be wider", about: "shot" }] });
    const wider = await r.say("the second beat should be wider");
    assert.equal(wider.json.assistantMessage.conversation.semanticProposal?.kind, "request-correction", wider.json.assistantMessage.text);
    r.set({ operation: "confirm", agreesToPending: true, studioKind: "choose-pitch", intent: [{ act: "prefers", words: "I like Lantern Road", about: "waiting-question" }] });
    const fresh = await planningRoute(context, { phase: "pitches" });
    fresh.set({ operation: "confirm", agreesToPending: true, studioKind: "choose-pitch", intent: [{ act: "prefers", words: "I like Lantern Road", about: "waiting-question" }] });
    const liked = await fresh.say("I like Lantern Road");
    assert.equal(liked.json.assistantMessage.conversation.semanticProposal?.kind, "choose-pitch", liked.json.assistantMessage.text);
    assert.deepEqual(await r.state(), before);
  } finally { restore(); }
});

test("SET16 on 81de29c: with no Shots, the grammar offers no 'shot' subject (as it offers no Shot operation)", () => {
  const without = intent.directorSemanticSchema(false), withShots = intent.directorSemanticSchema(true);
  assert.ok(!without.properties.intent.items.properties.about.enum.includes("shot"));
  assert.ok(withShots.properties.intent.items.properties.about.enum.includes("shot"));
  assert.ok(intent.directorSemanticSchema(false, ["request-correction"]).properties.intent.items.properties.about.enum.includes("waiting-question"));
});

test("live p3-warmer: a planning correction whose target words name nothing the question's records hold is answered by the conversation, not carded", async (context) => {
  const { directorCorrectionTargetInQuestion } = await import("@/lib/director/semantic-studio");
  const snapshot = { question: { binding: { artifactId: "a1", stage: "film-look" }, options: [{ value: "B", label: "Lantern Road" }] },
    state: { artifacts: [{ id: "a1", content: { pitches: [{ title: "Lantern Road", palette: "amber and slate", shots: ["a wide of the bridge"] }] } }] } };
  assert.equal(directorCorrectionTargetInQuestion({ snapshot }, "the ending"), false);
  assert.equal(directorCorrectionTargetInQuestion({ snapshot }, "Lantern Road"), true);
  assert.equal(directorCorrectionTargetInQuestion({ snapshot }, "B's palette"), true);
  assert.equal(directorCorrectionTargetInQuestion({ snapshot }, "the second shot"), true);
  assert.equal(directorCorrectionTargetInQuestion({ snapshot }, ""), true, "no target: the question as a whole");
  const restore = flagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const before = await r.state();
    r.set({ studioKind: "request-correction", targetWords: "the ending", intent: [{ act: "corrects", words: "Make the ending warmer.", about: "waiting-question" }] });
    const warmer = await r.say("Make the ending warmer.");
    assert.equal(warmer.json.assistantMessage.conversation.semanticProposal, undefined, warmer.json.assistantMessage.text);
    r.set({ studioKind: "request-correction", targetWords: "Lantern Road", intent: [{ act: "corrects", words: "Lantern Road should be colder", about: "waiting-question" }] });
    const colder = await r.say("Lantern Road should be colder");
    assert.equal(colder.json.assistantMessage.conversation.semanticProposal?.kind, "request-correction", colder.json.assistantMessage.text);
    assert.deepEqual(await r.state(), before);
  } finally { restore(); }
});
