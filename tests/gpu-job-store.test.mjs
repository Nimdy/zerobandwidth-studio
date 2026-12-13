import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ltxAdmissionState } from "./helpers.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-jobs-test-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "jobs.db");

const store = await import("@/lib/projects/gpu-job-store");
const sqlite = await import("@/lib/server/sqlite");
const receipts = await import("@/lib/receipts/ltx-reference");
const runEvidence = await import("@/lib/projects/run-evidence");
const promptAuthorship = await import("@/lib/projects/prompt-authorship-evidence-server");

const REFERENCE_SNAPSHOT_BASE = {
  rawPrompt: "a shot",
  seed: 1,
  sourceKeyframe: { filename: "keyframe.png", subfolder: "keyframes", type: "output" },
  frozenKeyframe: { filename: "ltx_reference_run.png", subfolder: "", type: "input" },
  sourceKeyframeIdentity: { sha256: "a".repeat(64), byteLength: 12_345 },
  admissionState: ltxAdmissionState(),
  outputPrefix: "video/reference/shot_ltx_reference",
  method: "motion",
  motionEngine: null,
  timeline: { width: 960, height: 544, fps: 24, requestedDurationSeconds: 6 },
};

function referenceSnapshot({ runId = randomUUID(), projectId, shotId }) {
  const currentPromptSha256 = createHash("sha256")
    .update(REFERENCE_SNAPSHOT_BASE.rawPrompt)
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
      prompt: REFERENCE_SNAPSHOT_BASE.rawPrompt,
      referenceImage: REFERENCE_SNAPSHOT_BASE.frozenKeyframe.filename,
      seed: REFERENCE_SNAPSHOT_BASE.seed,
      outputPrefix: REFERENCE_SNAPSHOT_BASE.outputPrefix,
      frozenReferenceSha256:
        REFERENCE_SNAPSHOT_BASE.sourceKeyframeIdentity.sha256,
      frozenReferenceByteLength:
        REFERENCE_SNAPSHOT_BASE.sourceKeyframeIdentity.byteLength,
      promptAuthorship: authorship,
    },
  });
  return {
    version: 3,
    ...REFERENCE_SNAPSHOT_BASE,
    intent: { runEvidence: evidence },
  };
}

test("render-batch jobs are unique per active project and expose stopping", () => {
  const batch = store.createRenderBatchJob("project-a", "generate-all", ["s1", "s2"]);
  assert.equal(batch.phase, "running");
  assert.equal(batch.total, 2);
  assert.throws(
    () => store.createRenderBatchJob("project-a", "generate-all", ["s3"]),
    /ACTIVE_JOB_EXISTS/,
  );

  const stopping = store.requestStopRenderBatch("project-a");
  assert.equal(stopping.phase, "stopping");
});

const LEASE = { owner: "route-a", leaseMs: 60_000 };

test("audio separation is unique per active project", () => {
  const first = store.createAudioSeparationJob("audio-project", LEASE);
  assert.ok(first);
  assert.equal(store.createAudioSeparationJob("audio-project", LEASE), null);

  store.finishAudioSeparationJob(first.id, "succeeded");
  const second = store.createAudioSeparationJob("audio-project", LEASE);
  assert.ok(second);
  store.finishAudioSeparationJob(second.id, "succeeded");
});

test("audio separation mutex is GLOBAL, and its lease heartbeats", () => {
  const first = store.createAudioSeparationJob("stems-project-a", LEASE);
  assert.ok(first);
  // A different project may NOT run Demucs concurrently on the one GPU.
  assert.equal(store.createAudioSeparationJob("stems-project-b", LEASE), null);

  const before = store.getJob(first.id).leaseExpiresAt;
  assert.ok(before);
  store.heartbeatAudioSeparation(first.id, LEASE.owner, 120_000);
  assert.ok(store.getJob(first.id).leaseExpiresAt > before);
  // Wrong owner cannot extend the lease.
  const after = store.getJob(first.id).leaseExpiresAt;
  store.heartbeatAudioSeparation(first.id, "someone-else", 999_999);
  assert.equal(store.getJob(first.id).leaseExpiresAt, after);

  store.finishAudioSeparationJob(first.id, "succeeded");
});

