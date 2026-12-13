import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { mkProject, mkShot, ref } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "project-keyframe-workflow-package-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { cockpitDb } = await import("@/lib/server/sqlite");
const jobs = await import("@/lib/projects/gpu-job-store");
const store = await import("@/lib/projects/store");
const contract = await import("@/lib/projects/project-keyframe-workflow-package-contract");
const snapshotContract = await import("@/lib/projects/project-keyframe-workflow-package-snapshot");
const server = await import("@/lib/projects/project-keyframe-workflow-package-server");
const { prepareWorkflowPackageGenerationReceipt } = await import("@/lib/receipts/workflow-package");

const zImageEntry = WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === "z-image-turbo");
assert.ok(zImageEntry);
const sovereignFixture = { ...zImageEntry, operationalStatus: "sovereign" };
const compileFixture = (request) => compileWorkflowPackage(request, {
  manifest: [sovereignFixture],
});
const db = cockpitDb();

const PROJECT_ID = "project-keyframe-package-fixture";

function projectJobScope(shotId) {
  return {
    projectId: PROJECT_ID,
    shotId,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: shotId,
  };
}

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

function priorShot(id, patch = {}) {
  return {
    ...mkShot({
      id,
      prompt: `  exact stored prompt for ${id}\r\nwith whitespace\t `,
      includeCharacter: false,
    }),
    keyframe: ref(`${id}-prior.png`, "keyframes"),
    keyframeRunId: `${id}-prior-run`,
    clip: ref(`${id}-prior.mp4`, "clips"),
    clipRunId: `${id}-prior-clip-run`,
    output: ref(`${id}-prior-output.mp4`, "clips"),
    qa: { verdict: "pass", reason: "prior evidence" },
    ...patch,
  };
}

