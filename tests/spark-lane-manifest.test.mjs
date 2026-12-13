/**
 * THE SPARK QUALIFICATION LANE IS CLOSED: no test that needs the pinned geometry interpreter can fall out of both suites
 * (owner, 2026-12-12: "Separate these architecture-specific tests into an explicit, named, mandatory Spark qualification
 * lane ... so the portable npm test runs everything else and passes on x86_64 CI with no silent skips").
 *
 * The portable `npm test` runs tests/*.test.mjs (a non-recursive glob). `npm run test:spark` (scripts/run-spark-suite.mjs)
 * runs exactly the files tests/spark/manifest.json and any sibling tests/spark/*.manifest.json list, on the pinned
 * interpreter, and refuses to start without it. This test, in the portable suite, holds the seams between them:
 *   - the npm test glob does not reach tests/spark/, and the lane runs under npm test's own fence, node and options;
 *   - every tests/spark/*.test.mjs is listed, every listed file exists, and tests/spark/ has no subdirectory;
 *   - every portable test that reads FORENSICS_TEST_PYTHON is declared portable with its reason, and every declared one
 *     still reads it (a new interpreter-dependent test must be classified: lane or portable);
 *   - no portable test names the pinned interpreter's path;
 *   - on the Python side, no module of the portable shares imports pycolmap, and every geometry-share module does.
 * A test placed in the wrong suite still fails loudly where it runs (pycolmap is absent on x86_64); these checks make
 * the classification explicit and keep a file from running in neither.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { NODE_OPTIONS, PUBLIC_MANIFEST, SPARK_DIRECTORY, laneInterpreter, laneMembership, pinnedVersions, readLaneManifests, sparkCommand } from "../scripts/run-spark-suite.mjs";

const ROOT = process.cwd();
/* Assembled at run time, so this file does not read as a user of the interpreter or its path to its own checks. */
const INTERPRETER_ENV = ["FORENSICS", "TEST", "PYTHON"].join("_");
const PINNED_ROOT = ["forensics", "geometry", "v1"].join("-");
const read =(file) => readFileSync(path.join(ROOT, file), "utf8");

/** Source without comments, keeping line structure; a `//` after a non-space (a URL in a string) is kept. */
function code(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
    .split("\n")
    .map((line) => line.replace(/(^|\s)\/\/.*$/, "$1"))
    .join("\n");
}

test("npm test's glob never reaches tests/spark/, and test:spark runs the lane under npm test's fence, node and options", () => {
  const scripts = JSON.parse(read("package.json")).scripts;
  const tokens = scripts.test.split(/\s+/);
  assert.deepEqual(tokens.slice(tokens.indexOf("--test")), ["--test", "tests/*.test.mjs"]);
  assert.deepEqual(tokens.slice(4, tokens.indexOf("--test")), NODE_OPTIONS);
  assert.equal(scripts["test:spark"], "node scripts/run-spark-suite.mjs");
  const { command, args } = sparkCommand([`${SPARK_DIRECTORY}/one.test.mjs`]);
  const spawned = [command, ...args];
  const prefix = tokens.indexOf("--test");
  assert.deepEqual(spawned.slice(0, prefix), tokens.slice(0, prefix));
  assert.deepEqual(spawned.slice(prefix), ["--test", `${SPARK_DIRECTORY}/one.test.mjs`]);
});

test("the lane is exactly what its manifests list: every tests/spark test listed, every listed file present", () => {
  const { files, problems } = laneMembership(ROOT);
  assert.deepEqual(problems, []);
  assert.ok(files.length >= 2, `the lane runs the geometry localization and the geometry share (${files.join(", ")})`);
  assert.ok(files.includes(`${SPARK_DIRECTORY}/forensics-geometry-localize.test.mjs`));
  assert.ok(files.includes(`${SPARK_DIRECTORY}/forensics-python-geometry.test.mjs`));
  const spec = readLaneManifests(ROOT)[0].manifest.interpreter;
  assert.equal(readLaneManifests(ROOT)[0].path, PUBLIC_MANIFEST);
  assert.equal(spec.env, INTERPRETER_ENV);
  assert.deepEqual(pinnedVersions(spec, ROOT).pycolmap, "3.13.0");
  assert.equal(laneInterpreter(spec, { [INTERPRETER_ENV]: "/opt/pinned/python" }).python, "/opt/pinned/python");
  assert.equal(laneInterpreter(spec, { FORENSICS_GEOMETRY_DIR: "/opt/geometry" }).python, "/opt/geometry/env/bin/python3.12");
});

