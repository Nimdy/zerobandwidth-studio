/**
 * THE R&D REGISTER — what this rig has learned about its models, and what each
 * lesson became.
 *
 * ## Why this is not a benchmark, a prompt registry, or an experiment tracker
 *
 * Those exist and are good at what they do. MLflow's prompt registry, Langfuse,
 * PromptLayer and Braintrust version prompts and track cost, latency and a
 * score. VBench and the arena leaderboards rank models against each other. All
 * of them answer **"which prompt version is in production and what did it
 * cost?"**
 *
 * This answers a different question: **"what does this model actually do, how do
 * we know, and which control did that become?"**
 *
 * The difference that matters is the last clause. A finding here is not filed
 * when it is written down — it is filed when it changes what an artist can
 * click. "Locked-off tripod shot draws a tripod" became a linter rule; that rule
 * then caught a false positive in the shipped camera presets; the presets were
 * rewritten to name movements rather than machines. A registry that only
 * recorded the first step would have left the other three undone.
 *
 * ## Three things this records that no tracker found in the 2026 survey does
 *
 * 1. **INVALID experiments, as first-class rows.** On 2026-09-20 four runs could
 *    not answer their own question — a size the clip could not fit, a colour
 *    negative on a keyframe that supplied the colour, a colour-restoration
 *    effect handed a colourful plate, and a framing control that failed to
 *    establish the framing. Knowing WHY a test could not speak is worth more
 *    than its output, and every tool surveyed would have recorded those four as
 *    results.
 *
 * 2. **SUPERSEDED findings, kept visible.** "The model will not go below eye
 *    level" was recorded in the morning and killed by lunchtime. The old row
 *    stays, marked, pointing at the one that replaced it — because the next
 *    person to read a confident sentence deserves to know it has been wrong
 *    before.
 *
 * 3. **The instrument, and whether it was ever checked.** Five measurement
 *    instruments were built on 2026-09-20 and four lied at least once. A number
 *    whose instrument has never been checked against the picture it measures is
 *    a hypothesis, and this register says which is which.
 *
 * ## The rule for adding a row
 *
 * Nothing enters this file that has not been RENDERED AND LOOKED AT. Every
 * `evidence` entry names the cells it came from so the claim can be re-opened,
 * and `judgedBy` says whether a human looked or only an instrument did. A row
 * with `verdict: "proven"` and no `becameControl` is an admission that the
 * finding has not been cashed in yet, which is useful on its own.
 */

export type FindingVerdict =
  /** Rendered, looked at, repeatable. Safe to build on. */
  | "proven"
  /** Rendered and looked at; the thing asked for did not happen. */
  | "refuted"
  /** Ran cleanly, but the result cannot settle the question. */
  | "inconclusive"
  /** The experiment could not answer its own question. The design was wrong. */
  | "invalid"
  /** Was believed, later overturned. Kept for the record. */
  | "superseded";

export type FindingArea =
  | "camera"
  /**
   * SUBJECT motion, not camera motion: how fast the thing in frame moves, and
   * whether a requested amount of it arrives. Separate from "camera" on
   * purpose — the speed lane's finding (8bk) is about the action's rate while
   * the camera sits still, and filing it under "camera" would hide it from the
   * next person reading the camera rows for camera behaviour.
   */
  | "motion"
  | "framing"
  | "identity"
  | "language"
  | "effects"
  | "graph"
  | "process";

export interface FindingEvidence {
  /** The cells this rests on, by their run labels. */
  readonly cells: readonly string[];
  /** What differed between them — the whole point of a controlled run. */
  readonly varied: string;
  /** What was held identical, which is what makes the above attributable. */
  readonly held: string;
  /** The numbers, if any, in the artist's terms rather than the instrument's. */
  readonly measured?: string;
  /** Did a person look, or only an instrument? */
  /**
   * Who or what settled it.
   *
   * `artist` the owner judged the picture. `looked` I opened the picture.
   * `instrument-only` a number decided and NOBODY looked \u2014 which is banned on
   * a `proven` row, because that is precisely the 2026-09-17 mistake.
   *
   * `code` is the one claim where "open the picture" does not apply: the finding
   * is about the SOURCE \u2014 a registry with no picker, a default emitting the
   * wrong string \u2014 and is settled by reading the code and the git history. It
   * is NOT an escape hatch from looking: a row claiming anything about what a
   * render LOOKS like may never use it, which is why the guard also requires a
   * `code` row to cite file paths in `cells`.
   */
  readonly judgedBy: "artist" | "looked" | "instrument-only" | "code";
  /** The instrument used, and whether it was validated against known answers. */
  readonly instrument?: { readonly name: string; readonly validated: boolean };
}

export interface Finding {
  readonly id: string;
  readonly area: FindingArea;
  readonly verdict: FindingVerdict;
  /** One line, in the artist's language. The claim itself, not a topic. */
  readonly claim: string;
  /** What was being asked. A row whose question is vague was a bad experiment. */
  readonly question: string;
  readonly evidence: FindingEvidence;
  /** ISO date the evidence was gathered. */
  readonly on: string;
  /** What shipped because of this. Absent means the finding is not cashed in. */
  readonly becameControl?: string;
  /** Where the long-form record lives. */
  readonly reference?: string;
  /** For `invalid`: why the run could not answer its own question. */
  readonly invalidBecause?: string;
  /** For `superseded`: the id that replaced it, and what changed. */
  readonly supersededBy?: string;
  /** Anything a reader would otherwise have to rediscover. */
  readonly caveat?: string;
}

const D = "2026-09-20";

