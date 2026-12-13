/**
 * A test that skips is a test that did not run. Say so.
 *
 * WHAT HAPPENED
 *
 * `npm test` reported 2211 tests and 0 failures. Forty-eight of those tests had
 * not executed. The twelve files that cover the Ingredients canary — candidate
 * record, preparation, payload contract, admission, worker authority — were all
 * calling `t.skip(...)` because the six pinned source images they compose had
 * been archived by a recovery-baseline reset on 2026-07-28 and never restored.
 *
 * Nothing reported it. The suite's headline numbers got BETTER when the
 * fixtures vanished, because a skipped test leaves the fail count at zero. The
 * refactor those twelve files were about to guard would have been "verified" by
 * a suite that never loaded them.
 *
 * This is the fourth closed set in this codebase, after UI controls, library
 * module reachability, and GPU submitters. Same shape: enumerate, classify,
 * fail on the unclassified. The other three catch code that runs in no product
 * path; this one catches tests that run in no test path.
 *
 * THE RULE
 *
 * A conditional skip is allowed, but it must be DECLARED, and a skip that waits
 * on machine-local evidence must NAME the fixture it waits for. Naming it is
 * what lets this guard check the fixture is present and fail loudly — with the
 * exact restore path — instead of letting twelve files opt out in silence.
 *
 * There is deliberately no bucket for "skips for a reason we did not write
 * down". That is the state this file exists to end, so it is not expressible.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  scanSkippingTestFiles,
  scanTestSkips,
  scanEmptyTestFiles,
} from "../scripts/scan-test-skips.mjs";

/**
 * Machine-local evidence a test may legitimately wait for.
 *
 * EMPTY, AND THAT IS THE POINT. This held one entry —
 * `ltx-ingredients-canary-sources`, six pinned images the Ingredients canary
 * composed into its reference sheet — and every one of the twelve declared
 * skips below waited on it. The canary is gone: all eight of its fixtures
 * qualified `ltx-ingredients`, the LTX 2.3 package, whose template the 2.3
 * purge (2026-08-18) deleted.
 *
 * So no test in this suite skips at runtime any more, and the guard now proves
 * exactly that. Deleting the guard along with its contents would be the mistake
 * it exists to prevent: the next test that quietly opts out would opt out in
 * silence, which is precisely how forty-eight tests stopped running the first
 * time without the headline numbers ever getting worse.
 *
 * When a fixture-dependent test returns, `files()` must derive its artifacts
 * from the PRODUCTION registry rather than restating them, so a newly pinned
 * source is covered the moment it is pinned.
 *
 * @type {Record<string, { what: string, root: () => string, restoreHint: string, files: () => { relativePath: string, sha256: string, byteLength: number }[] }>}
 */
const LOCAL_FIXTURES = {};

/**
 * @type {Record<string, { cause: "LOCAL_EVIDENCE" | "PLATFORM", fixture?: string, why: string }>}
 *
 * LOCAL_EVIDENCE — waits on hash-pinned evidence that lives on the rig, not in
 *                  the repo. Must name a fixture in LOCAL_FIXTURES, which this
 *                  guard then proves present. Absent evidence FAILS the suite.
 * PLATFORM       — waits on a capability the host may genuinely not have. Must
 *                  say what capability, and why its absence is not a defect.
 */
export const SKIPPING_TESTS = {};

const CAUSES = ["LOCAL_EVIDENCE", "PLATFORM"];

test("every test file that can skip is classified", () => {
  const unclassified = scanSkippingTestFiles()
    .filter((file) => !SKIPPING_TESTS[file]);
  assert.deepEqual(
    unclassified,
    [],
    [
      "These test files can skip at runtime and are not declared.",
      "",
      "A skipped test is indistinguishable from a passing one in the summary.",
      "Declare it here with its cause, or make it fail instead of skipping.",
      "",
      ...unclassified,
    ].join("\n"),
  );
});

test("no stale entries — a file that can no longer skip is not declared", () => {
  const canSkip = new Set(scanSkippingTestFiles());
  const stale = Object.keys(SKIPPING_TESTS).filter((file) => !canSkip.has(file));
  assert.deepEqual(
    stale,
    [],
    `These no longer skip — delete the entry:\n${stale.join("\n")}`,
  );
});

