/**
 * THE ARRIVAL MAP'S PLUMBING (Visualize v2, #3): which clips are bridges, what
 * their executed graphs say, the CPU pass that measures them, and the route
 * that reads them. A sandboxed film: a synthetic bridge (two stills made by
 * the real ffmpeg, a dissolve between them), its Run and receipt in a
 * throwaway database, the real arrival_map.py through the audio venv.
 *
 * Held here:
 *   1. the bridge packages are the selection's own two; a bridge graph is read
 *      BY LINK (the two guides at 0 and -1 with their strengths and files on
 *      both stages, the window of frames the graph keeps, the landing slab it
 *      does not deliver, both seeds), and a re-numbered copy reads the same;
 *   2. the PNG reader returns sharp's adaptively filtered 16-bit PNGs and
 *      arrival_map.py's own exactly;
 *   3. a pass measures a bridge once with the real instrument, appends one
 *      `measurements:arrival:v1` bound to its output and writes its maps; a
 *      second pass measures nothing; a clip whose RECEIPT names the two-stage
 *      package is not a bridge though its shot asks for one; a start frame
 *      whose bytes are not the receipt's input artifact is refused;
 *   4. the route reads: the film's set pieces and the owner's known answers
 *      (not on this host: said so), one piece in full (lineage, seed, output
 *      counter, the guides), the map's samples equal to the PNG's, a tile, a
 *      304 on its ETag, the edit PNG; a map changed on disk is refused.
 *
 * Break-tested 2026-09-27, each mutation made and reverted by hand:
 *   - `isArrivalPackage` accepting any package (the one test both the cheap
 *     receipt query and the whole-receipt read ask) fails tests 1, 3 and 4
 *     (the two-stage Run is measured and served as a bridge);
 *   - the runner's opening-sha check removed fails test 3 (a start frame that
 *     is not the receipt's input is measured);
 *   - the view's sha check on the map file removed fails test 4 (a changed
 *     file is served, not refused);
 *   - `bridgeGraphFacts` reading node "1017" by id fails test 1 on the
 *     re-numbered graph.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { register } from "node:module";
import sharp from "sharp";
import { mkProject, mkShot } from "./helpers.mjs";
import { ffmpegBinary } from "./lab-media-fixtures.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const execFileP = promisify(execFile);
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "film-arrival-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = path.join(tmp, "project-data");
process.env.COMFY_OUTPUT_DIR = path.join(tmp, "comfy-output");
process.env.COMFY_INPUT_DIR = path.join(tmp, "comfy-input");
for (const dir of [process.env.ZB_TEST_PROJECT_DATA_DIR, process.env.COMFY_OUTPUT_DIR, process.env.COMFY_INPUT_DIR]) await fs.mkdir(dir, { recursive: true });

const { cockpitDb } = await import("@/lib/server/sqlite");
const { initializeGenerationReceipt, appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const model = await import("@/lib/film/arrival-model");
const { decodeGreyPng } = await import("@/lib/film/arrival-png");
const runner = await import("@/lib/film/soundtrack-runner-server");
const { LTX_BRIDGE_PACKAGE_ID, LTX_BRIDGE_CRF12_PACKAGE_ID } = await import("@/lib/comfy/ltx-package-selection");

const EPOCH = "generation-receipt-v1:2026-07-13";
const VENV = process.env.COCKPIT_PYTHON ?? path.join(os.homedir(), "cockpit-audio-venv", "bin", "python");
const HAS_VENV = existsSync(VENV);
const ALWAYS_IDLE = async () => ({ idle: true, reason: "test: idle" });
const noSleep = () => new Promise((resolve) => setImmediate(resolve));

after(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** A bridge graph with the house template's topology and neutral words: 57 frames generated, 49 kept. */
function bridgeGraph({ start, end, seed = 777, frames = 57 }) {
  const images = { "num_images": "2", "num_images.image_1": ["1018", 0], "num_images.image_2": ["1218", 0], "num_images.index_1": 0, "num_images.index_2": -1, "num_images.strength_1": 0.8, "num_images.strength_2": 0.8 };
  return {
    "1000": { class_type: "LoadImage", inputs: { image: start } },
    "1200": { class_type: "LoadImage", inputs: { image: end } },
    "1010": { class_type: "ResizeImageMaskNode", inputs: { input: ["1000", 0], resize_type: "scale longer dimension", "resize_type.longer_size": 1920, scale_method: "lanczos" } },
    "1210": { class_type: "ResizeImageMaskNode", inputs: { input: ["1200", 0], resize_type: "scale longer dimension", "resize_type.longer_size": 1920, scale_method: "lanczos" } },
    "1018": { class_type: "LTXVPreprocess", inputs: { image: ["1010", 0], img_compression: 18 } },
    "1218": { class_type: "LTXVPreprocess", inputs: { image: ["1210", 0], img_compression: 18 } },
    "1007": { class_type: "CLIPTextEncode", inputs: { text: "a quiet room" } },
    "1009": { class_type: "PrimitiveInt", inputs: { value: frames } },
    "1016": { class_type: "EmptyLTXVLatentVideo", inputs: { width: 256, height: 160, length: ["1009", 0], batch_size: 1 } },
    "1017": { class_type: "LTXVImgToVideoInplaceKJ", inputs: { latent: ["1016", 0], ...images } },
    "1019": { class_type: "LTXVEmptyLatentAudio", inputs: { batch_size: 1 } },
    "1020": { class_type: "LTXVConcatAVLatent", inputs: { video_latent: ["1017", 0], audio_latent: ["1019", 0] } },
    "1022": { class_type: "CFGGuider", inputs: { cfg: 1, positive: ["1007", 0], negative: ["1007", 0] } },
    "1024": { class_type: "KSamplerSelect", inputs: { sampler_name: "euler_ancestral" } },
    "1025": { class_type: "RandomNoise", inputs: { noise_seed: seed } },
    "1027": { class_type: "ManualSigmas", inputs: { sigmas: "1.0, 0.5, 0.0" } },
    "1023": { class_type: "SamplerCustomAdvanced", inputs: { guider: ["1022", 0], latent_image: ["1020", 0], noise: ["1025", 0], sampler: ["1024", 0], sigmas: ["1027", 0] } },
    "1026": { class_type: "LTXVSeparateAVLatent", inputs: { av_latent: ["1023", 0] } },
    "1105": { class_type: "LTXVLatentUpsampler", inputs: { samples: ["1026", 0] } },
    "1106": { class_type: "LTXVImgToVideoInplaceKJ", inputs: { latent: ["1105", 0], ...images } },
    "1107": { class_type: "LTXVConcatAVLatent", inputs: { video_latent: ["1106", 0], audio_latent: ["1026", 1] } },
    "1108": { class_type: "ManualSigmas", inputs: { sigmas: "0.85, 0.0" } },
    "1109": { class_type: "RandomNoise", inputs: { noise_seed: 42 } },
    "1111": { class_type: "SamplerCustomAdvanced", inputs: { guider: ["1022", 0], latent_image: ["1107", 0], noise: ["1109", 0], sampler: ["1024", 0], sigmas: ["1108", 0] } },
    "1112": { class_type: "LTXVSeparateAVLatent", inputs: { av_latent: ["1111", 0] } },
    "1030": { class_type: "VAEDecodeTiled", inputs: { samples: ["1112", 0] } },
    "1031": { class_type: "ComfyMathExpression", inputs: { expression: "a - 8", "values.a": ["1009", 0] } },
    "1032": { class_type: "ImageFromBatch", inputs: { image: ["1030", 0], batch_index: 0, length: ["1031", 1] } },
    "1029": { class_type: "CreateVideo", inputs: { images: ["1032", 0], fps: 24 } },
    "1001": { class_type: "SaveVideo", inputs: { video: ["1029", 0], filename_prefix: "video/bridge" } },
  };
}

