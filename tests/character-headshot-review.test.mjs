import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const sandbox = await fs.mkdtemp(
  path.join(os.tmpdir(), "character-headshot-human-review-"),
);
const outputDir = path.join(sandbox, "output");
process.env.COCKPIT_DB_PATH = path.join(sandbox, "cockpit.db");
process.env.COMFY_OUTPUT_DIR = outputDir;
await fs.mkdir(outputDir, { recursive: true });

const { qwenImageEdit2511ManagedReferencePackage } = await import(
  "@/lib/comfy/qwen-image-edit-2511-official-full"
);
const { QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID } = await import(
  "@/lib/comfy/qwen-image-edit-2511-project-keyframe"
);
const { CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE } = await import(
  "@/lib/projects/character-managed-reference-recipe"
);
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const {
  generationReceiptArtifactBindingId,
  appendGenerationReceiptArtifact,
} = await import("@/lib/receipts/artifacts");
const {
  appendGenerationReceiptEvidence,
  initializeGenerationReceipt,
} = await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const {
  characterHeadshotAcceptanceProof,
} = await import("@/lib/projects/character-managed-reference-candidate");
const {
  createCharacterHeadshotCandidate,
  createCharacterHeadshotCandidateAcceptance,
} = await import("@/lib/projects/character-managed-reference-candidate-record");
const {
  createCharacterHeadshotOutputCandidate,
} = await import("@/lib/projects/character-managed-reference-output-candidate");
const reviewContract = await import(
  "@/lib/projects/character-managed-reference-review-contract"
);
const review = await import("@/lib/projects/character-headshot-review");
const {
  CHARACTER_HEADSHOT_EVIDENCE_EPOCH,
  CHARACTER_HEADSHOT_OUTPUT_ROLE,
  CHARACTER_HEADSHOT_RESOURCE_TYPE,
  characterHeadshotWorkflowPackageSourceSha256,
  createCharacterHeadshotWorkflowPackagePayload,
} = await import(
  "@/lib/projects/character-headshot-workflow-package-contract"
);
const { cockpitDb } = await import("@/lib/server/sqlite");

const db = cockpitDb();
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
// Registry 15 (2026-09-05): the live Headshot recipe (v3) declares a canvas,
// so the adapter resolves it to the project-keyframe fork rather than the
// official-full graph this fixture used to restate as literals. Every package
// fact below is derived from the adapter for the live recipe; the first test
// pins WHICH package that resolution names, so the derivation is not a
// tautology.
const pkg = qwenImageEdit2511ManagedReferencePackage(
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
);
const packageEvidence = {
  artifactId: pkg.packageId,
  revisionId: pkg.packageRevision,
  rawSourceSha256: pkg.rawSourceSha256,
  sourceGraphSha256: pkg.sourceGraphSha256,
  modelManifestSha256: pkg.modelManifestSha256,
  operationalStatusAtIssue: "sovereign",
};

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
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

