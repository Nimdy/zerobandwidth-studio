import { stillCompositionLine } from "./artist-still-direction";
import {
  STORYBOARD_SKETCH_FIDELITIES,
  STORYBOARD_SKETCH_FIGURES,
  storyboardPanelRaster,
  storyboardSketchMediumClause,
  type StoryboardPlannedHead,
  type StoryboardSketchFidelity,
  type StoryboardSketchFigures,
  type StoryboardSketchMedium,
  type StoryboardSubjectPlacement,
} from "./storyboard-board-types";

/**
 * A FILM BOARD'S SKETCH IS THE PLAN, DRAWN IN PENCIL OVER THE PLACE'S OWN PICTURE (owner, 2026-11-22: "where is the
 * sketch ... there should have been a drawn sketch"; issue #255, 110 Lab renders on Four Seasons take 7, 2026-11-22).
 *
 * Four Seasons take 7's board drew nothing, and the words its sketch composer would have used drew PHOTOGRAPHS, 5 of 5:
 * the style contract's film treatment ("The visual treatment follows a steady, observational rhythm, ...") filled the
 * medium slot (`storyboardStyleSketchClause`), so no drawing medium was ever asked for. And the words carried the place's
 * paragraph, which rebuilt the place (§8cv): shot 12's jetty came back a boardwalk.
 *
 * What drew a sketch, 110 Lab renders on take 7: a one-reference klein edit of the place's picture
 * (`flux2-klein-base-4b-edit`, the picture as Image 1) with three paragraphs of words: the still's place line, a sentence
 * of the plan (who by kind, where they stand by the place's own furniture names, which way they face, how big), and the
 * board's drawing medium clause. It kept the real place in graphite and put a small figure where the words said: at the
 * door 2 of 2 on shot 1, and on the dirt path on shot 12.
 *
 * WHAT THIS DOES NOT DO. The still does not read the sketch: fed in as Image 1 the place was lost 21 of 21 times, and as
 * a third reference it moved her nowhere. A Film still stays drafted from the place picture, and the sketch is the plan
 * the artist reads on the Board. Nothing checks the still against it, so nothing here says it does (`FILM_SKETCH_PLAN_LINE`).
 *
 * Limits, measured: closer framings lost the place whenever the words asked for a closer VIEW ("Show the same place from
 * much closer…", "The view is so close that…"); a medium's "fills the frame from the waist up" kept the place and drew
 * her smaller than asked. So the size sentence here says only how much of the person the frame holds, never a closer
 * view. A close shot ("from the shoulders up") was not measured on this lane before @1 shipped; on take 7's live board it
 * was not drawn either (`closeOrMediumSizeSentence`), so the panel says so beside the sketch (`filmSketchPlannedSizeLine`).
 * There is no identity reference in a sketch, so a person is named by kind ("A woman"), never by name or trigger (§8bz).
 *
 * VERSIONED like the Film composer (`film-panel@N`): the version is recorded in every sketch's source snapshot, a new
 * rule gets a new version, and a sketch drawn under an earlier one reads as it was recorded. The facts carry the
 * version, and the words are composed under the facts' own version (`composeFilmSketchComposition`), so an @1 snapshot,
 * claim, adoption or receipt recomposes @1's words byte for byte. The recipe (`storyboard-panel-sketch-film`, version
 * "1") keeps its id and version: its snapshot shape is unchanged and already names the composer. A sketch drawn under
 * an earlier version reads stale once the panel would be drawn under a later one, because the version is inside its
 * sha, so the Board offers to draw it again under the current rules.
 *
 *   @1  (2026-11-22, #255) the words above.
 *   @2  (2026-11-22, #255, Lab rounds 4-6) a named stand writes no frame position (`framePositionLeftToTheStand`); a
 *       single person's close from behind is framed first, "A close view of a woman's head and shoulders, filling the
 *       frame. She stands at …, seen from behind …" (`filmSketchFramingFirst`, 14 of 18 cells); every other close or
 *       medium keeps its size sentence (`closeOrMediumSizeSentence`), which the sketch does not draw, so the panel says
 *       so beside it (`filmSketchPlannedSizeLine`).
 */
export const FILM_SKETCH_COMPOSER_VERSIONS = ["film-sketch@1", "film-sketch@2"] as const;
export type FilmSketchComposerVersion = (typeof FILM_SKETCH_COMPOSER_VERSIONS)[number];
export const FILM_SKETCH_COMPOSER_VERSION: FilmSketchComposerVersion = "film-sketch@2";
const versionAt = (version: FilmSketchComposerVersion): number => FILM_SKETCH_COMPOSER_VERSIONS.indexOf(version);

