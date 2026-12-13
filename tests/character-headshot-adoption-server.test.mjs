import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const sandbox = await fs.mkdtemp(
  path.join(os.tmpdir(), "character-headshot-adoption-server-"),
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
const recipes = await import(
  "@/lib/projects/character-managed-reference-recipe"
);
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const {
  appendGenerationReceiptArtifact,
  generationReceiptArtifactBindingId,
} = await import("@/lib/receipts/artifacts");
const { initializeGenerationReceipt } = await import("@/lib/receipts/ledger");
const candidateContract = await import(
  "@/lib/projects/character-managed-reference-candidate"
);
const candidateRecord = await import(
  "@/lib/projects/character-managed-reference-candidate-record"
);
const candidateStore = await import(
  "@/lib/projects/character-managed-reference-candidate-store"
);
const adoptionStore = await import(
  "@/lib/projects/character-headshot-adoption-store"
);
const adoptionServer = await import(
  "@/lib/projects/character-headshot-adoption-server"
);
const outputRecord = await import(
  "@/lib/projects/character-managed-reference-output-candidate"
);
const reviewContract = await import(
  "@/lib/projects/character-managed-reference-review-contract"
);
const reviewServer = await import(
  "@/lib/projects/character-headshot-review"
);
const workflowContract = await import(
  "@/lib/projects/character-headshot-workflow-package-contract"
);
const characterStore = await import("@/lib/projects/character-store");
const { cockpitDb } = await import("@/lib/server/sqlite");

const db = cockpitDb();
const charactersFile = path.join(dataDir, "characters.json");
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
// The package a LIVE Headshot candidate carries is whatever the adapter
// resolves for the live Recipe, never a literal: since registry 15
// (2026-09-05) the Headshot declares a 1216x1632 canvas and runs on the
// project-keyframe fork, and the candidate record refuses evidence naming
// any other package. This fixture is about adoption, not the package pin;
// the package id itself is pinned in the recipe and contract suites.
const headshotPackage = qwen.qwenImageEdit2511ManagedReferencePackage(
  recipes.CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
);
const packageEvidence = {
  artifactId: headshotPackage.packageId,
  revisionId: headshotPackage.packageRevision,
  rawSourceSha256: headshotPackage.rawSourceSha256,
  sourceGraphSha256: headshotPackage.sourceGraphSha256,
  modelManifestSha256: headshotPackage.modelManifestSha256,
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
    reviewContract.CHARACTER_HEADSHOT_REVIEW_QUESTIONS.map(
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

async function fixture({ withHeadshot = false, actor = "human" } = {}) {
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
  const sourceArtifact = {
    ref: sourceRef,
    artifactId: `sha256:${sourceIdentity.sha256}`,
    artifactSha256: sourceIdentity.sha256,
    byteLength: sourceIdentity.byteLength,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-14T15:55:00.000Z",
  };
  const sideRef = {
    filename: `${characterId}-existing-side.png`,
    subfolder: `character-library/${characterId}`,
    type: "output",
  };

  let headshotRef = null;
  let headshotIdentity = null;
  let targetSlot = { state: "empty" };
  if (withHeadshot) {
    headshotRef = {
      filename: `${characterId}-prior-headshot.png`,
      subfolder: `character-library/${characterId}`,
      type: "output",
    };
    headshotIdentity = await writeOutput(
      headshotRef,
      Buffer.from(`prior headshot bytes:${characterId}`),
    );
    targetSlot = {
      state: "present",
      ref: headshotRef,
      artifactId: `sha256:${headshotIdentity.sha256}`,
      artifactSha256: headshotIdentity.sha256,
      byteLength: headshotIdentity.byteLength,
    };
  }

  const candidate = candidateRecord.createCharacterHeadshotCandidate({
    id: randomUUID(),
    issuedAt: "2026-07-14T16:01:00.000Z",
    characterId,
    characterRevision: revision,
    sourceArtifact,
    targetSlot,
    packageEvidence,
  });
  const acceptance = candidateRecord.createCharacterHeadshotCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-14T16:02:00.000Z",
    candidate,
    proof: candidateContract.characterHeadshotAcceptanceProof(candidate),
  });
  candidateStore.insertCharacterHeadshotCandidate(candidate);
  assert.equal(
    candidateStore.commitCharacterHeadshotAcceptance(acceptance).outcome,
    "accepted",
  );

  const resourceSource = { candidate, acceptance };
  const resource = {
    type: workflowContract.CHARACTER_HEADSHOT_RESOURCE_TYPE,
    id: characterId,
    sourceSnapshot: resourceSource,
    sourceSha256:
      workflowContract.characterHeadshotWorkflowPackageSourceSha256(
        resourceSource,
      ),
  };
  const payload = workflowContract.createCharacterHeadshotWorkflowPackagePayload({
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
    workflowContract.CHARACTER_HEADSHOT_RESOURCE_TYPE,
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
    evidenceEpoch: workflowContract.CHARACTER_HEADSHOT_EVIDENCE_EPOCH,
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
          packageId: headshotPackage.packageId,
          revisionId: headshotPackage.packageRevision,
          rawSourceSha256: headshotPackage.rawSourceSha256,
          sourceGraphSha256: headshotPackage.sourceGraphSha256,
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
    subfolder: "character-library/headshot-candidates",
    type: "output",
  };
  const outputIdentity = await writeOutput(
    outputRef,
    Buffer.from(`reviewed output bytes:${runId}`),
  );
  const outputBindingId = generationReceiptArtifactBindingId({
    link: "output-artifact",
    role: workflowContract.CHARACTER_HEADSHOT_OUTPUT_ROLE,
    ordinal: 0,
  });
  const outputReceipt = appendGenerationReceiptArtifact({
    runId,
    evidenceEpoch: workflowContract.CHARACTER_HEADSHOT_EVIDENCE_EPOCH,
    link: "output-artifact",
    role: workflowContract.CHARACTER_HEADSHOT_OUTPUT_ROLE,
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
  const outputCandidate = outputRecord.createCharacterHeadshotOutputCandidate({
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
    candidateStore.recordCharacterHeadshotOutputCandidate(outputCandidate)
      .outcome,
    "recorded",
  );
  db.prepare(
    `UPDATE cockpit_jobs
        SET status = 'succeeded', updated_at = ?, finished_at = ?
      WHERE id = ?`,
  ).run(receiptTime, receiptTime, runId);

  const reviewInput = reviewContract.characterHeadshotHumanReviewInput({
    characterId,
    candidateId: candidate.id,
    runId,
    outputReceiptEventId: outputCandidate.outputReceiptEventId,
    outputSha256: outputCandidate.artifact.sha256,
    humanAttestation: actor === "human",
    ...(actor === "agent" ? { actor: "agent" } : {}),
    reviewerId: actor === "agent" ? "simulated-filmmaker:fixture" : "producer-fixture",
    answers: allAnswers(),
    note: "Exact reviewed Headshot output is acceptable.",
  });
  await reviewServer.recordCharacterHeadshotHumanReview(reviewInput);
  const review = reviewServer.readCharacterHeadshotHumanReview(runId);
  assert.ok(review);

  const character = {
    id: characterId,
    name: "Adoption Fixture",
    description: "Exact Source authority must remain unchanged.",
    image: sourceRef,
    sourceArtifact,
    views: {
      front: sourceRef,
      side: sideRef,
      ...(headshotRef ? { headshot: headshotRef } : {}),
    },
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
    humanAdoptionAttestation: actor === "human",
    ...(actor === "agent" ? { actor: "agent" } : {}),
    adopterId: actor === "agent" ? "simulated-filmmaker:fixture" : "producer-fixture",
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
    headshotRef,
    sideRef,
    sourceArtifact,
    sourceIdentity,
  };
}

test("explicit approved adoption mutates only Headshot and replays one immutable row", async () => {
  const subject = await fixture();
  assert.equal(adoptionStore.readCharacterHeadshotAdoption(subject.runId), null);
  assert.deepEqual(
    (await characterStore.getCharacter(subject.character.id)).sourceArtifact,
    subject.sourceArtifact,
  );

  const first = await adoptionServer.adoptReviewedCharacterHeadshot(
    subject.proof,
  );
  assert.equal(first.outcome, "adopted");
  assert.equal(first.repaired, false);
  assert.deepEqual(first.character.views.headshot, subject.outputRef);
  assert.deepEqual(first.character.views.side, subject.sideRef);
  assert.deepEqual(first.character.sourceArtifact, subject.sourceArtifact);
  assert.deepEqual(first.character.image, subject.sourceArtifact.ref);
  assert.equal(first.character.versions.length, 0);
  assert.equal(first.adoption.archiveVersionId, null);
  assert.deepEqual(
    adoptionStore.readCharacterHeadshotAdoption(subject.runId),
    first.adoption,
  );

  const replay = await adoptionServer.adoptReviewedCharacterHeadshot(
    subject.proof,
  );
  assert.equal(replay.outcome, "already-adopted");
  assert.equal(replay.repaired, false);
  assert.equal(replay.adoption.adoptionSha256, first.adoption.adoptionSha256);
  assert.deepEqual(replay.character.views.side, subject.sideRef);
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
  const subject = await fixture({ withHeadshot: true });
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterHeadshot(subject.proof, {
      insertAdoption() {
        throw new Error("simulated adoption-row write failure");
      },
    }),
    /simulated adoption-row write failure/i,
  );
  assert.equal(adoptionStore.readCharacterHeadshotAdoption(subject.runId), null);
  const stranded = await characterStore.getCharacter(subject.character.id);
  assert.deepEqual(stranded.views.headshot, subject.outputRef);
  assert.deepEqual(stranded.views.side, subject.sideRef);
  assert.deepEqual(stranded.sourceArtifact, subject.sourceArtifact);
  assert.equal(stranded.versions.length, 1);
  const strandedAdoptionId = stranded.viewProvenance.headshot.adoptionId;

  await assert.rejects(
    adoptionServer.adoptReviewedCharacterHeadshot({
      ...subject.proof,
      adopterId: "different-producer",
    }),
    (error) => error.code === "adoption-integrity",
  );
  assert.equal(adoptionStore.readCharacterHeadshotAdoption(subject.runId), null);
  assert.equal(
    (await characterStore.getCharacter(subject.character.id)).versions.length,
    1,
  );

  const repaired = await adoptionServer.adoptReviewedCharacterHeadshot(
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
  assert.deepEqual(repaired.character.versions[0].ref, subject.headshotRef);
  assert.deepEqual(repaired.character.views.side, subject.sideRef);
  assert.deepEqual(repaired.character.sourceArtifact, subject.sourceArtifact);
  assert.equal(
    db.prepare(
      "SELECT count(*) AS n FROM character_reference_reviewed_adoptions WHERE run_id = ?",
    ).get(subject.runId).n,
    1,
  );
});

test("fails closed on proof drift, non-passing review, and changed output bytes", async () => {
  const crossTarget = await fixture();
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterHeadshot(crossTarget.proof, {
      readCandidate: () => ({
        ...crossTarget.candidate,
        targetView: "side",
      }),
    }),
    (error) => error.code === "evidence-mismatch",
  );
  assert.deepEqual(
    (await characterStore.getCharacter(crossTarget.character.id)).views.side,
    crossTarget.sideRef,
  );

  const proofDrift = await fixture();
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterHeadshot({
      ...proofDrift.proof,
      outputSha256: "f".repeat(64),
    }),
    (error) => error.code === "evidence-mismatch",
  );
  assert.equal(
    adoptionStore.readCharacterHeadshotAdoption(proofDrift.runId),
    null,
  );

  const reviewDrift = await fixture();
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterHeadshot(reviewDrift.proof, {
      readReview: () => ({
        ...reviewDrift.review,
        verdict: "partial",
        disposition: "inconclusive",
      }),
    }),
    (error) => error.code === "review-not-approved",
  );
  assert.equal(
    adoptionStore.readCharacterHeadshotAdoption(reviewDrift.runId),
    null,
  );

  const byteDrift = await fixture();
  await fs.writeFile(
    byteDrift.outputIdentity.file,
    "changed reviewed output bytes",
  );
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterHeadshot(byteDrift.proof),
    (error) => error.code === "character-stale"
      && error.cause?.code === "output-drift",
  );
  const unchanged = await characterStore.getCharacter(byteDrift.character.id);
  assert.equal(unchanged.views.headshot, undefined);
  assert.deepEqual(unchanged.views.side, byteDrift.sideRef);
  assert.deepEqual(unchanged.sourceArtifact, byteDrift.sourceArtifact);
  assert.equal(
    adoptionStore.readCharacterHeadshotAdoption(byteDrift.runId),
    null,
  );

  const sourceDrift = await fixture({ withHeadshot: true });
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterHeadshot(sourceDrift.proof, {
      insertAdoption() {
        throw new Error("leave recoverable provenance before Source drift");
      },
    }),
    /leave recoverable provenance before Source drift/i,
  );
  await fs.writeFile(sourceDrift.sourceIdentity.file, "changed Source bytes");
  await assert.rejects(
    adoptionServer.adoptReviewedCharacterHeadshot(sourceDrift.proof),
    (error) => error.code === "character-stale"
      && error.cause?.code === "stale-source",
  );
  assert.equal(
    adoptionStore.readCharacterHeadshotAdoption(sourceDrift.runId),
    null,
  );
});


test("agent-reviewed output adopts only with explicit agent provenance, preserving the selected Source Artifact", async () => {
  const subject = await fixture({ actor: "agent" });
  const asHuman = { ...subject.proof, humanAdoptionAttestation: true }; delete asHuman.actor;
  await assert.rejects(adoptionServer.adoptReviewedCharacterHeadshot(asHuman), error => error.code === "evidence-mismatch");
  const result = await adoptionServer.adoptReviewedCharacterHeadshot(subject.proof);
  assert.equal(result.outcome, "adopted");
  assert.equal(result.adoption.adopterId, "simulated-filmmaker:fixture");
  assert.equal(result.adoption.humanReviewEventId, subject.review.eventId);
  assert.equal(subject.review.actor, "agent");
  assert.deepEqual(result.character.sourceArtifact, subject.sourceArtifact);
});
