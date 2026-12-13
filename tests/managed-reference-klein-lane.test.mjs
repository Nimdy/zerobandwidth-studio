import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

/*
 * THE DGX SPARK'S OWN MANAGED-VIEW LANE, END TO END (2026-09-28).
 *
 * The owner, on the Spark, clicked "Generate the 2 missing" for Bandwidth and
 * was told the Side "runs only on the RTX 5090". This file runs the machine he
 * clicked on: the DGX Spark profile, a character with an uploaded headshot as
 * the identity source and an UPLOADED Front Full-Body (no reviewed adoption,
 * exactly the four live characters' records), and the real candidate server,
 * admission, settlement, Human Review and adoption. Nothing is stubbed that
 * decides a package, a host, a source or a digest; only the worker kick and
 * the GPU (a receipt-recorded output file stands in for ComfyUI).
 *
 * What it holds:
 *   - the Spark resolves the klein Side, and its candidate binds the uploaded
 *     Full Body as Image 1 by its bytes, without moving the selected source;
 *   - the Run is the klein base edit package, the guardian's small-model
 *     family, the canvas and the live Qwen words verbatim;
 *   - a headshot-only character is refused with a sentence and no record;
 *   - a Qwen definition on the Spark is refused before a record is written;
 *   - review and adoption re-derive Image 1 from the uploaded body's bytes.
 */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const { resetRuntimePolicyCache, currentRuntimePolicy } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();

const R = await import("@/lib/projects/character-managed-reference-recipe");
const source = await import("@/lib/projects/character-source");
const candidateServer = await import("@/lib/projects/character-managed-reference-candidate-server");
const candidateContract = await import("@/lib/projects/character-managed-reference-candidate");
const store = await import("@/lib/projects/character-managed-reference-candidate-store");
const admission = await import("@/lib/projects/character-managed-reference-workflow-package-server");
const workflow = await import("@/lib/projects/character-managed-reference-workflow-package-contract");
const { characterManagedReferenceRunAuthorizationProof } = await import("@/lib/projects/character-managed-reference-run-authorization");
const { characterManagedReferencePackage } = await import("@/lib/comfy/character-managed-reference-package");
const klein = await import("@/lib/comfy/flux2-klein-4b-edit");
const jobs = await import("@/lib/projects/gpu-job-store");
const runtime = await import("@/lib/receipts/workflow-package-runtime");
const compiler = await import("@/lib/comfy/workflow-package-server");
const adapters = await import("@/lib/projects/workflow-package-resource-adapter");
const reviewContract = await import("@/lib/projects/character-managed-reference-review-contract");
const reviewServer = await import("@/lib/projects/character-managed-reference-review");
const adoptionServer = await import("@/lib/projects/character-managed-reference-adoption-server");
const characterStore = await import("@/lib/projects/character-store");
const { hostCharacterManagedReferenceRecipeForTarget } = await import("@/lib/projects/character-managed-reference-host-server");
const { cockpitDb } = await import("@/lib/server/sqlite");

const SIDE = R.CHARACTER_SIDE_KLEIN_MANAGED_REFERENCE_RECIPE;
const QWEN_SIDE = R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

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

/** Bandwidth's shape on the Spark: an uploaded headshot selected as identity, an uploaded Full Body beside it, nothing reviewed. */
async function uploadedFixture({ withBody = true } = {}) {
  const characterId = `klein-lane-${randomUUID()}`;
  const subfolder = `character-library/${characterId}`;
  const headshotRef = { filename: "upload-headshot-1790000000000.png", subfolder, type: "output" };
  const headshot = await writeOutput(headshotRef, Buffer.from(`uploaded headshot:${characterId}`));
  const bodyRef = { filename: "upload-body-1790000000001.png", subfolder, type: "output" };
  const body = await writeOutput(bodyRef, Buffer.from(`uploaded full body, white eyelet dress:${characterId}`));
  const selection = {
    ref: headshotRef, artifactId: `sha256:${headshot.sha256}`, artifactSha256: headshot.sha256, byteLength: headshot.byteLength,
    provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-18T10:00:00.000Z",
  };
  const character = {
    id: characterId, name: "Klein Lane Fixture", description: "", image: headshotRef, sourceArtifact: selection,
    views: withBody ? { headshot: headshotRef, body: bodyRef } : { headshot: headshotRef },
    versions: [], promptId: null, createdAt: "2026-09-18T10:00:00.000Z", updatedAt: "2026-09-18T10:05:00.000Z",
  };
  await writeCharacters([character]);
  return { character, characterId, headshotRef, headshot, bodyRef, body, selection };
}

