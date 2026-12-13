import assert from "node:assert/strict";
import { test } from "node:test";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  createProjectKeyframeConditionedAdoptionCommand,
} from "@/lib/projects/project-keyframe-conditioned-adoption-contract";
import {
  ProjectKeyframeConditionedAdoptionRecordError,
  createProjectKeyframeConditionedAdoptionRecord,
  parseStoredProjectKeyframeConditionedAdoptionRecordJson,
} from "@/lib/projects/project-keyframe-conditioned-adoption-record";
import {
  createProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate";
import {
  PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";

const PROJECT_ID = "conditioned-adoption-project";
const SHOT_ID = "conditioned-adoption-shot";
const RUN_ID = "00000000-0000-4000-8000-000000000031";
const SOURCE_SHA256 = "1".repeat(64);
const OUTPUT_SHA256 = "2".repeat(64);
const OUTPUT_RECEIPT_EVENT_ID = "3".repeat(64);
const HUMAN_REVIEW_EVENT_ID = "4".repeat(64);
const HUMAN_REVIEW_PAYLOAD_SHA256 = "5".repeat(64);
const OUTPUT_BYTE_LENGTH = 456_789;
const ADOPTED_AT = "2026-07-14T23:30:00.000Z";
const OUTPUT_REF = Object.freeze({
  filename: "conditioned-keyframe_00001_.png",
  subfolder: `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}/runs/${RUN_ID}`,
  type: "output",
});

const REVIEW_ANSWERS = Object.freeze({
  "same-person-as-frozen-source": "yes",
  "identity-and-facial-detail-judgeable": "yes",
  "requested-composition-setting-action-represented": "yes",
  "anatomy-photorealism-detail-usable": "yes",
  "no-duplication-layout-text-or-major-artifact": "yes",
  "acceptable-as-shot-keyframe": "yes",
});

async function lineage() {
  const candidate = createProjectKeyframeConditionedOutputCandidate({
    runId: RUN_ID,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    resourceSourceSha256: SOURCE_SHA256,
    recipeRevision: PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION,
    outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
    artifact: {
      sha256: OUTPUT_SHA256,
      byteLength: OUTPUT_BYTE_LENGTH,
      ref: OUTPUT_REF,
    },
    settledAt: "2026-07-14T23:20:00.000Z",
  });
  const review = Object.freeze({
    version: 1,
    eventId: HUMAN_REVIEW_EVENT_ID,
    eventKey: `human-verdict:project-keyframe-conditioned-v1:${RUN_ID}`,
    payloadSha256: HUMAN_REVIEW_PAYLOAD_SHA256,
    recordedAt: "2026-07-14T23:25:00.000Z",
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: SOURCE_SHA256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
    outputSha256: OUTPUT_SHA256,
    outputByteLength: OUTPUT_BYTE_LENGTH,
    reviewerId: "review-producer",
    answers: REVIEW_ANSWERS,
    verdict: "pass",
    disposition: "approved",
    note: null,
  });
  const command = await createProjectKeyframeConditionedAdoptionCommand({
    version: 1,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: SOURCE_SHA256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
    outputSha256: OUTPUT_SHA256,
    outputByteLength: OUTPUT_BYTE_LENGTH,
    humanReviewEventId: HUMAN_REVIEW_EVENT_ID,
    humanReviewPayloadSha256: HUMAN_REVIEW_PAYLOAD_SHA256,
    humanAdoptionAttestation: true,
    adopterId: "adopting-producer",
  });
  return { candidate, review, command };
}

async function adoptionRecord() {
  const evidence = await lineage();
  return {
    ...evidence,
    adoption: createProjectKeyframeConditionedAdoptionRecord({
      ...evidence,
      adoptedAt: ADOPTED_AT,
    }),
  };
}

test("creates and parses one exact passing, output-bound adoption record", async () => {
  const { adoption, command } = await adoptionRecord();
  assert.deepEqual(Object.keys(adoption).sort(), [
    "adoptedAt",
    "command",
    "output",
    "recordSha256",
    "version",
  ]);
  assert.equal(adoption.version, 1);
  assert.deepEqual(adoption.command, command);
  assert.deepEqual(adoption.output, {
    ref: OUTPUT_REF,
    sha256: OUTPUT_SHA256,
    byteLength: OUTPUT_BYTE_LENGTH,
  });
  assert.equal(adoption.adoptedAt, ADOPTED_AT);
  const { recordSha256, ...material } = adoption;
  assert.equal(recordSha256, stableJsonSha256(material));
  assert.equal(Object.isFrozen(adoption), true);
  assert.equal(Object.isFrozen(adoption.command), true);
  assert.equal(Object.isFrozen(adoption.output), true);
  assert.equal(Object.isFrozen(adoption.output.ref), true);
  assert.deepEqual(
    parseStoredProjectKeyframeConditionedAdoptionRecordJson(
      JSON.stringify(adoption),
    ),
    adoption,
  );
});

test("record creation rejects cross-lineage evidence and any non-passing review", async () => {
  const evidence = await lineage();
  for (const input of [
    {
      ...evidence,
      candidate: { ...evidence.candidate, projectId: "foreign-project" },
      adoptedAt: ADOPTED_AT,
    },
    {
      ...evidence,
      candidate: {
        ...evidence.candidate,
        artifact: {
          ...evidence.candidate.artifact,
          byteLength: OUTPUT_BYTE_LENGTH + 1,
        },
      },
      adoptedAt: ADOPTED_AT,
    },
    {
      ...evidence,
      review: { ...evidence.review, sourceSha256: "9".repeat(64) },
      adoptedAt: ADOPTED_AT,
    },
    {
      ...evidence,
      review: { ...evidence.review, eventId: "8".repeat(64) },
      adoptedAt: ADOPTED_AT,
    },
    {
      ...evidence,
      review: {
        ...evidence.review,
        verdict: "partial",
        disposition: "inconclusive",
      },
      adoptedAt: ADOPTED_AT,
    },
    {
      ...evidence,
      review: {
        ...evidence.review,
        verdict: "fail",
        disposition: "rejected",
      },
      adoptedAt: ADOPTED_AT,
    },
  ]) {
    assert.throws(
      () => createProjectKeyframeConditionedAdoptionRecord(input),
      ProjectKeyframeConditionedAdoptionRecordError,
    );
  }

  const {
    commandId: _commandId,
    commandSha256: _commandSha256,
    ...proof
  } = evidence.command;
  const foreignCommand = await createProjectKeyframeConditionedAdoptionCommand({
    ...proof,
    projectId: "foreign-project",
  });
  assert.throws(
    () => createProjectKeyframeConditionedAdoptionRecord({
      ...evidence,
      command: foreignCommand,
      adoptedAt: ADOPTED_AT,
    }),
    ProjectKeyframeConditionedAdoptionRecordError,
  );
});

test("stored parser detects command, output, time, shape, and record-hash tampering", async () => {
  const { adoption } = await adoptionRecord();
  const parsed = JSON.parse(JSON.stringify(adoption));
  const tampered = [
    { ...parsed, recordSha256: "0".repeat(64) },
    { ...parsed, adoptedAt: "2026-07-14 23:30:00" },
    { ...parsed, invented: true },
    {
      ...parsed,
      command: { ...parsed.command, adopterId: "different-producer" },
    },
    {
      ...parsed,
      command: { ...parsed.command, commandSha256: "f".repeat(64) },
    },
    {
      ...parsed,
      output: { ...parsed.output, sha256: "e".repeat(64) },
    },
    {
      ...parsed,
      output: { ...parsed.output, byteLength: OUTPUT_BYTE_LENGTH + 1 },
    },
    {
      ...parsed,
      output: {
        ...parsed.output,
        ref: { ...parsed.output.ref, filename: "foreign.png" },
      },
    },
  ];
  for (const value of tampered) {
    assert.equal(
      parseStoredProjectKeyframeConditionedAdoptionRecordJson(
        JSON.stringify(value),
      ),
      null,
    );
  }
  for (const malformed of ["", "{", "null", "[]", "{}"] ) {
    assert.equal(
      parseStoredProjectKeyframeConditionedAdoptionRecordJson(malformed),
      null,
    );
  }
});
