import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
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
  createCharacterHeadshotOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  characterSideProfileAcceptanceProof,
} from "@/lib/projects/character-side-profile-candidate";
import {
  createCharacterSideProfileCandidate,
  createCharacterSideProfileCandidateAcceptance,
} from "@/lib/projects/character-side-profile-candidate-record";

const sandbox = fs.mkdtempSync(
  path.join(os.tmpdir(), "character-managed-reference-store-"),
);
process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");

const store = await import(
  "@/lib/projects/character-managed-reference-candidate-store"
);
const sideStore = await import(
  "@/lib/projects/character-side-profile-candidate-store"
);
const { cockpitDb } = await import("@/lib/server/sqlite");
const db = cockpitDb();

after(() => {
  delete process.env.COCKPIT_DB_PATH;
  fs.rmSync(sandbox, { recursive: true, force: true });
});

const digest = (value) => createHash("sha256").update(value).digest("hex");
/*
 * REGISTRY 15 (2026-09-05): the live Headshot is v3 and the live Side is v8,
 * both SINGLE-INPUT Recipes that declare the 1216x1632 canvas. The record
 * derives the expected package from the Recipe DEFINITION
 * (qwenImageEdit2511ManagedReferencePackage), and a Recipe with a canvas and no
 * supporting rule resolves to the PROJECT-KEYFRAME fork, whose graph takes a
 * declared width and height, so official-full evidence on a live candidate is
 * refused at issue (the last test holds that). The evidence here is DERIVED
 * from the adapter over the live Headshot Recipe, never retyped, and the Side
 * fixture reuses it because Side v8 resolves to the same package (the isolation
 * test pins both ids against the fork's OWN constant, the fact worth pinning).
 * History: registry 13 and 14 ran Headshot v2 and Side v6/v7 on the
 * single-reference official-full package, which is where this comment used to
 * point; those versions live on in the history catalog for stored evidence.
 */
const livePackage = qwenImageEdit2511ManagedReferencePackage(
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
);
const packageEvidence = {
  artifactId: livePackage.packageId,
  revisionId: livePackage.packageRevision,
  rawSourceSha256: livePackage.rawSourceSha256,
  sourceGraphSha256: livePackage.sourceGraphSha256,
  modelManifestSha256: livePackage.modelManifestSha256,
  operationalStatusAtIssue: "unverified",
};

