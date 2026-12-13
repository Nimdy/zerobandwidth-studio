import { isMeaningfulPiece } from "@/lib/training/trigger-check";
import type { WordRiskKind } from "@/lib/projects/word-risks";

/**
 * HOW THE MODEL READS THESE WORDS (issue #276, part 1, 2026-11-23). Client-safe and pure.
 *
 * The owner: when we used "Bandwidth", the tokenizer split it into "Band" and "width", so the trigger became
 * `bndwdth`; the Word check should show that. The pieces come from the REAL tokenizer of the encoder each kind of words
 * goes to, read by `lib/qa/trigger_tokens.py` (lib/training/word-pieces-server.ts runs it):
 *  - a clip's words: LTX 2.5's Gemma tokenizer, read out of the text-encoder file, as the trigger check reads it;
 *  - a still's words: the FLUX.2 klein lanes' Qwen tokenizer, which their encoder file does NOT carry. ComfyUI builds it
 *    from its own checkout with transformers' Qwen2Tokenizer, inside KleinTokenizer's chat template, and the script
 *    reads it the same way in ComfyUI's own interpreter. A still's words are never shown with LTX's pieces.
 *
 * This module turns the tokenizer's pieces into words and says what the trigger check's rule says about each:
 *  - a word is a run of letters and digits as written ("Bandwidth's" is "Bandwidth" and "s"), and its pieces are the
 *    tokenizer's pieces that overlap it, exactly as the tokenizer wrote them, word-start marker included;
 *  - every piece maps back onto the words by its offsets, and the pieces cover the words with no gap: if they do not,
 *    the reading is refused rather than shown wrong (`WordPiecesCoverageError`);
 *  - a word split into two or more pieces, one of which the trigger check counts as a word on its own
 *    (`isMeaningfulPiece`, the trigger check's own rule), is "word-inside". The pieces are a fact about the tokenizer.
 *    That such a piece may carry its meaning is the trigger check's rule, seen once, on LTX, for Bandwidth's trigger
 *    "hband" (band → a headband, one seed pair, looked at and not scored), and claimed for nothing more;
 *  - one exception, for prose, in the Word check only (`WORD_ENDINGS`): a common ending as a word's last piece never
 *    makes it flagged by itself, so "hums" (hum · s) is "word-and-ending", not flagged, while "Bandwidth" (Band · width)
 *    and "hband" (h · band) are flagged as the trigger check flags them. A word that is an adapter's trigger is read by
 *    the trigger check's rule alone. The trigger check itself is unchanged;
 *  - your library's character names (whole words, any case, as W22 finds them) and your adapters' triggers (exact case,
 *    standing alone, as the adapter refusal finds them) are marked for what they are.
 */

export const WORD_PIECES_MAX_CHARS = 6_000;
export const WORD_PIECES_KINDS: readonly WordRiskKind[] = Object.freeze(["still", "motion"]);

/** One piece of the words, exactly as the tokenizer wrote it, and where it stands in them (UTF-16 offsets). */
export interface WordPiece {
  /** The tokenizer's piece: Gemma marks a word start "▁", the Qwen tokenizer "Ġ" (a byte-level space). */
  readonly piece: string;
  /** What the piece covers, without its word-start marker. */
  readonly text: string;
  /** The vocabulary also holds this piece, lower-cased, as a whole word. */
  readonly word: boolean;
  readonly id: number;
  readonly start: number;
  readonly end: number;
}

export interface TokenizerFileHash {
  readonly name: string;
  readonly sha256: string;
  readonly bytes: number;
}

/** Which encoder and tokenizer read these words, and how: named the way the trigger check names its encoder. */
export interface WordTokenizer {
  readonly model: string;
  readonly lanes: string;
  /** The text-encoder file those lanes load. */
  readonly encoderFile: string;
  /** Where the tokenizer was read from, in words. */
  readonly readFrom: string;
  /** The tokenizer's bytes, each hashed as read. */
  readonly files: readonly TokenizerFileHash[];
  readonly vocab: number;
  /** The library and class that built the tokenizer. */
  readonly library: string;
  /** How the words reach the tokenizer: as typed, or inside the encoder's chat template. */
  readonly reads: string;
}

export type WordPiecesVerdict = "whole" | "fragments" | "word-and-ending" | "word-inside";

