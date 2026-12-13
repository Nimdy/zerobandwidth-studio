import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
  QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_SHA256,
  qwenImageEdit2511ManagedReferencePackage,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import {
  CHARACTER_HEADSHOT_FIXED_PROMPT,
  CHARACTER_HEADSHOT_FIXED_PROMPT_SHA256,
  characterHeadshotAcceptanceProof,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  CharacterHeadshotEvidenceIntegrityError,
  CharacterManagedReferenceEvidenceIntegrityError,
  characterHeadshotAcceptanceSha256,
  characterHeadshotCandidateSha256,
  characterHeadshotProofMatchesCandidate,
  characterHeadshotSourceSnapshotSha256,
  characterHeadshotTargetSlotSnapshotSha256,
  createCharacterHeadshotCandidate,
  createCharacterHeadshotCandidateAcceptance,
  createCharacterManagedReferenceCandidate,
  createCharacterManagedReferenceCandidateAcceptance,
  parseStoredCharacterManagedReferenceCandidate,
  parseStoredCharacterHeadshotAcceptanceJson,
  parseStoredCharacterHeadshotCandidate,
  parseStoredCharacterHeadshotCandidateAcceptance,
  parseStoredCharacterHeadshotCandidateJson,
  registeredCharacterManagedReferenceCandidateJsonIsValid,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7,
  CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
  assertCharacterManagedReferenceRecipeIdentity,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  CharacterSideProfileEvidenceIntegrityError,
  createCharacterSideProfileCandidate,
  createCharacterSideProfileCandidateAcceptance,
  parseStoredCharacterSideProfileCandidate,
} from "@/lib/projects/character-side-profile-candidate-record";
import {
  CHARACTER_SIDE_PROFILE_FIXED_PROMPT,
  CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256,
  characterSideProfileAcceptanceProof,
} from "@/lib/projects/character-side-profile-candidate";

const SOURCE_SHA = "a".repeat(64);
const TARGET_SHA = "b".repeat(64);
const CANDIDATE_ID = "00000000-0000-4000-8000-000000000001";
const ACCEPTANCE_ID = "00000000-0000-4000-8000-000000000002";

/**
 * The package evidence a LIVE single-input Recipe binds, read off the adapter
 * from the live Headshot's own definition (registry 15, 2026-09-05): every
 * live view declares the 1216x1632 canvas, and a canvas with no supporting
 * authorities resolves to the project-keyframe fork, whose model manifest is
 * byte-identical to official-full's. Derived, not written out, so this fixture
 * follows the adapter; the first test pins the id against the fork's own
 * constant, which is the fact worth pinning.
 */
const LIVE_PACKAGE = qwenImageEdit2511ManagedReferencePackage(
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
);
const PACKAGE_EVIDENCE = {
  artifactId: LIVE_PACKAGE.packageId,
  revisionId: LIVE_PACKAGE.packageRevision,
  rawSourceSha256: LIVE_PACKAGE.rawSourceSha256,
  sourceGraphSha256: LIVE_PACKAGE.sourceGraphSha256,
  modelManifestSha256: LIVE_PACKAGE.modelManifestSha256,
  operationalStatusAtIssue: "sovereign",
};

/**
 * The official-full package the RETIRED single-input versions bound (Headshot
 * v1/v2, ¾ v1/v2, Full Body v4/v5, Side v6/v7, Back v7/v8): Image 1 as the
 * sampler latent, no declared canvas. Kept as literals on purpose: a stored
 * record from before registry 15 still reads under its own version, and these
 * are the bytes it carries.
 */
const OFFICIAL_FULL_PACKAGE_EVIDENCE = {
  artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
  sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
  modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  operationalStatusAtIssue: "sovereign",
};

function sourceArtifact() {
  return {
    ref: {
      filename: "front.png",
      subfolder: "character-library/actor-one",
      type: "output",
    },
    artifactId: `sha256:${SOURCE_SHA}`,
    artifactSha256: SOURCE_SHA,
    byteLength: 123,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-15T12:00:00.000Z",
  };
}

/**
 * The adopted Full Body selected as the identity source (registry 14,
 * 2026-09-05). Same bytes as `sourceArtifact()` on purpose: the only thing
 * that differs is the managed view it was selected from, so an issue or a
 * refusal below is attributable to the Recipe's source rule and nothing else.
 */
function bodySourceArtifact() {
  const source = sourceArtifact();
  source.ref.filename = "full-body.png";
  source.selectedFrom.view = "body";
  return source;
}

function targetSlot(filename = "headshot.png") {
  return {
    state: "present",
    ref: {
      filename,
      subfolder: "character-library/actor-one",
      type: "output",
    },
    artifactId: `sha256:${TARGET_SHA}`,
    artifactSha256: TARGET_SHA,
    byteLength: 456,
  };
}

function headshotInput(overrides = {}) {
  return {
    id: CANDIDATE_ID,
    issuedAt: "2026-07-15T12:01:00.000Z",
    characterId: "actor-one",
    characterRevision: "2026-07-15T12:00:00.000Z",
    sourceArtifact: sourceArtifact(),
    targetSlot: targetSlot(),
    packageEvidence: { ...PACKAGE_EVIDENCE },
    ...overrides,
  };
}

/*
 * REGISTRY 13 (2026-09-05) made the live Side a SINGLE-INPUT Recipe on the
 * single-reference package, the same input shape as the Headshot: the selected
 * identity Source Artifact, no wardrobe artifact, no second image. Measured
 * three times on a being of light (runs fc1eed32, 575a060e, 1f02f608): a
 * front-facing Full Body handed in as Image 2 was a pose Qwen copied, so the
 * Side turned only the head and the Back did not turn; the single-input Full
 * Body v5 built the whole body correctly. REGISTRY 14 (2026-09-05, Side v7 and
 * Back v8) kept that shape and widened the SOURCE: the adopted Full Body may
 * be the selected identity source beside the headshot and the front, because
 * from a headshot alone the single-input Side invented the body in its own
 * style (run a096479a), and the adopted Full Body is the picture that has the
 * look. This fixture's source stays the Front; `bodySourceArtifact()` above
 * is the Full Body selection. REGISTRY 15 (2026-09-05, Side v8 and Back v9,
 * every other view bumped once) changed the PACKAGE and nothing else: a
 * declared 1216x1632 canvas moves the single-input views onto the
 * project-keyframe fork, so `headshotInput()` carries `PACKAGE_EVIDENCE` (the
 * fork) and a retired single-input fixture below passes
 * `OFFICIAL_FULL_PACKAGE_EVIDENCE` by hand. Until registry 12 this fixture
 * carried a wardrobe artifact and the two-reference package; that shape lives
 * on under the RETIRED Side v5 (`retiredSideV5Input` below) for the history
 * tests only.
 */
function sideInput(overrides = {}) {
  return {
    ...headshotInput(),
    ...overrides,
  };
}

/** The two-input shape of the retired Side v5: one wardrobe artifact on the two-reference package. */
function retiredSideV5Input(overrides = {}) {
  const bodySha256 = "c".repeat(64);
  return {
    ...headshotInput(),
    supportingArtifacts: [{
      role: "wardrobe-image",
      managedView: "body",
      purpose: "side-full-body-wardrobe-and-silhouette-authority",
      ref: {
        filename: "full-body.png",
        subfolder: "character-library/actor-one",
        type: "output",
      },
      artifactId: `sha256:${bodySha256}`,
      artifactSha256: bodySha256,
      byteLength: 789,
    }],
    packageEvidence: {
      artifactId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
      revisionId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
      modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
      operationalStatusAtIssue: "sovereign",
    },
    ...overrides,
  };
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true);
  for (const nested of Object.values(value)) assertDeepFrozen(nested, seen);
}

