import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CHARACTER_SIDE_PROFILE_FIXED_PROMPT,
  CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256,
  CHARACTER_SIDE_PROFILE_FIXED_SEED,
  characterSideProfileAcceptanceProof,
  parseCharacterSideProfileAcceptanceProof,
  parseIssueCharacterSideProfileCandidateRequest,
} from "@/lib/projects/character-side-profile-candidate";
import {
  createCharacterSideProfileCandidate,
  createCharacterSideProfileCandidateAcceptance,
  parseStoredCharacterSideProfileAcceptanceJson,
  parseStoredCharacterSideProfileCandidateJson,
} from "@/lib/projects/character-side-profile-candidate-record";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  qwenImageEdit2511ManagedReferencePackage,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const sourceBytes = Buffer.from("exact selected front source bytes");
const sourceHash = hash(sourceBytes);
const bodyBytes = Buffer.from("exact managed full body bytes");
const bodyHash = hash(bodyBytes);

/*
 * Registry 13 (2026-09-05): the live Side (v6) is SINGLE-INPUT. It takes the
 * selected identity Source Artifact alone and carries no wardrobe authority;
 * the adopted Full Body handed in as Image 2 under v5 made Qwen copy its
 * front-facing pose. Registry 14 (same day) kept that shape as v7 and moved
 * only the source rule. Registry 15 (same day, third time) is v8: the Side
 * declares a 1216x1632 canvas, and a canvas needs the PROJECT-KEYFRAME fork
 * (an EmptySD3LatentImage at the declared size on the same conditioning and
 * sampler path, the same weights), so the live Side no longer binds the
 * official-full package. The shared fixture below has no supporting artifact
 * and binds whatever the adapter answers for the LIVE Recipe, so a Recipe
 * moved to another package moves it without a retyped hash; the id itself is
 * pinned to the fork's own constant in the evidence test, because the move
 * is the fact. The wardrobe artifact v5 required survives only as the thing
 * the live Side must now refuse, in the shape v5's own rule still names.
 */
const sourceArtifact = Object.freeze({
  ref: Object.freeze({
    filename: "upload-front.png",
    subfolder: "character-library/actor-one",
    type: "output",
  }),
  artifactId: `sha256:${sourceHash}`,
  artifactSha256: sourceHash,
  byteLength: sourceBytes.byteLength,
  provenance: "source-upload",
  selectedFrom: Object.freeze({ kind: "managed-view", view: "front" }),
  selectedAt: "2026-07-14T14:00:00.000Z",
});

const retiredWardrobeRule = CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5.supportingSourceRules[0];
const retiredWardrobeArtifact = Object.freeze({
  role: retiredWardrobeRule.role,
  managedView: retiredWardrobeRule.managedView,
  purpose: retiredWardrobeRule.purpose,
  ref: Object.freeze({
    filename: "full-body.png",
    subfolder: "character-library/actor-one",
    type: "output",
  }),
  artifactId: `sha256:${bodyHash}`,
  artifactSha256: bodyHash,
  byteLength: bodyBytes.byteLength,
});

const livePackage = qwenImageEdit2511ManagedReferencePackage(
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
);
const packageEvidence = Object.freeze({
  artifactId: livePackage.packageId,
  revisionId: livePackage.packageRevision,
  rawSourceSha256: livePackage.rawSourceSha256,
  sourceGraphSha256: livePackage.sourceGraphSha256,
  modelManifestSha256: livePackage.modelManifestSha256,
  operationalStatusAtIssue: "unverified",
});

function candidate(overrides = {}) {
  return createCharacterSideProfileCandidate({
    id: randomUUID(),
    issuedAt: "2026-07-14T14:01:00.000Z",
    characterId: "actor-one",
    characterRevision: "2026-07-14T14:00:00.000Z",
    sourceArtifact,
    targetSlot: Object.freeze({ state: "empty" }),
    packageEvidence,
    ...overrides,
  });
}

test("the fixed prompt hash and seed are exact public Recipe facts", () => {
  assert.equal(hash(CHARACTER_SIDE_PROFILE_FIXED_PROMPT), CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256);
  assert.equal(CHARACTER_SIDE_PROFILE_FIXED_SEED, 424242);
});

test("candidate issue accepts only an exact empty command", () => {
  for (const body of ["", "  \n\t", "{}", " { } "]) {
    assert.deepEqual(parseIssueCharacterSideProfileCandidateRequest(body), {});
  }
  for (const body of ["null", "[]", '""', "{", '{"seed":424242}', '{"prompt":"x"}']) {
    assert.throws(
      () => parseIssueCharacterSideProfileCandidateRequest(body),
      /Character Side candidate request body/i,
      body,
    );
  }
});

