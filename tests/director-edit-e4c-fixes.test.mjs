/**
 * E4c ON DEPLOY 213 (protocol 6, now exposed development material), the Editor's owners:
 *   - E4C-11: a level asked for part of the cut ("the score during the second half") reaches the whole track; that reach is
 *     said before the proposal, with the times.
 *   - E4C-10 / E4C-14: an explicit scope ("both voiceover clips", "the clip" with a clip selected) is resolved, so no false
 *     "Not resolved" flag; when nothing is selected the flag says so truly.
 *   - E4C-04: typed words naming an earlier card re-present it AND name every other open card, none applied.
 *   - E4C-06/-07/-08: the apply reply says which proposal was saved, its changes, and which open cards were not applied.
 *   - E4C-18 (live): a draft the shared apply refuses also says what it aimed at that the words keep.
 * Through the real proposal, re-presentation and confirmation owners with stub models and stores; nothing is written.
 */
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
    sources: [video(1, "Dawn Pier"), video(2, "Ferry Deck"), video(3, "Market Stairs"), video(4, "Radio Room"), audio("score", "Harbour Score", 30), audio("line1", "Letter Reading One", 5), audio("line2", "Letter Reading Two", 5)],
    tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Clip sound"), track("a2", "audio", 1, "A2 · Score"), track("a3", "audio", 2, "A3 · Voiceover")],
    instances: [1, 2, 3, 4].flatMap((n) => [clip(`picture${n}`, `source${n}`, "v1", (n - 1) * 120, 0, 120, { linkedId: `l${n}` }), clip(`sound${n}`, `source${n}`, "a1", (n - 1) * 120, 0, 120, { linkedId: `l${n}` })])
      .concat([clip("score1", "score", "a2", 0, 0, 960000), clip("line1a", "line1", "a3", 48, 0, 192000), clip("line2a", "line2", "a3", 336, 0, 192000)]) };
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

/* ------------------------------------------------------------------ E4C-11: a level asked for part of the cut */
test("E4C-11: a whole-track level for 'the second half' is said to reach the first half, before the proposal", async () => {
  const result = check("Lower the score during the second half.", [{ kind: "track-settings", trackId: "a2", patch: { gain: 0.4 } }]);
  assert.deepEqual(result.unresolved, ["Reaches beyond the words: “Lower the score during the second half” names the second half (10.000–20.000 s), but a level belongs to a whole clip or track, so the draft changes the whole A2 · Score track (gain 0.4), which reaches 0.000–10.000 s too (the first half)."]);
  const clipLevel = check("Lower the voiceover from 12 to 20 seconds.", [update("line1a", { gain: 0.5 }), update("line2a", { gain: 0.5 })]);
  assert.match(clipLevel.unresolved.join(" "), /changes Letter Reading One on A3 · Voiceover for all of it \(2\.000–6\.000 s\), which reaches 2\.000–6\.000 s too/);
  assert.doesNotMatch(clipLevel.unresolved.join(" "), /Letter Reading Two/, "a clip inside the part is what was asked");
  const { deps } = turn({ reply: "Lowering it.", commands: [{ kind: "track-settings", trackId: "a2", patch: { gain: 0.4 } }] });
  const offered = await api.proposeDirectorEditSequence(ask("Lower the score during the second half."), deps);
  assert.ok(offered.editSequenceReview);
  assert.ok(offered.text.startsWith("Reaches beyond the words:") && offered.text.indexOf("first half") < offered.text.indexOf("Proposed edit:"), offered.text);
  assert.deepEqual(check("Lower the score track to 40%.", [{ kind: "track-settings", trackId: "a2", patch: { gain: 0.4 } }]).unresolved, [], "no part named, nothing to say");
});

/* ------------------------------------------------------------------ E4C-10 / -14: explicit scope, no false flag */
test("E4C-10/-14: 'both voiceover clips' and 'the clip' with a clip selected are resolved; no false 'Not resolved' flag", async () => {
  const both = check("Lower both voiceover clips to 80%.", [update("line1a", { gain: 0.8 }), update("line2a", { gain: 0.8 })]);
  assert.deepEqual([both.missing, both.unresolved, both.consequences], [[], [], []]);
  const selected = check("Make the clip quieter.", [update("sound4", { gain: 0.5 })], { selectedInstanceId: "sound4" });
  assert.deepEqual([selected.missing, selected.unresolved, selected.consequences], [[], [], []]);
  const { deps } = turn({ reply: "Quieter.", commands: [update("sound4", { gain: 0.5 })] });
  const offered = await api.proposeDirectorEditSequence(ask("Make the clip quieter.", "sound4"), deps);
  assert.match(offered.text, /^Proposed edit:/);
  assert.equal(check("Make the clip quieter.", [update("sound3", { gain: 0.5 })], { selectedInstanceId: "sound4" }).missing.length, 1, "another clip does not do it");
  const none = check("Make the clip quieter.", [update("sound4", { gain: 0.5 })]);
  assert.match(none.unresolved[0], /names no Shot, Shot label, track or place in the cut that this sequence has, and no clip is selected/);
  /* r15 (deliberate change): "it" with a clip selected and nothing else named is that clip (was: not resolved). */
  const itSelected = check("Make it quieter.", [update("sound4", { gain: 0.5 })], { selectedInstanceId: "sound4" });
  assert.deepEqual([itSelected.missing, itSelected.unresolved, itSelected.consequences], [[], [], []]);
  assert.equal(check("Make it quieter.", [update("sound3", { gain: 0.5 })], { selectedInstanceId: "sound4" }).missing.length, 1, "another clip does not do it");
  /* With a track also named, "it" is not taken from the selection: still not resolved, and said so. */
  const notSaid = check("Leave the score track alone and make it quieter.", [update("sound4", { gain: 0.5 })], { selectedInstanceId: "sound4" });
  assert.match(notSaid.unresolved[0], /and does not say it means the selected clip/);
});