test("Headshot creation pins exact Qwen evidence, Front authority, target snapshot, prompt, and hashes", () => {
  const candidate = createCharacterHeadshotCandidate(headshotInput());

  assert.deepEqual(Object.keys(candidate), [
    "version",
    "id",
    "characterId",
    "targetView",
    "characterRevision",
    "recipe",
    "package",
    "sourceArtifact",
    "sourceSnapshotSha256",
    "targetSlot",
    "targetSlotSnapshotSha256",
    "intent",
    "intentSha256",
    "issuedAt",
    "candidateSha256",
  ]);
  assert.equal(candidate.targetView, "headshot");
  assert.deepEqual(candidate.recipe, {
    id: "character-headshot",
    version: "3",
    qualification: "candidate",
    scope: "qwen-character-headshot",
    promptOrigin: "recipe-authored-candidate",
    promptSubmission: "byte-exact-after-producer-acceptance",
  });
  assert.deepEqual(candidate.package, PACKAGE_EVIDENCE);
  // REGISTRY 15 (2026-09-05): the live views run on the project-keyframe fork
  // (a declared 1216x1632 canvas, an explicit latent), no longer on
  // official-full, which sized the output from Image 1's bucket. The fork's
  // own constant is the pin; the fixture above only follows the adapter.
  assert.equal(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.notEqual(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.equal(candidate.package.modelManifestSha256, QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256);
  assert.equal(candidate.sourceArtifact.selectedFrom.view, "front");
  // Registry 12 (Headshot v2) composes the prompt from the character's own
  // description, so the intent carries a fourth key. This fixture has no
  // description: the intent records `subjectDescription: null`, binds the
  // Recipe's exact prompt verbatim, and its hash is the Recipe's own.
  assert.deepEqual(candidate.intent, {
    exactPrompt: CHARACTER_HEADSHOT_FIXED_PROMPT,
    exactPromptSha256: CHARACTER_HEADSHOT_FIXED_PROMPT_SHA256,
    seed: 424242,
    subjectDescription: null,
  });
  assert.equal(
    candidate.sourceSnapshotSha256,
    "e0395b284b57af1f8b5c8d29b9b7511e823fc0f0d080fe1694d01214496e6abc",
  );
  assert.equal(
    candidate.targetSlotSnapshotSha256,
    "139b9fed19390db0394b3bb1d83af2cbbcf610bf0fb76db1c5f387c9544a86a9",
  );
  // Moved 2026-09-05 by registry 12 (Headshot v1 -> v2): a new prompt and the
  // `subjectDescription` key both live inside the intent, so the intent digest
  // and the candidate digest that covers it move by construction. The source
  // and target snapshots above are UNCHANGED, which is the useful signal: the
  // Front authority and the target slot did not move, only the authored intent.
  // UNCHANGED by registry 15 (Headshot v2 -> v3), which is the useful signal
  // there: the intent is the prompt, its digest, the seed and the description,
  // and v3 moved none of them; it declared a canvas and changed the package.
  assert.equal(
    candidate.intentSha256,
    "b38cc6d1ce820d67d859a871e35c66df4760ed7963d92ba90b43c2ea0c4b4aeb",
  );
  // Moved 2026-09-05 by registry 15 (Headshot v2 -> v3): the Recipe version
  // and the package evidence are both candidate material, and both moved
  // (official-full -> project-keyframe fork, canvas 1216x1632), over an
  // unchanged source, target and intent. The value is the record's own
  // stable-JSON digest, recomputed below by the hash-helper test.
  assert.equal(
    candidate.candidateSha256,
    "7dfd1abe987cba14f3c3c0bec4871d6a9159794a60fb4c4b24c241d59ecaec0c",
  );
  assertDeepFrozen(candidate);
});

test("retired Back v1 through v3 and v6 through v8 evidence remain parseable while current Back resolves to v9", () => {
  const retiredBack = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-back",
    version: "1",
  });
  const bodySha256 = "d".repeat(64);
  const candidate = createCharacterManagedReferenceCandidate(retiredBack, {
    ...headshotInput(),
    targetSlot: targetSlot("back.png"),
    supportingArtifacts: [{
      role: "wardrobe-image",
      managedView: "body",
      purpose: "back-full-body-wardrobe-and-silhouette-authority",
      ref: {
        filename: "full-body.png",
        subfolder: "character-library/actor-one",
        type: "output",
      },
      artifactId: `sha256:${bodySha256}`,
      artifactSha256: bodySha256,
      byteLength: 789,
    }],
    packageEvidence: {
      artifactId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
      revisionId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
      modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  const json = JSON.stringify(candidate);

  assert.equal(candidate.recipe.version, "1");
  assert.equal(
    parseStoredCharacterManagedReferenceCandidate(retiredBack, candidate)
      ?.candidateSha256,
    candidate.candidateSha256,
  );
  assert.equal(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
      candidate,
    ),
    null,
  );
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(json), true);

  const retiredBackV2 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-back",
    version: "2",
  });
  const backSha256 = "e".repeat(64);
  const candidateV2 = createCharacterManagedReferenceCandidate(retiredBackV2, {
    ...headshotInput(),
    targetSlot: targetSlot("back-v2.png"),
    supportingArtifacts: [{
      role: "wardrobe-image",
      managedView: "back",
      purpose: "rear-view-pose-wardrobe-silhouette-and-orientation-authority",
      ref: {
        filename: "back.png",
        subfolder: "character-library/actor-one",
        type: "output",
      },
      artifactId: `sha256:${backSha256}`,
      artifactSha256: backSha256,
      byteLength: 890,
    }],
    packageEvidence: {
      artifactId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
      revisionId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
      modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  assert.equal(
    parseStoredCharacterManagedReferenceCandidate(retiredBackV2, candidateV2)
      ?.candidateSha256,
    candidateV2.candidateSha256,
  );
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(candidateV2),
  ), true);

  const wardrobeSha256 = "f".repeat(64);
  const retiredBackV3 = assertCharacterManagedReferenceRecipeIdentity({
    id: "character-back",
    version: "3",
  });
  const candidateV3 = createCharacterManagedReferenceCandidate(
    retiredBackV3,
    {
      ...headshotInput(),
      targetSlot: targetSlot("back-v3.png"),
      supportingArtifacts: [
        {
          role: "rear-view-image",
          managedView: "back",
          purpose: "rear-view-pose-and-orientation-authority",
          ref: {
            filename: "back.png",
            subfolder: "character-library/actor-one",
            type: "output",
          },
          artifactId: `sha256:${backSha256}`,
          artifactSha256: backSha256,
          byteLength: 890,
        },
        {
          role: "wardrobe-image",
          managedView: "body",
          purpose: "full-body-wardrobe-footwear-and-silhouette-authority",
          ref: {
            filename: "full-body.png",
            subfolder: "character-library/actor-one",
            type: "output",
          },
          artifactId: `sha256:${wardrobeSha256}`,
          artifactSha256: wardrobeSha256,
          byteLength: 980,
        },
      ],
      packageEvidence: {
        artifactId: QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_ID,
        revisionId: QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_REVISION,
        rawSourceSha256: QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_SHA256,
        sourceGraphSha256:
          QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_SOURCE_GRAPH_SHA256,
        modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
        operationalStatusAtIssue: "sovereign",
      },
    },
  );
  assert.equal(candidateV3.recipe.version, "3");
  assert.equal(candidateV3.supportingArtifacts.length, 2);
  assert.equal(candidateV3.package.artifactId,
    QWEN_IMAGE_EDIT_2511_THREE_REFERENCE_PACKAGE_ID);
  assert.equal(
    parseStoredCharacterManagedReferenceCandidate(retiredBackV3, candidateV3)
      ?.candidateSha256,
    candidateV3.candidateSha256,
  );
  assert.equal(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
      candidateV3,
    ),
    null,
  );

  // Back v6 was the last two-input Back (registry 12): one wardrobe artifact
  // on the two-reference package. Registry 13 (2026-09-05) retired it into the
  // history catalog, so this fixture is bound to the RETIRED constant on
  // purpose: its stored evidence still parses under its own definition at 16
  // keys, the registered-JSON validator still admits it, and the live v9
  // refuses it.
  const candidateV6 = createCharacterManagedReferenceCandidate(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6,
    {
      ...headshotInput(),
      targetSlot: targetSlot("back-v6.png"),
      supportingArtifacts: [candidateV3.supportingArtifacts[1]],
      packageEvidence: {
        artifactId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
        revisionId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
        rawSourceSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
        sourceGraphSha256:
          QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
        modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
        operationalStatusAtIssue: "sovereign",
      },
    },
  );
  assert.equal(candidateV6.recipe.version, "6");
  assert.equal(candidateV6.supportingArtifacts.length, 1);
  assert.equal(Object.keys(candidateV6).length, 16);
  assert.equal(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6,
      candidateV6,
    )?.candidateSha256,
    candidateV6.candidateSha256,
  );
  assert.equal(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
      candidateV6,
    ),
    null,
  );
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(candidateV6),
  ), true);

  // REGISTRY 13 (2026-09-05) made the Back SINGLE-INPUT (v7) on the
  // single-reference package: the identity Source Artifact alone, the body
  // continued from the words. Measured on run 1f02f608, a front-facing Full
  // Body handed in as Image 2 was a pose Qwen copied and the Back did not
  // turn. Registry 14 (2026-09-05) retired v7 into the history catalog, so
  // this fixture is bound to the RETIRED constant on purpose: 15 top-level
  // keys and no `supportingArtifacts` key, it still round-trips under its own
  // definition, the registered-JSON validator still admits it, and the live
  // v9 and the retired v6 and v8 all refuse it. Its package is official-full,
  // the one every single-input version bound before registry 15.
  const candidateV7 = createCharacterManagedReferenceCandidate(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
    {
      ...headshotInput(),
      targetSlot: targetSlot("back-v7.png"),
      packageEvidence: { ...OFFICIAL_FULL_PACKAGE_EVIDENCE },
    },
  );
  assert.equal(candidateV7.recipe.version, "7");
  assert.equal(Object.hasOwn(candidateV7, "supportingArtifacts"), false);
  assert.equal(Object.keys(candidateV7).length, 15);
  assert.deepEqual(candidateV7.package, OFFICIAL_FULL_PACKAGE_EVIDENCE);
  assert.deepEqual(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
      structuredClone(candidateV7),
    ),
    candidateV7,
  );
  for (const definition of [
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6,
  ]) {
    assert.equal(
      parseStoredCharacterManagedReferenceCandidate(definition, candidateV7),
      null,
    );
  }
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(candidateV7),
  ), true);

  // REGISTRY 14 (2026-09-05): Back v8, the same single-input Recipe as v7
  // (same prompt, same artifacts, same questions) under a TURN source rule:
  // the adopted Full Body may be the selected identity source beside the
  // headshot and the front. Registry 15 (2026-09-05) retired v8 into the
  // history catalog, so this fixture is bound to the RETIRED constant on
  // purpose: official-full evidence, 15 top-level keys and no
  // `supportingArtifacts` key, it still round-trips under its own definition,
  // the registered-JSON validator still admits it, and the live v9 and the
  // retired v7 and v6 all refuse it.
  const candidateV8 = createCharacterManagedReferenceCandidate(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
    {
      ...headshotInput(),
      targetSlot: targetSlot("back-v8.png"),
      packageEvidence: { ...OFFICIAL_FULL_PACKAGE_EVIDENCE },
    },
  );
  assert.equal(candidateV8.recipe.version, "8");
  assert.equal(Object.hasOwn(candidateV8, "supportingArtifacts"), false);
  assert.equal(Object.keys(candidateV8).length, 15);
  assert.deepEqual(candidateV8.package, OFFICIAL_FULL_PACKAGE_EVIDENCE);
  assert.deepEqual(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
      structuredClone(candidateV8),
    ),
    candidateV8,
  );
  for (const definition of [
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6,
  ]) {
    assert.equal(
      parseStoredCharacterManagedReferenceCandidate(definition, candidateV8),
      null,
    );
  }
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(candidateV8),
  ), true);

  // REGISTRY 15 (2026-09-05): the live Back is v9, the same single-input turn
  // Recipe as v8 (same prompt, same seed, same source rule) with a declared
  // 1216x1632 canvas, which moves it onto the project-keyframe fork. The
  // package evidence is what changed and what decides: the live v9 issues on
  // the fork and refuses official-full; the retired v8 issues on official-full
  // and refuses the fork; each parser refuses the other's record. 15 top-level
  // keys and no `supportingArtifacts` key; the sqlite trigger counts 15 or 16
  // and leaves which to the version-aware validator.
  const candidateV9 = createCharacterManagedReferenceCandidate(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
    {
      ...headshotInput(),
      targetSlot: targetSlot("back-v9.png"),
    },
  );
  assert.equal(candidateV9.recipe.version, "9");
  assert.equal(Object.hasOwn(candidateV9, "supportingArtifacts"), false);
  assert.equal(Object.keys(candidateV9).length, 15);
  assert.deepEqual(candidateV9.package, PACKAGE_EVIDENCE);
  assert.equal(candidateV9.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.deepEqual(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
      structuredClone(candidateV9),
    ),
    candidateV9,
  );
  for (const definition of [
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6,
  ]) {
    assert.equal(
      parseStoredCharacterManagedReferenceCandidate(definition, candidateV9),
      null,
    );
  }
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(candidateV9),
  ), true);
  // The same input, the other version's package: refused on both sides, so
  // the package evidence is proven to be what keeps v8 and v9 apart.
  for (const [definition, packageEvidence] of [
    [CHARACTER_BACK_MANAGED_REFERENCE_RECIPE, { ...OFFICIAL_FULL_PACKAGE_EVIDENCE }],
    [CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8, { ...PACKAGE_EVIDENCE }],
  ]) {
    assert.throws(
      () => createCharacterManagedReferenceCandidate(definition, {
        ...headshotInput(),
        targetSlot: targetSlot("back-v9.png"),
        packageEvidence,
      }),
      (error) => error instanceof CharacterManagedReferenceEvidenceIntegrityError
        && error.message
          === "Character Back candidate input is malformed or outside the fixed Recipe.",
    );
  }
  // The Full Body as the source (registry 14, kept by 15): the live Back
  // issues from it, the record round-trips with `selectedFrom.view` "body"
  // over the same target and intent digests as the Front-sourced one (the
  // intent is not source material) and a different source snapshot (the
  // source is), the registered-JSON validator admits it, and the retired
  // single-input v7 (portrait source rule) refuses the same input on ITS OWN
  // package and its parser refuses the record, so the source rule is proven
  // to be what decides there, not the package.
  const bodySourcedBack = createCharacterManagedReferenceCandidate(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
    {
      ...headshotInput(),
      sourceArtifact: bodySourceArtifact(),
      targetSlot: targetSlot("back-v9.png"),
    },
  );
  assert.equal(bodySourcedBack.recipe.version, "9");
  assert.equal(bodySourcedBack.sourceArtifact.selectedFrom.view, "body");
  assert.equal(bodySourcedBack.sourceArtifact.ref.filename, "full-body.png");
  assert.notEqual(bodySourcedBack.sourceSnapshotSha256, candidateV9.sourceSnapshotSha256);
  assert.equal(bodySourcedBack.targetSlotSnapshotSha256, candidateV9.targetSlotSnapshotSha256);
  assert.equal(bodySourcedBack.intentSha256, candidateV9.intentSha256);
  assert.deepEqual(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
      structuredClone(bodySourcedBack),
    ),
    bodySourcedBack,
  );
  for (const definition of [
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
  ]) {
    assert.equal(
      parseStoredCharacterManagedReferenceCandidate(
        definition,
        structuredClone(bodySourcedBack),
      ),
      null,
    );
  }
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(bodySourcedBack),
  ), true);
  assert.throws(
    () => createCharacterManagedReferenceCandidate(
      CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
      {
        ...headshotInput(),
        sourceArtifact: bodySourceArtifact(),
        targetSlot: targetSlot("back-v7.png"),
        packageEvidence: { ...OFFICIAL_FULL_PACKAGE_EVIDENCE },
      },
    ),
    (error) => error instanceof CharacterManagedReferenceEvidenceIntegrityError
      && error.message
        === "Character Back candidate input is malformed or outside the fixed Recipe.",
  );
  // A wardrobe artifact is outside the live Back's fixed Recipe now, on any
  // package (the fork it runs on, the official-full it ran on, the
  // two-reference one the wardrobe artifact belonged to): there is no pose to
  // copy from.
  for (const packageEvidence of [
    { ...PACKAGE_EVIDENCE },
    { ...OFFICIAL_FULL_PACKAGE_EVIDENCE },
    { ...candidateV6.package },
  ]) {
    assert.throws(
      () => createCharacterManagedReferenceCandidate(
        CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
        {
          ...headshotInput(),
          targetSlot: targetSlot("back-v9.png"),
          supportingArtifacts: [candidateV3.supportingArtifacts[1]],
          packageEvidence,
        },
      ),
      (error) => error instanceof CharacterManagedReferenceEvidenceIntegrityError
        && error.message
          === "Character Back candidate input is malformed or outside the fixed Recipe.",
    );
  }
});

