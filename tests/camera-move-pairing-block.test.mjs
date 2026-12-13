/**
 * A MEASURED-BROKEN PAIRING DOES NOT COMPILE (2026-09-17).
 *
 * The owner's standing rule is that the product, not the operator, prevents a
 * broken shot. A warning on a chip does not do that: the producer who lost two
 * shots to a push-in at wide and a track at mid-thigh would have had to read a
 * tooltip on a chip they had already decided to click.
 *
 * The refusal lives in `issueLtxI2vPromptCandidate`, NOT in the compiler. It sat
 * in the compiler for a few hours on the same day and was wrong there: a verdict
 * is only about the being it was measured on, and the compiler sees seven prompt
 * fields and cannot know who is in the shot. Tracking was refuted for growing
 * LEGS on a being that has none; a human has legs.
 *
 * Held here: the two measured failures are refused for the wisp they were
 * measured on, the SAME pairing is allowed for a human, text alone never carries
 * the verdict, an untested pairing is allowed because untested is not broken,
 * and hand-written prose is never guessed at.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { compileLtxI2vGuideV1 } = await import("@/lib/projects/prompt-authorship");
const WISP = ["Bandwidth-Wisp"];
const { CAMERA_MOVE_CHIP_SENTENCES, FRAMING_TIER_CHIP_SENTENCES, refutedCameraPairing } =
  await import("@/lib/projects/camera-move-evidence");

/** A complete, otherwise-valid guide with the two halves under test. */
const guide = (framing, camera) => ({
  initialFraming: framing === null ? { mode: "source-owned" } : { mode: "text", text: framing },
  action: { mode: "text", text: "The figure holds still and her core pulses once." },
  interaction: { mode: "not-applicable" },
  performance: { mode: "not-applicable" },
  camera: camera === null ? { mode: "static" } : { mode: "text", text: camera },
  audio: { mode: "silence" },
  atmosphere: { mode: "not-applicable" },
});

test("a push-in at wide is refused for the being it was measured on", () => {
  const refused = refutedCameraPairing(FRAMING_TIER_CHIP_SENTENCES.wide, CAMERA_MOVE_CHIP_SENTENCES["push-in"], WISP);
  assert.ok(refused, "the measured pairing is refused");
  assert.equal(refused.moveKey, "push-in");
  assert.match(refused.note, /a face shows up in the chest as it zooms in/);
  /* The pure compiler sees only text and cannot know the cast, so it must NOT
   * decide this: enforcement lives in issueLtxI2vPromptCandidate. */
  const compiled = compileLtxI2vGuideV1(guide(FRAMING_TIER_CHIP_SENTENCES.wide, CAMERA_MOVE_CHIP_SENTENCES["push-in"]));
  assert.equal(compiled.ok, true, "text alone never carries the verdict");
});

test("a sideways track is refused at the tier that grew legs, and wider", () => {
  for (const tier of ["mid-thigh", "full-body", "wide"]) {
    const refused = refutedCameraPairing(
      FRAMING_TIER_CHIP_SENTENCES[tier], CAMERA_MOVE_CHIP_SENTENCES["lateral-tracking"], WISP,
    );
    assert.ok(refused, `tracking at ${tier} is at or wider than the measured failure`);
    assert.match(refused.note, /start growing legs/);
  }
});

test("the same track is NOT refused for a human, who has legs", () => {
  for (const tier of ["mid-thigh", "full-body", "wide"]) {
    assert.equal(
      refutedCameraPairing(FRAMING_TIER_CHIP_SENTENCES[tier], CAMERA_MOVE_CHIP_SENTENCES["lateral-tracking"], ["Anna"]),
      null,
      `tracking a human at ${tier} is ordinary cinematography, not a measured failure`,
    );
  }
});

test("tracking is not refused at the framing the owner approved", () => {
  assert.equal(
    refutedCameraPairing(FRAMING_TIER_CHIP_SENTENCES.portrait, CAMERA_MOVE_CHIP_SENTENCES["lateral-tracking"], WISP),
    null, "chest framing is where the retake was judged good");
});

test("the same move compiles at the framing where the owner approved it", () => {
  const result = compileLtxI2vGuideV1(guide(FRAMING_TIER_CHIP_SENTENCES.portrait, CAMERA_MOVE_CHIP_SENTENCES["push-in"]));
  assert.equal(result.ok, true, "chest framing is where push-in was judged good");
  assert.match(result.motionPrompt, /pushes in|push/i);
});