/** The sizes a Film sketch's plan sentence knows: `plan.frame` of kind size, or the panel's own shot size. */
export type FilmSketchSize = "wide" | "medium" | "close" | "detail";

/**
 * HOW LONG ONE SKETCH OVER THE PLACE'S PICTURE TAKES, for the Board's estimate: three Lab runs of
 * `flux2-klein-base-4b-edit` at 1920x1088 on the DGX Spark, 2026-11-22 (runs 97659868, 78d5a7cf and c335ca73), took
 * 79.3 to 79.6 s from start to finish, each including the Lab's model load. The quick sketch's 8.1 s would promise a
 * Film board in a tenth of its time.
 */
export const FILM_PLACE_SKETCH_SECONDS_PER_PANEL = 80;

/** The one honest line wherever a Film panel's sketch shows: what the sketch is, and what it is not. */
export const FILM_SKETCH_PLAN_LINE = "The still is drafted from the place picture; this sketch is the plan.";

export type FilmSketchPronoun = "he" | "she" | "they" | "it";

/** One person in frame as the shot opens: by kind, with where the plan stands them and what they face. */
export interface FilmSketchPersonV1 {
  /** By kind, never a name: the accepted presence's form ("a woman"), or an anonymous figure's own words. */
  readonly form: string;
  readonly pronoun: FilmSketchPronoun;
  /** The piece of the place's furniture they stand at as the shot opens, as the blocking names it; null when unknown. */
  readonly stand: string | null;
  /** The piece of furniture they face or look toward as the shot opens; null when none. */
  readonly toward: string | null;
}

/** The place's kept picture, by its exact bytes: the very Image 1 the shot's still is drafted from. */
export interface FilmSketchPlaceV1 {
  readonly locationId: string;
  readonly sha256: string;
  readonly byteLength: number;
  /** png, jpg, jpeg or webp: the bytes' own extension, which the Run input keeps. */
  readonly extension: string;
}

/**
 * WHAT A FILM PANEL'S SKETCH IS DRAWN FROM BEYOND THE PANEL ITSELF, resolved on the server from the accepted plan and the
 * project's frozen place picture (`film-board-sketch-server`). With a place picture the sketch edits it ("place"); with
 * none it is drawn from the panel's words, in the board's drawing medium ("words"), and carries no people, because the
 * words already say who is there.
 */
export interface FilmPanelSketchFactsV1 {
  readonly composer: FilmSketchComposerVersion;
  readonly place: FilmSketchPlaceV1 | null;
  readonly people: readonly FilmSketchPersonV1[];
}

const SHA256 = /^[0-9a-f]{64}$/;
const EXTENSION = /^(?:png|jpg|jpeg|webp)$/;
const PRONOUNS: readonly FilmSketchPronoun[] = ["he", "she", "they", "it"];
const MAX_PEOPLE = 8;
const MAX_PHRASE = 120;

function exactKeys(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  return Object.keys(row).length === keys.length && keys.every((key) => Object.hasOwn(row, key)) ? row : null;
}
const phrase = (value: unknown): value is string => typeof value === "string" && !!value.trim() && value.length <= MAX_PHRASE;

/** A recorded set of facts, read strictly (exact keys, bounded), or null. Never throws; client-safe. */
export function parseFilmPanelSketchFacts(value: unknown): FilmPanelSketchFactsV1 | null {
  const row = exactKeys(value, ["composer", "place", "people"]);
  if (!row || !FILM_SKETCH_COMPOSER_VERSIONS.includes(row.composer as FilmSketchComposerVersion)) return null;
  let place: FilmSketchPlaceV1 | null = null;
  if (row.place !== null) {
    const p = exactKeys(row.place, ["locationId", "sha256", "byteLength", "extension"]);
    if (!p || !phrase(p.locationId) || typeof p.sha256 !== "string" || !SHA256.test(p.sha256)
      || !Number.isSafeInteger(p.byteLength) || (p.byteLength as number) <= 0
      || typeof p.extension !== "string" || !EXTENSION.test(p.extension)) return null;
    place = { locationId: p.locationId, sha256: p.sha256, byteLength: p.byteLength as number, extension: p.extension };
  }
  if (!Array.isArray(row.people) || row.people.length > MAX_PEOPLE) return null;
  const people: FilmSketchPersonV1[] = [];
  for (const entry of row.people) {
    const person = exactKeys(entry, ["form", "pronoun", "stand", "toward"]);
    if (!person || !phrase(person.form) || !PRONOUNS.includes(person.pronoun as FilmSketchPronoun)
      || (person.stand !== null && !phrase(person.stand)) || (person.toward !== null && !phrase(person.toward))) return null;
    people.push({ form: person.form, pronoun: person.pronoun as FilmSketchPronoun, stand: person.stand as string | null, toward: person.toward as string | null });
  }
  /* The words form carries nobody: its words already say who is in the shot. */
  if (!place && people.length > 0) return null;
  return { composer: row.composer as FilmSketchComposerVersion, place, people };
}

