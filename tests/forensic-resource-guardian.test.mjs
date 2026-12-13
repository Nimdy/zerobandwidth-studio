import { test } from 'node:test';
import assert from 'node:assert/strict';
const { prepareForensicCpuAnalysis, ForensicResourceRefusal } = await import('@/lib/projects/model-residency');
const GiB = 1024 ** 3;
const input = { jobId: 'test-forensic-job', scratchRoot: '/isolated-scratch', limits: { ramBytes: 2 * GiB, scratchBytes: GiB, threads: 2, timeoutSeconds: 120 }, assertLive() {} };
function deps(change = {}) {
  return { profileId: () => 'dgx-spark', releasePlanner: async () => ({ action: 'already-down', waitedMs: 0 }), readHostMemory: () => ({ availableGb: 20, swapUsedGb: 99 }), scratchAvailableBytes: () => 8 * GiB, ...change };
}
test('bounded forensic CPU work releases planner and records exact independent resource budget', async () => {
  const calls = [];
  const result = await prepareForensicCpuAnalysis(input, deps({ releasePlanner: async (request) => { calls.push(request); return { action: 'released', waitedMs: 10 }; } }));
  assert.deepEqual(calls, [{ workload: 'forensic-analysis', runId: input.jobId }]);
  assert.equal(result.host.requiredBytes, 10 * GiB);
  assert.equal(result.scratch.requiredBytes, 2 * GiB);
  assert.equal(result.host.availableBytes, 20 * GiB);
  assert.equal(result.requirementId, 'bounded-forensic-cpu-v1');
});
test('host, budget, host-memory, scratch and planner refusals precede analyzer execution', async () => {
  for (const [changed, overrides, stage] of [
    [input, { profileId: () => 'rtx5090' }, 'host'],
    [{ ...input, limits: { ...input.limits, threads: 5 } }, {}, 'budget'],
    [input, { readHostMemory: () => ({ availableGb: null, swapUsedGb: 0 }) }, 'host-memory'],
    [input, { readHostMemory: () => ({ availableGb: 9.99, swapUsedGb: 0 }) }, 'host-memory'],
    [input, { scratchAvailableBytes: () => 2 * GiB - 1 }, 'scratch'],
    [input, { scratchAvailableBytes: () => { throw new Error('unreadable'); } }, 'scratch'],
    [input, { releasePlanner: async () => { throw new Error('planner still active'); } }, 'planner'],
  ]) {
    let launched = false;
    await assert.rejects(async () => { await prepareForensicCpuAnalysis(changed, deps(overrides)); launched = true; }, error => error instanceof ForensicResourceRefusal && error.stage === stage);
    assert.equal(launched, false);
  }
});
test('supersession during planner wait prevents successful preparation', async () => {
  let superseded = false;
  await assert.rejects(prepareForensicCpuAnalysis({ ...input, assertLive() { if (superseded) throw new Error('detached'); } }, deps({ releasePlanner: async () => { superseded = true; return { action: 'released', waitedMs: 1 }; } })), /detached/);
});
