import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NO_GPU,
  NO_PERSISTENCE,
  NO_SERVER_RUNTIME,
} from "./authority-patterns.mjs";

import {
  CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS,
  CHARACTER_SIDE_PROFILE_REVIEW_RESPONSES,
  characterSideProfileHumanReviewInput,
  deriveCharacterSideProfileHumanReviewVerdict,
  parseCharacterSideProfileHumanReviewInput,
} from "@/lib/projects/character-side-profile-review-contract";

const QUESTION_IDS = CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS.map(({ id }) => id);

function answers(response = "yes") {
  return Object.fromEntries(QUESTION_IDS.map((id) => [id, response]));
}

function draft(overrides = {}) {
  return {
    characterId: "actor-one",
    candidateId: "00000000-0000-4000-8000-000000000001",
    runId: "00000000-0000-4000-8000-000000000002",
    outputReceiptEventId: "1".repeat(64),
    outputSha256: "2".repeat(64),
    humanAttestation: true,
    reviewerId: "producer-fixture",
    answers: answers(),
    note: null,
    ...overrides,
  };
}

test("pins the exact seven Character Side review questions and only three responses", () => {
  assert.deepEqual(CHARACTER_SIDE_PROFILE_REVIEW_RESPONSES, ["yes", "no", "unable"]);
  // Registry 12 (2026-09-05) moved the live Side Recipe from v3 to v4 and
  // reworded five of these for a SUBJECT rather than a person. Registry 13
  // (the same day) moved the live Side to v6, a SINGLE-INPUT Recipe: there is
  // no Image 2 any more, because a front-facing Full Body handed in as Image 2
  // made Qwen copy its pose (measured three times on a being of light, the Side
  // turned only the head), so the wardrobe question now asks about Image 1
  // and the rest of the body continued in the same construction. Only that
  // one string moved; the ids, the order, the count, the angle question and
  // the role question did not. The strings below are the ones the live module
  // composes, pinned verbatim; the two-input wording lives on under the
  // retired CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5 for stored evidence.
  assert.deepEqual(CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS, [
    {
      id: "same-person",
      question: "Does the output depict the same subject as the selected Source Artifact?",
    },
    {
      id: "true-left-facing-side-profile-full-body",
      question: "Is the output a true left-facing side-profile full-body portrait rather than a front, three-quarter, or back view?",
    },
    {
      id: "identity-bearing-traits-preserved",
      question: "Are the subject's identity-bearing traits preserved?",
    },
    {
      id: "canonical-wardrobe-preserved",
      question: "Is everything Image 1 shows of the subject preserved, and the rest of the body continued in the same construction, seen from the side, without restyling, shortening, replacement, or recoloring?",
    },
    {
      id: "complete-head-to-feet-visible",
      question: "Are the complete head and the whole body, down to its lowest point, visible without crop or occlusion?",
    },
    {
      id: "detail-anatomy-and-photorealism-usable",
      question: "Are detail, construction, and finish usable for this managed reference?",
    },
    {
      id: "acceptable-for-managed-side-role",
      question: "Is the output acceptable for the managed Side reference role?",
    },
  ]);
});

test("derives pass/approved only when every answer is yes", () => {
  assert.deepEqual(deriveCharacterSideProfileHumanReviewVerdict(answers()), {
    verdict: "pass",
    disposition: "approved",
  });
});

test("derives fail/rejected when any answer is no", () => {
  const value = answers("unable");
  value[QUESTION_IDS[3]] = "no";
  assert.deepEqual(deriveCharacterSideProfileHumanReviewVerdict(value), {
    verdict: "fail",
    disposition: "rejected",
  });
});

test("derives partial/inconclusive when there is no no and at least one unable", () => {
  const value = answers();
  value[QUESTION_IDS[1]] = "unable";
  assert.deepEqual(deriveCharacterSideProfileHumanReviewVerdict(value), {
    verdict: "partial",
    disposition: "inconclusive",
  });
});

test("canonical builder binds one exact output and derives rather than trusts verdict", () => {
  const input = characterSideProfileHumanReviewInput(draft({ note: "Visible side profile." }));
  assert.deepEqual(Object.keys(input).sort(), [
    "answers",
    "candidateId",
    "characterId",
    "humanAttestation",
    "note",
    "outputReceiptEventId",
    "outputSha256",
    "reviewerId",
    "runId",
    "verdict",
  ]);
  assert.equal(input.verdict, "pass");
  assert.equal(input.humanAttestation, true);
  assert.equal(Object.isFrozen(input), true);
  assert.equal(Object.isFrozen(input.answers), true);
  assert.deepEqual(parseCharacterSideProfileHumanReviewInput(input), input);
  assert.equal("adopt" in input, false);
  assert.equal("targetRef" in input, false);
});

test("parser exact-key rejects prompt text, refs, adoption controls, and unknown keys", () => {
  const input = characterSideProfileHumanReviewInput(draft());
  for (const invalid of [
    { ...input, prompt: "silently injected prompt" },
    { ...input, exactPrompt: "rewrite" },
    { ...input, ref: { filename: "output.png", type: "output" } },
    { ...input, outputRef: { filename: "output.png", type: "output" } },
    { ...input, adopt: true },
    { ...input, unknown: true },
  ]) {
    assert.equal(parseCharacterSideProfileHumanReviewInput(invalid), null);
  }
});

test("parser requires every top-level binding and every exact answer key", () => {
  const input = characterSideProfileHumanReviewInput(draft());
  for (const key of Object.keys(input)) {
    const invalid = { ...input };
    delete invalid[key];
    assert.equal(parseCharacterSideProfileHumanReviewInput(invalid), null, key);
  }

  const missingAnswer = { ...input.answers };
  delete missingAnswer[QUESTION_IDS[0]];
  assert.equal(
    parseCharacterSideProfileHumanReviewInput({ ...input, answers: missingAnswer }),
    null,
  );
  assert.equal(
    parseCharacterSideProfileHumanReviewInput({
      ...input,
      answers: { ...input.answers, invented: "yes" },
    }),
    null,
  );
});

test("parser rejects malformed bindings, attestation, answers, note, and mismatched verdict", () => {
  const input = characterSideProfileHumanReviewInput(draft());
  const invalidValues = [
    { ...input, characterId: " actor-one" },
    { ...input, candidateId: "candidate" },
    { ...input, runId: "run" },
    { ...input, outputReceiptEventId: "A".repeat(64) },
    { ...input, outputSha256: "short" },
    { ...input, humanAttestation: false },
    { ...input, reviewerId: "" },
    { ...input, note: "x".repeat(4_001) },
    { ...input, answers: { ...input.answers, [QUESTION_IDS[0]]: "uncertain" } },
    { ...input, verdict: "partial" },
    null,
    [],
  ];
  for (const invalid of invalidValues) {
    assert.equal(parseCharacterSideProfileHumanReviewInput(invalid), null);
  }
});

test("contract stays browser-safe and separate from storage, receipts, and adoption", () => {
  const source = readFileSync(
    new URL("../lib/projects/character-side-profile-review-contract.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, NO_SERVER_RUNTIME);
  assert.doesNotMatch(source, /@\/lib\/(?:receipts|server)|sqlite|node:fs/);
  assert.doesNotMatch(source, /function\s+adopt|adoptCharacter|targetRef/);
});
