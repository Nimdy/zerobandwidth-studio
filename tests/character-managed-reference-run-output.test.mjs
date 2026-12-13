import assert from "node:assert/strict";
import {
  NO_GPU,
  NO_PERSISTENCE,
  NO_SERVER_RUNTIME,
} from "./authority-patterns.mjs";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  CHARACTER_HEADSHOT_RUN_OUTPUT_PROJECTION_VERSION,
  CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL,
  CHARACTER_MANAGED_REFERENCE_RUN_OUTPUT_PROJECTION_VERSION,
} from "@/lib/projects/character-managed-reference-run-output";
import {
  CHARACTER_HEADSHOT_REVIEW_QUESTIONS,
  CHARACTER_HEADSHOT_REVIEW_RESPONSES,
} from "@/lib/projects/character-managed-reference-review-contract";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  CHARACTER_SIDE_PROFILE_RUN_OUTPUT_PROJECTION_VERSION,
} from "@/lib/projects/character-side-profile-run-output";
import {
  CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS,
} from "@/lib/projects/character-side-profile-review-contract";

// Registry 12 (2026-09-05) moved Headshot to Recipe v2: the questions ask about
// a SUBJECT, not a person, so three texts moved (same-person,
// identity-bearing-traits-preserved, detail-anatomy-and-photorealism-usable).
// The six ids and their order are unchanged; this pins the live v2 text verbatim.
const EXPECTED_HEADSHOT_QUESTIONS = [
  {
    id: "same-person",
    question:
      "Does the output depict the same subject as the selected Front Source Artifact?",
  },
  {
    id: "front-facing-head-and-shoulders",
    question:
      "Is the output genuinely front-facing and framed as a head-and-shoulders portrait?",
  },
  {
    id: "identity-bearing-traits-preserved",
    question: "Are the subject's identity-bearing traits preserved?",
  },
  {
    id: "full-head-and-shoulders-visible-and-usable",
    question:
      "Are the full head and shoulders visible and usable without crop, occlusion, or softness?",
  },
  {
    id: "detail-anatomy-and-photorealism-usable",
    question:
      "Are facial detail, construction, and finish usable for this managed reference?",
  },
  {
    id: "acceptable-for-managed-headshot-role",
    question:
      "Is the output acceptable for the managed Headshot reference role?",
  },
];

function between(source, start, end) {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex + start.length);
  assert.notEqual(startIndex, -1, `missing source marker: ${start}`);
  assert.notEqual(endIndex, -1, `missing source marker: ${end}`);
  return source.slice(startIndex, endIndex);
}

function assertTokensInOrder(source, tokens) {
  let cursor = -1;
  for (const token of tokens) {
    const next = source.indexOf(token, cursor + 1);
    assert.ok(next > cursor, `${token} must retain its source-shape order`);
    cursor = next;
  }
}

test("Side remains version-identical while the generic source preserves its exact field order", () => {
  assert.equal(CHARACTER_MANAGED_REFERENCE_RUN_OUTPUT_PROJECTION_VERSION, 1);
  assert.equal(
    CHARACTER_SIDE_PROFILE_RUN_OUTPUT_PROJECTION_VERSION,
    CHARACTER_MANAGED_REFERENCE_RUN_OUTPUT_PROJECTION_VERSION,
  );

  const source = readFileSync(
    new URL("../lib/projects/character-managed-reference-run-output.ts", import.meta.url),
    "utf8",
  );
  const evidence = between(
    source,
    "export interface CharacterManagedReferenceHumanReviewEvidence<",
    "export interface CharacterManagedReferenceRunOutputReviewProtocol<",
  );
  assertTokensInOrder(evidence, [
    "readonly version:",
    "readonly eventId:",
    "readonly eventKey:",
    "readonly payloadSha256:",
    "readonly recordedAt:",
    "readonly characterId:",
    "readonly candidateId:",
    "readonly candidateSha256:",
    "readonly acceptanceId:",
    "readonly acceptanceSha256:",
    "readonly runId:",
    "readonly outputCandidateSha256:",
    "readonly outputReceiptEventId:",
    "readonly outputSha256:",
    "readonly outputByteLength:",
    "readonly reviewerId:",
    "readonly answers:",
    "readonly verdict:",
    "readonly disposition:",
    "readonly note:",
  ]);

  const projection = between(
    source,
    "export interface CharacterManagedReferenceRunOutputProjection<",
    "// Headshot is a projection contract only.",
  );
  assertTokensInOrder(projection, [
    "readonly version:",
    "readonly status:",
    "readonly characterId:",
    "readonly targetView:",
    "readonly candidateId:",
    "readonly candidateSha256:",
    "readonly acceptanceId:",
    "readonly acceptanceSha256:",
    "readonly runId:",
    "readonly outputCandidateSha256:",
    "readonly outputReceipt:",
    "readonly output:",
    "readonly humanReviewProtocol:",
    "readonly review:",
  ]);
});

