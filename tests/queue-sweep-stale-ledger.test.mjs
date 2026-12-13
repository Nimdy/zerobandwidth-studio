/**
 * A LEDGER THAT SAYS "RUNNING" IS NOT PROOF THAT ANYTHING IS (2026-09-17).
 *
 * Measured this session: a job sat at `running` for 34 minutes after its ComfyUI
 * prompt had died. The sweep skipped it every pass, because it trusted the
 * ledger's own word -- so the shot, and the heavy-work lock behind it, stayed
 * held until a person noticed. On an unattended overnight run that is the whole
 * run.
 *
 * The release is deliberately narrow, and the test that matters most here is the
 * one that must NOT release: a genuinely rendering job is always in ComfyUI's
 * queue, and a 20-second clip takes ~21 minutes during which its ledger row may
 * never move. Killing that would be far worse than the wedge this fixes.
 *
 * Corrected 2026-09-26: while a worker holds a Run its heartbeat writes the row
 * every five seconds, so a stale row means NO worker has touched it (a dead
 * Next, or a worker that cannot claim), and a ComfyUI that died under a live
 * worker is that worker's to settle (lib/projects/accepted-prompt-absence.ts),
 * not this sweep's. The "may never move" cases below still model the dead
 * worker, which is what the sweep is for.
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-stale-ledger-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const jobs = await import("@/lib/projects/gpu-job-store");
const { releaseStuckShots, STALE_LEDGER_MS } = await import("@/lib/projects/queue-admin");

const PROJECT = "project-stale";
/* One shot per test: the ledger refuses a second active job for the same shot
 * (ACTIVE_JOB_EXISTS), which is its own guard and not what is under test here. */
let nextShot = 0;
const freshShot = () => `shot-${++nextShot}`;

