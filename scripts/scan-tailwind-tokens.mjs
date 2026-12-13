/**
 * Every colour class the UI names, checked against the theme that has to draw it.
 *
 * WHY
 *
 * Tailwind 4 compiles a class it cannot resolve to NOTHING, silently. `text-warn`
 * names a colour the theme never had (it has `warm`), so the "lost" identity
 * warning on Still rendered in the body ink with no colour at all, and nothing
 * said so: no build error, no type error, no test, and the element looked
 * ordinary. The 2026-09-26 audit found nine such sites across seven files
 * (`text-warn`, `border-warn/40`, `bg-warn/10`, `text-bad`, `border-bad/40`,
 * `bg-bad/5`, `border-line-soft`); Wave 1 renamed them to the theme's own
 * `warm`, `danger` and `line/60`, and this makes the next one fail instead of
 * waiting for someone to notice a warning that is not coloured.
 *
 * THE ORACLE IS TAILWIND ITSELF
 *
 * A hand-kept list of token names would drift the day a token is added. Each
 * candidate is instead handed to the installed Tailwind's own design system,
 * loaded from `app/globals.css` exactly as the build loads it, and a candidate
 * that produces no CSS is dead. That covers the house tokens (`--color-warm`),
 * Tailwind's default palette, opacity modifiers, variants and arbitrary values
 * the same way the build does.
 *
 * WHAT IS A CLASS
 *
 * Only strings the code uses as classes are read, so an id that happens to look
 * like one (`kind: "from-sketch"`) is not reported: a string inside a JSX
 * `className` (any branch of it), an argument of a class helper (`cn`, `clsx`,
 * `buttonClass`, ...), a value of a class table (`STATUS_TONE`,
 * `PANEL_SURFACE`, ...), any string of two or more words at least one of
 * which Tailwind compiles (a class list kept in a local), and ANY string that is
 * one colour class of the `<root>-<name>` shape (`text-warm`, `border-warn/60`)
 * wherever it stands: a table's value whatever the table is called (`TONE_TEXT`,
 * `DOT`), a branch of a ternary kept in a local (`const frame = open ?
 * "border-warn/60" : ...`), a template's part. That last rule was added
 * 2026-09-27, when a dead class in each of those three places passed. A lone
 * string is left alone only where it is plainly a value and not a class: in a
 * type, compared with `===`, a `case`, a JSX attribute other than a class, a
 * property that names a thing (`kind`, `id`, `key`, `stage`, ...), or a module
 * name. A lone dead class in a ternary inside a className (`legibility.level
 * === "lost" ? "text-warn" : ...`, the Still case) was always read.
 *
 * WHAT IS A COLOUR CLASS
 *
 * A candidate whose utility root takes a colour: text, bg, border (and its
 * sides), ring, ring-offset, outline, divide, from, via, to, fill, stroke,
 * accent, caret, decoration, placeholder, shadow, inset-shadow, inset-ring.
 * `text-xs` and `border-2` share those roots and compile, so they pass; only a
 * candidate that compiles to nothing is reported.
 *
 * Signal Lab is scanned too: a dead colour is dead wherever it is.
 */

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const ts = require("typescript");

/** Where classes live. `lib/` holds none (checked 2026-09-27) and is prose-heavy, so reading it would only add ids. */
const SCANNED_DIRECTORIES = ["components", "app"];

/** Functions whose arguments are classes. */
const CLASS_FUNCTIONS = new Set(["cn", "clsx", "cx", "classNames", "twMerge", "twJoin", "buttonClass", "chipClass", "cva"]);

/** A local or property whose name says it holds classes (`STATUS_TONE`, `PANEL_SURFACE`, `buttonClass`, `rowClasses`). */
const CLASS_TABLE_NAME = /(class(es|name)?|tone|tones|surface|variant|variants|size|sizes|wash|recipe|chip|ink|hue)$/i;

/** The utility roots that take a colour. */
const COLOUR_ROOT = /^(text|bg|border(?:-[xytrblse])?|ring|ring-offset|outline|divide|from|via|to|fill|stroke|accent|caret|decoration|placeholder|shadow|inset-shadow|inset-ring)-/;

/** One colour class of the shape the compiler takes: a root, a name, an optional opacity (`text-warm`, `bg-warn/10`). */
const LONE_COLOUR = new RegExp(`${COLOUR_ROOT.source}[a-z][\\w-]*(?:/[\\w.]+)?$`);

/** A property whose string names a thing rather than styling it (`kind: "from-sketch"`). */
const ID_PROPERTY = /^(kind|type|id|key|name|label|title|role|mode|stage|status|lane|source|origin|method|action|phase|slot|href|src|path|url|code|value)$/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(tsx|ts)$/.test(name) && !name.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

/** The files a tree holds classes in (`root` is the tree: this repo, or another given to the command with --tree). */
export function tokenFiles(root = ROOT) {
  return SCANNED_DIRECTORIES.flatMap((dir) => (existsSync(path.join(root, dir)) ? walk(path.join(root, dir)) : [])).map((file) => path.relative(root, file)).sort();
}

/** The utility part of a candidate: variants (`hover:`, `lg:`, `group-hover:`), `!` and a leading `-` removed. */
function utilityOf(candidate) {
  let depth = 0;
  let start = 0;
  for (let index = 0; index < candidate.length; index += 1) {
    const char = candidate[index];
    if (char === "[" || char === "(") depth += 1;
    else if (char === "]" || char === ")") depth -= 1;
    else if (char === ":" && depth === 0) start = index + 1;
  }
  return candidate.slice(start).replace(/^!|!$/g, "").replace(/^-/, "");
}

