import { LAB_MODE_IDS, labPackageIds } from "@/lib/lab/lab-modes";
import { labAddDays, labParseDay, labZonedDay, labZonedDayStart } from "@/lib/lab/lab-take-time";

/**
 * THE TAKE BROWSER'S ONE QUERY LANGUAGE (pure, client-safe).
 *
 * Owner, 2026-09-28: "there is no pagination on any of the R&D pages that
 * need it and search filter type of ui for the past renders/takes". One
 * grammar serves the search box, the facet rail (every facet click EDITS THIS
 * TEXT, so the text is the only source of truth), the URL, a picker's lock and
 * `GET /api/lab/runs?q=`:
 *
 *   seam "concrete seam"         words and phrases: the bound prompt, the note, the tags
 *   424242                       a bare whole number also finds that seed (the route ORs it in)
 *   mode:i2v,t2v                 a comma is OR inside one key; terms are ANDed
 *   -status:failed               a leading minus negates any term
 *   pkg:prism  pkg:=ltx25-…      a package by substring, or exactly
 *   is:starred is:video          flags; is:take (default), is:window, is:any set the scope
 *   is:trashed                   the Trash: takes deleted and not yet emptied (never listed otherwise)
 *   has:note has:verdict         tag:keeper seed:10..20 id:3cf3 of:3cf3 lineage:3cf3
 *   same:3cf3 input:5e1104… ladder:9a1c on:2026-09-27 after:3d before:yesterday sort:old
 *
 * `image` and `video` are deliberately NOT bare flags: prompts say "image 1".
 * Diagnostics carry the exact span in the text and, where one is near, the
 * replacement, with the same words on the page and in the route's 400. The
 * canonical form (fixed key order, sorted values) keys cursors and caches and
 * is never written back into the box: the artist's text stays as typed.
 */

export const LAB_TAKE_QUALIFIERS = [
  "mode", "pkg", "status", "is", "has", "tag", "seed", "id", "of", "lineage", "same", "input", "ladder", "on", "after", "before", "sort",
] as const;
export type LabTakeQualifier = (typeof LAB_TAKE_QUALIFIERS)[number];
export type LabTakeTermKey = "word" | "phrase" | LabTakeQualifier;

const ALIASES: Readonly<Record<string, LabTakeQualifier>> = { tool: "mode", engine: "pkg" };

/** One line of help per key: the autocomplete's and the key sheet's. */
export const LAB_TAKE_KEY_HELP: Readonly<Record<LabTakeQualifier, string>> = {
  mode: "the tool: image, i2v, t2v, v2v, upscale (alias tool:)",
  pkg: "the engine's package, by part of its id; =id for exactly (alias engine:)",
  status: "succeeded, failed, stopped, queued, claimed, running, admitting; active; done",
  is: "starred, succeeded, failed, active, reproduction, variant, original, video, image; take, window, any; trashed (the Trash)",
  has: "note, tags, verdict, children",
  tag: "one tag, exactly (repeat the key to need both)",
  seed: "the seed the Run was ASKED for: 42, 42,77 or 10..20",
  id: "a Run id prefix (4 or more)",
  of: "the variants and reproductions of a Run",
  lineage: "a Run's ancestors and descendants",
  same: "the same words, pictures and engine as a Run (slots may differ)",
  input: "a start picture by its SHA-256 prefix (8 or more)",
  ladder: "the Runs of a ladder, by its id prefix",
  on: "a local day: 2026-09-27, today, yesterday",
  after: "on or after a day, or within 6h, 3d, 2w",
  before: "before a day, or older than 6h, 3d, 2w",
  sort: "new (default) or old",
};

export const LAB_TAKE_STATUSES = Object.freeze(["succeeded", "failed", "stopped", "queued", "claimed", "running", "admitting"] as const);
export const LAB_TAKE_ACTIVE_STATUSES = Object.freeze(["admitting", "queued", "claimed", "running"] as const);
export const LAB_TAKE_DONE_STATUSES = Object.freeze(["succeeded", "failed", "stopped"] as const);
const STATUS_GROUPS: Readonly<Record<string, readonly string[]>> = { active: LAB_TAKE_ACTIVE_STATUSES, done: LAB_TAKE_DONE_STATUSES };
export const LAB_TAKE_IS = Object.freeze(["starred", "succeeded", "failed", "active", "reproduction", "variant", "original", "video", "image", "take", "window", "any", "trashed"] as const);
export const LAB_TAKE_HAS = Object.freeze(["note", "tags", "verdict", "children"] as const);
export const LAB_TAKE_SORTS = Object.freeze(["new", "old"] as const);
const SCOPES = new Set(["take", "window", "any"]);
/** The Trash term: a second axis beside the scope, set once for the whole query (lab-take-search-server.ts). */
export const LAB_TAKE_TRASHED = "trashed";
const BARE_FLAGS: Readonly<Record<string, string>> = { starred: "starred", failed: "failed" };

/** `GET /api/lab/runs?since=0`: every match of a search that had none when its facets were read (so no head to poll from). */
export const LAB_TAKE_SINCE_EVERYTHING = "0";

