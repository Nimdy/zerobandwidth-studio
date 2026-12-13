import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import { qwenImageEdit2511ManagedReferencePackage } from "@/lib/comfy/qwen-image-edit-2511-official-full";
import { QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID } from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";
import { characterSideProfileAcceptanceProof } from "@/lib/projects/character-side-profile-candidate";
import {
  createCharacterSideProfileCandidate,
  createCharacterSideProfileCandidateAcceptance,
} from "@/lib/projects/character-side-profile-candidate-record";
import {
  createCharacterSideProfileAdoptionRecord,
  parseStoredCharacterSideProfileAdoptionRecord,
} from "@/lib/projects/character-side-profile-adoption-record";
import { createCharacterSideProfileOutputCandidate } from "@/lib/projects/character-side-profile-output-candidate";

const SHA = {
  source: "1".repeat(64),
  output: "2".repeat(64),
  outputEvent: "3".repeat(64),
  reviewEvent: "4".repeat(64),
  reviewPayload: "5".repeat(64),
};

/**
 * The package the LIVE Side Recipe compiles on, answered by the adapter from
 * the Recipe's own declaration rather than retyped from a package module.
 * Since registry 15 (Side v8, 2026-09-05) every live view declares an output
 * canvas (1216x1632) and so resolves to the project-keyframe fork, whose model
 * manifest is byte-identical to official-full's; a Recipe moved to another
 * package moves this evidence without a retyped hash, and the one real pin
 * (the fork's id) is asserted below.
 */
const SIDE_PACKAGE = qwenImageEdit2511ManagedReferencePackage(
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
);

/**
 * One approved Side lineage under the LIVE Side Recipe. Since registry 13
 * (Side v6, 2026-09-05) Side is a single-input Recipe: the selected identity
 * Source Artifact is its only image. Through registry 14 (v7) that compiled on
 * the single-reference official-full package; since registry 15 (v8) it
 * compiles on the project-keyframe fork, see SIDE_PACKAGE. A wardrobe
 * supporting artifact and the two-reference package evidence belong to the
 * retired v5, and official-full evidence to the retired v6/v7; both are
 * refused here by the fixed Recipe.
 */
function lineage(targetSlot = { state: "empty" }) {
  const sourceArtifact = {
    ref: { type: "input", subfolder: "character-library", filename: "front.png" },
    artifactId: `sha256:${SHA.source}`,
    artifactSha256: SHA.source,
    byteLength: 100,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-14T10:00:00.000Z",
  };
  const candidate = createCharacterSideProfileCandidate({
    characterId: "actor-1",
    characterRevision: "2026-07-14T10:00:00.000Z",
    sourceArtifact,
    targetSlot,
    packageEvidence: {
      artifactId: SIDE_PACKAGE.packageId,
      revisionId: SIDE_PACKAGE.packageRevision,
      rawSourceSha256: SIDE_PACKAGE.rawSourceSha256,
      sourceGraphSha256: SIDE_PACKAGE.sourceGraphSha256,
      modelManifestSha256: SIDE_PACKAGE.modelManifestSha256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  const acceptance = createCharacterSideProfileCandidateAcceptance({
    candidate,
    proof: characterSideProfileAcceptanceProof(candidate),
  });
  const outputCandidate = createCharacterSideProfileOutputCandidate({
    runId: randomUUID(),
    characterId: candidate.characterId,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    outputReceiptEventId: SHA.outputEvent,
    artifact: {
      sha256: SHA.output,
      byteLength: 200,
      ref: { type: "output", subfolder: "character-library", filename: "side.png" },
    },
    settledAt: "2026-07-14T11:00:00.000Z",
  });
  const answers = Object.freeze({
    "same-person": "yes",
    "true-left-facing-side-profile-full-body": "yes",
    "identity-bearing-traits-preserved": "yes",
    "canonical-wardrobe-preserved": "yes",
    "complete-head-to-feet-visible": "yes",
    "detail-anatomy-and-photorealism-usable": "yes",
    "acceptable-for-managed-side-role": "yes",
  });
  const review = Object.freeze({
    version: 1,
    eventId: SHA.reviewEvent,
    eventKey: `human-verdict:character-side-profile-v1:${candidate.id}:${outputCandidate.runId}`,
    payloadSha256: SHA.reviewPayload,
    recordedAt: "2026-07-14T11:10:00.000Z",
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

test("creates and parses one complete approved Side adoption lineage", () => {
  const value = lineage();
  const adoption = createCharacterSideProfileAdoptionRecord({
    ...value,
    id: randomUUID(),
    archiveVersionId: null,
    adopterId: "local-producer",
    adoptedAt: "2026-07-14T11:20:00.000Z",
  });
  assert.equal(adoption.targetView, "side");
  assert.equal(value.candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal(adoption.outputCandidateSha256, value.outputCandidate.outputCandidateSha256);
  assert.match(adoption.adoptionSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(parseStoredCharacterSideProfileAdoptionRecord(adoption), adoption);
});

test("rejects review, output, and archive lineage mismatches", () => {
  const value = lineage();
  assert.throws(() => createCharacterSideProfileAdoptionRecord({
    ...value,
    review: { ...value.review, verdict: "partial", disposition: "inconclusive" },
    archiveVersionId: null,
    adopterId: "local-producer",
  }));
  assert.throws(() => createCharacterSideProfileAdoptionRecord({
    ...value,
    review: { ...value.review, outputSha256: "f".repeat(64) },
    archiveVersionId: null,
    adopterId: "local-producer",
  }));
  assert.throws(() => createCharacterSideProfileAdoptionRecord({
    ...value,
    archiveVersionId: "unexpected-archive",
    adopterId: "local-producer",
  }));
});

test("present prior target requires an exact archive handle and hashes reject tampering", () => {
  const priorSha = "6".repeat(64);
  const value = lineage({
    state: "present",
    ref: { type: "output", subfolder: "character-library", filename: "old-side.png" },
    artifactId: `sha256:${priorSha}`,
    artifactSha256: priorSha,
    byteLength: 150,
  });
  assert.throws(() => createCharacterSideProfileAdoptionRecord({
    ...value,
    archiveVersionId: null,
    adopterId: "local-producer",
  }));
  const adoption = createCharacterSideProfileAdoptionRecord({
    ...value,
    archiveVersionId: "archive-side-1",
    adopterId: "local-producer",
  });
  assert.equal(adoption.archiveVersionId, "archive-side-1");
  assert.equal(
    parseStoredCharacterSideProfileAdoptionRecord({
      ...adoption,
      adopterId: "different-producer",
    }),
    null,
  );
});
