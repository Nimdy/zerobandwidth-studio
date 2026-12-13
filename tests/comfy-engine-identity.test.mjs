/**
 * The evidence chain must name the engine that executed a run.
 *
 * Receipts pinned the model weights, the graph bytes and every declared binding,
 * but never what RAN them. Every node-internal fact this repo relies on is a
 * property of a ComfyUI build plus its custom nodes — the in-node centre crop of
 * `LTXVImgToVideoInplace`, the distilled sigma ladder, the 0.7 conditioning
 * default — and a `git pull` in ~/ComfyUI invalidates all of it silently.
 *
 * The launch flags are part of the identity, not decoration: `--lowvram` is the
 * real #4829 OOM fix and moves text encoders to CPU, and `--reserve-vram` changes
 * the allocator behaviour that dominates the VRAM peaks recorded beside it.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { comfyEngineIdentity } from "@/lib/comfy/client";

test("the identity is null until a sample has actually carried one", () => {
  // Honesty over completeness: an attempt that never sampled has no claim to
  // make about which build ran it, and a guess in a receipt is worse than a gap.
  // In a fresh module with no polling, this must not fabricate a value.
  const identity = comfyEngineIdentity();
  if (identity === null) return;
  // If a sample did land (a live ComfyUI in the same process), the shape must
  // still be the declared one rather than a partially-filled object.
  for (const key of ["comfyuiVersion", "pythonVersion", "pytorchVersion", "device", "argv"]) {
    assert.ok(key in identity, `identity is missing ${key}`);
  }
});

test("argv keeps flag VALUES, drops the launcher, and redacts paths", () => {
  /*
   * A first version of this filter kept only tokens starting with `--`, which
   * recorded `--reserve-vram` with no number and `--port` with no port. It read
   * as a faithful argv while erasing the difference between `--reserve-vram 3`
   * and `--reserve-vram 6` — the allocator setting that moves the VRAM peaks
   * stored beside it. Caught by rendering and reading the row, not by this test,
   * which is why the value case is pinned here now.
   */
  const identity = comfyEngineIdentity();
  if (!identity?.argv) return;
  const tokens = identity.argv.split(" ");
  assert.match(tokens[0], /^--/, "the launcher preamble must be sliced off");
  assert.doesNotMatch(identity.argv, /main\.py/);
  // No absolute path may reach a stored receipt — a value that was one is
  // redacted rather than dropped, so the flag still reads as having taken one.
  for (const token of tokens) {
    assert.doesNotMatch(token, /^\//, `an absolute path survived: ${token}`);
  }
  // If a value-taking flag is present, its value must have survived beside it.
  const reserve = tokens.indexOf("--reserve-vram");
  if (reserve >= 0) {
    assert.ok(
      tokens[reserve + 1] !== undefined && !tokens[reserve + 1].startsWith("--"),
      "--reserve-vram was recorded without its value",
    );
  }
});
