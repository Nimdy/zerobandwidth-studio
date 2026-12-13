/**
 * WHERE THE PRISM'S NODE-PACK TESTS FIND COMFYUI, AND THE ONE HOST THAT MAY
 * DECLARE IT HAS NONE (2026-09-27).
 *
 * cockpit-taps runs inside ComfyUI, so its suite (comfy-nodes/tests) and the
 * cockpit tests that read a tap folder the real pack wrote
 * (tests/lab-prism-fixtures.mjs `writeTapSession`) run with a ComfyUI v0.34.0
 * checkout's own venv: `$COMFY_DIR/venv/bin/python`, COMFY_DIR defaulting to
 * ~/ComfyUI.
 *
 * Where that venv exists they ALWAYS run, and a failure is a failure. Where it
 * does not, they FAIL, naming what is missing, on every host but one: a host
 * that declares `CI_COMFYUI_AVAILABLE=0`, which is what the CPU CI workflow
 * declares (.github/workflows/cpu-ci.yml, "CPU validation (no GPU or
 * ComfyUI)", pinned by tests/cpu-ci-contract.test.mjs). There the absence is a
 * host fact and not a defect in this repo, so the test logs that it was not
 * run and returns, the way the audio-venv self-tests do
 * (tests/measured-beats-reach-the-cut.test.mjs). A declaration never hides a
 * failure: with the venv present it runs regardless of what the host says.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The ComfyUI venv's python, or null on a host that declares it has no
 * ComfyUI and indeed has none. Throws (an assertion) everywhere else.
 */
export function comfyPackPython(env = process.env, homedir = os.homedir()) {
  const dir = env.COMFY_DIR || path.join(homedir, "ComfyUI");
  const python = path.join(dir, "venv", "bin", "python");
  if (existsSync(python)) return python;
  if (env.CI_COMFYUI_AVAILABLE === "0") return null;
  assert.fail(
    `cockpit-taps is tested with ComfyUI's own venv and sources; none at ${python}. Set COMFY_DIR to a ComfyUI v0.34.0 checkout with its venv `
      + "(only a host that declares CI_COMFYUI_AVAILABLE=0, as the CPU CI does, may go without one).",
  );
}

/** The note a test logs when the host declared no ComfyUI. */
export function comfyPackNotRun(what) {
  console.log(`    (CI_COMFYUI_AVAILABLE=0 and no ComfyUI venv on this host; ${what} not run)`);
}
