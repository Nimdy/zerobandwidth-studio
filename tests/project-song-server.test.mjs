/**
 * THE PROJECT SONG, on disk: copy, measure, store -- and undo the copy when
 * the measurement fails. The file writers are the REAL ones against the test
 * sandbox's ComfyUI output dir; the probe and the radio shelf are scripted.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const { OUTPUT_DIR, saveOutputFile } = await import("@/lib/comfy/comfy-io");
const server = await import("@/lib/projects/project-song-server");
const shelf = await import("@/lib/projects/radio-shelf");
const store = await import("@/lib/projects/store");

const exists = (p) => fs.access(p).then(() => true, () => false);
const songPath = (ref) => path.join(OUTPUT_DIR, ref.subfolder, ref.filename);

/** Real file writes, scripted measurement. `seconds` decides what the probe reports. */
function deps({ seconds = 187.5, shelfTrack = null } = {}) {
  const removed = [];
  const ids = ["11111111-aaaa", "22222222-bbbb", "33333333-cccc"];
  return {
    removed,
    deps: {
      saveFile: saveOutputFile,
      removeFile: async (ref) => { removed.push(ref); await server.removeOwnedSongFile(ref); },
      measureSeconds: async () => seconds,
      readRadioTrack: async (requested) => (shelfTrack && requested === shelfTrack.file
        ? { bytes: shelfTrack.bytes, title: shelfTrack.title, ext: shelfTrack.ext }
        : null),
      newId: () => ids.shift(),
      now: () => "2026-09-02T00:00:00.000Z",
    },
  };
}

test("an upload is copied under the project, measured, and stored with the measurement", async () => {
  const project = await store.createProject({ name: "Song upload" });
  const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);
  const d = deps({ seconds: 187.5 });
  const result = await server.attachProjectSongFromUpload(
    project.id,
    { name: "My Track (mix 3).WAV", bytes },
    d.deps,
  );
  assert.equal(result.outcome, "attached", JSON.stringify(result));
  const stored = result.project.song;
  assert.deepEqual(stored, {
    ref: { filename: "song_11111111-aaaa.wav", subfolder: `songs/${project.id}`, type: "output" },
    name: "My Track (mix 3)",
    durationSeconds: 187.5,
    source: "upload",
    attachedAt: "2026-09-02T00:00:00.000Z",
  });
  assert.deepEqual(
    new Uint8Array(await fs.readFile(songPath(stored.ref))),
    bytes,
    "the project owns a copy of the bytes",
  );
  assert.deepEqual((await store.getProject(project.id)).song, stored);
  assert.deepEqual(d.removed, []);
});

test("a file ffmpeg cannot decode is refused and its copy removed", async () => {
  const project = await store.createProject({ name: "Song refused" });
  const d = deps({ seconds: 0 });
  const result = await server.attachProjectSongFromUpload(
    project.id,
    { name: "noise.mp3", bytes: new Uint8Array([1, 2, 3]) },
    d.deps,
  );
  assert.equal(result.outcome, "refused");
  assert.match(result.reason, /could not decode/i);
  assert.equal(d.removed.length, 1, "the copy is removed");
  assert.equal(await exists(songPath(d.removed[0])), false);
  assert.equal(Object.hasOwn(await store.getProject(project.id), "song"), false, "nothing stored");

  const wrongKind = await server.attachProjectSongFromUpload(
    project.id,
    { name: "notes.txt", bytes: new Uint8Array([1]) },
    deps().deps,
  );
  assert.equal(wrongKind.outcome, "refused");
  const empty = await server.attachProjectSongFromUpload(
    project.id,
    { name: "empty.wav", bytes: new Uint8Array() },
    deps().deps,
  );
  assert.equal(empty.outcome, "refused");
  const missing = await server.attachProjectSongFromUpload(
    "00000000-0000-0000-0000-000000000000",
    { name: "x.wav", bytes: new Uint8Array([1]) },
    deps().deps,
  );
  assert.equal(missing.outcome, "not-found");
});

test("replacing a song removes the previous copy; detaching removes the last one and the field", async () => {
  const project = await store.createProject({ name: "Song replace" });
  const d = deps({ seconds: 10 });
  const first = await server.attachProjectSongFromUpload(
    project.id,
    { name: "first.mp3", bytes: new Uint8Array([1]) },
    d.deps,
  );
  const firstRef = first.project.song.ref;
  assert.equal(await exists(songPath(firstRef)), true);

  const second = await server.attachProjectSongFromUpload(
    project.id,
    { name: "second.ogg", bytes: new Uint8Array([2]) },
    d.deps,
  );
  assert.equal(second.outcome, "attached");
  assert.equal(await exists(songPath(firstRef)), false, "the replaced file is gone");
  assert.equal(await exists(songPath(second.project.song.ref)), true);
  assert.deepEqual(d.removed, [firstRef]);

  const detached = await server.detachProjectSong(project.id, d.deps);
  assert.equal(detached.outcome, "detached");
  assert.equal(await exists(songPath(second.project.song.ref)), false);
  assert.equal(Object.hasOwn(detached.project, "song"), false);
  assert.equal(
    (await server.detachProjectSong("00000000-0000-0000-0000-000000000000", d.deps)).outcome,
    "not-found",
  );
});

