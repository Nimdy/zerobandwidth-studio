import { planningReader as read, type PlanningParse } from "./director-types";
import type { PlanningFinding } from "./planning-findings";
import type { PlanningSongDigest, PlanningWordsDigest } from "./sources";

/**
 * THE SONG NOTES (ARTIST_DIRECTOR_DESIGN §3.4 S3): what the Director heard in
 * the song and read in the artist's words, before any look is pitched.
 *
 *   sectionMoods     one per measured section, in order: the mood and the
 *                    evidence it was heard in (a layer entering, a lyric)
 *   imageryQuotes    the artist's and the song's own images, VERBATIM -- a
 *                    quote that is not in the words is dropped and reported,
 *                    never kept as if it were theirs
 *   voiceRoles       who sings what, as the tag or the words say
 *   harmonicTurns    where the harmony turns, in the tag's or the words' terms
 *   pieceIsNot       what this piece must never MEAN: a meaning, never a
 *                    picture ban (the wow lab, 2026-09-25)
 *   contradictions   where the artist's words and the measured file disagree
 *                    ("the songbook plans 4:45; the file is 3:17"): the audio
 *                    decides time and the words decide meaning (owner, 2026-09-24)
 *
 * NO PREMISE (design S3, R10, Q3): the notes read; they do not invent the film.
 *
 * Pure and client-importable: the planning card reads the same shape.
 */

export type SongNotesQuoteSource = "treatment" | "brief" | "lyrics" | "tag";
const QUOTE_SOURCES: readonly SongNotesQuoteSource[] = ["treatment", "brief", "lyrics", "tag"];

export interface SongNotesV1 {
  readonly version: 1;
  readonly sectionMoods: readonly { readonly sectionIndex: number; readonly mood: string; readonly evidence: string }[];
  readonly imageryQuotes: readonly { readonly quote: string; readonly source: SongNotesQuoteSource }[];
  readonly voiceRoles: readonly { readonly voice: string; readonly role: string }[];
  readonly harmonicTurns: readonly { readonly where: string; readonly turn: string }[];
  readonly pieceIsNot: readonly string[];
  readonly contradictions: readonly { readonly about: string; readonly artistWords: string; readonly measured: string }[];
}

function readNotes(value: unknown, path: string): SongNotesV1 {
  const raw = read.object(value, path);
  if (raw.version !== undefined && raw.version !== 1) read.fail(`${path}.version`, "must be 1");
  return {
    version: 1,
    sectionMoods: read.list(raw.sectionMoods, `${path}.sectionMoods`, (entry, at) => {
      const row = read.object(entry, at);
      return {
        sectionIndex: read.number(row.sectionIndex, `${at}.sectionIndex`, { integer: true, min: 0 }),
        mood: read.text(row.mood, `${at}.mood`, { max: 240 }).trim(),
        evidence: read.text(row.evidence ?? "", `${at}.evidence`, { allowEmpty: true, max: 300 }).trim(),
      };
    }, { max: 256 }),
    imageryQuotes: read.list(raw.imageryQuotes ?? [], `${path}.imageryQuotes`, (entry, at) => {
      const row = read.object(entry, at);
      return {
        quote: read.text(row.quote, `${at}.quote`, { max: 400 }).trim(),
        source: read.oneOf(row.source, `${at}.source`, QUOTE_SOURCES),
      };
    }, { max: 64 }),
    voiceRoles: read.list(raw.voiceRoles ?? [], `${path}.voiceRoles`, (entry, at) => {
      const row = read.object(entry, at);
      return { voice: read.text(row.voice, `${at}.voice`, { max: 120 }).trim(), role: read.text(row.role, `${at}.role`, { max: 300 }).trim() };
    }, { max: 16 }),
    harmonicTurns: read.list(raw.harmonicTurns ?? [], `${path}.harmonicTurns`, (entry, at) => {
      const row = read.object(entry, at);
      return { where: read.text(row.where, `${at}.where`, { max: 160 }).trim(), turn: read.text(row.turn, `${at}.turn`, { max: 300 }).trim() };
    }, { max: 32 }),
    pieceIsNot: read.texts(raw.pieceIsNot ?? [], `${path}.pieceIsNot`, 300).map((entry) => entry.trim()),
    contradictions: read.list(raw.contradictions ?? [], `${path}.contradictions`, (entry, at) => {
      const row = read.object(entry, at);
      return {
        about: read.text(row.about, `${at}.about`, { max: 160 }).trim(),
        artistWords: read.text(row.artistWords ?? "", `${at}.artistWords`, { allowEmpty: true, max: 400 }).trim(),
        measured: read.text(row.measured ?? "", `${at}.measured`, { allowEmpty: true, max: 400 }).trim(),
      };
    }, { max: 32 }),
  };
}

/** The stored notes, or why they are not notes. */
export function parseSongNotesV1(value: unknown): PlanningParse<SongNotesV1> {
  return read.guarded("The song notes", () => readNotes(value, "notes"));
}

