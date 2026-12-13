import VOCABULARY from "../board-lint-vocabulary.json" with { type: "json" };
import { LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";
import {
  STORYBOARD_EVENT_MAX_CHARS,
  STORYBOARD_LANDING_CHANGE_MAX_CHARS,
  STORYBOARD_LANDING_KEEP_MAX_CHARS,
  STORYBOARD_LANDING_MAX_KEEPS,
  STORYBOARD_MAX_BEAT_CHARS,
  STORYBOARD_MAX_SKETCH_PROMPT_CHARS,
  STORYBOARD_MIN_HOLD_SECONDS,
  STORYBOARD_PLANNED_LANES,
  STORYBOARD_SKETCH_ENGINES,
  STORYBOARD_SKETCH_FIDELITIES,
  STORYBOARD_SKETCH_FIGURES,
  STORYBOARD_SKETCH_MEDIA,
  type StoryboardPlannedHead,
  type StoryboardPlannedLandingV1,
  type StoryboardPlannedLane,
  type StoryboardSketchEngine,
  type StoryboardSketchFidelity,
  type StoryboardSketchFigures,
  type StoryboardSketchMedium,
} from "@/lib/projects/storyboard-board-types";

/**
 * THE DIRECTOR'S PLANNING SHAPES (ARTIST_DIRECTOR_DESIGN §6.2, §7.1, §7.2), and
 * the one reader for each.
 *
 * These are what the planning passes write into `planning_artifacts` and what
 * the composer (`compose-panel.ts`) and the contract derivation read: the
 * piece's rules, who is in it, where it happens, what props recur, the camera
 * vocabulary, the beat map, one Shot Spec per panel and the section plan cut
 * from the song reading.
 *
 * A READER NEVER THROWS. Each `parse*` returns `{ ok: true, value }` or
 * `{ ok: false, error }` with a sentence naming the field, because a planning
 * artifact is JSON written by a brain, an artist or an import, and one
 * malformed version must not take down the route that lists it. An error names
 * the first thing wrong, by path, the way a producer would fix it (in records
 * read by `independent`, the first thing wrong in each).
 *
 * WHAT IS CHECKED HERE AND WHAT IS NOT. Structure, closed vocabularies, and the
 * few cross-field rules that make a record meaningless when broken: furniture
 * named by a place but missing from its paragraph (§6.3), a panel with nobody
 * in it that declares a head, a section whose slots do not add up to its bars.
 * Everything the board checks own -- names in shared text, hues against the
 * palette, hours against the place -- stays in `board-lint.ts`, so there is one
 * owner per rule (R12) and a record that parses can still carry findings.
 *
 * NAMES NEVER ENTER RENDER TEXT (R3, Q14). A person is `form` ("a man") and
 * `pronoun` ("he"); their name lives on the board's casting card and in the
 * character library, never here. The composer refuses any composed text that
 * carries a cast or non-person name.
 */

/* -------------------------------------------------------------------------- *
 * The reader's result, and its small vocabulary of checks.
 * -------------------------------------------------------------------------- */

export type PlanningParse<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

class Malformed extends Error {}

function fail(path: string, what: string): never {
  throw new Malformed(`${path} ${what}`);
}

/* Every exported reader runs through this, so nothing it calls can escape as a throw. */
function guarded<T>(label: string, read: () => T): PlanningParse<T> {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Malformed ? `${label}: ${error.message}.` : `${label} could not be read.`,
    };
  }
}

function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(path, "must be an object");
  return value as Record<string, unknown>;
}

function text(value: unknown, path: string, options: { readonly allowEmpty?: boolean; readonly max?: number } = {}): string {
  if (typeof value !== "string") fail(path, "must be text");
  if (!options.allowEmpty && value.trim().length === 0) fail(path, "cannot be empty");
  if (options.max !== undefined && value.length > options.max) fail(path, `is ${value.length} characters; the limit is ${options.max}`);
  /* Control characters ride into composed prompts and hashed source tokens (storyboard-panel-contract `textError`). */
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail(path, "contains a control character");
  return value;
}

function nullableText(value: unknown, path: string, options: { readonly max?: number } = {}): string | null {
  if (value === null || value === undefined) return null;
  return text(value, path, options);
}

function number(value: unknown, path: string, options: { readonly min?: number; readonly max?: number; readonly integer?: boolean; readonly positive?: boolean } = {}): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "must be a number");
  if (options.integer && !Number.isInteger(value)) fail(path, "must be a whole number");
  if (options.positive && value <= 0) fail(path, "must be more than 0");
  if (options.min !== undefined && value < options.min) fail(path, `must be at least ${options.min}`);
  if (options.max !== undefined && value > options.max) fail(path, `must be at most ${options.max}`);
  return value;
}

function share(value: unknown, path: string): number {
  return number(value, path, { min: 0, max: 1 });
}

function oneOf<T extends string>(value: unknown, path: string, values: readonly T[]): T {
  if (typeof value !== "string" || !(values as readonly string[]).includes(value)) {
    fail(path, `must be one of ${values.map((entry) => `"${entry}"`).join(", ")}`);
  }
  return value as T;
}

function list<T>(value: unknown, path: string, each: (entry: unknown, path: string) => T, options: { readonly max?: number; readonly nonEmpty?: boolean } = {}): T[] {
  if (!Array.isArray(value)) fail(path, "must be a list");
  if (options.nonEmpty && value.length === 0) fail(path, "cannot be empty");
  if (options.max !== undefined && value.length > options.max) fail(path, `holds ${value.length}; the limit is ${options.max}`);
  return value.map((entry, index) => each(entry, `${path}[${index}]`));
}

/**
 * ENTRIES THAT READ NOTHING BUT THEMSELVES, each read to its first error, and
 * every entry's error reported at once ("; and " between them), so one
 * refusal names every entry that slipped (a planner's repair then corrects
 * them together, stage-kit convention 8). ONLY for entries whose reader
 * takes nothing from the entries before it and whose record is read whole
 * before any check across them runs: the look's three pitches. Anything
 * whose later fields check against sets earlier entries build (a palette's
 * groups, a cast's ids, a place's slug) stops at its first error, or a
 * dropped entry would refuse everything that refers to it.
 */
function independent<T>(entries: readonly unknown[], read: (entry: unknown, index: number) => T): T[] {
  const values: T[] = [];
  const errors: string[] = [];
  entries.forEach((entry, index) => {
    try {
      values.push(read(entry, index));
    } catch (error) {
      if (!(error instanceof Malformed)) throw error;
      errors.push(error.message);
    }
  });
  if (errors.length) throw new Malformed(errors.join("; and "));
  return values;
}

function texts(value: unknown, path: string, max = 400): string[] {
  return list(value, path, (entry, at) => text(entry, at, { max }), { max: 200 });
}

function optional<T>(raw: Record<string, unknown>, key: string, read: (value: unknown, path: string) => T, path: string): T | undefined {
  return raw[key] === undefined ? undefined : read(raw[key], `${path}.${key}`);
}

function uniqueIds(entries: readonly { readonly id: string }[], path: string): void {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.id)) fail(path, `names "${entry.id}" twice`);
    seen.add(entry.id);
  }
}

/* An id another record points at: a place, a facet, a prop. No ":" because `design.place:<id>` is an artifact key. */
function id(value: unknown, path: string): string {
  const out = text(value, path, { max: 64 });
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(out)) fail(path, "must be letters, digits, '.', '_' or '-'");
  return out;
}

/**
 * The same readers, for the other planning shapes (`song-notes-types.ts`,
 * `look-types.ts`), so every planning record fails the same way: by path, in
 * one sentence, never by throwing out of its `parse*`.
 */
export const planningReader = Object.freeze({
  fail, guarded, object, text, nullableText, number, share, oneOf, list, independent, texts, optional, uniqueIds, id,
});

const PERSON_WORDS: readonly string[] = VOCABULARY.person.words;

function personWordsIn(value: string): string[] {
  return PERSON_WORDS.filter((word) => new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(value));
}

/* -------------------------------------------------------------------------- *
 * PieceRulesV1 (§6.2): the piece's own law. Piece Law, never Model Law.
 * -------------------------------------------------------------------------- */

export type PlanningHeadTurn = StoryboardPlannedHead;
export const PLANNING_HEAD_TURNS: readonly PlanningHeadTurn[] = [
  "profile-left", "profile-right", "three-quarter-left", "three-quarter-right", "from-behind", "to-camera",
];

export type PlanningShotSizeOrFill = "wide" | "medium" | "close" | "detail" | "fill" | "open" | "overhead";
const SHOT_SIZES_OR_FILL: readonly PlanningShotSizeOrFill[] = ["wide", "medium", "close", "detail", "fill", "open", "overhead"];

export type PieceRuleSource = "artist" | "bible-quote" | "sampler" | "brain";
const PIECE_RULE_SOURCES: readonly PieceRuleSource[] = ["artist", "bible-quote", "sampler", "brain"];