test("an untested pairing still compiles, because untested is not broken", () => {
  /* Push-in was approved at chest and rejected at wide. Medium is neither. */
  const result = compileLtxI2vGuideV1(guide(FRAMING_TIER_CHIP_SENTENCES.medium, CAMERA_MOVE_CHIP_SENTENCES["push-in"]));
  assert.equal(result.ok, true);
});

test("a move with no verdict compiles at the framing that broke another move", () => {
  /* Pull-back was approved at CHEST and has never been rejected anywhere. A
   * proof does not travel outward, so wide is unproven rather than refused:
   * blocking it would invent a failure nobody has seen. */
  const result = compileLtxI2vGuideV1(guide(FRAMING_TIER_CHIP_SENTENCES.wide, CAMERA_MOVE_CHIP_SENTENCES["pull-back"]));
  assert.equal(result.ok, true, "an approval at chest never becomes a refusal at wide");
});

test("hand-written prose is never guessed at, in either half", () => {
  /* The producer's own words for the same idea. Identifying a "wide push-in"
   * inside arbitrary prose would mean guessing, and a block built on a guess
   * refuses shots nobody measured. */
  assert.equal(refutedCameraPairing("She is tiny against the void.", CAMERA_MOVE_CHIP_SENTENCES["push-in"]), null);
  assert.equal(refutedCameraPairing(FRAMING_TIER_CHIP_SENTENCES.wide, "The camera creeps toward her."), null);
  const result = compileLtxI2vGuideV1(guide("She is tiny against the void.", "The camera creeps toward her."));
  assert.equal(result.ok, true);
});

test("a static camera or an unstated framing is never refused", () => {
  assert.equal(compileLtxI2vGuideV1(guide(FRAMING_TIER_CHIP_SENTENCES.wide, null)).ok, true);
  assert.equal(compileLtxI2vGuideV1(guide(null, CAMERA_MOVE_CHIP_SENTENCES["push-in"])).ok, true);
});

test("the panel and the compiler quote one string, so a chip edit cannot unblock a pairing", async () => {
  /* The failure this prevents: the panel keeps its own copy of a sentence, one
   * word changes, and the compiler silently stops recognising the pairing. */
  const { readFile } = await import("node:fs/promises");
  const panel = await readFile(new URL("../components/ltx-guided-prompt.tsx", import.meta.url), "utf8");
  assert.match(panel, /CAMERA_MOVE_CHIP_SENTENCES\["push-in"\]/, "the panel reads the shared sentence");
  assert.match(panel, /FRAMING_TIER_CHIP_SENTENCES\.wide/, "and the shared framing sentence");
  assert.doesNotMatch(panel, /text: "Wide shot with the subject small in a large space\."/,
    "no second copy of a sentence the compiler matches on");
});

/* ---- the refusal has to say what it refused ---- */

test("a compiler issue reaches the producer as the reason, not as a shape complaint", async () => {
  /*
   * Caught by probing the deployed route, not by a test. `parseIssue...Input`
   * collapses "not shaped like a request" and "well-formed but does not
   * compile" into one null, and the route reported both as malformed JSON, so
   * every real objection arrived as a complaint about the producer's JSON.
   */
  const { issueLtxI2vPromptCandidateRefusal, ISSUE_CANDIDATE_MALFORMED } =
    await import("@/lib/projects/prompt-authorship");

  /* A well-formed body the compiler genuinely rejects: the action is required. */
  const empty = { ...guide(FRAMING_TIER_CHIP_SENTENCES.portrait, null), action: { mode: "text", text: "" } };
  const blocked = issueLtxI2vPromptCandidateRefusal({ fields: empty });
  assert.ok(blocked, "a guide that cannot compile is refused");
  assert.notEqual(blocked.error, ISSUE_CANDIDATE_MALFORMED, "and never as a complaint about JSON");
  assert.ok(blocked.issues.length > 0, "the producer is told which field");

  /* A body that genuinely is not a request still says so. */
  const junk = issueLtxI2vPromptCandidateRefusal({ nope: 1 });
  assert.ok(junk);
  assert.equal(junk.error, ISSUE_CANDIDATE_MALFORMED);
  assert.deepEqual([...junk.issues], []);

  /* And a good pairing is not refused at all. */
  assert.equal(
    issueLtxI2vPromptCandidateRefusal({
      fields: guide(FRAMING_TIER_CHIP_SENTENCES.portrait, CAMERA_MOVE_CHIP_SENTENCES["push-in"]),
    }),
    null,
  );
});
