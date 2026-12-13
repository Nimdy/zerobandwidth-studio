import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-render-admission-"));
const projectDataDir = path.join(tmp, "project-data");
const comfyInputDir = path.join(tmp, "comfy-input");
const comfyOutputDir = path.join(tmp, "comfy-output");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDataDir;
process.env.COMFY_INPUT_DIR = comfyInputDir;
process.env.COMFY_OUTPUT_DIR = comfyOutputDir;

const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { getProject, updateShot } = await import("@/lib/projects/store");
const { enqueueRenderStageJob } = await import("@/lib/projects/render-job-server");

const projectId = "atomic-admission-project";
const shotId = "atomic-admission-shot";

async function writeFixture() {
  const shot = {
    ...mkShot({
      id: shotId,
      keyframe: ref("source.png", "keyframes"),
      status: "completed",
      stage: "keyframe_ready",
      durationSeconds: 5.04,
    }),
    label: "Atomic admission",
    prompt: "The subject turns toward the camera in continuous natural motion.",
  };
  const project = mkProject([shot], {
    id: projectId,
    slug: projectId,
    renderQuality: "draft",
    updatedAt: "2026-07-13T00:00:00.000Z",
  });
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDataDir, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
  await fs.mkdir(path.join(comfyOutputDir, "keyframes"), { recursive: true });
  await fs.writeFile(
    path.join(comfyOutputDir, "keyframes", "source.png"),
    "atomic admission source keyframe bytes",
  );
}

function enqueue(beforePersistShotClaim) {
  return enqueueRenderStageJob(
    {
      projectId,
      shotId,
      stage: "clip",
      lane: "ltx-template-reference",
    },
    {
      startGpuWorker: () => {},
      ...(beforePersistShotClaim ? { beforePersistShotClaim } : {}),
    },
  );
}

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("simultaneous stage admissions create exactly one Run and one shot owner", async () => {
  await writeFixture();

  let signalFirstCreated;
  const firstCreated = new Promise((resolve) => { signalFirstCreated = resolve; });
  let releaseFirst;
  const firstMayPersist = new Promise((resolve) => { releaseFirst = resolve; });

  const firstPromise = enqueue(async () => {
    signalFirstCreated();
    await firstMayPersist;
  });
  await firstCreated;

  // The first Run exists, but its JSON shot claim has deliberately not landed.
  // A stale second reader therefore sees an idle shot and reaches job creation.
  const secondResult = await Promise.allSettled([enqueue()]);
  releaseFirst();
  const first = await firstPromise;

  assert.equal(secondResult[0].status, "rejected");
  assert.equal(secondResult[0].reason?.status, 409);
  assert.match(secondResult[0].reason?.message ?? "", /shot already has an active render job/i);

  const activeRuns = cockpitDb()
    .prepare(
      `SELECT id, kind FROM cockpit_jobs
       WHERE project_id = ? AND shot_id = ?
         AND kind IN ('render-stage', 'render-chain')
         AND status IN ('queued', 'claimed', 'running')`,
    )
    .all(projectId, shotId);
  assert.deepEqual(
    activeRuns.map((row) => ({ id: row.id, kind: row.kind })),
    [{ id: first.jobId, kind: "render-stage" }],
  );

  const receiptRuns = cockpitDb()
    .prepare(
      `SELECT DISTINCT run_id FROM generation_receipt_events
       WHERE run_id IN (SELECT id FROM cockpit_jobs WHERE project_id = ? AND shot_id = ?)`,
    )
    .all(projectId, shotId);
  assert.deepEqual(
    receiptRuns.map((row) => ({ run_id: row.run_id })),
    [{ run_id: first.jobId }],
  );

  const shot = (await getProject(projectId)).shots.find((candidate) => candidate.id === shotId);
  assert.equal(shot.promptId, first.jobId);
  assert.equal(shot.status, "queued");
  jobs.updateJob(first.jobId, { status: "stopped", finishedAt: new Date().toISOString() });
});

test("an intervening shot edit defeats a stale enqueue claim and preserves the edit", async () => {
  await writeFixture();

  const replacement = ref("newer-selected-keyframe.png", "keyframes");
  let createdJobId = null;
  await assert.rejects(
    enqueueRenderStageJob(
      {
        projectId,
        shotId,
        stage: "clip",
        lane: "ltx-template-reference",
      },
      {
        startGpuWorker: () => {},
        beforePersistShotClaim: async () => {
          const active = jobs.listActiveGpuJobs().find((job) => job.shotId === shotId);
          createdJobId = active?.id ?? null;
          await updateShot(projectId, shotId, {
            keyframe: replacement,
            seed: 987654,
            status: "completed",
            stage: "keyframe_ready",
          });
        },
      },
    ),
    (error) => {
      assert.equal(error?.status, 409);
      assert.match(error?.message ?? "", /shot changed while the render was being admitted/i);
      return true;
    },
  );

  assert.ok(createdJobId, "the durable Run must exist before the admission CAS seam");
  const failed = jobs.getJob(createdJobId);
  assert.equal(failed.status, "failed");
  assert.match(failed.lastError ?? "", /shot changed while the render was being admitted/i);

  const shot = (await getProject(projectId)).shots.find((candidate) => candidate.id === shotId);
  assert.deepEqual(shot.keyframe, replacement);
  assert.equal(shot.seed, 987654);
  assert.equal(shot.promptId, null);
  assert.equal(shot.status, "completed");
  assert.equal(shot.stage, "keyframe_ready");
});
