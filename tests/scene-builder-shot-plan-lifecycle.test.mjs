import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "scene-builder-shot-plan-"));
process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");

const jobs = await import("@/lib/projects/gpu-job-store");

after(() => {
  delete process.env.COCKPIT_DB_PATH;
  fs.rmSync(sandbox, { recursive: true, force: true });
});

test("Scene Builder Shot planning is a durable single-flight orchestrated Run", () => {
  const projectId = randomUUID();
  const sessionId = randomUUID();
  const sceneId = randomUUID();
  const first = jobs.createSceneBuilderShotPlanJob({
    id: randomUUID(),
    projectId,
    sessionId,
    sourceSetSha256: "a".repeat(64),
    styleConceptSha256: "b".repeat(64),
    styleProofRunId: randomUUID(),
    styleProofArtifactSha256: "c".repeat(64),
    sceneIds: [sceneId],
    scopeLabel: "Scene 1",
  });

  assert.equal(first.kind, "scene-builder-shot-plan");
  assert.equal(first.jobClass, "gpu");
  assert.equal(first.status, "queued");
  assert.equal(first.projectId, projectId);
  assert.equal(first.resourceType, "scene-builder-shot-plan");
  assert.equal(first.resourceId, sessionId);
  assert.equal(first.payload.operation, "scene-builder-shot-planning@1");
  assert.equal(first.payload.sessionId, sessionId);
  assert.deepEqual(first.payload.sceneIds, [sceneId]);
  assert.equal(first.payload.scopeLabel, "Scene 1");
  assert.equal(jobs.activeSceneBuilderShotPlanJob(projectId, sessionId)?.id, first.id);
  assert.ok(jobs.listActiveGpuJobs().some((job) => job.id === first.id));

  assert.throws(
    () => jobs.createSceneBuilderShotPlanJob({
      id: randomUUID(),
      projectId,
      sessionId,
      sourceSetSha256: "d".repeat(64),
      styleConceptSha256: "e".repeat(64),
      styleProofRunId: randomUUID(),
      styleProofArtifactSha256: "f".repeat(64),
      sceneIds: [randomUUID()],
      scopeLabel: "Scene 1",
    }),
    /ACTIVE_JOB_EXISTS/,
  );

  jobs.updateJob(first.id, {
    status: "succeeded",
    result: { adoption: "applied" },
    finishedAt: new Date().toISOString(),
  });
  assert.equal(jobs.activeSceneBuilderShotPlanJob(projectId, sessionId), null);
});
