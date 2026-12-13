import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  qwenImageEdit2511ManagedReferencePackage,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import { QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID } from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE } from "@/lib/projects/character-managed-reference-recipe";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import {
  characterSideProfileAcceptanceProof,
} from "@/lib/projects/character-side-profile-candidate";
import {
  createCharacterSideProfileCandidate,
  createCharacterSideProfileCandidateAcceptance,
} from "@/lib/projects/character-side-profile-candidate-record";
import {
  createCharacterSideProfileOutputCandidate,
  parseStoredCharacterSideProfileOutputCandidate,
} from "@/lib/projects/character-side-profile-output-candidate";
import {
  assertCharacterSideProfileWorkflowPackagePayload,
  assertCharacterSideProfileWorkflowPackageRunIdentity,
  characterSideProfileRunAuthorizationProof,
  characterSideProfileWorkflowPackageSource,
  createCharacterSideProfileWorkflowPackagePayload,
  parseCharacterSideProfileRunAuthorizationRequest,
} from "@/lib/projects/character-side-profile-workflow-package-contract";
import {
  createCharacterSideProfileWorkflowPackageRouteHandlers,
} from "@/lib/projects/character-side-profile-workflow-package-route-server";

const sidePackage = qwenImageEdit2511ManagedReferencePackage(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
/*
 * REGISTRY 13 (2026-09-05): the live Side is v6, a SINGLE-INPUT Recipe on the
 * single-reference package. The contract derives the expected package from
 * the Recipe's supporting-rule count (now zero), so the candidate creator
 * refuses two-reference evidence and a wardrobe artifact at issue. Until
 * registry 12 this fixture carried both; the two-input shape lives on under
 * CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5 in the history catalog. Why:
 * measured three times on a being of light, a front-facing Full Body handed
 * in as Image 2 made Qwen copy that pose, and the Side turned only the head.
 */
const packageEvidence = Object.freeze({
  // Registry 15 (2026-09-05): the live Side declares a 1216x1632 canvas and
  // runs on the project-keyframe fork, so its package facts come from the
  // adapter; the fork is pinned once below against its own constant.
  artifactId: sidePackage.packageId,
  revisionId: sidePackage.packageRevision,
  rawSourceSha256: sidePackage.rawSourceSha256,
  sourceGraphSha256: sidePackage.sourceGraphSha256,
  modelManifestSha256: sidePackage.modelManifestSha256,
  operationalStatusAtIssue: "sovereign",
});

function acceptedFixture() {
  const characterId = `contract-character-${randomUUID()}`;
  const bytes = Buffer.from(`front:${characterId}`);
  const sha256 = digest(bytes);
  const candidate = createCharacterSideProfileCandidate({
    id: randomUUID(),
    issuedAt: "2026-07-14T14:00:00.000Z",
    characterId,
    characterRevision: "2026-07-14T13:59:00.000Z",
    sourceArtifact: {
      ref: {
        filename: "front.png",
        subfolder: `character-library/${characterId}`,
        type: "output",
      },
      artifactId: `sha256:${sha256}`,
      artifactSha256: sha256,
      byteLength: bytes.byteLength,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-14T13:58:00.000Z",
    },
    targetSlot: { state: "empty" },
    packageEvidence,
  });
  const acceptance = createCharacterSideProfileCandidateAcceptance({
    id: randomUUID(),
    acceptedAt: "2026-07-14T14:01:00.000Z",
    candidate,
    proof: characterSideProfileAcceptanceProof(candidate),
  });
  const runId = randomUUID();
  const selector = planWorkflowPackageRunInputLocator({
    runId,
    role: "source-image",
    ordinal: 0,
    sha256,
    extension: "png",
  }).selector;
  return { characterId, candidate, acceptance, runId, selector };
}

test("Run authorization is exact, prompt-free, and rejects extra controls", () => {
  const fixture = acceptedFixture();
  const proof = characterSideProfileRunAuthorizationProof(
    fixture.candidate,
    fixture.acceptance,
  );
  assert.deepEqual(
    parseCharacterSideProfileRunAuthorizationRequest(JSON.stringify(proof)),
    proof,
  );
  assert.equal(Object.hasOwn(proof, "prompt"), false);
  assert.equal(Object.hasOwn(proof, "seed"), false);
  for (const value of [
    "",
    "{}",
    "null",
    JSON.stringify({ ...proof, prompt: "smuggled" }),
    JSON.stringify({ ...proof, seed: 9 }),
    JSON.stringify({ ...proof, model: "replacement" }),
    JSON.stringify({ ...proof, candidateSha256: "F".repeat(64) }),
  ]) {
    assert.throws(
      () => parseCharacterSideProfileRunAuthorizationRequest(value),
      /authorization|malformed|unsupported/i,
      value,
    );
  }
});

test("output candidate is one exact receipt-bound immutable artifact identity", () => {
  const fixture = acceptedFixture();
  const output = createCharacterSideProfileOutputCandidate({
    runId: fixture.runId,
    characterId: fixture.characterId,
    candidateId: fixture.candidate.id,
    candidateSha256: fixture.candidate.candidateSha256,
    acceptanceId: fixture.acceptance.id,
    acceptanceSha256: fixture.acceptance.acceptanceSha256,
    outputReceiptEventId: "a".repeat(64),
    artifact: {
      sha256: "b".repeat(64),
      byteLength: 123,
      ref: {
        filename: "side_00001_.png",
        subfolder: `character-library/side-candidates/${fixture.runId}`,
        type: "output",
      },
    },
    settledAt: "2026-07-14T14:05:00.000Z",
  });
  assert.deepEqual(parseStoredCharacterSideProfileOutputCandidate(output), output);
  for (const mutate of [
    (copy) => { copy.extra = true; },
    (copy) => { copy.artifact.ref.type = "input"; },
    (copy) => { copy.outputReceiptEventId = "f".repeat(64); },
    (copy) => { copy.outputCandidateSha256 = "f".repeat(64); },
  ]) {
    const copy = structuredClone(output);
    mutate(copy);
    assert.equal(parseStoredCharacterSideProfileOutputCandidate(copy), null);
  }
});

test("payload binds one accepted candidate, Run input, output prefix, graph, and model manifest", () => {
  const fixture = acceptedFixture();
  const payload = createCharacterSideProfileWorkflowPackagePayload({
    runId: fixture.runId,
    candidate: fixture.candidate,
    acceptance: fixture.acceptance,
    referenceImageSelector: fixture.selector,
  });
  assert.deepEqual(assertCharacterSideProfileWorkflowPackagePayload(payload), payload);
  // Registry 13: one input. The payload binds exactly the single-reference
  // package's four slots; there is no wardrobeImage slot, and a selector for
  // one handed in by an older caller changes nothing (the Side contract keeps
  // the parameter so those callers still compile, and ignores it).
  assert.deepEqual(
    payload.bindings.map((slot) => slot.slotId),
    ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix"],
  );
  assert.equal(payload.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID, "the live Side runs on the project-keyframe fork (registry 15)");
  assert.equal(payload.package.expectedRevisionId, sidePackage.packageRevision);
  assert.deepEqual(
    createCharacterSideProfileWorkflowPackagePayload({
      runId: fixture.runId,
      candidate: fixture.candidate,
      acceptance: fixture.acceptance,
      referenceImageSelector: fixture.selector,
      wardrobeImageSelector: planWorkflowPackageRunInputLocator({
        runId: fixture.runId,
        role: "wardrobe-image",
        ordinal: 0,
        sha256: "c".repeat(64),
        extension: "png",
      }).selector,
    }),
    payload,
  );
  assert.deepEqual(characterSideProfileWorkflowPackageSource(payload), {
    candidate: fixture.candidate,
    acceptance: fixture.acceptance,
  });
  assertCharacterSideProfileWorkflowPackageRunIdentity(payload, {
    id: fixture.runId,
    projectId: "__library__",
    shotId: null,
    stage: null,
    resourceType: "character-side-profile",
    resourceId: fixture.characterId,
  });
  assert.deepEqual(payload.intent, {
    candidateId: fixture.candidate.id,
    candidateSha256: fixture.candidate.candidateSha256,
    acceptanceId: fixture.acceptance.id,
    acceptanceSha256: fixture.acceptance.acceptanceSha256,
    recipeQualification: "candidate",
    runDiscipline: "experiment",
  });
  assert.equal(payload.modelManifest.manifestSha256, QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256);

  for (const mutate of [
    (copy) => { copy.bindings.find((slot) => slot.slotId === "prompt").value = "rewrite"; },
    (copy) => { copy.bindings.find((slot) => slot.slotId === "seed").value = 1; },
    (copy) => { copy.bindings.find((slot) => slot.slotId === "referenceImage").value = "front.png"; },
    (copy) => { copy.bindings.find((slot) => slot.slotId === "outputPrefix").value = "other"; },
    (copy) => { copy.intent.recipeQualification = "qualified"; },
    (copy) => { copy.resource.sourceSnapshot.acceptance.acceptanceSha256 = "f".repeat(64); },
    (copy) => { copy.modelManifest.manifestSha256 = "f".repeat(64); },
  ]) {
    const copy = structuredClone(payload);
    mutate(copy);
    assert.throws(
      () => assertCharacterSideProfileWorkflowPackagePayload(copy),
      /Character Side|Workflow Package|malformed/i,
    );
  }
});

test("RUN route admits only the path-matched prompt-free proof", async () => {
  const fixture = acceptedFixture();
  const proof = characterSideProfileRunAuthorizationProof(
    fixture.candidate,
    fixture.acceptance,
  );
  const calls = [];
  const handlers = createCharacterSideProfileWorkflowPackageRouteHandlers({
    admit: async (input) => {
      calls.push(input);
      return {
        runId: fixture.runId,
        status: "queued",
        characterId: fixture.characterId,
        candidateId: fixture.candidate.id,
        acceptanceId: fixture.acceptance.id,
        receiptPath: `/runs/${fixture.runId}`,
      };
    },
  });
  const context = (candidateId = fixture.candidate.id) => ({
    params: Promise.resolve({ id: fixture.characterId, candidateId }),
  });
  const response = await handlers.RUN(
    new Request("http://localhost/run", {
      method: "POST",
      body: JSON.stringify(proof),
    }),
    context(),
  );
  assert.equal(response.status, 202);
  assert.equal((await response.json()).runId, fixture.runId);
  assert.deepEqual(calls, [{
    characterId: fixture.characterId,
    candidateId: fixture.candidate.id,
    authorization: proof,
  }]);

  for (const body of [
    JSON.stringify({ ...proof, prompt: "smuggled" }),
    JSON.stringify({ ...proof, seed: 4 }),
  ]) {
    const rejected = await handlers.RUN(
      new Request("http://localhost/run", { method: "POST", body }),
      context(),
    );
    assert.equal(rejected.status, 400);
  }
  const mismatch = await handlers.RUN(
    new Request("http://localhost/run", {
      method: "POST",
      body: JSON.stringify(proof),
    }),
    context(randomUUID()),
  );
  assert.equal(mismatch.status, 400);
  assert.equal(calls.length, 1);
});

test("RUN route answers an unexpected admission failure in plain words and logs it (P0 #18)", async (t) => {
  const fixture = acceptedFixture();
  const proof = characterSideProfileRunAuthorizationProof(fixture.candidate, fixture.acceptance);
  const secret = "SQLITE_BUSY: database is locked at /home/private-user/.zb-secret/cockpit.db";
  const logged = t.mock.method(console, "error", () => undefined);
  const handlers = createCharacterSideProfileWorkflowPackageRouteHandlers({ admit: async () => { throw new Error(secret); } });
  const response = await handlers.RUN(
    new Request("http://localhost/run", { method: "POST", body: JSON.stringify(proof) }),
    { params: Promise.resolve({ id: fixture.characterId, candidateId: fixture.candidate.id }) },
  );
  assert.equal(response.status, 500);
  const text = await response.text();
  assert.equal(text.includes("private-user"), false, "the failure's own text never reaches the client");
  assert.deepEqual(JSON.parse(text), { error: "Character Side Workflow Package Run could not be admitted." });
  assert.ok(logged.mock.calls.some((entry) => entry.arguments.some((value) => value instanceof Error && value.message === secret)),
    "the failure itself goes to the server log");
});

test("Run admission and generic output settlement have no Character mutation authority", async () => {
  /*
   * WHAT THIS PROTECTS, restated 2026-08-18.
   *
   * The side-profile lane adopts through a reviewed candidate chain. It must not
   * reach around that and write the character directly, which would turn a
   * reviewed adoption into an automatic one.
   *
   * It used to prove that by asserting the SHARED
   * `workflow-package-resource-adapter.ts` imported nothing from
   * `character-store` at all. That proof stopped working when the adapter file
   * began serving a second lane: `character-reference@1` adopts by
   * compare-and-swap, deliberately and by design, so it imports claim/adopt/fail
   * from the store. A blanket import ban can no longer tell the two apart.
   *
   * So the import scan now covers only the side-profile-specific modules, while
   * the DANGEROUS-FUNCTION assertions still cover the shared adapter too — those
   * are what actually distinguish "bypassed the review chain" from "used the CAS
   * lane it was written for". `selectCharacterSourceArtifact` in particular stays
   * banned here: the CAS lane binds an identity source, but does it inside
   * `character-store`, never from admission or settlement code.
   */
  const sideProfileOnly = await Promise.all([
    "lib/projects/character-side-profile-workflow-package-server.ts",
    "lib/projects/character-managed-reference-output-candidate-server.ts",
    "app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/run/route.ts",
  ].map((relativePath) => readFile(
    new URL(`../${relativePath}`, import.meta.url),
    "utf8",
  )));
  assert.doesNotMatch(
    sideProfileOnly.join("\n"),
    /from ["']@\/lib\/projects\/character-store["']/,
  );

  const withSharedAdapter = [
    ...sideProfileOnly,
    await readFile(
      new URL("../lib/projects/workflow-package-resource-adapter.ts", import.meta.url),
      "utf8",
    ),
  ].join("\n");
  assert.doesNotMatch(withSharedAdapter, /replaceManagedCharacterReference/);
  assert.doesNotMatch(withSharedAdapter, /selectCharacterSourceArtifact/);
  assert.doesNotMatch(withSharedAdapter, /beginCharacterViewRenders|settleViewRenders/);
  assert.doesNotMatch(withSharedAdapter, /views\.side\s*=/);
});
