import { test } from 'node:test';
import assert from 'node:assert/strict';
const { prepareForensicGpuAnalysis, ForensicResourceRefusal } = await import('@/lib/projects/model-residency');
const { forensicAnalyzerResources } = await import('@/lib/forensics/analyzer-registry');
const GiB = 1024 ** 3;
const input = { jobId: 'forensic-gpu-fixture', scratchRoot: '/isolated', limits: forensicAnalyzerResources('spatial-runtime-probe'), assertLive() {} };
function deps(change = {}) {
  return { profileId: () => 'dgx-spark', assertQueueSafe: async () => {}, releasePlanner: async () => ({ action: 'already-down', waitedMs: 0 }),
    freeMemory: async () => {}, markResident: () => {}, readHostMemory: () => ({ availableGb: 40, swapUsedGb: 999 }), scratchAvailableBytes: () => 2 * GiB, ...change };
}
test('external CUDA uses the shared unload owner and independent unified-pool reservation, never a restart', async () => {
  const calls = [];
  // Serialized specs sort object keys; this must not fail a valid exact profile.
  const sorted = JSON.parse(JSON.stringify(input.limits, Object.keys(input.limits).concat(Object.keys(input.limits.gpuProfile)).sort()));
  const result = await prepareForensicGpuAnalysis({ ...input, limits: sorted }, deps({ assertQueueSafe: async () => calls.push('queue'), releasePlanner: async () => { calls.push('planner'); return { action: 'released', waitedMs: 0 }; }, freeMemory: async () => calls.push('unload'), markResident: value => calls.push(['resident', value]), readHostMemory: () => { calls.push('pool'); return { availableGb: 40, swapUsedGb: 999 }; } }));
  assert.deepEqual(calls, ['queue', 'planner', 'unload', ['resident', null], 'pool']);
  assert.equal(result.host.requiredBytes, 32 * GiB); assert.equal(result.requirementId, 'bounded-forensic-gpu-v1');
  assert.match(result.deviceBudgetEnforcement, /no kernel VRAM cap/);
});
test('host, raw Comfy work, memory and closed-budget refusals do not fall through to GPU launch', async () => {
  for (const [patch, changed, stage] of [
    [{ profileId: () => 'rtx5090' }, input, 'host'],
    [{ readHostMemory: () => ({ availableGb: 31.99 }) }, input, 'host-memory'],
    [{ readHostMemory: () => ({ availableGb: null }) }, input, 'host-memory'],
    [{ scratchAvailableBytes: () => 0 }, input, 'scratch'],
    [{ freeMemory: async () => { throw new Error('unload refused'); } }, input, 'budget'],
    [{}, { ...input, limits: { ...input.limits, gpuProfile: { ...input.limits.gpuProfile, maxTasks: 65 } } }, 'budget'],
  ]) {
    let launched = false;
    await assert.rejects(async () => { await prepareForensicGpuAnalysis(changed, deps(patch)); launched = true; }, error => error instanceof ForensicResourceRefusal && error.stage === stage);
    assert.equal(launched, false);
  }
  let unloaded = false;
  await assert.rejects(prepareForensicGpuAnalysis(input, deps({ assertQueueSafe: async () => { throw new Error('raw Comfy job active'); }, freeMemory: async () => { unloaded = true; } })), /raw Comfy job active/);
  assert.equal(unloaded, false);
});
test('late ownership change while unloading blocks pool admission', async () => {
  let detached = false;
  await assert.rejects(prepareForensicGpuAnalysis({ ...input, assertLive() { if (detached) throw new Error('generation changed'); } }, deps({ freeMemory: async () => { detached = true; } })), /generation changed/);
});
