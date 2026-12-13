import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "scene-builder-analysis-"));
process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");

const jobs = await import("@/lib/projects/gpu-job-store");
after(() => {
  delete process.env.COCKPIT_DB_PATH;
  fs.rmSync(sandbox, { recursive: true, force: true });
});

test("Scene Builder analysis is a durable single-flight orchestrated Run", () => {
  const projectId = randomUUID();
  const first = jobs.createSceneBuilderAnalysisJob({
    id: randomUUID(),
    projectId,
    scope: { kind: "project" },
    sources: [{
      artifactId: "a".repeat(64),
      originalName: "track1.png",
      declaredRole: "project-storyboard",
      extension: "png",
      mediaType: "image/png",
      byteLength: 123_456,
    }],
  });

  assert.equal(first.kind, "scene-builder-analysis");
  assert.equal(first.jobClass, "gpu");
  assert.equal(first.status, "queued");
  assert.equal(first.projectId, projectId);
  assert.equal(first.resourceType, "scene-builder-analysis");
  assert.equal(first.payload.operation, "scene-builder-reference-pack-analysis@1");
  assert.deepEqual(first.payload.scope, { kind: "project" });
  assert.equal(jobs.activeSceneBuilderAnalysisJob(projectId)?.id, first.id);
  assert.ok(jobs.listActiveGpuJobs().some((job) => job.id === first.id));

  assert.throws(
    () => jobs.createSceneBuilderAnalysisJob({
      id: randomUUID(),
      projectId,
      scope: { kind: "project" },
      sources: [{
        artifactId: "b".repeat(64),
        originalName: "style-bible.png",
        declaredRole: "series-style-bible",
        extension: "png",
        mediaType: "image/png",
        byteLength: 98_765,
      }],
    }),
    /ACTIVE_JOB_EXISTS/,
  );

  jobs.updateJob(first.id, {
    status: "succeeded",
    result: { adoption: "applied" },
    finishedAt: new Date().toISOString(),
  });
  assert.equal(jobs.activeSceneBuilderAnalysisJob(projectId), null);
});
