/**
 * E4b CHECKS 3 AND 4 — UNRESOLVED TARGETS AND KEPT SOUND IN THE EDITOR PROPOSAL (2026-11-27). Every input runs through
 * the real `proposeDirectorEditSequence` with a stub model on a synthetic cut (picture V1, clip sound A1, music A2,
 * narration A3, SFX A4), never a store:
 *   - an explicit WHOLE scope ("every shot") covers every clip; an UNRESOLVED target ("the dusk shots" with no Shot so
 *     labelled, an object naming nothing the sequence has) covers none, so a change to some clip never satisfies it;
 *   - a resolved place in the cut ("the ending") and a sound track by its own name ("the narration") cover only those;
 *   - what the words leave unresolved is said FIRST, before "Proposed edit", and bound into the review's hash;
 *   - sound the words keep is resolved to the sequence's own tracks and clips, compared on the shared apply result and the
 *     shared preview sampler, and a proposal that changes it is refused saying what would have changed; a narrower keep
 *     ("keep shot 3's sound") never protects more, and a property word ("don't lower the sound") protects only that;
 *   - E3/E4: one model call, the exact-review confirmation, its hash and the stale refusal are unchanged.
 */
import test from "node:test";
import assert from "node:assert/strict";

const api = await import("@/lib/director/edit-sequence-conversation");
const request = await import("@/lib/director/edit-sequence-request");
const pure = await import("@/lib/projects/edit-sequence");

