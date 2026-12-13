/**
 * THE DECODED-PLANES DIGEST SEES PIXELS, NOT CONTAINERS (Visualize v2 C4,
 * 2026-09-27).
 *
 * The Prism's parity gate asks whether a tapped take decodes to exactly the
 * pixels of its untapped twin. Two Lab clips never share a file SHA (SaveVideo
 * writes each Run's own graph into the container), so the gate compares
 * `decodedPlanesSha256` (lib/lab/lab-decoded-planes-server.ts) instead. Held
 * here against real clips the real ffmpeg writes:
 *
 *  - the same packets in two different containers (MP4 and Matroska, and an MP4
 *    with other metadata) give the SAME video digest and DIFFERENT file SHAs,
 *    and the two MP4s the same audio digest too;
 *  - a finding worth keeping: MP4 and Matroska do NOT give the same decoded
 *    audio from the same AAC packets. The MP4 edit list trims the encoder's
 *    priming samples and the Matroska copy decodes 512 more stereo frames, so
 *    an audio digest compares takes written by the same muxer (every Lab take
 *    is SaveVideo's MP4), never across containers;
 *  - the same picture encoded differently gives a different video digest;
 *  - the digest is over the decoder's own pixel format, whole frames of it:
 *    8-bit 4:2:0 and 10-bit 4:2:0 each count exactly their frames;
 *  - a clip without audio says so, and a missing file is refused by name.
 *
 * Break-tested 2026-09-27: hashing the file's bytes instead of the decode
 * fails the first test (the two containers then differ); forcing
 * `-pix_fmt rgb24` onto the decode fails the third (the bytes no longer divide
 * into the stream's own frames, so the frame count is null); restored.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { writeClip } from "./lab-media-fixtures.mjs";

const execFileP = promisify(execFile);
const { decodedMediaDigest, decodedFrameBytes, parseStreamBanner, DecodedPlanesError } = await import("@/lib/lab/lab-decoded-planes-server");
const { resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");

const fileSha = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");

async function remux(from, to, extra = []) {
  await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-y", "-i", from, "-map", "0", "-c", "copy", ...extra, to], { timeout: 60_000 });
  return to;
}

test("the same frames in two containers give the same video digest and different file SHAs; audio compares within one muxer", async () => {
  const original = await writeClip({ subfolder: "video/lab/c4", filename: "a.mp4", frames: 25, audio: true });
  const directory = path.dirname(original.path);
  const matroska = await remux(original.path, path.join(directory, "a.mkv"));
  const tagged = await remux(original.path, path.join(directory, "a-tagged.mp4"), ["-metadata", "comment=another Run's graph"]);

  const [a, b, c] = await Promise.all([original.path, matroska, tagged].map((file) => decodedMediaDigest(file)));
  const shas = await Promise.all([original.path, matroska, tagged].map(fileSha));
  assert.equal(new Set(shas).size, 3, "three different files");
  assert.equal(a.video.sha256, b.video.sha256, "MP4 and Matroska decode to the same planes");
  assert.equal(a.video.sha256, c.video.sha256, "metadata is not pixels");
  assert.ok(a.audio, "the clip has audio");
  assert.equal(a.audio.sha256, c.audio.sha256, "two MP4s of the same packets decode to the same audio");
  assert.notEqual(a.audio.sha256, b.audio.sha256, "Matroska keeps the AAC priming the MP4 edit list trims");
  assert.equal(b.audio.bytes - a.audio.bytes, 512 * 2 * 4, "exactly 512 stereo float frames more");
  assert.equal(a.audio.sampleFormat, "fltp", "AAC decodes to planar float");
  assert.equal(a.audio.pcm, "pcm_f32le", "written as packed f32le: a reorder, not a conversion");
  assert.match(a.decoder, /^ffmpeg version /);
  assert.ok(!shas.includes(a.video.sha256), "the digest is not a file SHA");
});

test("the same picture encoded differently gives a different video digest", async () => {
  const original = await writeClip({ subfolder: "video/lab/c4", filename: "b.mp4", frames: 12, audio: false });
  const recoded = path.join(path.dirname(original.path), "b-crf40.mp4");
  await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-y", "-i", original.path, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "40", "-pix_fmt", "yuv420p", recoded], { timeout: 60_000 });
  const [a, b] = await Promise.all([decodedMediaDigest(original.path), decodedMediaDigest(recoded)]);
  assert.notEqual(a.video.sha256, b.video.sha256);
  assert.equal(a.video.frames, 12);
  assert.equal(b.video.frames, 12, "the same frame count, different pixels");
  assert.equal(a.audio, null, "no audio stream, no audio digest");
});

test("the digest is over whole frames in the decoder's own pixel format, 8-bit and 10-bit alike", async () => {
  const eight = await writeClip({ subfolder: "video/lab/c4", filename: "c8.mp4", width: 256, height: 144, frames: 25, audio: false });
  const ten = await writeClip({ subfolder: "video/lab/c4", filename: "c10.mp4", width: 256, height: 144, frames: 17, audio: false, pixelFormat: "yuv420p10le" });
  const a = await decodedMediaDigest(eight.path);
  const b = await decodedMediaDigest(ten.path);
  assert.equal(a.video.pixelFormat, "yuv420p");
  assert.equal(a.video.frameBytes, 256 * 144 * 3 / 2);
  assert.equal(a.video.bytes, 25 * a.video.frameBytes);
  assert.equal(a.video.frames, 25);
  assert.equal(b.video.pixelFormat, "yuv420p10le");
  assert.equal(b.video.frameBytes, 256 * 144 * 3, "two bytes a sample at 10 bits");
  assert.equal(b.video.frames, 17);
  /* Recomputed here with a plain pipe, so the module's hash is checked against the decode itself. */
  const { stdout } = await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-i", eight.path, "-map", "0:v:0", "-fps_mode", "passthrough", "-c:v", "rawvideo", "-f", "rawvideo", "-"], { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(createHash("sha256").update(stdout).digest("hex"), a.video.sha256);
});

test("the banner parser, the frame table and the refusals", async () => {
  const facts = parseStreamBanner([
    "  Stream #0:0[0x1](und): Video: h264 (High 10) (avc1 / 0x31637661), yuv420p10le(tv, bt709, progressive), 1920x1088 [SAR 1:1 DAR 30:17], 2466 kb/s, 24 fps, 24 tbr",
    "  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 130 kb/s (default)",
  ].join("\n"));
  assert.deepEqual(facts, { width: 1920, height: 1088, pixelFormat: "yuv420p10le", audioSampleFormat: "fltp", hasAudio: true });
  assert.equal(decodedFrameBytes("yuv420p", 1920, 1088), 1920 * 1088 * 1.5);
  assert.equal(decodedFrameBytes("yuv420p", 3, 3), 9 + 2 * 4, "odd sizes round the chroma planes up");
  assert.equal(decodedFrameBytes("xyz12", 10, 10), null, "an unknown format counts no frames rather than guessing");
  assert.throws(() => parseStreamBanner("  Stream #0:0: Audio: aac, 48000 Hz, stereo, fltp"), DecodedPlanesError);
  await assert.rejects(decodedMediaDigest(path.join(process.env.COMFY_OUTPUT_DIR, "video/lab/c4/missing.mp4")), /The clip is not on disk/);
});
