/**
 * A face is judgeable when the embedder has enough PIXELS, not enough fraction.
 *
 * Those were the same statement while one render geometry existed. They stopped
 * being the same on 2026-08-25, and the difference produced a wrong verdict
 * immediately.
 *
 * MEASURED — same shot, same framing, same prompt, geometry the only variable:
 *
 *   960x544    faceH 0.1296 = 70px    anchor 0.1463  self 0.1611
 *   1920x1088  faceH 0.0932 = 101px   anchor 0.7181  self 0.8298
 *
 * The FRACTION fell while the face grew, because the frame grew faster than the
 * subject. Under the fraction rule the second take is "below the floor and
 * uninterpretable" — and it is the highest identity_anchor on record and was
 * confirmed by eye as the sharpest face this project has produced.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

const { readTake, JUDGEABLE_FACE_PIXELS, JUDGEABLE_FACE_FRACTION } =
  await import("@/lib/studio/kernel/verdict");

const framing = (v) => v.lines.find((l) => l.label === "Framing");

test("the take the fraction rule got wrong is judged correctly by pixels", () => {
  const v = readTake({
    medianFaceHeightFrac: 0.0932,
    frameHeight: 1088,
    identityAnchorLast: 0.7181,
    expectsCast: true,
  });
  const face = framing(v);
  assert.equal(face.level, "good", "101px is judgeable; 0.0932 as a fraction is not");
  assert.match(face.reading, /101px/, "the reading must lead with the unit that governs");
  /*
   * And the consequence that matters: a judgeable face means the identity line
   * is allowed to say something. Under the fraction rule this take's 0.7181 --
   * the highest on record -- was suppressed as unreadable.
   */
  const identity = v.lines.find((l) => l.label !== "Framing" && l.label !== "Motion");
  assert.ok(identity, "an identity line must be produced");
  assert.notEqual(
    identity.level,
    "unjudgeable",
    "a 101px face must let the identity reading stand",
  );
});

test("the same fraction at the old geometry is still correctly unjudgeable", () => {
  /*
   * The rule must not simply have been loosened. At 544 height the very same
   * fraction is 51px, and that IS too few — this is the case the floor exists
   * for, and it must still fire.
   */
  const v = readTake({ medianFaceHeightFrac: 0.0932, frameHeight: 544, expectsCast: true });
  assert.equal(framing(v).level, "unjudgeable", "51px must still be refused");
});

test("the measured baseline at 960x544 keeps the verdict it always had", () => {
  const v = readTake({
    medianFaceHeightFrac: 0.1296,
    frameHeight: 544,
    identityAnchorLast: 0.1463,
    expectsCast: true,
  });
  assert.equal(framing(v).level, "unjudgeable", "70px is under the 82px floor");
});

test("a take with no recorded height falls back to the fraction it was measured under", () => {
  /*
   * Not laziness. Every take recorded before 2026-08-25 rendered at 960x544,
   * where the two rules agree by construction. Re-judging a stored measurement
   * by a rule it was never measured under would rewrite history rather than read
   * it — the same reason stored-value parsers outlive their writers here.
   */
  const under = readTake({ medianFaceHeightFrac: 0.10, expectsCast: true });
  assert.equal(framing(under).level, "unjudgeable");
  const over = readTake({ medianFaceHeightFrac: 0.20, expectsCast: true });
  assert.equal(framing(over).level, "good");
});

test("the pixel floor is the fraction floor, restated in the unit that survives", () => {
  /*
   * 82 = 0.15 x 544. Asserted rather than commented so the two constants cannot
   * drift apart silently: if someone tunes one, this names the other.
   */
  assert.equal(
    JUDGEABLE_FACE_PIXELS,
    Math.round(JUDGEABLE_FACE_FRACTION * 544),
    "the pixel floor must remain the fraction floor evaluated at the geometry it was derived on",
  );
});

test("a take that OPENED as the right person is not accused of being a stranger", async () => {
  /*
   * Measured 2026-08-25 on shot 0a, whose own motion prompt said "He turns his
   * head slowly toward the window and holds the look": anchorFirst 0.9456,
   * anchorLast 0.0317, and the final frame is unmistakably the right man in
   * PROFILE. A face embedding compares terribly across a frontal-to-profile
   * turn, and the instrument scored that profile instead of declining to.
   *
   * The verdict said "Identity failed: reshoot" about a take that did exactly
   * what it was directed to do. Head pose is a third confound alongside framing
   * and lighting, and nothing measures it -- so the opening frame is used to
   * tell "became somebody else" from "turned away", and the line names both
   * possibilities rather than picking one it cannot prove.
   */
  const { readTake, STRANGER_FLOOR, SAME_SEED_CONTROL } =
    await import("@/lib/studio/kernel/verdict");

  const turned = readTake({
    identityAnchorFirst: 0.9456,
    identityAnchorLast: 0.0317,
    medianFaceHeightFrac: 0.3868,
    frameHeight: 1088,
    expectsCast: true,
  });
  const identity = turned.lines.find((l) => l.label === "Identity");
  assert.equal(identity.level, "watch", "a bound opening frame is not a stranger");
  assert.notEqual(turned.level, "bad", "and the take must not be headlined as a reshoot");
  assert.match(identity.because, /head turn|profile|light/i, "it must name what it cannot tell apart");
  assert.doesNotMatch(identity.because, /settled on somebody else/);

  // A take that never opened above the same-seed control keeps the hard verdict:
  // nothing bound it, so a low ending really is a different person.
  const stranger = readTake({
    identityAnchorFirst: 0.21,
    identityAnchorLast: 0.03,
    medianFaceHeightFrac: 0.3868,
    frameHeight: 1088,
    expectsCast: true,
  });
  const strangerLine = stranger.lines.find((l) => l.label === "Identity");
  assert.equal(strangerLine.level, "bad");
  assert.match(strangerLine.because, /settled on somebody else/);

  // And with no opening reading at all, the old behaviour stands.
  const unknown = readTake({
    identityAnchorLast: 0.03,
    medianFaceHeightFrac: 0.3868,
    frameHeight: 1088,
    expectsCast: true,
  });
  assert.equal(unknown.lines.find((l) => l.label === "Identity").level, "bad");
  assert.ok(STRANGER_FLOOR < SAME_SEED_CONTROL, "the two controls must not have crossed");
});