test("a live separation blocks GPU claims; a crashed one is reaped, not wedged", () => {
  const sep = store.createAudioSeparationJob("stems-project-c", LEASE);
  const render = store.createRenderStageJob({
    projectId: "stems-project-c",
    shotId: "shot-1",
    stage: "keyframe",
  });
  const gen = store.bootWorkerGeneration("gpu-sep-test");

  // Valid separation lease = GPU busy: nothing claimable.
  assert.equal(
    store.claimNextGpuJob({ workerName: "gpu-sep-test", owner: "w", generation: gen, leaseMs: 30_000 }),
    null,
  );

  // Simulate the route crashing: lease expires with the row still 'running'.
  // (Also age created_at so the orphan is deterministically the oldest row —
  // same-millisecond ties otherwise break by index scan order, not insertion.)
  const db = sqlite.cockpitDb();
  db.prepare("UPDATE cockpit_jobs SET lease_expires_at = ?, created_at = ? WHERE id = ?").run(
    new Date(Date.now() - 1000).toISOString(),
    new Date(Date.now() - 5000).toISOString(),
    sep.id,
  );

  // The orphan no longer blocks — it is CLAIMED first (oldest) so the worker
  // can reap it, then the render job claims normally.
  const reap = store.claimNextGpuJob({ workerName: "gpu-sep-test", owner: "w", generation: gen, leaseMs: 30_000 });
  assert.equal(reap.id, sep.id);
  assert.equal(reap.kind, "audio-separation");
  store.updateJob(reap.id, { status: "failed", lastError: store.AUDIO_SEPARATION_ORPHAN_ERROR, finishedAt: new Date().toISOString() });

  const claimed = store.claimNextGpuJob({ workerName: "gpu-sep-test", owner: "w", generation: gen, leaseMs: 30_000 });
  assert.equal(claimed.id, render.id);
  store.updateJob(render.id, { status: "succeeded", finishedAt: new Date().toISOString() });
});