function makeHeadshotCandidate(
  characterId = `headshot-${randomUUID()}`,
  patch = {},
) {
  const bytes = Buffer.from(`front source for ${characterId}`);
  const sha256 = digest(bytes);
  return createCharacterHeadshotCandidate({
    id: randomUUID(),
    issuedAt: new Date().toISOString(),
    characterId,
    characterRevision: `revision-${randomUUID()}`,
    sourceArtifact: {
      ref: {
        filename: `upload-${characterId}.png`,
        subfolder: `character-library/${characterId}`,
        type: "output",
      },
      artifactId: `sha256:${sha256}`,
      artifactSha256: sha256,
      byteLength: bytes.byteLength,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-15T14:00:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence,
    ...patch,
  });
}

// A Side candidate under the LIVE Recipe (v8, registry 15) is single-input:
// the selected identity Source Artifact alone, no wardrobe (Full Body)
// supporting artifact and no two-reference package, on the project-keyframe
// fork the declared canvas selects. Handing in the wardrobe artifact the
// retired v5 wanted is refused by the live creator as outside the fixed
// Recipe; the two-input shape lives on only under
// CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5 for stored evidence.
function makeSideCandidate(characterId = `side-${randomUUID()}`, patch = {}) {
  const headshotShape = makeHeadshotCandidate(characterId, patch);
  return createCharacterSideProfileCandidate({
    id: headshotShape.id,
    issuedAt: headshotShape.issuedAt,
    characterId: headshotShape.characterId,
    characterRevision: headshotShape.characterRevision,
    sourceArtifact: headshotShape.sourceArtifact,
    targetSlot: headshotShape.targetSlot,
    packageEvidence,
  });
}

function insertCandidateSql(candidate, columns = {}) {
  return db.prepare(
    `INSERT INTO character_reference_candidates (
       schema_version, candidate_id, candidate_sha256, character_id,
       target_view, character_revision, source_snapshot_sha256,
       target_slot_snapshot_sha256, exact_prompt_sha256, intent_sha256,
       workflow_package_revision, source_graph_sha256, model_manifest_sha256,
       operational_status_at_issue, candidate_json, issued_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    candidate.version,
    candidate.id,
    candidate.candidateSha256,
    candidate.characterId,
    columns.targetView ?? candidate.targetView,
    candidate.characterRevision,
    candidate.sourceSnapshotSha256,
    candidate.targetSlotSnapshotSha256,
    candidate.intent.exactPromptSha256,
    candidate.intentSha256,
    candidate.package.revisionId,
    candidate.package.sourceGraphSha256,
    candidate.package.modelManifestSha256,
    candidate.package.operationalStatusAtIssue,
    columns.candidateJson ?? JSON.stringify(candidate),
    candidate.issuedAt,
  );
}

function insertAcceptanceSql(acceptance, columns = {}) {
  return db.prepare(
    `INSERT INTO character_reference_candidate_acceptances (
       schema_version, acceptance_id, acceptance_sha256, candidate_id,
       candidate_sha256, character_id, target_view, character_revision,
       source_snapshot_sha256, target_slot_snapshot_sha256,
       exact_prompt_sha256, intent_sha256, acceptance_json, accepted_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    acceptance.version,
    acceptance.id,
    acceptance.acceptanceSha256,
    acceptance.candidateId,
    acceptance.candidateSha256,
    acceptance.characterId,
    columns.targetView ?? acceptance.targetView,
    acceptance.characterRevision,
    acceptance.sourceSnapshotSha256,
    acceptance.targetSlotSnapshotSha256,
    acceptance.exactPromptSha256,
    acceptance.intentSha256,
    columns.acceptanceJson ?? JSON.stringify(acceptance),
    acceptance.acceptedAt,
  );
}

function insertOutputCandidateSql(output, columns = {}) {
  return db.prepare(
    `INSERT INTO character_reference_output_candidates (
       schema_version, run_id, output_candidate_sha256, character_id,
       target_view, candidate_id, candidate_sha256, acceptance_id,
       acceptance_sha256, output_receipt_event_id, artifact_sha256,
       byte_length, output_ref_json, output_candidate_json, settled_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    output.version,
    output.runId,
    output.outputCandidateSha256,
    output.characterId,
    columns.targetView ?? output.targetView,
    output.candidateId,
    output.candidateSha256,
    output.acceptanceId,
    output.acceptanceSha256,
    output.outputReceiptEventId,
    output.artifact.sha256,
    output.artifact.byteLength,
    JSON.stringify(output.artifact.ref),
    columns.outputCandidateJson ?? JSON.stringify(output),
    output.settledAt,
  );
}

function insertHeadshotRunAndOutputReceipt(candidate, acceptance) {
  const runId = randomUUID();
  const recordedAt = "2026-07-15T14:10:00.000Z";
  const artifact = {
    sha256: digest(`headshot-output:${runId}`),
    byteLength: 789,
    ref: {
      filename: `${runId}.png`,
      subfolder: `character-library/headshot-candidates/${runId}`,
      type: "output",
    },
  };
  const payload = {
    resource: {
      sourceSnapshot: {
        candidate: {
          id: candidate.id,
          candidateSha256: candidate.candidateSha256,
        },
        acceptance: {
          id: acceptance.id,
          acceptanceSha256: acceptance.acceptanceSha256,
        },
      },
    },
  };
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, resource_type, resource_id,
       shot_id, stage, payload_json, result_json, created_at, updated_at
     ) VALUES (
       ?, 'workflow-package', 'gpu', 'admitting', '__library__',
       'character-headshot', ?, NULL, NULL, ?, '{}', ?, ?
     )`,
  ).run(
    runId,
    candidate.characterId,
    JSON.stringify(payload),
    recordedAt,
    recordedAt,
  );
  db.prepare(
    "UPDATE cockpit_jobs SET status = 'claimed', updated_at = ? WHERE id = ?",
  ).run(recordedAt, runId);

  const outputReceiptEventId = digest(`headshot-output-receipt:${runId}`);
  const receiptPayload = {
    contractVersion: 2,
    bindingId: "output:generated-image:0",
    role: "generated-image",
    ordinal: 0,
    mediaKind: "image",
    producer: {
      state: "present",
      runId,
      bindingId: "output:generated-image:0",
    },
    derivedFrom: {
      state: "not-applicable",
      reason: "Focused persistence fixture.",
    },
    artifactId: `sha256:${artifact.sha256}`,
    sha256: artifact.sha256,
    byteLength: artifact.byteLength,
    locator: artifact.ref,
  };
  db.prepare(
    `INSERT INTO generation_receipt_events (
       schema_version, event_id, event_key, run_id, evidence_epoch, link,
       state, payload_sha256, payload_json, recorded_at
     ) VALUES (1, ?, ?, ?, ?, 'output-artifact', 'present', ?, ?, ?)`,
  ).run(
    outputReceiptEventId,
    `headshot-output:${runId}`,
    runId,
    "generation-receipt-v1:qwen-character-headshot:2026-07-15",
    digest(JSON.stringify(receiptPayload)),
    JSON.stringify(receiptPayload),
    recordedAt,
  );
  return { runId, recordedAt, artifact, outputReceiptEventId };
}

test("Headshot candidate and acceptance persist through the generic target-scoped store", () => {
  const candidate = makeHeadshotCandidate("headshot-store-actor");
  assert.deepEqual(store.insertCharacterHeadshotCandidate(candidate), candidate);
  assert.deepEqual(store.readCharacterHeadshotCandidate(candidate.id), candidate);
  assert.deepEqual(
    store.latestCharacterHeadshotCandidate(candidate.characterId),
    candidate,
  );
  assert.equal(
    store.readCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      candidate.id,
    ),
    null,
    "a Side read must not parse or expose Headshot evidence",
  );

  const acceptance = createCharacterHeadshotCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-15T14:05:00.000Z",
    candidate,
    proof: characterHeadshotAcceptanceProof(candidate),
  });
  const malformedAcceptance = structuredClone(acceptance);
  malformedAcceptance.acceptanceSha256 = "f".repeat(64);
  assert.throws(
    () => insertAcceptanceSql(acceptance, {
      acceptanceJson: JSON.stringify(malformedAcceptance),
    }),
    /malformed Character Headshot producer acceptance evidence/i,
  );
  const first = store.commitCharacterHeadshotAcceptance(acceptance);
  assert.equal(first.outcome, "accepted");
  assert.deepEqual(first.acceptance, acceptance);
  assert.deepEqual(store.readCharacterHeadshotAcceptance(candidate.id), acceptance);

  const replay = store.commitCharacterHeadshotAcceptance(acceptance);
  assert.equal(replay.outcome, "already-accepted");
  assert.deepEqual(replay.acceptance, acceptance);
  assert.equal(
    db.prepare(
      "SELECT count(*) AS n FROM character_reference_candidate_acceptances WHERE candidate_id = ?",
    ).get(candidate.id).n,
    1,
  );
});