export const LAB_TAKE_QUERY_MAX_CHARS = 500;
export const LAB_TAKE_QUERY_MAX_TERMS = 16;
export const LAB_TAKE_TAG_MAX = 40;
export const LAB_TAKE_SEED_LIST_MAX = 32;

export type LabTakeScope = "take" | "window" | "any";
export type LabTakeSort = "new" | "old";

export interface LabTakeRange {
  /** ISO instants; null is unbounded. Half-open: [from, to). */
  readonly from: string | null;
  readonly to: string | null;
}

export interface LabTakeTerm {
  readonly key: LabTakeTermKey;
  readonly negated: boolean;
  /** Normalised values: lower-cased, deduplicated and sorted for a qualifier; one text for a word or phrase. */
  readonly values: readonly string[];
  /** The term's span in the source text. */
  readonly start: number;
  readonly end: number;
  /** on/after/before: each value's instants, resolved in the viewer's zone at parse time. */
  readonly ranges?: readonly LabTakeRange[];
}

export interface LabTakeToken {
  readonly start: number;
  readonly end: number;
  readonly kind: "word" | "phrase" | "qualifier" | "flag";
  readonly valid: boolean;
}

export interface LabTakeDiagnostic {
  readonly start: number;
  readonly end: number;
  readonly severity: "error" | "warning";
  readonly message: string;
  /** The text that would replace [start, end), when one is near. */
  readonly suggestion?: string;
}

export interface LabTakeParsed {
  readonly terms: readonly LabTakeTerm[];
  readonly canonical: string;
  readonly tokens: readonly LabTakeToken[];
  readonly diagnostics: readonly LabTakeDiagnostic[];
}

export interface LabTakeQueryContext {
  readonly tz: string;
  readonly now: Date;
}

// ── helpers ─────────────────────────────────────────────────────────────────

/** Levenshtein distance, early out past `limit`. */
function distance(a: string, b: string, limit = 3): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    let best = previous[0];
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
      best = Math.min(best, previous[j]);
    }
    if (best > limit) return limit + 1;
  }
  return previous[b.length];
}

/** The nearest of `choices` within Levenshtein 2, or null. */
export function labTakeNearest(word: string, choices: readonly string[]): string | null {
  let best: string | null = null;
  let bestDistance = 3;
  for (const choice of choices) {
    const d = distance(word, choice, 2);
    if (d < bestDistance || (d === bestDistance && best !== null && choice < best)) {
      best = choice;
      bestDistance = d;
    }
  }
  return bestDistance <= 2 ? best : null;
}

const HEX_PREFIX = /^[0-9a-f][0-9a-f-]*$/;
const RELATIVE = /^(\d{1,4})([hdw])$/;
const SEED_VALUE = /^(\d{1,10})(?:\.\.(\d{1,10}))?$/;

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

// ── tokenizing ──────────────────────────────────────────────────────────────

interface RawToken {
  readonly start: number;
  readonly end: number;
  readonly negated: boolean;
  /** Phrase: the quoted text. Otherwise the token text after the minus. */
  readonly text: string;
  readonly phrase: boolean;
  readonly unterminated: boolean;
  /** Where the text after the minus begins. */
  readonly bodyStart: number;
  /** A qualifier's value was quoted: one value, never split on commas. */
  readonly quotedValue: boolean;
}

function tokenize(text: string): RawToken[] {
  const tokens: RawToken[] = [];
  let at = 0;
  while (at < text.length) {
    while (at < text.length && /\s/.test(text[at])) at += 1;
    if (at >= text.length) break;
    const start = at;
    let negated = false;
    if (text[at] === "-" && at + 1 < text.length && !/\s/.test(text[at + 1])) {
      negated = true;
      at += 1;
    }
    const bodyStart = at;
    if (text[at] === '"') {
      const close = text.indexOf('"', at + 1);
      const end = close === -1 ? text.length : close + 1;
      tokens.push({ start, end, negated, text: text.slice(at + 1, close === -1 ? text.length : close), phrase: true, unterminated: close === -1, bodyStart, quotedValue: false });
      at = end;
      continue;
    }
    let quotedValue = false;
    let unterminated = false;
    while (at < text.length && !/\s/.test(text[at])) {
      if (text[at] === ":" && text[at + 1] === '"') {
        const close = text.indexOf('"', at + 2);
        quotedValue = true;
        if (close === -1) {
          unterminated = true;
          at = text.length;
        } else {
          at = close + 1;
        }
        break;
      }
      at += 1;
    }
    tokens.push({ start, end: at, negated, text: text.slice(bodyStart, at), phrase: false, unterminated, bodyStart, quotedValue });
  }
  return tokens;
}

// ── parsing ─────────────────────────────────────────────────────────────────

const ENUMS: Partial<Record<LabTakeQualifier, { readonly values: readonly string[]; readonly noun: string }>> = {
  mode: { values: LAB_MODE_IDS, noun: "a tool" },
  status: { values: [...LAB_TAKE_STATUSES, "active", "done"], noun: "a status" },
  is: { values: LAB_TAKE_IS, noun: "an is: flag" },
  has: { values: LAB_TAKE_HAS, noun: "a has: flag" },
  sort: { values: LAB_TAKE_SORTS, noun: "an order" },
};