test("retired Side v5 two-input evidence remains parseable under its own definition while the live Side v8 refuses it", () => {
  // Side v5 was the last two-input Side (registry 12): one wardrobe artifact
  // on the two-reference package. Registry 13 (2026-09-05) retired it into
  // the history catalog. Bound to the RETIRED constant on purpose: a stored
  // v5 record still round-trips at 16 keys, its digests still pin (these were
  // the live Side adapter's pins until registry 13; the fixture is the same,
  // so the values are the same), the registered-JSON validator still admits
  // it, and the live single-input Side neither parses it nor issues it.
  const candidate = createCharacterManagedReferenceCandidate(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5,
    { ...retiredSideV5Input(), targetSlot: targetSlot("side.png") },
  );
  const acceptance = createCharacterManagedReferenceCandidateAcceptance(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5,
    {
      id: ACCEPTANCE_ID,
      acceptedAt: "2026-07-15T12:02:00.000Z",
      candidate,
      proof: characterSideProfileAcceptanceProof(candidate),
    },
  );
  assert.equal(candidate.recipe.version, "5");
  assert.equal(candidate.supportingArtifacts.length, 1);
  assert.equal(Object.keys(candidate).length, 16);
  assert.equal(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID);
  assert.deepEqual(
    {
      source: candidate.sourceSnapshotSha256,
      target: candidate.targetSlotSnapshotSha256,
      intent: candidate.intentSha256,
      candidate: candidate.candidateSha256,
      acceptance: acceptance.acceptanceSha256,
    },
    {
      // A two-input source snapshot covers the wardrobe artifact too, which is
      // why this `source` differs from the single-input one in the Side
      // adapter test below; `target` is the same slot and the same digest.
      source: "37ddcc97dbbff9323c43cb1f0f69eada6e989cdcdeacff6707c7021a63b0442b",
      target: "fb082019c2c8b89c6d440b29ec2d95306156885054eaf4013031ffa145199a70",
      intent: "85d81edcab6864c990a1d093b34174fbde8e3314e8ddcbd2ec268713e4a4a886",
      candidate: "227da139995387532e4e4c12ebb91de14ed5aaffde31e3563a0406b4bfebe811",
      acceptance: "03adec01184e90e2c41a8e018092e32b0f94f4ba6e626a18d1f798acd4f2ec23",
    },
  );
  assert.deepEqual(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5,
      structuredClone(candidate),
    ),
    candidate,
  );
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(candidate),
  ), true);
  assert.equal(parseStoredCharacterSideProfileCandidate(structuredClone(candidate)), null);
  // The live Side refuses the wardrobe artifact on any package: the
  // two-reference one it no longer compiles on, the official-full one it ran
  // on until registry 15, and the project-keyframe fork it compiles on now.
  // Same Side-named error, same message as any other malformed input.
  for (const packageEvidence of [
    { ...candidate.package },
    { ...OFFICIAL_FULL_PACKAGE_EVIDENCE },
    { ...PACKAGE_EVIDENCE },
  ]) {
    assert.throws(
      () => createCharacterSideProfileCandidate({
        ...retiredSideV5Input(),
        targetSlot: targetSlot("side.png"),
        packageEvidence,
      }),
      (error) => error instanceof CharacterSideProfileEvidenceIntegrityError
        && error.message
          === "Character Side candidate input is malformed or outside the fixed Recipe.",
    );
  }
});

