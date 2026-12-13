/**
 * THE PROJECT BIBLE (#166, 2026-09-15): the artist's whole manifest, read.
 *
 * The owner pastes a production manifest of 37,000 characters and more and
 * expects the Director to use all of it, for every step and for the critic.
 * The planning passes read a 6,000-character head; the rest never reached
 * anything. Here the manifest is split into SECTIONS, deterministically and
 * losslessly (the sections' texts, joined, are the manifest byte for byte),
 * each small enough for one brain call on the 4B brain's shared 16k context.
 * The brain reads one section at a time and indexes what it states, quoting
 * the artist; a quote that is not in its section is dropped with the reason,
 * so the index can only cite what the artist wrote. Markdown tables are read
 * by code, not by the brain: their cells are kept verbatim as rows.
 *
 * An entry is keyed by its section's sha256, so an edit to one section makes
 * only that section unread, and the view counts what is read and what is not.
 *
 * Client-safe: no server imports.
 */

/** Largest section, in characters: about 1,500 tokens, one call with room for the answer. */
export const PROJECT_BIBLE_SECTION_MAX_CHARS = 6_000;
export const PROJECT_BIBLE_MAX_ITEMS = 24;
export const PROJECT_BIBLE_QUOTE_MAX_CHARS = 400;
export const PROJECT_BIBLE_SUMMARY_MAX_CHARS = 400;

export interface ProjectBibleTable {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

export interface ProjectBibleSection {
  /** 1-based position in the manifest. */
  readonly index: number;
  readonly title: string;
  /** The heading trail above this section, outermost first; the section's own title last. */
  readonly path: readonly string[];
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly sha256: string;
  /** Markdown table rows in this section, cells verbatim; the header is carried into a table's later parts. */
  readonly table: ProjectBibleTable | null;
}

export interface ProjectBibleCharacter {
  readonly name: string;
  readonly form: string | null;
  readonly quote: string;
}
export interface ProjectBibleNamedQuote {
  readonly name: string;
  readonly quote: string;
}
export interface ProjectBibleTiming {
  readonly label: string;
  readonly time: string | null;
  readonly quote: string;
}
export interface ProjectBibleQuote {
  readonly quote: string;
}

export interface ProjectBibleDigest {
  readonly summary: string;
  readonly characters: readonly ProjectBibleCharacter[];
  readonly places: readonly ProjectBibleNamedQuote[];
  readonly rules: readonly ProjectBibleQuote[];
  readonly look: readonly ProjectBibleQuote[];
  readonly timing: readonly ProjectBibleTiming[];
  readonly music: readonly ProjectBibleQuote[];
}

export interface ProjectBibleDrop {
  readonly what: string;
  readonly reason: string;
}

export interface ProjectBibleEntryV1 {
  readonly sectionSha256: string;
  readonly title: string;
  readonly digest: ProjectBibleDigest;
  readonly dropped: readonly ProjectBibleDrop[];
  /** The room pass that read it. */
  readonly passId: string;
  readonly readAt: string;
}

/** A planning record on the project: never hashed by a snapshot, never a library entry. */
export interface ProjectBibleV1 {
  readonly version: 1;
  readonly entries: readonly ProjectBibleEntryV1[];
}

/* ------------------------------------------------------------------ hashing */

/* A small synchronous SHA-256, so sections hash the same in the browser and on the server. */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function projectBibleSha256(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLength = bytes.length * 8;
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLength / 2 ** 32));
  view.setUint32(padded.length - 4, bitLength >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s15 = w[i - 15], s2 = w[i - 2];
      const r1 = ((s15 >>> 7) | (s15 << 25)) ^ ((s15 >>> 18) | (s15 << 14)) ^ (s15 >>> 3);
      const r2 = ((s2 >>> 17) | (s2 << 15)) ^ ((s2 >>> 19) | (s2 << 13)) ^ (s2 >>> 10);
      w[i] = (w[i - 16] + r1 + w[i - 7] + r2) | 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i += 1) {
      const t1 = (hh + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
  }
  return Array.from(h, (word) => (word >>> 0).toString(16).padStart(8, "0")).join("");
}

/* --------------------------------------------------------------- sectioning */

const HEADING = /^(#{1,6})[ \t]+(\S.*?)[ \t]*#*[ \t]*$/;

interface Line {
  readonly text: string;
  readonly start: number;
  /** Offset just past the line's newline, or the end of the source. */
  readonly end: number;
}

function linesOf(source: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start < source.length) {
    const newline = source.indexOf("\n", start);
    const end = newline === -1 ? source.length : newline + 1;
    lines.push({ text: source.slice(start, newline === -1 ? source.length : newline).replace(/\r$/, ""), start, end });
    start = end;
  }
  return lines;
}

