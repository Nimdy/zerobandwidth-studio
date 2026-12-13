import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const { batchOwnsRenderJob } = await import("@/lib/projects/render-batch-server");

const base = {
  id: "run-owned",
  kind: "render-stage",
  jobClass: "gpu",
  status: "running",
  projectId: "project-a",
  shotId: "shot-a",
  stage: "clip",
  parentId: "batch-a",
  mode: null,
  payload: {},
  result: {},
  promptId: null,
  stopRequested: false,
  attempt: 1,
  leaseOwner: null,
  leaseExpiresAt: null,
  workerGeneration: null,
  lastError: null,
  createdAt: "2026-07-13T00:00:00.000Z",
  updatedAt: "2026-07-13T00:00:00.000Z",
  startedAt: null,
  finishedAt: null,
};

test("a batch recognizes only its exact child shot/stage Run", () => {
  assert.equal(batchOwnsRenderJob(base, "batch-a", "shot-a", "clip"), true);
  assert.equal(batchOwnsRenderJob({ ...base, parentId: null }, "batch-a", "shot-a", "clip"), false);
  assert.equal(batchOwnsRenderJob({ ...base, parentId: "batch-b" }, "batch-a", "shot-a", "clip"), false);
  assert.equal(batchOwnsRenderJob({ ...base, shotId: "shot-b" }, "batch-a", "shot-a", "clip"), false);
  assert.equal(batchOwnsRenderJob({ ...base, stage: "keyframe" }, "batch-a", "shot-a", "clip"), false);
});

test("batch stop checks ownership before requesting a child stop", async () => {
  const source = await readFile(
    new URL("../lib/projects/render-batch-server.ts", import.meta.url),
    "utf8",
  );
  const guard = source.indexOf("if (!batchOwnsRenderJob(job, batchId, shotId, stage))");
  const stop = source.indexOf("requestStopJob(job.id)", guard);
  assert.ok(guard >= 0, "waitForRenderJob must validate the batch-child relationship");
  assert.ok(stop > guard, "a foreign Run must be rejected before any stop request");
});