function sourceCandidate(characterId) {
  const sourceBytes = Buffer.from(`front source ${characterId}`);
  const sourceSha256 = sha256(sourceBytes);
  return createCharacterHeadshotCandidate({
    id: randomUUID(),
    issuedAt: "2026-07-14T14:00:00.000Z",
    characterId,
    characterRevision: `revision-${randomUUID()}`,
    sourceArtifact: {
      ref: {
        filename: `${characterId}-front.png`,
        subfolder: `character-library/${characterId}`,
        type: "output",
      },
      artifactId: `sha256:${sourceSha256}`,
      artifactSha256: sourceSha256,
      byteLength: sourceBytes.byteLength,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-14T13:55:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence,
  });
}

async function fixture() {
  const runId = randomUUID();
  const characterId = `actor-${randomUUID()}`;
  const candidate = sourceCandidate(characterId);
  const acceptance = createCharacterHeadshotCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-14T14:01:00.000Z",
    candidate,
    proof: characterHeadshotAcceptanceProof(candidate),
  });
  const sourceSnapshot = { candidate, acceptance };
  const resource = {
    type: CHARACTER_HEADSHOT_RESOURCE_TYPE,
    id: characterId,
    sourceSnapshot,
    sourceSha256: characterHeadshotWorkflowPackageSourceSha256(sourceSnapshot),
  };
  const jobPayload = createCharacterHeadshotWorkflowPackagePayload({
    runId,
    candidate,
    acceptance,
    referenceImageSelector: `zerobandwidth-runs/${runId}/reference-image.png`,
  });
  const recordedAt = "2026-07-14T14:02:00.000Z";
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, resource_type, resource_id,
       shot_id, stage, parent_id, payload_json, result_json,
       created_at, updated_at, started_at, finished_at
     ) VALUES (
       ?, 'workflow-package', 'gpu', 'admitting', '__library__', ?, ?,
       NULL, NULL, NULL, ?, '{}', ?, ?, ?, ?
     )`,
  ).run(
    runId,
    CHARACTER_HEADSHOT_RESOURCE_TYPE,
    characterId,
    JSON.stringify(jobPayload),
    recordedAt,
    recordedAt,
    recordedAt,
    recordedAt,
  );

  const graph = { "1": { class_type: "TestNode", inputs: {} } };
  const graphSha256 = stableJsonSha256(graph);
  initializeGenerationReceipt({
    runId,
    evidenceEpoch: CHARACTER_HEADSHOT_EVIDENCE_EPOCH,
    recordedAt,
    evidence: {
      intent: {
        state: "present",
        payload: {
          contractVersion: 1,
          characterId,
          candidateId: candidate.id,
        },
      },
      "workflow-package": {
        state: "present",
        payload: {
          contractVersion: 1,
          packageId: pkg.packageId,
          revisionId: pkg.packageRevision,
          rawSourceSha256: pkg.rawSourceSha256,
          sourceGraphSha256: pkg.sourceGraphSha256,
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

  const bytes = Buffer.from(`reviewable headshot output ${runId}`);
  const ref = {
    filename: `${runId}.png`,
    subfolder: "character-library/headshot-candidates",
    type: "output",
  };
  const file = path.join(outputDir, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  const outputBindingId = generationReceiptArtifactBindingId({
    link: "output-artifact",
    role: CHARACTER_HEADSHOT_OUTPUT_ROLE,
    ordinal: 0,
  });
  const output = appendGenerationReceiptArtifact({
    runId,
    evidenceEpoch: CHARACTER_HEADSHOT_EVIDENCE_EPOCH,
    link: "output-artifact",
    role: CHARACTER_HEADSHOT_OUTPUT_ROLE,
    ordinal: 0,
    mediaKind: "image",
    state: "present",
    artifact: {
      sha256: sha256(bytes),
      byteLength: bytes.byteLength,
      locator: ref,
    },
    producer: {
      state: "present",
      runId,
      bindingId: outputBindingId,
    },
    derivedFrom: {
      state: "not-applicable",
      reason: "The focused fixture does not need an input relationship.",
    },
    recordedAt,
  });
  const outputCandidate = createCharacterHeadshotOutputCandidate({
    runId,
    characterId,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    outputReceiptEventId: output.event.eventId,
    artifact: {
      sha256: sha256(bytes),
      byteLength: bytes.byteLength,
      ref,
    },
    settledAt: recordedAt,
  });
  db.prepare(
    `UPDATE cockpit_jobs
        SET status = 'succeeded', updated_at = ?, finished_at = ?
      WHERE id = ?`,
  ).run(recordedAt, recordedAt, runId);
  const input = reviewContract.characterHeadshotHumanReviewInput({
    characterId,
    candidateId: candidate.id,
    runId,
    outputReceiptEventId: output.event.eventId,
    outputSha256: sha256(bytes),
    humanAttestation: true,
    reviewerId: "producer-fixture",
    answers: allAnswers(),
    note: "Reviewed against the exact receipt-bound headshot output.",
  });
  const dependencies = {
    readOutputCandidate: (requestedRunId) =>
      requestedRunId === runId ? outputCandidate : null,
  };
  return {
    bytes,
    candidate,
    characterId,
    dependencies,
    file,
    input,
    outputCandidate,
    ref,
    runId,
  };
}

test("appends and reads one human-only exact-output review with exact replay", async () => {
  const subject = await fixture();
  // The live Headshot (recipe v3, registry 15) runs on the project-keyframe
  // fork: a real pin against the named constant, not the adapter read back
  // to itself.
  assert.equal(
    subject.candidate.package.artifactId,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.equal(
    review.readCharacterHeadshotHumanReview(
      subject.runId,
      subject.dependencies,
    ),
    null,
  );

  const first = await review.recordCharacterHeadshotHumanReview(
    subject.input,
    subject.dependencies,
  );
  assert.equal(first.inserted, true);
  assert.equal(first.outputSha256, subject.input.outputSha256);
  assert.equal(first.verdict, "pass");
  assert.equal(first.disposition, "approved");

  const evidence = review.readCharacterHeadshotHumanReview(
    subject.runId,
    subject.dependencies,
  );
  assert.ok(evidence);
  assert.equal(evidence.eventId, first.eventId);
  assert.equal(evidence.characterId, subject.characterId);
  assert.equal(evidence.candidateId, subject.candidate.id);
  assert.equal(evidence.outputCandidateSha256, subject.outputCandidate.outputCandidateSha256);
  assert.equal(evidence.outputReceiptEventId, subject.input.outputReceiptEventId);
  assert.deepEqual(evidence.answers, allAnswers());
  assert.equal(evidence.verdict, "pass");
  assert.equal(evidence.disposition, "approved");

  const receipt = readGenerationReceipt(subject.runId);
  const verdict = receipt.links["human-verdict"].latestEvent;
  assert.equal(verdict.eventId, first.eventId);
  assert.equal(verdict.payload.actor, "human");
  assert.equal(verdict.payload.humanAttestation, true);
  assert.deepEqual(verdict.payload.authority, {
    automatedVerdictAllowed: false,
    characterMutationWritten: false,
    adoptionWritten: false,
  });
  assert.deepEqual(verdict.payload.claimBoundary, {
    reviewScope: "output-eligibility-only",
    adoptionRequired: true,
  });
  assert.equal("prompt" in verdict.payload, false);
  assert.equal("outputRef" in verdict.payload, false);

  const replay = await review.recordCharacterHeadshotHumanReview(
    subject.input,
    subject.dependencies,
  );
  assert.equal(replay.inserted, false);
  assert.equal(replay.eventId, first.eventId);
  assert.equal(
    readGenerationReceipt(subject.runId).history.filter(
      (event) => event.eventKey === first.eventKey,
    ).length,
    1,
  );
});

test("rejects a conflicting replay instead of revising the immutable verdict", async () => {
  const subject = await fixture();
  await review.recordCharacterHeadshotHumanReview(
    subject.input,
    subject.dependencies,
  );
  await assert.rejects(
    review.recordCharacterHeadshotHumanReview(
      { ...subject.input, note: "A later note cannot replace prior evidence." },
      subject.dependencies,
    ),
    /conflicting immutable Human Verdict/i,
  );
  const evidence = review.readCharacterHeadshotHumanReview(
    subject.runId,
    subject.dependencies,
  );
  assert.equal(evidence.note, subject.input.note);
});

test("fails closed on stale identities, non-human inputs, and caller-supplied authority", async () => {
  const subject = await fixture();
  for (const invalid of [
    { ...subject.input, characterId: "another-character" },
    { ...subject.input, candidateId: randomUUID() },
    { ...subject.input, outputReceiptEventId: "f".repeat(64) },
    { ...subject.input, outputSha256: "e".repeat(64) },
  ]) {
    await assert.rejects(
      review.recordCharacterHeadshotHumanReview(invalid, subject.dependencies),
      /exact settled output candidate/i,
    );
  }
  await assert.rejects(
    review.recordCharacterHeadshotHumanReview(
      { ...subject.input, humanAttestation: false },
      subject.dependencies,
    ),
    /input is malformed/i,
  );
  await assert.rejects(
    review.recordCharacterHeadshotHumanReview(
      { ...subject.input, prompt: "a caller-authored rewrite" },
      subject.dependencies,
    ),
    /input is malformed/i,
  );
  await assert.rejects(
    review.recordCharacterHeadshotHumanReview(
      { ...subject.input, verdict: "partial" },
      subject.dependencies,
    ),
    /input is malformed/i,
  );
  assert.equal(
    readGenerationReceipt(subject.runId).links["human-verdict"].state,
    "not-run",
  );
});

test("strictly re-hashes current local bytes before appending a verdict", async () => {
  const subject = await fixture();
  await fs.writeFile(subject.file, "changed bytes at the same output locator");
  await assert.rejects(
    review.recordCharacterHeadshotHumanReview(
      subject.input,
      subject.dependencies,
    ),
    /bytes no longer match the recorded identity/i,
  );
  assert.equal(
    readGenerationReceipt(subject.runId).links["human-verdict"].state,
    "not-run",
  );
});

test("rejects another output binding or a conflicting Human Verdict lane", async (t) => {
  await t.test("another output binding", async () => {
    const subject = await fixture();
    const bytes = Buffer.from("unexpected second output");
    const ref = {
      filename: `${randomUUID()}.png`,
      subfolder: "character-library/headshot-candidates",
      type: "output",
    };
    await fs.writeFile(path.join(outputDir, ref.subfolder, ref.filename), bytes);
    const bindingId = generationReceiptArtifactBindingId({
      link: "output-artifact",
      role: "unexpected-image",
      ordinal: 0,
    });
    appendGenerationReceiptArtifact({
      runId: subject.runId,
      evidenceEpoch: CHARACTER_HEADSHOT_EVIDENCE_EPOCH,
      link: "output-artifact",
      role: "unexpected-image",
      ordinal: 0,
      mediaKind: "image",
      state: "present",
      artifact: {
        sha256: sha256(bytes),
        byteLength: bytes.byteLength,
        locator: ref,
      },
      producer: { state: "present", runId: subject.runId, bindingId },
      derivedFrom: { state: "not-applicable", reason: "unexpected fixture" },
    });
    await assert.rejects(
      review.recordCharacterHeadshotHumanReview(
        subject.input,
        subject.dependencies,
      ),
      /sole canonical present generated-image/i,
    );
  });

  await t.test("conflicting Human Verdict event", async () => {
    const subject = await fixture();
    appendGenerationReceiptEvidence({
      runId: subject.runId,
      evidenceEpoch: CHARACTER_HEADSHOT_EVIDENCE_EPOCH,
      eventKey: "human-verdict:another-domain",
      link: "human-verdict",
      state: "present",
      payload: {
        contractVersion: 1,
        artifactSha256: subject.input.outputSha256,
        verdict: "pass",
        actor: "human",
        note: null,
      },
    });
    await assert.rejects(
      review.recordCharacterHeadshotHumanReview(
        subject.input,
        subject.dependencies,
      ),
      /conflicting immutable Human Verdict/i,
    );
  });
});

test("the server review module has no Character-store or adoption writer dependency", async () => {
  const source = await fs.readFile(
    new URL("../lib/projects/character-headshot-review.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /from\s+["']@\/lib\/projects\/character-store["']/);
  assert.doesNotMatch(source, /\badoptCharacter|\bsetCharacter|\bupdateCharacter/);
});


test("explicit simulated-filmmaker review keeps its agent attribution and cannot replay as a human", async () => {
  const subject = await fixture();
  const input = { ...subject.input, actor: "agent", humanAttestation: false, reviewerId: "simulated-filmmaker:fixture" };
  const first = await review.recordCharacterHeadshotHumanReview(input, subject.dependencies);
  const evidence = review.readCharacterHeadshotHumanReview(subject.runId, subject.dependencies);
  assert.equal(evidence.actor, "agent");
  const event = readGenerationReceipt(subject.runId).links["human-verdict"].latestEvent;
  assert.equal(event.eventId, first.eventId);
  assert.equal(event.payload.actor, "agent");
  assert.equal(event.payload.humanAttestation, false);
  const replay = await review.recordCharacterHeadshotHumanReview(input, subject.dependencies);
  assert.equal(replay.inserted, false);
  assert.equal(replay.eventId, first.eventId);
  await assert.rejects(review.recordCharacterHeadshotHumanReview(subject.input, subject.dependencies), /conflicting immutable/i);
  assert.equal(readGenerationReceipt(subject.runId).links["human-verdict"].latestEvent.eventId, first.eventId);
});
