import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import assert from "node:assert/strict";

import {
  characterSideProfileAcceptanceProof,
} from "@/lib/projects/character-side-profile-candidate";
import {
  createCharacterSideProfileCandidate,
  createCharacterSideProfileCandidateAcceptance,
} from "@/lib/projects/character-side-profile-candidate-record";
import {
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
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

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "character-side-store-"));
process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");

const store = await import("@/lib/projects/character-side-profile-candidate-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const db = cockpitDb();

after(() => {
  delete process.env.COCKPIT_DB_PATH;
  fs.rmSync(sandbox, { recursive: true, force: true });
});

const digest = (value) => createHash("sha256").update(value).digest("hex");
/*
 * REGISTRY 15 (2026-09-05): the live Side is v8, a SINGLE-INPUT Recipe that
 * declares the 1216x1632 canvas. The record derives the expected package from
 * the Recipe DEFINITION (qwenImageEdit2511ManagedReferencePackage), and a
 * Recipe with a canvas resolves to the PROJECT-KEYFRAME fork, whose graph
 * takes a declared width and height, so official-full evidence on a live Side
 * candidate is refused at issue (the last test holds that). The evidence here
 * is DERIVED from the adapter over the live Recipe, never retyped; the same
 * test pins the derived id against the fork's OWN constant, which is the fact
 * worth pinning. History: until registry 12 this fixture carried a wardrobe
 * artifact and the two-reference package (retired under
 * CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5); registry 13 and 14 ran Side v6
 * and v7 on official-full, and v7 lives on in the history catalog as
 * CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7.
 */
const livePackage = qwenImageEdit2511ManagedReferencePackage(
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
);
const packageEvidence = {
  artifactId: livePackage.packageId,
  revisionId: livePackage.packageRevision,
  rawSourceSha256: livePackage.rawSourceSha256,
  sourceGraphSha256: livePackage.sourceGraphSha256,
  modelManifestSha256: livePackage.modelManifestSha256,
  operationalStatusAtIssue: "unverified",
};

function makeCandidate(characterId = `actor-${randomUUID()}`, patch = {}) {
  const bytes = Buffer.from(`front source for ${characterId}`);
  const sha256 = digest(bytes);
  return createCharacterSideProfileCandidate({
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
      selectedAt: "2026-07-14T14:00:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence,
    ...patch,
  });
}

function insertCandidateSql(candidate, verb = "INSERT", database = db) {
  return database.prepare(
    `${verb} INTO character_reference_candidates (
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
    candidate.targetView,
    candidate.characterRevision,
    candidate.sourceSnapshotSha256,
    candidate.targetSlotSnapshotSha256,
    candidate.intent.exactPromptSha256,
    candidate.intentSha256,
    candidate.package.revisionId,
    candidate.package.sourceGraphSha256,
    candidate.package.modelManifestSha256,
    candidate.package.operationalStatusAtIssue,
    JSON.stringify(candidate),
    candidate.issuedAt,
  );
}

function insertAcceptanceSql(acceptance) {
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
    acceptance.targetView,
    acceptance.characterRevision,
    acceptance.sourceSnapshotSha256,
    acceptance.targetSlotSnapshotSha256,
    acceptance.exactPromptSha256,
    acceptance.intentSha256,
    JSON.stringify(acceptance),
    acceptance.acceptedAt,
  );
}

test("candidate and producer acceptance append, read, and replay without replacement", () => {
  const candidate = makeCandidate("store-actor");
  assert.deepEqual(store.insertCharacterSideProfileCandidate(candidate), candidate);
  assert.deepEqual(store.readCharacterSideProfileCandidate(candidate.id), candidate);
  assert.deepEqual(store.latestCharacterSideProfileCandidate(candidate.characterId), candidate);
  assert.equal(store.readCharacterSideProfileAcceptance(candidate.id), null);

  const acceptance = createCharacterSideProfileCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-14T14:05:00.000Z",
    candidate,
    proof: characterSideProfileAcceptanceProof(candidate),
  });
  const first = store.commitCharacterSideProfileAcceptance(acceptance);
  assert.equal(first.outcome, "accepted");
  assert.deepEqual(first.acceptance, acceptance);
  assert.deepEqual(store.readCharacterSideProfileAcceptance(candidate.id), acceptance);

  const replay = store.commitCharacterSideProfileAcceptance(acceptance);
  assert.equal(replay.outcome, "already-accepted");
  assert.deepEqual(replay.acceptance, acceptance);
  assert.equal(
    db.prepare(
      "SELECT count(*) AS n FROM character_reference_candidate_acceptances WHERE candidate_id = ?",
    ).get(candidate.id).n,
    1,
  );
});

test("latest projection uses append sequence and never revises older evidence", () => {
  const characterId = "latest-actor";
  const first = makeCandidate(characterId, {
    issuedAt: "2026-07-14T14:01:00.000Z",
  });
  const second = makeCandidate(characterId, {
    issuedAt: "2026-07-14T14:01:00.000Z",
  });
  store.insertCharacterSideProfileCandidate(first);
  store.insertCharacterSideProfileCandidate(second);
  assert.deepEqual(store.latestCharacterSideProfileCandidate(characterId), second);
  assert.deepEqual(store.readCharacterSideProfileCandidate(first.id), first);
});

test("direct SQL rejects missing and conditionally malformed target-slot evidence", () => {
  for (const mutate of [
    (copy) => { delete copy.targetSlot.state; },
    (copy) => { copy.targetSlot.extra = true; },
    (copy) => { copy.targetSlot = { state: "present" }; },
  ]) {
    const valid = makeCandidate();
    const invalid = structuredClone(valid);
    mutate(invalid);
    assert.throws(
      () => insertCandidateSql(invalid),
      /malformed Character Side candidate evidence/i,
    );
  }
});

test("direct SQL rejects parser-invalid nested candidate evidence and false hashes", () => {
  for (const mutate of [
    (copy) => { copy.package.extra = "unchecked-nested-field"; },
    (copy) => { copy.recipe.extra = "unchecked-nested-field"; },
    (copy) => { copy.sourceArtifact.extra = "unchecked-nested-field"; },
    (copy) => { copy.candidateSha256 = "f".repeat(64); },
  ]) {
    const invalid = structuredClone(makeCandidate());
    mutate(invalid);
    assert.throws(
      () => insertCandidateSql(invalid),
      /malformed Character Side candidate evidence/i,
    );
  }
});

test("Side compatibility adapter preserves its public store error identity", () => {
  const malformed = structuredClone(makeCandidate());
  malformed.candidateSha256 = "f".repeat(64);
  assert.throws(
    () => store.insertCharacterSideProfileCandidate(malformed),
    (error) =>
      error instanceof store.CharacterSideProfileEvidenceStoreError
      && error.name === "CharacterSideProfileEvidenceStoreError"
      && error.message === "Refusing malformed Character Side candidate evidence.",
  );
});

test("an unregistered raw SQLite writer fails closed on valid candidate evidence", () => {
  const raw = new DatabaseSync(process.env.COCKPIT_DB_PATH);
  try {
    raw.exec("PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;");
    const candidate = makeCandidate();
    assert.throws(
      () => insertCandidateSql(candidate, "INSERT", raw),
      /no such function: zb_character_managed_reference_candidate_valid/i,
    );
    assert.deepEqual(store.insertCharacterSideProfileCandidate(candidate), candidate);
  } finally {
    raw.close();
  }
});

test("producer acceptance atomically rejects a superseded candidate", () => {
  const characterId = "superseded-acceptance-actor";
  const first = makeCandidate(characterId);
  const second = makeCandidate(characterId);
  store.insertCharacterSideProfileCandidate(first);
  store.insertCharacterSideProfileCandidate(second);
  const acceptance = createCharacterSideProfileCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-14T14:05:00.000Z",
    candidate: first,
    proof: characterSideProfileAcceptanceProof(first),
  });

  assert.throws(
    () => store.commitCharacterSideProfileAcceptance(acceptance),
    (error) => error instanceof store.CharacterSideProfileCandidateSupersededError,
  );
  assert.equal(
    db.prepare(
      "SELECT count(*) AS n FROM character_reference_candidate_acceptances WHERE candidate_id = ?",
    ).get(first.id).n,
    0,
  );
});

test("SQLite makes candidate evidence update/delete/replace immutable", () => {
  const candidate = makeCandidate();
  store.insertCharacterSideProfileCandidate(candidate);
  assert.throws(
    () => db.prepare(
      "UPDATE character_reference_candidates SET issued_at = ? WHERE candidate_id = ?",
    ).run("changed", candidate.id),
    /immutable/i,
  );
  assert.throws(
    () => db.prepare(
      "DELETE FROM character_reference_candidates WHERE candidate_id = ?",
    ).run(candidate.id),
    /immutable/i,
  );
  assert.throws(
    () => insertCandidateSql(candidate, "INSERT OR REPLACE"),
    /replacement rejected/i,
  );
  assert.deepEqual(store.readCharacterSideProfileCandidate(candidate.id), candidate);
});

test("SQLite rejects prompt text in acceptance JSON and makes valid acceptance immutable", () => {
  const candidate = makeCandidate();
  store.insertCharacterSideProfileCandidate(candidate);
  const acceptance = createCharacterSideProfileCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-14T14:10:00.000Z",
    candidate,
    proof: characterSideProfileAcceptanceProof(candidate),
  });
  const polluted = {
    ...structuredClone(acceptance),
    exactPrompt: candidate.intent.exactPrompt,
  };
  assert.throws(
    () => insertAcceptanceSql(polluted),
    /malformed Character Side producer acceptance evidence/i,
  );

  store.commitCharacterSideProfileAcceptance(acceptance);
  assert.throws(
    () => db.prepare(
      "UPDATE character_reference_candidate_acceptances SET accepted_at = ? WHERE candidate_id = ?",
    ).run("changed", candidate.id),
    /immutable/i,
  );
  assert.throws(
    () => db.prepare(
      "DELETE FROM character_reference_candidate_acceptances WHERE candidate_id = ?",
    ).run(candidate.id),
    /immutable/i,
  );
});

test("SQLite rejects an acceptance whose claimed digest is not canonical", () => {
  const candidate = makeCandidate();
  store.insertCharacterSideProfileCandidate(candidate);
  const acceptance = structuredClone(createCharacterSideProfileCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-14T14:10:00.000Z",
    candidate,
    proof: characterSideProfileAcceptanceProof(candidate),
  }));
  acceptance.acceptanceSha256 = "f".repeat(64);
  assert.throws(
    () => insertAcceptanceSql(acceptance),
    /malformed Character Side producer acceptance evidence/i,
  );
});

test("registry 15: the live Side runs on the project-keyframe fork, and official-full evidence is refused at issue", () => {
  assert.equal(livePackage.packageId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.notEqual(livePackage.packageId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.throws(
    () => makeCandidate("official-full-actor", {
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
      error.name === "CharacterSideProfileEvidenceIntegrityError"
      && /outside the fixed Recipe/i.test(error.message),
  );
});
