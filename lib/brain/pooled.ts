/**
 * RUN JOBS THROUGH A POOL OF `limit` WORKERS, settling each. The local
 * llama-server batches across its slots, so N calls at once cost roughly one
 * call's latency UP TO the slot count. A call past that waits in the brain
 * client (`reserveForCall` caps the planner, and on the Spark the 4B, at its
 * /props slots), and its timeout starts only once it is admitted; off the
 * Spark a 4B call past the slots queues inside the 4B as it always did.
 * Every writers'-room pass that fans
 * out per scene goes through this with the slot count as the limit.
 *
 * `BRAIN_SLOTS` is the 4B chat brain's count as it was before 2026-11-23, when
 * its /props reported 4; the 4B's fan-outs keep it as their pool width so their
 * calls are unchanged. The Spark 4B now runs `-np 1` (MEASURED_REFERENCE §8dr),
 * so the client admits their calls one at a time and the other workers wait
 * there, their timeouts not yet started. Any other brain's count is read from
 * its own /props with `brainSlots(role)` (the planner runs `-np 1`, so a
 * planner fan-out is one at a time) -- never this constant.
 */
export const BRAIN_SLOTS = 4;

export async function pooled<T>(
  jobs: readonly (() => Promise<T>)[],
  limit: number = BRAIN_SLOTS,
): Promise<PromiseSettledResult<T>[]> {
  const results: PromiseSettledResult<T>[] = new Array(jobs.length);
  let cursor = 0;
  async function worker() {
    for (;;) {
      const index = cursor++;
      if (index >= jobs.length) return;
      try {
        results[index] = { status: "fulfilled", value: await jobs[index]() };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return results;
}
