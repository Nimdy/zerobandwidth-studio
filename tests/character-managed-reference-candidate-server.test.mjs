import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(
  path.join(os.tmpdir(), "character-headshot-server-"),
);
const dataDir = path.join(sandbox, "data");
const inputDir = path.join(sandbox, "comfy-input");
const outputDir = path.join(sandbox, "comfy-output");
const charactersFile = path.join(dataDir, "characters.json");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.COMFY_INPUT_DIR = inputDir;
process.env.COMFY_OUTPUT_DIR = outputDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");

await Promise.all([
  fs.mkdir(dataDir, { recursive: true }),
  fs.mkdir(inputDir, { recursive: true }),
  fs.mkdir(outputDir, { recursive: true }),
]);

const service = await import(
  "@/lib/projects/character-managed-reference-candidate-server"
);
const contract = await import(
  "@/lib/projects/character-managed-reference-candidate"
);
const headshotStore = await import(
  "@/lib/projects/character-managed-reference-candidate-store"
);
const sideStore = await import(
  "@/lib/projects/character-side-profile-candidate-store"
);
const headshotWorkflowContract = await import(
  "@/lib/projects/character-headshot-workflow-package-contract"
);
const headshotAdmission = await import(
  "@/lib/projects/character-headshot-workflow-package-server"
);
const recipes = await import(
  "@/lib/projects/character-managed-reference-recipe"
);
const { cockpitDb } = await import("@/lib/server/sqlite");
const jobs = await import("@/lib/projects/gpu-job-store");
const record = await import(
  "@/lib/projects/character-managed-reference-candidate-record"
);
const qwen = await import("@/lib/comfy/qwen-image-edit-2511-official-full");
const fork = await import("@/lib/comfy/qwen-image-edit-2511-project-keyframe");
const db = cockpitDb();

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_INPUT_DIR;
  delete process.env.COMFY_OUTPUT_DIR;
  delete process.env.COCKPIT_DB_PATH;
  await fs.rm(sandbox, { recursive: true, force: true });
});

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function writeArtifact(ref, bytes) {
  const root = ref.type === "input" ? inputDir : outputDir;
  const file = path.join(root, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  return { sha256: digest(bytes), byteLength: bytes.byteLength, file };
}

async function seedCharacter({
  selectedView = "front",
  withHeadshot = true,
  withBack = false,
  withBody = false,
  withBodyProvenance = false,
} = {}) {
  const id = `headshot-actor-${randomUUID()}`;
  const sourceRef = {
    filename: `front-${id}.png`,
    subfolder: `character-library/${id}`,
    type: "output",
  };
  const sourceIdentity = await writeArtifact(
    sourceRef,
    Buffer.from(`front source ${id}`),
  );
  let headshotRef = null;
  let headshotIdentity = null;
  if (withHeadshot) {
    headshotRef = {
      filename: `headshot-${id}.webp`,
      subfolder: `character-library/${id}`,
      type: "output",
    };
    headshotIdentity = await writeArtifact(
      headshotRef,
      Buffer.from(`current headshot ${id}`),
    );
  }
  let backRef = null;
  let backIdentity = null;
  if (withBack) {
    backRef = {
      filename: `back-${id}.png`,
      subfolder: `character-library/${id}`,
      type: "output",
    };
    backIdentity = await writeArtifact(
      backRef,
      Buffer.from(`exact white maxi dress back authority ${id}`),
    );
  }
  let bodyRef = null;
  let bodyIdentity = null;
  if (withBody) {
    bodyRef = {
      filename: `body-${id}.png`,
      subfolder: `character-library/${id}`,
      type: "output",
    };
    bodyIdentity = await writeArtifact(
      bodyRef,
      Buffer.from(`reviewed full-body wardrobe authority ${id}`),
    );
  }
  const character = {
    id,
    name: "Headshot Evidence Actor",
    description: "Exact selected front source",
    image: sourceRef,
    sourceArtifact: {
      ref: sourceRef,
      artifactId: `sha256:${sourceIdentity.sha256}`,
      artifactSha256: sourceIdentity.sha256,
      byteLength: sourceIdentity.byteLength,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: selectedView },
      selectedAt: "2026-07-15T14:00:00.000Z",
    },
    views: {
      front: sourceRef,
      ...(headshotRef ? { headshot: headshotRef } : {}),
      ...(backRef ? { back: backRef } : {}),
      ...(bodyRef ? { body: bodyRef } : {}),
    },
    // A REVIEWED Full Body: the provenance a Qwen adoption writes, whole, so
    // a turn binds it as Image 1 (character-source.ts, 2026-09-05).
    ...(withBodyProvenance && bodyIdentity
      ? {
        viewProvenance: {
          body: {
            version: 1,
            kind: "reviewed-workflow-package-adoption",
            adoptionId: `adopt-${id}`,
            runId: `run-${id}`,
            candidateId: `cand-${id}`,
            acceptanceId: `acc-${id}`,
            outputCandidateSha256: digest(Buffer.from(`output candidate ${id}`)),
            outputReceiptEventId: digest(Buffer.from(`output receipt ${id}`)),
            artifactSha256: bodyIdentity.sha256,
            byteLength: bodyIdentity.byteLength,
            humanReviewEventId: digest(Buffer.from(`review ${id}`)),
            adopterId: "producer",
            adoptedAt: "2026-07-15T13:30:00.000Z",
          },
        },
      }
      : {}),
    promptId: null,
    createdAt: "2026-07-15T14:00:00.000Z",
    updatedAt: "2026-07-15T14:00:00.000Z",
  };
  await fs.writeFile(
    charactersFile,
    JSON.stringify({ characters: [character] }, null, 2),
    "utf8",
  );
  return {
    character,
    sourceRef,
    headshotRef,
    headshotIdentity,
    backRef,
    backIdentity,
    bodyRef,
    bodyIdentity,
    charactersBytes: await fs.readFile(charactersFile),
  };
}