export interface PieceRulesV1 {
  readonly maxPeoplePerShot: number;
  readonly figurelessShare: { readonly min: number; readonly max: number } | null;
  readonly castSizeFloor: "any" | "waist-up" | "mid-thigh";
  readonly facePixelBand?: { readonly minPx: number; readonly maxPx: number };
  readonly headAngles: readonly { readonly turn: PlanningHeadTurn; readonly weight: number }[];
  readonly toCameraShare: number;
  readonly placementMix: { readonly left: number; readonly right: number; readonly centre: number };
  readonly inFrameGazeShare: number;
  readonly actionsAllowed: readonly string[];
  readonly actionsForbidden: readonly string[];
  readonly moodsForbidden: readonly string[];
  readonly imageryForbidden: readonly string[];
  readonly allowLettering: boolean;
  readonly sizeMix?: Readonly<Partial<Record<PlanningShotSizeOrFill, number>>>;
  readonly onePointMaxShare?: number;
  readonly motifMaxShare?: number;
  readonly compositionClusterMaxShare?: number;
  /* V5's two limits; the board checks read them (board-lint `StoryboardBoardLintPieceRules`). */
  readonly placeMaxShare?: number;
  readonly placeMaxConsecutive?: number;
  readonly screenTime?: { readonly cast: number; readonly presence: number; readonly world: number };
  readonly hard: readonly string[];
  readonly source: Readonly<Record<string, PieceRuleSource>>;
}

function readPieceRules(value: unknown, path: string): PieceRulesV1 {
  const raw = object(value, path);
  const figureless = raw.figurelessShare === null ? null : (() => {
    const band = object(raw.figurelessShare, `${path}.figurelessShare`);
    const min = share(band.min, `${path}.figurelessShare.min`);
    const max = share(band.max, `${path}.figurelessShare.max`);
    if (min > max) fail(`${path}.figurelessShare`, "has its minimum above its maximum");
    return { min, max };
  })();
  const facePixelBand = optional(raw, "facePixelBand", (entry, at) => {
    const band = object(entry, at);
    const minPx = number(band.minPx, `${at}.minPx`, { positive: true });
    const maxPx = number(band.maxPx, `${at}.maxPx`, { positive: true });
    if (minPx > maxPx) fail(at, "has its floor above its ceiling");
    return { minPx, maxPx };
  }, path);
  const placement = object(raw.placementMix, `${path}.placementMix`);
  const sizeMix = optional(raw, "sizeMix", (entry, at) => {
    const mix = object(entry, at);
    const out: Partial<Record<PlanningShotSizeOrFill, number>> = {};
    for (const [key, weight] of Object.entries(mix)) out[oneOf(key, `${at} key`, SHOT_SIZES_OR_FILL)] = share(weight, `${at}.${key}`);
    return out;
  }, path);
  const screenTime = optional(raw, "screenTime", (entry, at) => {
    const time = object(entry, at);
    return {
      cast: number(time.cast, `${at}.cast`, { min: 0 }),
      presence: number(time.presence, `${at}.presence`, { min: 0 }),
      world: number(time.world, `${at}.world`, { min: 0 }),
    };
  }, path);
  const source: Record<string, PieceRuleSource> = {};
  for (const [key, origin] of Object.entries(object(raw.source, `${path}.source`))) {
    source[key] = oneOf(origin, `${path}.source.${key}`, PIECE_RULE_SOURCES);
  }
  return {
    maxPeoplePerShot: number(raw.maxPeoplePerShot, `${path}.maxPeoplePerShot`, { integer: true, min: 0, max: 16 }),
    figurelessShare: figureless,
    castSizeFloor: oneOf(raw.castSizeFloor, `${path}.castSizeFloor`, ["any", "waist-up", "mid-thigh"] as const),
    ...(facePixelBand ? { facePixelBand } : {}),
    headAngles: list(raw.headAngles, `${path}.headAngles`, (entry, at) => {
      const angle = object(entry, at);
      return { turn: oneOf(angle.turn, `${at}.turn`, PLANNING_HEAD_TURNS), weight: number(angle.weight, `${at}.weight`, { min: 0 }) };
    }, { max: 12 }),
    toCameraShare: share(raw.toCameraShare, `${path}.toCameraShare`),
    placementMix: {
      left: number(placement.left, `${path}.placementMix.left`, { min: 0 }),
      right: number(placement.right, `${path}.placementMix.right`, { min: 0 }),
      centre: number(placement.centre, `${path}.placementMix.centre`, { min: 0 }),
    },
    inFrameGazeShare: share(raw.inFrameGazeShare, `${path}.inFrameGazeShare`),
    actionsAllowed: texts(raw.actionsAllowed, `${path}.actionsAllowed`),
    actionsForbidden: texts(raw.actionsForbidden, `${path}.actionsForbidden`),
    moodsForbidden: texts(raw.moodsForbidden, `${path}.moodsForbidden`),
    imageryForbidden: texts(raw.imageryForbidden, `${path}.imageryForbidden`),
    allowLettering: typeof raw.allowLettering === "boolean" ? raw.allowLettering : fail(`${path}.allowLettering`, "must be true or false"),
    ...(sizeMix ? { sizeMix } : {}),
    ...(raw.onePointMaxShare !== undefined ? { onePointMaxShare: share(raw.onePointMaxShare, `${path}.onePointMaxShare`) } : {}),
    ...(raw.motifMaxShare !== undefined ? { motifMaxShare: share(raw.motifMaxShare, `${path}.motifMaxShare`) } : {}),
    ...(raw.compositionClusterMaxShare !== undefined
      ? { compositionClusterMaxShare: share(raw.compositionClusterMaxShare, `${path}.compositionClusterMaxShare`) } : {}),
    ...(raw.placeMaxShare !== undefined ? { placeMaxShare: share(raw.placeMaxShare, `${path}.placeMaxShare`) } : {}),
    ...(raw.placeMaxConsecutive !== undefined
      ? { placeMaxConsecutive: number(raw.placeMaxConsecutive, `${path}.placeMaxConsecutive`, { integer: true, min: 1 }) } : {}),
    ...(screenTime ? { screenTime } : {}),
    hard: texts(raw.hard, `${path}.hard`, 16),
    source,
  };
}

export function parsePieceRulesV1(value: unknown): PlanningParse<PieceRulesV1> {
  return guarded("The piece rules", () => readPieceRules(value, "pieceRules"));
}

/* -------------------------------------------------------------------------- *
 * PresenceV1 (§6.2, §7.5): who is in the piece, by form and pronoun.
 * -------------------------------------------------------------------------- */

/**
 * WHAT THE CAST IS, FOR THIS PIECE (the owner, 2026-09-24): cast follows the
 * look. A photoreal look casts the human characters, an anime or cartoon look
 * casts drawn characters, a light-being look casts the wisps. It is chosen per
 * piece, recorded here, and every person the piece casts must share it -- so a
 * photoreal piece cannot quietly cast a drawn reference, whose pixels would be
 * bound as identity into a photograph.
 */
export type PresenceEmbodiment = "human" | "drawn" | "light-being" | "other";
export const PRESENCE_EMBODIMENTS: readonly PresenceEmbodiment[] = ["human", "drawn", "light-being", "other"];

export type PresencePronoun = "he" | "she" | "they" | "it";
export const PRESENCE_PRONOUNS: readonly PresencePronoun[] = ["he", "she", "they", "it"];

export type WardrobeView = "upper" | "full" | "hand" | "back";
export const WARDROBE_VIEWS: readonly WardrobeView[] = ["upper", "full", "hand", "back"];

export type WardrobeOrigin = "artist" | "bible-quote" | "brain-proposal" | "casting-source";

export interface PresenceWardrobeV1 {
  /**
   * The garment sentences for each view, TERMINAL and in the pronoun's voice
   * ("He wears a black denim jacket, open. A thin silver chain hangs at his
   * chest."), composed verbatim as the last sentences of the panel (§8ab: a
   * garment list steals whatever modifier follows it, so nothing follows it).
   * "" means this view composes no wardrobe.
   */
  readonly text: Readonly<Record<WardrobeView, string>>;
  readonly origin: WardrobeOrigin;
  readonly confirmedBy?: "artist" | "vlm-gate-grade";
  readonly confirmedAgainstSha256?: string;
}

export interface PresencePersonV1 {
  readonly characterId: string;
  readonly pronoun: PresencePronoun;
  /** An indefinite noun phrase ("a man", "a small being of light"): the render text says "The man", never the name. */
  readonly form: string;
  readonly wardrobe: PresenceWardrobeV1 | null;
  readonly relativeScale?: string;
  readonly sections?: readonly number[];
  readonly embodiment?: PresenceEmbodiment;
}

export interface PresenceNonPersonV1 {
  /** The bible's name for it. Never composed: a noun-name ("Moth", "Salt") is drawn as the noun. */
  readonly name: string;
  readonly renderedAs: string;
  readonly phrases: readonly string[];
}

