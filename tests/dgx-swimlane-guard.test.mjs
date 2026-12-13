import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

/*
 * THE SWIM LANES, HELD (2026-09-28).
 *
 * The owner, on the DGX Spark, after Canvas Studio told him a Side view "runs
 * only on the RTX 5090": "the 5090 rigs and below stay with the 5090
 * configurations the DGX should have its own swim lane", and "we have to make
 * sure KLEIN is being used yeah?".
 *
 * Four things, each asked of the real resolvers as each machine:
 *   1. every capability the DGX Spark offers resolves to a package whose hosts
 *      include the Spark;
 *   2. a Spark control whose lane cannot run there is not offered, and the
 *      servers refuse it before any record exists;
 *   3. the RTX 5090's selections are exactly what they were, snapshot for
 *      snapshot;
 *   4. every still default the Spark reaches is klein.
 * Each was broken on purpose and watched fail (list at the foot).
 */
const HOSTS = await import("@/lib/system/hardware/workflow-hosts");
const R = await import("@/lib/projects/character-managed-reference-recipe");
const { characterManagedReferencePackage } = await import("@/lib/comfy/character-managed-reference-package");
const { characterManagedReferenceHostRefusal } = await import("@/lib/projects/character-managed-reference-candidate-server");
const E = await import("@/lib/projects/still-engine");
const STILL = await import("@/lib/projects/project-keyframe-artist-workflow-package-contract");
const T = await import("@/lib/projects/storyboard-board-types");
const { directorSketchEnginesOn } = await import("@/lib/projects/planning/stages/design-style");
const CONCEPT = await import("@/lib/projects/storyboard-concept-workflow-package-contract");
const LTX = await import("@/lib/comfy/ltx-package-selection");
const EFFECTS = await import("@/lib/projects/clip-effects");
const { characterLookHostRefusal } = await import("@/lib/projects/character-look-workflow-package-server");
const LOOK = await import("@/lib/projects/character-look-workflow-package-contract");
const { sceneBuilderStyleProofHostRefusal } = await import("@/lib/projects/scene-builder-style-proof-server");
const WORDS = await import("@/lib/comfy/words-still-package");
const { STYLE_PREVIEW_PACKAGE_ID } = await import("@/lib/projects/style-preview-workflow-package-contract");

const SPARK = "dgx-spark";
const RTX = "rtx5090";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const runsOn = (packageId, host) => HOSTS.workflowPackageRunsOn(packageId, host);
const isKlein = (packageId) => packageId.startsWith("flux2-klein");