test("Side and Headshot latest-candidate authority are isolated for one Character", () => {
  const characterId = `shared-character-${randomUUID()}`;
  const headshot = makeHeadshotCandidate(characterId, {
    issuedAt: "2026-07-15T14:00:00.000Z",
  });
  store.insertCharacterHeadshotCandidate(headshot);

  const side = makeSideCandidate(characterId, {
    issuedAt: "2026-07-15T14:01:00.000Z",
  });
  assert.equal(
    side.recipe.version,
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.recipe.version,
    "the Side fixture is issued under the live Recipe version",
  );
  assert.equal(
    Object.hasOwn(side, "supportingArtifacts"),
    false,
    "a live Side candidate is single-input: no supportingArtifacts key",
  );
  assert.equal(
    side.package.artifactId,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
    "a live Side candidate runs on the project-keyframe fork (registry 15)",
  );
  assert.equal(
    headshot.package.artifactId,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
    "a live Headshot candidate runs on the project-keyframe fork (registry 15)",
  );
  sideStore.insertCharacterSideProfileCandidate(side);
  assert.deepEqual(store.latestCharacterHeadshotCandidate(characterId), headshot);
  assert.deepEqual(sideStore.latestCharacterSideProfileCandidate(characterId), side);

  const headshotAcceptance = createCharacterHeadshotCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-15T14:02:00.000Z",
    candidate: headshot,
    proof: characterHeadshotAcceptanceProof(headshot),
  });
  assert.equal(
    store.commitCharacterHeadshotAcceptance(headshotAcceptance).outcome,
    "accepted",
  );

  const sideAcceptance = createCharacterSideProfileCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-15T14:03:00.000Z",
    candidate: side,
    proof: characterSideProfileAcceptanceProof(side),
  });
  assert.equal(
    sideStore.commitCharacterSideProfileAcceptance(sideAcceptance).outcome,
    "accepted",
  );
});

