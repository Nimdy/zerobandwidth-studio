import assert from "node:assert/strict";
import { test } from "node:test";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { createProjectKeyframeConditionedOutputCandidate } from "@/lib/projects/project-keyframe-conditioned-output-candidate";
import {
  assertProjectKeyframeWorkflowPackageRunIdentity,
  projectProjectKeyframeWorkflowPackageRunIdentity,
  projectKeyframeWorkflowPackageSourceIdentity,
} from "@/lib/projects/project-keyframe-workflow-package-union";
import {
  createProjectKeyframeConditionedWorkflowPackagePayload,
  PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import {
  ProjectKeyframeConditionedOutputCandidateAuthorityError,
  readProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate-server";
import {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import { exactPromptAuthorshipEvidence, mkProject, mkShot, ref } from "./helpers.mjs";

const PROJECT_ID = "conditioned-output-project";
const SHOT_ID = "conditioned-output-shot";
const RUN_ID = "513e4567-e89b-42d3-a456-426614174000";
const SOURCE_SHA256 = "a".repeat(64);
const OUTPUT_SHA256 = "b".repeat(64);
const OUTPUT_EVENT_ID = "c".repeat(64);
const SETTLED_AT = "2026-07-14T20:15:00.000Z";
const OUTPUT_REF = Object.freeze({
  filename: "conditioned_00001_.png",
  subfolder: `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}/runs/${RUN_ID}`,
  type: "output",
});

test("output candidates retain the Run's own recipe revision in their hashed evidence", () => {
  const input = {
    runId: RUN_ID, projectId: PROJECT_ID, shotId: SHOT_ID,
    resourceSourceSha256: SOURCE_SHA256,
    recipeRevision: "project-keyframe-character-qwen@1",
    outputReceiptEventId: OUTPUT_EVENT_ID,
    artifact: { sha256: OUTPUT_SHA256, byteLength: 456_789, ref: OUTPUT_REF },
    settledAt: SETTLED_AT,
  };
  const legacy = createProjectKeyframeConditionedOutputCandidate(input);
  const body = createProjectKeyframeConditionedOutputCandidate({
    ...input, recipeRevision: "project-keyframe-character-qwen@2",
  });
  assert.equal(legacy.recipeRevision, "project-keyframe-character-qwen@1");
  assert.equal(body.recipeRevision, "project-keyframe-character-qwen@2");
  assert.notEqual(body.outputCandidateSha256, legacy.outputCandidateSha256);
  for (const candidate of [legacy, body]) {
    const { outputCandidateSha256, ...material } = candidate;
    assert.equal(outputCandidateSha256, stableJsonSha256(material));
  }
  assert.throws(() => createProjectKeyframeConditionedOutputCandidate({
    ...input, recipeRevision: "project-keyframe-character-qwen@3",
  }), /malformed/);
});

function authorityFixture(referenceView = "source") {
  const shot = mkShot({
    id: SHOT_ID,
    prompt: "The exact actor stands in a naturally lit rehearsal hall.",
    includeCharacter: true,
  });
  Object.assign(shot, { seed: 43, width: 1024, height: 576 });
  const sourceArtifact = {
    ref: ref("front.png", "character-library/exact-actor"),
    artifactId: `sha256:${SOURCE_SHA256}`,
    artifactSha256: SOURCE_SHA256,
    byteLength: 222_333,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-14T20:00:00.000Z",
  };
  const project = mkProject([shot], {
    id: PROJECT_ID,
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    location: null,
    character: {
      characterId: "exact-actor",
      description: "the exact frozen actor",
      image: sourceArtifact.ref,
      sourceArtifact,
      promptId: null,
    },
  });
  if (referenceView === "body") {
    shot.conditionedReferenceView = "body";
    project.castDescriptors = {
      "exact-actor": {
        name: "Exact actor", description: "the exact frozen actor",
        image: sourceArtifact.ref, sourceArtifact,
        viewArtifacts: { body: {
          ref: ref("body.png", "character-library/exact-actor"),
          sha256: "9".repeat(64), byteLength: 333_444,
        } },
      },
    };
  }
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    project,
    shot,
  );
  const payload = createProjectKeyframeConditionedWorkflowPackagePayload({
    runId: RUN_ID,
    source,
    promptAuthorship: exactPromptAuthorshipEvidence({
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      prompt: shot.prompt,
    }),
  });
  const job = {
    id: RUN_ID,
    kind: "workflow-package",
    jobClass: "gpu",
    status: "succeeded",
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: SHOT_ID,
    parentId: null,
    mode: "i2v",
    payload,
    result: {},
    promptId: RUN_ID,
    attempts: 1,
    lastError: null,
    stopRequested: false,
    leaseOwner: null,
    leaseExpiresAt: null,
    workerGeneration: null,
    createdAt: "2026-07-14T20:10:00.000Z",
    updatedAt: "2026-07-14T20:16:00.000Z",
    startedAt: "2026-07-14T20:11:00.000Z",
    finishedAt: "2026-07-14T20:16:00.000Z",
  };
  const outputBinding = {
    direction: "output",
    bindingId: "output:generated-image:0",
    contractVersion: 2,
    role: "generated-image",
    ordinal: 0,
    mediaKind: "image",
    state: "present",
    identity: {
      artifactId: `sha256:${OUTPUT_SHA256}`,
      sha256: OUTPUT_SHA256,
      byteLength: 456_789,
      mediaKind: "image",
      locator: OUTPUT_REF,
    },
    producer: { state: "not-applicable", reason: "Run output." },
    derivedFrom: { state: "present", artifacts: [] },
    latestEvent: {
      schemaVersion: 1,
      eventId: OUTPUT_EVENT_ID,
      eventKey: "output-artifact:generated-image:0:present",
      runId: RUN_ID,
      evidenceEpoch: payload.evidenceEpoch,
      link: "output-artifact",
      state: "present",
      payloadSha256: "d".repeat(64),
      payload: {},
      recordedAt: SETTLED_AT,
    },
  };
  const checkpoint = {
    runId: RUN_ID,
    evidenceEpoch: payload.evidenceEpoch,
    packageId: payload.package.artifactId,
    revisionId: payload.package.expectedRevisionId,
    rawSourceSha256: payload.package.expectedRevisionId.split("@sha256:")[1],
    sourceGraphSha256: "e".repeat(64),
    declaredArtifacts: [],
    modelManifest: payload.modelManifest,
    slots: [],
    submitted: {
      state: "present",
      promptId: RUN_ID,
      graphSha256: "f".repeat(64),
      graph: {},
    },
    executed: {
      state: "present",
      promptId: RUN_ID,
      graphSha256: "f".repeat(64),
      graph: {},
    },
    inputs: [],
    outputs: [outputBinding],
  };
  return { payload, job, checkpoint, outputBinding };
}

function dependencies(fixture, overrides = {}) {
  return {
    readJob(runId) {
      assert.equal(runId, RUN_ID);
      return { job: fixture.job, error: null };
    },
    readCheckpoint(input) {
      assert.deepEqual(input, {
        runId: RUN_ID,
        evidenceEpoch: fixture.payload.evidenceEpoch,
      });
      return fixture.checkpoint;
    },
    ...overrides,
  };
}

test("a succeeded conditioned Run derives one immutable receipt-bound output candidate", () => {
  const fixture = authorityFixture();
  const scope = { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID };
  const first = readProjectKeyframeConditionedOutputCandidate(
    scope,
    dependencies(fixture),
  );
  const replay = readProjectKeyframeConditionedOutputCandidate(
    scope,
    dependencies(fixture),
  );

  assert.ok(first);
  assert.deepEqual(first, replay);
  assert.equal(first.version, 1);
  assert.equal(first.projectId, PROJECT_ID);
  assert.equal(first.shotId, SHOT_ID);
  assert.equal(first.runId, RUN_ID);
  assert.equal(first.resourceSourceSha256, fixture.payload.resource.sourceSha256);
  assert.equal(first.recipeRevision, PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION);
  assert.equal(first.outputReceiptEventId, OUTPUT_EVENT_ID);
  assert.deepEqual(first.artifact, {
    sha256: OUTPUT_SHA256,
    byteLength: 456_789,
    ref: OUTPUT_REF,
  });
  assert.equal(first.settledAt, SETTLED_AT);
  const { outputCandidateSha256, ...material } = first;
  assert.equal(outputCandidateSha256, stableJsonSha256(material));
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.artifact), true);
  assert.equal(Object.isFrozen(first.artifact.ref), true);
});

