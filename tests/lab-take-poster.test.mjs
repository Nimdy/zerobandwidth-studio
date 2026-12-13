/**
 * A TAKE'S POSTER IS A DERIVED VIEW OF ITS OWN OUTPUT, AND IT COSTS LITTLE.
 *
 * Real ffmpeg on real synthetic takes (each frame its own flat brightness,
 * `geq=lum='16+N*8'`, lossless) through the real route: the sprite's nine
 * cells are frames round(k·(N−1)/8), 9·w wide, a portrait take letterboxed; a
 * still is one cell; the cache sits beside the database, never in ComfyUI's
 * tree; a 10-bit take is decoded from its own bytes, which are untouched, and
 * no proxy is written; no Location. With ffmpeg, the hash and the files
 * injected: a second request decodes nothing, a 304 reads no file, two
 * requests make one decode, five make at most two at once, an abandoned job
 * never starts, a changed file is 409 and a gone one 410 (200 from a cache).
 *
 * Break-tests: raise the cap to 5 (test 7 goes red); decode through
 * labRunPlayable (test 11 goes red: a .proxy.mp4 appears beside the take);
 * hash the take before taking a slot (8 and 8b go red: forty abandoned
 * requests hashed forty files, review 2026-09-28).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const execFileP = promisify(execFile);
const sharp = (await import("sharp")).default;
const { ffmpegBinary, fileSha256 } = await import("./lab-media-fixtures.mjs");
const { cockpitDb } = await import("@/lib/server/sqlite");
const poster = await import("@/lib/lab/lab-poster-server");
const route = await import("@/app/api/lab/runs/[id]/poster/route");

const SUBFOLDER = "video/lab-posters-test";

async function stepClip(filename, { width = 192, height = 108, frames = 21, pixelFormat = "yuv420p" } = {}) {
  const directory = path.join(process.env.COMFY_OUTPUT_DIR, SUBFOLDER);
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, filename);
  await execFileP(await ffmpegBinary(), [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", `color=black:size=${width}x${height}:rate=24,geq=lum='16+N*8':cb=128:cr=128`,
    "-frames:v", String(frames), "-an",
    /* Lossless where x264 allows it; High 10 (a 10-bit take, as the x2 upscaler saves one) is not a lossless profile. */
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", pixelFormat, ...(pixelFormat === "yuv420p10le" ? ["-profile:v", "high10", "-crf", "12"] : ["-qp", "0"]),
    file,
  ], { timeout: 60_000 });
  return { ref: { filename, subfolder: SUBFOLDER, type: "output" }, file, sha256: await fileSha256(file) };
}

function seedRun(output, { mediaKind = "video", status = "succeeded" } = {}) {
  const runId = randomUUID();
  const at = new Date().toISOString();
  const db = cockpitDb();
  db.prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
    VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, '{}', '{}', ?, ?)`).run(runId, runId, at, at);
  db.prepare("UPDATE cockpit_jobs SET status = ?, result_json = ?, started_at = ?, finished_at = ? WHERE id = ?")
    .run(status, JSON.stringify(output ? { workflowPackageOutput: { ref: output.ref, sha256: output.sha256, byteLength: 1, mediaKind } } : {}), at, at, runId);
  db.prepare(`INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at) VALUES (?, ?, 'fixture', ?, 'fixture', 1, ?, ?)`)
    .run(runId, mediaKind === "video" ? "i2v" : "image", "0".repeat(64), at, at);
  return runId;
}

const get = (runId, query = "w=320", headers = {}) => route.GET(new Request(`http://localhost/api/lab/runs/${runId}/poster?${query}`, { headers }), { params: Promise.resolve({ id: runId }) });

