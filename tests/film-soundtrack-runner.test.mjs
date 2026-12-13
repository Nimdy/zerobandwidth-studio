/**
 * THE SOUNDTRACK RUNNER (lib/film/soundtrack-runner-server.ts), on a sandboxed
 * film: synthetic clips and a synthetic song made by the real ffmpeg, Runs and
 * receipts in a throwaway database, the real av_sync.py through the audio venv.
 *
 * Held here:
 *   1. a pass measures every settled clip ONCE, appends one
 *      `measurements:soundtrack:v1` bound to its output's sha, makes the
 *      song's onsets and the film's needles, and Film mode's read shows all
 *      of it; a second pass measures nothing; moving a cut makes the needles
 *      "stale", never old numbers;
 *   2. it does not run while the queue has GPU work: no measurement starts
 *      while the idle reading is busy, and a render appearing mid-measurement
 *      kills the step, which runs again once the queue clears;
 *   3. one pass at a time, across processes: a live lease refuses a second
 *      request; a lease two minutes stale is taken over;
 *   4. it measures only a settled Run whose file on disk IS its receipt's
 *      output.
 *
 * Break-tested 2026-09-27, each mutation made and reverted by hand:
 *   - `untilIdle` returning at once (no queue check) fails test 2 ("a
 *     measurement started while the queue had GPU work");
 *   - the watcher never aborting fails test 2 (the step is never killed);
 *   - `measureClips` without the already-measured skip fails test 1 (the
 *     second pass runs the instrument again);
 *   - the on-disk sha check removed fails test 4;
 *   - the lease ignoring a live owner fails test 3.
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
import { mkProject, mkShot } from "./helpers.mjs";
import { ffmpegBinary, writeClip } from "./lab-media-fixtures.mjs";

/* The route imports "next/server"; outside Next that is the file next/server.js (as tests/host-log-import.test.mjs does). */
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const execFileP = promisify(execFile);
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "film-soundtrack-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = path.join(tmp, "project-data");
process.env.COMFY_OUTPUT_DIR = path.join(tmp, "comfy-output");
await fs.mkdir(process.env.ZB_TEST_PROJECT_DATA_DIR, { recursive: true });
await fs.mkdir(process.env.COMFY_OUTPUT_DIR, { recursive: true });