/* ------------------------------------------------------------------ E4C-04 / -06…-08 and E4C-18 (live) */
const reading = () => ({ editor: null, sequence: harbour(), expected: "b".repeat(64), sources: [], plan: pure.planEditSequence(harbour()) });
const card = (n, text, commands) => api.createDirectorEditSequenceReview({ projectId: "project", requestId: `r${n}`, userMessageId: `ask-${n}`, messageId: `card-${n}`, text, reading: reading(), commands });
const row = (review) => ({ id: review.messageId, role: "assistant", text: "Proposed edit.", conversation: { kind: "reply", source: "advisor", editSequenceReview: review } });

test("E4C-04: typed words naming an earlier card re-present it and name every other open card, none applied", async () => {
  const c55 = card(1, "Set the voiceover track to 55%.", [{ kind: "track-settings", trackId: "a3", patch: { gain: 0.55 } }]);
  const c75 = card(2, "Set the voiceover track to 75% instead.", [{ kind: "track-settings", trackId: "a3", patch: { gain: 0.75 } }]);
  const messages = [row(c55), { id: "ask-2", role: "user", text: "Set the voiceover track to 75% instead." }, row(c75), { id: "ask-3", role: "user", text: "Use the earlier proposal." }];
  const shown = await api.rePresentDirectorEditSequenceReview({ projectId: "project", binding: { messageId: c75.messageId, sourceSha256: c75.sourceSha256 } }, { messages: async () => messages });
  assert.equal(shown.rePresented.sourceSha256, c75.sourceSha256);
  assert.match(shown.text, /so I did not apply anything: none of them is applied\. 2 edit proposals are open in this conversation: the proposal for “Set the voiceover track to 55%\.” and the proposal for “Set the voiceover track to 75% instead\.”\. Shown again below is the proposal for “Set the voiceover track to 75% instead\.”; the other stays open on its own card above\. Each is applied only by pressing Apply on its own card\. No edit was saved\.$/);
  const alone = await api.rePresentDirectorEditSequenceReview({ projectId: "project", binding: { messageId: c75.messageId, sourceSha256: c75.sourceSha256 } },
    { messages: async () => [row(c75), { id: "x", role: "assistant", text: "Saved.", conversation: { editSequenceApplied: { messageId: c55.messageId, sourceSha256: c55.sourceSha256 } } }, row(c55)] });
  assert.match(alone.text, /^You named an earlier edit proposal, .* This is the open proposal:/, "an applied card is not open");
});

test("E4C-06: pressing the oldest card's Apply saves exactly it, and the reply says what was saved and which cards were not applied", async () => {
  const ambience = card(1, "Bring the voiceover track down to 25%.", [{ kind: "track-settings", trackId: "a3", patch: { gain: 0.25 } }]);
  const fade = card(2, "Fade in shot 2 over one second.", [update("picture2", { fadeIn: s(1) }), update("sound2", { fadeIn: s(1) })].map((value) => ({ ...value, patch: { fadeInFrames: 24 } })));
  const level = card(3, "Lower shot 4's sound to 70%.", [update("sound4", { gain: 0.7 })]);
  const binding = { messageId: ambience.messageId, sourceSha256: ambience.sourceSha256 }, writes = [];
  const command = { kind: "apply-edit-sequence-review", reviewMessageId: ambience.messageId, sourceSha256: ambience.sourceSha256 };
  const proposed = ambience.commands.reduce(pure.applyEditSequenceCommand, ambience.sequence);
  const result = await api.executeDirectorEditSequenceReview({ projectId: "project", requestId: "press", userMessageId: "yes", command },
    { messages: async () => [row(ambience), row(fade), row(level), { id: "yes", role: "user", text: "Yes" }],
      request: () => ({ input: { requestId: "press", text: "Yes", command } }),
      execute: async (_projectId, payload) => { writes.push(payload); return { sequence: proposed, replayed: false, editor: { requests: [{ id: payload.requestId, entryId: "e" }] } }; } });
  assert.deepEqual(writes.map((write) => write.commands), [ambience.commands], "exactly the pressed card");
  assert.match(result.text, /^The reviewed edit is saved: 20\.000 seconds\. It is the proposal for “Bring the voiceover track down to 25%\.”: Change A3 · Voiceover: gain 0\.25\. Nothing else in the sequence changed\. Not applied: the proposal for “Fade in shot 2 over one second\.” and the proposal for “Lower shot 4's sound to 70%\.”; they were drafted against the sequence before this edit/);
  assert.equal(result.editSequenceApplied.sourceSha256, binding.sourceSha256);
});

test("E4C-18 (live): a draft the shared apply refuses also says what it aimed at that the words keep", async () => {
  const { deps } = turn({ reply: "Shortening.", commands: [update("sound3", { sourceOut: { value: 96, unit: "frames" } }), { kind: "move", instanceId: "picture3", start: s(6) }] });
  const result = await api.proposeDirectorEditSequence(ask("Shorten shot 3 by one second at the end and keep shot 3's sound as it is."), deps);
  assert.equal(result.editSequenceReview, null);
  assert.match(result.text, /cannot be done: it would make .* overlap the clip beside it on V1 · Picture\. It would also have changed what “keep shot 3's sound as it is” keeps: Shot 3 · Market Stairs on A1 · Clip sound\./);
});
