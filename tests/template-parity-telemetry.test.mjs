import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-parity-telemetry-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "telemetry.db");

const intelligence = await import("@/lib/qa/intelligence");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { cockpitDb } = await import("@/lib/server/sqlite");

const jobId = "parity-job";
const promptId = "11111111-1111-4111-8111-111111111111";
const graph = {
  "1": { class_type: "LoadImage", inputs: { image: "2.png" } },
  "2": { class_type: "SaveVideo", inputs: { video: ["1", 0] } },
};

test("submitted and executed workflow snapshots coexist and the parity receipt is mirrored", () => {
  const ts = new Date().toISOString();
  cockpitDb()
    .prepare(
      `INSERT INTO telemetry_render_attempts
       (id, job_id, kind, status, context_json, created_at, updated_at)
       VALUES (?, ?, 'render-stage', 'running', '{}', ?, ?)`,
    )
    .run(jobId, jobId, ts, ts);

  intelligence.recordRenderWorkflow({
    jobId,
    templateId: "ltx-i2v-reference",
    workflow: graph,
  });
  assert.deepEqual(
    intelligence.getSubmittedRenderWorkflow(jobId, "ltx-i2v-reference"),
    graph,
  );

  intelligence.recordExecutedRenderWorkflow({
    jobId,
    promptId,
    templateId: "ltx-i2v-reference",
    workflow: graph,
  });

  const snapshots = cockpitDb()
    .prepare(
      `SELECT template_id, workflow_json FROM telemetry_workflow_snapshots
       WHERE render_attempt_id = ? ORDER BY template_id`,
    )
    .all(jobId);
  assert.equal(snapshots.length, 2);
  assert.deepEqual(
    snapshots.map((row) => row.template_id),
    ["ltx-i2v-reference", "ltx-i2v-reference:executed"],
  );

  intelligence.updateRenderAttemptFromJob({
    id: jobId,
    kind: "render-stage",
    status: "running",
    projectId: "project",
    shotId: "shot",
    stage: "clip",
    result: {
      templateParity: {
        status: "verified",
        executedGraphSha256: "a".repeat(64),
      },
    },
    createdAt: ts,
    startedAt: ts,
    finishedAt: null,
  });
  const attempt = cockpitDb()
    .prepare("SELECT context_json FROM telemetry_render_attempts WHERE id = ?")
    .get(jobId);
  assert.deepEqual(JSON.parse(attempt.context_json).templateParity, {
    status: "verified",
    executedGraphSha256: "a".repeat(64),
  });
});

test("submitted lookup selects the snapshot named by the prepared stable hash", () => {
  const retryJobId = "parity-retry-job";
  const ts = new Date().toISOString();
  cockpitDb()
    .prepare(
      `INSERT INTO telemetry_render_attempts
       (id, job_id, kind, status, context_json, created_at, updated_at)
       VALUES (?, ?, 'render-stage', 'running', '{}', ?, ?)`,
    )
    .run(retryJobId, retryJobId, ts, ts);

  intelligence.recordRenderWorkflow({
    jobId: retryJobId,
    templateId: "ltx-i2v-reference",
    workflow: graph,
  });
  const laterRetry = structuredClone(graph);
  laterRetry["1"].inputs.image = "another.png";
  intelligence.recordRenderWorkflow({
    jobId: retryJobId,
    templateId: "ltx-i2v-reference",
    workflow: laterRetry,
  });

  assert.deepEqual(
    intelligence.getSubmittedRenderWorkflow(
      retryJobId,
      "ltx-i2v-reference",
      stableJsonSha256(graph),
    ),
    graph,
  );
  assert.equal(
    intelligence.getSubmittedRenderWorkflow(
      retryJobId,
      "ltx-i2v-reference",
      "f".repeat(64),
    ),
    null,
  );
});

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});
