import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ltxAdmissionState,
  ltxReferenceSnapshotV3,
  mkProject,
  mkShot,
  ref,
} from "./helpers.mjs";

// Both stores resolve their paths at module evaluation time. Keep these ahead
// of the dynamic imports so this crash-recovery integration test can never
// touch the real project JSON or durable job ledger.
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-reference-lifecycle-"));
const projectDataDir = path.join(tmp, "project-data");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDataDir;

const jobs = await import("@/lib/projects/gpu-job-store");
const projectStore = await import("@/lib/projects/store");
const receipts = await import("@/lib/receipts/ltx-reference");
const sqlite = await import("@/lib/server/sqlite");
const { ComfyPromptSubmissionAmbiguousError } = await import("@/lib/comfy/client");
const {
  preserveAmbiguousReferenceSubmission,
  preserveUnknownReferenceSubmissionProbe,
} = await import("@/lib/projects/render-job-server");
const { decideReferenceRecovery } = await import(
  "@/lib/projects/reference-render-recovery"
);

const WORKER = "reference-lifecycle-worker";
const oldClip = ref("old-take.mp4", "video/old");
const verifiedClip = ref("verified-take.mp4", "video/reference");
const wrongClip = ref("wrong-late-take.mp4", "video/reference");
const sourceKeyframe = ref("source-keyframe.png", "keyframes");

function snapshot(projectId) {
  return ltxReferenceSnapshotV3({
    projectId,
    shotId: "shot-1",
    prompt: "a shot",
    seed: 1,
    sourceKeyframe,
    frozenKeyframe: {
      filename: "ltx_reference_lifecycle.png",
      subfolder: "",
      type: "input",
    },
    sourceKeyframeIdentity: { sha256: "a".repeat(64), byteLength: 12_345 },
    admissionState: ltxAdmissionState(),
    outputPrefix: `video/${projectId}/shot_ltx_reference`,
    // Must match the shared mkShot canvas, or the snapshot drift detector
    // reports "diverged" instead of adopting.
    timeline: {
      width: 1536,
      height: 864,
      fps: 24,
      requestedDurationSeconds: 6,
    },
  });
}

function evidence(marker) {
  return {
    status: "verified",
    ok: true,
    sourceSha256: marker.repeat(64),
    submittedGraphSha256: marker.toUpperCase().repeat(64),
  };
}

async function writeOwnedShot(job, overrides = {}) {
  const shot = {
    ...mkShot({
      id: job.shotId,
      status: "rendering",
      stage: "clip",
      clip: oldClip,
      keyframe: sourceKeyframe,
    }),
    promptId: job.id,
    output: oldClip,
    ...overrides,
  };
  const project = mkProject([shot], {
    id: job.projectId,
    slug: job.projectId,
    updatedAt: "2026-07-13T00:00:00.000Z",
  });
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDataDir, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
  const identity = {
    id: job.id,
    projectId: job.projectId,
    shotId: job.shotId,
  };
  assert.equal(jobs.recordLtxReferenceShotClaim(identity)?.status, "admitting");
  const activated = jobs.activateLtxReferenceJob(identity);
  assert.equal(activated?.status, "queued");
}

async function readShot() {
  const raw = JSON.parse(
    await fs.readFile(path.join(projectDataDir, "db.json"), "utf8"),
  );
  return raw.projects[0].shots[0];
}

function createJob(projectId) {
  const referenceSnapshot = snapshot(projectId);
  return jobs.createRenderStageJob({
    projectId,
    shotId: "shot-1",
    stage: "clip",
    lane: "ltx-template-reference",
    referenceSnapshot,
  });
}

function claim(job, owner, generation, leaseMs = 30_000) {
  const claimed = jobs.claimNextGpuJob({
    workerName: WORKER,
    owner,
    generation,
    leaseMs,
  });
  assert.equal(claimed?.id, job.id);
  const fence = { workerName: WORKER, owner, generation };
  assert.equal(jobs.ownsActiveJobLease(job.id, fence), true);
  return fence;
}

