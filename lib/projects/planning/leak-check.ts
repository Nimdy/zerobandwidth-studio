import BOARD_VOCABULARY from "../board-lint-vocabulary.json" with { type: "json" };
import PLANNING_VOCABULARY from "./planning-vocabulary.json" with { type: "json" };
import type { PlanningFinding } from "./planning-findings";

/**
 * NOTHING FROM ANOTHER PIECE (the owner, 2026-09-24: "we have to be fresh on
 * it so there is no mistake or bleed or leak or memory drift"; design §4.7 B4,
 * the exemplar-leak rule, extended across pieces).
 *
 * A pass's words are compared, five content words at a time, with
 *   (a) the synthetic exemplar its prompt carried, and
 *   (b) every OTHER project's accepted pitch, places, props and panel text on
 *       this install.
 * A shared run of five content words is not a coincidence of vocabulary; it
 * is a borrowed sentence, and the finding names where it was borrowed from.
 * It is a GATE in Director mode, so the pass retakes; a retake that still
 * shares it is stored with the finding for the artist to read.
 *
 * CONTENT WORDS ONLY. Function words and the phrase bank's mechanics are
 * dropped first (`planning-vocabulary.json`): two pieces that both put a man
 * "at the left third of the frame" have shared the composer's grammar, not an
 * idea, and a rule that fired on it would fire on every Director board.
 *
 * Pure: the caller reads the other projects (`leak-sources-server.ts`) and
 * hands their texts in.
 */

export const LEAK_NGRAM = 5;
/** How many inner words a quote may leave out of this piece's own or the library's words and still be theirs (`leakIndex`). */
const LEAK_OWN_GAP = 1;

const DROPPED: ReadonlySet<string> = new Set([
  ...PLANNING_VOCABULARY.functionWords.words,
  ...PLANNING_VOCABULARY.mechanics.words,
  ...BOARD_VOCABULARY.stopwords,
].map((word) => word.toLowerCase()));

