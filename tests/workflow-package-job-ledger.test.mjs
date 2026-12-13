import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "workflow-package-job-ledger-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;

// Start from the immediately preceding cockpit_jobs shape. Importing the
// server module must add resource identity without requiring a reset.
const legacyDb = new DatabaseSync(process.env.COCKPIT_DB_PATH);
legacyDb.exec(`
  CREATE TABLE cockpit_jobs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    job_class TEXT NOT NULL,
    status TEXT NOT NULL,
    project_id TEXT NOT NULL,
    shot_id TEXT,
    stage TEXT,
    parent_id TEXT,
    mode TEXT,
    payload_json TEXT NOT NULL DEFAULT '{}',
    result_json TEXT NOT NULL DEFAULT '{}',
    prompt_id TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    stop_requested INTEGER NOT NULL DEFAULT 0,
    lease_owner TEXT,
    lease_expires_at TEXT,
    worker_generation INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );
`);
legacyDb.close();

const { cockpitDb } = await import("@/lib/server/sqlite");
const jobs = await import("@/lib/projects/gpu-job-store");
const {
  gpuBusy,
  reserveHeavyGpuForWorker,
  withDirectHeavyGpu,
} = await import("@/lib/projects/gpu-busy");
const {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
} = await import("@/lib/projects/destructive-admission");
const { initializeGenerationReceipt } = await import("@/lib/receipts/ledger");

const db = cockpitDb();
const CANONICAL_UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const IDENTITY = (job) => ({
  id: job.id,
  resourceType: job.resourceType,
  resourceId: job.resourceId,
});

function projectKeyframePayload(projectId, shotId) {
  return {
    resource: {
      type: "project-keyframe",
      id: shotId,
      sourceSnapshot: { projectId, shotId },
    },
  };
}

function projectStyleProofPayload(projectId, resourceId) {
  return {
    resource: {
      type: "project-style-proof",
      id: resourceId,
      sourceSnapshot: { projectId },
    },
  };
}

function ltxClipCandidatePayload(projectId, shotId, candidateId) {
  return {
    resource: {
      type: "ltx-clip-candidate",
      id: candidateId,
      sourceSnapshot: { projectId, shotId, candidateId },
    },
  };
}

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("schema migration adds nullable resource identity to an existing job ledger", () => {
  const columns = db.prepare("PRAGMA table_info(cockpit_jobs)").all();
  assert.equal(columns.some((column) => column.name === "resource_type"), true);
  assert.equal(columns.some((column) => column.name === "resource_id"), true);
});

test("Workflow Package admission accepts only an exact server-reserved canonical UUID v4", () => {
  const reservedId = "a1788a47-65a9-48df-8289-dde388b3e09a";
  const reserved = jobs.createWorkflowPackageJobAdmitting({
    id: reservedId,
    resourceType: "item",
    resourceId: "server-reserved-id",
    payload: { packageId: "z-image-turbo" },
  });
  assert.equal(reserved.id, reservedId);
  assert.equal(jobs.getJob(reservedId)?.id, reservedId);
  jobs.failWorkflowPackageJobAdmission(IDENTITY(reserved), "Fixture settled.");

  const generated = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: "internally-generated-id",
    payload: { packageId: "z-image-turbo" },
  });
  assert.match(generated.id, CANONICAL_UUID_V4);
  assert.notEqual(generated.id, reservedId);
  jobs.failWorkflowPackageJobAdmission(IDENTITY(generated), "Fixture settled.");

  for (const [index, id] of [
    "A1788A47-65A9-48DF-8289-DDE388B3E09A",
    "a1788a47-65a9-18df-8289-dde388b3e09a",
    "a1788a47-65a9-48df-1289-dde388b3e09a",
    "not-a-uuid",
    " a1788a47-65a9-48df-8289-dde388b3e09a",
  ].entries()) {
    assert.throws(
      () => jobs.createWorkflowPackageJobAdmitting({
        id,
        resourceType: "item",
        resourceId: `invalid-server-reserved-id-${index}`,
        payload: { packageId: "z-image-turbo" },
      }),
      /server-reserved Workflow Package Run id must be a canonical UUID v4/i,
    );
    assert.equal(
      jobs.activeWorkflowPackageJobForResource(
        "item",
        `invalid-server-reserved-id-${index}`,
      ),
      null,
    );
  }

  for (const [index, id] of [
    Buffer.from(reservedId),
    { toString: () => reservedId },
    42,
    null,
  ].entries()) {
    const resourceId = `non-string-server-reserved-id-${index}`;
    assert.throws(
      () => jobs.createWorkflowPackageJobAdmitting({
        id,
        resourceType: "item",
        resourceId,
        payload: { packageId: "z-image-turbo" },
      }),
      /server-reserved Workflow Package Run id must be a canonical UUID v4/i,
    );
    assert.equal(
      jobs.latestWorkflowPackageJobForResource("item", resourceId),
      null,
    );
  }
});

