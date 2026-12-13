/**
 * HOW MATURE THE DIRECTOR IS, READ FROM THE REPOSITORY'S OWN EVIDENCE (the Director Brain's Maturity view, 2026-11-30).
 *
 * The Brain shows how a turn ran. This answers a different question, the one an artist asks before trusting the
 * Director: what has been built, what has been exercised, what has been evaluated and on what, and what is qualified.
 * The answer already exists, versioned, in three engineering documents: `docs/COMPLETION_MATRIX.md`,
 * `docs/DIRECTOR_SEMANTIC_COVERAGE.md` and `docs/DIRECTOR_FOUNDATION.md`, plus a fourth that transcribes their evaluation
 * figures into one table, each row citing the line it copies (`docs/DIRECTOR_EVALUATIONS.md`, the evaluation ledger the
 * view charts). This module READS them; it holds no result of
 * its own. There is no second set of claims here: no count, percentage, status or verdict is written in this file, and
 * none is computed from the documents into a new figure. No maturity score, no "intelligence" percentage, no aggregate.
 *
 * - TABLES are returned cell for cell, verbatim (markdown included), with their caption and the line they start on.
 *   A table whose rows do not match its header is returned as `unparsed` with the reason, never repaired.
 * - STATEMENTS are list items and paragraphs, verbatim, with their heading path, line and the date written beside them.
 * - CLASSIFICATION uses only words the documents themselves use ("first run", "held out", "exposed", "live check",
 *   "chain", "qualified", "Human accepted"…), and records the exact words that decided it and where they were (the row,
 *   the table's caption, or its heading). Nothing is classified by inference; a row whose words name no class is
 *   "unclassified" and shown as such. "exposed" outranks "first run"/"held out": a set that was read and fixed against
 *   is never shown as unseen.
 * - A part that cannot be found or parsed is `{ unparsed: true, source, reason }`, and the view says so plainly.
 *
 * Pure and client-safe: the server reader (`brain-maturity-server.ts`) supplies the files' text, their hashes and the
 * served build; the view (`components/director-brain/brain-maturity.tsx`) imports only the types and the class words.
 */

export const BRAIN_MATURITY_SCHEMA = "director-brain-maturity-v1" as const;

/** The four documents read, repository-relative. Nothing else is read. */
export const BRAIN_MATURITY_DOCS = Object.freeze({
  matrix: "docs/COMPLETION_MATRIX.md",
  coverage: "docs/DIRECTOR_SEMANTIC_COVERAGE.md",
  foundation: "docs/DIRECTOR_FOUNDATION.md",
  evaluations: "docs/DIRECTOR_EVALUATIONS.md",
} as const);
export type BrainMaturityDocKey = keyof typeof BRAIN_MATURITY_DOCS;

export type MaturityEvidenceClass =
  | "formal-qualification" | "human-acceptance" | "previously-unseen" | "exposed-rerun" | "live-check" | "software-tests";

/** What each class is called in the view. A row with no class is "unclassified". */
export const MATURITY_CLASS_WORDS: Readonly<Record<MaturityEvidenceClass, string>> = Object.freeze({
  "formal-qualification": "Formal qualification",
  "human-acceptance": "Human artistic acceptance",
  "previously-unseen": "Previously unseen evaluation",
  "exposed-rerun": "Exposed rerun",
  "live-check": "Live development check",
  "software-tests": "Software regression tests",
});

/*
 * THE DOCUMENTS' OWN WORDS FOR EACH KIND OF EVIDENCE. Each pattern is a phrase the documents use for that kind, never a
 * synonym of our own. Order is display order only; "exposed" removes "previously unseen" (see the module comment).
 */
