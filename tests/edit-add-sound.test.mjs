/**
 * ADD SOUND TO THE CUT (owner, 2026-12-08: "not every film uses music but somebody could use a speech instead or a voice
 * recording or whatever"). Pure placement over a two-shot cut of 96 frames at 24 fps: music goes on A2 and stops where the
 * picture ends with a two-second fade; a voice goes whole on A3 at the playhead; an effect goes on A4, which a cut made
 * before A4 adds in the same edit; a muted target is unmuted in that edit and a locked one refused. Every plan applies
 * cleanly through the sequence owner.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyEditSequenceCommand, planEditSequence } from "@/lib/projects/edit-sequence";
import { EDIT_MUSIC_TAIL_FADE_FRAMES, EditAddSoundRefusal, editAddSoundCommands } from "@/lib/projects/edit-add-sound";

const HASH = "a".repeat(64);
const track = (id, kind, label, order, patch = {}) => ({ id, kind, label, order, muted: false, solo: false, locked: false, gain: 1, ...patch });
const picture = { id: "take", label: "Take", kind: "video", shotId: "s1", hasAudio: false, ref: { filename: "take.mp4", subfolder: "t", type: "output" }, clipRunId: "r1", sha256: HASH, byteLength: 1, frameCount: 48, fpsNumerator: 24, fpsDenominator: 1 };
const sound = (id, seconds, label = `Sound · ${id}`) => ({ id, label, kind: "audio", shotId: null, hasAudio: true, ref: { filename: `${id}.mp3`, subfolder: "audio/edit-sfx/p", type: "output" }, clipRunId: null, sha256: HASH, byteLength: 1, frameCount: seconds * 48000, fpsNumerator: 48000, fpsDenominator: 1 });
const clip = (id, startFrame) => ({ id, sourceId: "take", trackId: "v1", startFrame, inFrame: 0, outFrame: 48, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 });
function cut(tracks = [track("v1", "video", "V1 · Picture", 0), track("a1", "audio", "A1 · Clip sound", 0), track("a2", "audio", "A2 · Music", 1), track("a3", "audio", "A3 · Narration", 2), track("a4", "audio", "A4 · SFX", 3)], sources = []) {
  return { version: 1, id: "seq", name: "Cut", fps: 24, width: 1920, height: 1080, sources: [picture, ...sources], tracks, instances: [clip("one", 0), clip("two", 48)] };
}
const apply = (sequence, commands) => commands.reduce((value, command) => applyEditSequenceCommand(value, command), sequence);
const placed = (sequence, id) => planEditSequence(sequence).tracks.flatMap(row => row.entries).find(entry => entry.instance.id === id);

test("music goes on A2 from the film's start and stops where the picture ends, fading out", () => {
  const song = sound("River of Light", 230), sequence = cut(undefined, [song]);
  const plan = editAddSoundCommands(sequence, song, { role: "music", atFrame: 0, instanceId: "bed" });
  const after = apply(sequence, plan.commands);
  const entry = placed(after, "bed");
  assert.deepEqual([entry.instance.trackId, entry.startFrame, entry.endFrame], ["a2", 0, 96], "it ends with the picture");
  assert.equal(entry.instance.outFrame, 4 * 48000);
  assert.equal(entry.instance.fadeOutFrames, EDIT_MUSIC_TAIL_FADE_FRAMES);
  assert.equal(planEditSequence(after).durationFrames, 96, "the film is no longer for it");
  assert.match(plan.words, /River of Light is on A2 · Music from 0\.0 s, stopping where the picture ends with a 2\.0 s fade\./);
});

test("a voice recording goes whole on A3 at the playhead; a short music cue is not cut or faded", () => {
  const speech = sound("Speech", 2), sequence = cut(undefined, [speech]);
  const after = apply(sequence, editAddSoundCommands(sequence, speech, { role: "voice", atFrame: 24, instanceId: "line" }).commands);
  const entry = placed(after, "line");
  assert.deepEqual([entry.instance.trackId, entry.startFrame, entry.endFrame, entry.instance.outFrame, entry.instance.fadeOutFrames], ["a3", 24, 72, 96000, 0]);
  const cue = sound("Cue", 1), withCue = cut(undefined, [cue]);
  const cueEntry = placed(apply(withCue, editAddSoundCommands(withCue, cue, { role: "music", atFrame: 12, instanceId: "cue" }).commands), "cue");
  assert.deepEqual([cueEntry.endFrame, cueEntry.instance.fadeOutFrames], [36, 0]);
});

test("an effect on a cut made before A4 adds A4 in the same edit; a muted track is unmuted in it; a locked one is refused", () => {
  const slam = sound("Door slam", 1);
  const legacy = cut([track("v1", "video", "V1 · Picture", 0), track("a1", "audio", "A1 · Clip sound", 0), track("a2", "audio", "A2 · Music", 1)], [slam]);
  const effect = editAddSoundCommands(legacy, slam, { role: "effect", atFrame: 30, instanceId: "fx" });
  assert.deepEqual(effect.commands.map(row => row.kind), ["add-track", "insert"]);
  assert.equal(placed(apply(legacy, effect.commands), "fx").instance.trackId, "a4");
  assert.match(effect.words, /A4 · SFX was added\./);
  const song = sound("Song", 10), muted = cut([track("v1", "video", "V1 · Picture", 0), track("a2", "audio", "A2 · Music", 1, { muted: true })], [song]);
  const unmute = editAddSoundCommands(muted, song, { role: "music", atFrame: 0, instanceId: "bed" });
  assert.deepEqual(unmute.commands[0], { kind: "track-settings", trackId: "a2", patch: { muted: false } });
  assert.equal(apply(muted, unmute.commands).tracks.find(row => row.id === "a2").muted, false, "the music it adds plays");
  assert.match(unmute.words, /A2 · Music was muted; it plays now\./);
  const locked = cut([track("v1", "video", "V1 · Picture", 0), track("a2", "audio", "A2 · Music", 1, { locked: true })], [song]);
  assert.throws(() => editAddSoundCommands(locked, song, { role: "music", atFrame: 0, instanceId: "bed" }), EditAddSoundRefusal);
  assert.throws(() => editAddSoundCommands(cut(), picture, { role: "music", atFrame: 0, instanceId: "bed" }), /Only a sound/);
});