/** The mean grey of a cell's middle, and of its left edge. */
async function cells(bytes, count) {
  const { data, info } = await sharp(Buffer.from(bytes)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const cellWidth = info.width / count;
  const at = (x, y) => data[(y * info.width + x) * info.channels];
  return Array.from({ length: count }, (_, k) => ({ middle: at(Math.floor(k * cellWidth + cellWidth / 2), Math.floor(info.height / 2)), edge: at(Math.floor(k * cellWidth + 2), Math.floor(info.height / 2)) }));
}
/* geq lum 16+N*8 (limited range) decodes to about N*8*255/219 in full-range RGB. */
const greyOf = (frame) => Math.round((frame * 8 * 255) / 219);

test("1. a clip is one sprite of nine cells, frames round(k·(N−1)/8), 9·w wide; a portrait take is letterboxed", async () => {
  poster.resetLabPosterGate();
  const clip = await stepClip("steps-21.mp4");
  const runId = seedRun(clip);
  const response = await get(runId, "w=320");
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.equal(response.headers.get("x-lab-poster-cells"), "9");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const meta = await sharp(Buffer.from(bytes)).metadata();
  assert.deepEqual([meta.width, meta.height], [9 * 320, 180]);
  assert.deepEqual(poster.labPosterFrameIndices(21), [0, 3, 5, 8, 10, 13, 15, 18, 20]);
  const greys = (await cells(bytes, 9)).map((cell) => cell.middle);
  poster.labPosterFrameIndices(21).forEach((frame, k) => assert.ok(Math.abs(greys[k] - greyOf(frame)) <= 6, `cell ${k} is frame ${frame}: grey ${greys[k]}, expected about ${greyOf(frame)}`));
  assert.ok(greys[0] < 10 && greys[8] > 170, "cell 0 is the first frame and cell 8 the last");

  const portrait = await stepClip("portrait.mp4", { width: 108, height: 192, frames: 9 });
  const portraitBytes = new Uint8Array(await (await get(seedRun(portrait))).arrayBuffer());
  const portraitCells = await cells(portraitBytes, 9);
  assert.ok(portraitCells[8].middle > 50 && portraitCells[8].edge < 8, "letterboxed: black at the cell's edge, the picture in its middle");
});

test("2. a still is one cell at its own shape, no wider than asked", async () => {
  poster.resetLabPosterGate();
  const directory = path.join(process.env.COMFY_OUTPUT_DIR, "lab");
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, `still-${randomUUID()}.png`);
  await sharp({ create: { width: 1000, height: 1500, channels: 3, background: { r: 200, g: 40, b: 40 } } }).png().toFile(file);
  const runId = seedRun({ ref: { filename: path.basename(file), subfolder: "lab", type: "output" }, sha256: await fileSha256(file) }, { mediaKind: "image" });
  const response = await get(runId, "w=640");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-lab-poster-cells"), "1");
  const meta = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height], [640, 960]);
});