test("a replayed server-reserved Workflow Package Run id fails without replacing its terminal Run", () => {
  const reservedId = "01c28280-6981-4870-a72e-d80162ff147f";
  const original = jobs.createWorkflowPackageJobAdmitting({
    id: reservedId,
    resourceType: "item",
    resourceId: "reserved-replay-original",
    payload: { packageId: "z-image-turbo", marker: "original" },
  });
  jobs.failWorkflowPackageJobAdmission(IDENTITY(original), "Fixture settled.");

  assert.throws(
    () => jobs.createWorkflowPackageJobAdmitting({
      id: reservedId,
      resourceType: "item",
      resourceId: "reserved-replay-candidate",
      payload: { packageId: "z-image-turbo", marker: "replacement" },
    }),
    /WORKFLOW_PACKAGE_RUN_ID_EXISTS/,
  );
  assert.deepEqual(jobs.getJob(reservedId)?.payload, {
    packageId: "z-image-turbo",
    marker: "original",
  });
  assert.equal(
    jobs.latestWorkflowPackageJobForResource("item", "reserved-replay-candidate"),
    null,
  );
});

test("receipt initialization composes atomically with admitting Run creation", () => {
  const initializedRunId = "4bf15af2-a2fb-464a-b521-031c3f982461";
  const initialized = jobs.createWorkflowPackageJobAdmitting({
    id: initializedRunId,
    resourceType: "item",
    resourceId: "atomic-receipt-success",
    payload: { packageId: "z-image-turbo" },
    initialize(job) {
      initializeGenerationReceipt({
        runId: job.id,
        evidenceEpoch: "workflow-package-atomic-admission-v1:success",
      });
    },
  });
  assert.equal(initialized.id, initializedRunId);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM generation_receipt_events WHERE run_id = ?")
      .get(initialized.id).n,
    9,
  );
  jobs.failWorkflowPackageJobAdmission(IDENTITY(initialized), "Fixture settled.");

  const reservedRollbackRunId = "5dbbb25c-b46b-4d98-a373-0113aecffb39";
  let rolledBackRunId = null;
  assert.throws(
    () => jobs.createWorkflowPackageJobAdmitting({
      id: reservedRollbackRunId,
      resourceType: "item",
      resourceId: "atomic-receipt-rollback",
      payload: { packageId: "z-image-turbo" },
      initialize(job) {
        rolledBackRunId = job.id;
        initializeGenerationReceipt({
          runId: job.id,
          evidenceEpoch: "workflow-package-atomic-admission-v1:rollback",
        });
        throw new Error("forced initialization rollback");
      },
    }),
    /forced initialization rollback/,
  );
  assert.equal(rolledBackRunId, reservedRollbackRunId);
  assert.equal(jobs.getJob(rolledBackRunId), null);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM generation_receipt_events WHERE run_id = ?")
      .get(rolledBackRunId).n,
    0,
  );
  assert.equal(
    jobs.activeWorkflowPackageJobForResource("item", "atomic-receipt-rollback"),
    null,
  );

  assert.throws(
    () => jobs.createWorkflowPackageJobAdmitting({
      resourceType: "item",
      resourceId: "async-initializer",
      payload: { packageId: "z-image-turbo" },
      initialize: async () => undefined,
    }),
    /must be synchronous/i,
  );
  assert.equal(
    jobs.activeWorkflowPackageJobForResource("item", "async-initializer"),
    null,
  );
});

