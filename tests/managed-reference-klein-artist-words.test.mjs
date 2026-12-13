import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

/*
 * THE ARTIST'S WORDS, END TO END ON THE DGX SPARK (2026-09-28).
 *
 * The owner's Bandwidth Wisp Back came out of the klein lane as a human body
 * with legs: the Recipe's words ("the whole lower body ... in a neutral upright
 * posture") won over a picture that cannot show her back. He asked to see the
 * default words and change them before regenerating. This file runs the lane
 * he would regenerate on: the Spark profile, an uploaded headshot as identity
 * and an UPLOADED Full Body as Image 1, the real issue route, acceptance,
 * admission, the compiler, the receipt, settlement, Human Review and adoption.
 * Only the worker kick and the GPU are stood in for.
 *
 * What it holds: the words shown before Generate are the words a
 * recipe-authored candidate binds; the artist's words reach node 74 of the
 * submitted klein graph byte for byte (leading and trailing spaces and an
 * interior newline, so a trim anywhere on the path shows); the receipt and the
 * adopted view say whose words they were.
 */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();

const R = await import("@/lib/projects/character-managed-reference-recipe");
const candidateServer = await import("@/lib/projects/character-managed-reference-candidate-server");
const candidateContract = await import("@/lib/projects/character-managed-reference-candidate");
const store = await import("@/lib/projects/character-managed-reference-candidate-store");
const admission = await import("@/lib/projects/character-managed-reference-workflow-package-server");
const workflow = await import("@/lib/projects/character-managed-reference-workflow-package-contract");
const lifecycleRoutes = await import("@/lib/projects/character-managed-reference-lifecycle-route-server");
const { characterManagedReferenceRunAuthorizationProof } = await import("@/lib/projects/character-managed-reference-run-authorization");
const jobs = await import("@/lib/projects/gpu-job-store");
const runtime = await import("@/lib/receipts/workflow-package-runtime");
const compiler = await import("@/lib/comfy/workflow-package-server");
const adapters = await import("@/lib/projects/workflow-package-resource-adapter");
const reviewContract = await import("@/lib/projects/character-managed-reference-review-contract");
const reviewServer = await import("@/lib/projects/character-managed-reference-review");
const adoptionServer = await import("@/lib/projects/character-managed-reference-adoption-server");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { readWorkflowPackageRunQualification } = await import("@/lib/qualification/workflow-package-run-qualification");
const words = await import("@/lib/projects/character-managed-reference-words");
const { cockpitDb } = await import("@/lib/server/sqlite");

const BACK = R.CHARACTER_BACK_KLEIN_MANAGED_REFERENCE_RECIPE;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
/** The artist's words: leading and trailing spaces and an interior newline, so any trim on the path shows. */
const EDITED = "  Image 1 is the subject. Turn it all the way around to show its back,\nthe whole figure down to its lowest point, exactly as Image 1 shows it is made.  ";

async function writeOutput(ref, bytes) {
  const file = path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  return { sha256: sha256(bytes), byteLength: bytes.byteLength };
}

async function writeCharacters(characters) {
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "characters.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ characters }, null, 2), "utf8");
}

async function wispFixture({ description = "" } = {}) {
  const characterId = `words-lane-${randomUUID()}`;
  const subfolder = `character-library/${characterId}`;
  const headshotRef = { filename: "upload-headshot-1790000000000.png", subfolder, type: "output" };
  const headshot = await writeOutput(headshotRef, Buffer.from(`uploaded headshot:${characterId}`));
  const bodyRef = { filename: "upload-body-1790000000001.png", subfolder, type: "output" };
  const body = await writeOutput(bodyRef, Buffer.from(`uploaded full body, a plume of light:${characterId}`));
  const selection = {
    ref: headshotRef, artifactId: `sha256:${headshot.sha256}`, artifactSha256: headshot.sha256, byteLength: headshot.byteLength,
    provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-18T10:00:00.000Z",
  };
  const character = {
    id: characterId, name: "Words Wisp", description, image: headshotRef, sourceArtifact: selection,
    views: { headshot: headshotRef, body: bodyRef }, versions: [], promptId: null,
    createdAt: "2026-09-18T10:00:00.000Z", updatedAt: "2026-09-18T10:05:00.000Z",
  };
  await writeCharacters([character]);
  return { characterId, bodyRef, body };
}

