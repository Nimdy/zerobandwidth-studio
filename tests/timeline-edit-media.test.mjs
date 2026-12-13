import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { createWholeTakeTimelineEdit } from "@/lib/projects/timeline-edit";

const execFileP = promisify(execFile), RUN = "11111111-1111-4111-8111-111111111111";
async function clip(name, options = []) {
  const ref = { filename: `${name}.mp4`, subfolder: "timeline-probe", type: "output" };
  await fs.mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=24000/1001", "-frames:v", "12", ...options, "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", "-movflags", "+faststart", refToPath(ref)], { timeout: 30000 });
  return ref;
}

test("timeline probe verifies decoded frame count and rational CFR against exact source bytes", async () => {
  const ref = await clip("fractional-cfr");
  const api = await import("@/lib/projects/timeline-edit-media");
  const source = await api.probeTimelineEditSource(ref, RUN);
  const bytes = await fs.readFile(refToPath(ref));
  assert.deepEqual(source, { ref, clipRunId: RUN, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, frameCount: 12, fpsNumerator: 24000, fpsDenominator: 1001 });
  await assert.doesNotReject(api.verifyTimelineEditSource(createWholeTakeTimelineEdit(source, 24)));
});

test("timeline probe rejects variable frame timestamps rather than trusting the stream's nominal rate", async () => {
  const ref = await clip("variable-timing", ["-vf", "setpts=if(gte(N\\,6)\\,PTS+0.1/TB\\,PTS)", "-fps_mode", "vfr"]);
  const api = await import("@/lib/projects/timeline-edit-media");
  await assert.rejects(api.probeTimelineEditSource(ref, null), /Variable-frame-rate/);
});

test("timeline probe refuses a nonzero video start instead of hiding its source clock offset", async () => {
  const ref = await clip("offset-source-clock", ["-output_ts_offset", "1.25"]);
  const { stderr } = await execFileP(await resolveFfmpeg(), ["-hide_banner", "-copyts", "-threads", "2", "-i", refToPath(ref),
    "-map", "0:v:0", "-vf", "showinfo", "-filter_threads", "1", "-an", "-vsync", "0", "-threads", "2", "-f", "null", "-"], { timeout: 30000 });
  assert.match(stderr, /n:\s*0\s+pts:\s*[1-9]\d*\s+pts_time:1\.25\s/,
    "the actual encoded fixture must retain its nonzero source timestamp");
  const api = await import("@/lib/projects/timeline-edit-media");
  await assert.rejects(api.probeTimelineEditSource(ref, null), /starts at a nonzero timestamp.*Normalize.*zero/i);
});

test("timeline verification refuses changed source bytes even when decoded timing stays identical", async () => {
  const ref = await clip("replaced-bytes");
  const api = await import("@/lib/projects/timeline-edit-media");
  const source = await api.probeTimelineEditSource(ref, null);
  assert.equal(source.clipRunId, null, "a legacy take never acquires a fabricated Run");
  await fs.appendFile(refToPath(ref), "changed after verification");
  await assert.rejects(api.verifyTimelineEditSource(createWholeTakeTimelineEdit(source, 24)), /no longer matches/);
});

test("timeline probe refuses a source replaced after the exact decode copy was created", async t => {
  const ref = await clip("changed-during-probe");
  const api = await import("@/lib/projects/timeline-edit-media");
  const originalWrite = fs.writeFile.bind(fs);
  let copyPath = null;
  t.mock.method(fs, "writeFile", async (file, ...args) => {
    const result = await originalWrite(file, ...args);
    if (String(file).endsWith("/source-media")) {
      copyPath = String(file);
      await fs.appendFile(refToPath(ref), "concurrent replacement");
    }
    return result;
  });
  await assert.rejects(api.probeTimelineEditSource(ref, RUN), /changed while timeline metadata/);
  assert.ok(copyPath, "the real exact-copy/decode seam was reached");
  await assert.rejects(fs.access(path.dirname(copyPath)), /ENOENT/, "failed probes remove their private media copy");
});

test("timeline probe refuses missing, undecodable and symlinked sources", async () => {
  const api = await import("@/lib/projects/timeline-edit-media");
  const ref = { filename: "missing.mp4", subfolder: "timeline-probe", type: "output" };
  await assert.rejects(api.probeTimelineEditSource(ref, null), /unavailable/);
  const bad = { ...ref, filename: "not-video.mp4" };
  await fs.mkdir(path.dirname(refToPath(bad)), { recursive: true }); await fs.writeFile(refToPath(bad), "not video");
  await assert.rejects(api.probeTimelineEditSource(bad, null), /fully decoded/);
  const actual = await clip("symlink-target");
  const alias = { ...ref, filename: "symlink.mp4" }; await fs.symlink(refToPath(actual), refToPath(alias));
  await assert.rejects(api.probeTimelineEditSource(alias, null), /non-symlink/);
});

for (const field of ["sha256", "byteLength", "frameCount", "fpsNumerator", "fpsDenominator"]) {
  test(`timeline verification rejects forged ${field} metadata`, async () => {
    const ref = await clip(`forged-${field}`);
    const api = await import("@/lib/projects/timeline-edit-media");
    const source = { ...await api.probeTimelineEditSource(ref, RUN) };
    source[field] = field === "sha256" ? "f".repeat(64) : source[field] + 1;
    await assert.rejects(api.verifyTimelineEditSource(createWholeTakeTimelineEdit(source, 24)), /no longer matches/);
  });
}