test("Headshot hash helpers agree with the immutable record material", () => {
  const candidate = createCharacterHeadshotCandidate(headshotInput());
  const { candidateSha256, ...candidateMaterial } = candidate;
  assert.equal(characterHeadshotCandidateSha256(candidateMaterial), candidateSha256);
  assert.equal(
    characterHeadshotSourceSnapshotSha256(candidate.sourceArtifact),
    candidate.sourceSnapshotSha256,
  );
  assert.equal(
    characterHeadshotTargetSlotSnapshotSha256(candidate.targetSlot),
    candidate.targetSlotSnapshotSha256,
  );
});

test("Headshot candidate creation and parsing detach caller-owned JSON", () => {
  const input = headshotInput();
  const candidate = createCharacterHeadshotCandidate(input);
  input.sourceArtifact.ref.filename = "mutated-source.png";
  input.sourceArtifact.selectedFrom.view = "headshot";
  input.targetSlot.ref.filename = "mutated-target.png";
  input.packageEvidence.operationalStatusAtIssue = "retired";
  assert.equal(candidate.sourceArtifact.ref.filename, "front.png");
  assert.equal(candidate.sourceArtifact.selectedFrom.view, "front");
  assert.equal(candidate.targetSlot.ref.filename, "headshot.png");
  assert.equal(candidate.package.operationalStatusAtIssue, "sovereign");

  const mutableStored = structuredClone(candidate);
  const parsed = parseStoredCharacterHeadshotCandidate(mutableStored);
  assert.deepEqual(parsed, candidate);
  assert.notEqual(parsed, mutableStored);
  assert.notEqual(parsed.sourceArtifact, mutableStored.sourceArtifact);
  mutableStored.sourceArtifact.ref.filename = "after-parse.png";
  mutableStored.intent.exactPrompt = "after-parse rewrite";
  assert.equal(parsed.sourceArtifact.ref.filename, "front.png");
  assert.equal(parsed.intent.exactPrompt, CHARACTER_HEADSHOT_FIXED_PROMPT);
  assertDeepFrozen(parsed);
});

