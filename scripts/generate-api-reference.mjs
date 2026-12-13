#!/usr/bin/env node
/**
 * THE API REFERENCE, GENERATED FROM THE ROUTE SOURCE (2026-11-22; owner: "we are missing ... the API page ... we have
 * a [huge amount] of APIs we have built").
 *
 *   node scripts/generate-api-reference.mjs write    # regenerate both outputs from the route files under app/
 *   node scripts/generate-api-reference.mjs verify   # exit 1, naming what changed, when either output is stale
 *
 * Two outputs, both written only by this script, so neither can drift from the routes:
 *   lib/docs/api-reference.generated.json  what the in-app reference at /docs/api reads
 *   docs/API.md                            the same reference as markdown
 * tests/api-reference-current.test.mjs fails when a route, a method or a handler's comment changes and the outputs
 * were not regenerated, so the reference is always the tree's.
 *
 * ── What it reads ───────────────────────────────────────────────────────────────────────────────────────────────────
 * Every `route.{ts,tsx,js,jsx}` under app/ (outside private `_folders`), parsed with the TypeScript compiler, never with
 * a regular expression. Each export of a route file is one of:
 *   - a handler, named for an HTTP method, in any of the forms Next.js accepts:
 *       export async function GET() {}          export const POST = handlers.POST;
 *       export const { GET, PATCH } = handlers; export { handler as PUT };   export { DELETE } from "./other";
 *   - route segment config (`dynamic`, `runtime`, `maxDuration`, ...), an `export const` of a literal;
 *   - a type, which is not a runtime export and is passed over.
 * ANYTHING ELSE THROWS, naming the file and line: `export *`, `export default`, an unknown export name, a re-exported or
 * computed segment config, a destructuring this cannot name. A handler is never skipped because its form was not
 * understood; a count that quietly dropped one would make every number on the page a guess.
 *
 * ── Which comment describes a handler ───────────────────────────────────────────────────────────────────────────────
 * The convention: a `/** … *\/` block DIRECTLY above the export, with nothing but whitespace between (for a
 * `export { x as GET }` or a destructuring, above that statement). Its first sentence is the summary. A handler with
 * no such block falls back to the file's comment, recorded as `docSource: "file"`: the first `/** *\/` block in the file
 * that is not directly above a handler (it belongs to that handler) and not directly above a function, class, type,
 * interface or enum (it documents that helper or type, not the route). A header above the imports is one; so is a
 * block above `const handlers = ...`, and one cut off from its export by a `//` line. With neither, the handler is
 * recorded as undocumented (`docSource: "none"`), and the page says so.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const JSON_OUTPUT = "lib/docs/api-reference.generated.json";
export const MARKDOWN_OUTPUT = "docs/API.md";
export const REGENERATE_COMMAND = "node scripts/generate-api-reference.mjs write";
const GENERATOR = "scripts/generate-api-reference.mjs";

/** Display order: reads first, then writes, then the rarely exported ones. */
export const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const METHOD_SET = new Set(HTTP_METHODS);
/** The route segment config names Next.js reads from a route file. */
const SEGMENT_CONFIG = new Set(["dynamic", "dynamicParams", "revalidate", "fetchCache", "runtime", "preferredRegion", "maxDuration"]);
/** Allowed in a route file, and not a handler: a function Next.js calls at build time. */
const BUILD_FUNCTIONS = new Set(["generateStaticParams"]);
const ROUTE_FILE = /^route\.(?:ts|tsx|js|jsx)$/;

/** A route export this generator cannot read. Thrown, never skipped. */
export class ApiReferenceParseError extends Error {
  constructor(file, line, message) {
    super(`${file}:${line}: ${message}`);
    this.name = "ApiReferenceParseError";
    this.file = file;
    this.line = line;
  }
}

// ── Finding the routes ────────────────────────────────────────────────────────────────────────────────────────────────