test("3. the cache lives beside the database, never under ComfyUI's output or input tree", async () => {
  assert.equal(poster.labPosterCacheDir(), path.join(path.dirname(process.env.COCKPIT_DB_PATH), "cache", "lab-posters"));
  const names = await fs.readdir(poster.labPosterCacheDir(), { recursive: true });
  assert.ok(names.some((name) => name.endsWith(".p1.clip.w320.webp")), names.join(", "));
  assert.ok(!(await fs.readdir(process.env.COMFY_OUTPUT_DIR, { recursive: true })).some((name) => name.endsWith(".webp")), "nothing written into the output tree");
  const previous = process.env.LAB_POSTER_CACHE_DIR;
  try {
    for (const inside of [path.join(process.env.COMFY_OUTPUT_DIR, "posters"), process.env.COMFY_INPUT_DIR]) {
      process.env.LAB_POSTER_CACHE_DIR = inside;
      assert.throws(() => poster.labPosterCacheDir(), /may not live under ComfyUI's tree/);
    }
  } finally {
    if (previous === undefined) delete process.env.LAB_POSTER_CACHE_DIR;
    else process.env.LAB_POSTER_CACHE_DIR = previous;
  }
});

/* ── the rest with ffmpeg, the hash and the files injected ─────────────────── */

const SHA = (index) => index.toString(16).padStart(64, "a");
function fakeRun(index, fields = {}) {
  return {
    runId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, mode: "i2v", packageId: "p", status: "succeeded",
    output: { ref: { filename: `take-${index}.mp4`, subfolder: "video/lab", type: "output" }, sha256: SHA(index), byteLength: 1, mediaKind: "video" }, ...fields,
  };
}
function fakes({ runs, delay = 5, hashes = {} } = {}) {
  const calls = { ffmpeg: 0, readFile: 0, hash: 0, active: 0, most: 0, started: [] };
  const cache = new Map();
  const byId = new Map(runs.map((run) => [run.runId, run]));
  const overrides = {
    readRun: (runId) => byId.get(runId) ?? null,
    hashFile: async (file) => { calls.hash += 1; return file in hashes ? hashes[file] : SHA(Number(/take-(\d+)/.exec(file)[1])); },
    probe: async () => ({ frames: 121 }),
    ffmpeg: async (args) => {
      calls.ffmpeg += 1;
      calls.active += 1;
      calls.most = Math.max(calls.most, calls.active);
      calls.started.push(args[args.indexOf("-i") + 1]);
      await new Promise((resolve) => setTimeout(resolve, delay));
      calls.active -= 1;
      return Buffer.alloc(320 * 180 * 3 * 9, 7);
    },
    encodeSprite: async () => Buffer.from("SPRITE"),
    encodeStill: async () => Buffer.from("STILL"),
    readFile: async (file) => { calls.readFile += 1; return cache.get(file) ?? null; },
    writeAtomic: async (file, bytes) => { cache.set(file, bytes); return bytes; },
    cacheDir: () => "/sandbox/cache/lab-posters",
    resolvePath: (ref) => `/sandbox/out/${ref.filename}`,
  };
  return { overrides, calls, cache };
}
const ask = (overrides, runId, extra = {}) => poster.labPosterResponse({ runId, width: "320", ifNoneMatch: null, ...extra }, overrides);

test("4–5. a second request decodes nothing, and a matching ETag is a 304 that reads no file", async () => {
  poster.resetLabPosterGate();
  const run = fakeRun(1);
  const { overrides, calls } = fakes({ runs: [run] });
  const first = await ask(overrides, run.runId);
  assert.equal(first.status, 200);
  assert.equal(await first.text(), "SPRITE");
  const etag = first.headers.get("etag");
  assert.equal(etag, `"${SHA(1)}.p1.clip.w320"`);
  assert.equal(first.headers.get("cache-control"), "private, max-age=31536000, immutable");
  assert.equal((await ask(overrides, run.runId)).status, 200);
  assert.equal(calls.ffmpeg, 1, "the second request came from the cache");
  const readsBefore = calls.readFile;
  const hashesBefore = calls.hash;
  const notModified = await ask(overrides, run.runId, { ifNoneMatch: etag });
  assert.equal(notModified.status, 304);
  assert.deepEqual([calls.readFile, calls.hash, calls.ffmpeg], [readsBefore, hashesBefore, 1], "no file read, no hash, no decode");
  assert.equal((await ask(overrides, run.runId, { ifNoneMatch: `W/${etag}, "other"` })).status, 304);
});

test("6. two concurrent requests for one poster make one decode", async () => {
  poster.resetLabPosterGate();
  const run = fakeRun(2);
  const { overrides, calls } = fakes({ runs: [run], delay: 30 });
  const [a, b] = await Promise.all([ask(overrides, run.runId), ask(overrides, run.runId)]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.equal(calls.ffmpeg, 1);
});

test("7. five posters asked at once decode at most two at a time", async () => {
  poster.resetLabPosterGate();
  const runs = [3, 4, 5, 6, 7].map((index) => fakeRun(index));
  const { overrides, calls } = fakes({ runs, delay: 40 });
  const answers = await Promise.all(runs.map((run) => ask(overrides, run.runId)));
  assert.deepEqual(answers.map((answer) => answer.status), [200, 200, 200, 200, 200]);
  assert.equal(calls.ffmpeg, 5);
  assert.equal(calls.most, 2, `at most ${poster.LAB_POSTER_MAX_DECODES} decodes at once (saw ${calls.most})`);
});

test("8. a queued poster whose request has gone is dropped before it starts", async () => {
  poster.resetLabPosterGate();
  const runs = [8, 9, 10].map((index) => fakeRun(index));
  const { overrides, calls } = fakes({ runs, delay: 40 });
  const gone = new AbortController();
  const answers = Promise.all([ask(overrides, runs[0].runId), ask(overrides, runs[1].runId), ask(overrides, runs[2].runId, { signal: gone.signal })]);
  gone.abort();
  const [first, second, third] = await answers;
  assert.deepEqual([first.status, second.status, third.status], [200, 200, 499]);
  assert.deepEqual(calls.started, ["/sandbox/out/take-8.mp4", "/sandbox/out/take-9.mp4"], "the abandoned third never reached ffmpeg");
  assert.equal(calls.hash, 2, "nor was its file read to be hashed");
});

test("8b. forty cold posters abandoned at once (a fast scroll) read and hash no file and decode nothing", async () => {
  poster.resetLabPosterGate();
  const runs = Array.from({ length: 40 }, (_, index) => fakeRun(100 + index));
  const { overrides, calls } = fakes({ runs, delay: 40 });
  const answers = runs.map((run) => {
    const gone = new AbortController();
    const answer = ask(overrides, run.runId, { signal: gone.signal });
    gone.abort();
    return answer;
  });
  const statuses = new Set((await Promise.all(answers)).map((answer) => answer.status));
  assert.deepEqual([...statuses], [499]);
  assert.deepEqual([calls.hash, calls.ffmpeg], [0, 0], `hashed ${calls.hash}, decoded ${calls.ffmpeg}: an abandoned request reads nothing`);
});

test("8c. a still is also drawn at 1280 (the inspector's, from disk); a clip is not", async () => {
  poster.resetLabPosterGate();
  const still = fakeRun(140, { mode: "image", output: { ref: { filename: "take-140.png", subfolder: "lab", type: "output" }, sha256: SHA(140), byteLength: 1, mediaKind: "image" } });
  const clip = fakeRun(141);
  const widths = [];
  const { overrides } = fakes({ runs: [still, clip] });
  const answer = await ask({ ...overrides, encodeStill: async (_file, width) => { widths.push(width); return Buffer.from("STILL"); } }, still.runId, { width: "1280" });
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("etag"), `"${SHA(140)}.p1.still.w1280"`);
  assert.deepEqual(widths, [1280]);
  const refused = await ask(overrides, clip.runId, { width: "1280" });
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).error, "w=1280 is a still's; a clip's poster is 320 or 640 wide.");
});

