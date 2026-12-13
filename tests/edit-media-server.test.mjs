/**
 * THE EDITOR'S DERIVED MEDIA, MADE FROM THE EXACT BYTES (P6, spec §4.7): peaks of a source's sound, a sprite of its
 * pictures and a proxy with a keyframe every second, answered for a source this project's cut froze, only while its
 * file still hashes to what the cut froze, cached by SHA-256 beside the database. Byte- and frame-exact checks on
 * synthetic sources; real FFmpeg, libx264 and the real route body, isolated data (tests/setup.mjs). No GPU.
 *
 * A TAKE BEFORE ANY CUT (the Film editor's A1 · Clip sound): with `shotId`, peaks only, for the digest the worker
 * recorded for one of that shot's clip Runs, whose file the source bin offers as one of that shot's takes; re-hashed
 * before its decode like a frozen source, and cached under the same digest, so the cut that later freezes it reuses them.
 *
 * MUTATION PROOF (run on the Spark, 2026-11-19): with `run.sha256 !== sha256` removed from `editMediaSource`'s take
 * lookup, "nothing is drawn for a digest that shot's clip Run did not record" and "a take whose file changed" both fail:
 * a digest no Run recorded (`f…f`, and the changed file's new digest) answers 409 instead of 404, because it is let
 * through to the file and stopped only by the re-hash against the Run's length. The recorded digest is what refuses it
 * before any file is read.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { mkShot } from "./helpers.mjs";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { cockpitDb } from "@/lib/server/sqlite";
import { probeEditSequenceSource } from "@/lib/projects/edit-sequence-media";
import { createProject, commitProjectEditSequence, getProjectReadOnly } from "@/lib/projects/store";
import { editSequenceSourceCandidates, projectEditSequenceExpected } from "@/lib/projects/edit-sequence-authority";
import { decodeEditPeaks, editMediaUrl, editProxyDecodeRun, editSpriteCell, editSpriteLayout, readEditProxy } from "@/lib/projects/edit-media";
import { editMediaCacheDir, editMediaResponse, deriveEditPeaks, resetEditMediaGate } from "@/lib/projects/edit-media-server";

const run = promisify(execFile), bin = await resolveFfmpeg();
async function fixture(ext, args) {
  const ref = { filename: `${randomUUID()}.${ext}`, subfolder: "edit-media-fixtures", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await run(bin, ["-nostdin", "-n", ...args, refToPath(ref)]);
  return ref;
}
/** A cut that froze these sources, through the real store and history owner. */
async function projectWith(...refs) {
  const project = await createProject({ name: `Media ${randomUUID().slice(0, 6)}` }), sources = [];
  for (const [n, ref] of refs.entries()) sources.push(await probeEditSequenceSource({ key: String(n), label: ref.filename, kind: ref.filename.endsWith(".wav") ? "audio" : "video", shotId: null, takeRunId: null, ref }, randomUUID()));
  await commitProjectEditSequence({ projectId: project.id, expected: projectEditSequenceExpected(await getProjectReadOnly(project.id)), requestId: randomUUID(), payloadSha256: "0".repeat(64),
    change: { action: "create", sequence: { version: 1, id: randomUUID(), name: "Media", fps: 24, width: 64, height: 64, sources, tracks: [], instances: [] } }, recheckBytes: async () => {} });
  return { project, sources };
}
const ask = (projectId, sha256, kind, headers = {}) => editMediaResponse(new Request(`http://local/api/projects/${projectId}/edit-sequence/media?sha256=${sha256}&kind=${kind}`, { headers }), projectId);
/** The URL the Film editor's clip-sound lane asks, built by the same helper. */
const askTake = (projectId, sha256, shotId, kind = "peaks") => editMediaResponse(new Request(`http://local${editMediaUrl(projectId, sha256, kind, shotId)}`), projectId);

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
/* A take as LTX writes one: H.264 and stereo AAC at 48 kHz. Each a different tone, so no two takes are the same bytes. */
let tone = 300;
const withSound = () => { const hz = (tone += 37), wave = `0.5*sin(2*PI*${hz}*t)`;
  return fixture("mp4", ["-f", "lavfi", "-i", "color=c=gray:s=64x64:r=24:d=1", "-f", "lavfi", "-i", `aevalsrc=${wave}|${wave}:s=48000:d=1`,
    "-c:v", "libx264", "-preset", "ultrafast", "-threads", "2", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"]); };
const silent = () => fixture("mp4", ["-f", "lavfi", "-i", "color=c=gray:s=64x64:r=24:d=1", "-c:v", "libx264", "-preset", "ultrafast", "-threads", "2", "-pix_fmt", "yuv420p"]);
/** A clip Run as the worker settles it: the file it wrote, the digest and length it recorded for it. */
async function clipRun(projectId, shotId, ref) {
  const id = randomUUID(), bytes = await readFile(refToPath(ref)), at = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, shot_id, stage, payload_json, result_json, last_error, created_at, updated_at, finished_at)
     VALUES (?, 'render-stage', 'gpu', 'succeeded', ?, NULL, NULL, ?, 'clip', ?, ?, NULL, ?, ?, ?)`,
  ).run(id, projectId, shotId, JSON.stringify({ stage: "clip" }),
    JSON.stringify({ output: ref, outputArtifact: { sha256: sha(bytes), byteLength: bytes.length }, outputProbe: { durationSeconds: 1, mediaKind: "video" } }), at, at, at);
  return { runId: id, sha256: sha(bytes) };
}
/** A film of built shots and no cut: each shot's clip is a take its clip Run recorded. Written to the isolated store. */
async function filmOfTakes(...refs) {
  const project = await createProject({ name: `Takes ${randomUUID().slice(0, 6)}` }), takes = [];
  for (const [n, ref] of refs.entries()) {
    const shotId = randomUUID(), run = await clipRun(project.id, shotId, ref);
    takes.push({ shotId, ref, ...run, shot: { ...mkShot({ id: shotId, index: n + 1, label: `Take ${n + 1}`, clip: ref, clipRunId: run.runId, status: "completed", stage: "done" }), takes: [] } });
  }
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), db = JSON.parse(await readFile(file, "utf8"));
  db.projects = db.projects.map((row) => row.id === project.id ? { ...row, shots: takes.map((take) => take.shot) } : row);
  await writeFile(file, JSON.stringify(db), "utf8");
  return { project: await getProjectReadOnly(project.id), takes };
}

test("peaks are the loudest sample of every hundredth of a second, of every channel, read from the exact bytes", async () => {
  resetEditMediaGate();
  /* Left at 0.5 for the first half second, right at 0.25 after it: the bins say exactly that. */
  const ref = await fixture("wav", ["-f", "lavfi", "-i", "aevalsrc=exprs='0.5*lt(t,0.5)|0.25*gte(t,0.5)':s=8000:d=1", "-c:a", "pcm_f32le"]);
  const { project, sources: [source] } = await projectWith(ref);
  const response = await ask(project.id, source.sha256, "peaks");
  assert.equal(response.status, 200);
  const body = await response.json(), bins = decodeEditPeaks(body);
  assert.deepEqual([body.sha256, body.sampleRate, body.samples, body.perSecond, bins.length], [source.sha256, 8000, 8000, 100, 100]);
  assert.deepEqual([...bins.slice(0, 50)], Array(50).fill(Math.round(0.5 * 255)));
  assert.deepEqual([...bins.slice(50)], Array(50).fill(Math.round(0.25 * 255)));
  const cached = await readdir(path.join(editMediaCacheDir(), source.sha256.slice(0, 2)));
  assert.ok(cached.some(name => name.startsWith(source.sha256)), "cached under the source's SHA-256");
  assert.equal(path.relative(path.resolve(process.env.COMFY_OUTPUT_DIR), editMediaCacheDir()).startsWith(".."), true, "never inside ComfyUI's output tree");
  assert.equal((await ask(project.id, source.sha256, "peaks", { "if-none-match": response.headers.get("etag") })).status, 304);
  /* Streaming keeps every sample: a long tone in odd-sized chunks still bins exactly. */
  const long = await fixture("wav", ["-f", "lavfi", "-i", "aevalsrc=0.75*sin(2*PI*50*t):s=44100:d=7.3", "-c:a", "pcm_s16le"]);
  const streamed = await deriveEditPeaks(refToPath(long), "c".repeat(64));
  assert.deepEqual([streamed.sampleRate, streamed.samples, decodeEditPeaks(streamed).length], [44100, Math.round(44100 * 7.3), 730]);
});

test("nothing is drawn from bytes the cut did not freeze: an unknown digest, a changed file, a picture asked of a sound", async () => {
  resetEditMediaGate();
  const audio = await fixture("wav", ["-f", "lavfi", "-i", "aevalsrc=0.1:s=8000:d=0.2", "-c:a", "pcm_f32le"]);
  const { project, sources: [source] } = await projectWith(audio);
  assert.equal((await ask(project.id, "f".repeat(64), "peaks")).status, 404);
  assert.equal((await ask(project.id, "nope", "peaks")).status, 400);
  assert.equal((await ask(project.id, source.sha256, "sprite")).status, 404, "a sound has no pictures");
  await appendFile(refToPath(audio), Buffer.from([0]));
  const changed = await ask(project.id, source.sha256, "peaks");
  assert.equal(changed.status, 409);
  assert.match((await changed.json()).error, /no longer matches/);
});

test("the proxy has one frame per native frame at the same times, a keyframe every second and no reordering, and answers byte ranges", async () => {
  resetEditMediaGate();
  const ref = await fixture("mp4", ["-f", "lavfi", "-i", "nullsrc=s=320x180:r=24,geq=lum='16+3*N':cb=128:cr=128", "-frames:v", "61", "-c:v", "libx264", "-preset", "ultrafast", "-threads", "2", "-pix_fmt", "yuv420p"]);
  const { project, sources: [source] } = await projectWith(ref);
  const response = await ask(project.id, source.sha256, "proxy");
  assert.equal(response.status, 200);
  const bytes = new Uint8Array(await response.arrayBuffer()), track = readEditProxy(bytes);
  assert.ok(track, "the proxy's sample table reads");
  assert.equal(track.samples.length, source.frameCount);
  assert.deepEqual(track.samples.flatMap((row, n) => row.key ? [n] : []), [0, 24, 48], "a keyframe every second, from the first frame");
  assert.match(track.codec, /^avc1\.[0-9a-f]{6}$/);
  assert.equal(track.timescale, 24, "one tick per native frame");
  assert.deepEqual(editProxyDecodeRun(track, 30), { from: 24, to: 30 });
  /* Decoded, the proxy's frames are the source's frames in the same order (compared small, by brightness). */
  const small = async file => (await run(bin, ["-v", "error", "-i", file, "-vf", "scale=16:9,format=gray", "-f", "rawvideo", "-"], { encoding: "buffer", maxBuffer: 1 << 24 })).stdout;
  const proxyFile = path.join(path.dirname(refToPath(ref)), `${randomUUID()}.mp4`);
  await (await import("node:fs/promises")).writeFile(proxyFile, bytes);
  const [a, b] = [await small(refToPath(ref)), await small(proxyFile)];
  assert.equal(a.length, b.length);
  let worst = 0; for (let n = 0; n < a.length; n++) worst = Math.max(worst, Math.abs(a[n] - b[n]));
  assert.ok(worst <= 1, `every frame lines up (largest difference ${worst})`);
  const partial = await ask(project.id, source.sha256, "proxy", { range: "bytes=10-19" });
  assert.equal(partial.status, 206);
  assert.deepEqual(new Uint8Array(await partial.arrayBuffer()), bytes.subarray(10, 20));
  assert.equal(partial.headers.get("content-range"), `bytes 10-19/${bytes.length}`);
});

test("the sprite holds every step-th native frame in a grid the timeline and the skim can address", async () => {
  resetEditMediaGate();
  const layout = editSpriteLayout(121);
  assert.deepEqual([layout.step, layout.cells, layout.columns, layout.rows], [2, 61, 8, 8]);
  assert.deepEqual(editSpriteCell(layout, 37), { cell: 18, frame: 36, x: 2 * 160, y: 2 * 90 });
  const ref = await fixture("mp4", ["-f", "lavfi", "-i", "color=red:s=320x180:r=24", "-frames:v", "10", "-c:v", "libx264", "-preset", "ultrafast", "-threads", "2", "-pix_fmt", "yuv420p"]);
  const { project, sources: [source] } = await projectWith(ref);
  const response = await ask(project.id, source.sha256, "sprite");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/webp");
  const sharp = (await import("sharp")).default, meta = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height], [8 * 160, 2 * 90], "ten frames: eight cells across, two rows");
  assert.ok((await readFile(refToPath(ref))).length > 0, "the source was only read");
});

test("a take its clip Run recorded is drawn as sound before any cut, and the cut that later freezes it reuses those peaks", async () => {
  resetEditMediaGate();
  const { project, takes: [take] } = await filmOfTakes(await withSound());
  assert.equal(project.editor ?? null, null, "this film has no cut");
  const response = await askTake(project.id, take.sha256, take.shotId);
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer()), body = JSON.parse(bytes.toString("utf8")), bins = decodeEditPeaks(body);
  assert.deepEqual([body.sha256, body.sampleRate, body.perSecond], [take.sha256, 48000, 100]);
  assert.ok(bins.length >= 98 && bins.length <= 104, `a second of sound, a bin a hundredth (${bins.length})`);
  assert.ok([...bins.slice(10, 90)].every((bin) => bin >= 110 && bin <= 145), `the tone at half scale, read from the take's own bytes (${[...bins.slice(0, 100)].join(" ")})`);
  assert.equal((await getProjectReadOnly(project.id)).editor ?? null, null, "reading the take's sound wrote nothing to the project");

  /* A cut then freezes the same bytes. With the file gone, only the peaks cached under that digest can answer it. */
  const candidate = editSequenceSourceCandidates(project).find((row) => row.shotId === take.shotId);
  const source = await probeEditSequenceSource(candidate, randomUUID());
  assert.equal(source.sha256, take.sha256);
  await commitProjectEditSequence({ projectId: project.id, expected: projectEditSequenceExpected(project), requestId: randomUUID(), payloadSha256: "0".repeat(64),
    change: { action: "create", sequence: { version: 1, id: randomUUID(), name: "Takes", fps: 24, width: 64, height: 64, sources: [source], tracks: [], instances: [] } }, recheckBytes: async () => {} });
  await rm(refToPath(take.ref));
  const frozen = await ask(project.id, take.sha256, "peaks");
  assert.equal(frozen.status, 200, "the cut's request is answered from the take's cached peaks");
  assert.deepEqual(Buffer.from(await frozen.arrayBuffer()), bytes);
});

test("nothing is drawn for a digest that shot's clip Run did not record: another digest, another shot's Run, a file the bin does not offer, a picture, or no shot", async () => {
  resetEditMediaGate();
  const { project, takes: [a, b] } = await filmOfTakes(await withSound(), await withSound());
  /* A Run of shot A the ledger keeps, whose file the shot's record (and so the source bin) no longer holds. */
  const ledgerOnly = await withSound(), kept = await clipRun(project.id, a.shotId, ledgerOnly);
  const refused = async (response, status, words) => { assert.equal(response.status, status); if (words) assert.match((await response.json()).error, words); };
  await refused(await askTake(project.id, "f".repeat(64), a.shotId), 404, /neither a source this project's cut froze nor a take of this shot its clip Run recorded/);
  await refused(await askTake(project.id, b.sha256, a.shotId), 404, null);
  await refused(await askTake(project.id, a.sha256, b.shotId), 404, null);
  await refused(await askTake(project.id, kept.sha256, a.shotId), 404, null);
  await refused(await askTake(project.id, a.sha256, a.shotId, "sprite"), 404, /not a source this project's cut froze/);
  await refused(await askTake(project.id, a.sha256, a.shotId, "proxy"), 404, null);
  await refused(await ask(project.id, a.sha256, "peaks"), 404, /not a source this project's cut froze/);
  await refused(await askTake(project.id, a.sha256, "no-such-shot"), 404, null);
  await refused(await editMediaResponse(new Request(`http://local/api/projects/${project.id}/edit-sequence/media?sha256=${a.sha256}&kind=peaks&shotId=${encodeURIComponent("../x")}`), project.id), 400, /Name the shot/);
  assert.equal((await askTake(project.id, a.sha256, a.shotId)).status, 200, "and the shot's own take, asked by its shot, is drawn");
});

test("a take whose file changed since its Run recorded it is refused, and the changed bytes' digest is not drawn either", async () => {
  resetEditMediaGate();
  const { project, takes: [take] } = await filmOfTakes(await withSound());
  await appendFile(refToPath(take.ref), Buffer.from([0]));
  const changed = await askTake(project.id, take.sha256, take.shotId);
  assert.equal(changed.status, 409);
  assert.match((await changed.json()).error, /no longer matches the bytes its Run recorded/);
  const now = sha(await readFile(refToPath(take.ref)));
  assert.equal((await askTake(project.id, now, take.shotId)).status, 404, "the file's new digest is one no Run recorded");
});

test("a take with no sound stream says so (404 in words), not a failed decode", async () => {
  resetEditMediaGate();
  const { project, takes: [take] } = await filmOfTakes(await silent());
  const response = await askTake(project.id, take.sha256, take.shotId);
  assert.equal(response.status, 404);
  assert.match((await response.json()).error, /no sound to draw/);
});
