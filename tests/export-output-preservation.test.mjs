import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { resolveFfmpeg, refToPath, stitchProject } from "@/lib/comfy/ffmpeg";

test("repeated CPU stitches keep distinct masters and preserve the previous file", async () => {
  const source = { filename: "tiny-export-source.mp4", subfolder: "", type: "output" };
  const ffmpeg = await resolveFfmpeg();
  await promisify(execFile)(ffmpeg, [
    "-f", "lavfi", "-i", "color=c=red:s=32x32:r=24:d=0.125",
    "-c:v", "libx264", "-threads", "1", "-pix_fmt", "yuv420p",
    path.join(process.env.COMFY_OUTPUT_DIR, source.filename),
  ]);
  const input = { clips: [{ ref: source, seconds: null }], audio: null, aspect: "16:9", fps: 24, slug: "preserve-master" };
  const first = await stitchProject(input);
  const original = await readFile(refToPath(first.ref));
  const second = await stitchProject(input);
  assert.notDeepEqual(second.ref, first.ref, "a repeat export must not reuse its predecessor's path");
  assert.deepEqual(await readFile(refToPath(first.ref)), original, "the previous recorded master remains byte-identical");
  assert.ok((await readFile(refToPath(second.ref))).length > 0);
  await assert.rejects(stitchProject({ ...input, exportId: "../older-export" }), /Invalid export identity/);
});
