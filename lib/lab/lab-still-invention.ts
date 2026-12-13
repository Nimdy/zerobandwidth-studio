/**
 * ✦ SUGGEST ON THE IMAGE TAB: A SUGGESTED STILL (owner, 2026-11-15).
 *
 * "we need the AI suggestion as well... but real suggestion not [filler] the AI suggestion should think about it and
 * not [filler]". Text → Video's Surprise me (lib/lab/lab-shot-invention.ts) is the model: the page rolls the sparks
 * (asked cold, a model returns its own average), the model writes IDEAS → CHOSEN → PROMPT so the weighing is part of
 * the recorded answer and shown on the page, and the words are then CHECKED against what this repo has measured about
 * how an image model reads a prompt (AGENTS.md); only what fails goes back once to be fixed.
 *
 * What the Image tab adds to that:
 *  - It reads THE FORM. No picture is a new picture from words. One picture is a change to image 1. Two or three are
 *    image 2's (and image 3's) subject brought into image 1, written in the house form the owner's takes use: "Put the
 *    woman from image 2 into image 1, standing on the floor ..., lit by the same light as image 1. Everything else in
 *    image 1 stays as it is." (lib/lab/lab-character-preset.ts; naming the pictures put her in on 4 of 4 seeds.)
 *  - It LOOKS at the pictures first, with the CPU vision model (preset look-at-picture), so a placement names a
 *    floor or a thing that is really in image 1 rather than inventing one that the edit would then draw. What it saw
 *    is context for the brain, never words in the prompt: a description of what a picture already shows is the
 *    defect (AGENTS.md "no description beats a wrong description"), and the checks flag it.
 *  - With words already in the box it improves THEIR idea (preset improve-still) instead of replacing it; what they
 *    chose on purpose (a close-up, a change of clothes) is not flagged against them.
 *
 * Nothing here is bound. The suggestion is shown beside the box and goes into it only when the artist presses Use;
 * Render still sends exactly the box. Client-safe and pure.
 */

import { SHOT_LIGHTS, SHOT_MOODS, SHOT_PLACES, SHOT_WHO } from "@/lib/lab/lab-shot-invention";

/** What the form holds: how many ordered pictures are in, which decides what kind of picture is suggested. */
export type StillKind = "words" | "edit" | "bring-one" | "bring-two";

export function stillKind(pictures: number): StillKind {
  return pictures <= 0 ? "words" : pictures === 1 ? "edit" : pictures === 2 ? "bring-one" : "bring-two";
}

export function stillKindIsEdit(kind: StillKind): boolean {
  return kind !== "words";
}

/** The "Kind:" line the brain reads. */
export const STILL_KIND_LINES: Readonly<Record<StillKind, string>> = Object.freeze({
  words: "a new picture drawn from words alone (no pictures are given)",
  edit: "a change to image 1, the one picture given",
  "bring-one": "image 2's subject brought into image 1",
  "bring-two": "image 2's and image 3's subjects brought into image 1",
});

/** One rolled spark, as the brain and the page read it. */
export interface StillSpark {
  readonly label: string;
  readonly value: string;
}

/*
 * THE SPARKS. A new picture reuses Surprise me's places, lights and moods (specific, filmable, none of them the
 * default a model reaches for) and its who list (deliberately not always one adult, and sometimes nobody). A still has
 * no "over five seconds", so its moment is an instant, and it gets a view and a look of its own.
 */
export const STILL_MOMENTS: readonly string[] = Object.freeze([
  "the instant before something falls",
  "a task half finished, just interrupted",
  "something just spilled and still spreading",
  "steam or smoke caught as it rises",
  "a gust catching hair, cloth or paper",
  "an animal arriving at the edge of the scene",
  "a small mistake that has just happened",
  "the quiet right after hard work",
  "something being handed from one to another",
  "one lamp or window lighting up",
  "a find held up to the light",
  "a laugh at something just out of the picture",
  "waiting for something that is late",
  "snow, petals, feathers or sparks hanging in the air",
]);

/** How the picture is seen: waist up or wider by default; the ground in front of a person puts them in the place (§8ak). */
export const STILL_VIEWS: readonly string[] = Object.freeze([
  "from the waist up, close enough to read the face, the place clear behind",
  "a full figure in the place, with the floor or ground in front of them",
  "wide: the place fills the picture and the subject is small within it",
  "from slightly below, looking up at the subject",
  "from above, looking down onto the scene",
  "from the knees up, standing off to one side of the picture",
  "deep in the place, with something close in the foreground at one edge",
]);