/** Parse the box's text. Nothing throws: every problem is a diagnostic with its span. */
export function parseLabTakeQuery(text: string, ctx: LabTakeQueryContext): LabTakeParsed {
  const terms: LabTakeTerm[] = [];
  const tokens: LabTakeToken[] = [];
  const diagnostics: LabTakeDiagnostic[] = [];
  const error = (start: number, end: number, message: string, suggestion?: string) => diagnostics.push({ start, end, severity: "error", message, ...(suggestion ? { suggestion } : {}) });
  const warning = (start: number, end: number, message: string, suggestion?: string) => diagnostics.push({ start, end, severity: "warning", message, ...(suggestion ? { suggestion } : {}) });

  if (text.length > LAB_TAKE_QUERY_MAX_CHARS) {
    error(LAB_TAKE_QUERY_MAX_CHARS, text.length, `A search is at most ${LAB_TAKE_QUERY_MAX_CHARS} characters; this one is ${text.length}.`);
  }
  const raw = tokenize(text.slice(0, Math.max(text.length, 0)));
  for (const token of raw) {
    if (terms.length >= LAB_TAKE_QUERY_MAX_TERMS) {
      error(token.start, text.length, `A search is at most ${LAB_TAKE_QUERY_MAX_TERMS} terms.`);
      tokens.push({ start: token.start, end: token.end, kind: "word", valid: false });
      break;
    }
    if (token.phrase) {
      if (token.unterminated) warning(token.start, token.end, "This phrase has no closing quote; it runs to the end.");
      const phrase = token.text.toLowerCase().replace(/\s+/g, " ").trim();
      tokens.push({ start: token.start, end: token.end, kind: "phrase", valid: phrase.length > 0 });
      if (phrase) terms.push({ key: "phrase", negated: token.negated, values: [phrase], start: token.start, end: token.end });
      continue;
    }
    const qualified = /^([A-Za-z][A-Za-z_]*):/.exec(token.text);
    if (!qualified) {
      const word = token.text.toLowerCase();
      const flag = BARE_FLAGS[word];
      if (flag) {
        tokens.push({ start: token.start, end: token.end, kind: "flag", valid: true });
        terms.push({ key: "is", negated: token.negated, values: [flag], start: token.start, end: token.end });
      } else {
        tokens.push({ start: token.start, end: token.end, kind: "word", valid: true });
        terms.push({ key: "word", negated: token.negated, values: [word], start: token.start, end: token.end });
      }
      continue;
    }
    const typedKey = qualified[1].toLowerCase();
    const keyStart = token.bodyStart;
    const keyEnd = keyStart + qualified[1].length;
    const valueStart = keyEnd + 1;
    const key = (ALIASES[typedKey] ?? typedKey) as LabTakeQualifier;
    if (!(LAB_TAKE_QUALIFIERS as readonly string[]).includes(key)) {
      const near = labTakeNearest(typedKey, [...LAB_TAKE_QUALIFIERS, ...Object.keys(ALIASES)]);
      error(keyStart, keyEnd, `No filter is called \`${typedKey}\`${near ? `; did you mean \`${near}\`?` : ". Press ? for the filters."}`, near ?? undefined);
      tokens.push({ start: token.start, end: token.end, kind: "qualifier", valid: false });
      continue;
    }
    let valueText = token.text.slice(qualified[0].length);
    if (token.quotedValue) {
      valueText = valueText.replace(/^"/, "").replace(/"$/, "");
      if (token.unterminated) warning(valueStart, token.end, "This value has no closing quote; it runs to the end.");
    }
    if (!valueText.trim()) {
      warning(token.start, token.end, `\`${typedKey}:\` has no value yet, so it is left out.`);
      tokens.push({ start: token.start, end: token.end, kind: "qualifier", valid: false });
      continue;
    }
    /* Each value's own span, for a diagnostic on exactly the value that is wrong. */
    const pieces: { text: string; start: number; end: number }[] = [];
    if (token.quotedValue) {
      pieces.push({ text: valueText, start: valueStart + 1, end: valueStart + 1 + valueText.length });
    } else {
      let offset = valueStart;
      for (const piece of valueText.split(",")) {
        if (piece.length) pieces.push({ text: piece, start: offset, end: offset + piece.length });
        offset += piece.length + 1;
      }
    }
    const before = diagnostics.filter((entry) => entry.severity === "error").length;
    /* Each accepted value with its resolved range (dates only), sorted and deduplicated below. */
    const accepted: { value: string; range?: LabTakeRange }[] = [];
    const enumeration = ENUMS[key];
    for (const piece of pieces) {
      const value = piece.text.trim().toLowerCase();
      if (enumeration) {
        if (!enumeration.values.includes(value)) {
          const near = labTakeNearest(value, enumeration.values);
          error(piece.start, piece.end, `\`${value}\` is not ${enumeration.noun}${near ? `; did you mean \`${near}\`?` : ` (${enumeration.values.join(", ")})`}`, near ?? undefined);
          continue;
        }
        accepted.push({ value });
      } else if (key === "pkg") {
        if (!/^=?[a-z0-9][a-z0-9._-]*$/.test(value)) {
          error(piece.start, piece.end, `\`${value}\` is not part of a package id.`);
          continue;
        }
        accepted.push({ value });
      } else if (key === "tag") {
        if (value.length > LAB_TAKE_TAG_MAX) {
          error(piece.start, piece.end, `A tag is at most ${LAB_TAKE_TAG_MAX} characters.`);
          continue;
        }
        accepted.push({ value });
      } else if (key === "seed") {
        const match = SEED_VALUE.exec(value);
        if (!match || (match[2] !== undefined && Number(match[2]) < Number(match[1]))) {
          error(piece.start, piece.end, `\`${value}\` is not a seed (a whole number, or a..b).`);
          continue;
        }
        accepted.push({ value });
      } else if (key === "id" || key === "of" || key === "lineage" || key === "same" || key === "ladder") {
        if (!HEX_PREFIX.test(value) || value.replace(/-/g, "").length < 4 || value.length > 36) {
          error(piece.start, piece.end, `\`${value}\` is not ${key === "ladder" ? "a ladder" : "a Run"} id prefix (4 or more hex characters).`);
          continue;
        }
        accepted.push({ value });
      } else if (key === "input") {
        if (!/^[0-9a-f]{8,64}$/.test(value)) {
          error(piece.start, piece.end, `\`${value}\` is not a picture's SHA-256 prefix (8 to 64 hex characters).`);
          continue;
        }
        accepted.push({ value });
      } else if (key === "on" || key === "after" || key === "before") {
        const range = resolveDate(key, value, ctx);
        if (typeof range === "string") {
          error(piece.start, piece.end, range);
          continue;
        }
        accepted.push({ value, range });
      }
    }
    if (key === "seed" && accepted.length > LAB_TAKE_SEED_LIST_MAX) error(valueStart, token.end, `A seed list is at most ${LAB_TAKE_SEED_LIST_MAX} values.`);
    if ((key === "after" || key === "before" || key === "sort" || key === "lineage" || key === "same") && pieces.length > 1) {
      error(valueStart, token.end, `\`${key}:\` takes one value.`);
    }
    if (key === "is" && accepted.some((entry) => SCOPES.has(entry.value)) && pieces.length > 1) {
      error(valueStart, token.end, "is:take, is:window and is:any set the scope, and each stands alone.");
    }
    if (key === "is" && token.negated && accepted.some((entry) => entry.value === "any")) error(token.start, token.end, "is:any cannot be negated.");
    if (key === "is" && accepted.some((entry) => entry.value === LAB_TAKE_TRASHED) && pieces.length > 1) {
      error(valueStart, token.end, "is:trashed says which shelf you read (the Trash, or with a minus everything else), and stands alone.");
    }
    if (key === "sort" && token.negated) error(token.start, token.end, "sort: cannot be negated.");
    const valid = diagnostics.filter((entry) => entry.severity === "error").length === before && accepted.length > 0;
    tokens.push({ start: token.start, end: token.end, kind: "qualifier", valid });
    if (!valid) continue;
    const sorted = accepted.filter((entry, index) => accepted.findIndex((other) => other.value === entry.value) === index)
      .sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
    terms.push({
      key,
      negated: token.negated,
      values: sorted.map((entry) => entry.value),
      start: token.start,
      end: token.end,
      ...(key === "on" || key === "after" || key === "before" ? { ranges: sorted.map((entry) => entry.range!) } : {}),
    });
  }

  contradictions(terms, warning);
  return { terms, canonical: labTakeCanonical(terms), tokens, diagnostics };
}