test("9–10. a changed file is 409; a gone one is 410 with no cache and 200 from one", async () => {
  poster.resetLabPosterGate();
  const changed = fakeRun(11);
  const gone = fakeRun(12);
  const { overrides, cache } = fakes({ runs: [changed, gone], hashes: { "/sandbox/out/take-11.mp4": "f".repeat(64), "/sandbox/out/take-12.mp4": null } });
  const mismatch = await ask(overrides, changed.runId);
  assert.equal(mismatch.status, 409);
  assert.equal((await mismatch.json()).error, "The file no longer matches its receipt, so no poster is drawn from it.");
  const missing = await ask(overrides, gone.runId);
  assert.equal(missing.status, 410);
  assert.equal((await missing.json()).error, "The take's file is gone; its receipt keeps its SHA-256.");
  cache.set(`/sandbox/cache/lab-posters/${SHA(12).slice(0, 2)}/${SHA(12)}.p1.clip.w320.webp`, Buffer.from("KEPT"));
  const kept = await ask(overrides, gone.runId);
  assert.equal(kept.status, 200);
  assert.equal(await kept.text(), "KEPT", "a poster made while the file was there is still served");
  const unfinished = fakeRun(13, { status: "running", output: null });
  const failed = fakeRun(14, { status: "failed", output: null });
  const refusals = fakes({ runs: [unfinished, failed] });
  assert.equal((await ask(refusals.overrides, unfinished.runId)).status, 409);
  assert.equal((await ask(refusals.overrides, failed.runId)).status, 404);
  assert.equal((await ask(refusals.overrides, fakeRun(15).runId)).status, 404, "no such Run");
  assert.equal((await ask(refusals.overrides, failed.runId, { width: "500" })).status, 400);
});

test("11–13. a 10-bit take is decoded from its own bytes, which stay as they were, and no proxy is written; no Location; a bad id is 400", async () => {
  poster.resetLabPosterGate();
  const clip = await stepClip("ten-bit.mp4", { pixelFormat: "yuv420p10le", frames: 17 });
  const before = await fs.stat(clip.file);
  const runId = seedRun(clip);
  const response = await get(runId, "w=640");
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get("location"), null, "no redirect: the tunnel never sees a Location");
  const meta = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height], [9 * 640, 360]);
  const after = await fs.stat(clip.file);
  assert.equal(await fileSha256(clip.file), clip.sha256, "the take's bytes are unchanged");
  assert.equal(after.mtimeMs, before.mtimeMs, "and its mtime");
  const siblings = await fs.readdir(path.dirname(clip.file));
  assert.deepEqual(siblings.filter((name) => name.includes("proxy")), [], "no .proxy.mp4 was written");
  assert.equal(existsSync(path.join(path.dirname(clip.file), "ten-bit.proxy.mp4")), false);
  const bad = await get("not-a-run-id");
  assert.equal(bad.status, 400);
});