function expireLease(jobId) {
  sqlite.cockpitDb()
    .prepare("UPDATE cockpit_jobs SET lease_expires_at = ? WHERE id = ?")
    .run(new Date(Date.now() - 1_000).toISOString(), jobId);
}

function terminalizeSucceeded(jobId, fence) {
  const terminal = jobs.updateJobStrict(
    jobId,
    { status: "succeeded", finishedAt: new Date().toISOString() },
    fence,
  );
  assert.equal(terminal?.status, "succeeded");
}

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("a successor resumes after verified evidence was persisted before adoption", async () => {
  const job = createJob("reference-crash-before-adoption");
  await writeOwnedShot(job);

  const generation1 = jobs.bootWorkerGeneration(WORKER);
  const oldFence = claim(job, "owner-before-crash", generation1);
  assert.ok(
    jobs.mergeJobResultStrict(
      job.id,
      {
        templateParity: evidence("a"),
        phase: "verified",
        candidateOutput: verifiedClip,
      },
      oldFence,
    ),
  );

  // Crash after evidence, before the shot CAS. Expiry makes the job claimable;
  // the generation bump immediately makes every old-worker strict write stale.
  expireLease(job.id);
  const generation2 = jobs.bootWorkerGeneration(WORKER);
  const newFence = claim(job, "owner-after-restart", generation2);
  assert.equal(jobs.getJob(job.id).attempts, 2);
  assert.equal(jobs.ownsActiveJobLease(job.id, oldFence), false);
  assert.equal(
    jobs.mergeJobResultStrict(job.id, { staleOwnerWrite: true }, oldFence),
    null,
  );

  const adoption = await projectStore.commitVerifiedReferenceClip(
    job.projectId,
    job.shotId,
    job.id,
    verifiedClip,
    job.payload.referenceSnapshot,
  );
  assert.equal(adoption.outcome, "adopted");
  assert.equal(jobs.ownsActiveJobLease(job.id, newFence), true);
  assert.ok(
    jobs.mergeJobResultStrict(
      job.id,
      { output: verifiedClip, phase: "completed" },
      newFence,
    ),
  );
  terminalizeSucceeded(job.id, newFence);

  const persistedJob = jobs.getJob(job.id);
  assert.equal(persistedJob.status, "succeeded");
  assert.equal(persistedJob.result.templateParity.status, "verified");
  assert.deepEqual(persistedJob.result.output, verifiedClip);
  assert.equal(Object.hasOwn(persistedJob.result, "staleOwnerWrite"), false);
  const persistedShot = await readShot();
  assert.equal(persistedShot.status, "completed");
  assert.equal(persistedShot.stage, "done");
  assert.equal(persistedShot.promptId, null);
  assert.deepEqual(persistedShot.clip, verifiedClip);
  assert.equal(persistedShot.clipRunId, job.id);
});

test("a successor terminalizes an output adopted immediately before the crash", async () => {
  const job = createJob("reference-crash-after-adoption");
  await writeOwnedShot(job);

  const generation1 = jobs.bootWorkerGeneration(WORKER);
  const oldFence = claim(job, "adopting-owner", generation1);
  assert.ok(
    jobs.mergeJobResultStrict(
      job.id,
      {
        templateParity: evidence("b"),
        phase: "verified",
        candidateOutput: verifiedClip,
      },
      oldFence,
    ),
  );
  const adopted = await projectStore.commitVerifiedReferenceClip(
    job.projectId,
    job.shotId,
    job.id,
    verifiedClip,
    job.payload.referenceSnapshot,
  );
  assert.equal(adopted.outcome, "adopted");
  assert.equal(jobs.getJob(job.id).status, "claimed", "the simulated crash precedes job terminalization");

  expireLease(job.id);
  const generation2 = jobs.bootWorkerGeneration(WORKER);
  const newFence = claim(job, "terminalizing-owner", generation2);
  assert.equal(jobs.ownsActiveJobLease(job.id, oldFence), false);

  const replay = await projectStore.commitVerifiedReferenceClip(
    job.projectId,
    job.shotId,
    job.id,
    verifiedClip,
    job.payload.referenceSnapshot,
  );
  assert.equal(replay.outcome, "already-adopted");
  assert.equal(replay.shot.clipRunId, job.id);
  assert.equal(replay.shot.takes.length, 1, "recovery cannot archive the old clip twice");
  assert.ok(
    jobs.mergeJobResultStrict(
      job.id,
      { output: verifiedClip, phase: "completed" },
      newFence,
    ),
  );
  terminalizeSucceeded(job.id, newFence);

  assert.equal(jobs.getJob(job.id).status, "succeeded");
  assert.deepEqual(jobs.getJob(job.id).result.output, verifiedClip);
  const persistedShot = await readShot();
  assert.deepEqual(persistedShot.clip, verifiedClip);
  assert.equal(persistedShot.clipRunId, job.id);
});

