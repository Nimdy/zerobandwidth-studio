/**
 * Find library modules that no production code imports.
 *
 * WHY THIS EXISTS
 *
 * The recurring defect in this codebase was never bad code — it was DISCONNECTED
 * code. In one working session, six capabilities turned out to be fully built,
 * often unit-tested, and reachable by nothing: the LTX chain planner, the
 * Director's anti-invention guardrail, the shot negative-prompt editor, the
 * continue-from-last-frame lane, a character qualification resolver, and a
 * Character Shots UI whose api-client functions only called each other.
 *
 * Each was found by accident, months late, usually by a producer hitting a wall.
 * A grep would have found every one of them in a second.
 *
 * So this is the module-level twin of `scan-ui-controls.mjs`. That one closed the
 * loop on UI controls — 259 of them, every one classified. This closes it on
 * `lib/`: a module with no production importer must be explicitly classified, and
 * the build fails until it is. The point is not to forbid unimported code — some
 * is legitimately fenced, some is genuinely test-only — but to make the state a
 * DECISION rather than an accident nobody noticed.
 *
 * WHAT COUNTS AS AN IMPORTER
 *
 * Any non-test source file that mentions the module's basename inside quotes or
 * after a path separator. That is deliberately loose: a false importer makes this
 * scanner quieter, and a scanner that cries wolf gets bulk-suppressed, which is
 * how a guard rail dies. Route files count as production even though Next.js
 * routes them by filesystem rather than by import.
 */

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/*
 * WORKING TREE, NOT THE INDEX. Changed 2026-08-23.
 *
 * This enumerated with `git ls-files`, so an UNTRACKED module was invisible: a
 * new lib/ file with no importer did not register as an orphan, and would only
 * start being checked once someone staged it. The dangerous window is before
 * that, while the file is still scratch.
 *
 * The same defect was proven on scan-comfy-submitters, where it was worse -- an
 * untracked file could call queuePrompt with no guardian and the GPU closed set
 * stayed green.
 */

/** Every source file in the working tree, index or not. */
/*
 * SKIPPED AT THE ROOT ONLY, except the two that are real at any depth.
 *
 * Found 2026-08-27: the skip list was applied at EVERY depth, and one of its
 * entries is "build". So `app/api/projects/[projectId]/storyboard-board/build/`
 * -- an ordinary route segment named after what it does -- was never walked, and
 * nothing inside it was scanned at all.
 *
 * On THIS scanner that is a hole in the GPU closed set: a file calling
 * queuePrompt from any directory named build, dist or coverage was invisible,
 * and the guard stayed green. It is the same class of defect as the
 * git-ls-files version recorded above, which this scanner was changed to fix --
 * a guard that can be evaded by where a file happens to sit.
 *
 * `node_modules` and `.git` stay skipped everywhere, because nested ones are
 * genuinely build artifacts wherever they appear. The rest are root artifacts
 * of THIS project and are only meaningful at the root.
 */
const ROOT_ONLY_SKIP = new Set([".next", "dist", "build", "coverage"]);
const ALWAYS_SKIP = new Set(["node_modules", ".git"]);

function walkSourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (ALWAYS_SKIP.has(entry.name)) continue;
    if (dir === ROOT && ROOT_ONLY_SKIP.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSourceFiles(abs, out);
    else out.push(path.relative(ROOT, abs));
  }
  return out;
}

export function scanModuleReachability() {
  const tracked = walkSourceFiles(ROOT);

  const modules = tracked.filter(
    (f) => f.startsWith("lib/") && f.endsWith(".ts") && !f.endsWith(".d.ts"),
  );
  const sources = tracked.filter((f) => /\.(ts|tsx|mjs)$/.test(f));

  // Comments are blanked before matching. The stem needle is deliberately loose,
  // so a module MENTIONED in prose counted as imported — a false importer, which
  // this file's own header names as how a guard rail dies. Stripping makes the
  // scan strictly more precise: it can only remove false importers, never add
  // them, so the guard gets louder rather than quieter.
  const stripComments = (source) =>
    source
      .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
      .split("\n")
      .map((line) => line.replace(/\/\/.*$/, ""))
      .join("\n");

  const blobs = new Map();
  for (const file of sources) {
    try {
      blobs.set(file, stripComments(readFileSync(path.join(ROOT, file), "utf8")));
    } catch {
      /* a file listed but unreadable is not evidence of anything */
    }
  }

  const results = [];
  for (const file of modules) {
    const stem = path.basename(file, ".ts");
    // An import may name the module with its source extension: Node's type stripping requires `"./x.ts"` (the
    // Riemann modules and their offline CLI are written that way). Without this, a genuinely imported module read as
    // an orphan (2026-12-01). The extension list is closed; prose mentions are still excluded by comment stripping.
    const needle = new RegExp(`["'/]${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\.(?:ts|tsx|mjs|js))?["']`);
    let production = 0;
    let tests = 0;
    for (const [other, body] of blobs) {
      if (other === file) continue;
      if (!needle.test(body)) continue;
      if (other.startsWith("tests/")) tests += 1;
      else production += 1;
    }
    if (production === 0) {
      results.push({
        file,
        lines: (blobs.get(file) ?? "").split("\n").length,
        tests,
      });
    }
  }
  return results.sort((a, b) => b.lines - a.lines);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const orphans = scanModuleReachability();
  const total = orphans.reduce((n, o) => n + o.lines, 0);
  console.log(`${orphans.length} lib module(s) with no production importer — ${total} lines\n`);
  for (const o of orphans) {
    console.log(`  ${String(o.lines).padStart(5)}  ${o.file}   tests=${o.tests}`);
  }
}
