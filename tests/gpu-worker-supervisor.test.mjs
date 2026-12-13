import { test } from "node:test";
import assert from "node:assert/strict";

import { runGpuWorkerIteration } from "@/lib/projects/render-job-server";

const fakeJob = {
  id: "supervised-worker-job",
  jobClass: "gpu",
};

test("one claim, active-list, or dispatch fault is dead-lettered without rejecting the worker iteration", async () => {
  const deadLetters = [];
  let waits = 0;

  assert.equal(
    await runGpuWorkerIteration(1, {
      reconcile: async () => ({ activated: 0, failed: 0, held: 0 }),
      vramClaimable: async () => true,
      claim: () => { throw new Error("temporary claim failure"); },
      listActive: () => [],
      run: async () => assert.fail("a failed claim cannot dispatch"),
      wait: async () => { waits += 1; },
      deadLetter: (site, error) => deadLetters.push([site, error.message]),
    }),
    "waiting",
  );

  assert.equal(
    await runGpuWorkerIteration(1, {
      reconcile: async () => ({ activated: 0, failed: 0, held: 0 }),
      vramClaimable: async () => true,
      claim: () => null,
      listActive: () => { throw new Error("temporary active-list failure"); },
      run: async () => assert.fail("a missing claim cannot dispatch"),
      wait: async () => { waits += 1; },
      deadLetter: (site, error) => deadLetters.push([site, error.message]),
    }),
    "waiting",
  );

  assert.equal(
    await runGpuWorkerIteration(1, {
      reconcile: async () => { throw new Error("temporary admission failure"); },
      vramClaimable: async () => true,
      claim: () => fakeJob,
      listActive: () => [],
      run: async () => { throw new Error("temporary dispatch failure"); },
      wait: async () => { waits += 1; },
      deadLetter: (site, error) => deadLetters.push([site, error.message]),
    }),
    "worked",
  );

  let completed = 0;
  assert.equal(
    await runGpuWorkerIteration(1, {
      reconcile: async () => ({ activated: 0, failed: 0, held: 0 }),
      vramClaimable: async () => true,
      claim: () => fakeJob,
      listActive: () => [],
      run: async () => { completed += 1; },
      wait: async () => { waits += 1; },
      deadLetter: (site, error) => deadLetters.push([site, error.message]),
    }),
    "worked",
  );

  assert.equal(completed, 1, "a later iteration still dispatches durable work");
  assert.equal(waits, 3);
  assert.deepEqual(deadLetters.map(([site]) => site), [
    "gpu-worker.claim",
    "gpu-worker.list-active",
    "gpu.admission-reconcile",
    "gpu-worker.dispatch",
  ]);
});

test("the iteration branch waits when vramClaimable is false — the pipeline proof is tests/vram-hold-pipeline.test.mjs", async () => {
  let claimed = false;
  let waits = 0;
  const deadLetters = [];
  assert.equal(
    await runGpuWorkerIteration(1, {
      reconcile: async () => ({ activated: 0, failed: 0, held: 0 }),
      vramClaimable: async () => false,
      claim: () => {
        claimed = true;
        return fakeJob;
      },
      listActive: () => [{ jobClass: "gpu" }],
      run: async () => assert.fail("a VRAM hold must not dispatch"),
      wait: async () => { waits += 1; },
      deadLetter: (site, error) => deadLetters.push([site, error.message]),
    }),
    "waiting",
  );
  assert.equal(claimed, false, "claimNextGpuJob must not run while the card is still tight");
  assert.equal(waits, 1);
  assert.deepEqual(deadLetters, []);
});

test("a VRAM-claimable fault is dead-lettered without claiming", async () => {
  let claimed = false;
  assert.equal(
    await runGpuWorkerIteration(1, {
      reconcile: async () => ({ activated: 0, failed: 0, held: 0 }),
      vramClaimable: async () => { throw new Error("stats unread"); },
      claim: () => {
        claimed = true;
        return fakeJob;
      },
      listActive: () => [],
      run: async () => assert.fail("must not dispatch"),
      wait: async () => undefined,
      deadLetter: () => undefined,
    }),
    "waiting",
  );
  assert.equal(claimed, false);
});