test("an admitting Workflow Package Run durably owns one exact resource and snapshots JSON", () => {
  const payload = {
    packageId: "z-image-turbo",
    revisionId: `z-image-turbo@sha256:${"a".repeat(64)}`,
    bindings: { prompt: "An exact product portrait.", seed: 42 },
  };
  const job = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: "item-one",
    payload,
  });

  payload.bindings.prompt = "Mutated after admission.";
  assert.equal(job.kind, "workflow-package");
  assert.equal(job.jobClass, "gpu");
  assert.equal(job.status, "admitting");
  assert.equal(job.projectId, jobs.WORKFLOW_PACKAGE_LIBRARY_PROJECT_ID);
  assert.equal(job.resourceType, "item");
  assert.equal(job.resourceId, "item-one");
  assert.equal(job.shotId, null);
  assert.equal(jobs.getJob(job.id).payload.bindings.prompt, "An exact product portrait.");
  assert.equal(jobs.activeWorkflowPackageJobForResource("item", "item-one")?.id, job.id);
  assert.equal(jobs.latestWorkflowPackageJobForResource("item", "item-one")?.id, job.id);
  assert.deepEqual(
    jobs.listActiveWorkflowPackageJobs().map((candidate) => candidate.id),
    [job.id],
  );

  assert.throws(
    () => jobs.createWorkflowPackageJobAdmitting({
      resourceType: "item",
      resourceId: "item-one",
      payload: { packageId: "same-resource" },
    }),
    /ACTIVE_JOB_EXISTS/,
  );

  const other = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: "item-two",
    payload: { packageId: "different-resource" },
  });
  assert.equal(other.status, "admitting");
  jobs.failWorkflowPackageJobAdmission(IDENTITY(job), "Fixture settled.");
  jobs.failWorkflowPackageJobAdmission(IDENTITY(other), "Fixture settled.");
  const successor = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: "item-one",
    payload: { packageId: "successor" },
  });
  assert.notEqual(successor.id, job.id);
  jobs.stopWorkflowPackageJobAdmission(IDENTITY(successor));
});

test("a project-keyframe Workflow Package Run durably owns its exact project Shot", () => {
  const projectId = "project-keyframe-ledger-project";
  const shotId = "project-keyframe-ledger-shot";
  const job = jobs.createWorkflowPackageJobAdmitting({
    projectId,
    shotId,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: shotId,
    payload: projectKeyframePayload(projectId, shotId),
  });

  assert.equal(job.projectId, projectId);
  assert.equal(job.shotId, shotId);
  assert.equal(job.stage, "keyframe");
  assert.equal(job.resourceType, "project-keyframe");
  assert.equal(job.resourceId, shotId);
  assert.deepEqual(jobs.getJob(job.id)?.payload, projectKeyframePayload(projectId, shotId));
  for (const [column, value] of [
    ["project_id", "another-project"],
    ["shot_id", "another-shot"],
    ["stage", "clip"],
  ]) {
    assert.throws(
      () => db.prepare(`UPDATE cockpit_jobs SET ${column} = ? WHERE id = ?`)
        .run(value, job.id),
      /identity and payload are immutable/i,
      column,
    );
  }
  jobs.failWorkflowPackageJobAdmission(IDENTITY(job), "Fixture settled.");
});

test("an LTX clip candidate Workflow Package Run durably owns its exact project Shot candidate", () => {
  const projectId = "ltx-clip-candidate-ledger-project";
  const shotId = "ltx-clip-candidate-ledger-shot";
  const candidateId = "ltx-clip-candidate-ledger-candidate";
  const job = jobs.createWorkflowPackageJobAdmitting({
    projectId,
    shotId,
    stage: "clip",
    resourceType: "ltx-clip-candidate",
    resourceId: candidateId,
    payload: ltxClipCandidatePayload(projectId, shotId, candidateId),
  });

  assert.equal(job.projectId, projectId);
  assert.equal(job.shotId, shotId);
  assert.equal(job.stage, "clip");
  assert.equal(job.resourceType, "ltx-clip-candidate");
  assert.equal(job.resourceId, candidateId);
  assert.deepEqual(
    jobs.getJob(job.id)?.payload,
    ltxClipCandidatePayload(projectId, shotId, candidateId),
  );
  for (const [index, candidate] of [
    {
      resourceType: "ltx-clip-candidate",
      resourceId: `${candidateId}:library`,
      payload: ltxClipCandidatePayload(projectId, shotId, `${candidateId}:library`),
    },
    {
      projectId,
      shotId,
      stage: "keyframe",
      resourceType: "ltx-clip-candidate",
      resourceId: `${candidateId}:stage`,
      payload: ltxClipCandidatePayload(projectId, shotId, `${candidateId}:stage`),
    },
    {
      projectId,
      shotId,
      stage: "clip",
      resourceType: "ltx-clip-candidate",
      resourceId: `${candidateId}:cross-project`,
      payload: ltxClipCandidatePayload("another-project", shotId, `${candidateId}:cross-project`),
    },
    {
      projectId,
      shotId,
      stage: "clip",
      resourceType: "ltx-clip-candidate",
      resourceId: `${candidateId}:cross-shot`,
      payload: ltxClipCandidatePayload(projectId, "another-shot", `${candidateId}:cross-shot`),
    },
    {
      projectId,
      shotId,
      stage: "clip",
      resourceType: "ltx-clip-candidate",
      resourceId: `${candidateId}:cross-resource`,
      payload: ltxClipCandidatePayload(projectId, shotId, "another-candidate"),
    },
  ].entries()) {
    assert.throws(
      () => jobs.createWorkflowPackageJobAdmitting(candidate),
      /malformed Workflow Package Run admission/i,
      `ltx-clip-candidate scope drift case ${index}`,
    );
  }
  jobs.failWorkflowPackageJobAdmission(IDENTITY(job), "Fixture settled.");
});