/** The facts as a plain frozen record in one fixed key order, so every digest of them is the same bytes. */
export function filmPanelSketchFactsRecord(facts: FilmPanelSketchFactsV1): FilmPanelSketchFactsV1 {
  return Object.freeze({
    composer: facts.composer,
    place: facts.place ? Object.freeze({ locationId: facts.place.locationId, sha256: facts.place.sha256, byteLength: facts.place.byteLength, extension: facts.place.extension }) : null,
    people: Object.freeze(facts.people.map((person) => Object.freeze({ form: person.form, pronoun: person.pronoun, stand: person.stand, toward: person.toward }))),
  });
}

const SUBJECT: Readonly<Record<FilmSketchPronoun, string>> = { he: "He", she: "She", they: "They", it: "It" };
const OBJECT: Readonly<Record<FilmSketchPronoun, string>> = { he: "him", she: "her", they: "them", it: "it" };

/** "a woman" -> "A woman"; "an old man" -> "An old man"; "the woman" -> "A woman". By kind, never the definite form. */
function byKind(form: string): string {
  const bare = form.trim().replace(/^(?:a|an|the)\s+/i, "");
  return `${/^[aeiou]/i.test(bare) ? "An" : "A"} ${bare}`;
}

/*
 * "heavy wooden door" -> "the heavy wooden door". The case is kept as the plan wrote it: a name at the head of a phrase
 * ("Zero's console") must reach the name check as a name, never lowercased into what reads as a common noun.
 */
function withThe(piece: string): string {
  const trimmed = piece.trim().replace(/[.\s]+$/, "");
  return /^(?:the|a|an|this|that|these|those|his|her|its|their)\s/i.test(trimmed) ? trimmed : `the ${trimmed}`;
}

