import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import * as qwen from "@/lib/comfy/qwen-image-edit-2511-official-full";
import { QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID } from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import {
  characterManagedReferenceAcceptanceProof,
  characterHeadshotAcceptanceProof,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  createCharacterManagedReferenceCandidate,
  createCharacterManagedReferenceCandidateAcceptance,
  createCharacterHeadshotCandidate,
  createCharacterHeadshotCandidateAcceptance,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  assertCharacterManagedReferenceWorkflowPackagePayload,
  assertCharacterManagedReferenceWorkflowPackageRunIdentity,
  createCharacterManagedReferenceWorkflowPackagePayload,
} from "@/lib/projects/character-managed-reference-workflow-package-contract";
import {
  CHARACTER_HEADSHOT_RESOURCE_TYPE,
  assertCharacterHeadshotWorkflowPackagePayload,
  assertCharacterHeadshotWorkflowPackageRunIdentity,
  characterHeadshotRunAuthorizationProof,
  characterHeadshotWorkflowPackageSource,
  createCharacterHeadshotWorkflowPackagePayload,
  parseCharacterHeadshotRunAuthorizationRequest,
} from "@/lib/projects/character-headshot-workflow-package-contract";
import {
  createCharacterHeadshotWorkflowPackageRouteHandlers,
} from "@/lib/projects/character-headshot-workflow-package-route-server";

const digest = (value) => createHash("sha256").update(value).digest("hex");
/**
 * The package facts a LIVE Recipe's candidate must carry, read from the
 * adapter rather than written as official-full literals. Registry 15
 * (2026-09-05) gave every live view a declared 1216x1632 canvas, and a canvas
 * needs the project-keyframe fork (the official-full conditioning and sampler
 * path with an explicit empty latent at that size, in place of Image 1's
 * ~1.05 MP bucket), so the adapter resolves each live definition to that
 * fork. The retired versions in the history catalog still resolve to
 * official-full; the tests that parse THEIR evidence keep those literals on
 * purpose, and this helper is never handed one of them.
 */
function packageEvidenceFor(definition) {
  const pkg = qwen.qwenImageEdit2511ManagedReferencePackage(definition);
  return Object.freeze({
    artifactId: pkg.packageId,
    revisionId: pkg.packageRevision,
    rawSourceSha256: pkg.rawSourceSha256,
    sourceGraphSha256: pkg.sourceGraphSha256,
    modelManifestSha256: pkg.modelManifestSha256,
    operationalStatusAtIssue: "sovereign",
  });
}
const packageEvidence = packageEvidenceFor(CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE);

function fixture() {
  const characterId = `headshot-contract-${randomUUID()}`;
  const sourceBytes = Buffer.from(`front:${characterId}`);
  const sourceSha256 = digest(sourceBytes);
  const candidate = createCharacterHeadshotCandidate({
    id: randomUUID(),
    issuedAt: "2026-07-15T01:00:00.000Z",
    characterId,
    characterRevision: "2026-07-15T00:59:00.000Z",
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
      selectedAt: "2026-07-15T00:58:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence,
  });
  const acceptance = createCharacterHeadshotCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-15T01:01:00.000Z",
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
  return { characterId, candidate, acceptance, runId, selector };
}

test("Headshot Run proof is prompt-free and rejects all client controls", () => {
  const subject = fixture();
  const proof = characterHeadshotRunAuthorizationProof(
    subject.candidate,
    subject.acceptance,
  );
  assert.deepEqual(
    parseCharacterHeadshotRunAuthorizationRequest(JSON.stringify(proof)),
    proof,
  );
  for (const body of [
    "",
    "{}",
    JSON.stringify({ ...proof, prompt: "smuggled" }),
    JSON.stringify({ ...proof, targetView: "side" }),
    JSON.stringify({ ...proof, seed: 1 }),
    JSON.stringify({ ...proof, model: "replacement" }),
  ]) {
    assert.throws(
      () => parseCharacterHeadshotRunAuthorizationRequest(body),
      /Headshot.*authorization|malformed|unsupported/i,
    );
  }
});