test("the Spark resolves the klein set for every view, and the resolver's package runs there", () => {
  assert.equal(currentRuntimePolicy().id, "dgx-spark");
  for (const view of R.CHARACTER_MANAGED_REFERENCE_TARGET_VIEWS) {
    const definition = hostCharacterManagedReferenceRecipeForTarget(view);
    assert.equal(definition.engine, "flux2-klein-base", view);
    assert.equal(characterManagedReferencePackage(definition).packageId, klein.FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID, view);
  }
});

test("a klein Side issues from the UPLOADED Full Body, runs the klein base edit package, settles, is reviewed and adopts", async () => {
  const f = await uploadedFixture();
  assert.equal(source.characterManagedReferenceSourceReady(SIDE, f.character), true, "the studio offers the Side");
  assert.deepEqual(source.characterManagedReferenceFirstIssueRequest(SIDE, f.character), { seed: "another" }, "a turn from the body draws its seed");

  const issued = await candidateServer.issueCharacterManagedReferenceCandidate(SIDE, f.characterId, { issueSeed: () => 77 }, { seed: "another" });
  assert.equal(issued.state, "candidate", issued.reason ?? "");
  const candidate = issued.candidate;
  assert.equal(candidate.recipe.id, "character-side-profile-klein");
  assert.equal(candidate.sourceArtifact.selectedFrom.view, "body", "Image 1 is the Full Body");
  assert.deepEqual(candidate.sourceArtifact.ref, f.bodyRef);
  assert.equal(candidate.sourceArtifact.artifactSha256, f.body.sha256, "bound by its bytes");
  assert.equal(candidate.sourceArtifact.provenance, "source-upload");
  assert.equal(candidate.package.artifactId, "flux2-klein-base-4b-edit");
  assert.equal(candidate.package.revisionId, klein.FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_REVISION);
  assert.equal(candidate.intent.seed, 77);
  assert.equal(candidate.intent.exactPrompt, QWEN_SIDE.exactPrompt, "the live Side v8 words, verbatim");
  assert.equal(issued.execution.available, true, issued.execution.reason);
  assert.match(issued.execution.reason, /FLUX\.2 klein/);
  assert.match(issued.execution.reason, /guess/);
  const unchanged = await characterStore.getCharacter(f.characterId);
  assert.deepEqual(unchanged.sourceArtifact, f.selection, "the identity selection did not move");

  const accepted = await candidateServer.acceptCharacterManagedReferenceCandidate(
    SIDE, f.characterId, candidateContract.characterManagedReferenceAcceptanceProof(candidate),
  );
  assert.equal(accepted.state, "accepted", accepted.reason ?? "");
  const acceptance = accepted.acceptance;

  let kicks = 0;
  const admitted = await admission.admitCharacterManagedReferenceWorkflowPackage(
    SIDE,
    { characterId: f.characterId, candidateId: candidate.id, authorization: characterManagedReferenceRunAuthorizationProof(SIDE, candidate, acceptance) },
    { ensureWorker() { kicks += 1; } },
  );
  assert.equal(admitted.status, "queued");
  assert.equal(kicks, 1);
  const job = jobs.getJob(admitted.runId);
  const payload = workflow.assertCharacterManagedReferenceWorkflowPackagePayload(SIDE, job.payload);
  assert.equal(payload.package.artifactId, "flux2-klein-base-4b-edit");
  assert.equal(payload.engine, "z-image", "klein runs in the guardian's small-model family");
  assert.equal(payload.modelManifest.manifestSha256, klein.FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST.manifestSha256);
  const bound = Object.fromEntries(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  assert.deepEqual(Object.keys(bound).sort(), ["height", "outputPrefix", "prompt", "referenceImage", "seed", "width"]);
  assert.equal(bound.width, 1216);
  assert.equal(bound.height, 1632);
  assert.equal(bound.seed, 77);
  assert.equal(bound.prompt, QWEN_SIDE.exactPrompt);

  // The compiled graph is klein's: Image 1 at node 81, the prompt at 74, the seed at 73, the canvas at 68/69.
  const compilation = await compiler.compileWorkflowPackage({
    artifactId: payload.package.artifactId,
    expectedRevisionId: payload.package.expectedRevisionId,
    bindings: payload.bindings,
  });
  assert.equal(compilation.workflow["70"].inputs.unet_name, "flux-2-klein-base-4b.safetensors");
  assert.equal(compilation.workflow["74"].inputs.text, QWEN_SIDE.exactPrompt);
  assert.equal(compilation.workflow["73"].inputs.noise_seed, 77);
  assert.equal(compilation.workflow["68"].inputs.value, 1216);
  assert.equal(compilation.workflow["69"].inputs.value, 1632);
  assert.equal(compilation.workflow["81"].inputs.image, bound.referenceImage);

  // The resource adapter settles it under its own catalogued version.
  const generation = jobs.bootWorkerGeneration("klein-lane-worker");
  assert.equal(jobs.claimNextGpuJob({ workerName: "klein-lane-worker", owner: "klein-lane", generation, leaseMs: 60_000 })?.id, job.id);
  const t = "2026-09-28T15:00:00.000Z";
  runtime.recordWorkflowPackageSubmittedGraphAccepted({
    runId: job.id, evidenceEpoch: payload.evidenceEpoch, promptId: job.id, compilation, resource: payload.resource, recordedAt: t,
    modelVerification: {
      manifestSha256: payload.modelManifest.manifestSha256, verifiedAt: t,
      artifacts: payload.modelManifest.artifacts.map(({ role, locator, byteLength, sha256: digest }) => ({ role, locator, byteLength, sha256: digest })),
    },
  });
  runtime.recordWorkflowPackageExecutedGraphPresent({ runId: job.id, evidenceEpoch: payload.evidenceEpoch, promptId: job.id, graph: compilation.workflow, recordedAt: t });
  const outputRef = { filename: "side_00001_.png", subfolder: `character-library/side-candidates/${job.id}`, type: "output" };
  const output = await writeOutput(outputRef, Buffer.from(`klein side:${job.id}`));
  runtime.recordWorkflowPackageOutputArtifactPresent({
    runId: job.id, evidenceEpoch: payload.evidenceEpoch, promptId: job.id, role: "generated-image", mediaKind: "image", cardinality: "one",
    artifact: { sha256: output.sha256, byteLength: output.byteLength, locator: outputRef }, recordedAt: t,
  });
  const adapter = adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve(SIDE.resourceType);
  const runIdentity = { id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage, resourceType: job.resourceType, resourceId: job.resourceId };
  assert.deepEqual(adapter.enginePreparation(payload), { engine: "z-image", skipFree: false });
  assert.deepEqual(await adapter.adopt({ payload, run: runIdentity, output: outputRef }), { outcome: "adopted" });
  // The worker's terminal write, as the re-draw test makes it: the Run succeeded with this output.
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', result_json = ?, updated_at = ?, finished_at = ? WHERE id = ?")
    .run(JSON.stringify({ workflowPackageOutput: { ref: outputRef, sha256: output.sha256 } }), t, t, job.id);

  const outputCandidate = store.readCharacterManagedReferenceOutputCandidate(SIDE, job.id);
  assert.equal(outputCandidate.candidateId, candidate.id);
  await reviewServer.recordCharacterManagedReferenceHumanReview(SIDE, reviewContract.characterManagedReferenceHumanReviewInput(SIDE, {
    characterId: f.characterId, candidateId: candidate.id, runId: job.id, outputReceiptEventId: outputCandidate.outputReceiptEventId,
    outputSha256: outputCandidate.artifact.sha256, humanAttestation: true, reviewerId: "klein-lane-fixture",
    answers: Object.fromEntries(SIDE.review.questions.map(({ id }) => [id, "yes"])), note: "A klein turn from her own picture.",
  }));
  const review = reviewServer.readCharacterManagedReferenceHumanReview(SIDE, job.id);
  const proof = {
    version: 1, characterId: f.characterId, characterRevision: candidate.characterRevision, candidateId: candidate.id, candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id, acceptanceSha256: acceptance.acceptanceSha256, runId: job.id, outputCandidateSha256: outputCandidate.outputCandidateSha256,
    outputReceiptEventId: outputCandidate.outputReceiptEventId, outputSha256: outputCandidate.artifact.sha256, humanReviewEventId: review.eventId,
    humanReviewPayloadSha256: review.payloadSha256, sourceSnapshotSha256: candidate.sourceSnapshotSha256, targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    humanAdoptionAttestation: true, adopterId: "klein-lane-fixture",
  };
  const adopted = await adoptionServer.adoptReviewedCharacterManagedReference(SIDE, proof);
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.character.views.side, outputRef, "the klein Side is the Side now");
  assert.deepEqual(adopted.character.views.body, f.bodyRef, "the uploaded body it turned is untouched");
  assert.deepEqual(adopted.character.sourceArtifact, f.selection, "and the identity selection never moved");
  assert.equal((await adoptionServer.adoptReviewedCharacterManagedReference(SIDE, proof)).outcome, "already-adopted",
    "the replay re-derives Image 1 from the uploaded body's bytes too");
});