export interface PresenceV1 {
  readonly embodiment: PresenceEmbodiment;
  readonly people: readonly PresencePersonV1[];
  readonly nonPerson: readonly PresenceNonPersonV1[];
}

/**
 * Wardrobe that may be composed (D5): the artist's, a bible quote, or confirmed
 * against the ADOPTED reference -- the one whose sha is `currentReferenceSha256`
 * now. A confirmation against an earlier reference is not one: re-adopting the
 * reference changes what the art shows, and text beats image when they
 * disagree. With no current reference given, nothing can be confirmed against
 * it, so only the artist's and the bible's wardrobe composes.
 */
/**
 * The wardrobe view a panel composes. The "hand" view is for a panel of hands:
 * with the person placed in the frame or their head turned they are in shot,
 * and "her bare forearm shows at the wrist" leaves the model to dress her
 * (a T-shirt, twice on 2026-09-25), so their upper wardrobe is composed.
 * The panel composer and the still composer both read it from here.
 */
export function panelWardrobeView<View extends string>(asked: View | "hand", placement: string | null | undefined, head: unknown): View | "hand" | "upper" {
  const inShot = (placement ?? "unset") !== "unset" || (head ?? null) !== null;
  return asked === "hand" && inShot ? "upper" : asked;
}

export function presenceWardrobeConfirmed(
  wardrobe: PresenceWardrobeV1 | null | undefined,
  currentReferenceSha256: string | null = null,
): boolean {
  if (!wardrobe) return false;
  if (wardrobe.origin === "artist" || wardrobe.origin === "bible-quote") return true;
  return wardrobe.confirmedBy !== undefined
    && currentReferenceSha256 !== null
    && wardrobe.confirmedAgainstSha256 === currentReferenceSha256;
}

function readWardrobe(value: unknown, path: string): PresenceWardrobeV1 | null {
  if (value === null) return null;
  const raw = object(value, path);
  const variants = object(raw.text, `${path}.text`);
  const textByView = {} as Record<WardrobeView, string>;
  for (const view of WARDROBE_VIEWS) {
    const sentences = text(variants[view], `${path}.text.${view}`, { allowEmpty: true, max: 600 }).trim();
    if (sentences && !/[.!?]$/.test(sentences)) fail(`${path}.text.${view}`, "must end its last sentence (nothing may follow a garment list, §8ab)");
    textByView[view] = sentences;
  }
  const confirmedBy = raw.confirmedBy === undefined ? undefined : oneOf(raw.confirmedBy, `${path}.confirmedBy`, ["artist", "vlm-gate-grade"] as const);
  const against = raw.confirmedAgainstSha256 === undefined ? undefined : text(raw.confirmedAgainstSha256, `${path}.confirmedAgainstSha256`);
  if (against !== undefined && !/^[0-9a-f]{64}$/.test(against)) fail(`${path}.confirmedAgainstSha256`, "must be a sha256");
  if (confirmedBy !== undefined && against === undefined) {
    fail(`${path}.confirmedAgainstSha256`, "is required with confirmedBy: a confirmation is against one adopted reference (D5)");
  }
  return {
    text: textByView,
    origin: oneOf(raw.origin, `${path}.origin`, ["artist", "bible-quote", "brain-proposal", "casting-source"] as const),
    ...(confirmedBy ? { confirmedBy } : {}),
    ...(against ? { confirmedAgainstSha256: against } : {}),
  };
}

function readPresence(value: unknown, path: string): PresenceV1 {
  const raw = object(value, path);
  const embodiment = oneOf(raw.embodiment, `${path}.embodiment`, PRESENCE_EMBODIMENTS);
  const people = list(raw.people, `${path}.people`, (entry, at) => {
    const person = object(entry, at);
    const form = text(person.form, `${at}.form`, { max: 80 }).trim();
    if (!/^(?:a|an)\s+\S/i.test(form)) fail(`${at}.form`, "must be an indefinite noun phrase such as \"a man\"");
    const own = person.embodiment === undefined ? undefined : oneOf(person.embodiment, `${at}.embodiment`, PRESENCE_EMBODIMENTS);
    if (own && own !== embodiment) {
      fail(`${at}.embodiment`, `is ${own} but this piece casts ${embodiment} characters (cast follows the look)`);
    }
    const sections = optional(person, "sections", (entry2, at2) => list(entry2, at2, (n, p) => number(n, p, { integer: true, min: 0 }), { max: 256 }), at);
    return {
      characterId: text(person.characterId, `${at}.characterId`, { max: 128 }),
      pronoun: oneOf(person.pronoun, `${at}.pronoun`, PRESENCE_PRONOUNS),
      form,
      wardrobe: readWardrobe(person.wardrobe ?? null, `${at}.wardrobe`),
      ...(person.relativeScale !== undefined ? { relativeScale: text(person.relativeScale, `${at}.relativeScale`, { max: 200 }) } : {}),
      ...(sections ? { sections } : {}),
      ...(own ? { embodiment: own } : {}),
    };
  }, { max: 16 });
  const seen = new Set<string>();
  for (const person of people) {
    if (seen.has(person.characterId)) fail(`${path}.people`, `names ${person.characterId} twice`);
    seen.add(person.characterId);
  }
  const nonPerson = list(raw.nonPerson ?? [], `${path}.nonPerson`, (entry, at) => {
    const being = object(entry, at);
    const renderedAs = text(being.renderedAs, `${at}.renderedAs`, { max: 200 });
    const phrases = texts(being.phrases, `${at}.phrases`);
    /* A5: a presence that is not a person must not be described as one, or it is cast as one. */
    const people2 = [renderedAs, ...phrases].flatMap(personWordsIn);
    if (people2.length > 0) fail(`${at}`, `describes a person (${[...new Set(people2)].join(", ")}); a non-person presence is drawn as what it is`);
    return { name: text(being.name, `${at}.name`, { max: 80 }), renderedAs, phrases };
  }, { max: 16 });
  return { embodiment, people, nonPerson };
}

export function parsePresenceV1(value: unknown): PlanningParse<PresenceV1> {
  return guarded("The presence", () => readPresence(value, "presence"));
}

/* -------------------------------------------------------------------------- *
 * PlaceV1 (§6.2, §6.3): a place, whose paragraph is composed VERBATIM.
 * -------------------------------------------------------------------------- */

export const PLACE_SURFACES = ["dry", "wet", "water"] as const;
export type PlaceSurface = (typeof PLACE_SURFACES)[number];

export interface PlaceFacetV1 {
  readonly id: string;
  readonly subject: string;
  readonly paragraph: string;
}

export interface PlaceV1 {
  readonly id: string;
  readonly name: string;
  readonly kind: "built" | "natural" | "abstract";
  /** Target 30-90 words, a REPORT outside it and never a refusal (F13, R13): the approved board's run 32-82. */
  readonly paragraph: string;
  readonly practicalLights: readonly string[];
  readonly furniture: readonly string[];
  readonly timeOfDay: string;
  readonly paletteGroupId: string | null;
  readonly surfaces: readonly PlaceSurface[];
  readonly allowedSections: readonly number[];
  readonly facets: readonly PlaceFacetV1[];
  readonly locationId?: string;
  /**
   * Under open sky ("exterior") or inside walls under a ceiling ("interior"), stated by the place's design (2026-11-19,
   * `film-design-place@5`). It chooses the words its side and reverse views are drawn with (`LOCATION_ANGLE_SETTINGS`):
   * the room wording drew walls into an open meadow. Absent on every place designed before, which reads as interior.
   */
  readonly setting?: "interior" | "exterior";
  /**
   * THE WAYS THROUGH TO ANOTHER PLACE OF THE FILM (`film-design-place@8`, owner decision C, 2026-11-23: "The Director
   * should understand entry and exit transitions, room boundaries"). Each names a piece of this place's own furniture,
   * word for word, that a person goes through into another place of the chosen pitch: the farmhouse's heavy wooden door
   * into the room behind it, and that room's door back out. Nothing else connected two sets, so the blocking could not
   * tie the outside's exit to the inside's entry. Planning only: never composed into a picture's words. Absent on every
   * place designed before.
   */
  readonly passages?: readonly PlacePassageV1[];
}

/** One way from a place into another place of the same film: `through` is one of the place's own furniture, word for word. */
export interface PlacePassageV1 {
  readonly placeId: string;
  readonly through: string;
}
export const PLACE_PASSAGES_MAX = 6;

export const PLACE_PARAGRAPH_MAX_CHARS = 900;

