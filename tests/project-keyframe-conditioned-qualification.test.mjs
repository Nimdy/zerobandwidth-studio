import assert from "node:assert/strict";
import { test } from "node:test";
import { projectWorkflowPackageRunQualification } from "@/lib/qualification/workflow-package-run-qualification";
import { createRecipeQualificationRecord } from "@/lib/qualification/recipe-qualification-record";
import { executionMemoryEventKey } from "@/lib/receipts/execution-memory";
import { executionMemoryFixture } from "./execution-memory-fixtures.mjs";

import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import {
  parseProjectKeyframeConditionedQualificationInput,
} from "@/lib/projects/project-keyframe-conditioned-qualification-contract";
import {
  ProjectKeyframeConditionedQualificationError,
  issueProjectKeyframeConditionedQualification,
  readProjectKeyframeConditionedQualification,
} from "@/lib/projects/project-keyframe-conditioned-qualification-server";
import {
  createProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate";
import {
  createProjectKeyframeConditionedWorkflowPackagePayload,
  PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import {
  exactPromptAuthorshipEvidence,
  mkProject,
  mkShot,
  ref,
} from "./helpers.mjs";

const PROJECT_ID = "conditioned-qualification-project";
const SHOT_ID = "conditioned-qualification-shot";
const RUN_ID = "70000000-0000-4000-8000-000000000001";
const SOURCE_ARTIFACT_SHA256 = "a".repeat(64);
const OUTPUT_SHA256 = "b".repeat(64);
const OUTPUT_RECEIPT_EVENT_ID = "6".repeat(64);
const HUMAN_REVIEW_EVENT_ID = "7".repeat(64);
const HUMAN_REVIEW_PAYLOAD_SHA256 = "8".repeat(64);
const OUTPUT_BYTES = new TextEncoder().encode("exact reviewed conditioned output bytes");

function receiptEvent(link, eventId, payload = {}) {
  return {
    schemaVersion: 1,
    eventId,
    eventKey: `${link}:fixture`,
    runId: RUN_ID,
    evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
    link,
    state: "present",
    payloadSha256: "9".repeat(64),
    payload,
    sequence: 1,
    recordedAt: "2026-07-15T13:00:00.000Z",
  };
}

function fixture({ body = false } = {}) {
  const prompt = "A photorealistic medium close-up of the exact actor in a daylight studio.";
  const shot = mkShot({ id: SHOT_ID, prompt, includeCharacter: true });
  Object.assign(shot, { seed: 741754735, width: 1536, height: 864 });
  const sourceArtifact = {
    ref: ref("upload-front.png", "character-library/actor"),
    artifactId: `sha256:${SOURCE_ARTIFACT_SHA256}`,
    artifactSha256: SOURCE_ARTIFACT_SHA256,
    byteLength: 849_375,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-15T12:00:00.000Z",
  };
  const project = mkProject([shot], {
    id: PROJECT_ID,
    slug: PROJECT_ID,
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    location: null,
    character: {
      characterId: "actor",
      description: "the exact frozen actor",
      image: sourceArtifact.ref,
      sourceArtifact,
      promptId: null,
    },
  });
  if (body) {
    shot.castMemberIds = ["actor"];
    shot.conditionedReferenceView = "body";
    project.castPolicy = "single";
    project.castDescriptors = {
      actor: {
        name: "Actor",
        description: "the exact frozen actor",
        image: sourceArtifact.ref,
        sourceArtifact,
        turnarounds: [],
        viewArtifacts: {
          body: { ref: ref("adopted-body.png", "character-library/actor"), sha256: "d".repeat(64), byteLength: 940_000 },
        },
      },
    };
  }
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(project, shot);
  const selectedArtifact = source.characterAuthority.snapshot.sourceArtifact;
  const payload = createProjectKeyframeConditionedWorkflowPackagePayload({
    runId: RUN_ID,
    source,
    promptAuthorship: exactPromptAuthorshipEvidence({
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      prompt,
    }),
  });
  const outputRef = {
    filename: `${RUN_ID}_00001_.png`,
    subfolder: `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}/runs`,
    type: "output",
  };
  const candidate = createProjectKeyframeConditionedOutputCandidate({
    runId: RUN_ID,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    resourceSourceSha256: payload.resource.sourceSha256,
    recipeRevision: `${payload.recipe.id}@${payload.recipe.version}`,
    outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
    artifact: {
      sha256: OUTPUT_SHA256,
      byteLength: OUTPUT_BYTES.byteLength,
      ref: outputRef,
    },
    settledAt: "2026-07-15T13:10:00.000Z",
  });
  const review = {
    version: 1,
    eventId: HUMAN_REVIEW_EVENT_ID,
    eventKey: `human-verdict:project-keyframe-conditioned-v1:${RUN_ID}`,
    payloadSha256: HUMAN_REVIEW_PAYLOAD_SHA256,
    recordedAt: "2026-07-15T13:20:00.000Z",
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: candidate.resourceSourceSha256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: candidate.outputReceiptEventId,
    outputSha256: candidate.artifact.sha256,
    outputByteLength: candidate.artifact.byteLength,
    reviewerId: "fixture-reviewer",
    answers: {},
    verdict: "pass",
    disposition: "approved",
    note: "Exact reviewed output passes.",
  };
  const events = {
    intent: receiptEvent("intent", "1".repeat(64)),
    "workflow-package": receiptEvent("workflow-package", "2".repeat(64)),
    "declared-bindings": receiptEvent("declared-bindings", "3".repeat(64)),
    "submitted-graph": receiptEvent("submitted-graph", "4".repeat(64)),
    "executed-graph": receiptEvent("executed-graph", "5".repeat(64)),
    "output-artifact": receiptEvent("output-artifact", OUTPUT_RECEIPT_EVENT_ID),
    "human-verdict": {
      ...receiptEvent("human-verdict", HUMAN_REVIEW_EVENT_ID),
      payloadSha256: HUMAN_REVIEW_PAYLOAD_SHA256,
    },
  };
  const links = Object.fromEntries([
    "intent",
    "workflow-package",
    "declared-bindings",
    "submitted-graph",
    "executed-graph",
    "input-artifact",
    "output-artifact",
    "measurements",
    "human-verdict",
  ].map((link) => {
    const event = events[link] ?? null;
    const state = link === "measurements"
      ? "not-run"
      : link === "input-artifact"
        ? "present"
        : event
          ? "present"
          : "missing";
    return [link, { link, state, explicit: true, latestEvent: event }];
  }));
  const receipt = {
    status: "available",
    runId: RUN_ID,
    run: {
      id: RUN_ID,
      kind: "workflow-package",
      status: "succeeded",
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      stage: "keyframe",
      parentId: null,
      promptId: RUN_ID,
      lastError: null,
      createdAt: "2026-07-15T13:00:00.000Z",
      startedAt: "2026-07-15T13:01:00.000Z",
      finishedAt: "2026-07-15T13:10:00.000Z",
    },
    evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
    links,
    artifacts: { inputs: [], outputs: [] },
    history: Object.values(events),
    unavailableReason: null,
    message: null,
  };
  const job = {
    id: RUN_ID,
    kind: "workflow-package",
    jobClass: "gpu",
    status: "succeeded",
    projectId: PROJECT_ID,
    resourceType: "project-keyframe",
    resourceId: SHOT_ID,
    shotId: SHOT_ID,
    stage: "keyframe",
    parentId: null,
    mode: "generation",
    payload,
    result: {},
    promptId: RUN_ID,
    attempts: 1,
    lastError: null,
    stopRequested: false,
    leaseOwner: null,
    leaseExpiresAt: null,
    workerGeneration: null,
    createdAt: receipt.run.createdAt,
    updatedAt: receipt.run.finishedAt,
    startedAt: receipt.run.startedAt,
    finishedAt: receipt.run.finishedAt,
  };
  const checkpoint = {
    runId: RUN_ID,
    evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
    packageId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
    revisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
    rawSourceSha256: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256,
    sourceGraphSha256: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256,
    declaredArtifacts: [
      {
        id: "source-image",
        direction: "input",
        mediaKind: "image",
        cardinality: "one",
        slotId: "referenceImage",
        description: "Exact source image.",
      },
      {
        id: "generated-image",
        direction: "output",
        mediaKind: "image",
        cardinality: "one",
        description: "Generated output.",
      },
    ],
    modelManifest: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
    slots: payload.bindings.map((entry) => ({
      name: entry.slotId,
      path: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SLOT_PATHS[entry.slotId],
      expected: entry.value,
    })),
    submitted: { state: "pending", candidateGraphSha256: "c".repeat(64), candidateGraph: {} },
    executed: { state: "pending" },
    inputs: [{
      direction: "input",
      bindingId: "input:source-image:0",
      contractVersion: 2,
      role: "source-image",
      ordinal: 0,
      mediaKind: "image",
      state: "present",
      identity: {
        artifactId: selectedArtifact.artifactId,
        sha256: selectedArtifact.artifactSha256,
        byteLength: selectedArtifact.byteLength,
        mediaKind: "image",
        locator: { filename: "source.png", subfolder: RUN_ID, type: "input" },
      },
      producer: { state: "missing", reason: "Source input." },
      derivedFrom: { state: "not-applicable", reason: "Source input." },
      latestEvent: {},
    }],
    outputs: [],
  };
  const input = {
    version: 1,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    resourceSourceSha256: candidate.resourceSourceSha256,
    sourceArtifactSha256: selectedArtifact.artifactSha256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: candidate.outputReceiptEventId,
    outputSha256: candidate.artifact.sha256,
    outputByteLength: candidate.artifact.byteLength,
    humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256,
    humanQualificationAttestation: true,
    issuerId: "fixture-issuer",
  };
  const records = [];
  const recordLookups = [];
  let appendCalls = 0;
  const dependencies = {
    readJob: () => ({ job, error: null }),
    readReceipt: () => receipt,
    readCheckpoint: () => checkpoint,
    readCandidate: () => candidate,
    readReview: () => review,
    readArtifact: async () => ({
      bytes: OUTPUT_BYTES,
      byteLength: OUTPUT_BYTES.byteLength,
      sha256: OUTPUT_SHA256,
    }),
    listRecords: (id, version) => {
      recordLookups.push([id, version]);
      return records.filter((record) => record.recipe.id === id && record.recipe.version === version);
    },
    appendRecord(record) {
      appendCalls += 1;
      records.push(record);
      return { record, inserted: true };
    },
    now: () => "2026-07-15T13:30:00.000Z",
  };
  return {
    input,
    dependencies,
    records,
    recordLookups,
    job,
    checkpoint,
    review,
    getAppendCalls: () => appendCalls,
  };
}

test("a Full Body Run qualifies and reads records under its own recipe version", async () => {
  const subject = fixture({ body: true });
  assert.equal(subject.job.payload.recipe.version, "2");
  const scope = { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID };
  const before = readProjectKeyframeConditionedQualification(scope, subject.dependencies);
  assert.deepEqual(before.recipe, { id: "project-keyframe-character-qwen", version: "2" });
  assert.equal(before.resolution.kind, "candidate");
  assert.deepEqual(subject.recordLookups, [["project-keyframe-character-qwen", "2"]]);

  const issued = await issueProjectKeyframeConditionedQualification(subject.input, subject.dependencies);
  assert.equal(issued.recipe.version, "2");
  assert.equal(issued.resolution.kind, "proven");
  assert.equal(subject.records[0].recipe.version, "2");
  assert.equal(subject.records[0].scope.constraints.sourceArtifactSha256, "d".repeat(64));
  const after = readProjectKeyframeConditionedQualification(scope, subject.dependencies);
  assert.equal(after.resolution.qualificationId, issued.resolution.qualificationId);
  assert.ok(subject.recordLookups.every(([, version]) => version === "2"));
});

test("Full Body qualification rejects a tampered immutable source before considering records", () => {
  const subject = fixture({ body: true });
  const job = structuredClone(subject.job);
  job.payload.resource.sourceSnapshot.characterAuthority.snapshot.sourceArtifact.artifactSha256 = "e".repeat(64);
  const result = projectWorkflowPackageRunQualification({
    job,
    receipt: subject.dependencies.readReceipt(),
    checkpoint: subject.checkpoint,
    records: [],
  });
  assert.equal(result.resolution.kind, "unqualified");
  assert.equal(result.resolution.reason, "runtime-facts-unsupported");
});

test("a qualification for another recipe version cannot prove identical body Run facts", async () => {
  const subject = fixture({ body: true });
  await issueProjectKeyframeConditionedQualification(subject.input, subject.dependencies);
  const { qualificationId: _id, qualificationSha256: _sha, ...material } = subject.records[0];
  const otherVersion = createRecipeQualificationRecord({
    ...material,
    recipe: { ...material.recipe, version: "1" },
  });
  subject.dependencies.listRecords = () => [otherVersion];
  const result = readProjectKeyframeConditionedQualification(
    { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID },
    subject.dependencies,
  );
  assert.equal(result.recipe.version, "2");
  assert.equal(result.resolution.kind, "candidate");
  assert.equal(result.resolution.reason, "recipe-drift");
});

test("strict qualification proof rejects unknown keys and stale identities", () => {
  const subject = fixture();
  assert.deepEqual(
    parseProjectKeyframeConditionedQualificationInput(subject.input),
    subject.input,
  );
  assert.equal(
    parseProjectKeyframeConditionedQualificationInput({
      ...subject.input,
      hiddenAuthority: true,
    }),
    null,
  );
  assert.equal(
    parseProjectKeyframeConditionedQualificationInput({
      ...subject.input,
      outputSha256: "not-a-hash",
    }),
    null,
  );
});

test("approved reviewed Run becomes exact-raster Proven and retries idempotently", async () => {
  const subject = fixture();
  const before = readProjectKeyframeConditionedQualification(
    { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID },
    subject.dependencies,
  );
  assert.equal(before.resolution.kind, "candidate");
  assert.equal(before.resolution.reason, "record-absent");
  assert.equal(before.recipe.version, "1");
  assert.deepEqual(subject.recordLookups, [["project-keyframe-character-qwen", "1"]]);

  const issued = await issueProjectKeyframeConditionedQualification(
    subject.input,
    subject.dependencies,
  );
  assert.equal(issued.inserted, true);
  assert.equal(issued.resolution.kind, "proven");
  assert.equal(subject.getAppendCalls(), 1);
  assert.deepEqual(subject.records[0].declaredSettings.snapshot, {
    exactPromptSha256: subject.dependencies.readJob().job.payload.intent
      .promptAuthorship.currentPromptSha256,
    height: 864,
    outputRole: "generated-image",
    seed: 741754735,
    width: 1536,
  });
  assert.deepEqual(subject.records[0].scope.constraints, {
    exactPromptSha256: subject.dependencies.readJob().job.payload.intent
      .promptAuthorship.currentPromptSha256,
    height: 864,
    seed: 741754735,
    sourceArtifactSha256: SOURCE_ARTIFACT_SHA256,
    width: 1536,
  });

  const retried = await issueProjectKeyframeConditionedQualification(
    subject.input,
    subject.dependencies,
  );
  assert.equal(retried.inserted, false);
  assert.equal(retried.resolution.kind, "proven");
  assert.equal(subject.getAppendCalls(), 1);
});

test("stale pre-read defers to the atomic append result under a concurrent retry", async () => {
  const subject = fixture();
  const first = await issueProjectKeyframeConditionedQualification(
    subject.input,
    subject.dependencies,
  );
  assert.equal(first.inserted, true);
  const existing = subject.records[0];
  let atomicCalls = 0;
  subject.dependencies.listRecords = () => [];
  subject.dependencies.appendRecord = () => {
    atomicCalls += 1;
    return { record: existing, inserted: false };
  };

  const retried = await issueProjectKeyframeConditionedQualification(
    subject.input,
    subject.dependencies,
  );
  assert.equal(retried.inserted, false);
  assert.equal(retried.resolution.kind, "proven");
  assert.equal(
    retried.resolution.qualificationId,
    existing.qualificationId,
  );
  assert.equal(atomicCalls, 1);
});

test("qualification refuses rejection, stale proof, and artifact drift without appending", async () => {
  for (const mutate of [
    (subject) => { subject.review.verdict = "fail"; subject.review.disposition = "rejected"; },
    (subject) => { subject.input.outputSha256 = "f".repeat(64); },
    (subject) => { subject.dependencies.readArtifact = async () => { throw new Error("drift"); }; },
  ]) {
    const subject = fixture();
    mutate(subject);
    await assert.rejects(
      () => issueProjectKeyframeConditionedQualification(
        subject.input,
        subject.dependencies,
      ),
      (error) => error instanceof ProjectKeyframeConditionedQualificationError
        && error.status === 409,
    );
    assert.equal(subject.getAppendCalls(), 0);
  }
});

test("qualification service has no render, adoption, or Shot mutation capability", async () => {
  const source = await import("node:fs/promises").then(({ readFile }) =>
    readFile(new URL(
      "../lib/projects/project-keyframe-conditioned-qualification-server.ts",
      import.meta.url,
    ), "utf8"));
  assert.doesNotMatch(
    source,
    /prepareEngine|ensureGpuJobWorker|queuePrompt|adoptReviewed|updateProject|claimProjectKeyframe|fetch\(/,
  );
});


test("execution memory remains advisory to exact-output qualification and cannot satisfy Human Review", async () => {
  const subject = fixture();
  const receipt = subject.dependencies.readReceipt();
  const payload = executionMemoryFixture(RUN_ID, RUN_ID, "a".repeat(64));
  const memory = { ...receiptEvent("measurements", "e".repeat(64), payload), eventKey: executionMemoryEventKey(payload), sequence: 20 };
  receipt.history.push(memory);
  receipt.links.measurements = { link: "measurements", state: "present", explicit: true, latestEvent: memory };
  const issued = await issueProjectKeyframeConditionedQualification(subject.input, subject.dependencies);
  assert.equal(issued.resolution.kind, "proven");
  assert.equal(subject.records[0].qualifyingRuns[0].measurementsEventId, null, "memory is not output verification authority");

  const rejected = fixture();
  const rejectedReceipt = rejected.dependencies.readReceipt();
  rejectedReceipt.history.push(memory);
  rejectedReceipt.links.measurements = receipt.links.measurements;
  rejected.review.verdict = "fail";
  rejected.review.disposition = "rejected";
  await assert.rejects(() => issueProjectKeyframeConditionedQualification(rejected.input, rejected.dependencies),
    (error) => error instanceof ProjectKeyframeConditionedQualificationError && error.code === "not-approved");
  assert.equal(rejected.getAppendCalls(), 0);
});

test("advisory memory cannot hide unbound output measurements in qualification history", async () => {
  const subject = fixture();
  const receipt = subject.dependencies.readReceipt();
  const outputMeasurement = receiptEvent("measurements", "d".repeat(64), { contractVersion: 1, artifactSha256: OUTPUT_SHA256, measurements: [] });
  const payload = executionMemoryFixture(RUN_ID, RUN_ID, "a".repeat(64));
  const memory = { ...receiptEvent("measurements", "e".repeat(64), payload), eventKey: executionMemoryEventKey(payload), sequence: 20 };
  receipt.history.push(outputMeasurement, memory);
  receipt.links.measurements = { link: "measurements", state: "present", explicit: true, latestEvent: memory };
  await assert.rejects(() => issueProjectKeyframeConditionedQualification(subject.input, subject.dependencies),
    (error) => error instanceof ProjectKeyframeConditionedQualificationError && error.code === "evidence-invalid");
  assert.equal(subject.getAppendCalls(), 0);
});
