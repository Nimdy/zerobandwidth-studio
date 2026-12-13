/**
 * THE SPAN MACHINERY (Visualize v2, rows 5 and 4): which stored texts hold
 * each run of words in a bound instruction, found BY EXACT PHRASE and never by
 * likeness. Where words occur, not where they were copied from: nothing
 * records which record a composer read. Pure and client-safe; The Thread uses it on every
 * bound instruction and planning text of a shot, and The Unmade reuses it on
 * the Director's unmade answers.
 *
 * A text is split into word tokens. From each token the longest run of whole
 * words that occurs, word-bounded, in some source is taken as one span; a run
 * shorter than FILM_SPAN_MIN_WORDS words or FILM_SPAN_MIN_CHARS characters is
 * not a finding ("of the" is in everything) and is left unattributed, as is
 * any word no source holds. HOW each span was found is said on it:
 *
 *   exact      the span's characters occur verbatim in the source
 *   caseless   the same characters with only letter case changed (a
 *              composer capitalising a sentence start, "turns sharply" in the
 *              plan and "Turns sharply" in the prompt); weaker, and labelled so
 *   none       no source holds it: composed by code this build does not
 *              carry, typed by hand, or from a record nobody stored
 *
 * Sources carry an ORDER, upstream first (the artist's words, the song notes,
 * the look, the designs, the section plan, the shot plan). A span names the
 * most DOWNSTREAM source that holds it (`from`: the nearest record upstream of
 * the text that holds those words) and the most UPSTREAM one (`origin`: where
 * those words first appear on the thread). A source marked `fallback` (this build's
 * composer templates) is consulted only where no other source holds the run:
 * it describes today's code, not the code that ran on the Run's day.
 *
 * Nothing here claims why a word is there. Two sources that both hold a
 * phrase are both named; a phrase that was reworded is not found.
 */

export const FILM_SPAN_MIN_WORDS = 3;
export const FILM_SPAN_MIN_CHARS = 12;

export type FilmSpanMatch = "exact" | "caseless" | "none";

export interface FilmSpanSource {
  readonly id: string;
  readonly label: string;
  /** Upstream first: a lower order is earlier in the making. */
  readonly order: number;
  /** Separate strings (fields); a phrase never runs across two of them. */
  readonly texts: readonly string[];
  /** Consulted only where no ordinary source holds the run (this build's composer templates). */
  readonly fallback?: boolean;
}

export interface FilmSpan {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly match: FilmSpanMatch;
  /** The most downstream source holding the span, or null when none does. */
  readonly from: string | null;
  /** The most upstream source holding the span, or null when none does. */
  readonly origin: string | null;
  /** Every source holding it, upstream first. */
  readonly sources: readonly string[];
}

interface Token {
  readonly start: number;
  readonly end: number;
}

const WORD = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const SEPARATOR = "\n\u0001\n";

export function filmSpanTokens(text: string): Token[] {
  return [...text.matchAll(WORD)].map((match) => ({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length }));
}

function bounded(haystack: string, index: number, length: number): boolean {
  const before = index > 0 ? haystack[index - 1] : "";
  const after = index + length < haystack.length ? haystack[index + length] : "";
  return !(before && WORD_CHAR.test(before)) && !(after && WORD_CHAR.test(after));
}

/**
 * Where `phrase` occurs in `haystack` as whole words, or -1. `caseless`
 * compares with letter case folded (the index is into the folded text, which
 * is the same length for every script this project writes in).
 */
export function findFilmPhrase(haystack: string, phrase: string, how: "exact" | "caseless" = "exact"): number {
  if (!phrase) return -1;
  const hay = how === "caseless" ? haystack.toLowerCase() : haystack;
  const needle = how === "caseless" ? phrase.toLowerCase() : phrase;
  let from = 0;
  while (from <= hay.length - needle.length) {
    const index = hay.indexOf(needle, from);
    if (index < 0) return -1;
    if (bounded(hay, index, needle.length)) return index;
    from = index + 1;
  }
  return -1;
}

/** A run long enough to be a finding rather than a coincidence of common words. */
export function filmSpanQualifies(text: string, words: number): boolean {
  return words >= FILM_SPAN_MIN_WORDS && text.length >= FILM_SPAN_MIN_CHARS;
}

