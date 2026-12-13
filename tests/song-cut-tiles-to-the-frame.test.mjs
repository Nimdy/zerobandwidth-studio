import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

/**
 * A CUT PLANNED TO THE SONG IS TILED TO IT, FRAME BY FRAME (2026-09-25).
 *
 * The clip lane renders 8n+1 frames rounding down, so a one-bar slot of
 * 2.0689 s at 116 BPM comes back as 49 frames (2.0417 s): 0.027 s short, under
 * the stitcher's 0.15 s stretch threshold, so it used to pass through at its
 * native length and the shortfall accumulated -- 81 such cuts put Love Has a
 * Shape's last cut 2.17 s early. With a song driving hard cuts, each clip now
 * holds or trims to exactly the frames between its planned cut and the next.
 */

const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "zb-song-tiles-"));
const capturePath = path.join(fixtureRoot, "ffmpeg-args.txt");
const fakeFfmpegPath = path.join(fixtureRoot, "fake-ffmpeg.sh");
const pythonShimPath = path.join(fixtureRoot, "python-shim.sh");

/* Each clip reports the length encoded in its filename: `c-<ms>.mp4`. */
await writeFile(
  fakeFfmpegPath,
  `#!/bin/sh
if [ "$1" = "-hide_banner" ]; then
  ms=$(printf '%s\\n' "$@" | sed -n 's/.*c-\\([0-9]*\\)\\.mp4.*/\\1/p' | head -1)
  [ -z "$ms" ] && ms=5000
  s=$(awk "BEGIN{printf \\"%02d.%02d\\", int($ms/1000), ($ms%1000)/10}")
  echo "Duration: 00:00:$s, start: 0.000000, bitrate: 1000 kb/s" >&2
  echo "Stream #0:0: Video: h264, yuv420p, 16x16, 24 fps" >&2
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
after(async () => { await rm(fixtureRoot, { recursive: true, force: true }); });

const BAR = 2.0689;
const FPS = 24;

async function stitch(slug, { song = true, dissolve = 0, count = 10 } = {}) {
  const subfolder = `test-tiles-${slug}`;
  const dir = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "c-2042.mp4"), "x");
  await writeFile(path.join(dir, "song.wav"), "x");
  const clips = Array.from({ length: count }, (_, i) => ({
    ref: { filename: "c-2042.mp4", subfolder, type: "output" },
    seconds: BAR,
    ...(dissolve > 0 && i > 0 ? { transitionInSeconds: dissolve } : {}),
  }));
  const result = await stitchProject({
    clips,
    audio: song ? { filename: "song.wav", subfolder, type: "output" } : null,
    aspect: "16:9", fps: FPS, slug, crossfade: 0,
  });
  return { args: await readFile(capturePath, "utf8"), result };
}

const trims = (args) => [...args.matchAll(/trim=end_frame=(\d+)/g)].map((m) => Number(m[1]));

test("with a song, every hard cut lands on its planned frame and nothing accumulates", async () => {
  const { args, result } = await stitch("song");
  const frames = trims(args);
  assert.equal(frames.length, 10, "every clip is tiled");
  let cursor = 0;
  frames.forEach((n, i) => {
    const from = Math.round(cursor * FPS);
    cursor += BAR;
    assert.equal(n, Math.round(cursor * FPS) - from, `clip ${i} holds exactly its slot's frames`);
  });
  assert.match(args, /tpad=stop_mode=clone:stop_duration=1,trim=end_frame=\d+,setpts=PTS-STARTPTS/, "a short clip holds its last frame, never resampled");
  const last = result.timeline.at(-1);
  assert.equal(last.start + last.seconds, Math.round(10 * BAR * FPS) / FPS, "the film ends on the song's frame, not 0.27 s early");
  assert.ok(Math.abs(last.start + last.seconds - 10 * BAR) <= 0.5 / FPS);
});

test("without a song, or with a dissolve, the cut is what it was", async () => {
  assert.equal(trims((await stitch("nosong", { song: false })).args).length, 0, "no song: clips keep their own lengths");
  assert.equal(trims((await stitch("dissolve", { dissolve: 0.25 })).args).length, 0, "dissolves own their offsets");
});