test("Headshot parsing rejects every material Recipe, package, source, target, and hash mutation", () => {
  const candidate = createCharacterHeadshotCandidate(headshotInput());
  const mutations = [
    (copy) => { copy.targetView = "side"; },
    (copy) => { copy.recipe.id = "character-side-profile"; },
    (copy) => { copy.recipe.scope = "qwen-character-side-profile"; },
    (copy) => { copy.intent.exactPrompt = CHARACTER_SIDE_PROFILE_FIXED_PROMPT; },
    (copy) => { copy.intent.exactPromptSha256 = CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256; },
    (copy) => { copy.intent.seed = 7; },
    // Registry 12: the description is material. A description the composed
    // prompt does not carry, and a 3-key intent on a composing Recipe, are
    // both refused.
    (copy) => { copy.intent.subjectDescription = "a tall being of brass"; },
    (copy) => { delete copy.intent.subjectDescription; },
    (copy) => { copy.package.revisionId = "foreign"; },
    (copy) => { copy.package.modelManifestSha256 = "f".repeat(64); },
    (copy) => { copy.sourceArtifact.selectedFrom.view = "headshot"; },
    (copy) => { copy.sourceArtifact.artifactSha256 = "e".repeat(64); },
    (copy) => { copy.targetSlot.artifactSha256 = "d".repeat(64); },
    (copy) => { copy.candidateSha256 = "c".repeat(64); },
    (copy) => { copy.unexpected = true; },
  ];
  for (const mutate of mutations) {
    const copy = structuredClone(candidate);
    mutate(copy);
    assert.equal(parseStoredCharacterHeadshotCandidate(copy), null);
  }
});

test("Side and Headshot parsers reject each other's evidence", () => {
  // Since registry 13 the Side and the Headshot take the SAME input shape (one
  // identity Source Artifact, the single-reference package), and for this
  // Front-sourced fixture the very same input (registry 14 lets the Side's
  // source be the Full Body too, which the Headshot refuses), so nothing but
  // the evidence itself keeps them apart: target view, Recipe identity, prompt.
  const headshot = createCharacterHeadshotCandidate(headshotInput());
  const side = createCharacterSideProfileCandidate({
    ...sideInput(),
    targetSlot: targetSlot("side.png"),
  });
  assert.equal(parseStoredCharacterHeadshotCandidate(side), null);
  assert.equal(parseStoredCharacterSideProfileCandidate(headshot), null);
});

test("¾ Left preserves exact selected Headshot authority while the Headshot and the retired two-input Side reject it and the live Side's evidence stays apart", () => {
  const headshotSource = sourceArtifact();
  headshotSource.ref.filename = "headshot.png";
  headshotSource.selectedFrom.view = "headshot";
  const input = {
    ...headshotInput(),
    sourceArtifact: headshotSource,
    targetSlot: targetSlot("three-quarter-left.png"),
  };
  const candidate = createCharacterManagedReferenceCandidate(
    CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
    input,
  );

  assert.equal(candidate.targetView, "3q-left");
  assert.equal(candidate.sourceArtifact.selectedFrom.view, "headshot");
  assert.equal(candidate.sourceArtifact.ref.filename, "headshot.png");
  assert.deepEqual(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
      structuredClone(candidate),
    ),
    candidate,
  );
  assert.throws(
    () => createCharacterManagedReferenceCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      input,
    ),
    CharacterManagedReferenceEvidenceIntegrityError,
  );
  // Until registry 12 the Side refused this input for its SHAPE: a two-input
  // Recipe wanted a wardrobe artifact and the two-reference package. That
  // refusal now belongs to the RETIRED Side v5. The live Side v8 (registry
  // 15, 2026-09-05; single-input since 13, the turn source rule since 14) is
  // single-input under a TURN source rule that admits the Headshot and the
  // Front beside the Full Body, so it issues from this very input; what keeps
  // the two apart is the evidence, not the input: the same source and target
  // snapshots, a different target view and intent, and each parser refuses
  // the other's.
  assert.throws(
    () => createCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5,
      input,
    ),
    CharacterManagedReferenceEvidenceIntegrityError,
  );
  const sideCandidate = createCharacterSideProfileCandidate(input);
  assert.equal(sideCandidate.targetView, "side");
  assert.equal(sideCandidate.sourceArtifact.selectedFrom.view, "headshot");
  assert.equal(sideCandidate.sourceSnapshotSha256, candidate.sourceSnapshotSha256);
  assert.equal(sideCandidate.targetSlotSnapshotSha256, candidate.targetSlotSnapshotSha256);
  assert.notEqual(sideCandidate.intentSha256, candidate.intentSha256);
  assert.equal(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
      structuredClone(sideCandidate),
    ),
    null,
  );
  assert.equal(parseStoredCharacterSideProfileCandidate(structuredClone(candidate)), null);
});

