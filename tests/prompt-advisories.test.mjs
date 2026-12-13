import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * The measured prompt advisories.
 *
 * Every string in this file is REAL. The "fires" cases are the exact sentences
 * that produced a defect in a delivered render; the "silent" cases are the exact
 * sentences that produced a shot the owner kept. A rule that cannot tell those
 * two sets apart is worse than no rule, because an advisory that cries wolf gets
 * dismissed and then never protects anything.
 *
 * WHY THE MODULE EXISTS AT ALL. AGENTS.md carried the negation rule from the
 * morning of 2026-09-20 — "at cfg 1 a negation INJECTS the word". That same
 * afternoon the same session wrote two negations into a shot plan: "His actual
 * body is not in frame" and "neither looking at the other". The body appeared
 * and the pair turned to face each other (MEASURED_REFERENCE §8ad). Knowing the
 * rule did not prevent the sentence. A rule in a file protects nobody at the
 * moment they are typing.
 */
const {
  applyAdvisories,
  MOTION_PROMPT_RULES,
  COMPOSITION_RULES,
  SUBJECT_MOTION_RULES,
} = await import("@/lib/projects/prompt-advisories");

const codes = (text, rules) => applyAdvisories(text, rules).map((a) => a.code);

/* ---------------------------------------------------------------- fires -- */

test("a tripod in the motion prompt is flagged — it drew a literal tripod (§8t)", () => {
  assert.ok(
    codes("Locked-off tripod shot. The scene is still.", MOTION_PROMPT_RULES)
      .includes("camera-equipment"),
  );
});

test("breathing is flagged — the owner called the result gross", () => {
  assert.ok(
    codes("The framing holds steady. They stand close, breathing.", MOTION_PROMPT_RULES)
      .includes("breathing"),
  );
});

test("'slowly' on a SUBJECT verb is flagged — it read as slow motion", () => {
  assert.ok(
    codes("The framing holds steady. She turns her head slowly to camera.", MOTION_PROMPT_RULES)
      .includes("slowly-on-subject"),
  );
});

test("'is not in frame' is flagged — h08 rendered the body it excluded (§8ad)", () => {
  assert.ok(
    codes(
      "His actual body is not in frame; only the reflection and the orange lamps are.",
      COMPOSITION_RULES,
    ).includes("negation"),
  );
});

test("'neither' is flagged — h11 rendered them looking at each other (§8ad)", () => {
  assert.ok(
    codes(
      "both seen from the side from the chest up, neither looking at the other",
      COMPOSITION_RULES,
    ).includes("negation"),
  );
});

test("talking about Image 1 is flagged — it doubled the defect rate (§8k)", () => {
  assert.ok(
    codes(
      "Use Image 1 for subject 1's identity and characteristic construction.",
      COMPOSITION_RULES,
    ).includes("reference-talk"),
  );
});

test("a reflection OF the subject is flagged — it rendered a third figure (§8ag)", () => {
  assert.ok(
    codes(
      "with the upside-down reflection of the man standing between the pillars mirrored in the standing water",
      COMPOSITION_RULES,
    ).includes("transformed-copy"),
  );
});

test("a participle after a wardrobe list is flagged — the hand held BOOTS (§8ab)", () => {
  assert.ok(
    codes(
      "the hand and lower forearm of the man in the black denim jacket over a black tee, dark jeans and black leather boots hanging at his side",
      COMPOSITION_RULES,
    ).includes("wardrobe-modifier"),
  );
});

/* --------------------------------------------------------------- silent -- */

test("the camera pushing in slowly is NOT flagged — 'slowly' belongs on the camera", () => {
  assert.deepEqual(codes("The camera pushes slowly in toward him.", MOTION_PROMPT_RULES), []);
});

test("the recommended steady phrasing is NOT flagged — it measured 0.97x (§8af)", () => {
  assert.deepEqual(
    codes("Handheld camera, small constant drift, never leaving him.", MOTION_PROMPT_RULES),
    [],
  );
});

test("a crane MOVE is NOT flagged — only the equipment noun is the problem", () => {
  assert.deepEqual(
    codes("The camera rises slowly above them, the city opening out behind.", MOTION_PROMPT_RULES),
    [],
  );
});

