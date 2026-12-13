/**
 * KEEP OR MUTE EACH CLIP'S SOUND IN THE CUT (step 3 of the clip-audio plan, owner 2026-11-19). The choice is carried by
 * the cut's own command and history: the gain of each clip's sound item on A1 (0 mutes, 1 keeps), sent as the cut's
 * `update` command, one request and one history entry, undone and redone by the cut's own undo and redo. Held here, on a
 * cut shaped exactly as "Start from the plan" makes one (a picture on V1 and its linked sound on A1 per shot, the song on
 * A2): which items are a shot's sound, the batch for one shot and for every shot, what is refused in words, and that the
 * preview's sampler hears a muted clip as silence and every other sound exactly as before. Pure; no files, no GPU.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { applyEditSequenceCommand, planEditSequence, sampleEditSequence } from "@/lib/projects/edit-sequence";
import { changeProjectEditor, currentEditSequence, EDIT_SEQUENCE_COMMAND_LIMIT } from "@/lib/projects/edit-sequence-state";
import { editClipSoundBatch, editClipSounds } from "@/lib/projects/edit-sequence-updates";

const take = (id, shotId) => ({ id, label: `Shot ${shotId}`, kind: "video", shotId, hasAudio: true, ref: { filename: `${id}.mp4`, subfolder: "takes", type: "output" },
  clipRunId: `run-${id}`, sha256: id.padEnd(64, "0").slice(0, 64).replace(/[^a-f0-9]/g, "a"), byteLength: 1000, frameCount: 120, fpsNumerator: 24, fpsDenominator: 1 });
const song = { id: "song", label: "Bed", kind: "audio", shotId: null, hasAudio: true, ref: { filename: "bed.wav", subfolder: "songs", type: "output" },
  clipRunId: null, sha256: "f".repeat(64), byteLength: 1000, frameCount: 48000 * 20, fpsNumerator: 48000, fpsDenominator: 1 };
const track = (id, kind, order, label, patch = {}) => ({ id, kind, label, order, muted: false, solo: false, locked: false, gain: 1, ...patch });
const item = (id, sourceId, trackId, startFrame, inFrame, outFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame, outFrame, holdFrames: 0,
  fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, overlapFrames: 0, ...patch });

/** Three shots end to end, each picture with its linked sound on A1, as the cut from the plan makes them; a song on A2. */
function cut({ a1 = {} } = {}) {
  return { version: 1, id: "cut", name: "First cut", fps: 24, width: 64, height: 36,
    sources: [take("t1", "s1"), take("t2", "s2"), take("t3", "s3"), song],
    tracks: [track("v1", "video", 0, "V1 · Picture"), track("v2", "video", 1, "V2 · Overlay"), track("a1", "audio", 0, "A1 · Ambience", a1),
      track("a2", "audio", 1, "A2 · Music"), track("a3", "audio", 2, "A3 · Narration")],
    instances: [
      item("p1", "t1", "v1", 0, 0, 120, { linkedId: "l1" }), item("n1", "t1", "a1", 0, 0, 120, { linkedId: "l1" }),
      item("p2", "t2", "v1", 120, 0, 120, { linkedId: "l2" }), item("n2", "t2", "a1", 120, 0, 120, { linkedId: "l2" }),
      item("p3", "t3", "v1", 240, 0, 120, { linkedId: "l3" }), item("n3", "t3", "a1", 240, 0, 120, { linkedId: "l3" }),
      item("bed", "song", "a2", 0, 0, 48000 * 15),
    ] };
}
const apply = (sequence, commands) => commands.reduce((value, command) => applyEditSequenceCommand(value, command), sequence);
const gains = (sequence) => Object.fromEntries(sequence.instances.filter((row) => row.trackId.startsWith("a")).map((row) => [row.id, row.gain]));
/** Every sound layer the preview's sampler plays at an output frame, with its gain. */
const heard = (plan, frame) => sampleEditSequence(plan, frame).audio.map((layer) => `${layer.instanceId}:${layer.gain}`).sort();

