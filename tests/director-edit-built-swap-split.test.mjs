/**
 * CLASS 8 OF THE PROTOCOL-6 DIAGNOSIS (2026-11-27): the Editor workflow was entered rightly, but the model drafted "Swap
 * Shots 14 and 15 so 15 plays first" and "Split the selected shot right in the middle" as moves and splits the shared apply
 * refuses (an overlap; frames outside the take), and the turn offered nothing. When the words name the Shots, the Editor
 * now builds the swap, the reorder or the split itself (`rearrange` with linked partners; `split` on an exact frame at the
 * middle or the playhead) and offers it through the same apply, request check, protections and review, saying the draft
 * was not usable. A valid draft is offered as before; words that do not name their Shots keep the refusal.
 * The real `proposeDirectorEditSequence` with a stub model; no store, nothing written.
 */
import test from "node:test";
import assert from "node:assert/strict";

const api = await import("@/lib/director/edit-sequence-conversation");
const pure = await import("@/lib/projects/edit-sequence");

const PLANNER = Object.freeze({ role: "planner", basis: "planner-idle", reason: "test: the 35B loaded and idle" });
const source = (n) => ({ id: `source${n}`, shotId: `shot-${n}`, kind: "video", label: `Shot ${n} · Scene ${n}`, hasAudio: true,
  ref: { filename: `s${n}.mp4`, subfolder: "v", type: "output" }, clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 1, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order, label) => ({ id, kind, order, label, muted: false, solo: false, locked: false, gain: 1 });
/** Four 5 s Shots, picture on V1 and its own sound on A1, linked. */
const cut = () => ({ version: 1, id: "seq", name: "Seasons", fps: 24, width: 1920, height: 1080, sources: [1, 2, 3, 4].map(source),
  tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Clip sound")],
  instances: [1, 2, 3, 4].flatMap((n) => ["picture", "sound"].map((kind) => ({ id: `${kind}${n}`, sourceId: `source${n}`, trackId: kind === "picture" ? "v1" : "a1",
    startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` }))) });
const frames = (value) => ({ value, unit: "frames" });
async function propose(text, commands, selectedInstanceId = null, { frame = 300, view = !!selectedInstanceId, sequence = cut() } = {}) {
  const state = { calls: 0 };
  const reading = () => ({ editor: { revision: 3, cursor: "entry", exports: [], history: [], requests: [] }, sequence, expected: "b".repeat(64), sources: [], plan: pure.planEditSequence(sequence) });
  const deps = { read: async () => reading(), contextTokens: async () => 16_384, countTokens: async () => 1000, selectModel: async () => PLANNER,
    brain: async () => { state.calls += 1; return JSON.stringify({ reply: "Here it is.", commands }); }, pass: (_input, { brain }) => ({ id: "pass", chat: brain, finish: () => {} }),
    execute: async () => { throw new Error("a proposal reached the edit owner"); } };
  const result = await api.proposeDirectorEditSequence({ projectId: "project", requestId: "edit-request", userMessageId: "artist", messageId: "proposal", text,
    ...(view ? { editorContext: { version: 1, sequenceId: "seq", revision: 3, entryId: "entry", expected: "b".repeat(64), frame, selectedInstanceId, sourceSelection: null } } : {}) }, deps);
  assert.equal(state.calls, 1, `${text}: one model call, no repair`);
  return result;
}
/** The Shot numbers on V1 in playing order, and whether each Shot's sound starts with its picture, from the shared apply. */
function order(review) {
  const after = review.commands.reduce(pure.applyEditSequenceCommand, review.sequence), plan = pure.planEditSequence(after);
  const row = (id) => plan.tracks.find((t) => t.track.id === id).entries.map((entry) => [Number(/Shot (\d+)/.exec(entry.source.label)[1]), entry.startFrame]);
  const picture = row("v1"), sound = row("a1");
  assert.deepEqual(sound, picture, "each Shot's sound moves with its picture");
  return picture.map(([shot]) => shot);
}

test("swap: a draft the shared apply refuses becomes the Editor's own swap, said as such, and offered after the same checks", async () => {
  const result = await propose("Swap Shots 2 and 3 on the timeline so 3 plays first.", [{ kind: "move", instanceId: "picture3", start: frames(120) }]);
  assert.ok(result.editSequenceReview, result.text);
  assert.deepEqual(result.editSequenceReview.commands, [{ kind: "rearrange", instanceId: "picture3", beforeId: "picture2", linked: true }]);
  assert.deepEqual(order(result.editSequenceReview), [1, 3, 2, 4]);
  assert.match(result.text, /^The edit I drafted was not usable \(the Editor cannot apply it: Moving Shot 3 · Scene 3 on V1 · Picture cannot be done: .*\), so this proposal is the Editor's own swap of Shot 2 and Shot 3 as whole clips on V1 · Picture \(with its linked sound\), for the whole cut, built from your words\. Proposed edit:/);
  assert.ok(result.reading.validation.some((line) => line.startsWith("server-built:")));
  assert.match(api.directorEditSequenceEvidence(result), /the Editor built the proposal from the artist's words/);
  const apart = await propose("Swap shots 1 and 3.", [{ kind: "move", instanceId: "picture1", start: frames(240) }]);
  assert.deepEqual(order(apart.editSequenceReview), [3, 2, 1, 4], "Shots that are not neighbours trade places, the one between stays");
});

test("reorder and split: 'Move shot 4 before shot 2' and 'Split the selected shot right in the middle' are built when the draft cannot be applied", async () => {
  const moved = await propose("Move shot 4 before shot 2.", [{ kind: "move", instanceId: "picture4", start: frames(120) }]);
  assert.deepEqual(order(moved.editSequenceReview), [1, 4, 2, 3]);
  const split = await propose("Split the selected shot right in the middle.", [{ kind: "split", instanceId: "picture2", at: frames(400) }], "picture2");
  assert.ok(split.editSequenceReview, split.text);
  assert.deepEqual(split.editSequenceReview.commands.map(({ newId: _id, ...row }) => row), [
    { kind: "split", instanceId: "picture2", atFrame: 180 }, { kind: "split", instanceId: "sound2", atFrame: 180 }]);
  assert.match(split.text, /this proposal is the Editor's own split of Shot 2 and its linked sound at 7\.500 s \(output frame 180, its middle\), built from your words\./);
});

test("a valid draft is offered as drafted; words that do not name their Shots keep the refusal; a built edit still meets the words' protections", async () => {
  const valid = await propose("Split the selected shot right in the middle.", [{ kind: "split", instanceId: "picture2", at: frames(180) }, { kind: "split", instanceId: "sound2", at: frames(180) }], "picture2");
  assert.match(valid.text, /^Proposed edit:/, "the model's valid draft is not replaced");
  const vague = await propose("Swap the two middle shots.", [{ kind: "move", instanceId: "picture3", start: frames(120) }]);
  assert.equal(vague.editSequenceReview, null);
  assert.match(vague.text, /^I did not offer the edit I drafted, because the Editor cannot apply it\./);
  const kept = await propose("Swap shots 2 and 3, but don't touch the sound.", [{ kind: "move", instanceId: "picture3", start: frames(120) }]);
  assert.equal(kept.editSequenceReview, null, "a qualifier anywhere in the message: nothing is built");
  assert.doesNotMatch(kept.text, /Editor's own/);
});

/* ------------------------------------------------------------------ round-2 review HIGH-1 / HIGH-2 */
const COLLIDE = [{ kind: "move", instanceId: "picture3", start: frames(120) }];
test("HIGH-1: words that qualify the Shots (their sound, the music, only the picture, a duration, part of the cut) build nothing; the plain refusal stands", async () => {
  for (const text of ["Swap the sound of shots 2 and 3.", "Swap the music on shots 2 and 3.", "Move shot 4 before shot 2, but only its picture.", "Swap shots 2 and 3 for a second.",
    "Swap shots 2 and 3 only in the first half.", "Swap shots 2 and 3 but keep the music.", "Swap the pictures of shots 2 and 3.", "Swap shots 2 and 3 briefly."]) {
    const result = await propose(text, COLLIDE);
    assert.equal(result.editSequenceReview, null, `${text}: ${result.text}`);
    assert.match(result.text, /^I did not offer the edit I drafted, because the Editor cannot apply it\./, text);
    assert.doesNotMatch(result.text, /Editor's own|built from your words/, text);
  }
  const plain = await propose("Put shot 1 after shot 4 on the timeline.", [{ kind: "move", instanceId: "picture1", start: frames(360) }]);
  assert.deepEqual(order(plain.editSequenceReview), [2, 3, 4, 1], "the whole-clip form is still built");
  assert.match(plain.text, /the Editor's own move of Shot 1 as a whole clip after Shot 4 on V1 · Picture \(with its linked sound\), built from your words/);
  const silent = cut();
  const pictureOnly = { ...silent, instances: silent.instances.filter((row) => row.trackId === "v1").map(({ linkedId: _l, ...row }) => row) };
  const bare = await propose("Swap shots 2 and 3.", COLLIDE, null, { sequence: pictureOnly });
  assert.match(bare.text, /swap of Shot 2 and Shot 3 as whole clips on V1 · Picture \(picture only; it has no linked sound\)/, "the card says exactly what it moves");
});

test("HIGH-2: 'at the playhead' splits exactly at the playhead inside the named clip, or says where the playhead is and builds nothing", async () => {
  const outside = await propose("Split shot 4 at the playhead.", [{ kind: "split", instanceId: "picture4", at: frames(500) }], null, { frame: 300, view: true });
  assert.equal(outside.editSequenceReview, null);
  assert.match(outside.text, /The playhead is at 12\.500 s \(output frame 300\), which is not inside Shot 4 \(15\.000–20\.000 s\), so it cannot be split there\./);
  const inside = await propose("Split shot 4 at the playhead.", [{ kind: "split", instanceId: "picture4", at: frames(500) }], null, { frame: 400, view: true });
  assert.deepEqual(inside.editSequenceReview.commands.map(({ newId: _id, ...row }) => row), [{ kind: "split", instanceId: "picture4", atFrame: 400 }, { kind: "split", instanceId: "sound4", atFrame: 400 }]);
  assert.match(inside.text, /split of Shot 4 and its linked sound at the playhead, 16\.667 s \(output frame 400\), built from your words/);
  const none = await propose("Split shot 4 at the playhead.", [{ kind: "split", instanceId: "picture4", at: frames(500) }]);
  assert.match(none.text, /There is no playhead in this request's Editor view, so where to split is not settled\./);
});

/* ------------------------------------------------------------------ the playback refusal reads the verb's object (round 2) */
test("a playback change is refused by its object: a clip backwards, faster, slower or at a rate; never a fade's length, an order or a pace made by trimming", async () => {
  const sequence = cut();
  const run = async (text, commands) => {
    const state = { calls: 0 };
    const reading = () => ({ editor: { revision: 3, cursor: "entry", exports: [], history: [], requests: [] }, sequence, expected: "b".repeat(64), sources: [], plan: pure.planEditSequence(sequence) });
    const result = await api.proposeDirectorEditSequence({ projectId: "project", requestId: "edit-request", userMessageId: "artist", messageId: "proposal", text },
      { read: async () => reading(), contextTokens: async () => 16_384, countTokens: async () => 1000, selectModel: async () => PLANNER,
        brain: async () => { state.calls += 1; return JSON.stringify({ reply: "Here it is.", commands }); }, pass: (_input, { brain }) => ({ id: "pass", chat: brain, finish: () => {} }),
        execute: async () => { throw new Error("a proposal reached the edit owner"); } });
    return { result, calls: state.calls };
  };
  const fade = [{ kind: "update", instanceId: "picture2", patch: { fadeOut: frames(48) } }, { kind: "update", instanceId: "sound2", patch: { fadeOut: frames(48) } }];
  for (const text of ["Give shot 2 a slower fade.", "Make shot 2's fade-out slower.", "Make the transitions faster.", "Make the cut feel faster by trimming the pauses.",
    "Reverse the order of shots 2 and 3.", "Speed up the pacing of the cut by trimming shot 3."]) {
    const { result, calls } = await run(text, fade);
    assert.equal(calls, 1, `${text}: the proposal path, not the fixed refusal: ${result.text}`);
    assert.doesNotMatch(result.text, /not supported by this edit sequence/, text);
  }
  for (const [text, refusal] of [["Play shot 3 backwards.", /^Reverse playback is not supported/], ["Reverse this clip.", /^Reverse playback is not supported/],
    ["Speed up shot 2.", /^Speed changes are not supported/], ["Make shot 2 play a little slower.", /^Speed changes are not supported/],
    ["Make Shot 4 zip by in half the time.", /^Speed changes are not supported/], ["Put shot 3 in slow motion.", /^Speed changes are not supported/]]) {
    const { result, calls } = await run(text, fade);
    assert.equal(calls, 0, `${text}: refused before any model`);
    assert.match(result.text, refusal, text);
  }
});

test("'Reverse the order of shots 2 and 3' is a reorder: built as the plain swap when the draft cannot be applied, never a playback refusal", async () => {
  const result = await propose("Reverse the order of shots 2 and 3.", [{ kind: "move", instanceId: "picture3", start: frames(120) }]);
  assert.deepEqual(order(result.editSequenceReview), [1, 3, 2, 4]);
  assert.match(result.text, /the Editor's own swap of Shot 2 and Shot 3 as whole clips on V1 · Picture \(with its linked sound\), for the whole cut, built from your words/);
  assert.doesNotMatch(result.text, /Reverse playback/);
});