test("a project-style-proof Workflow Package Run owns an exact project without claiming a Shot", () => {
  const projectId = "project-style-proof-ledger-project";
  const resourceId = `project-style-proof-ledger:${"a".repeat(64)}`;
  const job = jobs.createWorkflowPackageJobAdmitting({
    projectId,
    resourceType: "project-style-proof",
    resourceId,
    payload: projectStyleProofPayload(projectId, resourceId),
  });

  assert.equal(job.projectId, projectId);
  assert.equal(job.shotId, null);
  assert.equal(job.stage, null);
  assert.equal(job.resourceType, "project-style-proof");
  assert.equal(job.resourceId, resourceId);
  assert.equal(
    jobs.activeWorkflowPackageJobForResource("project-style-proof", resourceId)?.id,
    job.id,
  );
  jobs.failWorkflowPackageJobAdmission(IDENTITY(job), "Fixture settled.");

  for (const [index, candidate] of [
    {
      resourceType: "project-style-proof",
      resourceId: `${resourceId}:library`,
      payload: projectStyleProofPayload(projectId, `${resourceId}:library`),
    },
    {
      projectId,
      shotId: "forbidden-shot",
      resourceType: "project-style-proof",
      resourceId: `${resourceId}:shot`,
      payload: projectStyleProofPayload(projectId, `${resourceId}:shot`),
    },
    {
      projectId,
      stage: "keyframe",
      resourceType: "project-style-proof",
      resourceId: `${resourceId}:stage`,
      payload: projectStyleProofPayload(projectId, `${resourceId}:stage`),
    },
    {
      projectId,
      resourceType: "project-style-proof",
      resourceId: `${resourceId}:cross-project`,
      payload: projectStyleProofPayload("another-project", `${resourceId}:cross-project`),
    },
    {
      projectId,
      resourceType: "project-style-proof",
      resourceId: `${resourceId}:cross-resource`,
      payload: projectStyleProofPayload(projectId, "another-resource"),
    },
  ].entries()) {
    assert.throws(
      () => jobs.createWorkflowPackageJobAdmitting(candidate),
      /malformed Workflow Package Run admission/i,
      `project-style-proof scope drift case ${index}`,
    );
  }
});

test("copied projects may reuse a Shot id without sharing package ownership", () => {
  const shotId = "copied-shot-id";
  const firstProjectId = "copied-project-a";
  const secondProjectId = "copied-project-b";
  const first = jobs.createWorkflowPackageJobAdmitting({
    projectId: firstProjectId,
    shotId,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: shotId,
    payload: projectKeyframePayload(firstProjectId, shotId),
  });
  const second = jobs.createWorkflowPackageJobAdmitting({
    projectId: secondProjectId,
    shotId,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: shotId,
    payload: projectKeyframePayload(secondProjectId, shotId),
  });

  const firstScope = {
    projectId: firstProjectId,
    shotId,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: shotId,
  };
  const secondScope = { ...firstScope, projectId: secondProjectId };
  assert.equal(
    jobs.activeWorkflowPackageJobForProjectResource(firstScope)?.id,
    first.id,
  );
  assert.equal(
    jobs.activeWorkflowPackageJobForProjectResource(secondScope)?.id,
    second.id,
  );
  assert.equal(
    jobs.latestWorkflowPackageJobForProjectResource(firstScope)?.id,
    first.id,
  );
  assert.equal(
    jobs.latestWorkflowPackageJobForProjectResource(secondScope)?.id,
    second.id,
  );

  assert.throws(
    () => jobs.createWorkflowPackageJobAdmitting({
      projectId: firstProjectId,
      shotId,
      stage: "keyframe",
      resourceType: "project-keyframe",
      resourceId: shotId,
      payload: projectKeyframePayload(firstProjectId, shotId),
    }),
    /ACTIVE_JOB_EXISTS/,
  );
  jobs.failWorkflowPackageJobAdmission(IDENTITY(first), "Fixture settled.");
  jobs.failWorkflowPackageJobAdmission(IDENTITY(second), "Fixture settled.");
});