test("Full Body v7 binds identity without requiring current Full Body evidence", () => {
  const identity = sourceArtifact();
  identity.ref.filename = "headshot.png";
  identity.selectedFrom.view = "headshot";
  // The package this Recipe binds, read off the adapter from the Full Body's
  // own definition (registry 15): a declared canvas and no supporting
  // authorities is the project-keyframe fork. Until registry 15 this fixture
  // wrote official-full's literals here; that package now belongs to the
  // retired v5 at the end of this test. REGISTRY 16 (2026-09-06) moved the
  // Full Body to v7 (it re-draws from the adopted Full Body, on new words)
  // and retired v6 on the same fork; this headshot-sourced bootstrap did not
  // move.
  const fullBodyPackage = qwenImageEdit2511ManagedReferencePackage(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  );
  const input = {
    ...headshotInput(),
    sourceArtifact: identity,
    supportingArtifacts: [],
    targetSlot: { state: "empty" },
    packageEvidence: {
      artifactId: fullBodyPackage.packageId,
      revisionId: fullBodyPackage.packageRevision,
      rawSourceSha256: fullBodyPackage.rawSourceSha256,
      sourceGraphSha256: fullBodyPackage.sourceGraphSha256,
      modelManifestSha256: fullBodyPackage.modelManifestSha256,
      operationalStatusAtIssue: "sovereign",
    },
  };
  const candidate = createCharacterManagedReferenceCandidate(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
    structuredClone(input),
  );

  assert.equal(candidate.recipe.version, "7");
  assert.equal(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.deepEqual(candidate.package, PACKAGE_EVIDENCE);
  assert.equal(Object.hasOwn(candidate, "supportingArtifacts"), false);
  assert.deepEqual(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
      structuredClone(candidate),
    ),
    candidate,
  );

  for (const mutate of [
    (copy) => { copy.supportingArtifacts = [{ role: "wardrobe-image" }]; },
    (copy) => { copy.package.artifactId = QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID; },
    (copy) => { copy.package.artifactId = QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID; },
    (copy) => { copy.package = { ...OFFICIAL_FULL_PACKAGE_EVIDENCE }; },
    (copy) => { copy.targetSlot.state = "present"; },
    (copy) => { delete copy.sourceArtifact; },
  ]) {
    const copy = structuredClone(candidate);
    mutate(copy);
    assert.equal(
      parseStoredCharacterManagedReferenceCandidate(
        CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
        copy,
      ),
      null,
    );
  }

  // REGISTRY 15 (2026-09-05): the package evidence is checked at issue, before
  // any digest exists to disagree. The live Full Body refuses a consistent,
  // complete official-full evidence block (the package v5 ran on), and the
  // retired v5 issues on it, at version "5", and refuses the fork; so the
  // package, not a digest, is what keeps a v5 record and a fork record apart.
  // REGISTRY 16 (2026-09-06): the retired v6 is v5's words on the fork, so v5
  // and v6 share an intent digest and differ by package alone; the live v7 is
  // new words on the same fork, so v6 and v7 share the package and differ by
  // intent (and version) alone. The source snapshot is the same across all
  // three, and each parser reads its own record and none of the others.
  assert.throws(
    () => createCharacterManagedReferenceCandidate(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
      { ...structuredClone(input), packageEvidence: { ...OFFICIAL_FULL_PACKAGE_EVIDENCE } },
    ),
    (error) => error instanceof CharacterManagedReferenceEvidenceIntegrityError
      && error.message
        === "Character Full Body candidate input is malformed or outside the fixed Recipe.",
  );
  const retiredV5 = createCharacterManagedReferenceCandidate(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5,
    { ...structuredClone(input), packageEvidence: { ...OFFICIAL_FULL_PACKAGE_EVIDENCE } },
  );
  assert.equal(retiredV5.recipe.version, "5");
  assert.equal(retiredV5.package.artifactId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.notEqual(retiredV5.intentSha256, candidate.intentSha256, "v7's words moved the intent");
  assert.equal(retiredV5.sourceSnapshotSha256, candidate.sourceSnapshotSha256);
  assert.notEqual(retiredV5.candidateSha256, candidate.candidateSha256);
  assert.deepEqual(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5,
      structuredClone(retiredV5),
    ),
    retiredV5,
  );
  assert.equal(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
      structuredClone(retiredV5),
    ),
    null,
  );
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(retiredV5),
  ), true);
  assert.throws(
    () => createCharacterManagedReferenceCandidate(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5,
      structuredClone(input),
    ),
    (error) => error instanceof CharacterManagedReferenceEvidenceIntegrityError
      && error.message
        === "Character Full Body candidate input is malformed or outside the fixed Recipe.",
  );
  const retiredV6 = createCharacterManagedReferenceCandidate(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
    structuredClone(input),
  );
  assert.equal(retiredV6.recipe.version, "6");
  assert.equal(retiredV6.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.deepEqual(retiredV6.package, candidate.package, "v6 and v7 share the fork");
  assert.equal(retiredV6.intentSha256, retiredV5.intentSha256, "v6 kept v5's words");
  assert.notEqual(retiredV6.intentSha256, candidate.intentSha256);
  assert.equal(retiredV6.sourceSnapshotSha256, candidate.sourceSnapshotSha256);
  assert.notEqual(retiredV6.candidateSha256, candidate.candidateSha256);
  assert.notEqual(retiredV6.candidateSha256, retiredV5.candidateSha256);
  assert.deepEqual(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
      structuredClone(retiredV6),
    ),
    retiredV6,
  );
  for (const other of [
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5,
  ]) {
    assert.equal(
      parseStoredCharacterManagedReferenceCandidate(other, structuredClone(retiredV6)),
      null,
      `${other.recipe.id}@${other.recipe.version} refuses a v6 record`,
    );
  }
  for (const other of [candidate, retiredV5]) {
    assert.equal(
      parseStoredCharacterManagedReferenceCandidate(
        CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
        structuredClone(other),
      ),
      null,
      `v6 refuses a v${other.recipe.version} record`,
    );
  }
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(retiredV6),
  ), true);
  assert.throws(
    () => createCharacterManagedReferenceCandidate(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
      { ...structuredClone(input), packageEvidence: { ...OFFICIAL_FULL_PACKAGE_EVIDENCE } },
    ),
    (error) => error instanceof CharacterManagedReferenceEvidenceIntegrityError
      && error.message
        === "Character Full Body candidate input is malformed or outside the fixed Recipe.",
    "v6 refuses official-full: the fork is its package",
  );
});

test("Headshot acceptance is prompt-free, cross-linked, detached, and hash-pinned", () => {
  const candidate = createCharacterHeadshotCandidate(headshotInput());
  const proof = characterHeadshotAcceptanceProof(candidate);
  assert.equal(characterHeadshotProofMatchesCandidate(proof, candidate), true);
  const acceptance = createCharacterHeadshotCandidateAcceptance({
    id: ACCEPTANCE_ID,
    acceptedAt: "2026-07-15T12:02:00.000Z",
    candidate,
    proof,
  });
  assert.deepEqual(Object.keys(acceptance), [
    "version",
    "id",
    "kind",
    "candidateId",
    "candidateSha256",
    "characterId",
    "targetView",
    "exactPromptSha256",
    "intentSha256",
    "sourceSnapshotSha256",
    "targetSlotSnapshotSha256",
    "characterRevision",
    "acceptedAt",
    "acceptanceSha256",
  ]);
  assert.equal(acceptance.targetView, "headshot");
  assert.equal(Object.hasOwn(acceptance, "exactPrompt"), false);
  assert.equal(JSON.stringify(acceptance).includes(CHARACTER_HEADSHOT_FIXED_PROMPT), false);
  // Moved 2026-09-05 by registry 12 (Headshot v2): the acceptance names the
  // candidate's digests, and the candidate's intent moved with the version.
  // Moved again 2026-09-05 by registry 15 (Headshot v3): the acceptance names
  // the candidate's digest, and the candidate moved with the version and the
  // package (official-full -> project-keyframe fork) over an unchanged
  // intent, source and target.
  assert.equal(
    acceptance.acceptanceSha256,
    "4657267cf7593bca71749ad532947762673f82e4c24bbd771a69e49634afc6cb",
  );
  const { acceptanceSha256, ...acceptanceMaterial } = acceptance;
  assert.equal(
    characterHeadshotAcceptanceSha256(acceptanceMaterial),
    acceptanceSha256,
  );
  assert.deepEqual(
    parseStoredCharacterHeadshotCandidateAcceptance(structuredClone(acceptance)),
    acceptance,
  );
  assertDeepFrozen(acceptance);
});