test("a radio shelf track is attached by title and source; an unknown or unsafe name is not found", async () => {
  const project = await store.createProject({ name: "Song radio" });
  const track = { file: "Pulse Below.mp3", title: "Pulse Below", ext: "mp3", bytes: new Uint8Array([9, 9, 9]) };
  const d = deps({ seconds: 201.25, shelfTrack: track });
  const result = await server.attachProjectSongFromRadio(project.id, "Pulse Below.mp3", d.deps);
  assert.equal(result.outcome, "attached", JSON.stringify(result));
  assert.equal(result.project.song.name, "Pulse Below");
  assert.equal(result.project.song.source, "radio");
  assert.equal(result.project.song.durationSeconds, 201.25);
  assert.equal(result.project.song.ref.filename, "song_11111111-aaaa.mp3");

  for (const bad of ["../../.env", "Missing.mp3", 7]) {
    const miss = await server.attachProjectSongFromRadio(project.id, bad, d.deps);
    assert.equal(miss.outcome, "not-found", `${JSON.stringify(bad)} -> ${miss.outcome}`);
  }
});

test("removeOwnedSongFile deletes only under the songs root, never a path that escapes it", async () => {
  const decoy = path.join(OUTPUT_DIR, "decoy-keep.txt");
  await fs.writeFile(decoy, "keep");
  const keyframeDir = path.join(OUTPUT_DIR, "keyframe");
  await fs.mkdir(keyframeDir, { recursive: true });
  const keyframe = path.join(keyframeDir, "keep.png");
  await fs.writeFile(keyframe, "keep");

  await server.removeOwnedSongFile({ filename: "decoy-keep.txt", subfolder: "songs/p/../..", type: "output" });
  await server.removeOwnedSongFile({ filename: "../../decoy-keep.txt", subfolder: "songs/p", type: "output" });
  await server.removeOwnedSongFile({ filename: "keep.png", subfolder: "keyframe", type: "output" });
  await server.removeOwnedSongFile({ filename: "decoy-keep.txt", subfolder: "", type: "output" });
  assert.equal(await exists(decoy), true, "a path that resolves outside songs/ is never removed");
  assert.equal(await exists(keyframe), true);

  const owned = path.join(OUTPUT_DIR, "songs", "p", "song_x.mp3");
  await fs.mkdir(path.dirname(owned), { recursive: true });
  await fs.writeFile(owned, "song");
  await server.removeOwnedSongFile({ filename: "song_x.mp3", subfolder: "songs/p", type: "output" });
  assert.equal(await exists(owned), false, "a file under songs/ is removed");
});

test("the radio shelf lists only audio files, sorted, and resolves one file that stays inside the shelf", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "zb-radio-shelf-"));
  const dir = path.join(root, "shelf");
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, "Wild Free.mp3"), "a");
  await fs.writeFile(path.join(dir, "Alive in the Code.wav"), "b");
  await fs.writeFile(path.join(dir, "cover.png"), "c");
  await fs.writeFile(path.join(root, "outside.mp3"), "d");
  await fs.mkdir(path.join(dir, "nested.mp3"));
  try {
    const tracks = await shelf.listRadioTracks(dir);
    assert.deepEqual(tracks, [
      { file: "Alive in the Code.wav", title: "Alive in the Code", url: "/ZeroBandwidth_Radio/Alive%20in%20the%20Code.wav" },
      { file: "Wild Free.mp3", title: "Wild Free", url: "/ZeroBandwidth_Radio/Wild%20Free.mp3" },
    ], "images and a directory named like a track are not tracks");

    const hit = await shelf.resolveRadioTrack("Wild Free.mp3", dir);
    assert.deepEqual(hit, { path: path.join(dir, "Wild Free.mp3"), file: "Wild Free.mp3", title: "Wild Free" });
    for (const miss of ["../outside.mp3", "outside.mp3", "cover.png", "nested.mp3", "Missing.mp3", "", null]) {
      assert.equal(await shelf.resolveRadioTrack(miss, dir), null, `${JSON.stringify(miss)} must not resolve`);
    }
    assert.deepEqual(await shelf.listRadioTracks(path.join(root, "nope")), [], "a missing shelf is empty, not an error");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("an upload into the voiceover slot lands beside the song, under its own prefix, and detaches on its own", async () => {
  const project = await store.createProject({ name: "Voice upload" });
  const d = deps({ seconds: 42 });
  const song = await server.attachProjectSongFromUpload(project.id, { name: "bed.mp3", bytes: new Uint8Array([1]) }, d.deps);
  assert.equal(song.outcome, "attached");
  const voice = await server.attachProjectSongFromUpload(project.id, { name: "Narration take 2.wav", bytes: new Uint8Array([2]) }, d.deps, "voiceover");
  assert.equal(voice.outcome, "attached", JSON.stringify(voice));
  assert.match(voice.project.voiceover.ref.filename, /^voice_/);
  assert.equal(voice.project.voiceover.name, "Narration take 2");
  assert.equal(voice.project.voiceover.ref.subfolder, `songs/${project.id}`, "same root, reaped with the project");
  assert.deepEqual(voice.project.song, song.project.song, "attaching a voiceover leaves the song alone");
  assert.equal(await exists(songPath(voice.project.voiceover.ref)), true);

  const detached = await server.detachProjectSong(project.id, d.deps, "voiceover");
  assert.equal(detached.outcome, "detached");
  assert.equal(await exists(songPath(voice.project.voiceover.ref)), false, "the voice file goes");
  assert.equal(await exists(songPath(song.project.song.ref)), true, "the song file stays");
  assert.equal(Object.hasOwn(detached.project, "voiceover"), false);
  assert.deepEqual(detached.project.song, song.project.song);
});
