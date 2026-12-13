import { projectBibleSha256 } from "@/lib/projects/project-bible";
import { filmNotesCitationCatalog, type FilmNotesCitation } from "./film-notes-citations";
import {
  createFilmNotes, createFilmSourceSpan, createFilmDurationDeclaration, filmSpanText, parseFilmNotes, parseFilmSourceSpan, parseFilmWordsSource,
  type FilmAmbiguityInput, type FilmSceneInput,
} from "./film-sources";
import {
  FILM_AMBIGUITY_CODES, FilmContractError, type FilmDurationDeclarationV1, type FilmNotesV1,
  type FilmSourceField, type FilmSourceSpanV1, type FilmWordsSourceV1,
} from "./film-types";

export const FILM_NOTES_PAGE_CHARS = 6000;
export interface FilmNotesPage {
  readonly pageId: string;
  readonly field: FilmSourceField;
  /** Hash of the entire exact source field, not just this page. */
  readonly sourceSha256: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly continuedBefore: boolean;
  readonly continuedAfter: boolean;
}
export interface FilmNotesPageResult {
  readonly version: 1;
  readonly page: FilmNotesPage;
  readonly headings: readonly FilmSourceSpanV1[];
  /** Version-3 model classifications only; absence preserves old page results. */
  readonly narratives?: readonly FilmSourceSpanV1[];
  readonly dialogue: readonly { readonly speaker: FilmSourceSpanV1 | null; readonly spoken: FilmSourceSpanV1 }[];
  readonly durations: readonly FilmDurationDeclarationV1[];
  readonly ambiguities: readonly FilmAmbiguityInput[];
}
export interface FilmNotesReadingV1 {
  readonly version: 1;
  readonly notes: FilmNotesV1;
  /** Coverage proves every raw page was included, not that every interpretation is correct. */
  readonly coverage: { readonly pageChars: number; readonly pages: readonly FilmNotesPage[] };
}
const FIELDS = ["treatment", "brief"] as const;
function fail(message: string): never { throw new FilmContractError(message); }
function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(label + " must be an object.");
  return value as Record<string, unknown>;
}
function keys(row: Record<string, unknown>, names: readonly string[], label: string): void {
  if (Object.keys(row).length !== names.length || names.some((name) => !Object.hasOwn(row, name))) fail(label + " has missing or unsupported fields.");
}
function list(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) fail(label + " must be an array.");
  for (let at = 0; at < value.length; at++) if (!Object.hasOwn(value, at)) fail(label + " has a missing array entry.");
  return value;
}
function int(value: unknown, label: string, min = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) fail(label + " must be an integer >= " + min + ".");
  return value;
}
function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
function safeBoundary(raw: string, at: number): boolean {
  const before = raw.charCodeAt(at - 1), after = raw.charCodeAt(at);
  return !(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff)
    && !(raw[at - 1] === "\r" && raw[at] === "\n");
}
function lineBoundary(raw: string, at: number): boolean {
  return at === 0 || at === raw.length || raw[at - 1] === "\n" || (raw[at - 1] === "\r" && raw[at] !== "\n");
}
function pageAt(source: FilmWordsSourceV1, field: FilmSourceField, start: number, end: number): FilmNotesPage {
  const raw = source[field], sourceSha256 = projectBibleSha256(raw);
  return freeze({ pageId: field + ":" + start + ":" + end + ":" + sourceSha256, field, sourceSha256, start, end,
    text: raw.slice(start, end), continuedBefore: !lineBoundary(raw, start), continuedAfter: !lineBoundary(raw, end) });
}
/** Both fields are losslessly partitioned. Prefer whole logical lines; never split UTF-16 pairs or CRLF. */
export function filmNotesPages(value: FilmWordsSourceV1, pageChars = FILM_NOTES_PAGE_CHARS): readonly FilmNotesPage[] {
  const source = parseFilmWordsSource(value); int(pageChars, "pageChars", 2);
  const pages: FilmNotesPage[] = [];
  for (const field of FIELDS) {
    const raw = source[field];
    for (let start = 0; start < raw.length;) {
      let end = Math.min(start + pageChars, raw.length);
      while (!safeBoundary(raw, end)) end--;
      if (end < raw.length) {
        for (let at = end; at > start; at--) {
          if (safeBoundary(raw, at) && lineBoundary(raw, at)) { end = at; break; }
        }
      }
      pages.push(pageAt(source, field, start, end)); start = end;
    }
  }
  if (!pages.length) pages.push(pageAt(source, "treatment", 0, 0));
  return freeze(pages);
}
function parsePage(value: unknown, source: FilmWordsSourceV1): FilmNotesPage {
  const row = record(value, "page");
  keys(row, ["pageId", "field", "sourceSha256", "start", "end", "text", "continuedBefore", "continuedAfter"], "page");
  if (!(FIELDS as readonly unknown[]).includes(row.field)) fail("page field is unknown.");
  const field = row.field as FilmSourceField, start = int(row.start, "page start"), end = int(row.end, "page end"), raw = source[field];
  if (end < start || end > raw.length || !safeBoundary(raw, start) || !safeBoundary(raw, end)) fail("page boundaries are invalid.");
  const expected = pageAt(source, field, start, end);
  for (const name of Object.keys(expected) as (keyof FilmNotesPage)[]) if (row[name] !== expected[name]) fail("page does not match the exact source snapshot.");
  return expected;
}
function inside(child: FilmSourceSpanV1, parent: Pick<FilmNotesPage, "field" | "start" | "end">): boolean {
  return child.field === parent.field && child.start >= parent.start && child.end <= parent.end;
}
function intersects(left: FilmSourceSpanV1, right: FilmSourceSpanV1): boolean {
  return left.field === right.field && left.start < right.end && right.start < left.end;
}
function cite(value: unknown, page: FilmNotesPage, source: FilmWordsSourceV1, path: string): FilmSourceSpanV1 {
  const row = record(value, path + " quote reference"); keys(row, ["text", "occurrence"], path + " quote reference");
  if (typeof row.text !== "string" || !row.text.length) fail(path + ".text must contain exact nonempty source text.");
  const occurrence = int(row.occurrence, path + ".occurrence");
  let at = -1;
  for (let found = 0; found <= occurrence; found++) {
    at = page.text.indexOf(row.text, at + 1);
    if (at < 0) {
      // Display is bounded; the lookup above always used the entire unmodified literal.
      const points = Array.from(row.text), quote = JSON.stringify(points.slice(0, 120).join("")) + (points.length > 120 ? "…" : "");
      const range = found === 0 ? "none" : found === 1 ? "0" : `0..${found - 1}`;
      fail(`${path}.occurrence=${occurrence}: ${quote} has ${found} literal match${found === 1 ? "" : "es"}; valid occurrence: ${range}. Occurrence is the zero-based match ordinal, never a character or byte offset. Copy whitespace and punctuation exactly.`);
    }
  }
  return createFilmSourceSpan(source, page.field, page.start + at, page.start + at + row.text.length);
}
function catalogCitation(value: unknown, catalog: ReadonlyMap<string, FilmNotesCitation>, page: FilmNotesPage, source: FilmWordsSourceV1, path: string): FilmSourceSpanV1 {
  const entry = (id: unknown): FilmNotesCitation => {
    if (typeof id !== "string" || !catalog.has(id)) fail(`${path} names an unknown citation id ${JSON.stringify(id)}. Select an id from this page's CITATION_CATALOG_JSON.`);
    return catalog.get(id)!;
  };
  if (typeof value === "string") {
    const found = entry(value);
    return createFilmSourceSpan(source, page.field, page.start + found.start, page.start + found.end);
  }
  const range = record(value, path + " citation range"); keys(range, ["from", "through"], path + " citation range");
  const from = entry(range.from), through = entry(range.through);
  if (through.start < from.start || through.end < from.end) fail(path + " citation range is reversed.");
  return createFilmSourceSpan(source, page.field, page.start + from.start, page.start + through.end);
}
function narrativeBoundaries(span: FilmSourceSpanV1, source: FilmWordsSourceV1): void {
  const raw = source[span.field];
  if (!safeBoundary(raw, span.start) || !safeBoundary(raw, span.end) || !lineBoundary(raw, span.start)
    || span.end !== raw.length && raw[span.end] !== "\r" && raw[span.end] !== "\n") {
    fail("A narrative citation must contain complete logical source lines.");
  }
}
/** A narrative is a classified story span, never a number, speaker cue or quoted fragment. */
function narrativeCitation(value: unknown, catalog: ReadonlyMap<string, FilmNotesCitation>, page: FilmNotesPage, source: FilmWordsSourceV1, path: string): FilmSourceSpanV1 {
  const wholeLine = (id: unknown) => {
    const entry = typeof id === "string" ? catalog.get(id) : undefined;
    if (!entry || entry.kind !== "line" || !entry.completeLine) fail(`${path} must cite complete narrative line ids from this page.`);
  };
  if (typeof value === "string") wholeLine(value);
  else {
    const range = record(value, path + " narrative range"); keys(range, ["from", "through"], path + " narrative range");
    wholeLine(range.from); wholeLine(range.through);
  }
  const span = catalogCitation(value, catalog, page, source, path);
  narrativeBoundaries(span, source);
  return span;
}
function spanOnPage(value: unknown, page: FilmNotesPage, source: FilmWordsSourceV1): FilmSourceSpanV1 {
  const span = parseFilmSourceSpan(value, source);
  if (!inside(span, page)) fail("annotation lies outside its page.");
  return span;
}
function duration(value: FilmSourceSpanV1, context: FilmSourceSpanV1, source: FilmWordsSourceV1): FilmDurationDeclarationV1 {
  return createFilmDurationDeclaration(source, value, context);
}
function ambiguity(row: Record<string, unknown>, spans: readonly FilmSourceSpanV1[]): FilmAmbiguityInput {
  if (!(FILM_AMBIGUITY_CODES as readonly unknown[]).includes(row.code) || typeof row.reason !== "string" || !row.reason.trim() || !spans.length) fail("ambiguity must have a known code, reason and source citations.");
  return { code: row.code as FilmAmbiguityInput["code"], reason: row.reason, spans };
}
function validatePart(value: unknown, source: FilmWordsSourceV1): FilmNotesPageResult {
  const row = record(value, "page result");
  keys(row, ["version", "page", "headings", "dialogue", "durations", "ambiguities", ...(Object.hasOwn(row, "narratives") ? ["narratives"] : [])], "page result");
  if (row.version !== 1) fail("page result version must be 1.");
  const page = parsePage(row.page, source), span = (value: unknown) => spanOnPage(value, page, source);
  const headings = list(row.headings, "headings").map(span).sort((a, b) => a.start - b.start);
  for (let at = 1; at < headings.length; at++) if (headings[at].start < headings[at - 1].end) fail("headings overlap or repeat.");
  const narratives = row.narratives === undefined ? [] : list(row.narratives, "narratives").map(span).sort((a, b) => a.start - b.start);
  for (let at = 0; at < narratives.length; at++) {
    narrativeBoundaries(narratives[at], source);
    if (at > 0 && narratives[at].start < narratives[at - 1].end) fail("narratives overlap or repeat.");
    if (headings.some((heading) => intersects(heading, narratives[at]))) fail("a narrative overlaps an explicit scene heading.");
  }
  const dialogue = list(row.dialogue, "dialogue").map((entry) => {
    const item = record(entry, "dialogue"); keys(item, ["speaker", "spoken"], "dialogue");
    const speaker = item.speaker === null ? null : span(item.speaker), spoken = span(item.spoken);
    if (speaker && speaker.end > spoken.start) fail("speaker cue must precede its spoken line.");
    return { speaker, spoken };
  }).sort((a, b) => a.spoken.start - b.spoken.start);
  for (let at = 1; at < dialogue.length; at++) if (dialogue[at].spoken.start < dialogue[at - 1].spoken.end) fail("spoken annotations overlap or repeat.");
  const durations = list(row.durations, "durations").map((entry) => {
    const item = record(entry, "duration"); keys(item, ["value", "context", "unit"], "duration");
    if (item.unit !== "seconds") fail("duration unit must be seconds.");
    return duration(span(item.value), span(item.context), source);
  });
  const ambiguities = list(row.ambiguities, "ambiguities").map((entry) => {
    const item = record(entry, "ambiguity"); keys(item, ["code", "reason", "spans"], "ambiguity");
    return ambiguity(item, list(item.spans, "ambiguity spans").map(span));
  });
  return freeze({ version: 1, page, headings, ...(narratives.length ? { narratives } : {}), dialogue, durations, ambiguities });
}
/** A model supplies citations only. Offsets, hashes and all final source text come from the held source. */
export function parseFilmNotesPage(answer: unknown, pageValue: FilmNotesPage, value: FilmWordsSourceV1): FilmNotesPageResult {
  const source = parseFilmWordsSource(value), page = parsePage(pageValue, source), row = record(answer, "page answer");
  keys(row, ["version", "pageId", "headings", "dialogue", "durations", "ambiguities", ...(row.version === 3 ? ["narratives"] : [])], "page answer");
  if ((row.version !== 1 && row.version !== 2 && row.version !== 3) || row.pageId !== page.pageId) fail("page answer identity/version differs.");
  const catalog = row.version === 2 || row.version === 3 ? new Map(filmNotesCitationCatalog(page).map(entry => [entry.id, entry])) : null;
  const quote = (value: unknown, path: string) => catalog ? catalogCitation(value, catalog, page, source, path) : cite(value, page, source, path);
  return validatePart({
    version: 1, page, headings: list(row.headings, "headings").map((entry, at) => quote(entry, `headings[${at}]`)),
    ...(row.version === 3 ? { narratives: list(row.narratives, "narratives").map((entry, at) => narrativeCitation(entry, catalog!, page, source, `narratives[${at}]`)) } : {}),
    dialogue: list(row.dialogue, "dialogue").map((entry, at) => {
      const item = record(entry, "dialogue"); keys(item, ["speaker", "spoken"], "dialogue");
      return { speaker: item.speaker === null ? null : quote(item.speaker, `dialogue[${at}].speaker`), spoken: quote(item.spoken, `dialogue[${at}].spoken`) };
    }),
    durations: list(row.durations, "durations").map((entry, at) => {
      const item = record(entry, "duration"); keys(item, ["value", "context"], "duration");
      return duration(quote(item.value, `durations[${at}].value`), quote(item.context, `durations[${at}].context`), source);
    }),
    ambiguities: list(row.ambiguities, "ambiguities").map((entry, at) => {
      const item = record(entry, "ambiguity"); keys(item, ["code", "reason", "spans"], "ambiguity");
      return ambiguity(item, list(item.spans, "ambiguity spans").map((span, index) => quote(span, `ambiguities[${at}].spans[${index}]`)));
    }),
  }, source);
}
function continuationSpans(source: FilmWordsSourceV1, pages: readonly FilmNotesPage[]): readonly FilmSourceSpanV1[] {
  const spans = new Map<string, FilmSourceSpanV1>();
  for (const page of pages) {
    if (!page.continuedAfter) continue;
    const raw = source[page.field]; let start = page.end, end = page.end;
    while (start > 0 && !lineBoundary(raw, start)) start--;
    while (end < raw.length && !lineBoundary(raw, end)) end++;
    const span = createFilmSourceSpan(source, page.field, start, end);
    spans.set(page.field + ":" + start + ":" + end, span);
  }
  return [...spans.values()];
}
function sameSpan(left: FilmSourceSpanV1, right: FilmSourceSpanV1): boolean {
  return left.field === right.field && left.start === right.start && left.end === right.end && left.textSha256 === right.textSha256;
}
/** Every expected page must occur exactly once. Source order, rather than model response order, owns the merge. */
export function mergeFilmNotesPages(partsValue: readonly FilmNotesPageResult[], value: FilmWordsSourceV1, pageChars = FILM_NOTES_PAGE_CHARS): FilmNotesReadingV1 {
  const source = parseFilmWordsSource(value), pages = filmNotesPages(source, pageChars);
  const parts = list(partsValue, "page results").map((part) => validatePart(part, source));
  const expected = new Map(pages.map((page) => [page.pageId, page])), seen = new Set<string>();
  for (const part of parts) {
    if (!expected.has(part.page.pageId) || seen.has(part.page.pageId)) fail("page results include a duplicate or foreign page.");
    seen.add(part.page.pageId);
  }
  if (seen.size !== pages.length) fail("page results are incomplete.");
  parts.sort((a, b) => pages.findIndex((page) => page.pageId === a.page.pageId) - pages.findIndex((page) => page.pageId === b.page.pageId));
  const continuations = continuationSpans(source, pages);
  const split = (span: FilmSourceSpanV1) => continuations.some((line) => intersects(span, line));
  const ambiguities: FilmAmbiguityInput[] = parts.flatMap((part) => [...part.ambiguities]);
  for (const span of continuations) ambiguities.push({ code: "scene-boundary-unresolved",
    reason: "A logical source line crosses page boundaries; its complete interpretation remains unresolved.", spans: [span] });
  const scenes: FilmSceneInput[] = [];
  for (const field of FIELDS) {
    const headings = parts.flatMap((part) => part.headings).filter((heading) => heading.field === field && !split(heading));
    const narratives = parts.flatMap((part) => part.narratives ?? []).filter((span) => span.field === field && !split(span)).sort((a, b) => a.start - b.start);
    for (let at = 1; at < narratives.length; at++) if (narratives[at].start < narratives[at - 1].end) fail("narratives overlap or repeat across source pages.");
    const unheaded = narratives.filter((span) => {
      if (!headings.length || span.end <= headings[0].start) return true;
      ambiguities.push({ code: "scene-boundary-unresolved",
        reason: "A narrative annotation competes with an explicit scene heading's source region; the declared scene boundary was retained.", spans: [span] });
      return false;
    });
    const fieldScenes: FilmSceneInput[] = unheaded.map((span) => ({ source: span, heading: null, duration: null, dialogue: [] }));
    for (let at = 0; at < headings.length; at++) fieldScenes.push({
      source: createFilmSourceSpan(source, field, headings[at].start, headings[at + 1]?.start ?? source[field].length),
      heading: headings[at], duration: null, dialogue: [],
    });
    fieldScenes.sort((a, b) => a.source.start - b.source.start);
    if (!unheaded.length) {
      // Preserve the exact old reading, including its ambiguity identity and wording.
      if (source[field].length && (!headings.length || headings[0].start > 0)) ambiguities.push({
        code: "unassigned-source", reason: "Source before the first identified scene heading has no assigned scene.",
        spans: [createFilmSourceSpan(source, field, 0, headings[0]?.start ?? source[field].length)],
      });
    } else {
      let end = 0;
      for (const scene of fieldScenes) {
        if (scene.source.start > end) ambiguities.push({ code: "unassigned-source",
          reason: "Source outside the identified story spans has no assigned scene.", spans: [createFilmSourceSpan(source, field, end, scene.source.start)] });
        end = scene.source.end;
      }
      if (end < source[field].length) ambiguities.push({ code: "unassigned-source",
        reason: "Source outside the identified story spans has no assigned scene.", spans: [createFilmSourceSpan(source, field, end, source[field].length)] });
    }
    scenes.push(...fieldScenes);
  }
  const lines = parts.flatMap((part) => part.dialogue);
  const durations = parts.flatMap((part) => part.durations);
  const assignedLines = new Set<typeof lines[number]>(), assignedDurations = new Set<typeof durations[number]>();
  const complete = scenes.map((scene) => {
    const dialogue = lines.filter((line) => inside(line.spoken, scene.source) && (!line.speaker || inside(line.speaker, scene.source))
      && !split(line.spoken) && (!line.speaker || !split(line.speaker)));
    for (const line of dialogue) assignedLines.add(line);
    const candidates = durations.filter((item) => inside(item.context, scene.source) && !split(item.context));
    // Multiple declarations are not silently collapsed into one interpretation, even when their values agree.
    let declared: FilmDurationDeclarationV1 | null = null;
    if (candidates.length === 1) { declared = candidates[0]; assignedDurations.add(candidates[0]); }
    return { ...scene, duration: declared, dialogue: dialogue.map((line) => ({ ...line, characterId: null })) };
  });
  for (const line of lines) if (!assignedLines.has(line)) ambiguities.push({ code: "dialogue-unclassified",
    reason: "This dialogue annotation cannot be assigned intact to one identified scene.", spans: line.speaker ? [line.speaker, line.spoken] : [line.spoken] });
  for (const item of durations) if (!assignedDurations.has(item)) ambiguities.push({ code: "duration-interpretation-unresolved",
    reason: "This duration annotation has no unique intact scene assignment.", spans: [item.value, item.context] });
  // Identical reports of the same ambiguity have one identity; no cited span is discarded.
  const unique = [...new Map(ambiguities.map((item) => [JSON.stringify(item), item])).values()];
  return parseFilmNotesReading({ version: 1, notes: createFilmNotes(source, complete, unique), coverage: { pageChars, pages } });
}
export function parseFilmNotesReading(value: unknown): FilmNotesReadingV1 {
  const row = record(value, "Film notes reading"); keys(row, ["version", "notes", "coverage"], "Film notes reading");
  if (row.version !== 1) fail("Film notes reading version must be 1.");
  const notes = parseFilmNotes(row.notes), coverage = record(row.coverage, "coverage");
  keys(coverage, ["pageChars", "pages"], "coverage");
  const pageChars = int(coverage.pageChars, "pageChars", 2), expected = filmNotesPages(notes.source, pageChars);
  const pages = list(coverage.pages, "coverage pages").map((page) => parsePage(page, notes.source));
  if (pages.length !== expected.length || pages.some((page, at) => page.pageId !== expected[at].pageId)) fail("coverage does not contain every expected source page in order.");
  for (const field of FIELDS) {
    const scenes = notes.scenes.filter((scene) => scene.source.field === field);
    for (let at = 0; at < scenes.length; at++) {
      const scene = scenes[at];
      if (scene.heading) {
        if (scene.source.start !== scene.heading.start || scene.source.end !== (scenes[at + 1]?.heading?.start ?? notes.source[field].length)) fail("scene partition differs from the heading reading.");
      } else {
        narrativeBoundaries(scene.source, notes.source);
        const firstHeading = scenes.find((entry) => entry.heading)?.heading;
        if (firstHeading && scene.source.end > firstHeading.start) fail("an unheaded narrative cannot replace an explicit heading's source region.");
      }
      if (scene.dialogue.some((line) => line.characterId !== null)) fail("Film notes do not establish character bindings.");
    }
    const coverageSpans = [...scenes.map((scene) => scene.source), ...notes.ambiguities.flatMap((entry) => entry.spans)]
      .filter((span) => span.field === field).sort((a, b) => a.start - b.start);
    let end = 0;
    for (const span of coverageSpans) { if (span.start > end) fail("source text has no scene or explicit ambiguity."); end = Math.max(end, span.end); }
    if (end !== notes.source[field].length) fail("source text has no scene or explicit ambiguity.");
  }
  for (const span of continuationSpans(notes.source, pages)) {
    if (!notes.ambiguities.some((entry) => entry.code === "scene-boundary-unresolved" && entry.spans.some((citation) => sameSpan(citation, span)))) fail("split logical line has no explicit continuation ambiguity.");
    if (notes.scenes.some((scene) => (!scene.heading && intersects(scene.source, span)) || (scene.heading && intersects(scene.heading, span))
      || (scene.duration && intersects(scene.duration.context, span))
      || scene.dialogue.some((line) => intersects(line.spoken, span) || (line.speaker && intersects(line.speaker, span))))) fail("split logical line was assigned an intact interpretation.");
  }
  return freeze({ version: 1, notes, coverage: { pageChars, pages } });
}
