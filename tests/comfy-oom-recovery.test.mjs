import { test } from "node:test";
import assert from "node:assert/strict";

import { appendOomRecovery } from "@/lib/comfy/client";
import { resetRuntimePolicyCache } from "@/lib/system/hardware/profiles";

/*
 * A CUDA OOM needs a RESTART before a retry, and the producer had no way to know.
 *
 * ComfyUI's exception text reaches the card verbatim, so an out-of-memory
 * failure read as "KSampler (#3): Allocation on device" and invited an immediate
 * retry -- the one response that cannot work, because an OOM can corrupt
 * ComfyUI's `expandable_segments` allocator and the next attempt fails the same
 * way. The failure that gets through said nothing.
 *
 * ON THE DGX SPARK THE RESTART IS THE GUARDIAN'S (2026-11-23). The sentence
 * named `./ComfyUI/comfyui-server.sh --restart`, a 5090 pidfile script that
 * finds nothing of the Spark's zb-comfy unit to restart and says it did; a hand
 * restart beside the orchestrator is what the owner forbade. There it names
 * the System page's ComfyUI Restart. Break-tested 2026-11-23 on the Spark:
 * removing the dgx-spark branch from `appendOomRecovery` fails "on the Spark".
 */
const RAW = [
  "KSampler (#3): Allocation on device",
  "CUDA error: out of memory",
  "LTXVSampler (#12): torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2.00 GiB",
];
const FROZEN = (raw) => `${raw}. This is a CUDA out-of-memory: restart ComfyUI `
  + "(./ComfyUI/comfyui-server.sh --restart) before retrying: an OOM can corrupt the allocator, "
  + "so an immediate retry usually fails the same way.";

test("an out-of-memory failure carries its recovery step, in the engine's own words", () => {
  for (const raw of RAW) {
    const message = appendOomRecovery(raw);
    assert.ok(message.startsWith(raw), "the engine's own text must survive for the receipt");
    assert.match(message, /restart ComfyUI/i, `no recovery step on: ${raw}`);
    assert.match(message, /corrupt the allocator/i, "and the reason a bare retry fails");
  }
});

test("an ordinary execution error is left exactly as ComfyUI reported it", () => {
  // Appending recovery advice to an unrelated failure would send a producer to
  // restart the stack for something a restart cannot fix.
  for (const raw of [
    "CheckpointLoaderSimple (#1): file not found",
    "LoadImage (#4): invalid image",
    "execution error",
  ]) {
    assert.equal(appendOomRecovery(raw), raw);
    assert.equal(appendOomRecovery(raw, "dgx-spark"), raw);
  }
});

test("the recovery sentence uses no em dash", () => {
  // Producer-visible copy in this product never uses them.
  assert.doesNotMatch(appendOomRecovery("KSampler (#3): Allocation on device"), /—/);
  assert.doesNotMatch(appendOomRecovery("KSampler (#3): Allocation on device", "dgx-spark"), /—/);
});

test("on the Spark the OOM sentence names the guardian's restart, never the pidfile script, and keeps the engine's words first", () => {
  for (const raw of RAW) {
    const message = appendOomRecovery(raw, "dgx-spark");
    assert.ok(message.startsWith(raw), "the engine's own text leads");
    assert.doesNotMatch(message, /comfyui-server\.sh/, "a script that cannot reach the Spark's unit is never named");
    assert.match(message, /retry only after the guardian restarts ComfyUI empty: System, ComfyUI, Restart, which runs only while nothing renders\.$/);
    assert.match(message, /corrupt the allocator/);
  }
});

test("on the RTX 5090 and a generic card the sentence is today's, byte for byte (the frozen lane)", () => {
  for (const profile of ["rtx5090", "generic-nvidia"]) {
    for (const raw of RAW) assert.equal(appendOomRecovery(raw, profile), FROZEN(raw), `${profile}: ${raw}`);
  }
});

test("with no profile named, the server's own profile decides", () => {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  try {
    process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
    resetRuntimePolicyCache();
    assert.doesNotMatch(appendOomRecovery(RAW[0]), /comfyui-server\.sh/);
    process.env.COCKPIT_HARDWARE_PROFILE = "rtx5090";
    resetRuntimePolicyCache();
    assert.equal(appendOomRecovery(RAW[0]), FROZEN(RAW[0]));
  } finally {
    process.env.COCKPIT_HARDWARE_PROFILE = previous;
    resetRuntimePolicyCache();
  }
});
