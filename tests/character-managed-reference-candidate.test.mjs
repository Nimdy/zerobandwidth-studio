import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NO_GPU,
  NO_PERSISTENCE,
  NO_SERVER_RUNTIME,
} from "./authority-patterns.mjs";

import {
  CHARACTER_HEADSHOT_CANDIDATE_VERSION,
  CHARACTER_HEADSHOT_EVIDENCE_EPOCH,
  CHARACTER_HEADSHOT_FIXED_PROMPT,
  CHARACTER_HEADSHOT_FIXED_PROMPT_SHA256,
  CHARACTER_HEADSHOT_FIXED_SEED,
  CHARACTER_HEADSHOT_OUTPUT_NAMESPACE,
  CHARACTER_HEADSHOT_RECIPE_ID,
  CHARACTER_HEADSHOT_RECIPE_VERSION,
  CHARACTER_HEADSHOT_RESOURCE_TYPE,
  CHARACTER_HEADSHOT_SCOPE,
  CHARACTER_HEADSHOT_TARGET_VIEW,
  CharacterHeadshotCandidateContractError,
  CharacterManagedReferenceCandidateContractError,
  characterHeadshotAcceptanceProof,
  characterManagedReferenceAcceptanceProof,
  parseCharacterHeadshotAcceptanceProof,
  parseCharacterManagedReferenceAcceptanceProof,
  parseEmptyCharacterManagedReferenceCandidateRequest,
  parseIssueCharacterHeadshotCandidateRequest,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  CHARACTER_SIDE_PROFILE_FIXED_PROMPT,
  CharacterSideProfileCandidateContractError,
  characterSideProfileAcceptanceProof,
  parseCharacterSideProfileAcceptanceProof,
  parseIssueCharacterSideProfileCandidateRequest,
} from "@/lib/projects/character-side-profile-candidate";

const HASHES = Object.freeze({
  candidateSha256: "1".repeat(64),
  exactPromptSha256: CHARACTER_HEADSHOT_FIXED_PROMPT_SHA256,
  intentSha256: "2".repeat(64),
  sourceSnapshotSha256: "3".repeat(64),
  targetSlotSnapshotSha256: "4".repeat(64),
});

const HEADSHOT_CANDIDATE = Object.freeze({
  version: 1,
  id: "00000000-0000-4000-8000-000000000001",
  characterId: "actor-one",
  targetView: "headshot",
  characterRevision: "2026-07-15T12:00:00.000Z",
  recipe: Object.freeze({
    id: CHARACTER_HEADSHOT_RECIPE_ID,
    version: CHARACTER_HEADSHOT_RECIPE_VERSION,
    qualification: "candidate",
    scope: CHARACTER_HEADSHOT_SCOPE,
    promptOrigin: "recipe-authored-candidate",
    promptSubmission: "byte-exact-after-producer-acceptance",
  }),
  package: Object.freeze({
    artifactId: "qwen-image-edit-2511-official-full",
    revisionId: "qwen-image-edit-2511-official-full@sha256:fixture",
    rawSourceSha256: "5".repeat(64),
    sourceGraphSha256: "6".repeat(64),
    modelManifestSha256: "7".repeat(64),
    operationalStatusAtIssue: "sovereign",
  }),
  sourceArtifact: Object.freeze({
    ref: Object.freeze({
      filename: "front.png",
      subfolder: "character-library/actor-one",
      type: "output",
    }),
    artifactId: `sha256:${"8".repeat(64)}`,
    artifactSha256: "8".repeat(64),
    byteLength: 100,
    provenance: "source-upload",
    selectedFrom: Object.freeze({ kind: "managed-view", view: "front" }),
    selectedAt: "2026-07-15T12:00:00.000Z",
  }),
  sourceSnapshotSha256: HASHES.sourceSnapshotSha256,
  targetSlot: Object.freeze({ state: "empty" }),
  targetSlotSnapshotSha256: HASHES.targetSlotSnapshotSha256,
  intent: Object.freeze({
    exactPrompt: CHARACTER_HEADSHOT_FIXED_PROMPT,
    exactPromptSha256: HASHES.exactPromptSha256,
    seed: CHARACTER_HEADSHOT_FIXED_SEED,
  }),
  intentSha256: HASHES.intentSha256,
  issuedAt: "2026-07-15T12:01:00.000Z",
  candidateSha256: HASHES.candidateSha256,
});

test("Headshot-specific exports are exact projections of the closed registry", () => {
  assert.deepEqual(
    {
      version: CHARACTER_HEADSHOT_CANDIDATE_VERSION,
      targetView: CHARACTER_HEADSHOT_TARGET_VIEW,
      recipeId: CHARACTER_HEADSHOT_RECIPE_ID,
      recipeVersion: CHARACTER_HEADSHOT_RECIPE_VERSION,
      resourceType: CHARACTER_HEADSHOT_RESOURCE_TYPE,
      scope: CHARACTER_HEADSHOT_SCOPE,
      evidenceEpoch: CHARACTER_HEADSHOT_EVIDENCE_EPOCH,
      prompt: CHARACTER_HEADSHOT_FIXED_PROMPT,
      promptSha256: CHARACTER_HEADSHOT_FIXED_PROMPT_SHA256,
      seed: CHARACTER_HEADSHOT_FIXED_SEED,
      outputNamespace: CHARACTER_HEADSHOT_OUTPUT_NAMESPACE,
    },
    {
      version: 1,
      targetView: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.targetView,
      recipeId: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.recipe.id,
      recipeVersion: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.recipe.version,
      resourceType: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.resourceType,
      scope: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.scope,
      evidenceEpoch: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.evidenceEpoch,
      prompt: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.exactPrompt,
      promptSha256: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.exactPromptSha256,
      seed: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.seed,
      outputNamespace: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.outputNamespace,
    },
  );
});

