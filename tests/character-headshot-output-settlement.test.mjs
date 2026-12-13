import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import { qwenImageEdit2511ManagedReferencePackage } from "@/lib/comfy/qwen-image-edit-2511-official-full";
import { QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID } from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import {
  characterHeadshotAcceptanceProof,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  createCharacterHeadshotCandidate,
  createCharacterHeadshotCandidateAcceptance,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  assertCurrentCharacterManagedReferenceRunAuthority,
  settleCharacterManagedReferenceOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate-server";
import {
  createCharacterHeadshotWorkflowPackagePayload,
} from "@/lib/projects/character-headshot-workflow-package-contract";
import { CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";

const digest = (value) => createHash("sha256").update(value).digest("hex");

// Since 2026-09-05 evening the Headshot settles through the GENERIC settle
// (the per-view wrapper bound the live definition and was deleted with the
// Side's when the registered adapters became the generic one, which settles a
// Run under the version its payload names).
// The package a LIVE Headshot candidate carries is whatever the adapter
// resolves for the live Recipe, never an official-full literal: since
// registry 15 (2026-09-05) the Headshot declares a 1216x1632 canvas and runs
// on the project-keyframe fork, and the candidate record refuses evidence
// naming any other package (all three tests here died in fixture() on exactly
// that when the literals were left in place). The fork itself is pinned once,
// below, against the fork's own constant, so the derivation is not a tautology.
const headshotPackage = qwenImageEdit2511ManagedReferencePackage(
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
);

function fixture() {
  const characterId = `headshot-settlement-${randomUUID()}`;
  const sourceBytes = Buffer.from(`front:${characterId}`);
  const sourceSha256 = digest(sourceBytes);
  const candidate = createCharacterHeadshotCandidate({
    id: randomUUID(),
    characterId,
    characterRevision: "2026-07-15T01:40:00.000Z",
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
      selectedAt: "2026-07-15T01:39:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence: {
      artifactId: headshotPackage.packageId,
      revisionId: headshotPackage.packageRevision,
      rawSourceSha256: headshotPackage.rawSourceSha256,
      sourceGraphSha256: headshotPackage.sourceGraphSha256,
      modelManifestSha256: headshotPackage.modelManifestSha256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  const acceptance = createCharacterHeadshotCandidateAcceptance({
    id: randomUUID(),
    candidate,
    proof: characterHeadshotAcceptanceProof(candidate),
  });
  const runId = randomUUID();
  const selector = planWorkflowPackageRunInputLocator({
    runId,
    role: "source-image",
    ordinal: 0,
    sha256: sourceSha256,
    extension: "png",
  }).selector;
  const payload = createCharacterHeadshotWorkflowPackagePayload({
    runId,
    candidate,
    acceptance,
    referenceImageSelector: selector,
  });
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
      packageId: headshotPackage.packageId,
      packageRevision: headshotPackage.packageRevision,
      modelManifestSha256: headshotPackage.modelManifestSha256,
      exactPromptSha256: candidate.intent.exactPromptSha256,
      operationalStatus: "sovereign",
      reason: "Exact guarded lane.",
    }),
  });
  return { characterId, candidate, acceptance, runId, payload, projection };
}

test("worker authority revalidates the exact accepted Headshot lineage", async () => {
  const subject = fixture();
  // The real pin: the live Headshot (v3, registry 15) runs on the
  // project-keyframe fork, not on official-full.
  assert.equal(
    subject.candidate.package.artifactId,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.equal(
    subject.payload.package.artifactId,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  await assert.doesNotReject(
    assertCurrentCharacterManagedReferenceRunAuthority(CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE, subject.payload, {
      projectCandidate: async () => subject.projection,
    }),
  );
  await assert.rejects(
    assertCurrentCharacterManagedReferenceRunAuthority(CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE, subject.payload, {
      projectCandidate: async () => ({
        ...subject.projection,
        state: "stale",
        reason: "Source bytes changed.",
      }),
    }),
    /Headshot Run authority is stale/i,
  );
});

test("successful Headshot settlement records only exact receipt-bound output evidence", async () => {
  const subject = fixture();
  const outputBytes = Buffer.from("headshot result bytes");
  const outputSha256 = digest(outputBytes);
  const output = {
    filename: "headshot_00001_.png",
    subfolder: `character-library/headshot-candidates/${subject.runId}`,
    type: "output",
  };
  const outputReceiptEventId = digest(`receipt:${subject.runId}`);
  const recorded = [];
  let liveChecks = 0;
  const result = await settleCharacterManagedReferenceOutputCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    {
      payload: subject.payload,
      runId: subject.runId,
      output,
      assertLive: () => { liveChecks += 1; },
    },
    {
      readCheckpoint: () => ({
        outputs: [{
          role: "generated-image",
          ordinal: 0,
          state: "present",
          identity: {
            sha256: outputSha256,
            byteLength: outputBytes.byteLength,
            locator: output,
          },
          latestEvent: {
            eventId: outputReceiptEventId,
            recordedAt: "2026-07-15T01:45:00.000Z",
          },
        }],
      }),
      identifyArtifact: async () => ({
        sha256: outputSha256,
        byteLength: outputBytes.byteLength,
      }),
      recordCandidate: (candidate) => {
        recorded.push(candidate);
        return { outcome: "recorded", candidate };
      },
    },
  );
  assert.deepEqual(result, { outcome: "adopted" });
  assert.equal(liveChecks, 2);
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].targetView, "headshot");
  assert.equal(recorded[0].candidateId, subject.candidate.id);
  assert.equal(recorded[0].acceptanceId, subject.acceptance.id);
  assert.equal(recorded[0].outputReceiptEventId, outputReceiptEventId);
  assert.deepEqual(recorded[0].artifact.ref, output);
  assert.equal(recorded[0].artifact.sha256, outputSha256);
});

test("settlement rejects a foreign output locator before hashing or persistence", async () => {
  const subject = fixture();
  let identified = 0;
  let recorded = 0;
  await assert.rejects(
    settleCharacterManagedReferenceOutputCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      {
        payload: subject.payload,
        runId: subject.runId,
        output: {
          filename: "foreign.png",
          subfolder: "foreign",
          type: "output",
        },
      },
      {
        readCheckpoint: () => ({
          outputs: [{
            role: "generated-image",
            ordinal: 0,
            state: "present",
            identity: {
              sha256: "a".repeat(64),
              byteLength: 10,
              locator: {
                filename: "headshot.png",
                subfolder: "headshot",
                type: "output",
              },
            },
            latestEvent: {
              eventId: "b".repeat(64),
              recordedAt: "2026-07-15T01:46:00.000Z",
            },
          }],
        }),
        identifyArtifact: async () => {
          identified += 1;
          return {};
        },
        recordCandidate: () => {
          recorded += 1;
          return {};
        },
      },
    ),
    /does not match the exact present output receipt binding/i,
  );
  assert.equal(identified, 0);
  assert.equal(recorded, 0);
});
