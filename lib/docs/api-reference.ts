/**
 * THE API REFERENCE, AS THE PAGE READS IT (2026-11-22).
 *
 * `scripts/generate-api-reference.mjs` reads every route file and writes `lib/docs/api-reference.generated.json`; this
 * module is that file's shape, a check that what was imported is that shape, and the pure readings the page at
 * /docs/api makes of it: the filter, the search highlight, and a comment laid out as paragraphs with its code spans.
 * Nothing here reads a file or the network, so the page's client component can import it without the JSON.
 */

/** Display order, the generator's: reads first, then writes, then the rarely exported ones. */
export const API_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
export type ApiMethod = (typeof API_METHODS)[number];

/** Where a handler's description came from: its own `/** *\/` block, its file's, or nowhere yet. */
export type ApiDocSource = "handler" | "file" | "none";

export interface ApiHandler {
  method: ApiMethod;
  /** The export's line in the route file. */
  line: number;
  /** How it is exported: `export function`, `export const`, `export { x as GET }` or `export { GET } from`. */
  form: "function" | "const" | "export-list" | "re-export";
  docSource: ApiDocSource;
  /** The line the describing comment starts on; null with no description. */
  docLine: number | null;
  /** The comment's first sentence, on one line. */
  summary: string | null;
  /** The whole comment, its stars and delimiters removed, line breaks kept. */
  comment: string | null;
}

export interface ApiRoute {
  /** The URL, `[param]` segments kept: /api/projects/[projectId]/shots. */
  path: string;
  /** The first segment after /api; for projects, the next segment that is not a param (projects/shots). */
  area: string;
  params: string[];
  /** The route file, from the repository root. */
  file: string;
  /** The route's segment config, when its file exports it. */
  dynamic: string | null;
  runtime: string | null;
  maxDuration: number | null;
  handlers: ApiHandler[];
}

export interface ApiArea {
  id: string;
  /** Where the area lives in the URL: /api/projects/[projectId]/shots. */
  prefix: string;
  routes: number;
  handlers: number;
  undocumented: number;
}

export interface ApiReference {
  generatedBy: string;
  regenerate: string;
  version: 1;
  counts: {
    areas: number;
    routes: number;
    handlers: number;
    documented: Record<ApiDocSource, number>;
    byMethod: Partial<Record<ApiMethod, number>>;
  };
  areas: ApiArea[];
  routes: ApiRoute[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The imported JSON, checked to be the reference this page draws. A file from another generator version, or one
 * edited by hand into another shape, throws here rather than drawing a page of blanks.
 */
export function readApiReference(value: unknown): ApiReference {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.routes) || !Array.isArray(value.areas) || !isRecord(value.counts)) {
    throw new Error("lib/docs/api-reference.generated.json is not a version 1 API reference; regenerate it with node scripts/generate-api-reference.mjs write.");
  }
  for (const route of value.routes) {
    if (!isRecord(route) || typeof route.path !== "string" || typeof route.area !== "string" || typeof route.file !== "string" || !Array.isArray(route.handlers)) {
      throw new Error("lib/docs/api-reference.generated.json holds a route this page cannot read; regenerate it.");
    }
    for (const handler of route.handlers) {
      if (!isRecord(handler) || !(API_METHODS as readonly unknown[]).includes(handler.method) || typeof handler.line !== "number") {
        throw new Error(`lib/docs/api-reference.generated.json holds a handler of ${route.path} this page cannot read; regenerate it.`);
      }
    }
  }
  return value as unknown as ApiReference;
}

// ── Filtering ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The area filter: every area, one area by id, or a family (`projects/*`: projects and every projects/… area). */
export type ApiAreaFilter = "all" | string;

export interface ApiFilter {
  query: string;
  method: ApiMethod | "all";
  area: ApiAreaFilter;
  /** Only the handlers with no description yet. */
  undescribedOnly: boolean;
}

export const NO_API_FILTER: ApiFilter = { query: "", method: "all", area: "all", undescribedOnly: false };

export interface ApiRouteView {
  route: ApiRoute;
  /** The route's handlers that pass the filter, in display order. */
  handlers: ApiHandler[];
}

export interface ApiAreaView {
  area: ApiArea;
  routes: ApiRouteView[];
  handlers: number;
}

export interface ApiReferenceView {
  areas: ApiAreaView[];
  routes: number;
  handlers: number;
}

/** The lower-cased words of a search; every one must be found. */
export function searchWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** An area filter's family value: `projects/*` holds projects and every area under it. */
export const areaFamily = (top: string) => `${top}/*`;

function areaMatches(filter: ApiAreaFilter, area: string): boolean {
  if (filter === "all") return true;
  if (filter.endsWith("/*")) {
    const top = filter.slice(0, -2);
    return area === top || area.startsWith(`${top}/`);
  }
  return area === filter;
}

