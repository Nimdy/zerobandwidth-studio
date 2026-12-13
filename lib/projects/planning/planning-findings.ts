import BOARD_VOCABULARY from "../board-lint-vocabulary.json" with { type: "json" };
import PLANNING_VOCABULARY from "./planning-vocabulary.json" with { type: "json" };
import { sha256Hex } from "@/lib/comfy/template-parity";
import { lintStoryboardBoard, type StoryboardBoardFindingCode } from "@/lib/projects/board-lint";
import { applyAdvisories, COMPOSITION_RULES, type PromptAdvisoryRule } from "@/lib/projects/prompt-advisories";
import { DIRECTOR_COMPOSER_VERSION } from "./compose-panel";
import { contentWords } from "./leak-check";
import { namedColourNames } from "./named-colours";

/**
 * WHAT A PLANNING PASS'S WORDS ARE HELD TO, before any of them reaches a
 * panel (ARTIST_DIRECTOR_DESIGN §4.7, §6.3, §8.1).
 *
 * The board checks (`board-lint.ts`) own the rules for words that get drawn --
 * lettering, crew jargon, halos, transformed copies, hex codes, names -- and
 * they read a BOARD. A pass writes pitches, places, finishes and props long
 * before there is one, so this module hands each field of an artifact to those
 * same rules as a probe panel and keeps what they say. One owner per rule
 * (R12): nothing here restates a pattern the board checks already hold.
 *
 * What the board has no rule for yet, and a measured brain answer showed
 * (the design review's pitch probe, `vb_pitch.md`, 2026-09-24), is added here from
 * `planning-vocabulary.json`: a hand placed on an object ("leans against a
 * turning brass valve"), wardrobe written by the brain ("walks barefoot" then
 * "black leather Chelsea boots"), wet words on a dry world ("water
 * droplets"), a label with a colon, a negation, a brand or a quality token.
 *
 * RENDER-BOUND OR NOT. A field that will be composed into a picture (a place
 * paragraph, a key frame's words, a finish sentence, the world sentence) is
 * held at the Director's severity. A field only the artist and later passes
 * read (a logline, a risk, a pitch's reasoning) is reported and never retaken
 * over a word choice.
 *
 * A FINDING HERE IS A RECORD, not a rewrite: the pass that raised it retakes
 * (at most twice, design §9.5), and whatever remains is stored beside the
 * artifact for the artist to read. Pure: no store, no clock, no model.
 */

export type PlanningFindingSeverity = "block" | "gate" | "report";

export interface PlanningFinding {
  /** A board rule's code (W1, S7, ...) or one of this module's (HANDS, WARDROBE, ...). */
  readonly code: string;
  readonly severity: PlanningFindingSeverity;
  /** The artifact field, as a path ("pitches[1].places[0].oneLine"). */
  readonly path: string;
  readonly message: string;
  /** The exact words that matched, so a false positive is dismissed at a glance. */
  readonly match?: string;
  /** For a leak: the other source the words were found in. */
  readonly source?: string;
  /**
   * Whether this finding asks for a retake. Absent: a block or gate does and a
   * report does not. "once": one retake per pass at most (the divergence
   * check, design §4.7, which retakes once and then records). "never":
   * recorded only.
   */
  readonly retake?: "once" | "never";
  readonly measuredRef?: string;
  /**
   * What the next attempt's prompt says about this finding, when the message
   * must not be sent: a leak's message quotes ANOTHER project's words and
   * names it, and a retake that carried them would put that piece into this
   * one's prompt (NO BLEED 1). The stored finding keeps both for the artist.
   */
  readonly retakeNote?: string;
}

export interface PlanningProseField {
  readonly path: string;
  readonly text: string;
  /** Composed into a picture later: held at the Director's severity. */
  readonly renderBound: boolean;
}

export interface PlanningProseOptions {
  /** Names that must never be written (the official cast, every library character): W22. */
  readonly names?: readonly string[];
  /** Surface words ("wet", "droplets", "glaze") are allowed: only for a place declared wet or water (S7). */
  readonly surfaceWordsAllowed?: boolean;
  /** The piece allows drawn lettering (piece rules `allowLettering`). */
  readonly allowLettering?: boolean;
  /** Wardrobe and appearance words are allowed here (a presence written from the artist's words). */
  readonly wardrobeAllowed?: boolean;
  /** Person words are refused here (a place paragraph or a prop has nobody in it, §6.3). */
  readonly noPeople?: boolean;
  /** The words of a place nobody is in (2026-12-04): with nobody named, what "holds a" is never a hand. */
  readonly emptyPlace?: boolean;
  /** Framing words are refused here (a place paragraph carries no composition clause, §6.3 S8). */
  readonly noFraming?: boolean;
  /**
   * The picture has nobody in it, or is an open view where any figure is small
   * and far: light "from beneath" is the ground's there, not a screen under a
   * chin (the Worlds crystal surge; `heldLight.openFramePhrases`).
   */
  readonly openFrame?: boolean;
  /**
   * These words came from the artist's own style entry, copied byte for byte
   * (a Style Playground look): a grain word in them is theirs and is reported,
   * never retaken (GRAIN).
   */
  readonly artistWords?: boolean;
  /**
   * Run the board's own word rules (W1, W2, W5, W6, W9, W22) on these fields.
   * Default true; false where the caller already ran the board checks over
   * the same words at their real scope (a contract field, a place), so one
   * slip is one finding.
   */
  readonly boardWords?: boolean;
  /**
   * A Film Pitch has accepted story events in its recorded Notes. A visual
   * contact risk may change their staging, never remove the action or change
   * its operator and observer. The Notes remain the source in the prompt.
   */
  readonly preserveFilmStoryActions?: boolean;
}

/* ------------------------------------------------------------------ words */

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const PATTERNS = new Map<string, RegExp>();
/** Whole words or phrases, case-insensitive; a hyphen is part of a word, as in the board checks. */
function wordsIn(text: string, phrases: readonly string[]): string[] {
  if (!text || phrases.length === 0) return [];
  const key = phrases.join("\u0000");
  let pattern = PATTERNS.get(key);
  if (!pattern) {
    const alternation = [...phrases].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
    pattern = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${alternation})(?![\\p{L}\\p{N}_-])`, "giu");
    PATTERNS.set(key, pattern);
  }
  return [...new Set([...text.matchAll(pattern)].map((match) => match[0].toLowerCase()))];
}

/** Every whole-word match of the phrases, with where it starts, in text order. */
function phraseMatches(text: string, phrases: readonly string[]): { readonly text: string; readonly index: number }[] {
  if (!text || phrases.length === 0) return [];
  const alternation = [...phrases].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${alternation})(?![\\p{L}\\p{N}_-])`, "giu");
  return [...text.matchAll(pattern)].map((match) => ({ text: match[0].toLowerCase(), index: match.index ?? 0 }));
}

function except(text: string, phrases: readonly string[], exceptions: readonly string[]): string[] {
  const hits = wordsIn(text, phrases);
  if (hits.length === 0 || exceptions.length === 0) return hits;
  /* An exception is the longer phrase containing the hit ("coat of" is not a coat). */
  const covered = wordsIn(text, exceptions);
  return hits.filter((hit) => !covered.some((phrase) => phrase.includes(hit)));
}

const AMBIGUOUS_HOLDING = new Set(["holds a", "holding a", "holds an", "holding an"]);
/*
 * "The chamber holds a machine" describes contents, not a person's hand.
 * Deliberately conservative: only an explicit container subject, optionally
 * with ordinary place modifiers, is excluded. An unknown subject, a person
 * inside a chamber, or a chamber technician still raises the contact risk.
 */
