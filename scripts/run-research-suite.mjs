#!/usr/bin/env node
/**
 * `npm run test:research`: the frozen F5 research suite, compared exactly with its record.
 *
 * F5 is EXPERIMENTAL / UNQUALIFIED by the owner's disposition of 2026-11-23. Its
 * campaign tests pin the bytes the F5 lane was frozen with, and shared files have
 * changed since, so some of them fail and stay failing until the owner makes a
 * research decision (#18). They live in tests/research/, outside `npm test`, so
 * the supported product has a gate of its own. They are not hidden: this runner
 * runs every one of them, under the same CPU fence and loader as `npm test`, and
 * prints each recorded failure by name every time.
 *
 * tests/research/EXPECTED_FAILURES.json is the record. A recorded failure is not
 * a pass. The runner exits non-zero on ANY drift from the record:
 *   - a failure the record does not list (UNEXPECTED FAILURE),
 *   - a recorded failure that now passes, or fails differently (NOW PASSING, OUTCOME CHANGED),
 *   - any skip, todo, cancellation or timeout,
 *   - a recorded or listed test that did not run, or a test the record does not list,
 *   - a Python research share that reported no per-test results,
 *   - a `node --test` exit status the recorded results do not explain.
 * It never edits the record. An entry changes only in a reviewed commit with
 * evidence (tests/research/README.md).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RESEARCH_DIRECTORY = "tests/research";
export const RECORD_PATH = `${RESEARCH_DIRECTORY}/EXPECTED_FAILURES.json`;
export const REPORTER = "./scripts/research-suite-reporter.mjs";
/** The node options `npm test` runs with (package.json "test"); research files load exactly as supported ones. */
export const NODE_OPTIONS = [
  "--experimental-strip-types",
  "--experimental-test-module-mocks",
  "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
  "--disable-warning=ExperimentalWarning",
  "--conditions",
  "react-server",
  "--import",
  "./tests/setup.mjs",
];
const CANCELLED = new Set(["cancelledByParent", "testTimeoutFailure"]);
const PYTHON_OUTCOMES = new Set(["success", "FAIL", "ERROR", "skip", "expectedFailure", "unexpectedSuccess"]);

/**
 * The command that runs the research files: npm test's own CPU fence (tests/cpu_test_launcher.py), node and
 * options, then a spec reporter for the console and research-suite-reporter.mjs for the per-test results.
 * Exported so tests/research-suite-boundary.test.mjs can hold it to package.json "test".
 *
 * @param {string[]} files        research test files, relative to the repository root
 * @param {string} resultsFile    where research-suite-reporter.mjs writes its JSON lines
 */
export function researchCommand(files, resultsFile) {
  return {
    command: "python3",
    args: [
      "tests/cpu_test_launcher.py", "--", "node", ...NODE_OPTIONS,
      "--test-reporter=spec", "--test-reporter-destination=stdout",
      `--test-reporter=${REPORTER}`, `--test-reporter-destination=${resultsFile}`,
      "--test", ...files,
    ],
  };
}

const key = (file, name) => `${file}\u0000${name}`;

/**
 * Compare one run with the record. Pure: no I/O.
 *
 * @param {object} record           tests/research/EXPECTED_FAILURES.json
 * @param {object[]} nodeResults    research-suite-reporter.mjs rows
 * @param {Record<string, object|undefined>} pythonResults  interpreter_share.py --results documents by share
 * @param {number|null} nodeExit    the exit status of the fenced `node --test` process
 */
