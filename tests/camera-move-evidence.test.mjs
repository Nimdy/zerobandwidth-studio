/**
 * A CAMERA MOVE IS ONLY AS GOOD AS THE FRAMING IT RUNS AT (2026-09-17).
 *
 * Twelve shots, one being, twelve moves. The owner rejected exactly two, and
 * both rejections were a move paired with a framing rather than a bad move:
 * push-in at wide grew a face in a chest, lateral tracking at mid-thigh grew
 * legs on a being that has none. Re-shot at chest framing, both were approved.
 *
 * Held here: the two measured refutations are reported as refuted, the three
 * owner-approved pairings as proven, everything unjudged says so rather than
 * guessing, and extrapolation runs only toward tighter framing for proof and
 * only toward wider framing for refutation -- never the reverse, which is the
 * direction that would invent safety the rig never demonstrated.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  judgeCameraMoveFraming,
  cameraMoveEvidenceCount,
  cameraMoveEvidenceKeysAreResolvable,
  vendorCameraMoveGaps,
  vendorCameraMovesNotBoardable,
  CAMERA_FRAMING_TIERS,
  CAMERA_MOVE_EVIDENCE,
  VENDOR_CAMERA_MOVES,
  CINEMAGRAPH_LOCKED_OFF,
} = await import("@/lib/projects/camera-move-evidence");

test("the ladder runs tightest to widest, because every judgement depends on that order", () => {
  assert.deepEqual([...CAMERA_FRAMING_TIERS], [
    "close-up",
    "portrait",
    "medium",
    "mid-thigh",
    "full-body",
    "wide",
  ]);
});

test("the wide push-in the owner rejected is reported as refuted, in their words", () => {
  const judged = judgeCameraMoveFraming("push-in", "wide");
  assert.equal(judged.verdict, "refuted");
  assert.equal(judged.extrapolated, false, "wide is the tier that was actually rendered");
  assert.match(judged.note, /rendered and rejected/);
  assert.match(judged.note, /a face shows up in the chest as it zooms in/, "the owner's own verdict, not a paraphrase");
  assert.match(judged.note, /s02-wide-pushin/, "and the shot it came from");
});

test("the mid-thigh track that grew legs is refuted, and so is anything wider", () => {
  const measured = judgeCameraMoveFraming("lateral-tracking", "mid-thigh");
  assert.equal(measured.verdict, "refuted");
  assert.equal(measured.extrapolated, false);
  assert.match(measured.note, /start growing legs/);

  /* Wider than the failure is the direction the mechanism says gets worse. */
  for (const tier of ["full-body", "wide"]) {
    const wider = judgeCameraMoveFraming("lateral-tracking", tier);
    assert.equal(wider.verdict, "refuted", `${tier} is wider than the measured failure`);
    assert.equal(wider.extrapolated, true, `${tier} was never rendered, and must say so`);
    assert.match(wider.note, /rejected at mid-thigh framing and this is wider/);
  }
});

test("the three retakes the owner approved are proven at the framing they ran at", () => {
  for (const move of ["push-in", "lateral-tracking", "orbit"]) {
    const judged = judgeCameraMoveFraming(move, "portrait");
    assert.equal(judged.verdict, "proven", `${move} was approved at chest framing`);
    assert.equal(judged.extrapolated, false);
    assert.match(judged.note, /i think these three look good now/);
  }
});

test("proof extrapolates tighter, where there is more face, and never wider", () => {
  const tighter = judgeCameraMoveFraming("orbit", "close-up");
  assert.equal(tighter.verdict, "proven");
  assert.equal(tighter.extrapolated, true, "close-up was never rendered with an orbit");
  assert.match(tighter.note, /tighter, which holds more of the face/);

  /* Orbit was never judged wider than chest, and must not claim to have been. */
  for (const tier of ["medium", "mid-thigh", "full-body", "wide"]) {
    const wider = judgeCameraMoveFraming("orbit", tier);
    assert.equal(wider.verdict, "unproven", `orbit at ${tier} was never judged`);
    assert.match(wider.note, /judged, but not at this framing/);
  }
});

test("a push-in between its proof and its refutation is unproven, not split down the middle", () => {
  /* Approved at chest, rejected at wide. Medium and mid-thigh were never run,
   * and guessing either way is exactly what this registry exists to refuse. */
  for (const tier of ["medium", "mid-thigh", "full-body"]) {
    const judged = judgeCameraMoveFraming("push-in", tier);
    assert.equal(judged.verdict, "unproven", `push-in at ${tier} has no measurement`);
  }
});

test("a move nobody has judged says nobody has looked, rather than passing", () => {
  const judged = judgeCameraMoveFraming("crane-tilt-up", "portrait");
  assert.equal(judged.verdict, "unproven");
  assert.match(judged.note, /No one has judged this camera move on this rig yet/);
  assert.match(judged.note, /nothing has looked/, "unjudged is not the same as fine");
});

