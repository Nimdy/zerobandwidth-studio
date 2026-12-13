/**
 * THE PROJECT SONG: the rules (pure), the one writer (store), and the readers
 * that must agree with the resolver.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const song = await import("@/lib/projects/project-song");
const { MAX_VIDEO_SECONDS } = await import("@/lib/projects/presets");
const store = await import("@/lib/projects/store");
const { buildProjectPack } = await import("@/lib/brain/prompts");
const { mkProject } = await import("./helpers.mjs");

const REF = (projectId, id = "0f0f0f0f-1111-2222-3333-444444444444", ext = "mp3") => ({
  filename: `song_${id}.${ext}`,
  subfolder: `songs/${projectId}`,
  type: "output",
});

test("projectSongExtension admits the five formats, case-insensitively, and nothing else", () => {
  for (const name of ["a.wav", "b.MP3", "c.flac", "d.ogg", "e.m4a", "  Wild Free.Wav "]) {
    assert.ok(song.projectSongExtension(name), `${name} is audio`);
  }
  assert.equal(song.projectSongExtension("b.MP3"), "mp3", "lower-cased");
  for (const name of ["a.txt", "a.mp4", "a", "a.mp3.exe", "", ".", "a.aac"]) {
    assert.equal(song.projectSongExtension(name), null, `${name} is refused`);
  }
});

test("safeRadioTrackFilename admits one shelf file name and refuses every path trick", () => {
  assert.equal(song.safeRadioTrackFilename("Pulse Below.mp3"), "Pulse Below.mp3");
  assert.equal(song.safeRadioTrackFilename("  Wild Free.wav "), "Wild Free.wav", "trimmed");
  const control = String.fromCharCode(0);
  for (const bad of [
    "../../.env", "../Pulse Below.mp3", "a/b.mp3", "a\\b.mp3", "/etc/passwd.mp3",
    ".", "..", "", "song.txt", "song.flac", `x${control}.mp3`, "x\n.mp3", 42, null, undefined, { file: "a.mp3" },
    "a".repeat(300) + ".mp3",
  ]) {
    assert.equal(song.safeRadioTrackFilename(bad), null, `${JSON.stringify(bad)} must be refused`);
  }
});

test("buildProjectSong refuses an unmeasured, too-short or too-long duration and keeps a measured one", () => {
  const base = { ref: REF("p"), name: "  Pulse Below  ", source: "radio", attachedAt: "2026-09-02T00:00:00.000Z" };
  for (const bad of [0, -1, NaN, Infinity, "187", undefined]) {
    const r = song.buildProjectSong({ ...base, durationSeconds: bad });
    assert.equal(r.ok, false, `${bad} is not a measurement`);
    assert.match(r.reason, /could not decode/i);
  }
  const short = song.buildProjectSong({ ...base, durationSeconds: 0.5 });
  assert.equal(short.ok, false);
  assert.match(short.reason, /at least 1s/);
  const long = song.buildProjectSong({ ...base, durationSeconds: MAX_VIDEO_SECONDS + 0.01 });
  assert.equal(long.ok, false);
  assert.match(long.reason, /cannot be longer/);
  assert.equal(
    song.buildProjectSong({ ...base, durationSeconds: MAX_VIDEO_SECONDS }).ok,
    true,
    "the ceiling itself is allowed",
  );

  const ok = song.buildProjectSong({ ...base, durationSeconds: 187.4567 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.song, {
    ref: REF("p"),
    name: "Pulse Below",
    durationSeconds: 187.457,
    source: "radio",
    attachedAt: base.attachedAt,
  });

  assert.equal(song.buildProjectSong({ ...base, name: "   ", durationSeconds: 10 }).ok, false, "a song needs a name");
  assert.equal(
    song.buildProjectSong({ ...base, name: "x".repeat(500), durationSeconds: 10 }).song.name.length,
    song.PROJECT_SONG_NAME_MAX_CHARS,
  );
  assert.equal(song.buildProjectSong({ ...base, source: "tidal", durationSeconds: 10 }).ok, false, "unknown source");
});

test("projectSongOwnedBy admits only this project's own song files", () => {
  assert.equal(song.projectSongOwnedBy(REF("p1"), "p1"), true);
  assert.equal(song.projectSongOwnedBy(REF("p1"), "p2"), false, "another project's file");
  assert.equal(song.projectSongOwnedBy({ ...REF("p1"), type: "input" }, "p1"), false, "not in the output tree");
  assert.equal(
    song.projectSongOwnedBy({ ...REF("p1"), subfolder: "keyframe/projects/p1" }, "p1"),
    false,
    "not under the songs root",
  );
  assert.equal(song.projectSongOwnedBy({ ...REF("p1"), filename: "evil.mp3" }, "p1"), false, "not a name this lane writes");
  assert.equal(song.projectSongOwnedBy({ ...REF("p1"), filename: "song_../x.mp3" }, "p1"), false);
  assert.equal(song.projectSongSubfolder("p1"), "songs/p1");
  assert.equal(song.projectSongFilename("abc12345", "wav"), "song_abc12345.wav");
  assert.equal(song.projectSongDisplayName("  My Track (final).mp3 "), "My Track (final)");
});

test("the measured song wins over a typed target, and absence resolves to null", () => {
  assert.equal(song.projectSongRef({}), null);
  assert.equal(song.projectTargetDurationSeconds({}), null);
  assert.equal(song.projectTargetDurationSeconds({ targetDurationSeconds: 120 }), 120);
  const attached = { ref: REF("p"), name: "Pulse Below", durationSeconds: 187.5, source: "radio", attachedAt: "" };
  assert.deepEqual(song.projectSongRef({ song: attached }), REF("p"));
  assert.equal(
    song.projectTargetDurationSeconds({ song: attached, targetDurationSeconds: 120 }),
    187.5,
    "the song is the target",
  );
  assert.equal(
    song.projectTargetDurationSeconds({ song: { ...attached, durationSeconds: 0 }, targetDurationSeconds: 120 }),
    120,
    "a corrupt measurement falls back",
  );
  assert.equal(song.projectTargetDurationSeconds({ song: null, targetDurationSeconds: 120 }), 120);
});

test("the ambience gain: a stored value in 0..1 wins, anything else is the default, and the levels are offered in order", () => {
  assert.equal(song.projectSongAmbienceGain(null), song.AMBIENCE_UNDER_SONG_GAIN_DEFAULT);
  assert.equal(song.projectSongAmbienceGain({}), song.AMBIENCE_UNDER_SONG_GAIN_DEFAULT);
  assert.equal(song.projectSongAmbienceGain({ ambienceGain: 0.5 }), 0.5);
  assert.equal(song.projectSongAmbienceGain({ ambienceGain: 0 }), 0, "zero is a choice (song only), not an absence");
  for (const bad of [-0.1, 1.5, NaN, Infinity, "0.5", null]) {
    assert.equal(song.projectSongAmbienceGain({ ambienceGain: bad }), song.AMBIENCE_UNDER_SONG_GAIN_DEFAULT, `${bad} falls back`);
    assert.equal(song.validateAmbienceGain(bad), null);
  }
  assert.equal(song.validateAmbienceGain(0.33333), 0.333, "stored to three places");
  const gains = song.AMBIENCE_UNDER_SONG_LEVELS.map((l) => l.gain);
  assert.deepEqual([...gains].sort((a, b) => a - b), gains, "levels ascend");
  assert.equal(gains[0], 0, "the first level is song only");
  assert.ok(gains.includes(song.AMBIENCE_UNDER_SONG_GAIN_DEFAULT), "the default is one of the offered levels");
});

test("the brain's project pack reads the target through the resolver, so it names the song's length", () => {
  const attached = { ref: REF("p"), name: "Pulse Below", durationSeconds: 187.5, source: "radio", attachedAt: "" };
  const typed = buildProjectPack(mkProject([], { targetDurationSeconds: 120 }));
  assert.match(typed, /target 120s/);
  const sung = buildProjectPack(mkProject([], { targetDurationSeconds: 120, song: attached }));
  assert.match(sung, /target 188s/, "rounded, from the measurement");
  assert.doesNotMatch(sung, /target 120s/);
  assert.doesNotMatch(buildProjectPack(mkProject([])), /target/);
});

test("setProjectSong stores, replaces and deletes the field; absence is byte-identical to never", async () => {
  const project = await store.createProject({ name: "Song store" });
  assert.equal(Object.hasOwn(project, "song"), false, "a new project has no song field at all");

  const first = { ref: REF(project.id, "a1a1a1a1"), name: "First", durationSeconds: 100, source: "upload", attachedAt: "t1" };
  const saved = await store.setProjectSong(project.id, first);
  assert.equal(saved.outcome, "saved");
  assert.equal(saved.previous, null);
  assert.deepEqual(saved.project.song, first);
  assert.deepEqual((await store.getProject(project.id)).song, first, "persisted");

  const second = { ...first, ref: REF(project.id, "b2b2b2b2"), name: "Second", source: "radio" };
  const replaced = await store.setProjectSong(project.id, second);
  assert.deepEqual(replaced.previous, first, "the writer reports what it replaced, so the caller can remove the file");
  assert.deepEqual((await store.getProject(project.id)).song, second);

  const cleared = await store.setProjectSong(project.id, null);
  assert.deepEqual(cleared.previous, second);
  const after = await store.getProject(project.id);
  assert.equal(Object.hasOwn(after, "song"), false, "detach deletes the field rather than storing null");
  assert.ok(after.updatedAt >= project.updatedAt);

  assert.deepEqual(
    await store.setProjectSong("00000000-0000-0000-0000-000000000000", first),
    { outcome: "missing" },
  );
});

test("the voiceover is a second slot of the same shape: its own file prefix, its own field, its own export input", async () => {
  assert.equal(song.projectSongFilename("abc12345", "wav", "voiceover"), "voice_abc12345.wav");
  assert.equal(song.projectSongFilename("abc12345", "wav"), "song_abc12345.wav", "the song keeps its prefix");
  const voiceRef = { filename: "voice_0f0f0f0f-1111.mp3", subfolder: "songs/p1", type: "output" };
  assert.equal(song.projectSongOwnedBy(voiceRef, "p1"), true, "a voice file under the songs root is owned too");
  assert.equal(song.projectSongOwnedBy({ ...voiceRef, filename: "narration.mp3" }, "p1"), false);
  assert.deepEqual(song.PROJECT_AUDIO_SLOTS, ["song", "voiceover"]);

  const narration = { ref: voiceRef, name: "Narration", durationSeconds: 42, source: "upload", attachedAt: "t" };
  assert.deepEqual(song.projectVoiceoverRef({ voiceover: narration }), voiceRef);
  assert.equal(song.projectVoiceoverRef({}), null);
  assert.equal(song.projectSongRef({ voiceover: narration }), null, "a voiceover is not the song");
  assert.equal(song.projectTargetDurationSeconds({ voiceover: narration, targetDurationSeconds: 120 }), 42, "and anchors the target when there is no song (stage 9: durations come from the voiceover)");

  const project = await store.createProject({ name: "Voice store" });
  const saved = await store.setProjectSong(project.id, narration, "voiceover");
  assert.equal(saved.outcome, "saved");
  assert.deepEqual(saved.project.voiceover, narration);
  assert.equal(Object.hasOwn(saved.project, "song"), false, "the song slot is untouched");
  const cleared = await store.setProjectSong(project.id, null, "voiceover");
  assert.deepEqual(cleared.previous, narration);
  assert.equal(Object.hasOwn(await store.getProject(project.id), "voiceover"), false);
});

test("the audio bed is the song, else the voiceover, else nothing -- and the target follows it", () => {
  const ref = REF("p");
  const track = { ref, name: "Song", durationSeconds: 187.5, source: "radio", attachedAt: "" };
  const voice = { ref: { ...ref, filename: "voice_1.wav" }, name: "Narration", durationSeconds: 42, source: "upload", attachedAt: "" };
  assert.equal(song.projectAudioBed({}), null);
  assert.deepEqual(song.projectAudioBed({ song: track, voiceover: voice }), { slot: "song", track }, "a music video is cut to its song");
  assert.deepEqual(song.projectAudioBed({ voiceover: voice }), { slot: "voiceover", track: voice }, "a narrated film is cut to its narration");
  assert.equal(song.projectAudioBed({ voiceover: { ...voice, durationSeconds: 0 } }), null, "a corrupt measurement is no bed");
  assert.equal(song.projectTargetDurationSeconds({ voiceover: voice, targetDurationSeconds: 120 }), 42, "durations come from the voiceover, not from guesses");
  assert.equal(song.projectTargetDurationSeconds({ song: track, voiceover: voice, targetDurationSeconds: 120 }), 187.5, "but the song wins when there is one");
});
