/**
 * Enumerate JSX action/input/disclosure sites across non-Signal UI surfaces.
 *
 * WHY A SCANNER AND NOT A HAND-WRITTEN LIST
 *
 * "Every toggle actually does something" is a claim that rots the instant
 * someone adds a toggle. A hand-written inventory is a snapshot of the day it
 * was written; this walks the source, so a control added tomorrow shows up
 * tomorrow. The registry it feeds (tests/live/control-registry.mjs) then has to
 * classify each one — LIVE, LOCAL, PAUSED or DEAD — and the completeness test
 * fails on anything unclassified. Adding a control therefore forces the question
 * "what does this actually do?" rather than leaving it to be discovered by a
 * producer clicking a button that goes nowhere.
 *
 * WHAT COUNTS AS A CONTROL
 *
 * Anything a producer can operate: JSX click, edit, keyboard, pointer, mouse,
 * touch, drag, focus, wheel and disclosure interaction handlers, plus
 * <input>, <select>, <textarea> and native
 * disclosure <summary> elements (including matching component tags). Sites on
 * the same source line share one registry entry; a multiline input may also
 * have a separate event-attribute entry. JSX syntax excludes declarations,
 * strings and comments before the position-independent line keys are made.
 * Keyboard-only and pointer-only interactions are included even when they
 * have no click equivalent. Media lifecycle callbacks and href-only links
 * are not interaction-handler sites.
 * Navigation and native media controls have separate route/browser evidence.
 *
 * THE KEY IS CONTENT, NOT POSITION
 *
 * `file:line` was the obvious key and the wrong one: inserting a line above a
 * control would invalidate every entry below it, so the registry would fail on
 * edits that changed no control at all, and the habit of bulk-refreshing it to
 * clear the noise would defeat the point. The key is instead
 * `file#sha1(normalised snippet)` — whitespace-collapsed, so reformatting is
 * free, and position-independent, so moving a control keeps its classification.
 * Editing what a control DOES changes the snippet and forces re-classification,
 * which is the moment you want the question asked again. `line` is carried
 * alongside for navigation only, and is never compared.
 */

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Every non-Signal screen is now in scope, including inline app-page controls.
 * Discover files from disk, so a new or untracked library/tool component cannot
 * silently escape by missing a manually maintained producer allow-list.
 * Signal Lab is the owner's explicit exclusion; shared shell components remain
 * in scope even when the Signal page also uses them.
 */
export function discoverControlFiles(root = ROOT) {
  return ["components", "app"].flatMap((directory) => {
    const absolute = path.join(root, directory);
    return existsSync(absolute) ? walk(absolute, [], root) : [];
  }).filter((file) => !file.startsWith("components/signal/") && !file.startsWith("app/signal/")).sort();
}

// Compatibility export for registry consumers; scanControls re-discovers on
// each call so files created after this module was imported are included too.
export const SCANNED_FILES = discoverControlFiles();

const INTERACTION_HANDLER = /^on(?:Click|DoubleClick|AuxClick|ContextMenu|Change|Input|BeforeInput|Submit|Reset|Key(?:Down|Up|Press)|Pointer(?:Down|Up|Move|Cancel|Enter|Leave|Over|Out)|Mouse(?:Down|Up|Move|Enter|Leave|Over|Out)|Touch(?:Start|End|Move|Cancel)|Drag(?:Start|End|Enter|Leave|Over)?|Drop|Wheel|Focus|Blur|Toggle|Scroll)(?:Capture)?$/;

/**
 * BLANK BLOCK COMMENTS BEFORE ANYTHING IS MATCHED.
 *
 * The per-line filter in `scanControls` skips a line that STARTS with // or *,
 * which covers most comments and none of the dangerous ones. A JSX comment wraps
 * prose beginning with an ordinary word, so a sentence explaining why a control
 * used to be a <Select> was itself scanned AS a <Select>: a phantom control
 * whose line number pointed into a paragraph. AGENTS.md names this exact
 * failure -- source-text scanners read prose as code -- and says the fix is the
 * scanner, never rewording the comment to dodge the matcher.
 *
 * Content becomes spaces rather than disappearing, so every reported line number
 * still points at the line it came from.
 *
 * A COMMENT MUST OPEN ITS OWN LINE, optionally behind a JSX brace. A bare search
 * for the two characters is wrong and was measured wrong here: `accept="audio/*"`
 * opened a comment that ran to the next `*/` and swallowed the real file input
 * three lines below it, so a live control silently left the closed set. Every
 * block comment in this codebase starts a line as `/*`, `/**` or `{/*`, and an
 * inline one that is missed stays scannable -- which is the safe direction.
 */
