import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { exactPromptAuthorshipEvidence, mkProject, mkShot, ref } from "./helpers.mjs";

const tmp = await fs.mkdtemp(
  path.join(os.tmpdir(), "cockpit-workflow-package-status-stop-"),
);
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = path.join(tmp, "project-data");

const jobs = await import("@/lib/projects/gpu-job-store");
const { createProjectKeyframeWorkflowPackagePayload } = await import(
  "@/lib/projects/project-keyframe-workflow-package-contract"
);
const { createProjectKeyframeWorkflowPackageSourceSnapshot } = await import(
  "@/lib/projects/project-keyframe-workflow-package-snapshot"
);
const { createProjectKeyframeConditionedWorkflowPackagePayload } = await import(
  "@/lib/projects/project-keyframe-conditioned-workflow-package-contract"
);
const { createProjectKeyframeConditionedWorkflowPackageSourceSnapshot } = await import(
  "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot"
);
const { initializeGenerationReceipt } = await import("@/lib/receipts/ledger");
const { reportLostRender } = await import("@/lib/projects/render-failed-server");
const {
  isActiveProjectKeyframeWorkflowPackageOwner,
  statusForWorkflowPackageJob,
  workflowPackageStatusScopeError,
} = await import("@/lib/projects/workflow-package-job-status");

const PROJECT_ID = "workflow-package-status-project";
const SHA256 = "a".repeat(64);

function packagePayload(resourceType, resourceId, sourceSnapshot = { fixture: true }) {
  return {
    contractVersion: 1,
    evidenceEpoch: "workflow-package-status-stop-v1:test",
    resource: {
      type: resourceType,
      id: resourceId,
      sourceSnapshot,
      sourceSha256: SHA256,
    },
    intent: {},
    recipe: { id: "fixture-recipe", version: "1" },
    package: {
      artifactId: "z-image-turbo",
      expectedRevisionId: `z-image-turbo@sha256:${SHA256}`,
    },
    bindings: [],
    engine: "z-image",
    output: { role: "generated-image", mediaKind: "image", cardinality: "one" },
  };
}

function createLibraryJob(resourceId) {
  return jobs.createWorkflowPackageJobAdmitting({
    resourceType: "item",
    resourceId,
    payload: packagePayload("item", resourceId),
    initialize(job) {
      initializeGenerationReceipt({
        runId: job.id,
        evidenceEpoch: "workflow-package-status-stop-v1:test",
      });
    },
  });
}

function projectPackagePayload(shotId) {
  const shot = mkShot({ id: shotId, includeCharacter: false });
  const project = mkProject([shot], {
    id: PROJECT_ID,
    slug: PROJECT_ID,
    keyframeEngine: "z-image",
    promptEnhance: false,
    character: null,
    location: null,
  });
  const source = createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot);
  return createProjectKeyframeWorkflowPackagePayload({
    source,
    promptAuthorship: exactPromptAuthorshipEvidence({
      projectId: project.id,
      shotId: shot.id,
      prompt: shot.prompt,
    }),
  });
}

function createProjectJob(shotId) {
  return jobs.createWorkflowPackageJobAdmitting({
    projectId: PROJECT_ID,
    shotId,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: shotId,
    payload: projectPackagePayload(shotId),
    initialize(job) {
      initializeGenerationReceipt({
        runId: job.id,
        evidenceEpoch: "workflow-package-status-stop-v1:test",
      });
    },
  });
}

function conditionedSucceededJob() {
  const runId = "19191919-1919-4919-8919-191919191919";
  const shotId = "conditioned-status-shot";
  const artifactSha256 = "c".repeat(64);
  const sourceArtifact = {
    ref: ref("front-source.png", "character-library/status-actor"),
    artifactId: `sha256:${artifactSha256}`,
    artifactSha256,
    byteLength: 98_765,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-14T12:00:00.000Z",
  };
  const shot = mkShot({ id: shotId, includeCharacter: true });
  const project = mkProject([shot], {
    id: PROJECT_ID,
    slug: PROJECT_ID,
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    character: {
      characterId: "status-actor",
      description: "the exact frozen actor",
      image: sourceArtifact.ref,
      sourceArtifact,
      promptId: null,
    },
    location: null,
  });
  const payload = createProjectKeyframeConditionedWorkflowPackagePayload({
    runId,
    source: createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(project, shot),
    promptAuthorship: exactPromptAuthorshipEvidence({
      projectId: project.id,
      shotId: shot.id,
      prompt: shot.prompt,
    }),
  });
  const output = ref(
    "conditioned-status_00001_.png",
    `keyframe/projects/${PROJECT_ID}/shots/${shotId}/runs/${runId}`,
  );
  return {
    ...stopJob,
    id: runId,
    status: "succeeded",
    projectId: PROJECT_ID,
    shotId,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: shotId,
    payload,
    result: {
      workflowPackageHold: null,
      workflowPackageOutput: {
        contractVersion: 1,
        role: "generated-image",
        mediaKind: "image",
        cardinality: "one",
        ref: output,
        sha256: "d".repeat(64),
        byteLength: 4321,
      },
    },
    promptId: "conditioned-comfy-prompt",
    lastError: null,
  };
}