export const RND_FINDINGS: readonly Finding[] = Object.freeze([
  /* ---------------------------------------------------------- language -- */
  {
    id: "image-numbers-motion-english",
    area: "language",
    verdict: "proven",
    claim: "Describe the IMAGE with numbers. Describe the MOTION in ordinary camera English.",
    question: "Do physical quantities work better than adjectives, as the owner's storyboard bible writes them?",
    on: D,
    evidence: {
      cells: ["h03-canted-20deg", "h13-push-15pct", "h14-orbit-270", "h15-handheld-1mm", "h16-whip-pullback"],
      varied: "Only the wording: a quantity versus an adjective, and a frame property versus a path over time.",
      held: "Composition, seed 70707, location, reference, package.",
      measured:
        "Frame property: 'tilted hard to one side' gave 0 degrees, 'rotated twenty degrees clockwise' gave 16.2. Path: 'fifteen percent', 'two-hundred-and-seventy degrees' and 'zero point four hertz' gave 1.78x, 1.74x and 1.84x — one identical default from three different asks. Plain English gave the crane it described.",
      judgedBy: "looked",
      instrument: { name: "vertical-structure deviation (Hough)", validated: true },
    },
    becameControl: "docs/LTX_CONTROL_VOCABULARY.md section 0; the camera presets now bind English, never notation.",
    reference: "MEASURED_REFERENCE 8af, 8aa",
    caveat:
      "Three numeric motion asks produced the same result because none was parsed — not approximated, ignored. A number in a motion prompt costs the framing rather than the precision.",
  },
  {
    id: "negation-injects",
    area: "language",
    verdict: "proven",
    claim: "A negation adds the word it meant to remove.",
    question: "Does writing 'no hands' or 'not in frame' exclude anything at cfg 1?",
    on: D,
    evidence: {
      cells: ["h08-reflection-only", "h11-ots-profile-pair", "neg-spike/control", "neg-spike/negative"],
      varied: "A negative bound into the graph's negative text encode, versus left empty.",
      held: "Seed 4242, start image, positive prompt, size — the rest byte-identical.",
      measured:
        "0.0 mean absolute pixel difference at every sampled frame. 'His actual body is not in frame' rendered the body; 'neither looking at the other' rendered them looking at each other.",
      judgedBy: "looked",
      instrument: { name: "frame-aligned pixel difference", validated: true },
    },
    becameControl: "prompt-advisories rule `negation`, shown under the prompt box as you type.",
    reference: "MEASURED_REFERENCE 8w, 8ad",
    caveat:
      "A negation is harmless beside a positive framing that already excludes the thing, and fatal when it is the only exclusion.",
  },
  {
    id: "equipment-noun-renders",
    area: "language",
    verdict: "proven",
    claim: "Name camera equipment and the equipment gets drawn.",
    question: "Why did two empty-room shots contain a camera tripod?",
    on: D,
    evidence: {
      cells: ["01-sig-empty", "04-cor-empty"],
      varied: "Nothing deliberately — every motion prompt in the film opened 'Locked-off tripod shot.'",
      held: "The phrase was constant across all twenty-two shots; only the empty rooms had no other subject.",
      measured: "A literal camera on a tripod, centre frame, in both empty rooms.",
      judgedBy: "artist",
    },
    becameControl:
      "prompt-advisories rule `camera-equipment`; the shipped camera presets were rewritten to name movements, not machines.",
    reference: "MEASURED_REFERENCE 8t",
    caveat: "With no character present the equipment noun becomes the subject. dolly, crane and drone are the same class of word.",
  },
  {
    id: "wardrobe-steals-modifier",
    area: "language",
    verdict: "proven",
    claim: "A participle after a wardrobe list attaches to the last garment, not your subject.",
    question: "Why did an extreme close-up of a hand return a hand holding boots?",
    on: D,
    evidence: {
      cells: ["h06-ecu-hand-chain"],
      varied: "Nothing — the character string was interpolated into a body-part close-up.",
      held: "Location, seed, reference.",
      measured:
        "'...dark jeans and black leather boots hanging at his side' — 'boots hanging at his side' is a valid parse, and boots arrived. The hand itself was anatomically correct.",
      judgedBy: "looked",
    },
    becameControl: "prompt-advisories rule `wardrobe-modifier`, run against the COMPOSED instruction.",
    reference: "MEASURED_REFERENCE 8ab",
    caveat: "Invisible in a template, because the character string is a variable until composition. In a close-up of a part, name the part and stop.",
  },
  {
    id: "transformed-copy-adds-figure",
    area: "language",
    verdict: "proven",
    claim: "Naming a reflection or silhouette OF the subject renders a second figure.",
    question: "Why did a reflection shot contain three depictions of one man?",
    on: D,
    evidence: {
      cells: ["h08-reflection-only"],
      varied: "Nothing — the instruction named an upside-down reflection and excluded the body by sentence.",
      held: "Location, seed, reference, cast.",
      measured:
        "The man standing, his reflection in the road, AND a disembodied pair of legs hanging from the ceiling, through every frame of the clip.",
      judgedBy: "artist",
    },
    becameControl: "prompt-advisories rule `transformed-copy`.",
    reference: "MEASURED_REFERENCE 8ag",
    caveat: "The model ADDS; it does not TRANSFORM. Exclude by camera position, or invert the shot in the edit where it cannot go wrong.",
  },

  /* ------------------------------------------------------------ camera -- */
  {
    id: "eight-moves-execute",
    area: "camera",
    verdict: "proven",
    claim: "Eight named camera moves execute as a direction at chest-up framing; how far each travels is not controlled.",
    question: "Which camera moves does this model actually perform?",
    on: D,
    evidence: {
      cells: ["c02-push-in", "c03-pull-back", "c04-pan-left", "c05-tilt-up", "c06-arc-right", "c07-rise", "c09-handheld", "c10-track-past"],
      varied: "Only the motion sentence.",
      held: "One character, one location, seed 70707, one reference, chest-up framing.",
      measured: "Eight of ten executed, each confirmed on a four-frame contact strip rather than inferred from face width.",
      judgedBy: "artist",
    },
    becameControl: "The CAMERA_MOVES presets now bind these exact sentences.",
    reference: "MEASURED_REFERENCE 8v, 8v-ii, 8an",
    caveat:
      "Proven AT chest-up framing. A move proven in a medium shot is not thereby proven in a wide. CORRECTED 2026-11-23: this row said the moves \"execute reliably\". 8v-ii found three of the four graded moves overshoot until the subject leaves frame, and 8an found nine of eleven of the shipped menu's own phrases collapse into one pull-back from a house-framed opening; the direction is obeyed, the amount is not (move-magnitude-uncontrolled). The Director states the narrower findings, not this one.",
  },
  {
    id: "move-magnitude-uncontrolled",
    area: "camera",
    verdict: "proven",
    claim: "A move is obeyed as a direction and overshoots. Magnitude cannot be set in words.",
    question: "Can the amount of a camera move be controlled?",
    on: D,
    evidence: {
      cells: ["c04-pan-left", "c05-tilt-up", "c06-arc-right", "c10-track-past", "h13-push-15pct", "h14-orbit-270", "h15-handheld-1mm"],
      varied: "Unquantified wording versus quantified wording.",
      held: "Composition, seed, location, reference.",
      measured:
        "In five seconds pan ends on a pillar, tilt ends on bare ceiling, arc ends on the back of his head. 'Tilt up from his FEET to his FACE' honoured neither endpoint. Quantifying made it worse: three different numeric asks produced 1.78x, 1.74x, 1.84x.",
      judgedBy: "looked",
    },
    reference: "MEASURED_REFERENCE 8v-ii, 8af",
    caveat:
      "NOT cashed in. The remaining levers are a shorter clip or first-and-last-frame conditioning, which names the end framing as an image. That makes the camera control a DESTINATION control, and it is unbuilt.",
  },
  {
    id: "stillness-unavailable",
    area: "camera",
    verdict: "proven",
    claim: "No wording found reliably holds the camera still, handheld drift included.",
    question: "What wording holds a framing?",
    on: D,
    evidence: {
      cells: ["c01-hold", "c09-handheld", "g01-extreme-wide", "g02-full", "g03-cowboy", "g04-medium", "g05-close"],
      varied: "Only the keyframe framing, under one identical 'holds steady' motion sentence.",
      held: "Seed 70707, location, character, reference, motion text.",
      measured:
        "'The framing holds steady' held 5 of 12 in one film and 2 of 5 under full control, spanning 0.43x to 1.62x. 'Handheld camera, small constant drift, never leaving him' measured 0.97x with the framing preserved.",
      judgedBy: "looked",
      instrument: { name: "face width first frame to last", validated: true },
    },
    becameControl:
      "The Static preset, the guided panel's Static chip and the experiment baseline all now bind the handheld phrasing.",
    reference: "MEASURED_REFERENCE 8r, 8r-ii, 8af, 8ap",
    caveat:
      "Cinemagraph is a trained locked-off camera and has never been A/B'd against this. That test would move stillness into PROVEN. CORRECTED 2026-11-23: this row said \"Asking the camera to hold still does not work. Asking for handheld drift does.\" 8af measured the handheld phrase once at 0.97x; bound as the menu's static sway it drifted to 1.26x from the house opening and 1.10x from 8v's own (8an, 8ap), graded collapsed both times. The Director states this row, so it may not say more than those sections.",
  },
  /* Two Film findings behind film-panel@9 and @11 (wave 2, 2026-11-23): what a camera sentence does with someone in frame. */
  {
    id: "push-in-loses-person",
    area: "camera",
    verdict: "proven",
    claim: "A push-in toward a thing of the place loses the person in frame unless they stand on the line to it.",
    question: "With someone in frame, does a push-in toward a place's furniture keep them?",
    on: "2026-11-21",
    evidence: {
      cells: ["camera-ab-20261121: shots 1, 4, 5, 15, 17, 19, 2, 24, 30 at the shot's seed and 424242, arms orig, pull, her and none"],
      varied: "Only the camera sentence: the shot's own push-in toward a thing, a pull-back from it, a push-in toward her, or none.",
      held: "Each shot's own still, words, seed and geometry read off its clip's receipt (1920x1088, 5.6875 s), on the Lab adapter fork with Bandwidth's adapter d263604e at strength 1.",
      measured: "The push-in toward a thing kept her only where she stood on the line from the lens to it, 3 of 3; elsewhere it lost her 12 of 12. With no camera sentence she stayed in frame 15 of 15.",
      judgedBy: "looked",
    },
    becameControl: "film-panel@9 writes no push-in while anyone is in frame and records a note; film-panel@11 widens it to every camera sentence.",
    reference: "MEASURED_REFERENCE 8dd",
    caveat: "One film, one woman, one adapter lane, nine shots at two seeds (the walking shots at one), 5.7 s clips. Two people, an unnamed person and a held prop were not measured. The model's own drift still moves the view (8ap).",
  },
  {
    id: "pull-back-loses-person",
    area: "camera",
    verdict: "proven",
    claim: "A pull-back can lose the person in frame; with no camera sentence they stayed in frame 23 of 23.",
    question: "With someone in frame, does a pull-back keep them, as take 5's pull-backs suggested?",
    on: "2026-11-22",
    evidence: {
      cells: ["word-test-take6-20261122: clips 1, 8, 15 and 16 with and without the pull-back, at the shot's seed and 424242"],
      varied: "Only the pull-back sentence, one phrase out per arm.",
      held: "Take 6's exact words, package, inputs, size and seed, reproduced from receipts as Lab bases; her adapter d263604e at strength 1, from the shot's own still.",
      measured: "At 424242, a seed nobody picked, the pull-back lost her in 2 of 4 and left only the back of her head at the edge in a third; without it she stayed in frame 8 of 8. Take 6 bound 21 pull-backs with her in frame and 4 of them lost her.",
      judgedBy: "looked",
    },
    becameControl: "film-panel@11 writes no camera sentence of either kind while anyone is in frame and records a note.",
    reference: "MEASURED_REFERENCE 8dg, 8dd",
    caveat: "One film, one woman, one adapter lane, 5.7 s clips, two seeds. The four shots were picked for having failed in take 6, so only the 424242 cells are a fair count.",
  },
  {
    id: "rotation-ceiling",
    area: "camera",
    verdict: "proven",
    claim: "A small frame rotation lands; a large one is ignored entirely.",
    question: "How far can the frame be canted?",
    on: D,
    evidence: {
      cells: ["g09-canted", "h03-canted-20deg", "e01-canted-45", "e02-canted-90", "e03-inverted-180"],
      varied: "Only the requested rotation.",
      held: "Location, seed, character, reference.",
      measured: "20 degrees asked gave 16.2. Forty-five, ninety and one hundred and eighty all gave ZERO — the frame arriving perfectly level.",
      judgedBy: "looked",
      instrument: { name: "vertical-structure deviation (Hough)", validated: true },
    },
    reference: "MEASURED_REFERENCE 8aj",
    caveat: "A Dutch-angle control is viable and must be CAPPED. Where the ceiling sits between 20 and 45 degrees is one cheap row of cells.",
  },
  {
    id: "lens-distance-frames",
    area: "framing",
    verdict: "proven",
    claim: "Stating lens-to-subject distance sets the shot size by itself.",
    question: "Is there a second way to ask for a framing?",
    on: D,
    evidence: {
      cells: ["e06-wide-lens-bow", "h05-ecu-boot"],
      varied: "The instruction named a lens distance and never named a shot size.",
      held: "Location, seed, reference.",
      measured: "'An extreme wide-angle lens a hand's width from his face' returned a 330px face — the largest of the day outside the deliberate extreme-close rung.",
      judgedBy: "looked",
    },
    reference: "MEASURED_REFERENCE 8aj",
    caveat: "Distance to subject is a property of the image, which is where numbers land. Useful because it survives where shot-size words get traded away for camera position.",
  },
  {
    id: "angle-costs-framing",
    area: "camera",
    verdict: "inconclusive",
    claim: "Every achieved camera angle so far has cost the requested shot size.",
    question: "Can an angle and a framing be had together?",
    on: D,
    evidence: {
      cells: ["h03-canted-20deg", "h01b-lens-15cm-chestup", "h02b-birdseye-chestup"],
      varied: "The angle wording; the framing request was constant.",
      held: "Location, seed, character, reference, wrapper text byte-for-byte.",
      measured: "Tilt landed and face fell 181px to 81px. Lens low landed, 205px to 67px. Lens high landed, 186px to 79px.",
      judgedBy: "looked",
    },
    reference: "MEASURED_REFERENCE 8ah",
    caveat:
      "BLOCKS the angle control. An angle picker shipped on this evidence would silently override the framing picker beside it. A corrected test is queued.",
  },

  /* ---------------------------------------------------------- identity -- */
  {
    id: "identity-ladder",
    area: "identity",
    verdict: "proven",
    claim: "Identity rises with face size to a medium shot, then stops paying.",
    question: "How large must a face be to carry a character?",
    on: D,
    evidence: {
      cells: ["g01-extreme-wide", "g02-full", "g03-cowboy", "g04-medium", "g05-close", "g06-extreme-close"],
      varied: "Only the requested shot size.",
      held: "One character, one location, seed 70707, one reference each.",
      measured: "36px .177 · 103px .679 · 167px .797 · 205px .839 · 295px .897 · 409px .911. Doubling 205 to 409 gains .072; 103 to 205 gains .160.",
      judgedBy: "looked",
      instrument: { name: "insightface similarity to the bound source", validated: true },
    },
    becameControl: "Framing advice in LTX_CONTROL_VOCABULARY: frame to a medium and spend the rest on composition.",
    reference: "MEASURED_REFERENCE 8y",
  },
  {
    id: "profile-costs-identity",
    area: "identity",
    verdict: "proven",
    claim: "Turning the head costs more likeness than shrinking the face.",
    question: "Is a bigger face always better for identity?",
    on: D,
    evidence: {
      cells: ["g04-medium", "g10-profile", "g02-full"],
      varied: "Head angle at a nearly identical face size.",
      held: "Location, seed, character, reference.",
      measured: "Frontal 204px scored .839; profile 216px — slightly LARGER — scored .574. A frontal full shot at 103px (.679) beats a profile at 216px.",
      judgedBy: "looked",
    },
    becameControl: "Framing advice: when a shot loses likeness, turn the head toward the lens before moving the camera closer.",
    reference: "MEASURED_REFERENCE 8y",
  },
  {
    id: "face-protection",
    area: "identity",
    verdict: "proven",
    claim: "The model will not darken a face — but will darken a person whose face is out of frame.",
    question: "Why did three separate silhouette attempts come back lit?",
    on: D,
    evidence: {
      cells: ["g11-silhouette", "h04-two-stops-under", "h10-silhouette-door", "y01-obj-silhouette", "y02-back-silhouette", "y03-hand-silhouette"],
      varied: "Only the subject: a face in frame, versus an object, a back, a hand.",
      held: "Location, seed, backlight staging, reference.",
      measured:
        "All three face-forward attempts returned a face BRIGHTER than its frame. A person seen from directly behind rendered as a pure black silhouette, the deepest black of the set.",
      judgedBy: "looked",
    },
    becameControl: "Predictive guidance: every dark insert is available with the face out of frame — backs, hands, boots, doorways, reflections.",
    reference: "MEASURED_REFERENCE 8ac",
    caveat: "The only unavailable shot is a silhouette of someone facing the lens. Stage around it rather than abandoning the look.",
  },

  /* ----------------------------------------------------------- effects -- */
  {
    id: "effects-downscale",
    area: "effects",
    verdict: "proven",
    claim: "Every clip effect returns a smaller video than you gave it.",
    question: "What does applying an IC-LoRA effect cost?",
    on: D,
    evidence: {
      cells: ["clean-plate", "day-to-night", "colorization", "deblur", "decompression"],
      varied: "The effect and its requested size.",
      held: "The source clips were the film's own masters.",
      measured: "Four of five turned 1920x1088 into 960x544 or smaller. Asking for the master's size is what produced both refusals.",
      judgedBy: "looked",
    },
    becameControl: "LTX_CONTROL_VOCABULARY 7c: any UI offering these must say so, and must validate size against clip length before admission.",
    reference: "MEASURED_REFERENCE 8z",
    caveat: "The requested shortSide is the OUTPUT size, not a working size. On this hardware every effect is currently a downscale.",
  },
  {
    id: "clean-plate-works",
    area: "effects",
    verdict: "proven",
    claim: "clean-plate removes people and rebuilds what they were hiding.",
    question: "Do any of the seven IC-LoRA effects work here, none having ever been run?",
    on: D,
    evidence: {
      cells: ["clean-plate on 07-loft-two-med"],
      varied: "The effect, applied to a two-person shot.",
      held: "The source clip.",
      measured:
        "Both figures gone and the occluded geometry reconstructed — the full length of the worktable behind them, the wall, the floor. Frame-to-frame motion fell 8.23 to 1.68.",
      judgedBy: "looked",
    },
    becameControl: "Recorded as usable; also generates a location plate with nobody in it, from a shot that already exists.",
    reference: "MEASURED_REFERENCE 8z",
  },

  /* ------------------------------------------------------------- graph -- */
  {
    id: "negative-slot-dead",
    area: "graph",
    verdict: "proven",
    claim: "The negative prompt slot exists in the graph, is wired, and cannot do anything.",
    question: "Can we ship a negative-prompt control?",
    on: D,
    evidence: {
      cells: ["neg-spike/control", "neg-spike/negative"],
      varied: "A strong negative bound into node 1008, versus empty.",
      held: "Seed 4242, image, positive prompt, size.",
      measured: "0.0 mean absolute pixel difference at every sampled frame. Both guiders run cfg 1, where CFG collapses to the conditional prediction.",
      judgedBy: "looked",
      instrument: { name: "frame-aligned pixel difference", validated: true },
    },
    becameControl: "A roadmap item REMOVED: binding a slot to node 1008 would ship a dial that cannot move anything.",
    reference: "MEASURED_REFERENCE 8w, 8ai",
  },
  {
    id: "nag-alive-untested",
    area: "graph",
    verdict: "inconclusive",
    claim: "LTX2_NAG is installed, wires in, and changes the render — but has not been shown to negate anything.",
    question: "Is there any route to a working negative on this stack?",
    on: D,
    evidence: {
      cells: ["neg-spike/nag"],
      varied: "LTX2_NAG patching the model with the same negative text.",
      held: "Seed, image, prompt, size; node 1008 left empty.",
      measured: "2.663 rising to 12.337 mean pixel difference across five seconds — a real, compounding change on a node no local graph uses.",
      judgedBy: "looked",
    },
    reference: "MEASURED_REFERENCE 8ai",
    caveat:
      "The arm was badly designed: it negated 'orange light' on an image-to-video graph whose conditioning keyframe IS an orange underpass. A fair retest negates something the start frame does not supply — blur, deformed hands, watermark text.",
  },
  {
    id: "first-last-frame-works",
    area: "graph",
    verdict: "proven",
    claim: "First-and-last-frame conditioning works here, and invents the move between them.",
    question: "Can a clip be given a destination as well as a start?",
    on: D,
    evidence: {
      cells: ["spike-ltx-first-last-frame"],
      varied: "A guide at frame_idx -1 in addition to the usual frame 0.",
      held: "The pinned two-stage template otherwise unchanged.",
      measured: "Distance to the end guide fell 36.2 to 8.2 across the clip, and the result arcs from one over-the-shoulder to the reverse.",
      judgedBy: "looked",
    },
    becameControl:
      "CASHED 2026-09-22 (8bq). `ltx25-i2v-bridge` is a selectable motion capability on the DGX, and the end frame is the NEXT SHOT'S KEYFRAME resolved by `journeySuccessor` \u2014 the source 8at recorded as missing. Qualified through the PRODUCT path rather than a spike: shot selection, admission freezing, the hashed snapshot, the compiler and the receipt. 205px -> 629px against a 623px target, inside 1%, where the control given the identical start frame and identical words went 206 -> 209 (1.02x).",
    reference: "MEASURED_REFERENCE 8s, 8at, 8bq",
    caveat:
      "It specifies the end framing as an IMAGE, which is the one thing this model reads precisely. Qualified for ONE lane, one location, one endpoint pair, one seed, and as a PUSH IN \u2014 8at's spike also landed a pull-back (39px against 37px) but that has not been repeated through the product path. The owner's 2026-09-22 decision that the 5090 is out of scope is what unblocked shipping it; #172's both-machines rule had parked it on a condition that could never be met.",
  },

  /* ----------------------------------------------------------- invalid -- */
  {
    id: "invalid-angle-framing-take-one",
    area: "framing",
    verdict: "invalid",
    claim: "Whether an angle must cost the framing — unanswerable as run.",
    question: "Does a camera angle have to cost the requested shot size?",
    on: D,
    evidence: {
      cells: ["z00-framing-only", "z01-angle-first", "z02-framing-first", "z03-short-angle", "z04-framing-forced"],
      varied: "How the angle was expressed and where it sat in the sentence.",
      held: "Location, seed, character, reference.",
      measured: "The CONTROL returned a full-body wide at 72px on an instruction asking for chest-up.",
      judgedBy: "looked",
    },
    invalidBecause:
      "I invented new framing wording instead of reusing the ladder that measures 6 of 6. A control that cannot establish the framing cannot measure what an angle costs it. Re-running with the proven string.",
    reference: "MEASURED_REFERENCE 8aj",
    caveat:
      "It did show one thing, because all five shared the wording: leading with the framing beat leading with the angle 1.54x, and stating it twice beat it 1.75x.",
  },
  {
    id: "invalid-colorization-pairing",
    area: "effects",
    verdict: "invalid",
    claim: "Whether colorization works — untested.",
    question: "Does the COLORIZE effect re-grade a scene?",
    on: D,
    evidence: {
      cells: ["colorization on 15-und-empty"],
      varied: "The effect, applied to the orange underpass.",
      held: "The source clip.",
      measured: "Near-identical output; warmth rose when the instruction asked for cold blue-grey.",
      judgedBy: "looked",
    },
    invalidBecause:
      "COLORIZE restores colour to MONOCHROME footage and I gave it an already-colourful plate. 'Dominated by one hue' is not 'greyscale', so it had nothing to do. Needs a desaturated source.",
    reference: "MEASURED_REFERENCE 8z",
  },
  {
    id: "invalid-effect-size",
    area: "effects",
    verdict: "invalid",
    claim: "Whether water-simulation and the x2 upscaler work at their trained size — untested at that size.",
    question: "Do the remaining IC-LoRA effects run?",
    on: D,
    evidence: {
      cells: ["water-simulation @1088", "pixel-upscaler-x2 @1088"],
      varied: "The requested generation size.",
      held: "The source clips.",
      measured: "Refused before spending anything: 241 frames at 1088px fits 25 frames, too short to window.",
      judgedBy: "instrument-only",
    },
    invalidBecause:
      "I took 1088px from the model card and pointed it at a ten-second clip. Trained size and clip length interact, and the pairing has to be checked before admission.",
    reference: "MEASURED_REFERENCE 8z",
    caveat: "water-simulation re-ran clean at 544px and works. The upscaler is the awkward one: at a size small enough to fit, it upscales nothing that matters.",
  },

  /* -------------------------------------------------------- superseded -- */
  {
    id: "superseded-will-not-go-low",
    area: "camera",
    verdict: "superseded",
    claim: "The model will not go below eye level.",
    question: "Can the camera look up at a standing person?",
    on: D,
    evidence: {
      cells: ["g07-low-angle", "c08-low-rise"],
      varied: "Only the motion or composition wording.",
      held: "Location, seed, character.",
      measured: "'A low shot looking up at him' returned an eye-level medium; 'sink low and look up' made the camera RISE.",
      judgedBy: "looked",
    },
    supersededBy: "lens-distance-frames",
    reference: "MEASURED_REFERENCE 8u, 8v, 8ah",
    caveat:
      "Recorded in the morning as the hardest limit found and dead by lunchtime. It was measured on ADJECTIVES, and the adjective was the thing that failed: 'the lens fifteen centimetres above the wet asphalt' puts the camera on the road. A recorded limitation is a measurement of one configuration on one date.",
  },
  {
    id: "superseded-quantities-beat-adjectives",
    area: "language",
    verdict: "superseded",
    claim: "Write quantities, not adjectives.",
    question: "Does the storyboard bible's measurement style transfer wholesale?",
    on: D,
    evidence: {
      cells: ["h03-canted-20deg", "g09-canted"],
      varied: "A number versus an adjective, for a canted horizon.",
      held: "Framing, seed, location, character.",
      measured: "16.2 degrees against zero — a clean win, and generalised too far from one cell.",
      judgedBy: "looked",
    },
    supersededBy: "image-numbers-motion-english",
    reference: "MEASURED_REFERENCE 8aa, 8af",
    caveat:
      "Right about the IMAGE, wrong about the PATH. The camera-motion cells measured hours later showed three numeric asks collapsing to one identical default.",
  },

  {
    id: "instruction-discrimination",
    area: "process",
    verdict: "proven",
    claim:
      "Spread and obedience together separate three failures a benchmark scores identically: WORKS, MISREAD, and NOT PARSED.",
    question: "Which parts of this model's prompt space does it actually read, as opposed to obey?",
    on: D,
    evidence: {
      cells: [
        "g01-g06 shot size",
        "c02-c10 camera moves",
        "g07/g08/g09/g11 angle adjectives",
        "h13/h14/h15 numeric motion",
        "e01/e02/e03 large rotation",
        "h05/h07/h09/h12 inserts",
      ],
      varied: "Only the instruction, within each dimension.",
      held: "Seed, location, character, reference — so at a FIXED seed the sampler is deterministic and any difference in output IS the instruction's effect.",
      measured:
        "Mean pairwise output distance, indexed against shot size (the most reliable control here). Shot size 1.00 · moves 1.29 · inserts 1.53 · angle adjectives 1.11 · numeric motion 0.69 · large rotation 0.25. Crossed with whether the asked-for property actually moved: WORKS (3), MISREAD (2), NOT PARSED (1).",
      judgedBy: "looked",
      instrument: { name: "pairwise output spread x property obedience", validated: true },
    },
    becameControl: "scripts/rnd-instruction-discrimination.py, and the classification shown in the R&D lab.",
    reference: "MEASURED_REFERENCE 8af, 8aj",
    caveat:
      "SPREAD ALONE IS MISLEADING and the second axis is not optional. Raw spread rated the camera-angle adjectives as legible as shot size when three of the four failed: the model responded to those words and produced a different picture each time, just never the picture asked for. High spread with no obedience is a TRAINING problem; low spread is a VOCABULARY problem, where the words reach nothing at all. A leaderboard scores both as \"failed\".",
  },

  {
    id: "greenscreen-is-distance",
    area: "framing",
    verdict: "proven",
    claim: "\"Greenscreen\" is subject distance. Frame so the ground in front of them is visible.",
    question: "Why do tight shots of a character in a location look pasted on?",
    on: D,
    evidence: {
      cells: ["p00-tight-ots", "p01-waist-up", "p02-mid-thigh", "p03-full-foreground", "g04-medium", "g05-close", "h12-thru-foreground"],
      varied: "Only how deep into the room the subjects stand.",
      held: "Loft, cast, seed 424242, one shared window-light clause, wording otherwise identical.",
      measured:
        "194px reads pasted with brick behind and no ground anywhere; 109px is fixed the moment concrete floor runs toward the lens; 86px better; 47px integrated but the people are too small. The singles agree: 295px pasted, 205px standing in the place.",
      judgedBy: "artist",
    },
    becameControl:
      "The house framing rule in AGENTS.md and LTX_CONTROL_VOCABULARY section 0b: waist up or wider by default, a close-up a deliberate choice.",
    reference: "MEASURED_REFERENCE 8ak",
    caveat:
      "The owner diagnosed this; my six-arm A/B could not have found it, because every arm HELD the tight framing while varying lighting cues. It is also free — the identity ladder's knee is 205px, so going wider costs almost no likeness and buys the whole location. A two-hander lands wider than the same words give a single.",
  },

  {
    id: "blocking-beats-adjective",
    area: "framing",
    verdict: "proven",
    claim:
      "How a pair are TURNED is worth ~.45 of likeness at a fixed face size \u2014 and only a blocking change moves it. Asking for three-quarter heads does nothing.",
    question:
      "Is a 110px face bad because it is 110px, or because both people are in profile?",
    on: D,
    evidence: {
      cells: ["q00-face-to-face", "q01-three-quarter", "q02-both-to-camera", "q03-ots-at-depth"],
      varied: "Only how the two of them are turned.",
      held:
        "One loft, one pair, seed 424242, every cell pinned at p01's rejected face size (~110px), wording otherwise identical.",
      measured:
        "Bandwidth: face-to-face .305 (reproduces p01's .275); \"both turned three-quarters toward the lens, looking at each other\" .301 with the measured head angle UNMOVED; side by side facing the lens .743 at a slightly larger face; over-the-shoulder .528. Over the same ~110px neighbourhood the shot-size ladder moves identity by hundredths.",
      judgedBy: "looked",
      instrument: { name: "face_census.py yaw + per-face scoring against both anchors", validated: true },
    },
    becameControl:
      "The profile-pair advisory, rewritten the same hour: it now names the two measured stagings and ALSO fires on the three-quarter phrasing, because its own first draft advised it.",
    reference: "MEASURED_REFERENCE 8am",
    caveat:
      "The headline is the refutation, not the .45. q01 asked for exactly the fix section 8al proposed and this rule's own first message recommended, and it scored .301 against .305. Two people an arm's length apart looking at each other ARE in profile; the model honours the geometry over the adjective describing it. It also demotes section 8al: 110px is only uncanny when the head is turned away.",
  },

  {
    id: "largest-face-hides-a-pair",
    area: "process",
    verdict: "proven",
    claim:
      "Both face instruments take max(faces, key=area), so on a two-hander they can score the wrong person against the anchor \u2014 and did.",
    question: "Why could no instrument separate two cells the owner separated instantly?",
    on: D,
    evidence: {
      cells: ["p01-waist-up", "p02-mid-thigh", "q00-face-to-face", "q01-three-quarter"],
      varied: "Which face in the frame the instrument happened to pick.",
      held: "The images being measured.",
      measured:
        "face_box.py reported the woman on q00 at 99px and the man on q01 at 121px \u2014 read as a 22% gain from an instruction change, actually two different people. Re-measured per face, p01 is Bandwidth .275 beside Zero .523 in the SAME frame; the single number section 8al called unseparable was averaging over that split.",
      judgedBy: "looked",
      instrument: { name: "face_census.py, every face left to right", validated: true },
    },
    becameControl:
      "lib/qa/face_census.py, and the standing note that face_box/face_identity answer a single-subject question only.",
    reference: "MEASURED_REFERENCE 8am",
    caveat:
      "Neither original tool is wrong: largest-face is exactly right for cropping the one reference panel they were built for. The defect was pointing them at a pair. Which is the same class as the four lying instruments in the row below \u2014 an instrument that was never validated on the case it is being used for.",
  },

  {
    id: "proven-on-a-paraphrase",
    area: "process",
    verdict: "proven",
    claim:
      "The sentence that was measured and the sentence the product ships were never the same sentence \u2014 and the registry carrying the PROVEN marks has no picker at all.",
    question: "Does the shipped control text match the text that was actually measured?",
    on: D,
    evidence: {
      cells: [
        "presets.ts CAMERA_MOVES (no picker)",
        "shot-card.tsx:41 (imported, never referenced)",
        "project-keyframe-plain-policy.ts:214 (cameraMove BLOCKS the keyframe)",
        "storyboard-board-types.ts STORYBOARD_CAMERA_MOVES (the live one)",
      ],
      varied: "Nothing rendered \u2014 this is read off the code and the git history.",
      held: "The measurements themselves, which stand; only what they were claimed ABOUT changes.",
      measured:
        "\u00a78v's push-in cell read \"The view pushes steadily in toward his face, the pillars widening past the edges of frame\"; the entry marked PROVEN \u00a78v reads \"The camera pushes slowly in toward the subject.\" Different verb, different adverb, no ending clause, and \"The camera\" where the measured cell said \"The view\" \u2014 on the day \u00a78t recorded a camera noun becoming a drawn object. Separately: the picker for that registry was deleted 2026-08-21 (f3161f1c) and setting the field it wrote BLOCKS both keyframe lanes.",
      judgedBy: "code",
    },
    becameControl:
      "The header now states the registry is a validation vocabulary, not a control, and names STORYBOARD_CAMERA_MOVES as the live one; every mark reads \"direction proven \u00a78v; THESE WORDS unmeasured\".",
    reference: "presets.ts header, AGENTS.md claims failure class",
    caveat:
      "Committed by the person who wrote the claims rule down, eight hours later, in the file the rule is about. The measurement was real and the marks were applied to a paraphrase of it \u2014 which is exactly how a claims defect forms, since nobody is lying at any step.",
  },

  {
    id: "static-camera-shipped-the-dead-sentence",
    area: "language",
    verdict: "proven",
    claim:
      "Choosing \"Static camera\" compiled to \"The camera remains static.\" \u2014 the one wording measured not to work.",
    question: "What does the product actually submit when the artist asks for no camera movement?",
    on: D,
    evidence: {
      cells: [
        "prompt-authorship.ts:326 (motion)",
        "prompt-authorship.ts:341 (exactPrompt)",
        "scene-builder-vision.ts:461 (the VLM was told to write it)",
        "storyboard-board-types.ts static-sway / static-morph",
      ],
      varied: "Nothing rendered \u2014 the measurement already existed and the code had not caught up.",
      held: "\u00a78r's twenty-two clips and its controlled replication.",
      measured:
        "\"Holds its framing\" held 5 of 12 and drifted 0.43x to 1.62x in both directions; the replication held 2 of 5. HELD_FRAMING_PHRASE measured 0.97x. Three live paths still emitted or mandated the stillness wording after presets.ts had been moved off it.",
      judgedBy: "code",
    },
    becameControl:
      "All three now use the one shared HELD_FRAMING_PHRASE constant, with a regression asserting by identity AND negatively against the stillness vocabulary, break-tested.",
    reference: "MEASURED_REFERENCE 8r, 8v",
    caveat:
      "The measurement was eight hours old and had already changed the presets. What it had not changed was the guided compiler's DEFAULT, which is the path an artist hits by doing nothing \u2014 so the least deliberate choice got the worst sentence. Fixing a registry is not fixing the paths that never read it.",
  },

  {
    id: "menu-does-not-deliver-the-move",
    area: "camera",
    verdict: "refuted",
    claim:
      "Naming the destination in prose does NOT solve magnitude: nine of eleven shipped camera phrases collapsed into the same pull-back.",
    question:
      "Every live phrase names its ending. Does that buy what first-and-last-frame conditioning was supposed to?",
    on: D,
    evidence: {
      cells: [
        "n00-static (no camera sentence)", "n01-static-sway", "n02-push-in", "n03-descent-push-in",
        "n04-pull-back", "n05-crane-pull-back", "n06-pull-back-stops", "n07-lateral-tracking",
        "n08-tilt-up", "n09-crane-tilt-up", "n10-tilt-drift", "n11-micro-drift",
      ],
      varied: "Only the camera sentence, read off STORYBOARD_CAMERA_MOVES rather than retyped.",
      held:
        "One location, cast, seed and subject line, and an opening keyframe verified byte-identical in PIXELS across all twelve (max channel difference 0).",
      measured:
        "A SHORT pull-back that STOPS landed 0.21x, identical to the full pull-back. A SIDEWAYS track retreated straight backward with the tunnel symmetry intact. A TILT UP pulled back with the subject still fully in frame. \"Almost imperceptibly, ending almost where it began\" went chest-up to full figure at 0.42x. Only the push-in family executed, overshooting to a 376px close-up or past the top of the head. The control with NO camera sentence still moved 43%.",
      judgedBy: "looked",
      instrument: { name: "face_census.py on first, middle and last frames", validated: true },
    },
    reference: "MEASURED_REFERENCE 8an",
    caveat:
      "This REFUTES the fix, not the registry's grammar. It also confirms rather than retires AGENTS.md's prohibition on shipping these as controls. The disagreement with \u00a78v \u2014 which got eight of ten executing on this same location \u2014 is unresolved: \u00a78v used scene-specific wording AND a tighter opening, and \u00a78r-ii already measured one sentence spanning 0.43x-1.62x on framing alone. So the house framing rule and the camera menu may be in direct tension, each correct alone. Re-running these eleven phrases from \u00a78v's tight opening is the one test that separates wording from framing, and it has not been run.",
  },

  {
    id: "picker-does-not-win-by-being-last",
    area: "camera",
    verdict: "refuted",
    claim:
      "Appending the picker's camera sentence LAST does not make it authoritative \u2014 a push-in placed after a pull-back still pulled back.",
    question:
      "Can camera prompting in a description break the camera control the owner picked?",
    on: D,
    evidence: {
      cells: ["n02-push-in", "n04-pull-back", "n12-pull-then-push", "n13-push-then-pull"],
      varied: "Only whether a second camera sentence was present, and in which order.",
      held: "One keyframe (pixel-identical), seed, cast, location and subject line.",
      measured:
        "push-in alone 2.16x in; pull-back alone 0.21x out; pull-back THEN push-in 0.28x OUT with the last sentence losing outright; push-in THEN pull-back 0.21x out. Both strips opened: clean steady pull-backs, neither pushes in at any point.",
      judgedBy: "looked",
      instrument: { name: "face_census.py on first, middle and last frames", validated: true },
    },
    becameControl:
      "The camera-elsewhere advisory, in a new SUBJECT_MOTION_RULES set used only where a separate camera control owns the move \u2014 and deliberately NOT on the shot card, where camera language is what belongs in the motion box.",
    reference: "MEASURED_REFERENCE 8ao",
    caveat:
      "It does not separate \"pull-back beats push-in\" from \"two camera sentences are not parsed, so the model defaults\" \u2014 \u00a78an found that same pull-back under nine of eleven unparsed phrases, which makes the default the likelier reading. A conflict between two NON-default moves would separate them. The product answer is identical either way: ordering is not a guard, and composition order is the only mechanism currently attempting the owner's \"100% prevent\".",
  },

  {
    id: "wording-not-framing",
    area: "camera",
    verdict: "proven",
    claim:
      "The opening framing is innocent: the same phrases behave identically from both openings, so the generic registry WORDING is what fails.",
    question:
      "\u00a78an's phrases collapsed and \u00a78v's executed. Was it the wording or the opening frame?",
    on: D,
    evidence: {
      cells: ["t00-static", "t02-push-in", "t06-pull-back-stops", "t07-lateral-tracking", "t08-tilt-up", "t11-micro-drift"],
      varied: "Only the START IMAGE \u2014 174px house framing against 206px, \u00a78v's own opening.",
      held:
        "The motion prompts byte-identical to \u00a78an's, and a keyframe verified byte-identical in PIXELS to the one \u00a78v measured.",
      measured:
        "Eleven of twelve cells behave the same from both openings: lateral-tracking 0.18x/0.17x, tilt-up 0.22x/0.18x, pull-back-stops 0.21x/0.18x, micro-drift 0.42x/0.51x. The twelfth differs only in whether the face stayed above detection size. Opened: the tight arm's sideways track still retreats straight down the tunnel with the symmetry intact.",
      judgedBy: "looked",
      instrument: { name: "face_census.py on first, middle and last frames", validated: true },
    },
    becameControl:
      "The house framing rule (\u00a78ak) stands unqualified \u2014 the tension with the camera menu is ruled out \u2014 and lib/rnd/camera-examples.ts now carries both arms per option.",
    reference: "MEASURED_REFERENCE 8ap",
    caveat:
      "The result worth having is the one that did NOT happen: if framing had been the cause, \u00a78ak and the camera menu would each have been correct alone and in direct conflict, which is a product decision rather than a bug. Ruling that out is what the GPU hour bought. Also: the first grading pass asked only whether the face got bigger or smaller, scored a sideways track that retreated backwards as a SUCCESS, and reported 9 of 11 executing on data that says 3. A direction test cannot grade a move whose point is that the framing should not change.",
  },

  {
    id: "rotation-number-alone-does-nothing",
    area: "camera",
    verdict: "inconclusive",
    claim:
      "A rotation clause APPENDED as a trailing sentence does nothing at 20-40 degrees \u2014 while the same request written INSIDE the shot sentence rotates the frame 16 degrees.",
    question: "Where between 20 and 45 degrees does frame rotation stop responding?",
    on: D,
    evidence: {
      cells: ["r00-cant", "r20-cant", "r25-cant", "r30-cant", "r35-cant", "r40-cant"],
      varied: "Only the angle asked for.",
      held: "One location, cast, seed and composition.",
      measured:
        "-0.0, -0.0, -0.1, -0.0, -0.1, -0.1 degrees. Every cell perfectly level including twenty, which was meant to reproduce \u00a78aa's 16.2. Frames opened side by side and indistinguishable from the control.",
      judgedBy: "looked",
      instrument: { name: "frame_rotation.py, structure-tensor orientation", validated: true },
    },
    reference: "MEASURED_REFERENCE 8aq",
    caveat:
      "Filed INCONCLUSIVE because the question it set out to answer \u2014 which clause in \u00a78aa's cell carries the rotation \u2014 is still untouched: the three variants meant to isolate it, INCLUDING the one carrying both clauses, all came back level, so they never reproduced \u00a78aa at all. What IS settled is that \u00a78aa stands. Its own keyframes re-measured with the structure-tensor instrument give -15.7 degrees for h03 against the 16.2 recorded, and level for g09, e01 and e02 exactly as recorded \u2014 two independent instruments agreeing on four cells. The failure is my reconstruction: h03 carries the rotation INSIDE the sentence naming the shot, with two reinforcing clauses, where mine appends it as a trailing assertion after a longer composition. I treated those as the same instruction. Where a clause SITS may matter as much as what it says, which would be worth far more than the ceiling this run went looking for.",
  },

  {
    id: "negative-slot-dead-nag-works",
    area: "language",
    verdict: "proven",
    claim:
      "Filling the graph's negative slot changes NOTHING \u2014 pixel-identical output \u2014 while LTX2_NAG on the same text cuts the camera's default drift roughly in half.",
    question: "Is the negative channel real, and can LTX2_NAG make it real?",
    on: D,
    evidence: {
      cells: ["spike control", "spike negative (node 1008 filled)", "spike nag (LTX2_NAG)"],
      varied: "Only where the negative text went: nowhere, node 1008, or the NAG patch.",
      held: "One seed, start image, prompt, resolution and length; the prompt says nothing about the camera.",
      measured:
        "Control and negative are PIXEL-IDENTICAL \u2014 max channel difference 0, mean 0.000, on both first and last frames, and indistinguishable opened side by side. NAG differs substantially (mean 28.6 on the last frame) and moved the drift from 0.43x to 0.63x, where 1.00 is a held framing.",
      judgedBy: "looked",
      instrument: { name: "face_census.py endpoints plus a direct pixel diff", validated: true },
    },
    becameControl:
      "\u00a78w loses its UNMEASURED marker in AGENTS.md and keeps its conclusion: never ship a negative-prompt slot bound to node 1008.",
    reference: "MEASURED_REFERENCE 8ar, 8w",
    caveat:
      "NAG is the first thing found on this stack that reduces the camera's default drift at all \u2014 no wording does \u2014 but it is NOT a hold and must not be sold as one. It also changes the FIRST frame, which is supposed to be the conditioned start image, and shifts the grade: negative guidance without cfg acts on the whole sample rather than on the camera. And the control landed at 0.43x where \u00a78an measured 0.57x for a similar condition, because these arms run the raw template rather than the Cockpit budget; the three-arm comparison is internally controlled, the cross-run number is not.",
  },

  {
    id: "destination-must-name-the-room",
    area: "camera",
    verdict: "proven",
    claim:
      "A camera move's destination has to name things that are IN the scene. \"The view\" against \"The camera\" changes nothing; abstract against concrete changes everything.",
    question: "Which clause makes \u00a78v's camera sentences work and the registry's fail?",
    on: D,
    evidence: {
      cells: ["w0-8v-verbatim", "w1-shipped", "w2-view-noun", "w3-concrete-end"],
      varied: "Exactly one clause per cell, against the shipped sentence.",
      held: "\u00a78v's tight opening, one cast, seed, location and subject line; all four ask for a tilt up.",
      measured:
        "w1 and w2 differ by one word and came back 0.18x and 0.18x with the same +0.09 face displacement \u2014 the noun is inert. w0 and w3 both name the ceiling and the lamps and both produced a real upward camera move (0.66x, 0.75x). Two against two on a single clause. Strips opened: w1 and w2 are a tiny figure far down the tunnel; w0 and w3 drop low and look up with the ceiling filling the top of frame.",
      judgedBy: "looked",
      instrument: { name: "face_census.py width plus face-centre displacement", validated: true },
    },
    becameControl:
      "CASHED 2026-09-22, in two slices, AFTER it was replicated (8bo) rather than before. The four moves that take the frame off the subject publish a `destinationTemplate`; the panel carries a `cameraDestination`; the DP writes it, since it already reads sceneSetting and every sketchPrompt and a generic registry cannot name this room; and `validateStoryboardCameraDestination` REFUSES the shapes a render punished rather than scoring them. The registry's own copy was the hazard: tilt-up and crane-tilt-up SHIPPED the relational clause 8bo measured hallucinating, and lateral-tracking shipped a frame-self-reference. QUALIFIED BY RENDER 2026-09-22 (8bp): the shipped template reproduces the hand-written sentence at the same seed and keyframe \u2014 \"from him\" against \"from the subject\" is inert, both end on bare ceiling \u2014 and nothing hallucinated across two arms and three seeds, which was the bar the rewrite had to clear.",
    reference: "MEASURED_REFERENCE 8as, 8bo, 8bp",
    caveat:
      "The cost is architectural rather than a wording edit. A generic registry holds one sentence per move for every location and CANNOT name this room, so the camera sentence has to be composed per shot against the location \u2014 the Director has the scene and is the only thing positioned to do it. BUILT 2026-09-22. And the MECHANISM asserted by this row was OVERTURNED by its own replication (8bo): the abstract clause does not fall back on a default move, it is RENDERED as an object satisfying the relation \u2014 a man drawn standing in an aperture cut into the ceiling, at two seeds. The advice survived; the explanation did not. Note also that neither concrete cell is a pure tilt: the camera goes LOW and looks up rather than pivoting, so the destination is honoured and the mechanism is not. The analyser's own heuristic labelled both cells wrong and opening the strips overturned it \u2014 the third time in one night that a grader, not a render, was the thing at fault.",
  },

  {
    id: "magnitude-by-image",
    area: "camera",
    verdict: "proven",
    claim:
      "Camera magnitude IS controllable \u2014 by conditioning the last frame on an image. It was never controllable by language.",
    question:
      "\u00a78s has proposed first-and-last-frame conditioning for weeks. Does it work?",
    on: D,
    evidence: {
      cells: ["lastguide control", "lastguide to-wide", "lastguide to-close"],
      varied: "Only the image conditioned onto the LAST frame; no arm's prompt mentions the camera.",
      held: "One seed, start image, prompt, resolution and length.",
      measured:
        "Unguided drifts to 0.43x. Guided to a rendered WIDE it ends 39px against a 37px target; guided to a rendered CLOSE-UP it ends 363px against 376px. Both within 6%, in OPPOSITE directions, from one identical opening. Opened: the wide arm ends on a small figure far down the tunnel, the close arm on a face filling the frame.",
      judgedBy: "looked",
      instrument: { name: "face_census.py endpoints against the target frame's own face width", validated: true },
    },
    becameControl:
      "CASHED 2026-09-22 through first-last-frame-works (8bq): the bridge lane takes its end frame from the next shot's keyframe. CORRECTED 2026-11-23: this row still said \"Nothing yet\" after the bridge shipped.",
    reference: "MEASURED_REFERENCE 8at, 8s, 8bq",
    caveat:
      "Three costs, stated before anyone builds on it. The graph is NOT a drop-in: LTXVAddGuide appends the guide as latent frames tied to their encode resolution, and this template upscales between stages, so it needs LTXVCropGuides before the upscaler, a fresh guide for stage 2 and another crop before the decode \u2014 without them stage 2 refuses outright, which is how the first attempt failed. The product has nowhere to GET an end frame yet; the storyboard's drawn arrows are the obvious candidate, since \u00a78an just established that the arrow's current job of picking a generic sentence does not work. And it is one opening, one location, one cast, two targets.",
  },

  {
    id: "rotation-is-seed-luck",
    area: "process",
    verdict: "proven",
    claim:
      "Frame rotation is SEED-DEPENDENT: the same text rotates 16 degrees on one seed and does nothing on another \u2014 and two recorded findings were measured across a seed change without anyone noticing.",
    question: "Why did nine cells asking for a rotation all come back level?",
    on: D,
    evidence: {
      cells: ["y0-h03-own-seed", "y1-h03-my-seed", "h03-canted-20deg", "e01-canted-45", "e02-canted-90"],
      varied: "Only the seed. Both cells bind h03's exact stored instruction, read off the shot rather than retyped.",
      held: "The instruction, composition, location, cast and package.",
      measured:
        "y0 at seed 424242 reproduces \u00a78aa to the tenth of a degree (-15.7 against -15.7), so the pipeline is deterministic and the reconstruction faithful. y1 at seed 70707 is -1.4, level. Opened: one plainly canted, the other plainly not.",
      judgedBy: "looked",
      instrument: { name: "frame_rotation.py, structure-tensor orientation", validated: true },
    },
    becameControl:
      "A new rule in AGENTS.md: read the seed off the stored shot before comparing against a recorded result, and run a finding on two seeds before it becomes a UI control. \u00a78aj's ceiling was then re-run at both seeds and SURVIVES \u2014 forty-five degrees is level even on the seed that rotates twenty \u2014 so the honest description of the control needs both halves: a real ceiling below forty-five, and inside that range it fires on some seeds and not others.",
    reference: "MEASURED_REFERENCE 8au",
    caveat:
      "This refutes my OWN correction from an hour earlier, which blamed clause position \u2014 h03 writes the rotation inside the sentence naming the shot, mine appended it. Same text, different seed, opposite result; the hypothesis is dead. Worse, all nine cells I rendered to find a rotation ceiling and then to attribute the effect ran on the non-rotating seed, and \u00a78aj's ceiling has its one WORKING cell at 424242 and all three IGNORED cells at 70707. Nothing in this repo's practice catches it: the cells were internally controlled, the instrument validated, the frames opened, and the conclusion was still about the wrong variable \u2014 twice, because I built the second run on the first run's assumption instead of re-reading the source shots.",
  },

  {
    id: "items-are-a-reference-shelf",
    area: "process",
    verdict: "proven",
    claim:
      "Item generation works end to end, and items are DELIBERATELY not bindable to a shot \u2014 a prop is prompt words plus a picture the producer looks at.",
    question: "Does item generation work, and should items reach a shot?",
    on: D,
    evidence: {
      cells: [
        "POST /api/items then /api/items/[id]/render, a battered black guitar",
        "item-library.tsx header and empty state",
        "artist-still-direction.ts origin union",
        "scripts/trace-control-reachability.mjs",
      ],
      varied: "Nothing \u2014 one item created and rendered through the real routes.",
      held: "The shipped item recipe (z-image-turbo, ITEM_REFERENCE_RECIPE_ID).",
      measured:
        "Created and rendered first try: a correct 1024x1024 reference of exactly what was described. The still-direction parser rejects an `item` origin, and that is by design \u2014 #57 removed the id-based attachment surface on 2026-08-19, and item-library.tsx says so in its own header and empty state: \"a prop is prompt words now... nothing about them reaches a render by id\".",
      judgedBy: "looked",
    },
    becameControl:
      "The control tracer now classes `item` as a reference shelf rather than a gap, so it stops reporting a deliberate design as a defect.",
    reference: "trace:controls, #57, item-library.tsx",
    caveat:
      "I first filed this as a GAP and was about to recommend deleting the feature. It is working as designed and the UI already said so \u2014 reading the component before believing my own probe is what caught it. The archived CANVAS_V2_DESIGN does propose a real future consumer (Canvas-level IC-LoRA operations: \"relight this location\", \"remove the subject from this plate\"), which was never built; that is an opportunity, not a defect, and the doc is history rather than a plan.",
  },

  {
    id: "colorization-works-and-recolours-wardrobe",
    area: "language",
    verdict: "proven",
    claim:
      "Colorization works \u2014 saturation 21.6 to 170.7 on a genuinely monochrome source \u2014 and the colour words after COLORIZE steer the WARDROBE as well as the place.",
    question: "Does the colorization adapter fire, and what do its colour words control?",
    on: D,
    evidence: {
      cells: ["z00-mono-source", "z00-mono-source + ltx25-ic-lora-colorization"],
      varied: "Only whether the clip went through the adapter.",
      held: "One shot, seed 70707, short side 544, LoRA strength 1.2.",
      measured:
        "Mean HSV saturation 21.6 on the source and 170.7 after, a 7.9x increase, with identity, framing and background geometry held. The instruction asked for \"blue denim\" and the jacket came back BLUE on a character whose stored description is a BLACK denim jacket.",
      judgedBy: "looked",
    },
    becameControl:
      "MEASURED_REFERENCE 8av: name the colours of the PLACE and leave the wardrobe out of the sentence unless re-dressing the cast is the intent.",
    reference: "MEASURED_REFERENCE 8av",
    caveat:
      "The first run of this was VOID for a reason worth keeping: it was given the underpass plate, and \"restore natural colours\" to an already-colourful picture makes a pass and a failure identical. Two harness bugs then cost more than the render \u2014 an effect candidate carries `video` and `state` and never `clip`, so a completed run was reported as producing nothing; and a dry-run stub had written a 67-byte placeholder to the path the real run caches to, so the measurement read the stub.",
  },

  {
    id: "upscaler-offered-a-size-that-could-not-run",
    area: "process",
    verdict: "proven",
    claim:
      "pixel-upscaler-x2 offered short side 544, which crashes inside the model every time: the x2 rearrange needs an EVEN latent and 544/32 is 17.",
    question: "Do the seven clip effects work, and does every size they offer run?",
    on: D,
    evidence: {
      cells: ["pixel-upscaler-x2 @ 544 (crash)", "pixel-upscaler-x2 @ 704 (640s, completed)"],
      varied: "Only the requested short side.",
      held: "One clip, seed, LoRA strength and instruction.",
      measured:
        "At 544: \"Error while processing rearrange-reduction pattern ... Input tensor shape: torch.Size([1, 1024, 2, 17, 30])\". The x2 rearrange halves each spatial latent dimension so both must be even; LTX's grid is /32 and 544/32 = 17. 704/32 = 22 and completed in 640s, rendered to confirm rather than inferred.",
      judgedBy: "looked",
    },
    becameControl:
      "544 removed from that adapter alone, and tests/clip-effect-sizes.test.mjs refuses any offered size off the /32 grid or any odd latent on an adapter that halves it.",
    reference: "MEASURED_REFERENCE 8aw",
    caveat:
      "The producer's only signal was a crash several minutes into a render, beside two sizes that work. The other adapters keep 544 because they do not rearrange the latent \u2014 the constraint belongs to the x2 upscaler alone, so a blanket ban would have been the wrong fix.",
  },

  {
    id: "effects-need-a-source-that-needs-them",
    area: "process",
    verdict: "proven",
    claim:
      "Four of seven clip adapters are confirmed working; two runs are VOID for the same reason \u2014 a source that did not need the effect.",
    question: "Do the IC-LoRA clip effects fire on this rig?",
    on: D,
    evidence: {
      cells: ["colorization", "deblur", "clean-plate", "day-to-night", "decompression", "water-simulation"],
      varied: "One adapter per run, each on a source chosen to make its verdict legible.",
      held: "Seed 70707, LoRA strength 1.2, one instruction per adapter.",
      measured:
        "colorization saturation 21.6 to 170.7; deblur sharpness x1.49 and x1.57; clean-plate removes the man entirely, 0 faces in every sampled frame with the underpass intact; day-to-night luma x0.62 and x0.63. decompression read x0.65 \u2014 SOFTER \u2014 on a clean render with no artifacts to remove; water-simulation was pointed at a road that is already wet.",
      judgedBy: "looked",
      instrument: { name: "frame_sharpness.py and face_census.py, both validated", validated: true },
    },
    becameControl: "MEASURED_REFERENCE 8aw, one row per adapter with its source and its measure.",
    reference: "MEASURED_REFERENCE 8aw",
    caveat:
      "The two void arms are MY error, repeated inside the very run built to avoid it: pairing an adapter with a source that does not need it is what made the first colorization run unreadable, and I did it again for decompression and water. clean-plate is the strongest result and matters most \u2014 it is the adapter the archived Canvas design names for \"remove the subject from this plate\", so that operation is not speculative.",
  },

  {
    id: "clean-plate-negation-puts-people-back",
    area: "language",
    verdict: "proven",
    claim:
      "A clean plate asked for with \"no people\" comes back with a person in it; stated positively the same adapter, seed and plate come back empty.",
    question: "Do the IC-LoRA effects obey the negation physics measured on the clip lanes?",
    on: D,
    evidence: {
      cells: ["canvas clean-plate, negated wording", "canvas clean-plate, positive wording"],
      varied: "Only the phrasing of the instruction.",
      held: "One adapter, seed 70707, one plate, 9 frames, 20 seconds each.",
      measured:
        "\"completely empty, no people\" removed the near man and put a figure walking away down the tunnel. \"deserted: bare wet asphalt ... the lamps lighting an empty road\" came back genuinely empty. The face detector reported ZERO FACES on BOTH \u2014 the injected figure is a few pixels \u2014 so only opening the picture separated them.",
      judgedBy: "looked",
    },
    becameControl:
      "All three shipped drafts carrying a negation are stated positively, and tests/clip-effect-drafts-are-positive.test.mjs runs the SHIPPED drafts through the repo's own measured advisories.",
    reference: "MEASURED_REFERENCE 8ax, 8w, 8ad",
    caveat:
      "The shipped clean-plate draft carried FIVE negations plus a list of body-part nouns, one line below its own hint saying \"Describe the empty place, not a removal command\". Two rules this repo had already measured were both being broken by the default text a producer starts from. It also proves the Canvas-level operation the archived design proposes: still in, still out, 20 seconds against 500 for the clip.",
  },

  {
    id: "profile-penalty-is-the-instrument",
    area: "identity",
    verdict: "proven",
    claim:
      "A correct profile of the RIGHT person scores about .33 against a frontal anchor. A low cross-angle identity score is the measurement, not drift.",
    question:
      "This repo twice recorded it as unsettled: is the profile identity penalty real drift, or is insightface simply built for frontal faces?",
    on: "2026-09-21",
    evidence: {
      cells: ["A frontal", "A profile", "B frontal", "B profile"],
      varied: "Head angle and subject, across every ordered pair of the four.",
      held: "One instrument (face_identity.py, buffalo_l); each profile generated from that same person's own frontal by the product's Side recipe, so the subject is not in question.",
      measured:
        "SAME person frontal->profile .3152 and .3426. DIFFERENT person frontal->profile .1199 and .0329. Different person frontal->frontal .1848. Yaw 0.01 frontal against 1.43 and 8.14. So the scale drops about .5 across the angle change while KEEPING its ranking by .20-.31.",
      judgedBy: "looked",
    },
    becameControl:
      "face_identity.py now reports yaw for the anchor and every candidate and sets crossAngle:true with the calibration whenever they differ by more than 0.3. The two stale 'unsettled' notes in MEASURED_REFERENCE are corrected where they live, and AGENTS.md no longer offers the .45 as a measurement of identity.",
    reference: "MEASURED_REFERENCE 8az, 8q, 8am",
    caveat:
      "This does NOT overturn the blocking advice. The owner rejected those frames by eye before any of it was measured, and a profile is genuinely harder for an audience to read. What falls is only the arithmetic: 'head orientation is worth ~.45' is a cross-angle subtraction this repo forbids elsewhere, and g10-profile's .574 was a GOOD render recorded as '.265 of identity gone'.",
  },
  {
    id: "side-view-needs-the-body-as-source",
    area: "identity",
    verdict: "proven",
    claim:
      "The Side and Back views work and look right, but only for a character whose Source Artifact is its Full Body. Every character in the library selects its headshot, so every one refuses.",
    question:
      "The owner asked whether the Side and Back views are needed and whether they would ever be used. Not one exists. Is the lane broken, unused, or blocked?",
    on: "2026-09-21",
    evidence: {
      cells: ["Zero", "Bandwidth", "Zero Digital", "Bandwidth Wisp", "two lab probes"],
      varied: "Which view the Source Artifact is selected from.",
      held: "The same turnaround route, the same recipe, the same uploaded art.",
      measured:
        "All four real characters refuse with 'the Full Body is uploaded, not reviewed'. A lab copy of the same art: upload body, turnaround REFUSED; PUT source view=body; turnaround QUEUED side. Both probes rendered a true left-facing full-body profile with the wardrobe preserved, in 380s.",
      judgedBy: "looked",
    },
    becameControl:
      "Recorded rather than changed: which image is a character's identity source is the artist's call, not a default to move under them.",
    reference: "MEASURED_REFERENCE 8ay",
    caveat:
      "I first read the source route's refusal text ('a current front or headshot reference is required') as proof the remedy was impossible and the lane a dead end. isCharacterSourceView accepts body too; only the ERROR STRING is stale. Walking the real routes killed the claim before it shipped. The genuine cost is a trade nobody is told about: to get a turnaround the artist must demote the headshot, which is the best identity reference they have.",
  },

  {
    id: "side-view-costs-the-framing",
    area: "identity",
    verdict: "proven",
    claim:
      "Binding a Side view as a still's reference is worse than binding the front ON IDENTITY \u2014 replicated on two seeds at the shipped geometry.",
    question:
      "A still binds one view per character, so Side is an alternative to the front. Is it the better reference for a shot whose subject is turned away?",
    on: "2026-09-21",
    evidence: {
      cells: ["W-front-16x9", "X-side-16x9", "W2-front-s2", "X2-side-s2"],
      varied: "Only which picture is the character's bound Source Artifact: his frontal body, or his own generated Side render.",
      held: "One instruction asking for a profile framed from the waist up, one package, one room, 1920x1088, run at two seeds.",
      measured:
        "At the shipped 1920x1088, across TWO seeds, the front reference wins on identity both times: .4198 against .2935, and .2847 against .1732 \u2014 gaps of .126 and .111, and a bigger face in both pairs (128 v 112, 65 v 50).",
      judgedBy: "looked",
    },
    becameControl:
      "The Director no longer chases Side and Back; its turnaround nudge is narrowed to the Full Body, which is the wardrobe authority and the source a turn would need. The lane still works and stays reachable for anyone who deliberately wants one.",
    reference: "MEASURED_REFERENCE 8ba, 8ay, 8az",
    caveat:
      "I FIRST PUBLISHED A WRONG MECHANISM. The original pair ran at 1216x1632 \u2014 portrait \u2014 because I copied the character reference sheet's canvas size instead of the 1920x1088 every real shot uses, and in that one cell only the Side arm went full-body, which I reported as the reference leaking its framing. At 16:9 both arms obey 'waist up' on one seed and both ignore it on the other: the FRAMING FOLLOWS THE SEED. That is 8au repeating. Only the identity gap replicates. The Side reference is also one generation from the source, which belongs to the feature but is not separated from the angle here.",
  },

  {
    id: "unattended-lane-wrote-the-reference-lines",
    area: "language",
    verdict: "proven",
    claim:
      "A server lane was composing \u00a78k's measured-harmful reference-naming lines into every shot in a project and ACCEPTING them in the same call, so no artist ever read what got bound.",
    question:
      "The owner asked whether the Director and the prompting are actually good. Where can composed text reach a render without the artist seeing it?",
    on: "2026-09-21",
    evidence: {
      cells: [
        "lib/projects/still-direction-bulk-server.ts",
        "lib/projects/artist-still-direction.ts",
        "lib/projects/experiment-server.ts",
        "app/api/projects/[projectId]/still-directions/route.ts",
      ],
      varied: "Nothing rendered. This is a wiring trace against a measured rule.",
      held: "\u00a78k's five-arm result, which is what makes the composed text harmful rather than merely extra.",
      measured:
        "still-direction-bulk-server:176 called the ARTIST'S Draft composer, which emits \"Use Image N for subject M's identity and characteristic construction.\" \u2014 verbatim the text \u00a78k measured taking one bad shot in five to two, reproducibly, in all four arms carrying it. It then previewed and accepted in the same server call, for every shot. The route has NO UI caller, and experiment-server:146 uses the same path, so controlled experiments carried the lines too.",
      judgedBy: "code",
    },
    becameControl:
      "The composer is split: composeStillDirectionDraftInstruction stays for the artist's Draft button, which lands in an editable field they must preview and accept; composeUnattendedStillInstruction drops the identity lines and is what the bulk lane calls. tests/unattended-still-instruction-names-no-images.test.mjs asserts both halves and reads the server source, because the behavioural test cannot see WHICH function the server called \u2014 which was the entire defect. Break-tested: reintroducing the call fails 2.",
    reference: "MEASURED_REFERENCE 8k",
    caveat:
      "The composer's own docstring read \"Only the artist's Draft button calls this.\" It had stopped being true and nothing checked \u2014 a claim-shaped comment guarding a measured rule. What is KEPT is deliberate: the Image 1 PLACE line (\u00a78k measured that one as the cure for a subject pasted on a room), the subject words (a blank subject invents anatomy), and the treatment line (\u00a78k arm E cleared it). The artist's button still writes the naming lines, because that is their authority and they read the result \u2014 whether it should is a separate question for the owner.",
  },

  {
    id: "multishot-holds-its-own-subject",
    area: "camera",
    verdict: "proven",
    claim:
      "LTX 2.5's native multishot works: one generation delivers the shots a prompt asks for, and holds ONE subject across them at .91 \u2014 but it chooses that subject itself.",
    question: "The vendor's headline claim for 2.5 had never been tested here. Does it hold identity across a cut?",
    on: "2026-09-21",
    evidence: {
      cells: ["ZZ multishot probe", "ZZ bigface multishot"],
      varied: "Only the opening keyframe's face size: 70px against 457px.",
      held: "Lightricks' published multishot format exactly \u2014 one chronological paragraph, cuts named in prose, the same visual identifier reused. 12s, 1920x1088, one seed.",
      measured:
        "The 70px cell cut hard at 3.0s (18.9x median frame difference, one frame) and held its OWN invented man at .9108 across the cut, matched angle and size. Against the keyframe's man it read .1011. The 457px cell honoured the same three-shot structure as fast camera MOVES instead (1.8x median, spread).",
      judgedBy: "looked",
    },
    becameControl:
      "Nothing yet: the product exposes no way to write a prompt that cuts. Recorded as a capability that exists and is unreachable.",
    reference: "MEASURED_REFERENCE 8bf, 8bh",
    caveat:
      "I first reported the 457px cell as 'never cut at all'. My detector thresholded at 3x the median and that clip's median was already 10.19 from constant motion, so the bar sat at 30.6 and swallowed the transitions. Reading FACE WIDTH instead showed close -> wide -> close plainly. The structure was honoured every time; only the transition STYLE differed, and it may follow the opening framing the way a camera move does.",
  },
  {
    id: "identity-tracks-face-pixels-within-a-take",
    area: "identity",
    verdict: "proven",
    claim:
      "Identity is not lost over time, it is unresolvable at small face sizes. It decays as the face shrinks and RECOVERS when the framing returns.",
    question: "Can a character be locked across a long multishot take?",
    on: "2026-09-21",
    evidence: {
      cells: ["ZZ bigface multishot"],
      varied: "Nothing \u2014 one take, sampled every second against the opening keyframe.",
      held: "One clip, one seed, one keyframe whose face is 457px.",
      measured:
        "456px .9682 \u2192 462px .6880 \u2192 84px .1799 \u2192 123px .2364 \u2192 449px .6820 \u2192 312px .3720. The rise back to .68 at 449px is the point: the same take, the same subject, identity returning with the framing.",
      judgedBy: "looked",
    },
    becameControl:
      "Recorded as the answer to 'can we lock a character': hold the face large and it holds. The same variable as the side view, the MSR padding note and the uncast engineer.",
    reference: "MEASURED_REFERENCE 8bh",
    caveat:
      "One take, one seed. And the scores against a 457px anchor are cross-size even where the angle matches, which 8az warns about \u2014 the SHAPE of the curve is the finding, not any single value.",
  },
  {
    id: "shot-order-obeyed-timing-not",
    area: "camera",
    verdict: "proven",
    claim:
      "A prompt can order the shots and cannot clock them. Naming \"at exactly 3 seconds\" put the transition at 5-6s.",
    question: "Can an artist place a cut on a named second, the way an editor would?",
    on: "2026-09-21",
    evidence: {
      cells: ["ZZ bigface multishot", "ZZ timed cuts 3 and 7"],
      varied: "Only the timestamps, added to an otherwise identical three-shot prompt.",
      held: "Same close-up keyframe, same seed, same subject words, same structure.",
      measured:
        "Untimed: transitions near 2-3s and 7-8s. Timed at 3s and 7s: transitions at 5-6s and 9-10s. Both 2.5-3s LATE, consistently \u2014 an offset rather than noise. The structure was honoured for the third time: 454px \u2192 72px \u2192 500px.",
      judgedBy: "looked",
    },
    becameControl:
      "DO NOT build a timestamp control. Recorded so nobody spends a sprint on it.",
    reference: "MEASURED_REFERENCE 8bi",
    caveat:
      "One cell, one seed \u2014 8au's rule is two before a finding becomes a UI control, though here the consequence is to NOT build one, which is the safer direction to be wrong in. Note this is the SAME LAW as the camera: direction obeyed, magnitude ignored; order obeyed, timing ignored. 8at broke the camera case by giving the quantity as a PICTURE, and LTXVMultiPromptProvider is the installed, unused node that would do the same here.",
  },
  {
    id: "fps-is-a-motion-control",
    area: "camera",
    verdict: "proven",
    claim:
      "Raising the frame rate does not render the same motion more finely. The model produces MORE motion. fps is a motion control, not a playback setting.",
    question: "The vendor claims up to 50fps and we have always run 24. What does turning it up actually do?",
    on: "2026-09-21",
    evidence: {
      cells: ["ZZ fps24", "ZZ fps50"],
      varied: "Only shot.fps: 24 against 50.",
      held: "One keyframe, one seed, one motion sentence, 4 seconds, 1920x1088.",
      measured:
        "97 frames against 201. At MATCHED WALL-CLOCK SPACING \u2014 frames the same 1/24s apart in both \u2014 24fps reads 1.58 and 50fps reads 2.56, 62% more change per unit of real time. The raw consecutive-frame figures (1.58 against 1.40) mean nothing, since adjacent frames sit closer together in time. OPENED BOTH at t=2.0s: the 50fps frame is clean, no artefacts, no degradation, and the subject has walked visibly further into the room by the same timestamp \u2014 the 62% is the picture, not only the statistic.",
      judgedBy: "looked",
    },
    becameControl:
      "Recorded. fps is a Declared Slot feeding LTXVConditioning, CreateVideo and the in-graph frame-count expression together, so the model is CONDITIONED on it.",
    reference: "MEASURED_REFERENCE 8bh",
    caveat:
      "Whether more motion is BETTER is craft and not measurable here. And doubling the rate doubles the frames, so it is not free. judgedBy is instrument-only on purpose: this is a statistic about motion quantity, not a claim that either clip looks right.",
  },
  {
    id: "seventy-four-ltx-nodes-unused",
    area: "graph",
    verdict: "proven",
    claim:
      "79 LTX-family nodes are installed and our thirteen templates use fourteen. Several unused ones sit exactly under problems recorded as BLOCKED.",
    question: "The owner asked what the model says it can do, so we can check we have the right configs. What is installed that we never touch?",
    on: "2026-09-21",
    evidence: {
      cells: ["templates/*.json", "ComfyUI-LTXVideo", "ComfyUI-KJNodes", "ComfyUI-LTX2.5-MSR"],
      varied: "Nothing rendered. An inventory diff of installed node types against those our templates reference.",
      held: "The installed packs on the Spark at HEAD.",
      measured:
        "79 installed, 14 used. LTXVExtendSampler takes num_new_frames and frame_overlap \u2014 signature read, not assumed \u2014 while the Boundary control's own disabled option says clip extension waits on a package. LTXVSparseTrackEditor and LTXVDrawTracks are motion-path controls, under the camera MAGNITUDE problem. LTXVLinearOverlapLatentTransition sits under #170. LTX2_NAG is the route 8ar already named.",
      judgedBy: "code",
    },
    becameControl:
      "An inventory, not a plan. Every row is a hypothesis until a render moves a number.",
    reference: "MEASURED_REFERENCE 8be",
    caveat:
      "INSTALLED IS NOT SHOULD-BE-USED. Many of the 74 are internal helpers, alternates to nodes we already use, or attention experiments. The value is only in the handful that land on a recorded blocker \u2014 two lanes say 'until a package exists' while their node was installed the whole time.",
  },

  {
    id: "msr-carries-the-character-not-the-framing",
    area: "identity",
    verdict: "proven",
    claim:
      "MSR holds the character you chose instead of one the model invents, and still loses them in a wide. Identity is locked by FRAMING, not by a conditioning route.",
    question:
      "Multishot holds a subject across cuts but picks it itself. Can we inject OUR character and have it locked?",
    on: "2026-09-21",
    evidence: {
      cells: ["ZZ MSR multishot", "ZZ bigface multishot"],
      varied: "The conditioning route: MSR's continuous subject slot against a keyframe alone.",
      held: "One 457px reference, one seed, one three-shot prompt, 12s, 1920x1088.",
      measured:
        "MSR .9364 at 452px, .17-.26 across 44-53px, back to .7521 at 452px, .1974 at 186px. The keyframe-only cell: .9682 at 456px, .18-.25 across 84-123px, .6820 at 449px. Same curve. MSR recovers slightly higher (.75 against .68) and the 9.0s frame is unmistakably the reference man on sight.",
      judgedBy: "looked",
    },
    becameControl:
      "Recorded as the answer to the lock question: keep the face large and any route holds it. MSR buys a subject you CHOSE and a better recovery, not immunity from the wide.",
    reference: "MEASURED_REFERENCE 8bj, 8bh, 8bf",
    caveat:
      "Found by failing first: MSR REQUIRES TWO CAST MEMBERS. Both subject slots are cardinality \"one\", so a single-character shot cannot use the lane the menu calls \"Two subject references\" \u2014 the first attempt died at keyframe_ready. And the MSR cell went WIDER than its comparison (44px against 84px), so the middle rows are not like-for-like; the SHAPE is the finding, not the values. One cell per route, one seed.",
  },

  {
    id: "speed-lane-obeys-the-category-not-the-amount",
    area: "motion",
    verdict: "proven",
    claim:
      "A trained SPEED NUMBER visibly slows the action and still under-delivers the amount. Asked for a fifth, it gives a half \u2014 so the direction-vs-magnitude law is not about language.",
    question:
      "Camera magnitude and multishot timing are both ignored when asked for in prose. Does a quantity land when it arrives as trained conditioning instead of words?",
    on: "2026-09-21",
    evidence: {
      cells: ["ZZ A ctrl 70707", "ZZ B speed 70707", "ZZ C ctrl 903306090", "ZZ D speed 903306090"],
      varied: "The package only, within each seed pair: ltx25-i2v-two-stage against ltx25-i2v-speed at speed 0.2.",
      held:
        "One keyframe (four uploads, all verified byte-identical sha256 baf35161d0747fed), one motion prompt, 1920x1088, 5s, 24fps. Both pairs confirmed same-seed FROM THE RECEIPTS, which 8bl explains is the only way this can be known.",
      measured:
        "Optical-flow displacement 7.80 -> 3.83 (0.49) at seed 70707 and 3.93 -> 1.81 (0.46) at 903306090; luminance-difference motion 3.79 -> 2.01 (0.53) and 3.19 -> 1.24 (0.39). Asked ratio was 0.20. Both controls complete a large turn (one to the back of the head, one to full profile); both speed cells cover a fraction of the same arc in the same five seconds. perSecondMotion inverts from front-loaded (6.5 4.52 4.06 2.58 1.28) to building (0.33 1.47 1.71 3.83 2.70).",
      judgedBy: "looked",
      instrument: { name: "lib/qa/motion_rate.py + lib/qa/inspect_clip.py", validated: true },
    },
    becameControl:
      "A producer dial on the Shot card, shipped 2026-09-22 AFTER the ladder that justified it (8bn). Four cells at one seed: speed 1.0 renders like the plain two-stage lane (luma 3.23 against 3.79), so the adapter is not a switch and the value genuinely drives it; the response is monotonic (3.79 -> 3.23 -> 2.66 -> 2.01) and heavily COMPRESSED (asked 0.2 delivers ~0.53, asked 0.5 delivers ~0.70). The field's hint therefore calls the number a direction rather than a multiplier, because \"0.2 = five times slower\" is exactly the sentence a producer would plan a cut around.",
    reference: "MEASURED_REFERENCE 8bk, 8bn, 8bl, 8bm, 8r, 8v, 8bi, 8at",
    caveat:
      "One speed value, two seeds, one keyframe, one action. Both speed cells raise the hair at the crown into a lifted flyaway mass that neither control has, reproduced on both seeds. The severe degradation (banded forehead, waxy skin) is ONE cell of two, not a property of the lane. There is NO identity penalty: same-angle at 421-451px against the shared keyframe, the speed cell scored .6453 against its control's .5561 in one pair and .5332 against .5920 in the other. An earlier note claiming thinner faces was an impression the instrument contradicted, and is retracted. All four of those scores are CROSS-ANGLE (8bm): the keyframe anchor is head-down and every last frame is head-up, a 14-22 degree PITCH change the yaw-only guard could not see, and the same man at his own keyframe pose scores .9536. The ordering tracks dPitch rather than the package, which strengthens the no-penalty read; the absolute values are a pose baseline and are not a likeness grade. And the two CONTROLS differ 7.80 against 3.93 on seed alone \u2014 a factor of two \u2014 so a single pair could not have separated this effect from seed noise; it stands because it reproduced on both.",
  },

  {
    id: "relational-destination-is-drawn-not-ignored",
    area: "camera",
    verdict: "proven",
    claim:
      "A concrete camera destination produces a directed move and an abstract one does not \u2014 but the abstract clause is RENDERED LITERALLY as an object satisfying the relation, not ignored. 8as's advice replicates; its mechanism does not.",
    question:
      "8as is one seed, one move, one location, and the whole Director camera plan rests on it. Does it replicate?",
    on: "2026-09-22",
    evidence: {
      cells: ["ZZ d-A tilt concrete 70707", "ZZ d-B tilt abstract 70707", "ZZ d-G pan concrete 424242", "ZZ d-H pan abstract 424242", "ZZ d-F tilt abstract 805581109"],
      varied: "The destination clause only \u2014 concrete furniture against an abstract relation \u2014 with the verb phrase byte-identical within each pair.",
      held:
        "8v's underpass opening, all eight keyframes verified byte-identical, 1920x1088, 5s, 24fps, ltx25-i2v-two-stage. HALF THE PAIRS WERE NOT PAIRS: the clip QA gate re-rolled four seeds between the pre-flight check and the render (8bl), so only A/B and G/H are controlled and the C-versus-D reading was retracted.",
      measured:
        "G concrete ends on the named chain-link fence and pillar; H abstract leaves the camera where it started while the subject walks out. All four tilt cells executed a real upward move and overshot until the face left frame \u2014 none pulled back, which is what 8as recorded. The abstract tilt DREW A MAN STANDING IN AN APERTURE CUT INTO THE CEILING, at seed 70707 and again at 805581109; neither concrete cell produced a figure.",
      judgedBy: "looked",
      instrument: { name: "grade_move.py (face width first/last, validated against three recorded clips)", validated: true },
    },
    becameControl:
      "Not yet. It changes the build that was about to start: the Director's destination validator must REJECT relational phrasing rather than prefer concrete nouns, because the failure is a surreal figure in the shot and not a boring wrong move. And a concrete destination buys WHAT the camera finds, never HOW FAR it travels \u2014 magnitude stays unsolved by language.",
    reference: "MEASURED_REFERENCE 8bo, 8as, 8ag, 8au, 8bl, 8ap, 8r, 8v",
    caveat:
      "One location, two moves, TWO valid same-seed pairs plus one unpaired corroborating cell \u2014 not a clean 2x2, because the QA gate moved four seeds. The hallucinated figure is established for ONE relational phrasing; other relational forms are untested. 8as's own 206->136 figure did not reproduce on this opening and should not be quoted.",
  },

  {
    id: "song-lands-exactly-and-carries-no-timing",
    area: "motion",
    verdict: "proven",
    claim:
      "The audio-to-video lane delivers the song slice EXACTLY \u2014 sample-identical at zero lag, the same length as the picture \u2014 and the picture does not follow its timing. What replicates is a ~3-5% overall motion lift that belongs to the lane, not to the track.",
    question:
      "This is a music-video cockpit whose renders had never heard the music. Given the song as a real input, does the picture move with it?",
    on: "2026-09-22",
    evidence: {
      cells: ["ZZ a2v qualification A-a2v-s1 424242", "ZZ a2v qualification B-control-s1 424242", "ZZ a2v qualification C-a2v-later 424242", "ZZ a2v qualification A-a2v-s1 70707", "ZZ a2v qualification B-control-s1 70707"],
      varied:
        "The package (ltx25-a2v against ltx25-i2v-two-stage), the seed, and \u2014 between the two a2v cells at one seed \u2014 WHICH SECONDS of the song: [0, 5.04] against [10, 15.04].",
      held:
        "One project, one location, ONE keyframe FILE shared by all three shots rather than three copies, one motion prompt, 1920x1088, 5s, 24fps. Every seed read out of its receipt's declared bindings, not from intent; the seed-re-rolling QA gate lives only in render-batch-server, which this path does not use.",
      measured:
        "Audio: correlation against the decoded slice 0.999708 (A1), 0.995448 (C) and 0.999708 (A2), all at lag 0.000, verdict match; all five clips 121 frames and exactly 5.041667s. A1 alone looks synchronised: +19.0% and +24.6% over its control in exactly the two seconds its music enters, 1.0003 across the two silent seconds, r=0.69 against its onsets. THREE CHECKS KILL IT. (1) C hears 5 sparse onsets where A1 hears 20 dense ones and renders the same profile: r(A1,C)=0.96, r(C motion, C onsets)=0.10, mean|A1-C|=0.134 against mean|A1-B1|=0.304. (2) The silent-versus-onset ratio REVERSES on the second seed: 1.0003/1.1661 at 424242, 1.0591/1.0253 at 70707. (3) At seed 70707 the AUDIO-FREE control correlates with the onsets at 0.78 against the a2v cell's 0.88. What replicates is the median lift: 1.032 and 1.051. Opening frame a2v vs control differs by 1.25 of 255.",
      judgedBy: "looked",
      instrument: { name: "motion_rate.py, onset_times.py and audio_match.py (all self-tested; onset_times against click tracks at known tempi, silence and a sustained tone; audio_match against identity, lossy, shift, different and truncated \u2014 its self-test caught two real bugs in it before any cell was read)", validated: true },
    },
    becameControl:
      "The lane ships host-scoped to the Spark, unqualified by a human. What it must NOT be sold as is music-driven picture: the song is delivered exactly and its timing is not read, which is the 8bi law on a second channel. The honest product claim is that a take carries its own slice of the song as real audio, in sync and the right length, at no cost to the opening frame or the picture.",
    reference: "MEASURED_REFERENCE 8br, 8bi, 8au, 8r, 8v-ii",
    caveat:
      "One location, one prompt, one keyframe, five one-second buckets per clip \u2014 a correlation over five points is weak whatever it says, which is why the argument rests on the three checks and not on any single r. The different-music cell (C) ran at ONE seed. No cast in any cell, so nothing here bears on identity under this lane.",
  },

  {
    id: "most-of-these-songs-do-not-have-a-tempo",
    area: "motion",
    verdict: "proven",
    claim:
      "Eleven of the twenty-four radio tracks cannot be described by any typed tempo. Reality Bends accelerates 124.5 -> 129.0 BPM for its whole length; the BEST POSSIBLE constant grid is 1.067s from the beat, against a 0.042s frame. The fix is not a more precise BPM \u2014 it is to stop describing the song with a tempo and store the beat TIMES.",
    question:
      "8bs shipped a cut planned on a typed tempo and the owner still judged the cuts off. Is the remaining error in the planner, or in the assumption that a song has a tempo?",
    on: "2026-09-22",
    evidence: {
      cells: ["ZZ beat measure all 24 radio tracks", "ZZ beat measure Reality Bends windowed sweep", "ZZ beat measure Reality Bends drums stem", "ZZ beat cut six-shot film on measured beats", "ZZ beat cut six-shot film EXPORTED and opened"],
      varied:
        "Nothing generative. The measurement itself: whole-song comb against per-window comb, full mix against Demucs drums stem, and a constant grid fitted at one end of the song scored at the other.",
      held:
        "Every track read at 22050 Hz mono through the cockpit's own ffmpeg. One analyser, one envelope, one scoring function across all 24 tracks.",
      measured:
        "A least-squares constant grid fitted to the tracked beats is out by 0.013s on Love Has a Shape, 0.034s on Alive in the Code and 0.072s on Held in the Light \u2014 those are typeable \u2014 and by 1.067s on Reality Bends, 2.575s on Before the Name and 4.507s on Wild Free, which are not. 13 of 24 steady, 11 not. THE ACCELERATION IS CONFIRMED THREE WAYS: successive 30s windows read 124.60/125.20/126.06/127.05/127.80/128.60/128.70 at comb contrast 2.6-3.6 where 1.0 is chance, while 125.20 held fixed collapses from 3.03 to 1.02-1.33 across the same windows; a grid fitted on the first 30s scores 1.45 there and 0.85 \u2014 BELOW CHANCE \u2014 at the end, and the last-30s grid scores 3.09 there and 0.89 at the start; and Demucs' isolated drums reproduce the same curve to within 0.1 BPM per window with 15-35% higher contrast. A grid pinned at the early tempo is 14.8 beats, 6.9 seconds, out by the end. ALSO MEASURED: the tempo in the song's written arrangement is NOT the tempo in the file \u2014 Reality Bends is specified at 119 BPM, and on its own groove 119 scores 1.104 against chance where 125.20 scores 3.025. AND THE DIVISOR IS AN ACCURACY CHOICE: a clip is only ever 8k+1 frames, so every achievable cut sits on a 1/3-second lattice; cutting on every beat lands 50.6ms worst / 6.1ms median, on bar lines 144.3ms worst / 75.4ms median.",
      judgedBy: "looked",
      instrument: { name: "lib/qa/beat_track.py, self-tested against click tracks it builds at known tempi \u2014 constant, accelerating, stepping, and one hidden behind a beatless intro \u2014 and required to REFUSE on silence. It caught five real defects in itself, including a 79ms constant offset in its time origin whose SIGN was the opposite of the obvious algebra, and a 90 BPM track read as 180.", validated: true },
    },
    becameControl:
      "Measure the beats, on the timeline beside the manual grid: POST stores the beat times on song.measuredBeats and projectBeatTimes prefers them, which is the whole wiring because every planner already took an array of seconds. The panel leads with what a typed grid would COST in ms against a frame rather than with the BPM.",
    reference: "MEASURED_REFERENCE 8bt, 8bs, 8br",
    caveat:
      "One shelf, one artist, one generator \u2014 these are AI-rendered tracks and the drift may be a property of how they were made rather than of music. Nothing here settles the METRICAL LEVEL: a track at 174 is also a correct track at 87, no algorithm resolves that, and half/double are reported as alternates for a person to choose. Two tracks read 198-200 BPM, which is almost certainly double-time. The worst-case 167ms cut error is structural and unsolved: it is half the 1/3-second lattice, and removing it needs the export to TRIM a clip to a beat-exact slot rather than the planner picking a renderable length. And no human has yet said whether a film cut this way feels musical.",
  },
  {
    id: "the-cut-follows-the-beat-the-picture-does-not",
    area: "motion",
    verdict: "proven",
    claim:
      "Typing a tempo moves the cut and the render hears the new seconds \u2014 and the cut must be planned in lengths the GRAPH CAN RENDER, or it drifts half a beat. Slot-on-the-beat is not film-on-the-beat.",
    question:
      "8br measured that the model ignores the music's timing. Can the cut follow the beat anyway, through the product path rather than a script?",
    on: "2026-09-22",
    evidence: {
      cells: ["ZZ a2v qualification C-a2v-later slice 10.00", "ZZ a2v qualification C-a2v-later slice 11.61", "ZZ beat cut end to end 01-wide..06-close at 125.39/0.13", "ZZ beat cut end to end exported film"],
      varied: "The shot's audio range, moved 10.00 -> 11.61 by applying the beat cut. Seed, keyframe, prompt, geometry and package all unchanged.",
      held:
        "One project, one song (Reality Bends, 283.17s measured), seed 424242 read from the receipt, the same shared keyframe file as 8br's cells. The tempo was MEASURED rather than guessed: a grid search over candidate periods scoring onsets-on-grid chose 125.39 BPM (0.369) over 125.00 (0.362), 126.00 (0.324), 123.05 (0.226) and 120.00 (0.214).",
      measured:
        "FIRST VERSION WRONG, caught by the owner's eye before any instrument: it put the SLOT on the beat, but a slot is not what gets concatenated \u2014 a rendered clip is, and the graph only renders 8k+1 frames, so a 3.958s slot rendered 3.708s, the export passed it through under its own 0.15s tolerance and the shortfall ACCUMULATED. Six 4s shots at 125.39 BPM: cuts 36-229ms off, worst 229ms, which at 125 BPM is half a beat. FIXED by planning in renderable lengths: for each shot take the 8k+1 frame count within 25% of the asked length whose cumulative end lands nearest a beat. Re-measured end to end on a rendered and EXPORTED six-shot film: every clip fills its slot frame for frame (73/113/81/81/81/113), the exported cuts land at 3.0417/7.7500/11.1250/14.5000/17.8750 against a plan of the same to 0.0ms, worst cut 40.7ms from its beat against a 41.7ms frame, and the export's audio is the song at correlation 0.999859 lag 0.000. The 25% band is measured too: 15% leaves 92.5ms, 35% reaches 44.4ms while dragging takes off the asked pacing.",
      judgedBy: "looked",
      instrument: { name: "onset_times.py and audio_match.py (both self-tested), a cut detector validated against the known cut list before its output was read, and the old-slice negative control \u2014 a match against the intended slice alone cannot distinguish 'the audio followed' from 'this instrument agrees with anything'", validated: true },
    },
    becameControl:
      "Snap the cut to the beat, on the timeline beside the grid it reads: a GET preview that writes nothing and a separate POST that re-plans inside the source-maintenance fence. It is the first writer Shot.audioStart has ever had.",
    reference: "MEASURED_REFERENCE 8bs, 8br, 8bi",
    caveat:
      "Two projects, one song, one tempo. The floor is TEMPO-DEPENDENT and an absolute threshold would measure the tempo rather than the planner: at 120 BPM and 24fps a beat is 12 frames, reachable cuts are 8K+n, and 8K+2 mod 12 is always {2,10,6}, so the second cut can be no better than two frames out. The regression therefore asserts optimality. The PICTURE still does not follow the music \u2014 8br stands and this changes nothing about it; what follows the music is where one shot ends and the next begins. No human verdict on whether the result feels musical, which is the one thing no instrument here can answer.",
  },

  /* ----------------------------------------------------------- process -- */
  {
    id: "instruments-lie",
    area: "process",
    verdict: "proven",
    claim: "Five measurement instruments were built in one day and four lied at least once.",
    question: "Can a number be trusted before it is checked against the picture?",
    on: D,
    evidence: {
      cells: ["mean pixel difference", "Laplacian across resolutions", "Hough median angle", "whole-frame luminance", "ORB similarity transform", "optical-flow divergence"],
      varied: "The instrument, against results whose answer was already known.",
      held: "The renders being measured.",
      measured:
        "Pixel difference scored a correct night grade as a bigger change than removing two people. Laplacian across resolutions invented a 4x sharpness gain. Hough returned a FALSE NEGATIVE on the most important cell in the matrix. Whole-frame luminance called an underexposed subject brighter than its control. Two faceless drift measures failed validation and were rejected unused.",
      judgedBy: "looked",
    },
    becameControl:
      "The rule now applied to every new instrument: validate against cases whose answer you already know, before pointing it at the question you care about.",
    reference: "MEASURED_REFERENCE 8aa, 8ae",
  },
]);

/** Verdict counts, for the register header. */
export function findingTally(findings: readonly Finding[] = RND_FINDINGS) {
  const by = (v: FindingVerdict) => findings.filter((f) => f.verdict === v).length;
  return {
    total: findings.length,
    proven: by("proven"),
    refuted: by("refuted"),
    inconclusive: by("inconclusive"),
    invalid: by("invalid"),
    superseded: by("superseded"),
    /** How many proven findings actually changed what an artist can click. */
    cashedIn: findings.filter((f) => f.verdict === "proven" && f.becameControl).length,
    /** Proven and NOT yet cashed in — the backlog this register exists to expose. */
    uncashed: findings.filter((f) => f.verdict === "proven" && !f.becameControl).length,
  };
}