test("legacy NULL-lease separation rows are reaped at create time and never block", () => {
  const db = sqlite.cockpitDb();
  const ts = new Date().toISOString();
  // A row exactly as the pre-lease code wrote it: running, no lease at all.
  db.prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, payload_json, result_json, created_at, updated_at, started_at)
     VALUES ('legacy-null-lease', 'audio-separation', 'gpu', 'running', 'stems-project-d', '{}', '{}', ?, ?, ?)`,
  ).run(ts, ts, ts);

  // Starting a new separation reaps the orphan instead of failing forever.
  const fresh = store.createAudioSeparationJob("stems-project-d", LEASE);
  assert.ok(fresh);
  assert.equal(store.getJob("legacy-null-lease").status, "failed");
  store.finishAudioSeparationJob(fresh.id, "succeeded");
});

test("one GPU job at a time: a valid claim blocks the next claim", () => {
  const a = store.createRenderStageJob({ projectId: "mutex-project", shotId: "s1", stage: "keyframe" });
  const b = store.createRenderStageJob({ projectId: "mutex-project", shotId: "s2", stage: "clip" });
  const gen = store.bootWorkerGeneration("gpu-mutex-test");
  const first = store.claimNextGpuJob({ workerName: "gpu-mutex-test", owner: "w1", generation: gen, leaseMs: 30_000 });
  assert.equal(first.id, a.id);
  assert.equal(
    store.claimNextGpuJob({ workerName: "gpu-mutex-test", owner: "w2", generation: gen, leaseMs: 30_000 }),
    null,
  );
  store.updateJob(a.id, { status: "succeeded", finishedAt: new Date().toISOString() });
  const second = store.claimNextGpuJob({ workerName: "gpu-mutex-test", owner: "w2", generation: gen, leaseMs: 30_000 });
  assert.equal(second.id, b.id);
  store.updateJob(b.id, { status: "succeeded", finishedAt: new Date().toISOString() });
});

test("terminal statuses are one-way and fenced writers must own the lease", () => {
  const job = store.createRenderStageJob({ projectId: "terminal-project", shotId: "s1", stage: "keyframe" });
  const gen = store.bootWorkerGeneration("gpu-terminal-test");
  const claim = store.claimNextGpuJob({ workerName: "gpu-terminal-test", owner: "owner-1", generation: gen, leaseMs: 30_000 });
  assert.equal(claim.id, job.id);

  // A fenced write by a NON-owner no-ops.
  store.updateJob(job.id, { status: "running" }, { owner: "impostor", generation: gen });
  assert.equal(store.getJob(job.id).status, "claimed");

  // The real owner succeeds.
  store.updateJob(job.id, { status: "running" }, { owner: "owner-1", generation: gen });
  assert.equal(store.getJob(job.id).status, "running");

  // Worker stops it; a late route poll computing 'succeeded' must NOT resurrect it.
  store.updateJob(job.id, { status: "stopped", finishedAt: new Date().toISOString() }, { owner: "owner-1", generation: gen });
  store.updateJob(job.id, { status: "succeeded", result: { phase: "completed" } });
  assert.equal(store.getJob(job.id).status, "stopped");
});

test("stop requests are monotonic across stale active writers", () => {
  const job = store.createRenderStageJob({
    projectId: "monotonic-stop-project",
    shotId: "s1",
    stage: "clip",
  });
  const workerName = "gpu-monotonic-stop-test";
  const generation = store.bootWorkerGeneration(workerName);
  const owner = "monotonic-owner";
  const claimed = store.claimNextGpuJob({
    workerName,
    owner,
    generation,
    leaseMs: 30_000,
  });
  assert.equal(claimed.id, job.id);
  store.requestStopJob(job.id);
  assert.equal(store.getJob(job.id).stopRequested, true);

  // Models a writer that read stop_requested=0 before the stop request landed.
  store.updateJob(job.id, { stopRequested: false, result: { stale: true } });
  assert.equal(store.getJob(job.id).stopRequested, true);
  const strict = store.updateJobStrict(
    job.id,
    { stopRequested: false, result: { staleStrict: true } },
    { workerName, owner, generation },
  );
  assert.equal(strict.stopRequested, true);

  store.updateJobStrict(
    job.id,
    { status: "stopped", stopRequested: false, finishedAt: new Date().toISOString() },
    { workerName, owner, generation },
  );
  assert.equal(store.getJob(job.id).stopRequested, false);
});

test("render-stage jobs can queue multiple shots in one project", () => {
  const first = store.createRenderStageJob({
    projectId: "project-b",
    shotId: "shot-1",
    stage: "keyframe",
  });
  assert.equal(first.status, "queued");
  const second = store.createRenderStageJob({
    projectId: "project-b",
    shotId: "shot-2",
    stage: "clip",
  });
  assert.equal(second.status, "queued");
  store.updateJob(first.id, { status: "succeeded", finishedAt: new Date().toISOString() });
  store.updateJob(second.id, { status: "succeeded", finishedAt: new Date().toISOString() });
});

test("render-stage and render-chain share one active admission per shot", () => {
  const first = store.createRenderStageJob({
    projectId: "shot-admission-project",
    shotId: "shot-1",
    stage: "clip",
  });

  assert.throws(
    () => store.insertHistoricalRenderChainJobForTests({
      projectId: "shot-admission-project",
      shotId: "shot-1",
      engine: "motion",
      targetSec: 12,
      fps: 24,
    }),
    /ACTIVE_JOB_EXISTS/,
  );

  store.updateJob(first.id, { status: "succeeded", finishedAt: new Date().toISOString() });
  const successor = store.insertHistoricalRenderChainJobForTests({
    projectId: "shot-admission-project",
    shotId: "shot-1",
    engine: "motion",
    targetSec: 12,
    fps: 24,
  });
  assert.equal(successor.status, "queued");
  store.updateJob(successor.id, { status: "succeeded", finishedAt: new Date().toISOString() });
});

test("render-chain jobs persist their owning batch parent", () => {
  const chain = store.insertHistoricalRenderChainJobForTests({
    projectId: "chain-parent-project",
    shotId: "shot-1",
    parentId: "batch-parent-run",
    engine: "motion",
    targetSec: 12,
    fps: 24,
  });

  assert.equal(chain.parentId, "batch-parent-run");
  assert.equal(store.getJob(chain.id).parentId, "batch-parent-run");
  store.updateJob(chain.id, { status: "succeeded", finishedAt: new Date().toISOString() });
});

test("render-stage and render-chain Runs persist the seed captured at admission", () => {
  const stage = store.createRenderStageJob({
    projectId: "source-seed-project",
    shotId: "stage-shot",
    stage: "clip",
    sourceSeed: 41,
  });
  const chain = store.insertHistoricalRenderChainJobForTests({
    projectId: "source-seed-project",
    shotId: "chain-shot",
    sourceSeed: 73,
    engine: "motion",
    targetSec: 12,
    fps: 24,
  });

  assert.equal(stage.payload.sourceSeed, 41);
  assert.equal(store.getJob(stage.id).payload.sourceSeed, 41);
  assert.equal(chain.payload.sourceSeed, 73);
  assert.equal(store.getJob(chain.id).payload.sourceSeed, 73);
  store.updateJob(stage.id, { status: "succeeded", finishedAt: new Date().toISOString() });
  store.updateJob(chain.id, { status: "succeeded", finishedAt: new Date().toISOString() });
});

test("render-stage jobs persist the explicit reference lane in the durable payload", () => {
  const reservedId = "b25a9e76-138c-4a09-8cd8-2efc52cfdb80";
  const snapshot = referenceSnapshot({
    runId: reservedId,
    projectId: "reference-lane-project",
    shotId: "shot-1",
  });
  const job = store.createRenderStageJob({
    id: reservedId,
    projectId: "reference-lane-project",
    shotId: "shot-1",
    stage: "clip",
    lane: "ltx-template-reference",
    referenceSnapshot: snapshot,
  });

  assert.equal(job.id, reservedId);
  assert.equal(job.status, "admitting");
  assert.equal(job.payload.lane, "ltx-template-reference");
  assert.equal(job.payload.sourceSeed, snapshot.seed);
  assert.equal(store.getJob(job.id).payload.lane, "ltx-template-reference");
  assert.deepEqual(store.getJob(job.id).payload.referenceSnapshot, snapshot);
  const identity = { id: job.id, projectId: job.projectId, shotId: job.shotId };
  assert.equal(store.recordLtxReferenceShotClaim(identity)?.status, "admitting");
  assert.equal(
    store.activateLtxReferenceJob(identity).status,
    "queued",
  );
  store.updateJob(job.id, { status: "succeeded", finishedAt: new Date().toISOString() });
});

test("render-stage admission rejects malformed snapshots and reserved ids", () => {
  const malformedSnapshot = referenceSnapshot({
    projectId: "malformed-reference-project",
    shotId: "shot-1",
  });
  assert.throws(
    () => store.createRenderStageJob({
      projectId: "malformed-reference-project",
      shotId: "shot-1",
      stage: "clip",
      lane: "ltx-template-reference",
      referenceSnapshot: { ...malformedSnapshot, version: 1 },
    }),
    /snapshot is malformed or unsupported/i,
  );
  for (const referenceSnapshot of [null, false, 0, ""]) {
    assert.throws(
      () => store.createRenderStageJob({
        projectId: "malformed-reference-project",
        shotId: "shot-1",
        stage: "clip",
        lane: "ltx-template-reference",
        referenceSnapshot,
      }),
      /snapshot is malformed or unsupported/i,
    );
  }
  assert.throws(
    () => store.createRenderStageJob({
      id: "not-a-uuid",
      projectId: "malformed-reference-project",
      shotId: "shot-1",
      stage: "clip",
      lane: "ltx-template-reference",
      referenceSnapshot: malformedSnapshot,
    }),
    /must be a UUID v4/i,
  );
});

test("receipt initialization cannot substitute a caller snapshot for the persisted Run payload", () => {
  const runId = randomUUID();
  const projectId = "reference-initializer-authority-project";
  const shotId = "shot-1";
  const snapshotA = referenceSnapshot({ runId, projectId, shotId });
  const snapshotB = structuredClone(snapshotA);
  snapshotB.timeline.width += 32;
  const persistedPayload = {
    stage: "clip",
    sourceSeed: snapshotA.seed,
    skipFree: false,
    lane: "ltx-template-reference",
    referenceSnapshot: snapshotA,
  };
  const at = new Date().toISOString();
  sqlite.cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, shot_id, stage,
       payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'render-stage', 'gpu', 'admitting', ?, ?, 'clip', ?, '{}', ?, ?)`,
  ).run(runId, projectId, shotId, JSON.stringify(persistedPayload), at, at);

  try {
    assert.throws(
      () => receipts.startLtxReferenceGenerationReceipt({
        job: {
          id: runId,
          kind: "render-stage",
          projectId,
          shotId,
          stage: "clip",
          payload: { ...persistedPayload, referenceSnapshot: snapshotB },
        },
      }),
      /persisted admitting Run/i,
    );
    assert.equal(
      sqlite.cockpitDb()
        .prepare("SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?")
        .get(runId).count,
      0,
    );
  } finally {
    sqlite.cockpitDb().prepare("DELETE FROM cockpit_jobs WHERE id = ?").run(runId);
  }
});

