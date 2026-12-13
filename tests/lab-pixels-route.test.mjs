/**
 * THE TAKE'S PIXELS (`GET /api/lab/runs/[id]/pixels`, Visualize plan, step 3).
 *
 * Through the real pixels server and the real ffmpeg the Cockpit resolves, on
 * synthetic clips whose every frame has its own known brightness
 * (`geq=lum='16+N*8'`):
 *   1. latent slab 0 is pixel frame 0 alone and slab k the mean of frames
 *      8k-7 .. 8k, as LTX's causal VAE decodes them;
 *   2. the atlas holds every frame the decode delivered, as many as the
 *      container's packets;
 *   3. a request writes nothing: the output tree is byte-identical after it,
 *      a 10-bit take included (no proxy is made to read one);
 *   4. the ETag is the output's sha256, and a matching If-None-Match answers
 *      304 without decoding anything;
 *   5. the latent counts are 8,160 / 32,640 / 57,120 through the Lab's own
 *      `labLatentPositions`;
 *   6. two requests for one take share one decode;
 *   7. the route answers 400 for an unknown kind and 404 for a Run it does
 *      not know.
 *
 * Break-tested 2026-09-27, each mutation made and reverted by hand:
 *   - grouping frames 0-7, 8-15 (`Math.floor(frame / 8)`) fails test 1;
 *   - writing the lattice to a cache file beside the output fails test 3;
 *   - an ETag of the Run id fails test 4;
 *   - dropping the in-flight map (a second decode) fails test 6;
 *   - the count `labLatentPositions` delegates to
 *     (`shotClipEffectLatentPositions`) flooring to 16 instead of 32 fails
 *     test 5.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const execFileP = promisify(execFile);
const sharp = (await import("sharp")).default;
const { ffmpegBinary, fileSha256 } = await import("./lab-media-fixtures.mjs");
const { labPixelsResponse, labRunPixels, resetLabPixelsCache } = await import("@/lib/lab/viz/pixels-server");
const { probeLabVideo } = await import("@/lib/lab/lab-media-server");
const { labPixelsGeometry, latentGroupCount } = await import("@/lib/lab/viz/pixels");
const { labLatentPositions } = await import("@/lib/lab/lab-windows");
const route = await import("@/app/api/lab/runs/[id]/pixels/route");

const SUBFOLDER = "video/lab";

async function stepClip(filename, { width = 256, height = 160, frames = 25, pixelFormat = "yuv420p" } = {}) {
  const directory = path.join(process.env.COMFY_OUTPUT_DIR, SUBFOLDER);
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, filename);
  await execFileP(await ffmpegBinary(), [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", `color=black:size=${width}x${height}:rate=24,geq=lum='16+N*8':cb=128:cr=128`,
    "-frames:v", String(frames), "-an",
    /* Near-lossless (High 10 has no lossless mode): each frame keeps its own flat brightness. */
    "-c:v", "libx264", "-preset", "ultrafast", ...(pixelFormat === "yuv420p10le" ? ["-crf", "1"] : ["-qp", "0"]), "-pix_fmt", pixelFormat,
    ...(pixelFormat === "yuv420p10le" ? ["-profile:v", "high10"] : []),
    file,
  ], { timeout: 60_000 });
  return { file, sha256: await fileSha256(file) };
}

function listing(runId, filename, sha256) {
  return {
    runId, mode: "i2v", packageId: "fixture", sourceSha256: "0".repeat(64), prompt: "", seed: 1, parentRunId: null, relation: null, variedKnob: null,
    starred: false, tags: [], note: "", settledAt: null, createdAt: "2026-09-27T00:00:00Z", updatedAt: "2026-09-27T00:00:00Z",
    status: "succeeded", lastError: null, startedAt: null, finishedAt: null,
    output: { ref: { filename, subfolder: SUBFOLDER, type: "output" }, sha256, byteLength: 1, mediaKind: "video" }, memoryPolicy: null,
  };
}