function resolveDate(key: "on" | "after" | "before", value: string, ctx: LabTakeQueryContext): LabTakeRange | string {
  const relative = RELATIVE.exec(value);
  if (relative) {
    if (key === "on") return `\`on:\` takes a day (YYYY-MM-DD, today or yesterday); for a span use after:${value}.`;
    const unit = relative[2] === "h" ? 3_600_000 : relative[2] === "d" ? 86_400_000 : 7 * 86_400_000;
    const instant = new Date(ctx.now.getTime() - Number(relative[1]) * unit).toISOString();
    return key === "after" ? { from: instant, to: null } : { from: null, to: instant };
  }
  let day: string | null = null;
  if (value === "today") day = labZonedDay(ctx.now, ctx.tz);
  else if (value === "yesterday") day = labAddDays(labZonedDay(ctx.now, ctx.tz), -1);
  else if (labParseDay(value)) day = value;
  if (!day) return `\`${value}\` is not a day (YYYY-MM-DD, today, yesterday${key === "on" ? "" : ", or 6h, 3d, 2w"}).`;
  const start = labZonedDayStart(day, ctx.tz);
  if (key === "on") return { from: start, to: labZonedDayStart(labAddDays(day, 1), ctx.tz) };
  return key === "after" ? { from: start, to: null } : { from: null, to: start };
}

