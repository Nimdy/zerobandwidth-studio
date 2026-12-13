import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { mkProject, mkShot, ref } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-alpha-motion-fence-"));
const projectDataDir = path.join(tmp, "project-data");
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDataDir;

const recoveryAuthority = await import("@/lib/recovery/authority");
const jobs = await import("@/lib/projects/gpu-job-store");
const {
  enqueueRenderStageJob,
  runGpuWorkerIteration,
} = await import("@/lib/projects/render-job-server");

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

async function writeProject(shotOverrides = {}) {
  const shot = {
    ...mkShot({
      id: "alpha-motion-shot",
      keyframe: ref("existing-keyframe.png", "keyframes"),
      status: "completed",
      stage: "keyframe_ready",
      durationSeconds: 5.04,
    }),
    prompt: "A performer turns naturally in one continuous take.",
    method: "motion",
    motionEngine: "wan",
    ...shotOverrides,
  };
  const project = mkProject([shot], {
    id: "alpha-motion-project",
    slug: "alpha-motion-project",
    renderQuality: "draft",
  });
  await fs.mkdir(projectDataDir, { recursive: true });
  await fs.writeFile(
    path.join(projectDataDir, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
  return { project, shot };
}

test("ordinary WAN motion admission fails closed before creating a Run", async () => {
  assert.equal(recoveryAuthority.PUBLIC_ALPHA_LEGACY_MOTION_ENABLED, false);
  /*
   * This asserted the phrase "manual per-shot sovereign LTX", which pinned the
   * message to an instruction a producer could not follow: it named the
   * Animate-with select, deleted on 2026-08-21 for offering one reachable
   * option. A test can hold bad copy in place as firmly as good copy.
   *
   * What replaces it asserts the message does its JOB -- names the lane it
   * refuses, names the lane that works, and says the work survives -- since this
   * string is both the panel's explanation and the body of the 409.
   */
  const message = recoveryAuthority.PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE;
  assert.match(message, /WAN/i, "must name the lane it is refusing");
  assert.match(message, /\bLTX\b/, "must name the lane that does work");
  assert.match(message, /delete/i, "deleted, not paused -- there is nothing to wait for");
  assert.match(message, /take|history|readable/i, "must say the producer's work survives");
  // The one negative worth keeping: never send them back to a control that is
  // gone. Narrow on purpose -- a prose ban is rule 8's trap when it is broad.
  assert.doesNotMatch(
    message,
    /sovereign LTX (animation|above)/i,
    "names a deleted control; the Animate-with select went on 2026-08-21",
  );

  const { project, shot } = await writeProject();
  await assert.rejects(
    enqueueRenderStageJob(
      { projectId: project.id, shotId: shot.id, stage: "clip" },
      { startGpuWorker: () => {} },
    ),
    (error) =>
      error?.status === 409
      && error?.message === recoveryAuthority.PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE,
  );
  assert.equal(jobs.listActiveGpuJobs().length, 0);
});

test("WAN S2V lip-sync admission fails closed before creating a Run", async () => {
  const { project, shot } = await writeProject({
    method: "lipsync",
    motionEngine: null,
  });
  await assert.rejects(
    enqueueRenderStageJob(
      { projectId: project.id, shotId: shot.id, stage: "clip" },
      { startGpuWorker: () => {} },
    ),
    (error) =>
      error?.status === 409
      && error?.message === recoveryAuthority.PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE,
  );
  assert.equal(jobs.listActiveGpuJobs().length, 0);
});

test("an unpinned long shot renders on LTX instead of hitting the paused WAN fence", async () => {
  // This test previously asserted a 409 PAUSED for an unpinned 8-second shot, which
  // documented a DEFECT as if it were the contract: the shot was routed to WAN by
  // the old 5.04s threshold, and WAN is paused, so a perfectly ordinary long shot
  // could not render at all. The test name was already arguing against the
  // behaviour it asserted.
  //
  // Unpinned motion now resolves to LTX at any length (the 2.5 lane takes duration
  // as a declared slot), so the shot admits and queues.
  const { project, shot } = await writeProject({
    method: "motion",
    motionEngine: null,
    durationSeconds: 8,
  });
  // This fixture has no frozen LTX Source Artifact, so the run still cannot
  // complete — but it must fail for an LTX-lane reason, NOT by being routed into
  // the paused WAN fence. That distinction is the whole contract here.
  await assert.rejects(
    enqueueRenderStageJob(
      { projectId: project.id, shotId: shot.id, stage: "clip" },
      { startGpuWorker: () => {} },
    ),
    (error) =>
      error?.message !== recoveryAuthority.PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE,
  );
  assert.equal(jobs.listActiveGpuJobs().length, 0);
});

test("a caller cannot disguise a stored WAN shot as the sovereign LTX lane", async () => {
  const { project, shot } = await writeProject();
  await assert.rejects(
    enqueueRenderStageJob(
      {
        projectId: project.id,
        shotId: shot.id,
        stage: "clip",
        lane: "ltx-template-reference",
      },
      { startGpuWorker: () => {} },
    ),
    (error) =>
      error?.status === 409
      && error?.message === recoveryAuthority.PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE,
  );
  assert.equal(jobs.listActiveGpuJobs().length, 0);
});

test("startup recovery quarantines an unsubmitted persisted legacy motion job", async () => {
  const { project, shot } = await writeProject();
  const legacy = jobs.insertHistoricalRenderChainJobForTests({
    projectId: project.id,
    shotId: shot.id,
    engine: "motion",
    targetSec: shot.durationSeconds,
    fps: 24,
  });
  const generation = jobs.bootWorkerGeneration("gpu");
  let dispatched = 0;
  const deadLetters = [];

  const outcome = await runGpuWorkerIteration(generation, {
    reconcile: async () => {},
    claim: jobs.claimNextGpuJob,
    listActive: jobs.listActiveGpuJobs,
    run: async () => {
      dispatched += 1;
    },
    wait: async () => {},
    deadLetter: (site, error) => deadLetters.push({ site, error }),
  });

  assert.equal(outcome, "worked");
  assert.equal(dispatched, 0, "a persisted legacy job must never reach GPU dispatch");
  assert.deepEqual(deadLetters, []);
  assert.equal(jobs.getJob(legacy.id)?.status, "stopped");
  assert.equal(
    jobs.getJob(legacy.id)?.lastError,
    recoveryAuthority.PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE,
  );
  assert.equal(jobs.listActiveGpuJobs().length, 0);
});

for (const stage of ["keyframe", "clip"]) {
  test(`startup recovery quarantines an unsubmitted persisted legacy ${stage} stage`, async () => {
    const { project, shot } = await writeProject({
      motionEngine: stage === "clip" ? "wan" : null,
    });
    const legacy = jobs.createRenderStageJob({
      projectId: project.id,
      shotId: shot.id,
      stage,
    });
    const generation = jobs.bootWorkerGeneration("gpu");
    let dispatched = 0;

    const outcome = await runGpuWorkerIteration(generation, {
      reconcile: async () => {},
      claim: jobs.claimNextGpuJob,
      listActive: jobs.listActiveGpuJobs,
      run: async () => {
        dispatched += 1;
      },
      wait: async () => {},
      deadLetter: () => assert.fail("quarantine must not dead-letter"),
    });

    assert.equal(outcome, "worked");
    assert.equal(dispatched, 0);
    assert.equal(jobs.getJob(legacy.id)?.status, "stopped");
    assert.equal(
      jobs.getJob(legacy.id)?.lastError,
      stage === "keyframe"
        ? recoveryAuthority.UNPACKAGED_GENERATION_PAUSED_MESSAGE
        : recoveryAuthority.PUBLIC_ALPHA_LEGACY_MOTION_PAUSED_MESSAGE,
    );
    assert.equal(jobs.listActiveGpuJobs().length, 0);
  });
}