/*
 * REGISTRY 13 (2026-09-05): SIDE AND BACK ARE SINGLE-INPUT AGAIN. Measured
 * three times on a being of light: a front-facing Full Body handed in as
 * Image 2 made Qwen copy that pose (Side turned only the head, Back did not
 * turn at all), while the single-input Full Body v5 built the whole body
 * correctly. So Side v6 and Back v7 take the Full Body v2 -> v4 shape: one
 * input, the selected identity, no wardrobe authority, the body continued
 * from the words and the head. A managed Full Body on the record is neither
 * required nor read. The two-input definitions are retired into the history
 * catalog (_V5 / _V6) so stored evidence under them still parses; the
 * fixtures below that carry a wardrobe artifact are bound to those and to the
 * two-reference package, and say so.
 *
 * REGISTRY 14 (2026-09-05): THE TURN MAY TAKE THE FULL BODY AS ITS SOURCE.
 * From a headshot alone the single-input Side invented the body in its own
 * style (run a096479a); the adopted Full Body is the picture that has the
 * look. Side v7 and Back v8 are Side v6 and Back v7 to the letter (same
 * fixed prompt and hash, same artifacts, no supporting rules, same
 * questions) with one change: the source rule admits the adopted Full Body
 * beside the Headshot and the Front. The portrait Recipes (¾ Left, ¾ Right,
 * Full Body) keep the Headshot-or-Front rule and the Headshot keeps Front.
 * v6 and v7 retire into the history catalog as _V6 / _V7 beside the
 * two-input _V5 / _V6.
 *
 * REGISTRY 15 (2026-09-05): THE VIEWS DECLARE A CANVAS. Every live Recipe
 * declares CHARACTER_MANAGED_REFERENCE_CANVAS (1216x1632) and, because the
 * official-full graph encodes Image 1 as the sampler latent and declares no
 * size, runs on the project-keyframe fork (one reference, an empty latent at
 * the declared width and height, the same model manifest byte for byte).
 * Prompts, hashes, seeds and source rules did not move; six versions did:
 * Headshot 3, 3/4 Left 3, 3/4 Right 3, Full Body 6, Side 8, Back 9. The
 * previous live versions retire into the history catalog (_V2 x3, _V5, _V7,
 * _V8) beside the earlier ones, declare no canvas, and still resolve to
 * official-full so their stored evidence parses. A live candidate's package
 * is pinned below against the fork's OWN constants, never against the
 * adapter's answer for the same definition, which would be a tautology.
 */
function retiredTwoInputCandidate(retired, seeded, purpose) {
  return record.createCharacterManagedReferenceCandidate(retired, {
    characterId: seeded.character.id,
    characterRevision: seeded.character.updatedAt,
    subjectDescription: seeded.character.description,
    sourceArtifact: seeded.character.sourceArtifact,
    supportingArtifacts: [{
      role: "wardrobe-image",
      managedView: "body",
      purpose,
      ref: seeded.bodyRef,
      artifactId: `sha256:${seeded.bodyIdentity.sha256}`,
      artifactSha256: seeded.bodyIdentity.sha256,
      byteLength: seeded.bodyIdentity.byteLength,
    }],
    targetSlot: { state: "empty" },
    packageEvidence: {
      artifactId: qwen.QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
      revisionId: qwen.QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
      rawSourceSha256: qwen.QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
      sourceGraphSha256: qwen.QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
      modelManifestSha256: qwen.QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
      operationalStatusAtIssue: "sovereign",
    },
  });
}

test("Side v8 preparation bootstraps the profile from the selected identity (or the reviewed Full Body) without requiring unreviewed managed Full Body bytes", async () => {
  const definition = recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const seeded = await seedCharacter({
    selectedView: "headshot",
    withBody: false,
  });
  const issued = await service.issueCharacterManagedReferenceCandidate(
    definition,
    seeded.character.id,
  );
  assert.equal(issued.state, "candidate");
  // Side moved to v3 on 2026-08-19 (profile-angle correction), to v4 and v5
  // on 2026-09-05 (registry 12: a subject-neutral prompt composed with the
  // artist's description), to v6 the same day (registry 13: the Full Body
  // wardrobe authority dropped, single-reference package, no supporting
  // artifacts, an empty target slot), to v7 the same day again (registry
  // 14: the adopted Full Body admitted as the source; the prompt did not
  // move), and to v8 (registry 15: the 1216x1632 canvas declared, so the
  // package is the project-keyframe fork; the prompt did not move). The
  // composed prompt is the fixed prompt followed by the lead and the
  // fixture's description; the hash literal was computed by running
  // composeCharacterManagedReferencePrompt over this exact fixture, re-run
  // against v8 and found unchanged, and moves with the fixed prompt, the
  // lead, or the description.
  assert.equal(issued.candidate.recipe.version, "8");
  assert.equal(issued.candidate.recipe.id, "character-side-profile");
  assert.equal(
    definition.evidenceEpoch,
    "generation-receipt-v8:qwen-character-side-profile:2026-09-05",
  );
  assert.deepEqual(definition.canvas, { width: 1216, height: 1632 });
  // The package is the fork, pinned by the fork's own constants: the views
  // left official-full on registry 15, and the manifest is the one it shares.
  assert.equal(
    issued.candidate.package.artifactId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.equal(
    issued.candidate.package.revisionId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  );
  assert.equal(
    issued.candidate.package.sourceGraphSha256,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256,
  );
  assert.equal(
    issued.candidate.package.modelManifestSha256,
    qwen.QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  );
  assert.equal(Object.hasOwn(issued.candidate, "supportingArtifacts"), false);
  assert.equal(issued.candidate.targetSlot.state, "empty");
  assert.equal(
    issued.candidate.intent.subjectDescription,
    "Exact selected front source",
  );
  assert.equal(
    issued.candidate.intent.exactPrompt,
    `${definition.exactPrompt} ${definition.subjectPrompt.lead}Exact selected front source`,
  );
  assert.equal(
    issued.candidate.intent.exactPromptSha256,
    "3fe54cc742caf0bd3385cc6b287af0377613c5e36fa32e2c9f74c526b54a5b45",
  );

  // An UNREVIEWED managed Full Body on the record is not read: it never becomes Image 2,
  // and the source snapshot is the identity alone.
  const withBody = await seedCharacter({
    selectedView: "headshot",
    withBody: true,
  });
  const issuedWithBody = await service.issueCharacterManagedReferenceCandidate(
    definition,
    withBody.character.id,
  );
  assert.equal(issuedWithBody.state, "candidate");
  assert.equal(Object.hasOwn(issuedWithBody.candidate, "supportingArtifacts"), false);
  assert.equal(
    issuedWithBody.candidate.package.artifactId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.equal(
    issuedWithBody.candidate.sourceSnapshotSha256,
    record.characterManagedReferenceSourceSnapshotSha256(
      definition,
      withBody.character.sourceArtifact,
    ),
  );

  // v8 is v7 with the canvas declared and nothing else, and v7 was v6 with
  // the source rule widened and nothing else: both retired versions sit in
  // the history catalog under their own version, bind the same fixed prompt
  // and hash, declare no canvas, and cannot issue. v6 still names only the
  // Headshot and the Front; v7 and v8 admit the body.
  const v6 = recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6;
  assert.equal(v6.recipe.version, "6");
  assert.equal(v6.evidenceEpoch, "generation-receipt-v6:qwen-character-side-profile:2026-09-05");
  assert.equal(v6.exactPrompt, definition.exactPrompt);
  assert.equal(v6.exactPromptSha256, definition.exactPromptSha256);
  assert.equal(v6.supportingSourceRules, undefined);
  assert.equal(v6.canvas, undefined);
  assert.deepEqual([...v6.sourceRule.allowedManagedViews], ["headshot", "front"]);
  assert.deepEqual([...definition.sourceRule.allowedManagedViews], ["body", "headshot", "front"]);
  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(v6, withBody.character.id),
    /exact closed-registry Recipe definition/,
  );
  const v7 = recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7;
  assert.equal(v7.recipe.version, "7");
  assert.equal(v7.evidenceEpoch, "generation-receipt-v7:qwen-character-side-profile:2026-09-05");
  assert.equal(v7.exactPrompt, definition.exactPrompt);
  assert.equal(v7.exactPromptSha256, definition.exactPromptSha256);
  assert.equal(v7.seed, definition.seed);
  assert.equal(v7.supportingSourceRules, undefined);
  assert.equal(v7.canvas, undefined);
  assert.deepEqual([...v7.sourceRule.allowedManagedViews], [...definition.sourceRule.allowedManagedViews]);
  // A retired version without a canvas still resolves to official-full, so
  // evidence stored under it keeps parsing against that package.
  assert.equal(
    qwen.qwenImageEdit2511ManagedReferencePackage(v7).packageId,
    qwen.QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  );
  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(v7, withBody.character.id),
    /exact closed-registry Recipe definition/,
  );

  // The two-input Side is retired, not gone: v5 keeps its wardrobe rule in
  // the history catalog, a candidate stored under it still parses through its
  // own definition (16 keys, the two-reference package) and is not mistaken
  // for a live one, and the service will not issue under it.
  const retired = recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5;
  assert.equal(retired.recipe.version, "5");
  assert.equal(definition.supportingSourceRules, undefined);
  assert.deepEqual(
    retired.supportingSourceRules.map(({ role, managedView }) => ({ role, managedView })),
    [{ role: "wardrobe-image", managedView: "body" }],
  );
  const oldCandidate = retiredTwoInputCandidate(
    retired,
    withBody,
    "side-full-body-wardrobe-and-silhouette-authority",
  );
  assert.equal(Object.keys(oldCandidate).length, 16);
  assert.equal(
    oldCandidate.package.artifactId,
    "qwen-image-edit-2511-official-full-two-reference",
  );
  assert.deepEqual(
    record.parseStoredCharacterManagedReferenceCandidate(
      retired,
      JSON.parse(JSON.stringify(oldCandidate)),
    ),
    oldCandidate,
  );
  assert.equal(
    record.parseStoredCharacterManagedReferenceCandidate(
      definition,
      JSON.parse(JSON.stringify(oldCandidate)),
    ),
    null,
  );
  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(retired, withBody.character.id),
    /exact closed-registry Recipe definition/,
  );
});