async function tree(root) {
  const entries = [];
  async function walk(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else {
        const stat = await fs.stat(full);
        entries.push(`${path.relative(root, full)} ${stat.size} ${stat.mtimeMs}`);
      }
    }
  }
  await walk(root);
  return entries.sort();
}

test("latent slab 0 is frame 0 alone, and slab k the mean of frames 8k-7 .. 8k", async () => {
  resetLabPixelsCache();
  const runId = "11111111-1111-4111-8111-111111111111";
  const clip = await stepClip("steps-a.mp4");
  const readRun = () => listing(runId, "steps-a.mp4", clip.sha256);
  const meta = await (await labPixelsResponse(runId, "meta", null, { readRun })).json();
  const response = await labPixelsResponse(runId, "lattice", null, { readRun });
  assert.equal(response.status, 200);
  const lattice = new Uint8Array(await response.arrayBuffer());
  const [slabs, gridHeight, gridWidth] = response.headers.get("x-lattice-dims").split(",").map(Number);
  assert.deepEqual([slabs, gridHeight, gridWidth], [4, 5, 8], "25 frames are latent frames 0, 1-8, 9-16, 17-24 on a 256x160 grid");
  const red = meta.frameMeans.map((mean) => mean[0]);
  assert.ok(red[1] - red[0] > 5, `every frame is brighter than the last (${red.slice(0, 3)})`);
  const slabValue = (slab) => lattice[slab * gridHeight * gridWidth * 3 + ((2 * gridWidth + 3) * 3)];
  const mean = (from, to) => red.slice(from, to + 1).reduce((sum, value) => sum + value, 0) / (to - from + 1);
  assert.ok(Math.abs(slabValue(0) - red[0]) <= 0.51, `slab 0 is frame 0 alone: ${slabValue(0)} against ${red[0]}`);
  assert.ok(Math.abs(slabValue(0) - mean(0, 7)) > 10, "and not frames 0-7");
  for (const slab of [1, 2, 3]) {
    const expected = mean(8 * slab - 7, 8 * slab);
    assert.ok(Math.abs(slabValue(slab) - expected) <= 0.51, `slab ${slab} is frames ${8 * slab - 7}-${8 * slab}: ${slabValue(slab)} against ${expected}`);
  }
});

test("the atlas holds every frame the decode delivered, as many as the container's packets", async () => {
  resetLabPixelsCache();
  const runId = "22222222-2222-4222-8222-222222222222";
  const clip = await stepClip("steps-b.mp4", { frames: 33 });
  const readRun = () => listing(runId, "steps-b.mp4", clip.sha256);
  const bundle = await labRunPixels(runId, { readRun });
  const probe = await probeLabVideo(clip.file);
  assert.equal(probe.frames, 33);
  assert.equal(bundle.meta.frames, probe.frames, "the decode delivered every packet's frame");
  assert.equal(bundle.meta.probeFrames, probe.frames);
  assert.equal(bundle.meta.atlas.frames, probe.frames, "one tile per frame");
  assert.equal(bundle.meta.atlas.stride, 1);
  assert.equal(bundle.meta.frameMeans.length, probe.frames);
  assert.equal(bundle.meta.meanAbsDelta[0], null, "frame 0 has no previous frame");
  const image = await sharp(bundle.atlasJpeg).metadata();
  assert.deepEqual([image.format, image.width, image.height], ["jpeg", bundle.meta.atlas.width, bundle.meta.atlas.height]);
  assert.ok(bundle.meta.atlas.columns * bundle.meta.atlas.rows >= probe.frames);
});