test("Headshot acceptance rejects mismatched proof and independent record tampering", () => {
  const candidate = createCharacterHeadshotCandidate(headshotInput());
  const proof = characterHeadshotAcceptanceProof(candidate);
  const mismatched = { ...proof, candidateSha256: "f".repeat(64) };
  assert.equal(characterHeadshotProofMatchesCandidate(mismatched, candidate), false);
  assert.throws(
    () => createCharacterHeadshotCandidateAcceptance({ candidate, proof: mismatched }),
    (error) => error instanceof CharacterHeadshotEvidenceIntegrityError
      && error.message
        === "Character Headshot acceptance does not name the exact immutable candidate.",
  );

  const acceptance = createCharacterHeadshotCandidateAcceptance({
    id: ACCEPTANCE_ID,
    acceptedAt: "2026-07-15T12:02:00.000Z",
    candidate,
    proof,
  });
  for (const invalid of [
    { ...acceptance, targetView: "side" },
    { ...acceptance, exactPromptSha256: "f".repeat(64) },
    { ...acceptance, acceptanceSha256: "e".repeat(64) },
    { ...acceptance, prompt: CHARACTER_HEADSHOT_FIXED_PROMPT },
  ]) {
    assert.equal(parseStoredCharacterHeadshotCandidateAcceptance(invalid), null);
  }
});

test("Headshot JSON helpers parse detached evidence and fail closed on malformed JSON", () => {
  const candidate = createCharacterHeadshotCandidate(headshotInput());
  const acceptance = createCharacterHeadshotCandidateAcceptance({
    id: ACCEPTANCE_ID,
    acceptedAt: "2026-07-15T12:02:00.000Z",
    candidate,
    proof: characterHeadshotAcceptanceProof(candidate),
  });
  assert.deepEqual(
    parseStoredCharacterHeadshotCandidateJson(JSON.stringify(candidate)),
    candidate,
  );
  assert.deepEqual(
    parseStoredCharacterHeadshotAcceptanceJson(JSON.stringify(acceptance)),
    acceptance,
  );
  for (const invalid of ["", "{", "null", "[]"] ) {
    assert.equal(parseStoredCharacterHeadshotCandidateJson(invalid), null);
    assert.equal(parseStoredCharacterHeadshotAcceptanceJson(invalid), null);
  }
});