const statusJob = createLibraryJob("status-item");
const stopJob = createProjectJob("stop-shot");
const timeoutJob = createProjectJob("timeout-shot");
const foreignJob = createProjectJob("foreign-owner-shot");
const stageDriftJobs = ["clip", "failed", "idle"].map((stage) => ({
  stage,
  shotId: `stage-drift-${stage}`,
  job: createProjectJob(`stage-drift-${stage}`),
}));

await fs.mkdir(process.env.ZB_TEST_PROJECT_DATA_DIR, { recursive: true });
await fs.writeFile(
  path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"),
  JSON.stringify({
    projects: [
      mkProject([
        {
          ...mkShot({ id: "stop-shot", status: "queued", stage: "keyframe" }),
          promptId: stopJob.id,
        },
        {
          ...mkShot({ id: "timeout-shot", status: "queued", stage: "keyframe" }),
          promptId: timeoutJob.id,
        },
        {
          ...mkShot({ id: "false-owner-shot", status: "queued", stage: "keyframe" }),
          promptId: foreignJob.id,
        },
        mkShot({ id: "foreign-owner-shot", status: "idle", stage: "idle" }),
        ...stageDriftJobs.map(({ stage, shotId, job }) => ({
          ...mkShot({ id: shotId, status: "queued", stage }),
          promptId: job.id,
        })),
      ], { id: PROJECT_ID, slug: PROJECT_ID }),
    ],
    __itemsMigrated: true,
  }),
  "utf8",
);

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("Workflow Package status is a pure durable-ledger projection", async () => {
  const provenance = {
    kind: "workflow-package",
    runId: statusJob.id,
    resourceType: "item",
  };
  assert.deepEqual(statusForWorkflowPackageJob(statusJob), {
    phase: "queued",
    output: null,
    error: null,
    queuePosition: -1,
    provenance,
  });
  assert.equal(
    statusForWorkflowPackageJob({ ...statusJob, status: "queued" }).phase,
    "queued",
  );

  const claimed = { ...statusJob, status: "claimed" };
  assert.equal(statusForWorkflowPackageJob(claimed).phase, "rendering");
  assert.equal(
    statusForWorkflowPackageJob({ ...statusJob, status: "running" }).phase,
    "rendering",
  );

  const heldJob = {
    ...statusJob,
    status: "running",
    result: {
      workflowPackageHold: {
        contractVersion: 1,
        reason: "History evidence is temporarily unavailable.",
      },
    },
  };
  const held = statusForWorkflowPackageJob(heldJob);
  assert.equal(held.phase, "unknown");
  assert.match(held.error, /temporarily unavailable/i);

  const output = {
    filename: "verified.png",
    subfolder: "item-library/status-item",
    type: "output",
  };
  const succeeded = {
    ...statusJob,
    status: "succeeded",
    result: {
      workflowPackageHold: null,
      workflowPackageOutput: {
        contractVersion: 1,
        role: "generated-image",
        mediaKind: "image",
        cardinality: "one",
        ref: output,
        sha256: "b".repeat(64),
        byteLength: 1234,
      },
    },
  };
  assert.deepEqual(statusForWorkflowPackageJob(succeeded), {
    phase: "completed",
    output,
    error: null,
    queuePosition: 0,
    provenance,
  });

  const malformed = statusForWorkflowPackageJob({ ...succeeded, result: {} });
  assert.equal(malformed.phase, "unknown");
  assert.match(malformed.error, /output evidence/i);

  assert.deepEqual(
    statusForWorkflowPackageJob({
      ...statusJob,
      status: "failed",
      lastError: "Pinned package execution failed.",
    }),
    {
      phase: "failed",
      output: null,
      error: "Pinned package execution failed.",
      queuePosition: -1,
      provenance,
    },
  );
  assert.equal(
    statusForWorkflowPackageJob({ ...statusJob, status: "stopped" }).phase,
    "failed",
  );
  const malformedIdentity = statusForWorkflowPackageJob({
    ...statusJob,
    resourceId: "another-item",
  });
  assert.equal(malformedIdentity.phase, "unknown");
  assert.match(malformedIdentity.error, /malformed/i);
});

