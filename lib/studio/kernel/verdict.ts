/**
 * IS IT ANY GOOD — measurements turned into a judgement a person can act on.
 *
 * ## Why this exists
 *
 * The instruments have been running for months. Every clip carries an identity
 * score against the character's own reference, a self-similarity across its own
 * frames, a composition profile, and a motion profile. All of it lands in
 * `generation_receipt_events` and none of it has ever been shown to the producer,
 * who has instead been asked to judge takes by eye and then argue with a number
 * they had to query SQL to see.
 *
 * ## The rule that makes this trustworthy
 *
 * NO NUMBER MEANS ANYTHING WITHOUT A CONTROL. Every threshold below is a measured
 * control from this rig, not a preference:
 *
 *   - Two DIFFERENT people score 0.343. That is the floor; at or under it, the
 *     take is not the character.
 *   - The SAME prompt at a different seed scores 0.487. Between the floor and
 *     here is "plausibly them, not provably".
 *   - A good ten-second take decays 0.831 -> 0.486 WITHIN ITSELF. Within-take
 *     decay is normal and a tail delta under ~0.1 is noise.
 *
 * And the one that has caused the most wasted work: AN IDENTITY SCORE IS
 * UNINTERPRETABLE WHEN THE FACE IS TINY. Below roughly 0.15 of frame height the
 * face is under about fifty pixels and the number is measuring framing, not
 * identity. A 0.115 that read as a stranger was a 43-pixel face of the right
 * person. So composition is read FIRST, and when it disqualifies the reading this
 * module refuses to score rather than reporting a low one.
 *
 * Refusing to judge is a real verdict here, not a gap. The instrument itself
 * agrees: it writes `unjudgeableIsNull: true` and nulls the score rather than
 * guessing, and a surface that renders that null as "0.00 — failed" would be
 * lying about a take that may be perfect.
 */

/** Two different people, measured on this rig. At or under this is not them. */
export const STRANGER_FLOOR = 0.343;

/** Same prompt, different seed. Above this is a real match, not a coincidence. */
export const SAME_SEED_CONTROL = 0.487;

/**
 * Under this fraction of frame height, an identity score measures framing.
 *
 * KEPT AS THE FALLBACK, not the rule. It is correct only at the geometry it was
 * derived on — 960x544, where 0.15 of frame height is ~82px.
 */
export const JUDGEABLE_FACE_FRACTION = 0.15;

/**
 * The real constraint, in the unit that actually governs it.
 *
 * A face is judgeable when the embedder has enough PIXELS, not when it occupies
 * some proportion of the frame. Those were the same statement while one geometry
 * existed; they stopped being the same on 2026-08-25 when a second render budget
 * was added, and the difference immediately produced a wrong verdict.
 *
 * MEASURED, same shot, same framing, same prompt, only the geometry changed:
 *
 *   960x544   faceH 0.1296 = 70px   identity_anchor 0.1463  identity_self 0.1611
 *   1920x1088 faceH 0.0932 = 101px  identity_anchor 0.7181  identity_self 0.8298
 *
 * The FRACTION fell while the face got bigger, because the frame grew faster than
 * the subject did. By the fraction rule the second take is "below the floor and
 * uninterpretable" — and it scored the highest identity_anchor on record and was
 * confirmed by eye as the sharpest face this project has produced.
 *
 * 82 is 0.15 x 544: the same threshold the fraction encoded, expressed in the
 * unit that survives a geometry change.
 */
export const JUDGEABLE_FACE_PIXELS = 82;