/** The same graph under other node ids, every link rewritten: a reader that keys on ids reads nothing. */
function renumber(graph) {
  const ids = Object.keys(graph);
  const map = new Map(ids.map((id, index) => [id, String(9000 + index * 7)]));
  const out = {};
  for (const [id, node] of Object.entries(graph)) {
    const inputs = {};
    for (const [key, value] of Object.entries(node.inputs)) inputs[key] = Array.isArray(value) && value.length === 2 && typeof value[0] === "string" ? [map.get(value[0]), value[1]] : value;
    out[map.get(id)] = { class_type: node.class_type, inputs };
  }
  return out;
}

test("the bridge packages are the selection's own, and a bridge graph is read by link, under any node ids", () => {
  assert.deepEqual([...model.FILM_ARRIVAL_PACKAGES], [LTX_BRIDGE_PACKAGE_ID, LTX_BRIDGE_CRF12_PACKAGE_ID]);
  assert.equal(model.isArrivalPackage("ltx25-i2v-two-stage"), false);
  for (const graph of [bridgeGraph({ start: "ltx_reference_run.png", end: "sub/ltx_reference_end_run.png" }), renumber(bridgeGraph({ start: "ltx_reference_run.png", end: "sub/ltx_reference_end_run.png" }))]) {
    const facts = model.bridgeGraphFacts(graph);
    assert.equal(facts.frames, 57);
    assert.equal(facts.latentFrames, 8);
    assert.deepEqual({ start: facts.kept.start, length: facts.kept.length }, { start: 0, length: 49 });
    assert.deepEqual(facts.landingSlab, { latentFrame: 7, firstFrame: 49, lastFrame: 56, delivered: false }, "the landing is written into frames 49-56 and the graph keeps 0-48");
    assert.deepEqual(facts.guides.map((guide) => guide.stage), [1, 2]);
    for (const guide of facts.guides) {
      assert.deepEqual(guide.images.map((image) => [image.latentIndex, image.strength, image.file]), [[0, 0.8, "ltx_reference_run.png"], [-1, 0.8, "sub/ltx_reference_end_run.png"]]);
    }
    assert.deepEqual(facts.seeds.map((seed) => [seed.stage, seed.value]), [[1, 777], [2, 42]]);
  }
  assert.equal(model.outputCounter("the-water_ltx_reference_00002_.mp4"), "00002");
  assert.equal(model.outputCounter("no-counter.mp4"), null);
});

