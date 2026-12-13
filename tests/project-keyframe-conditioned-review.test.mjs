import assert from "node:assert/strict";
import { test } from "node:test";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  PROJECT_KEYFRAME_CONDITIONED_OUTPUT_CANDIDATE_VERSION,
  createProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate";
import {
  projectKeyframeConditionedHumanReviewInput,
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS,
} from "@/lib/projects/project-keyframe-conditioned-review-contract";
import {
  PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_CONTRACT,
  ProjectKeyframeConditionedHumanReviewIntegrityError,
  readProjectKeyframeConditionedHumanReview,
  recordProjectKeyframeConditionedHumanReview,
} from "@/lib/projects/project-keyframe-conditioned-review";
import {
  PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
  PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";

const PROJECT_ID = "conditioned-review-project";
const SHOT_ID = "conditioned-review-shot";
const RUN_ID = "513e4567-e89b-42d3-a456-426614174000";
const FOREIGN_RUN_ID = "613e4567-e89b-42d3-a456-426614174000";
const SOURCE_SHA256 = "a".repeat(64);
const OUTPUT_SHA256 = "b".repeat(64);
const OUTPUT_RECEIPT_EVENT_ID = "c".repeat(64);
const OUTPUT_BYTES = Buffer.from("exact conditioned project keyframe output");
const RECORDED_AT = "2026-07-14T22:30:00.000Z";
const OUTPUT_REF = Object.freeze({
  filename: "conditioned_00001_.png",
  subfolder: `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}/runs/${RUN_ID}`,
  type: "output",
});

function allAnswers(response = "yes") {
  return Object.freeze(Object.fromEntries(
    PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.map(({ id }) => [id, response]),
  ));
}

function eventFromAppend(input, sequence = 10) {
  const payload = structuredClone(input.payload ?? null);
  const payloadSha256 = stableJsonSha256(payload);
  const content = {
    schemaVersion: 1,
    runId: input.runId,
    evidenceEpoch: input.evidenceEpoch,
    eventKey: input.eventKey,
    link: input.link,
    state: input.state,
    payloadSha256,
  };
  return {
    ...content,
    eventId: stableJsonSha256(content),
    sequence,
    payload,
    recordedAt: input.recordedAt ?? RECORDED_AT,
  };
}

function fixture() {
  const candidate = createProjectKeyframeConditionedOutputCandidate({
    runId: RUN_ID,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    resourceSourceSha256: SOURCE_SHA256,
    recipeRevision: PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION,
    outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
    artifact: {
      sha256: OUTPUT_SHA256,
      byteLength: OUTPUT_BYTES.byteLength,
      ref: OUTPUT_REF,
    },
    settledAt: "2026-07-14T22:25:00.000Z",
  });
  assert.equal(candidate.version, PROJECT_KEYFRAME_CONDITIONED_OUTPUT_CANDIDATE_VERSION);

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
      createdAt: RECORDED_AT,
      startedAt: RECORDED_AT,
      finishedAt: RECORDED_AT,
    },
    evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
    links: {
      "submitted-graph": { state: "present", latestEvent: {} },
      "executed-graph": { state: "present", latestEvent: {} },
      "output-artifact": { state: "present", latestEvent: {} },
      "human-verdict": { state: "not-run", latestEvent: null },
    },
    artifacts: { inputs: [], outputs: [] },
    history: [],
    unavailableReason: null,
  };
  const appendCalls = [];
  const readArtifactCalls = [];
  const dependencies = {
    readCandidate() {
      return candidate;
    },
    readReceipt(runId) {
      assert.equal(runId, RUN_ID);
      return receipt;
    },
    async readExactArtifact(ref, expected) {
      readArtifactCalls.push({ ref, expected });
      assert.deepEqual(ref, OUTPUT_REF);
      assert.deepEqual(expected, {
        sha256: OUTPUT_SHA256,
        byteLength: OUTPUT_BYTES.byteLength,
      });
      return Object.freeze({
        sha256: OUTPUT_SHA256,
        byteLength: OUTPUT_BYTES.byteLength,
        bytes: new Uint8Array(OUTPUT_BYTES),
      });
    },
    appendEvidence(input) {
      appendCalls.push(structuredClone(input));
      const existing = receipt.history.find((event) => event.eventKey === input.eventKey);
      if (existing) {
        const proposed = eventFromAppend(input, existing.sequence);
        assert.equal(proposed.eventId, existing.eventId);
        return { event: existing, inserted: false };
      }
      const event = eventFromAppend(input, 10 + receipt.history.length);
      receipt.history.push(event);
      receipt.links["human-verdict"] = {
        state: "present",
        latestEvent: event,
      };
      return { event, inserted: true };
    },
  };
  const input = projectKeyframeConditionedHumanReviewInput({
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: SOURCE_SHA256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
    outputSha256: OUTPUT_SHA256,
    humanAttestation: true,
    reviewerId: "producer-fixture",
    answers: allAnswers(),
    note: "Reviewed against the exact frozen source and receipt-bound output.",
  });
  return {
    appendCalls,
    candidate,
    dependencies,
    input,
    readArtifactCalls,
    receipt,
  };
}