async function issueByRoute(characterId, body) {
  const response = await lifecycleRoutes.issueRegisteredCharacterManagedReference(
    new Request(`http://localhost/api/characters/${characterId}/references/back/candidates`, { method: "POST", body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: characterId, targetView: "back" }) },
  );
  return { status: response.status, body: await response.json() };
}

/** Admit, compile, settle as the worker does, and return the Run with its compiled graph and output. */
async function admitAndSettle(candidate, acceptance, characterId) {
  const admitted = await admission.admitCharacterManagedReferenceWorkflowPackage(
    BACK,
    { characterId, candidateId: candidate.id, authorization: characterManagedReferenceRunAuthorizationProof(BACK, candidate, acceptance) },
    { ensureWorker() {} },
  );
  const job = jobs.getJob(admitted.runId);
  const payload = workflow.assertCharacterManagedReferenceWorkflowPackagePayload(BACK, job.payload);
  const compilation = await compiler.compileWorkflowPackage({
    artifactId: payload.package.artifactId,
    expectedRevisionId: payload.package.expectedRevisionId,
    bindings: payload.bindings,
  });
  const generation = jobs.bootWorkerGeneration("words-lane-worker");
  assert.equal(jobs.claimNextGpuJob({ workerName: "words-lane-worker", owner: "words-lane", generation, leaseMs: 60_000 })?.id, job.id);
  const t = "2026-09-28T15:00:00.000Z";
  runtime.recordWorkflowPackageSubmittedGraphAccepted({
    runId: job.id, evidenceEpoch: payload.evidenceEpoch, promptId: job.id, compilation, resource: payload.resource, recordedAt: t,
    modelVerification: {
      manifestSha256: payload.modelManifest.manifestSha256, verifiedAt: t,
      artifacts: payload.modelManifest.artifacts.map(({ role, locator, byteLength, sha256: digest }) => ({ role, locator, byteLength, sha256: digest })),
    },
  });
  runtime.recordWorkflowPackageExecutedGraphPresent({ runId: job.id, evidenceEpoch: payload.evidenceEpoch, promptId: job.id, graph: compilation.workflow, recordedAt: t });
  const outputRef = { filename: "back_00001_.png", subfolder: `character-library/back-candidates/${job.id}`, type: "output" };
  const output = await writeOutput(outputRef, Buffer.from(`klein back:${job.id}`));
  runtime.recordWorkflowPackageOutputArtifactPresent({
    runId: job.id, evidenceEpoch: payload.evidenceEpoch, promptId: job.id, role: "generated-image", mediaKind: "image", cardinality: "one",
    artifact: { sha256: output.sha256, byteLength: output.byteLength, locator: outputRef }, recordedAt: t,
  });
  const adapter = adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve(BACK.resourceType);
  const runIdentity = { id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage, resourceType: job.resourceType, resourceId: job.resourceId };
  assert.deepEqual(await adapter.adopt({ payload, run: runIdentity, output: outputRef }), { outcome: "adopted" });
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, updated_at = ?, finished_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref: outputRef, sha256: output.sha256 } }), t, t, job.id);
  return { job, payload, compilation, outputRef };
}

