import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import * as qwen from "@/lib/comfy/qwen-image-edit-2511-official-full";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  characterSideProfileAcceptanceProof,
} from "@/lib/projects/character-side-profile-candidate";
import {
  createCharacterSideProfileCandidate,
  createCharacterSideProfileCandidateAcceptance,
} from "@/lib/projects/character-side-profile-candidate-record";
import {
  characterSideProfileRunAuthorizationProof,
} from "@/lib/projects/character-side-profile-workflow-package-contract";
import {
  admitCharacterSideProfileWorkflowPackage,
  CharacterSideProfileWorkflowPackageAdmissionError,
} from "@/lib/projects/character-side-profile-workflow-package-server";

const digest = (value) => createHash("sha256").update(value).digest("hex");

/*
 * REGISTRY 15 (2026-09-05): Side v8 is single-input, its one input may be the
 * adopted Full Body, and it declares the 1216x1632 canvas, so it compiles on
 * the project-keyframe fork rather than official-full. Until registry 12 this
 * fixture built the Side candidate with the adopted Full Body as a wardrobe
 * artifact and compiled it on the two-reference package; measured three times
 * on a being of light (runs fc1eed32, 575a060e, 1f02f608), a front-facing
 * Full Body handed in as Image 2 was a pose Qwen copied, and the Side turned
 * only the head. The single-input Full Body v5 built the whole body from the
 * identity image and the words (run 2ca65669), so registry 13's Side v6 took
 * that shape: one input, the selected identity, no wardrobe authority, the
 * FULL package. Registry 14's Side v7 was the same recipe (same prompt, same
 * artifacts) with the Full Body allowed as the SELECTED identity source
 * beside the headshot and the front, because from a headshot alone v6
 * invented the body in its own style (run a096479a). Registry 15's Side v8 is
 * v7 with a declared canvas: the same prompt, prompt SHA, seed and source
 * rule, and its package facts come from the adapter (SIDE_PACKAGE below)
 * rather than official-full literals, because the official-full graph sized
 * its output by Image 1's aspect and put a full-length face at ~90 px. This
 * fixture selects the front, which every Side version accepts, so admission
 * stages it as the one `source-image`. The live Side lane refuses a
 * supporting artifact outright; the retired two-input definition is
 * CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5 and the retired single-input
 * ones are CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6 and _V7, all in the
 * history catalog, and admission never resolves any of them, so none has a
 * place here.
 */
const SIDE_PACKAGE = qwen.qwenImageEdit2511ManagedReferencePackage(
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
);

