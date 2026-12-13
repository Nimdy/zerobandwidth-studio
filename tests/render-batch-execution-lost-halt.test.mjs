/**
 * A RENDER BATCH HALTS WHEN COMFYUI LOSES ONE OF ITS RUNS (2026-09-26).
 *
 * Once the shot clip lane could settle a prompt ComfyUI lost (it used to hold
 * the Run, and the batch with it, forever), a batch would have counted one
 * failed shot and sent the next into the same death: on the DGX Spark a BF16
 * clip OOM-kills ComfyUI at load every time, so an unattended batch would
 * kill ComfyUI once per remaining shot. It halts instead, as failed, with the
 * lost Run's own reason, and starts nothing more.
 *
 * Driven through the real batch loop (`runBatch` -> `runStage` ->
 * `waitForRenderJob`) against the real ledger and project store in this file's
 * isolated database. Until 2026-11-23 it entered through `resumeRenderBatch`;
 * the batch is paused since then (`lib/recovery/authority.ts`), resume refuses,
 * and the loop is entered directly, as the worker enters it. A batch left
 * running from before the pause still runs this loop when it is stopped, and
 * the code is kept for an un-pause. The batch is resumed on a shot whose Run
 * the worker has already settled, which is exactly the state `waitForRenderJob`
 * reads; the GPU worker it wakes finds nothing to claim, and ComfyUI is a dead
 * port that nothing here reaches. Each "next" shot is a stored lip-sync take,
 * which the batch refuses without starting anything (`deadEngineRefusal`), so
 * reaching it is visible in the counts and a regression fails at once instead
 * of starting a real admission.
 *
 * Break-tested 2026-09-26: dropping the `haltBatchOnExecutionLoss` call from
 * `runStage` fails the two halt tests (the batch goes on to the next shot and
 * ends "2 of 2 shot(s) failed."); halting on EVERY failed Run fails the
 * ordinary-failure test; dropping the Workflow Package kind from
 * `executionLostReason` fails the keyframe test.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";

process.env.COMFY_URL = "http://127.0.0.1:9";
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith("http://127.0.0.1:9/")) {
    throw new TypeError("fetch failed: this test answers no ComfyUI call");
  }
  return realFetch(url, init);
};

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-batch-lost-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { runBatch, getRenderBatch } = await import("@/lib/projects/render-batch-server");

after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

const LOST = "ComfyUI holds neither the accepted prompt nor a history for it across 12 checks over 45s; the render is lost "
  + "(a ComfyUI restart loses every prompt it had accepted). Read this before rendering the shot again: MemAvailable fell "
  + "from 61234 MB before submission to 812 MB while it was in flight (60422 MB), and a ComfyUI that was OOM-killed will "
  + "be killed again by the same shot under the same memory mode.";

async function writeProject(projectId, shots) {
  const project = mkProject(shots, { id: projectId, slug: projectId, name: projectId });
  await fs.writeFile(path.join(tmp, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }), "utf8");
}

async function settledBatch(projectId, ms = 20_000) {
  const until = Date.now() + ms;
  for (;;) {
    const state = getRenderBatch(projectId);
    if (["completed", "failed", "stopped"].includes(state.phase)) return state;
    if (Date.now() > until) assert.fail(`the batch never settled: ${JSON.stringify(state)}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** A batch already at `shotId`'s `stage`, waiting on `runId`: what a resume after a restart reads. */
function batchWaitingOn(projectId, mode, targets, shotId, stage, runId) {
  const batch = jobs.createRenderBatchJob(projectId, mode, targets);
  jobs.updateRenderBatchJob(batch.id, { currentShotId: shotId, currentStage: stage, currentPromptId: runId });
  return batch;
}

/** A shot clip Run the worker settled as failed, with or without the lost verdict. */
function settledClipRun(projectId, shotId, batchId, { lost }) {
  const run = jobs.createRenderStageJob({ projectId, shotId, stage: "clip", parentId: batchId });
  jobs.updateJob(run.id, {
    status: "failed",
    lastError: lost ? LOST : "LTX reference output quarantined: the executed graph differs.",
    finishedAt: new Date().toISOString(),
    result: lost
      ? { phase: "failed", executionLost: { status: "execution-lost", ok: false, message: LOST } }
      : { phase: "failed", templateParity: { status: "failed", ok: false } },
  });
  return run.id;
}