export function compareWithRecord(record, nodeResults, pythonResults, nodeExit) {
  const drift = [];
  const recorded = new Map(record.node.map(entry => [key(entry.file, entry.test), entry]));
  const listed = new Map();
  for (const file of record.files) for (const name of file.tests) listed.set(key(file.path, name), file.path);
  const seen = new Map();
  const failures = [];
  let tests = 0;

  for (const row of nodeResults) {
    if (row.kind === "suite") {
      if (row.outcome === "fail") drift.push(`UNEXPECTED FAILURE (suite): ${row.file} :: ${row.name}`);
      continue;
    }
    tests += 1;
    const id = key(row.file, row.name);
    seen.set(id, (seen.get(id) ?? 0) + 1);
    const label = `${row.file} :: ${row.name}`;
    if (!listed.has(id)) drift.push(`UNLISTED TEST: ${label}`);
    if (row.skipped) drift.push(`SKIPPED: ${label}`);
    else if (row.todo) drift.push(`TODO: ${label}`);
    else if (row.outcome === "fail" && CANCELLED.has(row.failureType)) drift.push(`CANCELLED (${row.failureType}): ${label}`);
    else if (row.outcome === "fail" && !recorded.has(id)) drift.push(`UNEXPECTED FAILURE: ${label}: ${row.message ?? ""}`);
    else if (row.outcome === "pass" && recorded.has(id)) drift.push(`NOW PASSING: ${label}`);
    else if (row.outcome === "fail") failures.push({ file: row.file, test: row.name, message: row.message ?? "" });
  }
  for (const [id, file] of listed) {
    const count = seen.get(id) ?? 0;
    const name = id.slice(file.length + 1);
    if (count === 0) drift.push(`DID NOT RUN: ${file} :: ${name}`);
    else if (count > 1) drift.push(`RAN ${count} TIMES: ${file} :: ${name}`);
  }
  for (const [id, entry] of recorded) {
    if (!listed.has(id)) drift.push(`RECORDED TEST IS NOT LISTED IN ITS FILE: ${entry.file} :: ${entry.test}`);
  }

  const pythonFailures = [];
  const shares = record.python?.shares ?? [];
  for (const share of shares) {
    const document = pythonResults[share];
    const expected = new Map(record.python.entries.filter(entry => entry.share === share).map(entry => [entry.id, entry]));
    if (!document || !Array.isArray(document.tests)) {
      drift.push(`NO PER-TEST RESULTS: Python share ${share} did not report (${expected.size} recorded entries unverified)`);
      continue;
    }
    if (document.share !== share) drift.push(`WRONG RESULTS: the ${share} results name share ${document.share}`);
    const ran = new Map();
    for (const row of document.tests) {
      ran.set(row.id, (ran.get(row.id) ?? 0) + 1);
      const label = `${share} :: ${row.id}`;
      const entry = expected.get(row.id);
      if (!PYTHON_OUTCOMES.has(row.outcome)) drift.push(`UNKNOWN OUTCOME ${row.outcome}: ${label}`);
      else if (row.outcome === "skip" || row.outcome === "expectedFailure" || row.outcome === "unexpectedSuccess") {
        drift.push(`${row.outcome.toUpperCase()}: ${label}${row.detail ? `: ${row.detail}` : ""}`);
      } else if (row.outcome === "success") {
        if (entry) drift.push(`NOW PASSING: ${label}`);
      } else if (!entry) drift.push(`UNEXPECTED ${row.outcome}: ${label}: ${row.detail ?? ""}`);
      else if (entry.outcome !== row.outcome) drift.push(`OUTCOME CHANGED ${entry.outcome} -> ${row.outcome}: ${label}: ${row.detail ?? ""}`);
      else pythonFailures.push({ share, id: row.id, outcome: row.outcome, detail: row.detail ?? "" });
    }
    for (const [id] of expected) if (!ran.has(id)) drift.push(`DID NOT RUN: ${share} :: ${id}`);
    for (const [id, count] of ran) if (count > 1) drift.push(`RAN ${count} TIMES: ${share} :: ${id}`);
  }

  const expectedExit = recorded.size > 0 ? 1 : 0;
  if (nodeExit !== expectedExit) {
    drift.push(`NODE EXIT ${nodeExit}: the recorded results imply node --test exit ${expectedExit}`);
  }
  return { tests, failures, pythonFailures, drift };
}

function readJsonLines(file) {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  return text.split("\n").filter(Boolean).map(line => JSON.parse(line));
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

function main() {
  const record = JSON.parse(readFileSync(path.join(ROOT, RECORD_PATH), "utf8"));
  const files = readdirSync(path.join(ROOT, RESEARCH_DIRECTORY))
    .filter(name => name.endsWith(".test.mjs"))
    .sort()
    .map(name => `${RESEARCH_DIRECTORY}/${name}`);
  const scratch = mkdtempSync(path.join(os.tmpdir(), "zb-research-suite-"));
  const resultsFile = path.join(scratch, "node-results.jsonl");
  try {
    console.log(`Research suite (${record.status}): ${files.length} files under ${RESEARCH_DIRECTORY}, compared with ${RECORD_PATH}\n`);
    const { command, args } = researchCommand(files, resultsFile);
    const run = spawnSync(command, args, {
      cwd: ROOT,
      stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, ZB_RESEARCH_RESULTS_DIR: scratch },
    });
    if (run.error) console.error(`could not start the research suite: ${run.error.message}`);
    const nodeExit = run.status ?? null;
    const pythonResults = Object.fromEntries((record.python?.shares ?? []).map(share => [share, readJson(path.join(scratch, `${share}.json`))]));
    const outcome = compareWithRecord(record, readJsonLines(resultsFile), pythonResults, nodeExit);

    const recordedCount = record.node.length + (record.python?.entries.length ?? 0);
    console.log(`\nResearch suite (${record.status}): node --test exit ${nodeExit}; ${outcome.tests} tests; ` +
      `${recordedCount} recorded failures (${record.node.length} node, ${record.python?.entries.length ?? 0} Python).`);
    console.log("Recorded failures are failures, not passes. They stay red until the owner's research decision (#18).");
    for (const failure of outcome.failures) console.log(`  recorded  ${failure.file} :: ${failure.test}\n            ${failure.message}`);
    for (const failure of outcome.pythonFailures) console.log(`  recorded  ${failure.share} :: ${failure.id} (${failure.outcome})\n            ${failure.detail}`);
    if (outcome.drift.length === 0) {
      console.log(`\nno drift: every result matches ${RECORD_PATH}`);
      return 0;
    }
    console.log(`\nDRIFT from ${RECORD_PATH} (${outcome.drift.length}). Investigate; never edit the record to make this pass:`);
    for (const line of outcome.drift) console.log(`  ${line}`);
    return 1;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