const HOLDING_CONTAINER_SUBJECT = /^(?:the|a|an|this|that)\s+(?:(?:newly|recently)\s+)?(?:(?:revealed|opened|sealed|closed|empty|industrial|forgotten|abandoned|dark|large|small|steel)\s+){0,3}(?:chamber|room|corridor|hall|vault|container|box|crate|cabinet)\s*$/iu;
/*
 * "The air holds a quiet stillness" and "The atmosphere holds a quiet stillness" (the Four Seasons Film run,
 * 2026-11-19: two place paragraphs, each retaken for HANDS) describe the air, which has no hands. The same
 * conservative shape as the container: the clause's whole subject is the air or the atmosphere, after at most three
 * plain modifiers ("the still evening air"). A modifier may not be a joining word, so "the man in the air", "a woman
 * by the misty air" and every person subject still raise the contact risk.
 */
/* The sky, the light and the horizon hold no hands either (Four Seasons take 3, 2026-11-20: "The sky holds a steady
   gradient from pale blue to soft violet" gated a place's facet), and nor do water and the ground ("The water holds a
   mirror finish" gated the wheat field's lake the same night). */
/* A plain modifier is no joining word, and no second determiner or possessive either: one of those starts the noun's own
   phrase inside a person's, as the object of what they do ("The man watching the sky holds a lantern", "A girl facing
   the lake holds a lantern", both let through before the review of 2026-11-23). And a subject that names a person is
   never the air's or the picture's (`PERSON_NAMED`, tested beside these in `handContactIn`). */
const HOLDING_AIR_SUBJECT = /^(?:the|a|an|this|that)\s+(?:(?!(?:in|on|at|by|of|with|from|near|beside|behind|under|over|into|through|and|or|the|a|an|this|that|these|those|his|her|its|their|my|our|your)\s)[\p{L}-]+\s+){0,3}(?:air|atmosphere|sky|skies|light|horizon|water|waters|lake|pond|river|stream|sea|surface|mist|fog|ground|earth|snow|ice)\s*$/iu;
/*
 * Nor does the picture as a whole (the Director evaluation, 2026-11-23: "The scene holds a steady visual rhythm, defined
 * by natural texture and quiet atmospheric presence" gated Golden Wheat Field's facet as a hand, and the place pass was
 * retaken twice for it). The same shape as the air: a determiner, at most three plain modifiers, and the scene, the
 * composition, the view, the landscape, the setting, the space or the picture as the clause's whole subject.
 * "The scene technician holds a lever", "A woman in the scene holds a lantern", "Scene holds a lantern", "The man
 * painting the scene holds a brush" and "A man painting scenes holds a brush" still raise it. "Image" is not on the list:
 * a mirror, reflected or ghostly image is a likeness of someone and is drawn as a person (§8ag), so "The mirror image
 * holds a cup" is a hand.
 */
const HOLDING_PICTURE_SUBJECT = /^(?:the|a|an|this|that)\s+(?:(?!(?:in|on|at|by|of|with|from|near|beside|behind|under|over|into|through|and|or|the|a|an|this|that|these|those|his|her|its|their|my|our|your)\s)[\p{L}-]+\s+){0,3}(?:scene|scenes|composition|view|vista|landscape|setting|space|picture)\s*$/iu;

/*
 * A THING THAT HOLDS (Four Seasons take 2, 2026-11-19: "A carved wooden table rests between the entrance and hearth,
 * holding a ceramic bowl of dried pine cones" was gated as a hand, and the place pass was retaken for it). The subject
 * is a piece of furniture, a fixture or a vessel after at most three plain modifiers, either the clause's own or, for a
 * participle after a comma ("…, holding a bowl"), the nearest clause's before it. Only when the sentence up to the hit names nobody:
 * "She stands by the table, holding a lantern" and "the woman at the table holding a cup" still raise the risk.
 */
/* A window holds its light (Four Seasons take 7, 2026-11-22: "Above the entrance, a rectangular glass pane holds a steady,
   warm illumination that spills outward onto the snow" gated the winter cabin as a hand). Its modifiers are the air's
   plain ones: "The waiter clearing the table holds a tray" holds the tray by hand (the review of 2026-11-23). */
const HOLDING_THING_SUBJECT = /^(?:the|a|an|this|that|its|their)\s+(?:(?!(?:in|on|at|by|of|with|from|near|beside|behind|under|over|into|through|and|or|the|a|an|this|that|these|those|his|her|its|their|my|our|your)\s)[\p{L}-]+\s+){0,3}(?:table|tables|shelf|shelves|bench|benches|trough|bowl|basket|tray|rack|counter|desk|ledge|mantel|mantelpiece|sill|windowsill|cupboard|drawer|chest|case|stand|pedestal|niche|alcove|hook|hooks|post|beam|cart|wagon|barrel|crate|box|cabinet|jar|vase|pot|basin|tank|frame|wall|walls|window|windows|windowpane|windowpanes|pane|panes)\b/iu;
const PERSON_NAMED = /\b(?:she|he|they|her|his|him|their|them|woman|women|man|men|girl|boy|person|people|figure|child|hand|hands|arm|arms|finger|fingers)\b/iu;

/** `nobody`: a place's words that name nobody, where what "holds a" is never a hand (2026-12-04: an inlet "holding a smooth sheet of sky blue water"). */
function handContactIn(text: string, nobody = false): string[] {
  const hits = phraseMatches(text, PLANNING_VOCABULARY.hands.phrases).filter((hit) => {
    if (!AMBIGUOUS_HOLDING.has(hit.text)) return true;
    if (nobody) return false;
    const before = text.slice(0, hit.index).split(/[,;:.!?]+|\s+(?:and|but|while|then)\s+/iu).at(-1)?.trim() ?? "";
    if (HOLDING_CONTAINER_SUBJECT.test(before)) return false;
    if ((HOLDING_AIR_SUBJECT.test(before) || HOLDING_PICTURE_SUBJECT.test(before)) && !PERSON_NAMED.test(before)) return false;
    const sentence = text.slice(0, hit.index).split(/[.!?]+/u).at(-1)?.trim() ?? "";
    /* "…, holding a": the nearest clause before the comma ("Beside the door, an old stone trough sits low, holding a …"). */
    const clause = before || (sentence.split(/[,;:]+/u).map((part) => part.trim()).filter(Boolean).at(-1) ?? "");
    return !(HOLDING_THING_SUBJECT.test(clause) && !PERSON_NAMED.test(sentence));
  });
  const covered = wordsIn(text, PLANNING_VOCABULARY.hands.exceptions);
  return [...new Set(hits.map((hit) => hit.text))].filter((hit) => !covered.some((phrase) => phrase.includes(hit)));
}

/* The owner's rules, by their code, as the board checks compose them. */
function advisoryRule(code: string): PromptAdvisoryRule {
  const rule = COMPOSITION_RULES.find((candidate) => candidate.code === code);
  if (!rule) throw new Error(`prompt-advisories no longer has a "${code}" rule; planning-findings composes it.`);
  return rule;
}

/*
 * A LABEL AND A COLON inside a picture description is printed as a caption
 * (vbible CRAFT, §8k leak): a few words of name at the head of a sentence or
 * a clause ("Cold light: a single beam"). A colon that ends a whole clause
 * ("The field is now lined with fire: tall columns of orange flame ...") is
 * punctuation, and four of the 24 Worlds texts that rendered clean on
 * 2026-09-25/26 used one. Times ("10:30") are not labels.
 */
const COLON_LABEL_MAX_WORDS = 4;