function rowCount(table) {
  return db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;
}

test("Headshot issue and acceptance append CPU-only target-scoped evidence", async () => {
  const seeded = await seedCharacter();
  const before = {
    jobs: rowCount("cockpit_jobs"),
    receipts: rowCount("generation_receipt_events"),
    inputs: rowCount("workflow_package_run_inputs"),
  };

  const issued = await service.issueCharacterHeadshotCandidate(
    seeded.character.id,
  );
  assert.equal(issued.outcome, "issued");
  assert.equal(issued.targetView, "headshot");
  assert.equal(issued.state, "candidate");
  assert.equal(issued.candidate.recipe.version, "3");
  assert.equal(
    issued.candidate.package.artifactId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  // Registry 12 (2026-09-05): Headshot v2 is a composing Recipe, so the intent
  // binds the fixed prompt AND the artist's words; v3 (registry 15) keeps that
  // prompt and declares the canvas, so its package is the project-keyframe
  // fork. The fixture's description is "Exact selected front source", so the
  // intent carries it, the bound
  // prompt is the fixed prompt followed by the lead and that description, and
  // the hash is of the composed text, never of the bare fixed prompt. The
  // hash literal was computed by running composeCharacterManagedReferencePrompt
  // over this exact fixture; it moves with the fixed prompt, the lead, or the
  // fixture's description.
  assert.equal(
    issued.candidate.intent.subjectDescription,
    "Exact selected front source",
  );
  assert.equal(
    issued.candidate.intent.exactPrompt,
    `${contract.CHARACTER_HEADSHOT_FIXED_PROMPT} ${recipes.CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.subjectPrompt.lead}Exact selected front source`,
  );
  assert.equal(
    issued.candidate.intent.exactPromptSha256,
    "d17a7bc1b4a4cd38f6b111d0f9fa3d1fe64111a74db424ab6b76c7c05489210c",
  );
  assert.notEqual(
    issued.candidate.intent.exactPromptSha256,
    contract.CHARACTER_HEADSHOT_FIXED_PROMPT_SHA256,
  );
  assert.equal(issued.candidate.sourceArtifact.selectedFrom.view, "front");
  assert.equal(issued.candidate.targetSlot.state, "present");
  assert.equal(
    issued.candidate.targetSlot.artifactSha256,
    seeded.headshotIdentity.sha256,
  );
  assert.equal(issued.run, null);
  assert.equal(issued.runProjectionError, null);
  assert.equal(issued.execution.available, true);
  assert.match(issued.execution.reason, /guarded Run lane is executable/i);
  assert.equal(
    sideStore.latestCharacterSideProfileCandidate(seeded.character.id),
    null,
  );
  assert.deepEqual(await fs.readFile(charactersFile), seeded.charactersBytes);
  assert.deepEqual(
    {
      jobs: rowCount("cockpit_jobs"),
      receipts: rowCount("generation_receipt_events"),
      inputs: rowCount("workflow_package_run_inputs"),
    },
    before,
  );

  const proof = contract.characterHeadshotAcceptanceProof(issued.candidate);
  const accepted = await service.acceptCharacterHeadshotCandidate(
    seeded.character.id,
    proof,
  );
  assert.equal(accepted.outcome, "accepted");
  assert.equal(accepted.state, "accepted");
  assert.equal(accepted.acceptance.targetView, "headshot");
  assert.equal(Object.hasOwn(accepted.acceptance, "exactPrompt"), false);

  const replay = await service.acceptCharacterHeadshotCandidate(
    seeded.character.id,
    proof,
  );
  assert.equal(replay.outcome, "already-accepted");
  assert.equal(replay.acceptance.id, accepted.acceptance.id);
  assert.deepEqual(
    headshotStore.readCharacterHeadshotAcceptance(issued.candidate.id),
    accepted.acceptance,
  );

  const admitted = await headshotAdmission.admitCharacterHeadshotWorkflowPackage(
    {
      characterId: seeded.character.id,
      candidateId: issued.candidate.id,
      authorization: headshotWorkflowContract.characterHeadshotRunAuthorizationProof(
        issued.candidate,
        accepted.acceptance,
      ),
    },
    {
      projectCandidate: async () => accepted,
      ensureWorker() {},
    },
  );
  assert.equal(admitted.status, "queued");
  const withRun = await service.projectCharacterHeadshotCandidate(
    seeded.character.id,
  );
  assert.equal(withRun.run.id, admitted.runId);
  assert.equal(withRun.run.status, "queued");
  assert.equal(withRun.run.candidateId, issued.candidate.id);
  assert.equal(withRun.run.acceptanceId, accepted.acceptance.id);
  assert.equal(withRun.runProjectionError, null);
});

test("Full Body v7 preparation bootstraps from selected identity without requiring current Full Body bytes", async () => {
  const definition = recipes.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  const seeded = await seedCharacter({
    selectedView: "headshot",
    withBody: false,
  });
  const issued = await service.issueCharacterManagedReferenceCandidate(
    definition,
    seeded.character.id,
  );
  assert.equal(issued.state, "candidate");
  // Full Body moved to v5 on 2026-09-05 (registry 12), to v6 the same day
  // (registry 15: the canvas declared, the package the project-keyframe
  // fork) and to v7 on 2026-09-06 (registry 16: the turns' source rule, so a
  // record with an adopted Full Body re-draws from it, and new words asking
  // for the whole subject inside the frame; from a headshot, as here, it
  // still bootstraps). Still one reference, still no supporting artifacts,
  // still an empty target slot.
  assert.equal(issued.candidate.recipe.version, "7");
  assert.equal(
    definition.evidenceEpoch,
    "generation-receipt-v7:qwen-character-full-body:2026-09-06",
  );
  assert.equal(
    definition.exactPromptSha256,
    "0f4542146d768b5b3577278af70e1c34623b901cc23ba911b0f8f26d2c7cb5ad",
  );
  assert.deepEqual([...definition.sourceRule.allowedManagedViews], ["body", "headshot", "front"]);
  assert.equal(
    issued.candidate.package.artifactId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  // v6 retired into the history catalog: v5's prompt, the canvas, the
  // portrait source rule, cannot issue.
  const v6 = recipes.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6;
  assert.equal(v6.recipe.version, "6");
  assert.equal(v6.evidenceEpoch, "generation-receipt-v6:qwen-character-full-body:2026-09-05");
  assert.notEqual(v6.exactPromptSha256, definition.exactPromptSha256, "v7's words are new");
  assert.deepEqual(v6.canvas, { width: 1216, height: 1632 });
  assert.deepEqual([...v6.sourceRule.allowedManagedViews], ["headshot", "front"]);
  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(v6, seeded.character.id),
    /exact closed-registry Recipe definition/,
  );
  // v5 retired before it: v6's prompt, no canvas, cannot issue.
  const v5 = recipes.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5;
  assert.equal(v5.recipe.version, "5");
  assert.equal(v5.exactPromptSha256, v6.exactPromptSha256);
  assert.equal(v5.canvas, undefined);
  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(v5, seeded.character.id),
    /exact closed-registry Recipe definition/,
  );
  assert.equal(Object.hasOwn(issued.candidate, "supportingArtifacts"), false);
  assert.equal(issued.candidate.targetSlot.state, "empty");
});

