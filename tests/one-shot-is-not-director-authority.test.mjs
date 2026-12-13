/**
 * NO PRODUCTION SOURCE WRITES AN AUTOPILOT APPROVAL (2026-11-23).
 *
 * This file used to hold the one-shot lane away from the Director. On
 * 2026-09-17 a lane was added that chose a direction, made cast cards official
 * and approved the board "on the artist's behalf", and the danger it guarded
 * was the Director reaching that lane while `DIRECTOR_AUTHORITY` still read
 * advisor-only. The lane turned out to be the defect itself: nothing called
 * it, it approved boards nobody had read, and its decision log lived only in
 * the HTTP response. On the security review's decision C it was retired with
 * its route (`POST /one-shot` answers 410), its writers were deleted
 * (`one-shot-gates-server`, `one-shot-decision`), and the store's writer
 * option was narrowed to "artist" (`setStoryboardBoardApproval` refuses any
 * other `by` at run time; `tests/storyboard-board-approval.test.mjs`).
 *
 * What is held here is the rest of that rule: the value "autopilot" may only
 * be READ, by the readers of approvals written before the retirement -- the
 * record's type, the approval state, and the build panel's "approved by a
 * one-shot run" badge. A production module that writes it fails here, wherever
 * it writes it, and the readers must stay. Read with the TypeScript parser, so
 * a comment or a document naming the value is not code that writes it.
 *
 * Break-tested 2026-11-23: adding `export const X = { by: "autopilot" }` to
 * lib/projects/board-approval.ts fails the scan, naming that file and line.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();
const SCOPES = ["app", "components", "lib"];

/** The readers of approvals written by the retired lane. Each must keep reading the value. */
const READERS = [
  "lib/projects/storyboard-board-types.ts",
  "lib/projects/board-approval.ts",
  "components/storyboard/storyboard-build-panel.tsx",
];

function sources(directory) {
  const found = [];
  for (const entry of readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
    const relative = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...sources(relative));
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) found.push(relative);
  }
  return found;
}

const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

/**
 * Every "autopilot" string in a source, and whether it stands where only a reader can: a member of a type, one side
 * of an equality test, or a `case` label. Anything else -- a property value, an argument, an assignment, a return --
 * is a write.
 */
export function autopilotLiterals(source, filename = "probe.tsx") {
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, filename.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  const visit = (node) => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text === "autopilot") {
      const parent = node.parent;
      const reads = ts.isLiteralTypeNode(parent)
        || ts.isCaseClause(parent)
        || (ts.isBinaryExpression(parent) && EQUALITY.has(parent.operatorToken.kind));
      found.push({ line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, reads });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

test("the scan tells a reader from a writer, and does not read comments as code", () => {
  const shapes = (source) => autopilotLiterals(source).map((literal) => literal.reads);
  for (const writer of [
    'setStoryboardBoardApproval(projectId, true, { by: "autopilot" });',
    'const approval = { at, by: "autopilot", contentSha256 };',
    'board.approval.by = "autopilot";',
    'const by = options.by ?? "autopilot";',
    'function who() { return "autopilot"; }',
    "const by = `autopilot`;",
  ]) assert.deepEqual(shapes(writer), [false], writer);
  for (const reader of [
    'type By = "artist" | "autopilot";',
    'const label = board.approval?.by === "autopilot" ? "approved by a one-shot run" : "approved";',
    'switch (by) { case "autopilot": break; }',
  ]) assert.deepEqual(shapes(reader), [true], reader);
  assert.deepEqual(shapes('/* by: "autopilot" */\n// { by: "autopilot" }\nconst x = 1;'), [], "comments are not code");
});

test("no production source writes an autopilot approval, and its readers still read one", () => {
  const writers = [];
  const readers = new Set();
  for (const scope of SCOPES) {
    for (const file of sources(scope)) {
      const source = readFileSync(path.join(ROOT, file), "utf8");
      if (!source.includes("autopilot")) continue;
      for (const literal of autopilotLiterals(source, file)) {
        if (literal.reads) readers.add(file);
        else writers.push(`${file}:${literal.line}`);
      }
    }
  }
  assert.deepEqual(
    writers,
    [],
    "only the artist approves a board; the one-shot lane that wrote \"autopilot\" was retired on 2026-11-23",
  );
  for (const reader of READERS) {
    assert.ok(readers.has(reader), `${reader} must keep reading approvals written before the retirement`);
  }
});
