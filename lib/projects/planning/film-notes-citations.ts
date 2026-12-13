import type { FilmNotesPage } from "./film-notes";

export interface FilmNotesCitation {
  readonly id: string;
  readonly kind: "line" | "prefix" | "after" | "number" | "quote";
  /** UTF-16 boundaries within the held page. The model selects ids, never these offsets. */
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly completeLine: boolean;
}

/**
 * Lexical candidates, not a screenplay interpretation. No candidate asserts a
 * heading, speaker, spoken turn or duration. The planner chooses those roles;
 * code retains the exact source slice, including leading whitespace and CRLF.
 */
export function filmNotesCitationCatalog(page: FilmNotesPage): readonly FilmNotesCitation[] {
  const entries: FilmNotesCitation[] = [];
  let lineNumber = 0;
  for (const match of page.text.matchAll(/[^\r\n]+|\r\n|\r|\n/g)) {
    if (/^[\r\n]/.test(match[0])) continue;
    const text = match[0], start = match.index, end = start + text.length, id = `L${++lineNumber}`;
    const completeLine = !(start === 0 && page.continuedBefore) && !(end === page.text.length && page.continuedAfter);
    const add = (suffix: string, kind: FilmNotesCitation["kind"], from: number, through: number) => {
      if (through > from) entries.push(Object.freeze({ id: id + suffix, kind, start: start + from, end: start + through,
        text: text.slice(from, through), completeLine }));
    };
    add("", "line", 0, text.length);
    const colon = text.indexOf(":");
    if (colon >= 0) {
      add(":prefix", "prefix", 0, colon + 1);
      add(":after", "after", colon + 1, text.length);
    }
    let number = 0;
    for (const value of text.matchAll(/\d+(?:\.\d+)?/g)) add(`:number${++number}`, "number", value.index, value.index + value[0].length);
    let quote = 0;
    // Apostrophes between letters are not opening quotation marks. These are
    // offered candidates only; unmatched/ambiguous prose remains source text.
    const endings: Readonly<Record<string, string>> = { '"': '"', "'": "'", "“": "”", "‘": "’" };
    for (let at = 0; at < text.length; at++) {
      const close = endings[text[at]];
      if (!close || (at > 0 && /[\p{L}\p{N}\\]/u.test(text[at - 1]))) continue;
      let stop = at + 1;
      while (stop < text.length && (text[stop] !== close || text[stop - 1] === "\\"
        || (close === "'" && /[\p{L}\p{N}]/u.test(text[stop - 1]) && /[\p{L}\p{N}]/u.test(text[stop + 1] ?? "")))) stop++;
      if (stop < text.length) { add(`:quote${++quote}`, "quote", at, stop + 1); at = stop; }
    }
  }
  return Object.freeze(entries);
}
