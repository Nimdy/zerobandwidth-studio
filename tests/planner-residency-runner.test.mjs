import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { IDENTITY, readerOutput } from "./song-reading-fixture.mjs";
import { DEFAULT_ANSWERS, installPlannerStub } from "./director-planner-stub.mjs";

/**
 * A PLANNING PASS STARTS THE PLANNER ONLY WHEN THE GPU IS IDLE (D6, enforced
 * 2026-09-25), THROUGH THE REAL RUNNER.
 *
 * The other half of the guardian's release (tests/planner-residency-guardian):
 * a still or a clip stops the planner, so a pass must not bring it back under
 * one. Everything is real -- the planning route, the runner, the song-notes
 * stage and its stage kit, the GPU ledger the runner reads, the queue
 * snapshot -- in an isolated data directory, on the Spark profile. The fakes
 * are the planner's service (health, start, stop) and the planner itself,
 * the canned stub the Director stage tests use. Nothing real is reached.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "planner-residency-runner-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
process.env.COMFY_URL = "http://127.0.0.1:9";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
await fs.mkdir(dataDir, { recursive: true });

const planner = installPlannerStub(DEFAULT_ANSWERS);
const stubFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith("http://127.0.0.1:8092")) throw new Error("the real planner must never be asked from a test");
  return stubFetch(url, init);
};

const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const store = await import("@/lib/projects/store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { buildSongReading } = await import("@/lib/projects/song-reading");
const routes = await import("@/lib/projects/planning/planning-route-server");
const jobs = await import("@/lib/projects/planning/job-store");
const runner = await import("@/lib/projects/planning/runner");
const { listActiveGpuJobs } = await import("@/lib/projects/gpu-job-store");
const { renderQueueSnapshot } = await import("@/lib/projects/queue-admin");
const residency = await import("@/lib/projects/planner-residency");

/* The planner's service, faked; the ledger is the real one unless a test overrides it. */
const service = { up: false, starts: 0, stops: 0, completionsAtStart: null };
let ledgerOverride = null;
/* ComfyUI under a d0 the Cockpit set for a BF16 Run, not yet returned; and the GPU worker's kicks. */
let comfyReturnPending = false;
let gpuWorkerKicks = 0;
/*
 * The pool the guarded start reads (GiB), and the guardian's restart of
 * ComfyUI for it: by default a healthy pool and a restart nothing may ask for.
 */
let pool = 100;
const NO_RESTART = async () => {
  throw new Error("this test never restarts ComfyUI for the planner");
};
let restartComfy = NO_RESTART;
const RUNNER_OPTIONS = {
  heartbeatMs: 20,
  expireMs: 5_000,
  maxAttempts: 3,
  holdRetryMs: 25,
  kickGpuWorker: () => {
    gpuWorkerKicks += 1;
  },
  plannerResidency: {
    comfyReturnPending: async () => comfyReturnPending,
    plannerUp: async () => service.up,
    startPlanner: async () => {
      service.starts += 1;
      service.completionsAtStart = planner.state.completions.length;
      service.up = true;
      return { ok: true, output: "planner brain online" };
    },
    stopPlanner: async () => {
      service.stops += 1;
      service.up = false;
      return { ok: true, output: "planner brain stopped" };
    },
    activeLedgerJobs: () => (ledgerOverride ? ledgerOverride() : listActiveGpuJobs()),
    readPoolGiB: async () => pool,
    restartComfyEmpty: (purpose, inside) => restartComfy(purpose, inside),
    settleWaitMs: 40,
    restartWaitMs: 40,
    poolPollMs: 10,
    startRetryMs: 600,
  },
};
runner.ensurePlanningRunner(RUNNER_OPTIONS);

after(async () => {
  runner.abandonPlanningRunnerForTests();
  globalThis.fetch = stubFetch;
  planner.restore();
  await fs.rm(sandbox, { recursive: true, force: true });
});

const made = [];
afterEach(async () => {
  ledgerOverride = null;
  while (made.length) await store.deleteProject(made.pop());
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, label, timeoutMs = 10_000) {
  const start = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await pause(10);
  }
}

async function projectWithSong() {
  const project = await store.createProject({ name: `Residency ${randomUUID().slice(0, 8)}` });
  made.push(project.id);
  const built = buildSongReading(readerOutput(), IDENTITY, "2026-09-25T01:00:00.000Z");
  assert.equal(built.ok, true);
  await store.setProjectSong(project.id, {
    ref: IDENTITY.ref, name: "Test Song", durationSeconds: 64.25, source: "upload", attachedAt: IDENTITY.attachedAt, reading: built.reading,
  });
  await store.updateProject(project.id, { treatment: "A slow song about keeping watch through the night." });
  return project;
}

