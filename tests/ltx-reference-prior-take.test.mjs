import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-reference-prior-take-"));
const projectDataDir = path.join(tmp, "project-data");
const comfyInputDir = path.join(tmp, "comfy-input");
const comfyOutputDir = path.join(tmp, "comfy-output");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDataDir;
process.env.COMFY_INPUT_DIR = comfyInputDir;
process.env.COMFY_OUTPUT_DIR = comfyOutputDir;

const jobs = await import("@/lib/projects/gpu-job-store");
const {
  commitReferenceClipFailure,
  commitVerifiedReferenceClip,
  getProject,
  updateShot,
} = await import("@/lib/projects/store");
const { enqueueRenderStageJob } = await import("@/lib/projects/render-job-server");

const sourceKeyframe = ref("source.png", "keyframes");
const oldClip = ref("prior-good.mp4", "video/prior");
const newClip = ref("verified.mp4", "video/reference");

function projectFixture(id) {
  const shot = {
    ...mkShot({
      id: "shot-1",
      keyframe: sourceKeyframe,
      clip: oldClip,
      clipRunId: "prior-run",
      status: "completed",
      stage: "done",
      durationSeconds: 5.04,
    }),
    label: "Hero Closeup",
    output: oldClip,
    prompt: "The subject walks through steady light.",
  };
  return mkProject([shot], {
    id,
    slug: id,
    renderQuality: "draft",
    updatedAt: "2026-07-13T00:00:00.000Z",
  });
}

async function writeProjects(projects) {
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDataDir, "db.json"),
    JSON.stringify({ projects, __itemsMigrated: true }),
    "utf8",
  );
  await fs.mkdir(path.join(comfyOutputDir, sourceKeyframe.subfolder), { recursive: true });
  await fs.writeFile(
    path.join(comfyOutputDir, sourceKeyframe.subfolder, sourceKeyframe.filename),
    "prior-take source keyframe bytes",
  );
}

async function enqueue(projectId, beforePersistShotClaim) {
  let workerStarts = 0;
  const queued = await enqueueRenderStageJob(
    {
      projectId,
      shotId: "shot-1",
      stage: "clip",
      lane: "ltx-template-reference",
    },
    {
      startGpuWorker: () => { workerStarts += 1; },
      ...(beforePersistShotClaim ? { beforePersistShotClaim } : {}),
    },
  );
  assert.equal(workerStarts, 1, "the test seam must replace, not bypass, worker startup");
  return queued;
}

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("guarded enqueue preserves and then archives the exact superseded take once", async () => {
  const project = projectFixture("prior-take-success");
  await writeProjects([project]);
  const queued = await enqueue(project.id);

  const inFlight = (await getProject(project.id)).shots[0];
  assert.equal(inFlight.status, "queued");
  assert.equal(inFlight.stage, "clip");
  assert.equal(inFlight.promptId, queued.jobId);
  assert.deepEqual(inFlight.clip, oldClip);
  assert.equal(inFlight.clipRunId, "prior-run");
  assert.deepEqual(inFlight.output, oldClip);

  const job = jobs.getJob(queued.jobId);
  const adoption = await commitVerifiedReferenceClip(
    project.id,
    "shot-1",
    job.id,
    newClip,
    job.payload.referenceSnapshot,
  );
  assert.equal(adoption.outcome, "adopted");
  assert.deepEqual(adoption.supersededClip, oldClip);
  assert.deepEqual(adoption.shot.clip, newClip);
  assert.equal(adoption.shot.clipRunId, job.id);
  assert.deepEqual(adoption.shot.takes.at(-1), {
    clip: oldClip,
    clipRunId: "prior-run",
    createdAt: adoption.shot.takes.at(-1).createdAt,
  });

  const replay = await commitVerifiedReferenceClip(
    project.id,
    "shot-1",
    job.id,
    newClip,
    job.payload.referenceSnapshot,
  );
  assert.equal(replay.outcome, "already-adopted");
  assert.equal(replay.shot.takes.length, 1);
});

