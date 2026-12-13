import { test } from "node:test";
import assert from "node:assert/strict";

/*
 * The waiter is tested against the REAL sqlite mutex, not a stub of it.
 *
 * A test that injects a fake lock proves the loop calls something; it cannot
 * prove the loop is excluded by the thing that actually excludes renders. Only
 * the ComfyUI queue probe is injected, following the precedent already set by
 * `comfy-queue-safety.ts` (`readQueue: typeof queueEntries = queueEntries`) --
 * otherwise every one of these tests would reach the live :8188 on this rig.
 */
const { awaitSceneBuilderHeavySlot } = await import(
  "@/lib/projects/scene-builder-heavy-slot"
);
const { claimLtxSlotGuarded, releaseLtxSlot, ltxSlotSnapshot } = await import(
  "@/lib/comfy/ltx-lock"
);

const SAFE = async () => ({ safe: true });
const fence = { workerName: "test-worker", owner: "owner-1", generation: 7 };

function waiter(overrides = {}) {
  return {
    jobId: overrides.jobId ?? "job-scene-builder",
    label: "Scene Builder · Reference Pack analysis",
    fence,
    assertLive: () => {},
    pollMs: 1,
    inspectQueue: SAFE,
    ...overrides,
  };
}

test("an uncontended slot is reserved immediately and carries the producer-facing label", async () => {
  const lease = await awaitSceneBuilderHeavySlot(waiter());
  try {
    assert.equal(
      ltxSlotSnapshot()?.label,
      "Scene Builder · Reference Pack analysis",
      "the held slot must name the work, so anything blocked on it can say what it is waiting for",
    );
  } finally {
    lease.release();
  }
  assert.equal(ltxSlotSnapshot(), null, "release must free the slot");
});

test("a held slot makes the job WAIT and then proceed, instead of failing it", async () => {
  // This is the owner's report in one assertion: contention must not end the
  // job. Before 2026-08-25 this path threw "a protected workload is active"
  // inside a job that had already been queued and claimed.
  const holder = claimLtxSlotGuarded("other-heavy-work", "Semantic QA · CPU/RAM", Date.now());
  assert.ok(holder.claimed, "fixture must actually hold the slot");

  const heard = [];
  let released = false;
  const pending = awaitSceneBuilderHeavySlot(waiter({
    onWaiting: (who) => {
      heard.push(who);
      // Free the slot only after the loop has demonstrably waited a pass.
      if (heard.length === 2 && !released) {
        released = true;
        releaseLtxSlot("other-heavy-work");
      }
    },
  }));

  const lease = await pending;
  try {
    assert.ok(heard.length >= 2, `expected repeated waiting passes, saw ${heard.length}`);
    assert.ok(
      heard.every((who) => who === "Semantic QA · CPU/RAM"),
      `the wait must name the actual holder, saw ${JSON.stringify(heard)}`,
    );
    assert.equal(ltxSlotSnapshot()?.label, "Scene Builder · Reference Pack analysis");
  } finally {
    lease.release();
  }
});

test("an unsafe ComfyUI queue RELEASES the reservation rather than proceeding on it", async () => {
  /*
   * The dangerous shape is claiming the cockpit slot and then running anyway
   * while a hand-queued ComfyUI workflow holds VRAM. `gpu-busy.ts`: verify the
   * raw queue "only AFTER our atomic cockpit claim and before any action can
   * free". Holding a claim we cannot honour would also wedge every render.
   */
  let probes = 0;
  const heldWhileUnsafe = [];
  const lease = await awaitSceneBuilderHeavySlot(waiter({
    inspectQueue: async () => {
      probes += 1;
      if (probes === 1) {
        return { safe: false, reason: "ComfyUI already has a manual or untracked workflow queued/running." };
      }
      return { safe: true };
    },
    onWaiting: () => {
      // Between passes the slot must be free: we released a claim we could not use.
      heldWhileUnsafe.push(ltxSlotSnapshot());
    },
  }));
  try {
    assert.equal(probes, 2, "the queue must be re-probed on the next pass");
    assert.deepEqual(
      heldWhileUnsafe,
      [null],
      "the reservation must be released while the ComfyUI queue is unsafe, not held across the wait",
    );
  } finally {
    lease.release();
  }
});

test("a waiting job stays cancellable: assertLive throws out of the loop and leaks no slot", async () => {
  const holder = claimLtxSlotGuarded("other-heavy-work-2", "Shot render · s1", Date.now());
  assert.ok(holder.claimed);
  try {
    let passes = 0;
    await assert.rejects(
      () => awaitSceneBuilderHeavySlot(waiter({
        assertLive: () => {
          passes += 1;
          if (passes > 2) throw new Error("Scene Builder analysis was cancelled");
        },
      })),
      /cancelled/,
      "a stop request must escape the wait loop, or a waiting job is immortal",
    );
    assert.equal(
      ltxSlotSnapshot()?.label,
      "Shot render · s1",
      "the cancelled waiter must not have taken or disturbed the slot",
    );
  } finally {
    releaseLtxSlot("other-heavy-work-2");
  }
});

test("the waiter never widens the guard: it cannot take a slot another worker holds", async () => {
  // AGENTS.md and ltx-lock.ts both: "claims fail CLOSED (better to refuse a
  // render than stack two heavies)". A wait loop is a RETRIED closed claim.
  const holder = claimLtxSlotGuarded("worker:other:1:owner", "Shot render · s2", Date.now());
  assert.ok(holder.claimed);
  try {
    let passes = 0;
    await assert.rejects(
      () => awaitSceneBuilderHeavySlot(waiter({
        assertLive: () => {
          passes += 1;
          if (passes > 3) throw new Error("give up");
        },
      })),
      /give up/,
    );
    assert.equal(
      ltxSlotSnapshot()?.label,
      "Shot render · s2",
      "two heavies must never hold the slot at once",
    );
  } finally {
    releaseLtxSlot("worker:other:1:owner");
  }
});
