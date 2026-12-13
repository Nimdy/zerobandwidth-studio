/**
 * THE PRISM'S NODE-PACK TESTS KEEP THE CPU CI GREEN WITHOUT HIDING A MISSING
 * COMFYUI ANYWHERE ELSE (2026-09-27, the review of the Prism).
 *
 * The CPU CI (.github/workflows/cpu-ci.yml) runs `npm test` on every pull
 * request and every push to main with no ComfyUI installed, and declares it:
 * CI_COMFYUI_AVAILABLE=0. The three test files that run cockpit-taps itself
 * required ~/ComfyUI/venv and failed on purpose without it, so the branch
 * would have turned that CI red the moment it was pushed. The rule now
 * (tests/comfyui-pack-host.mjs): a present venv always runs; an absent one
 * fails, except where the host declares CI_COMFYUI_AVAILABLE=0, where each
 * test logs what it did not run.
 *
 * Both halves are driven for real: the three files run in a child `node
 * --test` exactly as `npm test` runs them, with COMFY_DIR pointed at a folder
 * that has no ComfyUI.
 *
 * Break-tested 2026-09-27: making `comfyPackPython` ignore the declaration
 * (always fail when the venv is missing) fails the helper's test and "under
 * the CPU CI's declaration"; making it return null whenever the venv is
 * missing fails the helper's test and "without the declaration"; restored
 * each time.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { comfyPackPython } from "./comfyui-pack-host.mjs";

const PACK_FILES = [
  "tests/cockpit-taps-node-pack.test.mjs",
  "tests/lab-prism-adoption.test.mjs",
  "tests/lab-prism-parity-harness.test.mjs",
];

/** `npm test`'s own flags (package.json), for the given files, under the given environment. */
function npmTestFiles(files, env) {
  const childEnv = { ...process.env, ...env };
  /*
   * As a top-level `npm test` starts: the child runner sets NODE_TEST_CONTEXT
   * for its own files, and tests/setup.mjs keeps an inherited database and
   * data roots (the receipt migration tests rely on that), which would put the
   * three child files into THIS file's one database at once.
   */
  for (const key of ["NODE_TEST_CONTEXT", "COCKPIT_DB_PATH", "ZB_TEST_PROJECT_DATA_DIR", "ZB_TEST_INGREDIENTS_DATA_DIR", "COCKPIT_HARDWARE_PROFILE"]) {
    delete childEnv[key];
  }
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete childEnv[key];
  return spawnSync(process.execPath, [
    "--experimental-strip-types", "--experimental-test-module-mocks", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
    "--disable-warning=ExperimentalWarning", "--conditions", "react-server", "--import", "./tests/setup.mjs", "--test", ...files,
  ], { encoding: "utf8", env: childEnv, timeout: 600_000 });
}

test("the helper: a present venv always runs; a missing one is null only where the host declares CI_COMFYUI_AVAILABLE=0", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-comfy-host-"));
  try {
    const missing = path.join(root, "no-comfy");
    const present = path.join(root, "comfy");
    mkdirSync(path.join(present, "venv", "bin"), { recursive: true });
    writeFileSync(path.join(present, "venv", "bin", "python"), "");
    assert.equal(comfyPackPython({ COMFY_DIR: missing, CI_COMFYUI_AVAILABLE: "0" }), null);
    assert.throws(() => comfyPackPython({ COMFY_DIR: missing }), /none at .*no-comfy\/venv\/bin\/python/);
    assert.throws(() => comfyPackPython({ COMFY_DIR: missing, CI_COMFYUI_AVAILABLE: "1" }), /none at/);
    assert.throws(() => comfyPackPython({ COMFY_DIR: missing, CI_COMFYUI_AVAILABLE: "" }), /none at/, "only the exact declaration counts");
    assert.equal(comfyPackPython({ COMFY_DIR: present, CI_COMFYUI_AVAILABLE: "0" }), path.join(present, "venv", "bin", "python"), "a declaration never hides a venv that is there");
    const home = path.join(root, "home");
    mkdirSync(path.join(home, "ComfyUI", "venv", "bin"), { recursive: true });
    writeFileSync(path.join(home, "ComfyUI", "venv", "bin", "python"), "");
    assert.equal(comfyPackPython({}, home), path.join(home, "ComfyUI", "venv", "bin", "python"), "COMFY_DIR defaults to <home>/ComfyUI");
    assert.equal(comfyPackPython({ CI_COMFYUI_AVAILABLE: "0" }, root), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("under the CPU CI's declaration and no ComfyUI, the three pack-dependent files pass and say what they did not run", () => {
  const nowhere = mkdtempSync(path.join(os.tmpdir(), "zb-no-comfy-"));
  try {
    const run = npmTestFiles(PACK_FILES, { CI_COMFYUI_AVAILABLE: "0", COMFY_DIR: nowhere });
    const report = `${run.stdout}\n${run.stderr}`;
    assert.equal(run.status, 0, report.slice(-6000));
    assert.match(report, /# fail 0/);
    assert.match(report, /# skipped 0/, "not skipped: returned, with a note");
    for (const what of ["the cockpit-taps suite", "the adoption of a tap folder the real pack wrote", "the parity harness smoke"]) {
      assert.ok(report.includes(`no ComfyUI venv on this host; ${what}`), `the note for ${what}:\n${report.slice(-4000)}`);
    }
  } finally {
    rmSync(nowhere, { recursive: true, force: true });
  }
});

test("without the declaration, a missing ComfyUI fails the pack suite, naming what is missing", () => {
  const nowhere = mkdtempSync(path.join(os.tmpdir(), "zb-no-comfy-"));
  try {
    const run = npmTestFiles(["tests/cockpit-taps-node-pack.test.mjs"], { CI_COMFYUI_AVAILABLE: undefined, COMFY_DIR: nowhere });
    const report = `${run.stdout}\n${run.stderr}`;
    assert.notEqual(run.status, 0, report.slice(-3000));
    assert.match(report, /cockpit-taps is tested with ComfyUI's own venv and sources; none at/);
  } finally {
    rmSync(nowhere, { recursive: true, force: true });
  }
});
