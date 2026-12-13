import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import * as qwen from "@/lib/comfy/qwen-image-edit-2511-official-full";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import {
  characterManagedReferenceAcceptanceProof,
  characterHeadshotAcceptanceProof,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  createCharacterManagedReferenceCandidate,
  createCharacterManagedReferenceCandidateAcceptance,
  createCharacterHeadshotCandidate,
  createCharacterHeadshotCandidateAcceptance,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  characterManagedReferenceRunAuthorizationProof,
} from "@/lib/projects/character-managed-reference-run-authorization";
import {
  characterHeadshotRunAuthorizationProof,
} from "@/lib/projects/character-headshot-workflow-package-contract";
import {
  admitCharacterHeadshotWorkflowPackage,
} from "@/lib/projects/character-headshot-workflow-package-server";
import {
  admitCharacterManagedReferenceWorkflowPackage,
  CharacterManagedReferenceWorkflowPackageAdmissionError,
} from "@/lib/projects/character-managed-reference-workflow-package-server";

const digest = (value) => createHash("sha256").update(value).digest("hex");

/*
 * REGISTRY 15 (2026-09-05): every live view recipe declares the 1216x1632
 * canvas, and a recipe with a canvas and no supporting rules resolves to the
 * project-keyframe fork rather than official-full (the official-full graph
 * sized its output by Image 1's aspect and put a full-length face at ~90 px).
 * Headshot v3, Full Body v6 and Back v9 are the previous versions (v2, v5,
 * v8, retired into the history catalog) with the canvas declared: same
 * prompts, prompt SHAs, seeds and source rules. REGISTRY 16 (2026-09-06)
 * moved the Full Body alone to v7 (re-draws from the adopted Full Body under
 * the turns' source rule, new words, v6 retired into the catalog) on the same
 * canvas and the same fork; from a headshot it still bootstraps from one
 * source image, which is what this file admits. The package facts each
 * fixture stores therefore come from the adapter, and the package id is
 * pinned separately against the fork's constant, so a fixture cannot drift
 * back to official-full literals and pass by coincidence.
 */
const HEADSHOT_PACKAGE = qwen.qwenImageEdit2511ManagedReferencePackage(
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
);