test("SQLite rejects library/project scope drift and project-keyframe source cross-link drift", () => {
  const projectId = "project-keyframe-scope-project";
  const shotId = "project-keyframe-scope-shot";
  const exact = {
    projectId,
    shotId,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: shotId,
    payload: projectKeyframePayload(projectId, shotId),
  };
  const cases = [
    {
      ...exact,
      projectId: undefined,
      shotId: undefined,
      stage: undefined,
    },
    { ...exact, stage: "clip" },
    { ...exact, resourceId: "another-shot" },
    {
      ...exact,
      payload: {
        ...exact.payload,
        resource: { ...exact.payload.resource, type: "item" },
      },
    },
    {
      ...exact,
      payload: {
        ...exact.payload,
        resource: {
          ...exact.payload.resource,
          sourceSnapshot: { projectId: "another-project", shotId },
        },
      },
    },
    {
      ...exact,
      payload: {
        ...exact.payload,
        resource: {
          ...exact.payload.resource,
          sourceSnapshot: { projectId, shotId: "another-shot" },
        },
      },
    },
    {
      projectId,
      shotId,
      stage: "keyframe",
      resourceType: "item",
      resourceId: "library-item-with-project-scope",
      payload: { packageId: "z-image-turbo" },
    },
  ];

  for (const [index, candidate] of cases.entries()) {
    assert.throws(
      () => jobs.createWorkflowPackageJobAdmitting(candidate),
      /malformed Workflow Package Run admission/i,
      `scope drift case ${index}`,
    );
  }
  assert.equal(
    cases
      .filter((candidate) => candidate.resourceType !== "project-keyframe")
      .some((candidate) => jobs.activeWorkflowPackageJobForResource(
        candidate.resourceType,
        candidate.resourceId,
      )),
    false,
  );
  assert.throws(
    () => jobs.activeWorkflowPackageJobForResource(
      "project-keyframe",
      shotId,
    ),
    /require exact project \+ Shot scope/i,
  );
});

test("project-keyframe packages and render Runs share one active owner per Shot in both insertion orders", () => {
  function createRender(kind, projectId, shotId) {
    return kind === "render-stage"
      ? jobs.createRenderStageJob({ projectId, shotId, stage: "keyframe" })
      : jobs.insertHistoricalRenderChainJobForTests({
          projectId,
          shotId,
          engine: "motion",
          targetSec: 12,
          fps: 24,
        });
  }

  for (const renderKind of ["render-stage", "render-chain"]) {
    for (const firstKind of ["render", "package"]) {
      const projectId = `shared-shot-${renderKind}-${firstKind}`;
      const shotId = "shot-one";
      let render = null;
      let packageJob = null;
      let collision = null;
      try {
        if (firstKind === "render") {
          render = createRender(renderKind, projectId, shotId);
          try {
            packageJob = jobs.createWorkflowPackageJobAdmitting({
              projectId,
              shotId,
              stage: "keyframe",
              resourceType: "project-keyframe",
              resourceId: shotId,
              payload: projectKeyframePayload(projectId, shotId),
            });
          } catch (error) {
            collision = error;
          }
        } else {
          packageJob = jobs.createWorkflowPackageJobAdmitting({
            projectId,
            shotId,
            stage: "keyframe",
            resourceType: "project-keyframe",
            resourceId: shotId,
            payload: projectKeyframePayload(projectId, shotId),
          });
          try {
            render = createRender(renderKind, projectId, shotId);
          } catch (error) {
            collision = error;
          }
        }
      } finally {
        if (render) {
          jobs.updateJob(render.id, {
            status: "failed",
            finishedAt: new Date().toISOString(),
          });
        }
        if (packageJob) {
          jobs.failWorkflowPackageJobAdmission(IDENTITY(packageJob), "Fixture settled.");
        }
      }
      assert.match(
        collision?.message ?? "",
        /ACTIVE_JOB_EXISTS/,
        `${renderKind} must collide when ${firstKind} owns the Shot first`,
      );
    }
  }
});

