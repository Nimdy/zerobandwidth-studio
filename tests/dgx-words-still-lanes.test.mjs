import { test } from "node:test";
import assert from "node:assert/strict";

/*
 * THE WORDS-ONLY LIBRARY LANES, PER MACHINE (2026-09-28).
 *
 * A Canvas location plate, an item, and a character's text-drawn reference
 * pinned Z-Image Turbo on every machine. On the DGX Spark they draw with klein
 * base, the model that draws the film's stills there, under a `-klein` twin of
 * the lane's Recipe id; everywhere else they are exactly what they were. A
 * payload names its package through its Recipe id, so a reader never decides
 * it from the machine: an old Z-Image plate still reads on the Spark.
 *
 * This file runs as the suite's rtx5090 profile and names the klein package
 * explicitly, so it holds both halves on one machine.
 */
const WORDS = await import("@/lib/comfy/words-still-package");
const LOCATION = await import("@/lib/projects/location-workflow-package-contract");
const ITEM = await import("@/lib/projects/item-workflow-package-contract");
const CHARACTER = await import("@/lib/projects/character-reference-workflow-package-contract");
const { characterReferenceSourceSnapshot } = await import("@/lib/projects/character-store");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");

const LOCATION_SOURCE = LOCATION.locationEstablishingSourceSnapshot({
  id: "location-klein-1", name: "Salt flat", description: "a salt flat at dusk under a violet sky",
});
const ITEM_SOURCE = { id: "item-klein-1", type: "prop", name: "Glass telephone", description: "A clear glass telephone on black velvet." };
const CHARACTER_SOURCE = characterReferenceSourceSnapshot(
  { id: "character-klein-1", name: "Zero", description: "a tall man in a black denim jacket", config: undefined },
  "body",
);

function bound(payload) {
  return Object.fromEntries(payload.bindings.map((binding) => [binding.slotId, binding.value]));
}

test("the machine picks the words-only package: klein base on the Spark, Z-Image Turbo everywhere else", () => {
  assert.equal(WORDS.wordsStillPackageOn("dgx-spark"), WORDS.FLUX2_KLEIN_BASE_WORDS_STILL);
  assert.equal(WORDS.wordsStillPackageOn("rtx5090"), WORDS.Z_IMAGE_TURBO_WORDS_STILL);
  assert.equal(WORDS.wordsStillPackageOn("generic-nvidia"), WORDS.Z_IMAGE_TURBO_WORDS_STILL);
  assert.equal(WORDS.wordsStillPackageForRecipe("item-reference", "item-reference"), WORDS.Z_IMAGE_TURBO_WORDS_STILL);
  assert.equal(WORDS.wordsStillPackageForRecipe("item-reference", "item-reference-klein"), WORDS.FLUX2_KLEIN_BASE_WORDS_STILL);
  assert.equal(WORDS.wordsStillPackageForRecipe("item-reference", "item-reference-qwen"), null);
});

for (const lane of [
  {
    name: "location plate",
    recipeId: LOCATION.LOCATION_ESTABLISHING_RECIPE_ID,
    create: (wordsStill) => LOCATION.createLocationEstablishingWorkflowPackagePayload({
      source: LOCATION_SOURCE, intent: LOCATION.parseLocationEstablishingWorkflowPackageRequest(""), generatedSeed: 43, ...(wordsStill ? { wordsStill } : {}),
    }),
    assert: LOCATION.assertLocationEstablishingWorkflowPackagePayload,
  },
  {
    name: "item",
    recipeId: ITEM.ITEM_REFERENCE_RECIPE_ID,
    create: (wordsStill) => ITEM.createItemWorkflowPackagePayload({
      source: ITEM_SOURCE, intent: ITEM.parseItemWorkflowPackageRequest(""), generatedSeed: 43, ...(wordsStill ? { wordsStill } : {}),
    }),
    assert: ITEM.assertItemWorkflowPackagePayload,
  },
  {
    name: "character text lane",
    recipeId: "character-reference",
    create: (wordsStill) => CHARACTER.createCharacterReferencePayload({
      source: CHARACTER_SOURCE, intent: CHARACTER.parseCharacterReferenceRequest({ view: "body" }), generatedSeed: 43, ...(wordsStill ? { wordsStill } : {}),
    }),
    assert: CHARACTER.assertCharacterReferencePayload,
  },
]) {
  test(`${lane.name}: the 5090 keeps Z-Image under its own Recipe id; the Spark's klein twin binds the same words and compiles to klein base`, async () => {
    const zImage = lane.create(undefined);
    assert.equal(zImage.recipe.id, lane.recipeId, "this profile (rtx5090) is unchanged");
    assert.equal(zImage.package.artifactId, "z-image-turbo");
    const klein = lane.create(WORDS.FLUX2_KLEIN_BASE_WORDS_STILL);
    assert.equal(klein.recipe.id, `${lane.recipeId}-klein`);
    assert.equal(klein.recipe.version, zImage.recipe.version);
    assert.equal(klein.package.artifactId, "flux2-klein-base-4b");
    assert.equal(klein.package.expectedRevisionId, WORDS.FLUX2_KLEIN_BASE_WORDS_STILL.packageRevision);
    assert.equal(klein.modelManifest.manifestSha256, WORDS.FLUX2_KLEIN_BASE_WORDS_STILL.modelManifest.manifestSha256);
    assert.equal(klein.engine, "z-image", "klein is the guardian's small-model family");
    assert.equal(klein.evidenceEpoch, zImage.evidenceEpoch);
    assert.deepEqual(bound(klein), bound(zImage), "the same words, seed, raster and output prefix");
    // Both read back under their own Recipe, whichever machine reads them.
    lane.assert(zImage);
    lane.assert(klein);
    // A klein Recipe id with the Z-Image package (or the reverse) is refused.
    assert.throws(() => lane.assert({ ...klein, package: zImage.package }), /unsupported/);
    assert.throws(() => lane.assert({ ...zImage, recipe: klein.recipe }), /unsupported/);
    const compiled = await compileWorkflowPackage({
      artifactId: klein.package.artifactId, expectedRevisionId: klein.package.expectedRevisionId, bindings: klein.bindings,
    });
    assert.equal(compiled.workflow["70"].inputs.unet_name, "flux-2-klein-base-4b.safetensors");
    assert.equal(compiled.workflow["74"].inputs.text, bound(zImage).prompt);
  });
}

/*
 * BREAKS WATCHED FAIL (2026-09-28), each restored after:
 *  - `wordsStillPackageOn` answering Z-Image on every machine → the first test
 *  - a lane's assert ignoring the Recipe id's package (checking only that the
 *    package is one of the two) → the mixed-payload refusals
 */
