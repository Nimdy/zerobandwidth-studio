/**
 * THE CUT'S OWN SOUNDS IN THE EDITOR (owner, 2026-12-09: "why is the audio song missing from the editor when its in the
 * basic editor? it should also be in the editor"). A song added in the cut is a sound clip on one of the cut's audio
 * tracks, not the project's song; Editor mode's A2 said "No song" over it and its monitor never played it.
 *
 * Held here: the sounds the Editor draws are the cut's audio clips that belong to no shot (a shot's own sound on A1 is
 * not one), where the cut puts them, each saying why it is silent when it is (muted, soloed out, level 0); and what plays
 * at a moment is the cut's own sampler: where in the sound and how loud, nothing while muted, nothing outside the clip.
 *
 * And the lanes' whole-track switches (A1 and A2 were muted as tracks with no press in the Editor that reached them), and
 * where a clip overlaps its neighbours: its still lead-in before the slot and its spare tail after it (the tail was drawn
 * 0.6 s too long on every lead-in clip).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyEditSequenceCommand, planEditSequence } from "@/lib/projects/edit-sequence";
import { filmEditorClipSpan, filmEditorClipSpanWords, filmEditorCutSounds, filmEditorCutSoundsAt, filmEditorTrackSwitchCommands, filmEditorTrackSwitches } from "@/lib/projects/film-editor-model";

const FPS = 24, RATE = 48000;
const hex = (c) => c.repeat(64);
const track = (id, kind, label, order, patch = {}) => ({ id, kind, label, order, muted: false, solo: false, locked: false, gain: 1, ...patch });
const instance = (id, sourceId, trackId, startFrame, inFrame, outFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame, outFrame,
  holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });

/** One shot's take (picture and its own sound) and a ten-second song laid on A2 from 1 s to 6 s, its first five seconds. */
function cut({ a2 = {}, a3 = {}, music = {} } = {}) {
  return {
    version: 1, id: "seq-1", name: "Cut", fps: FPS, width: 64, height: 36,
    sources: [
      { id: "take", label: "Shot 1", kind: "video", shotId: "shot-1", hasAudio: true, clipRunId: "run-1",
        ref: { filename: "take.mp4", subfolder: "t", type: "output" }, sha256: hex("a"), byteLength: 10, frameCount: FPS * 8, fpsNumerator: FPS, fpsDenominator: 1 },
      { id: "song", label: "River of Light", kind: "audio", shotId: null, hasAudio: true, clipRunId: null,
        ref: { filename: "song.wav", subfolder: "s", type: "output" }, sha256: hex("b"), byteLength: 10, frameCount: RATE * 10, fpsNumerator: RATE, fpsDenominator: 1 },
    ],
    tracks: [track("v1", "video", "V1 · Picture", 0), track("a1", "audio", "A1 · Clip sound", 1), track("a2", "audio", "A2 · Music", 2, a2), track("a3", "audio", "A3 · Narration", 3, a3)],
    instances: [
      instance("pic", "take", "v1", 0, 0, FPS * 8),
      instance("pic-sound", "take", "a1", 0, 0, FPS * 8),
      instance("music", "song", "a2", FPS, 0, RATE * 5, music),
    ],
  };
}

test("the Editor's A2 draws the cut's song where the cut puts it, and never a shot's own sound", () => {
  const sounds = filmEditorCutSounds(planEditSequence(cut()));
  assert.equal(sounds.length, 1, "the shot's clip sound on A1 is not one of the cut's own sounds");
  const [song] = sounds;
  assert.equal(song.id, "music");
  assert.equal(song.name, "River of Light");
  assert.equal(song.track, "A2 · Music");
  assert.equal(song.startSeconds, 1);
  assert.equal(song.seconds, 5);
  assert.equal(song.silent, null);
  assert.deepEqual(filmEditorCutSounds(null), []);
});

test("a silent song still shows, and says why: its track muted, another sound track soloed, or a level of 0", () => {
  assert.match(filmEditorCutSounds(planEditSequence(cut({ a2: { muted: true } })))[0].silent, /A2 · Music is muted/);
  assert.match(filmEditorCutSounds(planEditSequence(cut({ a3: { solo: true } })))[0].silent, /soloed/);
  assert.match(filmEditorCutSounds(planEditSequence(cut({ music: { gain: 0 } })))[0].silent, /level 0/);
});