test("only owner-judged moves are in the registry at all", () => {
  /* Twelve moves rendered in the 2026-09-17 scene; the owner gave a verdict on
   * three of them. If this count ever rises without a quoted verdict beside it,
   * something promoted a move on an agent's reading of a thumbnail. */
  const count = cameraMoveEvidenceCount();
  assert.equal(count.judged, 4);
  assert.equal(count.refuted, 2);
  for (const entry of Object.values(CAMERA_MOVE_EVIDENCE)) {
    assert.match(entry.provenance, /20\d\d-\d\d-\d\d/, `${entry.moveKey} must date its verdict`);
    assert.match(entry.provenance, /"/, `${entry.moveKey} must quote the owner`);
  }
});

test("every registry key is a real board move or a declared panel-only one", () => {
  assert.equal(cameraMoveEvidenceKeysAreResolvable(), true);
});

test("a verdict measured on a wisp does not govern a human", () => {
  /*
   * The refutation that makes this urgent: lateral-tracking was rejected at
   * mid-thigh because the take GREW LEGS on a being that has none. A human has
   * legs, and tracking alongside a walking person framed from mid-thigh is
   * ordinary cinematography. Applying the wisp verdict would refuse a correct
   * shot on evidence that cannot apply to it.
   */
  const wisp = judgeCameraMoveFraming("lateral-tracking", "mid-thigh", ["Bandwidth-Wisp"]);
  assert.equal(wisp.verdict, "refuted", "the being it WAS measured on is still protected");

  const human = judgeCameraMoveFraming("lateral-tracking", "mid-thigh", ["Anna"]);
  assert.equal(human.verdict, "unproven", "somebody else is not governed by it");
  assert.match(human.note, /judged on Bandwidth-Wisp, not on this shot's cast/);
  assert.match(human.note, /legless being of light/, "and it says why the two differ");
});

test("every measured entry names the cast it was measured on", () => {
  for (const entry of Object.values(CAMERA_MOVE_EVIDENCE)) {
    assert.ok(entry.measuredOnCast.length > 0, `${entry.moveKey} must name its subject`);
    assert.ok(entry.subjectNote.length > 20, `${entry.moveKey} must say why that subject is not everyone`);
  }
});

/* ---- the vendor half: what Lightricks documents, not what we measured ---- */

test("the vendor's Element 5 list is recorded in the vendor's own words", () => {
  const terms = VENDOR_CAMERA_MOVES.map((entry) => entry.vendorTerm);
  assert.deepEqual(terms, [
    "Follows",
    "Tracks",
    "Pans across",
    "Circles around",
    "Tilts upward",
    "Pushes in",
    "Pulls back",
    "Handheld movement",
    "Overhead view",
    "Over-the-shoulder",
  ]);
});

test("overhead and over-the-shoulder are angles, because i2v draws them into the still", () => {
  const angles = VENDOR_CAMERA_MOVES.filter((entry) => entry.kind === "angle").map((e) => e.vendorTerm);
  assert.deepEqual(angles, ["Overhead view", "Over-the-shoulder"]);
});

test("the moves nobody can ask for are named, not quietly absent", () => {
  /* Only these two are unreachable on every surface, so no amount of rendering
   * would ever surface them as missing. */
  assert.deepEqual(vendorCameraMoveGaps(), ["Follows", "Pans across"]);
});

test("pickable-but-undrawable moves are a SEPARATE list from unavailable ones", () => {
  /* Conflating "no board id" with "not offered" produced a wrong gap list on
   * 2026-09-17 that had to be retracted. Orbit and Handheld are chips a producer
   * can pick today; they simply cannot be drawn on a storyboard panel. */
  assert.deepEqual(vendorCameraMovesNotBoardable(), ["Circles around", "Handheld movement"]);
  for (const term of vendorCameraMovesNotBoardable()) {
    assert.ok(!vendorCameraMoveGaps().includes(term), `${term} is offered, so it is not a gap`);
  }
});

test("every measured move joins to a vendor term, so the two registries cannot drift", () => {
  const vendorTerms = new Set(VENDOR_CAMERA_MOVES.map((entry) => entry.vendorTerm));
  for (const entry of Object.values(CAMERA_MOVE_EVIDENCE)) {
    assert.ok(vendorTerms.has(entry.vendorTerm), `${entry.moveKey} claims vendor term "${entry.vendorTerm}"`);
  }
});

test("the cinemagraph locked-off camera is recorded as the vendor wrote it", () => {
  /* The one instrument that removes camera motion by TRAINING rather than by
   * asking, which matters because every anatomy failure measured on this rig
   * happened under a moving camera. */
  assert.equal(CINEMAGRAPH_LOCKED_OFF.triggerWord, "CINEMAGRAPH_MOTION");
  assert.match(CINEMAGRAPH_LOCKED_OFF.promptShape, /tripod locked-off static camera, zero camera movement/);
  assert.deepEqual([...CINEMAGRAPH_LOCKED_OFF.avoidWords], ["camera movement", "pan", "zoom", "parallax"]);
  assert.deepEqual([...CINEMAGRAPH_LOCKED_OFF.loraStrengthSweetSpot], [1.0, 1.2]);
  assert.match(CINEMAGRAPH_LOCKED_OFF.provenance, /huggingface\.co\/Lightricks/, "vendor facts cite the vendor");
});