/**
 * Face sizes at which a RENDER was measured to keep or lose the character —
 * PER RIG, because the two rigs measured incompatible numbers.
 *
 * Distinct from `JUDGEABLE_FACE_PIXELS`, and the distinction is the point. 82px
 * is where the INSTRUMENT starts producing a trustworthy number. These are where
 * the MODEL starts reproducing the person instead of substituting its own
 * generic face — a different question, and one whose answer is NOT universal:
 *
 *   rtx5090    101px  ->  0.7181     dgx-spark     98px  ->  0.321
 *
 * Nearly the same face size, opposite verdicts. A single global threshold would
 * have fired on the 5090 reading and called a 0.718 face a stranger. **Do not
 * collapse these into one constant.**
 *
 * They differ because face size is ONE of at least five variables, and the other
 * four moved between the two measurements (§8b of docs/MEASURED_REFERENCE.md
 * documents the first four; the fifth was added 2026-09-16):
 *
 *   1. FRAMING          - the one measured here
 *   2. LIGHTING         - the 5090's 101px/0.7181 was flat ambient light matching
 *                         the source artifact; its own 452px face scored LOWER
 *                         (0.5501) under raking firelight
 *   3. HEAD POSE        - a frontal-to-profile turn craters any embedding
 *   4. OCCLUSION        - an arm across the face measures a normal face width
 *   5. DISTINCTIVENESS  - renders at a small face all land on the same generic
 *                         facial proportion, and each character moves almost
 *                         exactly its own distance from that shape, so the
 *                         identity lost is proportional to how unusual the
 *                         character's face is. An ordinary-featured subject
 *                         clears a wide shot and teaches you nothing.
 *
 * So treat a rig's pair as "the sizes THIS rig has measured, under the lighting
 * and subject it measured them on", never as a law. Between a rig's two numbers
 * is genuinely unmeasured, and `still-identity-legibility.ts` reports it as such
 * rather than inventing a midpoint.
 */
export interface IdentityFaceSizeEvidence {
  /** At or below this face height, a render was measured to lose the character. */
  readonly lostAtOrBelow: number;
  /** At or above this face height, a render was measured to keep it. */
  readonly preservedAtOrAbove: number;
  /** Named so a message can say where its numbers came from. */
  readonly provenance: string;
}

/**
 * Keyed by `FirstPartyProfileId`, typed as string to keep this kernel free of a
 * hardware dependency. An unknown profile has no evidence and says nothing.
 */
export const IDENTITY_FACE_SIZE_EVIDENCE: Readonly<Record<string, IdentityFaceSizeEvidence>> =
  Object.freeze({
    /*
     * 2026-08-25, shot 1b, framing the only variable, Qwen-conditioned keyframe
     * into the two-stage lane. 70px scored 0.1463; 101px scored 0.7181 on a
     * nearly-static take under flat ambient light.
     */
    rtx5090: Object.freeze({
      lostAtOrBelow: 70,
      preservedAtOrAbove: 101,
      provenance: "measured on the 5090, 2026-08-25, flat ambient light",
    }),
    /*
     * 2026-09-16, one character, one plate, klein stills, the framing sentence
     * the only variable (docs/MEASURED_REFERENCE.md §8c):
     *   full body 98px 0.321 (below the stranger floor) | mid-thigh 200px 0.490
     *   waist 245px 0.456 | chest 260px 0.560
     * n=1 character, and that character is deliberately a distinctive face —
     * the hardest case, so these numbers are conservative, not typical.
     */
    "dgx-spark": Object.freeze({
      lostAtOrBelow: 98,
      preservedAtOrAbove: 200,
      provenance: "measured on the DGX Spark, 2026-09-16, klein stills, one distinctive face",
    }),
  });

/** Tail movement smaller than this is noise, not drift. */
export const NOISE_BAND = 0.1;

export type VerdictLevel = "good" | "watch" | "bad" | "unjudgeable" | "unmeasured";

export interface VerdictLine {
  /** What was judged, in producer language. */
  label: string;
  level: VerdictLevel;
  /** The reading, already formatted. Null when nothing was measured. */
  reading: string | null;
  /** Why this level — always naming the control it was compared against. */
  because: string;
}

export interface TakeVerdict {
  /** The headline, for a list where only one line fits. */
  level: VerdictLevel;
  headline: string;
  lines: readonly VerdictLine[];
}