/**
 * WORD ENDINGS (review of #276 part 1, 2026-11-23). On prose the trigger check's rule flags ordinary inflections:
 * "hums" reads hum · s and "glowed" glow · ed, and the word inside is the word itself. In the Word check only, one of
 * these as a word's LAST piece never makes the word flagged by itself: a word that is one piece the vocabulary holds as
 * a word plus such an ending is "word-and-ending" and not flagged, and in a longer split the ending is set aside and the
 * other pieces are read by the trigger check's rule ("hbands", h · band · s, is still flagged for "band"). A word that
 * is one of the library's adapter triggers keeps the trigger check's rule unchanged. lib/training/trigger-check.ts does
 * not read this list.
 */
export const WORD_ENDINGS: ReadonlySet<string> = new Set(["s", "es", "ed", "d", "ing", "er", "ers", "est", "ly", "'s", "’s"]);

/**
 * The Word check's verdict on one word's pieces: the trigger check's rule (`isMeaningfulPiece`), with a common ending
 * as the last piece set aside (`WORD_ENDINGS`), unless the word is an adapter's trigger. `lastInWord` is the part of the
 * last piece that falls inside the word (a piece can run past it).
 */
export function wordPiecesVerdict(
  pieces: readonly Pick<WordPiece, "text" | "word">[],
  options: { readonly lastInWord?: string; readonly trigger?: boolean } = {},
): { readonly verdict: WordPiecesVerdict; readonly words: readonly string[] } {
  if (pieces.length <= 1) return { verdict: "whole", words: [] };
  const last = options.lastInWord ?? pieces[pieces.length - 1].text;
  const ending = !options.trigger && WORD_ENDINGS.has(last.toLowerCase());
  const read = ending ? pieces.slice(0, -1) : pieces;
  const words = [...new Set(read.filter(isMeaningfulPiece).map((piece) => piece.text))];
  if (ending && read.length === 1 && words.length === 1) return { verdict: "word-and-ending", words: [] };
  return { verdict: words.length ? "word-inside" : "fragments", words };
}

export interface AdapterTriggerMark {
  readonly trigger: string;
  readonly subjects: readonly string[];
  readonly adapters: readonly { readonly sha256: string; readonly state: string }[];
}

export interface WordReading {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly pieces: readonly WordPiece[];
  readonly verdict: WordPiecesVerdict;
  /** The pieces the trigger check's rule counts as words of their own, as the tokenizer wrote them, each once. */
  readonly words: readonly string[];
  /** The library character whose name these words are part of. */
  readonly libraryName: string | null;
  readonly trigger: AdapterTriggerMark | null;
}

export type WordPiecesAnswer =
  | { readonly kind: WordRiskKind; readonly available: false; readonly reason: string }
  | {
    readonly kind: WordRiskKind;
    readonly available: true;
    readonly tokenizer: WordTokenizer;
    readonly pieces: readonly WordPiece[];
    readonly words: readonly WordReading[];
    /** What ComfyUI changes in these words before its tokenizer reads them, which the pieces do not show. */
    readonly notes: readonly string[];
  };

/**
 * What ComfyUI's SDTokenizer does to the words before its tokenizer reads them (comfy/sd1_clip.py, v0.45.0:
 * `escape_important`/`unescape_important`, and the split before `embedding:` after whitespace). The pieces here are of
 * the words as typed, so where the words carry either, the page says so instead of claiming the pieces are what ComfyUI
 * encodes. The two kinds differ on `embedding:` (read on the Spark 2026-11-23 against ComfyUI's own classes):
 *  - a clip's words reach the split as typed, so only one after whitespace splits them, and LTX's Gemma4SDTokenizer
 *    passes no embedding folder, so each part is read as words;
 *  - a still's words reach it inside KleinTokenizer's template, after "user\n", so one at the very start splits them
 *    too, and its Qwen3Tokenizer passes the embedding folder: the name is looked up and dropped when there is none.
 */
export function comfyPreprocessNotes(text: string, kind: WordRiskKind): string[] {
  const notes: string[] = [];
  if (/\\[()]/.test(text)) notes.push("ComfyUI drops a backslash before a bracket before its tokenizer reads the words; these pieces are of the words as typed.");
  if (kind === "motion" && /(?<=\s)embedding:/.test(text)) {
    notes.push("ComfyUI splits the words before “embedding:” after a space or line break and reads each part on its own; these pieces are of the words as typed.");
  }
  if (kind === "still" && /(?:^|(?<=\s))embedding:/.test(text)) {
    notes.push("ComfyUI reads “embedding:” at the start of the words, or after a space or line break, as an embedding's name: it splits the words there and drops the name, or puts that embedding in its place, before its tokenizer reads them; these pieces are of the words as typed.");
  }
  return notes;
}