/** Two plain terms of one key that can never both hold (mode:i2v mode:image): said, not refused. */
function contradictions(terms: readonly LabTakeTerm[], warning: (start: number, end: number, message: string) => void): void {
  for (const key of ["mode", "status", "sort", "on"] as const) {
    const plain = terms.filter((term) => term.key === key && !term.negated);
    for (let index = 1; index < plain.length; index += 1) {
      const first = plain[0];
      const later = plain[index];
      const firstValues = key === "status" ? expandStatuses(first.values) : first.values;
      const laterValues = key === "status" ? expandStatuses(later.values) : later.values;
      if (!laterValues.some((value) => firstValues.includes(value))) {
        warning(later.start, later.end, `\`${key}:${first.values.join(",")}\` and \`${key}:${later.values.join(",")}\` together match nothing; a comma in one key is OR.`);
      }
    }
  }
}

// ── canonical form ──────────────────────────────────────────────────────────

const KEY_ORDER: readonly LabTakeTermKey[] = [...LAB_TAKE_QUALIFIERS, "word", "phrase"];

function formatValue(value: string): string {
  return /[\s,"]/.test(value) ? `"${value.replace(/"/g, "")}"` : value;
}

function formatTerm(term: LabTakeTerm): string {
  const sign = term.negated ? "-" : "";
  if (term.key === "phrase") return `${sign}"${term.values[0].replace(/"/g, "")}"`;
  if (term.key === "word") return `${sign}${term.values[0]}`;
  /* A value with a space or comma can only have come from a quoted value, which is one value alone. */
  if (term.values.length === 1) return `${sign}${term.key}:${formatValue(term.values[0])}`;
  return `${sign}${term.key}:${term.values.join(",")}`;
}

/**
 * The text of some terms in canonical order: qualifiers in a fixed key order
 * with their values sorted, then words and phrases in the order typed.
 * Parsing it gives the same terms back (`parse(format(x)) ≡ x`).
 */
export function formatLabTakeQuery(terms: readonly LabTakeTerm[]): string {
  const qualifiers = terms.filter((term) => term.key !== "word" && term.key !== "phrase")
    .map((term) => ({ term, text: formatTerm(term) }))
    .sort((a, b) => KEY_ORDER.indexOf(a.term.key) - KEY_ORDER.indexOf(b.term.key) || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  const texts = terms.filter((term) => term.key === "word" || term.key === "phrase").map(formatTerm);
  return [...qualifiers.map((entry) => entry.text), ...texts].join(" ");
}

/** The canonical form: the formatted text with a repeated qualifier said once. Keys cursors and caches. */
export function labTakeCanonical(terms: readonly LabTakeTerm[]): string {
  const seen = new Set<string>();
  const kept = terms.filter((term) => {
    if (term.key === "word" || term.key === "phrase") return true;
    const text = formatTerm(term);
    if (seen.has(text)) return false;
    seen.add(text);
    return true;
  });
  return formatLabTakeQuery(kept);
}

// ── what the terms mean ─────────────────────────────────────────────────────

export function expandStatuses(values: readonly string[]): string[] {
  return unique(values.flatMap((value) => STATUS_GROUPS[value] ?? [value]));
}

/** The scope the terms set (the last scope term wins), or null when none does. */
export function labTakeScope(terms: readonly LabTakeTerm[]): LabTakeScope | null {
  let scope: LabTakeScope | null = null;
  for (const term of terms) {
    if (term.key !== "is" || !term.values.some((value) => SCOPES.has(value))) continue;
    const value = term.values[0] as LabTakeScope;
    scope = term.negated ? (value === "take" ? "window" : "take") : value;
  }
  return scope;
}

/**
 * THE TRASH AXIS the terms set (the last is:trashed term wins): "trashed" for
 * the Trash, "live" for `-is:trashed`, or null when no term says. A search
 * that says nothing reads the live takes; a purged take is never listed.
 */
export type LabTakeTrash = "live" | "trashed";
export function labTakeTrash(terms: readonly LabTakeTerm[]): LabTakeTrash | null {
  let trash: LabTakeTrash | null = null;
  for (const term of terms) {
    if (term.key !== "is" || !term.values.includes(LAB_TAKE_TRASHED)) continue;
    trash = term.negated ? "live" : "trashed";
  }
  return trash;
}

export function labTakeSort(terms: readonly LabTakeTerm[]): LabTakeSort {
  const sort = terms.filter((term) => term.key === "sort").at(-1);
  return sort?.values[0] === "old" ? "old" : "new";
}

/** What the facet rail groups a term under (its own group is left out of that facet's counts), or null. */
export type LabTakeFacetKey = "mode" | "package" | "status" | "starred" | "relation" | "noted" | "tags" | "days";

const IS_GROUP: Readonly<Record<string, LabTakeFacetKey>> = {
  starred: "starred", succeeded: "status", failed: "status", active: "status", reproduction: "relation", variant: "relation", original: "relation",
};

export function labTakeFacetGroup(term: LabTakeTerm): LabTakeFacetKey | null {
  switch (term.key) {
    case "mode": return "mode";
    case "pkg": return "package";
    case "status": return "status";
    case "tag": return "tags";
    case "on":
    case "after":
    case "before": return "days";
    case "is": {
      const groups = unique(term.values.map((value) => IS_GROUP[value] ?? "none"));
      return groups.length === 1 && groups[0] !== "none" ? groups[0] as LabTakeFacetKey : null;
    }
    case "has": {
      if (term.values.every((value) => value === "note")) return "noted";
      if (term.values.every((value) => value === "tags")) return "tags";
      return null;
    }
    default: return null;
  }
}

/** True when the facet rail (and "no longer matches") can decide this term from a row, without the database. */
export function labTakeTermIsFacetable(term: LabTakeTerm): boolean {
  switch (term.key) {
    case "mode":
    case "pkg":
    case "status":
    case "tag":
    case "on":
    case "after":
    case "before": return true;
    case "is": return term.values.every((value) => value in IS_GROUP);
    case "has": return term.values.every((value) => value === "note" || value === "tags");
    default: return false;
  }
}

/** The fields of a row a facetable term reads. */
export interface LabTakeFacetRow {
  readonly mode: string;
  readonly packageId: string;
  readonly status: string;
  readonly starred: boolean;
  readonly tags: readonly string[];
  readonly noted: boolean;
  readonly relation: string | null;
  readonly parentRunId: string | null;
  readonly createdAt: string;
}

function termHolds(row: LabTakeFacetRow, term: LabTakeTerm): boolean {
  switch (term.key) {
    case "mode": return term.values.includes(row.mode);
    case "pkg": return term.values.some((value) => (value.startsWith("=") ? row.packageId === value.slice(1) : row.packageId.includes(value)));
    case "status": return expandStatuses(term.values).includes(row.status);
    case "tag": {
      const tags = row.tags.map((tag) => tag.toLowerCase());
      return term.values.some((value) => tags.includes(value));
    }
    case "on":
    case "after":
    case "before": {
      const at = Date.parse(row.createdAt);
      return (term.ranges ?? []).some((range) => (range.from === null || at >= Date.parse(range.from)) && (range.to === null || at < Date.parse(range.to)));
    }
    case "is": return term.values.some((value) => {
      switch (value) {
        case "starred": return row.starred;
        case "succeeded": return row.status === "succeeded";
        case "failed": return row.status === "failed";
        case "active": return (LAB_TAKE_ACTIVE_STATUSES as readonly string[]).includes(row.status);
        case "reproduction": return row.relation === "retry-of";
        case "variant": return row.relation === "variant-of";
        case "original": return row.parentRunId === null;
        default: return false;
      }
    });
    case "has": return term.values.some((value) => (value === "note" ? row.noted : value === "tags" ? row.tags.length > 0 : false));
    default: return true;
  }
}

/** Whether a row satisfies a facetable term (negation included). Non-facetable terms are the database's. */
export function labTakeTermMatches(row: LabTakeFacetRow, term: LabTakeTerm): boolean {
  if (!labTakeTermIsFacetable(term)) return true;
  const holds = termHolds(row, term);
  return term.negated ? !holds : holds;
}

// ── highlighting ────────────────────────────────────────────────────────────

/** The prompt cut into plain and matched pieces, for the words and phrases searched (never HTML). */
export function labTakeHighlight(text: string, terms: readonly LabTakeTerm[]): { text: string; hit: boolean }[] {
  const needles = unique(terms.filter((term) => (term.key === "word" || term.key === "phrase") && !term.negated).map((term) => term.values[0]).filter((needle) => needle.length > 0));
  const lower = text.toLowerCase();
  if (!needles.length || lower.length !== text.length) return [{ text, hit: false }];
  const hits: [number, number][] = [];
  for (const needle of needles) {
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + needle.length)) hits.push([at, at + needle.length]);
  }
  if (!hits.length) return [{ text, hit: false }];
  hits.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: [number, number][] = [];
  for (const hit of hits) {
    const last = merged.at(-1);
    if (last && hit[0] <= last[1]) last[1] = Math.max(last[1], hit[1]);
    else merged.push([...hit]);
  }
  const segments: { text: string; hit: boolean }[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) segments.push({ text: text.slice(cursor, start), hit: false });
    segments.push({ text: text.slice(start, end), hit: true });
    cursor = end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), hit: false });
  return segments;
}

