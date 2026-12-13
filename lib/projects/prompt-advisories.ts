/**
 * THE MEASURED PROMPT ADVISORIES.
 *
 * Every rule here is a defect that reached a delivered cut, each one a fixed
 * string with a rendered consequence. None is a style opinion.
 *
 * ## Why this exists rather than a line in AGENTS.md
 *
 * AGENTS.md has carried the negation rule since the morning of 2026-09-20 —
 * "at cfg 1 a negation INJECTS the word". That same afternoon the same session
 * wrote TWO negations into a shot plan: "His actual body is not in frame" and
 * "neither looking at the other". Both rendered exactly what they excluded: the
 * body appeared, and the pair turned to face each other (MEASURED_REFERENCE
 * §8ad). Knowing the rule did not prevent the sentence, because both read as
 * ordinary English describing a composition.
 *
 * A rule in a file protects nobody at the moment they are typing. That is the
 * entire argument for this module.
 *
 * ## Advisory, never a blocker
 *
 * Same call `motion-prompt-policy.ts` already makes for sung names: the render
 * is valid and the artist may have meant it. The artist owns the words
 * (AGENTS.md). These annotate; they never rewrite and never refuse. Rule
 * `negation` in particular WILL fire on innocent English ("no more than an
 * arm's length"), which is why every finding quotes the text it matched so the
 * artist can see in one glance that it does not apply.
 *
 * ## Why the rules are split by surface
 *
 * A keyframe prompt and a motion prompt want different things — the same
 * asymmetry `motion-prompt-policy.ts` documents for names. `tripod` is fatal in
 * a motion prompt and meaningless in a composition; `reflection of` is a
 * composition problem and not a motion one. `applyAdvisories` takes the rule
 * set so each owner asks only its own questions.
 */

export type PromptAdvisoryCode =
  | "camera-equipment"
  | "breathing"
  | "slowly-on-subject"
  | "negation"
  | "reference-talk"
  | "transformed-copy"
  | "wardrobe-modifier"
  | "tight-two-shot"
  | "profile-pair"
  | "camera-elsewhere"
  | "figure"
  | "angle-adjective";

export interface PromptAdvisory {
  readonly code: PromptAdvisoryCode;
  /** The exact text that matched, so the artist can dismiss a false positive at a glance. */
  readonly match: string;
  readonly message: string;
}

export interface PromptAdvisoryRule {
  readonly code: PromptAdvisoryCode;
  readonly pattern: RegExp;
  readonly message: string;
  /** Where the defect was seen and measured, so a reader can open the evidence (the Lab's Word check shows it). */
  readonly measuredRef: string;
}

/** One match of a rule, with where it starts in the text it was found in. */
export interface LocatedPromptAdvisory extends PromptAdvisory {
  readonly index: number;
  readonly measuredRef: string;
}

/**
 * Camera equipment named in a prompt gets DRAWN. "Locked-off tripod shot."
 * opened every SIGNAL motion prompt and put a literal camera tripod in two
 * empty-room shots (§8t). With no character present the equipment noun became
 * the subject.
 */
const CAMERA_EQUIPMENT: PromptAdvisoryRule = {
  code: "camera-equipment",
  pattern: /\b(tripods?|dollys?|dollies|cranes?|gimbals?|steadicams?|camera rigs?|camera mounts?)\b/gi,
  message:
    "Camera equipment named in a prompt gets drawn into the frame. Describe the framing or the move instead — \"the framing holds steady\", \"the view arcs slowly around him\".",
  measuredRef: "MEASURED_REFERENCE §8t: \"Locked-off tripod shot.\" drew a tripod into two empty-room shots",
};

/** The owner's note on the first SIGNAL cut: "they are breathing heavy with deep breaths... kinda gross". */
const BREATHING: PromptAdvisoryRule = {
  code: "breathing",
  pattern: /\b(breathe|breathes|breathing|breaths?)\b/gi,
  message:
    "\"Breathing\" renders heavy, distracting breaths. Stillness needs no instruction — delete it.",
  measuredRef: "the owner's note on the first SIGNAL cut: \"they are breathing heavy with deep breaths\"",
};