/** The measurement shape this reads. All fields optional — receipts vary by lane. */
export interface TakeMeasurements {
  /** Similarity to the character's own reference, last judged frame. */
  identityAnchorLast?: number | null;
  /**
   * The same comparison at the take's FIRST frame.
   *
   * Carried because the last frame alone cannot tell "this became somebody
   * else" from "this person turned their head". Measured 2026-08-25 on a shot
   * directed to turn: anchorFirst 0.9456, anchorLast 0.0317, and the final frame
   * is unmistakably the right man in profile. A face embedding compares terribly
   * across a frontal-to-profile turn, and the instrument scored that profile
   * rather than declining to.
   */
  identityAnchorFirst?: number | null;
  /** Similarity of the take to itself, first frame against last. */
  identitySelf?: number | null;
  /** Median face height as a fraction of frame height. */
  medianFaceHeightFrac?: number | null;
  /**
   * Rendered frame height in pixels, when known.
   *
   * Optional because takes recorded before a second geometry existed did not need
   * it — at 960x544 the fraction and pixel rules agree. Supply it and the verdict
   * uses pixels, which is what actually governs whether a face can be embedded.
   */
  frameHeight?: number | null;
  /** Mean frame-to-frame difference. */
  motionMean?: number | null;
  /** Seconds of the take with no measurable movement. */
  deadSeconds?: number | null;
  /** Whether this take was expected to contain a cast member at all. */
  expectsCast?: boolean;
}

function faceLine(
  frac: number | null | undefined,
  frameHeight?: number | null,
): VerdictLine {
  if (frac == null) {
    return {
      label: "Framing",
      level: "unmeasured",
      reading: null,
      because: "No composition profile was recorded for this take.",
    };
  }
  /*
   * Pixels when the geometry is known, the fraction when it is not.
   *
   * The fallback is not laziness: every take recorded before 2026-08-25 was
   * rendered at 960x544, where the two rules agree by construction. A stored
   * measurement with no height is one of those, and re-judging it by a rule it
   * was never measured under would rewrite history rather than read it.
   */
  const pixels = frameHeight && frameHeight > 0 ? frac * frameHeight : null;
  const reading = pixels
    ? `${Math.round(pixels)}px tall (${(frac * 100).toFixed(1)}% of frame)`
    : `${(frac * 100).toFixed(1)}% of frame height`;
  const judgeable = pixels
    ? pixels >= JUDGEABLE_FACE_PIXELS
    : frac >= JUDGEABLE_FACE_FRACTION;
  if (judgeable) {
    return {
      label: "Framing",
      level: "good",
      reading,
      because: "The face is large enough for an identity reading to mean something.",
    };
  }
  return {
    label: "Framing",
    level: "unjudgeable",
    reading,
    because:
      "Under 15% of frame height the face is roughly fifty pixels, and an identity score would be measuring framing rather than the person. This is normal for a wide establishing shot.",
  };
}

function identityLine(
  anchor: number | null | undefined,
  judgeable: boolean,
  anchorFirst?: number | null,
): VerdictLine {
  if (!judgeable) {
    return {
      label: "Identity",
      level: "unjudgeable",
      reading: null,
      because:
        "Not scored, because the face is too small to judge. Cut to a closer shot if you need to prove it is them.",
    };
  }
  if (anchor == null) {
    return {
      label: "Identity",
      level: "unjudgeable",
      reading: null,
      because:
        "The instrument found no frontal face to compare, usually a profile or a turn away. It declines to guess rather than scoring a miss.",
    };
  }
  const reading = anchor.toFixed(3);
  if (anchor <= STRANGER_FLOOR) {
    /*
     * A take that OPENED as the right person did not settle on somebody else.
     *
     * The opening frame is the bound one: on the conditioned lane it is the
     * keyframe the producer approved, so a high `anchorFirst` proves identity
     * reached the take. When that collapses by the end, the honest reading is
     * that something changed WITHIN the take -- and a head turn, a profile or a
     * hard light change all do this to a face embedding without the person
     * changing at all.
     *
     * Measured 2026-08-25 on a shot whose own motion prompt said "He turns his
     * head slowly toward the window and holds the look": anchorFirst 0.9456,
     * anchorLast 0.0317. The final frame is the right man in profile. Calling
     * that "somebody else" sends a producer to reshoot a take that did exactly
     * what they directed, which is worse than saying nothing.
     *
     * So it stays a WATCH, and it names the two things it cannot tell apart.
     * There is no pose measurement to gate on; when there is, this becomes a
     * real distinction rather than a caution.
     */
    if (anchorFirst != null && anchorFirst >= SAME_SEED_CONTROL) {
      return {
        label: "Identity",
        level: "watch",
        reading,
        because: `Opened at ${anchorFirst.toFixed(3)} and ended at ${reading}. Identity was bound at the first frame, so this is drift WITHIN the take -- or a head turn, a profile, or a light change, which read the same to the instrument. Watch the last second before reshooting.`,
      };
    }
    return {
      label: "Identity",
      level: "bad",
      reading,
      because: `At or below the ${STRANGER_FLOOR} two-different-people floor, and it never opened above it. This take settled on somebody else.`,
    };
  }
  if (anchor < SAME_SEED_CONTROL) {
    return {
      label: "Identity",
      level: "watch",
      reading,
      because: `Above the ${STRANGER_FLOOR} stranger floor but below the ${SAME_SEED_CONTROL} same-seed control: plausibly them, not provably.`,
    };
  }
  return {
    label: "Identity",
    level: "good",
    reading,
    because: `Clears both controls: the ${STRANGER_FLOOR} stranger floor and the ${SAME_SEED_CONTROL} same-seed line.`,
  };
}

