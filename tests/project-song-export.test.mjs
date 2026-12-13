/**
 * THE SONG REACHES THE MASTER. `stitchProject` has mapped a project song as the
 * master's audio since the first lane, and `export-server` passed `audio: null`
 * unconditionally from 2026-08-18 (when that lane was deleted) to 2026-09-02.
 * This pins the wire between the two: with a song attached the export maps it
 * and -shortest ends the master at the video; without one the clips keep their
 * own joint audio. ffmpeg is a capture shim, exactly as in
 * `final-cut-clip-audio.test.mjs`, so no media is decoded.
 */
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "zb-song-export-"));
const capturePath = path.join(fixtureRoot, "ffmpeg-args.txt");
const fakeFfmpegPath = path.join(fixtureRoot, "fake-ffmpeg.sh");
const pythonShimPath = path.join(fixtureRoot, "python-shim.sh");

await writeFile(
  fakeFfmpegPath,
  `#!/bin/sh
if [ "$1" = "-hide_banner" ]; then
  echo "Duration: 00:00:01.00, start: 0.000000, bitrate: 1000 kb/s" >&2
  echo "Stream #0:0: Video: h264, yuv420p, 16x16, 24 fps" >&2
  echo "Stream #0:1: Audio: aac, 48000 Hz, stereo" >&2
  exit 1
fi
printf '%s\\n' "$@" > ${JSON.stringify(capturePath)}
last=""
for arg in "$@"; do last="$arg"; done
mkdir -p "$(dirname "$last")"
: > "$last"
`,
  "utf8",
);
await writeFile(pythonShimPath, `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(fakeFfmpegPath)}\n`, "utf8");
await chmod(fakeFfmpegPath, 0o755);
await chmod(pythonShimPath, 0o755);
process.env.COCKPIT_PYTHON = pythonShimPath;

const { exportProject } = await import("@/lib/projects/export-server");
const store = await import("@/lib/projects/store");

after(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

async function projectWithOneClip(name) {
  const project = await store.createProject({ name });
  const shot = await store.addShot(project.id, { label: "one", prompt: "a shot" });
  const subfolder = `test-song-export-${project.id.slice(0, 8)}`;
  await mkdir(path.join(process.env.COMFY_OUTPUT_DIR, subfolder), { recursive: true });
  await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, subfolder, "one.mp4"), "one");
  await store.updateShot(project.id, shot.id, {
    clip: { filename: "one.mp4", subfolder, type: "output" },
    status: "completed",
  });
  return project.id;
}

test("export muxes the project song over the clips when one is attached, and keeps clip audio when none is", async () => {
  const id = await projectWithOneClip("Song export");
  const songDir = path.join(process.env.COMFY_OUTPUT_DIR, "songs", id);
  await mkdir(songDir, { recursive: true });
  await writeFile(path.join(songDir, "song_abcd1234.mp3"), "song");
  const saved = await store.setProjectSong(id, {
    ref: { filename: "song_abcd1234.mp3", subfolder: `songs/${id}`, type: "output" },
    name: "Pulse Below",
    durationSeconds: 187.5,
    source: "radio",
    attachedAt: "2026-09-02T00:00:00.000Z",
  });
  assert.equal(saved.outcome, "saved");

  const withSong = await exportProject(id);
  assert.equal(withSong.clipCount, 1);
  let args = await readFile(capturePath, "utf8");
  assert.match(args, /song_abcd1234\.mp3/, "the song file is an ffmpeg input");
  assert.match(args, /-map\n1:a\n-shortest/, "the song is the master's audio and the video ends it");
  assert.doesNotMatch(args, /\[outa\]/, "the clips' own audio is not assembled");

  /* The shot opts in: its audio is mixed under the song at the song's gain (the default, not set). */
  const project = await store.getProject(id);
  await store.updateShot(id, project.shots[0].id, { keepAmbience: true });
  await exportProject(id);
  args = await readFile(capturePath, "utf8");
  assert.match(args, /\[outa\]volume=0\.350\[amb\]/, "the opt-in reaches the stitch, at the default gain");
  assert.match(args, /-map\n\[mix\]\n-shortest/);

  /* The song's own gain wins over the default. */
  await store.setProjectSong(id, { ...project.song, ambienceGain: 0.5 });
  await exportProject(id);
  args = await readFile(capturePath, "utf8");
  assert.match(args, /\[outa\]volume=0\.500\[amb\]/, "the song's stored gain reaches the stitch");
  await store.updateShot(id, project.shots[0].id, { keepAmbience: false });

  /* A voiceover reaches the stitch as its own input, over the bed. */
  await writeFile(path.join(songDir, "voice_efef5678.wav"), "voice");
  await store.setProjectSong(id, {
    ref: { filename: "voice_efef5678.wav", subfolder: `songs/${id}`, type: "output" },
    name: "Narration", durationSeconds: 30, source: "upload", attachedAt: "t",
  }, "voiceover");
  await exportProject(id);
  args = await readFile(capturePath, "utf8");
  assert.match(args, /voice_efef5678\.wav/, "the voiceover file is an ffmpeg input");
  assert.match(args, /\[songraw\]\[voicekey\]sidechaincompress/, "the song is ducked under the voice");
  assert.match(args, /-map\n\[final\]\n-shortest/);
  await store.setProjectSong(id, null, "voiceover");

  await store.setProjectSong(id, null);
  await exportProject(id);
  args = await readFile(capturePath, "utf8");
  assert.doesNotMatch(args, /song_abcd1234/, "no song, no song input");
  assert.match(args, /-map\n\[outa\]/, "without a song the clips keep their own joint audio");
});