function jobsForShot(shotId) {
  return cockpitDb().prepare("SELECT id FROM cockpit_jobs WHERE shot_id = ? AND kind != 'render-batch'").all(shotId);
}

test("a batch whose clip ComfyUI lost halts as failed with the lost reason, and never starts the next shot", async () => {
  const projectId = "batch-lost-clip";
  await writeProject(projectId, [
    mkShot({ id: "lost-1", label: "Opening", keyframe: ref("a.png", "keyframes/a") }),
    mkShot({ id: "next-1", index: 1, label: "Second", method: "lipsync" }),
  ]);
  const batch = batchWaitingOn(projectId, "finalize-high", ["lost-1", "next-1"], "lost-1", "clip", "pending");
  const runId = settledClipRun(projectId, "lost-1", batch.id, { lost: true });
  jobs.updateRenderBatchJob(batch.id, { currentPromptId: runId });

  await runBatch(batch.id);
  const state = await settledBatch(projectId);

  assert.equal(state.phase, "failed");
  assert.match(state.error, /^Halted: ComfyUI lost the accepted clip render of "Opening", so the 1 remaining shot\(s\) were not started/);
  assert.ok(state.error.endsWith(LOST), "the lost Run's own reason, memory readings and all");
  assert.equal(state.done, 1);
  assert.equal(state.failed, 1);
  assert.deepEqual(jobsForShot("next-1"), [], "nothing was started for the next shot");
});

test("a batch whose keyframe ComfyUI lost (the Workflow Package lane) halts the same way", async () => {
  const projectId = "batch-lost-keyframe";
  await writeProject(projectId, [
    mkShot({ id: "lost-2", label: "Opening" }),
    mkShot({ id: "next-2", index: 1, label: "Second", method: "lipsync" }),
  ]);
  const batch = batchWaitingOn(projectId, "generate-all", ["lost-2", "next-2"], "lost-2", "keyframe", "pending");
  const runId = `wp-lost-${Date.now()}`;
  const now = new Date().toISOString();
  /*
   * The ledger's own trigger admits a Workflow Package row only as `admitting`
   * and in its resource's shape; this is the smallest row that passes. The
   * worker's settlement is then written as it would leave it.
   */
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, parent_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'workflow-package', 'gpu', 'admitting', ?, 'lost-2', 'keyframe', ?, 'project-keyframe', 'lost-2', ?, '{}', ?, ?)`,
  ).run(
    runId,
    projectId,
    batch.id,
    JSON.stringify({ resource: { type: "project-keyframe", id: "lost-2", sourceSnapshot: { projectId, shotId: "lost-2" } } }),
    now,
    now,
  );
  cockpitDb().prepare(
    "UPDATE cockpit_jobs SET status = 'failed', last_error = ?, result_json = ?, finished_at = ? WHERE id = ?",
  ).run(
    LOST,
    JSON.stringify({ workflowPackageTerminalIntent: { contractVersion: 1, status: "failed", kind: "execution-lost", reason: LOST, recordedAt: now } }),
    now,
    runId,
  );
  assert.equal(jobs.getJob(runId)?.status, "failed", "the fixture is a settled Run");
  jobs.updateRenderBatchJob(batch.id, { currentPromptId: runId });

  await runBatch(batch.id);
  const state = await settledBatch(projectId);

  assert.equal(state.phase, "failed");
  assert.match(state.error, /^Halted: ComfyUI lost the accepted keyframe render of "Opening"/);
  assert.deepEqual(jobsForShot("next-2"), [], "nothing was started for the next shot");
});

test("an ordinary failed shot does not halt the batch: it moves on to the next shot", async () => {
  const projectId = "batch-ordinary-failure";
  await writeProject(projectId, [
    mkShot({ id: "failed-3", label: "Opening", keyframe: ref("a.png", "keyframes/a") }),
    mkShot({ id: "next-3", index: 1, label: "Second", method: "lipsync" }),
  ]);
  const batch = batchWaitingOn(projectId, "finalize-high", ["failed-3", "next-3"], "failed-3", "clip", "pending");
  const runId = settledClipRun(projectId, "failed-3", batch.id, { lost: false });
  jobs.updateRenderBatchJob(batch.id, { currentPromptId: runId });

  await runBatch(batch.id);
  const state = await settledBatch(projectId);

  assert.equal(state.done, 2, "the second shot was reached");
  assert.doesNotMatch(state.error ?? "", /Halted/);
});