test("the words shown before Generate are the words a recipe-authored candidate binds, on the klein lane only", async () => {
  const described = await wispFixture({ description: "  a being of pale   light, a plume where legs would be " });
  const projection = await candidateServer.projectCharacterManagedReferenceCandidate(BACK, described.characterId);
  const composed = R.composeCharacterManagedReferencePrompt(BACK, "a being of pale light, a plume where legs would be");
  assert.deepEqual(projection.words, {
    recipeDefault: { exactPrompt: composed, exactPromptSha256: sha256(composed) },
    adopted: null,
  });
  assert.notEqual(projection.words.recipeDefault.exactPromptSha256, projection.execution.exactPromptSha256, "the composed default, not the Recipe's bare text");
  const issued = await candidateServer.issueCharacterManagedReferenceCandidate(BACK, described.characterId, { issueSeed: () => 5 }, { seed: "another" });
  assert.equal(issued.candidate.intent.exactPrompt, projection.words.recipeDefault.exactPrompt, "what was shown is what is bound");
  assert.equal(issued.candidate.recipe.promptOrigin, "recipe-authored-candidate");

  const qwen = await candidateServer.projectCharacterManagedReferenceCandidate(R.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE, described.characterId);
  assert.equal(Object.hasOwn(qwen, "words"), false, "the 5090's projection keeps its exact keys");
});

test("the artist's words reach node 74 byte for byte, and the receipt and the adopted view say they were his", async () => {
  const f = await wispFixture();
  const issued = await issueByRoute(f.characterId, { seed: "another", exactPrompt: EDITED });
  assert.equal(issued.status, 201, JSON.stringify(issued.body).slice(0, 300));
  const candidate = issued.body.candidate;
  assert.equal(issued.body.state, "candidate");
  assert.equal(candidate.recipe.promptOrigin, "artist-edited");
  assert.equal(candidate.intent.exactPrompt, EDITED, "through HTTP JSON, untouched");
  assert.equal(candidate.intent.exactPromptSha256, sha256(EDITED));
  assert.equal(candidate.intent.recipeDefaultPromptSha256, sha256(BACK.exactPrompt));
  assert.equal(candidate.sourceArtifact.selectedFrom.view, "body", "Image 1 is the uploaded Full Body");
  assert.equal(candidate.sourceArtifact.artifactSha256, f.body.sha256);
  assert.deepEqual(store.latestCharacterManagedReferenceCandidate(BACK, f.characterId), candidate, "the ledger row reads back as issued");

  const accepted = await candidateServer.acceptCharacterManagedReferenceCandidate(
    BACK, f.characterId, candidateContract.characterManagedReferenceAcceptanceProof(candidate),
  );
  assert.equal(accepted.state, "accepted", accepted.reason ?? "");
  const { job, payload, compilation, outputRef } = await admitAndSettle(candidate, accepted.acceptance, f.characterId);
  const bound = Object.fromEntries(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  assert.equal(bound.prompt, EDITED);
  assert.equal(compilation.workflow["74"].inputs.text, EDITED, "the klein graph's prompt node carries the artist's bytes");

  const receipt = readGenerationReceipt(job.id);
  const snapshotCandidate = receipt.links["workflow-package"].latestEvent.payload.resource.sourceSnapshot.candidate;
  assert.deepEqual(words.characterManagedReferenceWordsEvidence(snapshotCandidate), {
    promptOrigin: "artist-edited",
    exactPromptSha256: sha256(EDITED),
    recipeDefaultPromptSha256: sha256(BACK.exactPrompt),
  });
  assert.deepEqual(
    words.characterManagedReferenceReceiptWords(receipt.links["workflow-package"].latestEvent.payload),
    words.characterManagedReferenceWordsEvidence(snapshotCandidate),
    "the receipt page's one line reads the same record",
  );
  const promptSlot = receipt.links["declared-bindings"].latestEvent.payload.slots.find((slot) => slot.name === "prompt");
  assert.equal(promptSlot.expected, EDITED, "the declared bindings record the words bound");
  const qualification = readWorkflowPackageRunQualification({ runId: job.id, receipt });
  assert.notEqual(qualification.resolution.reason, "runtime-facts-unsupported", "an edited Run is exact authorship, not unsupported");

  const outputCandidate = store.readCharacterManagedReferenceOutputCandidate(BACK, job.id);
  await reviewServer.recordCharacterManagedReferenceHumanReview(BACK, reviewContract.characterManagedReferenceHumanReviewInput(BACK, {
    characterId: f.characterId, candidateId: candidate.id, runId: job.id, outputReceiptEventId: outputCandidate.outputReceiptEventId,
    outputSha256: outputCandidate.artifact.sha256, humanAttestation: true, reviewerId: "words-lane-fixture",
    answers: Object.fromEntries(BACK.review.questions.map(({ id }) => [id, "yes"])), note: null,
  }));
  const review = reviewServer.readCharacterManagedReferenceHumanReview(BACK, job.id);
  const adopted = await adoptionServer.adoptReviewedCharacterManagedReference(BACK, {
    version: 1, characterId: f.characterId, characterRevision: candidate.characterRevision, candidateId: candidate.id, candidateSha256: candidate.candidateSha256,
    acceptanceId: accepted.acceptance.id, acceptanceSha256: accepted.acceptance.acceptanceSha256, runId: job.id, outputCandidateSha256: outputCandidate.outputCandidateSha256,
    outputReceiptEventId: outputCandidate.outputReceiptEventId, outputSha256: outputCandidate.artifact.sha256, humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256, sourceSnapshotSha256: candidate.sourceSnapshotSha256, targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    humanAdoptionAttestation: true, adopterId: "words-lane-fixture",
  });
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.character.views.back, outputRef);
  assert.equal(Object.hasOwn(adopted.character.viewProvenance.back, "promptOrigin"), false, "the character record's provenance shape is unchanged");

  const after = await candidateServer.projectCharacterManagedReferenceCandidate(BACK, f.characterId);
  assert.deepEqual(after.words.adopted, {
    promptOrigin: "artist-edited",
    exactPromptSha256: sha256(EDITED),
    recipeDefaultPromptSha256: sha256(BACK.exactPrompt),
    candidateId: candidate.id,
  }, "the view the character holds now says whose words drew it");
});

