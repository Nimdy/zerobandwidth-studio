import { test } from "node:test";
import assert from "node:assert/strict";

import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import {
  admitProjectKeyframeConditionedWorkflowPackage,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-server";
import { ProjectKeyframeWorkflowPackageAdmissionError } from "@/lib/projects/project-keyframe-workflow-package-server";
import { exactPromptAuthorshipEvidence, mkProject, mkShot, ref } from "./helpers.mjs";

const PROJECT_ID = "conditioned-admission-project";
const SHOT_ID = "conditioned-admission-shot";
const RUN_ID = "323e4567-e89b-42d3-a456-426614174000";
const SOURCE_SHA256 = "b".repeat(64);
const SOURCE_ARTIFACT = {
  ref: ref("upload-front.png", "character-library/actor"),
  artifactId: `sha256:${SOURCE_SHA256}`,
  artifactSha256: SOURCE_SHA256,
  byteLength: 222_333,
  provenance: "source-upload",
  selectedFrom: { kind: "managed-view", view: "front" },
  selectedAt: "2026-07-14T12:00:00.000Z",
};

function projectFixture(prompt = "The exact actor stands under natural rehearsal-hall light.") {
  const shot = mkShot({
    id: SHOT_ID,
    prompt,
    includeCharacter: true,
  });
  Object.assign(shot, { seed: 43, width: 1024, height: 576 });
  return mkProject([shot], {
    id: PROJECT_ID,
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    location: null,
    character: {
      characterId: "actor",
      description: "the exact frozen actor",
      image: SOURCE_ARTIFACT.ref,
      sourceArtifact: SOURCE_ARTIFACT,
      promptId: null,
    },
  });
}

function job(status = "admitting", payload = {}) {
  return {
    id: RUN_ID,
    kind: "workflow-package",
    jobClass: "gpu",
    status,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: SHOT_ID,
    promptId: null,
    parentId: null,
    payload,
    result: {},
    lastError: null,
    stopRequested: false,
    createdAt: "2026-07-14T12:00:00.000Z",
    updatedAt: "2026-07-14T12:00:00.000Z",
    startedAt: null,
    finishedAt: null,
  };
}

function harness(overrides = {}) {
  const calls = [];
  const project = projectFixture();
  let durableJob = null;
  const dependencies = {
    async getProject() {
      calls.push("observe");
      return structuredClone(project);
    },
    readJobs() {
      calls.push("active-check");
      return { active: null, latest: null, error: null };
    },
    async resolveAuthorship(projectId, shot) {
      calls.push("authorship");
      return exactPromptAuthorshipEvidence({
        projectId,
        shotId: shot.id,
        prompt: shot.prompt,
      });
    },
    async verifySource(artifact) {
      calls.push("verify-source");
      return structuredClone(artifact);
    },
    sourcePath() {
      return "/tmp/exact-front.png";
    },
    async compile(input) {
      calls.push("compile");
      assert.equal(input.artifactId, "qwen-image-edit-2511-project-keyframe");
      assert.deepEqual(
        input.bindings.map((binding) => binding.slotId),
        ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix"],
      );
      return {
        artifactId: input.artifactId,
        revisionId: input.expectedRevisionId,
        workflow: {},
        sourceWorkflow: {},
        receipt: { slots: [] },
        declaredArtifacts: [],
      };
    },
    async stageInput(input) {
      calls.push("stage");
      assert.deepEqual(input.expectedSource, {
        sha256: SOURCE_SHA256,
        byteLength: SOURCE_ARTIFACT.byteLength,
      });
      return {
        ...planWorkflowPackageRunInputLocator({
          runId: input.runId,
          role: input.role,
          ordinal: input.ordinal,
          sha256: input.expectedSource.sha256,
          extension: input.extension,
        }),
        mediaKind: input.mediaKind,
        byteLength: input.expectedSource.byteLength,
      };
    },
    async discardInput() {
      calls.push("discard");
      return { outcome: "discarded" };
    },
    createAdmitting(input) {
      calls.push("create");
      assert.equal(input.id, RUN_ID);
      durableJob = job("admitting", input.payload);
      input.initialize(durableJob);
      return durableJob;
    },
    prepareReceipt(input) {
      calls.push("receipt");
      /*
       * The lane passes preparedInputArtifactS now. The singular form refuses a
       * package declaring more than one input role, which is what broke the
       * two-character Recipe at the receipt with both images already staged
       * (#69). A one-character Run still arrives as a one-member array.
       */
      assert.equal(input.preparedInputArtifact, undefined);
      assert.equal(input.preparedInputArtifacts.length, 1);
      assert.equal(input.preparedInputArtifacts[0].slotId, "referenceImage");
      return {
        events: [{
          eventKey: "initial:input-artifact",
          eventId: "d".repeat(64),
        }],
      };
    },
    registerInput(input) {
      calls.push("register");
      assert.equal(input.receiptEventId, "d".repeat(64));
    },
    /*
     * The lane registers a BUNDLE now, because a two-character Run stages two
     * inputs and the receipt has to describe both (#69). A one-character Run
     * still goes through here with a single-member bundle, which is why these
     * tests keep asserting the same evidence order.
     */
    registerInputBundle(input) {
      calls.push("register");
      assert.ok(Array.isArray(input.prepared) && input.prepared.length >= 1);
      assert.ok(Array.isArray(input.receiptEvents));
    },
    async claimShot(_projectId, _shotId, runId, _sourceSha256, kind) {
      calls.push("claim");
      assert.equal(runId, RUN_ID);
      assert.equal(kind, "conditioned-qwen");
      return { outcome: "claimed", shot: project.shots[0] };
    },
    async failShot() {
      calls.push("release-shot");
      return { outcome: "stale", shot: project.shots[0] };
    },
    activate() {
      calls.push("activate");
      durableJob = { ...durableJob, status: "queued" };
      return durableJob;
    },
    failAdmission() {
      calls.push("fail-admission");
      durableJob = { ...durableJob, status: "failed" };
      return durableJob;
    },
    getJob() {
      return durableJob;
    },
    async project() {
      calls.push("project");
      return {
        phase: "queued",
        projectId: PROJECT_ID,
        shot: project.shots[0],
        run: null,
        runId: RUN_ID,
        latestAttempt: null,
        error: null,
      };
    },
    ensureWorker() {
      calls.push("worker");
    },
    randomUuid() {
      return RUN_ID;
    },
    ...overrides,
  };
  return { calls, dependencies, project };
}

test("conditioned admission stages, receipts, registers, claims, and activates in evidence order", async () => {
  const { calls, dependencies } = harness();
  const projection = await admitProjectKeyframeConditionedWorkflowPackage(
    { projectId: PROJECT_ID, shotId: SHOT_ID },
    dependencies,
  );
  assert.equal(projection.runId, RUN_ID);
  assert.equal(calls.filter((call) => call === "verify-source").length, 3);
  for (const [earlier, later] of [
    ["compile", "stage"],
    ["stage", "create"],
    ["receipt", "register"],
    ["register", "claim"],
    ["claim", "activate"],
    ["activate", "project"],
  ]) {
    assert.ok(calls.indexOf(earlier) < calls.indexOf(later), `${earlier} before ${later}`);
  }
  assert.equal(calls.includes("discard"), false);
});

test("source drift after staging discards the unregistered input and creates no Run", async () => {
  const base = projectFixture();
  let reads = 0;
  const { calls, dependencies } = harness({
    async getProject() {
      reads += 1;
      calls.push("observe");
      return structuredClone(
        reads < 3 ? base : projectFixture("The prompt changed before commit."),
      );
    },
  });
  await assert.rejects(
    () => admitProjectKeyframeConditionedWorkflowPackage(
      { projectId: PROJECT_ID, shotId: SHOT_ID },
      dependencies,
    ),
    (error) => error instanceof ProjectKeyframeWorkflowPackageAdmissionError
      && error.code === "source-conflict",
  );
  assert.ok(calls.includes("stage"));
  assert.ok(calls.includes("discard"));
  assert.equal(calls.includes("create"), false);
});

test("claim failure terminalizes the registered Run without using unregistered-input cleanup", async () => {
  const { calls, dependencies, project } = harness({
    async claimShot() {
      calls.push("claim");
      return { outcome: "diverged", shot: project.shots[0] };
    },
  });
  await assert.rejects(
    () => admitProjectKeyframeConditionedWorkflowPackage(
      { projectId: PROJECT_ID, shotId: SHOT_ID },
      dependencies,
    ),
    (error) => error instanceof ProjectKeyframeWorkflowPackageAdmissionError
      && error.code === "source-conflict"
      && error.runId === RUN_ID,
  );
  assert.ok(calls.includes("register"));
  assert.ok(calls.includes("release-shot"));
  assert.ok(calls.includes("fail-admission"));
  assert.equal(calls.includes("discard"), false);
});

test("an uncertain claim leaves the durable admitting Run for reconciler recovery", async () => {
  const { calls, dependencies } = harness({
    async claimShot() {
      calls.push("claim");
      throw new Error("simulated store read uncertainty");
    },
  });
  await assert.rejects(
    () => admitProjectKeyframeConditionedWorkflowPackage(
      { projectId: PROJECT_ID, shotId: SHOT_ID },
      dependencies,
    ),
    (error) => error instanceof ProjectKeyframeWorkflowPackageAdmissionError
      && error.code === "admission-held"
      && error.runId === RUN_ID,
  );
  assert.ok(calls.includes("register"));
  assert.ok(calls.includes("worker"));
  assert.equal(calls.includes("discard"), false);
  assert.equal(calls.includes("fail-admission"), false);
});