/**
 * The notes for SOME sections, as one page of a paged read writes them: its
 * moods must cover exactly the sections it was shown, in order, once each.
 */
export function parseSongNotesPage(value: unknown, sectionIndexes: readonly number[]): PlanningParse<SongNotesV1> {
  return read.guarded("The song notes", () => {
    const notes = readNotes(value, "notes");
    const got = notes.sectionMoods.map((row) => row.sectionIndex);
    if (got.length !== sectionIndexes.length || got.some((index, at) => index !== sectionIndexes[at])) {
      read.fail("notes.sectionMoods", `must give one mood for each section ${sectionIndexes.join(", ")}, in order; it gave ${got.join(", ") || "none"}`);
    }
    return notes;
  });
}

/* ------------------------------------------------------------ verbatim -- */

/* Quotes are compared as words: curly quotes, dashes, ellipses and runs of space are one thing, and case is not a paraphrase. */
function comparable(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201f\u2033]/g, "\"")
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Every text a quote of each source may come from. */
export function songNotesQuoteCorpus(words: PlanningWordsDigest, song: PlanningSongDigest | null): Readonly<Record<SongNotesQuoteSource, string>> {
  const tag = song?.tag;
  return {
    treatment: comparable(words.treatment),
    brief: comparable(words.brief),
    lyrics: comparable((tag?.sections ?? []).flatMap((section) => section.lyrics).join("\n")),
    tag: comparable([...(tag?.preamble ?? []), ...(tag?.sections ?? []).flatMap((section) => [section.header, ...section.notes])].join("\n")),
  };
}

/**
 * The notes with every quote that is not VERBATIM in its named source (or,
 * failing that, in any of this project's words) dropped, and a finding for
 * each drop. A quote the brain paraphrased is not the artist's words, and a
 * later pass reading it as theirs would build on something nobody wrote.
 */
export function songNotesVerbatim(
  notes: SongNotesV1,
  corpus: Readonly<Record<SongNotesQuoteSource, string>>,
): { readonly notes: SongNotesV1; readonly findings: readonly PlanningFinding[] } {
  const findings: PlanningFinding[] = [];
  const anywhere = (quote: string) => (Object.values(corpus) as string[]).some((text) => text.includes(quote));
  const kept = notes.imageryQuotes.filter((row, index) => {
    const quote = comparable(row.quote);
    if (quote.length > 0 && (corpus[row.source].includes(quote) || anywhere(quote))) return true;
    findings.push({
      code: "QUOTE",
      severity: "report",
      path: `imageryQuotes[${index}]`,
      match: row.quote,
      message: `"${row.quote}" is not word for word in the ${row.source} or anywhere else in this project's words, so it was dropped: a quote is the artist's or the song's, never a paraphrase.`,
      measuredRef: "design §3.4 S3 (quotes verbatim)",
    });
    return false;
  });
  notes.contradictions.forEach((row, index) => {
    const quote = comparable(row.artistWords);
    if (quote && !anywhere(quote)) {
      findings.push({
        code: "QUOTE",
        severity: "report",
        path: `contradictions[${index}].artistWords`,
        match: row.artistWords,
        message: `"${row.artistWords}" is not word for word in this project's words; the contradiction is kept, and its quote should be checked.`,
        measuredRef: "design §3.4 S3 (quotes verbatim)",
      });
    }
  });
  return { notes: { ...notes, imageryQuotes: kept }, findings };
}

/**
 * Pages merged into one set of notes, in page order: moods by section, and
 * the rest joined with exact repeats dropped. A paged read is still one read
 * of the whole song: nothing in any page is left out.
 */
export function mergeSongNotesPages(pages: readonly SongNotesV1[]): SongNotesV1 {
  const unique = <T>(rows: readonly T[], key: (row: T) => string): T[] => {
    const seen = new Set<string>();
    return rows.filter((row) => {
      const k = key(row);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const moods = new Map<number, { sectionIndex: number; mood: string; evidence: string }>();
  for (const page of pages) {
    for (const row of page.sectionMoods) {
      const seen = moods.get(row.sectionIndex);
      moods.set(row.sectionIndex, seen
        ? { sectionIndex: row.sectionIndex, mood: seen.mood, evidence: [seen.evidence, row.evidence].filter(Boolean).join("; ").slice(0, 300) }
        : { ...row });
    }
  }
  return {
    version: 1,
    sectionMoods: [...moods.values()].sort((a, b) => a.sectionIndex - b.sectionIndex),
    imageryQuotes: unique(pages.flatMap((page) => page.imageryQuotes), (row) => comparable(row.quote)),
    voiceRoles: unique(pages.flatMap((page) => page.voiceRoles), (row) => comparable(`${row.voice}|${row.role}`)),
    harmonicTurns: unique(pages.flatMap((page) => page.harmonicTurns), (row) => comparable(`${row.where}|${row.turn}`)),
    pieceIsNot: unique(pages.flatMap((page) => page.pieceIsNot), comparable),
    contradictions: unique(pages.flatMap((page) => page.contradictions), (row) => comparable(row.about)),
  };
}