test("reference admission derives the job id from v3 evidence and rejects id mismatches", () => {
  const evidenceRunId = "95f76095-0f23-4e57-a341-c20e94699271";
  const snapshot = referenceSnapshot({
    runId: evidenceRunId,
    projectId: "reference-derived-id-project",
    shotId: "shot-1",
  });
  assert.throws(
    () => store.createRenderStageJob({
      id: "ee77ccbe-5dbc-404a-9f32-68ed7a5f9ec5",
      projectId: "reference-derived-id-project",
      shotId: "shot-1",
      stage: "clip",
      lane: "ltx-template-reference",
      referenceSnapshot: snapshot,
    }),
    /snapshot Run id must match the caller-reserved render job id/i,
  );
  assert.throws(
    () => store.createRenderStageJob({
      projectId: "different-project",
      shotId: "shot-1",
      stage: "clip",
      lane: "ltx-template-reference",
      referenceSnapshot: snapshot,
    }),
    /snapshot Run must own the admitted project and Shot/i,
  );
  assert.throws(
    () => store.createRenderStageJob({
      projectId: "reference-derived-id-project",
      shotId: "shot-1",
      stage: "clip",
      lane: "ltx-template-reference",
      referenceSnapshot: snapshot,
      initialize: () => undefined,
    }),
    /initialization is store-owned/i,
  );
  assert.equal(store.getJob(evidenceRunId), null);
  assert.throws(
    () => store.createRenderStageJob({
      projectId: "reference-derived-id-project",
      shotId: "shot-1",
      stage: "clip",
      sourceSeed: snapshot.seed + 1,
      lane: "ltx-template-reference",
      referenceSnapshot: snapshot,
    }),
    /source seed conflicts/i,
  );
  assert.equal(store.getJob(evidenceRunId), null);

  const job = store.createRenderStageJob({
    projectId: "reference-derived-id-project",
    shotId: "shot-1",
    stage: "clip",
    lane: "ltx-template-reference",
    referenceSnapshot: snapshot,
  });
  assert.equal(job.id, evidenceRunId);
  assert.equal(
    job.payload.referenceSnapshot.intent.runEvidence.currentInputs.run.runId,
    job.id,
  );
  store.failLtxReferenceJobAdmission(
    { id: job.id, projectId: job.projectId, shotId: job.shotId },
    "Fixture settled.",
  );
});

