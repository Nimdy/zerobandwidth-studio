import { test } from "node:test";
import assert from "node:assert/strict";

/*
 * THE CANVAS (registry 15, 2026-09-05). Every managed view used to come out
 * at whatever ~1.05 MP Kontext bucket Image 1's aspect selected, because the
 * official-full package encodes Image 1 as the sampler latent and declares no
 * size; a full-length view put the face at ~90 px and carried two-thirds of
 * the pixels the owner's uploads carry. Now every live view declares a canvas
 * and runs on the project-keyframe fork, whose latent is declared; retired
 * versions keep the bucket, except the Full Body v6, which registry 16
 * (2026-09-06) retired for its source rule and its words, canvas and all.
 * Every rule below was broken on purpose and watched fail.
 */
const R = await import("@/lib/projects/character-managed-reference-recipe");
const Q = await import("@/lib/comfy/qwen-image-edit-2511-official-full");
const PK = await import("@/lib/comfy/qwen-image-edit-2511-project-keyframe");
const K = await import("@/lib/projects/project-keyframe-workflow-package-contract");
const S = await import("@/lib/projects/character-source-spec");
const C = await import("@/lib/projects/character-managed-reference-workflow-package-contract");
const RECORD = await import("@/lib/projects/character-managed-reference-candidate-record");

const CANVAS = R.CHARACTER_MANAGED_REFERENCE_CANVAS;

test("every live view declares the one canvas; every version retired before it declares none, and the Full Body v6 retired after it keeps it", () => {
  assert.deepEqual(CANVAS, { width: 1216, height: 1632 });
  // REGISTRY 16 (2026-09-06): the Full Body alone moved, to v7; the canvas is
  // registry 15's and did not.
  assert.equal(R.CHARACTER_MANAGED_REFERENCE_RECIPE_REGISTRY_VERSION, 16);
  for (const recipe of R.CHARACTER_MANAGED_REFERENCE_RECIPES) {
    assert.deepEqual(recipe.canvas, CANVAS, `${recipe.recipe.id}@${recipe.recipe.version} declares the canvas`);
    assert.equal(recipe.supportingSourceRules, undefined, `${recipe.recipe.id}: a canvas rides a single-reference fork`);
  }
  for (const retired of [
    R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7, R.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V8,
    R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5, R.CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE_V2,
    R.CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE_V2, R.CHARACTER_THREE_QUARTER_RIGHT_MANAGED_REFERENCE_RECIPE_V2,
    R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6, R.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE_V7,
  ]) {
    assert.equal(retired.canvas, undefined, `${retired.recipe.id}@${retired.recipe.version} keeps the bucket`);
  }
  // The one retired version that DECLARES the canvas: the Full Body v6 was
  // registry 15's Full Body, retired by registry 16 (2026-09-06) for its
  // source rule and its words, not its package. v5's prompt, the portrait
  // source rule, the canvas, no supporting authorities, and off the live list.
  const fullBodyV6 = R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6;
  assert.equal(fullBodyV6.recipe.version, "6");
  assert.deepEqual(fullBodyV6.canvas, CANVAS, "character-full-body@6 keeps the canvas it was retired with");
  assert.equal(fullBodyV6.supportingSourceRules, undefined);
  assert.deepEqual([...fullBodyV6.sourceRule.allowedManagedViews], ["headshot", "front"]);
  assert.equal(fullBodyV6.exactPrompt, R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5.exactPrompt);
  assert.equal(fullBodyV6.exactPromptSha256, R.CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V5.exactPromptSha256);
  assert.equal(R.CHARACTER_MANAGED_REFERENCE_RECIPES.includes(fullBodyV6), false, "v6 is retired");
  assert.deepEqual(
    R.CHARACTER_MANAGED_REFERENCE_RECIPES.map((r) => `${r.recipe.id}@${r.recipe.version}`),
    ["character-side-profile@8", "character-headshot@3", "character-three-quarter-left@3", "character-three-quarter-right@3", "character-full-body@7", "character-back@9"],
  );
});

test("the canvas is one the fork can render, and it keeps the portrait bucket's aspect so Image 1 enters uncropped", () => {
  assert.equal(CANVAS.width % K.PROJECT_KEYFRAME_DIMENSION_MULTIPLE, 0);
  assert.equal(CANVAS.height % K.PROJECT_KEYFRAME_DIMENSION_MULTIPLE, 0);
  assert.ok(CANVAS.width * CANVAS.height <= K.PROJECT_KEYFRAME_MAX_PIXELS, "under the keyframe ceiling the card already renders");
  assert.ok(CANVAS.width * CANVAS.height > 1_500_000, "more pixels than a ~1.05 MP bucket and than the owner's ~1.57 MP uploads");
  const bucket = S.KONTEXT_BUCKETS.find(([w, h]) => w === 880 && h === 1184);
  assert.ok(bucket, "the portrait bucket is in the spec's table");
  assert.ok(Math.abs(CANVAS.width / CANVAS.height - 880 / 1184) < 0.005, "the same aspect as the 880x1184 bucket");
});

