/**
 * THE DIRECTOR HAS TO KNOW WHICH MACHINE IT IS ON (2026-09-17).
 *
 * Two greps came back empty: `lib/director/` mentioned no hardware profile and
 * no measured evidence anywhere. That was not academic.
 *
 * `capabilitiesText` recited every entry in `LTX_MOTION_CAPABILITIES` whatever
 * the machine, so a producer on the 5090 was told about Cinemagraph -- a
 * Spark-only adapter whose weights are not on their disk. The advice was refused
 * at the door by `workflowPackagesHostRefusal`, but only after they had been
 * sent to use it. And nothing in the pack mentioned the measured laws, so the
 * Director would cheerfully suggest a push-in on a wide shot, which this rig has
 * watched grow a face inside a chest.
 *
 * Held here: the pack names the rig, lists only what runs there, names what does
 * not and says never to suggest it, and carries the two measured laws that
 * decide whether a shot survives -- all read from the live registries, so a new
 * Spark-only package or a new owner verdict reaches the Director automatically.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { buildDirectorContextPack } = await import("@/lib/director/context-pack");
const { LTX_MOTION_CAPABILITIES, ltxMotionCapabilitiesOn } = await import("@/lib/comfy/ltx-package-selection");
const { mkProject } = await import("./helpers.mjs");

/** The capabilities section is never cut, so a tiny budget still carries it. */
async function capabilitiesFor(hardwareProfileId) {
  const pack = await buildDirectorContextPack(
    {
      project: mkProject([]),
      focusShot: null,
      program: null,
      turns: [],
      message: "what can we do here?",
      hardwareProfileId,
    },
    { countTokens: () => 0, budgetTokens: 100_000 },
  );
  return pack.messages.map((message) => message.content ?? "").join("\n");
}

/* In its own words (plain names, 2026-11-24): the replay's R020 told the artist the host was `dgx-spark`. */
test("the pack names the machine it is speaking about", async () => {
  const { hostLabelForProfileId } = await import("@/lib/system/hardware/profiles");
  for (const id of ["dgx-spark", "rtx5090"]) {
    const text = await capabilitiesFor(id);
    assert.ok(text.includes(`This machine: ${hostLabelForProfileId(id)}.`), id);
    assert.ok(!text.includes(id), `the profile id ${id} is not what the model reads`);
  }
});

test("a 5090 is not told to use a Spark-only motion method", async () => {
  const text = await capabilitiesFor("rtx5090");
  const runnable = new Set(ltxMotionCapabilitiesOn("rtx5090"));
  const elsewhere = LTX_MOTION_CAPABILITIES.filter((capability) => !runnable.has(capability.id));
  assert.ok(elsewhere.length > 0, "this test is meaningless if nothing is Spark-only");
  for (const capability of elsewhere) {
    /* It may be NAMED, but only inside the sentence that forbids suggesting it. */
    assert.match(
      text,
      new RegExp(`Not installed here, never suggest them:[^\\n]*${capability.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
      `${capability.label} must be marked unavailable on the 5090`,
    );
  }
});

test("the Spark is told it has everything, rather than warned about nothing", async () => {
  const text = await capabilitiesFor("dgx-spark");
  const runnable = new Set(ltxMotionCapabilitiesOn("dgx-spark"));
  const elsewhere = LTX_MOTION_CAPABILITIES.filter((capability) => !runnable.has(capability.id));
  if (elsewhere.length === 0) {
    assert.match(text, /Every motion method offered by the app runs here/);
  }
});

test("the pack carries the face-size law, in this rig's own numbers", async () => {
  const { IDENTITY_FACE_SIZE_EVIDENCE } = await import("@/lib/studio/kernel/verdict");
  const spark = IDENTITY_FACE_SIZE_EVIDENCE["dgx-spark"];
  const text = await capabilitiesFor("dgx-spark");
  assert.match(text, new RegExp(`at or below ${spark.lostAtOrBelow}px`));
  assert.match(text, new RegExp(`at or above ${spark.preservedAtOrAbove}px`));
  assert.match(text, /replaced by a generic one rather than blurred/);
  assert.match(text, /cannot recover identity its keyframe threw away/);
});

test("the pack carries the camera moves this rig watched fail", async () => {
  const text = await capabilitiesFor("dgx-spark");
  assert.match(text, /Camera moves this rig has watched FAIL/);
  /* And it must not state the refutation as universal: it names the cast. */
  assert.match(text, /measured on Bandwidth-Wisp/);
  assert.match(text, /only good or bad AT a framing/);
});

test("a rig with no measured face evidence simply says less, rather than borrowing another rig's numbers", async () => {
  const text = await capabilitiesFor("generic-nvidia");
  assert.match(text, /This machine: NVIDIA\./);
  assert.doesNotMatch(text, /at or below \d+px/, "numbers measured elsewhere are not this machine's");
});