/** The first matched word's position in a text, or -1: where a tile's preview is centred. */
export function labTakeFirstHit(text: string, terms: readonly LabTakeTerm[]): number {
  const lower = text.toLowerCase();
  let first = -1;
  for (const term of terms) {
    if ((term.key !== "word" && term.key !== "phrase") || term.negated) continue;
    const at = lower.indexOf(term.values[0]);
    if (at !== -1 && (first === -1 || at < first)) first = at;
  }
  return first;
}

/**
 * A caption's text: the preview from a few words before its first match, so
 * the match is on the caption's first line. The server centres its 280-code-
 * point preview on the match (about 100 in), and a two-line caption shows
 * about 80, so drawn from its start the reason a take matched was often the
 * part cut off. `cutStart` says the caption begins mid-prompt. Never splits a
 * surrogate pair; starts on a word where one is near.
 */
export function labTakeCaptionText(text: string, terms: readonly LabTakeTerm[], lead = 24): { text: string; cutStart: boolean } {
  const hit = labTakeFirstHit(text, terms);
  if (hit <= lead) return { text, cutStart: false };
  let start = hit - lead;
  /* The first word boundary after that point, if it is near and still leaves context before the match. */
  const space = text.indexOf(" ", start);
  if (space !== -1 && space - start <= 12 && space + 1 < hit) start = space + 1;
  const code = text.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff) start -= 1;
  return { text: text.slice(start), cutStart: true };
}