test("appends and reads one exact source- and output-bound Human Review", async () => {
  const subject = fixture();
  assert.equal(
    readProjectKeyframeConditionedHumanReview(
      { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID },
      subject.dependencies,
    ),
    null,
  );

  const result = await recordProjectKeyframeConditionedHumanReview(
    subject.input,
    subject.dependencies,
  );
  assert.equal(result.inserted, true);
  assert.equal(result.outputSha256, OUTPUT_SHA256);
  assert.equal(result.verdict, "pass");
  assert.equal(result.disposition, "approved");
  assert.equal(subject.appendCalls.length, 1);
  assert.equal(subject.readArtifactCalls.length, 1);

  const appended = subject.appendCalls[0];
  assert.equal(appended.runId, RUN_ID);
  assert.equal(appended.evidenceEpoch, PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH);
  assert.equal(appended.link, "human-verdict");
  assert.equal(appended.state, "present");
  assert.equal(appended.payload.contract, PROJECT_KEYFRAME_CONDITIONED_HUMAN_REVIEW_CONTRACT);
  assert.deepEqual(appended.payload.binding, {
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: SOURCE_SHA256,
    outputCandidateSha256: subject.candidate.outputCandidateSha256,
  });
  assert.deepEqual(appended.payload.outputReceipt, {
    eventId: OUTPUT_RECEIPT_EVENT_ID,
    sha256: OUTPUT_SHA256,
    byteLength: OUTPUT_BYTES.byteLength,
  });
  assert.deepEqual(appended.payload.authority, {
    automatedVerdictAllowed: false,
    shotMutationWritten: false,
    adoptionWritten: false,
  });
  assert.deepEqual(appended.payload.claimBoundary, {
    reviewScope: "output-eligibility-only",
    adoptionRequired: true,
  });
  assert.equal("prompt" in appended.payload, false);
  assert.equal("outputRef" in appended.payload, false);

  const evidence = readProjectKeyframeConditionedHumanReview(
    { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID },
    subject.dependencies,
  );
  assert.ok(evidence);
  assert.equal(evidence.eventId, result.eventId);
  assert.equal(evidence.projectId, PROJECT_ID);
  assert.equal(evidence.shotId, SHOT_ID);
  assert.equal(evidence.runId, RUN_ID);
  assert.equal(evidence.sourceSha256, SOURCE_SHA256);
  assert.equal(evidence.outputCandidateSha256, subject.candidate.outputCandidateSha256);
  assert.equal(evidence.outputReceiptEventId, OUTPUT_RECEIPT_EVENT_ID);
  assert.equal(evidence.outputSha256, OUTPUT_SHA256);
  assert.equal(evidence.outputByteLength, OUTPUT_BYTES.byteLength);
  assert.equal(evidence.reviewerId, subject.input.reviewerId);
  assert.deepEqual(evidence.answers, allAnswers());
  assert.equal(evidence.verdict, "pass");
  assert.equal(evidence.disposition, "approved");
  assert.equal(evidence.note, subject.input.note);
});

test("rejects changed output bytes before any Human Verdict append", async () => {
  const subject = fixture();
  subject.dependencies.readExactArtifact = async () => {
    throw new Error("Source Artifact bytes no longer match the recorded identity.");
  };

  await assert.rejects(
    recordProjectKeyframeConditionedHumanReview(
      subject.input,
      subject.dependencies,
    ),
    /bytes no longer match the recorded identity/i,
  );
  assert.equal(subject.appendCalls.length, 0);
  assert.equal(subject.receipt.links["human-verdict"].state, "not-run");
  assert.equal(subject.receipt.history.length, 0);
});

