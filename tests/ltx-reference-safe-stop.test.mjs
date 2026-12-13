import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ltxReferenceSnapshotV3,
  mkProject,
  mkShot,
} from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-reference-safe-stop-"));
const projectDataDir = path.join(tmp, "project-data");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDataDir;

const { pollPromptToTerminal } = await import("@/lib/projects/render-poll-server");
const jobs = await import("@/lib/projects/gpu-job-store");
const projectStore = await import("@/lib/projects/store");
const receipts = await import("@/lib/receipts/ltx-reference");
const { resolveReferenceStopRequest } = await import("@/lib/projects/render-job-server");

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("a guarded stop stays indeterminate when ComfyUI prompt identity cannot be confirmed", async () => {
  let legacyCancelCalls = 0;
  let statusReads = 0;

  const result = await pollPromptToTerminal("project", "shot", "deterministic-run-id", {
    shouldStop: () => true,
    persist: false,
    intervalMs: 1,
    maxMs: 10,
    confirmStop: async () => ({
      state: "indeterminate",
      error: "ComfyUI queue/history transport is unavailable.",
    }),
    readStatus: async () => {
      statusReads += 1;
      return {
        phase: "unknown",
        output: null,
        error: null,
        queuePosition: -1,
      };
    },
  });

  assert.deepEqual(result, {
    phase: "indeterminate",
    output: null,
    error: "ComfyUI queue/history transport is unavailable.",
  });
  assert.equal(legacyCancelCalls, 0);
  assert.equal(statusReads, 0);
});

test("worker detachment is not fabricated as a stopped prompt", async () => {
  let confirmations = 0;
  let statusReads = 0;
  const result = await pollPromptToTerminal("project", "shot", "accepted-prompt", {
    shouldDetach: () => true,
    shouldStop: () => true,
    persist: false,
    intervalMs: 1,
    maxMs: 10,
    confirmStop: async () => {
      confirmations += 1;
      return { state: "confirmed" };
    },
    readStatus: async () => {
      statusReads += 1;
      return { phase: "failed", output: null, error: "should not run", queuePosition: -1 };
    },
  });
  assert.equal(result.phase, "indeterminate");
  assert.match(result.error ?? "", /detached/i);
  assert.equal(confirmations, 0);
  assert.equal(statusReads, 0);
});

test("a guarded stop still settles a prompt that ComfyUI already completed", async () => {
  let legacyCancelCalls = 0;
  let statusReads = 0;
  const output = {
    filename: "finished.mp4",
    subfolder: "video/project",
    type: "output",
  };

  const result = await pollPromptToTerminal("project", "shot", "actual-prompt-id", {
    shouldStop: () => true,
    persist: false,
    intervalMs: 1,
    maxMs: 10,
    confirmStop: async () => ({ state: "continue" }),
    readStatus: async (promptId) => {
      assert.equal(promptId, "actual-prompt-id");
      statusReads += 1;
      return {
        phase: "completed",
        output,
        error: null,
        queuePosition: -1,
      };
    },
  });

  assert.deepEqual(result, { phase: "completed", output, error: null });
  assert.equal(legacyCancelCalls, 0);
  assert.equal(statusReads, 1);
});