test("1. every capability the DGX Spark offers resolves to a package that runs on the Spark", () => {
  // Managed character views: the shared resolver's host decision, then the package the lane submits.
  const engine = R.characterManagedReferenceEngineOn(SPARK);
  assert.equal(engine, "flux2-klein-base");
  for (const view of R.CHARACTER_MANAGED_REFERENCE_TARGET_VIEWS) {
    const definition = R.characterManagedReferenceRecipeForTarget(view, engine);
    const pkg = characterManagedReferencePackage(definition);
    assert.ok(runsOn(pkg.packageId, SPARK), `${view} resolves to ${pkg.packageId}`);
    assert.equal(characterManagedReferenceHostRefusal(definition, pkg, SPARK), null, `${view} is not refused here`);
    assert.equal(pkg.packageId, R.CHARACTER_MANAGED_REFERENCE_ENGINE_PACKAGE_IDS[engine], "the client-safe id is the dispatcher's");
  }
  // Still models offered, and the one a shot is born with, for every image count.
  for (const still of E.stillEnginesOn(SPARK)) {
    const entry = E.STILL_ENGINES.find((candidate) => candidate.id === still);
    assert.ok(entry.packages.every((id) => runsOn(id, SPARK)), still);
  }
  const bornStill = E.defaultStillEngineOn(SPARK);
  for (const count of [0, 1, 2, 3]) {
    const pkg = STILL.projectKeyframeArtistPackageFor({ engine: bornStill, direction: { inputs: Array.from({ length: count }) } });
    assert.ok(runsOn(pkg.artifactId, SPARK), `a born shot with ${count} image(s) draws on ${pkg.artifactId}`);
  }
  // Sketches: every offered engine, the one a board is born with, and the Director's menu.
  for (const sketch of T.storyboardSketchEnginesOn(SPARK)) {
    const entry = T.STORYBOARD_SKETCH_ENGINES.find((candidate) => candidate.id === sketch);
    assert.ok(entry.packages.every((id) => runsOn(id, SPARK)), sketch);
  }
  for (const sketch of directorSketchEnginesOn(SPARK)) {
    assert.ok(T.storyboardSketchEnginesOn(SPARK).includes(sketch), `the Director offers ${sketch} only where it runs`);
  }
  // Concepts, casting proofs and direction frames.
  const concept = T.storyboardConceptEngineDefault(SPARK);
  assert.ok(runsOn(CONCEPT.storyboardConceptPackageFor({ engine: concept }).artifactId, SPARK));
  // Motion: the unpinned default and every clip effect offered.
  assert.ok(runsOn(LTX.resolveLtxPackageId({ hardwareProfileId: SPARK }), SPARK));
  for (const effect of EFFECTS.clipEffectsOn(SPARK)) {
    assert.ok(runsOn(EFFECTS.CLIP_EFFECTS.find((candidate) => candidate.id === effect).packageId, SPARK), effect);
  }
});