test("Back v9 preparation bootstraps the rear view from the selected identity (or the reviewed Full Body) without requiring unreviewed managed Full Body bytes", async () => {
  const definition = recipes.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE;
  const seeded = await seedCharacter({
    selectedView: "headshot",
    withBack: false,
    withBody: false,
  });
  const issued = await service.issueCharacterManagedReferenceCandidate(
    definition,
    seeded.character.id,
  );

  assert.equal(issued.state, "candidate");
  // Back moved to v6 on 2026-09-05 (registry 12), to v7 the same day
  // (registry 13: the Full Body wardrobe authority is dropped, the package is
  // the single-reference one, there are no supporting artifacts, and the
  // prompt is composed with the fixture's description), to v8 the same day
  // again (registry 14: the adopted Full Body admitted as the source; the
  // prompt did not move), and to v9 (registry 15: the 1216x1632 canvas
  // declared, the package the project-keyframe fork; the prompt did not
  // move). The hash literal was computed by running
  // composeCharacterManagedReferencePrompt over this exact fixture, re-run
  // against v9 and found unchanged, and moves with the fixed prompt, the
  // lead, or the description.
  assert.equal(issued.candidate.recipe.version, "9");
  assert.equal(issued.candidate.recipe.id, "character-back");
  assert.equal(
    definition.evidenceEpoch,
    "generation-receipt-v9:qwen-character-back:2026-09-05",
  );
  assert.deepEqual(definition.canvas, { width: 1216, height: 1632 });
  assert.equal(
    issued.candidate.package.artifactId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.equal(
    issued.candidate.package.revisionId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  );
  assert.equal(
    issued.candidate.package.sourceGraphSha256,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_GRAPH_SHA256,
  );
  assert.equal(Object.hasOwn(issued.candidate, "supportingArtifacts"), false);
  assert.equal(issued.candidate.targetSlot.state, "empty");
  assert.equal(
    issued.candidate.intent.exactPrompt,
    `${definition.exactPrompt} ${definition.subjectPrompt.lead}Exact selected front source`,
  );
  assert.equal(
    issued.candidate.intent.exactPromptSha256,
    "8e06cc0aec000626fe7582b9bec7dafa37d6d22bd5e4e6218b1eca5ed28265fd",
  );

  // With a managed Back AND a managed Full Body on the record: the Back fills
  // the target slot as before, the Full Body is not read, and the source
  // snapshot is the identity alone.
  const withBody = await seedCharacter({
    selectedView: "headshot",
    withBack: true,
    withBody: true,
  });
  const issuedWithBody = await service.issueCharacterManagedReferenceCandidate(
    definition,
    withBody.character.id,
  );
  assert.equal(issuedWithBody.state, "candidate");
  assert.equal(Object.hasOwn(issuedWithBody.candidate, "supportingArtifacts"), false);
  assert.equal(issuedWithBody.candidate.targetSlot.state, "present");
  assert.equal(
    issuedWithBody.candidate.targetSlot.artifactSha256,
    withBody.backIdentity.sha256,
  );
  assert.equal(
    issuedWithBody.candidate.sourceSnapshotSha256,
    record.characterManagedReferenceSourceSnapshotSha256(
      definition,
      withBody.character.sourceArtifact,
    ),
  );

  // v9 is v8 with the canvas declared and nothing else, and v8 was v7 with
  // the source rule widened and nothing else: both retired versions sit in
  // the history catalog under their own version, bind the same fixed prompt
  // and hash, declare no canvas, and cannot issue. v7 still names only the
  // Headshot and the Front; v8 and v9 admit the body.
  const v7 = recipes.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7;
  assert.equal(v7.recipe.version, "7");
  assert.equal(v7.evidenceEpoch, "generation-receipt-v7:qwen-character-back:2026-09-05");
  assert.equal(v7.exactPrompt, definition.exactPrompt);
  assert.equal(v7.exactPromptSha256, definition.exactPromptSha256);
  assert.equal(v7.supportingSourceRules, undefined);
  assert.equal(v7.canvas, undefined);
  assert.deepEqual([...v7.sourceRule.allowedManagedViews], ["headshot", "front"]);
  assert.deepEqual([...definition.sourceRule.allowedManagedViews], ["body", "headshot", "front"]);
  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(v7, withBody.character.id),
    /exact closed-registry Recipe definition/,
  );
  const v8 = recipes.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8;
  assert.equal(v8.recipe.version, "8");
  assert.equal(v8.evidenceEpoch, "generation-receipt-v8:qwen-character-back:2026-09-05");
  assert.equal(v8.exactPrompt, definition.exactPrompt);
  assert.equal(v8.exactPromptSha256, definition.exactPromptSha256);
  assert.equal(v8.seed, definition.seed);
  assert.equal(v8.supportingSourceRules, undefined);
  assert.equal(v8.canvas, undefined);
  assert.deepEqual([...v8.sourceRule.allowedManagedViews], [...definition.sourceRule.allowedManagedViews]);
  assert.equal(
    qwen.qwenImageEdit2511ManagedReferencePackage(v8).packageId,
    qwen.QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  );
  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(v8, withBody.character.id),
    /exact closed-registry Recipe definition/,
  );

  // The two-input Back is retired, not gone: v6 keeps its wardrobe rule in
  // the history catalog, a candidate stored under it still parses through its
  // own definition and is not mistaken for a live one, and the service will
  // not issue under it.
  const retired = recipes.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6;
  assert.equal(retired.recipe.version, "6");
  assert.equal(definition.supportingSourceRules, undefined);
  assert.deepEqual(
    retired.supportingSourceRules.map(({ role, managedView }) => ({ role, managedView })),
    [{ role: "wardrobe-image", managedView: "body" }],
  );
  const oldCandidate = retiredTwoInputCandidate(
    retired,
    withBody,
    "full-body-wardrobe-footwear-and-silhouette-authority",
  );
  assert.equal(Object.keys(oldCandidate).length, 16);
  assert.deepEqual(
    record.parseStoredCharacterManagedReferenceCandidate(
      retired,
      JSON.parse(JSON.stringify(oldCandidate)),
    ),
    oldCandidate,
  );
  assert.equal(
    record.parseStoredCharacterManagedReferenceCandidate(
      definition,
      JSON.parse(JSON.stringify(oldCandidate)),
    ),
    null,
  );
  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(retired, withBody.character.id),
    /exact closed-registry Recipe definition/,
  );
});

