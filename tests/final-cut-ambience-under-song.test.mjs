/**
 * AMBIENCE UNDER THE SONG (#18). With a project song present, a clip that
 * OPTED IN keeps its own joint audio, levelled and ducked under the song;
 * one that did not is silence in that chain; and with no opt-in at all the
 * master is song-only exactly as before. ffmpeg is the capture shim from
 * `final-cut-clip-audio.test.mjs`, so the plan is read, not rendered.
 */
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "zb-ambience-"));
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
  await writeFile(path.join(dir, "kept.mp4"), "kept");
  await writeFile(path.join(dir, "dropped.mp4"), "dropped");
  await writeFile(path.join(dir, "silent.mp4"), "silent");
  await writeFile(path.join(dir, "song.wav"), "song");
  const ref = (filename) => ({ filename, subfolder, type: "output" });
  return { ref };
}

test("a kept clip's audio is levelled, ducked by the song and mixed under it; an unkept clip is silence in that chain", async () => {
  const { ref } = await sources("test-ambience-mixed");
  await stitchProject({
    clips: [
      { ref: ref("kept.mp4"), seconds: 1, keepAudio: true },
      { ref: ref("dropped.mp4"), seconds: 1 },
      { ref: ref("silent.mp4"), seconds: 1, keepAudio: true },
    ],
    audio: ref("song.wav"),
    ambienceGain: 0.35,
    aspect: "16:9",
    fps: 24,
    slug: "ambience-mixed",
    crossfade: 0,
  });
  const args = await readFile(capturePath, "utf8");
  assert.match(args, /\[0:a\]aresample=48000/, "the kept clip's own audio enters the chain");
  assert.doesNotMatch(args, /\[1:a\]/, "the clip that did not opt in contributes no audio");
  assert.match(args, /anullsrc=r=48000:cl=stereo,atrim=duration=1\.00000,asetpts=PTS-STARTPTS\[a1\]/, "it is silence of its own length instead");
  assert.match(args, /anullsrc[^;]*\[a2\]/, "a kept clip with no audio stream is silence too");
  assert.match(args, /concat=n=3:v=1:a=1\[outv\]\[outa\]/);
  assert.match(args, /\[3:a\]aresample=48000,[^;]*asplit=2\[songbed\]\[songkey\]/, "the song is the bed and the sidechain key");
  assert.match(args, /\[outa\]volume=0\.350\[amb\]/, "the ambience is levelled at the song's gain");
  assert.match(args, /\[amb\]\[songkey\]sidechaincompress=[^;]*\[ambducked\]/, "and ducked by the song");
  assert.match(args, /\[songbed\]\[ambducked\]amix=inputs=2:duration=first:dropout_transition=0:normalize=0\[mix\]/, "summed without normalising the song down");
  assert.match(args, /-map\n\[mix\]\n-shortest/, "the mix is the master's audio and the video ends it");
  assert.doesNotMatch(args, /-map\n3:a/, "the raw song is not mapped a second time");
  assert.match(args, /-c:a\naac/);
});

test("with a song and no opt-in the master is song-only, exactly as before", async () => {
  const { ref } = await sources("test-ambience-none");
  await stitchProject({
    clips: [
      { ref: ref("kept.mp4"), seconds: 1 },
      { ref: ref("dropped.mp4"), seconds: 1 },
    ],
    audio: ref("song.wav"),
    ambienceGain: 0.35,
    aspect: "16:9",
    fps: 24,
    slug: "ambience-none",
    crossfade: 0,
  });
  const args = await readFile(capturePath, "utf8");
  assert.match(args, /concat=n=2:v=1:a=0\[outv\]/);
  assert.doesNotMatch(args, /amix|sidechaincompress|volume=/);
  assert.match(args, /-map\n2:a\n-shortest/);
});

test("a gain of zero is song-only even when every clip opted in; without a song the opt-in changes nothing", async () => {
  const { ref } = await sources("test-ambience-zero");
  await stitchProject({
    clips: [{ ref: ref("kept.mp4"), seconds: 1, keepAudio: true }],
    audio: ref("song.wav"),
    ambienceGain: 0,
    aspect: "16:9",
    fps: 24,
    slug: "ambience-zero",
    crossfade: 0,
  });
  let args = await readFile(capturePath, "utf8");
  assert.doesNotMatch(args, /amix/);
  assert.match(args, /-map\n1:a\n-shortest/);

  await stitchProject({
    clips: [
      { ref: ref("kept.mp4"), seconds: 1, keepAudio: true },
      { ref: ref("dropped.mp4"), seconds: 1 },
    ],
    audio: null,
    ambienceGain: 0.35,
    aspect: "16:9",
    fps: 24,
    slug: "ambience-no-song",
    crossfade: 0,
  });
  args = await readFile(capturePath, "utf8");
  assert.match(args, /\[0:a\]aresample/);
  assert.match(args, /\[1:a\]aresample/, "without a song EVERY clip keeps its audio, opt-in or not");
  assert.doesNotMatch(args, /amix|sidechaincompress/);
  assert.match(args, /-map\n\[outa\]/);
});
