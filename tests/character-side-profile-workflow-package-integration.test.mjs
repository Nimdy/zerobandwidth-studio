import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const candidateRecord = await import(
  "@/lib/projects/character-side-profile-candidate-record"
);
const candidateContract = await import(
  "@/lib/projects/character-side-profile-candidate"
);
const candidateStore = await import(
  "@/lib/projects/character-side-profile-candidate-store"
);
const packageContract = await import(
  "@/lib/projects/character-side-profile-workflow-package-contract"
);
const admission = await import(
  "@/lib/projects/character-side-profile-workflow-package-server"
);
const jobs = await import("@/lib/projects/gpu-job-store");
const runInputs = await import("@/lib/projects/workflow-package-run-inputs");
const receiptRead = await import("@/lib/receipts/read");
const runtime = await import("@/lib/receipts/workflow-package-runtime");
const compiler = await import("@/lib/comfy/workflow-package-server");
const qwen = await import("@/lib/comfy/qwen-image-edit-2511-official-full");
const fork = await import("@/lib/comfy/qwen-image-edit-2511-project-keyframe");
const recipes = await import("@/lib/projects/character-managed-reference-recipe");
const adapters = await import("@/lib/projects/workflow-package-resource-adapter");
const { cockpitDb } = await import("@/lib/server/sqlite");

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

/*
 * The package the LIVE Side Recipe binds, read off the adapter from the
 * Recipe's own definition (registry 15, 2026-09-05). Derived, not written
 * out, so the fixture follows the adapter; the assertions below pin the id
 * and revision against the fork's OWN constants, which is the fact worth
 * pinning: the views run on the project-keyframe fork now, not official-full.
 */
const livePackage = qwen.qwenImageEdit2511ManagedReferencePackage(
  recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
);

function verificationFor(manifest) {
  return {
    manifestSha256: manifest.manifestSha256,
    verifiedAt: "2026-07-14T15:00:00.000Z",
    artifacts: manifest.artifacts.map(({ role, locator, byteLength, sha256 }) => ({
      role,
      locator,
      byteLength,
      sha256,
    })),
  };
}

/*
 * REGISTRY 15 (2026-09-05): Side v8 is single-input, declares the 1216x1632
 * canvas, and the adopted Full Body may be its selected source. Until
 * registry 12 this fixture wrote an accepted Full Body beside the Front,
 * handed it in as the wardrobe artifact, compiled on the two-reference
 * package and expected TWO frozen Run inputs. Measured three times on a being
 * of light (runs fc1eed32, 575a060e, 1f02f608), a front-facing Full Body
 * handed in as Image 2 was a pose Qwen copied, and the Side turned only the
 * head; the single-input Full Body v5 built the whole body from the identity
 * image and the words (run 2ca65669). So since registry 13 the live Side lane
 * refuses a supporting artifact and admission freezes exactly ONE input: the
 * selected identity Source Artifact. Registry 14 changed only the source rule
 * (Side v7 turns the Full Body too, since from a headshot alone v6 invented
 * the body in its own style, run a096479a); this fixture selects the accepted
 * Front, so the one frozen input is still the Front. Registry 15 changed the
 * PACKAGE and nothing else: through registry 14 the single-input candidate
 * compiled on the official-FULL package, whose graph encodes Image 1 as the
 * sampler latent, so a view came out at whatever ~1.05 MP bucket Image 1's
 * aspect selected; a declared canvas moves it onto the project-keyframe fork
 * (an EmptySD3LatentImage at the declared width and height, the same
 * conditioning and sampler path, a byte-identical model manifest), and the
 * payload binds two more slots, width and height. The retired two-input
 * definition is CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5, the
 * headshot-or-front v6 is CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6, and the
 * official-full v7 is CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7, all in the
 * history catalog; admission never resolves any of them, so none has a place
 * in an end-to-end admission test.
 */