test("a submitting reference Run never releases on absence until acceptance is durable", async () => {
  const sourceKeyframe = {
    filename: "source.png",
    subfolder: "reference",
    type: "input",
  };
  const snapshot = ltxReferenceSnapshotV3({
    projectId: "safe-stop-project",
    shotId: "shot-1",
    prompt: "The subject walks through steady light.",
    seed: 42,
    sourceKeyframe,
    frozenKeyframe: sourceKeyframe,
    sourceKeyframeIdentity: { sha256: "a".repeat(64), byteLength: 12_345 },
    outputPrefix: "video/safe-stop/shot-1_ltx_reference",
    timeline: {
      width: 960,
      height: 544,
      fps: 24,
      requestedDurationSeconds: 5.04,
    },
  });
  const job = jobs.createRenderStageJob({
    projectId: "safe-stop-project",
    shotId: "shot-1",
    stage: "clip",
    lane: "ltx-template-reference",
    referenceSnapshot: snapshot,
  });
  jobs.updateJob(job.id, {
    result: {
      templateParity: {
        status: "submitting",
        receipt: { sourceSha256: "prepared" },
      },
    },
  });

  const shot = {
    ...mkShot({
      id: "shot-1",
      label: "Shot 1",
      status: "rendering",
      stage: "clip",
      keyframe: sourceKeyframe,
    }),
    promptId: job.id,
  };
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDataDir, "db.json"),
    JSON.stringify({
      projects: [mkProject([shot], { id: job.projectId, slug: job.projectId })],
      __itemsMigrated: true,
    }),
  );

  const identity = {
    id: job.id,
    projectId: job.projectId,
    shotId: job.shotId,
  };
  assert.equal(jobs.recordLtxReferenceShotClaim(identity)?.status, "admitting");
  const activated = jobs.activateLtxReferenceJob(identity);
  assert.equal(activated?.status, "queued");

  const generation = jobs.bootWorkerGeneration("gpu");
  const owner = "safe-stop-owner";
  const claimed = jobs.claimNextGpuJob({
    workerName: "gpu",
    owner,
    generation,
    leaseMs: 30_000,
  });
  assert.equal(claimed?.id, job.id);
  jobs.requestStopJob(job.id);
  const fence = { workerName: "gpu", owner, generation };
  const cancelled = [];
  let freeCalls = 0;
  let waitCalls = 0;
  const baseDependencies = {
    cancelPrompt: async (promptId) => {
      cancelled.push(promptId);
    },
    freeIfHeavyResident: async () => {
      freeCalls += 1;
    },
    waitForConfirmation: async () => {
      waitCalls += 1;
    },
  };

  const ambiguous = await resolveReferenceStopRequest(jobs.getJob(job.id), fence, {
    ...baseDependencies,
    observePrompt: async () => ({
      state: "indeterminate",
      error: "queue transport unavailable",
    }),
  });
  assert.equal(ambiguous, "held");
  assert.equal(jobs.getJob(job.id)?.status, "claimed");
  assert.equal((await projectStore.getProject(job.projectId))?.shots[0]?.promptId, job.id);
  assert.equal(freeCalls, 0);

  const handoffRace = [{ state: "absent" }, { state: "active", phase: "rendering" }];
  const stillRunning = await resolveReferenceStopRequest(jobs.getJob(job.id), fence, {
    ...baseDependencies,
    observePrompt: async () => handoffRace.shift(),
  });
  assert.equal(stillRunning, "held");
  assert.equal(jobs.getJob(job.id)?.status, "claimed");
  assert.equal((await projectStore.getProject(job.projectId))?.shots[0]?.promptId, job.id);
  assert.equal(freeCalls, 0);

  const observedActive = await resolveReferenceStopRequest(jobs.getJob(job.id), fence, {
    ...baseDependencies,
    observePrompt: async () => ({ state: "active", phase: "rendering" }),
  });
  assert.equal(observedActive, "continue");

  const unsafeAbsence = [{ state: "absent" }, { state: "absent" }];
  const heldAbsent = await resolveReferenceStopRequest(jobs.getJob(job.id), fence, {
    ...baseDependencies,
    observePrompt: async () => unsafeAbsence.shift(),
  });
  assert.equal(heldAbsent, "held");
  assert.equal(jobs.getJob(job.id)?.status, "claimed");
  assert.equal(freeCalls, 0);

  const beforeAccepted = jobs.getJob(job.id);
  jobs.updateJob(job.id, {
    promptId: job.id,
    result: {
      ...beforeAccepted.result,
      templateParity: {
        ...beforeAccepted.result.templateParity,
        status: "submitted",
        promptId: job.id,
      },
    },
  });

  const stableAbsence = [{ state: "absent" }, { state: "absent" }];
  const stopped = await resolveReferenceStopRequest(jobs.getJob(job.id), fence, {
    ...baseDependencies,
    observePrompt: async () => stableAbsence.shift(),
  });
  assert.equal(stopped, "stopped");
  assert.equal(jobs.getJob(job.id)?.status, "stopped");
  const releasedShot = (await projectStore.getProject(job.projectId))?.shots[0];
  assert.equal(releasedShot?.promptId, null);
  assert.equal(releasedShot?.status, "failed");
  assert.equal(freeCalls, 1);
  assert.equal(waitCalls, 1);
  assert.deepEqual(cancelled, [job.id, job.id, job.id, job.id, job.id]);
});