test("reference parity receipts survive later job-result updates", () => {
  const snapshot = referenceSnapshot({
    projectId: "reference-receipt-project",
    shotId: "shot-1",
  });
  const job = store.createRenderStageJob({
    projectId: "reference-receipt-project",
    shotId: "shot-1",
    stage: "clip",
    lane: "ltx-template-reference",
    referenceSnapshot: snapshot,
  });
  const identity = { id: job.id, projectId: job.projectId, shotId: job.shotId };
  assert.equal(store.recordLtxReferenceShotClaim(identity)?.status, "admitting");
  store.activateLtxReferenceJob(identity);
  store.mergeJobResult(job.id, {
    templateParity: {
      status: "prepared",
      sourceSha256: "a".repeat(64),
      submittedGraphSha256: "b".repeat(64),
    },
  });
  store.mergeJobResult(job.id, {
    output: { filename: "take.mp4", subfolder: "video", type: "output" },
    phase: "completed",
  });

  const persisted = store.getJob(job.id);
  assert.equal(persisted.result.templateParity.status, "prepared");
  assert.equal(persisted.result.output.filename, "take.mp4");
  store.updateJob(job.id, { status: "succeeded", finishedAt: new Date().toISOString() });
});

test("expired GPU leases can be reclaimed with a new owner/generation", () => {
  const job = store.createRenderStageJob({
    projectId: "project-c",
    shotId: "shot-1",
    stage: "keyframe",
  });
  const gen1 = store.bootWorkerGeneration("gpu-test");
  const firstClaim = store.claimNextGpuJob({
    workerName: "gpu-test",
    owner: "worker-a",
    generation: gen1,
    leaseMs: -1000,
  });
  assert.equal(firstClaim.id, job.id);
  assert.equal(firstClaim.attempts, 1);

  const gen2 = store.bootWorkerGeneration("gpu-test");
  const secondClaim = store.claimNextGpuJob({
    workerName: "gpu-test",
    owner: "worker-b",
    generation: gen2,
    leaseMs: 30_000,
  });
  assert.equal(secondClaim.id, job.id);
  assert.equal(secondClaim.attempts, 2);
  assert.equal(secondClaim.leaseOwner, "worker-b");
  assert.equal(secondClaim.workerGeneration, gen2);
  store.updateJob(job.id, { status: "succeeded", finishedAt: new Date().toISOString() });
});