test("'slowly' on a CAMERA verb is NOT flagged, even a verb people also do", () => {
  /*
   * Caught by this rule firing on the shipped camera presets the hour it landed:
   * "The camera lowers slowly toward the ground" matched, because `lowers` is in
   * the subject-verb list and the rule could not see whose verb it was. Several
   * of these belong to a camera as naturally as to a person, and the entire
   * point of the rule is that "slowly" is harmful on one and correct on the
   * other. A noisy advisory is one an artist learns to dismiss.
   */
  for (const text of [
    "The camera lowers slowly toward the ground.",
    "The camera drifts slowly sideways across the scene.",
    "The view lowers slowly over the city.",
  ]) {
    assert.deepEqual(codes(text, MOTION_PROMPT_RULES), [], text);
  }
});

test("but 'slowly' on a PERSON doing the same verb still fires", () => {
  assert.ok(codes("She lowers her hand slowly.", MOTION_PROMPT_RULES).includes("slowly-on-subject"));
  assert.ok(codes("He slowly turns toward the door.", MOTION_PROMPT_RULES).includes("slowly-on-subject"));
});

test("'no more than an arm's length' is NOT flagged — the negation rule must not cry wolf", () => {
  assert.deepEqual(
    codes("She stands no more than an arm's length away, facing him.", COMPOSITION_RULES),
    [],
  );
});

test("the boot macro that WORKED is NOT flagged (h05)", () => {
  assert.deepEqual(
    codes(
      "An extreme close-up of a single black leather Chelsea boot on the wet asphalt, the lens a few centimetres above the water.",
      COMPOSITION_RULES,
    ),
    [],
  );
});

test("the foreground occlusion that WORKED is NOT flagged (h12)", () => {
  assert.deepEqual(
    codes(
      "seen past the edge of a concrete pillar in the extreme foreground on the left, the pillar dark and out of focus",
      COMPOSITION_RULES,
    ),
    [],
  );
});

test("the shot-size ladder wording is NOT flagged — it lands 6 of 6 (§8u)", () => {
  assert.deepEqual(
    codes(
      "A shot of him from the waist up, filling the middle of the frame, standing.",
      COMPOSITION_RULES,
    ),
    [],
  );
});

test("'A figure' beside a placed woman is flagged — the owner's film carried it in 12 of 17 stills (§8bz)", () => {
  const [advisory] = applyAdvisories(
    "digital sensor recording, in ink black, smoke grey and ice blue The woman is at the left third of the frame. A figure calculates each step over damp stone while suspended dust catches the faint ambient haze.",
    COMPOSITION_RULES,
  ).filter((a) => a.code === "figure");
  assert.equal(advisory?.match, "A figure");
  /* The film's own shot 1, where the framing words run straight into it. */
  assert.ok(codes("An extreme wide shot of A figure moves deliberately through a corridor where walls ripple.", COMPOSITION_RULES).includes("figure"));
});

test("but the fix, a body word, and a garment are NOT flagged as a figure", () => {
  for (const text of [
    "The woman is at the left third of the frame. She calculates each step over damp stone.",
    "Her figure is lit from the side by the ice-blue bulbs.",
    "She wears a figure-hugging black dress.",
  ]) assert.ok(!codes(text, COMPOSITION_RULES).includes("figure"), text);
});

test("an angle named by adjective is flagged — g07 'a low shot looking up at him' stayed at eye level (§8u)", () => {
  assert.ok(codes("a low shot looking up at him", COMPOSITION_RULES).includes("angle-adjective"));
  const [advisory] = applyAdvisories(
    "She steps closer to the threshold where interlocking charcoal stone panels and ice-blue metallic seams fill the frame at a low angle.",
    COMPOSITION_RULES,
  ).filter((a) => a.code === "angle-adjective");
  assert.equal(advisory?.match, "low angle");
  assert.ok(codes("A bird's-eye view of the vault floor.", COMPOSITION_RULES).includes("angle-adjective"));
});

test("but the lens position that DID go low is NOT flagged (h01b, §8ah)", () => {
  assert.ok(!codes("the lens fifteen centimetres above the wet asphalt", COMPOSITION_RULES).includes("angle-adjective"));
  assert.ok(!codes("the lens roughly seventy-five degrees above him", COMPOSITION_RULES).includes("angle-adjective"));
});

/* ---------------------------------------------------------------- shape -- */

