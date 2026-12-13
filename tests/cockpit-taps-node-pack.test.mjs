/**
 * COCKPIT-TAPS, THE PRISM'S COMFYUI NODE PACK (2026-09-27).
 *
 * `comfy-nodes/cockpit-taps` runs INSIDE the Spark's ComfyUI render process, so
 * its tests run against ComfyUI itself rather than a model of it: the Python
 * suite in `comfy-nodes/tests` samples a tiny random-weight LTXAV through the
 * real SamplerCustomAdvanced, CFGGuider and euler_ancestral path on CPU (CUDA
 * hidden), using this machine's ComfyUI checkout ($COMFY_DIR, default
 * ~/ComfyUI). Its first test proves that checkout is byte-identical to the
 * Spark's for all fifteen sources the pack hooks, so a local ComfyUI upgrade
 * turns this red instead of silently testing different code.
 *
 * What it proves: the tap and the observing guider change no output byte, the
 * real pass is production's own call made alone (batch 1, no arm switch), each
 * arm runs by itself and actually moves the prediction, no RNG is drawn, the
 * break-test really batches, and every runtime guard trips when its rule is
 * broken. What it cannot prove: that the 22B INT8 model on the GB10 decodes a
 * tapped take to the same pixels as its twin. That is the parity gate.
 *
 * Break-tested 2026-09-27: each mutation below turned the named Python test
 * red, and the file was restored.
 *   - real-prediction guard removed       -> Guards ..._writes_into_the_real_prediction_is_refused
 *   - sampler-state guard removed         -> Guards ..._writes_into_the_sampler_state_is_refused
 *   - RNG guard removed                   -> Guards ..._draws_a_torch/_python_random_number_is_refused
 *   - arm options shared with the real    -> ..._all_five_arms_leave_the_real_pass_...
 *   - real batched with a text arm        -> ..._all_five_arms_leave_the_real_pass_...
 *   - break-test that does not batch      -> BreakTest ..._really_batches_...
 *   - audio-video check removed           -> Refusals ..._happen_before_any_forward
 *   - label reuse allowed                 -> Refusals ..._label_used_twice_...
 *   - manifest trusts its index           -> Manifest ..._catches_a_changed_byte
 *   - retention ignores the marker        -> Retention ..._running_one_never
 *   - tap swallows the original callback  -> LatentTap ..._passes_the_original_callback_...
 *   - UNPROMPTED's process_latent_in branch replaced by a raise (reached only
 *     on a non-zero latent, which every real take is: LTXVImgToVideoInplace
 *     writes the picture into frame 0)
 *                                          -> ObservingGuiderRealPass ..._all_five_arms_... and three more
 *
 * WHERE IT RUNS (tests/comfyui-pack-host.mjs): with ComfyUI's venv present,
 * always; without it, it fails, except on a host that declares
 * CI_COMFYUI_AVAILABLE=0 (the CPU CI), where it logs that it did not run.
 * tests/cockpit-taps-cpu-ci.test.mjs holds both halves.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { comfyPackNotRun, comfyPackPython } from "./comfyui-pack-host.mjs";

const COMFY_DIR = process.env.COMFY_DIR || path.join(os.homedir(), "ComfyUI");

test("cockpit-taps passes its suite against the real ComfyUI sampler path on CPU, with nothing skipped", () => {
  const PYTHON = comfyPackPython();
  if (PYTHON === null) {
    comfyPackNotRun("the cockpit-taps suite");
    return;
  }
  const run = spawnSync(PYTHON, ["-m", "unittest", "discover", "-s", "comfy-nodes/tests", "-v"], {
    encoding: "utf8",
    env: { ...process.env, COMFY_DIR, PYTHONDONTWRITEBYTECODE: "1", CUDA_VISIBLE_DEVICES: "" },
    timeout: 300_000,
  });
  const report = `${run.stdout}\n${run.stderr}`;
  assert.equal(run.status, 0, report.slice(-6000));
  const ran = Number(/Ran (\d+) tests? in/.exec(run.stderr)?.[1] ?? 0);
  /* 27 of the pack itself, 2 (2026-09-27) that validate the Prism's templates with ComfyUI's own validate_prompt,
     and 2 (2026-11-11) that hold ComfyUI v0.45.0's writable_models context out of an LTX take. */
  assert.ok(ran >= 31, `expected the whole suite (31+ tests), unittest ran ${ran}:\n${report.slice(-3000)}`);
  /* The verdict is the line unittest prints after its "Ran N tests" summary, not the last line of stderr: since
     ComfyUI v0.45.0, LTXVideo imports OpenImageIO, whose nanobind binding reports leaks at interpreter exit,
     after unittest has finished. A bare OK is still required: OK (skipped=N) fails. */
  const verdict = /\nRan \d+ tests? in [^\n]*\n+(\S[^\n]*)/.exec(run.stderr)?.[1]?.trim();
  assert.equal(verdict, "OK", "a bare OK: unittest prints OK (skipped=N) when anything was skipped");
});
