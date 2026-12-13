import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readerOutput } from "./song-reading-fixture.mjs";

/**
 * THE SONG'S BEATS WAIT FOR THE PROJECT'S ADMITTED WORK (completion matrix P0 #12).
 *
 * The typed grid (`PUT /timeline-edit`), the measured beats (`/song/beats`) and the song reading (`/song/reading`)
 * all decide what `projectBeatTimes` returns, and a queued Scene Builder shot plan reads that when the worker
 * reaches it. Each write therefore takes the project's own fence, `withProjectTimelineMutationMaintenance`, the
 * owner the timeline conversion and the beat cut already use. Driven through the real routes, the real store and
 * the real fence in the sandbox `tests/setup.mjs` gives this file; only the two Python analysers are replaced, by
 * a shell script that counts its calls and can be held mid-analysis so a job can be admitted while it runs.
 *
 *   1. the typed grid is refused while this project has an active job, and saved when only another project does;
 *   2. a measurement is refused BEFORE the analyser runs, and again at the WRITE when a job arrived during it;
 *   3. clearing the measurement is refused while a job is active;
 *   4. a reading is refused before the reader runs and at the write; a reading answered from the stored
 *      record writes nothing and is not refused; a correction (PATCH) is refused while a job is active.
 */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "song-write-fence-"));
after(() => fs.rm(sandbox, { recursive: true, force: true }));
const calls = path.join(sandbox, "calls.log");
const hold = path.join(sandbox, "hold");
const go = path.join(sandbox, "go");
const reading = path.join(sandbox, "reading.json");
const beats = path.join(sandbox, "beats.json");
await fs.writeFile(reading, JSON.stringify(readerOutput()));
const beatTimes = [];
for (let t = 0.25; t < 64; t += 0.5) beatTimes.push(Math.round(t * 1e4) / 1e4);
await fs.writeFile(beats, JSON.stringify({
  ok: true, bpm: 120, steady: true, offsetSeconds: 0.25, confidence: 5, constantGridWorstErrorSeconds: 0.004,
  trackedFrom: "full mix", beats: beatTimes, tempo: { start: 120, end: 120, min: 120, max: 120, spread: 0 }, alternates: [],
}));
/* Records the call, waits while a hold is set until the test says go, then prints the answer for its script. */
const fakePython = path.join(sandbox, "python");
await fs.writeFile(fakePython, [
  "#!/bin/sh",
  `echo "$1" >> "${calls}"`,
  `if [ -f "${hold}" ]; then while [ ! -f "${go}" ]; do sleep 0.02; done; fi`,
  `case "$1" in *beat_track.py) cat "${beats}" ;; *) cat "${reading}" ;; esac`,
  "",
].join("\n"), { mode: 0o755 });
process.env.COCKPIT_PYTHON = fakePython;
after(() => { delete process.env.COCKPIT_PYTHON; });

const store = await import("@/lib/projects/store");
const timelineRoute = await import("@/app/api/projects/[projectId]/timeline-edit/route");
const beatsRoute = await import("@/app/api/projects/[projectId]/song/beats/route");
const readingRoute = await import("@/app/api/projects/[projectId]/song/reading/route");
const { OUTPUT_DIR } = await import("@/lib/comfy/comfy-io");
const { cockpitDb } = await import("@/lib/server/sqlite");

const ctx = (projectId) => ({ params: Promise.resolve({ projectId }) });
async function send(handler, projectId, method, { body, query = "" } = {}) {
  const response = await handler(new Request(`http://sandbox/api/projects/${projectId}/song${query}`, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  }), ctx(projectId));
  return { status: response.status, body: await response.json() };
}
const analyserRuns = async (script) => (await fs.readFile(calls, "utf8").catch(() => ""))
  .split("\n").filter((line) => line.endsWith(script)).length;

async function projectWithSong() {
  const project = await store.createProject({ name: `Song fence ${randomUUID().slice(0, 8)}` });
  const ref = { filename: "song_fence.mp3", subfolder: `songs/${project.id}`, type: "output" };
  await fs.mkdir(path.join(OUTPUT_DIR, ref.subfolder), { recursive: true });
  await fs.writeFile(path.join(OUTPUT_DIR, ref.subfolder, ref.filename), Buffer.from(`audio bytes ${project.id}`));
  await store.setProjectSong(project.id, {
    ref, name: "Love Has a Shape", durationSeconds: 64.25, source: "radio", attachedAt: new Date().toISOString(),
    beatGrid: { version: 1, bpm: 100, offsetSeconds: 0 },
  });
  return store.getProject(project.id);
}