/** Does a handler pass the search? Every word is found in the route's path, the method or the summary. */
function handlerMatches(route: ApiRoute, handler: ApiHandler, words: readonly string[]): boolean {
  if (!words.length) return true;
  const haystack = `${route.path} ${handler.method} ${handler.summary ?? ""}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** The reference under a filter, grouped by area in the reference's order; an area or route with nothing left is gone. */
export function filterApiReference(reference: ApiReference, filter: ApiFilter): ApiReferenceView {
  const words = searchWords(filter.query);
  const byArea = new Map<string, ApiRouteView[]>();
  let handlers = 0;
  let routes = 0;
  for (const route of reference.routes) {
    if (!areaMatches(filter.area, route.area)) continue;
    const kept = route.handlers.filter((handler) =>
      (filter.method === "all" || handler.method === filter.method)
      && (!filter.undescribedOnly || handler.docSource === "none")
      && handlerMatches(route, handler, words));
    if (!kept.length) continue;
    const list = byArea.get(route.area) ?? [];
    list.push({ route, handlers: kept });
    byArea.set(route.area, list);
    handlers += kept.length;
    routes += 1;
  }
  const areas = reference.areas
    .filter((area) => byArea.has(area.id))
    .map((area) => {
      const list = byArea.get(area.id) ?? [];
      return { area, routes: list, handlers: list.reduce((sum, entry) => sum + entry.handlers.length, 0) };
    });
  return { areas, routes, handlers };
}

/** How many handlers of each method pass every other filter: the counts the method chips show. */
export function methodCounts(reference: ApiReference, filter: ApiFilter): Map<ApiMethod | "all", number> {
  const counts = new Map<ApiMethod | "all", number>([["all", 0]]);
  const words = searchWords(filter.query);
  for (const route of reference.routes) {
    if (!areaMatches(filter.area, route.area)) continue;
    for (const handler of route.handlers) {
      if (filter.undescribedOnly && handler.docSource !== "none") continue;
      if (!handlerMatches(route, handler, words)) continue;
      counts.set(handler.method, (counts.get(handler.method) ?? 0) + 1);
      counts.set("all", (counts.get("all") ?? 0) + 1);
    }
  }
  return counts;
}

// ── Reading text ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TextPart {
  text: string;
  /** A search word, for the highlight. */
  hit: boolean;
}

/** A text cut where any search word occurs (case-insensitive), the occurrences marked. */
export function highlightParts(text: string, words: readonly string[]): TextPart[] {
  if (!words.length || !text) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const marked = new Array<boolean>(text.length).fill(false);
  for (const word of words) {
    for (let at = lower.indexOf(word); at !== -1; at = lower.indexOf(word, at + word.length)) marked.fill(true, at, at + word.length);
  }
  const parts: TextPart[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const last = parts.at(-1);
    if (last && last.hit === marked[index]) last.text += text[index];
    else parts.push({ text: text[index], hit: marked[index] });
  }
  return parts;
}

export interface CodePart {
  text: string;
  /** Between backticks in the comment. */
  code: boolean;
}

/** A line cut at its backticks: `name` is code, the rest is prose. An unmatched backtick stays as written. */
export function codeParts(text: string): CodePart[] {
  const parts: CodePart[] = [];
  const pattern = /`([^`]+)`/g;
  let from = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > from) parts.push({ text: text.slice(from, match.index), code: false });
    parts.push({ text: match[1], code: true });
    from = match.index + match[0].length;
  }
  if (from < text.length || !parts.length) parts.push({ text: text.slice(from), code: false });
  return parts;
}

/** A line laid out by its writer rather than wrapped prose: indented, a list item, or code-like. The generator's rule. */
const STRUCTURAL_LINE = /^(?:\s|[-*•+]\s|\d+[.)]\s|[{[|>])/;

/**
 * A comment as paragraphs of lines. Blank lines part paragraphs. Inside one, wrapped prose is joined into one line,
 * and a line its writer laid out (a list item, an indented or code-like line, or one after a line ending in a colon)
 * keeps its own line and its indentation.
 */
export function commentParagraphs(comment: string): string[][] {
  const paragraphs: string[][] = [];
  let current: string[] = [];
  for (const raw of comment.split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      if (current.length) paragraphs.push(current);
      current = [];
      continue;
    }
    const previous = current.at(-1);
    const ownLine = previous === undefined || STRUCTURAL_LINE.test(line) || /:$/.test(previous) || STRUCTURAL_LINE.test(previous) && /^\s/.test(previous);
    if (ownLine) current.push(line);
    else current[current.length - 1] = `${previous} ${line.trim()}`;
  }
  if (current.length) paragraphs.push(current);
  return paragraphs;
}

const normalized = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** Whether the comment says more than its summary, so the page offers the whole of it. */
export function commentSaysMore(handler: Pick<ApiHandler, "comment" | "summary">): boolean {
  if (!handler.comment || !handler.summary) return false;
  return !normalized(handler.comment).endsWith(normalized(handler.summary));
}

/** A route path's segments, each marked when it is a param, for drawing the params in their own ink. */
export function pathSegments(path: string): { text: string; param: boolean }[] {
  return path.split("/").filter(Boolean).map((segment) => ({ text: segment, param: /^\[.+\]$/.test(segment) }));
}

/** The in-page anchor of an area's section: #api-projects-shots. */
export function areaAnchor(area: string): string {
  return `api-${area.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase()}`;
}
