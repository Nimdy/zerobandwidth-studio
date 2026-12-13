/**
 * THE LINES OVER THE BED (2026-09-29, MEASURED_REFERENCE §8ck). A clip that
 * speaks its shot's line carries that line as its audio (the audio-to-video
 * lane muxes the frozen track). With a project song the line has to be HEARD,
 * so it is assembled on its own chain, every other clip silence there, and
 * mixed over the bed with the bed ducked under it, as a narration is. It is
 * never also mixed under the song as ambience. Without a song nothing changes:
 * every clip's audio is already the master's. ffmpeg is the capture shim from
 * `final-cut-voiceover-over-bed.test.mjs`.
 *
 * Break-tested 2026-09-29: with `speaks: c.speaks === true` dropped from the
 * probed clip list, the first, second, third and fifth tests fail (no [s0]
 * chain, the song mapped raw); with the ambience exclusion
 * (`!(speakChain && clip.speaks)`) removed from `clipAudioKept`, the second
 * fails on `[0:a]` feeding `[a0]`.
 */
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "zb-lines-"));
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
  for (const name of ["speaks.mp4", "two.mp4", "song.wav", "voice.wav"]) {
    await writeFile(path.join(dir, name), name);
  }
  return (filename) => ({ filename, subfolder, type: "output" });
}

const base = { aspect: "16:9", fps: 24, crossfade: 0 };

test("with a song, a speaking clip's line is its own chain, over the song, with the song ducked under it", async () => {
  const ref = await sources("test-lines-song");
  await stitchProject({
    clips: [{ ref: ref("speaks.mp4"), seconds: 1, speaks: true }, { ref: ref("two.mp4"), seconds: 1 }],
    audio: ref("song.wav"),
    slug: "lines-song",
    ...base,
  });
  const args = await readFile(capturePath, "utf8");
  assert.match(args, /\[0:a\]aresample=48000,[^;]*\[s0\]/, "the speaking clip's own audio is the line");
  assert.match(args, /anullsrc=r=48000:cl=stereo,atrim=duration=1\.00000,asetpts=PTS-STARTPTS\[s1\]/, "the other clip is silence on the line chain");
  assert.match(args, /\[s0\]\[s1\]concat=n=2:v=0:a=1\[outs\]/, "the line chain joins as the picture does");
  assert.match(args, /\[2:a\]aresample=48000,[^;]*\[songraw\]/, "the song is the bed");
  assert.match(args, /\[outs\]asplit=2\[voice\]\[voicekey\]/, "the lines are signal and key");
  assert.match(args, /\[songraw\]\[voicekey\]sidechaincompress=[^;]*\[bedducked\]/, "the song ducks under the lines");
  assert.match(args, /\[bedducked\]\[voice\]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0\[final\]/);
  assert.match(args, /-map\n\[final\]\n-shortest/);
  assert.doesNotMatch(args, /-map\n2:a/, "the raw song is not the master's audio any more");
  assert.doesNotMatch(args, /\[outa\]/, "no clip opted into ambience, so there is no ambience chain");
});

test("a speaking clip is never also ambience under the song, even when it opted in", async () => {
  const ref = await sources("test-lines-ambience");
  await stitchProject({
    clips: [
      { ref: ref("speaks.mp4"), seconds: 1, speaks: true, keepAudio: true },
      { ref: ref("two.mp4"), seconds: 1, keepAudio: true },
    ],
    audio: ref("song.wav"),
    ambienceGain: 0.35,
    slug: "lines-ambience",
    ...base,
  });
  const args = await readFile(capturePath, "utf8");
  assert.match(args, /anullsrc=r=48000:cl=stereo,atrim=duration=1\.00000,asetpts=PTS-STARTPTS\[a0\]/, "the speaking clip is silence on the ambience chain");
  assert.match(args, /\[1:a\]aresample=48000,[^;]*\[a1\]/, "the other opted-in clip is still ambience");
  assert.doesNotMatch(args, /\[0:a\][^;]*\[a0\]/, "the line never reaches the ambience chain");
  assert.match(args, /\[songbed\]\[ambducked\]amix=[^;]*\[mix\]/, "the ambience mix is built under the song");
  assert.match(args, /\[mix\]\[voicekey\]sidechaincompress=[^;]*\[bedducked\]/, "and that mix is the bed the lines duck");
  assert.doesNotMatch(args, /\[songraw\]/);
});

test("the lines and a narration are one voice bus over the bed", async () => {
  const ref = await sources("test-lines-voiceover");
  await stitchProject({
    clips: [{ ref: ref("speaks.mp4"), seconds: 1, speaks: true }, { ref: ref("two.mp4"), seconds: 1 }],
    audio: ref("song.wav"),
    voiceover: ref("voice.wav"),
    slug: "lines-voiceover",
    ...base,
  });
  const args = await readFile(capturePath, "utf8");
  assert.match(args, /\[3:a\]aresample=48000,[^;]*\[narration\]/, "the narration is input 3");
  assert.match(args, /\[outs\]\[narration\]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0\[voicebus\]/);
  assert.match(args, /\[voicebus\]asplit=2\[voice\]\[voicekey\]/);
  assert.match(args, /-map\n\[final\]\n-shortest/);
});

test("without a song a speaking clip is simply a clip: every clip's audio is already the master's", async () => {
  const ref = await sources("test-lines-nosong");
  await stitchProject({
    clips: [{ ref: ref("speaks.mp4"), seconds: 1, speaks: true }, { ref: ref("two.mp4"), seconds: 1 }],
    audio: null,
    slug: "lines-nosong",
    ...base,
  });
  const args = await readFile(capturePath, "utf8");
  assert.match(args, /concat=n=2:v=1:a=1\[outv\]\[outa\]/, "the clips' audio, words included, is the master's");
  assert.match(args, /-map\n\[outa\]/);
  assert.doesNotMatch(args, /\[s0\]|\[outs\]/, "no line chain is built");
});

test("the line chain dissolves where the picture dissolves", async () => {
  const ref = await sources("test-lines-crossfade");
  await stitchProject({
    clips: [{ ref: ref("speaks.mp4"), seconds: 1, speaks: true }, { ref: ref("two.mp4"), seconds: 1 }],
    audio: ref("song.wav"),
    slug: "lines-crossfade",
    ...base,
    crossfade: 0.25,
  });
  const args = await readFile(capturePath, "utf8");
  assert.match(args, /\[v0\]\[v1\]xfade=transition=fade:duration=0\.250/, "the picture dissolves");
  assert.match(args, /\[s0\]\[s1\]acrossfade=d=0\.250:c1=tri:c2=tri\[outs\]/, "and the line with it, by the same length");
});
