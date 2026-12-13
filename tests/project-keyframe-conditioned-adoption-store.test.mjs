import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createProjectKeyframeConditionedAdoptionCommand,
} from "@/lib/projects/project-keyframe-conditioned-adoption-contract";
import {
  createProjectKeyframeConditionedAdoptionRecord,
} from "@/lib/projects/project-keyframe-conditioned-adoption-record";
import {
  ProjectKeyframeConditionedAdoptionStoreError,
  insertProjectKeyframeConditionedAdoptionWithinTransaction,
  readProjectKeyframeConditionedAdoptionFromDb,
} from "@/lib/projects/project-keyframe-conditioned-adoption-store";
import {
  createProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate";
import {
  PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";

const PROJECT_ID = "conditioned-store-project";
const SHOT_ID = "conditioned-store-shot";
const RUN_ID = "00000000-0000-4000-8000-000000000041";
const SOURCE_SHA256 = "1".repeat(64);
const OUTPUT_SHA256 = "2".repeat(64);
const OUTPUT_RECEIPT_EVENT_ID = "3".repeat(64);
const HUMAN_REVIEW_EVENT_ID = "4".repeat(64);
const HUMAN_REVIEW_PAYLOAD_SHA256 = "5".repeat(64);
const OUTPUT_BYTE_LENGTH = 987_654;
const ADOPTED_AT = "2026-07-14T23:45:00.000Z";

async function recordFixture() {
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
      ref: {
        filename: "conditioned-store_00001_.png",
        subfolder: `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}/runs/${RUN_ID}`,
        type: "output",
      },
    },
    settledAt: "2026-07-14T23:35:00.000Z",
  });
  const review = Object.freeze({
    version: 1,
    eventId: HUMAN_REVIEW_EVENT_ID,
    eventKey: `human-verdict:project-keyframe-conditioned-v1:${RUN_ID}`,
    payloadSha256: HUMAN_REVIEW_PAYLOAD_SHA256,
    recordedAt: "2026-07-14T23:40:00.000Z",
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: SOURCE_SHA256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
    outputSha256: OUTPUT_SHA256,
    outputByteLength: OUTPUT_BYTE_LENGTH,
    reviewerId: "review-producer",
    answers: Object.freeze({
      "same-person-as-frozen-source": "yes",
      "identity-and-facial-detail-judgeable": "yes",
      "requested-composition-setting-action-represented": "yes",
      "anatomy-photorealism-detail-usable": "yes",
      "no-duplication-layout-text-or-major-artifact": "yes",
      "acceptable-as-shot-keyframe": "yes",
    }),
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
  return createProjectKeyframeConditionedAdoptionRecord({
    command,
    candidate,
    review,
    adoptedAt: ADOPTED_AT,
  });
}

function rowFor(adoption, overrides = {}) {
  const command = adoption.command;
  return {
    schema_version: adoption.version,
    record_sha256: adoption.recordSha256,
    command_id: command.commandId,
    command_sha256: command.commandSha256,
    project_id: command.projectId,
    shot_id: command.shotId,
    run_id: command.runId,
    source_sha256: command.sourceSha256,
    output_candidate_sha256: command.outputCandidateSha256,
    output_receipt_event_id: command.outputReceiptEventId,
    artifact_sha256: adoption.output.sha256,
    byte_length: adoption.output.byteLength,
    output_ref_json: JSON.stringify(adoption.output.ref),
    human_review_event_id: command.humanReviewEventId,
    human_review_payload_sha256: command.humanReviewPayloadSha256,
    adopter_id: command.adopterId,
    adoption_json: JSON.stringify(adoption),
    adopted_at: adoption.adoptedAt,
    ...overrides,
  };
}

function readDb(row) {
  return {
    prepare(sql) {
      assert.match(sql, /FROM project_keyframe_reviewed_adoptions/);
      return {
        get(runId) {
          return row && runId === row.run_id ? row : undefined;
        },
      };
    },
  };
}

function appendDb() {
  let row = null;
  let insertCount = 0;
  return {
    get insertCount() {
      return insertCount;
    },
    prepare(sql) {
      if (/^\s*INSERT INTO project_keyframe_reviewed_adoptions/.test(sql)) {
        return {
          run(...values) {
            if (row) throw new Error("UNIQUE constraint failed: run_id");
            insertCount += 1;
            row = {
              schema_version: values[0],
              record_sha256: values[1],
              command_id: values[2],
              command_sha256: values[3],
              project_id: values[4],
              shot_id: values[5],
              run_id: values[6],
              source_sha256: values[7],
              output_candidate_sha256: values[8],
              output_receipt_event_id: values[9],
              artifact_sha256: values[10],
              byte_length: values[11],
              output_ref_json: values[12],
              human_review_event_id: values[13],
              human_review_payload_sha256: values[14],
              adopter_id: values[15],
              adoption_json: values[16],
              adopted_at: values[17],
            };
            return { changes: 1, lastInsertRowid: 1 };
          },
        };
      }
      assert.match(sql, /FROM project_keyframe_reviewed_adoptions/);
      return {
        get(runId) {
          return row && runId === row.run_id ? row : undefined;
        },
      };
    },
  };
}

test("row parser accepts one exact cross-linked record and rejects every foreign link", async () => {
  const adoption = await recordFixture();
  const exact = rowFor(adoption);
  assert.deepEqual(
    readProjectKeyframeConditionedAdoptionFromDb(readDb(exact), RUN_ID),
    adoption,
  );

  const mismatches = {
    schema_version: 2,
    record_sha256: "a".repeat(64),
    command_id: "foreign-command",
    command_sha256: "b".repeat(64),
    project_id: "foreign-project",
    shot_id: "foreign-shot",
    run_id: "00000000-0000-4000-8000-000000000042",
    source_sha256: "c".repeat(64),
    output_candidate_sha256: "d".repeat(64),
    output_receipt_event_id: "e".repeat(64),
    artifact_sha256: "f".repeat(64),
    byte_length: OUTPUT_BYTE_LENGTH + 1,
    output_ref_json: JSON.stringify({
      filename: "foreign.png",
      subfolder: "foreign",
      type: "output",
    }),
    human_review_event_id: "6".repeat(64),
    human_review_payload_sha256: "7".repeat(64),
    adopter_id: "foreign-producer",
    adopted_at: "2026-07-14T23:46:00.000Z",
  };
  for (const [column, value] of Object.entries(mismatches)) {
    const row = rowFor(adoption, { [column]: value });
    assert.throws(
      () => readProjectKeyframeConditionedAdoptionFromDb({
        prepare() {
          return { get() { return row; } };
        },
      }, RUN_ID),
      ProjectKeyframeConditionedAdoptionStoreError,
      column,
    );
  }
});

test("append persists exact values once and subsequent reads replay the same record", async () => {
  const adoption = await recordFixture();
  const db = appendDb();
  const persisted = insertProjectKeyframeConditionedAdoptionWithinTransaction(
    db,
    adoption,
  );
  assert.deepEqual(persisted, adoption);
  assert.equal(db.insertCount, 1);
  assert.deepEqual(
    readProjectKeyframeConditionedAdoptionFromDb(db, RUN_ID),
    adoption,
  );
  assert.deepEqual(
    readProjectKeyframeConditionedAdoptionFromDb(db, RUN_ID),
    adoption,
  );
  assert.equal(
    readProjectKeyframeConditionedAdoptionFromDb(db, "00000000-0000-4000-8000-000000000099"),
    null,
  );
  assert.throws(
    () => insertProjectKeyframeConditionedAdoptionWithinTransaction(db, adoption),
    /UNIQUE constraint failed/,
  );
  assert.equal(db.insertCount, 1);
});

test("store rejects malformed adoption input and malformed or tampered rows", async () => {
  const adoption = await recordFixture();
  const malformedAdoption = {
    ...adoption,
    recordSha256: "0".repeat(64),
  };
  const db = appendDb();
  assert.throws(
    () => insertProjectKeyframeConditionedAdoptionWithinTransaction(
      db,
      malformedAdoption,
    ),
    ProjectKeyframeConditionedAdoptionStoreError,
  );
  assert.equal(db.insertCount, 0);

  for (const adoptionJson of ["{", "{}", JSON.stringify(malformedAdoption)]) {
    const row = rowFor(adoption, { adoption_json: adoptionJson });
    assert.throws(
      () => readProjectKeyframeConditionedAdoptionFromDb({
        prepare() {
          return { get() { return row; } };
        },
      }, RUN_ID),
      ProjectKeyframeConditionedAdoptionStoreError,
    );
  }
});
