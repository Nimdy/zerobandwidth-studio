/**
 * A QWEN-LIKE TOKEN COUNT FOR TESTS THAT MUST SEE A REAL PROMPT'S SIZE.
 *
 * The Director's pack tests counted `characters / 4`. That rule cannot see the
 * one thing that makes a built Film's production table expensive: Qwen's
 * pre-tokenizer splits EVERY DIGIT into its own token, so a UUID costs about
 * 25 tokens and a SHA-256 about 50, where `/4` charges 9 and 16. A table of
 * forty Shots whose rows carry three UUIDs each is several times the size the
 * tests believed, and a 7-Shot fixture never came near the budget.
 *
 * This applies Qwen2/Qwen3's own pre-tokenizer pattern (the `tokenizer.json`
 * of `Qwen3-4B-Instruct-2507`, the Director brain), then estimates byte-pair
 * pieces per pre-token: one per digit, one per ordinary word, more for a long
 * letter run, an all-capitals word or a punctuation run, with camelCase humps
 * counted as separate words. It is an ESTIMATE, not the tokenizer.
 *
 * CALIBRATED 2026-11-23 against the brain's own `/tokenize` on the Spark: 28
 * texts and 24,590 real tokens (the sections and turns of take 7's Director
 * pack, six AGENTS.md paragraphs, one artist message). Estimate over real:
 * mean 1.095, range 0.99 to 1.23; the 20,326-token production JSON read 1.096.
 * The constants below were chosen so that no text was under-counted by more
 * than 1%: an estimator that under-counts lets a test pass a pack the real
 * brain refuses. `scripts/director-pack-size.mjs --count verify` records both
 * counts for every text it measures, which is how to re-check this.
 *
 * Framing follows `brainPromptTokens` exactly: contents joined by "\n", plus
 * `BRAIN_TEMPLATE_TOKENS_PER_MESSAGE` (8) per message.
 */

/* Qwen2/Qwen3 pre-tokenizer, with the case-insensitive contraction group spelled out for JavaScript. */
const PRETOKEN = /'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD]|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu;

/** Letters one vocabulary entry usually covers before a word splits. */
const WORD_LETTERS = 7;
/** Letters per further piece once a word is longer than one entry. */
const LETTERS_PER_PIECE = 5;
/** Letters per piece of an all-capitals word, which the vocabulary covers poorly. */
const CAPITALS_PER_PIECE = 4;
/** Punctuation and symbol characters per piece. */
const SYMBOLS_PER_PIECE = 1.5;

function wordPieces(letters) {
  return letters <= WORD_LETTERS ? 1 : 1 + Math.ceil((letters - WORD_LETTERS) / LETTERS_PER_PIECE);
}

function piecesOf(token) {
  if (/^\p{N}$/u.test(token) || /^\s+$/u.test(token)) return 1;
  const run = token.match(/\p{L}+/u)?.[0];
  if (run) {
    // A leading space or symbol rides on the word's own entry.
    if (run.length >= 2 && /\p{Lu}/u.test(run) && run === run.toUpperCase()) return Math.max(1, Math.ceil(run.length / CAPITALS_PER_PIECE));
    return run.split(/(?<=\p{Ll})(?=\p{Lu})/u).reduce((total, segment) => total + wordPieces(segment.length), 0);
  }
  const symbols = token.replace(/^ /, "").replace(/[\r\n]+$/, "");
  // Non-ASCII symbols (an em dash, a curly quote) are multi-byte and cost a piece each.
  const wide = [...symbols].filter((character) => character.codePointAt(0) > 0x7f).length;
  return Math.max(1, Math.ceil((symbols.length - wide) / SYMBOLS_PER_PIECE) + wide);
}

/** Estimated tokens of one text. */
export function qwenTokenEstimate(text) {
  let total = 0;
  for (const match of String(text).matchAll(PRETOKEN)) total += piecesOf(match[0]);
  return total;
}

export const QWEN_ESTIMATE_TEMPLATE_TOKENS_PER_MESSAGE = 8;

/** A drop-in `countTokens` for `buildDirectorContextPack`, with `brainPromptTokens`' framing. */
export function qwenPromptTokens(messages) {
  return qwenTokenEstimate(messages.map((message) => message.content).join("\n"))
    + messages.length * QWEN_ESTIMATE_TEMPLATE_TOKENS_PER_MESSAGE;
}
