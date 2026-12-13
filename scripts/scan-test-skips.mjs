/**
 * Every place a test can decide, at runtime, not to run.
 *
 * WHY
 *
 * `npm test` reported "2211 tests, 0 fail" while 48 of them never executed. The
 * twelve files covering the Ingredients canary candidate record, preparation,
 * payload contract and admission were all calling `t.skip(...)` because their
 * pinned source images had been archived by a recovery-baseline reset months
 * earlier. Nothing was broken and nothing said so: a skipped test and a passing
 * test are indistinguishable in the summary line, and the only number anyone
 * reads went UP when the fixtures disappeared, because skips leave the fail
 * count at zero.
 *
 * That is the same disease as an unreachable UI control or a library module no
 * production code imports — work that looks done and is doing nothing — and it
 * is the one the other three closed sets do not cover. `scan-ui-controls`
 * closed the loop for controls, `scan-module-reachability` for modules, and
 * `scan-comfy-submitters` for GPU submitters. This closes it for tests that
 * quietly opt out.
 *
 * A conditional skip is not banned. It is required to be DECLARED, and a skip
 * that waits on machine-local evidence is required to name the fixture it waits
 * for — so the guard can check that fixture is actually there and fail loudly
 * with a restore path when it is not.
 */

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The runner's own skip forms. `t.skip(...)`, `test.skip(...)`, `it.skip(...)`
 * and `describe.skip(...)` all end a test without failing it.
 */
const RUNNER_SKIP = /\b(?:t|test|it|describe|suite)\.skip\s*\(/;

/**
 * The options form: `test("name", { skip: reason }, fn)`. Anchored to a brace or
 * comma so an unrelated option that merely starts with "skip" — `skipMaster` in
 * the Signal renderer tests is the live example — is not mistaken for one.
 */
const OPTION_SKIP = /[{,]\s*skip\s*:/;

/**
 * A skip written about in prose is not a skip. This file's own header describes
 * `t.skip(...)` in a block comment and was the first false positive the guard
 * produced against itself — so block comments are blanked across lines, keeping
 * the newlines so reported line numbers stay true.
 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n");
}

/**
 * `form` is "call" rather than "runner" on purpose: `scan-module-reachability`
 * matches importers by BASENAME STEM with a deliberately loose
 * /["'/]stem["']/, so the literal "runner" here reads as an import of
 * `lib/training/runner.ts` and makes a FENCED module look reachable. Renaming a
 * field of mine is the right fix; loosening that guard to accommodate it is not.
 *
 * @returns {{file: string, line: number, form: "call" | "option", reason: string}[]}
 */
export function scanTestSkips() {
  // Tracked AND untracked-but-not-ignored, because `npm test` globs
  // `tests/*.test.mjs` off the filesystem and does not consult git. A brand new
  // test file's skips are real skips in the report the moment it is written, so
  // the guard has to see it before it is committed — otherwise the one moment
  // the classification matters most is the one moment it is blind.
  const listed = (args) =>
    execFileSync("git", args, { cwd: ROOT, encoding: "utf8" })
      .split("\n")
      .filter((f) => f.endsWith(".test.mjs"));
  const files = [...new Set([
    ...listed(["ls-files", "tests"]),
    ...listed(["ls-files", "--others", "--exclude-standard", "tests"]),
  ])].sort();

  const found = [];
  for (const file of files) {
    const source = stripComments(readFileSync(path.join(ROOT, file), "utf8"));
    source.split("\n").forEach((line, index) => {
      const runner = RUNNER_SKIP.test(line);
      const option = !runner && OPTION_SKIP.test(line);
      if (!runner && !option) return;
      // The skip's own message is the best available statement of its cause;
      // the guard requires it to be present and specific.
      const quoted = /["'`]([^"'`]+)["'`]/.exec(line);
      found.push({
        file,
        line: index + 1,
        form: runner ? "call" : "option",
        reason: quoted?.[1]?.trim() ?? "",
      });
    });
  }
  return found;
}

/** The distinct test files that can skip, which is what the guard classifies. */
export function scanSkippingTestFiles() {
  return [...new Set(scanTestSkips().map((skip) => skip.file))].sort();
}

/**
 * Test files that declare NO test at all — the ultimate runtime opt-out.
 *
 * `tests/project-store.test.mjs` sat at 0 bytes from 2026-08-16 until a mutation
 * audit found it on 2026-08-23. It is named after `lib/projects/store.ts`, which
 * is 3,952 lines, so its existence implied coverage of one of the largest
 * modules in the tree.
 *
 * The part that makes this belong in THIS scanner rather than a lint rule: node
 * reports an empty test file as `# tests 1 # pass 1`. It does not contribute
 * nothing — it contributes a PASSING test to the number everyone reads. That is
 * precisely the disease this file was written for: "a skipped test and a passing
 * test are indistinguishable in the summary line, and the only number anyone
 * reads went UP".
 *
 * A file with no `test(` is either unfinished work that should not be committed,
 * or a deleted suite whose file was left behind. Both are worth a failure.
 */
export function scanEmptyTestFiles() {
  const listed = (args) =>
    execFileSync("git", args, { cwd: ROOT, encoding: "utf8" })
      .split("\n")
      .filter((f) => f.endsWith(".test.mjs"));
  const files = [...new Set([
    ...listed(["ls-files", "tests"]),
    ...listed(["ls-files", "--others", "--exclude-standard", "tests"]),
  ])].sort();

  /*
   * `it` and `describe` count. A first cut looked only for `test(` and flagged
   * three healthy files -- shot-reorder, brain-prompts and
   * motion-direction-contract all use node:test's describe/it form. A guard that
   * reports working files gets switched off, and then it protects nothing.
   */
  const DECLARES = /^\s*(?:await\s+)?(?:test|it|describe)\s*[.(]/m;
  return files.filter((file) => {
    const source = stripComments(readFileSync(path.join(ROOT, file), "utf8"));
    return !DECLARES.test(source);
  });
}

/*
 * A REAL ENTRYPOINT, for the same reason as scan-ui-api-calls: AGENTS.md tells
 * you to run this, and it only defined functions, so it exited 0 whatever the
 * tree looked like.
 */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const skips = scanTestSkips();
  const skipping = scanSkippingTestFiles();
  const empty = scanEmptyTestFiles();
  const failures = [
    ...skips.map((entry) => `  skip: ${typeof entry === "string" ? entry : JSON.stringify(entry)}`),
    ...skipping.map((file) => `  skipping file: ${file}`),
    ...empty.map((file) => `  declares no test: ${file}`),
  ];
  if (failures.length > 0) {
    for (const line of failures) console.error(line);
    console.error(`\n${failures.length} silently skipped or empty test(s).`);
    process.exit(1);
  }
  console.log("No skipped tests, and every test file declares at least one.");
}
