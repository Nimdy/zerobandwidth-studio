import type { FilmVisualSpecV1 } from "./film-visual";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { LTX25_MAX_SECONDS, LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";
import {
  lintStoryboardBoard,
  type StoryboardBoardFinding,
  type StoryboardBoardLintDesign,
  type StoryboardBoardLintInput,
  type StoryboardBoardLintSection,
} from "@/lib/projects/board-lint";
import {
  STORYBOARD_MAX_SEED,
  STORYBOARD_MAX_SKETCH_PROMPT_CHARS,
  STORYBOARD_MIN_HOLD_SECONDS,
  type StoryboardPanelPlanV1,
  type StoryboardPanelV1,
  type StoryboardShotSize,
  type StoryboardSubjectPlacement,
  storyboardPanelWordsMarkedEdited,
  storyboardShotSizeClause,
} from "@/lib/projects/storyboard-board-types";
import { conditionedPromptOmitsPerson } from "@/lib/projects/project-keyframe-conditioned-policy";
import {
  choosePhrase,
  fillPhrase,
  phraseBankFailingIn,
  phraseBankSeeded,
  wordingsFor,
  type PhraseForm,
  type PhraseMode,
  type PhraseSlot,
  type PhraseStatus,
  type PhraseWording,
} from "./phrase-bank";
import {
  panelWardrobeView,
  presenceWardrobeConfirmed,
  type DesignStyleV1,
  type PlaceV1,
  type PresencePronoun,
  type PresenceV1,
  type PropV1,
  type SectionPlanV1,
  type ShotSpecV1,
} from "./director-types";
import { withArticle } from "./director-motion";

/**
 * THE COMPOSER (ARTIST_DIRECTOR_DESIGN §7.4, §7.5): a Shot Spec, the piece's
 * design and the slot's bars, in; a board panel, out. Pure: no clock, no
 * store, no model. The same inputs compose the same bytes.
 *
 *   sketchPrompt = frame phrase + placement/head/gaze phrases + words
 *                + prop phrases + (facet ?? place).paragraph, VERBATIM
 *                + the wardrobe's final sentences, ONLY when confirmed (D5)
 *
 * WHY MECHANICAL. The approved board was written by hand from a recipe
 * (`panels5.py`): the shot's own words, then the place's locked paragraph, then
 * the character's clothes as terminal sentences. Every fix that board needed --
 * a turned head, a placement, a gaze at something in the frame -- was a
 * PHRASING, and the phrasings that worked are in `phrase-bank.ts` with what is
 * known about each. The brain writes the shot's words and chooses the intent;
 * this code writes the phrasing, so a fix is made once and not re-invented
 * per panel.
 *
 * NAMES NEVER ENTER RENDER TEXT (R3, Q14). A cast member is composed as their
 * form and pronoun ("The man is at the left third of the frame, his eyes on
 * the payphone"), and the composer REFUSES any panel whose composed text
 * carries a cast name or a non-person presence's name -- a bare name was drawn
 * as a logotype, a named person scored identity 0.218 against a 0.343 stranger
 * floor (MEASURED_REFERENCE §8, §8e; the retired bulk still-direction lane
 * stripped names for the same reason), and a noun-name is drawn as the noun.
 *
 * WHAT THE PANEL CARRIES.
 *   holdSeconds    bars x barSeconds, EXACT. `storyboardPanelHoldSeconds` uses
 *                  it as stored when `plan.timing === "bars"` (design §5.7).
 *   shotSize       the frame's size for someone in shot; "unset" otherwise,
 *                  because a size composes "The figure ..." (P1).
 *   castExcluded   for `none` and `anonymous`: nobody's identity is bound.
 *   camera         "static": motion is plan-owned and comes later (§7.7).
 *   plan           what the words were composed FROM, outside every hash
 *                  (see `StoryboardPanelV1.plan`), with `composedSha256`, the
 *                  sha of the words written here. When the stored words stop
 *                  hashing to it, a person edited them (R7).
 */

/*
 * @2 (the set-piece design, 2026-09-26): a set piece's opening carries its
 * event on the planned motion, and its landing is written by code from it
 * (`deriveLanding`); a panel composed without either composes as @1 did.
 */
export const DIRECTOR_COMPOSER_VERSION = "compose-panel@2";
/** §7.4's budget: about 1,400 characters, under the panel's 2,000 ceiling. Over it is a note, not a refusal. */
export const DIRECTOR_SKETCH_BUDGET_CHARS = 1_400;

export interface DirectorComposeDesign {
  readonly places: readonly Omit<PlaceV1, "allowedSections">[];
  readonly props: readonly PropV1[];
  readonly presence: PresenceV1;
}

/** One slot of the section plan, as the composer needs it. */
export interface DirectorSlotTiming {
  readonly sceneNumber: number;
  readonly bars: number;
  readonly barSeconds: number;
  readonly bridgesBoundary: boolean;
}

/** The timing of one section slot, or null when the plan has no such section or slot. */
export function sectionSlotTiming(plan: SectionPlanV1, sectionIndex: number, slot: number): DirectorSlotTiming | null {
  const section = plan.sections[sectionIndex];
  const row = section?.slots[slot];
  if (!section || !row) return null;
  return {
    sceneNumber: section.sceneNumber,
    bars: row.bars,
    barSeconds: section.barSeconds,
    bridgesBoundary: row.bridgesBoundary === true,
  };
}

export interface DirectorComposeInput {
  readonly spec: ShotSpecV1;
  readonly design: DirectorComposeDesign;
  readonly timing: DirectorSlotTiming;
  /** The `plan.shots` artifact the spec came from. */
  readonly artifactId: string;
  /** Chooses among emittable wordings, and the panel's sketch seed. */
  readonly runSeed: number;
  /** Director mode composes `lands` and `observed` wordings only; an artist may ask for a hypothesis. */
  readonly mode: PhraseMode;
  /**
   * The official cast's names (from the board's casting cards). The piece's
   * non-person names are added from the design. None of them may appear in
   * the composed text.
   */
  readonly castNames: readonly string[];
  /**
   * Every other library character's name. The build casts a panel from any
   * library name its words carry, so a library name in composed text casts
   * that character -- "while Bandwidth watches from the kiosk" cast Bandwidth
   * (review 2026-09-24). None of them may appear either.
   */
  readonly libraryNames?: readonly string[];
  /**
   * The sha of each cast member's CURRENT adopted reference, by character id.
   * A wardrobe confirmed by a person or the grader is confirmed AGAINST one
   * reference (D5); re-adopting the reference unconfirms it. A cast member
   * with no entry here has no reference to confirm against, so only the
   * artist's or the bible's own wardrobe is composed for them.
   */
  readonly referenceSha256ByCharacter?: Readonly<Record<string, string | null>>;
  /**
   * What each changing prop looks like in this panel's section (the section
   * plan's `propStates`), by prop id. The state is composed in place of the
   * prop's fixed phrase, in the prop's own sentence AND wherever the place's
   * paragraph or the words carry that phrase, so a room written with "a lump
   * of malleable earth" on its table shows the vessel the section has made.
   */
  readonly propStates?: Readonly<Record<string, string>>;
}

/** A prop phrase as it sits mid-sentence: no article, no closing stop. */
function propCore(phrase: string): string {
  return phrase.trim().replace(/[.\s]+$/, "").replace(/^(?:a|an|the)\s+/i, "");
}

/**
 * Every "a/an/the <prop phrase>" in the text becomes the prop's state for the
 * section (2026-09-25: 70 of 81 panels said "a lump of malleable earth" and
 * none a vessel, because the room's paragraph and the prop's one phrase were
 * composed verbatim into each). The state carries its own article.
 */
export function withPropStates(
  text: string,
  props: readonly { readonly id: string; readonly phrase: string }[],
  states: Readonly<Record<string, string>> | undefined,
): string {
  if (!states) return text;
  let out = text;
  for (const prop of props) {
    const state = states[prop.id]?.trim().replace(/[.\s]+$/, "");
    const core = propCore(prop.phrase);
    if (!state || !core) continue;
    /* A state that IS the opening phrase plus where it sits has not changed form; swapping it in only repeats the tail ("resting on the wheel head rests on the wheel head", 2026-09-25). */
    if (propCore(state).toLowerCase().startsWith(core.toLowerCase())) continue;
    const lowered = /^[A-Z][a-z'-]*(?:\s+[^A-Z\s]\S*)*$/.test(state) ? state[0].toLowerCase() + state.slice(1) : state;
    out = out.replace(new RegExp(`\\b(?:(a|an|the)\\s+)?${escapeRegExp(core)}\\b`, "gi"), (match, _article, offset: number) => {
      const atStart = offset === 0 || /[.!?]\s*$/.test(out.slice(0, offset));
      return atStart ? capitalise(lowered) : lowered;
    });
  }
  return out;
}

/** A composed panel: what `replaceStoryboardSection` writes. */
export interface DirectorComposedPanel {
  readonly beat: string;
  readonly sceneNumber: number;
  readonly sketchPrompt: string;
  readonly holdSeconds: number;
  readonly seed: number;
  readonly camera: "static";
  readonly shotSize: StoryboardShotSize;
  readonly subjectPlacement: StoryboardSubjectPlacement;
  readonly subjectPosture: "unset";
  readonly castExcluded: boolean;
  readonly plan: StoryboardPanelPlanV1;
}

export interface DirectorComposeProblem {
  readonly code: string;
  readonly message: string;
}

export type DirectorComposeResult =
  | {
    readonly ok: true;
    readonly panel: DirectorComposedPanel;
    /** Each phrase-bank wording composed, with its status, so a run records what it relied on. */
    readonly wordings: readonly { readonly slot: PhraseSlot; readonly id: string; readonly status: PhraseStatus }[];
    /** Said, never refusing: no confirmed wardrobe (P15), over the budget, a declared size the words carry. */
    readonly notes: readonly DirectorComposeProblem[];
    /** Present only when the input asked for `sentenceJoins`: what they changed. */
    readonly sentenceJoins?: VisualSentenceJoins;
  }
  | { readonly ok: false; readonly errors: readonly DirectorComposeProblem[] };

function capitalise(text: string): string {
  return text.length === 0 ? text : text[0].toUpperCase() + text.slice(1);
}

function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]["')\]]?$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** "a man" -> "The man"; the render text names a person by what they are. */
function definite(form: string): string {
  const rest = form.trim().replace(/^(?:a|an|the)\s+/i, "");
  return `The ${rest}`;
}

const POSSESSIVE: Readonly<Record<PresencePronoun, string>> = { he: "his", she: "her", they: "their", it: "its" };

/* An anonymous figure has no pronoun on record; its words say what it is. */
function anonymousPossessive(what: string): string {
  if (/\b(?:woman|girl|lady|mother|sister|she)\b/i.test(what)) return "her";
  if (/\b(?:man|boy|father|brother|he)\b/i.test(what)) return "his";
  return "their";
}

/* "The forecourt ..." -> "the forecourt ..." after an opener; a proper noun keeps its case. */
function afterOpener(words: string): string {
  /*
   * The writer often opens with the framing the opener already says: "a wide
   * shot of the heavy wooden table ..." composed as "A wide shot of a wide
   * shot of ..." (2026-09-25). Its own framing words come off; the opener is
   * the one that stays.
   */
  const unframed = words.replace(/^(?:an?|the)\s+(?:(?:extreme|very|medium|close-up|close|wide|long|distant|full|tight)[\s-]+)*(?:shot|view|angle)\s+of\s+/i, "");
  return unframed.replace(/^(The|A|An)\b/, (article) => article.toLowerCase());
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/*
 * Whole word, as written or in capitals: a name is a proper noun, and
 * lowercase "zero" is a number (board-lint S1/W22) -- but "ZERO" on a sign is
 * still the name, and reaches the model as one.
 */
/** Does the text carry this name as a whole word (as written, or in capitals)? The render-text name rule's own matcher. */
export function namesWholeWord(text: string, name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  return [...new Set([trimmed, trimmed.toUpperCase()])].some((form) =>
    new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(form)}(?![\\p{L}\\p{N}])`, "u").test(text));
}

/**
 * Do these words put the presence in the shot? A person word ("he", "the
 * woman"; the conditioned lane's own test), the referent's noun ("the being of
 * light"), or, for a presence that is not a person, its own pronoun ("it
 * drifts") -- cast follows the look, and a light-being is "it".
 */
function wordsReferTo(words: string, ref: string, pronoun: PresencePronoun | null): boolean {
  if (!conditionedPromptOmitsPerson(words)) return true;
  const noun = ref.replace(/^The\s+/, "").trim();
  if (noun && new RegExp(`\\b${escapeRegExp(noun)}\\b`, "i").test(words)) return true;
  return (pronoun === "it" || pronoun === "they") && /\b(?:it|its|they|them|their)\b/i.test(words);
}

/* A pronoun that can only begin a clause: after "A wide shot of" it makes no sentence. */
const LEADING_PRONOUN = /^(?:he|she|they|it|we|i|you|his|her|their|its)\b/i;

/**
 * WHAT AN OPENER MEETS WHEN THE WORDS BEGIN A SENTENCE (film-panel@13, 2026-11-23, #256). An opener ("A wide shot of") is
 * a phrase bank wording that wants what it shows next, a noun phrase, and the board composer has always joined it that
 * way: it lowercases the words' leading article (`afterOpener`), and with a person in shot it names them and closes when
 * the words open on a pronoun ("A medium shot of the woman. She sits …", 2026-09-25). A Film keeps the planner's words
 * as written (`preserveWords`), so it skipped both, and the planner writes sentences: Four Seasons take 7's shot 17 bound
 * "A wide shot of The wooden jetty stretches into the lake, …", and take 3's shots 17 and 22, with her in shot, "A wide
 * shot of Sunlight filters through …" and "A wide shot of Wind rustles the canopy overhead, …".
 *
 * So from film-panel@13, words that begin with a capital letter are a sentence of their own. When the words already put
 * the person in shot in it ("… as she stands at the worn stones"), the opener names them and closes ("A wide shot of the
 * woman. Sunlight filters through …"), the composition it already writes for words that open on a pronoun. Otherwise,
 * with nobody in shot or words that name nobody, it runs into the words with their leading article in lower case ("A
 * wide shot of the wooden jetty stretches …"), the board composer's own join, and any other first word is left as
 * written. The opener never names a person the words leave out: a cast shot whose words name nobody is still refused
 * (no-person-in-words, below), exactly as before, and the refusal's verdict never moves, because the person words it
 * reads are the words' own and it reads them case aside. No word is added, moved or dropped from the planner's words.
 * Words that begin in lower case continue the opener's noun phrase, as written. Returns what the join changes from the
 * verbatim one, or null when it changes nothing; a pronoun with someone in shot is null because that join is not new.
 */
export type FilmOpenerJoin = "names-person" | "article";
export function filmOpenerJoin(words: string, person: { readonly referent: string; readonly pronoun: PresencePronoun | null } | null): FilmOpenerJoin | null {
  const text = words.trimStart();
  if (!/^\p{Lu}/u.test(text)) return null;
  if (person && LEADING_PRONOUN.test(text)) return null;
  if (person && wordsReferTo(text, person.referent, person.pronoun)) return "names-person";
  return /^(?:The|A|An)\b/.test(text) ? "article" : null;
}
/** The words with their leading article in lower case (`afterOpener`'s second step, without its framing strip). */
function leadingArticleLowered(words: string): string {
  return words.replace(/^(\s*)(The|A|An)\b/, (_match, space: string, article: string) => `${space}${article.toLowerCase()}`);
}

/** Words that join a noun to what follows it ("lantern with iron hinges", "bench by the path"): a phrase holding one is not a bare name. */
const PROP_NAME_GLUE = new Set(("a an the of with and or nor but on in at by to for from into onto over under near beside along across through "
  + "around behind above below beneath against among between within without upon that which who whose where while as").split(" "));
/**
 * A PROP THE WORDS ALREADY NAME, BY A SHORTER FORM OF ITS OWN PHRASE (film-panel@13, 2026-11-23, #256). The composer adds
 * an assigned prop's phrase as a sentence of its own "unless the words already carry it", and it has read "carry" as the
 * whole phrase, word for word. A Film planner names a place's furniture in its own words, so Four Seasons take 7's shot
 * 16 said "The glass lanterns cast a soft glow over the amber-tinted water, …" for its assigned prop "Glass-sheltered
 * lanterns", and its still ended on the label: "… near the fixed bench. Glass-sheltered lanterns."
 *
 * So from film-panel@13 the words also carry a prop whose phrase is a bare name (describing words, then its noun) when
 * they name that noun with one of the phrase's own describing words directly before it: "glass lanterns" for
 * "Glass-sheltered lanterns", "wooden gate" for "Moss-framed wooden gate". The noun alone ("the lanterns") is not enough,
 * and neither is a phrase that goes on past its noun ("lantern casting a cool glow", "window emitting warm interior
 * light", "gate with iron hinges"), whose last word is not its noun: those are added as before. Case and hyphens aside.
 * Returns the name exactly as the words write it, or null.
 */
export function propNamedShorter(words: string, phrase: string): string | null {
  const spaced = propCore(phrase).toLowerCase().split(/\s+/u).map((word) => word.replace(/[^\p{L}\p{N}'-]+/gu, "")).filter(Boolean);
  const noun = spaced.at(-1);
  if (!noun || spaced.length < 2 || spaced.some((word) => PROP_NAME_GLUE.has(word))) return null;
  /* A word ending in -ing or -ed after the first may begin what follows the noun ("lantern casting …", "lantern mounted …"). */
  if (spaced.slice(1, -1).some((word) => /(?:ing|ed)$/u.test(word))) return null;
  const describing = new Set(spaced.slice(0, -1).flatMap((word) => word.split("-")).filter((word) => word && word !== noun && !PROP_NAME_GLUE.has(word)));
  for (const word of describing) {
    const named = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(word)}[\\s-]+${escapeRegExp(noun)}(?![\\p{L}\\p{N}])`, "iu").exec(words);
    if (named) return named[0];
  }
  return null;
}

function statusList(slot: PhraseSlot, variant: string): string {
  const all = wordingsFor(slot, variant);
  if (all.length === 0) return "the bank has no wording for it";
  return all.map((wording) => `${wording.id} is ${wording.status} (${wording.measuredRef})`).join("; ");
}

/**
 * Compose one panel. Refuses, with every reason at once, rather than compose
 * something the bank says does not land, something that names a person, or
 * something no take can render.
 */
export function composeDirectorPanel(input: DirectorComposeInput): DirectorComposeResult {
  return composeVisualPanel({ ...input, slot: input.spec.slot, title: input.spec.beat,
    key: `${input.spec.sectionIndex}|${input.spec.slot}`, timingKind: "bars", composerVersion: DIRECTOR_COMPOSER_VERSION,
    timing: { sceneNumber: input.timing.sceneNumber, holdSeconds: input.timing.bars * input.timing.barSeconds,
      description: `${input.timing.bars} bars of ${input.timing.barSeconds} s`, bridgesBoundary: input.timing.bridgesBoundary } });
}
/** Shared picture composition with explicit identity and clock. A Film never supplies pretend music indices or bars. */
export interface VisualComposeInput extends Omit<DirectorComposeInput, "spec" | "timing"> {
  readonly spec: FilmVisualSpecV1;
  readonly slot: number; readonly title: string; readonly key: string;
  readonly timingKind: "bars" | "frames"; readonly composerVersion: string;
  readonly timing: { readonly sceneNumber: number; readonly holdSeconds: number; readonly description: string; readonly bridgesBoundary?: boolean };
  /** Film keeps authored words intact. Legacy music composition retains its exact historical behavior. */
  readonly preserveWords?: boolean;
  /**
   * film-panel@13 and later only (`composeFilmScene` sets it): an opener meets words that begin a sentence as
   * `filmOpenerJoin` says, and a prop the words name by a shorter form of its phrase is not added again
   * (`propNamedShorter`). Absent, every panel composes exactly as before: the music boards and Film @1 to @12.
   */
  readonly sentenceJoins?: boolean;
  /**
   * film-panel@14 and later only: a prop marked `carried` that the words do not name is composed on the person in shot
   * (`carriedPropSentence`). Absent, a carried prop composes as every prop does, its phrase as a sentence of its own.
   */
  readonly carriedProps?: boolean;
}
/**
 * A CARRIED THING IS SAID ON ITS CARRIER (film-panel@14, 2026-12-07, MEASURED_REFERENCE §8ea). The composer has always
 * added an assigned prop the words leave out as its own sentence ("Weathered leather satchel."), and the model adds what a
 * bare noun names: for a bag, it drew the bag on a second, see-through carrier beside her (Four Seasons shot 2, seen from
 * behind, at its own seed; 1 of 4 across two shots and two seeds). "She carries a weathered leather satchel." put it on
 * her 4 of 4, the failing seed included. Things that stay in a place (ice, needles, a stone) keep their own sentence.
 */
export function carriedPropSentence(phrase: string, carrier: { readonly referent: string; readonly pronoun: PresencePronoun | null }): string {
  const thing = phrase.trim().replace(/[.\s]+$/, "");
  const cased = /^[A-Z][a-z'-]*(?:\s+[^A-Z\s]\S*)*$/.test(thing) ? thing[0].toLowerCase() + thing.slice(1) : thing;
  const object = /^(?:the|a|an|this|that|these|those|his|her|its|their|one|two|three|four|five|six|some|\d+)\b/i.test(cased)
    ? cased
    : /[^s]s$/i.test(cased.split(/\s+/).pop() ?? "") ? cased : `${/^[aeiou]/i.test(cased) ? "an" : "a"} ${cased}`;
  const subject = carrier.pronoun ? capitalise(carrier.pronoun) : carrier.referent;
  return `${subject} ${carrier.pronoun === "they" ? "carry" : "carries"} ${object}.`;
}
/** What `sentenceJoins` changed from the verbatim composition, for the Film composer's notes. */
export interface VisualSentenceJoins {
  /**
   * The opener's own words ("A wide shot of") and how it met the words, with the words' first three as written and the
   * opening as composed ("A wide shot of the woman.", "A wide shot of the wooden jetty"); null when it joined them as written.
   */
  readonly opener: { readonly wording: string; readonly join: FilmOpenerJoin; readonly asWritten: string; readonly composed: string } | null;
  /** Each assigned prop whose phrase was not added because the words name it: the phrase and the words' name for it. */
  readonly propsNamed: readonly { readonly phrase: string; readonly named: string }[];
}
export function composeVisualPanel(input: VisualComposeInput): DirectorComposeResult {
  const { spec, design, timing, mode, runSeed } = input;
  const errors: DirectorComposeProblem[] = [];
  const notes: DirectorComposeProblem[] = [];
  const wordings: { slot: PhraseSlot; id: string; status: PhraseStatus }[] = [];
  const key = input.key;
  const pick = (slot: PhraseSlot, variant: string, forms?: readonly PhraseForm[]): PhraseWording | null => {
    const wording = choosePhrase(slot, variant, { mode, runSeed, key, forms });
    if (wording) wordings.push({ slot, id: wording.id, status: wording.status });
    return wording;
  };

  /* The place, and the facet that replaces its paragraph. */
  const place = design.places.find((candidate) => candidate.id === spec.placeId) ?? null;
  if (!place) errors.push({ code: "unknown-place", message: `The place "${spec.placeId}" is not in the design.` });
  const facet = spec.facetId && place ? place.facets.find((candidate) => candidate.id === spec.facetId) ?? null : null;
  if (spec.facetId && place && !facet) {
    errors.push({ code: "unknown-facet", message: `The place "${place.id}" has no facet "${spec.facetId}".` });
  }

  /* Who is in shot, by form and pronoun. */
  let ref: string | null = null;
  let possessive = "their";
  let pronoun: PresencePronoun | null = null;
  let castExcluded = true;
  let wardrobe = "";
  const presence = spec.presence;
  if (presence.kind === "anonymous") {
    /* "The two women is at the right third" (review 2026-09-24): one figure, named as one. */
    if (!/^(?:a|an)\s+\S/i.test(presence.what.trim())) {
      errors.push({
        code: "anonymous-form",
        message: `An anonymous figure is one figure, written as "a ..." or "an ..." ("${presence.what}" is not); the composed sentence says "The ... is".`,
      });
    }
    ref = definite(presence.what);
    possessive = anonymousPossessive(presence.what);
  } else if (presence.kind === "ensemble") {
    const people = presence.members.map((member) => design.presence.people.find((person) => person.characterId === member.characterId) ?? null);
    if (people.some((person) => !person)) errors.push({ code: "unknown-cast", message: "Every ensemble member must be in the accepted Film presence." });
    else {
      ref = people.map((person, at) => at === 0 ? definite(person!.form) : definite(person!.form).replace(/^The /, "the ")).join(" and ");
      pronoun = "they"; possessive = "their"; castExcluded = false;
      wardrobe = people.map((person, at) => {
        if (presenceWardrobeConfirmed(person!.wardrobe, input.referenceSha256ByCharacter?.[person!.characterId] ?? null)) return person!.wardrobe?.text[presence.members[at].wardrobe] ?? "";
        notes.push({ code: "P15", message: `No confirmed wardrobe for ${person!.characterId}, so none is composed.` }); return "";
      }).filter(Boolean).join(" ");
    }
    if (spec.placement !== "unset" || spec.head !== null || spec.gazeTarget !== null) errors.push({ code: "ensemble-staging", message: "A shared two-person shot has no single-person placement/head/gaze. Put individual staging in its exact picture words." });
  } else if (presence.kind === "cast" || presence.kind === "cast-distant") {
    const person = design.presence.people.find((candidate) => candidate.characterId === presence.characterId) ?? null;
    if (!person) {
      errors.push({ code: "unknown-cast", message: `The cast member "${presence.characterId}" is not in the piece's presence.` });
    } else {
      ref = definite(person.form);
      pronoun = person.pronoun;
      possessive = POSSESSIVE[person.pronoun];
      castExcluded = false;
      if (presence.kind === "cast-distant") {
        if (mode === "director") {
          errors.push({
            code: "not-offered",
            message: "A distant cast member is offered only after H22 shows identity survives at small scale (design §7.5).",
          });
        }
      } else if (presenceWardrobeConfirmed(person.wardrobe, input.referenceSha256ByCharacter?.[person.characterId] ?? null)) {
        /*
         * THE HAND VIEW IS FOR A PANEL OF HANDS. A writer who places the person
         * in the frame or turns their head and asks for the "hand" wardrobe
         * gets only "her bare forearm shows at the wrist", the dress is never
         * named, and the model dresses her in a T-shirt (Love Has a Shape,
         * twice on 2026-09-25). With a placement or a head turn she is in
         * shot, so her upper wardrobe is composed.
         */
        const view = panelWardrobeView(presence.wardrobe, spec.placement, spec.head);
        if (view !== presence.wardrobe) {
          notes.push({ code: "WARDROBE-VIEW", message: "The hand wardrobe was asked for a panel that places the person in frame; the upper wardrobe is composed." });
        }
        wardrobe = person.wardrobe?.text[view] ?? "";
      } else {
        notes.push({
          code: "P15",
          message: "No confirmed wardrobe for this cast member, so none is composed (D5). Confirm it against the reference.",
        });
      }
    }
  }

  /* The frame. */
  let frameSentence = "";
  let opener = "";
  let shotSize: StoryboardShotSize = "unset";
  const frame = spec.frame;
  if (frame.kind === "size") {
    if (presence.kind === "none") {
      /*
       * NOBODY IN SHOT: THE WORDS CARRY THE VIEW. A size on an empty panel
       * composes "The figure is small in the frame..." and draws one (P1), so
       * it stays "unset" -- which is how the approved board's 28 figureless
       * panels were written: their own words say how far away the view is.
       */
      notes.push({ code: "size-in-words", message: `A ${frame.size} view with nobody in it: the words carry the framing; no size clause is composed.` });
    } else if (pick("size", frame.size, ["shot-size"])) {
      if (presence.kind === "ensemble") {
        // The existing figure clause is singular. Explicitly adapt only this code-owned grammar, never authored words.
        frameSentence = storyboardShotSizeClause(frame.size).replace(/^The figure is /, "Both people are ")
          .replace(/^The figure fills /, "Both people fill ").replace(/^The figure's /, "Both people's ")
          .replace(/\bthe face\b/g, "their faces");
        notes.push({ code: "ensemble-frame", message: "The selected framing is composed for both people; this plural wording has not been visually qualified." });
      } else shotSize = frame.size;
    } else {
      errors.push({ code: "P17", message: `No ${frame.size} size wording may be composed in ${mode} mode: ${statusList("size", frame.size)}.` });
    }
  } else if (frame.kind === "open") {
    const wording = pick("size", `open:${frame.distance}`, ["opener"]);
    if (wording) opener = wording.template;
    else errors.push({ code: "P17", message: `No ${frame.distance} opening may be composed in ${mode} mode: ${statusList("size", `open:${frame.distance}`)}.` });
  } else if (frame.kind === "fill") {
    const wording = pick("fill", frame.viewpoint);
    const filled = wording
      ? fillPhrase(wording.template, { Subject: capitalise(frame.subject), subject: frame.subject, viewpoint: frame.viewpoint })
      : null;
    if (filled) frameSentence = filled;
    else errors.push({ code: "P17", message: `A fill seen from ${frame.viewpoint} is not offered in ${mode} mode: ${statusList("fill", frame.viewpoint)}.` });
  } else {
    /* Overhead: every wording tried on the approved board failed (37, 47), so there is nothing to pick (H10). */
    const wording = pick("overhead", "*");
    const filled = wording ? fillPhrase(wording.template, { subject: frame.subject }) : null;
    if (filled) frameSentence = filled;
    else errors.push({ code: "P17", message: `An overhead view is not offered: ${statusList("overhead", "*")}.` });
  }

  /* The figure: where it sits, which way it turns, what it looks at. */
  const predicates: string[] = [];
  const absolutes: string[] = [];
  let subjectPlacement: StoryboardSubjectPlacement = "unset";
  if (ref) {
    const values = { poss: possessive, Poss: capitalise(possessive) };
    if (spec.placement === "left" || spec.placement === "right") {
      const wording = pick("placement", spec.placement, ["predicate"]);
      const filled = wording ? fillPhrase(wording.template, { ...values, side: spec.placement }) : null;
      if (filled) predicates.push(filled);
      else errors.push({ code: "P17", message: `No ${spec.placement} placement wording may be composed in ${mode} mode: ${statusList("placement", spec.placement)}.` });
      subjectPlacement = spec.placement;
    } else if (spec.placement === "centre") {
      if (!pick("placement", "centre", ["default"])) {
        errors.push({ code: "P17", message: `A centred placement may not be composed in ${mode} mode: ${statusList("placement", "centre")}.` });
      }
      subjectPlacement = "centred";
    }
    if (spec.head && spec.head !== "to-camera") {
      const [slot, variant] = spec.head === "from-behind"
        ? ["from-behind" as const, "*"]
        : spec.head.startsWith("profile")
          ? ["profile" as const, spec.head.slice("profile-".length)]
          : ["three-quarter" as const, spec.head.slice("three-quarter-".length)];
      /* With nothing before it, a head reads best as "The man is in profile ...", so a predicate wording is preferred. */
      const wording = (predicates.length === 0 ? pick(slot, variant, ["predicate"]) : null) ?? pick(slot, variant, ["predicate", "absolute"]);
      const filled = wording ? fillPhrase(wording.template, { ...values, side: variant }) : null;
      if (wording && filled) (wording.form === "absolute" ? absolutes : predicates).push(filled);
      else errors.push({ code: "P17", message: `No ${spec.head} wording may be composed in ${mode} mode: ${statusList(slot, variant)}.` });
    }
    /* "to-camera" composes nothing: frontal is what the model gives unasked (decdcc9d rev1 08, 22, 48). */
    if (spec.gazeTarget) {
      const wording = pick("gaze", "*", ["absolute", "predicate"]);
      const filled = wording ? fillPhrase(wording.template, { ...values, target: withArticle(spec.gazeTarget) }) : null;
      if (wording && filled) (wording.form === "absolute" ? absolutes : predicates).push(filled);
      else errors.push({ code: "P17", message: `No gaze wording may be composed in ${mode} mode: ${statusList("gaze", "*")}.` });
    }
  }
  /* The writer's own words, and any failing phrasing typed into them (P17). */
  let words = input.preserveWords ? spec.words : sentence(spec.words);
  /*
   * AN ABSOLUTE NEEDS A CLAUSE TO HANG ON. With no predicate ("is at the left
   * third"), "The man, his eyes on the payphone." is a sentence with no verb
   * (review 2026-09-24). The writer's first sentence is the clause when it is
   * about the person ("He waits under the canopy, his eyes on the payphone."),
   * the form the approved board used (rev2 40); otherwise there is none, and
   * the spec is refused rather than composed ungrammatically.
   */
  let figureSentence = "";
  if (ref && predicates.length > 0) {
    figureSentence = `${ref} is ${predicates.join(", ")}${absolutes.length > 0 ? `, ${absolutes.join(", ")}` : ""}.`;
  } else if (ref && absolutes.length > 0) {
    const first = /^(.*?)([.!?])(\s|$)/.exec(words);
    if (input.preserveWords) {
      /* Four Seasons take 2 (2026-11-19): the planner was told it needed "an explicit placement clause", which code derives
         from the blocking and it cannot write, so every repair failed the same way. Say what it CAN change. */
      errors.push({ code: "gaze-needs-staging", message: "This person stands at the centre of the frame, which has no side-of-frame clause for a gaze or a head turn to hang on, and Film composition never inserts words inside the picture sentence. Set head and gazeTarget to null and say where they look in visual.words (\"She waits at the jetty, looking out over the water.\")." });
    } else if (first && wordsReferTo(first[1], ref, pronoun)) {
      words = `${first[1]}, ${absolutes.join(", ")}${first[2]}${words.slice(first[1].length + 1)}`;
    } else {
      errors.push({
        code: "no-clause-for-gaze",
        message: "A gaze with no placement or turn needs the words' first sentence to be about the person (\"He waits ...\"), to carry it.",
      });
    }
  }

  /*
   * SOMEONE IS IN SHOT, SO THE TEXT MUST SAY SO (checked below, once the text
   * is whole). The build adds a person to a cast panel whose words mention
   * nobody -- "Zero in frame." -- because the conditioned lane supplies WHO
   * and not THAT THEY ARE THERE (2026-08-24). A planned panel must never be
   * given a name (R3), so a cast or anonymous spec whose composed text
   * carries no person at all is refused here, where the writer can fix it,
   * rather than rescued with a name there.
   */
  /*
   * AN OPENER WANTS A NOUN PHRASE, and the writer often starts a cast shot's
   * words with its pronoun ("She sits ..."). With a person in shot the
   * composer names them by form -- "A medium shot of the woman. She sits ..."
   * -- instead of refusing: the refusal cost a retake in most sections of
   * Love Has a Shape (2026-09-25). With nobody to name it still refuses.
   */
  /* film-panel@13: words that begin a sentence close the opener on the person, or take its article in lower case. */
  const openerJoin = input.sentenceJoins && opener ? filmOpenerJoin(spec.words, ref ? { referent: ref, pronoun } : null) : null;
  const openOnPerson = Boolean(opener && ref && (LEADING_PRONOUN.test(spec.words.trim()) || openerJoin === "names-person"));
  if (opener && !openOnPerson && LEADING_PRONOUN.test(spec.words.trim())) {
    errors.push({
      code: "open-needs-noun-phrase",
      message: `"${opener} ..." needs words that begin with what is seen ("the forecourt ..."), not with "${spec.words.trim().split(/\s+/)[0]}".`,
    });
  }
  for (const failing of phraseBankFailingIn(spec.words)) {
    const problem = {
      code: "P17",
      message: `The words use "${failing.match}", a ${failing.wording.slot} phrasing that failed on the approved board (${failing.wording.measuredRef}).`,
    };
    if (mode === "director") errors.push(problem);
    else notes.push(problem);
  }

  /* Props: each one's single phrase, unless the words already carry it. */
  words = withPropStates(words, design.props, input.propStates);
  const propSentences: string[] = [];
  const propsNamed: { phrase: string; named: string }[] = [];
  for (const propId of spec.props) {
    const prop = design.props.find((candidate) => candidate.id === propId) ?? null;
    if (!prop) {
      errors.push({ code: "unknown-prop", message: `The prop "${propId}" is not in the design.` });
      continue;
    }
    if (place && prop.allowedPlaceIds.length > 0 && !prop.allowedPlaceIds.includes(place.id)) {
      errors.push({ code: "prop-place", message: `The prop "${prop.id}" is not allowed in "${place.id}".` });
      continue;
    }
    const phrase = input.propStates?.[prop.id]?.trim().replace(/[.\s]+$/, "") || prop.phrase;
    if (words.toLowerCase().includes(propCore(phrase).toLowerCase())) continue;
    /* film-panel@13: the words name it by a shorter form of its own phrase ("glass lanterns" for "Glass-sheltered lanterns"). */
    const named = input.sentenceJoins ? propNamedShorter(words, phrase) : null;
    if (named) propsNamed.push({ phrase, named });
    else if (input.carriedProps && prop.carried === true && ref) propSentences.push(carriedPropSentence(phrase, { referent: ref, pronoun }));
    else propSentences.push(sentence(capitalise(phrase)));
  }

  const paragraph = withPropStates((facet ?? place)?.paragraph ?? "", design.props, input.propStates);
  const openingSentence = openOnPerson && ref ? `${opener} ${ref[0].toLowerCase()}${ref.slice(1)}.` : "";
  const lead = openOnPerson && ref
    ? [openingSentence, figureSentence, words]
    : opener ? [`${opener} ${openerJoin === "article" ? leadingArticleLowered(words) : input.preserveWords ? words : afterOpener(words)}`, figureSentence] : [frameSentence, figureSentence, words];
  const sketchPrompt = [...lead, ...propSentences, paragraph, wardrobe]
    .map((part) => input.preserveWords ? part : part.trim())
    .filter((part) => part.trim().length > 0)
    .join(" ");

  /* Read over the whole composed text: "He wears ..." in a confirmed wardrobe puts him in shot as surely as the words do. */
  if (ref && !wordsReferTo(sketchPrompt, ref, pronoun)) {
    errors.push({
      code: "no-person-in-words",
      message: `Someone is in this shot, and nothing in its words says so. Put ${ref.toLowerCase()} (or "he", "she") in the words, or declare a placement or a turn.`,
    });
  }

  /* Names never enter render text: the cast's, the library's, and the piece's non-person names. */
  const forbidden = [...input.castNames, ...(input.libraryNames ?? []), ...design.presence.nonPerson.map((being) => being.name)];
  const named = [...new Set(forbidden.filter((name) => namesWholeWord(sketchPrompt, name)))];
  if (named.length > 0) {
    errors.push({
      code: "name-in-render-text",
      message: `The composed text names ${named.join(", ")}. Names never enter render text: describe the person by form and pronoun, and a presence by what it looks like.`,
    });
  }
  if (sketchPrompt.length > STORYBOARD_MAX_SKETCH_PROMPT_CHARS) {
    errors.push({ code: "too-long", message: `The composed text is ${sketchPrompt.length} characters; a panel holds ${STORYBOARD_MAX_SKETCH_PROMPT_CHARS}.` });
  } else if (sketchPrompt.length > DIRECTOR_SKETCH_BUDGET_CHARS) {
    notes.push({ code: "budget", message: `The composed text is ${sketchPrompt.length} characters, over the ${DIRECTOR_SKETCH_BUDGET_CHARS}-character budget.` });
  }

  /* The hold: exactly the slot's bars, or a Film shot's frames. A Film shot runs to the model's 20 s (`LTX25_MAX_SECONDS`, §8dw,
   * as its timing and its clip route allow); a music board keeps the 16.04 s its bars contract holds. */
  const holdSeconds = timing.holdSeconds, longest = input.timingKind === "frames" ? LTX25_MAX_SECONDS : LTX25_MEASURED_SAFE_SECONDS;
  if (!(holdSeconds >= STORYBOARD_MIN_HOLD_SECONDS && holdSeconds <= longest)) {
    errors.push({
      code: "T5",
      message: `${timing.description} hold ${holdSeconds.toFixed(3)} s; a shot lasts ${STORYBOARD_MIN_HOLD_SECONDS} to ${longest} s.`,
    });
  }
  if (!input.title.trim()) errors.push({ code: "beat", message: "The shot has no beat to caption it." });

  if (errors.length > 0) return { ok: false, errors };

  const plan: StoryboardPanelPlanV1 = {
    artifactId: input.artifactId,
    slot: input.slot,
    placeId: spec.placeId,
    facetId: spec.facetId,
    presence: spec.presence,
    composerVersion: input.composerVersion,
    timing: input.timingKind,
    composedSha256: sha256Hex(sketchPrompt),
    head: spec.head,
    placement: spec.placement,
    gazeTarget: spec.gazeTarget,
    props: [...spec.props],
    ...(timing.bridgesBoundary ? { bridgesBoundary: true } : {}),
    ...(ref ? { referent: ref } : {}),
  };
  const firstWords = (text: string) => text.trim().split(/\s+/u).slice(0, 3).join(" ");
  const sentenceJoins: VisualSentenceJoins | null = input.sentenceJoins ? {
    opener: openerJoin ? { wording: opener, join: openerJoin, asWritten: firstWords(spec.words),
      composed: openerJoin === "names-person" ? openingSentence : `${opener} ${firstWords(leadingArticleLowered(words))}` } : null,
    propsNamed,
  } : null;
  return {
    ok: true,
    panel: {
      beat: input.preserveWords ? input.title : input.title.trim(),
      sceneNumber: timing.sceneNumber,
      sketchPrompt,
      holdSeconds,
      seed: phraseBankSeeded(runSeed, `seed|${key}`, STORYBOARD_MAX_SEED + 1),
      camera: "static",
      shotSize,
      subjectPlacement,
      subjectPosture: "unset",
      castExcluded,
      plan,
    },
    wordings,
    notes,
    ...(sentenceJoins ? { sentenceJoins } : {}),
  };
}

/**
 * A PERSON EDITED THIS PANEL'S WORDS (R7): it was planned, and its words no
 * longer hash to what the composer wrote, or the store recorded an edit to
 * them. Its structured claims no longer describe it: the checks drop them, and
 * the build casts it from its words, not its plan. The one definition; the
 * approval, the build and the store all read it.
 */
export function storyboardPanelArtistEdited(panel: Pick<StoryboardPanelV1, "sketchPrompt" | "plan">): boolean {
  if (!panel.plan) return false;
  return sha256Hex(panel.sketchPrompt) !== panel.plan.composedSha256 || storyboardPanelWordsMarkedEdited(panel);
}

/**
 * A PERSON TOUCHED THIS PANEL AT ALL: its words (above), or any other field the
 * store recorded an artist changing -- an arrow, a motion line, a hold, a beat.
 * Its words may still be the composer's, but a recompose would delete that
 * work, so `replaceStoryboardSection` refuses it without a per-panel
 * confirmation (review 2026-09-24: arrows and a motion line were replaced
 * silently because only the words were compared).
 */
export function storyboardPanelArtistTouched(panel: Pick<StoryboardPanelV1, "sketchPrompt" | "plan">): boolean {
  if (!panel.plan) return false;
  return storyboardPanelArtistEdited(panel) || (panel.plan.artistEdits ?? []).length > 0;
}

/** The planned panels whose words are the artist's now: what the checks and the build are told to stop trusting. */
export function storyboardHandEditedPanelIds(panels: readonly Pick<StoryboardPanelV1, "id" | "sketchPrompt" | "plan">[]): string[] {
  return panels.filter((panel) => storyboardPanelArtistEdited(panel)).map((panel) => panel.id);
}

/**
 * The design as the board checks read it (board-lint's own narrower shapes),
 * so a composed section is checked by the same rules the approval runs.
 */
export function storyboardBoardLintDesignOf(
  design: DirectorComposeDesign,
  style: Pick<DesignStyleV1, "paletteGroups" | "pieceRules"> | null = null,
): StoryboardBoardLintDesign {
  return {
    paletteGroups: style?.paletteGroups ?? [],
    places: design.places.map((place) => ({
      id: place.id,
      name: place.name,
      paragraph: place.paragraph,
      furniture: place.furniture,
      practicalLights: place.practicalLights,
      timeOfDay: place.timeOfDay,
      paletteGroupId: place.paletteGroupId,
      surfaces: place.surfaces,
      facets: place.facets.map((facet) => ({ id: facet.id, subject: facet.subject, paragraph: facet.paragraph })),
    })),
    props: design.props.map((prop) => ({ id: prop.id, phrase: prop.phrase })),
    people: design.presence.people.map((person) => ({
      characterId: person.characterId,
      wardrobe: person.wardrobe
        ? { text: person.wardrobe.text, origin: person.wardrobe.origin, confirmedBy: person.wardrobe.confirmedBy ?? null }
        : null,
    })),
    ...(style?.pieceRules
      ? {
        pieceRules: {
          allowLettering: style.pieceRules.allowLettering,
          imageryForbidden: style.pieceRules.imageryForbidden,
          inFrameGazeShare: style.pieceRules.inFrameGazeShare,
          compositionClusterMaxShare: style.pieceRules.compositionClusterMaxShare,
          placeMaxShare: style.pieceRules.placeMaxShare,
          placeMaxConsecutive: style.pieceRules.placeMaxConsecutive,
          hard: style.pieceRules.hard,
        },
      }
      : {}),
  };
}

/**
 * CHECK WHAT WAS COMPOSED WITH THE RULES THE APPROVAL RUNS (design §8.3 item 1):
 * the composed panels as a Director board, with its design, through
 * `lintStoryboardBoard`. Only findings about these panels (and their section)
 * are returned; the contract is derived and checked on its own
 * (`contract-derivation.ts`).
 */
export function lintComposedPanels(input: {
  readonly panels: readonly DirectorComposedPanel[];
  readonly board: Pick<StoryboardBoardLintInput["board"], "casting" | "styleContract" | "sketchMedium" | "sketchFidelity" | "sketchFigures" | "sceneSetting">;
  readonly design: StoryboardBoardLintDesign;
  readonly sections?: readonly StoryboardBoardLintSection[] | null;
  readonly fps: number;
  readonly nobody?: boolean;
}): { readonly panelIds: readonly string[]; readonly findings: readonly StoryboardBoardFinding[] } {
  const panelIds = input.panels.map((_panel, index) => `composed-${index}`);
  const panels = input.panels.map((panel, index) => ({
    id: panelIds[index],
    order: index,
    sceneNumber: panel.sceneNumber,
    sketchPrompt: panel.sketchPrompt,
    holdSeconds: panel.holdSeconds,
    ...(panel.castExcluded ? { castExcluded: true as const } : {}),
    ...(panel.shotSize !== "unset" ? { shotSize: panel.shotSize } : {}),
    ...(panel.subjectPlacement !== "unset" ? { subjectPlacement: panel.subjectPlacement } : {}),
    plan: panel.plan,
  }));
  const findings = lintStoryboardBoard({
    board: { ...input.board, panels },
    songDurationSeconds: null,
    fps: input.fps,
    nobody: input.nobody,
    design: input.design,
    sections: input.sections ?? null,
  });
  const ids = new Set(panelIds);
  return {
    panelIds,
    /* A section is checked alone, so board-wide shape (T1's scene gaps, the song total) is not its business. */
    findings: findings.filter((finding) => (finding.scope.kind === "panel" && ids.has(finding.scope.id ?? ""))
      || finding.scope.kind === "section"),
  };
}

/**
 * The place's (or facet's) paragraph exactly as `composeVisualPanel` appends it to `sketchPrompt`, "" when it appends
 * none: the same place, facet and prop states. A separate reading, so the composer's own result (whose exact bytes the
 * music boards' history pins, `director-compose-legacy-value`) keeps its shape; `film-panel@4` reads it to leave the
 * place to its picture.
 */
export function composedPlaceParagraph(input: Pick<VisualComposeInput, "spec" | "design" | "propStates" | "preserveWords">): string {
  const place = input.design.places.find((candidate) => candidate.id === input.spec.placeId) ?? null;
  const facet = input.spec.facetId && place ? place.facets.find((candidate) => candidate.id === input.spec.facetId) ?? null : null;
  const paragraph = withPropStates((facet ?? place)?.paragraph ?? "", input.design.props, input.propStates);
  return paragraph.trim().length > 0 ? (input.preserveWords ? paragraph : paragraph.trim()) : "";
}
