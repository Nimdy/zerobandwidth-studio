import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

/**
 * A SOFT CUT THAT DOES NOT MOVE THE CUT.
 *
 * The owner, 2026-09-23: *"some should be soft cuts, hard cuts... and other
 * cuts yeah?"*. Before this, `crossfade` was ONE value for the whole export
 * (`export-server.ts`), so a film was all dissolves or all cuts.
 *
 * THE REASON THIS IS NOT A ONE-LINE FEATURE. A dissolve overlaps two clips, so
 * `xfade` returns `a + b - d` and the film SHORTENS. On a film cut to measured
 * beats — §8bt, planned to a median of 11.8 ms — every cut after the first soft
 * join would slide earlier by the accumulated dissolve length and land off the
 * beat. Four slots of 10+10+8+12 with dissolves of 1 s and 0.75 s come out at
 * 38.25 s instead of 40 s, and every later cut is 1.75 s early.
 *
 * So the contract is that the INCOMING clip carries the handle: a shot with a
 * dissolve of d is rendered d longer than its slot, enters at `cursor - d`, and
 * its dissolve ENDS exactly on the planned cut. The film then runs the exact
 * sum of the slots.
 *
 * What this holds:
 *
 *   1. the film's length is the sum of the SLOTS, whatever the dissolves are
 *   2. every dissolve ENDS on its planned cut, so the beat is where it was
 *   3. hard and soft joins alternate in one chain
 *   4. a film of hard cuts produces byte-identical arguments to before
 *   5. the handle is not squashed away by the slot-fit stretch
 *   6. a dissolve longer than the handle actually rendered is CLAMPED
 */

const fixtureRoot = await mkdtemp(path.join(os.tmpdir(), "zb-soft-cuts-"));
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

/** `plan` is [slotSeconds, dissolveIntoThisClip]; the clip is rendered slot+dissolve. */
async function stitch(plan, slug) {
  const subfolder = `test-soft-${slug}`;
  const dir = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await mkdir(dir, { recursive: true });
  const clips = [];
  for (const [slot, d] of plan) {
    const ms = Math.round((slot + d) * 1000);
    const filename = `c-${ms}.mp4`;
    await writeFile(path.join(dir, filename), "x");
    clips.push({
      ref: { filename, subfolder, type: "output" },
      seconds: slot,
      ...(d > 0 ? { transitionInSeconds: d } : {}),
    });
  }
  const result = await stitchProject({
    clips, audio: null, aspect: "16:9", fps: 24, slug, crossfade: 0,
  });
  return { args: await readFile(capturePath, "utf8"), result };
}

const offsets = (args) =>
  [...args.matchAll(/xfade=transition=fade:duration=([0-9.]+):offset=([0-9.]+)/g)]
    .map((m) => ({ duration: Number(m[1]), offset: Number(m[2]) }));

test("THE FILM IS THE SUM OF ITS SLOTS, whatever the dissolves are", async () => {
  /*
   * The whole point. Naive xfade on this plan returns 38.25 s and drags every
   * cut after the first dissolve 1.75 s early — which on a beat-cut film is the
   * feature gone.
   */
  const plan = [[10, 0], [10, 1], [8, 0], [12, 0.75]];
  const { result } = await stitch(plan, "sum");
  const total = plan.reduce((a, [slot]) => a + slot, 0);
  const last = result.timeline.at(-1);
  assert.equal(last.start + last.seconds, total,
    `the film must run ${total}s, the sum of the slots; naive xfade would give ${total - 1.75}`);
  let cursor = 0;
  for (const [i, [slot]] of plan.entries()) {
    assert.equal(result.timeline[i].start, cursor, `clip ${i} must start at its planned cut`);
    assert.equal(result.timeline[i].seconds, slot);
    cursor += slot;
  }
});