function readPlace(value: unknown, path: string): PlaceV1 {
  const raw = object(value, path);
  const paragraph = text(raw.paragraph, `${path}.paragraph`, { max: PLACE_PARAGRAPH_MAX_CHARS }).trim();
  const kind = oneOf(raw.kind, `${path}.kind`, ["built", "natural", "abstract"] as const);
  const practicalLights = texts(raw.practicalLights, `${path}.practicalLights`, 120).map((entry) => entry.trim());
  const furniture = texts(raw.furniture, `${path}.furniture`, 120).map((entry) => entry.trim());
  /* §6.3: literal anchor wording must occur; sentence capitalization may differ. Authored bytes stay unchanged. */
  const anchorText = paragraph.toLowerCase();
  for (const [label, entries] of [["practicalLights", practicalLights], ["furniture", furniture]] as const) {
    for (const entry of entries) {
      if (!anchorText.includes(entry.toLowerCase())) fail(`${path}.${label}`, `names "${entry}", which the paragraph does not contain`);
    }
  }
  const timeOfDay = text(raw.timeOfDay, `${path}.timeOfDay`, { max: 40 }).trim();
  /* §6.2: practical lights are required for built places at night. The approved water (natural) had none. */
  if (kind === "built" && /\bnight\b/i.test(timeOfDay) && practicalLights.length === 0) {
    fail(`${path}.practicalLights`, "is empty for a built place at night; name the lights that stand in it");
  }
  const facets = list(raw.facets ?? [], `${path}.facets`, (entry, at) => {
    const facet = object(entry, at);
    return {
      id: id(facet.id, `${at}.id`),
      subject: text(facet.subject, `${at}.subject`, { max: 120 }),
      paragraph: text(facet.paragraph, `${at}.paragraph`, { max: PLACE_PARAGRAPH_MAX_CHARS }).trim(),
    };
  }, { max: 24 });
  uniqueIds(facets, `${path}.facets`);
  const surfaces = list(raw.surfaces, `${path}.surfaces`, (entry, at) => oneOf(entry, at, PLACE_SURFACES), { nonEmpty: true, max: PLACE_SURFACES.length });
  const placeId = id(raw.id, `${path}.id`);
  /* A passage goes through this place's own furniture, word for word, into another place: never this one, never twice. */
  const passages = raw.passages === undefined ? undefined : list(raw.passages, `${path}.passages`, (entry, at): PlacePassageV1 => {
    const row = object(entry, at);
    const through = text(row.through, `${at}.through`, { max: 120 }).trim();
    if (!furniture.includes(through)) fail(`${at}.through`, `names "${through}", which is not one of this place's furniture word for word`);
    const to = id(row.placeId, `${at}.placeId`);
    if (to === placeId) fail(`${at}.placeId`, "leads back into this same place; a passage goes into another place");
    return { placeId: to, through };
  }, { max: PLACE_PASSAGES_MAX });
  if (passages && new Set(passages.map((row) => `${row.placeId}\u0000${row.through}`)).size !== passages.length) fail(`${path}.passages`, "names one passage twice");
  return {
    id: placeId,
    name: text(raw.name, `${path}.name`, { max: 80 }),
    kind,
    paragraph,
    practicalLights,
    furniture,
    timeOfDay,
    paletteGroupId: raw.paletteGroupId === null || raw.paletteGroupId === undefined ? null : id(raw.paletteGroupId, `${path}.paletteGroupId`),
    surfaces: [...new Set(surfaces)],
    allowedSections: list(raw.allowedSections ?? [], `${path}.allowedSections`, (n, at) => number(n, at, { integer: true, min: 0 }), { max: 256 }),
    facets,
    ...(raw.locationId !== undefined ? { locationId: text(raw.locationId, `${path}.locationId`, { max: 128 }) } : {}),
    ...(raw.setting !== undefined ? { setting: oneOf(raw.setting, `${path}.setting`, ["interior", "exterior"] as const) } : {}),
    ...(passages !== undefined ? { passages } : {}),
  };
}

export function parsePlaceV1(value: unknown): PlanningParse<PlaceV1> {
  return guarded("The place", () => readPlace(value, "place"));
}

/* -------------------------------------------------------------------------- *
 * PropV1 (§6.2): a recurring object or light, by its one phrase.
 * -------------------------------------------------------------------------- */

export interface PropV1 {
  readonly id: string;
  readonly phrase: string;
  readonly sizeAnchor: string;
  readonly allowedPlaceIds: readonly string[];
  readonly maxShare: number;
  readonly kind: "object" | "light";
  readonly nearHead: "never" | "allowed";
  /**
   * Something a person in the piece carries or wears (a bag, a walking stick), not part of a place. Optional: props
   * planned before 2026-12-07 have no answer, and parse to exactly the object they did. A carried prop the shot's words do
   * not name is composed on its person from film-panel@14 ("She carries a weathered leather satchel."), never as a bare
   * noun sentence, which drew it on a second, invisible carrier (MEASURED_REFERENCE §8ea).
   */
  readonly carried?: boolean;
}

function readProp(value: unknown, path: string): PropV1 {
  const raw = object(value, path);
  return {
    id: id(raw.id, `${path}.id`),
    phrase: text(raw.phrase, `${path}.phrase`, { max: 300 }).trim(),
    sizeAnchor: text(raw.sizeAnchor, `${path}.sizeAnchor`, { allowEmpty: true, max: 120 }),
    allowedPlaceIds: list(raw.allowedPlaceIds, `${path}.allowedPlaceIds`, id, { max: 64 }),
    maxShare: share(raw.maxShare, `${path}.maxShare`),
    kind: oneOf(raw.kind, `${path}.kind`, ["object", "light"] as const),
    nearHead: oneOf(raw.nearHead, `${path}.nearHead`, ["never", "allowed"] as const),
    ...(raw.carried === undefined ? {} : { carried: typeof raw.carried === "boolean" ? raw.carried : fail(`${path}.carried`, "must be true or false") }),
  };
}

export function parsePropV1(value: unknown): PlanningParse<PropV1> {
  return guarded("The prop", () => readProp(value, "prop"));
}

/** The `design.props` artifact: `{ props: PropV1[] }`, the shape `board-lint-context-server` reads. */
export function parseDesignPropsV1(value: unknown): PlanningParse<{ readonly props: readonly PropV1[] }> {
  return guarded("The props", () => {
    const raw = object(value, "design.props");
    const props = list(raw.props, "design.props.props", readProp, { max: 64 });
    uniqueIds(props, "design.props.props");
    return { props };
  });
}

/* -------------------------------------------------------------------------- *
 * CameraDictionaryV1 (§6.2), minimal: named moves, light phrases, angles.
 * -------------------------------------------------------------------------- */

export type PlanningPhraseStatus = "lands" | "observed" | "hypothesis" | "fails";
const PHRASE_STATUSES: readonly PlanningPhraseStatus[] = ["lands", "observed", "hypothesis", "fails"];

export interface CameraDictionaryV1 {
  readonly moves: readonly { readonly id: string; readonly phrase: string; readonly status: PlanningPhraseStatus }[];
  readonly lightPhrases: readonly { readonly id: string; readonly phrase: string }[];
  readonly angles: readonly { readonly id: string; readonly phrase: string; readonly status: PlanningPhraseStatus }[];
}

export function parseCameraDictionaryV1(value: unknown): PlanningParse<CameraDictionaryV1> {
  return guarded("The camera dictionary", () => {
    const raw = object(value, "camera");
    const statused = (entry: unknown, at: string) => {
      const row = object(entry, at);
      return { id: id(row.id, `${at}.id`), phrase: text(row.phrase, `${at}.phrase`, { max: 300 }), status: oneOf(row.status, `${at}.status`, PHRASE_STATUSES) };
    };
    const moves = list(raw.moves, "camera.moves", statused, { max: 64 });
    const angles = list(raw.angles, "camera.angles", statused, { max: 64 });
    const lightPhrases = list(raw.lightPhrases, "camera.lightPhrases", (entry, at) => {
      const row = object(entry, at);
      return { id: id(row.id, `${at}.id`), phrase: text(row.phrase, `${at}.phrase`, { max: 300 }) };
    }, { max: 64 });
    uniqueIds(moves, "camera.moves");
    uniqueIds(angles, "camera.angles");
    uniqueIds(lightPhrases, "camera.lightPhrases");
    return { moves, lightPhrases, angles };
  });
}

/* -------------------------------------------------------------------------- *
 * BeatMapV1 (§6.2): what the world does on each measured layer.
 * -------------------------------------------------------------------------- */

export interface BeatMapV1 {
  readonly rows: readonly {
    readonly layer: string;
    readonly source: "measured" | "tag";
    readonly worldMotion: string;
    readonly placeIds: readonly string[];
  }[];
}

export function parseBeatMapV1(value: unknown): PlanningParse<BeatMapV1> {
  return guarded("The beat map", () => {
    const raw = object(value, "beatMap");
    return {
      rows: list(raw.rows, "beatMap.rows", (entry, at) => {
        const row = object(entry, at);
        return {
          layer: text(row.layer, `${at}.layer`, { max: 40 }),
          source: oneOf(row.source, `${at}.source`, ["measured", "tag"] as const),
          worldMotion: text(row.worldMotion, `${at}.worldMotion`, { max: 400 }),
          placeIds: list(row.placeIds, `${at}.placeIds`, id, { max: 64 }),
        };
      }, { max: 64 }),
    };
  });
}

