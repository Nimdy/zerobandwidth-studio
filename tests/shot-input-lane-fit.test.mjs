/**
 * A SHOT MUST NOT CARRY AN INPUT ITS LANE WILL SILENTLY DROP (2026-09-18).
 *
 * `resolveLtxPackageId` chooses the clip lane from PINS and hardware alone --
 * shot pin, project pin, then the two-stage default. It never looks at what the
 * producer supplied, so the two halves of a Shot can disagree and nothing says
 * so.
 *
 * Demonstrated with one call: a Shot with a reviewed Ingredients reference sheet
 * was switched to `ltx25-i2v-two-stage`, which has no sheet input at all. The
 * change was accepted, the sheet stayed on the record, and the render would have
 * ignored it -- a sheet prepared at an exact geometry and reviewed, producing a
 * clip that never read it, with nothing anywhere explaining why the character did
 * not hold.
 *
 * The opposite direction was already guarded at admission ("Prepare and review
 * this Shot's reference sheet"). This is its missing mirror.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { unusedShotInputs } = await import("@/lib/projects/shot-input-lane-fit");

test("a sheet on a lane that cannot read one is reported, naming both ways out", () => {
  const [unusable, ...rest] = unusedShotInputs({
    packageId: "ltx25-i2v-two-stage",
    hasReferenceSheet: true,
  });
  assert.deepEqual(rest, [], "one input, one finding");
  assert.equal(unusable.input, "ingredientsReferenceSheet");
  assert.match(unusable.message, /would be ignored/);
  assert.match(unusable.message, /Choose a reference-sheet motion method, or remove the sheet/);
  /* It must say what the producer would have got instead, or the refusal reads
   * as bureaucracy rather than as a rescue. */
  assert.match(unusable.message, /only from the opening still/);
});

test("the lanes that DO read a sheet are left alone", () => {
  for (const packageId of ["ltx25-ingredients", "ltx25-ingredients-reference-only"]) {
    assert.deepEqual(
      unusedShotInputs({ packageId, hasReferenceSheet: true }),
      [],
      `${packageId} reads the sheet`,
    );
  }
});

test("no sheet, nothing to say", () => {
  for (const packageId of ["ltx25-i2v-two-stage", "ltx25-ingredients", null, undefined, "nonsense"]) {
    assert.deepEqual(unusedShotInputs({ packageId, hasReferenceSheet: false }), []);
  }
});

test("an unknown pin claims nothing, because its lane cannot be read", () => {
  /* Reporting "the sheet is ignored" for a package that decodes nowhere would be
   * inventing a fact about a graph nobody can see. The package resolver refuses
   * an unknown pin on its own terms. */
  assert.deepEqual(unusedShotInputs({ packageId: "some-future-package", hasReferenceSheet: true }), []);
  assert.deepEqual(unusedShotInputs({ packageId: null, hasReferenceSheet: true }), []);
});

test("every sheet-reading capability is covered, so a new lane cannot slip past", async () => {
  /* The guard keys on CAPABILITY, not on a package-id list, so a future
   * sheet-reading package is covered the day it is registered. This holds that
   * the two capabilities it trusts still exist and still belong to real lanes. */
  const { ltxMotionConfigurationForPackage } = await import("@/lib/comfy/ltx-package-selection");
  assert.equal(ltxMotionConfigurationForPackage("ltx25-ingredients").capability, "reference-sheet");
  assert.equal(
    ltxMotionConfigurationForPackage("ltx25-ingredients-reference-only").capability,
    "reference-only",
  );
  assert.equal(ltxMotionConfigurationForPackage("ltx25-i2v-two-stage").capability, "animate");
});