/** The look. Half photographs, half named media; a medium is named without what it is made on (§8bz). */
export const STILL_LOOKS: readonly string[] = Object.freeze([
  "a photograph in natural colour",
  "a photograph on grainy colour film",
  "a black and white photograph",
  "a bright, sharp photograph in daylight colour",
  "a photograph at dusk with deep shadows",
  "an oil painting with visible brushstrokes",
  "a watercolour painting",
  "a gouache painting",
  "an ink drawing with a wash of colour",
  "a two-colour linocut print",
]);

/** A change to one picture. Each keeps everything else in image 1 as it is. */
export const STILL_CHANGES: readonly string[] = Object.freeze([
  "the time of day changes",
  "the weather changes",
  "the season changes",
  "one creature arrives that belongs in this place",
  "one object is added that tells a small story",
  "the light comes from one new source",
  "the main subject is doing something else",
  "it becomes later: things used, moved or left behind",
  "it becomes a painting or drawing in one named medium",
]);

/** Where in image 1 a brought-in subject goes. */
export const STILL_WHERE: readonly string[] = Object.freeze([
  "on the left side, a few steps back",
  "on the right side, in the foreground",
  "in the middle distance, near the centre",
  "toward the back, small against the place",
  "in the foreground, off-centre",
]);

/** What a brought-in subject is doing. Hands hold or work something; nothing rests flat on a surface. */
export const STILL_POSES: readonly string[] = Object.freeze([
  "standing with the weight on one leg, turned three-quarters toward the viewer",
  "walking toward the viewer, mid-step",
  "sitting on something already in image 1",
  "crouching to look at something on the ground",
  "leaning one shoulder on something solid, arms folded",
  "standing still, looking straight at the viewer",
  "turning back toward the viewer over one shoulder",
  "busy with something held in both hands",
]);

/*
 * Two brought in: side by side facing the viewer, or one a step behind. Face to face puts both in profile, and the
 * owner rejected those frames by eye; changing the BLOCKING turned them, the adjective did not (MEASURED_REFERENCE §8am).
 */
export const STILL_PAIRS: readonly string[] = Object.freeze([
  "side by side, both facing the viewer",
  "one a step in front of the other, both turned toward the viewer",
  "one sitting, the other standing beside them, both facing the viewer",
  "one in the foreground at one side, the other further back at the other side",
]);

function pick<T>(list: readonly T[], random: () => number): T {
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))];
}

export interface StillRoll {
  readonly kind: StillKind;
  readonly sparks: readonly StillSpark[];
  /** A new picture with a person in it, who needs framing waist up or wider. Null when the roll does not decide it. */
  readonly person: boolean | null;
}

/**
 * One roll for this form. Improving the artist's own words rolls only a light for a new picture, and only for when
 * their words name none: their idea is the spark.
 */
export function rollStillSparks(input: { readonly pictures: number; readonly improving: boolean }, random: () => number = Math.random): StillRoll {
  const kind = stillKind(input.pictures);
  const spark = (label: string, value: string): StillSpark => Object.freeze({ label, value });
  if (input.improving) {
    return Object.freeze({
      kind,
      sparks: Object.freeze(kind === "words" ? [spark("Light, only if their words name none", pick(SHOT_LIGHTS, random))] : []),
      person: null,
    });
  }
  if (kind === "words") {
    const who = pick(SHOT_WHO, random);
    return Object.freeze({
      kind,
      sparks: Object.freeze([
        spark("Who", who.words),
        spark("Place", pick(SHOT_PLACES, random)),
        spark("Light", pick(SHOT_LIGHTS, random)),
        spark("Moment", pick(STILL_MOMENTS, random)),
        spark("Mood", pick(SHOT_MOODS, random)),
        spark("View", pick(STILL_VIEWS, random)),
        spark("Look", pick(STILL_LOOKS, random)),
      ]),
      person: who.person,
    });
  }
  if (kind === "edit") {
    return Object.freeze({
      kind,
      sparks: Object.freeze([spark("Change", pick(STILL_CHANGES, random)), spark("Light", pick(SHOT_LIGHTS, random)), spark("Mood", pick(SHOT_MOODS, random))]),
      person: null,
    });
  }
  return Object.freeze({
    kind,
    sparks: Object.freeze([
      spark("Where in image 1", pick(STILL_WHERE, random)),
      ...(kind === "bring-two" ? [spark("The two together", pick(STILL_PAIRS, random))] : []),
      spark(kind === "bring-two" ? "Doing" : "Image 2's subject is", pick(STILL_POSES, random)),
      spark("Mood", pick(SHOT_MOODS, random)),
    ]),
    person: null,
  });
}