function motionLine(mean: number | null | undefined, dead: number | null | undefined): VerdictLine {
  if (mean == null) {
    return { label: "Motion", level: "unmeasured", reading: null, because: "No motion profile recorded." };
  }
  const reading = dead != null ? `${mean.toFixed(2)} · ${dead}s still` : mean.toFixed(2);
  if (dead != null && dead > 0) {
    return {
      label: "Motion",
      level: "watch",
      reading,
      because: "Part of the take has no measurable movement. Check for a frozen tail.",
    };
  }
  if (mean < 0.5) {
    return {
      label: "Motion",
      level: "watch",
      reading,
      because: "Very little movement across the take, close to a still.",
    };
  }
  return { label: "Motion", level: "good", reading, because: "Continuous movement, nothing frozen." };
}

const RANK: Record<VerdictLevel, number> = {
  bad: 0,
  watch: 1,
  unjudgeable: 2,
  unmeasured: 3,
  good: 4,
};

/**
 * Read a take.
 *
 * Composition is evaluated FIRST and gates the identity reading, which is the
 * whole discipline this module encodes. The headline takes the worst line that
 * is a real problem — `unjudgeable` never becomes the headline on its own,
 * because "we could not judge this" is information, not a fault.
 */
export function readTake(m: TakeMeasurements): TakeVerdict {
  const face = faceLine(m.medianFaceHeightFrac, m.frameHeight);
  const judgeable = face.level === "good";
  const lines: VerdictLine[] = [];

  if (m.expectsCast !== false) {
    lines.push(identityLine(m.identityAnchorLast, judgeable, m.identityAnchorFirst));
    lines.push(face);
  }
  lines.push(motionLine(m.motionMean, m.deadSeconds));

  const problems = lines.filter((l) => l.level === "bad" || l.level === "watch");
  const worst = problems.sort((a, b) => RANK[a.level] - RANK[b.level])[0];

  if (worst?.level === "bad") {
    return { level: "bad", headline: `${worst.label} failed: reshoot`, lines };
  }
  if (worst?.level === "watch") {
    return { level: "watch", headline: `${worst.label} needs your eyes`, lines };
  }
  if (lines.every((l) => l.level === "unmeasured")) {
    return { level: "unmeasured", headline: "Not measured", lines };
  }
  if (lines.some((l) => l.level === "unjudgeable")) {
    return { level: "unjudgeable", headline: "Nothing wrong found; identity not judgeable", lines };
  }
  return { level: "good", headline: "Clears every control", lines };
}

/**
 * Is a change between two takes real, or noise?
 *
 * Exists because the same delta has been read as a regression more than once on
 * this project. Within-take decay is normal and a tail delta under the noise band
 * means nothing at all.
 */
export function isRealChange(before: number, after: number): boolean {
  return Math.abs(after - before) >= NOISE_BAND;
}
