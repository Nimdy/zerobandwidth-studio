/**
 * A REFERENCE SHEET MUST BE BUILT FROM THE SHOT'S CAST, AND STAY THAT CAST (2026-09-18).
 *
 * `composePanels` composited a character's own art into the shape the adapter
 * card asks for, and NOTHING CALLED IT. The only way to attach a sheet was to
 * hand-upload an image at exactly the output geometry, and the only check was the
 * geometry -- so a full-body render of Bandwidth's wisp served as Zero's reference
 * sheet, passing every guard, and the clip rendered a character nobody cast.
 *
 * These pin the planner that closes it and the drift check that keeps it closed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { planShotReferenceSheet, referenceSheetCastDrift, MAX_SHOT_SHEET_PANELS } = await import(
  "@/lib/projects/shot-reference-sheet-plan"
);

const ref = (filename) => ({ filename, subfolder: "character-library/x", type: "output" });

function project(descriptors) {
  return { id: "p1", shots: [], castDescriptors: descriptors };
}
const shot = (castMemberIds) => ({ id: "s1", castMemberIds });

test("one cast member yields a face panel then a full-body panel, in that order", () => {
  const plan = planShotReferenceSheet(
    project({
      zero: {
        name: "Zero",
        description: "",
        sourceArtifact: { ref: ref("head.png") },
        viewArtifacts: { body: { ref: ref("body.png"), sha256: "a".repeat(64), byteLength: 1 } },
      },
    }),
    shot(["zero"]),
  );
  assert.equal(plan.ok, true);
  /* Panel 0 is the hero region of the composed sheet, so the face leading is part
   * of the contract, not an accident of object order. */
  assert.deepEqual(plan.panels.map((p) => p.label), ["Zero face", "Zero full body"]);
  assert.deepEqual(plan.panels.map((p) => p.ref.filename), ["head.png", "body.png"]);
  assert.deepEqual([...plan.castMemberIds], ["zero"]);
});

test("the hash-bound body view wins over an unbound turnaround", () => {
  const plan = planShotReferenceSheet(
    project({
      zero: {
        name: "Zero",
        description: "",
        sourceArtifact: { ref: ref("head.png") },
        turnarounds: [ref("uploaded-body.png")],
        viewArtifacts: { body: { ref: ref("bound-body.png"), sha256: "b".repeat(64), byteLength: 2 } },
      },
    }),
    shot(["zero"]),
  );
  assert.equal(plan.panels[1].ref.filename, "bound-body.png");
});

test("an uploaded turnaround is still used when there is no bound one", () => {
  const plan = planShotReferenceSheet(
    project({
      zero: { name: "Zero", description: "", image: ref("head.png"), turnarounds: [ref("uploaded-body.png")] },
    }),
    shot(["zero"]),
  );
  assert.equal(plan.ok, true);
  assert.equal(plan.panels[1].ref.filename, "uploaded-body.png");
});

test("a face with no body is refused, because a face-only sheet invents clothing", () => {
  const plan = planShotReferenceSheet(
    project({ zero: { name: "Zero", description: "", sourceArtifact: { ref: ref("head.png") } } }),
    shot(["zero"]),
  );
  assert.equal(plan.ok, false);
  assert.match(plan.reason, /Zero/);
  assert.match(plan.reason, /invents its own/);
});

test("a cast member with no reviewed source is refused by name", () => {
  const plan = planShotReferenceSheet(
    project({ zero: { name: "Zero", description: "", turnarounds: [ref("body.png")] } }),
    shot(["zero"]),
  );
  assert.equal(plan.ok, false);
  assert.match(plan.reason, /Zero has no reviewed source image/);
});

test("no cast, and a cast with no snapshot, each say what to do", () => {
  const empty = planShotReferenceSheet(project({}), shot([]));
  assert.equal(empty.ok, false);
  assert.match(empty.reason, /Cast a character onto the shot first/);

  const missing = planShotReferenceSheet(project({}), shot(["ghost"]));
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /Re-cast the shot/);
});

test("more cast than the sheet holds is REFUSED, never trimmed", () => {
  /* The adapter "does not reproduce identities that are absent from the supplied
   * sheet", so silently dropping the third character would render a shot whose
   * cast cannot appear, with nothing saying why. */
  const member = (name) => ({
    name,
    description: "",
    sourceArtifact: { ref: ref(`${name}-head.png`) },
    viewArtifacts: { body: { ref: ref(`${name}-body.png`), sha256: "c".repeat(64), byteLength: 3 } },
  });
  const plan = planShotReferenceSheet(
    project({ zero: member("Zero"), bandwidth: member("Bandwidth"), wisp: member("Wisp") }),
    shot(["zero", "bandwidth", "wisp"]),
  );
  assert.equal(plan.ok, false);
  assert.match(plan.reason, new RegExp(`${MAX_SHOT_SHEET_PANELS} panels`));
  assert.match(plan.reason, /upload a sheet you have laid out yourself/);
});

test("cast drift is reported for a BUILT sheet and never for an uploaded one", () => {
  const built = { origin: "cast", castMemberIds: ["zero"] };
  assert.equal(referenceSheetCastDrift(built, ["zero"]), null, "same cast is fine");
  assert.match(referenceSheetCastDrift(built, ["bandwidth"]), /built for a different cast/);
  assert.match(referenceSheetCastDrift(built, ["zero", "bandwidth"]), /built for a different cast/);

  /* Order is part of the answer: panel 0 is the hero region, so re-ordering the
   * cast changes who the sheet is mostly about. */
  assert.match(
    referenceSheetCastDrift({ origin: "cast", castMemberIds: ["zero", "bandwidth"] }, ["bandwidth", "zero"]),
    /built for a different cast/,
  );

  /* An uploaded sheet is the producer's own artefact and records no cast; second
   * -guessing it would break hand-laid multi-character sheets, which are the only
   * way to get more than one character onto a page today. */
  assert.equal(referenceSheetCastDrift({ origin: "upload" }, ["zero"]), null);
  assert.equal(referenceSheetCastDrift(null, ["zero"]), null);
  assert.equal(referenceSheetCastDrift(undefined, ["zero"]), null);
  /* A sheet saved before origin existed claims nothing either way. */
  assert.equal(referenceSheetCastDrift({ version: 1 }, ["zero"]), null);
});

test("two characters now fit — a face and a body each — and three still refuse", () => {
  const member = (name) => ({
    name,
    description: "",
    sourceArtifact: { ref: ref(`${name}-head.png`) },
    viewArtifacts: { body: { ref: ref(`${name}-body.png`), sha256: "d".repeat(64), byteLength: 4 } },
  });
  const two = planShotReferenceSheet(
    project({ zero: member("Zero"), bandwidth: member("Bandwidth") }),
    shot(["zero", "bandwidth"]),
  );
  assert.equal(two.ok, true, "two characters are the case a keyframe cannot carry alone");
  assert.deepEqual(two.panels.map((p) => p.label), [
    "Zero face", "Zero full body", "Bandwidth face", "Bandwidth full body",
  ]);
  assert.equal(two.panels.length, MAX_SHOT_SHEET_PANELS);

  /* Three would be six panels in 310x264 cells. A small face here is SUBSTITUTED,
   * not blurred, so this refuses rather than quietly shrinking everyone. */
  const three = planShotReferenceSheet(
    project({ zero: member("Zero"), bandwidth: member("Bandwidth"), wisp: member("Wisp") }),
    shot(["zero", "bandwidth", "wisp"]),
  );
  assert.equal(three.ok, false);
  assert.match(three.reason, /too small to carry a face/);
});