test("a shot's sound in the cut is each sound item that plays one of its takes; the song is no shot's, and a picture alone is not sound", () => {
  const sounds = editClipSounds(cut());
  assert.deepEqual([...sounds.keys()], ["s1", "s2", "s3"]);
  assert.deepEqual(sounds.get("s2"), { shotId: "s2", instanceIds: ["n2"], state: "kept", locked: false, silenced: false });
  const muted = apply(cut(), [{ kind: "update", instanceId: "n2", patch: { gain: 0 } }]);
  assert.equal(editClipSounds(muted).get("s2").state, "muted");
  /* A split clip is two items of one shot: one muted half is "part-muted". */
  const split = apply(cut(), [{ kind: "split", instanceId: "n3", atFrame: 300, newId: "n3b" }, { kind: "update", instanceId: "n3b", patch: { gain: 0 } }]);
  assert.deepEqual(editClipSounds(split).get("s3"), { shotId: "s3", instanceIds: ["n3", "n3b"], state: "part-muted", locked: false, silenced: false });
  /* A shot the cut plays without its sound has no entry: there is nothing of it to keep or mute. */
  const silent = apply(cut(), [{ kind: "delete", instanceId: "n1", ripple: false }]);
  assert.equal(editClipSounds(silent).has("s1"), false);
  assert.match(editClipSoundBatch(silent, ["s1"], false).refusal, /plays this shot without its own sound/);
  /* The Mixer's mute is read, not changed: kept items on a muted track are silenced. */
  assert.equal(editClipSounds(cut({ a1: { muted: true } })).get("s1").silenced, true);
  assert.equal(editClipSounds(cut({ a1: { locked: true } })).get("s1").locked, true);
});

test("mute is one update of its A1 item's gain to 0, through the cut's own command; the sampler then hears silence there and every other sound exactly as before", () => {
  const before = cut(), batch = editClipSoundBatch(before, ["s2"], false);
  assert.deepEqual(batch, { commands: [{ kind: "update", instanceId: "n2", patch: { gain: 0 } }] });
  const after = apply(before, batch.commands);
  assert.deepEqual(gains(after), { ...gains(before), n2: 0 }, "only shot 2's sound item changes");
  assert.deepEqual(after.instances.map(({ gain: _gain, ...rest }) => rest), before.instances.map(({ gain: _gain, ...rest }) => rest), "nothing else about any item moves");
  const planBefore = planEditSequence(before), planAfter = planEditSequence(after);
  for (let frame = 0; frame < planBefore.durationFrames; frame += 7) {
    const was = heard(planBefore, frame), now = heard(planAfter, frame);
    if (frame >= 120 && frame < 240) {
      assert.ok(was.includes("n2:1") && now.includes("n2:0"), `frame ${frame}: shot 2's sound plays at 0`);
      assert.deepEqual(now.filter((row) => !row.startsWith("n2:")), was.filter((row) => !row.startsWith("n2:")), `frame ${frame}: the song is unchanged`);
    } else assert.deepEqual(now, was, `frame ${frame}: every other sound is unchanged`);
  }
  /* Keep puts it back at 1, also one update. */
  assert.deepEqual(editClipSoundBatch(after, ["s2"], true), { commands: [{ kind: "update", instanceId: "n2", patch: { gain: 1 } }] });
});

test("keep restores only what is muted: a level set in the inspector stays; mute silences it, and the cut's undo brings it back", () => {
  const sequence = apply(cut(), [{ kind: "update", instanceId: "n1", patch: { gain: 0.6 } }, { kind: "update", instanceId: "n2", patch: { gain: 0 } }]);
  assert.deepEqual(editClipSoundBatch(sequence, null, true), { commands: [{ kind: "update", instanceId: "n2", patch: { gain: 1 } }] }, "0.6 counts as kept and is left alone");
  assert.deepEqual(editClipSoundBatch(sequence, ["s1"], false), { commands: [{ kind: "update", instanceId: "n1", patch: { gain: 0 } }] });
  assert.match(editClipSoundBatch(sequence, ["s2"], false).refusal, /already muted/);
  assert.match(editClipSoundBatch(sequence, ["s3"], true).refusal, /already kept/);
  /* A split shot's two halves change together. */
  const split = apply(cut(), [{ kind: "split", instanceId: "n3", atFrame: 300, newId: "n3b" }]);
  assert.deepEqual(editClipSoundBatch(split, ["s3"], false).commands.map((row) => row.instanceId), ["n3", "n3b"]);
});