test("a klein turn from a headshot-only character is refused in words, and no record is written", async () => {
  const f = await uploadedFixture({ withBody: false });
  assert.equal(source.characterManagedReferenceSourceReady(SIDE, f.character), false, "the studio does not offer it");
  let inserted = 0;
  await assert.rejects(
    candidateServer.issueCharacterManagedReferenceCandidate(SIDE, f.characterId, {
      insertCandidate: (candidate) => { inserted += 1; return candidate; },
    }),
    (error) => {
      assert.equal(error.code, "ineligible-source");
      assert.match(error.message, /FLUX\.2 klein/);
      assert.match(error.message, /Upload a Front Full-Body picture/);
      return true;
    },
  );
  assert.equal(inserted, 0);
});

test("the Spark refuses a Qwen definition at issue and acceptance before any record is written", async () => {
  const f = await uploadedFixture();
  let inserted = 0;
  await assert.rejects(
    candidateServer.issueCharacterManagedReferenceCandidate(QWEN_SIDE, f.characterId, {
      insertCandidate: (candidate) => { inserted += 1; return candidate; },
    }),
    (error) => {
      assert.equal(error.status, 409);
      assert.match(error.message, /runs only on the RTX 5090/);
      assert.match(error.message, /This machine draws managed character views with FLUX\.2 klein/);
      return true;
    },
  );
  assert.equal(inserted, 0, "the owner's click on 2026-09-28 wrote candidate 63e5937f here; now nothing is written");
  let committed = 0;
  await assert.rejects(
    candidateServer.acceptCharacterManagedReferenceCandidate(QWEN_SIDE, f.characterId, {
      candidateId: randomUUID(), candidateSha256: "a".repeat(64), exactPromptSha256: "b".repeat(64), intentSha256: "c".repeat(64),
      sourceSnapshotSha256: "d".repeat(64), targetSlotSnapshotSha256: "e".repeat(64), characterRevision: f.character.updatedAt,
    }, { commitAcceptance: (acceptance) => { committed += 1; return { outcome: "accepted", acceptance }; } }),
    /runs only on the RTX 5090/,
  );
  assert.equal(committed, 0);
});

/*
 * BREAKS WATCHED FAIL (2026-09-28), each restored after:
 *  - issue without its host gate (`refuseOffHost`) → the Qwen-on-the-Spark
 *    test: the candidate is inserted, which is the owner's 63e5937f
 *  - acceptance without its host gate → the same test: the acceptance path
 *    runs and refuses for another reason, not the host
 *  - `characterManagedReferenceImageOne` without the uploaded-body branch →
 *    the klein Side refuses as "Upload a Front Full-Body picture" over a
 *    character that has one
 *  - the adoption server reading the sync after-adoption resolver (no hash of
 *    the uploaded body) → adoption refuses as "attempted to move Source
 *    Artifact authority"
 */