test("what plays is the cut's sampler: where in the song and how loud, nothing while muted, nothing outside the clip", () => {
  const plan = planEditSequence(cut({ a2: { gain: 0.5 } })), ids = new Set(["music"]);
  const at3 = filmEditorCutSoundsAt(plan, ids, 3);
  assert.equal(at3.length, 1);
  assert.equal(at3[0].id, "music");
  assert.ok(Math.abs(at3[0].sourceSeconds - 2) < 1e-6, `two seconds into the song at 3 s, got ${at3[0].sourceSeconds}`);
  assert.ok(Math.abs(at3[0].gain - 0.5) < 1e-6, `the track's level, got ${at3[0].gain}`);
  assert.deepEqual(filmEditorCutSoundsAt(plan, ids, 0.5), [], "before the clip starts");
  assert.deepEqual(filmEditorCutSoundsAt(plan, ids, 6.5), [], "after it ends");
  assert.deepEqual(filmEditorCutSoundsAt(plan, new Set(), 3), [], "only the sounds asked for");
  assert.deepEqual(filmEditorCutSoundsAt(planEditSequence(cut({ a2: { muted: true } })), ids, 3), [], "a muted track plays nothing");
  assert.deepEqual(filmEditorCutSoundsAt(null, ids, 3), []);
});

/* ─── the lanes' whole-track switches (owner, 2026-12-09: the cut's A1 and A2 were muted as tracks, out of reach) ─── */

test("A1's switch is the tracks holding a take's own sound, A2's the tracks of the cut's own sounds; off only when all are muted", () => {
  const on = filmEditorTrackSwitches(cut());
  assert.deepEqual(on.clip, { trackIds: ["a1"], label: "A1 · Clip sound", muted: false });
  assert.deepEqual(on.music, { trackIds: ["a2"], label: "A2 · Music", muted: false }, "A3 holds nothing, so it is not behind A2");
  const off = filmEditorTrackSwitches(cut({ a2: { muted: true } }));
  assert.equal(off.music.muted, true);
  assert.equal(off.clip.muted, false);
  assert.deepEqual(filmEditorTrackSwitches(null), { clip: null, music: null });
});

test("turning a lane on or off is one track-settings command per track, and the cut accepts them", () => {
  const sequence = cut({ a2: { muted: true } }), music = filmEditorTrackSwitches(sequence).music;
  const commands = filmEditorTrackSwitchCommands(music, true);
  assert.deepEqual(commands, [{ kind: "track-settings", trackId: "a2", patch: { muted: false } }]);
  const after = commands.reduce((current, command) => applyEditSequenceCommand(current, command), sequence);
  assert.equal(filmEditorTrackSwitches(after).music.muted, false);
  assert.equal(filmEditorCutSounds(planEditSequence(after))[0].silent, null, "the song is no longer silent");
  assert.equal(filmEditorCutSoundsAt(planEditSequence(after), new Set(["music"]), 3).length, 1, "and plays");
  assert.deepEqual(filmEditorTrackSwitchCommands(music, false), [{ kind: "track-settings", trackId: "a2", patch: { muted: true } }]);
});

/* ─── where a clip overlaps its neighbours (owner, 2026-12-09: "show how videos overlap") ─── */

const slot = ({ lead, slip, take, video = true }) => ({
  shot: { clipRunId: "run-1", clipLeads: lead === undefined ? undefined : { "run-1": lead }, clipStartSeconds: slip },
  picture: { video }, sound: take === undefined ? null : { seconds: take },
});

test("a lead-in clip: its lead is hidden before the slot and its tail starts after the lead, not at the clip's start", () => {
  const span = filmEditorClipSpan(slot({ lead: 0.6, take: 9.375 }), 8);
  assert.equal(span.lead, 0.6);
  assert.equal(span.tail, 0.775, "9.375 s take = 0.6 lead + 8 s slot + 0.775 tail (it was drawn as 1.375)");
  assert.match(filmEditorClipSpanWords(span), /starts 0\.60 s before the slot .* runs 0\.7[78] s past it/);
});

test("a slip adds to the lead; a clip from before the lead has only a tail; a short take holds and has none; no clip, nothing", () => {
  assert.equal(filmEditorClipSpan(slot({ lead: 0.6, slip: 0.4, take: 10 }), 8).lead, 1);
  const before = filmEditorClipSpan(slot({ take: 8.5 }), 8);
  assert.deepEqual(before, { lead: 0, tail: 0.5 });
  assert.match(filmEditorClipSpanWords(before), /^Its clip runs 0\.50 s past the slot/);
  assert.deepEqual(filmEditorClipSpan(slot({ take: 7 }), 8), { lead: 0, tail: 0 });
  assert.equal(filmEditorClipSpanWords({ lead: 0, tail: 0 }), null);
  assert.deepEqual(filmEditorClipSpan(slot({ lead: 0.6, video: false }), 8), { lead: 0, tail: null }, "a still holds: no clip, no overlap");
});