test("a failed guarded rerender leaves the prior good clip and provenance recoverable", async () => {
  const project = projectFixture("prior-take-failure");
  await writeProjects([project]);
  const queued = await enqueue(project.id);

  const failure = await commitReferenceClipFailure(
    project.id,
    "shot-1",
    queued.jobId,
    "ComfyUI rejected the graph.",
  );
  assert.equal(failure.outcome, "applied");
  assert.equal(failure.shot.status, "failed");
  assert.equal(failure.shot.stage, "failed");
  assert.equal(failure.shot.promptId, null);
  assert.deepEqual(failure.shot.clip, oldClip);
  assert.equal(failure.shot.clipRunId, "prior-run");
  assert.deepEqual(failure.shot.output, oldClip);
});

test("the guarded claim refuses and preserves a take-only edit that wins during enqueue", async () => {
  const project = projectFixture("prior-take-concurrent-take-edit");
  const concurrentClip = ref("concurrent-take.mp4", "video/concurrent");
  await writeProjects([project]);
  let workerStarts = 0;
  await assert.rejects(
    enqueueRenderStageJob(
      {
        projectId: project.id,
        shotId: "shot-1",
        stage: "clip",
        lane: "ltx-template-reference",
      },
      {
        startGpuWorker: () => { workerStarts += 1; },
        beforePersistShotClaim: async () => {
          await updateShot(project.id, "shot-1", {
            clip: concurrentClip,
            clipRunId: "concurrent-run",
            output: concurrentClip,
          });
        },
      },
    ),
    (error) => error?.status === 409 && /shot changed/i.test(error.message),
  );
  assert.equal(workerStarts, 0, "a stale candidate never starts the GPU worker");

  const inFlight = (await getProject(project.id)).shots[0];
  assert.deepEqual(inFlight.keyframe, sourceKeyframe);
  assert.deepEqual(inFlight.clip, concurrentClip);
  assert.equal(inFlight.clipRunId, "concurrent-run");
  assert.deepEqual(inFlight.output, concurrentClip);
  assert.equal(inFlight.promptId, null);
  assert.equal(inFlight.status, "completed");
});

test("the guarded claim refuses and preserves a keyframe-only edit that wins during enqueue", async () => {
  const project = projectFixture("prior-take-concurrent-keyframe-edit");
  const concurrentKeyframe = ref("new-source.png", "keyframes");
  await writeProjects([project]);
  let workerStarts = 0;
  await assert.rejects(
    enqueueRenderStageJob(
      {
        projectId: project.id,
        shotId: "shot-1",
        stage: "clip",
        lane: "ltx-template-reference",
      },
      {
        startGpuWorker: () => { workerStarts += 1; },
        beforePersistShotClaim: async () => {
          await updateShot(project.id, "shot-1", {
            keyframe: concurrentKeyframe,
          });
        },
      },
    ),
    (error) => error?.status === 409 && /shot changed/i.test(error.message),
  );
  assert.equal(workerStarts, 0, "a stale candidate never starts the GPU worker");

  const inFlight = (await getProject(project.id)).shots[0];
  assert.deepEqual(inFlight.keyframe, concurrentKeyframe);
  assert.deepEqual(inFlight.clip, oldClip);
  assert.equal(inFlight.clipRunId, "prior-run");
  assert.deepEqual(inFlight.output, oldClip);
  assert.equal(inFlight.promptId, null);
  assert.equal(inFlight.status, "completed");
});

test("the accepted reference branch cannot rerun the destructive generic clip reset", async () => {
  const stageSource = await fs.readFile(
    new URL("../lib/projects/render-stage-server.ts", import.meta.url),
    "utf8",
  );
  const branchStart = stageSource.lastIndexOf('if (input.lane === "ltx-template-reference")');
  const referenceBranch = stageSource.slice(
    branchStart,
    stageSource.indexOf('if (!shot.keyframe)', branchStart),
  );
  assert.doesNotMatch(referenceBranch, /beginStage\(shot, "clip"\)/);
  assert.doesNotMatch(referenceBranch, /clip:\s*clipReset\.clip/);
  assert.match(referenceBranch, /prior verified take[\s\S]+?archives it atomically/);
});
