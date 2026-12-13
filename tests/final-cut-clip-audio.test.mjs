import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "zb-final-cut-audio-"));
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
await writeFile(
  pythonShimPath,
  `#!/bin/sh
printf '%s\\n' ${JSON.stringify(fakeFfmpegPath)}
`,
  "utf8",
);
await chmod(fakeFfmpegPath, 0o755);
await chmod(pythonShimPath, 0o755);
process.env.COCKPIT_PYTHON = pythonShimPath;

const { stitchProject } = await import("../lib/comfy/ffmpeg.ts");

after(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

test("final cut preserves clip audio when no project song exists", async () => {
  const subfolder = "test-final-cut-audio";
  const sourceDir = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await mkdir(sourceDir, { recursive: true });
  await writeFile(path.join(sourceDir, "one.mp4"), "one");
  await writeFile(path.join(sourceDir, "two.mp4"), "two");

  await stitchProject({
    clips: [
      { ref: { filename: "one.mp4", subfolder, type: "output" }, seconds: 1 },
      { ref: { filename: "two.mp4", subfolder, type: "output" }, seconds: 1 },
    ],
    audio: null,
    aspect: "16:9",
    fps: 24,
    slug: "clip-audio-regression",
    crossfade: 0,
  });

  const args = await readFile(capturePath, "utf8");
  assert.match(args, /concat=n=2:v=1:a=1\[outv\]\[outa\]/);
  assert.match(args, /\[0:a\]/);
  assert.match(args, /\[1:a\]/);
  assert.match(args, /-map\n\[outa\]/);
  assert.doesNotMatch(args, /\[outa\]\n-shortest/);
  assert.match(args, /-c:a\naac/);
});

test("a project song remains authoritative over generated clip audio", async () => {
  const subfolder = "test-final-cut-song";
  const sourceDir = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await mkdir(sourceDir, { recursive: true });
  await writeFile(path.join(sourceDir, "one.mp4"), "one");
  await writeFile(path.join(sourceDir, "two.mp4"), "two");
  await writeFile(path.join(sourceDir, "song.wav"), "song");

  await stitchProject({
    clips: [
      { ref: { filename: "one.mp4", subfolder, type: "output" }, seconds: 1 },
      { ref: { filename: "two.mp4", subfolder, type: "output" }, seconds: 1 },
    ],
    audio: { filename: "song.wav", subfolder, type: "output" },
    aspect: "16:9",
    fps: 24,
    slug: "project-song-regression",
    crossfade: 0,
  });

  const args = await readFile(capturePath, "utf8");
  assert.match(args, /concat=n=2:v=1:a=0\[outv\]/);
  assert.doesNotMatch(args, /\[0:a\]/);
  assert.doesNotMatch(args, /\[outa\]/);
  assert.match(args, /-map\n2:a\n-shortest/);
});

test("visual crossfade applies the same overlap to generated clip audio", async () => {
  const subfolder = "test-final-cut-crossfade";
  const sourceDir = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await mkdir(sourceDir, { recursive: true });
  await writeFile(path.join(sourceDir, "one.mp4"), "one");
  await writeFile(path.join(sourceDir, "two.mp4"), "two");

  await stitchProject({
    clips: [
      { ref: { filename: "one.mp4", subfolder, type: "output" }, seconds: 1 },
      { ref: { filename: "two.mp4", subfolder, type: "output" }, seconds: 1 },
    ],
    audio: null,
    aspect: "16:9",
    fps: 24,
    slug: "clip-audio-crossfade-regression",
    crossfade: 0.25,
  });

  const args = await readFile(capturePath, "utf8");
  assert.match(args, /xfade=transition=fade:duration=0\.250/);
  assert.match(args, /acrossfade=d=0\.250:c1=tri:c2=tri\[outa\]/);
  assert.match(args, /-map\n\[outa\]/);
});

test("one silent clip receives aligned silence without dropping other clip audio", async () => {
  const subfolder = "test-final-cut-partial-audio";
  const sourceDir = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await mkdir(sourceDir, { recursive: true });
  await writeFile(path.join(sourceDir, "audible.mp4"), "audible");
  await writeFile(path.join(sourceDir, "silent.mp4"), "silent");

  await stitchProject({
    clips: [
      { ref: { filename: "audible.mp4", subfolder, type: "output" }, seconds: 1 },
      { ref: { filename: "silent.mp4", subfolder, type: "output" }, seconds: 1 },
    ],
    audio: null,
    aspect: "16:9",
    fps: 24,
    slug: "partial-clip-audio-regression",
    crossfade: 0,
  });

  const args = await readFile(capturePath, "utf8");
  assert.match(args, /\[0:a\]aresample=48000/);
  assert.match(args, /anullsrc=r=48000:cl=stereo/);
  assert.match(args, /concat=n=2:v=1:a=1\[outv\]\[outa\]/);
});
