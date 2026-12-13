/**
 * AN MSR PACKAGE'S OWN REFERENCES ARE REQUIRED, NOT OPTIONAL (2026-09-19).
 *
 * `PARITY_REQUIRED_GROUP_ORDER` listed "always", "timing" and "sheet" and omitted
 * "msr". The filter beside it reads `slot.group === "msr" ? bindsMsrReferences :
 * true`, written to keep an MSR package's two reference slots in `required` --
 * but the group was never in the list being filtered, so those slots never
 * reached it.
 *
 * `parsePreparedReceipt` bounds a settled receipt at
 * `required.length + optional.length`. An MSR submission therefore spent its
 * OPTIONAL budget on its own required references -- 10 + 2 = 12, exactly the
 * ceiling, passing by luck -- and setting either craft dial made 13. The run was
 * admitted, SAMPLED ON THE GPU, and quarantined only at settlement.
 *
 * Measured the same day: one MSR two-shot completed with the dial clear and
 * quarantined with `ltxKeyframeStrength: 1.0`, nothing else changed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { ltxLaneParityExpectation } = await import("@/lib/comfy/ltx-reference-lane");

const MSR_PACKAGES = ["ltx25-msr-i2v", "ltx25-msr-two-stage"];
const PLAIN_PACKAGES = ["ltx25-i2v", "ltx25-i2v-two-stage", "ltx25-i2v-two-stage-temporal"];

test("an MSR lane declares its reference slots as REQUIRED", () => {
  for (const id of MSR_PACKAGES) {
    const { required } = ltxLaneParityExpectation(id);
    const names = required.map((slot) => slot.name);
    assert.ok(names.includes("msrReference1"), `${id} requires msrReference1`);
    assert.ok(names.includes("msrReference2"), `${id} requires msrReference2`);
  }
});

test("a craft dial fits inside the MSR budget instead of overflowing it", () => {
  /* This is the arithmetic that quarantined a real render: the ceiling has to
   * leave room for BOTH craft dials on top of everything the lane always binds. */
  for (const id of MSR_PACKAGES) {
    const { required, optional } = ltxLaneParityExpectation(id);
    const ceiling = required.length + optional.length;
    const boundWithoutCraft = required.length;
    assert.ok(
      boundWithoutCraft + 1 <= ceiling,
      `${id}: one craft dial must fit (bound ${boundWithoutCraft}, ceiling ${ceiling})`,
    );
    assert.ok(
      boundWithoutCraft + 2 <= ceiling,
      `${id}: both craft dials must fit (bound ${boundWithoutCraft}, ceiling ${ceiling})`,
    );
    assert.deepEqual(
      optional.map((slot) => slot.name).sort(),
      ["inputCompression", "keyframeStrength"],
      `${id} keeps exactly the two craft dials optional`,
    );
  }
});

test("non-MSR lanes are untouched and never require MSR slots", () => {
  /* `bindsMsrReferences` is false for these, so the filter drops the slots and
   * their required list is what it has always been. */
  for (const id of PLAIN_PACKAGES) {
    const names = ltxLaneParityExpectation(id).required.map((slot) => slot.name);
    assert.ok(!names.includes("msrReference1"), `${id} does not require MSR slots`);
    assert.ok(!names.includes("msrReference2"), `${id} does not require MSR slots`);
    assert.ok(names.includes("prompt") && names.includes("referenceImage"), `${id} still requires its own slots`);
  }
});
