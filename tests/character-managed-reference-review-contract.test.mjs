import assert from "node:assert/strict";
import {
  NO_GPU,
  NO_PERSISTENCE,
  NO_SERVER_RUNTIME,
} from "./authority-patterns.mjs";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  CHARACTER_HEADSHOT_REVIEW_QUESTIONS,
  CHARACTER_HEADSHOT_REVIEW_RESPONSES,
  CharacterHeadshotReviewContractError,
  characterHeadshotHumanReviewInput,
  deriveCharacterHeadshotHumanReviewVerdict,
  parseCharacterHeadshotHumanReviewInput,
} from "@/lib/projects/character-managed-reference-review-contract";
import {
  CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS,
  CharacterSideProfileReviewContractError,
  characterSideProfileHumanReviewInput,
} from "@/lib/projects/character-side-profile-review-contract";

const QUESTION_IDS = CHARACTER_HEADSHOT_REVIEW_QUESTIONS.map(({ id }) => id);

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

// The six questions are the live Headshot Recipe's own (registry 12, Headshot
// v2, 2026-09-05): the ids and the order are the v1 ones, and three of the
// strings now ask about a SUBJECT rather than a person, because the Recipe
// keeps what Image 1 shows and names no anatomy or realism of its own. The
// strings are pinned verbatim; a reworded question moves this pin.
test("Headshot pins its exact six questions and the closed response set", () => {
  assert.deepEqual(CHARACTER_HEADSHOT_REVIEW_RESPONSES, ["yes", "no", "unable"]);
  assert.deepEqual(CHARACTER_HEADSHOT_REVIEW_QUESTIONS, [
    {
      id: "same-person",
      question: "Does the output depict the same subject as the selected Front Source Artifact?",
    },
    {
      id: "front-facing-head-and-shoulders",
      question: "Is the output genuinely front-facing and framed as a head-and-shoulders portrait?",
    },
    {
      id: "identity-bearing-traits-preserved",
      question: "Are the subject's identity-bearing traits preserved?",
    },
    {
      id: "full-head-and-shoulders-visible-and-usable",
      question: "Are the full head and shoulders visible and usable without crop, occlusion, or softness?",
    },
    {
      id: "detail-anatomy-and-photorealism-usable",
      question: "Are facial detail, construction, and finish usable for this managed reference?",
    },
    {
      id: "acceptable-for-managed-headshot-role",
      question: "Is the output acceptable for the managed Headshot reference role?",
    },
  ]);
});

test("Headshot verdict derivation is deterministic", () => {
  assert.deepEqual(deriveCharacterHeadshotHumanReviewVerdict(answers()), {
    verdict: "pass",
    disposition: "approved",
  });
  const failed = answers("unable");
  failed[QUESTION_IDS[2]] = "no";
  assert.deepEqual(deriveCharacterHeadshotHumanReviewVerdict(failed), {
    verdict: "fail",
    disposition: "rejected",
  });
  const partial = answers();
  partial[QUESTION_IDS[4]] = "unable";
  assert.deepEqual(deriveCharacterHeadshotHumanReviewVerdict(partial), {
    verdict: "partial",
    disposition: "inconclusive",
  });
});

test("Headshot builder binds one output, derives verdict, and has no adoption controls", () => {
  const input = characterHeadshotHumanReviewInput(draft({ note: "Sharp face detail." }));
  assert.deepEqual(Object.keys(input), [
    "characterId",
    "candidateId",
    "runId",
    "outputReceiptEventId",
    "outputSha256",
    "humanAttestation",
    "reviewerId",
    "answers",
    "verdict",
    "note",
  ]);
  assert.equal(input.verdict, "pass");
  assert.equal(Object.isFrozen(input), true);
  assert.equal(Object.isFrozen(input.answers), true);
  assert.deepEqual(parseCharacterHeadshotHumanReviewInput(input), input);
  assert.equal("adopt" in input, false);
  assert.equal("targetRef" in input, false);
});

test("Headshot parser rejects wrong question sets, hidden controls, and mismatched verdict", () => {
  const input = characterHeadshotHumanReviewInput(draft());
  const sideAnswers = {
    "same-person": "yes",
    "true-side-profile": "yes",
    "identity-bearing-traits-preserved": "yes",
    "full-head-visible-and-usable": "yes",
    "photoreal-and-anatomically-usable": "yes",
    "acceptable-for-managed-side-role": "yes",
  };
  for (const invalid of [
    { ...input, answers: sideAnswers },
    { ...input, prompt: "hidden rewrite" },
    { ...input, adopt: true },
    { ...input, humanAttestation: false },
    { ...input, verdict: "partial" },
    { ...input, outputSha256: "short" },
  ]) assert.equal(parseCharacterHeadshotHumanReviewInput(invalid), null);
});

test("Headshot canonical builder reports the Headshot-specific contract error", () => {
  assert.throws(
    () => characterHeadshotHumanReviewInput(draft({ reviewerId: "" })),
    (error) => error instanceof CharacterHeadshotReviewContractError
      && error.message
        === "The Character Headshot human review does not match the exact review contract.",
  );
});

test("Side compatibility adapter preserves its established error identity and copy", () => {
  const sideAnswers = Object.fromEntries(
    CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS.map(({ id }) => [id, "yes"]),
  );
  assert.throws(
    () => characterSideProfileHumanReviewInput({
      ...draft(),
      answers: sideAnswers,
      reviewerId: "",
    }),
    (error) => error instanceof CharacterSideProfileReviewContractError
      && error.name === "CharacterSideProfileReviewContractError"
      && error.message
        === "The Character Side human review does not match the exact review contract.",
  );
});

test("generic and compatibility review contracts remain browser-safe", () => {
  for (const relative of [
    "../lib/projects/character-managed-reference-review-contract.ts",
    "../lib/projects/character-side-profile-review-contract.ts",
  ]) {
    const source = readFileSync(new URL(relative, import.meta.url), "utf8");
    assert.doesNotMatch(source, NO_SERVER_RUNTIME);
    assert.doesNotMatch(source, /@\/lib\/(?:receipts|server)|sqlite|node:fs/);
    assert.doesNotMatch(source, /function\s+adopt|adoptCharacter|targetRef/);
  }
});