/** Byte order, not locale order: the output must be identical on every machine. */
const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Every route file under app/, relative to `root`, in a stable order. Private folders are not routed and not read. */
export function routeFiles(root = REPO) {
  const found = [];
  function walk(relative) {
    const entries = readdirSync(path.join(root, relative), { withFileTypes: true }).sort((a, b) => byCodeUnit(a.name, b.name));
    for (const entry of entries) {
      const child = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith("_")) walk(child);
      } else if (ROUTE_FILE.test(entry.name)) {
        found.push(child);
      }
    }
  }
  if (existsSync(path.join(root, "app"))) walk("app");
  return found.sort(byCodeUnit);
}

/** A dynamic segment's name: `[projectId]` → projectId, `[...slug]` → ...slug, `[[...slug]]` → ...slug (optional). */
function paramName(segment) {
  const match = /^\[\[?(\.\.\.)?([^\]]+)\]\]?$/.exec(segment);
  return match ? `${match[1] ?? ""}${match[2]}` : null;
}

/** The URL a route file answers, its params and its area. Route groups `(name)` and slots `@name` are not in the URL. */
export function routeIdentity(file) {
  const segments = path.posix.dirname(file).split("/").slice(1)
    .filter((segment) => !/^\(.*\)$/.test(segment) && !segment.startsWith("@"));
  const params = segments.map(paramName).filter(Boolean);
  /* The area is the first segment after /api (or the first segment, for a route outside it). */
  let areaEnd = segments[0] === "api" && segments.length > 1 ? 1 : 0;
  const area = [segments[areaEnd] ?? "(root)"];
  /* The projects tree is a third of the API, so its area goes one step further: the first segment after the project
     that is not a param (/api/projects/[projectId]/shots/... is projects/shots). */
  if (area[0] === "projects") {
    const next = segments.findIndex((segment, index) => index > areaEnd && !paramName(segment));
    if (next > 0) { area.push(segments[next]); areaEnd = next; }
  }
  return {
    path: `/${segments.join("/")}`,
    params,
    area: area.join("/"),
    /* Where the area lives in the URL, params included: /api/projects/[projectId]/shots. */
    areaPrefix: `/${segments.slice(0, areaEnd + 1).join("/")}`,
  };
}

// ── Reading comments ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The text of a `/** … *\/` block without its delimiters and leading stars, with internal indentation kept. */
export function cleanDocComment(raw) {
  const body = raw.slice(3, -2);
  const lines = body.split("\n").map((line, index) => {
    if (index === 0) return line.replace(/^ /, "").trimEnd();
    if (/^\s*\*/.test(line)) return line.replace(/^\s*\*(?: |(?=\t)|$)?/, "").trimEnd();
    return line.trim();
  });
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.join("\n");
}

/** A line that is laid out rather than wrapped prose: indented, a list item, or code-like (`{`, `[`, `|`, `>`). */
const STRUCTURAL_LINE = /^(?:\s|[-*•+]\s|\d+[.)]\s|[{[|>])/;

/**
 * The first sentence of a comment's first paragraph, on one line. A sentence ends at . ! or ? followed by a capital,
 * a digit, a quote, a backtick or a bracket ("e.g. the" does not end one), or at the end of the paragraph. A summary
 * that opens with the handler's own method ("GET — reads ...") drops it: the method is printed beside it.
 */
export function summarize(text, method) {
  const paragraph = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) { if (paragraph.length) break; continue; }
    /* A tag, a list, an indented or code-like line ends the opening paragraph: it is not part of the first sentence. */
    if (paragraph.length && (/^@\w/.test(trimmed) || STRUCTURAL_LINE.test(line))) break;
    paragraph.push(trimmed);
  }
  const joined = paragraph.join(" ").replace(/\s+/g, " ").trim();
  const end = /[.!?]["'”’)\]]*(?=\s+["'“‘`(\[A-Z0-9§])/.exec(joined);
  let summary = end ? joined.slice(0, end.index + end[0].length) : joined;
  const prefix = /^([A-Z]+)(?:\s*[—–]\s*|\s+-\s+|:\s+)/.exec(summary);
  if (prefix && prefix[1] === method && summary.length > prefix[0].length) {
    summary = summary.slice(prefix[0].length);
    if (/^[a-z]/.test(summary)) summary = summary[0].toUpperCase() + summary.slice(1);
  }
  return summary;
}