test("a Full Body Run output retains recipe 2 rather than relabelling its candidate", () => {
  const fixture = authorityFixture("body");
  assert.equal(fixture.payload.recipe.version, "2");
  const candidate = readProjectKeyframeConditionedOutputCandidate(
    { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID }, dependencies(fixture),
  );
  assert.equal(candidate.recipeRevision, "project-keyframe-character-qwen@2");
  assert.equal(candidate.resourceSourceSha256, fixture.payload.resource.sourceSha256);
  assert.equal(candidate.outputReceiptEventId, OUTPUT_EVENT_ID);
});

test("worker and historical Run readers recognize both conditioned source choices", () => {
  for (const choice of ["source", "body"]) {
    const { payload, job } = authorityFixture(choice);
    assert.deepEqual(projectKeyframeWorkflowPackageSourceIdentity(payload), {
      kind: "conditioned-qwen", projectId: PROJECT_ID, shotId: SHOT_ID,
    });
    assert.deepEqual(assertProjectKeyframeWorkflowPackageRunIdentity(payload, job), payload);
    assert.deepEqual(projectProjectKeyframeWorkflowPackageRunIdentity(payload, job), payload);
  }
  const { payload, job } = authorityFixture("body");
  assert.throws(() => projectProjectKeyframeWorkflowPackageRunIdentity({
    ...payload, recipe: { ...payload.recipe, version: "3" },
  }, job), /Unsupported/);
});