test("conditioned Qwen success reports completion, like every other Recipe kind", () => {
  /*
   * UPDATED 2026-08-25, and the rename is the point. This asserted
   * `candidate-ready` -- the projection half of the review gate, which told the
   * panel "rendered, but the Shot has nothing" and made it force a review
   * workbench in front of the producer.
   *
   * Review stopped being a gate: the run adopts directly after verifying its
   * output against the receipt, so the Shot HAS its keyframe here and any other
   * phase would be false. `applyRenderStatus` returns the Shot unchanged for
   * `candidate-ready`, so leaving this fork in place while the worker adopted
   * would have been a half-migration.
   */
  const job = conditionedSucceededJob();
  const status = statusForWorkflowPackageJob(job);
  assert.equal(status.phase, "completed");
  assert.deepEqual(status.output, job.result.workflowPackageOutput.ref);
  assert.deepEqual(status.provenance, {
    kind: "workflow-package",
    runId: job.id,
    resourceType: "project-keyframe",
  });
});

test("historical v1 plain-keyframe status remains readable without becoming execution authority", () => {
  const payload = structuredClone(stopJob.payload);
  payload.contractVersion = 1;
  delete payload.modelManifest;
  const historical = { ...stopJob, status: "queued", payload };
  assert.equal(statusForWorkflowPackageJob(historical).phase, "queued");
  assert.equal(
    isActiveProjectKeyframeWorkflowPackageOwner(
      historical,
      PROJECT_ID,
      "stop-shot",
      historical.id,
      "queued",
      "keyframe",
    ),
    true,
  );
});

test("status query scope cannot claim another project-keyframe Run", async () => {
  assert.equal(
    workflowPackageStatusScopeError(stopJob, PROJECT_ID, "stop-shot"),
    null,
  );
  assert.match(
    workflowPackageStatusScopeError(stopJob, PROJECT_ID, "another-shot"),
    /does not own/i,
  );
  // Library packages are valid only for unscoped raw reads. A stale/forged
  // Shot prompt id must never project a reusable-library output into Shot state.
  assert.equal(workflowPackageStatusScopeError(statusJob, null, null), null);
  assert.match(
    workflowPackageStatusScopeError(statusJob, "legacy-project", "legacy-shot"),
    /does not own a project Shot/i,
  );
  const locationJob = {
    ...statusJob,
    resourceType: "location",
    resourceId: "status-location",
    payload: packagePayload("location", "status-location"),
  };
  assert.equal(workflowPackageStatusScopeError(locationJob, null, null), null);
  assert.match(
    workflowPackageStatusScopeError(locationJob, "legacy-project", "legacy-shot"),
    /does not own a project Shot/i,
  );
  assert.equal(statusForWorkflowPackageJob(locationJob).phase, "queued");

});

test("only an exact active project-keyframe package can own a Shot stop", () => {
  assert.equal(
    isActiveProjectKeyframeWorkflowPackageOwner(
      stopJob,
      PROJECT_ID,
      "stop-shot",
      stopJob.id,
      "queued",
      "keyframe",
    ),
    true,
  );
  for (const stage of ["clip", "failed", "idle"]) {
    assert.equal(
      isActiveProjectKeyframeWorkflowPackageOwner(
        stopJob,
        PROJECT_ID,
        "stop-shot",
        stopJob.id,
        "queued",
        stage,
      ),
      false,
      `${stage} Shot stage cannot own a keyframe package stop`,
    );
  }
});

test("project-keyframe status and stop fail closed on exact package evidence forgery", () => {
  const forgedPayloads = [
    {
      ...structuredClone(stopJob.payload),
      package: {
        ...structuredClone(stopJob.payload.package),
        expectedRevisionId: `z-image-turbo@sha256:${"f".repeat(64)}`,
      },
    },
    {
      ...structuredClone(stopJob.payload),
      resource: {
        ...structuredClone(stopJob.payload.resource),
        sourceSha256: "f".repeat(64),
      },
    },
    {
      ...structuredClone(stopJob.payload),
      bindings: structuredClone(stopJob.payload.bindings).map((binding) =>
        binding.slotId === "seed" ? { ...binding, value: binding.value + 1 } : binding
      ),
    },
    {
      ...structuredClone(stopJob.payload),
      intent: {
        ...structuredClone(stopJob.payload.intent),
        promptAuthorship: {
          ...structuredClone(stopJob.payload.intent.promptAuthorship),
          promptSha256: "f".repeat(64),
        },
      },
    },
  ];

  for (const payload of forgedPayloads) {
    const forged = { ...stopJob, payload };
    const status = statusForWorkflowPackageJob(forged);
    assert.equal(status.phase, "unknown");
    assert.match(status.error, /malformed/i);
    assert.ok(
      workflowPackageStatusScopeError(forged, PROJECT_ID, "stop-shot"),
    );
    assert.equal(
      isActiveProjectKeyframeWorkflowPackageOwner(
        forged,
        PROJECT_ID,
        "stop-shot",
        forged.id,
        "queued",
        "keyframe",
      ),
      false,
    );
  }
});