test("admission freezes accepted Front bytes and generic adoption settles only immutable output-candidate evidence", async () => {
  const characterId = `integration-character-${randomUUID()}`;
  const frontBytes = Buffer.from(`accepted-front:${characterId}`);
  const frontSha256 = digest(frontBytes);
  const frontRef = {
    filename: "front.png",
    subfolder: `character-library/${characterId}`,
    type: "output",
  };
  const frontPath = path.join(
    process.env.COMFY_OUTPUT_DIR,
    frontRef.subfolder,
    frontRef.filename,
  );
  await fs.mkdir(path.dirname(frontPath), { recursive: true });
  await fs.writeFile(frontPath, frontBytes);

  const candidate = candidateRecord.createCharacterSideProfileCandidate({
    id: randomUUID(),
    issuedAt: "2026-07-14T14:00:00.000Z",
    characterId,
    characterRevision: "2026-07-14T13:59:00.000Z",
    sourceArtifact: {
      ref: frontRef,
      artifactId: `sha256:${frontSha256}`,
      artifactSha256: frontSha256,
      byteLength: frontBytes.byteLength,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-14T13:58:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence: {
      artifactId: livePackage.packageId,
      revisionId: livePackage.packageRevision,
      rawSourceSha256: livePackage.rawSourceSha256,
      sourceGraphSha256: livePackage.sourceGraphSha256,
      modelManifestSha256: livePackage.modelManifestSha256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  // Side v8 issues a single-input candidate: no supportingArtifacts key at
  // all, the fifteen top-level keys the sqlite trigger counts. The canvas is
  // a Recipe fact, not a candidate key: the record gains nothing.
  assert.equal(candidate.recipe.version, "8");
  assert.equal("supportingArtifacts" in candidate, false);
  assert.equal(Object.keys(candidate).length, 15);
  // REGISTRY 15: the live Side runs on the project-keyframe fork, no longer on
  // official-full. The fork's own constants are the pin; `livePackage` above
  // only follows the adapter, and pinning against it would be a tautology.
  assert.equal(
    candidate.package.artifactId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.notEqual(candidate.package.artifactId, qwen.QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.equal(
    candidate.package.modelManifestSha256,
    qwen.QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  );
  const acceptance = candidateRecord.createCharacterSideProfileCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-14T14:01:00.000Z",
    candidate,
    proof: candidateContract.characterSideProfileAcceptanceProof(candidate),
  });
  candidateStore.insertCharacterSideProfileCandidate(candidate);
  assert.equal(
    candidateStore.commitCharacterSideProfileAcceptance(acceptance).outcome,
    "accepted",
  );

  const characterFile = path.join(
    process.env.ZB_TEST_PROJECT_DATA_DIR,
    "characters.json",
  );
  const characterBytes = Buffer.from(
    JSON.stringify({ characters: [{ id: characterId, sentinel: "immutable" }] }, null, 2),
  );
  await fs.mkdir(path.dirname(characterFile), { recursive: true });
  await fs.writeFile(characterFile, characterBytes);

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
      packageId: livePackage.packageId,
      packageRevision: livePackage.packageRevision,
      modelManifestSha256: livePackage.modelManifestSha256,
      exactPromptSha256: candidate.intent.exactPromptSha256,
      operationalStatus: "sovereign",
      reason: "Execution integrity only; quality remains candidate/unqualified.",
    }),
  });
  let observations = 0;
  let workerKicks = 0;
  const authorization = packageContract.characterSideProfileRunAuthorizationProof(
    candidate,
    acceptance,
  );
  const admitted = await admission.admitCharacterSideProfileWorkflowPackage(
    { characterId, candidateId: candidate.id, authorization },
    {
      projectCandidate: async () => {
        observations += 1;
        return projection;
      },
      ensureWorker() { workerKicks += 1; },
    },
  );
  assert.equal(admitted.status, "queued");
  assert.equal(admitted.candidateId, candidate.id);
  assert.equal(admitted.acceptanceId, acceptance.id);
  assert.equal(observations, 3);
  assert.equal(workerKicks, 1);
  assert.deepEqual(await fs.readFile(characterFile), characterBytes);

  const job = jobs.getJob(admitted.runId);
  assert.ok(job);
  const payload = packageContract.assertCharacterSideProfileWorkflowPackagePayload(
    job.payload,
  );
  packageContract.assertCharacterSideProfileWorkflowPackageRunIdentity(payload, job);
  assert.deepEqual(payload.intent, {
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    recipeQualification: "candidate",
    runDiscipline: "experiment",
  });
  // REGISTRY 15: the admitted Run compiles on the project-keyframe fork, and
  // the payload binds the declared canvas beside the four slots it always
  // bound. Pinned against the fork's own constants and the literal canvas.
  assert.equal(
    payload.package.artifactId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.equal(
    payload.package.expectedRevisionId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  );
  assert.deepEqual(
    payload.bindings.map((slot) => slot.slotId).sort(),
    ["height", "outputPrefix", "prompt", "referenceImage", "seed", "width"],
  );
  const bound = Object.fromEntries(
    payload.bindings.map((slot) => [slot.slotId, slot.value]),
  );
  assert.equal(bound.width, 1216);
  assert.equal(bound.height, 1632);
  const inputRows = runInputs.readWorkflowPackageRunInputs(job.id);
  assert.equal(inputRows.length, 1);
  assert.ok(inputRows.every(({ state }) => state === "ready"));
  const sourceInput = inputRows.find(({ role }) => role === "source-image");
  assert.ok(sourceInput);
  assert.equal(sourceInput.sha256, frontSha256);
  assert.equal(inputRows.some(({ role }) => role === "wardrobe-image"), false);
  assert.deepEqual(
    await fs.readFile(path.join(process.env.COMFY_INPUT_DIR, sourceInput.relativePath)),
    frontBytes,
  );
  const initialReceipt = receiptRead.readGenerationReceipt(job.id);
  assert.equal(
    initialReceipt.links["input-artifact"].state,
    "present",
  );

  const generation = jobs.bootWorkerGeneration("character-side-integration-worker");
  const claimed = jobs.claimNextGpuJob({
    workerName: "character-side-integration-worker",
    owner: "integration-owner",
    generation,
    leaseMs: 60_000,
  });
  assert.equal(claimed?.id, job.id);
  assert.equal(claimed?.status, "claimed");

  const compilation = await compiler.compileWorkflowPackage({
    artifactId: payload.package.artifactId,
    expectedRevisionId: payload.package.expectedRevisionId,
    bindings: payload.bindings,
  });
  runtime.recordWorkflowPackageSubmittedGraphAccepted({
    runId: job.id,
    evidenceEpoch: payload.evidenceEpoch,
    promptId: job.id,
    compilation,
    modelVerification: verificationFor(payload.modelManifest),
    resource: payload.resource,
    recordedAt: "2026-07-14T15:01:00.000Z",
  });
  runtime.recordWorkflowPackageExecutedGraphPresent({
    runId: job.id,
    evidenceEpoch: payload.evidenceEpoch,
    promptId: job.id,
    graph: compilation.workflow,
    recordedAt: "2026-07-14T15:02:00.000Z",
  });
  const outputBytes = Buffer.from(`generated-side:${characterId}`);
  const outputRef = {
    filename: "side_00001_.png",
    subfolder: `character-library/side-candidates/${job.id}`,
    type: "output",
  };
  const outputPath = path.join(
    process.env.COMFY_OUTPUT_DIR,
    outputRef.subfolder,
    outputRef.filename,
  );
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, outputBytes);
  runtime.recordWorkflowPackageOutputArtifactPresent({
    runId: job.id,
    evidenceEpoch: payload.evidenceEpoch,
    promptId: job.id,
    role: "generated-image",
    mediaKind: "image",
    cardinality: "one",
    artifact: {
      sha256: digest(outputBytes),
      byteLength: outputBytes.byteLength,
      locator: outputRef,
    },
    recordedAt: "2026-07-14T15:03:00.000Z",
  });

  const adapter = adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve(
    "character-side-profile",
  );
  const runIdentity = {
    id: job.id,
    projectId: job.projectId,
    shotId: job.shotId,
    stage: job.stage,
    resourceType: job.resourceType,
    resourceId: job.resourceId,
  };
  assert.deepEqual(
    await adapter.adopt({ payload, run: runIdentity, output: outputRef }),
    { outcome: "adopted" },
  );
  assert.deepEqual(
    await adapter.adopt({ payload, run: runIdentity, output: outputRef }),
    { outcome: "already-adopted" },
  );
  const outputCandidate = candidateStore.readCharacterSideProfileOutputCandidate(
    job.id,
  );
  assert.ok(outputCandidate);
  assert.equal(outputCandidate.characterId, characterId);
  assert.equal(outputCandidate.candidateId, candidate.id);
  assert.equal(outputCandidate.acceptanceId, acceptance.id);
  assert.equal(outputCandidate.artifact.sha256, digest(outputBytes));
  assert.deepEqual(outputCandidate.artifact.ref, outputRef);
  assert.deepEqual(await fs.readFile(characterFile), characterBytes);

  const db = cockpitDb();
  assert.throws(
    () => db.prepare(
      "UPDATE character_reference_output_candidates SET settled_at = ? WHERE run_id = ?",
    ).run("changed", job.id),
    /immutable/i,
  );
  assert.throws(
    () => db.prepare(
      "DELETE FROM character_reference_output_candidates WHERE run_id = ?",
    ).run(job.id),
    /immutable/i,
  );
});