const CLASS_RULES: readonly { readonly evidenceClass: MaturityEvidenceClass; readonly pattern: RegExp }[] = Object.freeze([
  { evidenceClass: "formal-qualification", pattern: /\b(?:not )?qualif(?:y|ies|ied|ication)\b|\bunqualified\b/i },
  { evidenceClass: "human-acceptance", pattern: /\bhuman[\s-]accept(?:ed|ance|ances)\b|\bowner(?:'s|’s)? acceptance\b|\bowner-accepted\b/i },
  { evidenceClass: "previously-unseen", pattern: /\bfirst run\b|\bheld[\s-]out\b|\bunread until run\b|\bunseen (?:sets?|cells?|wording|evidence)\b/i },
  { evidenceClass: "exposed-rerun", pattern: /\bexposed\b/i },
  { evidenceClass: "live-check", pattern: /\blive[\s-]check(?:s|ed)?\b|\blive-\d{3}[a-z]?\b/i },
  { evidenceClass: "software-tests", pattern: /\bchain\b|\bnpm test\b|\b\d{1,3}(?:,\d{3})+ of \d{1,3}(?:,\d{3})+\b/i },
]);

export interface MaturityMatch { readonly evidenceClass: MaturityEvidenceClass; readonly words: string }

export interface MaturityClassification {
  /** Empty: unclassified. */
  readonly classes: readonly MaturityEvidenceClass[];
  /** The exact words that decided each class. */
  readonly matched: readonly MaturityMatch[];
  /** Where those words were: the item's own text, the table's caption, or its heading. */
  readonly where: "own" | "caption" | "heading" | null;
}

export interface MaturitySource {
  readonly file: string;
  /** Heading path, outermost first, as written. */
  readonly headings: readonly string[];
  /** The innermost heading. */
  readonly heading: string;
  /** The first line of the paragraph the item sits under, as written (for regions a heading does not divide). */
  readonly context: string | null;
  /** 1-based line in the file where the item starts. */
  readonly line: number;
  /** The date written beside the item: its heading's, else its paragraph's, else its own; null when none is written. */
  readonly evidenceDate: string | null;
}

export interface MaturityUnparsed {
  readonly unparsed: true;
  readonly source: { readonly file: string; readonly heading: string; readonly line: number | null };
  readonly reason: string;
  /** Its document is not on this installation (normal on a fresh or public one): the view leaves the part out, not a fault. */
  readonly absent?: true;
}

export interface MaturityStatement {
  readonly kind: "item" | "paragraph";
  /** Verbatim markdown, dedented; the item's own list marker removed. */
  readonly text: string;
  readonly source: MaturitySource;
  readonly classification: MaturityClassification;
  /** The document strikes it through (its convention for done, decided or withdrawn). */
  readonly struck: boolean;
  /**
   * When the item runs past its opening paragraph: that paragraph, and everything after it, verbatim, so a view can show
   * the opening and expand the rest. `text` is always the whole item (`opening + "\n" + remainder`); nothing is dropped,
   * tables inside the item included. Null for a one-paragraph item.
   */
  readonly opening: string | null;
  readonly remainder: string | null;
}

export interface MaturityTableRow { readonly cells: readonly string[]; readonly line: number; readonly classification: MaturityClassification }

export interface MaturityTable {
  readonly source: MaturitySource;
  /** The lines directly above the table, verbatim; null when none. */
  readonly caption: string | null;
  readonly header: readonly string[];
  readonly rows: readonly MaturityTableRow[];
}

export interface MaturityStatusRow {
  readonly cells: readonly string[];
  readonly line: number;
  /** The first cell, verbatim. */
  readonly area: string;
  /** Each numeric column's value, read from its cell (the cell's own digits). */
  readonly counts: Readonly<Record<string, number>>;
}

export interface MaturityStatusCounts {
  readonly source: MaturitySource;
  readonly caption: string | null;
  readonly header: readonly string[];
  /** The header cells that are statuses on the matrix's own ladder, in header order. */
  readonly statusColumns: readonly string[];
  readonly rows: readonly MaturityStatusRow[];
  /** The document's own Total row. */
  readonly total: MaturityStatusRow | null;
  /** Per numeric column: whether the document's Total row equals its rows. A check, not a figure. */
  readonly totalAgrees: Readonly<Record<string, boolean>>;
}

export interface MaturityGapGroup { readonly source: MaturitySource; readonly items: readonly MaturityStatement[] }

export interface MaturityDocumentMeta {
  readonly key: BrainMaturityDocKey;
  readonly file: string;
  readonly sha256: string | null;
  readonly bytes: number | null;
  readonly modifiedAt: string | null;
  /** The newest date written in a heading or in a paragraph's bold lead ("**Baseline (2026-11-30, evening):**"), as
      written, with that heading or lead and its line. */
  readonly newestDate: { readonly date: string; readonly where: string; readonly line: number } | null;
  readonly error: string | null;
  /** The file is not on this installation (a fresh or public installation carries none of the Studio team's development
   *  records). Normal, not an error: the parts read from it are left out, and the view says why once. */
  readonly absent?: boolean;
}

export interface MaturityServedBuild {
  readonly slot: string | null;
  readonly buildId: string | null;
  readonly servedRevision: string | null;
  readonly source: string;
}

export interface MaturityUnsupportedOperation {
  readonly id: string;
  readonly label: string;
  /** Whether the Studio has it anywhere outside the conversation, as the catalogue's owner reads it. */
  readonly elsewhere: boolean;
  /** The exact fixed reply the Director gives, from the catalogue. */
  readonly reply: string;
}

export type Parsed<T> = T | MaturityUnparsed;

/*
 * THE EVALUATION LEDGER (`docs/DIRECTOR_EVALUATIONS.md`). Its rows are transcriptions, each citing the document it copies
 * by exact quotes (never a line number: the documents grow at the top on every deploy); the quotes are found in the
 * documents' text at request time, which gives each row its current line. This module reads the cells and checks each
 * row's shape, never its numbers' meaning: a row whose class is not one of the ledger's own, whose counts are not whole
 * numbers, whose counts exceed its own denominator, whose date is malformed, or whose quote is not found exactly once is
 * returned unparsed with the reason, and the rest are kept. Nothing is summed across rows, and no row is compared with a
 * row of another series.
 */
export type LedgerClass = "independent" | "exposed" | "qualification" | "live" | "regression";
/** The ledger's classes, in the order the view explains them. */
export const LEDGER_CLASSES: readonly LedgerClass[] = Object.freeze(["independent", "exposed", "qualification", "live", "regression"]);
/** Short names, used only where the ledger's own Classes table could not be read. */
export const LEDGER_CLASS_WORDS: Readonly<Record<LedgerClass, string>> = Object.freeze({
  independent: "Independent, previously unseen",
  exposed: "Exposed rerun",
  qualification: "Formal qualification",
  live: "Live development check",
  regression: "Engineering regression tests",
});

/**
 * Where a row was copied from: the file and its exact quotes as the ledger writes them, with the line each quote is on
 * NOW (found at request time; a line number is never written in the ledger, because the documents grow). `start`/`end`
 * are the first quote's line.
 */
export interface LedgerCite {
  readonly file: string;
  readonly start: number;
  readonly end: number;
  readonly quotes: readonly string[];
  readonly lines: readonly number[];
}

export interface LedgerResult {
  readonly cells: readonly string[];
  readonly line: number;
  /** As written; null where the ledger writes "—". */
  readonly date: string | null;
  readonly series: string;
  readonly evidenceClass: LedgerClass;
  readonly arm: string;
  readonly build: string;
  readonly result: number;
  readonly partial: number | null;
  readonly failed: number | null;
  /** The row's own denominator. */
  readonly of: number;
  readonly passRule: string;
  readonly cite: LedgerCite;
}

export interface LedgerDecision {
  readonly cells: readonly string[];
  readonly line: number;
  readonly date: string | null;
  readonly protocol: string;
  readonly set: string;
  readonly candidate: string;
  readonly comparator: string;
  /** The decision cell, verbatim. */
  readonly decision: string;
  readonly qualified: boolean;
  readonly cite: LedgerCite;
}

/** A ledger row that does not have the ledger's shape, with why; it is shown as written and never charted. */
export interface LedgerRowUnparsed { readonly unparsed: true; readonly cells: readonly string[]; readonly line: number; readonly reason: string }

export interface LedgerClassDefinition { readonly evidenceClass: string; readonly name: string; readonly meaning: string; readonly line: number }

export interface MaturityLedger {
  readonly source: MaturitySource;
  /** The ledger's own words for each class (its Classes table). */
  readonly classes: Parsed<readonly LedgerClassDefinition[]>;
  readonly results: Parsed<readonly (LedgerResult | LedgerRowUnparsed)[]>;
  readonly decisions: Parsed<readonly (LedgerDecision | LedgerRowUnparsed)[]>;
  /** Figures the documents record that the ledger leaves out, and why, verbatim. */
  readonly notTranscribed: Parsed<MaturityTable>;
}

export interface BrainMaturity {
  readonly schema: typeof BRAIN_MATURITY_SCHEMA;
  readonly generatedAt: string;
  /** What this response read, and that it read nothing else. */
  readonly locality: string;
  readonly servedBuild: Parsed<MaturityServedBuild>;
  readonly documents: readonly MaturityDocumentMeta[];
  /** The matrix's Baseline paragraph, verbatim. */
  readonly baseline: Parsed<MaturityStatement>;
  /** Formal-qualification statements from the matrix's answer, the foundation's current status and the coverage's "Not qualification". */
  readonly qualificationHeadlines: readonly Parsed<MaturityStatement>[];
  /** Every classified statement, in document order. */
  readonly evidence: readonly Parsed<MaturityStatement>[];
  /** Evaluation tables (coverage rounds; the foundation's protocol tables), each row classified. */
  readonly evaluationTables: readonly Parsed<MaturityTable>[];
  readonly coverage: Parsed<MaturityStatusCounts>;
  readonly coverageNotes: Parsed<readonly MaturityStatement[]>;
  readonly ladder: Parsed<MaturityTable>;
  /** Per-operation and per-piece status tables that carry a "Live"/"Qualified" column. */
  readonly implementationTables: readonly Parsed<MaturityTable>[];
  /** The coverage's "Columns" paragraph: what its operation tables' columns mean, verbatim. */
  readonly implementationColumns: Parsed<MaturityStatement>;
  readonly limitationGroups: readonly Parsed<MaturityGapGroup>[];
  readonly directorDefects: Parsed<MaturityGapGroup>;
  readonly remainingLimits: readonly Parsed<MaturityStatement>[];
  readonly generationModel: Parsed<MaturityGapGroup>;
  readonly unsupported: {
    readonly catalogue: Parsed<readonly MaturityUnsupportedOperation[]>;
    readonly documented: Parsed<MaturityTable>;
    readonly humanOnly: Parsed<MaturityStatement>;
  };
  readonly outstanding: {
    readonly nextUnits: Parsed<MaturityGapGroup>;
    readonly ownerDecisions: Parsed<MaturityGapGroup>;
  };
  /** The evaluation ledger, read from `docs/DIRECTOR_EVALUATIONS.md`. */
  readonly ledger: Parsed<MaturityLedger>;
}

export interface BrainMaturityInput {
  /** A key left out reads as a document that could not be read. */
  readonly documents: Readonly<Partial<Record<BrainMaturityDocKey, { readonly text: string | null; readonly error?: string | null; readonly absent?: boolean }>>>;
  readonly meta?: readonly MaturityDocumentMeta[];
  readonly servedBuild?: Parsed<MaturityServedBuild>;
  readonly unsupported?: Parsed<readonly MaturityUnsupportedOperation[]>;
  readonly generatedAt?: string;
}

/* ───────────────────────────── markdown, read as written ───────────────────────────── */

export interface MdLine { readonly n: number; readonly text: string }
export interface MdSection {
  readonly level: number;
  readonly heading: string;
  readonly line: number;
  readonly path: readonly string[];
  /** Lines up to the next heading of any level. */
  readonly own: readonly MdLine[];
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*(?:```|~~~)/;
const MARKER = /^(\s*)(?:[-*+]|\d+\.)\s+/;
const TABLE_LINE = /^\s*\|/;
const SEPARATOR = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const DATE = /\b\d{4}-\d{2}-\d{2}(?:\/\d{2})?\b/;
const indentOf = (text: string) => text.length - text.trimStart().length;
const blank = (line: MdLine | undefined) => !line || !line.text.trim();

/** The document's sections, in order. A heading inside a code fence is not a heading. */
export function markdownSections(text: string): MdSection[] {
  const lines = text.split(/\r?\n/).map((value, index) => ({ n: index + 1, text: value }));
  const heads: { level: number; heading: string; index: number }[] = [];
  let fenced = false;
  lines.forEach((line, index) => {
    if (FENCE.test(line.text)) { fenced = !fenced; return; }
    if (fenced) return;
    const match = HEADING.exec(line.text);
    if (match) heads.push({ level: match[1].length, heading: match[2], index });
  });
  const stack: { level: number; heading: string }[] = [];
  return heads.map((head, k) => {
    while (stack.length && stack[stack.length - 1].level >= head.level) stack.pop();
    stack.push({ level: head.level, heading: head.heading });
    const end = k + 1 < heads.length ? heads[k + 1].index : lines.length;
    return { level: head.level, heading: head.heading, line: head.index + 1, path: stack.map(entry => entry.heading), own: lines.slice(head.index + 1, end) };
  });
}

/** A section and every section under it, in order. */
function sectionTree(sections: readonly MdSection[], root: MdSection): MdSection[] {
  const start = sections.indexOf(root);
  const out = [root];
  for (let k = start + 1; k < sections.length && sections[k].level > root.level; k++) out.push(sections[k]);
  return out;
}

function splitRow(text: string): string[] {
  let body = text.trim();
  if (body.startsWith("|")) body = body.slice(1);
  if (body.endsWith("|") && !body.endsWith("\\|")) body = body.slice(0, -1);
  const cells: string[] = [];
  let current = "", code = false;
  for (let i = 0; i < body.length; i++) {
    const char = body[i];
    if (char === "\\" && body[i + 1] === "|") { current += "|"; i++; continue; }
    if (char === "`") code = !code;
    if (char === "|" && !code) { cells.push(current.trim()); current = ""; continue; }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

/** A markdown table from its lines: a header, a separator and at least one row, every row as wide as the header. */
export function parseMarkdownTable(lines: readonly MdLine[]): { header: string[]; rows: { cells: string[]; line: number }[] } | { reason: string; line: number | null } {
  if (lines.length < 3) return { reason: `A table needs a header, a separator and a row; found ${lines.length} line(s).`, line: lines[0]?.n ?? null };
  if (!SEPARATOR.test(lines[1].text)) return { reason: "The line after the table's header is not a separator row.", line: lines[1].n };
  const header = splitRow(lines[0].text);
  const rows: { cells: string[]; line: number }[] = [];
  for (const line of lines.slice(2)) {
    const cells = splitRow(line.text);
    if (cells.length !== header.length) return { reason: `Line ${line.n} has ${cells.length} cells where the header has ${header.length}.`, line: line.n };
    rows.push({ cells, line: line.n });
  }
  return { header, rows };
}

/** Each run of table lines in a section, with the lines directly above it (its caption). */
function tableBlocks(lines: readonly MdLine[]): { lines: MdLine[]; caption: MdLine[] }[] {
  const out: { lines: MdLine[]; caption: MdLine[] }[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!TABLE_LINE.test(lines[i].text)) continue;
    const run: MdLine[] = [];
    let j = i;
    while (j < lines.length && TABLE_LINE.test(lines[j].text)) run.push(lines[j++]);
    const tableIndent = indentOf(run[0].text);
    const caption: MdLine[] = [];
    let k = i - 1;
    while (k >= 0 && blank(lines[k])) k--;
    for (; k >= 0 && !blank(lines[k]) && !TABLE_LINE.test(lines[k].text); k--) {
      caption.unshift(lines[k]);
      /* A caption ends at the list item it belongs to: the paragraph or item the table sits in, nothing above it. */
      if (MARKER.test(lines[k].text) && indentOf(lines[k].text) <= tableIndent) break;
    }
    out.push({ lines: run, caption });
    i = j - 1;
  }
  return out;
}

/** List items starting at `indent` (default: the shallowest marker), each with its continuation and nested lines. */
function listItems(lines: readonly MdLine[], options: { indent?: number; stopBelow?: boolean } = {}): MdLine[][] {
  const markers = lines.filter(line => !TABLE_LINE.test(line.text) && MARKER.test(line.text));
  if (!markers.length) return [];
  const indent = options.indent ?? Math.min(...markers.map(line => indentOf(line.text)));
  const items: MdLine[][] = [];
  let i = 0;
  while (i < lines.length) {
    const text = lines[i].text;
    if (text.trim() && options.stopBelow && indentOf(text) < indent) break;
    if (!TABLE_LINE.test(text) && MARKER.test(text) && indentOf(text) === indent) {
      const item = [lines[i++]];
      while (i < lines.length) {
        if (blank(lines[i])) {
          let j = i;
          while (j < lines.length && blank(lines[j])) j++;
          if (j < lines.length && indentOf(lines[j].text) > indent) { item.push(...lines.slice(i, j)); i = j; continue; }
          break;
        }
        if (indentOf(lines[i].text) <= indent) break;
        item.push(lines[i++]);
      }
      items.push(item);
      continue;
    }
    i++;
  }
  return items;
}

/** Top-level items and the paragraphs between them, in order. Table lines are left to `tableBlocks`. */
function sectionBlocks(lines: readonly MdLine[]): { kind: "item" | "paragraph"; lines: MdLine[] }[] {
  const items = listItems(lines);
  const inItem = new Set(items.flat().map(line => line.n));
  const blocks: { kind: "item" | "paragraph"; lines: MdLine[]; first: number }[] = items.map(item => ({ kind: "item" as const, lines: item, first: item[0].n }));
  let paragraph: MdLine[] = [];
  const flush = () => { if (paragraph.length) blocks.push({ kind: "paragraph", lines: paragraph, first: paragraph[0].n }); paragraph = []; };
  for (const line of lines) {
    if (inItem.has(line.n) || blank(line) || TABLE_LINE.test(line.text) || HEADING.test(line.text)) { flush(); continue; }
    paragraph.push(line);
  }
  flush();
  return blocks.sort((a, b) => a.first - b.first).map(({ kind, lines: blockLines }) => ({ kind, lines: blockLines }));
}

/** An item's lines as written: dedented by its own indent, its marker removed, trailing blanks dropped. Every other
    line is kept, tables inside the item included. */
function itemLines(lines: readonly MdLine[], kind: "item" | "paragraph"): string[] {
  const base = indentOf(lines[0].text);
  const kept = lines.map(line => line.text.slice(Math.min(base, indentOf(line.text))));
  if (kind === "item") kept[0] = kept[0].replace(MARKER, "");
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
  return kept;
}

function itemText(lines: readonly MdLine[], kind: "item" | "paragraph"): string {
  return itemLines(lines, kind).join("\n");
}

/** A statement from its lines: the whole text, and its opening paragraph and remainder when it has more than one. */
function statementOf(file: string, section: MdSection, lines: readonly MdLine[], kind: "item" | "paragraph", context: string | null): MaturityStatement {
  const all = itemLines(lines, kind);
  const text = all.join("\n");
  const lead = kind === "item" ? Math.min(leadLines(lines).length, all.length) : all.length;
  return {
    kind, text,
    source: sourceOf(file, section, lines[0].n, context, text),
    classification: classifyInOrder([{ where: "own", text }]),
    struck: /^~~/.test(text.trim()),
    opening: lead < all.length ? all.slice(0, lead).join("\n") : null,
    remainder: lead < all.length ? all.slice(lead).join("\n") : null,
  };
}

/** The item's opening paragraph: up to its first blank line or nested list. */
function leadLines(lines: readonly MdLine[]): MdLine[] {
  const base = indentOf(lines[0].text);
  const out = [lines[0]];
  for (const line of lines.slice(1)) {
    if (blank(line) || TABLE_LINE.test(line.text) || (MARKER.test(line.text) && indentOf(line.text) > base)) break;
    out.push(line);
  }
  return out;
}

/* ───────────────────────────── classification ───────────────────────────── */

/** Classify one text by the documents' own words. "exposed" removes "previously unseen". */
export function classifyEvidenceWords(text: string): { classes: MaturityEvidenceClass[]; matched: MaturityMatch[] } {
  const matched: MaturityMatch[] = [];
  for (const rule of CLASS_RULES) {
    const match = rule.pattern.exec(text);
    if (match) matched.push({ evidenceClass: rule.evidenceClass, words: match[0] });
  }
  const exposed = matched.some(entry => entry.evidenceClass === "exposed-rerun");
  const kept = exposed ? matched.filter(entry => entry.evidenceClass !== "previously-unseen") : matched;
  return { classes: kept.map(entry => entry.evidenceClass), matched: kept };
}

const UNCLASSIFIED: MaturityClassification = Object.freeze({ classes: [], matched: [], where: null });

/** The first of these texts that names a class decides, and says where it was. */
function classifyInOrder(texts: readonly { where: "own" | "caption" | "heading"; text: string | null }[]): MaturityClassification {
  for (const entry of texts) {
    if (!entry.text) continue;
    const found = classifyEvidenceWords(entry.text);
    if (found.classes.length) return { classes: found.classes, matched: found.matched, where: entry.where };
  }
  return UNCLASSIFIED;
}

/* ───────────────────────────── sources ───────────────────────────── */

function firstDate(text: string | null | undefined): string | null {
  return text ? DATE.exec(text)?.[0] ?? null : null;
}

function sourceOf(file: string, section: MdSection | null, line: number, context: string | null, ownText: string | null): MaturitySource {
  const headings = section?.path ?? [];
  const headingDate = [...headings].reverse().map(firstDate).find(Boolean) ?? null;
  return {
    file, headings, heading: headings[headings.length - 1] ?? "", context, line,
    evidenceDate: headingDate ?? firstDate(context) ?? firstDate(ownText),
  };
}

function unparsed(file: string, heading: string, line: number | null, reason: string): MaturityUnparsed {
  return { unparsed: true, source: { file, heading, line }, reason };
}

export function isUnparsed(value: unknown): value is MaturityUnparsed {
  return typeof value === "object" && value !== null && (value as { unparsed?: unknown }).unparsed === true;
}

function attempt<T>(file: string, heading: string, run: () => Parsed<T>): Parsed<T> {
  try { return run(); } catch (error) {
    return unparsed(file, heading, null, `The parser stopped: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/* ───────────────────────────── one document, parsed ───────────────────────────── */

interface Doc { readonly key: BrainMaturityDocKey; readonly file: string; readonly text: string | null; readonly error: string | null; readonly absent: boolean; readonly sections: readonly MdSection[] }

function findSection(doc: Doc, pattern: RegExp, level?: number): MdSection | null {
  return doc.sections.find(section => pattern.test(section.heading) && (level === undefined || section.level === level)) ?? null;
}

function missing(doc: Doc, heading: string): MaturityUnparsed {
  if (doc.text === null && doc.absent) return { ...unparsed(doc.file, heading, null, "Not on this installation."), absent: true };
  return doc.text === null
    ? unparsed(doc.file, heading, null, `The document could not be read${doc.error ? `: ${doc.error}` : "."}`)
    : unparsed(doc.file, heading, null, `No heading matching "${heading}" was found in the document.`);
}

function statementsOf(doc: Doc, section: MdSection, lines: readonly MdLine[] = section.own): MaturityStatement[] {
  let context: string | null = null;
  return sectionBlocks(lines).map(block => {
    if (block.kind === "paragraph") context = block.lines[0].text.trim();
    return statementOf(doc.file, section, block.lines, block.kind, block.kind === "item" ? context : null);
  });
}

function tablesOf(doc: Doc, section: MdSection, accept: (header: readonly string[]) => boolean, classify: boolean): Parsed<MaturityTable>[] {
  const out: Parsed<MaturityTable>[] = [];
  for (const block of tableBlocks(section.own)) {
    const parsed = parseMarkdownTable(block.lines);
    if ("reason" in parsed) {
      if (accept(splitRow(block.lines[0].text))) out.push(unparsed(doc.file, section.heading, parsed.line, parsed.reason));
      continue;
    }
    if (!accept(parsed.header)) continue;
    const caption = block.caption.length ? itemText(block.caption, "paragraph") : null;
    const headingText = [...section.path].reverse().join("\n");
    out.push({
      source: sourceOf(doc.file, section, block.lines[0].n, caption?.split("\n")[0] ?? null, null),
      caption, header: parsed.header,
      rows: parsed.rows.map(row => ({
        cells: row.cells, line: row.line,
        classification: classify ? classifyInOrder([{ where: "own", text: row.cells.join(" | ") }, { where: "caption", text: caption }, { where: "heading", text: headingText }]) : UNCLASSIFIED,
      })),
    });
  }
  return out;
}

function newestDate(doc: Doc): MaturityDocumentMeta["newestDate"] {
  let best: { date: string; where: string; line: number } | null = null;
  const consider = (text: string, line: number) => {
    const date = firstDate(text);
    if (date && (!best || date.slice(0, 10) > best.date.slice(0, 10))) best = { date, where: text, line };
  };
  for (const section of doc.sections) {
    consider(section.heading, section.line);
    for (const line of section.own) {
      const lead = /^\*\*([^*]+)\*\*/.exec(line.text);
      if (lead) consider(lead[1].trim(), line.n);
    }
  }
  return best;
}

const stripBold = (cell: string) => cell.replace(/\*\*/g, "").trim();

/* ───────────────────────────── the parts ───────────────────────────── */

function readLadder(matrix: Doc): Parsed<MaturityTable> {
  const section = findSection(matrix, /^The status ladder\b/i);
  if (!section) return missing(matrix, "The status ladder");
  const tables = tablesOf(matrix, section, header => /^status$/i.test(header[0] ?? ""), false);
  return tables[0] ?? unparsed(matrix.file, section.heading, section.line, "No table headed Status was found under the heading.");
}

function readCoverage(matrix: Doc, ladder: Parsed<MaturityTable>): Parsed<MaturityStatusCounts> {
  const section = findSection(matrix, /^The answer\b/i);
  if (!section) return missing(matrix, "The answer: how close is V1?");
  if (isUnparsed(ladder)) return unparsed(matrix.file, section.heading, section.line, "The status ladder could not be read, so the status columns cannot be identified.");
  const statuses = new Set(ladder.rows.map(row => stripBold(row.cells[0] ?? "").toLowerCase()));
  const block = tableBlocks(section.own).find(candidate => /^area$/i.test(splitRow(candidate.lines[0].text)[0] ?? ""));
  if (!block) return unparsed(matrix.file, section.heading, section.line, "No table headed Area was found under the heading.");
  const parsed = parseMarkdownTable(block.lines);
  if ("reason" in parsed) return unparsed(matrix.file, section.heading, parsed.line, parsed.reason);
  const statusColumns = parsed.header.filter(cell => statuses.has(cell.toLowerCase()));
  if (!statusColumns.length) return unparsed(matrix.file, section.heading, block.lines[0].n, "No column of the Area table is a status on the ladder.");
  const numericColumns = parsed.header.slice(1);
  const rows: MaturityStatusRow[] = [];
  let total: MaturityStatusRow | null = null;
  for (const row of parsed.rows) {
    const counts: Record<string, number> = {};
    for (const column of numericColumns) {
      const cell = stripBold(row.cells[parsed.header.indexOf(column)]);
      if (!/^\d+$/.test(cell)) return unparsed(matrix.file, section.heading, row.line, `The ${column} cell on line ${row.line} is not a whole number ("${row.cells[parsed.header.indexOf(column)]}").`);
      counts[column] = Number(cell);
    }
    const entry = { cells: row.cells, line: row.line, area: row.cells[0], counts };
    if (/^total$/i.test(stripBold(row.cells[0]))) total = entry; else rows.push(entry);
  }
  if (!rows.length) return unparsed(matrix.file, section.heading, block.lines[0].n, "The Area table has no area rows.");
  const totalAgrees: Record<string, boolean> = {};
  if (total) for (const column of numericColumns) totalAgrees[column] = rows.reduce((sum, row) => sum + row.counts[column], 0) === total.counts[column];
  const caption = block.caption.length ? itemText(block.caption, "paragraph") : null;
  return { source: sourceOf(matrix.file, section, block.lines[0].n, caption, null), caption, header: parsed.header, statusColumns, rows, total, totalAgrees };
}

function readMatrixBaselineRegion(matrix: Doc): { baseline: Parsed<MaturityStatement>; statements: MaturityStatement[] } {
  const root = matrix.sections[0];
  if (!root) return { baseline: missing(matrix, "Baseline"), statements: [] };
  const start = root.own.findIndex(line => /^\*\*Baseline \(/.test(line.text));
  if (start < 0) return { baseline: unparsed(matrix.file, root.heading, root.line, "No paragraph opening \"**Baseline (\" was found before the first section."), statements: [] };
  const end = root.own.findIndex((line, index) => index > start && /^\*\*(?:Previous baseline|Baseline) \(/.test(line.text));
  const region = root.own.slice(start, end < 0 ? undefined : end);
  const statements = statementsOf(matrix, root, region);
  const baseline = statements.find(statement => statement.kind === "paragraph" && /^\*\*Baseline \(/.test(statement.text));
  return { baseline: baseline ?? unparsed(matrix.file, root.heading, region[0].n, "The Baseline paragraph could not be separated from its list."), statements };
}

function readGapGroups(matrix: Doc): Parsed<MaturityGapGroup>[] {
  const section = findSection(matrix, /acceptance gaps/i, 2);
  if (!section) return [missing(matrix, "V1 acceptance gaps, ranked")];
  const groups = sectionTree(matrix.sections, section).filter(sub => sub.level === section.level + 1);
  if (!groups.length) return [unparsed(matrix.file, section.heading, section.line, "The gaps section has no sub-headings.")];
  return groups.map(group => {
    const items = statementsOf(matrix, group, group.own).filter(statement => statement.kind === "item");
    return items.length ? { source: sourceOf(matrix.file, group, group.line, null, null), items } : unparsed(matrix.file, group.heading, group.line, "No list items were found under the heading.");
  });
}

function readDirectorDefects(matrix: Doc): Parsed<MaturityGapGroup> {
  const section = findSection(matrix, /acceptance gaps/i, 2);
  if (!section) return missing(matrix, "V1 acceptance gaps, ranked");
  for (const group of sectionTree(matrix.sections, section)) {
    for (const item of listItems(group.own)) {
      const at = item.findIndex(line => /\*\*Defects tracked\*\*/.test(line.text));
      if (at < 0) continue;
      const rest = item.slice(at + 1);
      const firstMarker = rest.find(line => MARKER.test(line.text));
      if (!firstMarker) return unparsed(matrix.file, group.heading, item[at].n, "\"Defects tracked\" has no list under it.");
      const defects = listItems(rest, { indent: indentOf(firstMarker.text), stopBelow: true });
      const context = item[at].text.trim();
      return {
        source: sourceOf(matrix.file, group, item[at].n, context, null),
        items: defects.map(lines => statementOf(matrix.file, group, lines, "item", context)),
      };
    }
  }
  return unparsed(matrix.file, section.heading, section.line, "No \"Defects tracked\" list was found under the gaps.");
}

function readItemsSection(doc: Doc, pattern: RegExp, name: string): Parsed<MaturityGapGroup> {
  const section = findSection(doc, pattern);
  if (!section) return missing(doc, name);
  const items = statementsOf(doc, section);
  return items.length ? { source: sourceOf(doc.file, section, section.line, null, null), items } : unparsed(doc.file, section.heading, section.line, "Nothing was found under the heading.");
}

function readRemainingLimits(coverage: Doc): Parsed<MaturityStatement>[] {
  if (coverage.text === null) return [missing(coverage, "Remaining limits")];
  const out: MaturityStatement[] = [];
  for (const section of coverage.sections) {
    if (/remaining limits/i.test(section.heading)) { out.push(...statementsOf(coverage, section).filter(statement => statement.kind === "item")); continue; }
    for (const statement of statementsOf(coverage, section)) if (statement.kind === "item" && /^\*\*Remaining limits:?\*\*/i.test(statement.text)) out.push(statement);
  }
  return out.length ? out : [unparsed(coverage.file, "Remaining limits", null, "No \"Remaining limits\" heading or item was found.")];
}

function readUnsupportedDocumented(coverage: Doc): Parsed<MaturityTable> {
  const section = findSection(coverage, /^Not integrated\b/i);
  if (!section) return missing(coverage, "Not integrated (owner identified)");
  return tablesOf(coverage, section, () => true, false)[0] ?? unparsed(coverage.file, section.heading, section.line, "No table was found under the heading.");
}

function readHumanOnly(coverage: Doc): Parsed<MaturityStatement> {
  const section = findSection(coverage, /^How it works\b/i);
  if (!section) return missing(coverage, "How it works");
  return statementsOf(coverage, section).find(statement => /^\*\*Human-only\b/i.test(statement.text))
    ?? unparsed(coverage.file, section.heading, section.line, "No item opening \"**Human-only\" was found under the heading.");
}

/* ───────────────────────────── the evaluation ledger ───────────────────────────── */

/* A Source cell: the file, then one or more exact quotes in double quotes ( `docs/X.md` "quote" "quote" ). */
const LEDGER_SOURCE = /^`?(docs\/[A-Za-z0-9_./-]+\.md)`?((?:\s+"[^"]+")+)\s*$/;
const WHOLE = /^(?:\d{1,3}(?:,\d{3})+|\d+)$/;
const NONE_CELL = /^(?:—|–|-)$/;
const FULL_DATE = /^\d{4}-\d{2}-\d{2}(?:\/\d{2})?$/;

/** A whole number as written ("12,281" included); null for anything else. */
export function ledgerWhole(cell: string): number | null {
  const text = stripBold(cell);
  return WHOLE.test(text) ? Number(text.replace(/,/g, "")) : null;
}

/** A Source cell's file and quotes, as written; null when the cell does not have that shape. */
export function ledgerSource(cell: string): { readonly file: string; readonly quotes: readonly string[] } | null {
  const match = LEDGER_SOURCE.exec(cell.trim());
  if (!match) return null;
  const quotes = [...match[2].matchAll(/"([^"]+)"/g)].map(found => found[1]);
  return quotes.every(quote => quote.trim().length > 0) ? { file: match[1], quotes } : null;
}

/** Finds a Source cell's quotes in the text the ledger may cite: `{ cite }` with each quote's current line, or `{ reason }`. */
export type LedgerResolver = (file: string, quotes: readonly string[]) => { readonly cite: LedgerCite } | { readonly reason: string };

/**
 * The resolver over the documents' text as read now. A quote must sit on one line and be found exactly once in its file:
 * not found, or found more than once, is a reason, never a guess. Only the documents the ledger transcribes may be cited.
 */
export function ledgerResolver(texts: Readonly<Record<string, string | null | undefined>>): LedgerResolver {
  const lines = new Map<string, readonly string[]>();
  return (file, quotes) => {
    if (!(file in texts)) return { reason: `The source ${file} is not one of the documents the ledger transcribes (${Object.keys(texts).join(", ")}).` };
    const text = texts[file];
    if (text === null || text === undefined) return { reason: `The source ${file} could not be read, so its quotes cannot be found.` };
    if (!lines.has(file)) lines.set(file, text.split(/\r?\n/));
    const own = lines.get(file)!;
    const at: number[] = [];
    for (const quote of quotes) {
      const found: number[] = [];
      own.forEach((line, index) => { for (let from = line.indexOf(quote); from >= 0; from = line.indexOf(quote, from + 1)) found.push(index + 1); });
      if (!found.length) return { reason: `The quote "${quote}" is not found in ${file}; the sentence it copied has changed or moved to another document.` };
      if (found.length > 1) return { reason: `The quote "${quote}" is found ${found.length} times in ${file} (lines ${found.join(", ")}); it no longer names one place.` };
      at.push(found[0]);
    }
    return { cite: { file, start: at[0], end: at[0], quotes, lines: at } };
  };
}

function resolveSource(cell: string, resolve: LedgerResolver): { readonly cite: LedgerCite } | { readonly reason: string } {
  const source = ledgerSource(cell);
  if (!source) return { reason: `The source "${cell}" is not a document path followed by one or more quotes in double quotes.` };
  return resolve(source.file, source.quotes);
}

interface LedgerTable { readonly section: MdSection; readonly rows: readonly { cells: string[]; line: number }[]; readonly index: Readonly<Record<string, number>> }

/** The ledger keeps one table per heading; a second one would otherwise be dropped unseen, so it makes the part unread. */
function oneTableReason(count: number): string | null {
  if (!count) return "No table was found under the heading.";
  return count > 1 ? `${count} tables were found under the heading, where the ledger keeps one; none is read, so no row is dropped unseen.` : null;
}

/** The one table under the level-2 heading, with each named column's index; unparsed when the heading, the table or a column is missing, or when there is more than one table. */
function ledgerTable(doc: Doc, heading: RegExp, name: string, columns: readonly string[]): Parsed<LedgerTable> {
  const section = findSection(doc, heading, 2);
  if (!section) return missing(doc, name);
  const blocks = tableBlocks(section.own);
  const reason = oneTableReason(blocks.length);
  if (reason) return unparsed(doc.file, section.heading, blocks[1]?.lines[0].n ?? section.line, reason);
  const block = blocks[0];
  const parsed = parseMarkdownTable(block.lines);
  if ("reason" in parsed) return unparsed(doc.file, section.heading, parsed.line, parsed.reason);
  const index: Record<string, number> = {};
  for (const column of columns) {
    const at = parsed.header.findIndex(cell => stripBold(cell).toLowerCase() === column.toLowerCase());
    if (at < 0) return unparsed(doc.file, section.heading, block.lines[0].n, `The table has no "${column}" column.`);
    index[column] = at;
  }
  return { section, rows: parsed.rows, index };
}

export const LEDGER_RESULT_COLUMNS = Object.freeze(["Date", "Series", "Class", "Arm", "Build", "Result", "Partial", "Failed", "Of", "Counts as a pass", "Source"] as const);
export const LEDGER_DECISION_COLUMNS = Object.freeze(["Date", "Protocol", "Set", "Candidate", "Comparator", "Decision", "Source"] as const);

function ledgerDate(cell: string): string | null | undefined {
  if (NONE_CELL.test(cell)) return null;
  return FULL_DATE.test(cell) ? cell : undefined;
}

/** One results row, checked for shape only: class, whole counts within the row's own denominator, date and source. */
export function parseLedgerResult(cells: readonly string[], line: number, index: Readonly<Record<string, number>>, resolve: LedgerResolver): LedgerResult | LedgerRowUnparsed {
  const cell = (column: string) => (cells[index[column]] ?? "").trim();
  const bad = (reason: string): LedgerRowUnparsed => ({ unparsed: true, cells, line, reason });
  const evidenceClass = stripBold(cell("Class")).toLowerCase();
  if (!(LEDGER_CLASSES as readonly string[]).includes(evidenceClass)) return bad(`The class "${cell("Class")}" is not one of the ledger's classes (${LEDGER_CLASSES.join(", ")}).`);
  const series = cell("Series");
  if (!series || NONE_CELL.test(series)) return bad("The row names no series.");
  const result = ledgerWhole(cell("Result")), of = ledgerWhole(cell("Of"));
  if (result === null) return bad(`The result "${cell("Result")}" is not a whole number.`);
  if (of === null || of === 0) return bad(`The denominator "${cell("Of")}" is not a whole number above zero.`);
  const optional = (column: "Partial" | "Failed"): number | null | undefined => NONE_CELL.test(cell(column)) ? null : (ledgerWhole(cell(column)) ?? undefined);
  const partial = optional("Partial"), failed = optional("Failed");
  if (partial === undefined) return bad(`The partial count "${cell("Partial")}" is neither a whole number nor "—".`);
  if (failed === undefined) return bad(`The failed count "${cell("Failed")}" is neither a whole number nor "—".`);
  if (result + (partial ?? 0) + (failed ?? 0) > of) {
    return bad(`The counts written (${[cell("Result"), cell("Partial"), cell("Failed")].filter(value => !NONE_CELL.test(value)).join(", ")}) are more than the row's own denominator (${cell("Of")}).`);
  }
  const date = ledgerDate(cell("Date"));
  if (date === undefined) return bad(`The date "${cell("Date")}" is not written as YYYY-MM-DD or "—".`);
  const found = resolveSource(cell("Source"), resolve);
  if ("reason" in found) return bad(found.reason);
  const cite = found.cite;
  return {
    cells, line, date, series, evidenceClass: evidenceClass as LedgerClass, arm: cell("Arm"), build: cell("Build"),
    result, partial, failed, of, passRule: cell("Counts as a pass"), cite,
  };
}

/** One decision row: the decision must be QUALIFIED or NOT QUALIFIED as written. */
export function parseLedgerDecision(cells: readonly string[], line: number, index: Readonly<Record<string, number>>, resolve: LedgerResolver): LedgerDecision | LedgerRowUnparsed {
  const cell = (column: string) => (cells[index[column]] ?? "").trim();
  const bad = (reason: string): LedgerRowUnparsed => ({ unparsed: true, cells, line, reason });
  const decision = stripBold(cell("Decision"));
  if (!/^(?:NOT )?QUALIFIED$/i.test(decision)) return bad(`The decision "${cell("Decision")}" is neither QUALIFIED nor NOT QUALIFIED.`);
  if (!cell("Protocol") || !cell("Set")) return bad("The row names no protocol or no set.");
  const date = ledgerDate(cell("Date"));
  if (date === undefined) return bad(`The date "${cell("Date")}" is not written as YYYY-MM-DD or "—".`);
  const found = resolveSource(cell("Source"), resolve);
  if ("reason" in found) return bad(found.reason);
  const cite = found.cite;
  return {
    cells, line, date, protocol: cell("Protocol"), set: cell("Set"), candidate: cell("Candidate"), comparator: cell("Comparator"),
    decision: cell("Decision"), qualified: !/^not\b/i.test(decision), cite,
  };
}

function readLedger(doc: Doc, sources: readonly Doc[]): Parsed<MaturityLedger> {
  if (doc.text === null) return missing(doc, "Results");
  const root = doc.sections[0];
  if (!root) return unparsed(doc.file, "Director evaluation ledger", null, "The document has no heading.");
  const resolve = ledgerResolver(Object.fromEntries(sources.map(source => [source.file, source.text])));
  const results = attempt<readonly (LedgerResult | LedgerRowUnparsed)[]>(doc.file, "Results", () => {
    const table = ledgerTable(doc, /^Results$/i, "Results", LEDGER_RESULT_COLUMNS);
    return isUnparsed(table) ? table : table.rows.map(row => parseLedgerResult(row.cells, row.line, table.index, resolve));
  });
  const decisions = attempt<readonly (LedgerDecision | LedgerRowUnparsed)[]>(doc.file, "Qualification decisions", () => {
    const table = ledgerTable(doc, /^Qualification decisions$/i, "Qualification decisions", LEDGER_DECISION_COLUMNS);
    return isUnparsed(table) ? table : table.rows.map(row => parseLedgerDecision(row.cells, row.line, table.index, resolve));
  });
  const classes = attempt<readonly LedgerClassDefinition[]>(doc.file, "Classes", () => {
    const table = ledgerTable(doc, /^Classes$/i, "Classes", ["Class", "Name", "What it means"]);
    return isUnparsed(table) ? table : table.rows.map(row => ({
      evidenceClass: stripBold(row.cells[table.index.Class]).toLowerCase(), name: row.cells[table.index.Name], meaning: row.cells[table.index["What it means"]], line: row.line,
    }));
  });
  const notTranscribed = attempt<MaturityTable>(doc.file, "Not transcribed", () => {
    const section = findSection(doc, /^Not transcribed$/i, 2);
    if (!section) return missing(doc, "Not transcribed");
    const tables = tablesOf(doc, section, () => true, false);
    const reason = oneTableReason(tables.length);
    return reason ? unparsed(doc.file, section.heading, section.line, reason) : tables[0];
  });
  return { source: sourceOf(doc.file, root, root.line, null, null), classes, results, decisions, notTranscribed };
}

/*
 * WHAT THE VIEW CHARTS, GROUPED FROM THE LEDGER'S OWN COLUMNS (pure; no figure is made). A series is the ledger's Series
 * cell: one set and one rule. A comparison chart draws one series at a time, and `of` is that series' denominator only when
 * every row writes the same one (otherwise null, and each row is drawn against its own). Qualification series belong to the
 * decision group whose protocol their Series cell names first ("Protocol 9 · C7 · track 1"). Nothing is summed, averaged
 * or compared across series.
 */
export interface LedgerSeries {
  readonly series: string;
  /** The classes its rows carry, in ledger order, each once. */
  readonly classes: readonly LedgerClass[];
  readonly rows: readonly LedgerResult[];
  /** The denominator every row shares; null when the rows write different ones. */
  readonly of: number | null;
  /** Every row writes a partial and a failed count (a pass / partial / fail grade). */
  readonly graded: boolean;
}

export interface LedgerQualificationGroup {
  readonly protocol: string;
  readonly date: string | null;
  readonly decisions: readonly LedgerDecision[];
  readonly series: readonly LedgerSeries[];
}

export interface LedgerCharts {
  /** Series whose rows are independent or exposed only. */
  readonly fresh: readonly LedgerSeries[];
  /** Decisions in ledger order, grouped by protocol, each with its numeric series. */
  readonly qualification: readonly LedgerQualificationGroup[];
  /** Qualification series no decision group names (the release criteria). */
  readonly qualificationOther: readonly LedgerSeries[];
  readonly live: readonly LedgerResult[];
  readonly regression: readonly LedgerResult[];
  /** Any series mixing a fresh class with another, or otherwise not placed above; drawn row by row. */
  readonly other: readonly LedgerSeries[];
  /** The series holding the latest independent row by its written date (ledger order among equal dates), with every row of it. */
  readonly latestIndependent: LedgerSeries | null;
  readonly latestLive: LedgerResult | null;
  readonly latestRegression: LedgerResult | null;
  readonly latestDecisions: LedgerQualificationGroup | null;
  /** Every decision the ledger records as QUALIFIED. */
  readonly qualified: readonly LedgerDecision[];
}

export function isLedgerRowUnparsed(value: unknown): value is LedgerRowUnparsed {
  return typeof value === "object" && value !== null && (value as { unparsed?: unknown }).unparsed === true && Array.isArray((value as { cells?: unknown }).cells);
}

export function ledgerCharts(results: readonly (LedgerResult | LedgerRowUnparsed)[], decisions: readonly (LedgerDecision | LedgerRowUnparsed)[]): LedgerCharts {
  const rows = results.filter((row): row is LedgerResult => !isLedgerRowUnparsed(row));
  const decided = decisions.filter((row): row is LedgerDecision => !isLedgerRowUnparsed(row));
  const bySeries = new Map<string, LedgerResult[]>();
  for (const row of rows) bySeries.set(row.series, [...(bySeries.get(row.series) ?? []), row]);
  const series: LedgerSeries[] = [...bySeries.entries()].map(([name, members]) => ({
    series: name,
    classes: members.map(row => row.evidenceClass).filter((value, index, all) => all.indexOf(value) === index),
    rows: members,
    of: members.every(row => row.of === members[0].of) ? members[0].of : null,
    graded: members.every(row => row.partial !== null && row.failed !== null),
  }));
  const groups: { protocol: string; date: string | null; decisions: LedgerDecision[]; series: LedgerSeries[] }[] = [];
  for (const decision of decided) {
    const group = groups.find(entry => entry.protocol === decision.protocol);
    if (group) group.decisions.push(decision); else groups.push({ protocol: decision.protocol, date: decision.date, decisions: [decision], series: [] });
  }
  const placed = new Set<LedgerSeries>();
  const only = (entry: LedgerSeries, allowed: readonly LedgerClass[]) => entry.classes.every(value => allowed.includes(value));
  const fresh = series.filter(entry => only(entry, ["independent", "exposed"]));
  fresh.forEach(entry => placed.add(entry));
  const qualificationSeries = series.filter(entry => only(entry, ["qualification"]));
  const qualificationOther: LedgerSeries[] = [];
  for (const entry of qualificationSeries) {
    const group = groups.find(candidate => entry.series.startsWith(`${candidate.protocol} · `));
    if (group) group.series.push(entry); else qualificationOther.push(entry);
    placed.add(entry);
  }
  const single = (evidenceClass: LedgerClass) => series.filter(entry => only(entry, [evidenceClass]));
  for (const entry of [...single("live"), ...single("regression")]) placed.add(entry);
  const live = rows.filter(row => row.evidenceClass === "live" && single("live").some(entry => entry.rows.includes(row)));
  const regression = rows.filter(row => row.evidenceClass === "regression" && single("regression").some(entry => entry.rows.includes(row)));
  /* The latest by the date written (its first ten characters, so "2026-11-27/28" counts as the 27th); a dated row is later
     than an undated one, and rows of one date are ordered as the ledger writes them. */
  const dateOf = (row: LedgerResult) => row.date?.slice(0, 10) ?? "";
  const lastIndependent = rows.filter(row => row.evidenceClass === "independent")
    .reduce<LedgerResult | null>((best, row) => !best || dateOf(row) >= dateOf(best) ? row : best, null);
  return {
    fresh, qualification: groups, qualificationOther, live, regression,
    other: series.filter(entry => !placed.has(entry)),
    latestIndependent: lastIndependent ? series.find(entry => entry.rows.includes(lastIndependent)) ?? null : null,
    latestLive: live[live.length - 1] ?? null,
    latestRegression: regression[regression.length - 1] ?? null,
    latestDecisions: groups[groups.length - 1] ?? null,
    qualified: decided.filter(decision => decision.qualified),
  };
}

/** A whole number as the documents write it ("12,281"). */
export function ledgerCount(value: number): string {
  return value.toLocaleString("en-US");
}

/* ───────────────────────────── the whole response ───────────────────────────── */

const LOCALITY = "Read from this Studio's own repository files (the four documents listed under Sources) and the served build's identity files. "
  + "Nothing is uploaded, and no conversation, turn trace or telemetry is read.";

/** Build the Maturity response from the documents' text. Never throws: any part it cannot read is `unparsed`. */
export function buildBrainMaturity(input: BrainMaturityInput): BrainMaturity {
  const doc = (key: BrainMaturityDocKey): Doc => {
    const entry = input.documents[key];
    const text = entry?.text ?? null;
    let sections: MdSection[] = [];
    try { sections = text === null ? [] : markdownSections(text); } catch { sections = []; }
    return { key, file: BRAIN_MATURITY_DOCS[key], text, error: entry?.error ?? null, absent: entry?.absent === true, sections };
  };
  const matrix = doc("matrix"), coverage = doc("coverage"), foundation = doc("foundation"), evaluations = doc("evaluations");

  const ladder = attempt<MaturityTable>(matrix.file, "The status ladder", () => readLadder(matrix));
  const counts = attempt<MaturityStatusCounts>(matrix.file, "The answer: how close is V1?", () => readCoverage(matrix, ladder));
  const region = (() => {
    try { return readMatrixBaselineRegion(matrix); } catch (error) {
      return { baseline: unparsed(matrix.file, "Baseline", null, `The parser stopped: ${error instanceof Error ? error.message : String(error)}`), statements: [] as MaturityStatement[] };
    }
  })();

  /* The statements read for evidence, each section cited by its own heading path. */
  const evidencePool: Parsed<MaturityStatement>[] = [];
  const headlines: Parsed<MaturityStatement>[] = [];
  /* A headline is a formal-qualification statement that says "qualified"/"qualification" in its own words, read before
     `headlineStop` (the matrix's answer stops before its "Notes on the counts", which are about rows, not the Director). */
  const isHeadline = (statement: MaturityStatement, stop: number | null) => statement.classification.classes.includes("formal-qualification")
    && /\bqualifi(?:ed|cation)\b|\bunqualified\b/i.test(statement.text) && (stop === null || statement.source.line < stop);
  const add = (doc: Doc, pattern: RegExp, name: string, options: { headline?: boolean; headlineStop?: RegExp; tree?: boolean; level?: number } = {}) => {
    const roots = doc.sections.filter(section => pattern.test(section.heading) && (options.level === undefined || section.level === options.level));
    if (!roots.length) { evidencePool.push(missing(doc, name)); if (options.headline) headlines.push(missing(doc, name)); return; }
    for (const root of roots) {
      for (const section of options.tree ? sectionTree(doc.sections, root) : [root]) {
        try {
          const statements = statementsOf(doc, section).filter(statement => statement.classification.classes.length);
          evidencePool.push(...statements);
          const stop = options.headlineStop ? section.own.find(line => options.headlineStop!.test(line.text))?.n ?? null : null;
          if (options.headline) headlines.push(...statements.filter(statement => isHeadline(statement, stop)));
        } catch (error) {
          evidencePool.push(unparsed(doc.file, section.heading, section.line, `The parser stopped: ${error instanceof Error ? error.message : String(error)}`));
        }
      }
    }
  };
  evidencePool.push(...region.statements.filter(statement => statement.classification.classes.length));
  add(matrix, /^The answer\b/i, "The answer: how close is V1?", { headline: true, headlineStop: /^\*\*Notes on the counts/i });
  add(coverage, /\bround \d+\b/i, "Round N", { tree: true, level: 2 });
  add(coverage, /^Not qualification\b/i, "Not qualification", { headline: true });
  add(foundation, /^Current status\b/i, "Current status", { headline: true });
  add(foundation, /^(?:Rounds? \d+|Protocol \d+ results)\b/i, "Round N / Protocol N results", { tree: true, level: 2 });

  /* Evaluation tables: every table in the coverage's rounds; the foundation's tables headed Set. */
  const evaluationTables: Parsed<MaturityTable>[] = [];
  if (coverage.text === null) evaluationTables.push(missing(coverage, "Round N"));
  for (const root of coverage.sections.filter(section => section.level === 2 && /\bround \d+\b/i.test(section.heading))) {
    for (const section of sectionTree(coverage.sections, root)) {
      evaluationTables.push(...attemptList(coverage.file, section.heading, () => tablesOf(coverage, section, () => true, true)));
    }
  }
  if (foundation.text === null) evaluationTables.push(missing(foundation, "Protocol N results"));
  for (const section of foundation.sections) {
    evaluationTables.push(...attemptList(foundation.file, section.heading, () => tablesOf(foundation, section, header => /^set$/i.test(header[0] ?? ""), true)));
  }

  /* Implementation tables: the coverage's operation tables and the foundation's status tables with a Qualified column. */
  const implementationTables: Parsed<MaturityTable>[] = [];
  for (const [pattern, name] of [[/^Wave 1 and wave 2\b/i, "Wave 1 and wave 2"], [/^Wave 3\b/i, "Wave 3"]] as const) {
    const section = findSection(coverage, pattern);
    if (!section) { implementationTables.push(missing(coverage, name)); continue; }
    const tables = attemptList(coverage.file, section.heading, () => tablesOf(coverage, section, () => true, false));
    implementationTables.push(...(tables.length ? tables : [unparsed(coverage.file, section.heading, section.line, "No table was found under the heading.")]));
  }
  for (const section of foundation.sections) {
    implementationTables.push(...attemptList(foundation.file, section.heading,
      () => tablesOf(foundation, section, header => !/^set$/i.test(header[0] ?? "") && header.some(cell => /qualified/i.test(cell)), false)));
  }

  const gapGroups = attemptList<MaturityGapGroup>(matrix.file, "V1 acceptance gaps, ranked", () => readGapGroups(matrix));
  const filmItself = gapGroups.find(group => !isUnparsed(group) && /the film itself/i.test(group.source.heading));
  /* Gap leads and owner decisions add only formal-qualification and human-acceptance statements to the evidence. */
  const decisions = attempt<MaturityGapGroup>(matrix.file, "Decisions only the owner can make", () => readItemsSection(matrix, /^Decisions only the owner\b/i, "Decisions only the owner can make"));
  for (const group of [...gapGroups, decisions]) {
    if (isUnparsed(group)) continue;
    for (const statement of group.items) {
      const classes: MaturityEvidenceClass[] = statement.classification.classes.filter(entry => entry === "formal-qualification" || entry === "human-acceptance");
      if (classes.length) evidencePool.push({ ...statement, classification: { ...statement.classification, classes, matched: statement.classification.matched.filter(match => classes.includes(match.evidenceClass)) } });
    }
  }

  const coverageNotes = attempt<readonly MaturityStatement[]>(matrix.file, "Notes on the counts", () => {
    const section = findSection(matrix, /^The answer\b/i);
    if (!section) return missing(matrix, "The answer: how close is V1?");
    const at = section.own.findIndex(line => /^\*\*Notes on the counts\.?\*\*/i.test(line.text));
    if (at < 0) return unparsed(matrix.file, section.heading, section.line, "No \"**Notes on the counts.**\" paragraph was found.");
    return statementsOf(matrix, section, section.own.slice(at)).filter(statement => statement.kind === "item");
  });

  return {
    schema: BRAIN_MATURITY_SCHEMA,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    locality: LOCALITY,
    servedBuild: input.servedBuild ?? unparsed("lib/system/build-identity.ts", "servedBuildIdentity", null, "The served build was not read."),
    documents: input.meta ?? ([matrix, coverage, foundation, evaluations].map(entry => ({
      key: entry.key, file: entry.file, sha256: null, bytes: null, modifiedAt: null, newestDate: newestDate(entry), error: entry.error,
    }))),
    baseline: region.baseline,
    qualificationHeadlines: headlines,
    evidence: evidencePool,
    evaluationTables,
    coverage: counts,
    coverageNotes,
    ladder,
    implementationTables,
    implementationColumns: attempt<MaturityStatement>(coverage.file, "Columns", () => {
      const section = findSection(coverage, /^Columns$/i);
      if (!section) return missing(coverage, "Columns");
      return statementsOf(coverage, section)[0] ?? unparsed(coverage.file, section.heading, section.line, "Nothing was found under the heading.");
    }),
    limitationGroups: gapGroups.filter(group => group !== filmItself),
    directorDefects: attempt<MaturityGapGroup>(matrix.file, "Defects tracked", () => readDirectorDefects(matrix)),
    remainingLimits: attemptList<MaturityStatement>(coverage.file, "Remaining limits", () => readRemainingLimits(coverage)),
    generationModel: filmItself ?? (gapGroups.find(isUnparsed) ?? unparsed(matrix.file, "P0: the film itself", null, "No gap group headed \"the film itself\" was found.")),
    unsupported: {
      catalogue: input.unsupported ?? unparsed("lib/director/operation-catalogue.ts", "DIRECTOR_UNSUPPORTED_OPERATION_IDS", null, "The catalogue was not read."),
      documented: attempt<MaturityTable>(coverage.file, "Not integrated (owner identified)", () => readUnsupportedDocumented(coverage)),
      humanOnly: attempt<MaturityStatement>(coverage.file, "How it works", () => readHumanOnly(coverage)),
    },
    outstanding: {
      nextUnits: attempt<MaturityGapGroup>(matrix.file, "Recommended order of the next bounded units", () => readItemsSection(matrix, /^Recommended order\b/i, "Recommended order of the next bounded units")),
      ownerDecisions: decisions,
    },
    ledger: attempt<MaturityLedger>(evaluations.file, "Director evaluation ledger", () => readLedger(evaluations, [matrix, coverage, foundation])),
  };
}

function attemptList<T>(file: string, heading: string, run: () => Parsed<T>[]): Parsed<T>[] {
  try { return run(); } catch (error) {
    return [unparsed(file, heading, null, `The parser stopped: ${error instanceof Error ? error.message : String(error)}`)];
  }
}

/** The newest date written in a document's headings or bold paragraph leads (for the server's document metadata). */
export function documentNewestDate(text: string): MaturityDocumentMeta["newestDate"] {
  try { return newestDate({ key: "matrix", file: "", text, error: null, absent: false, sections: markdownSections(text) }); } catch { return null; }
}

/* ───────────────────────────── plain text, for "Copy as text" ───────────────────────────── */

export function maturityCitation(source: MaturitySource): string {
  const where = source.headings.length ? source.headings.join(" › ") : "(before the first heading)";
  return `Source: ${source.file}, § ${where}${source.context ? `, under “${source.context}”` : ""}, line ${source.line}; `
    + `evidence date as written: ${source.evidenceDate ?? "none written"}.`;
}

export function maturityStatementText(statement: MaturityStatement): string {
  return `${statement.text}\n— ${maturityCitation(statement.source)}`;
}

export function maturityTableText(table: MaturityTable, rows: readonly MaturityTableRow[] = table.rows): string {
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  return [
    table.caption ?? "",
    line(table.header), line(table.header.map(() => "---")),
    ...rows.map(row => line(row.cells)),
    `— ${maturityCitation(table.source)}`,
  ].filter(Boolean).join("\n");
}

export function maturityUnparsedText(entry: MaturityUnparsed): string {
  return `NOT PARSED: ${entry.source.file}, § ${entry.source.heading}${entry.source.line ? `, line ${entry.source.line}` : ""}. ${entry.reason}`;
}