test("payload validation rejects lossy or non-plain JSON before a Run exists", () => {
  for (const [index, payload] of [
    { invalid: undefined },
    { invalid: Number.NaN },
    { invalid: new Date() },
  ].entries()) {
    assert.throws(
      () => jobs.createWorkflowPackageJobAdmitting({
        resourceType: "item",
        resourceId: `invalid-${index}`,
        payload,
      }),
      /plain JSON|finite JSON/i,
    );
  }
});

test("only the exact admitting resource can activate or terminalize admission", () => {
  const unreceipted = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: "unreceipted-activation",
    payload: { packageId: "z-image-turbo" },
  });
  assert.equal(jobs.activateWorkflowPackageJob(IDENTITY(unreceipted)), null);
  assert.equal(jobs.getJob(unreceipted.id)?.status, "admitting");
  jobs.failWorkflowPackageJobAdmission(IDENTITY(unreceipted), "Receipt was not initialized.");

  const queuedCandidate = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: "exact-activation",
    payload: { packageId: "z-image-turbo" },
    initialize(job) {
      initializeGenerationReceipt({
        runId: job.id,
        evidenceEpoch: "workflow-package-exact-activation-v1:test",
        evidence: {
          "input-artifact": {
            state: "not-applicable",
            payload: { reason: "Fixture package declares no input artifacts." },
          },
        },
      });
    },
  });
  assert.equal(
    jobs.activateWorkflowPackageJob({
      ...IDENTITY(queuedCandidate),
      resourceId: "stale-resource",
    }),
    null,
  );
  assert.equal(jobs.getJob(queuedCandidate.id).status, "admitting");
  assert.equal(
    jobs.updateJob(queuedCandidate.id, { status: "queued" }).status,
    "admitting",
    "the generic writer cannot bypass exact activation",
  );
  const queued = jobs.activateWorkflowPackageJob(IDENTITY(queuedCandidate));
  assert.equal(queued.status, "queued");
  assert.equal(jobs.activateWorkflowPackageJob(IDENTITY(queuedCandidate)), null);
  assert.equal(
    jobs.failWorkflowPackageJobAdmission(IDENTITY(queuedCandidate), "Too late."),
    null,
  );

  const failedCandidate = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "location",
    resourceId: "exact-failure",
    payload: { packageId: "z-image-turbo" },
  });
  const failed = jobs.failWorkflowPackageJobAdmission(
    IDENTITY(failedCandidate),
    "Receipt initialization failed.",
  );
  assert.equal(failed.status, "failed");
  assert.equal(failed.lastError, "Receipt initialization failed.");
  assert.ok(failed.finishedAt);
  assert.equal(jobs.activeWorkflowPackageJobForResource("location", "exact-failure"), null);
  assert.equal(jobs.latestWorkflowPackageJobForResource("location", "exact-failure")?.id, failed.id);

  jobs.updateJob(queued.id, { status: "failed", finishedAt: new Date().toISOString() });
});

test("conditioned admission requires one exact ready Run-input lease", () => {
  const createConditioned = (resourceId) => {
    let inputEvent = null;
    const job = jobs.createWorkflowPackageJobAdmitting({
      resourceType: "item",
      resourceId,
      payload: { packageId: "conditioned-fixture" },
      initialize(created) {
        const receipt = initializeGenerationReceipt({
          runId: created.id,
          evidenceEpoch: `workflow-package-conditioned-activation:${resourceId}`,
          evidence: {
            "input-artifact": {
              state: "present",
              payload: {
                contractVersion: 2,
                bindingId: "input:source-image:0",
                role: "source-image",
                ordinal: 0,
                mediaKind: "image",
                artifactId: `sha256:${"a".repeat(64)}`,
                sha256: "a".repeat(64),
                byteLength: 12,
                locator: {
                  filename: `source-image-0-${"a".repeat(64)}.png`,
                  subfolder: `zerobandwidth-runs/${created.id}`,
                  type: "input",
                },
                producer: { state: "missing", reason: "Fixture source." },
                derivedFrom: { state: "not-applicable", reason: "Fixture source." },
              },
            },
          },
        });
        inputEvent = receipt.events.find(
          (event) => event.eventKey === "initial:input-artifact",
        );
      },
    });
    assert.ok(inputEvent);
    return { job, inputEvent };
  };

  const missing = createConditioned("conditioned-input-row-missing");
  assert.equal(jobs.activateWorkflowPackageJob(IDENTITY(missing.job)), null);
  assert.equal(jobs.getJob(missing.job.id).status, "admitting");
  jobs.failWorkflowPackageJobAdmission(IDENTITY(missing.job), "Fixture settled.");

  const nonReady = createConditioned("conditioned-input-row-not-ready");
  const at = new Date().toISOString();
  const filename = `source-image-0-${"a".repeat(64)}.png`;
  const subfolder = `zerobandwidth-runs/${nonReady.job.id}`;
  db.prepare(
    `INSERT INTO workflow_package_run_inputs (
       run_id, role, ordinal, receipt_event_id, artifact_sha256, byte_length,
       extension, filename, subfolder, relative_path, state, created_at,
       ready_at, updated_at
     ) VALUES (?, 'source-image', 0, ?, ?, 12, 'png', ?, ?, ?, 'ready', ?, ?, ?)`,
  ).run(
    nonReady.job.id,
    nonReady.inputEvent.eventId,
    "a".repeat(64),
    filename,
    subfolder,
    `${subfolder}/${filename}`,
    at,
    at,
    at,
  );
  db.prepare(
    `UPDATE workflow_package_run_inputs
     SET state = 'quarantined', quarantined_at = ?, quarantine_reason = ?, updated_at = ?
     WHERE run_id = ?`,
  ).run(at, "Fixture quarantine.", at, nonReady.job.id);
  assert.equal(jobs.activateWorkflowPackageJob(IDENTITY(nonReady.job)), null);
  assert.equal(jobs.getJob(nonReady.job.id).status, "admitting");
  jobs.failWorkflowPackageJobAdmission(IDENTITY(nonReady.job), "Fixture settled.");
});