test("a canvas resolves to the project-keyframe fork, whose model manifest is the official-full one byte for byte; a canvas beside one wardrobe authority resolves to its two-reference sibling, beside two it has no package", () => {
  const live = Q.qwenImageEdit2511ManagedReferencePackage(R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE);
  assert.equal(live.packageId, PK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal(live.packageRevision, PK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION);
  assert.equal(live.rawSourceSha256, PK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_SOURCE_SHA256);
  assert.equal(live.modelManifestSha256, Q.QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256);
  assert.equal(PK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256, Q.QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256, "same three models from the same three nodes");
  assert.deepEqual([...live.slotPaths.width], ["12", "inputs", "width"], "the declared latent is node 12");
  const retired = Q.qwenImageEdit2511ManagedReferencePackage(R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V7);
  assert.equal(retired.packageId, Q.QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID, "a retired version keeps official-full");
  assert.equal(Object.hasOwn(retired.slotPaths, "width"), false);
  const two = Q.qwenImageEdit2511ManagedReferencePackage({
    canvas: CANVAS,
    supportingSourceRules: [{ role: "wardrobe-image" }],
  });
  assert.equal(two.packageId, PK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID);
  assert.equal(two.packageRevision, PK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION);
  assert.equal(two.rawSourceSha256, PK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_SHA256);
  assert.equal(two.sourceGraphSha256, PK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_SOURCE_GRAPH_SHA256);
  assert.equal(two.modelManifestSha256, PK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_MODEL_MANIFEST.manifestSha256, "the two-reference fork shares the same manifest");
  assert.deepEqual([...two.slotPaths.wardrobeImage], ["16", "inputs", "image"]);
  assert.deepEqual([...two.slotPaths.secondReferenceImage], [...two.slotPaths.wardrobeImage], "wardrobe is the fork's second reference");
  assert.deepEqual([...two.slotPaths.width], ["12", "inputs", "width"]);
  assert.throws(
    () => Q.qwenImageEdit2511ManagedReferencePackage({ canvas: CANVAS, supportingSourceRules: [{ role: "wardrobe-image" }, { role: "orientation-image" }] }),
    /no .*package declares an output canvas beside supporting/i,
  );
});

test("a live payload binds width and height equal to the canvas; without them, or at another size, it is refused", async () => {
  const side = R.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const SHA = "a".repeat(64);
  const source = { ref: { filename: "upload-headshot.png", subfolder: "character-library/c1", type: "output" }, artifactId: `sha256:${SHA}`, artifactSha256: SHA, byteLength: 12, provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-05T00:00:00.000Z" };
  const pkg = Q.qwenImageEdit2511ManagedReferencePackage(side);
  const packageEvidence = { artifactId: pkg.packageId, revisionId: pkg.packageRevision, rawSourceSha256: pkg.rawSourceSha256, sourceGraphSha256: pkg.sourceGraphSha256, modelManifestSha256: pkg.modelManifestSha256, operationalStatusAtIssue: "sovereign" };
  const candidate = RECORD.createCharacterManagedReferenceCandidate(side, { id: "11111111-1111-4111-8111-111111111111", issuedAt: "2026-09-05T00:01:00.000Z", characterId: "c1", characterRevision: "2026-09-05T00:00:00.000Z", sourceArtifact: source, targetSlot: { state: "empty" }, packageEvidence });
  const { characterManagedReferenceAcceptanceProof } = await import("@/lib/projects/character-managed-reference-candidate");
  const acceptance = RECORD.createCharacterManagedReferenceCandidateAcceptance(side, { id: "22222222-2222-4222-8222-222222222222", acceptedAt: "2026-09-05T00:02:00.000Z", candidate, proof: characterManagedReferenceAcceptanceProof(candidate) });
  const runId = "33333333-3333-4333-8333-333333333333";
  const payload = C.createCharacterManagedReferenceWorkflowPackagePayload(side, { runId, candidate, acceptance, referenceImageSelector: `zerobandwidth-runs/${runId}/reference-image.png` });
  const slots = Object.fromEntries(payload.bindings.map((b) => [b.slotId, b.value]));
  assert.equal(slots.width, 1216); assert.equal(slots.height, 1632);
  assert.equal(payload.package.artifactId, PK.QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.deepEqual(payload.bindings.map((b) => b.slotId).sort(), ["height", "outputPrefix", "prompt", "referenceImage", "seed", "width"]);
  assert.deepEqual(C.assertCharacterManagedReferenceWorkflowPackagePayload(side, structuredClone(payload)), payload);
  const without = { ...payload, bindings: payload.bindings.filter((b) => b.slotId !== "width" && b.slotId !== "height") };
  assert.throws(() => C.assertCharacterManagedReferenceWorkflowPackagePayload(side, without), /must bind exactly/, "a live payload without its canvas is refused");
  const smaller = { ...payload, bindings: payload.bindings.map((b) => (b.slotId === "width" ? { ...b, value: 1024 } : b.slotId === "height" ? { ...b, value: 1024 } : b)) };
  assert.throws(() => C.assertCharacterManagedReferenceWorkflowPackagePayload(side, smaller), /canvas differs from the 1216x1632/, "another size is refused");
  const offGrid = { ...payload, bindings: payload.bindings.map((b) => (b.slotId === "width" ? { ...b, value: 1216 + 1 } : b)) };
  assert.throws(() => C.assertCharacterManagedReferenceWorkflowPackagePayload(side, offGrid), /canvas differs/, "a value that is not the canvas is refused even if it were on the grid");
});