/** The library's adapters, as the registry lists them: what the marks need. */
export interface LibraryAdapter {
  readonly sha256: string;
  readonly subject: string;
  readonly state: string;
  readonly trigger: string;
}

export class WordPiecesCoverageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WordPiecesCoverageError";
  }
}

/** The words, as runs of letters and digits, where they stand. */
export function wordSpans(text: string): { readonly start: number; readonly end: number; readonly text: string }[] {
  return [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((match) => ({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length, text: match[0] }));
}

/**
 * Do the pieces cover the words with no gap? Each piece lies inside the words, they come in order, and every character
 * is under at least one piece (two pieces may share one: a byte-level tokenizer splits a character's bytes). Returns
 * what is wrong, or null.
 */
export function wordPiecesGap(text: string, pieces: readonly Pick<WordPiece, "start" | "end">[]): string | null {
  let reach = 0;
  let previousStart = 0;
  for (const [index, piece] of pieces.entries()) {
    if (!Number.isInteger(piece.start) || !Number.isInteger(piece.end) || piece.start < 0 || piece.end > text.length || piece.end < piece.start) {
      return `piece ${index} lies outside the words (${piece.start}–${piece.end} of ${text.length})`;
    }
    if (piece.start < previousStart) return `piece ${index} starts before the piece before it`;
    previousStart = piece.start;
    if (piece.end === piece.start) continue;
    if (piece.start > reach) return `no piece covers ${reach}–${piece.start}`;
    reach = Math.max(reach, piece.end);
  }
  return reach === text.length ? null : `no piece covers ${reach}–${text.length}`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A library name where the words name it: whole words, any case, as W22 matches names ("Zero" is not in "Zerobandwidth"). */
export function libraryNameSpans(text: string, name: string): { readonly start: number; readonly end: number }[] {
  const trimmed = name.trim();
  if (trimmed.length < 2) return [];
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_-])${trimmed.split(/\s+/).map(escapeRegExp).join("\\s+")}(?![\\p{L}\\p{N}_-])`, "giu");
  return [...text.matchAll(pattern)].map((match) => ({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length }));
}

const TRIGGER_EDGE = /[\p{L}\p{N}_]/u;

/** An adapter's trigger where the words carry it: exact case, standing as its own token, as the adapter refusal finds it. */
export function adapterTriggerSpans(text: string, trigger: string): { readonly start: number; readonly end: number }[] {
  const out: { start: number; end: number }[] = [];
  if (!trigger) return out;
  for (let from = 0; ;) {
    const at = text.indexOf(trigger, from);
    if (at < 0) return out;
    const before = at > 0 ? text[at - 1] : "";
    const after = text[at + trigger.length] ?? "";
    if (!TRIGGER_EDGE.test(before) && !TRIGGER_EDGE.test(after)) out.push({ start: at, end: at + trigger.length });
    from = at + 1;
  }
}

const STATE_ORDER: Readonly<Record<string, number>> = Object.freeze({ available: 0, candidate: 1, retired: 2, revoked: 3 });

/** The library's adapters, one mark per trigger: whose they are, and each adapter's state, available first. */
export function adapterTriggerMarks(adapters: readonly LibraryAdapter[]): AdapterTriggerMark[] {
  const byTrigger = new Map<string, LibraryAdapter[]>();
  for (const adapter of adapters) {
    if (!adapter.trigger) continue;
    byTrigger.set(adapter.trigger, [...(byTrigger.get(adapter.trigger) ?? []), adapter]);
  }
  return [...byTrigger.entries()].map(([trigger, list]) => Object.freeze({
    trigger,
    subjects: Object.freeze([...new Set(list.map((adapter) => adapter.subject))]),
    adapters: Object.freeze([...list]
      .sort((a, b) => (STATE_ORDER[a.state] ?? 9) - (STATE_ORDER[b.state] ?? 9))
      .map((adapter) => Object.freeze({ sha256: adapter.sha256, state: adapter.state }))),
  }));
}

function covering<T extends { readonly start: number; readonly end: number }>(marks: readonly T[], span: { readonly start: number; readonly end: number }): T | undefined {
  return marks.find((mark) => mark.start <= span.start && mark.end >= span.end);
}

/**
 * The words with their pieces, the trigger check's verdict on each, and the library's marks. Throws
 * WordPiecesCoverageError when the pieces do not cover the words with no gap: a reading that does not map back onto
 * the words is not shown.
 */
export function readWordPieces(
  text: string,
  pieces: readonly WordPiece[],
  library: { readonly names?: readonly string[]; readonly adapters?: readonly LibraryAdapter[] } = {},
): WordReading[] {
  const gap = wordPiecesGap(text, pieces);
  if (gap) throw new WordPiecesCoverageError(gap);
  const names = [...new Set((library.names ?? []).map((name) => name.trim()).filter((name) => name.length >= 2))];
  const nameAt = names.flatMap((name) => libraryNameSpans(text, name).map((span) => ({ ...span, name })));
  const triggerAt = adapterTriggerMarks(library.adapters ?? []).flatMap((mark) => adapterTriggerSpans(text, mark.trigger).map((span) => ({ ...span, mark })));
  return wordSpans(text).map((span) => {
    const mine = pieces.filter((piece) => piece.end > piece.start && piece.start < span.end && piece.end > span.start);
    if (wordPiecesGap(text.slice(span.start, span.end), mine.map((piece) => ({ start: Math.max(piece.start, span.start) - span.start, end: Math.min(piece.end, span.end) - span.start })))) {
      throw new WordPiecesCoverageError(`the pieces do not cover “${span.text}”`);
    }
    const trigger = covering(triggerAt, span)?.mark ?? null;
    const last = mine[mine.length - 1];
    const { verdict, words } = wordPiecesVerdict(mine, { trigger: trigger !== null, lastInWord: last ? text.slice(Math.max(last.start, span.start), Math.min(last.end, span.end)) : "" });
    return Object.freeze({
      ...span,
      pieces: Object.freeze(mine),
      verdict,
      words: Object.freeze([...words]),
      libraryName: covering(nameAt, span)?.name ?? null,
      trigger,
    });
  });
}

/** What the trigger check's rule says about a word with a word inside, in its own terms, and no further. */
export function wordPiecesAdvice(reading: Pick<WordReading, "words" | "pieces">, kind: WordRiskKind): string {
  const quoted = reading.words.map((word) => `“${word}”`).join(" and ");
  const split = reading.pieces.map((piece) => piece.text).join(" · ");
  const are = reading.words.length === 1 ? "is a piece" : "are pieces";
  const lead = `Read as ${split}: ${quoted} ${are} the vocabulary also holds as ${reading.words.length === 1 ? "a word" : "words"} on ${reading.words.length === 1 ? "its" : "their"} own.`;
  /* Only what LTX_2_5_REFERENCE "the headband again" (2026-11-15) records: one seed pair, looked at and not scored, and
     never the same words without the trigger. Nothing here says a split word is drawn, or drawn wrong. */
  return kind === "motion"
    ? `${lead} The trigger check flags such a piece because it may carry that word's meaning. That was seen once, on LTX, for Bandwidth's trigger “hband” (h · band): one seed pair, with her adapter and without it, drew a band in the hair in words that name no headwear (LTX_2_5_REFERENCE, 2026-11-15; looked at, not scored, and not rendered without the trigger).`
    : `${lead} The trigger check flags such a piece because it may carry that word's meaning. That was seen only on LTX, for Bandwidth's trigger “hband”, in one seed pair; never on this still encoder.`;
}

export function wordPiecesSummary(words: readonly Pick<WordReading, "verdict">[]): { readonly words: number; readonly split: number; readonly wordInside: number; readonly wordAndEnding: number } {
  return Object.freeze({
    words: words.length,
    split: words.filter((word) => word.verdict !== "whole").length,
    wordInside: words.filter((word) => word.verdict === "word-inside").length,
    wordAndEnding: words.filter((word) => word.verdict === "word-and-ending").length,
  });
}

/* ------------------------------------------------------------- the request */

export class WordPiecesRequestError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "WordPiecesRequestError";
  }
}

/** A pieces request: the words and their kind. Closed: an unknown key is refused by name. */
export function parseWordPiecesRequest(value: unknown): { readonly text: string; readonly kind: WordRiskKind } {
  const body = value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!body) throw new WordPiecesRequestError("A pieces request is a JSON object.");
  const unexpected = Object.keys(body).filter((key) => key !== "text" && key !== "kind");
  if (unexpected.length) throw new WordPiecesRequestError(`The pieces request has no field for ${unexpected.join(", ")}.`);
  if (typeof body.text !== "string" || !body.text.trim()) throw new WordPiecesRequestError("There are no words to split.");
  if (body.text.length > WORD_PIECES_MAX_CHARS) throw new WordPiecesRequestError(`The words are limited to ${WORD_PIECES_MAX_CHARS} characters.`);
  if (!WORD_PIECES_KINDS.includes(body.kind as WordRiskKind)) throw new WordPiecesRequestError("kind is still or motion.");
  return { text: body.text, kind: body.kind as WordRiskKind };
}