function fixture() {
  const characterId = `admission-character-${randomUUID()}`;
  const bytes = Buffer.from(`front:${characterId}`);
  const sha256 = digest(bytes);
  const candidate = createCharacterSideProfileCandidate({
    id: randomUUID(),
    characterId,
    characterRevision: "2026-07-14T16:00:00.000Z",
    sourceArtifact: {
      ref: {
        filename: "front.png",
        subfolder: `character-library/${characterId}`,
        type: "output",
      },
      artifactId: `sha256:${sha256}`,
      artifactSha256: sha256,
      byteLength: bytes.byteLength,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-14T15:59:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence: {
      artifactId: SIDE_PACKAGE.packageId,
      revisionId: SIDE_PACKAGE.packageRevision,
      rawSourceSha256: SIDE_PACKAGE.rawSourceSha256,
      sourceGraphSha256: SIDE_PACKAGE.sourceGraphSha256,
      modelManifestSha256: SIDE_PACKAGE.modelManifestSha256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  // A single-input candidate carries no supportingArtifacts key at all: the
  // fifteen top-level keys the sqlite trigger counts, the sixteenth only under
  // a Recipe with supporting source rules.
  assert.equal(candidate.recipe.version, "8");
  // The views run on the project-keyframe fork since registry 15. The record
  // stores whatever the adapter resolved, so this pins WHICH package that is.
  assert.equal(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal("supportingArtifacts" in candidate, false);
  assert.equal(Object.keys(candidate).length, 15);
  const acceptance = createCharacterSideProfileCandidateAcceptance({
    id: randomUUID(),
    candidate,
    proof: characterSideProfileAcceptanceProof(candidate),
  });
  const authorization = characterSideProfileRunAuthorizationProof(candidate, acceptance);
  const projection = Object.freeze({
    version: 1,
    characterId,
    targetView: "side",
    state: "accepted",
    reason: null,
    candidate,
    acceptance,
    execution: Object.freeze({
      available: true,
      packageId: SIDE_PACKAGE.packageId,
      packageRevision: SIDE_PACKAGE.packageRevision,
      modelManifestSha256: SIDE_PACKAGE.modelManifestSha256,
      exactPromptSha256: candidate.intent.exactPromptSha256,
      operationalStatus: "sovereign",
      reason: "Execution integrity only.",
    }),
  });
  return { characterId, candidate, acceptance, authorization, projection };
}

/** The one frozen Run input a single-input Side admission stages. */
function preparedFor(subject, runId) {
  const role = "source-image";
  const ordinal = 0;
  const artifact = subject.candidate.sourceArtifact;
  const sha256 = artifact.artifactSha256;
  const filename = `${role}-${ordinal}-${sha256}.png`;
  const subfolder = `zerobandwidth-runs/${runId}`;
  return {
    runId,
    role,
    ordinal,
    mediaKind: "image",
    sha256,
    byteLength: artifact.byteLength,
    extension: "png",
    filename,
    subfolder,
    relativePath: `${subfolder}/${filename}`,
    locator: { filename, subfolder, type: "input" },
  };
}

test("admission rejects a stale hash proof before compile, staging, or durable Run creation", async () => {
  const subject = fixture();
  const calls = { compile: 0, stage: 0, create: 0 };
  await assert.rejects(
    admitCharacterSideProfileWorkflowPackage(
      {
        characterId: subject.characterId,
        candidateId: subject.candidate.id,
        authorization: {
          ...subject.authorization,
          targetSlotSnapshotSha256: "f".repeat(64),
        },
      },
      {
        projectCandidate: async () => subject.projection,
        activeJob: () => null,
        compile: async () => { calls.compile += 1; return {}; },
        stageInput: async () => { calls.stage += 1; return {}; },
        createAdmitting: () => { calls.create += 1; return {}; },
      },
    ),
    (error) => error instanceof CharacterSideProfileWorkflowPackageAdmissionError
      && error.code === "authorization-conflict"
      && error.status === 409,
  );
  assert.deepEqual(calls, { compile: 0, stage: 0, create: 0 });
});

test("admission revalidates after staging and discards only its unregistered Run input on drift", async () => {
  const subject = fixture();
  const runId = randomUUID();
  // Side v8 stages exactly one input: the identity as `source-image`. A second
  // role staged here would be the retired wardrobe authority coming back.
  const prepared = [preparedFor(subject, runId)];
  let observations = 0;
  let creates = 0;
  const discarded = [];
  await assert.rejects(
    admitCharacterSideProfileWorkflowPackage(
      {
        characterId: subject.characterId,
        candidateId: subject.candidate.id,
        authorization: subject.authorization,
      },
      {
        projectCandidate: async () => {
          observations += 1;
          return observations < 3
            ? subject.projection
            : { ...subject.projection, state: "stale", reason: "Side bytes changed." };
        },
        activeJob: () => null,
        randomUuid: () => runId,
        sourcePath: () => "/fixture/front.png",
        compile: async () => ({}),
        stageInput: async ({ role }) => {
          assert.equal(role, "source-image");
          return preparedFor(subject, runId);
        },
        discardInput: async (value) => {
          discarded.push(value);
          return { outcome: "discarded" };
        },
        createAdmitting: () => { creates += 1; return {}; },
      },
    ),
    (error) => error instanceof CharacterSideProfileWorkflowPackageAdmissionError
      && error.code === "authorization-conflict",
  );
  assert.equal(observations, 3);
  assert.equal(creates, 0);
  assert.deepEqual(discarded, prepared);
});

test("a durable admission failure invokes exact unregistered-input cleanup and exposes no false Run", async () => {
  const subject = fixture();
  const runId = randomUUID();
  const prepared = [preparedFor(subject, runId)];
  let discarded = 0;
  await assert.rejects(
    admitCharacterSideProfileWorkflowPackage(
      {
        characterId: subject.characterId,
        candidateId: subject.candidate.id,
        authorization: subject.authorization,
      },
      {
        projectCandidate: async () => subject.projection,
        activeJob: () => null,
        randomUuid: () => runId,
        sourcePath: () => "/fixture/front.png",
        compile: async () => ({}),
        stageInput: async ({ role }) => {
          assert.equal(role, "source-image");
          return preparedFor(subject, runId);
        },
        discardInput: async (value) => {
          assert.ok(prepared.some((member) => member.relativePath === value.relativePath));
          discarded += 1;
          return { outcome: "discarded" };
        },
        createAdmitting: () => { throw new Error("fixture transaction rollback"); },
      },
    ),
    (error) => error instanceof CharacterSideProfileWorkflowPackageAdmissionError
      && error.code === "admission-held"
      && error.runId === runId,
  );
  // One staged input, one discard: the single-input Side has nothing else to clean.
  assert.equal(discarded, 1);
});
