/**
 * THE WORDS A PUBLISHED FILE MUST NOT CARRY (pure).
 *
 * Every raw ComfyUI output holds the artist's prompt: `SaveVideo` writes the
 * whole prompt graph into the container's `prompt` tag unless ComfyUI runs
 * with `--disable-metadata` (comfy_extras/nodes_video.py:185-190), and the
 * Spark's does not. Stripping the tag is not the proof; the proof is a byte
 * search of the stripped file for the words themselves. This module makes
 * the search: from the texts a Run's receipt bound (every string of three or
 * more words in its graph and its declared bindings), it builds overlapping
 * word windows and looks for each one in the file's bytes.
 *
 * Windows, not whole strings, because the graph reaches a file JSON-escaped:
 * a quote, a newline or a non-ASCII letter changes the bytes of a sentence,
 * never of the words between them. Three words at a time, because two common
 * words ("in the") would match any binary by chance and a whole sentence would
 * miss an escaped one. A report names how many windows leaked and where, and
 * never repeats a window: an error message is logged, and the words are
 * private.
 */

/** Words in a window. */
export const PUBLISH_WINDOW_WORDS = 3;
/** A window shorter than this is too common to mean anything in a binary. */
export const PUBLISH_WINDOW_MIN_CHARS = 12;
/** Markers of a ComfyUI prompt graph: a file carrying any of these carries a graph. */
export const PUBLISH_GRAPH_MARKERS: readonly string[] = Object.freeze(["\"class_type\"", "\"inputs\"", "\"_meta\""]);

