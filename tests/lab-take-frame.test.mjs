/**
 * "USE THIS FRAME": one frame of a Lab take, saved as a Lab input.
 *
 * Through the real routes, the real ffmpeg the Cockpit resolves, the real
 * input store and a real isolated ledger holding a finished Lab Run whose
 * output is a synthetic take. Each frame of the take has its own flat
 * brightness (`geq=lum='16+N*8'`, lossless), so the saved picture says which
 * frame it is. What is held:
 *
 *   1. the saved PNG is frame N exactly, at full size, and holds the bytes
 *      ffmpeg decodes for that frame (lossless); its origin (Run, frame,
 *      presentation time, the take's digest, the stream format, the decoder
 *      and the conversion) is recorded and listed by GET /api/lab/inputs;
 *   2. a BT.709-tagged take is converted as BT.709, not as ffmpeg's untagged
 *      BT.601 default;
 *   3. a take whose file no longer matches its receipt is refused and nothing
 *      is stored; a frame past the end, a picture Run and a malformed request
 *      are refused by name;
 *   4. the facts route reads the take and writes nothing.
 *
 * Break-tested 2026-09-27, each mutation made by hand, seen red, reverted:
 *   - selecting the neighbouring frame (`select=eq(n,N+1)`): test 1 fails
 *     (the PNG is not frame 5's decode);
 *   - dropping the receipt checks in resolveTake and after the decode: test 3
 *     fails (the changed take's frame is stored);
 *   - forcing `scale=in_color_matrix=bt601` into the filter: test 2 fails.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const execFileP = promisify(execFile);
const sharp = (await import("sharp")).default;
const { ffmpegBinary, fileSha256 } = await import("./lab-media-fixtures.mjs");
const { cockpitDb } = await import("@/lib/server/sqlite");
const inputsRoute = await import("@/app/api/lab/inputs/route");
const framesRoute = await import("@/app/api/lab/runs/[id]/frames/route");

const SUBFOLDER = "video/lab-frames";
const json = (body) => new Request("http://localhost/api/lab/inputs", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

async function stepClip(filename, { width = 192, height = 108, frames = 12, tags = [], source = null } = {}) {
  const directory = path.join(process.env.COMFY_OUTPUT_DIR, SUBFOLDER);
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, filename);
  await execFileP(await ffmpegBinary(), [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", source ?? `color=black:size=${width}x${height}:rate=24,geq=lum='16+N*8':cb=128:cr=128`,
    "-frames:v", String(frames), "-an",
    "-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-pix_fmt", "yuv420p", ...tags,
    file,
  ], { timeout: 60_000 });
  return { ref: { filename, subfolder: SUBFOLDER, type: "output" }, file, sha256: await fileSha256(file) };
}

/** A finished Lab Run in the isolated ledger, whose output is `clip`. */
function seedLabRun(clip, { mediaKind = "video" } = {}) {
  const runId = randomUUID();
  const at = new Date().toISOString();
  const db = cockpitDb();
  /* Admitted as every Workflow Package Run is (the ledger's own insert trigger), then settled. */
  db.prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', 'lab-run', ?, '{}', '{}', ?, ?)`,
  ).run(runId, runId, at, at);
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, started_at = ?, finished_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref: clip.ref, sha256: clip.sha256, byteLength: 1, mediaKind } }), at, at, runId);
  db.prepare(
    `INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, created_at, updated_at)
     VALUES (?, ?, 'fixture', ?, 'fixture', 1, ?, ?)`,
  ).run(runId, mediaKind === "video" ? "t2v" : "image", "0".repeat(64), at, at);
  return runId;
}