test("the PNG reader returns 16-bit samples exactly: sharp's adaptively filtered PNGs and arrival_map.py's own", async () => {
  const width = 97;
  const height = 53;
  const source = new Uint16Array(width * height);
  for (let index = 0; index < source.length; index += 1) source[index] = (index * 7919 + (index % width) * 31) % 65536;
  /* A Uint16Array is read by sharp as 16-bit samples (a Buffer would be 8-bit). */
  const png = await sharp(source, { raw: { width, height, channels: 1 } }).toColourspace("grey16").png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
  assert.equal((await sharp(png).metadata()).depth, "ushort", "sharp wrote a 16-bit PNG");
  const decoded = decodeGreyPng(png);
  assert.equal(decoded.depth, 16);
  assert.deepEqual([...decoded.samples], [...source]);
  if (!HAS_VENV) return;
  const { stdout } = await execFileP(VENV, ["-c", "import sys, numpy as np; sys.path.insert(0, 'lib/qa'); import arrival_map as am; sys.stdout.buffer.write(am.png16(np.array([[0, 1, 88, 65534], [65535, 300, 4096, 7]], dtype=np.uint16)))"], { encoding: "buffer" });
  assert.deepEqual([...decodeGreyPng(stdout).samples], [0, 1, 88, 65534, 65535, 300, 4096, 7]);
});

async function writeStill(name, drawbox) {
  const file = path.join(process.env.COMFY_INPUT_DIR, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await execFileP(await ffmpegBinary(), ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=256x144:rate=1", "-frames:v", "1",
    ...(drawbox ? ["-vf", "drawbox=x=40:y=30:w=90:h=70:color=0xE0B040:t=fill"] : []), file], { timeout: 60_000 });
  const bytes = await fs.readFile(file);
  return { file, sha256: sha(bytes), byteLength: bytes.length };
}

/** A 49-frame dissolve between the two stills from frame 18 to 30: a known answer the instrument must read as no cut. */
async function writeBridgeClip(subfolder, filename, start, end) {
  const directory = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, filename);
  await execFileP(await ffmpegBinary(), ["-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-loop", "1", "-framerate", "24", "-t", "3", "-i", start, "-loop", "1", "-framerate", "24", "-t", "3", "-i", end,
    "-filter_complex", "[0][1]xfade=transition=fade:duration=0.5:offset=0.75,format=yuv420p", "-frames:v", "49", "-c:v", "libx264", "-preset", "ultrafast", "-an", file], { timeout: 60_000 });
  const bytes = await fs.readFile(file);
  return { ref: { filename, subfolder, type: "output" }, sha256: sha(bytes), byteLength: bytes.length };
}