test("the shared issue parser accepts only empty bytes or one exact empty object", () => {
  for (const body of ["", "  \n\t", "{}", " { } "]) {
    const value = parseEmptyCharacterManagedReferenceCandidateRequest(body);
    assert.deepEqual(value, {});
    assert.equal(Object.isFrozen(value), true);
  }
  for (const body of ["null", "[]", '""', '{"seed":424242}', '{"prompt":"x"}']) {
    assert.throws(
      () => parseEmptyCharacterManagedReferenceCandidateRequest(body),
      (error) => error instanceof CharacterManagedReferenceCandidateContractError,
    );
  }
});

test("Headshot issue parsing is no-control and preserves a Headshot-specific error surface", () => {
  assert.deepEqual(parseIssueCharacterHeadshotCandidateRequest("{}"), {});
  for (const [body, message] of [
    [null, "The Character Headshot candidate request body must be JSON."],
    ["{", "The Character Headshot candidate request body is not valid JSON."],
    ['{"prompt":"rewrite"}', "The Character Headshot candidate request body must be an empty JSON object."],
  ]) {
    assert.throws(
      () => parseIssueCharacterHeadshotCandidateRequest(body),
      (error) => error instanceof CharacterHeadshotCandidateContractError
        && error.name === "CharacterHeadshotCandidateContractError"
        && error.message === message,
    );
  }
});

test("the generic builder emits one exact frozen hash-only proof", () => {
  const proof = characterManagedReferenceAcceptanceProof(HEADSHOT_CANDIDATE);
  assert.deepEqual(proof, {
    candidateId: HEADSHOT_CANDIDATE.id,
    candidateSha256: HASHES.candidateSha256,
    exactPromptSha256: HASHES.exactPromptSha256,
    intentSha256: HASHES.intentSha256,
    sourceSnapshotSha256: HASHES.sourceSnapshotSha256,
    targetSlotSnapshotSha256: HASHES.targetSlotSnapshotSha256,
    characterRevision: HEADSHOT_CANDIDATE.characterRevision,
  });
  assert.deepEqual(Object.keys(proof), [
    "candidateId",
    "candidateSha256",
    "exactPromptSha256",
    "intentSha256",
    "sourceSnapshotSha256",
    "targetSlotSnapshotSha256",
    "characterRevision",
  ]);
  assert.equal(Object.isFrozen(proof), true);
  assert.equal(JSON.stringify(proof).includes(CHARACTER_HEADSHOT_FIXED_PROMPT), false);
  assert.equal("prompt" in proof, false);
  assert.equal("seed" in proof, false);
  assert.deepEqual(characterHeadshotAcceptanceProof(HEADSHOT_CANDIDATE), proof);
});

test("shared and Headshot proof parsers preserve shape and fail closed", () => {
  const proof = characterHeadshotAcceptanceProof(HEADSHOT_CANDIDATE);
  assert.deepEqual(parseCharacterManagedReferenceAcceptanceProof(proof), proof);
  assert.deepEqual(parseCharacterHeadshotAcceptanceProof(proof), proof);
  assert.equal(Object.isFrozen(parseCharacterHeadshotAcceptanceProof(proof)), true);

  for (const invalid of [
    { ...proof, prompt: CHARACTER_HEADSHOT_FIXED_PROMPT },
    { ...proof, seed: CHARACTER_HEADSHOT_FIXED_SEED },
    { ...proof, candidateId: "candidate" },
    { ...proof, exactPromptSha256: "F".repeat(64) },
    Object.fromEntries(Object.entries(proof).filter(([key]) => key !== "intentSha256")),
    null,
    [],
  ]) {
    assert.equal(parseCharacterManagedReferenceAcceptanceProof(invalid), null);
    assert.equal(parseCharacterHeadshotAcceptanceProof(invalid), null);
  }
});

test("the Side adapter preserves established error identity, copy, and proof bytes", () => {
  for (const [body, message] of [
    [null, "The Character Side candidate request body must be JSON."],
    ["{", "The Character Side candidate request body is not valid JSON."],
    ['{"seed":424242}', "The Character Side candidate request body must be an empty JSON object."],
  ]) {
    assert.throws(
      () => parseIssueCharacterSideProfileCandidateRequest(body),
      (error) => error instanceof CharacterSideProfileCandidateContractError
        && error.name === "CharacterSideProfileCandidateContractError"
        && error.message === message,
    );
  }

  const sideCandidate = {
    ...HEADSHOT_CANDIDATE,
    targetView: "side",
    intent: {
      ...HEADSHOT_CANDIDATE.intent,
      exactPrompt: CHARACTER_SIDE_PROFILE_FIXED_PROMPT,
      exactPromptSha256: "9".repeat(64),
    },
  };
  const generic = characterManagedReferenceAcceptanceProof(sideCandidate);
  const side = characterSideProfileAcceptanceProof(sideCandidate);
  assert.deepEqual(side, generic);
  assert.deepEqual(parseCharacterSideProfileAcceptanceProof(side), generic);
  assert.deepEqual(Object.keys(side), Object.keys(generic));
});

test("the generic contract stays browser-safe and grants no route, storage, or adoption authority", () => {
  const source = readFileSync(
    new URL("../lib/projects/character-managed-reference-candidate.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, NO_SERVER_RUNTIME);
  assert.doesNotMatch(source, /@\/lib\/(?:receipts|server)|sqlite|node:fs/);
  assert.doesNotMatch(source, /prepareEngine|compileWorkflow|queuePrompt|adoptCharacter/);
});