interface PreparedSource {
  readonly source: FilmSpanSource;
  readonly joined: string;
}

function prepare(sources: readonly FilmSpanSource[]): PreparedSource[] {
  return sources.map((source) => ({ source, joined: source.texts.filter((text) => typeof text === "string" && text.length > 0).join(SEPARATOR) }));
}

/** The longest run from token `i` that some of `sources` hold, and which of them hold it. */
function longestFrom(text: string, tokens: readonly Token[], i: number, sources: readonly PreparedSource[], how: "exact" | "caseless"): { j: number; ids: string[] } | null {
  let best: { j: number; ids: string[] } | null = null;
  let candidates = sources;
  for (let j = i; j < tokens.length; j += 1) {
    const phrase = text.slice(tokens[i].start, tokens[j].end);
    const holding = candidates.filter((entry) => findFilmPhrase(entry.joined, phrase, how) >= 0);
    if (holding.length === 0) break;
    best = { j, ids: holding.map((entry) => entry.source.id) };
    /* A longer run is held only by sources that hold this one. */
    candidates = holding;
  }
  return best;
}

/**
 * The text as spans, each found by exact phrase (or, labelled, with case
 * folded) in the sources, or found nowhere. The spans cover every word of the
 * text in order; the characters between words belong to the span before them.
 */
export function filmAttributeSpans(text: string, sources: readonly FilmSpanSource[]): FilmSpan[] {
  const tokens = filmSpanTokens(text);
  const prepared = prepare(sources);
  const ordinary = prepared.filter((entry) => !entry.source.fallback);
  const fallback = prepared.filter((entry) => entry.source.fallback);
  const order = new Map(sources.map((source) => [source.id, source.order]));
  const spans: { i: number; j: number; match: FilmSpanMatch; ids: string[] }[] = [];
  let i = 0;
  while (i < tokens.length) {
    const qualifies = (found: { j: number } | null) => found !== null && filmSpanQualifies(text.slice(tokens[i].start, tokens[found.j].end), found.j - i + 1);
    const exact = longestFrom(text, tokens, i, ordinary, "exact");
    const caseless = longestFrom(text, tokens, i, ordinary, "caseless");
    let chosen: { j: number; ids: string[]; match: FilmSpanMatch } | null = null;
    if (qualifies(exact)) chosen = { ...exact!, match: "exact" };
    /* Case folded only where it finds a longer run than the exact one: the exact reading wins a tie. */
    if (qualifies(caseless) && (!chosen || caseless!.j > chosen.j)) chosen = { ...caseless!, match: "caseless" };
    if (!chosen) {
      const code = longestFrom(text, tokens, i, fallback, "exact");
      if (qualifies(code)) chosen = { ...code!, match: "exact" };
    }
    if (chosen) {
      spans.push({ i, j: chosen.j, match: chosen.match, ids: chosen.ids });
      i = chosen.j + 1;
      continue;
    }
    const previous = spans[spans.length - 1];
    if (previous && previous.match === "none" && previous.j === i - 1) previous.j = i;
    else spans.push({ i, j: i, match: "none", ids: [] });
    i += 1;
  }
  return spans.map((span, index) => {
    const start = index === 0 ? 0 : tokens[span.i].start;
    const end = index === spans.length - 1 ? text.length : tokens[spans[index + 1].i].start;
    const ids = [...span.ids].sort((left, right) => (order.get(left) ?? 0) - (order.get(right) ?? 0));
    return {
      start,
      end,
      text: text.slice(start, end),
      match: span.match,
      from: ids.length ? ids[ids.length - 1] : null,
      origin: ids.length ? ids[0] : null,
      sources: ids,
    };
  });
}

export interface FilmSharedPhrase {
  readonly phrase: string;
  readonly words: number;
  readonly how: "exact" | "caseless";
  /** Index of the text (in the list searched) the phrase was taken from. */
  readonly textIndex: number;
  /** Where the phrase sits in the haystack. */
  readonly at: number;
}

