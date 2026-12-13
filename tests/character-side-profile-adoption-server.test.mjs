import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const sandbox = await fs.mkdtemp(
  path.join(os.tmpdir(), "character-side-adoption-server-"),
);
const dataDir = path.join(sandbox, "data");
const outputDir = path.join(sandbox, "output");
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.COMFY_OUTPUT_DIR = outputDir;
await Promise.all([
  fs.mkdir(dataDir, { recursive: true }),
  fs.mkdir(outputDir, { recursive: true }),
]);

const qwen = await import("@/lib/comfy/qwen-image-edit-2511-official-full");
const fork = await import("@/lib/comfy/qwen-image-edit-2511-project-keyframe");
const recipes = await import("@/lib/projects/character-managed-reference-recipe");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const {
  appendGenerationReceiptArtifact,
  generationReceiptArtifactBindingId,
} = await import("@/lib/receipts/artifacts");
const { initializeGenerationReceipt } = await import("@/lib/receipts/ledger");
const candidateContract = await import(
  "@/lib/projects/character-side-profile-candidate"
);
const candidateRecord = await import(
  "@/lib/projects/character-side-profile-candidate-record"
);
const candidateStore = await import(
  "@/lib/projects/character-side-profile-candidate-store"
);
const adoptionStore = await import(
  "@/lib/projects/character-side-profile-adoption-store"
);
const adoptionServer = await import(
  "@/lib/projects/character-side-profile-adoption-server"
);
const outputRecord = await import(
  "@/lib/projects/character-side-profile-output-candidate"
);
const reviewContract = await import(
  "@/lib/projects/character-side-profile-review-contract"
);
const reviewServer = await import(
  "@/lib/projects/character-side-profile-review"
);
const workflowContract = await import(
  "@/lib/projects/character-side-profile-workflow-package-contract"
);
const characterStore = await import("@/lib/projects/character-store");
const { cockpitDb } = await import("@/lib/server/sqlite");

const db = cockpitDb();
const charactersFile = path.join(dataDir, "characters.json");
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
// Registry 13 (2026-09-05): Side v6 is a SINGLE-INPUT Recipe on the
// single-reference package, like Full Body v5. A front-facing Full Body handed
// in as Image 2 made Qwen copy that pose (Side turned only the head), measured
// three times on a being of light; the whole body is now built from the
// portrait alone. The two-input Side v5 lives on in the history catalog only.
// Registry 14 (same day) kept Side v7 on that package and let the reviewed
// Full Body be the source. Registry 15 (same day, third time): Side v8
// declares the 1216x1632 canvas, and a canvas needs the PROJECT-KEYFRAME fork
// (an EmptySD3LatentImage at the declared size, the same conditioning and
// sampler path, a byte-identical model manifest), so the live Side no longer
// runs on official-full. The evidence below is DERIVED from the adapter over
// the live Recipe, never retyped; the first test pins the id against the
// fork's OWN constant, which is the fact worth pinning. Official-full v7 is
// CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7 in the history catalog.
const livePackage = qwen.qwenImageEdit2511ManagedReferencePackage(
  recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
);
const packageEvidence = {
  artifactId: livePackage.packageId,
  revisionId: livePackage.packageRevision,
  rawSourceSha256: livePackage.rawSourceSha256,
  sourceGraphSha256: livePackage.sourceGraphSha256,
  modelManifestSha256: livePackage.modelManifestSha256,
  operationalStatusAtIssue: "sovereign",
};

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  await fs.rm(sandbox, { recursive: true, force: true });
});

function allAnswers(response = "yes") {
  return Object.fromEntries(
    reviewContract.CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS.map(
      ({ id }) => [id, response],
    ),
  );
}