test("old-generation heartbeats are fenced off", () => {
  const job = store.createRenderStageJob({
    projectId: "project-d",
    shotId: "shot-1",
    stage: "keyframe",
  });
  const gen1 = store.bootWorkerGeneration("gpu-heartbeat-test");
  const claim = store.claimNextGpuJob({
    workerName: "gpu-heartbeat-test",
    owner: "old-worker",
    generation: gen1,
    leaseMs: 30_000,
  });
  assert.equal(claim.id, job.id);
  const before = store.getJob(job.id).leaseExpiresAt;

  store.bootWorkerGeneration("gpu-heartbeat-test");
  store.heartbeatJob(job.id, "gpu-heartbeat-test", "old-worker", gen1, 90_000);

  assert.equal(store.getJob(job.id).leaseExpiresAt, before);
  store.updateJob(job.id, { status: "succeeded", finishedAt: new Date().toISOString() });
});

test("strict writes require the current worker, owner, generation, and active lease", () => {
  const workerName = "gpu-strict-valid-test";
  const generation = store.bootWorkerGeneration(workerName);
  const job = store.createRenderStageJob({
    projectId: "strict-valid-project",
    shotId: "shot-1",
    stage: "clip",
  });
  const claimed = store.claimNextGpuJob({
    workerName,
    owner: "strict-owner",
    generation,
    leaseMs: 30_000,
  });
  assert.equal(claimed.id, job.id);

  const fence = { workerName, owner: "strict-owner", generation };
  assert.equal(store.ownsActiveJobLease(job.id, fence), true);

  const wrongOwner = { ...fence, owner: "impostor" };
  assert.equal(store.ownsActiveJobLease(job.id, wrongOwner), false);
  assert.equal(
    store.mergeJobResultStrict(job.id, { forbidden: "wrong-owner" }, wrongOwner),
    null,
  );

  const wrongGeneration = { ...fence, generation: generation + 1 };
  assert.equal(store.ownsActiveJobLease(job.id, wrongGeneration), false);
  assert.equal(
    store.updateJobStrict(job.id, { promptId: "forbidden-generation" }, wrongGeneration),
    null,
  );

  const wrongWorker = { ...fence, workerName: "gpu-not-the-current-worker" };
  assert.equal(store.ownsActiveJobLease(job.id, wrongWorker), false);
  assert.equal(
    store.mergeJobResultStrict(job.id, { forbidden: "wrong-worker" }, wrongWorker),
    null,
  );

  const unchanged = store.getJob(job.id);
  assert.equal(Object.hasOwn(unchanged.result, "forbidden"), false);
  assert.equal(unchanged.promptId, null);

  const merged = store.mergeJobResultStrict(
    job.id,
    { receipt: { status: "prepared" } },
    fence,
  );
  assert.equal(merged.result.receipt.status, "prepared");
  const running = store.updateJobStrict(job.id, { status: "running" }, fence);
  assert.equal(running.status, "running");
  const finished = store.updateJobStrict(
    job.id,
    { status: "succeeded", finishedAt: new Date().toISOString() },
    fence,
  );
  assert.equal(finished.status, "succeeded");

  // Ownership is active-only: even the former valid owner cannot mutate a
  // terminal job and strict APIs expose that rejection as null/false.
  assert.equal(store.ownsActiveJobLease(job.id, fence), false);
  assert.equal(
    store.mergeJobResultStrict(job.id, { forbidden: "terminal" }, fence),
    null,
  );
  assert.equal(Object.hasOwn(store.getJob(job.id).result, "forbidden"), false);
});