/**
 * "Slowly" attached to a person slows the PERFORMANCE and reads as slow motion.
 * Owner note, 2026-09-20: "motion seems slower than usual" on a shot whose
 * prompt said "turns her head slowly". Only fires when it sits near a subject
 * verb, so "the camera pushes slowly in" stays clean.
 *
 * THE LOOKBEHIND IS LOAD-BEARING and was added by this rule catching a false
 * positive in the shipped camera presets the hour it landed: "The camera lowers
 * slowly toward the ground" fired, because `lowers` is in the verb list and the
 * rule could not see that its subject was the CAMERA. Several of these verbs —
 * lowers, raises, turns, shifts — belong to a camera as naturally as to a
 * person, and the whole point of the rule is that "slowly" is fine on one and
 * harmful on the other. Firing on camera moves would have made it noise, and a
 * noisy advisory is one an artist learns to dismiss.
 */
const SLOWLY_ON_SUBJECT: PromptAdvisoryRule = {
  code: "slowly-on-subject",
  pattern:
    /\b(?<!\b(?:camera|view|lens|framing|shot)\s)(turns?|looks?|walks?|steps?|nods?|lifts?|raises?|lowers?|shifts?|leans?|reaches?|speaks?|smiles?)\s+(?:\w+\s+){0,2}slowly\b|\bslowly\s+(?:\w+\s+){0,2}(?<!\b(?:camera|view|lens|framing|shot)\s)(turns?|looks?|walks?|steps?|nods?|lifts?|raises?|lowers?|shifts?|leans?|reaches?|speaks?|smiles?)\b/gi,
  message:
    "\"Slowly\" on a person slows the performance and reads as slow motion. Keep it on the camera, not the subject.",
  measuredRef: "the owner's note, 2026-09-20: \"motion seems slower than usual\" on \"turns her head slowly\"",
};

/**
 * At cfg 1 there is no negative channel — the guiders take positive and
 * negative from the same conditioning and CFG collapses to the conditional
 * prediction, so a negation is simply the word, present in the prompt
 * (§8w, §8ad, `lane-negation-physics`).
 */
const NEGATION: PromptAdvisoryRule = {
  code: "negation",
  pattern:
    /\b(?:is|are)\s+not\s+in\s+frame\b|\bnot\s+visible\b|\bout\s+of\s+frame\b|\bneither\b|\bnor\b|\bwithout\s+(?:any\s+)?\w+|\bno\s+(?!more\s+than|less\s+than|closer\s+than|further\s+than|farther\s+than)\w+/gi,
  message:
    "At cfg 1 there is no negative channel, so a negation injects the word instead of excluding it. Say what IS in frame, or exclude it by moving the camera.",
  measuredRef: "MEASURED_REFERENCE §8w, §8ad: \"his actual body is not in frame\" drew the body",
};

/**
 * `TextEncodeQwenImageEditPlus` already prepends "Picture 1: <img>", and its
 * system template says to maintain consistency with the original input, so the
 * model arrives primed to draw picture-shaped objects. An instruction that also
 * talks about "Image 1" compounds it: measured across five arms, the composed
 * lines doubled the defect rate — a wide lost a character every time and a
 * close-up grew an object displaying text every time (§8k).
 */
/*
 * EVERY WAY OF WRITING IT (review of 82b624d5, 2026-09-26): a numbered input
 * ("Image 1", "Picture 2's", "reference #3"), a spelled or ordinal one
 * ("image two", "the first picture"), and a reference named as an input ("the
 * reference image", "the input picture", "use the reference"). "The figure
 * from Image 1" and "the wheel in the reference image" passed the old pattern,
 * and the Director binds its landing words unattended.
 */
