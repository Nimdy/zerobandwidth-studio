/**
 * A MANAGED CHARACTER VIEW RUNS ONLY WHERE ITS PACKAGE RUNS, AND SAYS SO (2026-09-23,
 * split per machine 2026-09-28).
 *
 * Every managed reference view -- headshot, side, back, full body, and the
 * Director's unattended turnaround -- drew on Qwen-Image-Edit 2511. The owner
 * scoped every Qwen package off the Spark on 2026-09-23 ("remove all qwen from
 * dgx pipelines").
 *
 * Two guards were missing, and both were found by auditing the wiring rather
 * than by any test going red:
 *
 *   1. `executionProjection` answered `available: true` with the reason "The
 *      exact guarded Run lane is executable" on the Spark, because it asked
 *      `operationalStatus === "sovereign"` -- which attests PINNED BYTES and is
 *      silent about WHICH MACHINE.
 *
 *   2. `admitCharacterManagedReferenceWorkflowPackage` had no host gate, so the
 *      Run was staged, minted, receipted and queued before dying at the worker's
 *      door. The Director's turnaround button did that FOUR TIMES per character.
 *
 * On 2026-09-28 the Spark got its own lane: the klein set, drawn by
 * `flux2-klein-base-4b-edit` (the owner: "the 5090 rigs and below stay with the
 * 5090 configurations the DGX should have its own swim lane"). So the refusal
 * is no longer "the Spark cannot draw a view"; it is "each machine refuses the
 * OTHER machine's lane", and the Spark resolves its own. These tests hold both
 * halves per machine, and the placement of the gates.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const { workflowPackageRunsOn } = await import("@/lib/system/hardware/workflow-hosts");
const { characterManagedReferencePackage } = await import("@/lib/comfy/character-managed-reference-package");
const RECIPES = await import("@/lib/projects/character-managed-reference-recipe");
const { characterManagedReferenceHostRefusal } = await import("@/lib/projects/character-managed-reference-candidate-server");

test("every 5090 live view resolves to a package the DGX Spark refuses and the 5090 runs", () => {
  assert.equal(RECIPES.CHARACTER_MANAGED_REFERENCE_RECIPES.length, 6);
  for (const definition of RECIPES.CHARACTER_MANAGED_REFERENCE_RECIPES) {
    const pkg = characterManagedReferencePackage(definition);
    assert.equal(pkg.engine, "qwen-image-edit", definition.recipe.id);
    assert.equal(workflowPackageRunsOn(pkg.packageId, "dgx-spark"), false, `${pkg.packageId} must not run on the Spark`);
    /* And it DOES run where its weights are, so this is scoping and not deletion. */
    assert.equal(workflowPackageRunsOn(pkg.packageId, "rtx5090"), true, `${pkg.packageId} must still run on the 5090`);
  }
});

test("every Spark live view resolves to a klein package the Spark runs and the 5090 refuses", () => {
  assert.equal(RECIPES.CHARACTER_MANAGED_REFERENCE_KLEIN_RECIPES.length, 6);
  for (const definition of RECIPES.CHARACTER_MANAGED_REFERENCE_KLEIN_RECIPES) {
    const pkg = characterManagedReferencePackage(definition);
    assert.equal(pkg.engine, "flux2-klein-base", definition.recipe.id);
    assert.equal(pkg.packageId, "flux2-klein-base-4b-edit");
    assert.equal(workflowPackageRunsOn(pkg.packageId, "dgx-spark"), true, `${pkg.packageId} must run on the Spark`);
    assert.equal(workflowPackageRunsOn(pkg.packageId, "rtx5090"), false, `${pkg.packageId} must not run on the 5090`);
  }
});

test("the host refusal refuses exactly the other machine's lane, and names what this machine draws with", () => {
  const qwenSide = RECIPES.CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE;
  const kleinSide = RECIPES.CHARACTER_SIDE_KLEIN_MANAGED_REFERENCE_RECIPE;
  assert.equal(characterManagedReferenceHostRefusal(qwenSide, undefined, "rtx5090"), null);
  assert.equal(characterManagedReferenceHostRefusal(kleinSide, undefined, "dgx-spark"), null);

  const qwenOnSpark = characterManagedReferenceHostRefusal(qwenSide, undefined, "dgx-spark");
  assert.ok(qwenOnSpark, "a Qwen view is refused on the Spark");
  assert.match(qwenOnSpark, /FLUX\.2 klein/, "and the refusal names what the Spark does draw with");
  const kleinOn5090 = characterManagedReferenceHostRefusal(kleinSide, undefined, "rtx5090");
  assert.ok(kleinOn5090, "a klein view is refused on the 5090");
  assert.match(kleinOn5090, /Qwen-Image-Edit/, "and the refusal names what the 5090 draws with");
});