/** The comments before a statement, each marked doc (`/**`) and adjacent (the last one, with only whitespace after it). */
function leadingComments(text, sourceFile, statement) {
  const ranges = ts.getLeadingCommentRanges(text, statement.pos) ?? [];
  const start = statement.getStart(sourceFile);
  return ranges.map((range, index) => {
    const raw = text.slice(range.pos, range.end);
    const isDoc = range.kind === ts.SyntaxKind.MultiLineCommentTrivia && raw.startsWith("/**") && !raw.startsWith("/**/");
    const adjacent = index === ranges.length - 1 && /^\s*$/.test(text.slice(range.end, start));
    const cleaned = isDoc ? cleanDocComment(raw) : "";
    return { isDoc: isDoc && cleaned.trim() !== "", adjacent, text: cleaned, line: sourceFile.getLineAndCharacterOfPosition(range.pos).line + 1 };
  });
}

// ── Reading one route file ────────────────────────────────────────────────────────────────────────────────────────────

const hasModifier = (node, kind) => (ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : []).some((modifier) => modifier.kind === kind);

/** A literal segment config value, `as const` and `satisfies` unwrapped; anything computed throws. */
function literalValue(node, describe) {
  let value = node;
  while (value && (ts.isAsExpression(value) || ts.isSatisfiesExpression(value) || ts.isParenthesizedExpression(value))) value = value.expression;
  if (!value) throw describe("has no value");
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return value.text;
  if (ts.isNumericLiteral(value)) return Number(value.text);
  if (value.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (value.kind === ts.SyntaxKind.FalseKeyword) return false;
  throw describe("is not a literal; Next.js reads route segment config only from a literal");
}

/** Read one route file: its handlers (with their comments) and its segment config. Throws on a form it cannot read. */
export function parseRouteFile(root, file) {
  const text = readFileSync(path.join(root, file), "utf8").replace(/\r\n?/g, "\n");
  const scriptKind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : file.endsWith(".ts") ? ts.ScriptKind.TS : file.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.JS;
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind);
  const lineOf = (node) => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  const syntaxError = sourceFile.parseDiagnostics?.[0];
  if (syntaxError) {
    const line = sourceFile.getLineAndCharacterOfPosition(syntaxError.start ?? 0).line + 1;
    throw new ApiReferenceParseError(file, line, `does not parse: ${ts.flattenDiagnosticMessageText(syntaxError.messageText, " ")}`);
  }

  const handlers = [];
  const config = {};
  let fileDoc = null;
  const fail = (node, message) => new ApiReferenceParseError(file, lineOf(node), message);

  function addHandler(name, node, form, comments) {
    if (handlers.some((handler) => handler.method === name)) throw fail(node, `exports ${name} twice`);
    const adjacent = comments.at(-1);
    const doc = adjacent?.isDoc && adjacent.adjacent ? adjacent : null;
    handlers.push({ method: name, line: lineOf(node), form, doc });
  }

  /** One exported name of a value statement: a handler, segment config, or a failure. */
  function exportedName(name, node, form, comments, initializer) {
    if (METHOD_SET.has(name)) return addHandler(name, node, form, comments);
    if (SEGMENT_CONFIG.has(name)) {
      if (form !== "const") throw fail(node, `re-exports segment config \`${name}\`; Next.js reads it only from \`export const ${name} = <literal>\``);
      config[name] = literalValue(initializer, (why) => fail(node, `segment config \`${name}\` ${why}`));
      return;
    }
    if (BUILD_FUNCTIONS.has(name)) return;
    throw fail(node, `exports \`${name}\`, which is neither an HTTP method (${HTTP_METHODS.join(", ")}) nor route segment config; Next.js refuses unknown route exports, so move it out of the route file`);
  }

  for (const statement of sourceFile.statements) {
    const comments = leadingComments(text, sourceFile, statement);
    const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
    const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
    let ownsAdjacentComment = false;

    if (ts.isExportAssignment(statement)) throw fail(statement, "has a default export (`export default` / `export =`), which is not a route handler");
    if (exported && isDefault) throw fail(statement, "has a default export, which is not a route handler");

    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) { ownsAdjacentComment = true; }
      else if (!statement.exportClause) throw fail(statement, `re-exports everything from ${statement.moduleSpecifier?.getText(sourceFile) ?? "a module"} (\`export *\`); name each handler so the reference can read it`);
      else if (ts.isNamespaceExport(statement.exportClause)) throw fail(statement, "re-exports a namespace (`export * as name`), which cannot be a route handler");
      else {
        for (const element of statement.exportClause.elements) {
          if (element.isTypeOnly) continue;
          exportedName(element.name.text, statement, statement.moduleSpecifier ? "re-export" : "export-list", comments, null);
        }
        ownsAdjacentComment = true;
      }
    } else if (ts.isFunctionDeclaration(statement)) {
      if (exported) {
        if (!statement.name) throw fail(statement, "exports an unnamed function");
        if (!statement.body) throw fail(statement, `declares an overload of ${statement.name.text}; route handlers are read from one implementation`);
        exportedName(statement.name.text, statement, "function", comments, null);
      }
      ownsAdjacentComment = true;
    } else if (ts.isVariableStatement(statement)) {
      if (exported) {
        for (const declaration of statement.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name)) {
            exportedName(declaration.name.text, statement, "const", comments, declaration.initializer);
          } else if (ts.isObjectBindingPattern(declaration.name)) {
            for (const element of declaration.name.elements) {
              if (element.dotDotDotToken || !ts.isIdentifier(element.name)) throw fail(statement, "exports a rest or nested destructuring, whose names this cannot read");
              if (SEGMENT_CONFIG.has(element.name.text)) throw fail(statement, `destructures segment config \`${element.name.text}\`; Next.js reads it only from a literal`);
              exportedName(element.name.text, statement, "const", comments, null);
            }
          } else {
            throw fail(statement, "exports an array destructuring, whose names this cannot read");
          }
        }
        ownsAdjacentComment = handlers.length > 0 && handlers.at(-1).line === lineOf(statement);
      }
    } else if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      ownsAdjacentComment = true; // a type's own doc; types are not runtime exports
    } else if (ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement)) {
      const what = ts.isClassDeclaration(statement) ? "class" : ts.isEnumDeclaration(statement) ? "enum" : "namespace";
      if (exported) throw fail(statement, `exports a ${what}, which is not a route handler`);
      ownsAdjacentComment = true;
    } else if (ts.isImportEqualsDeclaration(statement) && exported) {
      throw fail(statement, "exports an `import =` alias, which this cannot read");
    }

    /* The file's comment: the first doc block not directly above a handler and not directly above a helper or type. */
    if (!fileDoc) {
      const candidate = comments.find((comment) => comment.isDoc && !(comment.adjacent && ownsAdjacentComment));
      if (candidate) fileDoc = candidate;
    }
  }

  handlers.sort((a, b) => HTTP_METHODS.indexOf(a.method) - HTTP_METHODS.indexOf(b.method));
  return { handlers, config, fileDoc };
}