async function rawDecode(file, frame, extra = "") {
  const { stdout } = await execFileP(await ffmpegBinary(), [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-i", file, "-map", "0:v:0",
    "-vf", `select=eq(n\\,${frame})${extra}`, "-fps_mode", "passthrough", "-frames:v", "1",
    "-sws_flags", "accurate_rnd+full_chroma_int", "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
  ], { encoding: "buffer", maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
  return stdout;
}

async function storeTree() {
  const root = path.join(process.env.COMFY_OUTPUT_DIR, "lab", "inputs");
  const names = await fs.readdir(root).catch(() => []);
  return names.filter((name) => !name.startsWith(".")).sort();
}

test("the saved frame is frame N exactly, lossless at full size, and its origin is recorded and listed", async () => {
  const clip = await stepClip("steps.mp4");
  const runId = seedLabRun(clip);

  const factsResponse = await framesRoute.GET(new Request(`http://localhost/api/lab/runs/${runId}/frames`), { params: Promise.resolve({ id: runId }) });
  assert.equal(factsResponse.status, 200, await factsResponse.clone().text());
  const { facts } = await factsResponse.json();
  assert.equal(facts.frames, 12);
  assert.equal(facts.fps, 24);
  assert.deepEqual([facts.width, facts.height], [192, 108]);
  assert.equal(facts.takeSha256, clip.sha256);

  const saved = await inputsRoute.POST(json({ fromTakeFrame: { runId, frame: 5 } }));
  assert.equal(saved.status, 200, await saved.clone().text());
  const { input, origin } = await saved.json();
  const pngPath = path.join(process.env.COMFY_OUTPUT_DIR, input.ref.subfolder, input.ref.filename);
  const png = await fs.readFile(pngPath);
  assert.equal(input.sha256, createHash("sha256").update(png).digest("hex"), "named by its own digest");
  assert.match(input.ref.filename, /\.png$/, "a PNG");
  const decoded = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([decoded.info.width, decoded.info.height, decoded.info.channels], [192, 108, 3], "full size, RGB");
  assert.ok(decoded.data.equals(await rawDecode(clip.file, 5)), "the PNG holds ffmpeg's decode of frame 5 byte for byte");
  /* Frame N is flat at Y = 16 + 8N; frames 4 and 6 differ, so this pins the index. */
  const level = (frame) => Math.round(((16 + 8 * frame) - 16) * 255 / 219);
  const centre = decoded.data[(54 * 192 + 96) * 3];
  assert.ok(Math.abs(centre - level(5)) <= 1, `frame 5's brightness (${centre} against ${level(5)})`);
  assert.ok(Math.abs(centre - level(4)) > 3 && Math.abs(centre - level(6)) > 3, "not a neighbouring frame");

  assert.equal(origin.kind, "take-frame");
  assert.equal(origin.runId, runId);
  assert.equal(origin.frame, 5);
  assert.equal(origin.frames, 12);
  assert.ok(Math.abs(origin.ptsSeconds - 5 / 24) < 1e-3, `presentation time read back (${origin.ptsSeconds})`);
  assert.equal(origin.takeSha256, clip.sha256);
  assert.match(origin.streamFormat, /^yuv420p/);
  assert.match(origin.decoder, /ffmpeg version/);
  assert.match(origin.conversion, /select=eq\(n\\,5\)/);

  const listed = await (await inputsRoute.GET(new Request("http://localhost/api/lab/inputs?kind=take-frame"))).json();
  const row = listed.inputs.find((entry) => entry.input.sha256 === input.sha256);
  assert.ok(row, "the saved frame is in the input store's listing");
  assert.equal(row.origin.runId, runId);
  assert.equal(row.origin.frame, 5);
  assert.equal(row.onDisk, true);

  const again = await (await inputsRoute.POST(json({ fromTakeFrame: { runId, frame: 5 } }))).json();
  assert.equal(again.input.sha256, input.sha256, "saving the same frame again is the same input");
  const listedAgain = await (await inputsRoute.GET(new Request("http://localhost/api/lab/inputs?kind=take-frame"))).json();
  assert.equal(listedAgain.inputs.filter((entry) => entry.input.sha256 === input.sha256).length, 1, "and one origin row");
});

test("a BT.709-tagged take is converted as BT.709, not as the untagged default", async () => {
  const clip = await stepClip("tagged.mp4", {
    source: "color=c=0x2a60c8:size=192x108:rate=24",
    frames: 3,
    tags: ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"],
  });
  const runId = seedLabRun(clip);
  const saved = await inputsRoute.POST(json({ fromTakeFrame: { runId, frame: 1 } }));
  assert.equal(saved.status, 200, await saved.clone().text());
  const { input, origin } = await saved.json();
  assert.match(origin.streamFormat, /bt709/, "the stream's tags are recorded");
  const png = await fs.readFile(path.join(process.env.COMFY_OUTPUT_DIR, input.ref.subfolder, input.ref.filename));
  const pixels = (await sharp(png).raw().toBuffer()).subarray(0, 3);
  const as709 = (await rawDecode(clip.file, 1, ",scale=in_color_matrix=bt709:in_range=tv")).subarray(0, 3);
  const as601 = (await rawDecode(clip.file, 1, ",scale=in_color_matrix=bt601:in_range=tv")).subarray(0, 3);
  assert.ok(!as709.equals(as601), "the fixture's colour reads differently under the two matrices");
  assert.deepEqual([...pixels], [...as709], "decoded with the stream's own matrix");
});

test("a take that no longer matches its receipt is refused and nothing is stored; bad frames and requests are refused by name", async () => {
  const clip = await stepClip("changed.mp4");
  const runId = seedLabRun(clip);
  const before = await storeTree();
  /* The file changes after the receipt recorded its digest. */
  await fs.appendFile(clip.file, Buffer.from("tampered"));
  const refused = await inputsRoute.POST(json({ fromTakeFrame: { runId, frame: 2 } }));
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /no longer matches its receipt/);
  assert.deepEqual(await storeTree(), before, "nothing was stored");

  const good = await stepClip("short.mp4", { frames: 4 });
  const goodRun = seedLabRun(good);
  const past = await inputsRoute.POST(json({ fromTakeFrame: { runId: goodRun, frame: 4 } }));
  assert.equal(past.status, 400);
  assert.match((await past.json()).error, /4 frames \(0 to 3\); there is no frame 4/);
  const negative = await inputsRoute.POST(json({ fromTakeFrame: { runId: goodRun, frame: -1 } }));
  assert.equal(negative.status, 400);
  const fractional = await inputsRoute.POST(json({ fromTakeFrame: { runId: goodRun, frame: 1.5 } }));
  assert.equal(fractional.status, 400);
  const extra = await inputsRoute.POST(json({ fromTakeFrame: { runId: goodRun, frame: 1, time: 0.1 } }));
  assert.equal(extra.status, 400, "the frame is an index and nothing else");
  const unknown = await inputsRoute.POST(json({ fromTakeFrame: { runId: randomUUID(), frame: 0 } }));
  assert.equal(unknown.status, 404);

  const still = await stepClip("still-run.mp4", { frames: 1 });
  const pictureRun = seedLabRun(still, { mediaKind: "image" });
  const picture = await inputsRoute.POST(json({ fromTakeFrame: { runId: pictureRun, frame: 0 } }));
  assert.equal(picture.status, 409);
  assert.match((await picture.json()).error, /made a picture, not a take/);
});

test("reading a take's frame facts writes nothing", async () => {
  const clip = await stepClip("facts.mp4");
  const runId = seedLabRun(clip);
  const outputRoot = process.env.COMFY_OUTPUT_DIR;
  const list = async () => {
    const entries = [];
    const walk = async (directory) => {
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) await walk(full);
        else entries.push(`${path.relative(outputRoot, full)} ${(await fs.stat(full)).size}`);
      }
    };
    await walk(outputRoot);
    return entries.sort();
  };
  const before = await list();
  const response = await framesRoute.GET(new Request(`http://localhost/api/lab/runs/${runId}/frames`), { params: Promise.resolve({ id: runId }) });
  assert.equal(response.status, 200);
  assert.deepEqual(await list(), before);
});