/*
 * REGISTRY 14 (2026-09-05): THE TURN TAKES THE FULL BODY. A Side and a Back
 * candidate issue from a character whose selected identity is the adopted
 * Full Body, through the service, the record, the store and the sandbox
 * trigger, and read back through the projection with the body named as the
 * source. The portrait Recipes have not moved: ¾ Left and ¾ Right refuse
 * the same character in the words the studio shows, and the Headshot still
 * wants the Front, so the guard is seen to fire on both sides of the line.
 * REGISTRY 16 (2026-09-06): the Full Body took the turns' rule (it re-draws
 * from the adopted Full Body), so it crossed from the refusing side of this
 * test to the issuing side; ¾ Right stands as the second portrait control.
 */
test("a Side or Back turn may be sourced from the adopted Full Body; a portrait Recipe still refuses it", async () => {
  const side = recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const back = recipes.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE;
  const fromBody = await seedCharacter({
    selectedView: "body",
    withBack: true,
    withBody: true,
  });
  assert.equal(fromBody.character.sourceArtifact.selectedFrom.view, "body");

  const issuedSide = await service.issueCharacterManagedReferenceCandidate(
    side,
    fromBody.character.id,
  );
  assert.equal(issuedSide.state, "candidate");
  assert.equal(issuedSide.candidate.recipe.version, "8");
  assert.equal(issuedSide.candidate.sourceArtifact.selectedFrom.view, "body");
  assert.equal(Object.hasOwn(issuedSide.candidate, "supportingArtifacts"), false);
  assert.equal(
    issuedSide.candidate.package.artifactId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.equal(issuedSide.candidate.targetSlot.state, "empty");
  assert.equal(
    issuedSide.candidate.sourceSnapshotSha256,
    record.characterManagedReferenceSourceSnapshotSha256(
      side,
      fromBody.character.sourceArtifact,
    ),
  );
  assert.deepEqual(
    record.parseStoredCharacterManagedReferenceCandidate(
      side,
      JSON.parse(JSON.stringify(issuedSide.candidate)),
    ),
    issuedSide.candidate,
  );
  // The row went through the sandbox trigger on issue; it comes back through
  // the store's parser on projection, the body still named as the source.
  const sideProjection = await service.projectCharacterManagedReferenceCandidate(
    side,
    fromBody.character.id,
  );
  assert.equal(sideProjection.state, "candidate");
  assert.equal(sideProjection.candidate?.id, issuedSide.candidate.id);
  assert.equal(sideProjection.candidate?.sourceArtifact.selectedFrom.view, "body");

  const issuedBack = await service.issueCharacterManagedReferenceCandidate(
    back,
    fromBody.character.id,
  );
  assert.equal(issuedBack.state, "candidate");
  assert.equal(issuedBack.candidate.recipe.version, "9");
  assert.equal(issuedBack.candidate.sourceArtifact.selectedFrom.view, "body");
  assert.equal(Object.hasOwn(issuedBack.candidate, "supportingArtifacts"), false);
  assert.equal(
    issuedBack.candidate.package.artifactId,
    fork.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.equal(issuedBack.candidate.targetSlot.state, "present");
  assert.equal(
    issuedBack.candidate.targetSlot.artifactSha256,
    fromBody.backIdentity.sha256,
  );
  assert.equal(
    issuedBack.candidate.sourceSnapshotSha256,
    record.characterManagedReferenceSourceSnapshotSha256(
      back,
      fromBody.character.sourceArtifact,
    ),
  );
  assert.deepEqual(
    record.parseStoredCharacterManagedReferenceCandidate(
      back,
      JSON.parse(JSON.stringify(issuedBack.candidate)),
    ),
    issuedBack.candidate,
  );
  const backProjection = await service.projectCharacterManagedReferenceCandidate(
    back,
    fromBody.character.id,
  );
  assert.equal(backProjection.state, "candidate");
  assert.equal(backProjection.candidate?.id, issuedBack.candidate.id);
  assert.equal(backProjection.candidate?.sourceArtifact.selectedFrom.view, "body");

  // The Full Body (v7, registry 16) issues from the same character too: the
  // adopted Full Body is its Image 1 and the body it has is the target slot.
  const body = recipes.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  const issuedBody = await service.issueCharacterManagedReferenceCandidate(
    body,
    fromBody.character.id,
  );
  assert.equal(issuedBody.state, "candidate");
  assert.equal(issuedBody.candidate.recipe.version, "7");
  assert.equal(issuedBody.candidate.sourceArtifact.selectedFrom.view, "body");
  assert.equal(issuedBody.candidate.targetSlot.state, "present");
  assert.equal(
    issuedBody.candidate.targetSlot.artifactSha256,
    fromBody.bodyIdentity.sha256,
  );
  const bodyProjection = await service.projectCharacterManagedReferenceCandidate(
    body,
    fromBody.character.id,
  );
  assert.equal(bodyProjection.state, "candidate");
  assert.equal(bodyProjection.candidate?.id, issuedBody.candidate.id);
  assert.equal(bodyProjection.candidate?.sourceArtifact.selectedFrom.view, "body");

  // The portrait Recipes did not move: the same character is refused for
  // ¾ Left and for ¾ Right in the words the studio shows.
  for (const portrait of [
    recipes.CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
    recipes.CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE,
  ]) {
    assert.deepEqual([...portrait.sourceRule.allowedManagedViews], ["headshot", "front"]);
    await assert.rejects(
      service.issueCharacterManagedReferenceCandidate(portrait, fromBody.character.id),
      (error) =>
        error instanceof service.CharacterManagedReferenceCandidateServiceError
        && error.code === "ineligible-source"
        && error.status === 409
        && /requires a selected Headshot or Front Source Artifact/.test(error.message),
      `${portrait.recipe.id} must refuse a body-sourced character`,
    );
  }
  // And the Headshot still wants the Front.
  await assert.rejects(
    service.issueCharacterHeadshotCandidate(fromBody.character.id),
    (error) =>
      error instanceof service.CharacterHeadshotCandidateServiceError
      && error.code === "ineligible-source"
      && error.status === 409
      && /requires a selected Front Source Artifact/.test(error.message),
  );
});

test("Full Body v7 projection preserves but does not adopt a terminal v1 Run", async () => {
  const definition = recipes.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  const seeded = await seedCharacter({
    selectedView: "headshot",
    withBody: true,
  });
  const legacy = jobs.createWorkflowPackageJobAdmitting({
    resourceType: definition.resourceType,
    resourceId: seeded.character.id,
    payload: {
      recipe: {
        id: definition.recipe.id,
        version: "1",
      },
    },
  });
  jobs.failWorkflowPackageJobAdmission(
    {
      id: legacy.id,
      resourceType: definition.resourceType,
      resourceId: seeded.character.id,
    },
    "Recorded Full Body v1 failure.",
  );

  const projection = await service.projectCharacterManagedReferenceCandidate(
    definition,
    seeded.character.id,
  );
  assert.equal(projection.state, "ready");
  assert.equal(projection.candidate, null);
  assert.equal(projection.acceptance, null);
  assert.equal(projection.run, null);
  assert.equal(projection.runProjectionError, null);
  assert.equal(
    jobs.latestWorkflowPackageJobForResource(
      definition.resourceType,
      seeded.character.id,
    )?.id,
    legacy.id,
  );
});

test("Headshot preparation requires selected Front authority and detects target drift", async () => {
  const invalidSource = await seedCharacter({ selectedView: "headshot" });
  await assert.rejects(
    service.issueCharacterHeadshotCandidate(invalidSource.character.id),
    (error) =>
      error instanceof service.CharacterHeadshotCandidateServiceError
      && error.code === "ineligible-source"
      && error.status === 409,
  );

  const seeded = await seedCharacter();
  const issued = await service.issueCharacterHeadshotCandidate(
    seeded.character.id,
  );
  await fs.writeFile(
    path.join(outputDir, seeded.headshotRef.subfolder, seeded.headshotRef.filename),
    Buffer.from("headshot bytes drifted"),
  );
  await assert.rejects(
    service.acceptCharacterHeadshotCandidate(
      seeded.character.id,
      contract.characterHeadshotAcceptanceProof(issued.candidate),
    ),
    (error) =>
      error instanceof service.CharacterHeadshotCandidateServiceError
      && error.code === "target-drift"
      && error.status === 409,
  );
});

/*
 * A VERSION BUMP NEVER BLANKS A TILE (2026-09-05). Side went v4 -> v5 eight
 * minutes after the owner's Side candidate rendered; the studio reads only
 * the live version's latest candidate, so the tile blanked and the workbench
 * asked for a new one as if nothing existed. The projection now carries the
 * newest candidate under a retired version, read-only, with its Run and its
 * render, until a live candidate is newer. Broken on purpose and watched fail.
 */
test("a candidate issued under a retired Recipe version stays on the table, with its render, until a live one is newer", async () => {
  const live = recipes.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  const retired = recipes.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V4;
  const seeded = await seedCharacter({ selectedView: "headshot" });
  // The service refuses to ISSUE under a retired definition (admission resolves
  // through the live registry only), so the retired candidate is written the way
  // the ledger holds one: created and inserted under its own definition.
  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(retired, seeded.character.id),
    /exact closed-registry Recipe definition/,
    "a retired version cannot issue",
  );
  const oldCandidate = record.createCharacterManagedReferenceCandidate(retired, {
    characterId: seeded.character.id,
    characterRevision: seeded.character.updatedAt,
    subjectDescription: seeded.character.description,
    sourceArtifact: seeded.character.sourceArtifact,
    supportingArtifacts: [],
    targetSlot: { state: "empty" },
    packageEvidence: {
      artifactId: qwen.QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
      revisionId: qwen.QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
      rawSourceSha256: qwen.QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
      sourceGraphSha256: qwen.QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
      modelManifestSha256: qwen.QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
      operationalStatusAtIssue: "sovereign",
    },
  });
  // The store refuses to persist under a retired definition too (persistence is
  // the live registry's), so the row is written as the ledger already holds
  // such rows: inserted while its version was live, validated by the trigger's
  // identity-resolving parser, which still knows v4.
  assert.throws(
    () => headshotStore.insertCharacterManagedReferenceCandidate(retired, oldCandidate),
    /exact closed-registry Recipe definition/,
  );
  db.prepare(
    `INSERT INTO character_reference_candidates (
       schema_version, candidate_id, candidate_sha256, character_id,
       target_view, character_revision, source_snapshot_sha256,
       target_slot_snapshot_sha256, exact_prompt_sha256, intent_sha256,
       workflow_package_revision, source_graph_sha256, model_manifest_sha256,
       operational_status_at_issue, candidate_json, issued_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    oldCandidate.version, oldCandidate.id, oldCandidate.candidateSha256, oldCandidate.characterId,
    oldCandidate.targetView, oldCandidate.characterRevision, oldCandidate.sourceSnapshotSha256,
    oldCandidate.targetSlotSnapshotSha256, oldCandidate.intent.exactPromptSha256, oldCandidate.intentSha256,
    oldCandidate.package.revisionId, oldCandidate.package.sourceGraphSha256, oldCandidate.package.modelManifestSha256,
    oldCandidate.package.operationalStatusAtIssue, JSON.stringify(oldCandidate), oldCandidate.issuedAt,
  );
  const old = { candidate: oldCandidate };
  assert.equal(old.candidate.recipe.version, "4");

  let projection = await service.projectCharacterManagedReferenceCandidate(live, seeded.character.id);
  assert.equal(projection.candidate, null, "the live version has no candidate of its own");
  assert.equal(projection.state, "ready");
  assert.ok(projection.retired, "but the retired one is on the table");
  assert.equal(projection.retired.recipeVersion, "4");
  assert.equal(projection.retired.candidateId, old.candidate.id);
  assert.equal(projection.retired.issuedAt, old.candidate.issuedAt);
  assert.equal(projection.retired.run, null);
  assert.equal(projection.retired.outputHref, null);
  assert.match(projection.retired.reason, /character-full-body@4, retired since; the live Recipe is version 7/);
  assert.match(projection.retired.reason, /It cannot come onto the table \(it was never run\); Discard draws a new candidate under the live one/);

  // Its Run and its render ride along once the ledger has them.
  const job = jobs.createWorkflowPackageJobAdmitting({
    resourceType: live.resourceType,
    resourceId: seeded.character.id,
    payload: { recipe: { id: retired.recipe.id, version: "4" }, intent: { candidateId: old.candidate.id, acceptanceId: "00000000-0000-4000-8000-00000000aaaa" } },
  });
  // The worker's own settle path is not in this test; the ledger row is set
  // to what a succeeded Run leaves behind.
  db.prepare("UPDATE cockpit_jobs SET status = 'succeeded', finished_at = ?, result_json = ? WHERE id = ?").run(
    "2026-09-05T02:00:00.000Z",
    JSON.stringify({ workflowPackageOutput: { ref: { filename: "old.png", subfolder: "character-library/full-body-candidates", type: "output" }, sha256: "e".repeat(64) } }),
    job.id,
  );
  projection = await service.projectCharacterManagedReferenceCandidate(live, seeded.character.id);
  assert.equal(projection.retired?.run?.id, job.id);
  assert.equal(projection.retired?.run?.status, "succeeded");
  assert.equal(projection.retired?.run?.candidateId, old.candidate.id);
  assert.equal(projection.retired?.outputHref, "/api/comfy/view?filename=old.png&subfolder=character-library%2Ffull-body-candidates&type=output");
  assert.equal(projection.retired?.outputSha256, "e".repeat(64));
  // Registry 15 (2026-09-05): a finished retired result is PROMOTED onto the
  // table when it has candidate, acceptance, succeeded Run and render together
  // (tests/character-managed-reference-retired-result.test.mjs); this row has
  // no acceptance of its own, so it is a ledger stub and stays in the retired
  // block only.
  assert.equal(projection.candidate, null, "without an acceptance of its own it is not the candidate on the table");
  assert.match(projection.retired.reason, /It cannot come onto the table \(it was never accepted\)/);

  // A newer live candidate takes the table; the retired one steps off it.
  const fresh = await service.issueCharacterManagedReferenceCandidate(live, seeded.character.id);
  projection = await service.projectCharacterManagedReferenceCandidate(live, seeded.character.id);
  assert.equal(projection.candidate?.id, fresh.candidate.id);
  assert.equal(projection.retired, null, "the live candidate is newer");
});

/*
 * THE SEED LANE AT THE SERVICE (2026-09-05): "another" draws one seed at
 * issue, records it on the candidate, and the Run binds it; a Recipe that
 * composes takes it, a retired one refuses; an exact seed replays a variant.
 */
test("an issue may ask for another seed, drawn once and recorded; a retired Recipe refuses; an exact seed replays", async () => {
  const definition = recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const seeded = await seedCharacter({ selectedView: "headshot" });
  const another = await service.issueCharacterManagedReferenceCandidate(
    definition,
    seeded.character.id,
    { issueSeed: () => 777 },
    { seed: "another" },
  );
  assert.equal(another.candidate.intent.seed, 777, "the drawn seed is on the candidate");
  assert.equal(another.candidate.intent.exactPrompt.startsWith(definition.exactPrompt), true, "nothing else moved");
  const stored = headshotStore.readCharacterManagedReferenceCandidate(definition, another.candidate.id);
  assert.equal(stored.intent.seed, 777, "and in the ledger, past the trigger");

  const exact = await service.issueCharacterManagedReferenceCandidate(
    definition,
    seeded.character.id,
    { issueSeed: () => { throw new Error("an exact seed draws nothing"); } },
    { seed: 4242 },
  );
  assert.equal(exact.candidate.intent.seed, 4242);

  const plain = await service.issueCharacterManagedReferenceCandidate(definition, seeded.character.id, { issueSeed: () => { throw new Error("no request draws nothing"); } });
  assert.equal(plain.candidate.intent.seed, definition.seed, "no request: the Recipe's seed");

  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5, seeded.character.id, { issueSeed: () => 777 }, { seed: "another" }),
    /exact closed-registry Recipe definition/,
    "a retired version cannot issue at all",
  );
});

/*
 * THE TURN'S IMAGE 1 (2026-09-05). Issue, projection, acceptance and the
 * store's adoption all read Image 1 through ONE resolver: on a record whose
 * headshot is selected and whose Full Body is a reviewed adoption, a Side
 * binds the BODY, the selection stays the headshot, and the candidate is
 * current on every observation until the body itself moves. Measured on a
 * human (Bandwidth's two Backs from her headshot invented the wardrobe) and
 * on a being (Zero's turns from the body kept the design). Every rule below
 * was broken on purpose and watched fail.
 */
test("issue, project, accept and adopt agree on the body-bound Image 1, and the selected source is not moved", async () => {
  const side = recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const seeded = await seedCharacter({ selectedView: "headshot", withBody: true, withBodyProvenance: true });
  const source = await import("@/lib/projects/character-source");
  const store = await import("@/lib/projects/character-store");
  // The selected source is the HEADSHOT (the fixture's sourceRef named as headshot); the resolver answers the body.
  assert.equal(seeded.character.sourceArtifact.selectedFrom.view, "headshot");
  const expectedImageOne = source.characterManagedReferenceImageOne(side, seeded.character);
  assert.equal(expectedImageOne.selectedFrom.view, "body");
  assert.equal(expectedImageOne.artifactSha256, seeded.bodyIdentity.sha256);

  const issued = await service.issueCharacterManagedReferenceCandidate(side, seeded.character.id);
  assert.equal(issued.state, "candidate");
  assert.equal(issued.candidate.sourceArtifact.selectedFrom.view, "body", "the candidate records which view it bound");
  assert.deepEqual(issued.candidate.sourceArtifact, expectedImageOne, "exactly the resolver's artifact, so every observation digests the same");
  assert.equal(
    issued.candidate.sourceSnapshotSha256,
    record.characterManagedReferenceSourceSnapshotSha256(side, expectedImageOne),
  );
  assert.equal(issued.candidate.intent.seed, side.seed, "the service binds the Recipe's seed unless asked; the workbench and the turnaround ask for another on a body turn");

  const projected = await service.projectCharacterManagedReferenceCandidate(side, seeded.character.id);
  assert.equal(projected.state, "candidate", "a body-bound candidate is CURRENT while the headshot stays selected");
  assert.equal(projected.candidate?.id, issued.candidate.id);

  const accepted = await service.acceptCharacterManagedReferenceCandidate(
    side,
    seeded.character.id,
    contract.characterManagedReferenceAcceptanceProof(issued.candidate),
  );
  assert.equal(accepted.state, "accepted");

  // The store's reviewed adoption reads the same resolver: the fresh branch
  // digests the body, the display mirror follows the selected headshot.
  const outputRef = { filename: `side-${seeded.character.id}.png`, subfolder: "character-library/side-candidates", type: "output" };
  const outputIdentity = await writeArtifact(outputRef, Buffer.from(`reviewed side output ${seeded.character.id}`));
  const provenance = {
    version: 1,
    kind: "reviewed-workflow-package-adoption",
    adoptionId: randomUUID(),
    runId: randomUUID(),
    candidateId: issued.candidate.id,
    acceptanceId: accepted.acceptance.id,
    outputCandidateSha256: digest(Buffer.from("output candidate")),
    outputReceiptEventId: digest(Buffer.from("output receipt")),
    artifactSha256: outputIdentity.sha256,
    byteLength: outputIdentity.byteLength,
    humanReviewEventId: digest(Buffer.from("review")),
    adopterId: "producer",
    adoptedAt: "2026-07-15T15:00:00.000Z",
  };
  const committed = await store.commitReviewedCharacterManagedReference(side, seeded.character.id, {
    candidate: issued.candidate,
    acceptanceId: accepted.acceptance.id,
    outputCandidateSha256: provenance.outputCandidateSha256,
    output: { ref: outputRef, artifactSha256: outputIdentity.sha256, byteLength: outputIdentity.byteLength, receiptEventId: provenance.outputReceiptEventId },
    provenance,
  });
  assert.equal(committed.outcome, "adopted");
  assert.deepEqual(committed.character.views.side, outputRef);
  assert.equal(committed.character.sourceArtifact.selectedFrom.view, "headshot", "adoption did not move the selection");
  assert.equal(committed.character.sourceArtifact.selectedAt, seeded.character.sourceArtifact.selectedAt);
  assert.deepEqual(committed.character.image, seeded.character.sourceArtifact.ref, "the display mirror still follows the selected source");
  // (identityConfirmed is pinned in character-managed-reference-image-one.test.mjs; this
  // fixture's "headshot" selection points at its front file by design, so it is not asked here.)
  // and the crash-window replay reads the same resolver
  const replayed = await store.commitReviewedCharacterManagedReference(side, seeded.character.id, {
    candidate: issued.candidate,
    acceptanceId: accepted.acceptance.id,
    outputCandidateSha256: provenance.outputCandidateSha256,
    output: { ref: outputRef, artifactSha256: outputIdentity.sha256, byteLength: outputIdentity.byteLength, receiptEventId: provenance.outputReceiptEventId },
    provenance,
  });
  assert.equal(replayed.outcome, "already-adopted");
});

test("a body-bound turn fails closed when the body moves, and a pending render on the Image 1 view refuses issue", async () => {
  const side = recipes.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const seeded = await seedCharacter({ selectedView: "headshot", withBody: true, withBodyProvenance: true });
  const issued = await service.issueCharacterManagedReferenceCandidate(side, seeded.character.id);
  assert.equal(issued.candidate.sourceArtifact.selectedFrom.view, "body");

  // the reviewed body is overwritten (its provenance cleared, as every writer does)
  const db = JSON.parse(await fs.readFile(charactersFile, "utf8"));
  const stored = db.characters[0];
  const withoutProvenance = structuredClone(db);
  delete withoutProvenance.characters[0].viewProvenance;
  await fs.writeFile(charactersFile, JSON.stringify(withoutProvenance, null, 2), "utf8");
  const stale = await service.projectCharacterManagedReferenceCandidate(side, seeded.character.id);
  assert.equal(stale.state, "stale", "the resolver falls back to the headshot, the digest moves, the candidate is stale");
  await assert.rejects(
    service.acceptCharacterManagedReferenceCandidate(side, seeded.character.id, contract.characterManagedReferenceAcceptanceProof(issued.candidate)),
    (error) => error.status === 409,
  );

  // the body's bytes change under an intact provenance: the byte check refuses
  await fs.writeFile(charactersFile, JSON.stringify(db, null, 2), "utf8");
  await writeArtifact(seeded.bodyRef, Buffer.from(`replaced body bytes ${seeded.character.id}`));
  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(side, seeded.character.id),
    (error) => error.status === 409 && /bytes no longer match/.test(error.message),
  );

  // a pending render on the view Image 1 comes from refuses issue
  await writeArtifact(seeded.bodyRef, Buffer.from(`reviewed full-body wardrobe authority ${seeded.character.id}`));
  const pendingBody = structuredClone(db);
  pendingBody.characters[0].pending = [{ view: "body", promptId: "in-flight" }];
  await fs.writeFile(charactersFile, JSON.stringify(pendingBody, null, 2), "utf8");
  await assert.rejects(
    service.issueCharacterManagedReferenceCandidate(side, seeded.character.id),
    (error) => error.status === 409 && error.code === "source-drift" && /body view .* pending render/.test(error.message),
  );
  assert.ok(stored);
});