const REFERENCE_TALK: PromptAdvisoryRule = {
  code: "reference-talk",
  pattern: /\b(?:image|picture|reference)\s*(?:#\s*)?\d\b|\b(?:image|picture)\s+(?:one|two|three|four|five|six)\b|\b(?:first|second|third|fourth|fifth|sixth)\s+(?:input\s+|reference\s+)?(?:image|picture)\b|\b(?:reference|input|source)\s+(?:images?|pictures?|photos?|stills?|sheets?)\b|\buse the reference\b/gi,
  message:
    "Talking about the reference images doubles framed-picture artifacts and lost characters. Describe the scene, not the inputs.",
  measuredRef: "MEASURED_REFERENCE §8k: the composed \"Image 1\" lines doubled the bad shots across five arms",
};

/**
 * A description naming a TRANSFORMED COPY of the subject is rendered as an
 * ADDITIONAL figure. "The upside-down reflection of him ... his actual body is
 * not in frame" returned the man, his reflection in the water, AND a
 * disembodied pair of legs hanging from the ceiling, through every frame of the
 * clip (§8ag, owner-caught). The model ADDS; it does not TRANSFORM.
 *
 * OF A PERSON, NOT OF A THING (2026-09-24, board lint W6; design §8.1). The
 * failure is a second FIGURE, so the copy must be of someone: "the reflection
 * of the palms on the road" draws palms reflected on a road, which is what was
 * asked. The pattern used to take any "of the <word>", and "mirrored" on its
 * own, so it fired on water, glass and chrome as readily as on a man; one owner
 * serves both the panel editor and the board check, so it is narrowed here
 * rather than filtered in either.
 */
const TRANSFORMED_COPY: PromptAdvisoryRule = {
  code: "transformed-copy",
  /*
   * FIVE WAYS TO WRITE A COPY OF SOMEONE, each one a sentence the narrowed
   * pattern stopped catching (review 2026-09-24): a copy OF a person, a pair or
   * a part of one, with up to three modifiers ("the reflection of the old
   * man", "of them", "of his face"); a POSSESSIVE copy ("his reflection
   * wavers"); a person MIRRORED IN something ("he stands at the edge, mirrored
   * in the still water" -- §8ag written the ordinary way); a mirrored body; and
   * the upside-down copy. The modifiers exclude prepositions, so "the
   * reflection of the lamp beside the man" is about the lamp.
   */
  pattern:
    /\b(?:reflection|silhouette|shadow|mirror image|outline|double)\s+of\s+(?:him|her|them|himself|herself|themselves|(?:his|her|their)\s+(?:face|body|head|hands?|legs?|figure)|(?:the|a|an)\s+(?:(?!(?:on|in|at|of|by|beside|behind|near|with|under|over|above|across|and|from|to)\b)[\w'-]+\s+){0,3}?(?:man|men|woman|women|figure|figures|person|people|boy|boys|girl|girls|child|children|dancer|dancers|singer|singers|performer|performers|stranger|strangers|drummer|musician|pair|couple|lovers|twins|two of them|face|body|hand|hands|legs))\b|\b(?:his|her|their)\s+(?:own\s+)?(?:reflection|mirror image|double)\b|\b(?:he|she|they|him|them|man|woman|figure|person)\b[^.;!?]{0,60}?\bmirrored\s+(?:in|on|across)\b|\bmirrored\s+(?:figure|body|man|woman|person|him|her|twin|double)\b|\bupside[- ]down\s+(?:reflection|image|figure)\b/gi,
  message:
    "Naming a reflection, silhouette or mirrored copy of the subject renders it as a SECOND figure rather than transforming the one you have. Place the camera so only the reflection can be in frame, or shoot it upright and invert it in the edit.",
  measuredRef: "MEASURED_REFERENCE §8ag: a reflection of him drew a second man and a pair of legs",
};

/**
 * A participle following a wardrobe list attaches to the LAST GARMENT, not to
 * the subject twenty words earlier. "...the hand and lower forearm of the man
 * in the black denim jacket over a black tee, dark jeans and black leather
 * boots hanging at his side..." returned a hand holding a pair of BOOTS (§8ab).
 * Invisible in the template, because the character string is a variable there —
 * which is why every rule in this module runs on the COMPOSED text.
 */
const WARDROBE_MODIFIER: PromptAdvisoryRule = {
  code: "wardrobe-modifier",
  pattern:
    /\b(?:jacket|tee|t-shirt|shirt|jeans|trousers|dress|coat|boots?|shoes?|sneakers?|hat|scarf)\s+(hanging|resting|standing|lying|holding|raised|folded)\b/gi,
  message:
    "A participle after a wardrobe list attaches to the last garment named, not to your subject. In a close-up of a body part, name the part and stop.",
  measuredRef: "MEASURED_REFERENCE §8ab: \"boots hanging at his side\" put boots in the hand",
};

/**
 * A TIGHT TWO-SHOT IS WHERE THE "GREENSCREEN" READ LIVES.
 *
 * The owner's diagnosis, 2026-09-20 (§8ak), after a six-arm matrix of mine had
 * chased lighting instead: "no shots should just be headshots... it should be
 * waist up... this way they can be positioned deeper into the location."
 *
 * Measured on the same loft, pair and seed, varying only the depth: at 194px of
 * face there is NO GROUND between the lens and the subjects, so they float in
 * front of the brick rather than stand in the room. At 109px the floor appears
 * and the pasted read is gone. It costs almost nothing — §8y's identity knee is
 * 205px — so the default is waist up or wider.
 *
 * Deliberately NOT fired by a single close-up: §8u's ladder is proven 6 of 6 and
 * a close-up is a legitimate choice. It is the tight TWO-SHOT that pastes.
 */
const TIGHT_TWO_SHOT: PromptAdvisoryRule = {
  code: "tight-two-shot",
  pattern: /\b(?:tight|close)\s+(?:over-the-shoulder\s+)?two-shot\b|\b(?:their|both)\s+heads?\s+and\s+shoulders?\s+fill/gi,
  message:
    "A tight two-shot is what reads as \u201cgreenscreen\u201d: with no ground visible between the lens and them, they float in front of the location instead of standing in it. Frame waist-up or wider so the floor shows \u2014 it costs almost no likeness and buys the whole room.",
  measuredRef: "MEASURED_REFERENCE §8ak: at 194 px of face the pair floated in front of the room",
};

/**
 * TWO PEOPLE FACING EACH OTHER ARE BOTH IN PROFILE, AND PROFILE COSTS THE FACE
 * FAR MORE THAN A SMALL FACE DOES — BUT ONLY A BLOCKING CHANGE FIXES IT.
 *
 * §8am, four cells on one loft, one pair, one seed, every cell held at the face
 * size the owner rejected (~110px, §8al's uncanny band), varying ONLY how the
 * pair are turned. Bandwidth's likeness:
 *
 *   face to face, in profile                  .305   (reproduces p01's .275)
 *   face to face, "turned three-quarters"      .301   THE ADJECTIVE DID NOTHING
 *   side by side, both facing the lens         .743
 *   over-the-shoulder, the far one at 3/4      .528
 *
 * Read the first two rows together. "Both turned three-quarters toward the lens,
 * looking at each other" is the obvious fix, it is what the first draft of this
 * very message advised, and it moved nothing: .301 against .305, with the
 * measured head angle unchanged at full profile. Two people an arm's length
 * apart looking at each other ARE in profile — that is geometry, and the
 * blocking wins over the adjective every time.
 *
 * So the advice is a STAGING change, not a wording change. Stand them side by
 * side, or put one shoulder in the foreground. Both were measured; both work.
 *
 * This is also what §8al was really seeing. 110px was never the problem — the
 * side-by-side cell holds .743 at 115px. A face that size IN PROFILE is.
 *
 * The rule therefore fires on the honest description AND on the dead fix, since
 * the second is what an artist writes right after being told about the first.
 */
const PROFILE_PAIR: PromptAdvisoryRule = {
  code: "profile-pair",
  pattern:
    /\bfac(?:e|ing)\s+each\s+other\b(?=[^.]*\b(?:profile|from the side|three[- ]quarters?)\b)|\bboth\s+in\s+(?:full\s+)?profile\b|\bboth\s+seen\s+from\s+the\s+side\b|\bboth\s+turned\s+three[- ]quarters?\b(?=[^.]*\blooking\s+at\s+each\s+other\b)/gi,
  message:
    "Two people an arm's length apart looking at each other are both in profile. Frontal-to-profile similarity is not a measure of identity loss. Asking for three-quarter heads does not change that blocking. If the faces need to read more clearly, change the staging: stand them side by side facing the lens, or put one shoulder in the foreground and turn the far one toward camera.",
  measuredRef: "MEASURED_REFERENCE §8am: face to face .305, \"turned three-quarters\" .301, side by side .743",
};

/**
 * A CAMERA MOVE TYPED HERE BEATS THE PICKER, AND BEING APPENDED LAST DOES NOT
 * SAVE IT.
 *
 * \u00a78ao. `composeStoryboardMotionPrompt` puts the artist's motion text first and
 * the picker's sentence LAST, and the whole design rests on last winning \u2014
 * `ltxCameraDirective` was written in July for exactly that reason ("make the
 * camera-move picker authoritative, was averaged away by prose"). Nobody had
 * ever checked, and it is not true.
 *
 * Two cells, same keyframe and seed, carrying BOTH a pull-back and a push-in
 * sentence in the two orders:
 *
 *   push-in alone                        2.16x   in
 *   pull-back alone                      0.21x   out
 *   pull-back THEN push-in (picker last) 0.28x   OUT \u2014 the last sentence lost
 *   push-in THEN pull-back (picker last) 0.21x   out
 *
 * Both opened on a chest-up frame and pulled steadily back; neither pushed in.
 * Whether that is "pull-back beats push-in" or "two camera sentences are not
 * parsed, so the model falls back on its default" cannot be separated by these
 * two cells \u2014 \u00a78an found that same pull-back default under nine of eleven
 * unparsed phrases \u2014 but the product answer is identical either way: the picker
 * does not win by being last, so ordering is not a guard.
 *
 * Only fires where a SEPARATE camera control owns the move (`SUBJECT_MOTION_RULES`).
 * On a surface where the motion prompt is the only box, camera language is
 * exactly what belongs in it \u2014 which is why this is not in `MOTION_PROMPT_RULES`.
 */
const CAMERA_ELSEWHERE: PromptAdvisoryRule = {
  code: "camera-elsewhere",
  pattern:
    /\b(?:the\s+)?(?:camera|lens|view|framing)\s+(?:\w+\s+){0,2}(?:pushes|pulls|pans|tilts|tracks|arcs|orbits|cranes|rises|lowers|drifts|zooms|moves|holds|settles|circles|swings)\b|\b(?:push(?:es|ing)?\s+in|pull(?:s|ing)?\s+back|whip\s+pan|dolly(?:\s+in| out)?|crane(?:s|d)?\s+(?:up|down)|zoom(?:s|ing)?\s+(?:in|out))\b/gi,
  message:
    "The camera control beside this box already adds its own sentence, and it does NOT override a camera move written here \u2014 measured: a push-in appended after a pull-back still pulled back. Describe only what the SUBJECT does; pick the move from the menu.",
  measuredRef: "MEASURED_REFERENCE §8ao: a push-in appended after a pull-back still pulled back",
};

/**
 * "A FIGURE" IS DRAWN AS A THING (§8bz, 2026-09-27). "a figure" drew a flat white
 * figure-shaped hole in a sketch, and the still, an edit of that sketch, kept it
 * through every re-wording tried at still time. The owner's film of 2026-11-18 carried
 * "A figure" in twelve of seventeen still instructions, most of them right after the
 * composed "The woman is at the left third of the frame.", which places her already.
 * A determiner or adjective before it is required, so "her figure" and a
 * "figure-hugging" dress stay silent.
 */
const FIGURE: PromptAdvisoryRule = {
  code: "figure",
  pattern: /\b(?:a|an|the|one|two|three|lone|single|solitary|distant|small|tiny|tall|dark|shadowy|hooded|cloaked|human)\s+(?:[\w'-]+\s+){0,2}?figures?\b(?!-|\s+(?:skat\w*|eight|of\s+speech)\b)/gi,
  message:
    "\"A figure\" is drawn as a thing: a flat figure-shaped cut-out. Where the picture already places a cast person, it can also read as a second person. Write \"she\", \"he\", \"the woman\" or \"the man\", and name anyone else by the kind of person.",
  measuredRef: "MEASURED_REFERENCE §8bz: \"a figure\" drew a flat figure-shaped hole the still kept",
};

/**
 * AN ANGLE NAMED AS AN ADJECTIVE RENDERS AT EYE LEVEL (§8u, §8ah). "a low shot looking
 * up at him" came back at eye level and "a high shot looking down" barely moved; "the
 * lens fifteen centimetres above the wet asphalt" went genuinely low and "the lens
 * roughly seventy-five degrees above him" genuinely high. So the angle is reachable,
 * by saying where the lens is, never by naming the angle. Both lens cells also came
 * back as a distant full shot, which the message says, because that is the price.
 */
const ANGLE_ADJECTIVE: PromptAdvisoryRule = {
  code: "angle-adjective",
  pattern: /\b(?:low|high)[- ]angle\b|\b(?:low|high)\s+shot\s+looking\s+(?:up|down)\b|\b(?:bird|worm)(?:'?s)?[- ]eye\b/gi,
  message:
    "A camera angle named by adjective renders at eye level. Saying where the lens is did work, \"the lens fifteen centimetres above the wet asphalt\", and it also pulled the framing out to a distant full shot. Say where the lens is, or remove the angle.",
  measuredRef: "MEASURED_REFERENCE §8u, §8ah: \"a low shot looking up\" came back at eye level",
};

/** Rules that apply to a MOTION prompt. */
export const MOTION_PROMPT_RULES: readonly PromptAdvisoryRule[] = [
  CAMERA_EQUIPMENT,
  BREATHING,
  SLOWLY_ON_SUBJECT,
  NEGATION,
];

/**
 * For a motion box whose camera is owned by a SEPARATE control \u2014 the storyboard
 * panel's Motion field, whose own hint already says "leave the camera out; the
 * arrow carries it". Everything in `MOTION_PROMPT_RULES` still applies; this
 * adds the one rule that only makes sense where a camera picker exists.
 */
export const SUBJECT_MOTION_RULES: readonly PromptAdvisoryRule[] = [
  ...MOTION_PROMPT_RULES,
  CAMERA_ELSEWHERE,
];

/** Rules that apply to a COMPOSITION / keyframe instruction. */
export const COMPOSITION_RULES: readonly PromptAdvisoryRule[] = [
  NEGATION,
  TIGHT_TWO_SHOT,
  PROFILE_PAIR,
  REFERENCE_TALK,
  TRANSFORMED_COPY,
  WARDROBE_MODIFIER,
  BREATHING,
  FIGURE,
  ANGLE_ADJECTIVE,
];

/**
 * Apply a rule set to already-COMPOSED text. One finding per rule, quoting the
 * first match; a rule that fires twice does not need saying twice, and the
 * quoted text is there to be recognised, not enumerated.
 */
export function applyAdvisories(text: string, rules: readonly PromptAdvisoryRule[]): PromptAdvisory[] {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return [];
  const found: PromptAdvisory[] = [];
  for (const rule of rules) {
    /* Fresh lastIndex every time: these are module-level /g regexes. */
    rule.pattern.lastIndex = 0;
    const match = rule.pattern.exec(trimmed);
    if (match) found.push({ code: rule.code, match: match[0], message: rule.message });
  }
  return found;
}

/**
 * EVERY match of each rule, with where it starts, in text order. `applyAdvisories`
 * quotes the first match of each rule, which is all a box's note needs; the Lab's
 * Word check highlights each word in place, so it needs them all. The rules'
 * own patterns, run on the text as given (not trimmed), so each index points
 * into that text.
 */
export function locateAdvisories(text: string, rules: readonly PromptAdvisoryRule[]): LocatedPromptAdvisory[] {
  const source = text ?? "";
  if (!source.trim()) return [];
  const found: LocatedPromptAdvisory[] = [];
  for (const rule of rules) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`);
    for (const match of source.matchAll(pattern)) {
      if (!match[0]) continue;
      found.push({ code: rule.code, match: match[0], message: rule.message, measuredRef: rule.measuredRef, index: match.index ?? 0 });
    }
  }
  return found.sort((a, b) => a.index - b.index || a.code.localeCompare(b.code));
}