function samePiece(a: string | null, b: string | null): boolean {
  return !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * THE PLAN IN ONE OR TWO SENTENCES, for a sketch drawn over the place's picture. Who by kind, where they stand by the
 * place's own furniture names, which way they face, and how much of them the frame holds:
 *
 *   "A woman stands at the heavy wooden door, facing the viewer and looking toward the wooden gate. She is small in the
 *    frame, centred, with the space around her filling most of the picture."
 *
 * The measured sentence's own shape (shot 1, K1: at the door 2 of 2). A person the plan turns away is "seen from
 * behind" (shot 12, K1), and a profile or three-quarter head says nothing about facing rather than invent a wording no
 * render has seen. Two or more people stand where each is planned, with no facing words, and share one size sentence.
 * Nobody in frame composes nothing: the sketch is then the place alone. Composed under the version it is given, which
 * is the facts' own: @1 words for @1 facts, byte for byte. Pure.
 *
 * From @2 a person whose stand is named gets no frame position (`framePositionLeftToTheStand`):
 *
 *   "A woman stands at the near end of a bridge, seen from behind. She is small in the frame, with the space around her
 *    filling most of the picture."
 *
 * and a single person's close from behind is framed first, with no size sentence after it (`filmSketchFramingFirst`):
 *
 *   "A close view of a woman's head and shoulders, filling the frame. She stands at the timber steps, seen from behind,
 *    looking toward the heavy wooden door."
 */
export function composeFilmSketchComposition(input: {
  /** The composer the words are composed under: the facts' own version, never the current one for a recorded sketch. */
  readonly version: FilmSketchComposerVersion;
  readonly people: readonly FilmSketchPersonV1[];
  readonly head: StoryboardPlannedHead | null | undefined;
  readonly placement: StoryboardSubjectPlacement | undefined;
  /** The planned size of the frame (`plan.frame` of kind size), or null when the plan's frame says no size. */
  readonly size: FilmSketchSize | null;
}): string {
  /* A version this composer does not know composes nothing in its name: never a silent fall back to another's rules. */
  if (versionAt(input.version) < 0) throw new Error(`The Film sketch composer has no version ${String(input.version)}.`);
  const people = input.people;
  if (people.length === 0) return "";
  if (filmSketchFramingFirst(input)) return framingFirstComposition(people[0]);
  const single = people.length === 1;
  const sentences = people.map((person) => {
    const facing = !single ? ""
      : input.head === "from-behind" ? ", seen from behind"
        : input.head === null || input.head === undefined || input.head === "to-camera" ? ", facing the viewer" : "";
    const toward = person.toward && !samePiece(person.toward, person.stand)
      ? `${facing === ", facing the viewer" ? " and" : ","} looking toward ${withThe(person.toward)}` : "";
    return `${byKind(person.form)} stands${person.stand ? ` at ${withThe(person.stand)}` : ""}${facing}${toward}.`;
  });
  const pronoun: FilmSketchPronoun = single ? people[0].pronoun : "they";
  const plural = pronoun === "they";
  const where = !single || framePositionLeftToTheStand(input.version, people[0]) ? ""
    : input.placement === "centred" ? ", centred"
      : input.placement === "left" ? ", at the left third of the frame"
        : input.placement === "right" ? ", at the right third of the frame" : "";
  const size = input.size === "wide"
    ? `${SUBJECT[pronoun]} ${plural ? "are" : "is"} small in the frame${where}, with the space around ${OBJECT[pronoun]} filling most of the picture.`
    : input.size === "medium" || input.size === "close" ? closeOrMediumSizeSentence(input.size, SUBJECT[pronoun], plural, where)
      : "";
  return [...sentences, size].filter(Boolean).join(" ");
}

/**
 * A NAMED STAND IS WHERE THEY ARE; A FRAME POSITION BESIDE IT PUTS THEM IN THE WATER (film-sketch@2, issue #255,
 * 2026-11-22). @1 wrote both, "stands at the near end of a bridge … centred" or "at the wooden jetty … at the right
 * third of the frame", and on take 7's live board (deploy 187, 40 panels) she stood in the water on 14, 22, 24 and 29:
 * in those pictures the centre or the right third is water. In the Lab, with every seed read back from its receipt and
 * every cell opened, at the live seed she was drawn in the water on 3 of 4 of those panels (14, 24 and 29). Removing
 * ONLY the frame position took her out of the water on all 3, and changed nothing on 3 controls: 6 of 6 cells. The
 * cost, accepted: a jetty that is tiny in its picture can end up with nobody drawn on it, which the position had
 * already done at a second seed. So from @2 a single person whose stand is named gets no frame position; with no
 * stand named the position stays, because it is then the only placement the words carry. Groups never had one. @1
 * keeps both, as recorded.
 */
function framePositionLeftToTheStand(version: FilmSketchComposerVersion, person: FilmSketchPersonV1): boolean {
  return versionAt(version) >= versionAt("film-sketch@2") && !!person.stand;
}

/**
 * HOW A CLOSE OR MEDIUM PANEL SAYS ITS SIZE: C1, THE SIZE SENTENCE, EXCEPT A CLOSE FROM BEHIND (film-sketch@2, issue
 * #255, Lab rounds 4-6, 2026-11-22, every seed read back from its receipt and every cell opened). The live board's
 * "fills the frame from the shoulders up" left a small full figure (3, 18, 32, 38) or pasted a portrait into a corner
 * (13, 28), and mediums came back small full figures. An edit of the place's picture keeps the picture's own framing:
 * on front-facing close and medium panels the sketch never drew the planned size in the place, 0 of 18 cells (rounds 4
 * and 5). Three forms were measured:
 *   C1  keep the size sentence ("She fills the frame from the shoulders up."), as @1 did less the frame position;
 *   C2  no size sentence for close or medium: the plan sentence alone;
 *   C3  framing first, back views: "A close view of a woman's head and shoulders, filling the frame. She stands at
 *       <stand>, seen from behind …".
 * C1 and C2 drew the same size, so the size words are inert either way, and C2 left 5 frames empty against C1's 3: C1
 * stays wherever the size is not drawn. C3 drew a head and shoulders from behind, standing in the place, in 14 of 18
 * cells of a CLOSE from behind across 4 pictures and 3 seeds, never pasted and never in water (the misses were wider
 * framings), and a MEDIUM from behind in the framing-first form in 0 of 12. So a single person's close from behind is
 * framed first (`filmSketchFramingFirst`, which writes no size sentence), and every other close or medium, front-facing
 * or a medium from behind, writes this sentence. The Board's planned-size line (`filmSketchPlannedSizeLine`) says
 * beside every sketch drawn with it that the size is the plan's, not the drawing's.
 */
function closeOrMediumSizeSentence(size: "medium" | "close", subject: string, plural: boolean, where: string): string {
  return `${subject} ${plural ? "fill" : "fills"} the frame from the ${size === "close" ? "shoulders" : "waist"} up${where}.`;
}

/*
 * A short kind: an article and one or two words ("a woman", "an old man"), never a clause. The framing-first form was
 * measured only on "a woman", and a longer form ("a woman in a red coat", "a man, soaked") puts its whole phrase before
 * "'s head and shoulders", where a garment can take the possessive (§8ab's wardrobe list stealing its modifier).
 */
const SHORT_KIND = /^(?:a|an|the)\s+[\p{L}'-]+(?:\s+[\p{L}'-]+)?$/iu;
const CLAUSE_WORD = /\b(?:in|with|wearing)\b/i;