test("2. a lane the Spark cannot run is not offered there, and says why in the host's words", () => {
  /*
   * Looks have a klein lane since 2026-09-29 (owner: "create the look plans and wire it correctly for
   * the Canvas Studio protecting the 5090 lane"): the Spark draws them with klein and is refused
   * nothing; the 5090 keeps Qwen, never klein. A machine running neither is still refused by name.
   */
  assert.equal(characterLookHostRefusal(SPARK), null, "the Spark draws looks, with klein");
  assert.equal(LOOK.characterLookEngineOn(SPARK), "flux2-klein-base");
  assert.equal(LOOK.characterLookEngineOn(RTX), "qwen-image-edit", "the 5090's lane is Qwen's, unchanged");
  assert.ok(runsOn(LOOK.characterLookPackage(LOOK.characterLookEngineOn(SPARK)).artifactId, SPARK));
  assert.equal(runsOn(LOOK.characterLookPackage("flux2-klein-base").artifactId, RTX), false, "klein's look package never runs on the 5090");
  assert.equal(characterLookHostRefusal(RTX), null);
  // Style proofs still have no klein lane: the studio shows the sentence instead of Generate.
  const proof = sceneBuilderStyleProofHostRefusal(SPARK);
  assert.ok(proof);
  assert.equal(sceneBuilderStyleProofHostRefusal(RTX), null);

  const library = readFileSync("components/character-library.tsx", "utf8");
  const lookButton = library.indexOf("onClick={() => setWorkbenchLookId(l.id)}");
  assert.ok(lookButton > 0);
  assert.match(library.slice(lookButton - 200, lookButton), /\{!lookRefusal && \(/, "the look's Generate is not rendered where a look is refused");
  const builder = readFileSync("components/scene-builder.tsx", "utf8");
  const proofButton = builder.indexOf("onClick={generateProof}");
  assert.match(builder.slice(proofButton - 200, proofButton), /\{!proofSet\?\.hostRefusal && \(/, "the style proof's Generate is not rendered where proofs are refused");

  // A refused sketch engine points only at engines that run here, never back at a refused one.
  const refusal = T.storyboardSketchEngineHardwareRefusal("reference", SPARK);
  assert.ok(refusal);
  const offeredHere = T.STORYBOARD_SKETCH_ENGINES.filter((entry) => T.storyboardSketchEnginesOn(SPARK).includes(entry.id)).map((entry) => entry.label);
  const named = refusal.slice(refusal.lastIndexOf("Choose "));
  for (const entry of T.STORYBOARD_SKETCH_ENGINES) {
    if (named.includes(entry.label) && !offeredHere.includes(entry.label)) {
      assert.fail(`the refusal recommends ${entry.label}, which the Spark does not run`);
    }
  }
  assert.doesNotMatch(named, /reference sheet/);
});

test("3. the RTX 5090's selections are unchanged, snapshot for snapshot", () => {
  // The managed-view registry the 5090 reads: the same six definitions, byte for byte.
  assert.equal(R.characterManagedReferenceEngineOn(RTX), "qwen-image-edit");
  assert.equal(
    sha256(JSON.stringify(R.CHARACTER_MANAGED_REFERENCE_RECIPES)),
    "1aa6c390bcbd4180fe953d108dc18208331485d5ca7a84de7463988e0d50df7e",
    "the 5090's live managed-view registry did not move",
  );
  const snapshot = R.CHARACTER_MANAGED_REFERENCE_TARGET_VIEWS.map((view) => {
    const definition = R.characterManagedReferenceRecipeForTarget(view, R.characterManagedReferenceEngineOn(RTX));
    const pkg = characterManagedReferencePackage(definition);
    return [view, `${definition.recipe.id}@${definition.recipe.version}`, pkg.packageRevision, pkg.jobEngine];
  });
  const qwen = "qwen-image-edit-2511-project-keyframe@sha256:a307513d15c8bf13ad681c6d7f4b78eeccccd9c4951ba786d5676fa7ad48f9e7";
  assert.deepEqual(snapshot, [
    ["side", "character-side-profile@8", qwen, "qwen-image-edit"],
    ["headshot", "character-headshot@3", qwen, "qwen-image-edit"],
    ["3q-left", "character-three-quarter-left@3", qwen, "qwen-image-edit"],
    ["3q-right", "character-three-quarter-right@3", qwen, "qwen-image-edit"],
    ["body", "character-full-body@7", qwen, "qwen-image-edit"],
    ["back", "character-back@9", qwen, "qwen-image-edit"],
  ]);
  for (const definition of R.CHARACTER_MANAGED_REFERENCE_RECIPES) {
    assert.equal(characterManagedReferenceHostRefusal(definition, undefined, RTX), null);
  }
  // Stills, sketches, concepts and motion: the 5090's defaults are the historical ones.
  assert.equal(E.defaultStillEngineOn(RTX), null, "a 5090 shot is born with no model: Qwen with images, Z-Image with words");
  assert.deepEqual(E.stillEnginesOn(RTX), []);
  assert.equal(E.stillEngineDefaultLabel(RTX), "Qwen Image Edit (Z-Image for words only)");
  assert.equal(T.storyboardSketchEngineBornOn(RTX), null, "a 5090 board stores no engine and reads quick");
  assert.deepEqual(T.storyboardSketchEnginesOn(RTX), ["quick", "reference"]);
  assert.deepEqual(directorSketchEnginesOn(RTX), ["quick"]);
  assert.equal(T.storyboardConceptEngineDefault(RTX), "z-image-turbo");
  assert.equal(LTX.resolveLtxPackageId({ hardwareProfileId: RTX }), LTX.LTX_TWO_STAGE_PACKAGE_ID);
  assert.deepEqual(EFFECTS.clipEffectsOn(RTX), []);
});

test("3b. the 5090 rigs and below stay with the 5090 configuration: a generic NVIDIA machine selects what the 5090 selects", () => {
  const GENERIC = "generic-nvidia";
  assert.equal(R.characterManagedReferenceEngineOn(GENERIC), "qwen-image-edit");
  for (const definition of R.CHARACTER_MANAGED_REFERENCE_RECIPES) {
    assert.equal(characterManagedReferenceHostRefusal(definition, undefined, GENERIC), null, `${definition.targetView} runs there`);
  }
  assert.equal(characterLookHostRefusal(GENERIC), null);
  assert.equal(LOOK.characterLookEngineOn(GENERIC), "qwen-image-edit", "a generic NVIDIA machine draws looks as the 5090 does");
  assert.equal(sceneBuilderStyleProofHostRefusal(GENERIC), null);
  assert.equal(E.defaultStillEngineOn(GENERIC), E.defaultStillEngineOn(RTX));
  assert.equal(E.stillEngineDefaultLabel(GENERIC), E.stillEngineDefaultLabel(RTX));
  assert.deepEqual(T.storyboardSketchEnginesOn(GENERIC), T.storyboardSketchEnginesOn(RTX));
  assert.equal(T.storyboardSketchEngineBornOn(GENERIC), null);
  assert.equal(WORDS.wordsStillPackageOn(GENERIC).packageId, "z-image-turbo");
});

test("4. every still default the Spark reaches is klein", () => {
  const engine = R.characterManagedReferenceEngineOn(SPARK);
  for (const definition of R.characterManagedReferenceLiveRecipes(engine)) {
    assert.ok(isKlein(characterManagedReferencePackage(definition).packageId), `managed ${definition.targetView}`);
  }
  const bornStill = E.defaultStillEngineOn(SPARK);
  assert.equal(bornStill, "flux2-klein-base", "a Spark shot is born on klein base");
  for (const count of [0, 1, 2, 3]) {
    const pkg = STILL.projectKeyframeArtistPackageFor({ engine: bornStill, direction: { inputs: Array.from({ length: count }) } });
    assert.ok(isKlein(pkg.artifactId), `a born shot with ${count} image(s) draws on ${pkg.artifactId}`);
  }
  const bornSketch = T.storyboardSketchEngineBornOn(SPARK);
  assert.equal(bornSketch, "flux2-klein-base", "a Spark board is born on klein base");
  assert.ok(T.STORYBOARD_SKETCH_ENGINES.find((entry) => entry.id === bornSketch).packages.every(isKlein));
  assert.equal(directorSketchEnginesOn(SPARK)[0], "flux2-klein-base", "the Director's menu leads with the engine that draws the stills");
  assert.ok(isKlein(CONCEPT.storyboardConceptPackageFor({ engine: T.storyboardConceptEngineDefault(SPARK) }).artifactId),
    "world concepts, casting proofs and direction frames are born on klein");
  assert.ok(isKlein(WORDS.wordsStillPackageOn(SPARK).packageId), "location plates, items and text-lane characters draw on klein base");
  assert.equal(WORDS.wordsStillPackageOn(RTX).packageId, "z-image-turbo", "and on Z-Image on the 5090, as before");
  /*
   * THE ONE STILL LANE THAT STAYS ON Z-IMAGE ON THE SPARK, BY NAME: the Style
   * Playground. Its model and raster are its measuring stick (43 probes at
   * 1344x768, and the Lab's "Start from a style" redraws a proof on exactly
   * that recipe), so moving it is the owner's call about the style library.
   * Named here so it can never be one of several silent exceptions.
   */
  assert.equal(STYLE_PREVIEW_PACKAGE_ID, "z-image-turbo");
});

/*
 * BREAKS WATCHED FAIL (2026-09-28), each restored after:
 *  - `characterManagedReferenceEngineOn` answering Qwen first on every host →
 *    tests 1 and 4 (the Spark resolves the 5090's Qwen views)
 *  - the Side klein definition's engine removed → test 4 (and the klein lane
 *    test's issue)
 *  - the look's Generate rendered unconditionally → test 2
 *  - the sketch refusal back to "Choose the quick sketch or the reference
 *    sheet" → test 2
 *  - one Qwen live definition edited (a canvas width) → test 3's pin
 *  - `storyboardSketchEngineBornOn` returning quick → test 4
 *  - the Qwen packages scoped to the 5090 alone again → test 3b (a generic
 *    NVIDIA machine loses the managed views, looks and style proofs)
 *  - `wordsStillPackageOn` answering Z-Image on the Spark → test 4
 */