test("mute all and keep all are one request each, one history entry, undone and redone by the cut's own history", () => {
  const identity = (n) => ({ requestId: `request-${n}`, payloadSha256: "a".repeat(64), id: `entry-${n}`, createdAt: "2026-11-19T00:00:00.000Z" });
  let editor = changeProjectEditor(undefined, { action: "create", sequence: cut() }, identity(1));
  const all = editClipSoundBatch(currentEditSequence(editor), null, false);
  assert.deepEqual(all.commands.map((row) => [row.instanceId, row.patch.gain]), [["n1", 0], ["n2", 0], ["n3", 0]], "every clip's sound, never the song");
  editor = changeProjectEditor(editor, { action: "commands", label: "Mute every clip's sound", commands: all.commands }, identity(2));
  assert.equal(editor.history.length, 2, "one entry for every clip");
  assert.equal(editor.history.at(-1).label, "Mute every clip's sound");
  assert.deepEqual(gains(currentEditSequence(editor)), { n1: 0, n2: 0, n3: 0, bed: 1 });
  editor = changeProjectEditor(editor, { action: "undo" }, identity(3));
  assert.equal(editor.cursor, "entry-1"); assert.deepEqual(gains(currentEditSequence(editor)), { n1: 1, n2: 1, n3: 1, bed: 1 }, "one undo keeps them all again");
  editor = changeProjectEditor(editor, { action: "redo" }, identity(4));
  assert.equal(editor.cursor, "entry-2"); assert.deepEqual(gains(currentEditSequence(editor)), { n1: 0, n2: 0, n3: 0, bed: 1 });
  assert.match(editClipSoundBatch(currentEditSequence(editor), null, false).refusal, /Every clip's sound is already muted/);
  assert.deepEqual(editClipSoundBatch(currentEditSequence(editor), null, true).commands.map((row) => row.patch.gain), [1, 1, 1]);
});

test("refused in words before any request: a locked sound track, and more items than one edit carries", () => {
  /* The cut refuses to change an item on a locked track; the batch says so by the track's name instead of sending it. */
  const locked = cut({ a1: { locked: true } });
  assert.throws(() => apply(locked, [{ kind: "update", instanceId: "n2", patch: { gain: 0 } }]), /Unlock this track/);
  assert.match(editClipSoundBatch(locked, ["s2"], false).refusal, /^A1 · Ambience is locked in the cut\. Unlock it in the cut's Mixer/);
  assert.match(editClipSoundBatch(locked, null, true).refusal, /already kept/, "a batch with nothing to change says that first");
  /* One edit carries at most EDIT_SEQUENCE_COMMAND_LIMIT operations: a cut of that many clips mutes in one, one more is said. */
  const many = (count) => {
    const sequence = cut(), sources = [], instances = [];
    for (let n = 0; n < count; n++) {
      sources.push(take(`m${n}`, `shot${n}`));
      instances.push(item(`mp${n}`, `m${n}`, "v1", n * 2, 0, 2, { linkedId: `ml${n}` }), item(`mn${n}`, `m${n}`, "a1", n * 2, 0, 2, { linkedId: `ml${n}` }));
    }
    return { ...sequence, sources, instances };
  };
  assert.equal(EDIT_SEQUENCE_COMMAND_LIMIT, 100);
  assert.equal(editClipSoundBatch(many(100), null, false).commands.length, 100);
  assert.match(editClipSoundBatch(many(101), null, false).refusal, /^That changes 101 sound items, and one edit carries at most 100\. Mute them a shot at a time, or mute the A1 track/);
  assert.equal(editClipSoundBatch(many(101), ["shot7"], false).commands.length, 1, "a shot at a time still works");
});