test("candidate evidence binds the exact Qwen graph, model manifest, source, target, prompt, and seed", () => {
  const sideBytes = Buffer.from("current side bytes");
  const sideHash = hash(sideBytes);
  const value = candidate({
    targetSlot: {
      state: "present",
      ref: {
        filename: "current-side.png",
        subfolder: "character-library/actor-one",
        type: "output",
      },
      artifactId: `sha256:${sideHash}`,
      artifactSha256: sideHash,
      byteLength: sideBytes.byteLength,
    },
  });

  assert.equal(value.targetView, "side");
  assert.equal(value.recipe.version, "8");
  assert.equal(value.recipe.qualification, "candidate");
  assert.equal(value.recipe.promptOrigin, "recipe-authored-candidate");
  assert.equal(value.recipe.promptSubmission, "byte-exact-after-producer-acceptance");
  assert.deepEqual(value.package, packageEvidence);
  // Registry 15: the live Side declares the canvas, so it runs on the
  // project-keyframe fork. The id is a real pin (the fork's constant, and NOT
  // official-full's, which is where the Side ran until registry 14), and the
  // fork loads the same weights: its manifest is byte-identical to
  // official-full's, which is why a canvas costs no new model.
  assert.deepEqual(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.canvas, { width: 1216, height: 1632 });
  assert.equal(value.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.notEqual(value.package.artifactId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.equal(value.package.modelManifestSha256, QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256);
  assert.deepEqual(value.sourceArtifact, sourceArtifact);
  // Single-input since registry 13 (v6), kept by v7 and v8: the record carries
  // no supporting artifacts at all, not an empty list, and that is the
  // fifteen-key shape the ledger admits.
  assert.equal(Object.hasOwn(value, "supportingArtifacts"), false);
  assert.equal(Object.keys(value).length, 15);
  assert.equal(value.targetSlot.state, "present");
  assert.equal(value.intent.exactPrompt, CHARACTER_SIDE_PROFILE_FIXED_PROMPT);
  assert.equal(value.intent.exactPromptSha256, CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256);
  assert.equal(value.intent.seed, CHARACTER_SIDE_PROFILE_FIXED_SEED);
  assert.match(value.sourceSnapshotSha256, /^[0-9a-f]{64}$/);
  assert.match(value.targetSlotSnapshotSha256, /^[0-9a-f]{64}$/);
  assert.match(value.intentSha256, /^[0-9a-f]{64}$/);
  assert.match(value.candidateSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(parseStoredCharacterSideProfileCandidateJson(JSON.stringify(value)), value);
});

test("the live Side is single-input and refuses the wardrobe artifact v5 required", () => {
  // Same source, same live (project-keyframe) package, same target: the
  // supporting artifact is the only difference, so the refusal can come from
  // nothing else.
  assert.throws(
    () => candidate({ supportingArtifacts: [retiredWardrobeArtifact] }),
    {
      name: "CharacterSideProfileEvidenceIntegrityError",
      message: /candidate input is malformed or outside the fixed Recipe/,
    },
  );
  assert.equal(Object.hasOwn(candidate(), "supportingArtifacts"), false);
});

test("stored candidate parsing rejects every material mutation", () => {
  const value = candidate();
  const mutations = [
    (copy) => { copy.intent.exactPrompt = "silent rewrite"; },
    (copy) => { copy.intent.seed = 7; },
    (copy) => { copy.package.operationalStatusAtIssue = "sovereign"; },
    (copy) => { copy.package.modelManifestSha256 = "f".repeat(64); },
    // Registry 15: a v8 record claiming the official-full package, the one the
    // Side ran on until registry 14, is outside the Recipe; the canvas needs the fork.
    (copy) => { copy.package.artifactId = QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID; },
    (copy) => { copy.sourceArtifact.selectedFrom.view = "headshot"; },
    (copy) => { copy.sourceArtifact.artifactSha256 = "e".repeat(64); },
    // A v8 record that grows v5's wardrobe key, filled or empty, is outside the Recipe.
    (copy) => { copy.supportingArtifacts = [structuredClone(retiredWardrobeArtifact)]; },
    (copy) => { copy.supportingArtifacts = []; },
    (copy) => { copy.targetSlot = {}; },
    (copy) => { copy.candidateSha256 = "d".repeat(64); },
    (copy) => { copy.unexpected = true; },
  ];
  for (const mutate of mutations) {
    const copy = structuredClone(value);
    mutate(copy);
    assert.equal(
      parseStoredCharacterSideProfileCandidateJson(JSON.stringify(copy)),
      null,
    );
  }
});

test("producer acceptance is prompt-free, exact, hash-bound, and parseable", () => {
  const value = candidate();
  const proof = characterSideProfileAcceptanceProof(value);
  assert.deepEqual(Object.keys(proof).sort(), [
    "candidateId",
    "candidateSha256",
    "characterRevision",
    "exactPromptSha256",
    "intentSha256",
    "sourceSnapshotSha256",
    "targetSlotSnapshotSha256",
  ]);
  assert.equal(JSON.stringify(proof).includes(CHARACTER_SIDE_PROFILE_FIXED_PROMPT), false);
  assert.deepEqual(parseCharacterSideProfileAcceptanceProof(proof), proof);

  const acceptance = createCharacterSideProfileCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-14T14:02:00.000Z",
    candidate: value,
    proof,
  });
  assert.equal(acceptance.kind, "producer-input-acceptance");
  assert.equal(Object.hasOwn(acceptance, "exactPrompt"), false);
  assert.equal(JSON.stringify(acceptance).includes(CHARACTER_SIDE_PROFILE_FIXED_PROMPT), false);
  assert.deepEqual(
    parseStoredCharacterSideProfileAcceptanceJson(JSON.stringify(acceptance)),
    acceptance,
  );
});

test("acceptance parser rejects prompt text, unknown keys, missing hashes, and malformed ids", () => {
  const value = candidate();
  const proof = characterSideProfileAcceptanceProof(value);
  for (const invalid of [
    { ...proof, prompt: CHARACTER_SIDE_PROFILE_FIXED_PROMPT },
    { ...proof, seed: 424242 },
    { ...proof, unknown: true },
    { ...proof, candidateId: "candidate" },
    { ...proof, candidateSha256: "F".repeat(64) },
    Object.fromEntries(Object.entries(proof).filter(([key]) => key !== "intentSha256")),
    null,
    [],
  ]) {
    assert.equal(parseCharacterSideProfileAcceptanceProof(invalid), null);
  }
});