/** Issue by the route, accept, run, review and adopt: the whole lane a Back takes to become the character's view. */
async function adoptThroughTheLane(f, body) {
  const issued = await issueByRoute(f.characterId, body);
  assert.equal(issued.status, 201, JSON.stringify(issued.body).slice(0, 300));
  const candidate = issued.body.candidate;
  const accepted = await candidateServer.acceptCharacterManagedReferenceCandidate(
    BACK, f.characterId, candidateContract.characterManagedReferenceAcceptanceProof(candidate),
  );
  assert.equal(accepted.state, "accepted", accepted.reason ?? "");
  const { job } = await admitAndSettle(candidate, accepted.acceptance, f.characterId);
  const outputCandidate = store.readCharacterManagedReferenceOutputCandidate(BACK, job.id);
  await reviewServer.recordCharacterManagedReferenceHumanReview(BACK, reviewContract.characterManagedReferenceHumanReviewInput(BACK, {
    characterId: f.characterId, candidateId: candidate.id, runId: job.id, outputReceiptEventId: outputCandidate.outputReceiptEventId,
    outputSha256: outputCandidate.artifact.sha256, humanAttestation: true, reviewerId: "words-lane-fixture",
    answers: Object.fromEntries(BACK.review.questions.map(({ id }) => [id, "yes"])), note: null,
  }));
  const review = reviewServer.readCharacterManagedReferenceHumanReview(BACK, job.id);
  const adopted = await adoptionServer.adoptReviewedCharacterManagedReference(BACK, {
    version: 1, characterId: f.characterId, characterRevision: candidate.characterRevision, candidateId: candidate.id, candidateSha256: candidate.candidateSha256,
    acceptanceId: accepted.acceptance.id, acceptanceSha256: accepted.acceptance.acceptanceSha256, runId: job.id, outputCandidateSha256: outputCandidate.outputCandidateSha256,
    outputReceiptEventId: outputCandidate.outputReceiptEventId, outputSha256: outputCandidate.artifact.sha256, humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256, sourceSnapshotSha256: candidate.sourceSnapshotSha256, targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    humanAdoptionAttestation: true, adopterId: "words-lane-fixture",
  });
  assert.equal(adopted.outcome, "adopted");
  return candidate;
}