function nameOf(node) {
  if (!node) return "";
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) return node.text;
  if (ts.isStringLiteral(node) || ts.isNumericLiteral(node)) return node.text;
  return "";
}

/** Is this string used as classes, by where it sits? */
function inClassContext(node) {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isJsxAttribute(at)) return /^(className|class)$/.test(nameOf(at.name));
    if (ts.isCallExpression(at)) {
      const callee = at.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
      if (CLASS_FUNCTIONS.has(name)) return true;
    }
    if ((ts.isVariableDeclaration(at) || ts.isPropertyAssignment(at) || ts.isPropertyDeclaration(at)) && CLASS_TABLE_NAME.test(nameOf(at.name))) return true;
    if (ts.isFunctionLike(at) || ts.isSourceFile(at)) return false;
  }
  return false;
}

/**
 * Is this lone string plainly a value, not a class, by where it stands: in a type, compared (`===`, `case`), a JSX
 * attribute other than a class, the name of a property or the value of one that names a thing, or a module's name.
 */
function plainlyValue(node) {
  const parent = node.parent;
  if (!parent) return false;
  for (let at = parent; at && !ts.isSourceFile(at); at = at.parent) if (ts.isTypeNode(at)) return true;
  if (ts.isBinaryExpression(parent) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(parent.operatorToken.kind)) return true;
  if (ts.isCaseClause(parent)) return true;
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isExternalModuleReference(parent)) return true;
  if ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent)) && parent.name === node) return true;
  if (ts.isPropertyAssignment(parent) && ID_PROPERTY.test(nameOf(parent.name))) return true;
  if (ts.isElementAccessExpression(parent) && parent.argumentExpression === node) return true;
  for (let at = parent; at && !ts.isSourceFile(at); at = at.parent) {
    if (ts.isJsxAttribute(at)) return !/(^|[a-z])(className|class|Class|Classes)$/.test(nameOf(at.name));
    if (ts.isJsxElement(at) || ts.isJsxSelfClosingElement(at) || ts.isStatement(at)) break;
  }
  return false;
}

function stringsOf(file, source) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const add = (node, text) => found.push({ text, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, classy: inClassContext(node), value: plainlyValue(node) });
  const visit = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) add(node, node.text);
    else if (ts.isTemplateExpression(node)) {
      add(node.head, node.head.text);
      for (const span of node.templateSpans) add(span.literal, span.literal.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

let designSystemPromise = null;
async function designSystem(root) {
  if (!designSystemPromise) {
    designSystemPromise = (async () => {
      const { __unstable__loadDesignSystem } = await import(pathToFileURL(path.join(root, "node_modules/@tailwindcss/node/dist/index.mjs")).href);
      return __unstable__loadDesignSystem(readFileSync(path.join(root, "app/globals.css"), "utf8"), { base: root });
    })();
  }
  return designSystemPromise;
}

/**
 * Every colour class that compiles to nothing, with where it is.
 * `sources` (optional) replaces the files on disk: `{ "components/x.tsx": "source" }`, for tests.
 *
 * @returns {Promise<{file: string, line: number, candidate: string}[]>}
 */
export async function scanTailwindTokens({ root = ROOT, tree = root, sources } = {}) {
  const ds = await designSystem(root);
  const files = sources ? Object.keys(sources).sort() : tokenFiles(tree);
  const sites = [];
  const compiles = new Map();
  const check = (candidates) => {
    const fresh = candidates.filter((candidate) => !compiles.has(candidate));
    if (fresh.length === 0) return;
    ds.candidatesToCss(fresh).forEach((css, index) => compiles.set(fresh[index], Boolean(css)));
  };
  for (const file of files) {
    const source = sources ? sources[file] : readFileSync(path.join(tree, file), "utf8");
    for (const { text, line, classy, value } of stringsOf(file, source)) {
      const words = text.split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;
      check(words);
      /* Outside a class context, a string is read as classes when it looks like a list of them, or is one colour class
         of the compiler's shape standing anywhere but where a string is plainly a value. */
      const lone = words.length === 1 && LONE_COLOUR.test(utilityOf(words[0])) && !value;
      if (!classy && !lone && !(words.length >= 2 && words.some((word) => compiles.get(word)))) continue;
      for (const word of words) {
        if (!COLOUR_ROOT.test(utilityOf(word)) || compiles.get(word)) continue;
        sites.push({ file, line, candidate: word });
      }
    }
  }
  return sites;
}

/** The colour a dead class asks for, said as the token the theme would need (`text-warn/40` -> `--color-warn`). */
export function missingToken(candidate) {
  const utility = utilityOf(candidate).replace(/\/[^/]+$/, "");
  const value = utility.replace(COLOUR_ROOT, "");
  return value.startsWith("[") || value.startsWith("(") ? value : `--color-${value}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  /* `--tree <dir>` scans another tree's components/ and app/ against this repo's theme (the gate's own test uses it). */
  const at = process.argv.indexOf("--tree");
  const tree = at > 0 && process.argv[at + 1] ? path.resolve(process.argv[at + 1]) : ROOT;
  const sites = await scanTailwindTokens({ tree });
  if (sites.length > 0) {
    for (const site of sites) console.error(`  ${site.file}:${site.line} ${site.candidate}  (the theme has no ${missingToken(site.candidate)})`);
    console.error(`\n${sites.length} colour class(es) compile to nothing: use a colour app/globals.css defines (warm, danger, good, accent, muted, line, ...).`);
    process.exit(1);
  }
  console.log(`Every colour class in ${tokenFiles(tree).length} component and app files compiles to a theme colour.`);
}
