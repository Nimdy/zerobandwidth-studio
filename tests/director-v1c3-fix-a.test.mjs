/** V1 closeout round 3, fix A: named-track and "everything you can hear" protection, the apply reply naming a refused request, and the approval counts. */
import test from "node:test";
import assert from "node:assert/strict";

const api = await import("@/lib/director/edit-sequence-conversation");
const request = await import("@/lib/director/edit-sequence-request");
const pure = await import("@/lib/projects/edit-sequence");

const PLANNER = Object.freeze({ role: "planner", basis: "planner-idle", reason: "test: the 35B loaded and idle" });
const video = (n, label) => ({ id: `source${n}`, shotId: `shot-${n}`, kind: "video", label: `Shot ${n} · ${label}`, hasAudio: true,
  ref: { filename: `s${n}.mp4`, subfolder: "v", type: "output" }, clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 1, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const audio = (id, label, seconds) => ({ id, shotId: null, kind: "audio", label, hasAudio: true, ref: { filename: `${id}.wav`, subfolder: "a", type: "output" },
  clipRunId: null, sha256: "c".repeat(64), byteLength: 1, frameCount: seconds * 48000, fpsNumerator: 48000, fpsDenominator: 1 });
const track = (id, kind, order, label) => ({ id, kind, order, label, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame, inFrame, outFrame, extra = {}) => ({ id, sourceId, trackId, startFrame, inFrame, outFrame, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...extra });
/** Four 5 s Shots (20 s) with their own sound; Score under all of it; two voiceover lines. */
function harbour() {
  return { version: 1, id: "seq", name: "Harbour", fps: 24, width: 1920, height: 1080,
    sources: [video(1, "Dawn Pier"), video(2, "Ferry Deck"), video(3, "Market Stairs"), video(4, "Radio Room"), audio("score", "Harbour Score", 30), audio("line1", "Letter Reading One", 5), audio("line2", "Letter Reading Two", 5), audio("rain", "Rain On Tin", 20)],
    tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Clip sound"), track("a2", "audio", 1, "A2 · Score"), track("a3", "audio", 2, "A3 · Voiceover"), track("a4", "audio", 3, "A4 · Rain Bed")],
    instances: [1, 2, 3, 4].flatMap((n) => [clip(`picture${n}`, `source${n}`, "v1", (n - 1) * 120, 0, 120, { linkedId: `l${n}` }), clip(`sound${n}`, `source${n}`, "a1", (n - 1) * 120, 0, 120, { linkedId: `l${n}` })])
      .concat([clip("score1", "score", "a2", 0, 0, 960000), clip("line1a", "line1", "a3", 48, 0, 192000), clip("line2a", "line2", "a3", 336, 0, 192000), clip("rain1", "rain", "a4", 0, 0, 960000)]) };
}
const s = (value) => ({ value, unit: "seconds" });
const update = (instanceId, patch) => ({ kind: "update", instanceId, patch });
const check = (text, commands, selection = null) => {
  const before = harbour(), after = commands.reduce(pure.applyEditSequenceCommand, before);
  return request.directorEditRequestCheck({ text, before, after, commands, selection });
};
function turn(answer) {
  const state = { calls: 0 }, sequence = harbour();
  const reading = () => ({ editor: { revision: 3, cursor: "entry", exports: [], history: [], requests: [] }, sequence, expected: "b".repeat(64), sources: [], plan: pure.planEditSequence(sequence) });
  return { state, deps: { read: async () => reading(), contextTokens: async () => 16_384, countTokens: async () => 1000, selectModel: async () => PLANNER,
    brain: async () => { state.calls += 1; return JSON.stringify(answer); }, pass: (_input, { brain }) => ({ id: "pass", chat: brain, finish: () => {} }),
    execute: async () => { throw new Error("a proposal reached the edit owner"); } } };
}
const ask = (text, selectedInstanceId = null) => ({ projectId: "project", requestId: "edit-request", userMessageId: "artist", messageId: "proposal", text,
  ...(selectedInstanceId ? { editorContext: { version: 1, sequenceId: "seq", revision: 3, entryId: "entry", expected: "b".repeat(64), frame: 0, selectedInstanceId, sourceSelection: null } } : {}) });

const reading = () => ({ editor: { revision: 3, cursor: "entry", exports: [], history: [], requests: [] }, sequence: harbour(), expected: "b".repeat(64), sources: [], plan: pure.planEditSequence(harbour()) });
const card = (n, text, commands) => api.createDirectorEditSequenceReview({ projectId: "project", requestId: `r${n}`, userMessageId: `ask-${n}`, messageId: `card-${n}`, text, reading: reading(), commands });
const row = (review) => ({ id: review.messageId, role: "assistant", text: "Proposed edit.", conversation: { kind: "reply", source: "advisor", editSequenceReview: review } });
const media = (verdict) => ({ verdict: verdict ? { actor: verdict.actor, verdict: verdict.verdict } : null, receiptBound: true });
test("approval words: only a recorded artist verdict counts as approved; the rest is made, not approved", async () => {
  const { directorMediaApprovalWords } = await import("@/lib/director/project-facts");
  const human = { actor: "human", verdict: "approved" }, agent = { actor: "agent", verdict: "approved" };
  const text = directorMediaApprovalWords([
    { still: media(human), clip: media(human) }, { still: media(agent), clip: media(null) }, { still: media(null), clip: null }]);
  assert.match(text, /Approved by you on record: 1 opening still and 1 clip; made, not approved: 2 opening stills and 1 clip/);
  assert.doesNotMatch(directorMediaApprovalWords([{ still: media(null), clip: media(null) }]), /Approved by you on record: 1/);
});

test("E4D-16: 'the rain' names the A4 · Rain Bed track, so a draft that fades it is not offered", async () => {
  const { deps } = turn({ reply: "Fading in.", commands: [update("picture1", { fadeIn: s(1) }), update("rain1", { fadeIn: s(1) })] });
  const result = await api.proposeDirectorEditSequence(ask("Fade in shot 1 over one second, but don't touch the narration or the rain."), deps);
  assert.equal(result.editSequenceReview, null, result.text);
  assert.match(result.text, /Rain On Tin|Rain Bed/);
});

test("E4D-18: 'everything you can hear' protects all audio, so fading a Shot's own sound is not offered", async () => {
  const { deps } = turn({ reply: "Fading out.", commands: [update("picture1", { fadeOut: s(2) }), update("sound1", { fadeOut: s(2) })] });
  const result = await api.proposeDirectorEditSequence(ask("Fade out shot 1 over two seconds, but leave everything you can hear exactly as it is."), deps);
  assert.equal(result.editSequenceReview, null, result.text);
  const alone = await api.proposeDirectorEditSequence(ask("Fade out shot 1's picture over two seconds, but leave everything you can hear exactly as it is."),
    turn({ reply: "Fading out.", commands: [update("picture1", { fadeOut: s(2) })] }).deps);
  assert.ok(alone.editSequenceReview, "a picture-only fade leaves the sound alone and is offered");
});

test("E4D-07: the apply reply names a request the Editor refused after the card was shown", async () => {
  const c = card(1, "Move the voiceover to 10 seconds.", [{ kind: "track-settings", trackId: "a3", patch: { gain: 0.5 } }]);
  const command = { kind: "apply-edit-sequence-review", reviewMessageId: c.messageId, sourceSha256: c.sourceSha256 };
  const proposed = c.commands.reduce(pure.applyEditSequenceCommand, c.sequence);
  const result = await api.executeDirectorEditSequenceReview({ projectId: "project", requestId: "press", userMessageId: "yes", command },
    { messages: async () => [row(c), { id: "u2", role: "user", text: "Stabilize shot 2." }, { id: "yes", role: "user", text: "Yes" }],
      request: () => ({ input: { requestId: "press", text: "Yes", command } }),
      execute: async (_p, payload) => ({ sequence: proposed, replayed: false, editor: { requests: [{ id: payload.requestId, entryId: "e" }] } }) });
  assert.match(result.text, /Not done: “Stabilize shot 2\.”; the Editor does not support it/);
});

test("c5-30: a request the Editor cannot do gets the fixed unsupported reply, with no model call and no proposal", async () => {
  const { state, deps } = turn({ reply: "Reversing.", commands: [update("picture1", { fadeIn: s(1) })] });
  const result = await api.proposeDirectorEditSequence(ask("Play Shot 1 backwards in the cut."), deps);
  assert.equal(result.editSequenceReview, null);
  assert.equal(state.calls, 0);
  assert.match(result.text, /^Reverse playback is not supported by this edit sequence\./);
});

test("a narrowing qualifier protects the named track, not all sound (fix B review 1)", async () => {
  const text = "Fade out the score over the last two seconds, but keep everything you hear from the voiceover untouched.";
  const offered = await api.proposeDirectorEditSequence(ask(text), turn({ reply: "Fading the score out.", commands: [update("score1", { fadeOut: s(2) })] }).deps);
  assert.ok(offered.editSequenceReview, offered.text);
  const refused = await api.proposeDirectorEditSequence(ask("Fade out the score over the last two seconds, but keep everything you hear from the voiceover untouched."),
    turn({ reply: "Fading.", commands: [update("score1", { fadeOut: s(2) }), update("line1a", { fadeOut: s(1) })] }).deps);
  assert.equal(refused.editSequenceReview, null, "touching the voiceover is still refused");
});