/** What the vision model saw in one picture: three short lines, or its first words when it ignored the labels. */
export interface StillLook {
  readonly subject: string | null;
  readonly place: string | null;
  readonly light: string | null;
  /** All of it, on one line, for the page. */
  readonly text: string;
}

const LOOK_LABEL = (label: string) => new RegExp(`^[\\s*#_>-]*${label}\\s*[*_]*\\s*:[*_]*\\s*(.+)$`, "im");

export function parseStillLook(output: string | null | undefined): StillLook | null {
  const raw = (output ?? "").replace(/[*_`]+/g, "").trim();
  if (!raw) return null;
  const read = (label: string) => LOOK_LABEL(label).exec(raw)?.[1].trim().replace(/[.;]+$/, "") || null;
  const subject = read("SUBJECT");
  const place = read("PLACE");
  const light = read("LIGHT");
  const text = subject || place || light
    ? [subject && `subject: ${subject}`, place && `place: ${place}`, light && `light: ${light}`].filter(Boolean).join("; ")
    : raw.replace(/\s+/g, " ").slice(0, 300);
  return Object.freeze({ subject, place, light, text });
}

/** The "Image N" line the brain reads. A brought-in picture's own background and light are not used, so only its subject goes. */
export function stillPictureLine(index: number, kind: StillKind, look: StillLook | null): string {
  const role = index === 0 ? (kind === "edit" ? "the picture that is changed" : "the picture everything goes into") : "brought in";
  if (!look) return `Image ${index + 1}, ${role}: not seen, so name nothing in it${index === 0 ? " except its floor or ground" : ""}.`;
  if (index === 0) return `Image ${index + 1}, ${role}: ${look.text}.`;
  return `Image ${index + 1}, ${role}: ${look.subject ?? look.text}. Its own background and light are not used.`;
}

/** The text the brain is sent: the kind, their words when improving, what each picture holds, the sparks. */
export function stillInventionInput(input: {
  readonly kind: StillKind;
  readonly words: string | null;
  readonly pictures: number;
  readonly looks: readonly (StillLook | null)[];
  readonly sparks: readonly StillSpark[];
}): string {
  return [
    `Kind: ${STILL_KIND_LINES[input.kind]}`,
    ...(input.words !== null ? [`Their words: ${input.words.trim()}`] : []),
    ...Array.from({ length: Math.min(3, input.pictures) }, (_, index) => stillPictureLine(index, input.kind, input.looks[index] ?? null)),
    ...input.sparks.map((spark) => `${spark.label}: ${spark.value}`),
  ].join("\n");
}

/* ------------------------------------------------------------------ the checks ------------------------------------------------------------------ */

export type StillRule =
  | "text" | "camera" | "simile" | "negation" | "double" | "figure" | "substrate" | "wardrobe" | "hands"
  | "framing" | "close-up" | "facing" | "pictures" | "placement" | "light" | "keep" | "describes" | "praise" | "length";

/** One thing the checker found: the words that asked for it, what to tell the artist, and what to ask the brain to fix. */
export interface StillPromptProblem {
  readonly rule: StillRule;
  readonly phrase: string;
  /** Shown to the artist, beside the words. */
  readonly words: string;
  /** One line of the fix request. */
  readonly fix: string;
}

export interface StillCheckContext {
  readonly kind: StillKind;
  /** A new picture with a person in it (framing waist up or wider). Ignored for an edit, whose framing is image 1's. */
  readonly person: boolean;
  /** The artist's own words, when the suggestion improves them: what they chose on purpose is not flagged. */
  readonly typed: string | null;
}

/** Most words a suggested still may run to; the house edits run to about fifty. */
export const STILL_MAX_WORDS = 150;

const GARMENT = "(?:jackets?|coats?|raincoats?|parkas?|shirts?|t-shirts?|tees?|blouses?|sweaters?|jumpers?|hoodies?|cardigans?|vests?|waistcoats?|dress(?:es)?|skirts?|jeans|trousers|pants|shorts|leggings|overalls|aprons?|uniforms?|robes?|kimonos?|scarf|scarves|gloves|mittens|hats?|caps?|beanies?|helmets?|boots|shoes|sneakers|trainers|sandals|heels|socks|belts?|suits?|cloaks?|capes?|ponchos?)";

interface Check {
  readonly rule: StillRule;
  readonly pattern: RegExp;
  readonly applies?: (context: StillCheckContext) => boolean;
  /** A phrase the artist typed is their choice, not a defect. */
  readonly respectsTyped?: boolean;
  readonly words: (phrase: string) => string;
  readonly fix: (phrase: string) => string;
}

const bringing = (context: StillCheckContext) => context.kind === "bring-one" || context.kind === "bring-two";
const editing = (context: StillCheckContext) => stillKindIsEdit(context.kind);
const newPerson = (context: StillCheckContext) => context.kind === "words" && context.person;

const CLOSE_UP = /\b(?:extreme\s+)?close[-\s]?up\b|\bheadshot\b|\bhead\s+and\s+shoulders\b|\bface\s+fills\b|\btight\s+on\s+(?:the|his|her|their)\s+face\b/i;
/* What a picture already shows: "image 1 shows ...", or a look the picture carries (an action such as closing the eyes is not one). */
const DESCRIBES_PICTURE = /\b(?:image\s*[123]\s+(?:shows|is|has|contains|depicts|features)|(?:in|from)\s+image\s*[123]\s*,?\s+(?:there\s+(?:is|are)|we\s+see)|(?:long|short|curly|straight|wavy|dark|black|blonde?|brown|red|ginger|grey|gray|white|silver|auburn|braided|cropped|shaved)\s+(?:hair|curls|braids?|ponytail)|(?:blue|green|brown|hazel|grey|gray|dark|amber|pale)\s+eyes|(?:pale|dark|fair|olive|tanned|tan|brown|light|freckled)\s+skin|freckles|beard|moustache|mustache|complexion|cheekbones|tattoos?)\b/i;

/* Each is a measured failure (AGENTS.md, MEASURED_REFERENCE) or the house form for an edit; the advice names which. */
const CHECKS: readonly Check[] = [
  {
    rule: "text",
    pattern: /["“][^"”]{1,60}["”]|\b(?:signs?|signboards?|labels?|logos?|captions?|posters?|banners?|billboards?|headlines?|lettering|inscriptions?|subtitles?|graffiti|handwriting|written|(?:that|which)\s+(?:reads|says))\b/i,
    words: (phrase) => `"${phrase}": written words and signs come back as lettering in the picture.`,
    fix: (phrase) => `It names written words or a sign ("${phrase}"). Remove it, or replace it with an object that carries no writing.`,
  },
  {
    rule: "camera",
    pattern: /\b(?:cameras?|camcorders?|lens(?:es)?|tripods?|dolly|dollies|drones?|gimbals?|steadicam)\b/i,
    words: (phrase) => `"${phrase}": camera equipment named in a prompt gets drawn into the picture. Say how it is seen instead ("seen from below").`,
    fix: (phrase) => `It names camera equipment ("${phrase}"). Say how the scene is seen instead, with no equipment.`,
  },
  {
    rule: "simile",
    pattern: /\blike\s+(?:a|an|the|some)\b|\bas\s+(?:if|though)\b/i,
    words: (phrase) => `"${phrase}": a comparison's noun gets drawn as well as the thing it describes.`,
    fix: (phrase) => `It uses a comparison ("${phrase}"). Say literally what is seen instead.`,
  },
  {
    rule: "negation",
    pattern: /\b(?:no|not|never|without|nothing|none|nobody|neither|nor)\b|\b\w+n['’]t\b/i,
    words: (phrase) => `"${phrase}": a negation puts the word it negates into the picture. Say what is there instead.`,
    fix: (phrase) => `It uses a negation ("${phrase}"). Say what is there instead of what is absent.`,
  },
  {
    rule: "double",
    pattern: /\b(?:(?:her|his|their|its)\s+(?:reflection|silhouette|mirror\s+image|double|twin)|reflection\s+of|silhouette\s+of|mirror\s+image|in\s+(?:the|a)\s+mirror|(?:a|the)\s+mirror)\b/i,
    words: (phrase) => `"${phrase}": a reflection, mirror or silhouette of someone is drawn as a second person.`,
    fix: (phrase) => `It describes a copy of someone or a mirror ("${phrase}"). Remove it.`,
  },
  {
    rule: "figure",
    pattern: /\b(?:a|an|the|one|two|three|lone|single|distant|small|tiny|dark|solitary|hooded|shadowy|human|tall|lonely)\s+figures?\b/i,
    words: (phrase) => `"${phrase}": "a figure" is drawn as a figure-shaped thing (a flat white cut-out in one measured sketch). Name the kind of person: a woman, a boy, an old fisherman.`,
    fix: (phrase) => `It says "${phrase}". Name the kind of person instead (a woman, an old man, a girl).`,
  },
  {
    rule: "substrate",
    pattern: /\bon\s+(?:(?:toned|white|cream|off-white|brown|grey|gray|black|tan|textured|rough|thick|handmade|cold-pressed|hot-pressed|watercolou?r|kraft|rice|aged|yellowed|stretched|primed|raw)\s+)*(?:paper|canvas|parchment|vellum|cardboard|card|board|panel|linen)(?=\s*(?:[.,;:]|$)|\s+(?:with|in|and|using|that|where)\b)|\b(?:paper|canvas)\s+(?:texture|grain|border)\b|\bdeckled\s+edges?\b/i,
    words: (phrase) => `"${phrase}": naming what a medium is made on draws the sheet itself, border and all (4 of 35 stills in one measured run). Name the medium alone: "a gouache painting".`,
    fix: (phrase) => `It names what the medium is made on ("${phrase}"). Name the medium alone, with no paper, canvas or board.`,
  },
  {
    rule: "wardrobe",
    pattern: new RegExp(`\\b${GARMENT}(?:\\s*,\\s*|\\s+and\\s+|\\s+over\\s+)(?:[\\w'-]+\\s+){0,4}?${GARMENT}\\s+(?:\\w+(?:ing|ed)\\b|(?:at|by)\\s+(?:his|her|their)\\s+(?:sides?|hips?)\\b)`, "i"),
    words: (phrase) => `"${phrase}": a phrase right after a list of clothes is read as belonging to the last garment ("boots hanging at his side" put boots in a hand). Put the action first, or end the sentence after the clothes.`,
    fix: (phrase) => `A phrase follows a list of clothes and attaches to the last garment ("${phrase}"). Move the action before the clothes or into its own sentence.`,
  },
  {
    rule: "hands",
    pattern: /\b(?:hands?|palms?|fingers|fists?|forearms?|elbows?)\s+(?:\w+\s+){0,2}?(?:rest(?:s|ing)?|placed|laid|lying|flat|pressed|propped|planted|spread)\b[^.]{0,30}?\b(?:on|upon|against|across)\s+(?:the|a|an|his|her|their)\b|\b(?:rest(?:s|ing)?|plac(?:es|ing)|lay(?:s|ing)?|press(?:es|ing)|plant(?:s|ing)|prop(?:s|ping))\s+(?:his|her|their|both|one|a)\s+(?:\w+\s+)?(?:hands?|palms?|fists?|elbows?|forearms?)\s+(?:flat\s+)?(?:on|upon|against|across)\b|\b(?:hands?|palms?)\s+(?:flat\s+)?on\s+(?:the|a|an|his|her|their)\s+(?:\w+\s+){0,2}?(?:table|tabletop|counter|desk|bar|railing|rail|ledge|bench|workbench|worktop|sill|shelf|surface|piano)\b/i,
    words: (phrase) => `"${phrase}": hands posed on a surface come back with extra or missing fingers (three hands on one measured tabletop). Give the hands something to hold, or frame them out.`,
    fix: (phrase) => `Hands are posed on a surface ("${phrase}"). Give the hands something to hold, or leave them out of the picture.`,
  },
  {
    rule: "close-up",
    pattern: CLOSE_UP,
    applies: newPerson,
    respectsTyped: true,
    words: (phrase) => `"${phrase}": a close-up is a deliberate choice. Framed this tight a person floats in front of the place; waist up or wider puts the ground in front of them (MEASURED_REFERENCE §8ak).`,
    fix: (phrase) => `It frames the person as a close-up ("${phrase}"). Frame them from the waist up or wider, with the place around them.`,
  },
  {
    rule: "facing",
    pattern: /\bface[-\s]to[-\s]face\b|\bfacing\s+each\s+other\b|\blook(?:s|ing)?\s+(?:at|into)\s+each\s+other\b/i,
    respectsTyped: true,
    words: (phrase) => `"${phrase}": two people facing each other are drawn in profile, and those frames were rejected by eye; side by side facing the viewer, or one a step behind, reads (MEASURED_REFERENCE §8am). Change where they stand, not an adjective.`,
    fix: (phrase) => `Two people face each other ("${phrase}"). Put them side by side, or one a step behind the other, both turned toward the viewer.`,
  },
  {
    rule: "describes",
    pattern: DESCRIBES_PICTURE,
    applies: editing,
    respectsTyped: true,
    words: (phrase) => `"${phrase}": the picture already shows this. Words about what a picture shows compete with it, and when they disagree the words win (AGENTS.md: no description beats a wrong description).`,
    fix: (phrase) => `It describes what a picture already shows ("${phrase}"). Remove the description; the picture carries it.`,
  },
  {
    rule: "describes",
    pattern: /\b(?:wearing|dressed\s+in|outfit)\b/i,
    applies: bringing,
    respectsTyped: true,
    words: (phrase) => `"${phrase}": image 2 already shows what they wear. Words about it compete with the picture, and when they disagree the words win.`,
    fix: (phrase) => `It describes the clothes of someone a picture shows ("${phrase}"). Remove it; the picture carries them.`,
  },
  {
    rule: "praise",
    pattern: /\b(?:cinematic|stunning|breathtaking|ethereal|epic|masterpiece|award[-\s]winning|hyper[-\s]?realistic|highly\s+detailed|ultra[-\s]detailed|high\s+quality|best\s+quality|trending|[48]k)\b/i,
    words: (phrase) => `"${phrase}": a praise word describes nothing the model can draw.`,
    fix: (phrase) => `It uses a praise word ("${phrase}"). Remove it.`,
  },
];

const FRAMING = /\b(?:from\s+the\s+(?:waist|hips|knees|thighs|chest)\s+up|(?:waist|knees|chest)[-\s]up|full[-\s](?:length|figure|body)|head\s+to\s+(?:toe|foot)|whole\s+figure|wide\s+(?:view|shot|picture)|small\s+(?:in|within|against)\s+(?:the|a)|in\s+the\s+(?:distance|middle\s+distance|background)|from\s+(?:a\s+distance|far\s+off|far\s+away|across))\b/i;
const PLACED = /\b(?:stand(?:s|ing)?|sit(?:s|ting)?|seated|kneel(?:s|ing)?|crouch(?:es|ing)?|squat(?:s|ting)?|walk(?:s|ing)?|lie(?:s)?|lying|perch(?:es|ed|ing)?|lean(?:s|ing)?|set|placed)\b[^.]{0,60}?\b(?:on|upon)\b/i;
const IMAGE_LIGHT = /\b(?:same|matching)\s+(?:[\w-]+\s+){0,3}light\b|\blit\s+(?:by|with|from)\b[^.]*\bimage\s*1\b|\bimage\s*1['’]?s\s+(?:own\s+)?light\b/i;
const KEEPS = /\b(?:stays?|remains?|kept|keeps?)\b[^.]{0,30}?\b(?:as\s+(?:it|they)\s+(?:is|are)|the\s+same|unchanged|exactly)\b|\bunchanged\b/i;
/** Does the artist's own idea have a person in it, as far as words can tell? (Improving their words: their idea decides.) */
export function stillWordsHavePerson(words: string): boolean {
  return /\b(?:\w*(?:man|men|woman|women)|boys?|girls?|child(?:ren)?|kids?|person|people|baby|toddler|teen(?:ager)?s?|lady|ladies|he|she|him|his|hers?)\b/i.test(words);
}

function quote(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * What the measured rules and the house form say about these words. An empty list is a clean answer. `typed` are the
 * artist's own words when improving them: a close-up or a description they wrote themselves is their choice.
 */
export function stillPromptProblems(prompt: string, context: StillCheckContext): readonly StillPromptProblem[] {
  const problems: StillPromptProblem[] = [];
  const text = prompt.trim();
  const typed = context.typed?.trim() ?? "";
  const chosen = (phrase: string) => typed.length > 0 && new RegExp(`(?<![\\p{L}\\p{N}_])${quote(phrase)}(?![\\p{L}\\p{N}_])`, "iu").test(typed);

  if (newPerson(context) && !FRAMING.test(text) && !CLOSE_UP.test(text)) {
    problems.push({
      rule: "framing",
      phrase: text.split(/\s+/).slice(0, 4).join(" "),
      words: "It does not say how much of the person is seen. Waist up or wider puts the ground in front of them and stands them in the place; framed tighter they read as pasted on (MEASURED_REFERENCE §8ak).",
      fix: "Say how much of the person is seen: from the waist up, a full figure, or wide with them small in the place.",
    });
  }
  if (bringing(context)) {
    for (const number of context.kind === "bring-one" ? [1, 2] : [1, 2, 3]) {
      if (!new RegExp(`\\bimage\\s*${number}\\b`, "i").test(text)) {
        problems.push({
          rule: "pictures",
          phrase: `image ${number}`,
          words: `It does not name image ${number}. Naming the pictures ("the woman from image 2") put the character in on 4 of 4 seeds in the study, against 1 of 4 for words that named none (one frame).`,
          fix: `Name image ${number} by its number, as in "the woman from image 2" and "into image 1".`,
        });
      }
    }
  }
  if (bringing(context) && !PLACED.test(text)) {
    problems.push({
      rule: "placement",
      phrase: "where they stand",
      words: "It does not say what they stand or sit on in image 1. Standing them on its floor or ground puts them in the place rather than pasted in front of it (MEASURED_REFERENCE §8ak).",
      fix: "Say what image 2's subject stands or sits on in image 1, and where, as in \"standing on the floor at the left\".",
    });
  }
  if (bringing(context) && !IMAGE_LIGHT.test(text)) {
    problems.push({
      rule: "light",
      phrase: "the light",
      words: "It does not light them by image 1's light. A brought-in subject keeps the light of its own picture otherwise (edits into the owner's places came out lit like the studio); \"lit by the same light as image 1\" is the house wording.",
      fix: "Add \"lit by the same light as image 1\" to the subject brought in.",
    });
  }
  if (editing(context) && !KEEPS.test(text)) {
    problems.push({
      rule: "keep",
      phrase: "what stays",
      words: "It does not say what in image 1 stays. The house form ends \"Everything else in image 1 stays as it is.\", which keeps the edit to the change asked for.",
      fix: "End with the sentence \"Everything else in image 1 stays as it is.\"",
    });
  }
  for (const check of CHECKS) {
    if (check.applies && !check.applies(context)) continue;
    const match = check.pattern.exec(text);
    if (!match) continue;
    if (check.respectsTyped && chosen(match[0])) continue;
    problems.push({ rule: check.rule, phrase: match[0], words: check.words(match[0]), fix: check.fix(match[0]) });
  }
  const count = text.split(/\s+/).filter(Boolean).length;
  if (count > STILL_MAX_WORDS) {
    problems.push({
      rule: "length",
      phrase: `${count} words`,
      words: `${count} words: a long prompt loses its later sentences; the house edits run to about fifty.`,
      fix: `It is ${count} words long. Shorten it to under 100 words, keeping the subject, the place, the light and the look.`,
    });
  }
  return Object.freeze(problems.map((problem) => Object.freeze(problem)));
}

/** The text the fix call is sent: the prompt and only its problems. */
export function stillRepairInput(prompt: string, problems: readonly StillPromptProblem[]): string {
  return [`Prompt: ${prompt}`, "", "Problems to fix:", ...problems.map((problem) => `- ${problem.fix}`)].join("\n");
}

/** What the page says each rule is about, in a few words. */
export const STILL_RULE_WORDS: Readonly<Record<StillRule, string>> = Object.freeze({
  text: "written words",
  camera: "camera equipment",
  simile: "a comparison",
  negation: "a negation",
  double: "a copy of someone",
  figure: "\"a figure\"",
  substrate: "what the medium is made on",
  wardrobe: "a phrase after the clothes",
  hands: "hands on a surface",
  framing: "the framing",
  "close-up": "a close-up",
  facing: "two people facing each other",
  pictures: "the pictures' numbers",
  placement: "where they stand",
  light: "image 1's light",
  keep: "what stays",
  describes: "a description of a picture",
  praise: "a praise word",
  length: "the length",
});