/* -------------------------------------------------------------------------- *
 * ShotSpecV1 (§7.2): one panel as the shot writer planned it.
 * -------------------------------------------------------------------------- */

export type ShotSpecPresence =
  | { readonly kind: "none" }
  | { readonly kind: "anonymous"; readonly what: string }
  | { readonly kind: "cast"; readonly characterId: string; readonly wardrobe: WardrobeView }
  | { readonly kind: "cast-distant"; readonly characterId: string };

export type ShotSpecFrame =
  | { readonly kind: "size"; readonly size: "wide" | "medium" | "close" | "detail" }
  | { readonly kind: "fill"; readonly subject: string; readonly viewpoint: "above" | "below" | "level" | "side" }
  | { readonly kind: "open"; readonly distance: "extreme-wide" | "wide" | "medium" }
  | { readonly kind: "overhead"; readonly subject: string };

export type ShotSpecPlacement = "left" | "right" | "centre" | "unset";

export interface ShotSpecV1 {
  readonly sectionIndex: number;
  readonly slot: number;
  readonly beat: string;
  readonly placeId: string;
  readonly facetId: string | null;
  readonly presence: ShotSpecPresence;
  readonly frame: ShotSpecFrame;
  readonly placement: ShotSpecPlacement;
  readonly head: PlanningHeadTurn | null;
  /** A furniture or prop noun IN the frame. */
  readonly gazeTarget: string | null;
  readonly action: string | null;
  readonly props: readonly string[];
  /** 20-60 words target; a REPORT outside it (the approved board has 64 and 76). */
  readonly words: string;
  readonly motion: {
    readonly subject: string | null;
    readonly envStems: readonly string[];
    readonly move: string;
    readonly destination: string | null;
  };
  readonly endFraming?: { readonly frame: ShotSpecFrame; readonly words: string };
  /** The lane this shot asks for (`STORYBOARD_PLANNED_LANES`); `directorLaneRefusal` says whether it can have it. */
  readonly lane: StoryboardPlannedLane;
  /**
   * This slot is a LANDING (`StoryboardPlannedLandingV1`, §8bw): the previous
   * slot's picture with ONE change, reached by a bridge from it. Optional on
   * read: absent or null is a slot drawn from its own words.
   */
  readonly landing?: StoryboardPlannedLandingV1 | null;
  /**
   * THE SET PIECE'S EVENT, on its OPENING slot only (the set-piece design,
   * 2026-09-26): what happens, as the edit binds it and the bridge plays it.
   * Code writes the landing (the next slot) from it (`deriveLanding`).
   * Optional on read: absent or null on every other slot.
   */
  readonly event?: ShotSpecEventV1 | null;
}

/**
 * A SET PIECE'S EVENT (the Worlds recipe):
 *
 *   change  "<thing> is now <state>" or "<a thing> now bursts out of <the
 *           thing>": the landing's edit, sized against a named thing, its
 *           light burning inside and what that light falls on;
 *   keeps   every other thing of the opening, which the edit keeps;
 *   motion  50-75 words in time order -- the precursor, the escalation, the
 *           effect reaching the ground, the figure moving only in cloth or
 *           hair -- ending on the landing's state; no camera, speed or music;
 *   after   one line of what keeps moving once it has happened, or null.
 */
export interface ShotSpecEventV1 {
  readonly change: string;
  readonly keeps: readonly string[];
  readonly motion: string;
  readonly after: string | null;
}

function readFrame(value: unknown, path: string): ShotSpecFrame {
  const raw = object(value, path);
  switch (oneOf(raw.kind, `${path}.kind`, ["size", "fill", "open", "overhead"] as const)) {
    case "size":
      return { kind: "size", size: oneOf(raw.size, `${path}.size`, ["wide", "medium", "close", "detail"] as const) };
    case "fill":
      return {
        kind: "fill",
        subject: text(raw.subject, `${path}.subject`, { max: 200 }).trim(),
        viewpoint: oneOf(raw.viewpoint, `${path}.viewpoint`, ["above", "below", "level", "side"] as const),
      };
    case "open":
      return { kind: "open", distance: oneOf(raw.distance, `${path}.distance`, ["extreme-wide", "wide", "medium"] as const) };
    case "overhead":
      return { kind: "overhead", subject: text(raw.subject, `${path}.subject`, { max: 200 }).trim() };
  }
}

function readPresenceChoice(value: unknown, path: string): ShotSpecPresence {
  const raw = object(value, path);
  switch (oneOf(raw.kind, `${path}.kind`, ["none", "anonymous", "cast", "cast-distant"] as const)) {
    case "none":
      return { kind: "none" };
    case "anonymous":
      return { kind: "anonymous", what: text(raw.what, `${path}.what`, { max: 120 }).trim() };
    case "cast":
      return {
        kind: "cast",
        characterId: text(raw.characterId, `${path}.characterId`, { max: 128 }),
        wardrobe: oneOf(raw.wardrobe, `${path}.wardrobe`, WARDROBE_VIEWS),
      };
    case "cast-distant":
      return { kind: "cast-distant", characterId: text(raw.characterId, `${path}.characterId`, { max: 128 }) };
  }
}

/** A set piece's event as the shot writer wrote it: a change, what stays, the bridge's words and what moves after. */
function readEvent(value: unknown, path: string): ShotSpecEventV1 {
  const raw = object(value, path);
  return {
    change: text(raw.change, `${path}.change`, { max: STORYBOARD_LANDING_CHANGE_MAX_CHARS }).trim(),
    keeps: list(raw.keeps, `${path}.keeps`, (entry, at) => text(entry, at, { max: STORYBOARD_LANDING_KEEP_MAX_CHARS }).trim(), { nonEmpty: true, max: STORYBOARD_LANDING_MAX_KEEPS }),
    motion: text(raw.motion, `${path}.motion`, { max: STORYBOARD_EVENT_MAX_CHARS }).trim(),
    after: nullableText(raw.after, `${path}.after`, { max: 300 })?.trim() || null,
  };
}

/** A landing as the shot writer wrote it: one change and at least one thing that stays (`storyboardPlannedLanding`). */
function readLanding(value: unknown, path: string): StoryboardPlannedLandingV1 {
  const raw = object(value, path);
  return {
    change: text(raw.change, `${path}.change`, { max: STORYBOARD_LANDING_CHANGE_MAX_CHARS }),
    keeps: list(raw.keeps, `${path}.keeps`, (entry, at) => text(entry, at, { max: STORYBOARD_LANDING_KEEP_MAX_CHARS }), { nonEmpty: true, max: STORYBOARD_LANDING_MAX_KEEPS }),
  };
}

export type ShotVisualSpecV1 = Omit<ShotSpecV1, "sectionIndex" | "slot" | "beat">;

export type ShotVisualFieldsV1 = Omit<ShotVisualSpecV1, "presence">;

function readShotVisualFields(value: unknown, path: string): ShotVisualFieldsV1 {
  const raw = object(value, path);
  const placement = oneOf(raw.placement, `${path}.placement`, ["left", "right", "centre", "unset"] as const);
  const head = raw.head === null ? null : oneOf(raw.head, `${path}.head`, PLANNING_HEAD_TURNS);
  const gazeTarget = nullableText(raw.gazeTarget, `${path}.gazeTarget`, { max: 120 });
  const motion = object(raw.motion, `${path}.motion`);
  const endFraming = optional(raw, "endFraming", (entry, at) => {
    const end = object(entry, at);
    return { frame: readFrame(end.frame, `${at}.frame`), words: text(end.words, `${at}.words`, { max: STORYBOARD_MAX_SKETCH_PROMPT_CHARS }) };
  }, path);
  const landing = optional(raw, "landing", (entry, at) => (entry === null ? null : readLanding(entry, at)), path);
  const event = optional(raw, "event", (entry, at) => (entry === null ? null : readEvent(entry, at)), path);
  return {
    placeId: id(raw.placeId, `${path}.placeId`),
    facetId: raw.facetId === null ? null : id(raw.facetId, `${path}.facetId`),
    frame: readFrame(raw.frame, `${path}.frame`),
    placement,
    head,
    gazeTarget: gazeTarget?.trim() ?? null,
    action: nullableText(raw.action, `${path}.action`, { max: 200 }),
    props: list(raw.props, `${path}.props`, id, { max: 8 }),
    words: text(raw.words, `${path}.words`, { max: STORYBOARD_MAX_SKETCH_PROMPT_CHARS }).trim(),
    motion: {
      subject: nullableText(motion.subject, `${path}.motion.subject`, { max: 200 }),
      envStems: texts(motion.envStems, `${path}.motion.envStems`, 200),
      move: text(motion.move, `${path}.motion.move`, { allowEmpty: true, max: 400 }),
      destination: nullableText(motion.destination, `${path}.motion.destination`, { max: 200 }),
    },
    ...(endFraming ? { endFraming } : {}),
    lane: oneOf(raw.lane, `${path}.lane`, STORYBOARD_PLANNED_LANES),
    ...(landing !== undefined ? { landing } : {}),
    ...(event !== undefined ? { event } : {}),
  };
}