test("the Side adapter pins v8 single-input hashes, issues from the adopted Full Body, and keeps Side-specific error identity", () => {
  const candidate = createCharacterSideProfileCandidate({
    ...sideInput(),
    targetSlot: targetSlot("side.png"),
  });
  assert.equal(candidate.recipe.version, "8");
  assert.equal(Object.hasOwn(candidate, "supportingArtifacts"), false);
  assert.equal(Object.keys(candidate).length, 15);
  assert.deepEqual(candidate.package, PACKAGE_EVIDENCE);
  assert.equal(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.deepEqual(candidate.intent, {
    exactPrompt: CHARACTER_SIDE_PROFILE_FIXED_PROMPT,
    exactPromptSha256: CHARACTER_SIDE_PROFILE_FIXED_PROMPT_SHA256,
    seed: 424242,
    subjectDescription: null,
  });
  const acceptance = createCharacterSideProfileCandidateAcceptance({
    id: ACCEPTANCE_ID,
    acceptedAt: "2026-07-15T12:02:00.000Z",
    candidate,
    proof: characterSideProfileAcceptanceProof(candidate),
  });
  assert.deepEqual(
    {
      source: candidate.sourceSnapshotSha256,
      target: candidate.targetSlotSnapshotSha256,
      intent: candidate.intentSha256,
      candidate: candidate.candidateSha256,
      acceptance: acceptance.acceptanceSha256,
    },
    {
      // Moved 2026-09-05 by registry 13 (Side v6, SINGLE-INPUT): the wardrobe
      // artifact left the source snapshot, so `source` moved for the first
      // time, to the Headshot's own value in the first test of this file: a
      // single-input snapshot is the Source Artifact alone, and this fixture's
      // is the Headshot's. The retired two-input digest lives on in the Side
      // v5 history test above. Why: measured three times (runs fc1eed32,
      // 575a060e, 1f02f608), a front-facing Full Body handed in as Image 2
      // was a pose Qwen copied; the Side turned only the head.
      source: "e0395b284b57af1f8b5c8d29b9b7511e823fc0f0d080fe1694d01214496e6abc",
      // `target` is UNCHANGED by registry 13 and by registry 14, which is the
      // useful signal: the target slot did not move, only the inputs and the
      // authored clause did.
      target: "fb082019c2c8b89c6d440b29ec2d95306156885054eaf4013031ffa145199a70",
      // Moved 2026-08-19 by Side v3 (profile-angle correction), and again
      // 2026-09-05 by registry 12 (Side v4): a subject-neutral prompt and the
      // `subjectDescription` key, null for this undescribed fixture, both live
      // inside the intent. The intent digest covers the Recipe identity and
      // prompt, so candidate and acceptance move with it by construction.
      // Moved again 2026-09-05 by Side v5 (the enumerable profile geometry back, in
      // subject terms, after v4 turned only the head on run fc1eed32).
      // Moved again 2026-09-05 by registry 13 (Side v6): the prompt speaks of
      // Image 1 only and continues the body from the words; candidate and
      // acceptance follow the intent AND the moved `source` by construction.
      // UNCHANGED by registry 14 (Side v7), which is the useful signal: the
      // intent is the prompt, its digest, the seed and the description, and
      // v7 moved none of them; only the source rule widened, and the source
      // rule is not intent material. UNCHANGED again by registry 15 (Side
      // v8), for the same reason: v8 declared a canvas and changed the
      // package, and neither is intent material.
      intent: "b2fc9ca1330c838a5657e1fb449ee8b4871710092cc5b8b9bdff568b202745a2",
      // Moved 2026-09-05 by registry 14 (Side v7): the Recipe version is
      // candidate material, and the acceptance names the candidate's digest,
      // so both move with the version alone, over an unchanged source, target
      // and intent. Why: from a headshot alone the single-input Side invented
      // the body in its own style (run a096479a); the adopted Full Body is the
      // picture that has the look, so v7 lets the artist select it as the
      // source, and the Side turns that picture.
      // Moved again 2026-09-05 by registry 15 (Side v8): the version and the
      // package evidence are both candidate material and both moved
      // (official-full -> project-keyframe fork, canvas 1216x1632), over the
      // same unchanged source, target and intent. Why: official-full sized
      // the view from Image 1's bucket (~1.05 MP, a face of ~90 px on a
      // full-length figure); the fork takes a declared latent.
      candidate: "c7a9d07ad529429450e2f5f454e4d88b7ac423f0271c72465668299d50500802",
      acceptance: "5bcae3540755b367a034f812eef790ba9f8513e8f6c5c97b24f8ec31d14964ac",
    },
  );
  // REGISTRY 15 (2026-09-05): the retired Side v7 is the same turn Recipe on
  // official-full. Same input, the other version's package: refused on both
  // sides, and v7 issues on its own package at version "7" with the same
  // source, target and intent digests as the live v8 above; so the package
  // evidence is proven to be what keeps v7 and v8 apart, on the Side's
  // generic name.
  for (const [definition, packageEvidence] of [
    [CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7, { ...PACKAGE_EVIDENCE }],
  ]) {
    assert.throws(
      () => createCharacterManagedReferenceCandidate(definition, {
        ...sideInput(),
        targetSlot: targetSlot("side.png"),
        packageEvidence,
      }),
      (error) => error instanceof CharacterManagedReferenceEvidenceIntegrityError
        && error.message
          === "Character Side candidate input is malformed or outside the fixed Recipe.",
    );
  }
  assert.throws(
    () => createCharacterSideProfileCandidate({
      ...sideInput(),
      targetSlot: targetSlot("side.png"),
      packageEvidence: { ...OFFICIAL_FULL_PACKAGE_EVIDENCE },
    }),
    (error) => error instanceof CharacterSideProfileEvidenceIntegrityError
      && error.message
        === "Character Side candidate input is malformed or outside the fixed Recipe.",
  );
  const retiredV7 = createCharacterManagedReferenceCandidate(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7,
    {
      ...sideInput(),
      targetSlot: targetSlot("side.png"),
      packageEvidence: { ...OFFICIAL_FULL_PACKAGE_EVIDENCE },
    },
  );
  assert.equal(retiredV7.recipe.version, "7");
  assert.equal(retiredV7.package.artifactId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.equal(retiredV7.sourceSnapshotSha256, candidate.sourceSnapshotSha256);
  assert.equal(retiredV7.targetSlotSnapshotSha256, candidate.targetSlotSnapshotSha256);
  assert.equal(retiredV7.intentSha256, candidate.intentSha256);
  assert.notEqual(retiredV7.candidateSha256, candidate.candidateSha256);
  assert.equal(parseStoredCharacterSideProfileCandidate(structuredClone(retiredV7)), null);
  assert.deepEqual(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7,
      structuredClone(retiredV7),
    ),
    retiredV7,
  );
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(retiredV7),
  ), true);
  // REGISTRY 14 (2026-09-05): until registry 13 this input was REFUSED here,
  // the Side's source rule being the portrait one (headshot or front). The
  // live Side (v7 then, v8 since registry 15) turns the adopted Full Body:
  // the candidate issues with `selectedFrom.view` "body", the same target
  // and intent digests as the Front-sourced one above and a different source
  // snapshot (the source is material), it round-trips through the Side
  // parser, and the registered-JSON validator admits it.
  const bodySourced = createCharacterSideProfileCandidate({
    ...sideInput(),
    sourceArtifact: bodySourceArtifact(),
    targetSlot: targetSlot("side.png"),
  });
  assert.equal(bodySourced.recipe.version, "8");
  assert.equal(bodySourced.sourceArtifact.selectedFrom.view, "body");
  assert.equal(bodySourced.sourceArtifact.ref.filename, "full-body.png");
  assert.equal(Object.keys(bodySourced).length, 15);
  assert.notEqual(bodySourced.sourceSnapshotSha256, candidate.sourceSnapshotSha256);
  assert.equal(bodySourced.targetSlotSnapshotSha256, candidate.targetSlotSnapshotSha256);
  assert.equal(bodySourced.intentSha256, candidate.intentSha256);
  assert.deepEqual(parseStoredCharacterSideProfileCandidate(structuredClone(bodySourced)), bodySourced);
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(bodySourced),
  ), true);
  // The guard still fires where the rule still forbids it. The retired Side
  // v6 (portrait source rule) refuses the same input on ITS OWN package
  // (official-full, so the package cannot be what refuses) and its parser
  // refuses the live body-sourced record; ¾ Left, the retired Full Body v6
  // and the Headshot refuse a Full Body source from inputs that issue from a
  // Headshot or Front source in the tests above, so the source rule is proven
  // to be what decides, on each Recipe's own name. REGISTRY 16 (2026-09-06):
  // the LIVE Full Body (v7) re-draws from the adopted Full Body, so it left
  // this loop and its control moved to the retired v6, which keeps the
  // portrait rule on the same fork package (so the package cannot be what
  // refuses there either); the live v7 issues from the same input below.
  assert.throws(
    () => createCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6,
      {
        ...sideInput(),
        sourceArtifact: bodySourceArtifact(),
        targetSlot: targetSlot("side.png"),
        packageEvidence: { ...OFFICIAL_FULL_PACKAGE_EVIDENCE },
      },
    ),
    (error) => error instanceof CharacterManagedReferenceEvidenceIntegrityError
      && error.message
        === "Character Side candidate input is malformed or outside the fixed Recipe.",
  );
  assert.equal(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6,
      structuredClone(bodySourced),
    ),
    null,
  );
  for (const [definition, input, message] of [
    [
      CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
      { ...headshotInput(), sourceArtifact: bodySourceArtifact(), targetSlot: targetSlot("three-quarter-left.png") },
      "Character ¾ Left candidate input is malformed or outside the fixed Recipe.",
    ],
    [
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
      { ...headshotInput(), sourceArtifact: bodySourceArtifact(), supportingArtifacts: [], targetSlot: { state: "empty" } },
      "Character Full Body candidate input is malformed or outside the fixed Recipe.",
    ],
    [
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      { ...headshotInput(), sourceArtifact: bodySourceArtifact() },
      "Character Headshot candidate input is malformed or outside the fixed Recipe.",
    ],
  ]) {
    assert.throws(
      () => createCharacterManagedReferenceCandidate(definition, input),
      (error) => error instanceof CharacterManagedReferenceEvidenceIntegrityError
        && error.message === message,
    );
  }
  // And the live Full Body v7 issues from the input its retired v6 refused
  // above, nothing but the definition differing: since registry 16 its
  // source rule is the turns'.
  const bodySourcedFullBody = createCharacterManagedReferenceCandidate(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
    { ...headshotInput(), sourceArtifact: bodySourceArtifact(), supportingArtifacts: [], targetSlot: { state: "empty" } },
  );
  assert.equal(bodySourcedFullBody.recipe.version, "7");
  assert.equal(bodySourcedFullBody.sourceArtifact.selectedFrom.view, "body");
  assert.deepEqual(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
      structuredClone(bodySourcedFullBody),
    ),
    bodySourcedFullBody,
  );
  assert.equal(
    parseStoredCharacterManagedReferenceCandidate(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
      structuredClone(bodySourcedFullBody),
    ),
    null,
  );
  assert.equal(registeredCharacterManagedReferenceCandidateJsonIsValid(
    JSON.stringify(bodySourcedFullBody),
  ), true);
  // Side-specific error identity: a managed view outside the turn rule (the
  // Back) is still refused, on the Side's own error name and message.
  assert.throws(
    () => createCharacterSideProfileCandidate({
      ...sideInput(),
      sourceArtifact: { ...sourceArtifact(), selectedFrom: { kind: "managed-view", view: "back" } },
      targetSlot: targetSlot("side.png"),
    }),
    (error) => error instanceof CharacterSideProfileEvidenceIntegrityError
      && error.name === "CharacterSideProfileEvidenceIntegrityError"
      && error.message
        === "Character Side candidate input is malformed or outside the fixed Recipe.",
  );
});

test("generic record entry rejects definitions outside the exact closed registry", () => {
  const clonedDefinition = structuredClone(CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE);
  assert.throws(
    () => createCharacterManagedReferenceCandidate(clonedDefinition, headshotInput()),
    (error) => error instanceof CharacterManagedReferenceEvidenceIntegrityError
      && /exact closed-registry Recipe definition/i.test(error.message),
  );
});

test("the generic record is server-only evidence logic with no store, route, or GPU authority", () => {
  const source = readFileSync(
    new URL("../lib/projects/character-managed-reference-candidate-record.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /import "server-only"/);
  assert.doesNotMatch(source, /sqlite|candidate-store|route-server|prepareEngine|queuePrompt/);
});
