import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NO_GPU,
  NO_PERSISTENCE,
  NO_SERVER_RUNTIME,
} from "./authority-patterns.mjs";

import {
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS,
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_RESPONSES,
  deriveProjectKeyframeConditionedHumanReviewVerdict,
  parseProjectKeyframeConditionedHumanReviewInput,
  projectKeyframeConditionedHumanReviewInput,
} from "@/lib/projects/project-keyframe-conditioned-review-contract";

const QUESTION_IDS = PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.map(
  ({ id }) => id,
);

function answers(response = "yes") {
  return Object.fromEntries(QUESTION_IDS.map((id) => [id, response]));
}

function draft(overrides = {}) {
  return {
    projectId: "project-one",
    shotId: "shot-one",
    runId: "00000000-0000-4000-8000-000000000001",
    sourceSha256: "1".repeat(64),
    outputCandidateSha256: "2".repeat(64),
    outputReceiptEventId: "3".repeat(64),
    outputSha256: "4".repeat(64),
    humanAttestation: true,
    reviewerId: "producer-fixture",
    answers: answers(),
    note: null,
    ...overrides,
  };
}

test("pins the exact six conditioned keyframe questions and only three responses", () => {
  assert.deepEqual(PROJECT_KEYFRAME_CONDITIONED_REVIEW_RESPONSES, [
    "yes",
    "no",
    "unable",
  ]);
  assert.deepEqual(PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS, [
    {
      id: "same-person-as-frozen-source",
      question: "Does the output depict the same person as the frozen Source Artifact?",
    },
    {
      id: "identity-and-facial-detail-judgeable",
      question: "Are the person's identity and facial details clear enough to judge without guessing?",
    },
    {
      id: "requested-composition-setting-action-represented",
      question: "Are the requested composition, setting, and action represented in the output?",
    },
    {
      id: "anatomy-photorealism-detail-usable",
      question: "Are anatomy, photorealism, and image detail usable for this Shot?",
    },
    {
      id: "no-duplication-layout-text-or-major-artifact",
      question: "Is the output free of duplicated subjects, source-layout remnants, added text, and other major artifacts?",
    },
    {
      id: "acceptable-as-shot-keyframe",
      question: "Is the output acceptable as this Shot's keyframe?",
    },
  ]);
});

test("derives pass for all yes, fail for any no, and partial otherwise", () => {
  assert.deepEqual(deriveProjectKeyframeConditionedHumanReviewVerdict(answers()), {
    verdict: "pass",
    disposition: "approved",
  });
  const failed = answers("unable");
  failed[QUESTION_IDS[3]] = "no";
  assert.deepEqual(deriveProjectKeyframeConditionedHumanReviewVerdict(failed), {
    verdict: "fail",
    disposition: "rejected",
  });
  const partial = answers();
  partial[QUESTION_IDS[1]] = "unable";
  assert.deepEqual(deriveProjectKeyframeConditionedHumanReviewVerdict(partial), {
    verdict: "partial",
    disposition: "inconclusive",
  });
});

test("canonical builder binds exact source and output evidence and derives verdict", () => {
  const input = projectKeyframeConditionedHumanReviewInput(
    draft({ note: "Identity and composition are judgeable." }),
  );
  assert.deepEqual(Object.keys(input).sort(), [
    "answers",
    "humanAttestation",
    "note",
    "outputCandidateSha256",
    "outputReceiptEventId",
    "outputSha256",
    "projectId",
    "reviewerId",
    "runId",
    "shotId",
    "sourceSha256",
    "verdict",
  ]);
  assert.equal(input.verdict, "pass");
  assert.equal(input.humanAttestation, true);
  assert.equal(Object.isFrozen(input), true);
  assert.equal(Object.isFrozen(input.answers), true);
  assert.deepEqual(parseProjectKeyframeConditionedHumanReviewInput(input), input);
  assert.equal("adopt" in input, false);
  assert.equal("rerun" in input, false);
  assert.equal("outputRef" in input, false);

  const withoutNote = draft();
  delete withoutNote.note;
  assert.equal(projectKeyframeConditionedHumanReviewInput(withoutNote).note, null);
});

test("parser requires every exact top-level and answer binding", () => {
  const input = projectKeyframeConditionedHumanReviewInput(draft());
  for (const key of Object.keys(input)) {
    const candidate = { ...input };
    delete candidate[key];
    assert.equal(
      parseProjectKeyframeConditionedHumanReviewInput(candidate),
      null,
      key,
    );
  }

  const missingAnswer = { ...input.answers };
  delete missingAnswer[QUESTION_IDS[0]];
  assert.equal(
    parseProjectKeyframeConditionedHumanReviewInput({
      ...input,
      answers: missingAnswer,
    }),
    null,
  );
  assert.equal(
    parseProjectKeyframeConditionedHumanReviewInput({
      ...input,
      answers: { ...input.answers, invented: "yes" },
    }),
    null,
  );
});

test("parser rejects extra authority, malformed bindings, and a supplied false verdict", () => {
  const input = projectKeyframeConditionedHumanReviewInput(draft());
  for (const candidate of [
    { ...input, prompt: "rewrite" },
    { ...input, outputRef: { filename: "output.png" } },
    { ...input, adopt: true },
    { ...input, rerun: true },
    { ...input, unknown: true },
    { ...input, projectId: " project-one" },
    { ...input, shotId: "shots/one" },
    { ...input, runId: "run-one" },
    { ...input, sourceSha256: "A".repeat(64) },
    { ...input, outputCandidateSha256: "short" },
    { ...input, outputReceiptEventId: "B".repeat(64) },
    { ...input, outputSha256: "missing" },
    { ...input, humanAttestation: false },
    { ...input, reviewerId: "" },
    { ...input, reviewerId: " producer" },
    { ...input, note: "x".repeat(4_001) },
    { ...input, note: "bad\u0000note" },
    { ...input, answers: { ...input.answers, [QUESTION_IDS[0]]: "maybe" } },
    { ...input, verdict: "partial" },
    null,
    [],
  ]) {
    assert.equal(parseProjectKeyframeConditionedHumanReviewInput(candidate), null);
  }
});

test("contract remains browser-safe and separate from persistence, receipts, and Shot mutation", () => {
  const source = readFileSync(
    new URL(
      "../lib/projects/project-keyframe-conditioned-review-contract.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.doesNotMatch(source, NO_SERVER_RUNTIME);
  assert.doesNotMatch(source, /@\/lib\/(?:receipts|server)|sqlite|node:fs/);
  assert.doesNotMatch(source, /function\s+(?:adopt|rerun)|updateShot|writeFile/);
});