async function seedProject(shots) {
  const project = mkProject(shots, {
    id: PROJECT_ID,
    slug: PROJECT_ID,
    keyframeEngine: "z-image",
    promptEnhance: false,
    character: null,
    location: null,
  });
  await fs.writeFile(
    path.join(tmp, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
  return project;
}

function receiptEvents(runId) {
  return db.prepare(
    "SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?",
  ).get(runId).count;
}

test("admission prepares receipt evidence, claims exact Shot, and preserves prior media", async () => {
  const sourceShot = priorShot("happy");
  await seedProject([sourceShot]);
  let workerKicks = 0;

  const projection = await server.admitProjectKeyframeWorkflowPackage(
    { projectId: PROJECT_ID, shotId: sourceShot.id },
    {
      compile: compileFixture,
      ensureWorker: () => { workerKicks += 1; },
    },
  );

  assert.equal(projection.phase, "queued");
  assert.equal(projection.run.status, "queued");
  assert.equal(projection.runId, projection.shot.promptId);
  assert.equal(projection.projectId, PROJECT_ID);
  assert.deepEqual(projection.shot.keyframe, sourceShot.keyframe);
  assert.deepEqual(projection.shot.clip, sourceShot.clip);
  assert.deepEqual(projection.shot.output, sourceShot.output);
  assert.deepEqual(projection.shot.qa, sourceShot.qa);
  assert.equal(workerKicks, 1);
  assert.equal(receiptEvents(projection.runId), 9);

  const job = jobs.getJob(projection.runId);
  assert.equal(job.projectId, PROJECT_ID);
  assert.equal(job.shotId, sourceShot.id);
  assert.equal(job.stage, "keyframe");
  const payload = contract.assertProjectKeyframePlainWorkflowPackagePayload(
    job.payload,
    { projectId: PROJECT_ID, shotId: sourceShot.id },
  );
  assert.equal(payload.bindings.find((binding) => binding.slotId === "prompt").value, sourceShot.prompt);
  assert.equal(payload.intent.promptAuthorship.kind, "exact");
  const source = snapshotContract.parseProjectKeyframeWorkflowPackageSourceSnapshot(
    payload.resource.sourceSnapshot,
  );
  assert.deepEqual(source.priorMedia.keyframe, {
    ref: sourceShot.keyframe,
    runId: sourceShot.keyframeRunId,
  });
  assert.deepEqual(source.priorMedia.clip, {
    ref: sourceShot.clip,
    runId: sourceShot.clipRunId,
  });
});

test("receipt initialization failure leaves no Run and never claims the Shot", async () => {
  const sourceShot = priorShot("receipt-rollback");
  await seedProject([sourceShot]);
  let initializedRunId = null;
  let workerKicks = 0;

  await assert.rejects(
    server.admitProjectKeyframeWorkflowPackage(
      { projectId: PROJECT_ID, shotId: sourceShot.id },
      {
        compile: compileFixture,
        ensureWorker: () => { workerKicks += 1; },
        prepareReceipt(input) {
          initializedRunId = input.runId;
          prepareWorkflowPackageGenerationReceipt(input);
          throw new Error("forced receipt rollback");
        },
      },
    ),
    (error) => {
      assert.ok(error instanceof server.ProjectKeyframeWorkflowPackageAdmissionError);
      assert.equal(error.code, "internal");
      return true;
    },
  );
  assert.ok(initializedRunId);
  assert.equal(jobs.getJob(initializedRunId), null);
  assert.equal(receiptEvents(initializedRunId), 0);
  const observed = (await store.getProject(PROJECT_ID)).shots[0];
  assert.equal(observed.promptId, null);
  assert.deepEqual(observed.keyframe, sourceShot.keyframe);
  assert.equal(workerKicks, 0);
});

test("source divergence after durable preparation terminalizes without queueing", async () => {
  const sourceShot = priorShot("diverged");
  await seedProject([sourceShot]);
  let workerKicks = 0;

  await assert.rejects(
    server.admitProjectKeyframeWorkflowPackage(
      { projectId: PROJECT_ID, shotId: sourceShot.id },
      {
        compile: compileFixture,
        ensureWorker: () => { workerKicks += 1; },
        async claimShot(projectId, shotId, runId, sourceSha256) {
          await store.updateShot(projectId, shotId, { prompt: "Changed after snapshot." });
          return store.claimProjectKeyframeRender(projectId, shotId, runId, sourceSha256);
        },
      },
    ),
    (error) => {
      assert.ok(error instanceof server.ProjectKeyframeWorkflowPackageAdmissionError);
      assert.equal(error.code, "source-conflict");
      assert.equal(error.status, 409);
      assert.ok(error.runId);
      assert.equal(error.projection?.runId, error.runId);
      assert.equal(error.projection?.run?.receiptPath, `/runs/${error.runId}`);
      return true;
    },
  );
  const job = jobs.latestWorkflowPackageJobForProjectResource(projectJobScope(sourceShot.id));
  const observed = (await store.getProject(PROJECT_ID)).shots[0];
  assert.equal(job.status, "failed");
  assert.equal(observed.promptId, null);
  assert.equal(observed.prompt, "Changed after snapshot.");
  assert.deepEqual(observed.keyframe, sourceShot.keyframe);
  assert.equal(workerKicks, 0);
});

test("activation failure releases only its exact owner and preserves prior artifacts", async () => {
  const sourceShot = priorShot("activation");
  await seedProject([sourceShot]);

  await assert.rejects(
    server.admitProjectKeyframeWorkflowPackage(
      { projectId: PROJECT_ID, shotId: sourceShot.id },
      {
        compile: compileFixture,
        ensureWorker: () => assert.fail("worker must not start"),
        activate: () => null,
      },
    ),
    (error) => {
      assert.ok(error instanceof server.ProjectKeyframeWorkflowPackageAdmissionError);
      assert.equal(error.status, 409);
      return true;
    },
  );
  const job = jobs.latestWorkflowPackageJobForProjectResource(projectJobScope(sourceShot.id));
  const observed = (await store.getProject(PROJECT_ID)).shots[0];
  assert.equal(job.status, "failed");
  assert.equal(observed.promptId, null);
  assert.equal(observed.status, "failed");
  assert.deepEqual(observed.keyframe, sourceShot.keyframe);
  assert.deepEqual(observed.clip, sourceShot.clip);
  assert.deepEqual(observed.output, sourceShot.output);
  assert.deepEqual(observed.qa, sourceShot.qa);
});

test("indeterminate Shot-store claim leaves admitting evidence for replay", async () => {
  const sourceShot = priorShot("held");
  await seedProject([sourceShot]);
  let workerKicks = 0;

  await assert.rejects(
    server.admitProjectKeyframeWorkflowPackage(
      { projectId: PROJECT_ID, shotId: sourceShot.id },
      {
        compile: compileFixture,
        ensureWorker: () => { workerKicks += 1; },
        claimShot: async () => { throw new Error("temporary project store read failure"); },
      },
    ),
    (error) => {
      assert.ok(error instanceof server.ProjectKeyframeWorkflowPackageAdmissionError);
      assert.equal(error.code, "admission-held");
      assert.equal(error.status, 503);
      assert.equal(error.projection.phase, "admitting");
      return true;
    },
  );
  const job = jobs.activeWorkflowPackageJobForProjectResource(projectJobScope(sourceShot.id));
  assert.equal(job.status, "admitting");
  assert.equal(receiptEvents(job.id), 9);
  assert.equal((await store.getProject(PROJECT_ID)).shots[0].promptId, null);
  assert.equal(workerKicks, 1);
  jobs.failWorkflowPackageJobAdmission(
    { id: job.id, resourceType: "project-keyframe", resourceId: sourceShot.id },
    "fixture cleanup",
  );
});

test("claim cleanup cannot terminalize while the exact Run still owns the Shot", async () => {
  const sourceShot = priorShot("claim-cleanup-held");
  await seedProject([sourceShot]);
  let caught = null;

  try {
    await server.admitProjectKeyframeWorkflowPackage(
      { projectId: PROJECT_ID, shotId: sourceShot.id },
      {
        compile: compileFixture,
        ensureWorker: () => undefined,
        async claimShot(projectId, shotId, runId, sourceSha256) {
          const claimed = await store.claimProjectKeyframeRender(
            projectId,
            shotId,
            runId,
            sourceSha256,
          );
          assert.equal(claimed.outcome, "claimed");
          return { ...claimed, outcome: "diverged" };
        },
        async failShot() {
          const shot = (await store.getProject(PROJECT_ID)).shots.find(
            (candidate) => candidate.id === sourceShot.id,
          );
          return { outcome: "stale", shot };
        },
      },
    );
  } catch (error) {
    caught = error;
  }

  assert.ok(caught instanceof server.ProjectKeyframeWorkflowPackageAdmissionError);
  assert.equal(caught.code, "admission-held");
  assert.ok(caught.runId);
  assert.equal(caught.projection?.runId, caught.runId);
  const job = jobs.getJob(caught.runId);
  const observed = (await store.getProject(PROJECT_ID)).shots[0];
  assert.equal(job.status, "admitting");
  assert.equal(observed.promptId, job.id);

  await store.failProjectKeyframeRender(
    PROJECT_ID,
    sourceShot.id,
    job.id,
    "fixture cleanup",
  );
  jobs.failWorkflowPackageJobAdmission(
    { id: job.id, resourceType: "project-keyframe", resourceId: sourceShot.id },
    "fixture cleanup",
  );
});

test("an admission transition throw remains a discoverable admitting Run", async () => {
  const sourceShot = priorShot("transition-throw");
  await seedProject([sourceShot]);
  let caught = null;

  try {
    await server.admitProjectKeyframeWorkflowPackage(
      { projectId: PROJECT_ID, shotId: sourceShot.id },
      {
        compile: compileFixture,
        ensureWorker: () => undefined,
        claimShot: async () => ({ outcome: "diverged", shot: sourceShot }),
        failAdmission: () => { throw new Error("temporary ledger transition failure"); },
      },
    );
  } catch (error) {
    caught = error;
  }

  assert.ok(caught instanceof server.ProjectKeyframeWorkflowPackageAdmissionError);
  assert.equal(caught.code, "admission-held");
  assert.ok(caught.runId);
  assert.equal(caught.projection?.run?.receiptPath, `/runs/${caught.runId}`);
  assert.equal(jobs.getJob(caught.runId).status, "admitting");
  assert.equal((await store.getProject(PROJECT_ID)).shots[0].promptId, null);
  jobs.failWorkflowPackageJobAdmission(
    { id: caught.runId, resourceType: "project-keyframe", resourceId: sourceShot.id },
    "fixture cleanup",
  );
});

test("stop replay cannot terminalize while stale cleanup still reports exact ownership", async () => {
  const sourceShot = priorShot("stop-cleanup-held");
  await seedProject([sourceShot]);
  let caught = null;

  try {
    await server.admitProjectKeyframeWorkflowPackage(
      { projectId: PROJECT_ID, shotId: sourceShot.id },
      {
        compile: compileFixture,
        ensureWorker: () => undefined,
        activate(identity) {
          jobs.requestStopJob(identity.id);
          return null;
        },
        async failShot() {
          const shot = (await store.getProject(PROJECT_ID)).shots[0];
          return { outcome: "stale", shot };
        },
      },
    );
  } catch (error) {
    caught = error;
  }

  assert.ok(caught instanceof server.ProjectKeyframeWorkflowPackageAdmissionError);
  assert.equal(caught.code, "admission-held");
  const job = jobs.getJob(caught.runId);
  assert.equal(job.status, "admitting");
  assert.equal(job.stopRequested, true);
  assert.equal((await store.getProject(PROJECT_ID)).shots[0].promptId, job.id);

  await store.failProjectKeyframeRender(
    PROJECT_ID,
    sourceShot.id,
    job.id,
    "fixture cleanup",
  );
  jobs.stopWorkflowPackageJobAdmission(
    { id: job.id, resourceType: "project-keyframe", resourceId: sourceShot.id },
  );
});

test("generic activation failure cannot terminalize an unreleased exact owner", async () => {
  const sourceShot = priorShot("activation-cleanup-held");
  await seedProject([sourceShot]);
  let caught = null;

  try {
    await server.admitProjectKeyframeWorkflowPackage(
      { projectId: PROJECT_ID, shotId: sourceShot.id },
      {
        compile: compileFixture,
        ensureWorker: () => undefined,
        activate: () => null,
        async failShot() {
          const shot = (await store.getProject(PROJECT_ID)).shots[0];
          return { outcome: "stale", shot };
        },
      },
    );
  } catch (error) {
    caught = error;
  }

  assert.ok(caught instanceof server.ProjectKeyframeWorkflowPackageAdmissionError);
  assert.equal(caught.code, "admission-held");
  const job = jobs.getJob(caught.runId);
  assert.equal(job.status, "admitting");
  assert.equal((await store.getProject(PROJECT_ID)).shots[0].promptId, job.id);

  await store.failProjectKeyframeRender(
    PROJECT_ID,
    sourceShot.id,
    job.id,
    "fixture cleanup",
  );
  jobs.failWorkflowPackageJobAdmission(
    { id: job.id, resourceType: "project-keyframe", resourceId: sourceShot.id },
    "fixture cleanup",
  );
});

test("concurrent succeeded activation replay returns the adopted result idempotently", async () => {
  const sourceShot = priorShot("activation-succeeded-replay");
  await seedProject([sourceShot]);
  const output = ref("activation-succeeded-replay.png", "keyframes");

  const projection = await server.admitProjectKeyframeWorkflowPackage(
    { projectId: PROJECT_ID, shotId: sourceShot.id },
    {
      compile: compileFixture,
      ensureWorker: () => undefined,
      async claimShot(projectId, shotId, runId, sourceSha256) {
        const claimed = await store.claimProjectKeyframeRender(
          projectId,
          shotId,
          runId,
          sourceSha256,
        );
        assert.equal(claimed.outcome, "claimed");
        const adopted = await store.adoptProjectKeyframeRender(
          projectId,
          shotId,
          runId,
          sourceSha256,
          output,
        );
        assert.equal(adopted.outcome, "adopted");
        const activated = jobs.activateWorkflowPackageJob({
          id: runId,
          resourceType: "project-keyframe",
          resourceId: shotId,
        });
        assert.equal(activated.status, "queued");
        jobs.updateJob(runId, {
          status: "succeeded",
          finishedAt: new Date().toISOString(),
        });
        return claimed;
      },
      activate: () => null,
    },
  );

  assert.equal(projection.phase, "completed");
  assert.equal(projection.run.status, "succeeded");
  assert.deepEqual(projection.shot.keyframe, output);
  assert.equal(projection.shot.keyframeRunId, projection.runId);
});

test("undeclared cockpit conditioning fails before a Run exists", async () => {
  const sourceShot = priorShot("ineligible", { cameraMove: "dolly-in" });
  await seedProject([sourceShot]);
  let compiled = false;
  let workerKicks = 0;

  await assert.rejects(
    server.admitProjectKeyframeWorkflowPackage(
      { projectId: PROJECT_ID, shotId: sourceShot.id },
      {
        compile: async () => { compiled = true; throw new Error("must not compile"); },
        ensureWorker: () => { workerKicks += 1; },
      },
    ),
    (error) => {
      assert.equal(error.code, "source-conflict");
      assert.match(error.message, /camera/i);
      return true;
    },
  );
  assert.equal(compiled, false);
  assert.equal(workerKicks, 0);
  assert.equal(
    jobs.latestWorkflowPackageJobForProjectResource(projectJobScope(sourceShot.id)),
    null,
  );
});

test("admission rejects a compiler manifest mismatch before creating a Run", async () => {
  const sourceShot = priorShot("manifest-mismatch");
  await seedProject([sourceShot]);
  let created = false;
  await assert.rejects(
    server.admitProjectKeyframeWorkflowPackage(
      { projectId: PROJECT_ID, shotId: sourceShot.id },
      {
        async compile(request) {
          return { ...(await compileFixture(request)), modelManifest: undefined };
        },
        createAdmitting(input) {
          created = true;
          return jobs.createWorkflowPackageJobAdmitting(input);
        },
        ensureWorker: () => undefined,
      },
    ),
    /model.bound|model manifest/i,
  );
  assert.equal(created, false);
  assert.equal(
    jobs.latestWorkflowPackageJobForProjectResource(projectJobScope(sourceShot.id)),
    null,
  );
});

test("projection is read-only and holds a row whose project scope disagrees", async () => {
  const sourceShot = priorShot("projection");
  await seedProject([sourceShot]);
  const admitted = await server.admitProjectKeyframeWorkflowPackage(
    { projectId: PROJECT_ID, shotId: sourceShot.id },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const projectPath = path.join(tmp, "db.json");
  const beforeProject = await fs.readFile(projectPath, "utf8");
  const beforeEvents = receiptEvents(admitted.runId);
  const beforeJob = jobs.getJob(admitted.runId);

  const first = await server.projectProjectKeyframeWorkflowPackage(PROJECT_ID, sourceShot.id);
  const second = await server.projectProjectKeyframeWorkflowPackage(PROJECT_ID, sourceShot.id);
  assert.deepEqual(second, first);
  assert.equal(first.phase, "queued");
  assert.equal(first.run.packageId, "z-image-turbo");
  assert.equal(first.run.revisionId, contract.PROJECT_KEYFRAME_PACKAGE_REVISION);
  assert.equal(first.run.receiptPath, `/runs/${admitted.runId}`);
  assert.equal(await fs.readFile(projectPath, "utf8"), beforeProject);
  assert.equal(receiptEvents(admitted.runId), beforeEvents);
  assert.deepEqual(jobs.getJob(admitted.runId), beforeJob);

  const mismatched = { ...beforeJob, projectId: "another-project" };
  const held = await server.projectProjectKeyframeWorkflowPackage(
    PROJECT_ID,
    sourceShot.id,
    {
      getProject: store.getProject,
      readJobs: () => ({ active: mismatched, latest: null }),
    },
  );
  assert.equal(held.phase, "held");
  assert.match(held.error, /does not own this exact project Shot/i);
});

test("projection preserves a historical v1 plain-keyframe Run without inventing verification", async () => {
  const sourceShot = priorShot("legacy-projection");
  await seedProject([sourceShot]);
  const admitted = await server.admitProjectKeyframeWorkflowPackage(
    { projectId: PROJECT_ID, shotId: sourceShot.id },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const current = jobs.getJob(admitted.runId);
  const payload = structuredClone(current.payload);
  payload.contractVersion = 1;
  delete payload.modelManifest;
  const projection = await server.projectProjectKeyframeWorkflowPackage(
    PROJECT_ID,
    sourceShot.id,
    {
      getProject: store.getProject,
      readJobs: () => ({ active: { ...current, payload }, latest: null }),
    },
  );
  assert.equal(projection.phase, "queued");
  assert.equal(projection.error, null);
  assert.equal(projection.run.packageId, "z-image-turbo");
  assert.equal(projection.run.recipeId, contract.PROJECT_KEYFRAME_RECIPE_ID);
});

test("projection fails closed on lifecycle, hold, and unattributed failure drift", async () => {
  const sourceShot = priorShot("projection-drift");
  const project = await seedProject([sourceShot]);
  const admitted = await server.admitProjectKeyframeWorkflowPackage(
    { projectId: PROJECT_ID, shotId: sourceShot.id },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const queued = jobs.getJob(admitted.runId);
  assert.ok(queued);

  async function projectWithShot(shot) {
    return { ...project, shots: [shot] };
  }
  async function projected(job, shot) {
    return server.projectProjectKeyframeWorkflowPackage(
      PROJECT_ID,
      sourceShot.id,
      {
        getProject: async () => projectWithShot(shot),
        readJobs: () => ({ active: job, latest: job }),
      },
    );
  }

  const lifecycleDrift = await projected(queued, {
    ...admitted.shot,
    status: "approved",
    stage: "done",
  });
  assert.equal(lifecycleDrift.phase, "held");
  assert.match(lifecycleDrift.error, /no longer owns/i);

  const admittingDrift = await projected(
    { ...queued, status: "admitting" },
    { ...admitted.shot, status: "approved", stage: "done" },
  );
  assert.equal(admittingDrift.phase, "held");
  assert.match(admittingDrift.error, /lifecycle/i);

  const malformedHold = await projected(
    {
      ...queued,
      result: { ...queued.result, workflowPackageHold: { contractVersion: 1 } },
    },
    admitted.shot,
  );
  assert.equal(malformedHold.phase, "held");
  assert.match(malformedHold.error, /hold evidence is malformed/i);

  const unattributed = await server.projectProjectKeyframeWorkflowPackage(
    PROJECT_ID,
    sourceShot.id,
    {
      getProject: async () => projectWithShot({
        ...sourceShot,
        status: "failed",
        stage: "failed",
        error: "A later unrelated lane failed.",
      }),
      readJobs: () => ({ active: null, latest: null }),
    },
  );
  assert.equal(unattributed.phase, "held");
  assert.equal(unattributed.run, null);
  assert.match(unattributed.error, /no project-keyframe Run proves/i);

  await store.failProjectKeyframeRender(
    PROJECT_ID,
    sourceShot.id,
    queued.id,
    "fixture cleanup",
  );
  jobs.updateJob(queued.id, {
    status: "failed",
    lastError: "fixture cleanup",
    finishedAt: new Date().toISOString(),
  });
});

test("a merely-latest failed package is never attached to later Shot state", async () => {
  const sourceShot = priorShot("terminal-attribution");
  await seedProject([sourceShot]);
  const admitted = await server.admitProjectKeyframeWorkflowPackage(
    { projectId: PROJECT_ID, shotId: sourceShot.id },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  await store.failProjectKeyframeRender(
    PROJECT_ID,
    sourceShot.id,
    admitted.runId,
    "fixture terminal failure",
  );
  jobs.updateJob(admitted.runId, {
    status: "failed",
    lastError: "fixture terminal failure",
    finishedAt: new Date().toISOString(),
  });

  await seedProject([priorShot(sourceShot.id, { status: "draft", stage: "idle", error: null })]);
  const projection = await server.projectProjectKeyframeWorkflowPackage(
    PROJECT_ID,
    sourceShot.id,
  );
  assert.equal(projection.phase, "completed");
  assert.equal(projection.run, null);
  assert.equal(projection.runId, null);
  assert.equal(projection.latestAttempt?.runId, admitted.runId);
  assert.equal(projection.latestAttempt?.status, "failed");
  assert.match(projection.latestAttempt?.receiptPath ?? "", new RegExp(admitted.runId));
});

test("the route exposes only strict empty-body admission and pure projection", async () => {
  const route = await fs.readFile(
    new URL(
      "../app/api/projects/[projectId]/shots/[shotId]/keyframe/render/route.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const boundary = await fs.readFile(
    new URL(
      "../lib/projects/project-keyframe-workflow-package-route-server.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(route, /createProjectKeyframeWorkflowPackageRouteHandlers/);
  assert.match(boundary, /parseRequest\(await request\.text\(\)\)/);
  assert.match(boundary, /dependencies\.admit/);
  assert.match(boundary, /dependencies\.project/);
  assert.doesNotMatch(
    `${route}\n${boundary}`,
    /queuePrompt|composeShotPrompt|prepareEngine|updateShot/,
  );
});

test("the Shot cockpit uses package admission and never applies legacy destructive beginStage", async () => {
  const client = await fs.readFile(
    new URL("../lib/api-client.ts", import.meta.url),
    "utf8",
  );
  const clientStart = client.indexOf("export async function renderProjectKeyframe");
  const legacyStart = client.indexOf("export async function renderStage", clientStart);
  assert.ok(clientStart >= 0 && legacyStart > clientStart);
  const packageClient = client.slice(clientStart, legacyStart);
  assert.match(packageClient, /\/keyframe\/render/);
  assert.match(packageClient, /body: "\{\}"/);
  assert.doesNotMatch(packageClient, /\/api\/comfy\/render/);

  const card = await fs.readFile(
    new URL("../components/shot-card.tsx", import.meta.url),
    "utf8",
  );
  const handlerStart = card.indexOf("async function handleRenderStage");
  const handlerEnd = card.indexOf("async function handleApprove", handlerStart);
  const handler = card.slice(handlerStart, handlerEnd);
  const packageBranch = handler.indexOf('if (stage === "keyframe")');
  const packageCall = handler.indexOf("await renderProjectKeyframe", packageBranch);
  const packageReturn = handler.indexOf("return;", packageCall);
  const legacyBegin = handler.indexOf("beginStage(base, stage)", packageReturn);
  assert.ok(
    packageBranch >= 0
      && packageCall > packageBranch
      && packageReturn > packageCall
      && legacyBegin > packageReturn,
  );
  assert.doesNotMatch(
    handler.slice(packageBranch, packageReturn),
    /\bbeginStage\(|keyframe:\s*null|clip:\s*null/,
  );
});