test("empty text yields nothing, and the rule sets are asymmetric on purpose", () => {
  assert.deepEqual(applyAdvisories("", MOTION_PROMPT_RULES), []);
  assert.deepEqual(applyAdvisories("   ", COMPOSITION_RULES), []);
  /*
   * A tripod is fatal in a motion prompt and meaningless in a composition; a
   * reflection-of is a composition problem and not a motion one. Collapsing the
   * two sets would be the same mistake motion-prompt-policy.ts warns about for
   * names, where one stage WANTS the word the other cannot afford.
   */
  const motion = new Set(MOTION_PROMPT_RULES.map((r) => r.code));
  const composition = new Set(COMPOSITION_RULES.map((r) => r.code));
  assert.ok(motion.has("camera-equipment") && !composition.has("camera-equipment"));
  assert.ok(composition.has("transformed-copy") && !motion.has("transformed-copy"));
  assert.ok(motion.has("negation") && composition.has("negation"));
});

test("a finding quotes the text it matched, so a false positive is dismissable at a glance", () => {
  const [advisory] = applyAdvisories("Locked-off tripod shot.", MOTION_PROMPT_RULES);
  assert.equal(advisory.code, "camera-equipment");
  assert.equal(advisory.match.toLowerCase(), "tripod");
  assert.ok(advisory.message.length > 0);
});

test("the /g regexes do not leak lastIndex between calls", () => {
  /*
   * Module-level /g patterns carry lastIndex across exec() calls. Without the
   * reset in applyAdvisories, the SECOND identical call returns nothing and the
   * advisory silently stops working for everyone after the first user.
   */
  const once = codes("Locked-off tripod shot.", MOTION_PROMPT_RULES);
  const twice = codes("Locked-off tripod shot.", MOTION_PROMPT_RULES);
  assert.deepEqual(once, twice);
  assert.ok(twice.includes("camera-equipment"));
});

/* ------------------------------------------- the system's own lines -------- */

const { artistAuthoredInstruction } = await import("@/lib/projects/artist-still-direction");

test("the system's own composed lines are never linted", () => {
  /*
   * Caught the hour this shipped: `stillCompositionLine` emits "Use Image 1 for
   * the place…", which trips `reference-talk`, so the advisory would have
   * appeared on EVERY still direction ever previewed. An advisory that always
   * fires is one an artist learns to dismiss within a day, and it would have
   * taken the rules that matter down with it.
   *
   * The artist did not write these lines and cannot edit them from the panel.
   * Whether they carry their own risk is a separate measured question (§8k
   * found the IDENTITY lines doubled the defect rate; the PLACE line has never
   * been isolated) and belongs in a render, not a lint.
   */
  const composed = [
    "Use Image 1 for the place: keep its layout, light, and surfaces.",
    "Use Image 2 for the subject's identity and characteristic construction.",
    "Use Image 3 for subject 2's identity and characteristic construction.",
    "Retain the rendering treatment and appearance of Image 2.",
  ].join("\n\n");
  assert.equal(artistAuthoredInstruction(composed).trim(), "");
  assert.deepEqual(codes(artistAuthoredInstruction(composed), COMPOSITION_RULES), []);
});

test("but the artist's own words survive the strip and are still linted", () => {
  const composed = [
    "Use Image 1 for the place: keep its layout, light, and surfaces.",
    "A tight two-shot. His actual body is not in frame; only the reflection.",
  ].join("\n\n");
  const artist = artistAuthoredInstruction(composed);
  assert.match(artist, /tight two-shot/);
  assert.doesNotMatch(artist, /Use Image 1/);
  assert.ok(codes(artist, COMPOSITION_RULES).includes("negation"));
});

/* ------------------------------------------------- the two framing laws ---- */

test("a tight two-shot is flagged, and a deliberate close-up is not", () => {
  /*
   * §8ak: the "greenscreen" read is subject DISTANCE. Six arms varying lighting
   * moved it not at all; one arm that pulled the camera back killed it, because
   * the floor between the lens and the subjects is what puts them in the room.
   *
   * The must-NOT-fire half is the point of the rule. §8u's shot-size ladder is
   * proven 6 of 6 and an extreme close-up is a legitimate choice — an earlier
   * draft fired on "his head large in frame", which is a rung of that proven
   * ladder, and would have taught the artist to dismiss the advisory.
   */
  for (const fires of [
    "A tight two-shot of the pair against the brick.",
    "A close over-the-shoulder two-shot, the loft behind them.",
    "Their heads and shoulders fill the frame.",
    "Both heads and shoulders fill the top of frame.",
  ]) {
    assert.ok(codes(fires, COMPOSITION_RULES).includes("tight-two-shot"), fires);
  }
  for (const silent of [
    "A close-up of his face, his head large in frame.",
    "An extreme close-up: her eyes fill the frame.",
    "A two-shot, the pair from the waist up, the floor visible behind them.",
    "A medium shot of the two of them.",
  ]) {
    assert.ok(!codes(silent, COMPOSITION_RULES).includes("tight-two-shot"), silent);
  }
});