async function writeOutput(ref, bytes) {
  const file = path.join(outputDir, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  return {
    file,
    sha256: sha256(bytes),
    byteLength: bytes.byteLength,
  };
}

async function fixture({ withSide = false, withReviewedBody = false } = {}) {
  const runId = randomUUID();
  const characterId = `adoption-actor-${randomUUID()}`;
  const revision = "2026-07-14T16:00:00.000Z";
  const sourceRef = {
    filename: `${characterId}-front.png`,
    subfolder: `character-library/${characterId}`,
    type: "output",
  };
  const sourceIdentity = await writeOutput(
    sourceRef,
    Buffer.from(`front source bytes:${characterId}`),
  );
  const selectedArtifact = {
    ref: sourceRef,
    artifactId: `sha256:${sourceIdentity.sha256}`,
    artifactSha256: sourceIdentity.sha256,
    byteLength: sourceIdentity.byteLength,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-14T15:55:00.000Z",
  };
  /*
   * A REVIEWED Full Body on the record (2026-09-05): a turn binds it as
   * Image 1 by itself, so the candidate's sourceArtifact is the body's
   * synthesized artifact while the character's selection stays the front.
   */
  let bodyRef = null;
  let bodyProvenance = null;
  if (withReviewedBody) {
    bodyRef = {
      filename: `${characterId}-body.png`,
      subfolder: "character-library/full-body-candidates",
      type: "output",
    };
    const bodyIdentity = await writeOutput(bodyRef, Buffer.from(`reviewed body bytes:${characterId}`));
    bodyProvenance = {
      version: 1,
      kind: "reviewed-workflow-package-adoption",
      adoptionId: randomUUID(),
      runId: randomUUID(),
      candidateId: randomUUID(),
      acceptanceId: randomUUID(),
      outputCandidateSha256: sha256(`body output candidate:${characterId}`),
      outputReceiptEventId: sha256(`body output receipt:${characterId}`),
      artifactSha256: bodyIdentity.sha256,
      byteLength: bodyIdentity.byteLength,
      humanReviewEventId: sha256(`body review:${characterId}`),
      adopterId: "producer-fixture",
      adoptedAt: "2026-07-14T15:40:00.000Z",
    };
  }
  const sourceArtifact = withReviewedBody
    ? {
      ref: bodyRef,
      artifactId: `sha256:${bodyProvenance.artifactSha256}`,
      artifactSha256: bodyProvenance.artifactSha256,
      byteLength: bodyProvenance.byteLength,
      provenance: "generated-derivative",
      selectedFrom: { kind: "managed-view", view: "body" },
      selectedAt: bodyProvenance.adoptedAt,
    }
    : selectedArtifact;
  // No supporting wardrobe artifact: since Side v6 the portrait is the only
  // input, and the live candidate record REFUSES one ("outside the fixed
  // Recipe"), so a Side no longer needs an adopted Full Body to be issued.

  let sideRef = null;
  let sideIdentity = null;
  let targetSlot = { state: "empty" };
  if (withSide) {
    sideRef = {
      filename: `${characterId}-prior-side.png`,
      subfolder: `character-library/${characterId}`,
      type: "output",
    };
    sideIdentity = await writeOutput(
      sideRef,
      Buffer.from(`prior side bytes:${characterId}`),
    );
    targetSlot = {
      state: "present",
      ref: sideRef,
      artifactId: `sha256:${sideIdentity.sha256}`,
      artifactSha256: sideIdentity.sha256,
      byteLength: sideIdentity.byteLength,
    };
  }

  const candidate = candidateRecord.createCharacterSideProfileCandidate({
    id: randomUUID(),
    issuedAt: "2026-07-14T16:01:00.000Z",
    characterId,
    characterRevision: revision,
    sourceArtifact,
    targetSlot,
    packageEvidence,
  });
  const acceptance = candidateRecord.createCharacterSideProfileCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-14T16:02:00.000Z",
    candidate,
    proof: candidateContract.characterSideProfileAcceptanceProof(candidate),
  });
  candidateStore.insertCharacterSideProfileCandidate(candidate);
  assert.equal(
    candidateStore.commitCharacterSideProfileAcceptance(acceptance).outcome,
    "accepted",
  );

  const resourceSource = { candidate, acceptance };
  const resource = {
    type: workflowContract.CHARACTER_SIDE_PROFILE_RESOURCE_TYPE,
    id: characterId,
    sourceSnapshot: resourceSource,
    sourceSha256:
      workflowContract.characterSideProfileWorkflowPackageSourceSha256(
        resourceSource,
      ),
  };
  const payload = workflowContract.createCharacterSideProfileWorkflowPackagePayload({
    runId,
    candidate,
    acceptance,
    referenceImageSelector: `zerobandwidth-runs/${runId}/reference-image.png`,
  });
  const receiptTime = "2026-07-14T16:03:00.000Z";
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, resource_type, resource_id,
       shot_id, stage, parent_id, payload_json, result_json,
       created_at, updated_at, started_at
     ) VALUES (
       ?, 'workflow-package', 'gpu', 'admitting', '__library__', ?, ?,
       NULL, NULL, NULL, ?, '{}', ?, ?, ?
     )`,
  ).run(
    runId,
    workflowContract.CHARACTER_SIDE_PROFILE_RESOURCE_TYPE,
    characterId,
    JSON.stringify(payload),
    receiptTime,
    receiptTime,
    receiptTime,
  );

  const graph = { "1": { class_type: "ExactQwenFixture", inputs: {} } };
  const graphSha256 = stableJsonSha256(graph);
  initializeGenerationReceipt({
    runId,
    evidenceEpoch: workflowContract.CHARACTER_SIDE_PROFILE_EVIDENCE_EPOCH,
    recordedAt: receiptTime,
    evidence: {
      intent: {
        state: "present",
        payload: { contractVersion: 1, characterId, candidateId: candidate.id },
      },
      "workflow-package": {
        state: "present",
        payload: {
          contractVersion: 1,
          // The package the live Side compiles on (registry 15: the fork),
          // the same facts the candidate's evidence carries.
          packageId: livePackage.packageId,
          revisionId: livePackage.packageRevision,
          rawSourceSha256: livePackage.rawSourceSha256,
          sourceGraphSha256: livePackage.sourceGraphSha256,
          resource,
        },
      },
      "declared-bindings": {
        state: "present",
        payload: { contractVersion: 1, slots: [] },
      },
      "submitted-graph": {
        state: "present",
        payload: { contractVersion: 1, graphSha256, graph },
      },
      "executed-graph": {
        state: "present",
        payload: { contractVersion: 1, graphSha256, graph },
      },
    },
  });
  db.prepare(
    "UPDATE cockpit_jobs SET status = 'running', updated_at = ? WHERE id = ?",
  ).run(receiptTime, runId);

  const outputRef = {
    filename: `${runId}.png`,
    subfolder: "character-library/side-candidates",
    type: "output",
  };
  const outputIdentity = await writeOutput(
    outputRef,
    Buffer.from(`reviewed output bytes:${runId}`),
  );
  const outputBindingId = generationReceiptArtifactBindingId({
    link: "output-artifact",
    role: workflowContract.CHARACTER_SIDE_PROFILE_OUTPUT_ROLE,
    ordinal: 0,
  });
  const outputReceipt = appendGenerationReceiptArtifact({
    runId,
    evidenceEpoch: workflowContract.CHARACTER_SIDE_PROFILE_EVIDENCE_EPOCH,
    link: "output-artifact",
    role: workflowContract.CHARACTER_SIDE_PROFILE_OUTPUT_ROLE,
    ordinal: 0,
    mediaKind: "image",
    state: "present",
    artifact: {
      sha256: outputIdentity.sha256,
      byteLength: outputIdentity.byteLength,
      locator: outputRef,
    },
    producer: { state: "present", runId, bindingId: outputBindingId },
    derivedFrom: {
      state: "not-applicable",
      reason: "Focused reviewed-adoption fixture.",
    },
    recordedAt: receiptTime,
  });
  const outputCandidate = outputRecord.createCharacterSideProfileOutputCandidate({
    runId,
    characterId,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    outputReceiptEventId: outputReceipt.event.eventId,
    artifact: {
      sha256: outputIdentity.sha256,
      byteLength: outputIdentity.byteLength,
      ref: outputRef,
    },
    settledAt: outputReceipt.event.recordedAt,
  });
  assert.equal(
    candidateStore.recordCharacterSideProfileOutputCandidate(outputCandidate)
      .outcome,
    "recorded",
  );
  db.prepare(
    `UPDATE cockpit_jobs
        SET status = 'succeeded', updated_at = ?, finished_at = ?
      WHERE id = ?`,
  ).run(receiptTime, receiptTime, runId);

  const reviewInput = reviewContract.characterSideProfileHumanReviewInput({
    characterId,
    candidateId: candidate.id,
    runId,
    outputReceiptEventId: outputCandidate.outputReceiptEventId,
    outputSha256: outputCandidate.artifact.sha256,
    humanAttestation: true,
    reviewerId: "producer-fixture",
    answers: allAnswers(),
    note: "Exact reviewed Side output is acceptable.",
  });
  await reviewServer.recordCharacterSideProfileHumanReview(reviewInput);
  const review = reviewServer.readCharacterSideProfileHumanReview(runId);
  assert.ok(review);

  const character = {
    id: characterId,
    name: "Adoption Fixture",
    description: "Exact Source authority must remain unchanged.",
    image: sourceRef,
    sourceArtifact: selectedArtifact,
    views: {
      front: sourceRef,
      ...(sideRef ? { side: sideRef } : {}),
      ...(bodyRef ? { body: bodyRef } : {}),
    },
    ...(bodyProvenance ? { viewProvenance: { body: bodyProvenance } } : {}),
    versions: [],
    promptId: null,
    createdAt: "2026-07-14T15:50:00.000Z",
    updatedAt: revision,
  };
  await fs.writeFile(
    charactersFile,
    JSON.stringify({ characters: [character] }, null, 2),
    "utf8",
  );
  const proof = {
    version: 1,
    characterId,
    characterRevision: candidate.characterRevision,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    runId,
    outputCandidateSha256: outputCandidate.outputCandidateSha256,
    outputReceiptEventId: outputCandidate.outputReceiptEventId,
    outputSha256: outputCandidate.artifact.sha256,
    humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256,
    sourceSnapshotSha256: candidate.sourceSnapshotSha256,
    targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    humanAdoptionAttestation: true,
    adopterId: "producer-fixture",
  };
  return {
    acceptance,
    candidate,
    character,
    outputCandidate,
    outputIdentity,
    outputRef,
    proof,
    review,
    runId,
    sideRef,
    sourceArtifact,
    selectedArtifact,
    sourceIdentity,
    bodyRef,
  };
}

test("a Side bound to the reviewed Full Body adopts without moving the selection, and the authority check reads the same resolver", async () => {
  const subject = await fixture({ withReviewedBody: true });
  assert.equal(subject.candidate.sourceArtifact.selectedFrom.view, "body", "the candidate bound the body");
  assert.equal(subject.selectedArtifact.selectedFrom.view, "front", "the character's selection is the front");
  // Registry 15: the live Side is v8 and runs on the project-keyframe fork.
  // The id is pinned against the fork's own constant (and NOT official-full's),
  // so the derived `packageEvidence` above cannot pass as a tautology.
  assert.equal(subject.candidate.recipe.version, "8");
  assert.equal(
    subject.candidate.package.artifactId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.notEqual(subject.candidate.package.artifactId, qwen.QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.equal(
    subject.candidate.package.modelManifestSha256,
    qwen.QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
    "the fork loads the same weights as official-full",
  );

  const first = await adoptionServer.adoptReviewedCharacterSideProfile(subject.proof);
  assert.equal(first.outcome, "adopted");
  assert.deepEqual(first.character.views.side, subject.outputRef);
  assert.deepEqual(first.character.sourceArtifact, subject.selectedArtifact, "adoption did not move the selection to the body");
  assert.deepEqual(first.character.image, subject.selectedArtifact.ref, "the display mirror follows the selection");
  assert.deepEqual(first.character.views.body, subject.bodyRef, "the body it turned from is still there");

  const replay = await adoptionServer.adoptReviewedCharacterSideProfile(subject.proof);
  assert.equal(replay.outcome, "already-adopted");
});

test("explicit approved adoption mutates only Side and replays one immutable row", async () => {
  const subject = await fixture();
  assert.equal(adoptionStore.readCharacterSideProfileAdoption(subject.runId), null);
  assert.deepEqual(
    (await characterStore.getCharacter(subject.character.id)).sourceArtifact,
    subject.sourceArtifact,
  );

  const first = await adoptionServer.adoptReviewedCharacterSideProfile(
    subject.proof,
  );
  assert.equal(first.outcome, "adopted");
  assert.equal(first.repaired, false);
  assert.deepEqual(first.character.views.side, subject.outputRef);
  assert.deepEqual(first.character.sourceArtifact, subject.sourceArtifact);
  assert.deepEqual(first.character.image, subject.sourceArtifact.ref);
  assert.equal(first.character.versions.length, 0);
  assert.equal(first.adoption.archiveVersionId, null);
  assert.deepEqual(
    adoptionStore.readCharacterSideProfileAdoption(subject.runId),
    first.adoption,
  );

  const replay = await adoptionServer.adoptReviewedCharacterSideProfile(
    subject.proof,
  );
  assert.equal(replay.outcome, "already-adopted");
  assert.equal(replay.repaired, false);
  assert.equal(replay.adoption.adoptionSha256, first.adoption.adoptionSha256);
  assert.equal(
    db.prepare(
      "SELECT count(*) AS n FROM character_reference_reviewed_adoptions WHERE run_id = ?",
    ).get(subject.runId).n,
    1,
  );

  assert.throws(
    () => db.prepare(
      "UPDATE character_reference_reviewed_adoptions SET adopter_id = ? WHERE run_id = ?",
    ).run("another-producer", subject.runId),
    /immutable/i,
  );
  assert.throws(
    () => db.prepare(
      "DELETE FROM character_reference_reviewed_adoptions WHERE run_id = ?",
    ).run(subject.runId),
    /immutable/i,
  );
});

test("repairs the JSON-committed/SQLite-rolled-back crash window without a second archive", async () => {
  const subject = await fixture({ withSide: true });
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterSideProfile(subject.proof, {
      insertAdoption() {
        throw new Error("simulated adoption-row write failure");
      },
    }),
    /simulated adoption-row write failure/i,
  );
  assert.equal(adoptionStore.readCharacterSideProfileAdoption(subject.runId), null);
  const stranded = await characterStore.getCharacter(subject.character.id);
  assert.deepEqual(stranded.views.side, subject.outputRef);
  assert.deepEqual(stranded.sourceArtifact, subject.sourceArtifact);
  assert.equal(stranded.versions.length, 1);
  const strandedAdoptionId = stranded.viewProvenance.side.adoptionId;

  await assert.rejects(
    adoptionServer.adoptReviewedCharacterSideProfile({
      ...subject.proof,
      adopterId: "different-producer",
    }),
    (error) => error.code === "adoption-integrity",
  );
  assert.equal(adoptionStore.readCharacterSideProfileAdoption(subject.runId), null);
  assert.equal(
    (await characterStore.getCharacter(subject.character.id)).versions.length,
    1,
  );

  const repaired = await adoptionServer.adoptReviewedCharacterSideProfile(
    subject.proof,
  );
  assert.equal(repaired.outcome, "already-adopted");
  assert.equal(repaired.repaired, true);
  assert.equal(repaired.adoption.id, strandedAdoptionId);
  assert.equal(repaired.character.versions.length, 1);
  assert.equal(
    repaired.character.versions[0].archivedByAdoptionId,
    strandedAdoptionId,
  );
  assert.deepEqual(repaired.character.versions[0].ref, subject.sideRef);
  assert.deepEqual(repaired.character.sourceArtifact, subject.sourceArtifact);
  assert.equal(
    db.prepare(
      "SELECT count(*) AS n FROM character_reference_reviewed_adoptions WHERE run_id = ?",
    ).get(subject.runId).n,
    1,
  );
});

test("fails closed on proof drift, non-passing review, and changed output bytes", async () => {
  const proofDrift = await fixture();
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterSideProfile({
      ...proofDrift.proof,
      outputSha256: "f".repeat(64),
    }),
    (error) => error.code === "evidence-mismatch",
  );
  assert.equal(
    adoptionStore.readCharacterSideProfileAdoption(proofDrift.runId),
    null,
  );

  const reviewDrift = await fixture();
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterSideProfile(reviewDrift.proof, {
      readReview: () => ({
        ...reviewDrift.review,
        verdict: "partial",
        disposition: "inconclusive",
      }),
    }),
    (error) => error.code === "review-not-approved",
  );
  assert.equal(
    adoptionStore.readCharacterSideProfileAdoption(reviewDrift.runId),
    null,
  );

  const byteDrift = await fixture();
  await fs.writeFile(
    byteDrift.outputIdentity.file,
    "changed reviewed output bytes",
  );
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterSideProfile(byteDrift.proof),
    (error) => error.code === "character-stale"
      && error.cause?.code === "output-drift",
  );
  const unchanged = await characterStore.getCharacter(byteDrift.character.id);
  assert.equal(unchanged.views.side, undefined);
  assert.deepEqual(unchanged.sourceArtifact, byteDrift.sourceArtifact);
  assert.equal(
    adoptionStore.readCharacterSideProfileAdoption(byteDrift.runId),
    null,
  );

  const sourceDrift = await fixture({ withSide: true });
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterSideProfile(sourceDrift.proof, {
      insertAdoption() {
        throw new Error("leave recoverable provenance before Source drift");
      },
    }),
    /leave recoverable provenance before Source drift/i,
  );
  await fs.writeFile(sourceDrift.sourceIdentity.file, "changed Source bytes");
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterSideProfile(sourceDrift.proof),
    (error) => error.code === "character-stale"
      && error.cause?.code === "stale-source",
  );
  assert.equal(
    adoptionStore.readCharacterSideProfileAdoption(sourceDrift.runId),
    null,
  );
});