/** A queued Scene Builder shot plan: the job that reads `projectBeatTimes` when the worker reaches it. */
function admitShotPlan(projectId) {
  const id = randomUUID(), stamp = new Date().toISOString();
  cockpitDb().prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, payload_json, result_json, created_at, updated_at)
    VALUES (?, 'scene-builder-shot-plan', 'gpu', 'queued', ?, '{}', '{}', ?, ?)`).run(id, projectId, stamp, stamp);
  return () => cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE id = ?").run(id);
}

/** Runs `request` with the analyser held, admits a job once the analyser has started, then lets it finish. */
async function admitDuringAnalysis(projectId, script, request) {
  const before = await analyserRuns(script);
  await fs.writeFile(hold, "");
  let settle = () => undefined;
  try {
    const pending = request();
    for (let waited = 0; await analyserRuns(script) === before; waited += 20) {
      assert.ok(waited < 20_000, "the analyser was never started");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    settle = admitShotPlan(projectId);
    await fs.writeFile(go, "");
    return await pending;
  } finally {
    settle();
    await fs.rm(hold, { force: true });
    await fs.rm(go, { force: true });
  }
}

test("the typed beat grid waits for this project's admitted work, and only this project's", async () => {
  const project = await projectWithSong();
  const body = { action: "beats", bpm: 128, offsetSeconds: 0.5, expectedSong: { ref: project.song.ref, attachedAt: project.song.attachedAt } };
  const settle = admitShotPlan(project.id);
  try {
    const refused = await send(timelineRoute.PUT, project.id, "PUT", { body });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.match(refused.body.error, /Active generation work must settle/);
    assert.deepEqual((await store.getProject(project.id)).song.beatGrid, { version: 1, bpm: 100, offsetSeconds: 0 },
      "a refused grid leaves the grid the queued plan will read");
  } finally { settle(); }

  const elsewhere = admitShotPlan(`unrelated-${randomUUID()}`);
  try {
    const saved = await send(timelineRoute.PUT, project.id, "PUT", { body });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual((await store.getProject(project.id)).song.beatGrid, { version: 1, bpm: 128, offsetSeconds: 0.5 });
  } finally { elsewhere(); }
});

test("measuring the beats is refused before the analyser runs while this project has admitted work", async () => {
  const project = await projectWithSong();
  const before = await analyserRuns("beat_track.py");
  const settle = admitShotPlan(project.id);
  try {
    const refused = await send(beatsRoute.POST, project.id, "POST", { query: "/beats" });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.match(refused.body.error, /Active generation work must settle/);
    assert.equal(await analyserRuns("beat_track.py"), before, "no analysis is spent on a write that cannot land");
    assert.equal((await store.getProject(project.id)).song.measuredBeats, undefined);
  } finally { settle(); }

  const measured = await send(beatsRoute.POST, project.id, "POST", { query: "/beats" });
  assert.equal(measured.status, 200, JSON.stringify(measured.body));
  assert.equal(await analyserRuns("beat_track.py"), before + 1);
  assert.equal((await store.getProject(project.id)).song.measuredBeats.times.length, beatTimes.length);
});

test("a job admitted while the beats are being measured refuses the write", async () => {
  const project = await projectWithSong();
  const refused = await admitDuringAnalysis(project.id, "beat_track.py",
    () => send(beatsRoute.POST, project.id, "POST", { query: "/beats" }));
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.match(refused.body.error, /Active generation work must settle/);
  assert.equal((await store.getProject(project.id)).song.measuredBeats, undefined,
    "the measurement taken while the job was admitted is not stored under it");
});

test("clearing the measured beats waits for this project's admitted work", async () => {
  const project = await projectWithSong();
  assert.equal((await send(beatsRoute.POST, project.id, "POST", { query: "/beats" })).status, 200);
  const settle = admitShotPlan(project.id);
  try {
    const refused = await send(beatsRoute.DELETE, project.id, "DELETE", { query: "/beats" });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.ok((await store.getProject(project.id)).song.measuredBeats, "the measurement the queued plan reads is kept");
  } finally { settle(); }
  assert.equal((await send(beatsRoute.DELETE, project.id, "DELETE", { query: "/beats" })).status, 200);
  assert.equal((await store.getProject(project.id)).song.measuredBeats, undefined);
});

test("reading the song is refused before the reader runs while this project has admitted work", async () => {
  const project = await projectWithSong();
  const before = await analyserRuns("song_reader.py");
  const settle = admitShotPlan(project.id);
  try {
    const refused = await send(readingRoute.POST, project.id, "POST", { query: "/reading" });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.match(refused.body.error, /Active generation work must settle/);
    assert.equal(await analyserRuns("song_reader.py"), before, "the reader does not run for a write that cannot land");
    assert.equal((await store.getProject(project.id)).song.reading, undefined);
  } finally { settle(); }
});

test("a job admitted while the song is being read refuses the write", async () => {
  const project = await projectWithSong();
  const refused = await admitDuringAnalysis(project.id, "song_reader.py",
    () => send(readingRoute.POST, project.id, "POST", { query: "/reading" }));
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal((await store.getProject(project.id)).song.reading, undefined,
    "the reading taken while the job was admitted is not stored under it");
});

test("a stored reading is answered while a job is active, and a correction is refused", async () => {
  const project = await projectWithSong();
  const read = await send(readingRoute.POST, project.id, "POST", { query: "/reading" });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  const stored = (await store.getProject(project.id)).song;
  const settle = admitShotPlan(project.id);
  try {
    const reused = await send(readingRoute.POST, project.id, "POST", { query: "/reading" });
    assert.equal(reused.status, 200, JSON.stringify(reused.body));
    assert.equal(reused.body.reused, true, "the same bytes are answered from the record, which writes nothing");
    const refused = await send(readingRoute.PATCH, project.id, "PATCH", { query: "/reading", body: { beatSource: "reading" } });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.match(refused.body.error, /Active generation work must settle/);
    assert.deepEqual((await store.getProject(project.id)).song, stored, "neither verb moved the song the queued plan reads");
  } finally { settle(); }
  const corrected = await send(readingRoute.PATCH, project.id, "PATCH", { query: "/reading", body: { beatSource: "reading" } });
  assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
  assert.equal((await store.getProject(project.id)).song.beatSource, "reading");
});
