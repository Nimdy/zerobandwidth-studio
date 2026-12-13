/**
 * A BATCH WHOSE WORKER DIED BLOCKS THE PROJECT FOREVER (2026-09-18).
 *
 * Measured: the studio was rebuilt under a running batch. Its worker vanished and
 * the ledger row stayed `running` with no GPU job beneath it, `busy: null`, the
 * card idle and `done: 0`. Killing it moved the row to `stopping`, which is
 * worse -- the worker that would have settled that stop was the thing that died.
 * `releaseStuckShots` could not help, because it releases SHOTS holding a prompt
 * and this row holds none, and `activeRenderBatch` then refuses every new batch
 * for that project.
 *
 * On an unattended overnight run that is the whole run, silently, with an idle
 * GPU.
 *
 * The test that matters most is the one that must NOT fire: a batch mid-clip has
 * a prompt id and a live GPU job for ~21 minutes on a 20-second take, with a row
 * that may never move. Killing that would be far worse than the wedge.
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-stuck-batch-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const jobs = await import("@/lib/projects/gpu-job-store");
const { releaseStuckBatches, STALE_LEDGER_MS } = await import("@/lib/projects/queue-admin");

let n = 0;
const freshProject = () => `project-batch-${++n}`;

async function writeProject(projectId) {
  const project = mkProject([mkShot({ id: "s1", status: "draft" })], {
    id: projectId,
    slug: projectId,
    name: `Batch ${projectId}`,
  });
  const existing = await fs
    .readFile(path.join(tmp, "db.json"), "utf8")
    .then(JSON.parse)
    .catch(() => ({ projects: [], __itemsMigrated: true }));
  existing.projects.push(project);
  await fs.writeFile(path.join(tmp, "db.json"), JSON.stringify(existing), "utf8");
}

const clockAfter = (ms) => () => Date.now() + ms;

beforeEach(() => fs.mkdir(tmp, { recursive: true }));
after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("a batch mid-render is never released, however long its row has been still", async () => {
  /* THE CASE THAT MUST NOT REGRESS. It names the prompt it waits on. */
  const projectId = freshProject();
  await writeProject(projectId);
  const batch = jobs.createRenderBatchJob(projectId, "auto-produce", ["s1"]);
  jobs.updateRenderBatchJob(batch.id, { currentPromptId: "a-live-prompt", currentStage: "clip" });

  const result = await releaseStuckBatches({ now: clockAfter(STALE_LEDGER_MS * 5) });
  assert.ok(!result.released.some((row) => row.batchId === batch.id), "a batch that names a live prompt is working");
});

test("a batch that just started is left alone", async () => {
  const projectId = freshProject();
  await writeProject(projectId);
  jobs.createRenderBatchJob(projectId, "auto-produce", ["s1"]);

  const result = await releaseStuckBatches({ now: clockAfter(30_000) });
  assert.deepEqual(result.released, [], "thirty seconds is not a wedge");
});

test("a batch with no prompt, no GPU work and a long-dead row is settled", async () => {
  const projectId = freshProject();
  await writeProject(projectId);
  const batch = jobs.createRenderBatchJob(projectId, "auto-produce", ["s1"]);

  /* Other tests' projects live in the same store and are stale under this clock
   * too, which is correct behaviour; assert on THIS batch rather than a count. */
  const result = await releaseStuckBatches({ now: clockAfter(STALE_LEDGER_MS + 60_000) });
  assert.ok(result.released.some((row) => row.batchId === batch.id), "the wedge is cleared");

  const settled = jobs.getRenderBatchJob(batch.id);
  assert.equal(settled.phase, "failed");
  assert.match(settled.error, /worker stopped without settling/);
  assert.match(settled.error, /start it again/, "it says what to do next");
});

test("a batch wedged in 'stopping' is settled too, because the stopper is what died", async () => {
  /* Killing a dead batch makes it worse: the request is recorded and nothing is
   * alive to honour it. That state must be reachable by the sweep. */
  const projectId = freshProject();
  await writeProject(projectId);
  const batch = jobs.createRenderBatchJob(projectId, "auto-produce", ["s1"]);
  jobs.requestStopRenderBatch(projectId);
  assert.equal(jobs.getRenderBatchJob(batch.id).phase, "stopping", "precondition: it is stuck stopping");

  const result = await releaseStuckBatches({ now: clockAfter(STALE_LEDGER_MS + 60_000) });
  assert.ok(result.released.some((row) => row.batchId === batch.id));
  assert.equal(jobs.getRenderBatchJob(batch.id).phase, "failed");
});

test("a finished batch is not touched", async () => {
  const projectId = freshProject();
  await writeProject(projectId);
  const batch = jobs.createRenderBatchJob(projectId, "auto-produce", ["s1"]);
  jobs.updateRenderBatchPhase(batch.id, "completed", { finishedAt: new Date().toISOString() });

  const result = await releaseStuckBatches({ now: clockAfter(STALE_LEDGER_MS * 4) });
  assert.ok(!result.released.some((row) => row.batchId === batch.id), "a settled batch is settled");
  assert.equal(jobs.getRenderBatchJob(batch.id).phase, "completed");
});