test("the closed set refuses an unlisted lane test, a missing listed one and a nested directory (synthetic tree)", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-spark-lane-"));
  try {
    mkdirSync(path.join(root, SPARK_DIRECTORY), { recursive: true });
    const manifest = (tests) => JSON.stringify({ schema: "zb-spark-qualification-lane/v1", tests, portable: [] });
    writeFileSync(path.join(root, PUBLIC_MANIFEST), manifest([{ file: `${SPARK_DIRECTORY}/listed.test.mjs`, needs: "pycolmap" }]));
    writeFileSync(path.join(root, SPARK_DIRECTORY, "listed.test.mjs"), "");
    assert.deepEqual(laneMembership(root).problems, []);
    writeFileSync(path.join(root, SPARK_DIRECTORY, "stray.test.mjs"), "");
    assert.deepEqual(laneMembership(root).problems, [`${SPARK_DIRECTORY}/stray.test.mjs is in tests/spark/ but no manifest lists it, so it would run in neither suite`]);
    writeFileSync(path.join(root, SPARK_DIRECTORY, "extra.manifest.json"), manifest([{ file: `${SPARK_DIRECTORY}/stray.test.mjs`, needs: "pycolmap" }]));
    assert.deepEqual(laneMembership(root).problems, [], "a sibling manifest lists it");
    rmSync(path.join(root, SPARK_DIRECTORY, "listed.test.mjs"));
    assert.deepEqual(laneMembership(root).problems, [`${PUBLIC_MANIFEST}: ${SPARK_DIRECTORY}/listed.test.mjs is listed but missing`]);
    writeFileSync(path.join(root, SPARK_DIRECTORY, "listed.test.mjs"), "");
    mkdirSync(path.join(root, SPARK_DIRECTORY, "nested"));
    assert.match(laneMembership(root).problems.join("\n"), /nested\/ is a directory/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("every portable test that reads the interpreter variable is declared portable, and every declared one reads it", () => {
  const { files, portable } = laneMembership(ROOT);
  const topLevel = readdirSync(path.join(ROOT, "tests")).filter((name) => name.endsWith(".test.mjs")).map((name) => `tests/${name}`).sort();
  const readers = topLevel.filter((file) => code(read(file)).includes(INTERPRETER_ENV));
  assert.ok(readers.length > 0);
  assert.deepEqual(readers, [...portable].sort(), "classify each: move it to tests/spark/ and its manifest, or list it under portable with its reason");
  for (const file of portable) assert.ok(!files.includes(file), `${file} is in both suites`);
  const pinnedPath = topLevel.filter((file) => code(read(file)).includes(PINNED_ROOT));
  assert.deepEqual(pinnedPath, [], "a portable test that names the pinned interpreter's path depends on it; it belongs in the lane");
});

test("no module of the portable Python shares imports pycolmap, and every geometry-share module does", () => {
  const listed = spawnSync("python3", ["-B", "forensics-server/tests/interpreter_share.py", "--list"], { encoding: "utf8" });
  assert.equal(listed.status, 0, listed.stderr);
  const shares = JSON.parse(listed.stdout);
  const imports = (module) => /^\s*(?:import pycolmap\b|from pycolmap\b)/m.test(read(`forensics-server/tests/${module}.py`));
  assert.deepEqual([...shares.service, ...shares.science].filter(imports), [], "list it in forensics-server/tests/geometry-interpreter.json");
  assert.ok(shares.geometry.length > 0);
  assert.deepEqual(shares.geometry.filter((module) => !imports(module)), [], "a geometry-share module that needs no pycolmap belongs in the portable science share");
});
