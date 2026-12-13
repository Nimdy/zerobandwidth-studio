/**
 * Every disconnected library module is a decision, not an accident.
 *
 * Six capabilities in this codebase turned out to be fully built, often
 * unit-tested, and reachable by nothing — found months late, usually by a
 * producer hitting a wall. This is the guard that makes the seventh impossible
 * to add quietly: a `lib/` module with no production importer must appear below
 * with a reason, or the build fails.
 *
 * It deliberately does NOT forbid unimported code. Some is fenced behind a
 * public-alpha gate and must survive intact; some is genuinely a test fixture.
 * Both are fine. What is not fine is nobody knowing which.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { scanModuleReachability } from "../scripts/scan-module-reachability.mjs";

/**
 * @type {Record<string, { state: "FENCED" | "TEST-ONLY" | "ORPHAN", why: string }>}
 *
 * FENCED    — a paused capability's implementation. Deleting it would make the
 *             feature un-restorable, so it stays. Name the gate.
 * TEST-ONLY — superseded by a generic path; only its tests still reach it.
 *             These are removable once their tests are repointed (#70).
 * ORPHAN    — reaches nothing and nothing needs it. A bug: fix or delete.
 */
export const DISCONNECTED = {
  "lib/forensics/oracle-reconciliation-history.ts": {
    state: "FENCED",
    why: "Prospective oracle child-history contract, exercised only in isolated tests under the assessment-only supplement. The refuseOracleReconciliationPublication gate unconditionally rejects HTTP publication with 403; production admission/worker integration has no authorization. Wire this phase check through the existing worker only in a separately approved continuation milestone, with the original scientific Service authority unchanged.",
  },
  "lib/qualification/character-managed-reference-qualification.ts": {
    state: "ORPHAN",
    why: "Computes exact-scope qualification facts for character managed references. Its sibling project-keyframe-conditioned-qualification-facts.ts HAS two production importers; this one has none, and no character route surfaces qualification — and both feature matrices say so (corrected 2026-12-12 from 'Active with exact-scope qualification'). Unwired. Wire it or keep the matrices saying so; do not delete silently.",
  },
  "lib/projects/character-headshot-review.ts": {
    state: "TEST-ONLY",
    why: "Per-view wrapper over the generic character-managed-reference-review. Production calls the generic module with the recipe passed in. Removable once its two tests are repointed — #70 step 3.",
  },
  "lib/projects/character-side-profile-review.ts": {
    state: "TEST-ONLY",
    why: "The side-profile twin of the above. Three tests reach it; production does not.",
  },
  "lib/projects/character-headshot-adoption-store.ts": {
    state: "TEST-ONLY",
    why: "Self-described 'Concrete Headshot Adapter'. Contains no SQL of its own — it pre-binds CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE onto the generic adoption store, which is what production actually calls.",
  },
  "lib/projects/character-side-profile-adoption-store.ts": {
    state: "TEST-ONLY",
    why: "The side-profile twin of the above, same shape and same reason.",
  },
  "lib/projects/character-headshot-workflow-package-server.ts": {
    state: "TEST-ONLY",
    why: "34-line per-view binding over the generic managed-reference workflow package server.",
  },
};

test("every disconnected lib module is classified", () => {
  const found = scanModuleReachability();
  const classified = new Set(Object.keys(DISCONNECTED));
  const unclassified = found.filter((m) => !classified.has(m.file));

  assert.deepEqual(
    unclassified.map((m) => `${m.file} (${m.lines} lines, tests=${m.tests})`),
    [],
    [
      `${unclassified.length} lib module(s) have no production importer and no classification.`,
      "",
      "This is the guard against the defect that has bitten this codebase six times:",
      "code that is fully built, often tested, and reachable by nothing.",
      "",
      "Add each to DISCONNECTED in this file with a state:",
      "  FENCED    — a paused capability's implementation; name the gate",
      "  TEST-ONLY — superseded by a generic path; only tests reach it",
      "  ORPHAN    — reaches nothing and nothing needs it; fix or delete it",
      "",
      "If it should be wired and is not, that IS the bug. Wire it rather than filing it here.",
    ].join("\n"),
  );
});

test("the registry has no entry for a module that is now connected or gone", () => {
  const found = new Set(scanModuleReachability().map((m) => m.file));
  const stale = Object.keys(DISCONNECTED).filter((f) => !found.has(f));

  assert.deepEqual(
    stale,
    [],
    [
      "These modules are listed as disconnected but now have a production importer,",
      "or no longer exist. Good news either way — delete the entry so the registry",
      "keeps describing the build rather than its history:",
      "",
      ...stale.map((f) => `  ${f} — ${DISCONNECTED[f].state}`),
    ].join("\n"),
  );
});

test("each classification carries a reason someone can act on", () => {
  const problems = [];
  for (const [file, entry] of Object.entries(DISCONNECTED)) {
    if (!["FENCED", "TEST-ONLY", "ORPHAN"].includes(entry.state)) {
      problems.push(`${file}: unknown state ${JSON.stringify(entry.state)}`);
    }
    // A one-word reason is how "we'll look at it later" becomes permanent.
    if ((entry.why ?? "").trim().length < 40) {
      problems.push(`${file}: reason too thin to act on — say what it does and why it is unreached`);
    }
    if (entry.state === "FENCED" && !/gate|paused|disabled|409|ENABLED = false|behind/i.test(entry.why)) {
      problems.push(`${file}: FENCED must name the gate that makes it unreachable`);
    }
  }
  assert.deepEqual(problems, [], `\n${problems.join("\n")}`);
});

test("ORPHAN is reported loudly, because it is a bug and not a resting state", () => {
  const orphans = Object.entries(DISCONNECTED).filter(([, v]) => v.state === "ORPHAN");
  if (orphans.length) {
    // Not a failure: a proven orphan with a written reason is a tracked bug, and
    // failing here would push people to misfile it as FENCED, which is how they
    // disappeared in the first place. Loud instead.
    console.log(
      `\n  ${orphans.length} ORPHAN module(s) — reach nothing, and are expected to be wired or deleted:\n`
        + orphans.map(([f, v]) => `    · ${f}\n      ${v.why}`).join("\n"),
    );
  }
  assert.ok(true);
});