function readShotVisual(value: unknown, path: string): ShotVisualSpecV1 {
  const raw = object(value, path), presence = readPresenceChoice(raw.presence, `${path}.presence`);
  const visual = readShotVisualFields(value, path);
  if (presence.kind === "none" && (visual.placement !== "unset" || visual.head !== null || visual.gazeTarget !== null)) {
    fail(path, `has nobody in it but declares a placement, a head or a gaze; presence.kind "none" requires placement:"unset", head:null and gazeTarget:null; received placement:${JSON.stringify(visual.placement)}, head:${JSON.stringify(visual.head)} and gazeTarget:${JSON.stringify(visual.gazeTarget)}`);
  }
  const { placeId, facetId, ...rest } = visual;
  return { placeId, facetId, presence, ...rest };
}
/** Picture fields only. Each lane validates its actual presence; no placeholder person is invented. */
export function parseShotVisualFieldsV1(value: unknown): PlanningParse<ShotVisualFieldsV1> {
  return guarded("The visual picture fields", () => readShotVisualFields(value, "shot"));
}

function readShotSpec(value: unknown, path: string): ShotSpecV1 {
  const raw = object(value, path), visual = readShotVisual(value, path);
  return { sectionIndex: number(raw.sectionIndex, `${path}.sectionIndex`, { integer: true, min: 0 }),
    slot: number(raw.slot, `${path}.slot`, { integer: true, min: 0 }),
    beat: text(raw.beat, `${path}.beat`, { max: STORYBOARD_MAX_BEAT_CHARS }).trim(), ...visual };
}
/** Shared picture declaration without fabricating a music section or clock. */
export function parseShotVisualSpecV1(value: unknown): PlanningParse<ShotVisualSpecV1> {
  return guarded("The visual Shot Spec", () => readShotVisual(value, "shot"));
}

export function parseShotSpecV1(value: unknown): PlanningParse<ShotSpecV1> {
  return guarded("The Shot Spec", () => readShotSpec(value, "shot"));
}

/*
 * THE LANE AS THE BRAIN SPELLS IT. The prompts that offer the lanes say them in
 * prose -- "slow motion" with a space, "Its treatment: cuts.", "a hard cut" --
 * and one slot or one section spelling its lane that way used to refuse the
 * whole answer, every other slot with it (review 2026-09-25). The same spellings
 * of the same lane are read as it; any other word is none of the lanes, planned
 * as a cut and said by the caller, the way a misplaced place or prop is. The
 * STORED enum stays strict (`readShotSpec`, `parseSectionPlanV1`).
 */
const PLANNED_LANE_SPELLINGS: Readonly<Record<string, StoryboardPlannedLane>> = Object.freeze({
  "i2v": "i2v",
  "cut": "i2v",
  "cuts": "i2v",
  "hard-cut": "i2v",
  "a-hard-cut": "i2v",
  "bridge": "bridge",
  "bridges": "bridge",
  "slow-motion": "slow-motion",
  "slowmotion": "slow-motion",
  "slow-mo": "slow-motion",
  "slowmo": "slow-motion",
  "slo-mo": "slow-motion",
  "speed": "slow-motion",
  "cinemagraph": "cinemagraph",
});

/**
 * A lane the brain wrote, read: `lane` is the lane it names (absent is the
 * cut), and `known` is false when the word is none of them (the caller plans
 * it as a cut and says so).
 */
export function readPlannedLaneSpelling(value: unknown): { readonly lane: StoryboardPlannedLane; readonly known: boolean } {
  if (value === undefined || value === null) return { lane: "i2v", known: true };
  if (typeof value !== "string") return { lane: "i2v", known: false };
  const spelled = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
  const lane = Object.hasOwn(PLANNED_LANE_SPELLINGS, spelled) ? PLANNED_LANE_SPELLINGS[spelled] : undefined;
  return lane ? { lane, known: true } : { lane: "i2v", known: false };
}

/* -------------------------------------------------------------------------- *
 * SectionPlanV1 (§7.1, §5.7): the song's sections, each cut into slots in bars.
 * -------------------------------------------------------------------------- */

export interface SectionPlanSlotV1 {
  readonly bars: number;
  /** This slot's hold crosses its section boundary on purpose (T4, Q2). */
  readonly bridgesBoundary?: boolean;
}

export interface SectionPlanSectionV1 {
  /** 0-based, the position in `sections`; arcs and labels key on it (T8). */
  readonly sectionIndex: number;
  /** The board's scene band this section becomes. */
  readonly sceneNumber: number;
  readonly name: string;
  readonly startSeconds: number;
  readonly bars: number;
  readonly barSeconds: number;
  readonly slots: readonly SectionPlanSlotV1[];
  readonly arc?: string | null;
  /*
   * WHAT THE DIRECTOR INTENDS FOR THE SECTION (design §7.1, S18): written by
   * the section-plan pass, absent on a plan cut from the reading alone. The
   * slots above are CODE's (`partition-bars.ts`); these are the brain's.
   */
  /** The places (their `design.place` keys) this section's shots are set in. */
  readonly placeIds?: readonly string[];
  /** Facets of those places the section may use, as `<placeId>.<facetId>`. */
  readonly facetIds?: readonly string[];
  /** The pacing class the section's cuts are drawn from (§5.7). */
  readonly energyRole?: PacingClass;
  /**
   * THE SECTION'S TREATMENT (§7.7): "slow-motion" (its hits are fast actions
   * in slow motion) or "i2v" (it cuts). Read by the shot writer; what each
   * shot renders on is that shot's own lane, which the build settles through
   * `directorLaneRefusal` (`director-motion.ts`). A cinemagraph is recorded
   * and never rendered until H17 is measured. "bridge" is still READ (a plan
   * written before set pieces) and no longer planned: §8bw measured a bridge
   * between two separately drawn pictures as a cut or a dissolve, and a
   * section's bridge is now its set piece.
   */
  readonly lane?: ShotSpecV1["lane"];
  /**
   * THE SECTION'S SET PIECE (the set-piece design, 2026-09-26), or null: ONE
   * event rendered as an opening still, a klein edit of it (the landing) and
   * an 8 s bridge between them. The brain names it; CODE reserves its two
   * slots (`partitionBars`: the bridge's hold nearest 8 s, then the landing)
   * and writes `slot`. Optional on read: a plan written before it has none.
   */
  readonly setPiece?: SectionSetPieceV1 | null;
  /** The measured layers playing in the section (from the reading): what the environment moves to. */
  readonly layers?: readonly string[];
  /** One sentence: what this section is for in the film. Read by the shot writer, never composed. */
  readonly intent?: string;
  /**
   * WHAT A CHANGING PROP LOOKS LIKE IN THIS SECTION (2026-09-25). A prop has one
   * fixed phrase, and the composer wrote it into every panel that declared it,
   * so the clay of Love Has a Shape was "a lump of malleable earth" in 70 of 81
   * panels and never became the vessel its section plan was about. A state
   * here is composed in place of that phrase for this section's panels.
   */
  readonly propStates?: readonly SectionPropStateV1[];
}

/** "headline": a peak's event, the film's big moments; "small": a quiet section's precursor, a faint glow gathering. */
export type SectionSetPieceScale = "headline" | "small";
export const SECTION_SET_PIECE_SCALES: readonly SectionSetPieceScale[] = ["headline", "small"];

/** The recipe's eight kinds of event (`PITCH_SET_PIECE_KINDS`), each one that ADDS. */
export const SECTION_SET_PIECE_KINDS = ["gather", "burst", "rise", "ignite", "transform", "leave", "reframe", "return"] as const;
export type SectionSetPieceKind = (typeof SECTION_SET_PIECE_KINDS)[number];

export interface SectionSetPieceV1 {
  /** What the card calls it. Never drawn. */
  readonly name: string;
  readonly kind: SectionSetPieceKind;
  /** One of the section's places (`placeIds`). */
  readonly placeId: string;
  /** A facet of that place, or null for its main view. */
  readonly facetId: string | null;
  readonly scale: SectionSetPieceScale;
  /** One sentence of what happens: read by the shot writer, NEVER drawn. */
  readonly idea: string;
  /** The opening's slot, code-assigned; the landing is the slot after it. */
  readonly slot: number;
}

export interface SectionPropStateV1 {
  /** A prop of the design (`design.props`). */
  readonly propId: string;
  /** A concrete noun phrase for what it looks like now: "a squat centred cone of wet clay". */
  readonly state: string;
}

/**
 * The `plan.sections` artifact. `sceneNumber`, `slots`, `bars` and `barSeconds`
 * per section are what `board-lint-context-server` reads for T2 and T4.
 */