// ── editing the text (the facet rail and the chips) ─────────────────────────

/** The text with the terms of `key` (and a value, when given) removed, keeping everything else as typed. */
export function labTakeWithout(text: string, parsed: LabTakeParsed, match: (term: LabTakeTerm) => boolean): string {
  const drop = parsed.terms.filter(match).sort((a, b) => b.start - a.start);
  let result = text;
  for (const term of drop) result = `${result.slice(0, term.start)}${result.slice(term.end)}`;
  return result.replace(/\s{2,}/g, " ").trim();
}

/**
 * A facet click, as an edit of the text: toggle `value` in the plain `key:` term's comma list (adding the term
 * when there is none), solo it ("only"), or add `-key:value` (Shift). The text stays the artist's otherwise.
 *
 * `group` limits which terms a value may join: `is:` and `has:` hold flags of different facets, and a comma is
 * OR, so `is:starred` must never join `is:video` (that would widen the search). With a group, a value joins only
 * a plain term whose values are all in the group, and "only" clears only those.
 */
export function labTakeToggleValue(text: string, ctx: LabTakeQueryContext, key: LabTakeQualifier, value: string, how: "toggle" | "only" | "exclude" = "toggle", group?: readonly string[]): string {
  const parsed = parseLabTakeQuery(text, ctx);
  const inGroup = (term: LabTakeTerm) => !group || term.values.every((entry) => group.includes(entry));
  const plain = parsed.terms.filter((term) => term.key === key && !term.negated && inGroup(term));
  const negated = parsed.terms.filter((term) => term.key === key && term.negated && term.values.includes(value));
  if (how === "exclude") {
    if (negated.length) return labTakeWithout(text, parsed, (term) => negated.includes(term));
    const cleared = labTakeWithout(text, parsed, (term) => plain.includes(term) && term.values.length === 1 && term.values[0] === value);
    return `${cleared} -${key}:${formatValue(value)}`.trim();
  }
  if (how === "only") {
    const cleared = labTakeWithout(text, parsed, (term) => term.key === key && inGroup(term));
    return `${cleared} ${key}:${formatValue(value)}`.trim();
  }
  const quoted = formatValue(value) !== value;
  const holder = plain.find((term) => term.values.includes(value)) ?? (quoted ? null : plain.find((term) => term.values.every((entry) => formatValue(entry) === entry)) ?? null);
  if (holder && holder.values.includes(value)) {
    const rest = holder.values.filter((entry) => entry !== value);
    const replacement = rest.length ? `${key}:${rest.map(formatValue).join(",")}` : "";
    return `${text.slice(0, holder.start)}${replacement}${text.slice(holder.end)}`.replace(/\s{2,}/g, " ").trim();
  }
  if (holder) {
    const replacement = `${key}:${[...holder.values, value].map(formatValue).join(",")}`;
    return `${text.slice(0, holder.start)}${replacement}${text.slice(holder.end)}`.trim();
  }
  return `${text.trim()} ${key}:${formatValue(value)}`.trim();
}

/** Toggle a whole set of values as one term (a lane's packages, `pkg:=a,=b`): removed when exactly present, else added. */
export function labTakeToggleSet(text: string, ctx: LabTakeQueryContext, key: LabTakeQualifier, values: readonly string[], how: "toggle" | "only" = "toggle"): string {
  const parsed = parseLabTakeQuery(text, ctx);
  const wanted = [...new Set(values)].sort();
  const same = (term: LabTakeTerm) => term.key === key && !term.negated && term.values.length === wanted.length && term.values.every((entry, index) => entry === wanted[index]);
  if (how === "only") return `${labTakeWithout(text, parsed, (term) => term.key === key)} ${key}:${wanted.join(",")}`.trim();
  if (parsed.terms.some(same)) return labTakeWithout(text, parsed, same);
  return `${text.trim()} ${key}:${wanted.join(",")}`.trim();
}

// ── autocomplete ────────────────────────────────────────────────────────────

export interface LabTakeSuggestion {
  readonly kind: "key" | "value" | "recent";
  readonly label: string;
  readonly detail?: string;
  readonly count?: number;
  /** The whole text after choosing it, and where the caret goes. */
  readonly text: string;
  readonly caret: number;
}

/** What the autocomplete may offer values from: the facet counts it already read. */
export interface LabTakeSuggestFacets {
  readonly mode?: readonly { readonly value: string; readonly count: number }[];
  readonly status?: readonly { readonly value: string; readonly count: number }[];
  readonly package?: readonly { readonly value: string; readonly count: number }[];
  readonly tags?: readonly { readonly value: string; readonly count: number }[];
  readonly days?: readonly { readonly day: string; readonly count: number }[];
}

/**
 * What a bare word may have meant: a whole number is a seed, a tool's name is
 * that tool, and a part of an engine's package id is that engine. The words
 * themselves still search the prompt (and a whole number the seed as well).
 */