test("admitting is active for claims, direct GPU admission, queue projection, and maintenance", async () => {
  const packageJob = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: "protected-item",
    payload: { packageId: "z-image-turbo" },
    initialize(job) {
      initializeGenerationReceipt({
        runId: job.id,
        evidenceEpoch: "workflow-package-active-protection-v1:test",
        evidence: {
          "input-artifact": {
            state: "not-applicable",
            payload: { reason: "Fixture package declares no input artifacts." },
          },
        },
      });
    },
  });
  const render = jobs.createRenderStageJob({
    projectId: "project-behind-admission",
    shotId: "shot-behind-admission",
    stage: "keyframe",
  });
  const generation = jobs.bootWorkerGeneration("workflow-package-admission-test");

  assert.equal(
    jobs.claimNextGpuJob({
      workerName: "workflow-package-admission-test",
      owner: "worker",
      generation,
      leaseMs: 30_000,
    }),
    null,
    "admitting is never claimable and blocks another GPU claim",
  );
  assert.match(gpuBusy() ?? "", /Workflow Package/i);
  assert.equal(
    jobs.listActiveGpuJobs().some((candidate) => candidate.id === packageJob.id),
    true,
  );
  assert.equal(
    reserveHeavyGpuForWorker(render.id, "Blocked worker").admitted,
    false,
    "an admitting package also blocks a worker reservation reached by a stale caller",
  );

  let directRan = false;
  const direct = await withDirectHeavyGpu(
    "Blocked direct render",
    async () => {
      directRan = true;
    },
    {
      ownerId: "direct-behind-package-admission",
      inspectQueueSafety: async () => ({ safe: true }),
    },
  );
  assert.equal(direct.admitted, false);
  assert.equal(directRan, false);

  await assert.rejects(
    withLibraryDestructiveMaintenance(
      "protected-item",
      "Delete protected item",
      async () => undefined,
      { inspectQueueSafety: async () => ({ safe: true }) },
    ),
    DestructiveMaintenanceBusyError,
  );

  jobs.updateJob(render.id, { status: "failed", finishedAt: new Date().toISOString() });
  const activated = jobs.activateWorkflowPackageJob(IDENTITY(packageJob));
  assert.equal(activated.status, "queued");
  const claimed = jobs.claimNextGpuJob({
    workerName: "workflow-package-admission-test",
    owner: "worker",
    generation,
    leaseMs: 30_000,
  });
  assert.equal(claimed.id, packageJob.id);
  assert.equal(claimed.kind, "workflow-package");
  jobs.updateJob(packageJob.id, { status: "failed", finishedAt: new Date().toISOString() });
});