test("the execution projection asks the host, not only whether the bytes are pinned", async () => {
  /*
   * A SOURCE READ, for the reason `unattended-still-instruction-names-no-images`
   * reads its server: the defect is WHICH QUESTION the guard asks. A behavioural
   * test would pass just as happily against `operationalStatus === "sovereign"`
   * alone, which is the code that was there and which returned `available: true`
   * on the Spark for a package the Spark refuses.
   */
  const source = await readFile(
    new URL("../lib/projects/character-managed-reference-candidate-server.ts", import.meta.url),
    "utf8",
  );
  const gate = source.indexOf("workflowPackagesHostRefusal(");
  assert.notEqual(gate, -1, "the host refusal must ask the host declaration");
  assert.match(
    source.slice(gate, gate + 260),
    /expected\.packageId/,
    "it must ask about the package this lane would actually submit",
  );
  assert.match(
    source,
    /const available = operationalStatus === "sovereign" && !hostRefusal;/,
    "`available` must require BOTH pinned bytes and a machine that can run them",
  );
});

test("admission refuses before it stages inputs or mints a Run", async () => {
  /*
   * Placement is the whole point. A refusal after the Run exists is a FAILURE,
   * not a refusal: it leaves the producer a red row to sweep instead of a
   * sentence to act on, and the Director's unattended button made four of them.
   */
  const source = await readFile(
    new URL("../lib/projects/character-managed-reference-workflow-package-server.ts", import.meta.url),
    "utf8",
  );
  /* The CALL, not the import -- `indexOf` on the bare name finds the import block
   * forty lines from the top and would pass against any placement at all. */
  const gate = source.indexOf("const hostRefusal = characterManagedReferenceHostRefusal(");
  assert.notEqual(gate, -1, "the managed-reference admission must ask the shared host refusal");
  for (const after of ["dependencies.randomUuid()", "dependencies.stageInput(", "dependencies.prepareReceipt("]) {
    const at = source.indexOf(after);
    assert.notEqual(at, -1, `expected to find ${after} in the admission`);
    assert.ok(gate < at, `the host refusal must run before ${after}`);
  }
  assert.match(
    source.slice(gate, gate + 200),
    /expectedPackage/,
    "it must ask about the package this admission would compile",
  );
});

test("issue and acceptance refuse off-host before they write a record", async () => {
  /*
   * The owner's click on the Spark (2026-09-28) issued Side candidate 63e5937f
   * and accepted it (5caa7fa2) before the Run was refused: records for a
   * package that machine will never run. The gate now runs first in both.
   */
  const source = await readFile(
    new URL("../lib/projects/character-managed-reference-candidate-server.ts", import.meta.url),
    "utf8",
  );
  const issue = source.indexOf("export async function issueCharacterManagedReferenceCandidate");
  const accept = source.indexOf("export async function acceptCharacterManagedReferenceCandidate");
  assert.ok(issue > 0 && accept > issue);
  const issueBody = source.slice(issue, accept);
  const acceptBody = source.slice(accept, source.indexOf("export class CharacterHeadshotCandidateServiceError"));
  assert.ok(issueBody.indexOf("refuseOffHost(definition)") > 0, "issue asks the host");
  assert.ok(
    issueBody.indexOf("refuseOffHost(definition)") < issueBody.indexOf("dependencies.insertCandidate("),
    "before the candidate is inserted",
  );
  assert.ok(acceptBody.indexOf("refuseOffHost(definition)") > 0, "acceptance asks the host");
  assert.ok(
    acceptBody.indexOf("refuseOffHost(definition)") < acceptBody.indexOf("dependencies.commitAcceptance("),
    "before the acceptance is committed",
  );
});