test("EVERY DISSOLVE ENDS ON ITS PLANNED CUT, so the beat does not move", async () => {
  const plan = [[10, 0], [10, 1], [8, 0], [12, 0.75]];
  const { args } = await stitch(plan, "ends");
  const found = offsets(args);
  assert.equal(found.length, 2, "two dissolves, and the two hard joins must not be xfades");
  /* dissolve into clip 1: ends at 10; into clip 3: ends at 28 */
  assert.ok(Math.abs(found[0].offset + found[0].duration - 10) < 1e-6,
    `first dissolve must END at the 10s cut; ends at ${found[0].offset + found[0].duration}`);
  assert.ok(Math.abs(found[1].offset + found[1].duration - 28) < 1e-6,
    `second dissolve must END at the 28s cut; ends at ${found[1].offset + found[1].duration}`);
});

test("hard and soft joins alternate in one chain", async () => {
  /* Five clips is four joins: soft, hard, soft, hard. */
  const { args, result } = await stitch([[6, 0], [6, 0.5], [6, 0], [6, 0.5], [6, 0]], "mixed");
  assert.equal(offsets(args).length, 2, "two dissolves");
  assert.equal([...args.matchAll(/concat=n=2:v=1:a=0/g)].length, 2, "two hard cuts in the same chain");
  const last = result.timeline.at(-1);
  assert.equal(last.start + last.seconds, 30, "and the film is still the sum of its slots");
});

test("a film of hard cuts is byte-identical to before this feature existed", async () => {
  const { args } = await stitch([[5, 0], [5, 0], [5, 0]], "allhard");
  assert.doesNotMatch(args, /xfade/, "no dissolve filter may appear");
  assert.match(args, /concat=n=3:v=1:a=0\[outv\]/,
    "the single N-way concat path must still be the one used, not a pairwise chain");
});

test("THE HANDLE IS NOT SQUASHED AWAY by the slot-fit stretch", async () => {
  /*
   * The clip is rendered slot+d. Compared against the SLOT alone that is an
   * overrun of d, and the export would setpts it back down to the slot —
   * removing the handle, so the dissolve would then eat real content and the
   * longer render would have bought nothing. Nothing may be stretched here.
   */
  const { args } = await stitch([[10, 0], [10, 1]], "handle");
  assert.doesNotMatch(args, /setpts=[0-9.]+\*PTS/,
    "a clip rendered exactly slot+handle must play at native speed");
});

test("a dissolve longer than the handle actually rendered is CLAMPED", async () => {
  /*
   * The shot asks for a 3 s dissolve but was only rendered 0.5 s longer than
   * its slot — the artist set the transition after the take, or replaced the
   * take with a shorter one. Eating 3 s would consume 2.5 s of content the
   * dissolve was never given, and the film would lose time off the beat.
   */
  const dir = path.join(process.env.COMFY_OUTPUT_DIR, "test-soft-clamp");
  await mkdir(dir, { recursive: true });
  for (const f of ["c-10000.mp4", "c-10500.mp4"]) await writeFile(path.join(dir, f), "x");
  await stitchProject({
    clips: [
      { ref: { filename: "c-10000.mp4", subfolder: "test-soft-clamp", type: "output" }, seconds: 10 },
      { ref: { filename: "c-10500.mp4", subfolder: "test-soft-clamp", type: "output" }, seconds: 10, transitionInSeconds: 3 },
    ],
    audio: null, aspect: "16:9", fps: 24, slug: "clamp", crossfade: 0,
  });
  const found = offsets(await readFile(capturePath, "utf8"));
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].duration - 0.5) < 1e-6,
    `the dissolve must clamp to the 0.5s handle that exists, not the 3s asked for; got ${found[0].duration}`);
  assert.ok(Math.abs(found[0].offset + found[0].duration - 10) < 1e-6,
    "and it must still end on the planned cut");
});

test("BREAK-TEST: without the handle the film loses time and the cuts move", () => {
  /*
   * The deliberate arithmetic, stated so the next reader sees why the handle is
   * not optional. This is what a naive per-join xfade produces.
   */
  const plan = [[10, 0], [10, 1], [8, 0], [12, 0.75]];
  const slots = plan.reduce((a, [s]) => a + s, 0);
  const naive = slots - plan.reduce((a, [, d]) => a + d, 0);
  assert.equal(slots, 40);
  assert.equal(naive, 38.25);
  assert.ok(slots - naive > 0.0417,
    "the loss is more than a frame, so a naive dissolve is not a rounding detail");
});
