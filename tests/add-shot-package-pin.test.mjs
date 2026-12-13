/**
 * A PACKAGE PIN SENT AT CREATION IS A PIN (2026-09-02). `AddShotInput` did not
 * carry `ltxPackageId`, so a caller could send it, receive 201, and find the
 * shot unpinned -- the same class of defect as the length-discarding one, and
 * the way a measurement of the temporal lane rendered its "temporal" take on
 * the parent lane. The pin is validated exactly as the PATCH field is.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const store = await import("@/lib/projects/store");
const { validateAddShotInput } = await import("@/lib/projects/validate");
const { LTX_PACKAGE_IDS, ltxPackageHardwareRefusal } = await import("@/lib/comfy/ltx-package-selection");

test("a registered package pin sent at creation is stored on the shot; absent means unpinned, as before", async () => {
  const project = await store.createProject({ name: "Pin at creation" });
  for (const id of LTX_PACKAGE_IDS) {
    // The suite runs as the 5090; a Spark-only package is refused as a pin
    // here (tests/ltx-spark-only-package-hardware.test.mjs), not stored.
    if (ltxPackageHardwareRefusal(id, "rtx5090")) {
      await assert.rejects(store.addShot(project.id, { label: id, prompt: "a shot", ltxPackageId: id }), store.LtxPackageHardwareError);
      continue;
    }
    const shot = await store.addShot(project.id, { label: id, prompt: "a shot", ltxPackageId: id });
    assert.equal(shot.ltxPackageId, id, `${id} must be stored as sent`);
  }
  const unpinned = await store.addShot(project.id, { label: "unpinned", prompt: "a shot" });
  assert.equal(Object.hasOwn(unpinned, "ltxPackageId"), false, "no pin sent, no pin stored -- the resolver's default applies");
  const nulled = await store.addShot(project.id, { label: "null", prompt: "a shot", ltxPackageId: null });
  assert.equal(Object.hasOwn(nulled, "ltxPackageId"), false, "null means unpinned too");
});

test("an unknown package is refused at creation with the same rule as on PATCH", () => {
  assert.equal(validateAddShotInput({ label: "x", prompt: "a shot", ltxPackageId: "ltx25-i2v-two-stage-temporal" }), null);
  assert.equal(validateAddShotInput({ label: "x", prompt: "a shot", ltxPackageId: null }), null);
  for (const bad of ["ltx-i2v", "ltx-i2v-hq", "", 7, {}]) {
    const verdict = validateAddShotInput({ label: "x", prompt: "a shot", ltxPackageId: bad });
    assert.match(String(verdict), /Unknown render package/, `${JSON.stringify(bad)} must be refused`);
  }
});