test("Headshot payload pins exact Recipe, accepted evidence, Qwen bytes, and Run namespace", () => {
  const subject = fixture();
  const payload = createCharacterHeadshotWorkflowPackagePayload({
    runId: subject.runId,
    candidate: subject.candidate,
    acceptance: subject.acceptance,
    referenceImageSelector: subject.selector,
  });
  assert.deepEqual(assertCharacterHeadshotWorkflowPackagePayload(payload), payload);
  assert.deepEqual(characterHeadshotWorkflowPackageSource(payload), {
    candidate: subject.candidate,
    acceptance: subject.acceptance,
  });
  assertCharacterHeadshotWorkflowPackageRunIdentity(payload, {
    id: subject.runId,
    projectId: "__library__",
    shotId: null,
    stage: null,
    resourceType: CHARACTER_HEADSHOT_RESOURCE_TYPE,
    resourceId: subject.characterId,
  });
  assert.equal(payload.recipe.id, "character-headshot");
  assert.equal(payload.resource.type, "character-headshot");
  assert.equal(
    payload.bindings.find((binding) => binding.slotId === "outputPrefix").value,
    `character-library/headshot-candidates/${subject.runId}`,
  );
  assert.equal(
    payload.modelManifest.manifestSha256,
    qwen.QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  );
  // REGISTRY 15 (2026-09-05): the Headshot is v3 with a declared canvas, so
  // the Run rides the project-keyframe fork and binds exactly that canvas
  // between the seed and the output prefix. The fork's model manifest is
  // byte-identical to official-full's, which is why the manifest pin above
  // still reads the official-full constant and still means something.
  assert.equal(CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.recipe.version, "3");
  assert.equal(payload.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.deepEqual(
    payload.bindings.map(({ slotId }) => slotId),
    ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix"],
  );
  assert.equal(payload.bindings.find((binding) => binding.slotId === "width").value, 1216);
  assert.equal(payload.bindings.find((binding) => binding.slotId === "height").value, 1632);

  for (const mutate of [
    (copy) => { copy.recipe.id = "character-side-profile"; },
    (copy) => { copy.resource.type = "character-side-profile"; },
    (copy) => { copy.bindings.find((slot) => slot.slotId === "prompt").value = "rewrite"; },
    (copy) => { copy.bindings.find((slot) => slot.slotId === "seed").value = 7; },
    (copy) => { copy.bindings.find((slot) => slot.slotId === "outputPrefix").value = "foreign"; },
    (copy) => { copy.modelManifest.manifestSha256 = "f".repeat(64); },
  ]) {
    const copy = structuredClone(payload);
    mutate(copy);
    assert.throws(
      () => assertCharacterHeadshotWorkflowPackagePayload(copy),
      /Headshot|Workflow Package|malformed/i,
    );
  }

  // The canvas is a Recipe fact hashed into the registry: a payload that
  // binds official-full's square bucket instead is refused by name, and one
  // that binds no size at all is refused as not binding exactly the slots.
  const squareBucket = structuredClone(payload);
  squareBucket.bindings.find((slot) => slot.slotId === "width").value = 1024;
  squareBucket.bindings.find((slot) => slot.slotId === "height").value = 1024;
  assert.throws(
    () => assertCharacterHeadshotWorkflowPackagePayload(squareBucket),
    /canvas differs from the 1216x1632/,
  );
  const noCanvas = structuredClone(payload);
  noCanvas.bindings = noCanvas.bindings.filter(
    (slot) => slot.slotId !== "width" && slot.slotId !== "height",
  );
  assert.throws(
    () => assertCharacterHeadshotWorkflowPackagePayload(noCanvas),
    /bind exactly referenceImage, prompt, seed, width, height, outputPrefix/,
  );
});

test("Full Body v7 payload binds Run-owned identity as a one-reference bootstrap", () => {
  // Full Body went single-input at v4, subject-worded at v5, at registry 15
  // (2026-09-05) v6 was v5 with a declared 1216x1632 canvas, and at registry
  // 16 (2026-09-06) v7 is v6 re-drawing from the adopted Full Body under the
  // turns' source rule with new words: same canvas, same seed, and the
  // package facts still come from the adapter because a canvas rides the
  // project-keyframe fork. From a headshot, as here, it is still a
  // one-reference bootstrap. v6 and v5 live on as
  // CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6 and
  // CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5 in the history catalog.
  const definition = CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE;
  assert.equal(definition.recipe.version, "7");
  const characterId = `full-body-contract-${randomUUID()}`;
  const sourceBytes = Buffer.from(`headshot:${characterId}`);
  const sourceSha256 = digest(sourceBytes);
  const candidate = createCharacterManagedReferenceCandidate(definition, {
    id: randomUUID(),
    characterId,
    characterRevision: "2026-07-17T12:00:00.000Z",
    sourceArtifact: {
      ref: {
        filename: "headshot.png",
        subfolder: `character-library/${characterId}`,
        type: "output",
      },
      artifactId: `sha256:${sourceSha256}`,
      artifactSha256: sourceSha256,
      byteLength: sourceBytes.byteLength,
      provenance: "generated-derivative",
      selectedFrom: { kind: "managed-view", view: "headshot" },
      selectedAt: "2026-07-17T11:59:00.000Z",
    },
    supportingArtifacts: [],
    targetSlot: { state: "empty" },
    packageEvidence: packageEvidenceFor(definition),
  });
  const acceptance = createCharacterManagedReferenceCandidateAcceptance(
    definition,
    {
      id: randomUUID(),
      candidate,
      proof: characterManagedReferenceAcceptanceProof(candidate),
    },
  );
  const runId = randomUUID();
  const identitySelector = planWorkflowPackageRunInputLocator({
    runId,
    role: "source-image",
    ordinal: 0,
    sha256: sourceSha256,
    extension: "png",
  }).selector;
  const payload = createCharacterManagedReferenceWorkflowPackagePayload(
    definition,
    {
      runId,
      candidate,
      acceptance,
      referenceImageSelector: identitySelector,
    },
  );

  assert.deepEqual(
    payload.bindings.map(({ slotId }) => slotId),
    ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix"],
  );
  assert.equal(
    payload.package.artifactId,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  );
  assert.equal(payload.bindings.find((slot) => slot.slotId === "width").value, 1216);
  assert.equal(payload.bindings.find((slot) => slot.slotId === "height").value, 1632);
  assert.deepEqual(
    assertCharacterManagedReferenceWorkflowPackagePayload(definition, payload),
    payload,
  );

  // A Full Body at official-full's square bucket is not this Recipe's canvas.
  const squareBucket = structuredClone(payload);
  squareBucket.bindings.find((slot) => slot.slotId === "width").value = 1024;
  squareBucket.bindings.find((slot) => slot.slotId === "height").value = 1024;
  assert.throws(
    () => assertCharacterManagedReferenceWorkflowPackagePayload(definition, squareBucket),
    /canvas differs from the 1216x1632/,
  );
  assert.doesNotThrow(() =>
    assertCharacterManagedReferenceWorkflowPackageRunIdentity(
      definition,
      payload,
      {
        id: runId,
        projectId: "__library__",
        shotId: null,
        stage: null,
        resourceType: definition.resourceType,
        resourceId: characterId,
      },
    ));

  const unexpectedWardrobe = structuredClone(payload);
  unexpectedWardrobe.bindings.splice(1, 0,
    { slotId: "wardrobeImage", value: "unexpected" },
  );
  assert.throws(
    () => assertCharacterManagedReferenceWorkflowPackagePayload(
      definition,
      unexpectedWardrobe,
    ),
    /bind exactly/i,
  );
});

test("Back v9 payload binds Run-owned identity alone, with no Full Body wardrobe selector", () => {
  // REGISTRY 15 (2026-09-05): Back is a single-input Recipe, the shape Full
  // Body took at v4. Measured three times on a being of light, the adopted
  // front-facing Full Body handed in as Image 2 made Qwen copy that pose and
  // the Back did not turn; the single-input Full Body v5 built the whole body
  // correctly, so at registry 13 Back v7 (and Side v6) compiled on the
  // single-reference package from the selected identity and the artist's
  // words. Back v8 (and Side v7, registry 14) were that same Recipe with one
  // change: from a headshot alone the turn invented the body in its own
  // style (run a096479a), so the adopted Full Body may be the SELECTED
  // identity source (the TURN rule: body, headshot, front), still as Image 1
  // and never as a second reference. Back v9 (and Side v8, registry 15) are
  // v8 with a declared 1216x1632 canvas, same prompt, seed and source rule:
  // official-full sized its output by Image 1's bucket and put a full-length
  // face at ~90 px, so a canvas rides the project-keyframe fork and the
  // payload binds width and height. The two-input Back lives on as
  // CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V6, the headshot-or-front-only
  // Back v7 as CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7, and the
  // canvas-less v8 as CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8, in the
  // history catalog so stored evidence still parses; none is what the live
  // name binds, and none is what this test builds.
  const definition = CHARACTER_BACK_MANAGED_REFERENCE_RECIPE;
  const characterId = `back-contract-${randomUUID()}`;
  const sourceSha256 = digest(Buffer.from(`headshot:${characterId}`));
  const input = {
    id: randomUUID(),
    characterId,
    characterRevision: "2026-07-17T18:00:00.000Z",
    sourceArtifact: {
      ref: { filename: "headshot.png", subfolder: `character-library/${characterId}`, type: "output" },
      artifactId: `sha256:${sourceSha256}`,
      artifactSha256: sourceSha256,
      byteLength: 303,
      provenance: "generated-derivative",
      selectedFrom: { kind: "managed-view", view: "headshot" },
      selectedAt: "2026-07-17T17:59:00.000Z",
    },
    supportingArtifacts: [],
    targetSlot: { state: "empty" },
    packageEvidence: packageEvidenceFor(definition),
  };
  const candidate = createCharacterManagedReferenceCandidate(definition, input);
  assert.equal(definition.recipe.version, "9");
  assert.deepEqual(definition.sourceRule.allowedManagedViews, ["body", "headshot", "front"]);
  assert.equal(definition.supportingSourceRules, undefined);
  assert.equal("supportingArtifacts" in candidate, false);
  const acceptance = createCharacterManagedReferenceCandidateAcceptance(definition, {
    id: randomUUID(),
    candidate,
    proof: characterManagedReferenceAcceptanceProof(candidate),
  });
  const runId = randomUUID();
  const identitySelector = planWorkflowPackageRunInputLocator({
    runId,
    role: "source-image",
    ordinal: 0,
    sha256: sourceSha256,
    extension: "png",
  }).selector;
  const payload = createCharacterManagedReferenceWorkflowPackagePayload(definition, {
    runId,
    candidate,
    acceptance,
    referenceImageSelector: identitySelector,
  });

  assert.deepEqual(
    payload.bindings.map(({ slotId }) => slotId),
    ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix"],
  );
  assert.equal(payload.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal(payload.bindings.find((slot) => slot.slotId === "width").value, 1216);
  assert.equal(payload.bindings.find((slot) => slot.slotId === "height").value, 1632);
  assert.equal(payload.evidenceEpoch, definition.evidenceEpoch);
  assert.equal(payload.evidenceEpoch, "generation-receipt-v9:qwen-character-back:2026-09-05");
  assert.deepEqual(assertCharacterManagedReferenceWorkflowPackagePayload(definition, payload), payload);

  // A Full Body wardrobe artifact is no longer a second reference on the live
  // Back (as the SOURCE it is welcome since v8; as a supporting artifact it
  // is not): the candidate creator refuses it as outside the fixed Recipe.
  const wardrobeSha256 = digest(Buffer.from(`full-body:${characterId}`));
  assert.throws(
    () => createCharacterManagedReferenceCandidate(definition, {
      ...input,
      supportingArtifacts: [{
        role: "wardrobe-image",
        managedView: "body",
        purpose: "full-body-wardrobe-footwear-and-silhouette-authority",
        ref: { filename: "body.png", subfolder: `character-library/${characterId}`, type: "output" },
        artifactId: `sha256:${wardrobeSha256}`,
        artifactSha256: wardrobeSha256,
        byteLength: 202,
      }],
    }),
    /malformed or outside the fixed Recipe/,
  );

  // And a wardrobeImage binding smuggled into the payload is refused too.
  const unexpectedWardrobe = structuredClone(payload);
  unexpectedWardrobe.bindings.splice(1, 0,
    { slotId: "wardrobeImage", value: "unexpected" },
  );
  assert.throws(
    () => assertCharacterManagedReferenceWorkflowPackagePayload(definition, unexpectedWardrobe),
    /bind exactly/i,
  );
});

test("Headshot Run route admits only the path-matched exact proof", async () => {
  const subject = fixture();
  const proof = characterHeadshotRunAuthorizationProof(
    subject.candidate,
    subject.acceptance,
  );
  const calls = [];
  const handlers = createCharacterHeadshotWorkflowPackageRouteHandlers({
    admit: async (input) => {
      calls.push(input);
      return {
        runId: subject.runId,
        status: "queued",
        characterId: subject.characterId,
        targetView: "headshot",
        candidateId: subject.candidate.id,
        acceptanceId: subject.acceptance.id,
        receiptPath: `/runs/${subject.runId}`,
      };
    },
  });
  const response = await handlers.RUN(
    new Request("http://localhost/headshot/run", {
      method: "POST",
      body: JSON.stringify(proof),
    }),
    {
      params: Promise.resolve({
        targetView: "headshot",
        id: subject.characterId,
        candidateId: subject.candidate.id,
      }),
    },
  );
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.json()).targetView, "headshot");
  assert.equal(calls.length, 1);

  const rejected = await handlers.RUN(
    new Request("http://localhost/headshot/run", {
      method: "POST",
      body: JSON.stringify({ ...proof, prompt: "smuggled" }),
    }),
    {
      params: Promise.resolve({
        targetView: "headshot",
        id: subject.characterId,
        candidateId: subject.candidate.id,
      }),
    },
  );
  assert.equal(rejected.status, 400);
  assert.equal(calls.length, 1);
});

test("Headshot Run admission stays a dynamic Node POST separate from review and adoption", async () => {
  const route = await import(
    "@/app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/run/route"
  );
  assert.equal(typeof route.POST, "function");
  assert.equal("GET" in route, false);
  assert.equal(route.dynamic, "force-dynamic");
  assert.equal(route.runtime, "nodejs");
});