const PLANNER = Object.freeze({ role: "planner", basis: "planner-idle", reason: "test: the 35B loaded and idle" });
const LABELS = ["Harbour at First Light", "Market Stalls", "Lighthouse Steps", "Evening Ferry"];
const video = (n) => ({ id: `source${n}`, shotId: `shot-${n}`, kind: "video", label: `Shot ${n} · ${LABELS[n - 1]}`, hasAudio: true,
  ref: { filename: `source${n}.mp4`, subfolder: "video", type: "output" }, clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const audio = (id, label, seconds) => ({ id, shotId: null, kind: "audio", label, hasAudio: true, ref: { filename: `${id}.wav`, subfolder: "audio", type: "output" },
  clipRunId: null, sha256: "c".repeat(64), byteLength: 100, frameCount: seconds * 48000, fpsNumerator: 48000, fpsDenominator: 1 });
const track = (id, kind, order, label, extra = {}) => ({ id, kind, order, label, muted: false, solo: false, locked: false, gain: 1, ...extra });
const clip = (id, sourceId, trackId, startFrame, inFrame, outFrame, extra = {}) => ({ id, sourceId, trackId, startFrame, inFrame, outFrame, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...extra });
/** Four 5 s Shots (20 s), picture and own sound linked; the theme under all of it; a line of narration at 2–6 s; a horn at 12–13 s. */
function harbour({ duck = false } = {}) {
  return { version: 1, id: "seq", name: "Harbour", fps: 24, width: 1920, height: 1080,
    sources: [1, 2, 3, 4].map(video).concat([audio("theme", "Harbour Theme", 30), audio("voice", "Keeper's Line", 10), audio("horn", "Ferry Horn", 2)]),
    tracks: [track("v1", "video", 0, "V1 · Picture"), track("v2", "video", 1, "V2 · Overlay"), track("a1", "audio", 0, "A1 · Clip sound"),
      track("a2", "audio", 1, "A2 · Music", duck ? { duck: { by: ["a3"], gain: 0.5, rampFrames: 12 } } : {}), track("a3", "audio", 2, "A3 · Narration"), track("a4", "audio", 3, "A4 · SFX")],
    instances: [1, 2, 3, 4].flatMap((n) => [clip(`picture${n}`, `source${n}`, "v1", (n - 1) * 120, 0, 120, { linkedId: `link${n}` }), clip(`sound${n}`, `source${n}`, "a1", (n - 1) * 120, 0, 120, { linkedId: `link${n}` })])
      .concat([clip("theme1", "theme", "a2", 0, 0, 960000, { gain: 0.7 }), clip("voice1", "voice", "a3", 48, 0, 192000), clip("horn1", "horn", "a4", 288, 0, 48000)]) };
}
const s = (value) => ({ value, unit: "seconds" });
const update = (instanceId, patch) => ({ kind: "update", instanceId, patch });
const reply = (commands, words = "Here is the edit.") => JSON.stringify({ reply: words, commands });

function turn(sequence, answer, { changedAfterRead = 0 } = {}) {
  const state = { calls: [], executions: [], reads: 0 };
  const reading = () => ({ editor: { revision: 3, cursor: "entry", exports: [], history: [], requests: [] }, sequence, expected: "b".repeat(64), sources: [], plan: pure.planEditSequence(sequence) });
  const deps = {
    read: async () => { state.reads += 1; const value = reading(); return changedAfterRead && state.reads > changedAfterRead ? { ...value, expected: "c".repeat(64) } : value; },
    contextTokens: async () => 16_384, countTokens: async () => 1000, selectModel: async () => PLANNER,
    brain: async (messages, options) => { state.calls.push({ messages, options }); return answer; },
    pass: (_input, { brain }) => ({ id: "pass", chat: brain, finish: () => {} }),
    execute: async (...args) => { state.executions.push(args); throw new Error("a proposal reached the edit owner"); },
  };
  return { state, deps };
}
const ask = (text) => ({ projectId: "project", requestId: "edit-request", userMessageId: "artist", messageId: "proposal", text });
async function propose(text, commands, options) {
  const { state, deps } = turn(options?.sequence ?? harbour(), reply(commands), options);
  const result = await api.proposeDirectorEditSequence(ask(text), deps);
  assert.equal(state.calls.length, 1, `${text}: one model call, no repair`);
  assert.equal(state.executions.length, 0, `${text}: a proposal never writes`);
  return result;
}

/* ------------------------------------------------------------------ whole scope vs unresolved target */
test("an explicit whole scope covers every clip; an unresolved target covers none and is said before the proposal", async () => {
  const fades = [1, 2, 3, 4].map((n) => update(`picture${n}`, { fadeOut: s(1) }));
  const whole = await propose("Fade out every shot over a second.", fades);
  assert.ok(whole.editSequenceReview, whole.text);
  assert.ok(!(whole.editSequenceReview.consequences ?? []).some((line) => /^Not resolved/.test(line)), "an explicit whole scope is resolved");
  assert.match(whole.text, /^Proposed edit:/);

  const dusk = await propose("Make the dusk shots quieter.", [update("sound3", { gain: 0.6 }), update("sound1", { gain: 0.6 })]);
  const review = dusk.editSequenceReview;
  assert.ok(review, "offered, with what the words leave unresolved said");
  assert.match(review.consequences[0], /^Not resolved: “Make the dusk shots quieter”: no Shot's label matches “the dusk shots”, so what it applies to is not settled by your words\. What the draft does for it, which your words do not name: it changes the level of Shot 1 and Shot 3 on A1 · Clip sound\.$/);
  assert.ok(dusk.text.indexOf("Not resolved:") === 0 && dusk.text.indexOf("Not resolved:") < dusk.text.indexOf("Proposed edit:"), `said BEFORE the proposal: ${dusk.text}`);
  assert.ok(!review.consequences.some((line) => /^It also changes/.test(line)), "said once, not again as an unrequested change");
  /* Bound into the hash: a review without the unresolved line is not the reviewed one. */
  const binding = { messageId: review.messageId, sourceSha256: review.sourceSha256 };
  const row = (value) => [{ id: review.messageId, role: "assistant", text: "Proposed edit.", conversation: { editSequenceReview: value } }];
  assert.ok(api.directorEditSequenceReviewFromMessages(row(review), binding));
  assert.equal(api.directorEditSequenceReviewFromMessages(row({ ...review, consequences: review.consequences.slice(1) }), binding), null);

  /* r15 (deliberate change): with four clips and none selected, a bare "it" is asked about once, naming the clips, before
     any model; it used to be drafted against whichever clip the model chose and offered with a "Not resolved" line. */
  const { state, deps } = turn(harbour(), reply([update("picture2", { fadeOut: s(1) })]));
  const unnamed = await api.proposeDirectorEditSequence(ask("Fade it out over a second."), deps);
  assert.equal(state.calls.length, 0, "no model is asked to pick the clip");
  assert.equal(unnamed.editSequenceReview, null);
  assert.match(unnamed.text, /^“it” could be any clip in this cut, and none is selected: Shot 1 \(“Harbour at First Light”\), Shot 2 \(“Market Stalls”\), Shot 3 \(“Lighthouse Steps”\) or Shot 4 \(“Evening Ferry”\)\. Which clip do you mean\?/);
  assert.match(unnamed.text, /No edit proposal was created and no change was saved\.$/);
});

test("the reading tells a whole scope, a place in the cut, a track by its name and an unresolved target apart", () => {
  const read = (text) => request.directorEditRequestReading(text, harbour()).clauses[0].target;
  assert.deepEqual(read("Fade out every shot over a second."), { kind: "all" });
  assert.deepEqual(read("Fade out the ending over two seconds."), { kind: "position", at: "end", words: "the ending" });
  assert.deepEqual(read("Fade in from black over the first second of the film."), { kind: "position", at: "start", words: "the first second of the film" });
  assert.deepEqual(read("Lower the narration a little."), { kind: "tracks", trackIds: ["a3"] });
  assert.deepEqual(read("Make the dusk shots quieter."), { kind: "group", words: "the dusk shots" });
  assert.deepEqual(read("Trim a second off the end."), { kind: "none" }, "an amount off the end is not a place in the cut");
  assert.deepEqual(read("Fade out the last shot over two seconds."), { kind: "shots", shots: [4], scoped: true, words: "the last shot" });
});

/* ------------------------------------------------------------------ a change to an arbitrary clip does not satisfy the target */
test("a change to an arbitrary clip never satisfies a target: the ending, a track named by its name, a whole scope", async () => {
  const shot2 = await propose("Fade out the ending over two seconds.", [update("picture2", { fadeOut: s(2) }), update("sound2", { fadeOut: s(2) })]);
  assert.equal(shot2.editSequenceReview, null);
  assert.match(shot2.text, /“Fade out the ending over two seconds”: nothing that ends the cut \(at 20\.000 s\) is faded\./);
  const end = await propose("Fade out the ending over two seconds.", [update("picture4", { fadeOut: s(2) }), update("sound4", { fadeOut: s(2) }), update("theme1", { fadeOut: s(2) }),
    update("picture2", { fadeOut: s(2) }), update("sound2", { fadeOut: s(2) })]);
  assert.ok(end.editSequenceReview, end.text);
  assert.deepEqual(end.editSequenceReview.consequences, ["It also changes: the fade of Shot 2 on V1 · Picture and A1 · Clip sound."], "mid-film is said; the end of the cut is the request's");
  const music = await propose("Lower the narration a little.", [update("theme1", { gain: 0.5 })]);
  assert.equal(music.editSequenceReview, null);
  assert.match(music.text, /“Lower the narration a little”: A3 · Narration is not changed in level\./);
  const both = await propose("Lower the narration a little.", [update("voice1", { gain: 0.8 }), update("theme1", { gain: 0.5 })]);
  assert.deepEqual(both.editSequenceReview.consequences, ["It also changes: the sound level of Harbour Theme on A2 · Music."]);
  const one = await propose("Fade out every shot over a second.", [update("picture1", { fadeOut: s(1) })]);
  assert.equal(one.editSequenceReview, null, "a whole scope needs every clip");
});

/* ------------------------------------------------------------------ sound the words keep */
test("kept sound is the sequence's own tracks and clips, every property unless a property is named", () => {
  const keep = (text) => request.directorEditRequestReading(text, harbour()).protections.map(({ text: _t, ...row }) => row);
  assert.deepEqual(keep("Fade out the last shot and leave the Music track alone."), [{ scope: "tracks", trackIds: ["a2"], shots: [], sourceIds: null, properties: "all", instanceIds: ["theme1"] }]);
  assert.deepEqual(keep("Trim the last shot, but don't touch the sound."), [{ scope: "all-sound", trackIds: ["a1", "a2", "a3", "a4"], shots: [], sourceIds: null, properties: "all",
    instanceIds: ["sound1", "sound2", "sound3", "sound4", "theme1", "voice1", "horn1"] }]);
  assert.deepEqual(keep("Fade in shot 1, and keep shot 3's sound as it is."), [{ scope: "shot-sound", trackIds: ["a1"], shots: [3], sourceIds: ["source3"], properties: "all", instanceIds: ["sound3"] }]);
  assert.deepEqual(keep("Trim shot 2 without touching the narration.").map((row) => [row.scope, row.trackIds, row.properties]), [["tracks", ["a3"], "all"]]);
  assert.deepEqual(keep("Trim the last second off shot 4; don't lower the sound.").map((row) => [row.scope, row.properties]), [["all-sound", ["level"]]]);
  assert.deepEqual(keep("Trim shot 2 but don't trim it.").length, 0, "no sound named: the property-scoped exclusion reads it, as before");
  assert.deepEqual(request.directorEditRequestReading("Trim shot 2 but don't trim it.", harbour()).exclusions.map((row) => [row.kinds, row.shots]), [[["shorter"], [2]]]);
});

test("a proposal that changes the kept sound is refused, saying what would have changed; the same edit without it is offered", async () => {
  const fade4 = [update("picture4", { fadeOut: s(2) }), update("sound4", { fadeOut: s(2) })];
  const music = await propose("Fade out the last shot over two seconds and leave the Music track alone.", [...fade4, update("theme1", { fadeOut: s(2) })]);
  assert.equal(music.editSequenceReview, null);
  assert.match(music.text, /“leave the Music track alone”: this proposal changes the sound those words keep: Harbour Theme on A2 · Music is faded; what plays there changes at 18\.\d{3}–20\.000 s\./);
  assert.ok(!/Shot 4 on A1/.test(music.text.split("The nearest valid edit")[0]), "Shot 4's own sound is not what the words keep");
  assert.ok((await propose("Fade out the last shot over two seconds and leave the Music track alone.", fade4)).editSequenceReview, "the shot's own sound may fade with it");

  const trim = [update("picture4", { sourceOut: { value: 96, unit: "frames" } }), update("sound4", { sourceOut: { value: 96, unit: "frames" } })];
  const sound = await propose("Trim one second off the end of the last shot, but don't touch the sound.", trim);
  assert.equal(sound.editSequenceReview, null);
  assert.match(sound.text, /“don't touch the sound”: this proposal changes the sound those words keep: Shot 4 on A1 · Clip sound is shortened; what plays there changes at 19\.000–20\.000 s\./);
  assert.ok((await propose("Trim one second off the end of the last shot, but don't touch the sound.", trim.slice(0, 1))).editSequenceReview, "a picture-only trim keeps the sound");

  const shot3 = await propose("Fade in the first shot over one second, and keep shot 3's sound as it is.", [update("picture1", { fadeIn: s(1) }), update("sound1", { fadeIn: s(1) })]);
  assert.ok(shot3.editSequenceReview, `one Shot's sound is not all sound: ${shot3.text}`);
  const broke3 = await propose("Fade in the first shot over one second, and keep shot 3's sound as it is.", [update("picture1", { fadeIn: s(1) }), update("sound3", { gain: 0.5 })]);
  assert.match(broke3.text, /“keep shot 3's sound as it is”: this proposal changes the sound those words keep: Shot 3 on A1 · Clip sound is changed in level; what plays there changes at 10\.000–15\.000 s\./);
  const track = await propose("Fade in the first shot over one second, and keep shot 3's sound as it is.", [update("picture1", { fadeIn: s(1) }), { kind: "track-settings", trackId: "a1", patch: { gain: 0.5 } }]);
  assert.match(track.text, /“keep shot 3's sound as it is”: .*the A1 · Clip sound track's gain 1 → 0\.5/, "the track carrying it reaches it");
});

test("what plays is compared through the shared preview: a solo elsewhere or a moved ducking key changes the kept music", async () => {
  const solo = await propose("Fade out the last shot over two seconds and leave the Music track alone.", [update("picture4", { fadeOut: s(2) }), { kind: "track-settings", trackId: "a3", patch: { solo: true } }]);
  assert.match(solo.text, /“leave the Music track alone”: this proposal changes the sound those words keep: the A2 · Music track stops playing; what plays there changes at 0\.000–20\.000 s\./);
  const ducked = await propose("Move the narration to start at four seconds and leave the Music track alone.", [{ kind: "move", instanceId: "voice1", start: s(4) }], { sequence: harbour({ duck: true }) });
  assert.equal(ducked.editSequenceReview, null);
  assert.match(ducked.text, /“leave the Music track alone”: this proposal changes the sound those words keep: what plays there changes at /);
  const unducked = await propose("Move the narration to start at four seconds and leave the Music track alone.", [{ kind: "move", instanceId: "voice1", start: s(4) }]);
  assert.ok(unducked.editSequenceReview, "without ducking the music plays exactly as before");
});

test("a property word keeps only that property: a trim does not lower the sound", async () => {
  const trim = [update("picture4", { sourceOut: { value: 96, unit: "frames" } }), update("sound4", { sourceOut: { value: 96, unit: "frames" } })];
  assert.ok((await propose("Trim the last second off shot 4; don't lower the sound.", trim)).editSequenceReview);
  const lowered = await propose("Trim the last second off shot 4; don't lower the sound.", [...trim, update("horn1", { gain: 0.3 })]);
  assert.match(lowered.text, /“don't lower the sound”: this proposal changes the level of the sound those words keep: Ferry Horn on A4 · SFX is changed in level\./);
});

/* ------------------------------------------------------------------ E3/E4 unchanged */
test("E3/E4 unchanged: an offered review with an unresolved lead confirms exactly once, by its hash; a stale sequence is refused", async () => {
  const offered = (await propose("Make the dusk shots quieter.", [update("sound3", { gain: 0.6 })])).editSequenceReview;
  const binding = { messageId: offered.messageId, sourceSha256: offered.sourceSha256 }, writes = [];
  const proposed = offered.commands.reduce(pure.applyEditSequenceCommand, offered.sequence);
  const confirm = (text, rows) => api.executeDirectorEditSequenceReview({ projectId: "project", requestId: "confirm", userMessageId: "yes",
    command: { kind: "apply-edit-sequence-review", reviewMessageId: offered.messageId, sourceSha256: offered.sourceSha256 } },
  { messages: async () => [...rows, { id: "yes", role: "user", text }],
    request: () => ({ input: { requestId: "confirm", text, editSequenceReview: binding } }),
    execute: async (_projectId, payload) => { writes.push(payload); return { sequence: proposed, replayed: writes.length > 1, editor: { requests: [{ id: payload.requestId, entryId: "applied" }], history: [{ id: "applied", sequence: proposed }] } }; } });
  const card = { id: offered.messageId, role: "assistant", text: "Proposed edit.", conversation: { editSequenceReview: offered } };
  const first = await confirm("Yes", [card]);
  assert.equal(first.editSequenceApplied.sequenceSha256, offered.proposedSequenceSha256);
  assert.deepEqual(writes[0].commands, offered.commands);
  const again = await confirm("Yes", [card]);
  assert.equal(again.editSequenceApplied.replayed, true);
  assert.equal(writes[1].requestId, writes[0].requestId, "the replay is the same stable request");
  const later = await confirm("Yes", [card, { id: "other", role: "user", text: "Trim shot 2." }]);
  assert.equal(later.editSequenceApplied, undefined, "a bare yes after a later turn re-presents and applies nothing");
  assert.equal(writes.length, 2);
  const { state, deps } = turn(harbour(), reply([update("sound3", { gain: 0.6 })]), { changedAfterRead: 1 });
  await assert.rejects(api.proposeDirectorEditSequence(ask("Make the dusk shots quieter."), deps), /The sequence changed while the proposal was being prepared/);
  assert.equal(state.calls.length, 1);
});