// ── The reference ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The whole reference for the tree at `root`, as the object the JSON output holds. Pure: reads files, writes none. */
export function generateApiReference(root = REPO) {
  const routes = [];
  for (const file of routeFiles(root)) {
    const identity = routeIdentity(file);
    const { handlers, config, fileDoc } = parseRouteFile(root, file);
    routes.push({
      path: identity.path,
      area: identity.area,
      areaPrefix: identity.areaPrefix,
      params: identity.params,
      file,
      dynamic: typeof config.dynamic === "string" ? config.dynamic : null,
      runtime: typeof config.runtime === "string" ? config.runtime : null,
      maxDuration: typeof config.maxDuration === "number" ? config.maxDuration : null,
      handlers: handlers.map((handler) => {
        const doc = handler.doc ?? fileDoc;
        const docSource = handler.doc ? "handler" : fileDoc ? "file" : "none";
        return {
          method: handler.method,
          line: handler.line,
          form: handler.form,
          docSource,
          docLine: doc ? doc.line : null,
          summary: doc ? summarize(doc.text, handler.method) : null,
          comment: doc ? doc.text : null,
        };
      }),
    });
  }
  routes.sort((a, b) => byCodeUnit(a.area, b.area) || byCodeUnit(a.path, b.path));

  const areas = [];
  for (const route of routes) {
    let area = areas.at(-1);
    if (!area || area.id !== route.area) {
      area = { id: route.area, prefix: route.areaPrefix, routes: 0, handlers: 0, undocumented: 0 };
      areas.push(area);
    }
    area.routes += 1;
    area.handlers += route.handlers.length;
    area.undocumented += route.handlers.filter((handler) => handler.docSource === "none").length;
  }
  const all = routes.flatMap((route) => route.handlers);
  const documented = { handler: 0, file: 0, none: 0 };
  for (const handler of all) documented[handler.docSource] += 1;
  const byMethod = Object.fromEntries(HTTP_METHODS.map((method) => [method, all.filter((handler) => handler.method === method).length]).filter(([, count]) => count > 0));

  return {
    generatedBy: GENERATOR,
    regenerate: REGENERATE_COMMAND,
    version: 1,
    counts: { areas: areas.length, routes: routes.length, handlers: all.length, documented, byMethod },
    areas,
    routes: routes.map(({ areaPrefix, ...route }) => route),
  };
}