/**
 * WHETHER A PANEL'S CLOSE FROM BEHIND IS FRAMED FIRST (film-sketch@2, C3; see `closeOrMediumSizeSentence` for the
 * measurement): from @2, exactly one person, seen from behind, planned close, standing at a named piece of the place,
 * "he" or "she", named by a short kind. Anything else, a back view's medium included (0 of 12), keeps C1. The composer
 * asks here, and the planned-size line asks the same question of the drawn sketch's own facts, so a sketch drawn in this
 * form never carries the line. Pure; client-safe.
 */
export function filmSketchFramingFirst(input: {
  readonly version: FilmSketchComposerVersion;
  readonly people: readonly FilmSketchPersonV1[];
  readonly head: StoryboardPlannedHead | null | undefined;
  readonly size: FilmSketchSize | null;
}): boolean {
  if (versionAt(input.version) < versionAt("film-sketch@2")) return false;
  if (input.people.length !== 1 || input.head !== "from-behind" || input.size !== "close") return false;
  const person = input.people[0];
  const form = person.form.trim();
  return !!person.stand && (person.pronoun === "she" || person.pronoun === "he") && SHORT_KIND.test(form) && !CLAUSE_WORD.test(form);
}

/**
 * The framing-first words, exactly the measured arm's: the view first, by kind, then the @2 stand sentence with the
 * pronoun as its subject, and nothing after it (no size sentence, no frame position).
 *
 *   "A close view of a woman's head and shoulders, filling the frame. She stands at the timber steps, seen from behind,
 *    looking toward the heavy wooden door."
 */
function framingFirstComposition(person: FilmSketchPersonV1): string {
  const kind = byKind(person.form).replace(/^A/, "a");
  const toward = person.toward && !samePiece(person.toward, person.stand) ? `, looking toward ${withThe(person.toward)}` : "";
  return `A close view of ${kind}'s head and shoulders, filling the frame. ${SUBJECT[person.pronoun]} stands at ${withThe(person.stand!)}, seen from behind${toward}.`;
}

/**
 * WHAT A DRAWN SKETCH DOES NOT SHOW: HOW CLOSE THE SHOT IS (issue #255, 2026-11-22). On front-facing close and medium
 * panels the measured sketch never drew the planned size: 0 of 18 cells, a full figure or a pasted portrait. The sketch
 * keeps the place picture's own framing and puts the person where the plan stands them. So wherever such a sketch
 * shows, the panel says plainly what was planned and what the sketch is for:
 *
 *   "Planned close: the sketch shows where she stands, not how close the shot is."
 *
 * Read from the DRAWN sketch (its recorded composer and facts, and the size and facing they were composed with), never
 * from the plan now, so an older sketch is not described by a newer plan. By pronoun, never a name; "they" for two or
 * more. Null for a sketch drawn from its words (no place picture), with nobody in it, or planned wide, detail or no size,
 * and for a sketch drawn in the framing-first form (`filmSketchFramingFirst`, asked of the drawn composer and facts),
 * which drew the head and shoulders in 14 of 18 cells. An @1 close from behind was drawn with the size sentence, so it
 * keeps the line. Pure; client-safe.
 */
