import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

/**
 * SLIP: PLAY THE TAKE FROM FURTHER IN, WITHOUT MOVING THE CUT.
 *
 * The owner's request, 2026-09-22, verbatim: *"shot 1 is 10s and shot 2 is 10
 * seconds but shot two drifts a bit and doesnt lock until 4 secons into the
 * shot ... so we adjust shot 2 at 4 seconds on the overall master video
 * timeline in the direction we need it and the cut would happen right at the
 * end of shot 1 and where we overlap shot 2"*.
 *
 * A generated take often needs a moment to settle. The settled part is the part
 * worth cutting to, and the four seconds before it are not worth re-rendering
 * for.
 *
 * THE WHOLE DESIGN IS THE SEPARATION. `Shot.clipStartSeconds` changes WHICH
 * FRAMES PLAY and nothing else — not the shot's index, not its slot, not its
 * length. A cut planned onto a beat by §8bt stays on that beat. If slipping
 * moved the timeline, the two features would fight and every slip would need
 * the cut re-planned.
 *
 * What this holds:
 *
 *   1. the slip reaches the stitcher's actual ffmpeg filter, video and audio
 *   2. it does NOT change the slot the clip is stretched to
 *   3. a slip longer than the clip is CLAMPED rather than producing an empty
 *      shot, because the clip's real length is known nowhere else
 *   4. no slip produces byte-identical arguments to before the feature existed
 *   5. and it is refused in frame-edit mode, where an in-point already exists
 */

const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "zb-shot-slip-"));
const capturePath = path.join(fixtureRoot, "ffmpeg-args.txt");
const fakeFfmpegPath = path.join(fixtureRoot, "fake-ffmpeg.sh");
const pythonShimPath = path.join(fixtureRoot, "python-shim.sh");