test("rejects cross-run, source, Candidate, and output identities before reading bytes", async () => {
  const mismatches = [
    { runId: FOREIGN_RUN_ID },
    { sourceSha256: "d".repeat(64) },
    { outputCandidateSha256: "e".repeat(64) },
    { outputReceiptEventId: "f".repeat(64) },
    { outputSha256: "1".repeat(64) },
  ];
  for (const mismatch of mismatches) {
    const subject = fixture();
    await assert.rejects(
      recordProjectKeyframeConditionedHumanReview(
        { ...subject.input, ...mismatch },
        subject.dependencies,
      ),
      (error) => error instanceof ProjectKeyframeConditionedHumanReviewIntegrityError
        && /exact output Candidate/i.test(error.message),
    );
    assert.equal(subject.readArtifactCalls.length, 0);
    assert.equal(subject.appendCalls.length, 0);
  }
});

test("an exact crash replay is idempotent and appends no second verdict event", async () => {
  const subject = fixture();
  const first = await recordProjectKeyframeConditionedHumanReview(
    subject.input,
    subject.dependencies,
  );
  const replay = await recordProjectKeyframeConditionedHumanReview(
    subject.input,
    subject.dependencies,
  );

  assert.equal(first.inserted, true);
  assert.equal(replay.inserted, false);
  assert.equal(replay.eventId, first.eventId);
  assert.equal(replay.eventKey, first.eventKey);
  assert.equal(subject.appendCalls.length, 2);
  assert.equal(subject.readArtifactCalls.length, 2);
  assert.equal(
    subject.receipt.history.filter((event) => event.eventKey === first.eventKey).length,
    1,
  );
});

test("rejects a conflicting second Human Review instead of revising evidence", async () => {
  const subject = fixture();
  const first = await recordProjectKeyframeConditionedHumanReview(
    subject.input,
    subject.dependencies,
  );
  await assert.rejects(
    recordProjectKeyframeConditionedHumanReview(
      { ...subject.input, note: "A later opinion cannot replace immutable evidence." },
      subject.dependencies,
    ),
    (error) => error instanceof ProjectKeyframeConditionedHumanReviewIntegrityError
      && /already has a conflicting Human Verdict/i.test(error.message),
  );
  assert.equal(subject.appendCalls.length, 1);
  assert.equal(subject.readArtifactCalls.length, 1);
  assert.equal(subject.receipt.history.length, 1);
  assert.equal(
    readProjectKeyframeConditionedHumanReview(
      { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID },
      subject.dependencies,
    ).eventId,
    first.eventId,
  );
});

test("malformed or conflicting persisted Human Verdict evidence fails closed", async (t) => {
  await t.test("malformed canonical payload", async () => {
    const subject = fixture();
    await recordProjectKeyframeConditionedHumanReview(
      subject.input,
      subject.dependencies,
    );
    subject.receipt.history[0].payload = {
      ...subject.receipt.history[0].payload,
      adoptionWritten: true,
    };
    assert.throws(
      () => readProjectKeyframeConditionedHumanReview(
        { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID },
        subject.dependencies,
      ),
      (error) => error instanceof ProjectKeyframeConditionedHumanReviewIntegrityError
        && /malformed or cross-linked incorrectly/i.test(error.message),
    );
  });

  await t.test("foreign Human Verdict lane", () => {
    const subject = fixture();
    const foreign = eventFromAppend({
      runId: RUN_ID,
      evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
      eventKey: "human-verdict:foreign-domain-v1",
      link: "human-verdict",
      state: "present",
      payload: {
        contractVersion: 1,
        artifactSha256: OUTPUT_SHA256,
        verdict: "pass",
        actor: "human",
      },
    });
    subject.receipt.history.push(foreign);
    subject.receipt.links["human-verdict"] = {
      state: "present",
      latestEvent: foreign,
    };
    assert.throws(
      () => readProjectKeyframeConditionedHumanReview(
        { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID },
        subject.dependencies,
      ),
      (error) => error instanceof ProjectKeyframeConditionedHumanReviewIntegrityError
        && /conflicting Human Verdict evidence/i.test(error.message),
    );
  });

  await t.test("receipt projection disagrees with canonical event", async () => {
    const subject = fixture();
    await recordProjectKeyframeConditionedHumanReview(
      subject.input,
      subject.dependencies,
    );
    subject.receipt.links["human-verdict"] = {
      state: "present",
      latestEvent: { eventId: "9".repeat(64) },
    };
    assert.throws(
      () => readProjectKeyframeConditionedHumanReview(
        { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID },
        subject.dependencies,
      ),
      (error) => error instanceof ProjectKeyframeConditionedHumanReviewIntegrityError
        && /projection disagrees with its event/i.test(error.message),
    );
  });
});
