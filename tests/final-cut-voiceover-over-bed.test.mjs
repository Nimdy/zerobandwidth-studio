/**
 * THE VOICE OVER THE BED (#18, stage 7 in the LTX-only form). A narration is
 * mixed over whatever bed the other rules produce -- the song, the song with
 * ambience under it, or the clips' own audio when there is no song -- with
 * the bed ducked under the voice by sidechain; alone, it is the audio. ffmpeg
 * is the capture shim from `final-cut-clip-audio.test.mjs`.
 */
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "zb-voiceover-"));
const capturePath = path.join(fixtureRoot, "ffmpeg-args.txt");
const fakeFfmpegPath = path.join(fixtureRoot, "fake-ffmpeg.sh");
const pythonShimPath = path.join(fixtureRoot, "python-shim.sh");

await writeFile(
  fakeFfmpegPath,
  `#!/bin/sh
if [ "$1" = "-hide_banner" ]; then
  echo "Duration: 00:00:01.00, start: 0.000000, bitrate: 1000 kb/s" >&2
  echo "Stream #0:0: Video: h264, yuv420p, 16x16, 24 fps" >&2
  case "$*" in
    *silent.mp4*) ;;
    *) echo "Stream #0:1: Audio: aac, 48000 Hz, stereo" >&2 ;;
  esac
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

const { stitchProject } = await import("../lib/comfy/ffmpeg.ts");

after(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

async function sources(subfolder) {
  const dir = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await mkdir(dir, { recursive: true });
  for (const name of ["one.mp4", "two.mp4", "silent.mp4", "song.wav", "voice.wav"]) {
    await writeFile(path.join(dir, name), name);
  }
  return (filename) => ({ filename, subfolder, type: "output" });
}

const base = { aspect: "16:9", fps: 24, crossfade: 0 };

test("with a song, the voice is split into signal and key, the song is ducked by the key, and the two are summed", async () => {
  const ref = await sources("test-voice-song");
  await stitchProject({
    clips: [{ ref: ref("one.mp4"), seconds: 1 }, { ref: ref("two.mp4"), seconds: 1 }],
    audio: ref("song.wav"),
    voiceover: ref("voice.wav"),
    slug: "voice-song",
    ...base,
  });
  const args = await readFile(capturePath, "utf8");
  assert.match(args, /-i\n[^\n]*song\.wav\n-i\n[^\n]*voice\.wav/, "the song is input 2 and the voice input 3");
  assert.match(args, /\[2:a\]aresample=48000,[^;]*\[songraw\]/, "the raw song becomes the bed");
  assert.match(args, /\[3:a\]aresample=48000,[^;]*asplit=2\[voice\]\[voicekey\]/, "the voice is signal and key");
  assert.match(args, /\[songraw\]\[voicekey\]sidechaincompress=[^;]*\[bedducked\]/, "the bed is ducked by the voice");
  assert.match(args, /\[bedducked\]\[voice\]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0\[final\]/, "summed, not normalised, and a long narration outlives a short song");
  assert.match(args, /-map\n\[final\]\n-shortest/, "the master's audio is the sum; the video ends it");
  assert.doesNotMatch(args, /-map\n2:a/, "the raw song is not mapped a second time");
  assert.doesNotMatch(args, /\[outa\]/, "no opt-in, so the clips' own audio stays out");
  assert.match(args, /-c:a\naac/);
});

test("with a song and an opted-in clip, the voice sits over the ambience mix", async () => {
  const ref = await sources("test-voice-mix");
  await stitchProject({
    clips: [{ ref: ref("one.mp4"), seconds: 1, keepAudio: true }, { ref: ref("two.mp4"), seconds: 1 }],
    audio: ref("song.wav"),
    ambienceGain: 0.35,
    voiceover: ref("voice.wav"),
    slug: "voice-mix",
    ...base,
  });
  const args = await readFile(capturePath, "utf8");
  assert.match(args, /\[songbed\]\[ambducked\]amix=[^;]*\[mix\]/, "the ambience mix is built first");
  assert.match(args, /\[mix\]\[voicekey\]sidechaincompress=[^;]*\[bedducked\]/, "and that mix is the bed the voice ducks");
  assert.match(args, /-map\n\[final\]\n-shortest/);
  assert.doesNotMatch(args, /\[songraw\]/, "the raw song is not a second bed");
});

test("without a song, the voice sits over the clips' own audio; alone, it is the audio", async () => {
  const ref = await sources("test-voice-clips");
  await stitchProject({
    clips: [{ ref: ref("one.mp4"), seconds: 1 }, { ref: ref("two.mp4"), seconds: 1 }],
    audio: null,
    voiceover: ref("voice.wav"),
    slug: "voice-clips",
    ...base,
  });
  let args = await readFile(capturePath, "utf8");
  assert.match(args, /concat=n=2:v=1:a=1\[outv\]\[outa\]/, "the clips' audio is assembled");
  assert.match(args, /\[outa\]\[voicekey\]sidechaincompress=[^;]*\[bedducked\]/, "and ducked under the voice");
  assert.match(args, /-i\n[^\n]*voice\.wav/);
  assert.match(args, /\[2:a\]aresample=48000,[^;]*asplit=2\[voice\]\[voicekey\]/, "the voice is input 2 when there is no song");
  assert.match(args, /-map\n\[final\]\n-shortest/);

  await stitchProject({
    clips: [{ ref: ref("silent.mp4"), seconds: 1 }],
    audio: null,
    voiceover: ref("voice.wav"),
    slug: "voice-alone",
    ...base,
  });
  args = await readFile(capturePath, "utf8");
  assert.doesNotMatch(args, /sidechaincompress|amix|asplit/, "nothing to duck: the voice is simply the audio");
  assert.match(args, /\[1:a\]aresample=48000,[^;]*\[final\]/);
  assert.match(args, /-map\n\[final\]\n-shortest/);
  assert.match(args, /-c:a\naac/);
});

test("without a voiceover nothing changes: the song-only and clip-only masters are exactly as before", async () => {
  const ref = await sources("test-voice-none");
  await stitchProject({
    clips: [{ ref: ref("one.mp4"), seconds: 1 }],
    audio: ref("song.wav"),
    voiceover: null,
    slug: "voice-none",
    ...base,
  });
  let args = await readFile(capturePath, "utf8");
  assert.match(args, /-map\n1:a\n-shortest/);
  assert.doesNotMatch(args, /voicekey|\[final\]|voice\.wav/, "no voice input, no voice chain (the slug itself may say voice)");
  await stitchProject({
    clips: [{ ref: ref("one.mp4"), seconds: 1 }],
    audio: null,
    slug: "voice-none-clips",
    ...base,
  });
  args = await readFile(capturePath, "utf8");
  assert.match(args, /-map\n\[outa\]/);
  assert.doesNotMatch(args, /\[final\]|-shortest/);
});