function wordsOf(text: string): string[] {
  return text.split(/[\s"\\]+/u).map((word) => word.trim()).filter((word) => word.length > 0);
}

/**
 * The windows to search for: every run of PUBLISH_WINDOW_WORDS consecutive
 * words in each text (a text of fewer words is one window), at least
 * PUBLISH_WINDOW_MIN_CHARS long, de-duplicated. Case is kept: the file holds
 * the words as bound.
 */
export function publishSearchWindows(texts: readonly string[]): string[] {
  const windows = new Set<string>();
  for (const text of texts) {
    const words = wordsOf(text);
    if (words.length === 0) continue;
    const span = Math.min(PUBLISH_WINDOW_WORDS, words.length);
    for (let start = 0; start + span <= words.length; start += 1) {
      const window = words.slice(start, start + span).join(" ");
      if (window.length >= PUBLISH_WINDOW_MIN_CHARS) windows.add(window);
    }
  }
  return [...windows];
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/**
 * The texts a graph and its bindings carry: every string with at least two
 * spaces (a phrase, not a filename or an enum), from any depth. A filename
 * never qualifies, so a clip's own name is not mistaken for a leak.
 */
export function publishTextsFrom(...sources: readonly unknown[]): string[] {
  const texts = new Set<string>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 12) return;
    if (typeof value === "string") {
      if ((value.match(/\s/gu) ?? []).length >= 2) texts.add(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
      return;
    }
    const record = object(value);
    if (record) for (const entry of Object.values(record)) visit(entry, depth + 1);
  };
  for (const source of sources) visit(source, 0);
  return [...texts];
}

export interface PublishLeakReport {
  /** Windows searched for (their count only: the windows are the artist's words). */
  readonly windowsSearched: number;
  /** How many of them the bytes hold. */
  readonly windowsFound: number;
  /** Byte offsets of the first few finds, for whoever has to look. */
  readonly offsets: readonly number[];
  /** Graph markers found (these are not private, so they are named). */
  readonly graphMarkers: readonly string[];
}

/**
 * A window as Python's `json.dumps` writes it by default (`ensure_ascii`):
 * every non-ASCII character as a `\uXXXX` escape (a surrogate pair above the
 * BMP). ComfyUI writes its graph metadata that way, so a window with an
 * accented word is searched in both spellings.
 */
export function jsonAsciiSpelling(window: string): string {
  let out = "";
  for (let index = 0; index < window.length; index += 1) {
    const code = window.charCodeAt(index);
    out += code < 0x80 ? window[index] : `\\u${code.toString(16).padStart(4, "0")}`;
  }
  return out;
}

/* The rolling hash reads this many bytes; every pattern (the shortest graph marker is 7) is at least this long. */
const HASH_SPAN = 7;
const HASH_BASE = 257;

function rollingPower(): number {
  let power = 1;
  for (let index = 1; index < HASH_SPAN; index += 1) power = Math.imul(power, HASH_BASE);
  return power;
}

function prefixHash(bytes: Uint8Array, at: number): number {
  let hash = 0;
  for (let index = 0; index < HASH_SPAN; index += 1) hash = (Math.imul(hash, HASH_BASE) + bytes[at + index]) | 0;
  return hash;
}

function matchesAt(haystack: Uint8Array, at: number, needle: Uint8Array): boolean {
  if (at + needle.length > haystack.length) return false;
  for (let index = 0; index < needle.length; index += 1) if (haystack[at + index] !== needle[index]) return false;
  return true;
}

/**
 * Search a file's bytes for the windows and the graph markers, in ONE pass
 * (Rabin-Karp over each pattern's first seven bytes, every candidate checked
 * byte for byte): a published film can be hundreds of MB, and a search per
 * window would read it hundreds of times.
 */
export function findPublishLeaks(bytes: Uint8Array, windows: readonly string[]): PublishLeakReport {
  interface Pattern { readonly needle: Uint8Array; readonly window: number | null; readonly marker: string | null }
  const patterns: Pattern[] = [];
  windows.forEach((window, index) => {
    const spellings = new Set([window, jsonAsciiSpelling(window)]);
    for (const spelling of spellings) patterns.push({ needle: new Uint8Array(Buffer.from(spelling, "utf8")), window: index, marker: null });
  });
  for (const marker of PUBLISH_GRAPH_MARKERS) patterns.push({ needle: new Uint8Array(Buffer.from(marker, "utf8")), window: null, marker });
  const byPrefix = new Map<number, Pattern[]>();
  for (const pattern of patterns) {
    if (pattern.needle.length < HASH_SPAN) throw new Error("A publish search pattern is shorter than the rolling hash reads.");
    const key = prefixHash(pattern.needle, 0);
    const list = byPrefix.get(key);
    if (list) list.push(pattern);
    else byPrefix.set(key, [pattern]);
  }
  const foundWindows = new Map<number, number>();
  const foundMarkers = new Set<string>();
  if (bytes.length >= HASH_SPAN) {
    const power = rollingPower();
    let hash = prefixHash(bytes, 0);
    for (let at = 0; ; at += 1) {
      const candidates = byPrefix.get(hash);
      if (candidates) {
        for (const pattern of candidates) {
          if (!matchesAt(bytes, at, pattern.needle)) continue;
          if (pattern.window !== null && !foundWindows.has(pattern.window)) foundWindows.set(pattern.window, at);
          if (pattern.marker !== null) foundMarkers.add(pattern.marker);
        }
      }
      if (at + HASH_SPAN >= bytes.length) break;
      hash = (Math.imul((hash - Math.imul(bytes[at], power)) | 0, HASH_BASE) + bytes[at + HASH_SPAN]) | 0;
    }
  }
  const offsets = [...foundWindows.values()].sort((a, b) => a - b).slice(0, 8);
  return {
    windowsSearched: windows.length,
    windowsFound: foundWindows.size,
    offsets,
    graphMarkers: PUBLISH_GRAPH_MARKERS.filter((marker) => foundMarkers.has(marker)),
  };
}

/** True when a report found nothing: no window of the artist's words and no graph marker. */
export function publishReportIsClean(report: PublishLeakReport): boolean {
  return report.windowsFound === 0 && report.graphMarkers.length === 0;
}