export function stripBlockComments(source) {
  return source.replace(
    /^[ \t]*\{?\/\*[\s\S]*?\*\/\}?/gm,
    (block) => block.replace(/[^\n]/g, " "),
  );
}

export function scanControls(files, root = ROOT) {
  const controls = [];
  for (const rel of files ?? discoverControlFiles(root)) {
    const abs = path.join(root, rel);
    let source;
    try {
      source = readFileSync(abs, "utf8");
    } catch {
      // A scanned file that no longer exists is itself a finding: the registry
      // will still reference it, and the completeness test will say so.
      controls.push({ file: rel, line: 0, kind: "missing-file", snippet: "" });
      continue;
    }
    const lines = stripBlockComments(source).split("\n");
    const syntax = ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const matchedLines = new Map();
    function match(node) {
      let kind;
      if (ts.isJsxAttribute(node) && INTERACTION_HANDLER.test(node.name.getText(syntax))) kind = "handler";
      else if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
        && /^(input|select|textarea|summary)$/i.test(node.tagName.getText(syntax))) kind = "element";
      if (kind) {
        const line = syntax.getLineAndCharacterOfPosition(node.getStart(syntax)).line;
        if (kind === "handler" || !matchedLines.has(line)) matchedLines.set(line, kind);
      }
      ts.forEachChild(node, match);
    }
    match(syntax);
    // Two controls in one file can carry identical text — a bare `<Select` opens
    // several of them. Without an occurrence index they would share a key, and
    // classifying one would silently classify the other. `nth` is 0 for the
    // first occurrence so the common (unique) case keeps a clean key.
    const seen = new Map();
    lines.forEach((text, i) => {
      const trimmed = text.trim();
      const kind = matchedLines.get(i);
      if (!kind) return;
      const snippet = trimmed.replace(/\s+/g, " ").slice(0, 160);
      const nth = seen.get(snippet) ?? 0;
      seen.set(snippet, nth + 1);
      const digest = createHash("sha1").update(snippet).digest("hex").slice(0, 12);
      controls.push({
        file: rel,
        line: i + 1,
        kind,
        snippet,
        nth,
        key: `${rel}#${digest}${nth ? `@${nth}` : ""}`,
      });
    });
  }
  return controls;
}

export const controlKey = (c) => c.key;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controls = scanControls();
  const byFile = new Map();
  for (const c of controls) byFile.set(c.file, (byFile.get(c.file) ?? 0) + 1);
  for (const [file, n] of [...byFile].sort((a, b) => b[1] - a[1])) {
    console.log(String(n).padStart(4), file);
  }
  console.log(String(controls.length).padStart(4), "TOTAL");
  const componentFiles = allComponentFiles();
  const discovered = discoverControlFiles();
  const componentCount = discovered.filter((file) => file.startsWith("components/")).length;
  const appCount = discovered.filter((file) => file.startsWith("app/")).length;
  console.log(
    `\n${componentCount} of ${componentFiles.length} component files plus ${appCount} app files scanned; `
    + `${componentFiles.length - componentCount} Signal component files excluded. `
    + "Every other screen family is included automatically.",
  );

  if (process.argv.includes("--list")) {
    for (const c of controls) console.log(`${controlKey(c)}\t${c.file}:${c.line}\t${c.snippet}`);
  }
}

function walk(dir, out = [], root = ROOT) {
  for (const entry of readdirSync(dir)) {
    const abs = path.join(dir, entry);
    if (statSync(abs).isDirectory()) walk(abs, out, root);
    else if (entry.endsWith(".tsx")) out.push(path.relative(root, abs));
  }
  return out;
}

/**
 * Every component file, for checking SCANNED_FILES has not drifted.
 *
 * HAD NO CALLER FOR ITS WHOLE LIFE. It was written to catch exactly the drift
 * it names and nothing ever asked it, so `SCANNED_FILES` was a hand-maintained
 * allow-list and a new producer-flow component was invisible to this closed set
 * until somebody remembered to add it. That is the failure AGENTS.md 8a
 * describes, occurring inside one of the five sets that exist to catch it: the
 * scanner reported 449 controls and 0 of them from a file with five, and every
 * check stayed green.
 *
 * `tests/scan-drift.test.mjs` is the caller now.
 */
export function allComponentFiles() {
  return walk(path.join(ROOT, "components")).sort();
}