/** The last good place to cut `text` at or before `max`: a blank line, then a line end, then a sentence end, then a space. */
function cutPoint(text: string, max: number): number {
  const head = text.slice(0, max);
  const blank = head.lastIndexOf("\n\n");
  if (blank > max / 3) return blank + 2;
  const line = head.lastIndexOf("\n");
  if (line > max / 3) return line + 1;
  const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
  if (sentence > max / 3) return sentence + 2;
  const space = head.lastIndexOf(" ");
  return space > max / 3 ? space + 1 : max;
}

const TABLE_ROW = /^\s*\|.*\|\s*$/;
/* A header rule: only pipes, colons, dashes and spaces, with a dash in every cell ("| -: | :--- |"). */
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

function cells(row: string): string[] {
  return row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

/** Table rows in `text`, verbatim; `carried` is the header of a table this text continues. */
function tableOf(text: string, carried: readonly string[] | null): { table: ProjectBibleTable | null; header: readonly string[] | null } {
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  let columns: readonly string[] | null = carried;
  let inTable = carried !== null && lines.length > 0 && TABLE_ROW.test(lines.find((line) => line.trim() !== "") ?? "");
  const rows: string[][] = [];
  let tableColumns: readonly string[] | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!TABLE_ROW.test(line)) { inTable = false; continue; }
    if (!inTable && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1])) {
      columns = cells(line);
      inTable = true;
      i += 1;
      continue;
    }
    if (TABLE_RULE.test(line)) continue;
    if (inTable && columns) {
      rows.push(cells(line));
      tableColumns = columns;
    }
  }
  const openAtEnd = lines.length > 0 && TABLE_ROW.test(lines.filter((line) => line.trim() !== "").at(-1) ?? "");
  return {
    table: rows.length > 0 && tableColumns ? { columns: tableColumns, rows } : null,
    header: openAtEnd ? columns : null,
  };
}

/**
 * The manifest's sections, in order. A section starts at every markdown
 * heading; text before the first heading is its own section. A section past
 * the cap is cut into parts at a blank line, a line end or a sentence end.
 * Lossless: `sections.map(s => s.text).join("") === source`.
 */
export function projectBibleSections(source: string, maxChars = PROJECT_BIBLE_SECTION_MAX_CHARS): ProjectBibleSection[] {
  if (source.trim() === "") return [];
  const lines = linesOf(source);
  const blocks: { start: number; end: number; title: string; path: string[] }[] = [];
  const trail: { level: number; title: string }[] = [];
  let current: { start: number; title: string; path: string[] } = { start: 0, title: "Opening", path: ["Opening"] };
  for (const line of lines) {
    const heading = HEADING.exec(line.text);
    if (!heading) continue;
    if (line.start > current.start) blocks.push({ ...current, end: line.start });
    const level = heading[1].length;
    const title = heading[2].trim();
    while (trail.length > 0 && trail[trail.length - 1].level >= level) trail.pop();
    trail.push({ level, title });
    current = { start: line.start, title, path: trail.map((entry) => entry.title) };
  }
  blocks.push({ ...current, end: source.length });

  const sections: ProjectBibleSection[] = [];
  let carried: readonly string[] | null = null;
  for (const block of blocks) {
    const text = source.slice(block.start, block.end);
    if (text.trim() === "" && sections.length > 0) {
      /* whitespace between headings belongs to the section before it, so nothing is lost */
      const last = sections.pop()!;
      const joined = last.text + text;
      sections.push({ ...last, end: block.end, text: joined, sha256: projectBibleSha256(joined) });
      continue;
    }
    const parts: { start: number; text: string }[] = [];
    let offset = 0;
    while (offset < text.length) {
      const rest = text.slice(offset);
      const take = rest.length <= maxChars ? rest.length : cutPoint(rest, maxChars);
      parts.push({ start: block.start + offset, text: rest.slice(0, take) });
      offset += take;
    }
    parts.forEach((part, i) => {
      const read = tableOf(part.text, carried);
      carried = read.header;
      const title = parts.length > 1 ? `${block.title} (part ${i + 1} of ${parts.length})` : block.title;
      sections.push({
        index: 0,
        title,
        path: [...block.path.slice(0, -1), title],
        start: part.start,
        end: part.start + part.text.length,
        text: part.text,
        sha256: projectBibleSha256(part.text),
        table: read.table,
      });
    });
    if (parts.length === 0) carried = null;
  }
  return sections.map((section, i) => ({ ...section, index: i + 1 }));
}

