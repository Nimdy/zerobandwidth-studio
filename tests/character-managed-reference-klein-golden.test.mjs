import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { characterManagedReferencePackage } from "@/lib/comfy/character-managed-reference-package";
import { characterManagedReferenceAcceptanceProof } from "@/lib/projects/character-managed-reference-candidate";
import {
  createCharacterManagedReferenceCandidate,
  createCharacterManagedReferenceCandidateAcceptance,
  parseStoredCharacterManagedReferenceCandidate,
  parseStoredCharacterManagedReferenceCandidateJson,
  registeredCharacterManagedReferenceCandidateJsonIsValid,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  CHARACTER_BACK_KLEIN_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_KLEIN_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";

/*
 * THE KLEIN SET'S RECIPE-AUTHORED EVIDENCE, PINNED BEFORE THE WORDS BECAME
 * EDITABLE (2026-09-28). The owner's Bandwidth Wisp Back candidate on the
 * Spark is a 15-key klein Back candidate from an UPLOADED Full Body on an
 * "another" seed, with no description. Editable words add a second origin
 * beside this one; nothing about this one may move. These digests were read
 * off the code at aaf2841a, before the change, so "an old candidate reads
 * byte-identically" is a measurement here, not an assertion. The fixture is
 * synthetic: no live id, filename or seed is committed.
 */
const BACK = CHARACTER_BACK_KLEIN_MANAGED_REFERENCE_RECIPE;
const BODY_SHA = "d".repeat(64);
const CANDIDATE_ID = "00000000-0000-4000-8000-00000000b0c1";
const ACCEPTANCE_ID = "00000000-0000-4000-8000-00000000b0c2";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function packageEvidence(definition) {
  const expected = characterManagedReferencePackage(definition);
  return {
    artifactId: expected.packageId,
    revisionId: expected.packageRevision,
    rawSourceSha256: expected.rawSourceSha256,
    sourceGraphSha256: expected.sourceGraphSha256,
    modelManifestSha256: expected.modelManifestSha256,
    operationalStatusAtIssue: "sovereign",
  };
}

/** Image 1 as a klein turn binds an uploaded Full Body: the body's bytes, selected under the identity selection's time. */
function uploadedBodyImageOne() {
  return {
    ref: { filename: "upload-body-1790000000001.png", subfolder: "character-library/golden-wisp", type: "output" },
    artifactId: `sha256:${BODY_SHA}`,
    artifactSha256: BODY_SHA,
    byteLength: 4_321,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "body" },
    selectedAt: "2026-09-18T10:00:00.000Z",
  };
}

function kleinBackInput(overrides = {}) {
  return {
    id: CANDIDATE_ID,
    issuedAt: "2026-09-28T12:00:00.000Z",
    characterId: "golden-wisp",
    characterRevision: "2026-09-28T11:59:00.000Z",
    subjectDescription: null,
    seed: 1_234_567_890,
    sourceArtifact: uploadedBodyImageOne(),
    targetSlot: { state: "empty" },
    packageEvidence: packageEvidence(BACK),
    ...overrides,
  };
}

test("a klein Back recipe-authored candidate keeps its 15 keys, its 4-key intent and its digests", () => {
  const candidate = createCharacterManagedReferenceCandidate(BACK, kleinBackInput());
  assert.equal(Object.keys(candidate).length, 15);
  assert.deepEqual(candidate.recipe, {
    id: "character-back-klein",
    version: "1",
    qualification: "candidate",
    scope: "klein-character-back",
    promptOrigin: "recipe-authored-candidate",
    promptSubmission: "byte-exact-after-producer-acceptance",
  });
  assert.deepEqual(Object.keys(candidate.intent), ["exactPrompt", "exactPromptSha256", "seed", "subjectDescription"]);
  assert.equal(candidate.intent.exactPrompt, BACK.exactPrompt, "no description: the Recipe's words alone");
  assert.equal(candidate.intent.exactPromptSha256, BACK.exactPromptSha256);
  const acceptance = createCharacterManagedReferenceCandidateAcceptance(BACK, {
    id: ACCEPTANCE_ID,
    acceptedAt: "2026-09-28T12:01:00.000Z",
    candidate,
    proof: characterManagedReferenceAcceptanceProof(candidate),
  });
  assert.deepEqual(
    {
      json: sha256(JSON.stringify(candidate)),
      source: candidate.sourceSnapshotSha256,
      target: candidate.targetSlotSnapshotSha256,
      intent: candidate.intentSha256,
      candidate: candidate.candidateSha256,
      acceptance: acceptance.acceptanceSha256,
    },
    GOLDEN_BACK,
  );
  const stored = JSON.stringify(candidate);
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(stored), true);
  assert.deepEqual(parseStoredCharacterManagedReferenceCandidateJson(BACK, stored), candidate);
  assert.equal(JSON.stringify(parseStoredCharacterManagedReferenceCandidateJson(BACK, stored)), stored, "and it re-serialises byte for byte");
});

test("a described klein Side recipe-authored candidate composes the description in, and its digests hold", () => {
  const SIDE = CHARACTER_SIDE_KLEIN_MANAGED_REFERENCE_RECIPE;
  const candidate = createCharacterManagedReferenceCandidate(SIDE, kleinBackInput({
    subjectDescription: "  a being of pale blue light,   a long plume instead of legs ",
    targetSlot: { state: "empty" },
    packageEvidence: packageEvidence(SIDE),
  }));
  assert.equal(candidate.intent.subjectDescription, "a being of pale blue light, a long plume instead of legs");
  assert.equal(
    candidate.intent.exactPrompt,
    `${SIDE.exactPrompt} ${SIDE.subjectPrompt.lead}a being of pale blue light, a long plume instead of legs`,
  );
  assert.deepEqual(
    { json: sha256(JSON.stringify(candidate)), intent: candidate.intentSha256, candidate: candidate.candidateSha256 },
    GOLDEN_SIDE_DESCRIBED,
  );
  assert.deepEqual(parseStoredCharacterManagedReferenceCandidate(SIDE, structuredClone(candidate)), candidate);
});

// Read off aaf2841a (before editable words), 2026-09-28.
const GOLDEN_BACK = {
  json: "0101e6ce2f210371c5f754a423dabdfe41806ec4ee339e1f2eac248a47b35e99",
  source: "fc49b287ac4b17fa3895625b621c19174a6764017e83feaf6db3e863809740d5",
  target: "56ef94ec99d69a08e969e38d2900adbf141817fcb5e5a5c3069577687f4c1942",
  intent: "cd29b77add868e8dc75abf36e9a4c88ff673d1d9a946af09fc3d0458f0a521c4",
  candidate: "e6f52a897db74b9e407c287cbbf592ad8c60979825a9cdeb990d3d68d6c2f6a0",
  acceptance: "ea0a24870deacb5238d7e13c2cc438de93d7d0e1b2e3d2affc2910e10b57d41f",
};

// Read off aaf2841a (before editable words), 2026-09-28.
const GOLDEN_SIDE_DESCRIBED = {
  json: "543d47ecbd6d46944e2c045e336fe33e631a93d6d4afd8bdc90babfc45076ad8",
  intent: "495240f8700cb17f67aa3f5145e2d7c476f8e792277db8367363c5e626d0c3a3",
  candidate: "0e34bb137b443d67d269fb21f51fd43e1e27cdfcdfc971ca99d5b433636aa84b",
};
