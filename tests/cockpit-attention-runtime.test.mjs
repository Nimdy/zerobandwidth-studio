/**
 * COCKPIT-ATTENTION V1-V4 AGAINST THE COMFYUI UNDER TEST (2026-11-11, ComfyUI v0.45.0).
 *
 * `comfy-nodes/tests/attention_runtime_checks.py` loads cockpit-taps and the four attention
 * sidecars through ComfyUI's own custom-node loader on CPU (CUDA hidden), in its own process,
 * and runs the sidecars' real guards and LTX's real attention:
 *   - each sidecar resolves the loaded parent, and its runtime binds every pinned witness
 *     source, nodes.py, the loaded CLIPTextEncode and LTXVConditioning of THIS checkout;
 *   - the observer and bridge source pins equal this checkout's bytes;
 *   - an observed call to a tiny LTXAV's transformer_blocks.0.attn2 returns the unobserved
 *     bytes and records attention_pytorch (through v0.45.0's AttentionTensorContainer and
 *     wrap_attn dispatch);
 *   - a block that prefers a configured attention backend (v0.45.0's comfy_attention) is
 *     refused, while production still runs that kernel.
 * It proves wiring and guards. It is not an attention measurement and makes no semantic claim.
 *
 * Break-tested 2026-11-11 (each turned the named check red, file restored):
 *   - the preferred-backend guard removed from observer.py  -> ..._configured_attention_backend_...
 *   - one BRIDGE_PINNED_SOURCES entry back to v0.34.0       -> ..._binds_the_loaded_parent_...
 *   - PARENT_SHA back to the v0.34.0 taps pack              -> ..._binds_the_loaded_parent_...
 *
 * Where it runs is the taps suite's rule (tests/comfyui-pack-host.mjs).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { comfyPackNotRun, comfyPackPython } from "./comfyui-pack-host.mjs";

const COMFY_DIR = process.env.COMFY_DIR || path.join(os.homedir(), "ComfyUI");

test("cockpit-attention v1-v4 bind this ComfyUI and observe its real attention without changing a byte", () => {
  const PYTHON = comfyPackPython();
  if (PYTHON === null) {
    comfyPackNotRun("the cockpit-attention runtime checks");
    return;
  }
  const run = spawnSync(PYTHON, ["-B", "comfy-nodes/tests/attention_runtime_checks.py", "-v"], {
    encoding: "utf8",
    env: { ...process.env, COMFY_DIR, PYTHONDONTWRITEBYTECODE: "1", CUDA_VISIBLE_DEVICES: "" },
    timeout: 300_000,
  });
  const report = `${run.stdout}\n${run.stderr}`;
  assert.equal(run.status, 0, report.slice(-6000));
  const ran = Number(/Ran (\d+) tests? in/.exec(run.stderr)?.[1] ?? 0);
  assert.equal(ran, 4, `expected the four checks, unittest ran ${ran}:\n${report.slice(-3000)}`);
  const verdict = /\nRan \d+ tests? in [^\n]*\n+(\S[^\n]*)/.exec(run.stderr)?.[1]?.trim();
  assert.equal(verdict, "OK", "a bare OK: unittest prints OK (skipped=N) when anything was skipped");
});