/** Lower-case words, apostrophes and hyphens kept inside a word. */
export function planningWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+(?:['\u2019-][\p{L}\p{N}]+)*/gu) ?? []).map((word) => word.replace(/\u2019/g, "'"));
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The words a leak is measured in: everything but grammar and the composer's mechanics, and the words in `skip` (a
 * piece's own names, `leakVocabulary`).
 */
export function contentWords(text: string, skip: ReadonlySet<string> = NONE): string[] {
  return planningWords(text).filter((word) => !DROPPED.has(word) && !/^\d+$/.test(word) && !skip.has(word));
}

/** Every run of `n` consecutive content words, as one space-joined key. */
export function contentNgrams(text: string, n = LEAK_NGRAM, skip: ReadonlySet<string> = NONE): Set<string> {
  const words = contentWords(text, skip);
  const out = new Set<string>();
  for (let index = 0; index + n <= words.length; index += 1) out.add(words.slice(index, index + n).join(" "));
  return out;
}

export interface LeakSource {
  /** Names the other source for the finding: "the prompt's exemplar", "project Glasshouse (id) design.place:greenhouse". */
  readonly label: string;
  readonly texts: readonly string[];
  /** "exemplar" for the prompt's own example, "project" for another piece. */
  readonly kind: "exemplar" | "project";
}

/** The content words of a piece's own names: `leakIndex` leaves them out of every run. */
export function leakVocabulary(names: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const name of names) for (const word of contentWords(name)) out.add(word);
  return out;
}

/**
 * Every n-gram a run measures against, computed once and in ONE vocabulary: the sources, this piece's own words and the
 * names it leaves out. A field is cut into n-grams the same way (`leakFindings`), so a run on either side is the same run.
 */
export interface LeakIndex {
  readonly sources: readonly { readonly label: string; readonly kind: LeakSource["kind"]; readonly grams: ReadonlySet<string> }[];
  /**
   * This project's OWN words (its treatment, brief and tag) and the library's (`libraryWordTexts`), as n-grams. A run
   * that is in them is this piece's material, quoted, not something borrowed: two projects made from one songbook both
   * quote it. A quote may leave out up to `LEAK_OWN_GAP` of their words and still be theirs (`ownNgrams`), so this side
   * also holds each run with that many inner words left out; the other pieces' runs and a field's own stay contiguous.
   */
  readonly own: ReadonlySet<string>;
  /** The words of this piece's own names, left out of every run (`leakVocabulary`). */
  readonly vocabulary: ReadonlySet<string>;
}

/**
 * THE WORDS OF THIS PIECE'S OWN NAMES ARE NOT PART OF A RUN (Four Seasons takes 5 and 7, 2026-11-21/22): the content
 * words of its accepted places' furniture and lights and its props. Take 5's "She steps from the heavy wooden door toward
 * the wooden gate" was gated as a leak of take 3's panels for "heavy wooden door wooden gate", two of the reused
 * farmhouse's own names side by side, so a run made only of name words was let through. Take 7 then tripped the same gate
 * three Fix rounds running on runs that ADD one word to the names: "stands heavy wooden door wooden" (take 6 wrote "She
 * stands at the heavy wooden door"), "walks weathered stone step wooden", and "wooden gate dawn spills across", the names
 * then the library's own "Dawn light spills across". Every film on that farmhouse walks between its door, its step and its
 * gate, and no rewording can avoid the names, so the names are left out of the run on both sides: a leak is five content
 * words of the OTHER piece's writing in a row, with this piece's names between them or not.
 *
 * A LIBRARY SENTENCE WITH ONE WORD LEFT OUT IS STILL THE LIBRARY'S (the Director evaluation, 2026-11-23). Stone
 * Farmhouse's own description reads "Dawn light spills across the damp earth, catching on scattered cherry blossom
 * petals". Take 5's panel quoted it as "catching on damp earth scattered with cherry blossom petals", and the evaluation's
 * place facet as "rise from the damp earth. Scattered cherry blossom petals carpet the ground": both left out "catching",
 * so "damp earth scattered cherry blossom" was in no own text and was gated LEAK-PROJECT against take 5. The pass retook
 * for it and stored it, and the artist's Fix was then told to avoid the library's own words. So the own side holds each
 * run with up to `LEAK_OWN_GAP` inner words left out (`ownNgrams`). The other pieces' runs and the field's stay exact: a
 * run is excused only when its five words stand in order, with at most that many words left out between them, in this
 * piece's own words or the library's. A reordered paraphrase is not covered, and five words of another piece's own
 * writing in a row still leak.
 */
export function leakIndex(
  sources: readonly LeakSource[],
  options: { readonly own?: readonly string[]; readonly vocabulary?: ReadonlySet<string> } = {},
): LeakIndex {
  const vocabulary = options.vocabulary ?? NONE;
  const gramsOf = (texts: readonly string[], ngramsOf: (text: string) => Iterable<string>) => {
    const grams = new Set<string>();
    for (const text of texts) if (typeof text === "string" && text.trim()) for (const gram of ngramsOf(text)) grams.add(gram);
    return grams;
  };
  return {
    sources: sources.map((source) => ({ label: source.label, kind: source.kind, grams: gramsOf(source.texts, (text) => contentNgrams(text, LEAK_NGRAM, vocabulary)) })),
    own: gramsOf(options.own ?? [], (text) => ownNgrams(text, vocabulary)),
    vocabulary,
  };
}

/**
 * The own side's runs: at each start word, every in-order run of `LEAK_NGRAM` content words whose first word is that one
 * and whose others come from the next `LEAK_NGRAM - 1 + LEAK_OWN_GAP` words. With a gap of one that is the exact run and
 * the four that leave out one inner word. With a gap of 0 it is `contentNgrams`.
 */
function ownNgrams(text: string, vocabulary: ReadonlySet<string>): Set<string> {
  const words = contentWords(text, vocabulary);
  const out = new Set<string>();
  const extend = (run: readonly string[], from: number, end: number) => {
    if (run.length === LEAK_NGRAM) {
      out.add(run.join(" "));
      return;
    }
    for (let at = from; at < end; at += 1) extend([...run, words[at]], at + 1, end);
  };
  for (let start = 0; start + LEAK_NGRAM <= words.length; start += 1) extend([words[start]], start + 1, Math.min(words.length, start + LEAK_NGRAM + LEAK_OWN_GAP));
  return out;
}

/**
 * Every string an answer's JSON holds, with its path ("pitches[2].idea"), in
 * document order. For an answer the stage's schema refused: its prose fields
 * cannot be read through the stage's `leakFields`, which take a parsed value,
 * so every leaf is held instead. That reads MORE than the stage's own fields
 * (an id, a library form, a style's own words on a pitch that names it), so a
 * refused answer can match where its parsed value would not; the caller uses
 * it only to keep words out of a prompt, never to gate a stored answer.
 */
export function jsonStringFields(value: unknown, path = ""): { readonly path: string; readonly text: string }[] {
  if (typeof value === "string") return [{ path: path || "(the answer)", text: value }];
  if (Array.isArray(value)) return value.flatMap((entry, index) => jsonStringFields(entry, `${path}[${index}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, entry]) => jsonStringFields(entry, path ? `${path}.${key}` : key));
  }
  return [];
}

/**
 * The leak findings on a set of fields: one per (field, source), naming the
 * first shared run. Deterministic, in field order then source order.
 */
export function leakFindings(
  fields: readonly { readonly path: string; readonly text: string }[],
  index: LeakIndex,
): PlanningFinding[] {
  const out: PlanningFinding[] = [];
  for (const field of fields) {
    const grams = [...contentNgrams(field.text, LEAK_NGRAM, index.vocabulary)].filter((gram) => !index.own.has(gram));
    if (grams.length === 0) continue;
    for (const source of index.sources) {
      const shared = grams.find((gram) => source.grams.has(gram));
      if (!shared) continue;
      out.push({
        code: source.kind === "exemplar" ? "LEAK-EXEMPLAR" : "LEAK-PROJECT",
        severity: "gate",
        path: field.path,
        match: shared,
        source: source.label,
        message:
          source.kind === "exemplar"
            ? `"${field.path}" repeats the prompt's example ("${shared}"). The example shows the format for a different, made-up song; nothing in it belongs to this piece.`
            : `"${field.path}" repeats words from ${source.label} ("${shared}"). Nothing from another piece may reach this one.`,
        measuredRef: "design §4.7 B4 (exemplar leak), extended across pieces (owner, NO BLEED, 2026-09-24)",
        /* The example is in the prompt already; another piece's words and name never go into it. */
        ...(source.kind === "project"
          ? { retakeNote: "this field repeats a run of words from another piece on this install. Rewrite it in this piece's own words." }
          : {}),
      });
    }
  }
  return out;
}
