import assert from "node:assert/strict";
import { test } from "node:test";

import {
  qwenImageEdit2511ManagedReferencePackage,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import {
  characterHeadshotAcceptanceProof,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  createCharacterHeadshotCandidate,
  createCharacterHeadshotCandidateAcceptance,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  CharacterHeadshotAdoptionRecordError,
  createCharacterHeadshotAdoptionRecord,
  parseStoredCharacterHeadshotAdoptionRecord,
} from "@/lib/projects/character-managed-reference-adoption-record";
import {
  createCharacterHeadshotOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  CHARACTER_HEADSHOT_REVIEW_QUESTIONS,
} from "@/lib/projects/character-managed-reference-review-contract";

const SHA = {
  source: "1".repeat(64),
  output: "2".repeat(64),
  outputEvent: "3".repeat(64),
  reviewEvent: "4".repeat(64),
  reviewPayload: "5".repeat(64),
};

/*
 * Registry 15 (2026-09-05): the live Headshot Recipe declares a canvas, and a
 * Recipe with a canvas runs on the project-keyframe fork. The fixture's
 * evidence is derived from the adapter the record checks against, so it
 * follows the live Recipe instead of retyping official-full literals; the
 * package it lands on is pinned below against the fork's own constant, which
 * is the fact worth holding.
 */
const LIVE_PACKAGE = qwenImageEdit2511ManagedReferencePackage(
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
);

function lineage(targetSlot = { state: "empty" }) {
  const candidate = createCharacterHeadshotCandidate({
    id: "00000000-0000-4000-8000-000000000091",
    issuedAt: "2026-07-15T10:05:00.000Z",
    characterId: "actor-1",
    characterRevision: "2026-07-15T10:00:00.000Z",
    sourceArtifact: {
      ref: { type: "input", subfolder: "character-library", filename: "front.png" },
      artifactId: `sha256:${SHA.source}`,
      artifactSha256: SHA.source,
      byteLength: 100,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-15T10:00:00.000Z",
    },
    targetSlot,
    packageEvidence: {
      artifactId: LIVE_PACKAGE.packageId,
      revisionId: LIVE_PACKAGE.packageRevision,
      rawSourceSha256: LIVE_PACKAGE.rawSourceSha256,
      sourceGraphSha256: LIVE_PACKAGE.sourceGraphSha256,
      modelManifestSha256: LIVE_PACKAGE.modelManifestSha256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  const acceptance = createCharacterHeadshotCandidateAcceptance({
    id: "00000000-0000-4000-8000-000000000092",
    acceptedAt: "2026-07-15T10:10:00.000Z",
    candidate,
    proof: characterHeadshotAcceptanceProof(candidate),
  });
  const outputCandidate = createCharacterHeadshotOutputCandidate({
    runId: "00000000-0000-4000-8000-000000000093",
    characterId: candidate.characterId,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    outputReceiptEventId: SHA.outputEvent,
    artifact: {
      sha256: SHA.output,
      byteLength: 200,
      ref: {
        type: "output",
        subfolder: "character-library/headshot-candidates",
        filename: "headshot.png",
      },
    },
    settledAt: "2026-07-15T11:00:00.000Z",
  });
  const answers = Object.freeze(Object.fromEntries(
    CHARACTER_HEADSHOT_REVIEW_QUESTIONS.map(({ id }) => [id, "yes"]),
  ));
  const review = Object.freeze({
    version: 1,
    eventId: SHA.reviewEvent,
    eventKey: `human-verdict:character-headshot-v1:${candidate.id}:${outputCandidate.runId}`,
    payloadSha256: SHA.reviewPayload,
    recordedAt: "2026-07-15T11:10:00.000Z",
    characterId: candidate.characterId,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    runId: outputCandidate.runId,
    outputCandidateSha256: outputCandidate.outputCandidateSha256,
    outputReceiptEventId: outputCandidate.outputReceiptEventId,
    outputSha256: outputCandidate.artifact.sha256,
    outputByteLength: outputCandidate.artifact.byteLength,
    reviewerId: "local-producer",
    answers,
    verdict: "pass",
    disposition: "approved",
    note: null,
  });
  return { candidate, acceptance, outputCandidate, review };
}

test("creates and parses one exact approved Headshot adoption lineage", () => {
  const value = lineage();
  const adoption = createCharacterHeadshotAdoptionRecord({
    ...value,
    id: "00000000-0000-4000-8000-000000000099",
    archiveVersionId: null,
    adopterId: "local-producer",
    adoptedAt: "2026-07-15T11:20:00.000Z",
  });
  assert.equal(adoption.targetView, "headshot");
  assert.equal(adoption.outputCandidateSha256, value.outputCandidate.outputCandidateSha256);
  // The live Headshot lineage runs on the project-keyframe fork (registry 15):
  // a real pin against the fork's constant, not the adapter's own answer.
  assert.equal(value.candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  // Registry 12 (2026-09-05) moved this digest: the lineage then issued under
  // Headshot v2, so the candidate carried recipe version "2" and a four-key
  // intent (exactPrompt, exactPromptSha256, seed, subjectDescription). The
  // fixture's character has no description, so the intent binds the Recipe's
  // own exact prompt with `subjectDescription: null`; the candidate hash moved
  // and the adoption hash, which seals that lineage, moved with it. It was
  // e2483c5735e01c30c8531f871d79ebaaad429ff907ece60dfa410a92a4aa80ca.
  //
  // Registry 15 (2026-09-05) moved it again: the live Headshot Recipe is v3
  // and declares the 1216x1632 canvas, so the lineage issues on the
  // project-keyframe fork. The candidate carries recipe version "3" and the
  // fork's package evidence (id, revision, source and graph digests; the model
  // manifest digest is byte-identical to official-full's); the canvas and the
  // evidence epoch are Recipe facts, not candidate fields, and are not hashed
  // here. Prompt, prompt digest, seed and source rule did not
  // change, so the intent is the same four keys with the same values. The
  // candidate hash moved on those facts and the adoption hash with it.
  // Computed by the real code from this fixture, never retyped.
  assert.equal(
    adoption.adoptionSha256,
    "c4659048e4c07ed2a89632f7e0d51000420095291c3e38b9062c155f42c46463",
  );
  assert.deepEqual(parseStoredCharacterHeadshotAdoptionRecord(adoption), adoption);
  assert.ok(Object.isFrozen(adoption));
  assert.ok(Object.isFrozen(adoption.output));
  assert.ok(Object.isFrozen(adoption.output.ref));
});

test("Headshot adoption rejects review/output lineage drift and wrong archive state", () => {
  const value = lineage();
  for (const changed of [
    { ...value, review: { ...value.review, verdict: "partial", disposition: "inconclusive" } },
    { ...value, review: { ...value.review, outputSha256: "f".repeat(64) } },
  ]) {
    assert.throws(
      () => createCharacterHeadshotAdoptionRecord({
        ...changed,
        archiveVersionId: null,
        adopterId: "local-producer",
      }),
      CharacterHeadshotAdoptionRecordError,
    );
  }
  assert.throws(
    () => createCharacterHeadshotAdoptionRecord({
      ...value,
      archiveVersionId: "unexpected-archive",
      adopterId: "local-producer",
    }),
    CharacterHeadshotAdoptionRecordError,
  );
});

test("present prior Headshot requires an archive handle and hash drift fails parsing", () => {
  const priorSha = "6".repeat(64);
  const value = lineage({
    state: "present",
    ref: {
      type: "output",
      subfolder: "character-library",
      filename: "old-headshot.png",
    },
    artifactId: `sha256:${priorSha}`,
    artifactSha256: priorSha,
    byteLength: 150,
  });
  assert.throws(() => createCharacterHeadshotAdoptionRecord({
    ...value,
    archiveVersionId: null,
    adopterId: "local-producer",
  }));
  const adoption = createCharacterHeadshotAdoptionRecord({
    ...value,
    archiveVersionId: "archive-headshot-1",
    adopterId: "local-producer",
  });
  assert.equal(adoption.archiveVersionId, "archive-headshot-1");
  assert.equal(
    parseStoredCharacterHeadshotAdoptionRecord({
      ...adoption,
      adopterId: "different-producer",
    }),
    null,
  );
});