/*
 * WHOSE WORDS THE VIEW WAS DRAWN WITH, NOT WHOSE WORDS ARE NEWEST (review
 * 2026-09-28). The adopted view's line is read from the candidate the
 * character's provenance names. Read from the latest candidate instead, it
 * says "Your words" under a Recipe-default picture the moment he starts a new
 * edit, and the reverse after a Reset: every other test adopted the latest
 * candidate, so both readings passed them.
 */
test("the adopted view says whose words drew it, not whose words the newest candidate carries, both ways round", async () => {
  const edited = await wispFixture();
  const editedAdopted = await adoptThroughTheLane(edited, { seed: "another", exactPrompt: EDITED });
  const reset = await issueByRoute(edited.characterId, { seed: "another" });
  assert.equal(reset.body.candidate.recipe.promptOrigin, "recipe-authored-candidate", "a newer candidate with the Recipe default, not run");
  const afterReset = await candidateServer.projectCharacterManagedReferenceCandidate(BACK, edited.characterId);
  assert.equal(afterReset.candidate.id, reset.body.candidate.id, "the newest candidate is the Recipe's");
  assert.deepEqual(afterReset.words.adopted, {
    promptOrigin: "artist-edited",
    exactPromptSha256: sha256(EDITED),
    recipeDefaultPromptSha256: sha256(BACK.exactPrompt),
    candidateId: editedAdopted.id,
  }, "the view the character holds was drawn with his words");

  const plain = await wispFixture();
  const plainAdopted = await adoptThroughTheLane(plain, { seed: "another" });
  const newer = await issueByRoute(plain.characterId, { seed: "another", exactPrompt: EDITED });
  assert.equal(newer.body.candidate.recipe.promptOrigin, "artist-edited", "a newer candidate with his words, not run");
  const afterEdit = await candidateServer.projectCharacterManagedReferenceCandidate(BACK, plain.characterId);
  assert.equal(afterEdit.candidate.id, newer.body.candidate.id);
  assert.deepEqual(afterEdit.words.adopted, {
    promptOrigin: "recipe-authored-candidate",
    exactPromptSha256: sha256(BACK.exactPrompt),
    recipeDefaultPromptSha256: null,
    candidateId: plainAdopted.id,
  }, "the view the character holds was drawn with the Recipe default");
});

test("another draw keeps the artist's words on a new seed, and the words reset to the default issue the Recipe's candidate", async () => {
  const f = await wispFixture();
  const first = await candidateServer.issueCharacterManagedReferenceCandidate(BACK, f.characterId, { issueSeed: () => 11 }, { seed: "another", exactPrompt: EDITED });
  const again = await candidateServer.issueCharacterManagedReferenceCandidate(BACK, f.characterId, { issueSeed: () => 12 }, { seed: "another", exactPrompt: EDITED });
  assert.notEqual(again.candidate.id, first.candidate.id);
  assert.equal(again.candidate.intent.seed, 12);
  assert.equal(again.candidate.intent.exactPrompt, EDITED);
  assert.equal(again.candidate.recipe.promptOrigin, "artist-edited");
  const reset = await candidateServer.issueCharacterManagedReferenceCandidate(BACK, f.characterId, { issueSeed: () => 13 }, { seed: "another", exactPrompt: BACK.exactPrompt });
  assert.equal(reset.candidate.recipe.promptOrigin, "recipe-authored-candidate");
  assert.equal(Object.keys(reset.candidate.intent).length, 4);
  assert.equal(reset.candidate.intent.exactPrompt, BACK.exactPrompt);
});

