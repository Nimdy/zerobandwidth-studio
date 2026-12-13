import type { PlanningProvisionalPitch } from "@/lib/api-client";
import type { FilmLookMaterial } from "./film-look";
import { PITCH_LETTERS, pitchStyleWords, type PitchLetter } from "./look-types";
import { namedColour } from "./named-colours";

/**
 * THE THREE PLACEHOLDERS FILL AS EACH PITCH COMPLETES (owner, 2026-11-16: "we
 * shoudl show the three placeholders and load them as they complete and not
 * just wait for them all to complete"). One planner call writes all three
 * pitches, about 9.5k characters of JSON, and the live progress carried only
 * its first 6,000 characters as text. This reads the streaming answer and
 * returns every pitch object in the root `pitches` array that has CLOSED, in
 * order, mapped to the few fields a placeholder shows.
 *
 * Unvalidated by construction: nothing here parses the pitch through the
 * contract, and nothing reads it as a draft. Hex comes from the shared
 * named-colour table by name (a colour outside it is left out), a style
 * selector is shown as the artist style's own words, and a `locationId` is
 * kept only when it names one of the film's library places.
 *
 * Pure and client-importable (no Node import): the stage kit runs one reader
 * per planner call, and a screen may use `readProvisionalPitches` to check
 * what arrives on the live progress before showing it.
 */

/**
 * Finds closed pitch objects in streaming JSON text, incrementally: each push
 * scans only what was appended since the last one. The text is the whole
 * answer so far; a text that does not extend the last one starts a new scan.
 */
export class ClosedPitchScanner {
  private text = "";
  private at = 0;
  private depth = 0;
  private inString = false;
  private escaped = false;
  private stringStart = -1;
  private lastString: string | null = null;
  private rootKey: string | null = null;
  private inPitches = false;
  private pitchStart = -1;
  private done = false;
  private readonly found: string[] = [];

  /** Every closed pitch object's exact text so far, oldest first. */
  push(text: string): readonly string[] {
    if (!text.startsWith(this.text)) this.reset();
    this.text = text;
    for (; this.at < text.length && !this.done; this.at += 1) {
      const char = text[this.at];
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (char === "\\") this.escaped = true;
        else if (char === "\"") { this.inString = false; if (this.depth === 1) this.lastString = text.slice(this.stringStart + 1, this.at); }
        continue;
      }
      if (this.depth === 0) { if (char === "{") this.depth = 1; continue; }
      if (char === "\"") { this.inString = true; this.stringStart = this.at; }
      else if (char === ":") { if (this.depth === 1) this.rootKey = this.lastString; }
      else if (char === ",") { if (this.depth === 1) { this.rootKey = null; this.lastString = null; } }
      else if (char === "[") { this.depth += 1; if (this.depth === 2 && this.rootKey === "pitches") this.inPitches = true; }
      else if (char === "{") { this.depth += 1; if (this.inPitches && this.depth === 3) this.pitchStart = this.at; }
      else if (char === "}") {
        if (this.inPitches && this.depth === 3 && this.pitchStart >= 0) { this.found.push(text.slice(this.pitchStart, this.at + 1)); this.pitchStart = -1; }
        this.depth -= 1;
        if (this.depth === 0) this.done = true;
      } else if (char === "]") {
        if (this.inPitches && this.depth === 2) this.inPitches = false;
        this.depth -= 1;
      }
    }
    return this.found;
  }

  private reset(): void {
    this.text = ""; this.at = 0; this.depth = 0; this.inString = false; this.escaped = false; this.stringStart = -1;
    this.lastString = null; this.rootKey = null; this.inPitches = false; this.pitchStart = -1; this.done = false; this.found.length = 0;
  }
}

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const words = (value: unknown, max: number): string => typeof value === "string" ? value.trim().slice(0, max) : "";
const rows = (value: unknown, max: number): unknown[] => Array.isArray(value) ? value.slice(0, max) : [];

/** What a provisional pitch may name: the library places of this film, and the styles a `styleRef` selects. */
export interface ProvisionalPitchContext {
  readonly locationIds?: ReadonlySet<string>;
  readonly styles?: FilmLookMaterial["styles"];
}