test("strict writes reject a worker generation invalidated by restart", () => {
  const workerName = "gpu-strict-stale-test";
  const generation = store.bootWorkerGeneration(workerName);
  const job = store.createRenderStageJob({
    projectId: "strict-stale-project",
    shotId: "shot-1",
    stage: "clip",
  });
  const claimed = store.claimNextGpuJob({
    workerName,
    owner: "stale-owner",
    generation,
    leaseMs: 30_000,
  });
  assert.equal(claimed.id, job.id);
  const staleFence = { workerName, owner: "stale-owner", generation };
  assert.equal(store.ownsActiveJobLease(job.id, staleFence), true);

  // The lease timestamp is still live, but booting a successor generation
  // revokes this process immediately.
  assert.equal(store.bootWorkerGeneration(workerName), generation + 1);
  assert.equal(store.ownsActiveJobLease(job.id, staleFence), false);
  assert.equal(
    store.mergeJobResultStrict(job.id, { forbidden: "stale-worker" }, staleFence),
    null,
  );
  assert.equal(Object.hasOwn(store.getJob(job.id).result, "forbidden"), false);

  // Test cleanup deliberately uses the legacy administrative path.
  store.updateJob(job.id, {
    status: "failed",
    finishedAt: new Date().toISOString(),
  });
});

