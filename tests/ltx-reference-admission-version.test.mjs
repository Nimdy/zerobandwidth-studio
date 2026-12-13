import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ltxAdmissionState } from "./helpers.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-ltx-admission-version-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");

const jobs = await import("@/lib/projects/gpu-job-store");
const sqlite = await import("@/lib/server/sqlite");
const snapshots = await import("@/lib/projects/ltx-reference-snapshot");
const runEvidence = await import("@/lib/projects/run-evidence");
const promptAuthorship = await import("@/lib/projects/prompt-authorship-evidence-server");

after(() => {
  delete process.env.COCKPIT_DB_PATH;
  fs.rmSync(tmp, { recursive: true, force: true });
});

const LEGACY_V2_SNAPSHOT = {
  version: 2,
  rawPrompt: "A subject walks through the frame.",
  seed: 43,
  sourceKeyframe: {
    filename: "keyframe.png",
    subfolder: "keyframes",
    type: "output",
  },
  frozenKeyframe: {
    filename: "ltx_reference_run.png",
    subfolder: "",
    type: "input",
  },
  sourceKeyframeIdentity: { sha256: "a".repeat(64), byteLength: 12_345 },
  admissionState: ltxAdmissionState(),
  outputPrefix: "video/reference/shot_ltx_reference",
  method: "motion",
  motionEngine: "ltx",
  timeline: {
    width: 960,
    height: 544,
    fps: 24,
    requestedDurationSeconds: 5.04,
  },
};

function validV3Snapshot({ runId, projectId, shotId }) {
  const currentPromptSha256 = createHash("sha256")
    .update(LEGACY_V2_SNAPSHOT.rawPrompt)
    .digest("hex");
  const authorship = promptAuthorship.parsePromptAuthorshipEvidence({
    version: 1,
    projectId,
    shotId,
    kind: "exact",
    state: "exact",
    currentPromptSha256,
  });
  assert.ok(authorship);
  const evidence = runEvidence.createServerOwnedLtxReferenceChaosIntent({
    current: {
      runId,
      recordedAt: "2026-07-13T12:00:00.000Z",
      projectId,
      shotId,
      prompt: LEGACY_V2_SNAPSHOT.rawPrompt,
      referenceImage: LEGACY_V2_SNAPSHOT.frozenKeyframe.filename,
      seed: LEGACY_V2_SNAPSHOT.seed,
      outputPrefix: LEGACY_V2_SNAPSHOT.outputPrefix,
      frozenReferenceSha256: LEGACY_V2_SNAPSHOT.sourceKeyframeIdentity.sha256,
      frozenReferenceByteLength:
        LEGACY_V2_SNAPSHOT.sourceKeyframeIdentity.byteLength,
      promptAuthorship: authorship,
    },
  });
  return {
    ...LEGACY_V2_SNAPSHOT,
    version: 3,
    intent: { runEvidence: evidence },
  };
}

function insertReferenceRow({ id, status, projectId, shotId, snapshot }) {
  const now = new Date().toISOString();
  sqlite.cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, shot_id, stage,
       payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'render-stage', 'gpu', ?, ?, ?, 'clip', ?, '{}', ?, ?)`,
  ).run(
    id,
    status,
    projectId,
    shotId,
    JSON.stringify({
      stage: "clip",
      lane: "ltx-template-reference",
      referenceSnapshot: snapshot,
    }),
    now,
    now,
  );
}

test("new LTX reference admission rejects snapshot v2 as legacy recovery only", () => {
  assert.throws(
    () => jobs.createRenderStageJob({
      projectId: "application-version-gate-project",
      shotId: "shot-1",
      stage: "clip",
      lane: "ltx-template-reference",
      referenceSnapshot: LEGACY_V2_SNAPSHOT,
    }),
    /snapshot v2 is legacy recovery only; new admissions require version 3/i,
  );
});

test("SQLite rejects v2 but accepts v3 for guarded admitting rows", () => {
  assert.throws(
    () => insertReferenceRow({
      id: "sqlite-rejected-v2",
      status: "admitting",
      projectId: "sqlite-version-gate-v2",
      shotId: "shot-v2",
      snapshot: LEGACY_V2_SNAPSHOT,
    }),
    /malformed LTX reference Run admission/i,
  );

  const acceptedRunId = "33333333-3333-4333-8333-333333333333";
  const projectId = "sqlite-version-gate-v3";
  const shotId = "shot-v3";
  const v3 = validV3Snapshot({ runId: acceptedRunId, projectId, shotId });
  assert.ok(snapshots.parseLtxReferenceJobSnapshot(v3, {
    expectedRunId: acceptedRunId,
  }));
  insertReferenceRow({
    id: acceptedRunId,
    status: "admitting",
    projectId,
    shotId,
    snapshot: v3,
  });

  const persisted = sqlite.cockpitDb()
    .prepare("SELECT payload_json FROM cockpit_jobs WHERE id = ?")
    .get(acceptedRunId);
  assert.equal(JSON.parse(persisted.payload_json).referenceSnapshot.version, 3);
});

test("SQLite rejects a v3 snapshot cross-linked to a different Run id", () => {
  const snapshotRunId = "44444444-4444-4444-8444-444444444444";
  const v3 = validV3Snapshot({
    runId: snapshotRunId,
    projectId: "sqlite-cross-link-project",
    shotId: "shot-cross-link",
  });
  assert.throws(
    () => insertReferenceRow({
      id: "55555555-5555-4555-8555-555555555555",
      status: "admitting",
      projectId: "sqlite-cross-link-project",
      shotId: "shot-cross-link",
      snapshot: v3,
    }),
    /malformed LTX reference Run admission/i,
  );
});

test("SQLite cannot convert an existing generic row into a malformed admitting LTX Run", () => {
  const runId = "66666666-6666-4666-8666-666666666666";
  const now = new Date().toISOString();
  sqlite.cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, shot_id, stage,
       payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'render-stage', 'gpu', 'queued', ?, ?, 'clip', ?, '{}', ?, ?)`,
  ).run(
    runId,
    "sqlite-update-gate-project",
    "sqlite-update-gate-shot",
    JSON.stringify({ stage: "clip" }),
    now,
    now,
  );

  assert.throws(
    () => sqlite.cockpitDb().prepare(
      `UPDATE cockpit_jobs
       SET status = 'admitting', payload_json = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      JSON.stringify({
        stage: "clip",
        lane: "ltx-template-reference",
        referenceSnapshot: LEGACY_V2_SNAPSHOT,
      }),
      now,
      runId,
    ),
    /malformed LTX reference Run admission/i,
  );
  assert.equal(jobs.getJob(runId).status, "queued");
});

test("legacy v2 snapshots remain parseable for recovery", () => {
  assert.deepEqual(
    snapshots.parseLtxReferenceJobSnapshot(LEGACY_V2_SNAPSHOT),
    LEGACY_V2_SNAPSHOT,
  );
});