export interface SectionPlanV1 {
  readonly version: 1;
  readonly sections: readonly SectionPlanSectionV1[];
  /**
   * The run seed every choice downstream of this plan repeats from: the slot
   * lengths code sampled, each wording the composer picks, each panel's sketch
   * seed. Recorded so a run can be repeated exactly (design §4.5, §7.3).
   */
  readonly runSeed?: number;
  /**
   * The one prop whose form carries the film's story, changing section by
   * section (the clay becoming a vessel), or null when the piece has none.
   * Absent on a plan written before it existed.
   */
  readonly storyObject?: string | null;
}

/* Slots must add up to their section to well under a frame (1e-6 bars is ~1 microsecond at 175 BPM). */
const BAR_SUM_EPSILON = 1e-6;

function readSectionPlan(value: unknown, path: string): SectionPlanV1 {
  const raw = object(value, path);
  if (raw.version !== 1) fail(`${path}.version`, "must be 1");
  const sections = list(raw.sections, `${path}.sections`, (entry, at) => {
    const section = object(entry, at);
    const bars = number(section.bars, `${at}.bars`, { positive: true, max: 4096 });
    const barSeconds = number(section.barSeconds, `${at}.barSeconds`, { positive: true, max: 60 });
    const slots = list(section.slots, `${at}.slots`, (slot, slotAt) => {
      const row = object(slot, slotAt);
      const slotBars = number(row.bars, `${slotAt}.bars`, { positive: true });
      const seconds = slotBars * barSeconds;
      /* T5 at plan time: a slot no take can render is not a plan. */
      if (seconds < STORYBOARD_MIN_HOLD_SECONDS || seconds > LTX25_MEASURED_SAFE_SECONDS) {
        fail(`${slotAt}.bars`, `holds ${seconds.toFixed(3)} s; a shot lasts ${STORYBOARD_MIN_HOLD_SECONDS} to ${LTX25_MEASURED_SAFE_SECONDS} s (T5)`);
      }
      if (row.bridgesBoundary !== undefined && typeof row.bridgesBoundary !== "boolean") fail(`${slotAt}.bridgesBoundary`, "must be true or false");
      return { bars: slotBars, ...(row.bridgesBoundary === true ? { bridgesBoundary: true } : {}) };
    }, { nonEmpty: true, max: 64 });
    const sum = slots.reduce((total, slot) => total + slot.bars, 0);
    if (Math.abs(sum - bars) > BAR_SUM_EPSILON) fail(`${at}.slots`, `add up to ${sum} bars; the section is ${bars} (T4)`);
    return {
      sectionIndex: number(section.sectionIndex, `${at}.sectionIndex`, { integer: true, min: 0 }),
      sceneNumber: number(section.sceneNumber, `${at}.sceneNumber`, { integer: true, min: 1 }),
      name: text(section.name, `${at}.name`, { max: 120 }),
      startSeconds: number(section.startSeconds, `${at}.startSeconds`, { min: 0 }),
      bars,
      barSeconds,
      slots,
      ...(section.arc !== undefined ? { arc: nullableText(section.arc, `${at}.arc`, { max: 200 }) } : {}),
      ...(section.placeIds !== undefined ? { placeIds: list(section.placeIds, `${at}.placeIds`, id, { max: 16 }) } : {}),
      ...(section.facetIds !== undefined
        ? {
          facetIds: list(section.facetIds, `${at}.facetIds`, (entry, facetAt) => {
            const facet = text(entry, facetAt, { max: 130 });
            if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.[A-Za-z0-9][A-Za-z0-9._-]*$/.test(facet)) fail(facetAt, "must be <placeId>.<facetId>");
            return facet;
          }, { max: 32 }),
        }
        : {}),
      ...(section.energyRole !== undefined ? { energyRole: oneOf(section.energyRole, `${at}.energyRole`, PACING_CLASSES) } : {}),
      ...(section.lane !== undefined ? { lane: oneOf(section.lane, `${at}.lane`, STORYBOARD_PLANNED_LANES) } : {}),
      ...(section.layers !== undefined ? { layers: texts(section.layers, `${at}.layers`, 40) } : {}),
      ...(section.intent !== undefined ? { intent: text(section.intent, `${at}.intent`, { max: 400 }).trim() } : {}),
      ...(section.propStates !== undefined
        ? {
          propStates: list(section.propStates, `${at}.propStates`, (entry, stateAt) => {
            const row = object(entry, stateAt);
            return { propId: id(row.propId, `${stateAt}.propId`), state: text(row.state, `${stateAt}.state`, { max: 200 }).trim() };
          }, { max: 8 }),
        }
        : {}),
      ...(section.setPiece !== undefined ? { setPiece: readSectionSetPiece(section.setPiece, `${at}.setPiece`, slots.length) } : {}),
    };
  }, { nonEmpty: true, max: 256 });
  sections.forEach((section, index) => {
    const piece = section.setPiece;
    if (!piece) return;
    /* The set piece happens in one of the section's places, in one of their facets. */
    if (section.placeIds && !section.placeIds.includes(piece.placeId)) {
      fail(`${path}.sections[${index}].setPiece.placeId`, `is "${piece.placeId}", not one of the section's places (${section.placeIds.join(", ")})`);
    }
    if (piece.facetId !== null && section.facetIds && !section.facetIds.includes(`${piece.placeId}.${piece.facetId}`)) {
      fail(`${path}.sections[${index}].setPiece.facetId`, `is "${piece.facetId}", not one of the section's facets of ${piece.placeId}`);
    }
  });
  sections.forEach((section, index) => {
    if (section.sectionIndex !== index) fail(`${path}.sections[${index}].sectionIndex`, `must be ${index}, its position`);
  });
  const scenes = new Set<number>();
  for (const section of sections) {
    if (scenes.has(section.sceneNumber)) fail(`${path}.sections`, `use scene ${section.sceneNumber} twice`);
    scenes.add(section.sceneNumber);
  }
  const runSeed = raw.runSeed === undefined ? undefined : number(raw.runSeed, `${path}.runSeed`, { integer: true, min: 0, max: 2 ** 31 - 1 });
  const storyObject = raw.storyObject === undefined ? undefined : raw.storyObject === null ? null : id(raw.storyObject, `${path}.storyObject`);
  return {
    version: 1,
    sections,
    ...(runSeed !== undefined ? { runSeed } : {}),
    ...(storyObject !== undefined ? { storyObject } : {}),
  };
}

/** A section's set piece; its opening and landing are two slots of the section (`slot` and the slot after it). */
function readSectionSetPiece(value: unknown, path: string, slots: number): SectionSetPieceV1 | null {
  if (value === null) return null;
  const raw = object(value, path);
  const slot = number(raw.slot, `${path}.slot`, { integer: true, min: 0 });
  if (slot + 1 >= slots) fail(`${path}.slot`, `is ${slot}; its landing needs slot ${slot + 1}, and the section has ${slots} slot${slots === 1 ? "" : "s"}`);
  return {
    name: text(raw.name, `${path}.name`, { max: 80 }).trim(),
    kind: oneOf(raw.kind, `${path}.kind`, SECTION_SET_PIECE_KINDS),
    placeId: id(raw.placeId, `${path}.placeId`),
    facetId: raw.facetId === null || raw.facetId === undefined ? null : id(raw.facetId, `${path}.facetId`),
    scale: oneOf(raw.scale, `${path}.scale`, SECTION_SET_PIECE_SCALES),
    idea: text(raw.idea, `${path}.idea`, { max: 400 }).trim(),
    slot,
  };
}

export function parseSectionPlanV1(value: unknown): PlanningParse<SectionPlanV1> {
  return guarded("The section plan", () => readSectionPlan(value, "sectionPlan"));
}

/** The reading's sections, as far as a section plan needs them (`EffectiveSongReading` from `song-reading.ts`). */
export interface SectionPlanReading {
  readonly barSeconds: number;
  readonly sections: readonly {
    readonly index: number;
    readonly start: number;
    readonly bars: number;
    readonly label: string | null;
    readonly suggestedLabel: string | null;
  }[];
}

/**
 * A section plan cut from the song reading: one section per effective section,
 * in order, scene numbers 1..N, bar length and boundaries as measured (or as
 * the artist corrected them), and the slots the pacing chose for each. The
 * result goes through the same reader as a stored plan, so a slot list that
 * does not add up, or a slot no take can render, is refused here too.
 */
export function sectionPlanFromReading(
  reading: SectionPlanReading,
  slotBars: readonly (readonly (number | SectionPlanSlotV1)[])[],
): PlanningParse<SectionPlanV1> {
  if (slotBars.length !== reading.sections.length) {
    return { ok: false, error: `The section plan: the reading has ${reading.sections.length} sections and ${slotBars.length} slot lists were given.` };
  }
  return parseSectionPlanV1({
    version: 1,
    sections: reading.sections.map((section, index) => ({
      sectionIndex: index,
      sceneNumber: index + 1,
      name: section.label ?? section.suggestedLabel ?? `Section ${index + 1}`,
      startSeconds: section.start,
      bars: section.bars,
      barSeconds: reading.barSeconds,
      slots: slotBars[index].map((slot) => (typeof slot === "number" ? { bars: slot } : slot)),
    })),
  });
}