test("strict writes reject an expired lease even for the matching live generation", () => {
  const workerName = "gpu-strict-expired-test";
  const generation = store.bootWorkerGeneration(workerName);
  const job = store.createRenderStageJob({
    projectId: "strict-expired-project",
    shotId: "shot-1",
    stage: "clip",
  });
  const claimed = store.claimNextGpuJob({
    workerName,
    owner: "expired-owner",
    generation,
    leaseMs: 30_000,
  });
  assert.equal(claimed.id, job.id);
  const fence = { workerName, owner: "expired-owner", generation };

  sqlite.cockpitDb()
    .prepare("UPDATE cockpit_jobs SET lease_expires_at = ? WHERE id = ?")
    .run(new Date(Date.now() - 1_000).toISOString(), job.id);

  assert.equal(store.ownsActiveJobLease(job.id, fence), false);
  assert.equal(
    store.updateJobStrict(job.id, { promptId: "forbidden-expired" }, fence),
    null,
  );
  assert.equal(store.getJob(job.id).promptId, null);

  store.updateJob(job.id, {
    status: "failed",
    finishedAt: new Date().toISOString(),
  });
});

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/**
 * THE SILENT-NO-OP REGRESSION.
 *
 * `updateJobStrict` discarded its UPDATE's `changes` and returned `getJob(id)`,
 * so a compare-and-swap that matched ZERO rows still handed back a truthy
 * record. Every `if (!updateJobStrict(...)) return;` in the render worker was
 * therefore unguarded, and `reportJobMutation` emitted a `job.<status>` trace
 * for a write that never happened.
 *
 * Observed cost: an LTX render whose clip was produced correctly cycled
 * claim -> running -> lease lapse -> claim, 59 times, `attempts` climbing,
 * `last_error` null, receipt frozen at submitted-graph, shot never adopted.
 *
 * These drive the two primitives directly rather than through `claimNextGpuJob`,
 * whose admission/busy gating depends on whatever earlier tests left behind.
 */
function leasedJob(project, owner) {
  const generation = store.bootWorkerGeneration("gpu");
  const job = store.createAudioSeparationJob(project, { owner: "route", leaseMs: 60_000 });
  assert.ok(job, "seed job");
  // Put the row under this exact worker identity without going through a claim.
  const held = store.updateJob(job.id, {
    status: "running",
    leaseOwner: owner,
    workerGeneration: generation,
  });
  assert.ok(held, "seeding the lease must itself succeed");
  return { job: held, generation };
}

test("a stale fence cannot report a successful write", () => {
  const { job, generation } = leasedJob("cas-project", "owner-live");

  const liveFence = { workerName: "gpu", owner: "owner-live", generation };
  const staleFence = { workerName: "gpu", owner: "owner-stale", generation };

  // A worker that does NOT hold the lease must be told so, not handed the row.
  assert.equal(
    store.updateJobStrict(job.id, { status: "succeeded" }, staleFence),
    null,
    "a stale fence must return null, never a truthy record",
  );
  assert.equal(
    store.getJob(job.id).status,
    "running",
    "and the stale write must not have landed",
  );

  // The real holder still can.
  assert.ok(
    store.updateJobStrict(job.id, { status: "succeeded" }, liveFence),
    "the lease holder must be able to write",
  );
  assert.equal(store.getJob(job.id).status, "succeeded");
});

test("heartbeatJob reports whether the lease was actually extended", () => {
  const { job, generation } = leasedJob("hb-project", "owner-hb");

  assert.equal(
    store.heartbeatJob(job.id, "gpu", "owner-hb", generation, 60_000),
    true,
    "the holder extends its own lease",
  );
  // A different owner, and a superseded generation, must both fail LOUDLY.
  // Returning void here is what let a worker keep polling a job it had lost
  // while a successor re-claimed it every lease period.
  assert.equal(
    store.heartbeatJob(job.id, "gpu", "someone-else", generation, 60_000),
    false,
  );
  assert.equal(
    store.heartbeatJob(job.id, "gpu", "owner-hb", generation + 5, 60_000),
    false,
  );
});