/**
 * The longest run of whole words any of `texts` shares with `haystack`, found
 * exactly (or, only when no exact run qualifies, with case folded), or null
 * when no qualifying run is shared. What locates the paragraph of the
 * artist's words an idea first appears in: a phrase, never a likeness.
 */
export function filmLongestSharedPhrase(texts: readonly string[], haystack: string): FilmSharedPhrase | null {
  for (const how of ["exact", "caseless"] as const) {
    let best: FilmSharedPhrase | null = null;
    texts.forEach((text, textIndex) => {
      const tokens = filmSpanTokens(text);
      for (let i = 0; i < tokens.length; i += 1) {
        let found: { j: number; at: number } | null = null;
        for (let j = i; j < tokens.length; j += 1) {
          const at = findFilmPhrase(haystack, text.slice(tokens[i].start, tokens[j].end), how);
          if (at < 0) break;
          found = { j, at };
        }
        if (!found) continue;
        const phrase = text.slice(tokens[i].start, tokens[found.j].end);
        const words = found.j - i + 1;
        if (!filmSpanQualifies(phrase, words)) continue;
        if (!best || words > best.words || (words === best.words && phrase.length > best.phrase.length)) best = { phrase, words, how, textIndex, at: found.at };
      }
    });
    if (best) return best;
  }
  return null;
}

/**
 * The words a source file's code can write: the contents of its string and
 * template literals, comments left out, a template split at each `${...}`
 * (a phrase never runs through an interpolation, nor through a phrase bank's
 * "{side}" placeholder), and literals joined with `+` read as one. What a span may be credited to as "this build's composer";
 * a comment that happens to hold a phrase is not the code writing it.
 */
export function filmCodeStringLiterals(source: string): string[] {
  const out: string[] = [];
  const nested: string[] = [];
  let pending: string | null = null;
  let lastEnd = -1;
  let i = 0;
  const flush = () => {
    if (pending !== null && pending.trim().length > 0) out.push(pending);
    pending = null;
  };
  while (i < source.length) {
    const c = source[i];
    if (c === "/" && source[i + 1] === "/") {
      const end = source.indexOf("\n", i);
      i = end < 0 ? source.length : end;
      continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? source.length : end + 2;
      continue;
    }
    if (c !== '"' && c !== "'" && c !== "`") {
      i += 1;
      continue;
    }
    const parts: string[] = [];
    let buffer = "";
    let j = i + 1;
    while (j < source.length && source[j] !== c) {
      if (source[j] === "\\") {
        const next = source[j + 1] ?? "";
        buffer += next === "n" ? "\n" : next === "t" ? "\t" : next;
        j += 2;
        continue;
      }
      if (c !== "`" && source[j] === "\n") break;
      if (c === "`" && source[j] === "$" && source[j + 1] === "{") {
        parts.push(buffer);
        buffer = "";
        let depth = 1;
        const from = j + 2;
        j += 2;
        while (j < source.length && depth > 0) {
          if (source[j] === "{") depth += 1;
          else if (source[j] === "}") depth -= 1;
          j += 1;
        }
        /* The expression's own literals ("stay exactly as they are" in a ternary) are words the code writes too. */
        nested.push(...filmCodeStringLiterals(source.slice(from, j - 1)));
        continue;
      }
      buffer += source[j];
      j += 1;
    }
    parts.push(buffer);
    const joined = pending !== null && /^[\s+]*\+[\s+]*$/u.test(source.slice(lastEnd, i));
    if (joined) {
      pending += parts[0];
      if (parts.length > 1) {
        flush();
        for (const part of parts.slice(1, -1)) if (part.trim()) out.push(part);
        pending = parts[parts.length - 1];
      }
    } else {
      flush();
      for (const part of parts.slice(0, -1)) if (part.trim()) out.push(part);
      pending = parts[parts.length - 1];
    }
    lastEnd = j + 1;
    i = j + 1;
  }
  flush();
  out.push(...nested);
  /* A "{name}" placeholder in a phrase-bank template is filled like an interpolation. */
  return out.flatMap((text) => text.split(/\{[A-Za-z][A-Za-z0-9]*\}/u)).filter((text) => /\p{L}/u.test(text));
}