/** The words the Bible reads: the treatment when there is one, else the brief. Never trimmed, so offsets hold. */
export function projectBibleSource(project: { readonly treatment?: string; readonly brief?: string }): string {
  if ((project.treatment ?? "").trim() !== "") return project.treatment!;
  return project.brief ?? "";
}

/* ------------------------------------------------------------------ digest */

/** For matching only: case, markdown marks, quote and dash styles and whitespace do not make a quote unfaithful. */
export function projectBibleNormalized(text: string): string {
  return text
    .toLowerCase()
    .replace(/[*_`]/g, "")
    .replace(/[|#>]/g, " ")
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, "\"")
    .replace(/[‐-―−]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim();
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

const PROJECT_BIBLE_NOT_A_NAME = new Set([
  "he", "him", "his", "she", "her", "hers", "they", "them", "their", "it", "its", "we", "us", "i", "you",
  "wisp", "human", "host", "form", "figure", "being", "body", "character", "person", "someone", "nobody",
]);

export const PROJECT_BIBLE_EMPTY_DIGEST: ProjectBibleDigest = Object.freeze({
  summary: "", characters: [], places: [], rules: [], look: [], timing: [], music: [],
});

/**
 * The brain's index of one section, held to the section: every quote must be
 * in it and every name must appear in it; anything else is dropped and the
 * drop says why. Lists are capped; a duplicate folds.
 */
export function parseProjectBibleDigest(raw: unknown, sectionText: string): { readonly digest: ProjectBibleDigest; readonly dropped: readonly ProjectBibleDrop[] } {
  const dropped: ProjectBibleDrop[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { digest: PROJECT_BIBLE_EMPTY_DIGEST, dropped: [{ what: "the answer", reason: "not an object" }] };
  }
  const value = raw as Record<string, unknown>;
  const haystack = projectBibleNormalized(sectionText);
  const inSection = (quote: string) => {
    const needle = projectBibleNormalized(quote);
    return needle.length > 0 && haystack.includes(needle);
  };
  const list = <T>(key: string, build: (entry: Record<string, unknown>) => T | string): T[] => {
    const out: T[] = [];
    const seen = new Set<string>();
    const entries = Array.isArray(value[key]) ? (value[key] as unknown[]) : [];
    for (const raw of entries) {
      /* The 4B brain answers a quote list as bare strings (measured on the Spark, 2026-09-15): a string IS the quote. */
      const entry = typeof raw === "string" ? { quote: raw } : raw;
      if (!entry || typeof entry !== "object") { dropped.push({ what: `${key} entry`, reason: "not an object" }); continue; }
      const built = build(entry as Record<string, unknown>);
      if (typeof built === "string") { dropped.push({ what: `${key}: ${text((entry as Record<string, unknown>).name ?? (entry as Record<string, unknown>).quote, 60) || "(empty)"}`, reason: built }); continue; }
      const key2 = JSON.stringify(built);
      if (seen.has(key2)) continue;
      if (out.length >= PROJECT_BIBLE_MAX_ITEMS) { dropped.push({ what: `${key} entry`, reason: `past the limit of ${PROJECT_BIBLE_MAX_ITEMS}` }); continue; }
      seen.add(key2);
      out.push(built);
    }
    return out;
  };
  const quoteOf = (entry: Record<string, unknown>): string | null => {
    const quote = text(entry.quote, PROJECT_BIBLE_QUOTE_MAX_CHARS);
    return quote && inSection(quote) ? quote : null;
  };
  const NOT_IN_SECTION = "the quote is not in this section";
  const named = (entry: Record<string, unknown>) => {
    const name = text(entry.name, 80);
    if (!name) return "no name";
    /* Measured on the Spark: the 4B reader names "Her" and "wisp" as characters. A pronoun or a bare form word is not a name. */
    if (PROJECT_BIBLE_NOT_A_NAME.has(projectBibleNormalized(name))) return "a pronoun or a form word, not a name";
    if (!inSection(name)) return "the name is not in this section";
    const quote = quoteOf(entry);
    return quote ? { name, quote } : NOT_IN_SECTION;
  };
  const quoted = (entry: Record<string, unknown>) => {
    const quote = quoteOf(entry);
    return quote ? { quote } : NOT_IN_SECTION;
  };
  const digest: ProjectBibleDigest = {
    summary: text(value.summary, PROJECT_BIBLE_SUMMARY_MAX_CHARS),
    characters: list<ProjectBibleCharacter>("characters", (entry) => {
      const base = named(entry);
      if (typeof base === "string") return base;
      /* A form is kept only when its quote says it; the brain otherwise labels every figure "human". */
      const form = text(entry.form, 60);
      const stated = form !== "" && projectBibleNormalized(base.quote).includes(projectBibleNormalized(form));
      return { name: base.name, form: stated ? form : null, quote: base.quote };
    }),
    places: list<ProjectBibleNamedQuote>("places", named),
    rules: list<ProjectBibleQuote>("rules", quoted),
    look: list<ProjectBibleQuote>("look", quoted),
    timing: list<ProjectBibleTiming>("timing", (entry) => {
      const quote = quoteOf(entry);
      if (!quote) return NOT_IN_SECTION;
      const label = text(entry.label, 80);
      const time = text(entry.time, 40);
      return { label: label || quote.slice(0, 80), time: time || null, quote };
    }),
    music: list<ProjectBibleQuote>("music", quoted),
  };
  return { digest, dropped };
}

/* -------------------------------------------------------------------- view */

export interface ProjectBibleSectionView {
  readonly index: number;
  readonly title: string;
  readonly path: readonly string[];
  readonly chars: number;
  readonly sha256: string;
  readonly read: boolean;
  readonly tableRows: number;
  readonly entry: ProjectBibleEntryV1 | null;
}

export interface ProjectBibleView {
  readonly sourceChars: number;
  readonly sections: readonly ProjectBibleSectionView[];
  readonly read: number;
  readonly total: number;
  readonly complete: boolean;
}

/** What the Director has read of the manifest as it stands now. An entry for a section that changed does not count. */
export function projectBibleView(source: string, bible: ProjectBibleV1 | null | undefined): ProjectBibleView {
  const sections = projectBibleSections(source);
  const bySha = new Map((bible?.entries ?? []).map((entry) => [entry.sectionSha256, entry]));
  const views = sections.map((section): ProjectBibleSectionView => {
    const entry = bySha.get(section.sha256) ?? null;
    return {
      index: section.index,
      title: section.title,
      path: section.path,
      chars: section.text.length,
      sha256: section.sha256,
      read: entry !== null,
      tableRows: section.table?.rows.length ?? 0,
      entry,
    };
  });
  const read = views.filter((view) => view.read).length;
  return { sourceChars: source.length, sections: views, read, total: views.length, complete: views.length > 0 && read === views.length };
}

/* ----------------------------------------------------------------- context */

function digestLines(entry: ProjectBibleEntryV1): string[] {
  const d = entry.digest;
  return [
    ...(d.summary ? [`  ${d.summary}`] : []),
    ...d.characters.map((c) => `  character ${c.name}${c.form ? ` (${c.form})` : ""}: "${c.quote}"`),
    ...d.places.map((p) => `  place ${p.name}: "${p.quote}"`),
    ...d.rules.map((r) => `  rule: "${r.quote}"`),
    ...d.look.map((l) => `  look: "${l.quote}"`),
    ...d.timing.map((t) => `  timing ${t.label}${t.time ? ` at ${t.time}` : ""}: "${t.quote}"`),
    ...d.music.map((m) => `  music: "${m.quote}"`),
  ];
}

/**
 * The Bible as a brain pass reads it: every read section's index, cited by
 * section, then the named sections word for word. Within `maxChars`; whatever
 * does not fit is named, never silently left out.
 */
export function projectBibleContext(
  source: string,
  bible: ProjectBibleV1 | null | undefined,
  options: { readonly maxChars: number; readonly verbatimSections?: readonly number[] },
): string {
  const view = projectBibleView(source, bible);
  if (view.total === 0) return "";
  const sections = projectBibleSections(source);
  const header = `PROJECT BIBLE: the artist's manifest, ${view.read} of ${view.total} sections read. Items quote the artist; [§n] names the section.`;
  const out: string[] = [header];
  const omitted: string[] = [];
  let used = header.length;
  const push = (block: string, label: string) => {
    if (used + block.length + 1 > options.maxChars) { omitted.push(label); return; }
    out.push(block);
    used += block.length + 1;
  };
  for (const section of view.sections) {
    const block = section.entry
      ? [`[§${section.index}] ${section.path.join(" > ")}`, ...digestLines(section.entry)].join("\n")
      : `[§${section.index}] ${section.path.join(" > ")}: NOT READ YET`;
    push(block, `§${section.index} index`);
  }
  for (const index of options.verbatimSections ?? []) {
    const section = sections.find((candidate) => candidate.index === index);
    if (section) push(`THE ARTIST'S WORDS, [§${section.index}] ${section.title}, verbatim:\n${section.text.trim()}`, `§${section.index} words`);
  }
  if (omitted.length > 0) out.push(`Not included for length: ${omitted.join(", ")}.`);
  return out.join("\n");
}

/**
 * Every character the Bible names, with every form it gives them, across all
 * read sections. A name counts once however it is capitalised.
 */
export function projectBibleCharacters(bible: ProjectBibleV1 | null | undefined): { readonly name: string; readonly forms: readonly string[] }[] {
  const byName = new Map<string, { name: string; forms: string[] }>();
  for (const entry of bible?.entries ?? []) {
    for (const character of entry.digest.characters) {
      const key = projectBibleNormalized(character.name);
      /* An index read before names were checked can hold "Her" or "wisp": neither is a character. */
      if (PROJECT_BIBLE_NOT_A_NAME.has(key)) continue;
      const known = byName.get(key) ?? { name: character.name, forms: [] };
      if (character.form && !known.forms.some((form) => projectBibleNormalized(form) === projectBibleNormalized(character.form!))) known.forms.push(character.form);
      byName.set(key, known);
    }
  }
  return [...byName.values()];
}

/**
 * THE BIBLE, BRIEFED (#167): what a whole-piece pass reads when the index is
 * too long to hand over item by item. The characters and their forms, every
 * rule, look and music quote, the places by name, and each section's summary
 * with its timed movements by label. Cited by section, within `maxChars`, and
 * whatever does not fit is named.
 */
export function projectBibleBrief(source: string, bible: ProjectBibleV1 | null | undefined, maxChars: number): string {
  const view = projectBibleView(source, bible);
  if (view.total === 0) return "";
  const read = view.sections.filter((section) => section.entry);
  const lines: string[] = [`THE PROJECT BIBLE, briefed: ${view.read} of ${view.total} sections of the artist's manifest read. Quotes are the artist's words; [§n] names the section.`];
  const omitted: string[] = [];
  let used = lines[0].length;
  const push = (text: string, label: string) => {
    if (used + text.length + 1 > maxChars) { omitted.push(label); return; }
    lines.push(text);
    used += text.length + 1;
  };
  const characters = projectBibleCharacters(bible);
  if (characters.length > 0) {
    push("CHARACTERS:", "characters");
    for (const character of characters) {
      const quote = read.flatMap((section) => section.entry!.digest.characters.filter((c) => projectBibleNormalized(c.name) === projectBibleNormalized(character.name)).map((c) => `"${c.quote}" [§${section.index}]`))[0] ?? "";
      push(`- ${character.name}${character.forms.length ? ` (forms: ${character.forms.join(", ")})` : ""}: ${quote}`, `character ${character.name}`);
    }
  }
  for (const [key, label] of [["rules", "RULES"], ["look", "LOOK"], ["music", "MUSIC"]] as const) {
    const quotes = read.flatMap((section) => section.entry!.digest[key].map((q) => `- "${q.quote}" [§${section.index}]`));
    if (quotes.length === 0) continue;
    push(`${label}:`, label.toLowerCase());
    for (const quote of quotes) push(quote, `a ${label.toLowerCase()} quote`);
  }
  const places = read.flatMap((section) => section.entry!.digest.places.map((p) => `${p.name} [§${section.index}]`));
  if (places.length > 0) push(`PLACES: ${places.join("; ")}`, "places");
  push("SECTIONS:", "sections");
  for (const section of view.sections) {
    if (!section.entry) { push(`[§${section.index}] ${section.path.join(" > ")}: NOT READ`, `§${section.index}`); continue; }
    const d = section.entry.digest;
    const movements = d.timing.map((t) => `${t.label}${t.time ? ` (${t.time})` : ""}`).join("; ");
    push(`[§${section.index}] ${section.path.join(" > ")}: ${d.summary}${movements ? ` Movements: ${movements}.` : ""}`, `§${section.index}`);
  }
  if (omitted.length > 0) lines.push(`Not included for length: ${omitted.length} items (${omitted.slice(0, 6).join(", ")}${omitted.length > 6 ? ", …" : ""}).`);
  return lines.join("\n");
}