/* -------------------------------------------------------------------------- *
 * DesignStyleV1: the look card's piece-wide fields (§4, §6.4).
 * -------------------------------------------------------------------------- */

export interface PaletteGroupV1 {
  readonly id: string;
  /** Named colours ("violet", "cyan", "warm gold"): what S6 intersects across groups. */
  readonly names: readonly string[];
  /** The group's colours as one phrase ("cold dawn greys and one ember of amber"), composed into its finish. */
  readonly groupPhrase?: string;
  /**
   * THE STILL LAYER'S FINISH for every panel in this group (§4.2 "the finish
   * is compiled", §6.3): one sentence, 20-60 words, one medium, no brand, no
   * quality token, no hex, no surface treatment unless every place in the
   * group is wet. Scoped to the group, never the piece (Q9).
   */
  readonly finishSentence?: string;
}

/**
 * The sketch idiom the look chose, mapped onto the sketch settings that
 * exist (`storyboard-board-types`): projected onto the board on accept.
 */
export interface DesignStyleSketchV1 {
  readonly medium: StoryboardSketchMedium;
  readonly engine: StoryboardSketchEngine;
  readonly fidelity: StoryboardSketchFidelity;
  readonly figures: StoryboardSketchFigures;
}

/** Pacing grammar (§5.7), Piece Law: how many bars a cut holds in each class of section. */
export type PacingClass = "sparse" | "build" | "full" | "stop";
export const PACING_CLASSES: readonly PacingClass[] = ["sparse", "build", "full", "stop"];

export interface PacingV1 {
  readonly byClass: Readonly<Record<PacingClass, { readonly barsPerCut: readonly number[]; readonly weights: readonly number[] }>>;
  readonly withinSection: "uniform" | "alternate" | "brain";
  readonly crossBoundary: boolean;
}

/**
 * The `design.style` artifact: what the contract is DERIVED from (§6.4), plus
 * the palette groups and piece rules the board checks read.
 */
export interface DesignStyleV1 {
  /** The piece world sentence (`contract.world`). */
  readonly world: string;
  /** The tonal light law (`contract.light`): drawable as light and dark, S12-clean. */
  readonly lightLaw: string;
  /** Piece-wide grade words (`contract.filmLook`); any hue here must be in every group. */
  readonly grade: string;
  /** The medium's format tags (`contract.tags`); never reach a sketch. */
  readonly formatTags: string;
  /** The idiom's derived treatment (`contract.styleTags`), or "". */
  readonly treatment: string;
  readonly paletteGroups: readonly PaletteGroupV1[];
  readonly pieceRules: PieceRulesV1 | null;
  /** The style lock's name ("Tidewater gouache"): what the artist calls the look. */
  readonly styleName?: string;
  /** The sketch settings the look chose (§4.2 axis 3). */
  readonly sketch?: DesignStyleSketchV1;
  /** The pacing grammar (§5.7), Piece Law; `pieceRules.source.pacing` says who set it. */
  readonly pacing?: PacingV1;
  /**
   * THE LIGHT ARC (the wow lab, 2026-09-25): the light the film starts with,
   * what each of the pitch's set pieces adds to the world, and the light that
   * arrives at the harmonic turn. Read by the passes that plan sections and
   * shots; NEVER composed into every panel -- `lightLaw` is the tonal range
   * the contract composes (2026-09-25: a light source composed into every
   * panel drew that source into every panel). Optional on read: a style
   * written before it has none.
   */
  readonly lightArc?: DesignStyleLightArcV1;
}

export interface DesignStyleLightArcV1 {
  readonly start: string;
  readonly setPieces: readonly { readonly name: string; readonly adds: string }[];
  readonly turn: string;
}

const SKETCH_MEDIA_IDS = STORYBOARD_SKETCH_MEDIA.map((entry) => entry.id);
const SKETCH_ENGINE_IDS = STORYBOARD_SKETCH_ENGINES.map((entry) => entry.id);
const SKETCH_FIDELITY_IDS = STORYBOARD_SKETCH_FIDELITIES.map((entry) => entry.id);
const SKETCH_FIGURE_IDS = STORYBOARD_SKETCH_FIGURES.map((entry) => entry.id);

function readPacing(value: unknown, path: string): PacingV1 {
  const raw = object(value, path);
  const byClassRaw = object(raw.byClass, `${path}.byClass`);
  const byClass = {} as Record<PacingClass, { barsPerCut: number[]; weights: number[] }>;
  for (const kind of PACING_CLASSES) {
    const row = object(byClassRaw[kind], `${path}.byClass.${kind}`);
    const barsPerCut = list(row.barsPerCut, `${path}.byClass.${kind}.barsPerCut`, (n, at) => number(n, at, { positive: true, max: 64 }), { nonEmpty: true, max: 12 });
    const weights = list(row.weights, `${path}.byClass.${kind}.weights`, (n, at) => number(n, at, { min: 0 }), { nonEmpty: true, max: 12 });
    if (weights.length !== barsPerCut.length) fail(`${path}.byClass.${kind}.weights`, `holds ${weights.length} weights for ${barsPerCut.length} cut lengths`);
    if (!weights.some((weight) => weight > 0)) fail(`${path}.byClass.${kind}.weights`, "must give some cut length a weight");
    byClass[kind] = { barsPerCut, weights };
  }
  return {
    byClass,
    withinSection: oneOf(raw.withinSection, `${path}.withinSection`, ["uniform", "alternate", "brain"] as const),
    crossBoundary: typeof raw.crossBoundary === "boolean" ? raw.crossBoundary : fail(`${path}.crossBoundary`, "must be true or false"),
  };
}

export function parseDesignStyleV1(value: unknown): PlanningParse<DesignStyleV1> {
  return guarded("The style", () => {
    const raw = object(value, "style");
    const paletteGroups = list(raw.paletteGroups, "style.paletteGroups", (entry, at) => {
      const group = object(entry, at);
      return {
        id: id(group.id, `${at}.id`),
        names: texts(group.names, `${at}.names`, 60),
        ...(group.groupPhrase !== undefined ? { groupPhrase: text(group.groupPhrase, `${at}.groupPhrase`, { max: 300 }).trim() } : {}),
        /* Composed by code since design-style@2 (`pitchFinishSentence`); empty on a photograph's style accepted before 2026-09-26. */
        ...(group.finishSentence !== undefined ? { finishSentence: text(group.finishSentence, `${at}.finishSentence`, { allowEmpty: true, max: 600 }).trim() } : {}),
      };
    }, { nonEmpty: true, max: 16 });
    uniqueIds(paletteGroups, "style.paletteGroups");
    const field = (key: string) => text(raw[key] ?? "", `style.${key}`, { allowEmpty: true, max: 1000 }).trim();
    const sketch = optional(raw, "sketch", (entry, at) => {
      const row = object(entry, at);
      return {
        medium: oneOf(row.medium, `${at}.medium`, SKETCH_MEDIA_IDS),
        engine: oneOf(row.engine, `${at}.engine`, SKETCH_ENGINE_IDS),
        fidelity: oneOf(row.fidelity, `${at}.fidelity`, SKETCH_FIDELITY_IDS),
        figures: oneOf(row.figures, `${at}.figures`, SKETCH_FIGURE_IDS),
      };
    }, "style");
    const pacing = optional(raw, "pacing", readPacing, "style");
    const lightArc = raw.lightArc === undefined || raw.lightArc === null ? undefined : (() => {
      const arc = object(raw.lightArc, "style.lightArc");
      return {
        start: text(arc.start ?? "", "style.lightArc.start", { allowEmpty: true, max: 400 }).trim(),
        setPieces: list(arc.setPieces ?? [], "style.lightArc.setPieces", (entry, at) => {
          const row = object(entry, at);
          return { name: text(row.name, `${at}.name`, { max: 80 }).trim(), adds: text(row.adds, `${at}.adds`, { max: 400 }).trim() };
        }, { max: 8 }),
        turn: text(arc.turn ?? "", "style.lightArc.turn", { allowEmpty: true, max: 400 }).trim(),
      };
    })();
    return {
      world: field("world"),
      lightLaw: field("lightLaw"),
      grade: field("grade"),
      formatTags: field("formatTags"),
      treatment: field("treatment"),
      paletteGroups,
      pieceRules: raw.pieceRules === null || raw.pieceRules === undefined ? null : readPieceRules(raw.pieceRules, "style.pieceRules"),
      ...(raw.styleName !== undefined ? { styleName: text(raw.styleName, "style.styleName", { max: 120 }).trim() } : {}),
      ...(sketch ? { sketch } : {}),
      ...(pacing ? { pacing } : {}),
      ...(lightArc ? { lightArc } : {}),
    };
  });
}
