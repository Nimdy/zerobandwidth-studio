import { test } from "node:test";
import assert from "node:assert/strict";

/*
 * `gpuBusy()` DESCRIBES. It must never tell a producer to try again.
 *
 * It returned the same sentence `claimLtxSlotGuarded` uses to REFUSE a claim,
 * ending "one guarded task at a time. Try again when it finishes." The System
 * page renders it as a status banner, so a producer whose work was queueing and
 * running normally read an instruction to retry and concluded their renders had
 * failed. Verified against the ledger at the time: three keyframes had
 * succeeded and a clip was running while that banner was up.
 *
 * Nothing on the keyframe or animate path refuses on this predicate. Both
 * enqueue a durable job and the worker waits for the slot in a retry loop.
 */
const { gpuBusy } = await import("@/lib/projects/gpu-busy");
const { claimLtxSlotGuarded, releaseLtxSlot } = await import("@/lib/comfy/ltx-lock");

test("the busy STATUS says what is happening, never 'try again'", () => {
  assert.equal(gpuBusy(), null, "nothing is running in a fresh test database");

  const held = claimLtxSlotGuarded("worker:x:1:owner", "Shot render · s1", Date.now());
  assert.ok(held.claimed);
  try {
    const status = gpuBusy();
    assert.ok(status, "a held slot must produce a status");
    assert.match(status, /Shot render · s1/, "it must name what is using the machine");
    assert.match(status, /queues/i, "and say what happens to new work");
    // Every arm of the status, not just the held-slot one, must describe rather
    // than instruct. The three fallbacks reach the same banner.
    assert.doesNotMatch(
      status,
      /try again/i,
      "this is a status banner, not a refusal: nothing failed and nothing needs retrying",
    );
  } finally {
    releaseLtxSlot("worker:x:1:owner");
  }
});

test("the REFUSAL path still says try again, because there it is true", () => {
  // Same underlying slot, opposite job: a direct claim that loses genuinely
  // cannot proceed, so telling the caller to retry is correct there.
  const held = claimLtxSlotGuarded("worker:y:1:owner", "Shot render · s2", Date.now());
  assert.ok(held.claimed);
  try {
    const refused = claimLtxSlotGuarded("someone-else", "Other work", Date.now());
    assert.equal(refused.claimed, false);
    assert.match(refused.reason, /Try again when it finishes/);
  } finally {
    releaseLtxSlot("worker:y:1:owner");
  }
});