test("Headshot supersession uses the Headshot error identity and rolls back", () => {
  const characterId = `superseded-headshot-${randomUUID()}`;
  const first = makeHeadshotCandidate(characterId);
  const second = makeHeadshotCandidate(characterId);
  store.insertCharacterHeadshotCandidate(first);
  store.insertCharacterHeadshotCandidate(second);
  const acceptance = createCharacterHeadshotCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-15T14:05:00.000Z",
    candidate: first,
    proof: characterHeadshotAcceptanceProof(first),
  });

  assert.throws(
    () => store.commitCharacterHeadshotAcceptance(acceptance),
    (error) =>
      error instanceof store.CharacterHeadshotCandidateSupersededError
      && error.message
        === "Character Headshot producer acceptance requires the latest immutable candidate.",
  );
  assert.equal(store.readCharacterHeadshotAcceptance(first.id), null);
});

test("target-aware candidate trigger rejects Headshot evidence with a Headshot error", () => {
  const valid = makeHeadshotCandidate();
  const malformed = structuredClone(valid);
  malformed.recipe.id = "character-side-profile";
  assert.throws(
    () => insertCandidateSql(valid, { candidateJson: JSON.stringify(malformed) }),
    /malformed Character Headshot candidate evidence/i,
  );
  store.insertCharacterHeadshotCandidate(valid);
  assert.throws(
    () => store.insertCharacterHeadshotCandidate(valid),
    /Character Headshot candidate replacement rejected/,
  );
});

test("Headshot output persistence is receipt-bound, target-scoped, and replay-safe", () => {
  const candidate = makeHeadshotCandidate();
  store.insertCharacterHeadshotCandidate(candidate);
  const acceptance = createCharacterHeadshotCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-15T14:05:00.000Z",
    candidate,
    proof: characterHeadshotAcceptanceProof(candidate),
  });
  store.commitCharacterHeadshotAcceptance(acceptance);
  const receipt = insertHeadshotRunAndOutputReceipt(candidate, acceptance);
  const output = createCharacterHeadshotOutputCandidate({
    runId: receipt.runId,
    characterId: candidate.characterId,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    outputReceiptEventId: receipt.outputReceiptEventId,
    artifact: receipt.artifact,
    settledAt: receipt.recordedAt,
  });

  const malformedOutput = structuredClone(output);
  malformedOutput.outputCandidateSha256 = "f".repeat(64);
  assert.throws(
    () => insertOutputCandidateSql(output, {
      outputCandidateJson: JSON.stringify(malformedOutput),
    }),
    /malformed or unreceipted Character Headshot output candidate/i,
  );

  const first = store.recordCharacterHeadshotOutputCandidate(output);
  assert.equal(first.outcome, "recorded");
  assert.deepEqual(first.candidate, output);
  assert.deepEqual(store.readCharacterHeadshotOutputCandidate(receipt.runId), output);
  assert.equal(
    store.readCharacterManagedReferenceOutputCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
      receipt.runId,
    ),
    null,
  );

  const replay = store.recordCharacterHeadshotOutputCandidate(output);
  assert.equal(replay.outcome, "already-recorded");
  assert.deepEqual(replay.candidate, output);
});

test("registry 15: the live Headshot runs on the project-keyframe fork, and official-full evidence is refused at issue", () => {
  assert.equal(livePackage.packageId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.notEqual(livePackage.packageId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.throws(
    () => makeHeadshotCandidate("official-full-actor", {
      packageEvidence: {
        artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
        revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
        rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
        sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
        modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
        operationalStatusAtIssue: "unverified",
      },
    }),
    (error) =>
      error.name === "CharacterHeadshotEvidenceIntegrityError"
      && /outside the fixed Recipe/i.test(error.message),
  );
});