export function labTakeWordReadings(word: string, facets: LabTakeSuggestFacets | null): { label: string; detail: string; count?: number }[] {
  const readings: { label: string; detail: string; count?: number }[] = [];
  if (!word) return readings;
  if (/^\d{1,10}$/.test(word)) readings.push({ label: `seed:${word}`, detail: "the seed the Run was asked for" });
  const tools = LAB_MODE_IDS.filter((mode) => mode === word || (word.length >= 2 && mode.startsWith(word)));
  for (const mode of tools) {
    const count = facets?.mode?.find((entry) => entry.value === mode)?.count;
    readings.push({ label: `mode:${mode}`, detail: "the tool", ...(count !== undefined ? { count } : {}) });
  }
  if (!tools.length && word.length >= 3 && /^[a-z0-9][a-z0-9._-]*$/.test(word)) {
    const known = [...new Set([...(facets?.package ?? []).map((entry) => entry.value), ...labPackageIds()])].filter((id) => id.includes(word));
    if (known.length) readings.push({ label: `pkg:${word}`, detail: `${known.length} engine${known.length === 1 ? "" : "s"}: ${known.slice(0, 2).join(", ")}${known.length > 2 ? ", …" : ""}` });
  }
  return readings;
}

/** Keys, values with their counts, and recent searches for the token at the caret. */
export function suggestLabTakeQuery(text: string, caret: number, facets: LabTakeSuggestFacets | null, recent: readonly string[] = []): LabTakeSuggestion[] {
  let start = caret;
  while (start > 0 && !/\s/.test(text[start - 1])) start -= 1;
  let end = caret;
  while (end < text.length && !/\s/.test(text[end])) end += 1;
  const token = text.slice(start, end);
  const sign = token.startsWith("-") ? "-" : "";
  const body = token.slice(sign.length);
  const replace = (replacement: string, closing = " ") => {
    const next = `${text.slice(0, start)}${replacement}${closing}${text.slice(end).replace(/^\s+/, "")}`;
    return { text: next, caret: start + replacement.length + closing.length };
  };
  const out: LabTakeSuggestion[] = [];
  const colon = body.indexOf(":");
  if (colon === -1) {
    const prefix = body.toLowerCase();
    /* An empty box offers what was searched lately first, then the keys. */
    if (!prefix && !text.trim()) {
      for (const entry of recent.slice(0, 6)) out.push({ kind: "recent", label: entry, detail: "recent search", text: entry, caret: entry.length });
    }
    /* A bare word that names a seed, a tool or an engine is offered as that first (review, 2026-09-28: 424242, i2v and klein each searched the words alone). */
    out.push(...labTakeWordReadings(prefix, facets).map((reading) => ({ kind: "value" as const, label: reading.label, detail: reading.detail, ...(reading.count !== undefined ? { count: reading.count } : {}), ...replace(`${sign}${reading.label}`) })));
    for (const key of LAB_TAKE_QUALIFIERS) {
      if (prefix && !key.startsWith(prefix)) continue;
      out.push({ kind: "key", label: `${key}:`, detail: LAB_TAKE_KEY_HELP[key], ...replace(`${sign}${key}:`, "") });
    }
    return out.slice(0, 12);
  }
  const typedKey = body.slice(0, colon).toLowerCase();
  const key = (ALIASES[typedKey] ?? typedKey) as LabTakeQualifier;
  const typedValues = body.slice(colon + 1).split(",");
  const partial = typedValues.at(-1)!.toLowerCase();
  const kept = typedValues.slice(0, -1);
  const countOf = (list: readonly { value: string; count: number }[] | undefined, value: string) => list?.find((entry) => entry.value === value)?.count;
  let candidates: { value: string; count?: number; detail?: string }[] = [];
  if (key === "mode") candidates = LAB_MODE_IDS.map((value) => ({ value, count: countOf(facets?.mode, value) }));
  else if (key === "status") candidates = [...LAB_TAKE_STATUSES, "active", "done"].map((value) => ({ value, count: countOf(facets?.status, value) }));
  else if (key === "is") candidates = LAB_TAKE_IS.map((value) => ({ value }));
  else if (key === "has") candidates = LAB_TAKE_HAS.map((value) => ({ value }));
  else if (key === "sort") candidates = LAB_TAKE_SORTS.map((value) => ({ value }));
  else if (key === "pkg") candidates = (facets?.package ?? []).map((entry) => ({ value: entry.value, count: entry.count }));
  else if (key === "tag") candidates = (facets?.tags ?? []).map((entry) => ({ value: entry.value, count: entry.count }));
  else if (key === "on" || key === "after" || key === "before") {
    candidates = [{ value: "today" }, { value: "yesterday" }, ...(key === "on" ? [] : [{ value: "6h" }, { value: "3d" }, { value: "2w" }]), ...(facets?.days ?? []).slice(0, 8).map((entry) => ({ value: entry.day, count: entry.count }))];
  }
  for (const candidate of candidates) {
    if (partial && !candidate.value.includes(partial)) continue;
    if (kept.includes(candidate.value)) continue;
    const valueText = [...kept, formatValue(candidate.value)].join(",");
    out.push({ kind: "value", label: candidate.value, ...(candidate.count !== undefined ? { count: candidate.count } : {}), ...replace(`${sign}${typedKey}:${valueText}`) });
  }
  return out.slice(0, 12);
}