/** The labels a text writes before a colon: at most four words, letters only, at the head of its sentence or clause. */
export function colonLabelsIn(text: string): string[] {
  const labels: string[] = [];
  for (const colon of text.matchAll(/:(?=\s|$)/g)) {
    const before = text.slice(0, colon.index ?? 0);
    const start = Math.max(...[".", "!", "?", ";", ",", "\n", "(", "\u2014"].map((mark) => before.lastIndexOf(mark))) + 1;
    const label = before.slice(start).trim();
    if (!/^[\p{L}][\p{L}'\u2019 -]*$/u.test(label)) continue;
    if (label.split(/\s+/).length > COLON_LABEL_MAX_WORDS) continue;
    labels.push(`${label}:`);
  }
  return labels;
}

/* ------------------------------------------------------------- the checks */

/** The board rules a probe panel runs that are about words alone. */
const BOARD_WORD_CODES: ReadonlySet<StoryboardBoardFindingCode> = new Set(["W1", "W2", "W5", "W6", "W9", "W22"]);

/**
 * The board's word rules on each field, as a planned probe panel on a
 * Director board, so each rule is held at its Director severity. Only the
 * word rules are kept: a probe panel has no place, no size and no neighbours,
 * so the structure and variety rules would describe the probe, not the words.
 */
function boardWordFindings(fields: readonly PlanningProseField[], options: PlanningProseOptions): PlanningFinding[] {
  const live = fields.filter((field) => field.text.trim().length > 0);
  if (live.length === 0) return [];
  const panels = live.map((field, index) => ({
    id: `field.${index}`,
    order: index,
    sceneNumber: 1,
    sketchPrompt: field.text,
    plan: {
      artifactId: "planning-prose",
      slot: index,
      placeId: null,
      facetId: null,
      presence: { kind: "anonymous" as const, what: "probe" },
      composerVersion: DIRECTOR_COMPOSER_VERSION,
      timing: "bars" as const,
      composedSha256: sha256Hex(field.text),
    },
  }));
  const findings = lintStoryboardBoard({
    board: { panels, casting: [] },
    songDurationSeconds: null,
    fps: 24,
    libraryNames: options.names ?? [],
    design: { pieceRules: { allowLettering: options.allowLettering === true } },
  });
  const out: PlanningFinding[] = [];
  for (const finding of findings) {
    if (!BOARD_WORD_CODES.has(finding.code) || finding.scope.kind !== "panel") continue;
    const field = live[Number(String(finding.scope.id).slice("field.".length))];
    if (!field) continue;
    /*
     * "low key" and "high key" are a REPORT on a board (rarely drawn, and the
     * approved board used them), but the craft rules say never, and a pass that
     * writes one into render-bound words is retaken rather than stored with a
     * note (review 2026-09-24).
     */
    const severity = !field.renderBound ? "report" : finding.code === "W2" && finding.severity === "report" ? "gate" : finding.severity;
    out.push({
      code: finding.code,
      severity,
      path: field.path,
      message: finding.message.replace(/^Panel \d+'s words/, `"${field.path}"`),
      ...(finding.match ? { match: finding.match } : {}),
      measuredRef: finding.measuredRef,
    });
  }
  return out;
}

function severityFor(field: PlanningProseField, severity: PlanningFindingSeverity): PlanningFindingSeverity {
  return field.renderBound ? severity : "report";
}

const HELD = PLANNING_VOCABULARY.heldLight;
/* A holding verb and a light noun within a few words of each other, either way round, in one clause. */
const HELD_LIGHT = new RegExp(
  `(?<![\\p{L}])(?:(?:${HELD.verbs.join("|")})(?:\\s+[\\p{L}'-]+){0,3}?\\s+(?:${HELD.lights.join("|")})|(?:${HELD.lights.join("|")})(?:\\s+[\\p{L}'-]+){0,1}?\\s+(?:${HELD.verbs.join("|")}))(?![\\p{L}])`,
  "giu",
);
const HALO_VERB = new RegExp(
  `(?<![\\p{L}])(?:${PLANNING_VOCABULARY.haloVerbs.words.join("|")})(?![\\p{L}])[^.;:!?]{0,30}?(?<![\\p{L}])(?:his|her|their|its|the|a)\\s+head(?![\\p{L}])`,
  "giu",
);
const MIRROR = /(?<![\p{L}])(?:mirror|mirrors|reflects|reflected|reflection)(?![\p{L}])/iu;

/**
 * A small light held, cupped, lifted or glowing from below: what is drawn as a
 * phone screen. In an open or figureless frame, light "from beneath" the
 * ground is the ground's (`openFramePhrases`).
 */
export function heldLightIn(text: string, options: { readonly openFrame?: boolean } = {}): string[] {
  const phrases = options.openFrame ? HELD.phrases.filter((phrase) => !HELD.openFramePhrases.includes(phrase)) : HELD.phrases;
  return [...new Set([
    ...[...text.matchAll(HELD_LIGHT)].map((match) => match[0].toLowerCase()),
    ...wordsIn(text, phrases),
  ])];
}

/** A copy of a person, in the shapes a pass writes around the board's own wording. */
export function transformedCopyIn(text: string): string[] {
  const hits = wordsIn(text, PLANNING_VOCABULARY.transformedCopy.phrases);
  for (const sentence of text.split(/(?<=[.;!?])\s+/)) {
    if (MIRROR.test(sentence)) hits.push(...wordsIn(sentence, PLANNING_VOCABULARY.transformedCopy.mirrorShows));
  }
  return [...new Set(hits)];
}

/** Words a clip sentence must never carry: equipment, and asking the view to hold still. */
export function motionForbiddenIn(text: string): string[] {
  return wordsIn(text, PLANNING_VOCABULARY.motionForbidden.phrases);
}

/**
 * Speed words (`speedWords`): what the slow-motion lane keeps out of its clip,
 * the list the composer drops a line for (`motionLineNamesSpeed`).
 */
export function speedWordsIn(text: string): string[] {
  return wordsIn(text, PLANNING_VOCABULARY.speedWords.phrases);
}

/** An action too small to slow down (`microMotion`): a weight shift, a lean, a breath. */
export function microMotionIn(text: string): string[] {
  return wordsIn(text, PLANNING_VOCABULARY.microMotion.phrases);
}

/**
 * A class or a relation where a named thing belongs (`motionPlaceholders`):
 * "a piece of the furniture", "one of the lights", "something", or a
 * placeholder in angle brackets. `things` are the place's own furniture and
 * lights, named exactly; each is taken out of the line first, so a light the
 * place itself calls "the light over the door" is a thing, not a placeholder.
 */
export function motionPlaceholdersIn(text: string, things: readonly string[] = []): string[] {
  let rest = text;
  for (const thing of [...things].sort((a, b) => b.length - a.length)) {
    const bare = thing.trim().replace(/[.\s]+$/, "").replace(/^(?:the|a|an)\s+/i, "");
    if (bare) rest = rest.replace(new RegExp(escapeRegExp(bare), "giu"), " ");
  }
  const bracketed = [...rest.matchAll(/<[^<>]*>?|>/g)].map((match) => match[0].trim().toLowerCase());
  return [...new Set([...wordsIn(rest, PLANNING_VOCABULARY.motionPlaceholders.phrases), ...bracketed])];
}
/** What MOTION-PLACEHOLDER says outside a shot list (the Lab's Word check), and where it was measured (the shot list's finding too). */
export const MOTION_PLACEHOLDER_RULE = Object.freeze({
  reason: "This names a class or a relation where a thing of the place belongs, and a clip draws something that satisfies it (\"what stands above\" drew a man in the ceiling). Name the piece of furniture or the light exactly, or give the action no target.",
  measuredRef: "MEASURED_REFERENCE §8bo (a relational destination was drawn as a figure, at two seeds)",
});

/* ------------------------------------------------- the spectacle's words -- */

/**
 * WHAT THE MUSIC IS NOT, IN A PICTURE (`musicWords`, MUSICWORD): a sound or
 * music word draws nothing, or is drawn as a screen, a graphic or a thing that
 * shares the word. The exceptions are the longer phrases where the word is
 * something else ("kicks up dust", "a drop of water", "skin tone").
 */
export function musicWordsIn(text: string): string[] {
  return except(text, PLANNING_VOCABULARY.musicWords.phrases, PLANNING_VOCABULARY.musicWords.exceptions);
}

/**
 * The retake note a music word earns: what the music does to matter, from the
 * spectacle vocabulary the prompts carry (`SPECTACLE_VOCABULARY`), so the next
 * answer has somewhere to go rather than only something to avoid.
 */
export const MUSICWORD_RETAKE =
  "The picture has no sound: a music or sound word draws nothing, or is drawn as a screen, a graphic or the thing that shares its name. "
  + "Write what the music DOES to the world's matter instead: a kick is a flat ring of light spreading across the floor or across water; "
  + "a low hit is a flat wave of dust bursting outward; a sub swell is ripples standing up in water; a peak is a light burning inside something "
  + "and shining out through splits across its surface.";

/** A timing given to a layer or a voice ("in time with the kick"): the model hears nothing and follows none (§8bi, §8br). */
export function timingWordsIn(text: string): string[] {
  return wordsIn(text, PLANNING_VOCABULARY.timingWords.phrases);
}

const RING_AIR_WORDS = 6;
const RINGS = PLANNING_VOCABULARY.ringsInAir;
/* A surface after the ring in its clause: "across the concrete floor", "out over the water". */
const FLAT_AFTER = new RegExp(
  `(?<![\\p{L}])(?:${[...RINGS.flatPrepositions].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})\\s+`
  + `(?:[\\p{L}'-]+\\s+){0,4}?(?:${RINGS.flatSurfaces.map(escapeRegExp).join("|")})(?![\\p{L}])`,
  "iu",
);

/** A text's clauses: split at punctuation and at the words that join two actions. */
function clausesOf(text: string): string[] {
  return text.split(/[,;:.!?]+|\s(?:and|while|then|as|until|where|which|with)\s/i).map((part) => part.trim()).filter(Boolean);
}

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

/**
 * A RING OF LIGHT IN THE AIR OR AROUND SOMEONE (RING-AIR): drawn as an upright
 * hoop, a bubble or a halo. The air or "around her" phrase must BIND to the
 * ring -- the same clause, within about six words of it -- and a floor or
 * water phrase after the ring lays it flat. Held sentence-wide, the rule
 * refused five measured-good texts whose rings lay across a floor while
 * another clause hung shards or slabs "in the air" (the Worlds cistern and
 * frozen rain, E3; 2026-09-26).
 */
export function ringsInAirIn(text: string): string[] {
  const hits: string[] = [];
  for (const clause of clausesOf(text)) {
    for (const ring of phraseMatches(clause, RINGS.rings)) {
      const after = clause.slice(ring.index + ring.text.length);
      if (FLAT_AFTER.test(after)) continue;
      const before = clause.slice(0, ring.index);
      const near = [
        ...phraseMatches(after, RINGS.air).filter((air) => wordCount(after.slice(0, air.index)) <= RING_AIR_WORDS),
        ...phraseMatches(before, RINGS.air).filter((air) => wordCount(before.slice(air.index + air.text.length)) <= RING_AIR_WORDS),
      ];
      if (near.length > 0) hits.push(`${ring.text} ... ${near[0].text}`);
    }
  }
  return [...new Set(hits)];
}

const CRACKS = PLANNING_VOCABULARY.glowingCracks;
const alternation = (phrases: readonly string[]) => [...phrases].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
/* A light word on a crack ("glowing cracks", "burning white fissures"), cracks OF light, or cracks that glow. */
const GLOWING_CRACK = new RegExp(
  `(?<![\\p{L}\\p{N}_-])(?:(?:${alternation(CRACKS.lights)})(?:\\s+[\\p{L}'-]+)?\\s+(?:${alternation(CRACKS.cracks)})`
  + `|(?:${alternation(CRACKS.cracks)})\\s+of\\s+(?:light|fire|flame|flames|glow)`
  + `|(?:${alternation(CRACKS.cracks)})\\s+(?:that\\s+|which\\s+)?(?:glow|glows|glowed|glowing|shine|shines|shone|shining|blaze|blazes|blazing|burn|burns|burning))(?![\\p{L}\\p{N}_-])`,
  "giu",
);

/** "Glowing cracks" in any of its shapes (CRACKS): drawn as lightning. */
export function glowingCracksIn(text: string): string[] {
  return [...new Set([...text.matchAll(GLOWING_CRACK)].map((match) => match[0].toLowerCase()))];
}

/** A simile's comparison word (SIMILE): the comparison is drawn. */
export function simileIn(text: string): string[] {
  return wordsIn(text, PLANNING_VOCABULARY.simile.phrases);
}

/** A phrase that is another object's everyday name (NAME-CLASH), with what to say instead. */
export function nameClashIn(text: string): { readonly phrase: string; readonly say: string }[] {
  return PLANNING_VOCABULARY.nameClash.entries.filter((entry) => wordsIn(text, [entry.phrase]).length > 0);
}

/**
 * A HAND AT WORK in a piece's allowed action (`hands` and `handWork`): every
 * allowed action is offered to the shot writer, and one done with the hands
 * is refused by HANDS in every shot it reaches, which is how "wedges clay"
 * came back as "shifts her weight" (2026-09-25).
 */
export function handActionIn(text: string): string[] {
  return [...new Set([...wordsIn(text, PLANNING_VOCABULARY.hands.phrases), ...wordsIn(text, PLANNING_VOCABULARY.handWork.phrases)])];
}

/* ------------------------------------------------------------ count laws -- */

const COUNT = "(?:exactly one|only one|just one|one single|a single|single|one)";
const EVERY = "(?:every|each|all|any)\\s+(?:frame|shot|panel|picture|image|scene)s?";
/*
 * A LAW THAT CAPS A COUNT PER FRAME: "one warm source in every frame", "Every
 * frame has exactly one warm source", "one ... per shot", "one dominant ...".
 */
const COUNT_LAW = new RegExp(
  `\\b${COUNT}\\b[^.;]{0,60}?\\b(?:in|of|across|throughout|within|for)\\s+${EVERY}\\b`
  + `|\\b${COUNT}\\b[^.;]{0,40}?\\bper\\s+(?:frame|shot|panel|picture|image|scene)\\b`
  + `|\\b${EVERY}\\b[^.;]{0,50}?\\b(?:has|have|holds|hold|carries|carry|shows|show|keeps|keep|contains|contain|is|are|with)\\b[^.;]{0,20}?\\b${COUNT}\\b`
  + "|\\b(?:one|a single|single)\\s+dominant\\b",
  "i",
);

/** The count law a sentence states, or null. */
export function countLawIn(text: string): string | null {
  return COUNT_LAW.exec(text)?.[0] ?? null;
}

/**
 * A LAW, AN ARC OR A LIGHT THAT CAPS A COUNT PER FRAME (COUNT-LAW): asked
 * again once, unless the artist's own words state a count law themselves.
 * The exemplar's "Every frame has exactly one warm source" became Love Has a
 * Shape's "a single dominant tube source in every frame" and "one made form
 * under one dominant neon colour", and the leak check, which counts five words
 * in a row, never saw the paraphrase (the wow lab, 2026-09-25). A law that
 * fixes how many of something each frame holds puts that thing in every frame
 * and holds the picture still while the music escalates.
 */
export function countLawFindings(
  fields: readonly { readonly path: string; readonly text: string }[],
  artistTexts: readonly string[] = [],
): PlanningFinding[] {
  if (artistTexts.some((text) => countLawIn(text) !== null)) return [];
  return fields.flatMap((field) => {
    const match = countLawIn(field.text);
    return match ? [{
      code: "COUNT-LAW", severity: "gate" as const, retake: "once" as const, path: field.path, match,
      message: `"${field.path}" caps a count in every frame ("${match}"). A law that fixes how many of something each frame holds puts that thing in every frame and keeps the picture from escalating with the music. Write what changes across the film instead.`,
      measuredRef: "the wow lab 2026-09-25: the example's 'Every frame has exactly one warm source' became 'a single dominant tube source in every frame' in Love Has a Shape",
    }] : [];
  });
}

/* ------------------------------------------------------------ voice forms -- */

const VOICE_FORM = PLANNING_VOCABULARY.voiceForm;
const WORLD_WORD_DROPPED: ReadonlySet<string> = new Set([
  ...PLANNING_VOCABULARY.genericWorldWords.words,
  ...VOICE_FORM.body,
  ...BOARD_VOCABULARY.person.words,
  /* A colour is not a material: "a red face" names nothing it is made of. */
  ...namedColourNames().flatMap((name) => name.split(/\s+/)),
].map((word) => word.toLowerCase()));

/* A plural and its singular are one material ("bricks", "brick"). */
function materialStem(word: string): string {
  return word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

/* Content words only (grammar and the composer's mechanics dropped, as the leak check drops them), three letters or more. */
function lowerWords(text: string): string[] {
  return contentWords(text).filter((word) => word.length >= 3);
}

/**
 * The world's own materials, as stems, from the words a pitch builds its
 * world from (its world sentence and anchors: what the world is made of and
 * built around, never the adjectives of its places): what a voice's form
 * must be made of.
 */
export function worldMaterialStems(texts: readonly string[]): ReadonlySet<string> {
  return new Set(texts.flatMap(lowerWords).filter((word) => !WORLD_WORD_DROPPED.has(word)).map(materialStem));
}

/**
 * A voice that takes a form (the wow lab, 2026-09-25; UNMEASURED). A voice
 * may be drawn as a form made of the world's OWN material -- a face rising in
 * low relief from the clay, "the same colour and grain" -- provided the words
 * name that material and carry no person noun (refused where the presence is
 * read, A5), no clothes (WARDROBE) and no skin. A form of no named material,
 * or of skin, is drawn as a person. A form that passes is still reported as
 * unmeasured: no face in a material has passed on two seeds.
 */
export function voiceFormFindings(
  fields: readonly { readonly path: string; readonly text: string }[],
  materials: ReadonlySet<string>,
): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  for (const field of fields) {
    const body = wordsIn(field.text, VOICE_FORM.body);
    if (body.length === 0) continue;
    const skin = wordsIn(field.text, VOICE_FORM.skin);
    if (skin.length > 0) {
      findings.push({
        code: "MATERIAL-FORM", severity: "gate", path: field.path, match: skin.join(", "),
        message: `"${field.path}" gives a voice a ${body.join(", ")} of ${skin.join(", ")}. A voice may take a form only in the world's own material; skin is drawn as a person.`,
        measuredRef: "the wow lab 2026-09-25 (the Ghost in the Clay: unmeasured)",
      });
      continue;
    }
    const named = lowerWords(field.text).map(materialStem).filter((word) => materials.has(word));
    if (named.length === 0) {
      findings.push({
        code: "MATERIAL-FORM", severity: "gate", path: field.path, match: body.join(", "),
        message: `"${field.path}" gives a voice a ${body.join(", ")} and names none of this world's materials. A voice may take a form only when the words say what it is made of, from the world's own material ("formed from the same ... , the same colour and grain"); a form of nothing is drawn as a person.`,
        measuredRef: "the wow lab 2026-09-25 (the Ghost in the Clay: unmeasured)",
      });
      continue;
    }
    findings.push({
      code: "MATERIAL-FORM-UNMEASURED", severity: "report", retake: "never", path: field.path, match: `${body.join(", ")} of ${[...new Set(named)].join(", ")}`,
      message: `"${field.path}" draws a voice as a ${body.join(", ")} made of ${[...new Set(named)].join(", ")}. This is unmeasured: no form in a material has passed on two seeds yet, and a face may come back as a person or as skin. Open the still before building on it.`,
      measuredRef: "the wow lab 2026-09-25: the Ghost in the Clay cell, not yet run on two seeds",
    });
  }
  return findings;
}

/* ----------------------------------------------------- the plan's own words -- */

/*
 * A NAME FROM THE PLAN'S OWN FIELDS, IN WORDS THAT ARE DRAWN (IDENT). The Film place schema calls its lights
 * `practicalLights`, and the Four Seasons Film run (2026-11-19) wrote "The practicalLights along the cabin eaves" into
 * a place paragraph and its light entry; both were accepted with no finding. No English word is written camelCase or
 * snake_case, so such a token is the planner's schema showing through. A PascalCase token counts only with two humps
 * of at least two lower-case letters each ("PracticalLights"), so "McKenzie", "iPhone", "macOS" and "kWh" are not
 * identifiers here.
 */
const IDENTIFIER = /(?<![\p{L}\p{N}_'’-])(?:[a-z]{2,}[a-z0-9]*(?:[A-Z][a-z0-9]+)+|[A-Z][a-z]{2,}[a-z0-9]*(?:[A-Z][a-z]{2,}[a-z0-9]*)+|[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+)(?![\p{L}\p{N}_'’-])/gu;

/** The camelCase, PascalCase or snake_case tokens a text writes, as written. */
export function identifiersIn(text: string): string[] {
  return [...new Set([...text.matchAll(IDENTIFIER)].map((match) => match[0]))];
}

/** An identifier as the plain words it stands for ("practicalLights" -> "practical lights"). */
function identifierWords(token: string): string {
  return token.replace(/_+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim().toLowerCase();
}

/** The planner's own instruction terms (`plannerMeta`, META): "three concrete destinations". */
export function plannerMetaIn(text: string): string[] {
  return wordsIn(text, PLANNING_VOCABULARY.plannerMeta.phrases);
}

const MASS = PLANNING_VOCABULARY.massNouns;
/*
 * "a" or "an", up to three modifiers that are not joining words, a class noun, and then what ends a noun phrase: a
 * mark, the end, or a verb or preposition from `massNouns.after`. A noun used as a modifier ("a furniture store", "an
 * equipment rack") is followed by its head noun, so it never matches; nor does "a piece of furniture".
 */
const MASS_NOUN_ARTICLE = new RegExp(
  `(?<![\\p{L}\\p{N}_-])(?:a|an)\\s+(?:(?!(?:${alternation(MASS.joins)})\\s)[\\p{L}'’-]+\\s+){0,3}?(?:${alternation(MASS.nouns)})`
  + `(?=\\s*(?:[,.;:!?]|$)|\\s+(?:${alternation(MASS.after)})(?![\\p{L}\\p{N}_-]))`,
  "giu",
);

/** "A simple wooden furniture" (MASS-NOUN): an article on a word that names a class of things, not one thing. */
export function massNounArticleIn(text: string): string[] {
  return [...new Set([...text.matchAll(MASS_NOUN_ARTICLE)].map((match) => match[0].toLowerCase()))];
}

/* ------------------------------------------------------------ the grain -- */

/**
 * GRAIN WORDS (`grainWords`): "fine film grain", "blacks crushed", "the dark
 * retains visible texture", "cinematic photograph". Written into every still
 * they put grain and murky shadows into every still (style-vs-projects,
 * 2026-09-26: the monolith, written with "Fine film grain.", measured grain on
 * 8 of 8 seeds; the colossus and kintsugi, with none, have clean skies). A
 * material's grain ("the same colour and grain") is not one.
 */
export function grainWordsIn(text: string): string[] {
  return except(text, PLANNING_VOCABULARY.grainWords.phrases, PLANNING_VOCABULARY.grainWords.exceptions);
}

/* ------------------------------------------------------------ the events -- */

/**
 * An event that takes something AWAY (EVENT-REMOVAL): "every window is now
 * dark", "the lamps go out", "the fog disappears". The Worlds city vortex asked
 * for every window to go dark and the windows stayed lit; the model ADDS
 * rather than transforms (§8ag).
 */
export function eventRemovalIn(text: string): string[] {
  return wordsIn(text, PLANNING_VOCABULARY.eventRemoval.phrases);
}

const VIEW_TRAVEL = new RegExp(
  `(?<![\\p{L}])the view\\s+(?:[\\p{L}'-]+\\s+)?(?:${[...PLANNING_VOCABULARY.viewTravel.verbs].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})(?![\\p{L}])`,
  "giu",
);

/**
 * A camera in an event line (EVENT-CAMERA): the equipment and stillness words
 * every clip line is held to (`motionForbiddenIn`), and "the view" travelling.
 * A derived landing holds the framing by construction -- both ends are one
 * composition -- so the event's words say what happens, never the camera.
 */
export function eventCameraIn(text: string): string[] {
  return [...new Set([...motionForbiddenIn(text), ...[...text.matchAll(VIEW_TRAVEL)].map((match) => match[0].toLowerCase())])];
}

const BODY = PLANNING_VOCABULARY.eventBody;
const EVENT_BODY = new RegExp(
  `(?<![\\p{L}])(?:${[...BODY.subjects].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})\\s+`
  + `(?:[\\p{L}-]+\\s+){0,2}?(?:${[...BODY.verbs].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")})(?![\\p{L}])`,
  "giu",
);

/**
 * A figure that moves its whole body in an event line (EVENT-BODY). A derived
 * landing is an edit of its opening, so the figure keeps the opening's pose;
 * a take asked to turn, step or raise the arms between two pictures of one
 * pose has no landing to reach. Cloth, hair and grass may move ("the figure's
 * coat stirs in the wind", the Worlds leviathan).
 */
export function eventBodyIn(text: string): string[] {
  return [...new Set([...text.matchAll(EVENT_BODY)].map((match) => match[0].toLowerCase()))];
}

/**
 * A relation or a class where a thing belongs (EVENT-RELATION): "what stands
 * above", "something", "where he was looking" is drawn as something that
 * satisfies it (§8bo: a man in an aperture in the ceiling, at two seeds). The
 * picture's own things are taken out first, so a place that names "the light
 * over the door" names a thing; a concrete place ("beyond the end of the
 * pier") is never one.
 */
export function eventRelationIn(text: string, things: readonly string[] = []): string[] {
  let rest = text;
  for (const thing of [...things].sort((a, b) => b.length - a.length)) {
    const bare = thing.trim().replace(/[.\s]+$/, "").replace(/^(?:the|a|an)\s+/i, "");
    if (bare) rest = rest.replace(new RegExp(escapeRegExp(bare), "giu"), " ");
  }
  return wordsIn(rest, PLANNING_VOCABULARY.eventRelation.phrases);
}

/** One field of a set piece's event: its change, one thing it keeps, its bridge's motion, or what moves after. */
export interface PlanningEventField {
  readonly path: string;
  readonly text: string;
  readonly kind: "change" | "keep" | "motion" | "after";
}

export interface PlanningEventOptions extends PlanningProseOptions {
  /** The picture's own things (furniture, lights, props, the referent): never a relation. */
  readonly things?: readonly string[];
}

/**
 * WORDS THE ARTIST WROTE, CARRIED BYTE FOR BYTE (a pitch committed to one of
 * the artist's Style Playground entries, 2026-09-26). They are checked like
 * any render-bound words so the card says what they will do (GRAIN among
 * them, as the artist's), but a retake cannot change them: the brain did not
 * write them. So every gate is kept and said, never retaken; a block stays a
 * block, because a name or a reference line in a style entry would still be
 * drawn.
 */
export function lintArtistWords(fields: readonly PlanningProseField[], options: Omit<PlanningProseOptions, "artistWords"> = {}): PlanningFinding[] {
  return lintPlanningProse(fields, { ...options, artistWords: true }).map((finding) => (finding.severity === "block"
    ? finding
    : {
      ...finding,
      severity: "report" as const,
      retake: "never" as const,
      ...(finding.code === "GRAIN" ? {} : { message: `${finding.message} These are the artist's own words from their style entry, kept as written.` }),
    }));
}

/**
 * EVERY RULE A SET PIECE'S EVENT WORDS ARE HELD TO: the prose checks every
 * render-bound field gets (`lintPlanningProse`, each field bound), and the
 * event's own:
 *
 *   EVENT-NOW       the change says "now" ("<thing> is now <state>", "now
 *                   bursts out of"): the recipe's measured form, 24 of 24
 *                   Worlds edits; asked again once, then kept and said.
 *   EVENT-REMOVAL   the change or the motion takes something away.
 *   EVENT-CAMERA    camera or "the view" travelling in the change, motion or after.
 *   EVENT-BODY      a whole-body verb for the figure in the change or motion.
 *   EVENT-RELATION  a relation or class where a thing of the picture belongs.
 *
 * A keep is a noun phrase; it is held only to the prose checks. Every rule
 * passes the 24 Worlds edits and motions and E3 clean
 * (`tests/fixtures/recipe-event-texts.json`), because each of them rendered.
 *
 * TALK ABOUT THE INPUTS IS A BLOCK HERE (REF, review of 82b624d5). Every
 * other field's REF is a gate, and after its retake a gate is accepted in one
 * click; an event's change and keeps are bound into the landing's Event Edit,
 * and its motion and after into clips, all previewed and ACCEPTED by the
 * render batch with no one reading them (§8k: nothing unattended composes
 * image talk).
 */
export function lintEventWords(fields: readonly PlanningEventField[], options: PlanningEventOptions = {}): PlanningFinding[] {
  return [
    ...lintPlanningProse(fields.map(({ path, text }) => ({ path, text, renderBound: true })), options)
      .map((finding) => (finding.code === "REF" ? { ...finding, severity: "block" as const } : finding)),
    ...eventRuleFindings(fields, options),
  ];
}

/** The event's own rules alone (`lintEventWords` without the prose checks), for words the prose checks already read. */
export function eventRuleFindings(fields: readonly PlanningEventField[], options: Pick<PlanningEventOptions, "things"> = {}): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  for (const field of fields) {
    const text = field.text;
    if (!text.trim() || field.kind === "keep") continue;
    const at = { path: field.path };
    if (field.kind === "change" && !/(?<![\p{L}])now(?![\p{L}])/iu.test(text)) {
      findings.push({
        code: "EVENT-NOW", severity: "gate", retake: "once", ...at,
        message: `"${field.path}" does not say what the opening is NOW. The change is the landing's still as an edit of the opening's: "<the thing> is now <its new state>", or "<a thing> now bursts out of <the thing>".`,
        measuredRef: "the Worlds Lab night 1 (2026-09-25/26): 24 of 24 event edits in the form '<thing> is now <state> ... stay exactly as they are'",
      });
    }
    const removal = field.kind === "after" ? [] : eventRemovalIn(text);
    if (removal.length > 0) {
      findings.push({
        code: "EVENT-REMOVAL", severity: "gate", ...at, match: removal.join(", "),
        message: `"${field.path}" takes something away (${removal.join(", ")}). An edit that removes is ignored: the model ADDS. Make something ARRIVE -- a light, a force, a form -- and let it cover or outshine what was there.`,
        measuredRef: "the Worlds city vortex (2026-09-25/26): 'every window is now dark' left the windows lit; MEASURED_REFERENCE §8ag",
      });
    }
    const camera = eventCameraIn(text);
    if (camera.length > 0) {
      findings.push({
        code: "EVENT-CAMERA", severity: "gate", ...at, match: camera.join(", "),
        message: `"${field.path}" moves the camera (${camera.join(", ")}). A set piece's two stills are one composition, so the take holds the framing by itself; say only what happens to the world.`,
        measuredRef: "AGENTS.md (camera equipment drew a tripod); the Worlds night: every event line carried no camera word and every bridge held its framing",
      });
    }
    const body = field.kind === "change" || field.kind === "motion" ? eventBodyIn(text) : [];
    if (body.length > 0) {
      findings.push({
        code: "EVENT-BODY", severity: "gate", ...at, match: body.join(", "),
        message: `"${field.path}" moves a figure's whole body (${body.join(", ")}). The landing is an edit of the opening and keeps its pose, so the take has no pose to reach; let only cloth, hair or grass move.`,
        measuredRef: "the set-piece design (2026-09-26): a derived landing keeps the opening's pose; the Worlds figures moved only in their coats",
      });
    }
    const relation = eventRelationIn(text, options.things ?? []);
    if (relation.length > 0) {
      findings.push({
        code: "EVENT-RELATION", severity: "gate", ...at, match: relation.join(", "),
        message: `"${field.path}" names a relation or a class (${relation.map((word) => `"${word}"`).join(", ")}) where a thing of the picture belongs. A relation is drawn as something that satisfies it; name the thing, or a concrete place ("beyond the end of the pier").`,
        measuredRef: "MEASURED_REFERENCE §8bo (a relational destination drew a man in the ceiling, at two seeds)",
      });
    }
  }
  return findings;
}

/**
 * Every finding on a set of fields: the board's word rules, then the checks
 * the board has no rule for. Deterministic, in field order.
 */
export function lintPlanningProse(
  fields: readonly PlanningProseField[],
  options: PlanningProseOptions = {},
): PlanningFinding[] {
  const findings: PlanningFinding[] = options.boardWords === false ? [] : [...boardWordFindings(fields, options)];
  const negation = advisoryRule("negation");
  const referenceTalk = advisoryRule("reference-talk");
  for (const field of fields) {
    const text = field.text;
    if (!text.trim()) continue;
    const at = { path: field.path };

    const hands = handContactIn(text, options.emptyPlace === true && !PERSON_NAMED.test(text) && wordsIn(text, BOARD_VOCABULARY.person.words).length === 0);
    if (hands.length > 0) {
      const filmContactRisk = `"${field.path}" puts a hand on something (${hands.join(", ")}). Hands on objects risk large or doubled hands and incorrect fingers.`;
      findings.push({
        code: "HANDS", severity: severityFor(field, "gate"), ...at, match: hands.join(", "),
        message: options.preserveFilmStoryActions ? filmContactRisk
          : `"${field.path}" puts a hand on something (${hands.join(", ")}). Hands on objects are drawn large, doubled and with the wrong fingers; give the hands nothing to do, or frame above them.`,
        ...(options.preserveFilmStoryActions ? {
          retakeNote: `${filmContactRisk} Preserve the required physical action and its operator, observer and causal result exactly as recorded in RECORDED_FILM_NOTES_JSON. A visual risk never authorizes omitting, reassigning or weakening a story event. Mitigate the contact through blocking and framing that still show the action and its result; later shot direction owns detailed staging.`,
        } : {}),
        measuredRef: "AGENTS.md 'Check the hands'; vb_pitch.md pitch C 'leans against a turning brass valve' (2026-09-24)",
      });
    }
    const held = heldLightIn(text, { openFrame: options.openFrame === true });
    if (held.length > 0) {
      findings.push({
        code: "PHONE", severity: severityFor(field, "gate"), ...at, match: held.join(", "),
        message: `"${field.path}" puts a small light in someone's hands or below the frame (${held.join(", ")}). A held or low glow near a face is drawn as a phone screen; keep the light in the place, away from hands and chins.`,
        measuredRef: "review 2026-09-24 (reported, not yet re-opened): 'the light held below the frame' drew a smartphone in a still",
      });
    }
    const copies = transformedCopyIn(text);
    if (copies.length > 0) {
      findings.push({
        code: "COPY", severity: severityFor(field, "gate"), ...at, match: copies.join(", "),
        message: `"${field.path}" shows a copy of someone (${copies.join(", ")}). A shadow, reflection or mirror image of a person is drawn as a second person.`,
        measuredRef: "MEASURED_REFERENCE §8ag (a reflection drawn as a second man)",
      });
    }
    const halos = [...new Set([...text.matchAll(HALO_VERB)].map((match) => match[0].toLowerCase()))];
    if (halos.length > 0) {
      findings.push({
        code: "HALO", severity: severityFor(field, "gate"), ...at, match: halos.join(", "),
        message: `"${field.path}" puts light around someone's head (${halos.join(", ")}). Anything that circles a head is drawn as a halo; put it behind them, low, or far away.`,
        measuredRef: "design §8.1 W5, as a verb",
      });
    }
    const frontal = wordsIn(text, PLANNING_VOCABULARY.frontal.phrases);
    if (frontal.length > 0) {
      findings.push({
        code: "FRONTAL", severity: "report", ...at, match: frontal.join(", "),
        message: `"${field.path}" faces someone out of the picture (${frontal.join(", ")}). Frontal and looking into the lens reads as posing; keep it only where the piece means it.`,
        measuredRef: "craft rules; AGENTS.md §8am",
      });
    }
    if (!options.wardrobeAllowed) {
      const worn = [
        ...except(text, BOARD_VOCABULARY.appearance.words, BOARD_VOCABULARY.appearance.exceptions),
        ...wordsIn(text, PLANNING_VOCABULARY.bareSkin.words),
      ];
      if (worn.length > 0) {
        findings.push({
          code: "WARDROBE", severity: severityFor(field, "gate"), ...at, match: [...new Set(worn)].join(", "),
          message: `"${field.path}" describes clothing or appearance (${[...new Set(worn)].join(", ")}). Wardrobe words come only from the artist or are confirmed against the reference (D5); a brain that never saw the reference writes a costume the picture then obeys.`,
          measuredRef: "design §6.2 R2, D5; vb_pitch.md pitch A 'walks barefoot' beside 'black leather Chelsea boots' (2026-09-24)",
        });
      }
    }
    if (!options.surfaceWordsAllowed) {
      const wet = [...new Set([...wordsIn(text, BOARD_VOCABULARY.surface.words), ...wordsIn(text, PLANNING_VOCABULARY.wetExtra.words)])];
      if (wet.length > 0) {
        findings.push({
          code: "S7", severity: severityFor(field, "gate"), ...at, match: wet.join(", "),
          message: `"${field.path}" asks for ${wet.join(", ")}. Wet words reach dry surfaces and every place comes back glazed; name water only in a place that is water.`,
          measuredRef: "design §8.1 S7; vb_pitch.md pitch B 'water droplets' (2026-09-24)",
        });
      }
    }
    const brands = [...wordsIn(text, PLANNING_VOCABULARY.brands.words), ...wordsIn(text, PLANNING_VOCABULARY.qualityTokens.words)];
    if (brands.length > 0) {
      findings.push({
        code: "W3", severity: severityFor(field, "gate"), ...at, match: brands.join(", "),
        message: `"${field.path}" names ${brands.join(", ")}: a maker, or a word about the render rather than the picture. Describe the look itself.`,
        measuredRef: "design §6.3 finish: no brands, no quality or process tokens",
      });
    }
    const labels = colonLabelsIn(text);
    if (labels.length > 0) {
      findings.push({
        code: "COLON", severity: severityFor(field, "gate"), ...at, match: labels.join(" "),
        message: `"${field.path}" writes a label and a colon (${labels.join(" ")}). Inside a picture a label is printed as a caption; write the sentence without it.`,
        measuredRef: "vbible.py CRAFT 'never write a word followed by a colon'; AGENTS.md prompt-text leak",
      });
    }
    const negations = applyAdvisories(text, [negation]).map((advisory) => advisory.match);
    if (negations.length > 0) {
      findings.push({
        code: "NEG", severity: severityFor(field, "gate"), ...at, match: [...new Set(negations)].join(", "),
        message: `"${field.path}" states what is absent (${[...new Set(negations)].join(", ")}). A negation injects the word it excludes; say what IS there.`,
        measuredRef: "MEASURED_REFERENCE §8w, §8ad; prompt-advisories negation",
      });
    }
    const references = applyAdvisories(text, [referenceTalk]).map((advisory) => advisory.match);
    if (references.length > 0) {
      findings.push({
        code: "REF", severity: severityFor(field, "gate"), ...at, match: references.join(", "),
        message: `"${field.path}" talks about the reference images (${references.join(", ")}). Describe the scene, never the inputs.`,
        measuredRef: "MEASURED_REFERENCE §8k",
      });
    }
    /* Sound and similes in words nobody draws (a mood, a logline) are the brief's own language; only a picture's are held. */
    if (field.renderBound) {
      const grain = grainWordsIn(text);
      if (grain.length > 0) {
        findings.push({
          code: "GRAIN", severity: options.artistWords ? "report" : "gate", ...at, match: grain.join(", "),
          ...(options.artistWords ? { retake: "never" as const } : {}),
          message: options.artistWords
            ? `"${field.path}" carries ${grain.map((word) => `"${word}"`).join(", ")} from the artist's own style entry. Grain and crushed-shadow words put grain and murk into every still; they are kept because they are the artist's.`
            : `"${field.path}" asks for ${grain.map((word) => `"${word}"`).join(", ")}. Grain and crushed-shadow words put grain and murk into every still; commit to the medium and its surface instead, and leave grain to the finishing.`,
          measuredRef: "style-vs-projects 2026-09-26: 'Fine film grain.' grainy on 8 of 8 seeds; no grain word, clean skies",
        });
      }
      const music = musicWordsIn(text);
      if (music.length > 0) {
        findings.push({
          code: "MUSICWORD", severity: "gate", ...at, match: music.join(", "),
          message: `"${field.path}" writes the music into the picture (${music.join(", ")}). A sound draws nothing, or is drawn as a screen, a graphic or a thing that shares the word; show what the music does to the world's matter.`,
          measuredRef: "the wow lab 2026-09-25: 'bars of light rise and fall' drew neon rods (fb362754), 'rings ... pulse out through the air' an upright bubble (1a517b14); 'tubes hum a steady electric tone' draws nothing",
          retakeNote: `writes ${music.map((word) => `"${word}"`).join(", ")} into the picture. ${MUSICWORD_RETAKE}`,
        });
      }
      const similes = simileIn(text);
      if (similes.length > 0) {
        findings.push({
          code: "SIMILE", severity: "gate", ...at, match: similes.join(", "),
          message: `"${field.path}" makes a comparison (${similes.join(", ")}). A simile's comparison is drawn ("like stars" draws stars); say what is there.`,
          measuredRef: "the wow lab 2026-09-25 (Kiln Firing written without 'as if lit by fire', which draws flames)",
        });
      }
      /* The plan's own fields and instructions, and a class written as one thing: words a picture cannot show. */
      const identifiers = identifiersIn(text);
      if (identifiers.length > 0) {
        findings.push({
          code: "IDENT", severity: "gate", ...at, match: identifiers.join(", "),
          message: `"${field.path}" writes ${identifiers.map((token) => `"${token}"`).join(", ")}, a field name from the plan's own data rather than words. These words go into the picture; write what it names in plain words (${identifiers.map((token) => `"${identifierWords(token)}"`).join(", ")}), and copy the same words into any list that quotes them.`,
          measuredRef: "the Four Seasons Film run 2026-11-19: 'The practicalLights along the cabin eaves' was accepted into a place paragraph and its light entry",
        });
      }
      const meta = plannerMetaIn(text);
      if (meta.length > 0) {
        findings.push({
          code: "META", severity: "gate", ...at, match: meta.join(", "),
          message: `"${field.path}" talks about its own instructions (${meta.map((phrase) => `"${phrase}"`).join(", ")}). These words go into the picture, which can show only what is there; describe the things themselves and leave out how they were asked for.`,
          measuredRef: "the Four Seasons Film run 2026-11-19: 'The landscape presents three concrete destinations: the wheat field, the lake shore, and the wooden jetty' was accepted into a place paragraph",
        });
      }
      const mass = massNounArticleIn(text);
      if (mass.length > 0) {
        findings.push({
          code: "MASS-NOUN", severity: "gate", ...at, match: mass.join(", "),
          message: `"${field.path}" writes ${mass.map((phrase) => `"${phrase}"`).join(", ")}: a word for a class of things, written as one thing. A place's things become each shot's spot and camera destination, which must be one thing the picture shows; name that thing ("a wooden bench", "a porch chair").`,
          measuredRef: "the Four Seasons Film run 2026-11-19: 'A simple wooden furniture sits on the cabin porch' was quoted in two stills' words and its name became the camera destination of three shots ('The woman stops at the simple wooden furniture'); MEASURED_REFERENCE §8as",
        });
      }
    }
    const rings = ringsInAirIn(text);
    if (rings.length > 0) {
      findings.push({
        code: "RING-AIR", severity: severityFor(field, "gate"), ...at, match: rings.join("; "),
        message: `"${field.path}" puts rings of light in the air or around someone (${rings.join("; ")}). In the air a ring is drawn as an upright hoop or a bubble, and around a person as a halo; rings lie FLAT on a floor or on water ("spreading across the floor").`,
        measuredRef: "the wow lab 2026-09-25: 'across the floor' drew flat rings (c3b9ad2e); 'through the air' drew a bubble (1a517b14); 'around her' a hoop (1bc8cd3f)",
      });
    }
    const cracks = glowingCracksIn(text);
    if (cracks.length > 0) {
      findings.push({
        code: "CRACKS", severity: severityFor(field, "gate"), ...at, match: cracks.join(", "),
        message: `"${field.path}" writes ${cracks.map((phrase) => `"${phrase}"`).join(", ")}, which is drawn as lightning. Light that breaks out of something is a light burning INSIDE it, shining out through splits across its surface.`,
        measuredRef: "the wow lab 2026-09-25: 'glowing cracks' drew lightning on shockwave B; the light inside the clay broke out cleanly (c3b9ad2e)",
      });
    }
    const clashes = nameClashIn(text);
    if (clashes.length > 0) {
      findings.push({
        code: "NAME-CLASH", severity: severityFor(field, "gate"), ...at, match: clashes.map((entry) => entry.phrase).join(", "),
        message: `"${field.path}" writes ${clashes.map((entry) => `"${entry.phrase}"`).join(", ")}, the everyday name of another object, which is what gets drawn: ${clashes.map((entry) => entry.say).join("; ")}.`,
        measuredRef: "the wow lab 2026-09-25 ('spinning wheel' is a wheel for spinning yarn)",
      });
    }
    if (options.noPeople) {
      const people = wordsIn(text, BOARD_VOCABULARY.person.words);
      if (people.length > 0) {
        findings.push({
          code: "PERSON", severity: severityFor(field, "gate"), ...at, match: people.join(", "),
          message: `"${field.path}" puts a person in it (${people.join(", ")}). It is composed into panels with nobody in them, where it draws a stranger; people belong to the shots they are in.`,
          measuredRef: "design §6.3 (place paragraph: no person words or names), A5",
        });
      }
    }
    if (options.noFraming) {
      const framing = except(text, BOARD_VOCABULARY.shotSize.phrases, BOARD_VOCABULARY.shotSize.exceptions);
      if (framing.length > 0) {
        findings.push({
          code: "S8", severity: severityFor(field, "gate"), ...at, match: framing.join(", "),
          message: `"${field.path}" frames the shot (${framing.join(", ")}). It is composed into every panel set here and fights each panel's own size; describe the place and let the panels frame it.`,
          measuredRef: "design §6.3 S8; decdcc9d revision 1, one-point road composed into twelve panels",
        });
      }
    }
  }
  return findings;
}

/**
 * Does this finding ask for another answer? `onceSpent`: a retake has already
 * been taken for a "once" finding in this pass, so another is recorded only.
 */
export function planningFindingAsksRetake(finding: PlanningFinding, onceSpent: boolean): boolean {
  if (finding.retake === "never") return false;
  if (finding.retake === "once") return !onceSpent;
  return finding.severity === "block" || finding.severity === "gate";
}

/** How many findings would refuse or hold a Director run: the number a retake tries to bring down. */
export function planningFindingWeight(findings: readonly PlanningFinding[]): number {
  return findings.reduce((sum, finding) => sum + (finding.severity === "block" ? 100 : finding.severity === "gate" ? 1 : 0), 0);
}

/** One line per finding, for the next attempt's prompt: what to fix, never the old answer. */
export function planningRetakeLines(findings: readonly PlanningFinding[], onceSpent: boolean): string[] {
  return findings
    .filter((finding) => planningFindingAsksRetake(finding, onceSpent))
    .map((finding) => finding.retakeNote !== undefined
      ? `- ${finding.path}: ${finding.retakeNote}`
      : `- ${finding.path}: ${finding.message}${finding.match ? ` (matched: "${finding.match}")` : ""}`);
}