/** One closed pitch object as a placeholder shows it, or null when it is not a pitch at all. */
export function provisionalFilmPitch(raw: unknown, index: number, context: ProvisionalPitchContext = {}): PlanningProvisionalPitch | null {
  if (!object(raw)) return null;
  const letter: PitchLetter | undefined = (PITCH_LETTERS as readonly unknown[]).includes(raw.letter) ? raw.letter as PitchLetter : PITCH_LETTERS[index];
  if (!letter) return null;
  /* A generation-v2 selector (`style-<n>`, `filmLookStyleCatalog`) shows the artist style's own medium words. */
  const selected = typeof raw.styleRef === "string" ? /^style-(\d+)$/.exec(raw.styleRef) : null;
  const style = selected ? context.styles?.styles[Number(selected[1]) - 1] : undefined;
  const phrase = style ? pitchStyleWords(style).phrase : object(raw.medium) ? words(raw.medium.phrase, 300) : "";
  const palette = rows(raw.palette, 16).flatMap((entry) => {
    const colour = object(entry) && typeof entry.name === "string" ? namedColour(entry.name) : null;
    return colour && object(entry) ? [{ name: colour.name, hex: colour.hex, role: words(entry.role, 160) }] : [];
  });
  const places = rows(raw.places, 32).flatMap((entry) => object(entry) && words(entry.name, 80)
    ? [{ name: words(entry.name, 80), locationId: typeof entry.locationId === "string" && context.locationIds?.has(entry.locationId) ? entry.locationId : null }] : []);
  const keyFrameTitles = rows(raw.keyFrames, 8).flatMap((entry) => object(entry) && words(entry.title, 80) ? [words(entry.title, 80)] : []);
  return { letter, title: words(raw.title, 80), logline: words(raw.logline, 300), medium: { phrase }, palette, places, keyFrameTitles, unvalidated: true };
}

/** Closed pitch texts into placeholders, in order, one per letter (a repeated letter keeps its first). */
export function provisionalFilmPitches(closed: readonly string[], context: ProvisionalPitchContext = {}): PlanningProvisionalPitch[] {
  const out: PlanningProvisionalPitch[] = [];
  closed.forEach((text, index) => {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return; }
    const pitch = provisionalFilmPitch(raw, index, context);
    if (pitch && !out.some((entry) => entry.letter === pitch.letter)) out.push(pitch);
  });
  return out.slice(0, PITCH_LETTERS.length);
}

/** One reader per planner call: feed it the whole answer so far, get the placeholders closed so far. */
export function filmLookProvisionalReader(material: Pick<FilmLookMaterial, "library" | "styles">): (answerText: string) => readonly PlanningProvisionalPitch[] {
  const scanner = new ClosedPitchScanner();
  const context: ProvisionalPitchContext = { locationIds: new Set((material.library?.places ?? []).map((place) => place.locationId)), styles: material.styles };
  let count = 0, last: readonly PlanningProvisionalPitch[] = [];
  return (answerText) => {
    const closed = scanner.push(answerText);
    if (closed.length !== count) { count = closed.length; last = provisionalFilmPitches(closed, context); }
    return last;
  };
}

/** A screen's check of what arrives on the live progress: the exact shape, or null. */
export function readProvisionalPitches(value: unknown): readonly PlanningProvisionalPitch[] | null {
  if (!Array.isArray(value) || value.length > PITCH_LETTERS.length) return null;
  const text = (entry: unknown) => typeof entry === "string";
  for (const pitch of value) {
    if (!object(pitch) || pitch.unvalidated !== true || !(PITCH_LETTERS as readonly unknown[]).includes(pitch.letter)
      || !text(pitch.title) || !text(pitch.logline) || !object(pitch.medium) || !text(pitch.medium.phrase)
      || !Array.isArray(pitch.palette) || !pitch.palette.every((row) => object(row) && text(row.name) && text(row.role) && typeof row.hex === "string" && /^#[0-9A-F]{6}$/.test(row.hex))
      || !Array.isArray(pitch.places) || !pitch.places.every((row) => object(row) && text(row.name) && (row.locationId === null || text(row.locationId)))
      || !Array.isArray(pitch.keyFrameTitles) || !pitch.keyFrameTitles.every(text)) return null;
  }
  return value as readonly PlanningProvisionalPitch[];
}
