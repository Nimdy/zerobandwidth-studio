import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "motion-polish-job-ledger-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;

const jobs = await import("@/lib/projects/gpu-job-store");
const { initializeGenerationReceipt } = await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const {
  createMotionPolishInitialReceiptEvidence,
} = await import("@/lib/projects/motion-polish-contract");

const SOURCE = {
  ref: { filename: "source.mp4", subfolder: "video/project", type: "output" },
  runId: null,
  sha256: "1".repeat(64),
  byteLength: 400_000,
  receiptBinding: null,
};

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

function createRun(id, shotId = "shot-1") {
  const initial = createMotionPolishInitialReceiptEvidence({
    runId: id,
    projectId: "project-1",
    shotId,
    source: SOURCE,
    targetFps: 48,
  });
  return jobs.createMotionPolishJob({
    id,
    projectId: "project-1",
    shotId,
    payload: { source: SOURCE, targetFps: 48 },
    initialize: () => initializeGenerationReceipt({
      runId: id,
      evidenceEpoch: initial.evidenceEpoch,
      evidence: initial.evidence,
    }),
  });
}

test("a CPU Motion Polish Run and its complete initial receipt are created atomically", () => {
  const runId = "a1788a47-65a9-48df-8289-dde388b3e09a";
  const job = createRun(runId);
  assert.equal(job.kind, "motion-polish");
  assert.equal(job.jobClass, "cpu");
  assert.equal(job.status, "running");
  assert.equal(job.shotId, "shot-1");

  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.status, "available");
  assert.equal(receipt.links.intent.state, "present");
  assert.equal(receipt.links["input-artifact"].state, "present");
  assert.equal(receipt.links["workflow-package"].state, "not-applicable");
  assert.ok(Object.values(receipt.links).every((link) => link.explicit));

  assert.throws(
    () => createRun("b2788a47-65a9-48df-8289-dde388b3e09a"),
    /ACTIVE_JOB_EXISTS/,
  );
  jobs.updateJob(runId, {
    status: "succeeded",
    result: { adoption: "applied" },
    finishedAt: new Date().toISOString(),
  });
  assert.equal(jobs.getJob(runId)?.status, "succeeded");
});

test("receipt initialization failure rolls back the Motion Polish Run", () => {
  const runId = "c3788a47-65a9-48df-8289-dde388b3e09a";
  assert.throws(
    () => jobs.createMotionPolishJob({
      id: runId,
      projectId: "project-1",
      shotId: "shot-rollback",
      payload: { source: SOURCE, targetFps: 48 },
      initialize: () => {
        throw new Error("receipt fixture rejected");
      },
    }),
    /receipt fixture rejected/,
  );
  assert.equal(jobs.getJob(runId), null);
  assert.equal(readGenerationReceipt(runId).status, "unavailable");
});
