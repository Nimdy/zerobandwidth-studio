import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createProjectKeyframeConditionedAdoptionCommand,
} from "@/lib/projects/project-keyframe-conditioned-adoption-contract";
import {
  createProjectKeyframeConditionedAdoptionRecord,
} from "@/lib/projects/project-keyframe-conditioned-adoption-record";
import {
  ProjectKeyframeConditionedAdoptionServiceError,
  adoptReviewedProjectKeyframeConditionedOutput,
} from "@/lib/projects/project-keyframe-conditioned-adoption-server";
import {
  createProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate";
import {
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS,
} from "@/lib/projects/project-keyframe-conditioned-review-contract";
import {
  PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import { mkProject, mkShot } from "./helpers.mjs";

const PROJECT_ID = "conditioned-adoption-project";
const SHOT_ID = "conditioned-adoption-shot";
const RUN_ID = "713e4567-e89b-42d3-a456-426614174000";
const SOURCE_SHA256 = "1".repeat(64);
const OUTPUT_SHA256 = "2".repeat(64);
const OUTPUT_EVENT_ID = "3".repeat(64);
const REVIEW_EVENT_ID = "4".repeat(64);
const REVIEW_PAYLOAD_SHA256 = "5".repeat(64);
const OUTPUT_BYTES = Buffer.from("receipt-bound conditioned keyframe bytes");
const OUTPUT_REF = Object.freeze({
  filename: "conditioned_00001_.png",
  subfolder: `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}/runs/${RUN_ID}`,
  type: "output",
});
const ADOPTED_AT = "2026-07-14T23:20:00.000Z";

function reviewAnswers(response = "yes") {
  return Object.freeze(Object.fromEntries(
    PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.map(({ id }) => [id, response]),
  ));
}

async function fixture(options = {}) {
  const candidate = createProjectKeyframeConditionedOutputCandidate({
    runId: RUN_ID,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    resourceSourceSha256: SOURCE_SHA256,
    recipeRevision: PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION,
    outputReceiptEventId: OUTPUT_EVENT_ID,
    artifact: {
      sha256: OUTPUT_SHA256,
      byteLength: OUTPUT_BYTES.byteLength,
      ref: OUTPUT_REF,
    },
    settledAt: "2026-07-14T23:15:00.000Z",
  });
  const review = Object.freeze({
    version: 1,
    eventId: REVIEW_EVENT_ID,
    eventKey: `human-verdict:project-keyframe-conditioned-v1:${RUN_ID}`,
    payloadSha256: REVIEW_PAYLOAD_SHA256,
    recordedAt: "2026-07-14T23:16:00.000Z",
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: SOURCE_SHA256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: OUTPUT_EVENT_ID,
    outputSha256: OUTPUT_SHA256,
    outputByteLength: OUTPUT_BYTES.byteLength,
    reviewerId: "reviewer-fixture",
    answers: reviewAnswers(),
    verdict: "pass",
    disposition: "approved",
    note: "Exact output accepted.",
    ...options.review,
  });
  const command = await createProjectKeyframeConditionedAdoptionCommand({
    version: 1,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: SOURCE_SHA256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: OUTPUT_EVENT_ID,
    outputSha256: OUTPUT_SHA256,
    outputByteLength: OUTPUT_BYTES.byteLength,
    humanReviewEventId: REVIEW_EVENT_ID,
    humanReviewPayloadSha256: REVIEW_PAYLOAD_SHA256,
    humanAdoptionAttestation: true,
    adopterId: options.adopterId ?? "producer-fixture",
  });
  const beforeShot = {
    ...mkShot({ id: SHOT_ID, status: "completed", stage: "done" }),
    keyframeRunId: "prior-keyframe-run",
  };
  const adoptedShot = {
    ...beforeShot,
    keyframe: OUTPUT_REF,
    keyframeRunId: RUN_ID,
    keyframeSource: "generated",
    status: "completed",
    stage: "keyframe_ready",
  };
  const state = {
    adoption: options.existingAdoption ?? null,
    artifactReads: 0,
    commitCalls: 0,
    getProjectCalls: 0,
    insertAttempts: 0,
    insertedRecords: 0,
    transactions: [],
  };
  const db = {
    exec(sql) {
      state.transactions.push(sql);
    },
  };
  const dependencies = {
    readCandidate(scope) {
      assert.deepEqual(scope, {
        projectId: PROJECT_ID,
        shotId: SHOT_ID,
        runId: RUN_ID,
      });
      return options.candidate ?? candidate;
    },
    readReview(scope) {
      assert.deepEqual(scope, {
        projectId: PROJECT_ID,
        shotId: SHOT_ID,
        runId: RUN_ID,
      });
      return review;
    },
    async readArtifact(ref, expected) {
      state.artifactReads += 1;
      assert.deepEqual(ref, OUTPUT_REF);
      assert.deepEqual(expected, {
        sha256: OUTPUT_SHA256,
        byteLength: OUTPUT_BYTES.byteLength,
      });
      if (options.artifactError) throw options.artifactError;
      return {
        sha256: OUTPUT_SHA256,
        byteLength: OUTPUT_BYTES.byteLength,
        bytes: new Uint8Array(OUTPUT_BYTES),
      };
    },
    async getProject(projectId) {
      state.getProjectCalls += 1;
      assert.equal(projectId, PROJECT_ID);
      return mkProject([options.currentShot ?? adoptedShot], { id: PROJECT_ID });
    },
    async commitShot(projectId, shotId, runId, sourceSha256, output) {
      state.commitCalls += 1;
      assert.deepEqual(
        { projectId, shotId, runId, sourceSha256, output },
        {
          projectId: PROJECT_ID,
          shotId: SHOT_ID,
          runId: RUN_ID,
          sourceSha256: SOURCE_SHA256,
          output: OUTPUT_REF,
        },
      );
      return options.commitResult ?? { outcome: "adopted", shot: adoptedShot };
    },
    openDb() {
      return db;
    },
    readAdoptionFromDb(_db, runId) {
      assert.equal(_db, db);
      assert.equal(runId, RUN_ID);
      return state.adoption;
    },
    insertAdoption(_db, record) {
      assert.equal(_db, db);
      state.insertAttempts += 1;
      if (options.insertAdoption) {
        return options.insertAdoption({ record, state });
      }
      state.adoption = record;
      state.insertedRecords += 1;
      return record;
    },
    createRecord: createProjectKeyframeConditionedAdoptionRecord,
    now: () => ADOPTED_AT,
  };
  return {
    adoptedShot,
    candidate,
    command,
    dependencies,
    review,
    state,
  };
}

test("explicitly adopts one passing reviewed Candidate and persists its exact record", async () => {
  const subject = await fixture();
  const result = await adoptReviewedProjectKeyframeConditionedOutput(
    subject.command,
    subject.dependencies,
  );

  assert.equal(result.outcome, "adopted");
  assert.equal(result.repaired, false);
  assert.deepEqual(result.shot, subject.adoptedShot);
  assert.equal(result.adoption.command.commandId, subject.command.commandId);
  assert.equal(result.adoption.command.humanAdoptionAttestation, true);
  assert.equal(result.adoption.output.sha256, OUTPUT_SHA256);
  assert.deepEqual(result.adoption.output.ref, OUTPUT_REF);
  assert.equal(result.adoption.adoptedAt, ADOPTED_AT);
  assert.equal(subject.state.artifactReads, 1);
  assert.equal(subject.state.commitCalls, 1);
  assert.equal(subject.state.insertedRecords, 1);
  assert.deepEqual(subject.state.transactions, ["BEGIN IMMEDIATE;", "COMMIT;"]);
});

test("requires an explicitly approved passing Human Review before bytes or mutation", async () => {
  const subject = await fixture({
    review: {
      verdict: "partial",
      disposition: "inconclusive",
      answers: reviewAnswers("unable"),
    },
  });
  await assert.rejects(
    adoptReviewedProjectKeyframeConditionedOutput(
      subject.command,
      subject.dependencies,
    ),
    (error) => error instanceof ProjectKeyframeConditionedAdoptionServiceError
      && error.code === "review-not-approved",
  );
  assert.equal(subject.state.artifactReads, 0);
  assert.equal(subject.state.commitCalls, 0);
  assert.equal(subject.state.insertAttempts, 0);
  assert.deepEqual(subject.state.transactions, []);
});

test("evidence mismatch and output-byte drift fail before any Shot mutation", async (t) => {
  await t.test("evidence lineage mismatch", async () => {
    const subject = await fixture({
      review: { outputCandidateSha256: "9".repeat(64) },
    });
    await assert.rejects(
      adoptReviewedProjectKeyframeConditionedOutput(
        subject.command,
        subject.dependencies,
      ),
      (error) => error instanceof ProjectKeyframeConditionedAdoptionServiceError
        && error.code === "evidence-mismatch",
    );
    assert.equal(subject.state.artifactReads, 0);
    assert.equal(subject.state.commitCalls, 0);
    assert.equal(subject.state.insertAttempts, 0);
  });

  await t.test("artifact byte drift", async () => {
    const subject = await fixture({
      artifactError: new Error("bytes changed at the output locator"),
    });
    await assert.rejects(
      adoptReviewedProjectKeyframeConditionedOutput(
        subject.command,
        subject.dependencies,
      ),
      (error) => error instanceof ProjectKeyframeConditionedAdoptionServiceError
        && error.code === "artifact-drift",
    );
    assert.equal(subject.state.artifactReads, 1);
    assert.equal(subject.state.commitCalls, 0);
    assert.equal(subject.state.insertAttempts, 0);
    assert.deepEqual(subject.state.transactions, []);
  });
});

test("maps source divergence, busy ownership, and stale lifecycle without persisting", async () => {
  for (const [outcome, code] of [
    ["diverged", "source-diverged"],
    ["busy", "shot-busy"],
    ["stale", "shot-stale"],
  ]) {
    const subject = await fixture({
      commitResult: { outcome, shot: mkShot({ id: SHOT_ID }) },
    });
    await assert.rejects(
      adoptReviewedProjectKeyframeConditionedOutput(
        subject.command,
        subject.dependencies,
      ),
      (error) => error instanceof ProjectKeyframeConditionedAdoptionServiceError
        && error.code === code,
      outcome,
    );
    assert.equal(subject.state.commitCalls, 1, outcome);
    assert.equal(subject.state.insertAttempts, 0, outcome);
    assert.deepEqual(
      subject.state.transactions,
      ["BEGIN IMMEDIATE;", "ROLLBACK;"],
      outcome,
    );
  }
});

test("repairs the JSON-write crash window and inserts the adoption record exactly once", async () => {
  let jsonCommitted = false;
  let failFirstInsert = true;
  const subject = await fixture();
  subject.dependencies.commitShot = async () => {
    subject.state.commitCalls += 1;
    if (jsonCommitted) {
      return { outcome: "already-adopted", shot: subject.adoptedShot };
    }
    jsonCommitted = true;
    return { outcome: "adopted", shot: subject.adoptedShot };
  };
  subject.dependencies.insertAdoption = (_db, record) => {
    subject.state.insertAttempts += 1;
    if (failFirstInsert) {
      failFirstInsert = false;
      throw new Error("simulated crash after JSON write and before adoption insert");
    }
    subject.state.adoption = record;
    subject.state.insertedRecords += 1;
    return record;
  };

  await assert.rejects(
    adoptReviewedProjectKeyframeConditionedOutput(
      subject.command,
      subject.dependencies,
    ),
    /simulated crash after JSON write/i,
  );
  assert.equal(jsonCommitted, true);
  assert.equal(subject.state.adoption, null);
  assert.equal(subject.state.insertedRecords, 0);

  const repaired = await adoptReviewedProjectKeyframeConditionedOutput(
    subject.command,
    subject.dependencies,
  );
  assert.equal(repaired.outcome, "already-adopted");
  assert.equal(repaired.repaired, true);
  assert.equal(subject.state.commitCalls, 2);
  assert.equal(subject.state.insertAttempts, 2);
  assert.equal(subject.state.insertedRecords, 1);
  assert.equal(subject.state.adoption.recordSha256, repaired.adoption.recordSha256);
  assert.deepEqual(subject.state.transactions, [
    "BEGIN IMMEDIATE;",
    "ROLLBACK;",
    "BEGIN IMMEDIATE;",
    "COMMIT;",
  ]);
});

test("an exact existing adoption record is idempotent and never calls the Shot CAS", async () => {
  const initial = await fixture();
  const adoption = createProjectKeyframeConditionedAdoptionRecord({
    command: initial.command,
    candidate: initial.candidate,
    review: initial.review,
    adoptedAt: ADOPTED_AT,
  });
  const subject = await fixture({ existingAdoption: adoption });
  const result = await adoptReviewedProjectKeyframeConditionedOutput(
    subject.command,
    subject.dependencies,
  );

  assert.equal(result.outcome, "already-adopted");
  assert.equal(result.repaired, false);
  assert.equal(result.adoption.recordSha256, adoption.recordSha256);
  assert.equal(subject.state.commitCalls, 0);
  assert.equal(subject.state.insertAttempts, 0);
  assert.equal(subject.state.getProjectCalls, 1);
  assert.deepEqual(subject.state.transactions, ["BEGIN IMMEDIATE;", "COMMIT;"]);
});

test("a conflicting existing adoption record fails closed without Shot mutation", async () => {
  const original = await fixture();
  const alternative = await fixture({ adopterId: "another-producer" });
  const conflicting = createProjectKeyframeConditionedAdoptionRecord({
    command: alternative.command,
    candidate: alternative.candidate,
    review: alternative.review,
    adoptedAt: ADOPTED_AT,
  });
  const subject = await fixture({ existingAdoption: conflicting });

  await assert.rejects(
    adoptReviewedProjectKeyframeConditionedOutput(
      original.command,
      subject.dependencies,
    ),
    (error) => error instanceof ProjectKeyframeConditionedAdoptionServiceError
      && error.code === "adoption-integrity",
  );
  assert.equal(subject.state.commitCalls, 0);
  assert.equal(subject.state.insertAttempts, 0);
  assert.equal(subject.state.getProjectCalls, 0);
  assert.deepEqual(subject.state.transactions, ["BEGIN IMMEDIATE;", "ROLLBACK;"]);
});