test("the fenced-out owner cannot change the recovered result or adopted shot", async () => {
  const job = createJob("reference-stale-owner");
  await writeOwnedShot(job);

  const generation1 = jobs.bootWorkerGeneration(WORKER);
  const oldFence = claim(job, "stale-owner", generation1);
  assert.ok(
    jobs.mergeJobResultStrict(
      job.id,
      { templateParity: evidence("c"), candidateOutput: verifiedClip },
      oldFence,
    ),
  );

  expireLease(job.id);
  const generation2 = jobs.bootWorkerGeneration(WORKER);
  const newFence = claim(job, "current-owner", generation2);
  const adoption = await projectStore.commitVerifiedReferenceClip(
    job.projectId,
    job.shotId,
    job.id,
    verifiedClip,
    job.payload.referenceSnapshot,
  );
  assert.equal(adoption.outcome, "adopted");
  assert.ok(
    jobs.mergeJobResultStrict(
      job.id,
      { output: verifiedClip, phase: "completed", currentOwnerWrite: true },
      newFence,
    ),
  );

  assert.equal(
    jobs.mergeJobResultStrict(
      job.id,
      { output: wrongClip, phase: "failed", staleOwnerWrite: true },
      oldFence,
    ),
    null,
  );
  assert.equal(
    jobs.updateJobStrict(job.id, { status: "failed", lastError: "late" }, oldFence),
    null,
  );
  const lateDifferentOutput = await projectStore.commitVerifiedReferenceClip(
    job.projectId,
    job.shotId,
    job.id,
    wrongClip,
    job.payload.referenceSnapshot,
  );
  assert.equal(lateDifferentOutput.outcome, "stale");
  const persistedShot = await readShot();
  assert.deepEqual(persistedShot.clip, verifiedClip);
  assert.equal(persistedShot.clipRunId, job.id);
  assert.deepEqual(jobs.getJob(job.id).result.output, verifiedClip);
  assert.equal(Object.hasOwn(jobs.getJob(job.id).result, "staleOwnerWrite"), false);

  terminalizeSucceeded(job.id, newFence);
  // Residency release is deliberately outside this state-only integration test.
});

test("same job id in an unexpected shot state is not a safe failure terminal", async () => {
  const job = createJob("reference-unexpected-failure-state");
  await writeOwnedShot(job, {
    // The id still matches, but the clip stage no longer has an in-flight state.
    status: "completed",
    stage: "done",
  });
  const generation = jobs.bootWorkerGeneration(WORKER);
  const fence = claim(job, "failure-owner", generation);

  const release = await projectStore.commitReferenceClipFailure(
    job.projectId,
    job.shotId,
    job.id,
    "Parity evidence was unavailable.",
  );
  assert.equal(release.outcome, "stale");
  assert.equal(release.shot.promptId, job.id);
  assert.equal(release.shot.status, "completed");
  assert.equal(release.shot.stage, "done");

  // `stale` plus the same prompt owner means the shot was not released. A
  // settlement loop must return for recovery, not mark the ledger terminal.
  assert.equal(jobs.getJob(job.id).status, "claimed");
  assert.equal(jobs.ownsActiveJobLease(job.id, fence), true);
  assert.deepEqual((await readShot()).clip, oldClip);

  // Administrative teardown only; this is intentionally not the simulated
  // settlement path whose safety condition is asserted above.
  jobs.updateJob(job.id, {
    status: "failed",
    finishedAt: new Date().toISOString(),
  });
});