/** A shot owned by `promptId`, exactly as the worker leaves it mid-render. */
async function writeFixture(promptId, shotId, status = "rendering") {
  const shot = { ...mkShot({ id: shotId, status, stage: "clip" }), promptId };
  const project = mkProject([shot], { id: PROJECT, slug: "stale-ledger", name: "Stale ledger" });
  await fs.mkdir(tmp, { recursive: true });
  await fs.writeFile(
    path.join(tmp, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
}

async function readShot() {
  const db = JSON.parse(await fs.readFile(path.join(tmp, "db.json"), "utf8"));
  return db.projects[0].shots[0];
}

/**
 * A ledger row that claims to be running, written NOW.
 *
 * `updateJob` stamps its own `updatedAt`, so a row cannot be backdated. The age
 * is expressed instead by moving the sweep's clock forward, which is the same
 * comparison from the other side and keeps the store honest.
 */
function runningJob(shotId) {
  const job = jobs.createRenderStageJob({ projectId: PROJECT, shotId, stage: "clip" });
  jobs.updateJob(job.id, { status: "running", promptId: job.id });
  return job;
}

/** A clock `ageMs` after the row was written. */
const clockAfter = (ageMs) => () => Date.now() + ageMs;

beforeEach(() => fs.mkdir(tmp, { recursive: true }));

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("a long render still in ComfyUI's queue is never released, however old its row", async () => {
  /* THE CASE THAT MUST NOT REGRESS. A 20s clip takes ~21 minutes and its ledger
   * row may not move once. Presence in the queue is what proves it is alive. */
  const shotId = freshShot();
  const job = runningJob(shotId);
  await writeFixture(job.id, shotId);
  const result = await releaseStuckShots({
    readQueue: async () => [{ promptId: job.id, running: true, guess: "clip" }],
    now: clockAfter(STALE_LEDGER_MS * 3),
  });
  assert.deepEqual(result.released, [], "a job ComfyUI is running is alive by definition");
  assert.equal((await readShot()).status, "rendering");
});

test("a row that just left the queue is left alone, because settling takes a moment", async () => {
  /* Between ComfyUI finishing and the worker settling the row, the prompt is
   * gone and the status still reads running. That window is seconds. */
  const shotId = freshShot();
  const job = runningJob(shotId);
  await writeFixture(job.id, shotId);
  const result = await releaseStuckShots({ readQueue: async () => [], now: clockAfter(5_000) });
  assert.deepEqual(result.released, [], "a freshly-finished prompt is not a dead one");
  assert.equal((await readShot()).status, "rendering");
});

test("a row claiming to run long after its prompt vanished is released", async () => {
  /* The measured wedge: ledger says running, ComfyUI has never heard of it, and
   * nothing has moved for far longer than settling takes. */
  const shotId = freshShot();
  const job = runningJob(shotId);
  await writeFixture(job.id, shotId);
  const observed = [];
  const result = await releaseStuckShots({
    readQueue: async () => [],
    now: clockAfter(STALE_LEDGER_MS + 60_000),
    observe: async (promptId) => {
      observed.push(promptId);
      return { state: "absent" };
    },
  });
  assert.deepEqual(observed, [job.id], "ComfyUI's queue and history were asked about exactly this prompt");
  assert.deepEqual(result.released, ["Stale ledger · Shot"], "the wedge is cleared");
  const persisted = await readShot();
  assert.equal(persisted.status, "failed");
  assert.equal(persisted.promptId, null);
});

test("a job still waiting its turn in the Cockpit's queue is never released, however long it has waited", async () => {
  /* 2026-09-25: behind a long clip queue, 39 shots whose jobs were queued (not yet
   * sent to ComfyUI) were released by one sweep; each job then rendered in full
   * and was thrown away because it no longer owned its shot. */
  const shotId = freshShot();
  const job = jobs.createRenderStageJob({ projectId: PROJECT, shotId, stage: "clip" });
  assert.equal(jobs.getJob(job.id).status, "queued", "the fixture is a job that has not been claimed");
  await writeFixture(job.id, shotId, "queued");
  const result = await releaseStuckShots({ readQueue: async () => [], now: clockAfter(STALE_LEDGER_MS * 5) });
  assert.deepEqual(result.released, [], "waiting in the Cockpit's queue is live work");
  assert.equal((await readShot()).status, "queued");
});

/*
 * THE QUEUE IS NOT ENOUGH (2026-09-26). A stale row is one no WORKER has
 * touched for twelve minutes (a worker's heartbeat writes the row every five
 * seconds), and a prompt that FINISHED in that time has left the queue and
 * sits in ComfyUI's history. Releasing its shot made the returning worker
 * verify the finished clip and then discard it. Break-tested 2026-09-26:
 * releasing on the queue alone fails "finished while no worker ran" and "cannot
 * be asked"; checking only the ledger id against the queue fails "the prompt
 * ComfyUI minted is in the queue"; observing the ledger id instead of
 * `job.promptId` fails "the prompt ComfyUI minted is the one asked".
 */
test("a stale row whose prompt finished while no worker ran is not released", async () => {
  const shotId = freshShot();
  const job = runningJob(shotId);
  await writeFixture(job.id, shotId);
  const result = await releaseStuckShots({
    readQueue: async () => [],
    now: clockAfter(STALE_LEDGER_MS + 60_000),
    observe: async () => ({
      state: "terminal",
      status: { phase: "completed", output: { filename: "done.mp4", subfolder: "video", type: "output" }, error: null, queuePosition: -1 },
    }),
  });
  assert.deepEqual(result.released, [], "a finished prompt belongs to the worker that settles it");
  assert.equal((await readShot()).status, "rendering");
});

test("a stale row ComfyUI cannot be asked about is not released", async () => {
  const shotId = freshShot();
  const job = runningJob(shotId);
  await writeFixture(job.id, shotId);
  const result = await releaseStuckShots({
    readQueue: async () => [],
    now: clockAfter(STALE_LEDGER_MS + 60_000),
    observe: async () => ({ state: "indeterminate", error: "ComfyUI history observation returned HTTP 502." }),
  });
  assert.deepEqual(result.released, []);
  assert.equal((await readShot()).status, "rendering");
});

/** A running row whose ComfyUI prompt id is not its ledger id (the ordinary lane may take ComfyUI's). */
function runningJobWithComfyId(shotId, comfyPromptId) {
  const job = jobs.createRenderStageJob({ projectId: PROJECT, shotId, stage: "clip" });
  jobs.updateJob(job.id, { status: "running", promptId: comfyPromptId });
  return job;
}

test("the prompt ComfyUI minted is in the queue: a stale row whose ledger id differs is still live", async () => {
  const shotId = freshShot();
  const job = runningJobWithComfyId(shotId, "comfy-minted-queue");
  await writeFixture(job.id, shotId);
  const result = await releaseStuckShots({
    readQueue: async () => [{ promptId: "comfy-minted-queue", running: true, guess: "clip" }],
    now: clockAfter(STALE_LEDGER_MS * 3),
    observe: async () => ({ state: "absent" }),
  });
  assert.deepEqual(result.released, [], "ComfyUI is running it under the id it gave it");
  assert.equal((await readShot()).status, "rendering");
});

test("the prompt ComfyUI minted is the one asked: ComfyUI still holding it keeps the shot", async () => {
  const shotId = freshShot();
  const job = runningJobWithComfyId(shotId, "comfy-minted-history");
  await writeFixture(job.id, shotId);
  const result = await releaseStuckShots({
    readQueue: async () => [],
    now: clockAfter(STALE_LEDGER_MS + 60_000),
    // The ledger id is unknown to ComfyUI; the id it minted has a finished history.
    observe: async (promptId) => (promptId === "comfy-minted-history"
      ? { state: "terminal", status: { phase: "failed", output: null, error: "boom", queuePosition: -1 } }
      : { state: "absent" }),
  });
  assert.deepEqual(result.released, []);
  assert.equal((await readShot()).status, "rendering");
});

test("an unreadable queue still changes nothing, stale row or not", async () => {
  /* "I could not ask" is not "nothing is running" -- the existing rule, which
   * this change must not weaken. */
  const shotId = freshShot();
  const job = runningJob(shotId);
  await writeFixture(job.id, shotId);
  const result = await releaseStuckShots({
    readQueue: async () => { throw new Error("queue transport down"); },
    now: clockAfter(STALE_LEDGER_MS * 2),
  });
  assert.deepEqual(result.released, []);
  assert.match(result.skipped ?? "", /could not be verified/i);
  assert.equal((await readShot()).status, "rendering");
});