test("a face-to-face pair is flagged for profile, but an eyeline alone is not", () => {
  /*
   * §8y measured the profile penalty at -.265 like-for-like; §8al is the owner
   * rejecting a waist-up two-hander outright ("not bandwidth, it's off AF") that
   * an instrument had scored .289 — statistically beside its sibling, visibly in
   * a different class. The over-the-shoulder version of the same pair, seed and
   * loft held .614 because it put her at three-quarters.
   *
   * "They face each other" alone must stay silent: it is how every two-hander in
   * the product is written and the staging is only fatal when it also puts both
   * heads side-on. The lookahead is what separates them.
   */
  for (const fires of [
    "The two of them face each other in profile, the loft behind.",
    "They stand facing each other, seen from the side.",
    "The pair talk, both in full profile.",
    "Both seen from the side, the brick behind them.",
    // §8am: the dead fix. Measured .301 against the profile cell's .305, head
    // angle unmoved — and it is exactly what an artist writes after being told
    // about the row above, because the first draft of this rule's own message
    // advised it. A rule that flags the problem and not the failed remedy sends
    // the artist straight into a second render that cannot work.
    "They face each other, both turned three-quarters toward the lens.",
    "Both turned three-quarters, looking at each other across the loft.",
  ]) {
    assert.ok(codes(fires, COMPOSITION_RULES).includes("profile-pair"), fires);
  }
  for (const silent of [
    "She looks at him; he holds her eye.",
    // The two stagings that MEASURED: .743 side by side, .528 over-the-shoulder.
    "They stand side by side, both facing the lens, the loft behind them.",
    "An over-the-shoulder two-shot, her turned three-quarters toward camera.",
    "He stands in profile against the window.",
    "The pair face each other across the table, her shoulder to camera.",
  ]) {
    assert.ok(!codes(silent, COMPOSITION_RULES).includes("profile-pair"), silent);
  }
});


/* ------------------------------------- the camera belongs to the picker ---- */

test("a camera move typed into a subject-motion box is flagged, and subject motion is not", () => {
  /*
   * §8ao. The design assumes the picker wins because its sentence is appended
   * LAST. Measured on one keyframe and seed, carrying both a pull-back and a
   * push-in in the two orders: pull-back THEN push-in came out 0.28x — OUT,
   * with the last sentence losing outright. Both orders pulled back; neither
   * pushed in. Ordering is not a guard, so the artist needs telling here.
   */
  for (const fires of [
    "The camera pushes in slowly toward him.",
    "The view pulls back to reveal the hall.",
    "The camera tilts up to the ceiling as she speaks.",
    "A slow dolly in while she turns.",
    "The framing drifts sideways across the room.",
    "She turns, and the camera arcs around her.",
  ]) {
    assert.ok(codes(fires, SUBJECT_MOTION_RULES).includes("camera-elsewhere"), fires);
  }
  for (const silent of [
    "Her body gathers, stretches and dissolves.",
    "He shifts his weight and holds the look.",
    "She crosses frame left to right and stops at the open doorway.",
    "The curtain swings behind her as she passes.",
    "He rises from the chair and walks out of shot.",
  ]) {
    assert.ok(!codes(silent, SUBJECT_MOTION_RULES).includes("camera-elsewhere"), silent);
  }
});

test("the same camera sentence is NOT flagged where the motion prompt is the only box", () => {
  /*
   * The half that keeps this from being noise. On the shot card there is no
   * camera picker, so camera language is exactly what belongs in the motion
   * prompt — AGENTS.md's rule there is "write the move". A rule that fired on
   * both surfaces would be telling the artist to delete the one instruction the
   * shot needs.
   */
  const sentence = "The camera pushes in slowly toward him.";
  assert.ok(codes(sentence, SUBJECT_MOTION_RULES).includes("camera-elsewhere"));
  assert.ok(!codes(sentence, MOTION_PROMPT_RULES).includes("camera-elsewhere"));
  assert.ok(!codes(sentence, COMPOSITION_RULES).includes("camera-elsewhere"));
});