test("a lost post-acceptance response keeps the reference job and shot recoverable", async () => {
  const job = createJob("reference-ambiguous-submission");
  await writeOwnedShot(job);
  const generation = jobs.bootWorkerGeneration(WORKER);
  const fence = claim(job, "ambiguous-submission-owner", generation);
  assert.ok(
    jobs.updateJobStrict(
      job.id,
      { status: "running", startedAt: new Date().toISOString() },
      fence,
    ),
  );
  assert.ok(
    jobs.mergeJobResultStrict(
      job.id,
      {
        templateParity: {
          status: "submitting",
          receipt: { submittedGraphSha256: "a".repeat(64) },
        },
      },
      fence,
    ),
  );

  const preserved = preserveAmbiguousReferenceSubmission(
    job,
    new ComfyPromptSubmissionAmbiguousError(
      "ComfyUI accepted the POST but the response was lost.",
      job.id,
      504,
    ),
    fence,
  );
  assert.equal(preserved, true);

  const persistedJob = jobs.getJob(job.id);
  assert.equal(persistedJob.status, "running");
  assert.equal(persistedJob.promptId, null, "acceptance is not fabricated without a response/probe");
  assert.equal(persistedJob.finishedAt, null);
  assert.equal(
    decideReferenceRecovery({
      ledgerPromptId: persistedJob.promptId,
      parityStatus: persistedJob.result.templateParity.status,
    }),
    "probe-deterministic",
  );
  assert.deepEqual(persistedJob.result.submissionAmbiguous, {
    status: "probe-required",
    source: "transport",
    expectedPromptId: job.id,
    message: "ComfyUI accepted the POST but the response was lost.",
  });
  assert.equal(jobs.ownsActiveJobLease(job.id, fence), true);

  const persistedShot = await readShot();
  assert.equal(persistedShot.promptId, job.id);
  assert.equal(persistedShot.status, "rendering");
  assert.equal(persistedShot.stage, "clip");
  assert.deepEqual(persistedShot.clip, oldClip);

  // The first owner detaches. A successor probes the deterministic UUID; an
  // unknown result is still uncertainty, never proof that Comfy rejected it.
  expireLease(job.id);
  const nextGeneration = jobs.bootWorkerGeneration(WORKER);
  const nextFence = claim(job, "ambiguous-probe-owner", nextGeneration);
  assert.ok(
    jobs.updateJobStrict(
      job.id,
      { status: "running", startedAt: persistedJob.startedAt },
      nextFence,
    ),
  );
  assert.equal(
    decideReferenceRecovery({
      ledgerPromptId: null,
      parityStatus: "submitting",
      deterministicPromptPhase: "unknown",
    }),
    "ambiguous",
  );
  assert.equal(
    preserveUnknownReferenceSubmissionProbe(
      job,
      `Deterministic prompt ${job.id} is absent from queue/history.`,
      nextFence,
    ),
    true,
  );

  const heldJob = jobs.getJob(job.id);
  assert.equal(heldJob.status, "running");
  assert.equal(heldJob.promptId, null);
  assert.equal(heldJob.finishedAt, null);
  assert.deepEqual(heldJob.result.submissionAmbiguous, {
    status: "probe-required",
    source: "deterministic-probe",
    expectedPromptId: job.id,
    message: `Deterministic prompt ${job.id} is absent from queue/history.`,
  });
  const heldShot = await readShot();
  assert.equal(heldShot.promptId, job.id);
  assert.equal(heldShot.status, "rendering");
  assert.equal(heldShot.stage, "clip");
  assert.deepEqual(heldShot.clip, oldClip);

  // Administrative teardown only. The production path clears its heartbeat;
  // lease expiry lets a successor probe the deterministic UUID.
  jobs.updateJob(job.id, {
    status: "failed",
    finishedAt: new Date().toISOString(),
  });
});
