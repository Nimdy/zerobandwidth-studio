/**
 * IS A TRIGGER A WORD IN DISGUISE? (2026-11-15, owner: "we need to figure out the trigger so users do not put
 * triggers that end up splitting anyways"). Client-safe and pure.
 *
 * A trigger is read by LTX's text encoder, not by a person. Its tokenizer splits "hband" into "h" + "band", and
 * "band" is a word the model knows. Her adapter's takes with that trigger wore headbands in one looked-at, unscored
 * seed pair (LTX_2_5_REFERENCE "the headband again", the A/B 40667aa0); the trigger was never rendered without the
 * adapter. So the useful question is not the trigger's spelling but its PIECES: a piece the model also holds as a
 * word on its own MAY carry that word's meaning into every caption the trigger is in.
 *
 * `lib/qa/trigger_tokens.py` reports the pieces from the real tokenizer (the one inside the LTX text-encoder file),
 * each with `word` (the vocabulary holds it as a whole word). This module decides what to warn about:
 *  - a piece of three or more letters that is a word ("band", "bandwidth", "zero", "isp"),
 *  - a two-letter piece only when it is a common short word ("my", "oh"), since two-letter fragments are everywhere,
 *  - the whole trigger being one word ("bob").
 * It is advice, never a refusal: the artist's trigger is stored exactly as typed, and old sets keep theirs.
 */

export interface TriggerPiece {
  /** The tokenizer's piece, with its word-start marker "▁" when it begins a word. */
  readonly piece: string;
  /** The piece without the marker. */
  readonly text: string;
  /** The vocabulary holds this piece, lower-cased, as a whole word. */
  readonly word: boolean;
}

/** The trigger at the start of a caption, and after a space: SentencePiece can split the two differently. */
export interface TriggerTokens {
  readonly trigger: string;
  readonly start: readonly TriggerPiece[];
  readonly mid: readonly TriggerPiece[];
}

/** Two-letter pieces that are words people use; any other two-letter fragment is too common to mean anything alone. */
export const TRIGGER_SHORT_WORDS: ReadonlySet<string> = new Set([
  "ad", "am", "an", "as", "at", "ax", "be", "by", "do", "go", "he", "hi", "id", "if", "in", "is", "it", "ma", "me", "my",
  "no", "of", "oh", "ok", "on", "or", "ox", "pa", "pc", "pi", "so", "to", "tv", "up", "us", "we", "yo",
]);

export type TriggerVerdict = "clean" | "word-inside" | "is-a-word";

export interface TriggerFinding {
  readonly trigger: string;
  readonly verdict: TriggerVerdict;
  /** The pieces that carry a meaning, as the tokenizer wrote them, each once. */
  readonly words: readonly string[];
  /** How a caption reads it mid-sentence: "h · band". */
  readonly split: string;
}

/**
 * THE RULE: does this piece carry a meaning of its own? A piece the vocabulary also holds as a whole word, of three
 * letters or more, or a common two-letter word. The trigger check and the Word check (lib/projects/word-pieces.ts) both
 * ask this one function, so the two tools cannot disagree about a piece. On prose the Word check alone sets a common
 * ending aside first ("hums", hum · s, is not flagged there; `WORD_ENDINGS`); this check does not.
 */
export function isMeaningfulPiece(piece: Pick<TriggerPiece, "text" | "word">): boolean {
  if (!piece.word) return false;
  return piece.text.length >= 3 || TRIGGER_SHORT_WORDS.has(piece.text.toLowerCase());
}

export function triggerFinding(tokens: TriggerTokens): TriggerFinding {
  const words = [...new Set([...tokens.start, ...tokens.mid].filter(isMeaningfulPiece).map((piece) => piece.text))];
  const whole = tokens.mid.length === 1 && tokens.mid[0].word;
  return Object.freeze({
    trigger: tokens.trigger,
    verdict: whole ? "is-a-word" : words.length ? "word-inside" : "clean",
    words: Object.freeze(words),
    split: tokens.mid.map((piece) => piece.text).join(" · "),
  });
}

const CONSONANTS = "bcdfghjklmnpqrstvwxz";

/**
 * Candidate triggers for a name, for the check to keep only the clean ones: the name's consonant skeleton
 * ("Bandwidth" → "bndwdth"), a shorter cut of it, and the skeleton's start with rolled consonants. Lower case, 4 to
 * 7 letters, no vowels after the first letter, so a candidate rarely spells a word; the tokenizer still decides.
 */
export function triggerCandidates(name: string, roll: () => number = Math.random, count = 10): readonly string[] {
  const letters = name.toLowerCase().replace(/[^a-z]/g, "");
  const skeleton = letters ? letters[0] + letters.slice(1).replace(/[aeiouy]/g, "") : "";
  const pick = () => CONSONANTS[Math.floor(roll() * CONSONANTS.length) % CONSONANTS.length];
  const out = new Set<string>();
  if (skeleton.length >= 4) out.add(skeleton.slice(0, 7));
  if (skeleton.length >= 6) out.add(skeleton.slice(0, 5));
  const stem = skeleton.slice(0, 3) || pick();
  for (let tries = 0; out.size < count && tries < count * 8; tries += 1) {
    const extra = Array.from({ length: Math.max(1, 5 - stem.length) + (tries % 2) }, pick).join("");
    out.add((stem + extra).slice(0, 7));
  }
  return Object.freeze([...out].filter((candidate) => candidate.length >= 4));
}

/** What the page says about a finding, in plain words. */
export function triggerAdvice(finding: TriggerFinding): string {
  const quoted = finding.words.map((word) => `“${word}”`).join(" and ");
  if (finding.verdict === "is-a-word") return `“${finding.trigger}” is a word LTX already knows, so the model starts from its meaning instead of learning a new one. Pick a made-up trigger.`;
  if (finding.verdict === "word-inside") return `${quoted} ${finding.words.length === 1 ? "is a word" : "are words"} LTX knows, and a piece the model holds as a word may carry that meaning into every take that names the trigger ("hband" reads as h · band; her takes with it wore headbands in one looked-at seed pair). Pick a trigger whose pieces mean nothing.`;
  return "No real word inside: the model has to learn this one from your pictures. Type it the same way in every caption.";
}
