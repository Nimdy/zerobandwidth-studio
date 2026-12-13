import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * THE TWO WORKING-TREE SCANNERS MUST NOT SKIP A DIRECTORY BY NAME AT DEPTH.
 *
 * Found 2026-08-27. Both walkers applied one skip list at EVERY level, and one
 * of its entries is "build". So `app/api/projects/[projectId]/storyboard-board/build/`
 * -- an ordinary route segment named after what it does -- was never walked.
 *
 * On `scan-comfy-submitters` that is a hole in the GPU CLOSED SET: a file
 * calling queuePrompt from any directory named build, dist or coverage was
 * invisible and the guard stayed green. AGENTS.md calls an unledgered prompt
 * "the action that can take the machine down".
 *
 * It is the same class of defect as the `git ls-files` version already recorded
 * in both files' headers, which is why the fix belongs beside that comment and
 * why this test exists: a guard that can be evaded by where a file sits is not
 * a closed set.
 */
const ROOT = process.cwd();
const SCANNERS = ["scan-module-reachability", "scan-comfy-submitters"];

test("the working-tree walkers skip build artifacts at the ROOT, not at every depth", () => {
  for (const scanner of SCANNERS) {
    const source = readFileSync(path.join(ROOT, "scripts", `${scanner}.mjs`), "utf8");
    /*
     * Asserting what MUST BE PRESENT rather than what must be absent, per
     * AGENTS.md rule 8: a `doesNotMatch` on the old list would be satisfied by
     * any rewording, including one that reintroduced the behaviour.
     */
    assert.match(
      source,
      /ROOT_ONLY_SKIP/,
      `${scanner} must separate root-only artifacts from always-skipped ones`,
    );
    assert.match(
      source,
      /dir === ROOT && ROOT_ONLY_SKIP\.has\(entry\.name\)/,
      `${scanner} must apply the root-only list only at the root`,
    );
    assert.match(
      source,
      /ALWAYS_SKIP = new Set\(\["node_modules", "\.git"\]\)/,
      `${scanner} must still skip node_modules and .git at any depth`,
    );
  }
});

test("a real route under a directory named build is actually walked", () => {
  /*
   * The concrete case that exposed it. Asserted against the REAL file rather
   * than a fixture, because the defect was invisible precisely when the file
   * looked ordinary.
   */
  const route = "app/api/projects/[projectId]/storyboard-board/build/route.ts";
  assert.ok(
    readFileSync(path.join(ROOT, route), "utf8").includes("storyboard-build-server"),
    "this test is meaningless if the route stops importing the module it proves reachable",
  );
});
