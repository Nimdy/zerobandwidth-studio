/**
 * THE WINDOW CUT AND THE JOIN, ON REAL FFMPEG (2026-09-14). A cut carries
 * exactly its frames and the same span of audio; a join of overlapping windows
 * has exactly the clip's frames at its rate, crossfades across each overlap,
 * and takes the source clip's audio.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileP = promisify(execFile);
const { resolveFfmpeg, refToPath } = await import("@/lib/comfy/ffmpeg");
const MEDIA = await import("@/lib/projects/shot-clip-effect-media");
const { probeTimelineEditSource } = await import("@/lib/projects/timeline-edit-media");
const { planClipEffectWindows } = await import("@/lib/projects/clip-effect-windows");

const FPS = { numerator: 24, denominator: 1 };
const ref = (name) => ({ filename: `${name}.mp4`, subfolder: "clip-effect-media", type: "output" });

async function source(name, frames, color = null) {
  const out = ref(name);
  await fs.mkdir(path.dirname(refToPath(out)), { recursive: true });
  const video = color ? `color=c=${color}:size=64x40:rate=24` : "testsrc2=size=64x40:rate=24";
  await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", video, "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
    "-frames:v", String(frames), "-t", String(frames / 24), "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", refToPath(out)], { timeout: 60000 });
  return out;
}

async function audioSeconds(file) {
  const { stderr } = await execFileP(await resolveFfmpeg(), ["-hide_banner", "-i", refToPath(file), "-map", "0:a:0", "-f", "null", "-"], { timeout: 60000 }).catch((error) => error);
  const matches = [...String(stderr).matchAll(/time=(\d+):(\d+):([\d.]+)/g)];
  const last = matches.at(-1);
  return last ? Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]) : 0;
}

test("a window cut carries exactly its frames at the clip's rate and the same span of audio", async () => {
  const clip = await source("cut-source", 121);
  const window = ref("cut-window");
  await MEDIA.cutClipEffectWindow({ source: clip, startFrame: 40, frames: 49, fps: FPS, output: window });
  const probed = await probeTimelineEditSource(window, null);
  assert.equal(probed.frameCount, 49);
  assert.equal(probed.fpsNumerator / probed.fpsDenominator, 24);
  const audio = await audioSeconds(window);
  assert.ok(Math.abs(audio - 49 / 24) < 0.1, `audio spans the window (${audio}s)`);
});

test("a join of overlapping windows has the clip's exact frames, crossfades across each overlap, and takes the source audio", async () => {
  const clip = await source("join-source", 145);
  const plan = planClipEffectWindows({ totalFrames: 145, windowFrames: 65, overlapFrames: 16 });
  assert.deepEqual(plan.map((w) => w.startFrame), [0, 49, 80]);
  const colors = ["red", "blue", "green"];
  const windows = [];
  for (const entry of plan) windows.push({ video: await source(`join-window-${entry.index}`, entry.frames, colors[entry.index]), startFrame: entry.startFrame, frames: entry.frames });
  const output = ref("joined");
  await MEDIA.joinClipEffectWindows({ windows, totalFrames: 145, fps: FPS, audioSource: clip, output });
  const probed = await probeTimelineEditSource(output, null);
  assert.equal(probed.frameCount, 145);
  const pixel = async (frame) => {
    const { stdout } = await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-i", refToPath(output), "-vf", `select=eq(n\\,${frame}),scale=1:1`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { encoding: "buffer", timeout: 60000 });
    return [...stdout.subarray(0, 3)];
  };
  const [r, g, b] = await pixel(20);
  assert.ok(r > 150 && b < 80, `frame 20 is the first window (red): ${[r, g, b]}`);
  const blueish = await pixel(70);
  assert.ok(blueish[2] > 150 && blueish[0] < 80, `frame 70 is the second window (blue): ${blueish}`);
  const mid = await pixel(57);
  assert.ok(mid[0] > 40 && mid[2] > 40, `frame 57 is mid-crossfade, red into blue: ${mid}`);
  const greenish = await pixel(140);
  assert.ok(greenish[1] > 80 && greenish[0] < 80, `the last frames are the third window (green): ${greenish}`);
  const audio = await audioSeconds(output);
  assert.ok(Math.abs(audio - 145 / 24) < 0.15, `the source clip's audio runs the whole join (${audio}s)`);
  await assert.rejects(MEDIA.joinClipEffectWindows({ windows: [windows[0], { ...windows[1], startFrame: 70 }], totalFrames: 119, fps: FPS, audioSource: clip, output: ref("gap") }), /does not overlap/);
});