test("SQLite makes package payload/resource identity immutable and rejects REPLACE ownership theft", () => {
  const job = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId: "immutable-item",
    payload: { packageId: "z-image-turbo", seed: 7 },
  });
  assert.throws(
    () => db.prepare("UPDATE cockpit_jobs SET payload_json = ? WHERE id = ?")
      .run('{"packageId":"mutated"}', job.id),
    /identity and payload are immutable/i,
  );
  assert.throws(
    () => db.prepare("UPDATE cockpit_jobs SET resource_id = ? WHERE id = ?")
      .run("stolen-item", job.id),
    /identity and payload are immutable/i,
  );

  const ts = new Date().toISOString();
  assert.throws(
    () => db.prepare(
      `INSERT OR REPLACE INTO cockpit_jobs (
         id, kind, job_class, status, project_id, resource_type, resource_id,
         payload_json, result_json, created_at, updated_at
       ) VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__',
                 'item', 'immutable-item', '{}', '{}', ?, ?)`,
    ).run("replacement-run", ts, ts),
    /already owns this resource/i,
  );
  assert.equal(jobs.getJob(job.id)?.status, "admitting");
  jobs.failWorkflowPackageJobAdmission(IDENTITY(job), "Fixture settled.");
});

test("SQLite REPLACE cannot steal active Shot ownership across package and render shapes", () => {
  const ts = new Date().toISOString();

  {
    const projectId = "replace-render-before-package";
    const shotId = "shot-one";
    const render = jobs.createRenderStageJob({ projectId, shotId, stage: "keyframe" });
    const replacementId = "replacement-project-keyframe-package";
    let collision = null;
    try {
      db.prepare(
        `INSERT OR REPLACE INTO cockpit_jobs (
           id, kind, job_class, status, project_id, resource_type, resource_id,
           shot_id, stage, payload_json, result_json, created_at, updated_at
         ) VALUES (?, 'workflow-package', 'gpu', 'admitting', ?,
                   'project-keyframe', ?, ?, 'keyframe', ?, '{}', ?, ?)`,
      ).run(
        replacementId,
        projectId,
        shotId,
        shotId,
        JSON.stringify(projectKeyframePayload(projectId, shotId)),
        ts,
        ts,
      );
    } catch (error) {
      collision = error;
    }
    const replacement = jobs.getJob(replacementId);
    if (replacement) {
      jobs.failWorkflowPackageJobAdmission(IDENTITY(replacement), "Fixture settled.");
    }
    const survivor = jobs.getJob(render.id);
    if (survivor) {
      jobs.updateJob(render.id, { status: "failed", finishedAt: ts });
    }
    assert.match(collision?.message ?? "", /already owns this Shot/i);
    assert.equal(survivor?.id, render.id);
  }

  {
    const projectId = "replace-package-before-render";
    const shotId = "shot-one";
    const packageJob = jobs.createWorkflowPackageJobAdmitting({
      projectId,
      shotId,
      stage: "keyframe",
      resourceType: "project-keyframe",
      resourceId: shotId,
      payload: projectKeyframePayload(projectId, shotId),
    });
    const replacementId = "replacement-render-stage";
    let collision = null;
    try {
      db.prepare(
        `INSERT OR REPLACE INTO cockpit_jobs (
           id, kind, job_class, status, project_id, shot_id, stage,
           payload_json, result_json, created_at, updated_at
         ) VALUES (?, 'render-stage', 'gpu', 'queued', ?, ?, 'keyframe',
                   '{}', '{}', ?, ?)`,
      ).run(replacementId, projectId, shotId, ts, ts);
    } catch (error) {
      collision = error;
    }
    const replacement = jobs.getJob(replacementId);
    if (replacement) {
      jobs.updateJob(replacement.id, { status: "failed", finishedAt: ts });
    }
    const survivor = jobs.getJob(packageJob.id);
    if (survivor) {
      jobs.failWorkflowPackageJobAdmission(IDENTITY(packageJob), "Fixture settled.");
    }
    assert.match(collision?.message ?? "", /already owns this Shot/i);
    assert.equal(survivor?.id, packageJob.id);
  }
});

test("receipt-bearing Run identity includes the additive resource columns", () => {
  const runId = "receipt-resource-identity";
  const ts = new Date().toISOString();
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, resource_type, resource_id,
       shot_id, stage, payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'render-stage', 'gpu', 'failed', 'legacy-project', 'legacy',
               'resource-one', 'legacy-shot', 'clip', '{}', '{}', ?, ?)`,
  ).run(runId, ts, ts);
  initializeGenerationReceipt({
    runId,
    evidenceEpoch: "workflow-package-resource-identity-v1:test",
  });

  assert.throws(
    () => db.prepare("UPDATE cockpit_jobs SET resource_id = ? WHERE id = ?")
      .run("resource-two", runId),
    /receipt evidence is append-only/i,
  );
  assert.equal(jobs.getJob(runId)?.resourceId, "resource-one");
});