test("a foreign package can neither stop nor fail another Shot", async () => {
  assert.equal(
    isActiveProjectKeyframeWorkflowPackageOwner(
      foreignJob,
      PROJECT_ID,
      "false-owner-shot",
      foreignJob.id,
      "queued",
      "keyframe",
    ),
    false,
  );

  const lost = await reportLostRender(
    PROJECT_ID,
    "false-owner-shot",
    foreignJob.id,
  );
  assert.equal(lost.outcome, "stale");
  assert.equal(lost.applied, false);
  assert.equal(lost.stopRequested, false);
  assert.equal(jobs.getJob(foreignJob.id).stopRequested, false);
});

test("clip, failed, and idle Shot stage drift cannot request a keyframe package stop", async () => {
  for (const { stage, shotId, job } of stageDriftJobs) {
    const report = await reportLostRender(PROJECT_ID, shotId, job.id);
    assert.equal(report.outcome, "stale", stage);
    assert.equal(report.applied, false, stage);
    assert.equal(report.stopRequested, false, stage);
    assert.equal(jobs.getJob(job.id).stopRequested, false, stage);
  }
});

test("browser timeout requests package stop without releasing the Shot", async () => {
  const before = JSON.parse(
    await fs.readFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), "utf8"),
  ).projects[0].shots.find((candidate) => candidate.id === "timeout-shot");

  const report = await reportLostRender(PROJECT_ID, "timeout-shot", timeoutJob.id);
  assert.equal(report.outcome, "stop-requested");
  assert.equal(report.responseStatus, 202);
  assert.equal(report.applied, false);
  assert.equal(report.stopRequested, true);
  assert.equal(jobs.getJob(timeoutJob.id).stopRequested, true);

  const afterShot = JSON.parse(
    await fs.readFile(path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"), "utf8"),
  ).projects[0].shots.find((candidate) => candidate.id === "timeout-shot");
  assert.deepEqual(afterShot, before);
});

test("the shared status and stop sources cannot fall package Runs into raw Comfy paths", async () => {
  const statusSource = await fs.readFile(
    new URL("../app/api/comfy/status/[promptId]/route.ts", import.meta.url),
    "utf8",
  );
  const packageRead = statusSource.indexOf("readJobByIdReadOnly(promptId)");
  const packageStatus = statusSource.indexOf("jobRead.job");
  const rawStatus = statusSource.indexOf("getRenderStatus(promptId)");
  assert.ok(packageRead >= 0 && packageRead < rawStatus);
  assert.doesNotMatch(statusSource, /\bgetJob\b/);
  assert.ok(packageStatus >= 0 && packageStatus < rawStatus);
  assert.match(statusSource.slice(packageStatus, rawStatus), /statusForWorkflowPackageJob/);

  const stopSource = await fs.readFile(
    new URL(
      "../app/api/projects/[projectId]/shots/[shotId]/render-stop/route.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const packageStop = stopSource.indexOf('job?.kind === "workflow-package"');
  const legacyStop = stopSource.indexOf("// Legacy path");
  assert.ok(packageStop >= 0 && packageStop < legacyStop);
  const packageStopBody = stopSource.slice(packageStop, legacyStop);
  assert.ok(
    packageStopBody.indexOf("requestStopJob(job.id)")
      < packageStopBody.indexOf("cancelPrompt(job.promptId)"),
  );
  assert.doesNotMatch(packageStopBody, /commitOwnedRenderPatch|updateShot/);

  const failedSource = await fs.readFile(
    new URL("../lib/projects/render-failed-server.ts", import.meta.url),
    "utf8",
  );
  const packageTimeout = failedSource.indexOf('job.kind === "workflow-package"');
  const directFailure = failedSource.indexOf("commitOwnedRenderPatch(");
  assert.ok(packageTimeout >= 0 && packageTimeout < directFailure);
  assert.match(failedSource.slice(packageTimeout, directFailure), /requestStopJob\(job\.id\)/);
});