function insertRun(id, projectId, shotId) {
  const now = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at, finished_at)
     VALUES (?, 'render-stage', 'gpu', 'succeeded', ?, ?, 'clip', '{}', '{}', ?, ?, ?)`,
  ).run(id, projectId, shotId, now, now, now);
  initializeGenerationReceipt({ runId: id, evidenceEpoch: EPOCH });
}

function recordReceipt(runId, { packageId, graph, opening, clip }) {
  const append = (eventKey, link, payload) => appendGenerationReceiptEvidence({ runId, evidenceEpoch: EPOCH, eventKey, link, state: "present", payload });
  const raw = "e".repeat(64);
  append("workflow-package:prepared", "workflow-package", { contractVersion: 1, packageId, revisionId: `${packageId}@sha256:${raw}`, rawSourceSha256: raw, sourceGraphSha256: "f".repeat(64) });
  append("input-artifact:prepared", "input-artifact", { contractVersion: 1, artifactId: `sha256:${opening.sha256}`, sha256: opening.sha256, byteLength: opening.byteLength, mediaKind: "image", locator: { filename: opening.name, subfolder: "", type: "input" } });
  append("executed-graph:terminal", "executed-graph", { contractVersion: 1, graph, graphSha256: stableJsonSha256(graph) });
  append("output-artifact:terminal", "output-artifact", { contractVersion: 1, artifactId: `sha256:${clip.sha256}`, sha256: clip.sha256, byteLength: clip.byteLength, mediaKind: "video", locator: clip.ref });
}

/**
 * A three-shot film: shot 0 a bridge onto shot 1 (whose still is an edit of
 * shot 0's, by its still direction), shot 2 ASKS for the bridge lane but its
 * Run executed the two-stage package. Returns the project and its pieces.
 */
async function makeFilm(projectId, { tamperStart = false } = {}) {
  const shots = [];
  const runs = [];
  for (let index = 0; index < 3; index += 1) {
    const runId = `${projectId}-run-${index}`;
    const startName = `ltx_reference_${runId}.png`;
    const endName = `ltx_reference_end_${runId}.png`;
    const opening = { ...(await writeStill(startName, false)), name: startName };
    await writeStill(endName, true);
    const clip = await writeBridgeClip(`video/${projectId}`, `bridge-${index}_ltx_reference_00001_.mp4`, path.join(process.env.COMFY_INPUT_DIR, startName), path.join(process.env.COMFY_INPUT_DIR, endName));
    insertRun(runId, projectId, `${projectId}-shot-${index}`);
    recordReceipt(runId, { packageId: index === 2 ? "ltx25-i2v-two-stage" : "ltx25-i2v-bridge-crf12", graph: bridgeGraph({ start: startName, end: endName, seed: 1000 + index }), opening, clip });
    if (tamperStart && index === 0) await fs.appendFile(opening.file, Buffer.from("not the receipt's bytes"));
    const shot = mkShot({ id: `${projectId}-shot-${index}`, index, label: `Shot ${index + 1}`, status: "done", durationSeconds: 49 / 24, fps: 24, width: 256, height: 144 });
    Object.assign(shot, { clip: clip.ref, clipRunId: runId, audioStart: (index * 49) / 24, audioEnd: ((index + 1) * 49) / 24, ltxPackageId: "ltx25-i2v-bridge" });
    shots.push(shot);
    runs.push({ runId, opening, clip });
  }
  /* Shot 1's still is the landing: an edit of shot 0's opening, by its still direction. */
  shots[1].stillDirection = { version: 1, exactInstruction: "", inputs: [{ role: "composition", origin: { kind: "landing", shotId: shots[0].id, runId: "kf" }, ref: { filename: runs[0].opening.name, subfolder: "", type: "input" }, sha256: runs[0].opening.sha256, byteLength: runs[0].opening.byteLength }], treatment: { mode: "custom", text: "" }, compositionText: "", subjectText: "", revision: "r", acceptedAt: "2026-09-27T00:00:00Z" };
  const project = mkProject(shots, { id: projectId, slug: projectId });
  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const existing = existsSync(dbFile) ? JSON.parse(await fs.readFile(dbFile, "utf8")) : { projects: [], __itemsMigrated: true };
  existing.projects = [...existing.projects.filter((candidate) => candidate.id !== projectId), project];
  await fs.writeFile(dbFile, JSON.stringify(existing));
  return { project, runs };
}

function arrivalEvents(runId) {
  return readGenerationReceipt(runId).history.filter((event) => event.eventKey === model.FILM_ARRIVAL_EVENT_KEY);
}

async function realArrival() {
  const { execCockpitPython } = await import("@/lib/qa/cockpit-python");
  let calls = 0;
  const run = async (args, signal) => {
    calls += 1;
    return (await execCockpitPython([path.join(process.cwd(), "lib/qa/arrival_map.py"), ...args], { niceness: 10, signal, maxBuffer: 64 * 1024 * 1024 })).stdout;
  };
  return { run, calls: () => calls };
}

/* The soundtrack side of the pass answers canned facts: this file is about the bridges. */
const cannedPython = async (args) => (args[0] === "clip"
  ? JSON.stringify({ ok: true, clip: { frames: 49, fps: 24, width: 256, height: 144 }, motion: { envelope: [null, ...Array.from({ length: 48 }, () => 1)] }, track: { state: "no generated track" } })
  : JSON.stringify({ ok: false, error: "not in this test" }));

test("a pass measures each bridge once with the real instrument; a two-stage Run is not a bridge; a start frame that is not the receipt's input is refused", async (t) => {
  if (!HAS_VENV) {
    console.log("    (no cockpit audio venv on this host; the real instrument was not run)");
    return;
  }
  const { project, runs } = await makeFilm("arrival-pass");
  const arrival = await realArrival();
  const first = await runner.requestFilmSoundtrackPass(project.id, { idle: ALWAYS_IDLE, sleep: noSleep, python: cannedPython, arrival: arrival.run });
  assert.equal(first.accepted, true);
  await first.finished;
  assert.equal(arrival.calls(), 2, "two bridges measured: the third shot's Run executed the two-stage package");
  assert.equal(arrivalEvents(runs[2].runId).length, 0, "a clip whose receipt names another package is not a bridge, whatever its shot asks for");
  for (const run of runs.slice(0, 2)) {
    const events = arrivalEvents(run.runId);
    assert.equal(events.length, 1);
    const value = events[0].payload.measurements[0].value;
    assert.equal(events[0].payload.artifactSha256, run.clip.sha256, "bound to the receipt's own output");
    assert.equal(value.state, "measured", value.refusal ?? "");
    assert.equal(value.cut, null, "a dissolve is not a cut");
    assert.equal(value.inputs.opening.sha256, run.opening.sha256);
    assert.equal(value.clip.frames, 49);
    for (const name of ["ends", "stills", "edit"]) {
      const bytes = await fs.readFile(path.join(process.env.COMFY_OUTPUT_DIR, "film/arrival", run.clip.sha256, value.files[name].file));
      assert.equal(sha(bytes), value.files[name].sha256, `${name}: the file is the one the event names`);
    }
    /* The dissolve (frames 18-30) arrives between them: the event's median pixel. */
    const p50 = value.stills.arrivalFrames.p50;
    assert.ok(p50 >= 18 && p50 <= 30, `the edit arrived mid-dissolve, at frame ${p50}`);
  }
  const second = await runner.requestFilmSoundtrackPass(project.id, { idle: ALWAYS_IDLE, sleep: noSleep, python: cannedPython, arrival: arrival.run });
  await second.finished;
  assert.equal(arrival.calls(), 2, "a second pass measured nothing again");

  const tampered = await makeFilm("arrival-tampered", { tamperStart: true });
  const third = await runner.requestFilmSoundtrackPass(tampered.project.id, { idle: ALWAYS_IDLE, sleep: noSleep, python: cannedPython, arrival: arrival.run });
  await third.finished;
  assert.equal(arrivalEvents(tampered.runs[0].runId).length, 0, "a start frame that is not the receipt's input is not measured");
  assert.match(runner.filmSoundtrackRunnerStatus().detail, /the start frame on disk is not the receipt's input artifact/);
  t.diagnostic(`calls ${arrival.calls()}`);
});

test("the route reads the set pieces, one piece in full, a map's exact samples, a tile and the edit; a changed map file is refused", async () => {
  if (!HAS_VENV) {
    console.log("    (no cockpit audio venv on this host; the route was not read over a real map)");
    return;
  }
  const { project, runs } = await makeFilm("arrival-route");
  const arrival = await realArrival();
  const pass = await runner.requestFilmSoundtrackPass(project.id, { idle: ALWAYS_IDLE, sleep: noSleep, python: cannedPython, arrival: arrival.run });
  await pass.finished;
  const { NextRequest } = await import("next/server.js");
  const route = await import("@/app/api/projects/[projectId]/film/arrival/route");
  assert.deepEqual(Object.keys(route).filter((key) => /^[A-Z]+$/.test(key)), ["GET"], "the arrival route answers GET only");
  const get = (query, headers = {}) => route.GET(new NextRequest(`http://cockpit.test/api/projects/${project.id}/film/arrival?${new URLSearchParams(query)}`, { headers }), { params: Promise.resolve({ projectId: project.id }) });

  const film = await (await get({})).json();
  assert.deepEqual(film.setPieces.map((piece) => [piece.shotId, piece.state, piece.packageId]), [[project.shots[0].id, "measured", "ltx25-i2v-bridge-crf12"], [project.shots[1].id, "measured", "ltx25-i2v-bridge-crf12"]]);
  assert.equal(film.setPieces[0].landing.shotId, project.shots[1].id, "a bridge lands on the next shot in the cut");
  assert.equal(film.setPieces[0].summary.cut, null);
  assert.ok(film.setPieces[0].trail.alpha.length === 49);
  assert.equal(film.references.length, 4);
  assert.ok(film.references.every((reference) => reference.state === "no receipt" && /not on this host/.test(reference.reason)), "the owner's known answers say they are not on this host");

  const piece = await (await get({ shot: project.shots[0].id })).json();
  assert.equal(piece.opening.sha256, runs[0].opening.sha256, "the opening's sha is the receipt's input artifact");
  assert.equal(piece.landing.lineage.kind, "landing");
  assert.equal(piece.landing.lineage.matchesOpening, true, "the landing still's direction names the opening's bytes");
  assert.equal(piece.bridge.seed.stage1, 1000);
  assert.equal(piece.bridge.seed.stage2, 42);
  assert.equal(piece.bridge.outputCounter, "00001");
  assert.equal(piece.bridge.graph.landingSlab.delivered, false);
  assert.equal(piece.measurement.state, "measured");
  assert.equal(piece.instrumentCurrent, true);
  assert.equal((await get({ shot: project.shots[2].id })).status, 404, "a two-stage Run is not a set piece");

  const mapResponse = await get({ shot: project.shots[0].id, map: "stills" });
  assert.equal(mapResponse.status, 200);
  const width = Number(mapResponse.headers.get("x-arrival-width"));
  const height = Number(mapResponse.headers.get("x-arrival-height"));
  const samples = new Uint16Array(new Uint8Array(await mapResponse.arrayBuffer()).buffer.slice(0));
  const file = path.join(process.env.COMFY_OUTPUT_DIR, "film/arrival", runs[0].clip.sha256, piece.measurement.files.stills.file);
  const png = decodeGreyPng(await fs.readFile(file));
  assert.equal(width, png.width);
  assert.equal(height, png.height);
  assert.deepEqual([...samples], [...png.samples], "the route hands on the PNG's samples, little-endian, unchanged");
  assert.ok(samples.some((value) => value < 49) && samples.some((value) => value === model.ARRIVAL_OUTSIDE), "some pixels arrived and some lie outside the edit");
  assert.equal((await get({ shot: project.shots[0].id, map: "stills" }, { "if-none-match": mapResponse.headers.get("etag") })).status, 304);
  const tile = await get({ shot: project.shots[0].id, map: "ends", tile: "1" });
  assert.equal(Number(tile.headers.get("x-arrival-width")), Math.ceil(width / 4));
  const edit = await get({ shot: project.shots[0].id, map: "edit" });
  assert.equal(edit.headers.get("content-type"), "image/png");
  assert.equal((await get({ shot: project.shots[0].id, map: "nonsense" })).status, 400);
  assert.equal((await get({ map: "stills" })).status, 400);

  await fs.appendFile(file, Buffer.from("x"));
  const refused = await get({ shot: project.shots[0].id, map: "stills" });
  assert.equal(refused.status, 409, "a map file that is not the one its receipt names is refused");
});