export function renderJson(reference) {
  return `${JSON.stringify(reference, null, 2)}\n`;
}

/** GitHub's heading anchor for a heading's text. */
function githubAnchor(text) {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
}

/** Markdown-safe prose: backtick spans stay code; outside them, `<` cannot open HTML. */
function markdownText(text) {
  return text.split(/(`[^`]*`)/).map((part) => (part.startsWith("`") && part.endsWith("`") && part.length > 1 ? part : part.replace(/</g, "&lt;"))).join("");
}

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function renderMarkdown(reference) {
  const { counts } = reference;
  const lines = [
    "# API reference",
    "",
    `<!-- Generated by ${GENERATOR} from the route files under app/. Do not edit: run \`${REGENERATE_COMMAND}\`. -->`,
    "",
    "Every HTTP route the studio serves, read from its route file. The app shows the same reference at `/docs/api`, with search and filters.",
    "",
    `**${plural(counts.areas, "area")} · ${plural(counts.routes, "route")} · ${plural(counts.handlers, "handler")}.** `
      + `${counts.documented.handler} handlers are described by their own comment, ${counts.documented.file} by their file's comment, `
      + `and ${counts.documented.none} have no description yet.`,
    "",
    `A handler's description is the \`/** … */\` block directly above its export; its first sentence is the summary. After changing a route, run \`${REGENERATE_COMMAND}\`. `
      + "`node scripts/generate-api-reference.mjs verify` and `tests/api-reference-current.test.mjs` fail while this file is out of date.",
    "",
    "## Areas",
    "",
    "| Area | Lives at | Routes | Handlers | Not described |",
    "| --- | --- | ---: | ---: | ---: |",
    ...reference.areas.map((area) => `| [${area.id}](#${githubAnchor(area.id)}) | \`${area.prefix}\` | ${area.routes} | ${area.handlers} | ${area.undocumented} |`),
  ];
  for (const area of reference.areas) {
    lines.push("", `## ${area.id}`, "", `\`${area.prefix}\` · ${plural(area.routes, "route")} · ${plural(area.handlers, "handler")}`);
    for (const route of reference.routes.filter((entry) => entry.area === area.id)) {
      lines.push("", `### \`${route.path}\``, "");
      if (route.params.length) lines.push(`Params: ${route.params.map((param) => `\`${param}\``).join(", ")}`, "");
      for (const handler of route.handlers) {
        const said = handler.summary === null
          ? "*No description yet.*"
          : `${markdownText(handler.summary)}${handler.docSource === "file" ? " *(from the file's comment)*" : ""}`;
        lines.push(`- **${handler.method}** — ${said}`);
      }
      const facts = [route.dynamic, route.runtime, route.maxDuration === null ? null : `maxDuration ${route.maxDuration}`].filter(Boolean);
      lines.push("", `Source: \`${route.file}\`${facts.length ? ` · ${facts.join(" · ")}` : ""}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

// ── write and verify ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Both outputs as they should be on disk for the tree at `root`. */
export function renderApiReference(root = REPO) {
  const reference = generateApiReference(root);
  return { reference, files: { [JSON_OUTPUT]: renderJson(reference), [MARKDOWN_OUTPUT]: renderMarkdown(reference) } };
}

export function writeApiReference(root = REPO) {
  const { reference, files } = renderApiReference(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return reference;
}

const handlerKey = (route, handler) => `${handler.method} ${route.path}`;

function handlerIndex(reference) {
  const index = new Map();
  for (const route of reference?.routes ?? []) for (const handler of route.handlers ?? []) index.set(handlerKey(route, handler), { route, handler });
  return index;
}

/** What changed between the committed JSON and the tree, in words: added and removed handlers, changed comments. */
function describeDrift(committed, fresh) {
  const before = handlerIndex(committed);
  const after = handlerIndex(fresh);
  const lines = [];
  for (const [key, { route, handler }] of after) if (!before.has(key)) lines.push(`+ ${key}  (${route.file}:${handler.line}, not in the reference)`);
  for (const [key, { route }] of before) if (!after.has(key)) lines.push(`- ${key}  (in the reference, gone from ${route.file})`);
  let moved = 0;
  for (const [key, { route, handler }] of after) {
    const old = before.get(key)?.handler;
    if (!old) continue;
    if (old.summary !== handler.summary || old.docSource !== handler.docSource || old.comment !== handler.comment) lines.push(`~ ${key}  (its description changed in ${route.file})`);
    else if (old.line !== handler.line || old.docLine !== handler.docLine || old.form !== handler.form) moved += 1;
  }
  if (moved) lines.push(`~ ${plural(moved, "handler")} moved within ${moved === 1 ? "its" : "their"} file`);
  return lines;
}

/** Compare the committed outputs with a fresh generation. `ok` only when both are byte-identical. */
export function verifyApiReference(root = REPO) {
  const { reference, files } = renderApiReference(root);
  const problems = [];
  for (const [file, expected] of Object.entries(files)) {
    const absolute = path.join(root, file);
    if (!existsSync(absolute)) { problems.push(`${file} is missing`); continue; }
    if (readFileSync(absolute, "utf8") !== expected) problems.push(`${file} is out of date with the route source`);
  }
  let drift = [];
  if (problems.length) {
    let committed = null;
    try { committed = JSON.parse(readFileSync(path.join(root, JSON_OUTPUT), "utf8")); } catch { /* missing or unreadable: every handler reads as added */ }
    drift = describeDrift(committed, reference);
  }
  return { ok: problems.length === 0, problems, drift, counts: reference.counts };
}

function summaryLine(counts) {
  return `${plural(counts.areas, "area")}, ${plural(counts.routes, "route")}, ${plural(counts.handlers, "handler")}: `
    + `${counts.documented.handler} described on the handler, ${counts.documented.file} from the file, ${counts.documented.none} not yet`;
}

function main(argv) {
  const [mode, ...rest] = argv;
  const rootFlag = rest.indexOf("--root");
  const root = rootFlag >= 0 ? path.resolve(rest[rootFlag + 1] ?? ".") : REPO;
  try {
    if (mode === "write") {
      const reference = writeApiReference(root);
      console.log(`wrote ${JSON_OUTPUT} and ${MARKDOWN_OUTPUT}: ${summaryLine(reference.counts)}`);
      return 0;
    }
    if (mode === "verify") {
      const result = verifyApiReference(root);
      if (result.ok) {
        console.log(`✓ the API reference is current: ${summaryLine(result.counts)}`);
        return 0;
      }
      for (const problem of result.problems) console.log(`✗ ${problem}`);
      for (const line of result.drift) console.log(`    ${line}`);
      console.log(`\nRegenerate with: ${REGENERATE_COMMAND}`);
      return 1;
    }
  } catch (error) {
    if (error instanceof ApiReferenceParseError) {
      console.error(`✗ cannot read a route export: ${error.message}`);
      return 2;
    }
    throw error;
  }
  console.error("usage: generate-api-reference.mjs write | verify [--root DIR]");
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