const { cockpitDb } = await import("@/lib/server/sqlite");
const { initializeGenerationReceipt, appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const runner = await import("@/lib/film/soundtrack-runner-server");
const view = await import("@/lib/film/soundtrack-view-server");
const { FILM_SOUNDTRACK_EVENT_KEY } = await import("@/lib/film/soundtrack-model");

const EPOCH = "generation-receipt-v1:2026-07-13";
const VENV = process.env.COCKPIT_PYTHON ?? path.join(os.homedir(), "cockpit-audio-venv", "bin", "python");
const HAS_VENV = existsSync(VENV);

after(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

async function writeSong(projectId) {
  const subfolder = `songs/${projectId}`;
  const directory = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, "song.m4a");
  /* A beep every second over a steady tone: a song with onsets and nothing private in it. */
  await execFileP(await ffmpegBinary(), ["-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "sine=frequency=880:beep_factor=4:sample_rate=48000:duration=6.5",
    "-c:a", "aac", "-b:a", "96k", file], { timeout: 60_000 });
  return { filename: "song.m4a", subfolder, type: "output" };
}

function insertRun(id, projectId, shotId, status = "succeeded") {
  const now = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at, finished_at)
     VALUES (?, 'render-stage', 'gpu', ?, ?, ?, 'clip', '{}', '{}', ?, ?, ?)`,
  ).run(id, status, projectId, shotId, now, now, now);
  initializeGenerationReceipt({ runId: id, evidenceEpoch: EPOCH });
}

function recordOutput(runId, ref, sha256, byteLength) {
  appendGenerationReceiptEvidence({
    runId,
    evidenceEpoch: EPOCH,
    eventKey: "output-artifact:terminal",
    link: "output-artifact",
    state: "present",
    payload: { contractVersion: 1, artifactId: `sha256:${sha256}`, sha256, byteLength, mediaKind: "video", locator: ref },
  });
}

/** A three-shot film on song time: 49-frame clips at 0, 2.0417 and 4.0833 s; the third has no audio. */
async function makeFilm(projectId, { settled = true } = {}) {
  const song = await writeSong(projectId);
  const shots = [];
  for (let index = 0; index < 3; index += 1) {
    const shotId = `${projectId}-shot-${index}`;
    const runId = `${projectId}-run-${index}`;
    const clip = await writeClip({ subfolder: `video/${projectId}`, filename: `shot-${index}.mp4`, frames: 49, audio: index < 2, color: index === 1 ? "mandelbrot" : "testsrc2" });
    insertRun(runId, projectId, shotId, settled || index > 0 ? "succeeded" : "running");
    recordOutput(runId, clip.ref, clip.sha256, clip.byteLength);
    const start = (index * 49) / 24;
    shots.push(mkShot({ id: shotId, index, label: `Shot ${index + 1}`, status: "done", durationSeconds: 49 / 24, fps: 24, width: 256, height: 144 }));
    Object.assign(shots[index], { clip: clip.ref, clipRunId: runId, audioStart: start, audioEnd: start + 49 / 24, ltxPackageId: "ltx25-i2v-two-stage" });
  }
  const project = mkProject(shots, { id: projectId, slug: projectId });
  project.song = { ref: song, name: "Test tone", durationSeconds: 6.5, source: "upload", attachedAt: "2026-09-27T00:00:00Z", measuredBeats: { version: 1, times: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6], bpm: 120, steady: true, constantGridWorstErrorSeconds: 0, confidence: 3, trackedFrom: "full mix", measuredAt: "2026-09-27T00:00:00Z" } };
  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const existing = existsSync(dbFile) ? JSON.parse(await fs.readFile(dbFile, "utf8")) : { projects: [], __itemsMigrated: true };
  existing.projects = [...existing.projects.filter((candidate) => candidate.id !== projectId), project];
  await fs.writeFile(dbFile, JSON.stringify(existing));
  return project;
}

const ALWAYS_IDLE = async () => ({ idle: true, reason: "test: idle" });
const noSleep = () => new Promise((resolve) => setImmediate(resolve));

function soundtrackEvents(runId) {
  return readGenerationReceipt(runId).history.filter((event) => event.eventKey === FILM_SOUNDTRACK_EVENT_KEY);
}

test("a pass measures each settled clip once, makes the song's onsets and the needles, and Film mode reads them; a moved cut reads stale", async (t) => {
  if (!HAS_VENV) {
    console.log("    (no cockpit audio venv on this host; the real instrument was not run)");
    return;
  }
  const project = await makeFilm("film-pass");
  let calls = 0;
  const realPython = async (args, signal) => {
    calls += 1;
    const { execCockpitPython } = await import("@/lib/qa/cockpit-python");
    return (await execCockpitPython([path.join(process.cwd(), "lib/qa/av_sync.py"), ...args], { niceness: 10, signal, maxBuffer: 64 * 1024 * 1024 })).stdout;
  };
  const first = await runner.requestFilmSoundtrackPass(project.id, { idle: ALWAYS_IDLE, sleep: noSleep, python: realPython });
  assert.equal(first.accepted, true);
  await first.finished;
  const status = runner.filmSoundtrackRunnerStatus();
  assert.equal(status.state, "done", status.detail);
  assert.equal(calls, 5, "three clips, the song, the needles");
  for (const shot of project.shots) {
    const events = soundtrackEvents(shot.clipRunId);
    assert.equal(events.length, 1, `${shot.id}: one soundtrack event`);
    const receipt = readGenerationReceipt(shot.clipRunId);
    assert.equal(events[0].payload.artifactSha256, receipt.links["output-artifact"].latestEvent.payload.sha256, "bound to the receipt's own output");
    assert.equal(receipt.links.measurements.latestEvent.eventKey, FILM_SOUNDTRACK_EVENT_KEY);
  }

  const read = await view.filmSoundtrackView(project.id);
  assert.deepEqual(read.cuts.map((cut) => cut.measurement.state), ["measured", "measured", "measured"]);
  assert.deepEqual(read.cuts.map((cut) => cut.measurement.track.state), ["present", "present", "no generated track"]);
  assert.equal(read.sync.state, "measured", JSON.stringify(read.sync));
  assert.equal(read.sync.counts.measurable, 3);
  assert.equal(read.sync.counts.withTrack, 2, "the silent-less clip without audio has no track needle");
  assert.equal(read.cuts[2].needles.track.state, "no generated track");
  assert.ok(read.song.spectrogram, "the song's spectrogram was made");
  assert.match(read.verdict[1], /^Motion beyond chance: \d+ of 3 shots against the song, \d+ of 2 against its own sound\./);
  const png = await view.filmSpectrogramFile(project.id, { shotId: project.shots[0].id });
  assert.ok(!("error" in png) && (await fs.stat(png.file)).size > 100);
  const onsets = await view.filmShotOnsets(project.id, project.shots[1].id);
  assert.equal(onsets.frames, 49);
  assert.equal(onsets.motion.length, 49);
  assert.equal(onsets.song.envelope.length, 49);

  /* A second pass: nothing to measure again. */
  const second = await runner.requestFilmSoundtrackPass(project.id, { idle: ALWAYS_IDLE, sleep: noSleep, python: realPython });
  await second.finished;
  assert.equal(calls, 5, "a second pass ran the instrument again");

  /* Move a cut: the needles on disk were computed from another cut, so they read stale. */
  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const db = JSON.parse(await fs.readFile(dbFile, "utf8"));
  const moved = db.projects.find((candidate) => candidate.id === project.id);
  moved.shots[1].audioStart += 0.5;
  moved.shots[1].audioEnd += 0.5;
  await fs.writeFile(dbFile, JSON.stringify(db));
  const stale = await view.filmSoundtrackView(project.id);
  assert.equal(stale.sync.state, "stale");
  assert.match(stale.verdict[1], /not measured yet|beyond chance/);
  t.diagnostic(`verdict: ${read.verdict.join(" | ")}`);
});

function cannedClip(frames = 49) {
  return JSON.stringify({
    ok: true,
    instrument: { id: "av-sync", version: "1" },
    clip: { frames, fps: 24, width: 256, height: 144 },
    motion: { envelope: [null, ...Array.from({ length: frames - 1 }, () => 1)] },
    track: { state: "present", rmsDbfs: -30, envelope: Array.from({ length: frames }, () => 0), onsetFrames: [] },
  });
}

test("it does not measure while the queue has GPU work, and a render appearing mid-measurement kills the step", async () => {
  const project = await makeFilm("film-gate");
  /* Busy twice, then idle for the first clip's start, then busy while it is measured, then idle. */
  const script = [false, false, true, false, true];
  const readings = [];
  const idle = async () => {
    const value = script.length ? script.shift() : true;
    readings.push(value);
    return { idle: value, reason: value ? "idle" : "test: a render is on the GPU ledger" };
  };
  const started = [];
  let killed = 0;
  const python = (args, signal) => {
    started.push({ at: readings.length, idleNow: readings.at(-1), what: args[0] });
    if (args[0] !== "clip" || started.filter((entry) => entry.what === "clip").length > 1) {
      return Promise.resolve(args[0] === "clip" ? cannedClip() : JSON.stringify({ ok: false, error: "not in this test" }));
    }
    /* The first clip measurement never finishes by itself: only an abort ends it. */
    return new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => { killed += 1; reject(Object.assign(new Error("aborted"), { name: "AbortError" })); });
      /* A runner that never kills the step would hang here; fail instead. */
      setTimeout(() => reject(new Error("the step was never killed")), 5_000).unref();
    });
  };
  const request = await runner.requestFilmSoundtrackPass(project.id, { idle, sleep: noSleep, python });
  await request.finished;
  for (const entry of started) assert.equal(entry.idleNow, true, `a measurement started while the queue had GPU work: ${JSON.stringify(started)}`);
  assert.equal(killed, 1, "the render that appeared mid-measurement killed the step");
  assert.ok(started.filter((entry) => entry.what === "clip").length >= 2, "the killed clip was measured again once the queue cleared");
  assert.equal(soundtrackEvents(project.shots[0].clipRunId).length, 1);
});

test("one pass at a time: a live lease refuses a second request, a stale one is taken over", async () => {
  const project = await makeFilm("film-lease");
  const now = Date.now();
  assert.equal(runner.takeFilmSoundtrackLease("someone-else", "other-project", now), true);
  const refused = await runner.requestFilmSoundtrackPass(project.id, { idle: ALWAYS_IDLE, sleep: noSleep, python: async () => cannedClip(), now: () => now + 1_000 });
  assert.equal(refused.accepted, false);
  assert.match(refused.reason, /already running; one runs at a time/);
  const taken = await runner.requestFilmSoundtrackPass(project.id, { idle: ALWAYS_IDLE, sleep: noSleep, python: async (args) => (args[0] === "clip" ? cannedClip() : JSON.stringify({ ok: false, error: "not in this test" })), now: () => now + 121_000 });
  assert.equal(taken.accepted, true, "a lease two minutes stale is taken over");
  await taken.finished;
});

test("only a settled Run whose file on disk is its receipt's output is measured", async () => {
  const project = await makeFilm("film-bytes", { settled: false });
  /* Shot 2's file no longer holds the bytes its receipt names. */
  const changed = path.join(process.env.COMFY_OUTPUT_DIR, project.shots[1].clip.subfolder, project.shots[1].clip.filename);
  await fs.appendFile(changed, Buffer.from("tampered"));
  const measured = [];
  const python = async (args) => {
    if (args[0] === "clip") measured.push(args[1]);
    return args[0] === "clip" ? cannedClip() : JSON.stringify({ ok: false, error: "not in this test" });
  };
  const request = await runner.requestFilmSoundtrackPass(project.id, { idle: ALWAYS_IDLE, sleep: noSleep, python });
  await request.finished;
  assert.deepEqual(measured.map((file) => path.basename(file)), ["shot-2.mp4"], "only the settled, untouched clip");
  assert.equal(soundtrackEvents(project.shots[0].clipRunId).length, 0, "a running Run is not measured");
  assert.equal(soundtrackEvents(project.shots[1].clipRunId).length, 0, "a file that is not the receipt's output is not measured");
  const status = runner.filmSoundtrackRunnerStatus();
  assert.match(status.detail, /its Run is not settled/);
  assert.match(status.detail, /the file on disk is not the receipt's output/);
  const bytes = await fs.readFile(changed);
  assert.notEqual(createHash("sha256").update(bytes).digest("hex"), "", "sanity");
});

/* A 1x1 grey PNG, written where the runner asked av_sync.py to put a spectrogram. */
const PNG_1X1 = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010800000000376ef9240000000a49444154789c63600000000200015e2f8d0a0000000049454e44ae426082", "hex");

test("the route reads: sync, onsets, a spectrogram under its sha ETag, a clip's own track as ADTS; POST only asks for a pass", async () => {
  const project = await makeFilm("film-route");
  const { NextRequest } = await import("next/server.js");
  const route = await import("@/app/api/projects/[projectId]/film/soundtrack/route");
  const python = async (args) => {
    const spectrogram = args.indexOf("--spectrogram");
    if (spectrogram >= 0) {
      await fs.mkdir(path.dirname(args[spectrogram + 1]), { recursive: true });
      await fs.writeFile(args[spectrogram + 1], PNG_1X1);
    }
    const meta = { width: 1, height: 1, pxPerSecond: 50, dbFloor: -100, dbCeiling: 0, fminHz: 30, fmaxHz: 20000 };
    if (args[0] === "clip") return JSON.stringify({ ...JSON.parse(cannedClip()), spectrogram: meta });
    if (args[0] === "song") return JSON.stringify({ ok: true, seconds: 6.5, frames: 156, onsets: [1, 2, 3], envelope: Array.from({ length: 156 }, (_, i) => (i % 24 === 0 ? 1 : 0)), spectrogram: meta });
    return JSON.stringify({ ok: false, error: "no needles in this test" });
  };
  const pass = await runner.requestFilmSoundtrackPass(project.id, { idle: ALWAYS_IDLE, sleep: noSleep, python });
  await pass.finished;
  const params = { params: Promise.resolve({ projectId: project.id }) };
  const get = (query, headers = {}) => route.GET(new NextRequest(`http://cockpit.test/api/projects/${project.id}/film/soundtrack?${new URLSearchParams(query)}`, { headers }), params);

  const sync = await get({ kind: "sync" });
  assert.equal(sync.status, 200);
  const body = await sync.json();
  assert.equal(body.cuts.length, 3);
  assert.equal(body.sync.state, "stale", "no needles were written, so none are shown");
  assert.equal((await get({ kind: "nonsense" })).status, 400);
  assert.equal((await get({ kind: "onsets" })).status, 400, "onsets needs a shot");
  const onsets = await (await get({ kind: "onsets", shot: project.shots[0].id })).json();
  assert.equal(onsets.frames, 49);

  const png = await get({ kind: "spectrogram", shot: project.shots[0].id });
  assert.equal(png.status, 200);
  assert.equal(png.headers.get("content-type"), "image/png");
  assert.equal(png.headers.get("x-spectrogram-db"), "-100,0");
  assert.deepEqual(Buffer.from(await png.arrayBuffer()), PNG_1X1);
  assert.equal((await get({ kind: "spectrogram", shot: project.shots[0].id }, { "if-none-match": png.headers.get("etag") })).status, 304);
  assert.equal((await get({ kind: "spectrogram", of: "song" })).status, 200);

  const track = await get({ kind: "track", shot: project.shots[0].id });
  assert.equal(track.status, 200);
  const adts = Buffer.from(await track.arrayBuffer());
  assert.ok(adts.length > 100 && adts[0] === 0xff && (adts[1] & 0xf0) === 0xf0, "ADTS frames: the clip's AAC, stream-copied");
  assert.equal((await get({ kind: "track", shot: project.shots[2].id })).status, 404, "a clip with no generated track has no track to play");

  const post = (projectId, body) => route.POST(new NextRequest(`http://cockpit.test/api/projects/${projectId}/film/soundtrack`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ projectId }) });
  assert.equal((await post(project.id, {})).status, 400, "only { action: measure }");
  assert.equal((await post("no-such-project", { action: "measure" })).status, 404);
  runner.takeFilmSoundtrackLease("another-pass", "elsewhere", Date.now());
  const busy = await post(project.id, { action: "measure" });
  assert.equal(busy.status, 409, "one pass at a time");
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'film-soundtrack.runner'").run();
});