function fixture() {
  const characterId = `headshot-admission-${randomUUID()}`;
  const sourceBytes = Buffer.from(`front:${characterId}`);
  const sourceSha256 = digest(sourceBytes);
  const candidate = createCharacterHeadshotCandidate({
    id: randomUUID(),
    characterId,
    characterRevision: "2026-07-15T01:10:00.000Z",
    sourceArtifact: {
      ref: {
        filename: "front.png",
        subfolder: `character-library/${characterId}`,
        type: "output",
      },
      artifactId: `sha256:${sourceSha256}`,
      artifactSha256: sourceSha256,
      byteLength: sourceBytes.byteLength,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-15T01:09:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence: {
      artifactId: HEADSHOT_PACKAGE.packageId,
      revisionId: HEADSHOT_PACKAGE.packageRevision,
      rawSourceSha256: HEADSHOT_PACKAGE.rawSourceSha256,
      sourceGraphSha256: HEADSHOT_PACKAGE.sourceGraphSha256,
      modelManifestSha256: HEADSHOT_PACKAGE.modelManifestSha256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  // Headshot v3 (registry 15) runs on the project-keyframe fork. The record
  // stores whatever the adapter resolved, so this pins WHICH package that is.
  assert.equal(candidate.recipe.version, "3");
  assert.equal(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  const acceptance = createCharacterHeadshotCandidateAcceptance({
    id: randomUUID(),
    candidate,
    proof: characterHeadshotAcceptanceProof(candidate),
  });
  const authorization = characterHeadshotRunAuthorizationProof(
    candidate,
    acceptance,
  );
  const projection = Object.freeze({
    version: 1,
    characterId,
    targetView: "headshot",
    state: "accepted",
    reason: null,
    candidate,
    acceptance,
    run: null,
    runProjectionError: null,
    execution: Object.freeze({
      available: true,
      packageId: HEADSHOT_PACKAGE.packageId,
      packageRevision: HEADSHOT_PACKAGE.packageRevision,
      modelManifestSha256: HEADSHOT_PACKAGE.modelManifestSha256,
      exactPromptSha256: candidate.intent.exactPromptSha256,
      operationalStatus: "sovereign",
      reason: "Execution integrity only.",
    }),
  });
  return { characterId, candidate, acceptance, authorization, projection };
}

function preparedFor(subject, runId) {
  const sha256 = subject.candidate.sourceArtifact.artifactSha256;
  const filename = `source-image-0-${sha256}.png`;
  const subfolder = `zerobandwidth-runs/${runId}`;
  return {
    runId,
    role: "source-image",
    ordinal: 0,
    mediaKind: "image",
    sha256,
    byteLength: subject.candidate.sourceArtifact.byteLength,
    extension: "png",
    filename,
    subfolder,
    relativePath: `${subfolder}/${filename}`,
    locator: { filename, subfolder, type: "input" },
  };
}

test("Headshot admission rejects stale proof before compile, staging, or Run creation", async () => {
  const subject = fixture();
  const calls = { compile: 0, stage: 0, create: 0 };
  await assert.rejects(
    admitCharacterHeadshotWorkflowPackage(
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
    (error) =>
      error instanceof CharacterManagedReferenceWorkflowPackageAdmissionError
      && error.targetView === "headshot"
      && error.code === "authorization-conflict"
      && error.status === 409,
  );
  assert.deepEqual(calls, { compile: 0, stage: 0, create: 0 });
});

test("Headshot admission discards only its unregistered frozen input on drift", async () => {
  const subject = fixture();
  const runId = randomUUID();
  const prepared = preparedFor(subject, runId);
  let observations = 0;
  const discarded = [];
  await assert.rejects(
    admitCharacterHeadshotWorkflowPackage(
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
            : { ...subject.projection, state: "stale", reason: "Headshot drift." };
        },
        activeJob: () => null,
        randomUuid: () => runId,
        sourcePath: () => "/fixture/front.png",
        compile: async () => ({}),
        stageInput: async () => prepared,
        discardInput: async (value) => {
          discarded.push(value);
          return { outcome: "discarded" };
        },
      },
    ),
    (error) =>
      error instanceof CharacterManagedReferenceWorkflowPackageAdmissionError
      && error.code === "authorization-conflict",
  );
  assert.equal(observations, 3);
  assert.deepEqual(discarded, [prepared]);
});

test("Headshot active-run exclusion is target-scoped and fails before compilation", async () => {
  const subject = fixture();
  let compiled = 0;
  await assert.rejects(
    admitCharacterHeadshotWorkflowPackage(
      {
        characterId: subject.characterId,
        candidateId: subject.candidate.id,
        authorization: subject.authorization,
      },
      {
        projectCandidate: async () => subject.projection,
        activeJob: (resourceType, resourceId) => ({
          resourceType,
          resourceId,
        }),
        compile: async () => { compiled += 1; return {}; },
      },
    ),
    (error) =>
      error instanceof CharacterManagedReferenceWorkflowPackageAdmissionError
      && error.code === "active-run"
      && /Headshot/.test(error.message),
  );
  assert.equal(compiled, 0);
});

test("Full Body v7 admission freezes one source image as the bootstrap bundle", async () => {
  const definition = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  // Full Body v7 (registry 16, 2026-09-06) is v6 re-drawing from the adopted
  // Full Body under the turns' source rule, with new words and the same
  // canvas; from a headshot, as here, it still bootstraps from one source
  // image. The retired definitions are
  // CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6 and
  // CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5 in the history catalog,
  // which admission never resolves.
  assert.equal(definition.recipe.version, "7");
  const FULL_BODY_PACKAGE = qwen.qwenImageEdit2511ManagedReferencePackage(definition);
  const characterId = `full-body-admission-${randomUUID()}`;
  const sourceBytes = Buffer.from(`identity:${characterId}`);
  const sourceSha256 = digest(sourceBytes);
  const candidate = createCharacterManagedReferenceCandidate(definition, {
    id: randomUUID(),
    characterId,
    characterRevision: "2026-07-17T14:00:00.000Z",
    sourceArtifact: {
      ref: {
        filename: "headshot.png",
        subfolder: `character-library/${characterId}`,
        type: "output",
      },
      artifactId: `sha256:${sourceSha256}`,
      artifactSha256: sourceSha256,
      byteLength: sourceBytes.byteLength,
      provenance: "generated-derivative",
      selectedFrom: { kind: "managed-view", view: "headshot" },
      selectedAt: "2026-07-17T13:59:00.000Z",
    },
    supportingArtifacts: [],
    targetSlot: { state: "empty" },
    packageEvidence: {
      artifactId: FULL_BODY_PACKAGE.packageId,
      revisionId: FULL_BODY_PACKAGE.packageRevision,
      rawSourceSha256: FULL_BODY_PACKAGE.rawSourceSha256,
      sourceGraphSha256: FULL_BODY_PACKAGE.sourceGraphSha256,
      modelManifestSha256: FULL_BODY_PACKAGE.modelManifestSha256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  assert.equal(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  const acceptance = createCharacterManagedReferenceCandidateAcceptance(
    definition,
    {
      id: randomUUID(),
      candidate,
      proof: characterManagedReferenceAcceptanceProof(candidate),
    },
  );
  const authorization = characterManagedReferenceRunAuthorizationProof(
    definition,
    candidate,
    acceptance,
  );
  const projection = Object.freeze({
    version: 1,
    characterId,
    targetView: definition.targetView,
    state: "accepted",
    reason: null,
    candidate,
    acceptance,
    run: null,
    runProjectionError: null,
    execution: Object.freeze({
      available: true,
      packageId: FULL_BODY_PACKAGE.packageId,
      packageRevision: FULL_BODY_PACKAGE.packageRevision,
      modelManifestSha256: FULL_BODY_PACKAGE.modelManifestSha256,
      exactPromptSha256: candidate.intent.exactPromptSha256,
      operationalStatus: "sovereign",
      reason: "Execution integrity only.",
    }),
  });
  const runId = randomUUID();
  const staged = [];
  const compileCalls = [];
  const registered = [];
  let receiptInput = null;

  const result = await admitCharacterManagedReferenceWorkflowPackage(
    definition,
    { characterId, candidateId: candidate.id, authorization },
    {
      projectCandidate: async () => projection,
      activeJob: () => null,
      randomUuid: () => runId,
      sourcePath: (ref) => `/fixture/${ref.filename}`,
      compile: async (input) => {
        compileCalls.push(input);
        return { workflow: {}, bindings: input.bindings };
      },
      stageInput: async (input) => {
        const sha256 = sourceSha256;
        const byteLength = sourceBytes.byteLength;
        const filename = `${input.role}-${input.ordinal}-${sha256}.png`;
        const subfolder = `zerobandwidth-runs/${runId}`;
        const prepared = {
          runId,
          role: input.role,
          ordinal: input.ordinal,
          mediaKind: input.mediaKind,
          sha256,
          byteLength,
          extension: input.extension,
          filename,
          subfolder,
          relativePath: `${subfolder}/${filename}`,
          locator: { filename, subfolder, type: "input" },
        };
        staged.push(prepared);
        return prepared;
      },
      prepareReceipt: (input) => {
        receiptInput = input;
        return {
          events: staged.map((member, index) => ({
            eventKey: index === 0 && staged.length === 1
              ? "initial:input-artifact"
              : `initial:input-artifact:${member.role}:${member.ordinal}`,
            eventId: `${index + 1}`.padStart(64, "0"),
          })),
        };
      },
      registerInput: (input) => { registered.push(input); },
      registerInputBundle: (input) => { registered.push(input); },
      discardInput: async () => {},
      createAdmitting: (input) => {
        const job = { id: input.id, status: "admitting" };
        input.initialize(job);
        return job;
      },
      activate: () => ({ id: runId, status: "queued" }),
      ensureWorker() {},
    },
  );

  assert.equal(result.status, "queued");
  assert.deepEqual(staged.map(({ role }) => role), [
    "source-image",
  ]);
  // The views compile on the project-keyframe fork since registry 15, and a
  // recipe with a canvas binds it as two more slots between seed and prefix.
  assert.equal(compileCalls[0].artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.deepEqual(
    compileCalls[0].bindings.map(({ slotId }) => slotId),
    ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix"],
  );
  assert.deepEqual(
    Object.fromEntries(
      compileCalls[0].bindings
        .filter(({ slotId }) => slotId === "width" || slotId === "height")
        .map(({ slotId, value }) => [slotId, value]),
    ),
    { width: 1216, height: 1632 },
  );
  assert.deepEqual(receiptInput.preparedInputArtifact, {
    role: "source-image",
    mediaKind: "image",
    cardinality: "one",
    slotId: "referenceImage",
    artifact: {
      sha256: sourceSha256,
      byteLength: sourceBytes.byteLength,
      locator: staged[0].locator,
    },
  });
  assert.equal(registered.length, 1);
  assert.deepEqual(registered[0].prepared, staged[0]);
});

/*
 * REGISTRY 15 (2026-09-05): Back v9 is single-input and declares the
 * 1216x1632 canvas, so it compiles on the project-keyframe fork rather than
 * official-full. Until registry 12 this test built the Back candidate with
 * the adopted Full Body as a wardrobe artifact and compiled it on the
 * two-reference package; measured three times on a being of light (runs
 * fc1eed32, 575a060e, 1f02f608), a front-facing Full Body handed in as
 * Image 2 was a pose Qwen copied, and the Back did not turn. The single-input
 * Full Body v5 built the whole body from the identity image and the words
 * (run 2ca65669), so Back v7 took that shape at registry 13: one input, the
 * selected identity, no wardrobe authority, the FULL package. Registry 14's
 * Back v8 was that same recipe (same prompt, same artifacts, no supporting
 * source rules) under the TURN source rule: from a headshot alone the turn
 * invented the body in its own style (run a096479a), so the adopted Full Body
 * may be the selected identity source beside the headshot and the front.
 * Registry 15's Back v9 is v8 with the canvas declared: the same prompt,
 * prompt SHA, seed and source rule, and its package facts come from the
 * adapter (BACK_PACKAGE below) rather than official-full literals, because
 * the official-full graph sized its output by Image 1's aspect. The retired
 * definitions are CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6 (two-input),
 * CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7 (single-input, portrait sources
 * only) and CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8 (single-input, no
 * canvas, official-full) in the history catalog; admission never resolves
 * them, so they have no place here.
 */
test("Back v9 admission freezes one source image as the bootstrap bundle, with no wardrobe pose to copy", async () => {
  const definition = CHARACTER_BACK_MANAGED_REFERENCE_RECIPE;
  assert.equal(definition.recipe.version, "9");
  assert.deepEqual(definition.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  assert.equal(definition.supportingSourceRules, undefined);
  assert.deepEqual(Object.keys(definition.artifacts), ["input", "output"]);
  const BACK_PACKAGE = qwen.qwenImageEdit2511ManagedReferencePackage(definition);
  const characterId = `back-admission-${randomUUID()}`;
  const sourceBytes = Buffer.from(`identity:${characterId}`);
  const sourceSha256 = digest(sourceBytes);
  const candidate = createCharacterManagedReferenceCandidate(definition, {
    id: randomUUID(),
    characterId,
    characterRevision: "2026-07-17T20:00:00.000Z",
    sourceArtifact: {
      ref: { filename: "headshot.png", subfolder: `character-library/${characterId}`, type: "output" },
      artifactId: `sha256:${sourceSha256}`,
      artifactSha256: sourceSha256,
      byteLength: sourceBytes.byteLength,
      provenance: "generated-derivative",
      selectedFrom: { kind: "managed-view", view: "headshot" },
      selectedAt: "2026-07-17T19:59:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence: {
      artifactId: BACK_PACKAGE.packageId,
      revisionId: BACK_PACKAGE.packageRevision,
      rawSourceSha256: BACK_PACKAGE.rawSourceSha256,
      sourceGraphSha256: BACK_PACKAGE.sourceGraphSha256,
      modelManifestSha256: BACK_PACKAGE.modelManifestSha256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  // The record stores whatever the adapter resolved, so this pins WHICH
  // package that is: the project-keyframe fork, since registry 15.
  assert.equal(candidate.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  // A single-input candidate carries no supportingArtifacts key at all: the
  // fifteen top-level keys the sqlite trigger counts, the sixteenth only under
  // a Recipe with supporting source rules.
  assert.equal("supportingArtifacts" in candidate, false);
  assert.equal(Object.keys(candidate).length, 15);
  const acceptance = createCharacterManagedReferenceCandidateAcceptance(definition, {
    id: randomUUID(),
    candidate,
    proof: characterManagedReferenceAcceptanceProof(candidate),
  });
  const authorization = characterManagedReferenceRunAuthorizationProof(definition, candidate, acceptance);
  const projection = Object.freeze({
    version: 1,
    characterId,
    targetView: definition.targetView,
    state: "accepted",
    reason: null,
    candidate,
    acceptance,
    run: null,
    runProjectionError: null,
    execution: Object.freeze({
      available: true,
      packageId: BACK_PACKAGE.packageId,
      packageRevision: BACK_PACKAGE.packageRevision,
      modelManifestSha256: BACK_PACKAGE.modelManifestSha256,
      exactPromptSha256: candidate.intent.exactPromptSha256,
      operationalStatus: "sovereign",
      reason: "Execution integrity only.",
    }),
  });
  const runId = randomUUID();
  const staged = [];
  const compileCalls = [];
  const registered = [];
  let receiptInput = null;

  const result = await admitCharacterManagedReferenceWorkflowPackage(
    definition,
    { characterId, candidateId: candidate.id, authorization },
    {
      projectCandidate: async () => projection,
      activeJob: () => null,
      randomUuid: () => runId,
      sourcePath: (ref) => `/fixture/${ref.filename}`,
      compile: async (input) => {
        compileCalls.push(input);
        return { workflow: {}, bindings: input.bindings };
      },
      stageInput: async (input) => {
        const filename = `${input.role}-${input.ordinal}-${sourceSha256}.png`;
        const subfolder = `zerobandwidth-runs/${runId}`;
        const prepared = {
          runId,
          role: input.role,
          ordinal: input.ordinal,
          mediaKind: input.mediaKind,
          sha256: sourceSha256,
          byteLength: sourceBytes.byteLength,
          extension: input.extension,
          filename,
          subfolder,
          relativePath: `${subfolder}/${filename}`,
          locator: { filename, subfolder, type: "input" },
        };
        staged.push(prepared);
        return prepared;
      },
      prepareReceipt: (input) => {
        receiptInput = input;
        return {
          events: staged.map((member, index) => ({
            eventKey: index === 0 && staged.length === 1
              ? "initial:input-artifact"
              : `initial:input-artifact:${member.role}:${member.ordinal}`,
            eventId: `${index + 1}`.padStart(64, "0"),
          })),
        };
      },
      registerInput: (input) => { registered.push(input); },
      registerInputBundle: (input) => { registered.push(input); },
      discardInput: async () => {},
      createAdmitting: (input) => {
        const job = { id: input.id, status: "admitting" };
        input.initialize(job);
        return job;
      },
      activate: () => ({ id: runId, status: "queued" }),
      ensureWorker() {},
    },
  );

  assert.equal(result.status, "queued");
  assert.deepEqual(staged.map(({ role }) => role), [
    "source-image",
  ]);
  // The views compile on the project-keyframe fork since registry 15, and a
  // recipe with a canvas binds it as two more slots between seed and prefix.
  assert.equal(compileCalls[0].artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.deepEqual(
    compileCalls[0].bindings.map(({ slotId }) => slotId),
    ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix"],
  );
  assert.deepEqual(
    Object.fromEntries(
      compileCalls[0].bindings
        .filter(({ slotId }) => slotId === "width" || slotId === "height")
        .map(({ slotId, value }) => [slotId, value]),
    ),
    { width: 1216, height: 1632 },
  );
  assert.equal(receiptInput.evidenceEpoch, "generation-receipt-v9:qwen-character-back:2026-09-05");
  assert.equal(receiptInput.evidenceEpoch, definition.evidenceEpoch);
  assert.deepEqual(receiptInput.preparedInputArtifact, {
    role: "source-image",
    mediaKind: "image",
    cardinality: "one",
    slotId: "referenceImage",
    artifact: {
      sha256: sourceSha256,
      byteLength: sourceBytes.byteLength,
      locator: staged[0].locator,
    },
  });
  assert.equal(registered.length, 1);
  assert.deepEqual(registered[0].prepared, staged[0]);
  assert.equal(registered[0].receiptEventId, "1".padStart(64, "0"));
});
