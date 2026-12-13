/**
 * DID A REPRODUCED CLIP REPRODUCE? Measured frame by frame (lab plan step 5).
 *
 * Two clip files are never byte-identical (SaveVideo embeds each Run's own
 * graph in the container), so `compareLabClips` decodes every frame of both
 * with ffmpeg and compares them in lockstep, and compares the decoded audio by
 * digest. Held here against real encoded clips that ffmpeg writes into the
 * test's own ComfyUI output folder: the same pixels in different containers
 * read identical, a moved colour is counted in every frame, and a lost frame
 * shows in the count rather than being hidden by the lockstep.
 *
 * Break-tested 2026-09-26: reporting only the bytes the lockstep compared
 * (instead of each stream's own total) hides the lost frames and fails here;
 * restored.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const execFileP = promisify(execFile);
const { compareLabClips } = await import("@/lib/lab/lab-reproduction-server");
const { resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");

async function clip(name, { color, frames, comment }) {
  const bin = await resolveFfmpeg();
  const subfolder = "video/lab/compare-test";
  const directory = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await mkdir(directory, { recursive: true });
  await execFileP(bin, [
    "-v", "error", "-y",
    "-f", "lavfi", "-i", `color=c=${color}:s=64x48:r=24:d=${frames / 24}`,
    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=0.5",
    "-frames:v", String(frames), "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p",
    "-c:a", "aac", "-shortest", "-metadata", `comment=${comment}`,
    path.join(directory, name),
  ]);
  return { filename: name, subfolder, type: "output" };
}

test("a reproduced clip is compared frame by frame: identical pixels read identical, a moved pixel or a lost frame is counted", async () => {
  const a = await clip("a.mp4", { color: "red", frames: 12, comment: "run-a" });
  const b = await clip("b.mp4", { color: "red", frames: 12, comment: "run-b" });
  const c = await clip("c.mp4", { color: "blue", frames: 12, comment: "run-c" });
  const d = await clip("d.mp4", { color: "red", frames: 8, comment: "run-d" });

  const same = await compareLabClips(a, b);
  assert.equal(same.comparison.max, 0, "the same pixels in different containers");
  assert.equal(same.comparison.differingFrames, 0);
  assert.equal(same.comparison.bytesA, same.comparison.bytesB);
  assert.equal(same.comparison.bytesA / same.frameBytes, 12);
  assert.equal(same.audioIdentical, true);

  const moved = await compareLabClips(a, c);
  assert.ok(moved.comparison.max > 100, `red against blue moves a channel by more than 100 levels (${moved.comparison.max})`);
  assert.equal(moved.comparison.differingFrames, 12);

  const shorter = await compareLabClips(a, d);
  assert.equal(shorter.comparison.bytesA / shorter.frameBytes, 12);
  assert.equal(shorter.comparison.bytesB / shorter.frameBytes, 8, "a lost frame shows in the count, not hidden by the lockstep");
  assert.equal(shorter.comparison.max, 0, "the frames both have are the same");
});
