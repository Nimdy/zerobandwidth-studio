/**
 * THE GPU WORKER NEVER IMPORTS THE VISUALIZE TAB'S CODE (review, 2026-09-27).
 *
 * In development the GPU worker's revision is bound to its BUILT DEPENDENCY
 * CLOSURE, and changed code in that closure bumps the generation and
 * supersedes the running loop (lib/projects/gpu-worker-host.ts). The Lab
 * flight recorder starts with the worker (lib/projects/render-job-server.ts
 * onStart), so every module it imports is part of the worker. When the
 * recorder imported `lib/lab/viz/flight-events`, an edit to a UI directory
 * that parallel UI work owns could supersede a render mid-run, and the
 * directory's name gave no warning.
 *
 * This walks the worker's static import graph from render-job-server (value
 * imports, re-exports, dynamic `import()` and `require()`; type-only imports
 * are erased by the build and are not followed) and fails if it reaches
 * lib/lab/viz or components/. It names the chain that got there.
 *
 * Break-tested 2026-09-27: adding one value import of
 * "@/lib/lab/viz/flight-events" to lib/lab/lab-flight-recorder-server.ts fails
 * it with the chain render-job-server -> lab-flight-recorder-server ->
 * lib/lab/viz/flight-events.ts (the shape of the defect before the move).
 *
 * FILM MODE THE SAME WAY (review, 2026-09-27). The settlement checkpoint
 * (lib/receipts/ltx-reference.ts) must know the Soundtrack's and the Arrival
 * Map's receipt event keys, and it imported the first from
 * lib/film/soundtrack-model.ts, Film mode's whole view model, so an edit to
 * the verdict wording could supersede a render. The worker may reach lib/film
 * only through a `*-event.ts` leaf that imports nothing. Break-tested: the
 * checkpoint's import put back on soundtrack-model fails the second test with
 * render-job-server -> ltx-reference -> lib/film/soundtrack-model.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();
const WORKER_ENTRY = "lib/projects/render-job-server.ts";

function resolveSpecifier(specifier, from) {
  let base;
  if (specifier.startsWith("@/")) base = path.join(ROOT, specifier.slice(2));
  else if (specifier.startsWith(".")) base = path.resolve(path.dirname(from), specifier);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.js`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** The module specifiers a file imports at run time. */
export function runtimeImports(source, filename) {
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, filename.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : null;
      const typeOnly = Boolean(clause && (clause.isTypeOnly || (!clause.name && named && named.length > 0 && named.every((element) => element.isTypeOnly))));
      if (!typeOnly) found.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && !node.isTypeOnly) {
      found.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      found.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function closure(entry) {
  const start = path.join(ROOT, entry);
  const parent = new Map([[start, null]]);
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.shift();
    for (const specifier of runtimeImports(readFileSync(file, "utf8"), file)) {
      const resolved = resolveSpecifier(specifier, file);
      if (resolved && !parent.has(resolved)) {
        parent.set(resolved, file);
        queue.push(resolved);
      }
    }
  }
  return parent;
}

function chainTo(parent, file) {
  const chain = [];
  for (let at = file; at; at = parent.get(at)) chain.unshift(path.relative(ROOT, at));
  return chain.join(" -> ");
}

test("the GPU worker's import graph never reaches lib/lab/viz or a component", () => {
  const parent = closure(WORKER_ENTRY);
  const recorder = path.join(ROOT, "lib/lab/lab-flight-recorder-server.ts");
  assert.ok(parent.has(recorder), "the walk is real: it reaches the flight recorder the worker starts");
  assert.ok(parent.has(path.join(ROOT, "lib/lab/lab-flight-events.ts")), "and the event module the recorder writes with");
  const offenders = [...parent.keys()]
    .filter((file) => /[\\/]lib[\\/]lab[\\/]viz[\\/]|[\\/]components[\\/]/.test(file))
    .map((file) => chainTo(parent, file));
  assert.deepEqual(offenders, [], "an edit to these would supersede a running render in development");
});

test("the GPU worker reaches Film mode only through its receipt-event leaves, which import nothing", () => {
  const parent = closure(WORKER_ENTRY);
  const film = [...parent.keys()].filter((file) => /[\\/]lib[\\/]film[\\/]/.test(file));
  for (const leaf of ["lib/film/soundtrack-event.ts", "lib/film/arrival-event.ts"]) {
    assert.ok(parent.has(path.join(ROOT, leaf)), `the walk is real: the settlement checkpoint reads ${leaf}`);
  }
  const offenders = film.filter((file) => !/-event\.ts$/.test(file)).map((file) => chainTo(parent, file));
  assert.deepEqual(offenders, [], "Film mode's models are UI code: an edit to one would supersede a running render in development");
  for (const leaf of film) {
    assert.deepEqual(runtimeImports(readFileSync(leaf, "utf8"), leaf), [], `${path.relative(ROOT, leaf)} is a leaf: it imports nothing`);
  }
});

test("the walker follows value imports and skips the ones the build erases", () => {
  const found = runtimeImports([
    'import type { A } from "@/lib/lab/viz/a";',
    'import { type B } from "@/lib/lab/viz/b";',
    'import { c } from "@/lib/lab/viz/c";',
    'export { d } from "./d";',
    'export type { E } from "./e";',
    'const f = await import("@/lib/lab/viz/f");',
  ].join("\n"), "probe.ts");
  assert.deepEqual(found, ["@/lib/lab/viz/c", "./d", "@/lib/lab/viz/f"]);
});