test("the service refuses words on a lane that does not take them, before anything is written", async () => {
  const f = await wispFixture();
  let inserted = 0;
  for (const definition of [R.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE, R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE]) {
    await assert.rejects(
      candidateServer.issueCharacterManagedReferenceCandidate(definition, f.characterId, {
        insertCandidate: (candidate) => { inserted += 1; return candidate; },
      }, { exactPrompt: EDITED }),
      (error) => {
        assert.equal(error.status, 400);
        assert.equal(error.code, "invalid-request");
        assert.match(error.message, /does not take edited words/);
        return true;
      },
    );
  }
  await assert.rejects(
    candidateServer.issueCharacterManagedReferenceCandidate(BACK, f.characterId, {
      insertCandidate: (candidate) => { inserted += 1; return candidate; },
    }, { exactPrompt: " \n " }),
    /cannot be empty/,
  );
  assert.equal(inserted, 0);
});

test("SQLite refuses an edited record on a lane that takes no words, and takes the klein one", async () => {
  const f = await wispFixture();
  const issued = await candidateServer.issueCharacterManagedReferenceCandidate(BACK, f.characterId, { issueSeed: () => 21 }, { seed: "another", exactPrompt: EDITED });
  const klein = issued.candidate;
  // The same record relabelled onto the 5090's Back, every digest agreeing: only the lane rule can refuse it.
  const qwen = R.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE;
  const { characterManagedReferencePackage } = await import("@/lib/comfy/character-managed-reference-package");
  const { characterManagedReferenceCandidateSha256 } = await import("@/lib/projects/character-managed-reference-candidate-record");
  const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
  const expected = characterManagedReferencePackage(qwen);
  const forged = structuredClone(klein);
  forged.id = randomUUID();
  forged.recipe = { ...forged.recipe, id: qwen.recipe.id, version: qwen.recipe.version, scope: qwen.scope };
  forged.package = { ...forged.package, artifactId: expected.packageId, revisionId: expected.packageRevision, rawSourceSha256: expected.rawSourceSha256, sourceGraphSha256: expected.sourceGraphSha256, modelManifestSha256: expected.modelManifestSha256 };
  forged.intent.recipeDefaultPromptSha256 = sha256(qwen.exactPrompt);
  forged.intentSha256 = stableJsonSha256(forged.intent);
  const { candidateSha256: _drop, ...material } = forged;
  forged.candidateSha256 = characterManagedReferenceCandidateSha256(material);
  const control = structuredClone(forged);
  control.recipe.promptOrigin = "recipe-authored-candidate";
  control.intent = { exactPrompt: qwen.exactPrompt, exactPromptSha256: qwen.exactPromptSha256, seed: forged.intent.seed, subjectDescription: null };
  control.intentSha256 = stableJsonSha256(control.intent);
  control.id = randomUUID();
  const { candidateSha256: _drop2, ...controlMaterial } = control;
  control.candidateSha256 = characterManagedReferenceCandidateSha256(controlMaterial);
  const insert = (candidate) => cockpitDb().prepare(
    `INSERT INTO character_reference_candidates (
       schema_version, candidate_id, candidate_sha256, character_id,
       target_view, character_revision, source_snapshot_sha256,
       target_slot_snapshot_sha256, exact_prompt_sha256, intent_sha256,
       workflow_package_revision, source_graph_sha256, model_manifest_sha256,
       operational_status_at_issue, candidate_json, issued_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    candidate.version, candidate.id, candidate.candidateSha256, candidate.characterId, candidate.targetView,
    candidate.characterRevision, candidate.sourceSnapshotSha256, candidate.targetSlotSnapshotSha256,
    candidate.intent.exactPromptSha256, candidate.intentSha256, candidate.package.revisionId,
    candidate.package.sourceGraphSha256, candidate.package.modelManifestSha256,
    candidate.package.operationalStatusAtIssue, JSON.stringify(candidate), candidate.issuedAt,
  );
  insert(control); // The rewrite is sound: the same record, recipe-authored, is a valid 5090 Back.
  assert.throws(() => insert(forged), /malformed Character Back candidate evidence/, "the trigger refuses the edited label on the 5090's lane");
});
