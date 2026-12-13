import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  exactPromptAuthorshipEvidence,
  mkProject,
  mkShot,
  ref,
} from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-ltx-admission-ledger-"));
const projectDataDir = path.join(tmp, "project-data");
const inputDir = path.join(tmp, "comfy-input");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDataDir;
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COMFY_OUTPUT_DIR = path.join(tmp, "comfy-output");

const jobs = await import("@/lib/projects/gpu-job-store");
const receipts = await import("@/lib/receipts/ltx-reference");
const sqlite = await import("@/lib/server/sqlite");
const store = await import("@/lib/projects/store");
const {
  createLtxReferenceJobSnapshot,
} = await import("@/lib/projects/ltx-reference-snapshot");
const {
  createServerOwnedLtxReferenceChaosIntent,
} = await import("@/lib/projects/run-evidence");
const { ltxReferenceOutputPrefix } = await import("@/lib/projects/ltx-reference-contract");
const {
  reconcileLtxReferenceAdmissions,
} = await import("@/lib/projects/render-job-server");
const {
  LtxReferenceArtifactIntegrityError,
} = await import("@/lib/projects/ltx-reference-source-server");

const frozenBytes = Buffer.from("immutable LTX admission keyframe\n", "utf8");
const frozenIdentity = {
  sha256: createHash("sha256").update(frozenBytes).digest("hex"),
  byteLength: frozenBytes.length,
};

async function fixture(id, options = {}) {
  const frozenKeyframe = {
    filename: `ltx_reference_${id}.png`,
    subfolder: "",
    type: "input",
  };
  await fs.mkdir(inputDir, { recursive: true });
  await fs.writeFile(path.join(inputDir, frozenKeyframe.filename), frozenBytes);
  const shot = {
    ...mkShot({
      id: `shot-${id}`,
      label: `Shot ${id}`,
      keyframe: ref(`source-${id}.png`, "keyframes"),
      status: "completed",
      stage: "keyframe_ready",
      durationSeconds: 5.04,
    }),
    prompt: `Subject ${id} moves through the frame.`,
    seed: 100 + id.length,
    method: "motion",
    width: 960,
    height: 544,
    fps: 24,
    motionEngine: "ltx",
    ...(options.shot ?? {}),
  };
  const project = mkProject([shot], {
    id: `project-${id}`,
    slug: `project-${id}`,
    ...(options.project ?? {}),
  });
  const runId = randomUUID();
  const promptAuthorship = exactPromptAuthorshipEvidence({
    projectId: project.id,
    shotId: shot.id,
    prompt: shot.prompt,
  });
  const runEvidence = createServerOwnedLtxReferenceChaosIntent({
    current: {
      runId,
      recordedAt: "2026-07-13T12:00:00.000Z",
      projectId: project.id,
      shotId: shot.id,
      prompt: shot.prompt,
      referenceImage: frozenKeyframe.filename,
      seed: shot.seed,
      outputPrefix: ltxReferenceOutputPrefix(project, shot),
      frozenReferenceSha256: frozenIdentity.sha256,
      frozenReferenceByteLength: frozenIdentity.byteLength,
      promptAuthorship,
    },
  });
  const snapshot = createLtxReferenceJobSnapshot(
    project,
    shot,
    frozenIdentity,
    frozenKeyframe,
    runEvidence,
  );
  const job = jobs.createRenderStageJob({
    id: runId,
    projectId: project.id,
    shotId: shot.id,
    stage: "clip",
    lane: "ltx-template-reference",
    referenceSnapshot: snapshot,
  });
  return { project, shot, snapshot, job };
}