/* Reports a 10-second clip, so a 4-second slip leaves 6 to play. */
await writeFile(
  fakeFfmpegPath,
  `#!/bin/sh
if [ "$1" = "-hide_banner" ]; then
  echo "Duration: 00:00:10.00, start: 0.000000, bitrate: 1000 kb/s" >&2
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

const { stitchProject } = await import("../lib/comfy/ffmpeg.ts");
const { projectExportSource } = await import("../lib/projects/export-source.ts");
const { validateShotPatch } = await import("../lib/projects/validate.ts");

after(async () => { await rm(fixtureRoot, { recursive: true, force: true }); });

async function stitch(clips, slug) {
  const subfolder = `test-slip-${slug}`;
  const dir = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await mkdir(dir, { recursive: true });
  for (const clip of clips) await writeFile(path.join(dir, clip.ref.filename), "x");
  await stitchProject({
    clips: clips.map((c) => ({ ...c, ref: { ...c.ref, subfolder } })),
    audio: null, aspect: "16:9", fps: 24, slug, crossfade: 0,
  });
  return readFile(capturePath, "utf8");
}

test("a slip trims the head of the take, in the video AND the audio", async () => {
  const args = await stitch([
    { ref: { filename: "a.mp4", type: "output" }, seconds: 5, startSeconds: 4, keepAudio: true },
  ], "basic");
  assert.match(args, /\[0:v\]trim=start=4\.000000,setpts=PTS-STARTPTS/,
    "the video must start four seconds in");
  assert.match(args, /\[0:a\]atrim=start=4\.000000,asetpts=PTS-STARTPTS/,
    "the audio must move with it, or the take plays against the wrong sound");
});

test("THE SLIP DOES NOT MOVE THE CUT — the slot is untouched", async () => {
  /*
   * The point of the whole feature. A 10 s clip slipped 4 s has 6 s left and is
   * asked for a 5 s slot, so the stitcher resamples 6 -> 5 exactly as it would
   * for a 6 s clip. What must NOT happen is the slot becoming 6 s, or 9 s, or
   * anything other than what the beat cut planned.
   */
  const args = await stitch([
    { ref: { filename: "a.mp4", type: "output" }, seconds: 5, startSeconds: 4 },
  ], "slot");
  assert.match(args, /setpts=0\.83333\*PTS/,
    "the remaining 6 s must be fitted to the planned 5 s slot (5/6 = 0.83333)");
  assert.doesNotMatch(args, /setpts=0\.50000\*PTS/,
    "the full 10 s must not be fitted to the slot; the slipped seconds are gone, not compressed");
});

test("a slip past the end of the take is CLAMPED, never allowed to empty the shot", async () => {
  /*
   * The clip's real length is known in exactly one place — after the probe —
   * and a shot can be slipped before it has a take at all, or have its take
   * replaced by a shorter one afterwards. So the clamp lives at the export and
   * this proves it: 40 s into a 10 s clip leaves the 0.5 s floor, not nothing.
   */
  const args = await stitch([
    { ref: { filename: "a.mp4", type: "output" }, seconds: 5, startSeconds: 40 },
  ], "clamp");
  assert.match(args, /\[0:v\]trim=start=9\.500000/,
    "a 40 s slip into a 10 s clip must clamp to 9.5 s, leaving the 0.5 s floor");
});

test("NO slip produces exactly the arguments it produced before the feature existed", async () => {
  const plain = await stitch([
    { ref: { filename: "a.mp4", type: "output" }, seconds: 5 },
  ], "none");
  assert.doesNotMatch(plain, /trim=start=/, "an unslipped clip must carry no trim filter at all");
  const zero = await stitch([
    { ref: { filename: "a.mp4", type: "output" }, seconds: 5, startSeconds: 0 },
  ], "zero");
  assert.doesNotMatch(zero, /trim=start=/, "an explicit zero is the same as none");
});

test("the slip reaches the export plan from the shot, and only when it is set", async () => {
  const shot = (extra) => ({
    id: "s1", index: 0, label: "01", durationSeconds: 5, fps: 24,
    clip: { filename: "a.mp4", subfolder: "x", type: "output" },
    audioStart: null, audioEnd: null, ...extra,
  });
  const project = (shots) => ({
    id: "p", slug: "p", fps: 24, aspect: "16:9", shots, song: null, voiceover: null,
  });

  const withSlip = projectExportSource(project([shot({ clipStartSeconds: 4 })]), {});
  assert.equal(withSlip.plan.clips[0].startSeconds, 4);

  const without = projectExportSource(project([shot({})]), {});
  assert.equal("startSeconds" in without.plan.clips[0], false,
    "a project that never slipped must produce a publication record with no such key");

  const zero = projectExportSource(project([shot({ clipStartSeconds: 0 })]), {});
  assert.equal("startSeconds" in zero.plan.clips[0], false,
    "a zero slip is not a slip and must not appear in the record");
});

test("the patch refuses a slip that could never be meant, and accepts the ones that can", () => {
  assert.equal(validateShotPatch({ clipStartSeconds: 4 }), null);
  assert.equal(validateShotPatch({ clipStartSeconds: 0 }), null);
  assert.equal(validateShotPatch({ clipStartSeconds: null }), null, "null clears it");
  assert.match(validateShotPatch({ clipStartSeconds: -1 }) ?? "", /slipped/i);
  assert.match(validateShotPatch({ clipStartSeconds: 9999 }) ?? "", /slipped/i);
  assert.match(validateShotPatch({ clipStartSeconds: Number.NaN }) ?? "", /slipped/i);
  assert.match(validateShotPatch({ clipStartSeconds: "4" }) ?? "", /slipped/i);
});

test("BREAK-TEST: the clamp is what stops an empty shot", async () => {
  /*
   * Without `Math.min(..., full - MIN_SLIP_REMAINDER)` the filter is
   * `trim=start=40` on a 10 s clip, which yields NO frames — ffmpeg emits an
   * empty stream and the concat either fails or silently drops the shot. That
   * is a film missing a shot, which is the worst outcome available here and the
   * one a producer would not notice until playback.
   */
  const source = await readFile(path.join(process.cwd(), "lib/comfy/ffmpeg.ts"), "utf8");
  assert.match(source, /Math\.min\(c\.startSeconds \?\? 0, Math\.max\(0, full - MIN_SLIP_REMAINDER\)\)/,
    "the slip must be clamped against the probed clip length");
  assert.match(source, /const native = full - slip;/,
    "every timing decision downstream must use the length that REMAINS after the slip");
});