test("each declaration says something checkable", () => {
  const bad = [];
  for (const [file, entry] of Object.entries(SKIPPING_TESTS)) {
    if (!CAUSES.includes(entry.cause)) {
      bad.push(`${file}: unknown cause ${entry.cause}`);
    }
    if ((entry.why ?? "").trim().length < 40) {
      bad.push(`${file}: reason too thin to act on`);
    }
    if (entry.cause === "LOCAL_EVIDENCE" && !LOCAL_FIXTURES[entry.fixture]) {
      bad.push(
        `${file}: LOCAL_EVIDENCE must name a fixture in LOCAL_FIXTURES, so its presence can be proven`,
      );
    }
    if (entry.cause === "PLATFORM" && entry.fixture) {
      bad.push(`${file}: PLATFORM waits on a capability, not on a fixture`);
    }
  }
  assert.deepEqual(bad, [], `\n${bad.join("\n")}`);
});

test("a skip states its own cause at the call site", () => {
  // `t.skip()` with no message produces a silent hole in the report. The
  // message is what a reader sees when the count drops, so require one.
  const silent = scanTestSkips()
    .filter((skip) => skip.reason.length < 20)
    .map((skip) => `${skip.file}:${skip.line}`);
  assert.deepEqual(
    silent,
    [],
    `These skips do not say why:\n${silent.join("\n")}`,
  );
});

test("the local evidence those skips wait for is actually present", () => {
  // THE TEETH. Everything above is bookkeeping; this is the assertion that
  // turns "48 tests quietly did not run" into a failure that names the files
  // and where to get them back.
  if (process.env.ZB_ALLOW_MISSING_LOCAL_FIXTURES === "1") {
    // A deliberate, visible opt-out for a host that has never had this rig's
    // evidence — a fresh clone, or CI. Setting it is a choice someone made and
    // can be found in the environment; the previous state was no choice at all.
    return;
  }

  const problems = [];
  const declared = new Set(
    Object.values(SKIPPING_TESTS)
      .filter((entry) => entry.cause === "LOCAL_EVIDENCE")
      .map((entry) => entry.fixture),
  );

  for (const id of declared) {
    const fixture = LOCAL_FIXTURES[id];
    const root = fixture.root();
    for (const pin of fixture.files()) {
      const absolute = path.join(root, pin.relativePath);
      let bytes;
      try {
        bytes = readFileSync(absolute);
      } catch {
        problems.push(`${id}: MISSING ${absolute}`);
        continue;
      }
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (sha256 !== pin.sha256 || bytes.byteLength !== pin.byteLength) {
        problems.push(
          `${id}: DRIFTED ${absolute} (${bytes.byteLength}B ${sha256.slice(0, 12)}… vs pinned ${pin.byteLength}B ${pin.sha256.slice(0, 12)}…)`,
        );
      }
    }
  }

  assert.deepEqual(
    problems,
    [],
    [
      "Machine-local test evidence is missing or has drifted.",
      "",
      "Every test that waits on it will SKIP, and the suite will report zero",
      "failures while those files do not run. That already happened once: the",
      "twelve Ingredients canary files sat skipped for weeks behind a green",
      "2211/0, including through a refactor of the receipt contracts they cover.",
      "",
      ...[...declared].map((id) => `${id}: ${LOCAL_FIXTURES[id].what}\n  ${LOCAL_FIXTURES[id].restoreHint}`),
      "",
      ...problems,
      "",
      "If this host is genuinely not the rig — a fresh clone, or CI — set",
      "ZB_ALLOW_MISSING_LOCAL_FIXTURES=1 to say so deliberately.",
    ].join("\n"),
  );
});

test("a test file that declares no test is not a passing test file", () => {
  /*
   * The most complete form of the disease this file exists for.
   *
   * `tests/project-store.test.mjs` was 0 bytes from 2026-08-16 until a mutation
   * audit found it on 2026-08-23. It was named after `lib/projects/store.ts` --
   * 3,952 lines -- so its presence implied coverage of one of the largest
   * modules in the tree, and provided none.
   *
   * Worse than nothing: node reports an empty test file as `# tests 1 # pass 1`.
   * It does not merely fail to contribute, it ADDS a passing test to the only
   * number anyone reads. That is exactly the failure in this file's own header,
   * where the headline count went UP when the fixtures vanished.
   *
   * `describe`/`it` count as declarations -- three healthy files use that form,
   * and a guard that reports working files gets switched off.
   */
  const empty = scanEmptyTestFiles();
  assert.deepEqual(
    empty,
    [],
    empty.length
      ? `these test files declare no test, it or describe, and each still reports a passing test:\n  ${empty.join("\n  ")}\n\nWrite the tests or delete the file.`
      : "",
  );
});