async function writeProjects(projects) {
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDataDir, "db.json"),
    JSON.stringify({ projects, __itemsMigrated: true }),
    "utf8",
  );
}

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("reference construction atomically receipts an unclaimable admission, then exact activation exposes it", async () => {
  const { job, snapshot } = await fixture("atomic");
  assert.equal(job.status, "admitting");
  assert.equal(
    sqlite.cockpitDb()
      .prepare("SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?")
      .get(job.id).count,
    9,
  );
  const generation = jobs.bootWorkerGeneration("ltx-admission-ledger-test");
  assert.equal(
    jobs.claimNextGpuJob({
      workerName: "ltx-admission-ledger-test",
      owner: "worker-before-activation",
      generation,
      leaseMs: 30_000,
    }),
    null,
  );

  assert.throws(
    () => jobs.createRenderStageJob({
      projectId: job.projectId,
      shotId: job.shotId,
      stage: "keyframe",
    }),
    /ACTIVE_JOB_EXISTS/,
  );
  assert.throws(
    () => sqlite.cockpitDb().prepare(
      `INSERT OR REPLACE INTO cockpit_jobs (
         id, kind, job_class, status, project_id, shot_id, stage,
         payload_json, result_json, created_at, updated_at
       ) VALUES (?, 'render-stage', 'gpu', 'queued', ?, ?, 'clip', ?, '{}', ?, ?)`,
    ).run(
      "replacement-run",
      job.projectId,
      job.shotId,
      JSON.stringify({ lane: "ltx-template-reference", referenceSnapshot: snapshot }),
      new Date().toISOString(),
      new Date().toISOString(),
    ),
    /append-only|active.*already owns/i,
  );
  assert.equal(
    jobs.activateLtxReferenceJob({
      id: job.id,
      projectId: "wrong-project",
      shotId: job.shotId,
    }),
    null,
  );
  const identity = {
    id: job.id,
    projectId: job.projectId,
    shotId: job.shotId,
  };
  assert.equal(
    jobs.activateLtxReferenceJob(identity),
    null,
    "activation must remain impossible until the exact shot claim is durably recorded",
  );
  assert.equal(jobs.recordLtxReferenceShotClaim(identity).status, "admitting");
  assert.equal(
    jobs.activateLtxReferenceJob(identity).status,
    "queued",
  );
  assert.equal(
    jobs.claimNextGpuJob({
      workerName: "ltx-admission-ledger-test",
      owner: "worker-after-activation",
      generation,
      leaseMs: 30_000,
    }).id,
    job.id,
  );
});

test("reference construction rolls back both Run and receipt when initialization fails", async () => {
  const frozenKeyframe = { filename: "ltx_reference_rollback.png", subfolder: "", type: "input" };
  const shot = mkShot({
    id: "shot-rollback",
    keyframe: ref("source.png", "keyframes"),
    method: "motion",
  });
  const project = mkProject([shot], { id: "project-rollback", slug: "project-rollback" });
  const runId = randomUUID();
  const runEvidence = createServerOwnedLtxReferenceChaosIntent({
    current: {
      runId,
      recordedAt: "2026-07-13T12:00:00.000Z",
      projectId: project.id,
      shotId: shot.id,
      prompt: shot.prompt,
      referenceImage: frozenKeyframe.filename,
      seed: shot.seed,
      outputPrefix: ltxReferenceOutputPrefix(project, shot),
      frozenReferenceSha256: frozenIdentity.sha256,
      frozenReferenceByteLength: frozenIdentity.byteLength,
      promptAuthorship: exactPromptAuthorshipEvidence({
        projectId: project.id,
        shotId: shot.id,
        prompt: shot.prompt,
      }),
    },
  });
  const snapshot = createLtxReferenceJobSnapshot(
    project,
    shot,
    frozenIdentity,
    frozenKeyframe,
    runEvidence,
  );
  sqlite.cockpitDb().exec(`
    CREATE TRIGGER force_ltx_receipt_initialization_failure
    BEFORE INSERT ON generation_receipt_events
    WHEN NEW.run_id = '${runId}'
    BEGIN
      SELECT RAISE(ABORT, 'forced initialization failure');
    END
  `);
  try {
    assert.throws(
      () => jobs.createRenderStageJob({
        id: runId,
        projectId: project.id,
        shotId: shot.id,
        stage: "clip",
        lane: "ltx-template-reference",
        referenceSnapshot: snapshot,
      }),
      /forced initialization failure/,
    );
  } finally {
    sqlite.cockpitDb().exec("DROP TRIGGER force_ltx_receipt_initialization_failure");
  }
  assert.equal(
    sqlite.cockpitDb()
      .prepare("SELECT COUNT(*) AS count FROM cockpit_jobs WHERE id = ?")
      .get(runId).count,
    0,
  );
  assert.equal(
    sqlite.cockpitDb()
      .prepare("SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?")
      .get(runId).count,
    0,
  );
});

test("admission records frozen-input drift before terminalizing the unsubmitted Run", async () => {
  const { project, snapshot, job } = await fixture("input-drift");
  await writeProjects([project]);
  await fs.writeFile(
    path.join(inputDir, snapshot.frozenKeyframe.filename),
    "different frozen bytes",
  );

  const summary = await reconcileLtxReferenceAdmissions();
  assert.deepEqual(summary, { activated: 0, failed: 1, held: 0 });
  assert.equal(jobs.getJob(job.id).status, "failed");
  const receipt = (await import("@/lib/receipts/read")).readGenerationReceipt(job.id);
  assert.equal(receipt.status, "available");
  assert.equal(receipt.links["input-artifact"].state, "failed");
  assert.equal(
    receipt.links["input-artifact"].latestEvent.payload.evidence.observation,
    "identity-mismatch",
  );
  assert.deepEqual(
    receipt.links["input-artifact"].latestEvent.payload.evidence.expected,
    snapshot.sourceKeyframeIdentity,
  );
});