function insertLedgerRow({ kind, stage = null, status = "queued" }) {
  const id = randomUUID();
  const now = new Date().toISOString();
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, ?, 'gpu', ?, 'p-residency-runner', NULL, ?, '{}', '{}', ?, ?)`,
  ).run(id, kind, status, stage, now, now);
  return id;
}

const settleLedgerRow = (id) =>
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);

const notesCalls = () => planner.completionsFor("song-notes").length;
const roomPasses = (projectId) => Number(cockpitDb().prepare("SELECT count(*) AS n FROM room_passes WHERE project_id = ?").get(projectId).n);

async function settled(planningJobId) {
  return waitFor(() => {
    const row = jobs.getPlanningJob(planningJobId);
    return row && !["queued", "running"].includes(row.status) ? row : null;
  }, `planning job ${planningJobId}`);
}

function resetService(up) {
  Object.assign(service, { up, starts: 0, stops: 0, completionsAtStart: null });
}

/* --------------------------------------------------------------------- */

test("a clip on the ledger holds the pass and the planner stays down; once it settles the pass starts the planner, then writes", async () => {
  resetService(false);
  const clip = insertLedgerRow({ kind: "render-stage", stage: "clip" });
  const project = await projectWithSong();
  const before = notesCalls();
  const { body } = await routes.queuePlanningRun(project.id, "song-notes", {});

  await pause(300); // a dozen hold retries
  const held = jobs.getPlanningJob(body.planningJobId);
  assert.equal(held.status, "queued", "the pass stays queued while the clip has the GPU");
  assert.equal(held.attempts, 0, "and is not counted as an attempt");
  assert.equal(service.starts, 0, "the planner is never started under a render");
  assert.equal(notesCalls(), before, "nothing was asked of the planner");
  const row = (await renderQueueSnapshot()).items.find((item) => item.jobId === body.planningJobId);
  assert.equal(row.waiting, residency.PLANNER_HOLD_FOR_RENDERS, "the queue says why it waits");

  settleLedgerRow(clip);
  const done = await settled(body.planningJobId);
  assert.equal(done.status, "done", done.error ?? "");
  assert.equal(service.starts, 1, "the idle GPU let the pass start the planner");
  assert.equal(service.completionsAtStart, before, "started before the pass's first planner call");
  assert.ok(notesCalls() > before, "then the pass wrote");
  assert.equal(service.stops, 0, "a planning pass never stops the planner");
  assert.equal(residency.readPlannerResidencyNotes().passHold, null, "the hold note is gone");
  const after = (await renderQueueSnapshot()).items.find((item) => item.jobId === body.planningJobId);
  assert.equal(after, undefined, "a finished pass leaves the queue");
});

test("with the planner up, a still on the ledger holds new passes: the guardian is releasing the planner for it", async () => {
  resetService(true);
  const still = insertLedgerRow({ kind: "render-stage", stage: "keyframe", status: "running" });
  const project = await projectWithSong();
  const before = notesCalls();
  const { body } = await routes.queuePlanningRun(project.id, "song-notes", {});

  await pause(300);
  assert.equal(jobs.getPlanningJob(body.planningJobId).status, "queued", "no new pass is claimed while a still renders");
  assert.equal(notesCalls(), before);

  settleLedgerRow(still);
  const done = await settled(body.planningJobId);
  assert.equal(done.status, "done", done.error ?? "");
  assert.equal(service.starts, 0, "already up: nothing to start");
});

test("with the planner up, other GPU work does not hold a pass: the board keeps its planner (D6)", async () => {
  resetService(true);
  const analysis = insertLedgerRow({ kind: "scene-builder-analysis" });
  try {
    const project = await projectWithSong();
    const { body } = await routes.queuePlanningRun(project.id, "song-notes", {});
    const done = await settled(body.planningJobId);
    assert.equal(done.status, "done", done.error ?? "");
    assert.equal(service.starts + service.stops, 0);
  } finally {
    settleLedgerRow(analysis);
  }
});

test("a render that lands between the claim and the planner call sends the pass back to the queue unattempted, and it runs once the GPU is idle", async () => {
  resetService(false);
  const project = await projectWithSong();
  const clip = { id: "race-clip", kind: "render-stage", jobClass: "gpu", status: "queued", resourceType: null, stage: "clip", payload: {} };
  /* Empty at the claim; the clip is on the ledger from the moment the pass is running. */
  let armed = false;
  let busy = true;
  ledgerOverride = () => {
    if (!armed) {
      armed = Boolean(cockpitDb().prepare("SELECT 1 FROM planning_jobs WHERE project_id = ? AND status = 'running'").get(project.id));
    }
    return armed && busy ? [clip] : [];
  };
  const before = notesCalls();
  const { body } = await routes.queuePlanningRun(project.id, "song-notes", {});

  await waitFor(() => armed, "the pass to be claimed");
  await pause(300);
  const held = jobs.getPlanningJob(body.planningJobId);
  assert.equal(held.status, "queued", "back in the queue, not failed");
  assert.equal(held.attempts, 0, "the attempt is given back");
  assert.equal(held.error, null);
  assert.equal(service.starts, 0);
  assert.equal(notesCalls(), before, "the planner was never asked");
  assert.equal(roomPasses(project.id), 0, "no room pass was opened for a call never made");

  busy = false;
  const done = await settled(body.planningJobId);
  assert.equal(done.status, "done", done.error ?? "");
  assert.equal(service.starts, 1);
});

test("ComfyUI still under the Cockpit's d0 holds the pass and kicks the GPU worker, which alone returns it; once returned, the pass starts the planner", async () => {
  resetService(false);
  comfyReturnPending = true;
  gpuWorkerKicks = 0;
  try {
    const project = await projectWithSong();
    const before = notesCalls();
    const { body } = await routes.queuePlanningRun(project.id, "song-notes", {});

    await pause(300);
    assert.equal(jobs.getPlanningJob(body.planningJobId).status, "queued", "held, unattempted");
    assert.equal(service.starts, 0, "the planner's 21 GB waits for the return");
    assert.equal(notesCalls(), before);
    assert.ok(gpuWorkerKicks >= 1, "the GPU worker was woken to make the return");
    const row = (await renderQueueSnapshot()).items.find((item) => item.jobId === body.planningJobId);
    assert.equal(row.waiting, residency.PLANNER_HOLD_FOR_COMFY_POLICY, "the queue says why it waits");

    comfyReturnPending = false;
    const done = await settled(body.planningJobId);
    assert.equal(done.status, "done", done.error ?? "");
    assert.equal(service.starts, 1);
  } finally {
    comfyReturnPending = false;
  }
});

/*
 * THE 2026-11-20 INCIDENT, THROUGH THE REAL RUNNER: an idle ledger, a pool a
 * resident ComfyUI still holds, and a restart the guardian may not make (its
 * budget is spent). The pass used to be sent into a start that died and FAIL
 * "not running"; now it goes back to the queue unattempted with the reason on
 * its /api/queue row, is not re-claimed straight into the same start, and runs
 * once the guardian can empty ComfyUI for the planner.
 */
test("a pass whose planner cannot start for memory is HELD in the queue with the reason, never failed, and runs once the guardian empties ComfyUI for it", async () => {
  resetService(false);
  pool = 20;
  const budgetSpent = "ComfyUI has been restarted 4 times in 15 minutes, the most an optional restart may add to";
  const restarts = [];
  restartComfy = async (purpose) => {
    restarts.push({ purpose, ran: false });
    return { kind: "refused", reason: budgetSpent };
  };
  try {
    const project = await projectWithSong();
    const before = notesCalls();
    const { body } = await routes.queuePlanningRun(project.id, "song-notes", {});

    await waitFor(() => restarts.length >= 1, "the guardian to be asked to empty ComfyUI");
    await pause(150);
    const held = jobs.getPlanningJob(body.planningJobId);
    assert.equal(held.status, "queued", "held, not failed");
    assert.equal(held.attempts, 0, "the attempt is given back");
    assert.equal(held.error, null);
    assert.equal(service.starts, 0, "nothing was started into a pool the planner does not fit");
    assert.equal(notesCalls(), before, "the planner was never asked");
    assert.equal(restarts.length, 1, "not re-claimed straight into the same start");
    const row = (await renderQueueSnapshot()).items.find((item) => item.jobId === body.planningJobId);
    assert.match(row.waiting, /the pool had 20\.0 GiB available after \d+ s, and it needs 28 GiB/, "the queue says why it waits");
    assert.ok(row.waiting.includes(budgetSpent), "and why ComfyUI was not emptied for it");

    restartComfy = async (purpose, inside) => {
      restarts.push({ purpose, ran: true });
      pool = 90;
      return { kind: "restarted", record: { id: "restart-1" }, after: await inside() };
    };
    const done = await settled(body.planningJobId);
    assert.equal(done.status, "done", done.error ?? "");
    assert.equal(service.starts, 1, "started once ComfyUI was emptied for it");
    assert.equal(restarts.filter((entry) => entry.ran).length, 1);
    assert.match(restarts[0].purpose, /^the planner brain \(song-notes/);
    assert.ok(notesCalls() > before, "then the pass wrote");
  } finally {
    pool = 100;
    restartComfy = NO_RESTART;
  }
});