test("candidate authority rejects unsafe or foreign project, Shot, and Run scope", () => {
  const fixture = authorityFixture();
  let reads = 0;
  const deps = {
    readJob() {
      reads += 1;
      return { job: fixture.job, error: null };
    },
    readCheckpoint() {
      throw new Error("scope mismatch must fail before receipt projection");
    },
  };
  const invalidScopes = [
    {
      scope: { projectId: "../foreign", shotId: SHOT_ID, runId: RUN_ID },
      code: "invalid-scope",
    },
    {
      scope: {
        projectId: PROJECT_ID,
        shotId: SHOT_ID,
        runId: RUN_ID,
        outputPath: "/caller/chosen/output.png",
      },
      code: "invalid-scope",
    },
    {
      scope: { projectId: "foreign-project", shotId: SHOT_ID, runId: RUN_ID },
      code: "evidence-invalid",
    },
    {
      scope: { projectId: PROJECT_ID, shotId: "foreign-shot", runId: RUN_ID },
      code: "evidence-invalid",
    },
    {
      scope: {
        projectId: PROJECT_ID,
        shotId: SHOT_ID,
        runId: "613e4567-e89b-42d3-a456-426614174000",
      },
      code: "evidence-invalid",
    },
  ];

  for (const { scope, code } of invalidScopes) {
    assert.throws(
      () => readProjectKeyframeConditionedOutputCandidate(scope, deps),
      (error) => error instanceof ProjectKeyframeConditionedOutputCandidateAuthorityError
        && error.code === code,
    );
  }
  assert.equal(reads, 3, "unsafe or extended scope must fail before the Run reader");
});

test("candidate authority rejects an output binding whose artifact id names different bytes", () => {
  const fixture = authorityFixture();
  fixture.checkpoint.outputs[0] = {
    ...fixture.outputBinding,
    identity: {
      ...fixture.outputBinding.identity,
      artifactId: `sha256:${"9".repeat(64)}`,
    },
  };
  assert.throws(
    () => readProjectKeyframeConditionedOutputCandidate(
      { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID },
      dependencies(fixture),
    ),
    (error) => error instanceof ProjectKeyframeConditionedOutputCandidateAuthorityError
      && error.code === "evidence-invalid",
  );
});

test("only an existing succeeded conditioned Workflow Package Run can become a candidate", () => {
  const scope = { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID };
  assert.equal(
    readProjectKeyframeConditionedOutputCandidate(scope, {
      readJob: () => ({ job: null, error: null }),
      readCheckpoint: () => {
        throw new Error("an absent Run has no receipt read");
      },
    }),
    null,
  );
  assert.throws(
    () => readProjectKeyframeConditionedOutputCandidate(scope, {
      readJob: () => ({ job: null, error: "schema unavailable" }),
    }),
    (error) => error instanceof ProjectKeyframeConditionedOutputCandidateAuthorityError
      && error.code === "evidence-unavailable",
  );

  for (const mutate of [
    (fixture) => { fixture.job.status = "running"; },
    (fixture) => { fixture.job.kind = "render-stage"; },
    (fixture) => { fixture.job.jobClass = "cpu"; },
    (fixture) => {
      fixture.job.payload = {
        ...fixture.payload,
        recipe: { ...fixture.payload.recipe, id: "project-keyframe-plain" },
      };
    },
  ]) {
    const fixture = authorityFixture();
    mutate(fixture);
    assert.throws(
      () => readProjectKeyframeConditionedOutputCandidate(
        scope,
        dependencies(fixture),
      ),
      (error) => error instanceof ProjectKeyframeConditionedOutputCandidateAuthorityError
        && error.code === "evidence-invalid",
    );
  }
});

test("candidate authority requires one exact terminal output and matching package checkpoint", () => {
  const scope = { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID };
  const mutations = [
    (fixture) => {
      fixture.checkpoint.outputs = [
        fixture.outputBinding,
        { ...fixture.outputBinding, bindingId: "output:generated-image:1", ordinal: 1 },
      ];
    },
    (fixture) => {
      fixture.checkpoint.outputs[0] = {
        ...fixture.outputBinding,
        role: "foreign-output",
      };
    },
    (fixture) => {
      fixture.checkpoint.outputs[0] = {
        ...fixture.outputBinding,
        state: "failed",
        identity: null,
      };
    },
    (fixture) => {
      fixture.checkpoint.packageId = "z-image-turbo";
    },
    (fixture) => {
      fixture.checkpoint.executed = { state: "pending" };
    },
    (fixture) => {
      fixture.checkpoint.modelManifest = {
        ...fixture.payload.modelManifest,
        manifestSha256: "8".repeat(64),
      };
    },
  ];

  for (const mutate of mutations) {
    const fixture = authorityFixture();
    mutate(fixture);
    assert.throws(
      () => readProjectKeyframeConditionedOutputCandidate(
        scope,
        dependencies(fixture),
      ),
      (error) => error instanceof ProjectKeyframeConditionedOutputCandidateAuthorityError
        && error.code === "evidence-invalid",
    );
  }
});