test("a crash after integrity evidence cannot resurrect a Run when exact bytes reappear", async () => {
  const { project, snapshot, job } = await fixture("integrity-replay");
  await writeProjects([project]);
  const identity = {
    id: job.id,
    projectId: job.projectId,
    shotId: job.shotId,
  };
  assert.equal(jobs.recordLtxReferenceShotClaim(identity).status, "admitting");
  receipts.recordLtxReferenceInputIntegrityFailure({
    runId: job.id,
    error: new LtxReferenceArtifactIntegrityError({
      message: "Observed drift before the process crashed.",
      expected: snapshot.sourceKeyframeIdentity,
      observed: { sha256: "b".repeat(64), byteLength: frozenBytes.length },
      ref: snapshot.frozenKeyframe,
    }),
  });
  assert.equal(
    jobs.activateLtxReferenceJob(identity),
    null,
    "append-only input-integrity failure evidence must permanently block activation",
  );
  // fixture() left the exact enqueue-time bytes in place. They model an
  // operator restoring the file before the successor reconciler starts.
  const summary = await reconcileLtxReferenceAdmissions();

  assert.deepEqual(summary, { activated: 0, failed: 1, held: 0 });
  assert.equal(jobs.getJob(job.id).status, "failed");
  assert.equal(
    (await import("@/lib/receipts/read"))
      .readGenerationReceipt(job.id)
      .links["input-artifact"].state,
    "failed",
  );
});

test("startup reconciliation replays unowned and already-owned shot admission", async () => {
  const unowned = await fixture("unowned");
  const owned = await fixture("owned");
  await writeProjects([unowned.project, owned.project]);
  const ownedClaim = await store.commitLtxReferenceEnqueueClaim(
    owned.project.id,
    owned.shot.id,
    owned.snapshot,
    owned.job.id,
    { stage: "clip", status: "queued", error: null, promptId: owned.job.id },
  );
  assert.equal(ownedClaim.outcome, "claimed");

  const summary = await reconcileLtxReferenceAdmissions();
  assert.deepEqual(summary, { activated: 2, failed: 0, held: 0 });
  assert.equal(jobs.getJob(unowned.job.id).status, "queued");
  assert.equal(jobs.getJob(owned.job.id).status, "queued");
  const stored = JSON.parse(await fs.readFile(path.join(projectDataDir, "db.json"), "utf8"));
  assert.equal(
    stored.projects.find((project) => project.id === unowned.project.id).shots[0].promptId,
    unowned.job.id,
  );
  assert.equal(
    stored.projects.find((project) => project.id === owned.project.id).shots[0].promptId,
    owned.job.id,
  );
});

test("a stop racing activation releases only the exact admitting shot owner", async () => {
  const stopped = await fixture("stopped");
  const untouched = await fixture("untouched");
  await writeProjects([stopped.project, untouched.project]);
  assert.equal(
    (await store.commitLtxReferenceEnqueueClaim(
      stopped.project.id,
      stopped.shot.id,
      stopped.snapshot,
      stopped.job.id,
      { stage: "clip", status: "queued", error: null, promptId: stopped.job.id },
    )).outcome,
    "claimed",
  );
  jobs.requestStopJob(stopped.job.id);
  const summary = await reconcileLtxReferenceAdmissions({
    list: () => [jobs.getJob(stopped.job.id)],
  });
  assert.deepEqual(summary, { activated: 0, failed: 1, held: 0 });
  assert.equal(jobs.getJob(stopped.job.id).status, "stopped");
  assert.equal(jobs.getJob(untouched.job.id).status, "admitting");
  const stored = JSON.parse(await fs.readFile(path.join(projectDataDir, "db.json"), "utf8"));
  const stoppedShot = stored.projects.find((project) => project.id === stopped.project.id).shots[0];
  const untouchedShot = stored.projects.find((project) => project.id === untouched.project.id).shots[0];
  assert.equal(stoppedShot.promptId, null);
  assert.equal(stoppedShot.status, "failed");
  assert.equal(untouchedShot.promptId, null);
  assert.equal(untouchedShot.status, "completed");
});
