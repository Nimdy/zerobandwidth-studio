import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { missingToken, scanTailwindTokens } from "../scripts/scan-tailwind-tokens.mjs";

/**
 * A COLOUR CLASS THE THEME CANNOT DRAW IS A BUG THAT LOOKS LIKE NOTHING (2026-09-27).
 *
 * Tailwind compiles `text-warn` to no CSS at all, so the Still stage's "lost" identity
 * warning rendered uncoloured for as long as it existed, and seven other sites named
 * `warn`, `bad` or `line-soft`, none of which the theme has. The scanner asks the
 * installed Tailwind, loaded from app/globals.css, whether each colour class compiles.
 */

test("every colour class in the components and app pages compiles to a colour the theme has", async () => {
  const dead = await scanTailwindTokens();
  assert.deepEqual(dead.map((site) => `${site.file}:${site.line} ${site.candidate}`), []);
});

test("the Wave 1 dead classes are found where they were, and ids, sizes and real colours are not", async () => {
  const sources = {
    /* The Still case: a lone dead class in one branch of a ternary inside a className template. */
    "components/still.tsx": 'export const Warning = ({ level }) => <p className={`border-t px-4 text-xs ${level === "lost" ? "text-warn" : "text-muted"}`}>lost</p>;',
    /* A class table, a class helper and a list kept in a local. */
    "components/table.tsx": [
      'const STATUS_TONE = { failed: "text-bad", ok: "text-good" };',
      'const note = "rounded border border-warn/40 bg-warn/10 px-3 py-2 text-xs";',
      'export const Row = () => <div className={cn("flex border-t", "border-line-soft")} />;',
    ].join("\n"),
    /* What must pass: an id shaped like a class, sizes and widths on colour roots, variants, modifiers, arbitrary values. */
    "components/fine.tsx": [
      'const lineage = { kind: "from-sketch" };',
      'export const Fine = () => <p className="text-xs text-warm border-2 border-line/60 hover:bg-panel-2 lg:text-danger/80 bg-[#123456] text-(--color-accent) from-accent/20 to-transparent ring-1 ring-inset shadow-none">ok</p>;',
    ].join("\n"),
    /*
     * A lone colour class wherever it stands (2026-09-27): each of these passed the scanner while dead, because the
     * string was the only word and stood outside a className, a class helper or a table whose name says "tone".
     */
    "components/lone.tsx": [
      'const TONE_TEXT = { zz: "text-bad", ok: "text-good" };',
      'const DOT = { info: "bg-muted", warn: "bg-warn" };',
      'export function Row({ open, done }) { const frame = open ? "border-warn/60" : "border-line"; return <li className={`${frame} ${done ? "text-bad" : ""}`}>x</li>; }',
    ].join("\n"),
    /* What stays a value, not a class, however it is spelt: a type, a comparison, a case, a key, another attribute, a named thing. */
    "components/values.tsx": [
      'type Lineage = { kind: "from-sketch" } | { kind: "text-only" };',
      'export function pick(lineage) { if (lineage.kind === "from-sketch") return 1; switch (lineage.mode) { case "text-only": return 2; } return { stage: "to-draw", id: "bg-job" }; }',
      'export const Key = ({ id }) => <input key={`from-${id}`} aria-label="text-warn" defaultValue="bg-bad" />;',
    ].join("\n"),
  };
  const dead = await scanTailwindTokens({ sources });
  assert.deepEqual(dead.map((site) => `${site.file}:${site.line} ${site.candidate}`), [
    "components/lone.tsx:1 text-bad",
    "components/lone.tsx:2 bg-warn",
    "components/lone.tsx:3 border-warn/60",
    "components/lone.tsx:3 text-bad",
    "components/still.tsx:1 text-warn",
    "components/table.tsx:1 text-bad",
    "components/table.tsx:2 border-warn/40",
    "components/table.tsx:2 bg-warn/10",
    "components/table.tsx:3 border-line-soft",
  ]);
  assert.equal(missingToken("hover:border-warn/40"), "--color-warn");
});

test("the scanner is a gate: its command exits non-zero on a dead class and zero on this tree", () => {
  /* The tree itself is clean (the first test); the command must say so with its exit code, as the other four scanners do. */
  const out = execFileSync(process.execPath, ["scripts/scan-tailwind-tokens.mjs"], { encoding: "utf8" });
  assert.match(out, /compiles to a theme colour/);
  /* And a tree with a dead class fails the command, naming the file, the line and the colour the theme lacks. */
  const tree = mkdtempSync(path.join(os.tmpdir(), "tokens-gate-"));
  try {
    mkdirSync(path.join(tree, "components"));
    writeFileSync(path.join(tree, "components", "dead.tsx"), 'const DOT = { warn: "bg-warn" };\nexport const Dead = () => <p className="text-warn">lost</p>;\n');
    let failure = null;
    try { execFileSync(process.execPath, ["scripts/scan-tailwind-tokens.mjs", "--tree", tree], { encoding: "utf8", stdio: "pipe" }); }
    catch (error) { failure = error; }
    assert.ok(failure, "the command exits non-zero");
    assert.equal(failure.status, 1);
    assert.match(failure.stderr, /components\/dead\.tsx:1 bg-warn {2}\(the theme has no --color-warn\)/);
    assert.match(failure.stderr, /components\/dead\.tsx:2 text-warn/);
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});