export function filmSketchPlannedSizeLine(input: {
  readonly composer: FilmSketchComposerVersion;
  readonly form: "place" | "words";
  readonly people: readonly FilmSketchPersonV1[];
  readonly size: FilmSketchSize | null;
  readonly head: StoryboardPlannedHead | null | undefined;
}): string | null {
  if (input.form !== "place" || input.people.length === 0 || (input.size !== "close" && input.size !== "medium")) return null;
  if (filmSketchFramingFirst({ version: input.composer, people: input.people, head: input.head, size: input.size })) return null;
  const who: FilmSketchPronoun = input.people.length === 1 ? input.people[0].pronoun : "they";
  return `Planned ${input.size}: the sketch shows where ${who} ${who === "they" ? "stand" : "stands"}, not how close the shot is.`;
}

/** The drawn sketch as the server read it back (`storyboardPanelFilmDrawnSketch`): its composer, form and planned-size line. */
export interface FilmPanelDrawnSketch {
  readonly composer: FilmSketchComposerVersion;
  readonly form: "place" | "words";
  /** `filmSketchPlannedSizeLine` for the drawn sketch; null when it plans no close or medium person over a place picture. */
  readonly sizeLine: string | null;
}

/**
 * WHAT A FILM PANEL'S SKETCH IS DRAWN FROM NOW, AND WHAT ITS DRAWN SKETCH WAS: the describe GET's answer
 * (`GET …/panels/[panelId]/render?describe=1`). `composer` is the version a sketch drawn now records; `drawn` is the
 * panel's drawn sketch, or null when it has none or its art is not this panel's Film sketch as the panel stands now.
 */
export interface FilmPanelSketchDescription {
  readonly form: "place" | "words";
  readonly instruction: string;
  readonly composer: FilmSketchComposerVersion;
  readonly drawn: FilmPanelDrawnSketch | null;
}

/**
 * THE WORDS A FILM SKETCH OVER THE PLACE'S PICTURE IS DRAWN FROM: the still's own place line, the plan, and the board's
 * drawing medium, as three paragraphs, exactly the measured arm's shape. Never the style's film treatment (which drew
 * photographs, 5 of 5), never the place's paragraph (which rebuilt the place, §8cv), never a name or a trigger. The
 * board's fidelity follows its medium as it does on every board; how the board draws figures follows the plan when
 * someone is in it. Pure.
 */
export function composeFilmPlaceSketchInstruction(input: {
  readonly composition: string;
  readonly medium: StoryboardSketchMedium;
  readonly fidelity: StoryboardSketchFidelity;
  readonly figures: StoryboardSketchFigures;
}): string {
  const figure = input.composition && input.figures !== "people"
    ? STORYBOARD_SKETCH_FIGURES.find((entry) => entry.id === input.figures)?.clause ?? "" : "";
  const plan = [input.composition, figure ? `${figure}.` : ""].filter(Boolean).join(" ");
  const finish = STORYBOARD_SKETCH_FIDELITIES.find((entry) => entry.id === input.fidelity)?.clause ?? "";
  const medium = [storyboardSketchMediumClause(input.medium), finish].filter(Boolean).join(" ");
  return [stillCompositionLine("location") ?? "", plan, medium].filter((part) => part.length > 0).join("\n\n");
}

/**
 * The raster a sketch over the place's picture is drawn at: the project's own canvas, the raster its stills are drawn
 * at and the one the measurement used (1920x1088), wherever the lane's bounds allow it; otherwise the board's panel
 * raster. A sketch's raster is inside its source snapshot, so this is deterministic.
 */
export function filmPlaceSketchRaster(project: { readonly width?: number; readonly height?: number }): { readonly width: number; readonly height: number } {
  const fits = (value: number | undefined): value is number => Number.isSafeInteger(value) && value! >= 512 && value! <= 2048 && value! % 16 === 0;
  return fits(project.width) && fits(project.height) ? Object.freeze({ width: project.width, height: project.height }) : storyboardPanelRaster(project);
}

/**
 * The names a sketch's words carry as whole words (as written, or in capitals): a cast member's, the library's, or an
 * adapter's trigger. A sketch has no identity reference, so a name in its words is drawn as lettering or as nobody in
 * particular (§8bz); the server refuses the sketch rather than draw one. Pure.
 */
export function filmSketchNamesIn(text: string, names: readonly string[]): string[] {
  const found = new Set<string>();
  for (const name of names) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const escaped = (form: string) => form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if ([trimmed, trimmed.toUpperCase()].some((form) => new RegExp(`(?<![\\p{L}\\p{N}])${escaped(form)}(?![\\p{L}\\p{N}])`, "u").test(text))) found.add(trimmed);
  }
  return [...found];
}
