import { test } from "node:test";
import assert from "node:assert/strict";

/*
 * THE SPARK ADMITS ITS KLEIN WORDS-ONLY RUNS (2026-09-28, review of the klein
 * swim lane).
 *
 * A location plate, an item and a character's text-drawn reference draw with
 * klein base on the DGX Spark, under a `-klein` twin of each lane's Recipe. The
 * payload was right (tests/dgx-words-still-lanes.test.mjs), but each ADMISSION
 * compiled a pinned Z-Image constant until the branch changed all three to
 * compile the payload's own package, and no test admitted a klein payload: with
 * the constant put back the suite stayed green while every Spark plate, item
 * and text-lane character would fail at admission, the klein payload's model
 * manifest checked against a Z-Image compilation.
 *
 * So this file IS the Spark, and admits one Run per lane through the real
 * admission: real store, real sqlite, real receipt preparation, real compiler.
 * Only the worker kick is stubbed, and the compile is observed, not replaced.
 */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache, currentRuntimePolicy } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const WORDS = await import("@/lib/comfy/words-still-package");
const jobs = await import("@/lib/projects/gpu-job-store");
const locations = await import("@/lib/projects/location-store");
const items = await import("@/lib/projects/item-store");
const characters = await import("@/lib/projects/character-store");
const LOCATION = await import("@/lib/projects/location-workflow-package-contract");
const ITEM = await import("@/lib/projects/item-workflow-package-contract");
const CHARACTER = await import("@/lib/projects/character-reference-workflow-package-contract");
const locationServer = await import("@/lib/projects/location-workflow-package-server");
const itemServer = await import("@/lib/projects/item-workflow-package-server");
const characterServer = await import("@/lib/projects/character-reference-workflow-package-server");

const KLEIN = WORDS.FLUX2_KLEIN_BASE_WORDS_STILL;

/** The admission's own compile call, observed: what it asked for and what it got. */
function observedCompile() {
  const calls = [];
  return {
    calls,
    async compile(request) {
      const compilation = await compileWorkflowPackage(request);
      calls.push({ request, compilation });
      return compilation;
    },
  };
}

function assertKleinAdmission(lane, runId, observed, assertPayload) {
  assert.equal(observed.calls.length, 1, `${lane}: one compile`);
  const [{ request, compilation }] = observed.calls;
  assert.equal(request.artifactId, "flux2-klein-base-4b", `${lane}: the admission compiled klein base`);
  assert.equal(request.expectedRevisionId, KLEIN.packageRevision);
  assert.equal(compilation.workflow["70"].inputs.unet_name, "flux-2-klein-base-4b.safetensors", `${lane}: the graph loads klein base`);
  const payload = assertPayload(jobs.getJob(runId).payload);
  assert.equal(payload.recipe.id.endsWith("-klein"), true, `${lane}: the Recipe is the klein twin (${payload.recipe.id})`);
  assert.equal(payload.package.artifactId, request.artifactId, `${lane}: the Run's payload and its compilation name one package`);
  assert.equal(payload.modelManifest.manifestSha256, KLEIN.modelManifest.manifestSha256, `${lane}: and one model manifest`);
  assert.equal(compilation.workflow["74"].inputs.text, payload.bindings.find((binding) => binding.slotId === "prompt").value, `${lane}: the words bound are the words compiled`);
}

test("the machine is the Spark, and its words-only package is klein base", () => {
  assert.equal(currentRuntimePolicy().id, "dgx-spark");
  assert.equal(WORDS.wordsStillPackageOn(currentRuntimePolicy().id), KLEIN);
});

test("a location plate is admitted on klein base and queued", async () => {
  const location = await locations.createLocation({ name: "Salt flat", description: "a salt flat at dusk under a violet sky" });
  const observed = observedCompile();
  let kicks = 0;
  const projection = await locationServer.admitLocationEstablishingWorkflowPackage(
    { locationId: location.id, intent: LOCATION.parseLocationEstablishingWorkflowPackageRequest(JSON.stringify({ seed: 43 })) },
    { compile: observed.compile, ensureWorker: () => { kicks += 1; } },
  );
  assert.equal(projection.phase, "queued", projection.error ?? "");
  assert.equal(kicks, 1);
  assertKleinAdmission("location", projection.runId, observed, LOCATION.assertLocationEstablishingWorkflowPackagePayload);
});

test("an item is admitted on klein base and queued", async () => {
  const item = await items.createItem({ type: "prop", name: "Glass telephone", description: "A clear glass telephone on black velvet." });
  const observed = observedCompile();
  let kicks = 0;
  const projection = await itemServer.admitItemWorkflowPackage(
    { itemId: item.id, intent: ITEM.parseItemWorkflowPackageRequest(JSON.stringify({ seed: 43 })) },
    { compile: observed.compile, ensureWorker: () => { kicks += 1; } },
  );
  assert.equal(projection.phase, "queued", projection.error ?? "");
  assert.equal(kicks, 1);
  assertKleinAdmission("item", projection.runId, observed, ITEM.assertItemWorkflowPackagePayload);
});

test("a character's text-lane reference is admitted on klein base and queued", async () => {
  const character = await characters.createCharacter({ name: "Zero", description: "a tall man in a black denim jacket and a silver chain" });
  const observed = observedCompile();
  let kicks = 0;
  const projection = await characterServer.admitCharacterReference(
    { characterId: character.id, intent: CHARACTER.parseCharacterReferenceRequest({ view: "headshot", seed: 43 }) },
    { compile: observed.compile, ensureWorker: () => { kicks += 1; } },
  );
  assert.ok(projection.run, "an admitted Run is projected");
  assert.equal(projection.run.packageId, "flux2-klein-base-4b");
  assert.equal(kicks, 1);
  assertKleinAdmission("character", projection.run.id, observed, CHARACTER.assertCharacterReferencePayload);
});

/*
 * BREAKS WATCHED FAIL (2026-09-28), each restored after:
 *  - each admission compiling the pinned Z-Image package again (`artifactId:
 *    "z-image-turbo"` with its revision; the review's mutation) → that lane's
 *    test: the admission refuses "package-unavailable" (the klein payload's
 *    manifest against a Z-Image compilation), so no Run is queued
 */