test("Headshot projection protocol is the exact closed-registry protocol", () => {
  assert.equal(
    CHARACTER_HEADSHOT_RUN_OUTPUT_PROJECTION_VERSION,
    CHARACTER_MANAGED_REFERENCE_RUN_OUTPUT_PROJECTION_VERSION,
  );
  assert.deepEqual(
    Object.keys(CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL),
    ["version", "responses", "questions", "deterministicRule"],
  );
  assert.equal(
    CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL.responses,
    CHARACTER_HEADSHOT_REVIEW_RESPONSES,
  );
  assert.equal(
    CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL.questions,
    CHARACTER_HEADSHOT_REVIEW_QUESTIONS,
  );
  assert.equal(
    CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL.deterministicRule,
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.review.deterministicRule,
  );
  assert.deepEqual(
    CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL.responses,
    ["yes", "no", "unable"],
  );
  assert.deepEqual(
    CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL.questions,
    EXPECTED_HEADSHOT_QUESTIONS,
  );
  assert.deepEqual(
    CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL.deterministicRule,
    {
      pass: "all answers are yes",
      fail: "at least one answer is no",
      partial: "no answer is no and at least one answer is unable",
    },
  );
  assert.equal(Object.isFrozen(CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL), true);
  assert.equal(Object.isFrozen(CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL.responses), true);
  assert.equal(Object.isFrozen(CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL.questions), true);
  assert.equal(Object.isFrozen(CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL.deterministicRule), true);
});

test("Headshot and Side protocols remain closed and target-separated", () => {
  const headshotIds = CHARACTER_HEADSHOT_RUN_OUTPUT_REVIEW_PROTOCOL.questions
    .map(({ id }) => id);
  const sideIds = CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS.map(({ id }) => id);

  assert.notDeepEqual(headshotIds, sideIds);
  assert.equal(headshotIds.includes("front-facing-head-and-shoulders"), true);
  assert.equal(headshotIds.includes("true-side-profile"), false);
  assert.equal(sideIds.includes("true-left-facing-side-profile-full-body"), true);
  assert.equal(sideIds.includes("front-facing-head-and-shoulders"), false);
});

test("generic projection and Side Adapter are browser-safe and authority-free", async () => {
  for (const relative of [
    "../lib/projects/character-managed-reference-run-output.ts",
    "../lib/projects/character-side-profile-run-output.ts",
  ]) {
    const source = readFileSync(new URL(relative, import.meta.url), "utf8");
    assert.doesNotMatch(source, NO_SERVER_RUNTIME);
    assert.doesNotMatch(
      source,
      /@\/lib\/(?:receipts|server)|sqlite|node:fs|candidate-store|route-server/,
    );
    assert.doesNotMatch(
      source,
      /function\s+(?:adopt|record|queue|run)|prepareEngine|ComfyRef/,
    );
  }

  const sideExports = Object.keys(
    await import("@/lib/projects/character-side-profile-run-output"),
  );
  assert.deepEqual(sideExports, [
    "CHARACTER_SIDE_PROFILE_RUN_OUTPUT_PROJECTION_VERSION",
  ]);
});
