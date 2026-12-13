import { test } from "node:test";
import assert from "node:assert/strict";
import { inspectComfyQueueSafety } from "@/lib/projects/comfy-queue-safety";

const entry = (promptId) => ({ promptId, running: true, guess: "workflow" });

test("a hand-run Comfy workflow blocks guarded GPU admission", async () => {
  const result = await inspectComfyQueueSafety([], async () => [entry("manual-1")]);
  assert.equal(result.safe, false);
  assert.deepEqual(result.promptIds, ["manual-1"]);
});

test("a recovering worker may observe its own prompt but no unrelated prompt", async () => {
  assert.deepEqual(
    await inspectComfyQueueSafety(["owned"], async () => [entry("owned")]),
    { safe: true },
  );
  assert.equal(
    (await inspectComfyQueueSafety(["owned"], async () => [entry("owned"), entry("manual")])).safe,
    false,
  );
});

test("queue HTTP/malformed uncertainty fails closed instead of meaning empty", async () => {
  const result = await inspectComfyQueueSafety([], async () => {
    throw new Error("HTTP 500 or malformed payload");
  });
  assert.equal(result.safe, false);
  assert.match(result.reason, /could not be verified/i);
});

/*
 * A COMFYUI THAT DOES NOT ANSWER, SAID AS ONE ON THE SPARK (2026-11-23): down, restarting or hung, and where it is
 * recovered. Still a refusal. Every other failure, and every other profile, reads as it always did. Break-tested
 * 2026-11-23 on the Spark: removing the dgx-spark branch fails the first test below.
 */
const { ComfyError } = await import("@/lib/comfy/client");
const refused = async () => { throw new ComfyError("Cannot reach ComfyUI at http://127.0.0.1:8188. Is it running?", 502); };
const timedOut = async () => { throw new ComfyError("ComfyUI did not respond within 15000ms", 504); };
const httpError = async () => { throw new ComfyError("Could not read ComfyUI queue (HTTP 500).", 500); };

test("on the Spark a refused or timed-out queue read says ComfyUI is not answering and where to recover it; still a refusal", async () => {
  for (const read of [refused, timedOut]) {
    const result = await inspectComfyQueueSafety([], read, "dgx-spark");
    assert.equal(result.safe, false);
    assert.match(result.reason, /^ComfyUI is not answering \(it is down, restarting or hung\), so nothing was sent to it\. The System page's ComfyUI row says which, and starts or recovers it through the guardian\.$/);
  }
  const answeredWrongly = await inspectComfyQueueSafety([], httpError, "dgx-spark");
  assert.match(answeredWrongly.reason, /could not be verified/, "a ComfyUI that answered wrongly is not one that is down");
});

test("on the RTX 5090 and a generic card a refused queue read keeps today's sentence (the frozen lane)", async () => {
  for (const profile of ["rtx5090", "generic-nvidia"]) {
    const result = await inspectComfyQueueSafety([], refused, profile);
    assert.equal(result.reason, "ComfyUI queue state could not be verified. Refusing GPU work rather than freeing memory under an unknown workflow.", profile);
  }
});