test("a request writes nothing, a 10-bit take included", async () => {
  resetLabPixelsCache();
  const runId = "33333333-3333-4333-8333-333333333333";
  const clip = await stepClip("steps-c-10bit.mp4", { pixelFormat: "yuv420p10le", frames: 17 });
  const readRun = () => listing(runId, "steps-c-10bit.mp4", clip.sha256);
  const before = await tree(process.env.COMFY_OUTPUT_DIR);
  for (const kind of ["meta", "lattice", "atlas"]) assert.equal((await labPixelsResponse(runId, kind, null, { readRun })).status, 200, kind);
  assert.deepEqual(await tree(process.env.COMFY_OUTPUT_DIR), before, "the output tree is unchanged: no proxy, no cache file");
  assert.equal(await fileSha256(clip.file), clip.sha256);
});

test("the ETag is the output's sha256, and a matching If-None-Match answers 304 without decoding", async () => {
  resetLabPixelsCache();
  const runId = "44444444-4444-4444-8444-444444444444";
  const clip = await stepClip("steps-d.mp4", { frames: 9 });
  const readRun = () => listing(runId, "steps-d.mp4", clip.sha256);
  const fresh = await labPixelsResponse(runId, "meta", null, { readRun });
  assert.equal(fresh.headers.get("etag"), `"${clip.sha256}"`);
  assert.match(fresh.headers.get("cache-control"), /immutable/);
  resetLabPixelsCache();
  const refuse = async () => { throw new Error("a 304 must not decode"); };
  const cached = await labPixelsResponse(runId, "lattice", `"${clip.sha256}"`, { readRun, probe: refuse });
  assert.equal(cached.status, 304);
  const stale = await labPixelsResponse(runId, "meta", `"${"0".repeat(64)}"`, { readRun });
  assert.equal(stale.status, 200, "another digest is decoded afresh");
});

test("the latent counts are 8,160 / 32,640 / 57,120 through the Lab's own labLatentPositions", () => {
  const house = labPixelsGeometry(1920, 1088);
  assert.deepEqual([house.gridWidth, house.gridHeight, house.decodeWidth, house.decodeHeight], [60, 34, 480, 272]);
  assert.equal(house.gridWidth * house.gridHeight * latentGroupCount(121), 32_640);
  assert.equal(labLatentPositions({ width: 1920, height: 1088, frames: 121 }, 1088), 32_640);
  assert.equal(labLatentPositions({ width: 960, height: 544, frames: 121 }, 544), 8_160, "stage 1 at half size");
  const window = labPixelsGeometry(3840, 2176);
  assert.deepEqual([window.gridWidth, window.gridHeight], [120, 68]);
  assert.equal(window.gridWidth * window.gridHeight * latentGroupCount(49), 57_120);
  assert.equal(labLatentPositions({ width: 3840, height: 2176, frames: 49 }, 2176), 57_120, "one watched 4K window");
});

test("two requests for one take share one decode", async () => {
  resetLabPixelsCache();
  const runId = "55555555-5555-4555-8555-555555555555";
  const clip = await stepClip("steps-e.mp4", { frames: 9 });
  const readRun = () => listing(runId, "steps-e.mp4", clip.sha256);
  let probes = 0;
  const probe = async (file) => { probes += 1; return probeLabVideo(file); };
  const [first, second] = await Promise.all([labRunPixels(runId, { readRun, probe }), labRunPixels(runId, { readRun, probe })]);
  assert.equal(probes, 1);
  assert.equal(first, second);
  await labRunPixels(runId, { readRun, probe });
  assert.equal(probes, 1, "and the result is kept");
});

test("the route answers 400 for an unknown kind and 404 for a Run it does not know", async () => {
  const context = { params: Promise.resolve({ id: "66666666-6666-4666-8666-666666666666" }) };
  const request = (kind) => Object.assign(new Request(`http://cockpit.test/api/lab/runs/x/pixels?kind=${kind}`), { nextUrl: new URL(`http://cockpit.test/api/lab/runs/x/pixels?kind=${kind}`) });
  assert.equal((await route.GET(request("frames"), context)).status, 400);
  assert.equal((await route.GET(request("meta"), context)).status, 404);
});
