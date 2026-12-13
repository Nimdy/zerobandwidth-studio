import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createExecutionMemoryWatch, restoreExecutionMemoryWatch, normalizeExecutionMemoryObservation,
  EXECUTION_MEMORY_MAX_OBSERVATIONS,
} from "@/lib/comfy/execution-memory-watch";

const graph = "a".repeat(64);
function provenance(overrides = {}) {
  return { runId: "run-1", promptId: "prompt-1", submittedGraphSha256: graph,
    clockAlignment: "same-host", expectedIntervalMs: 1500,
    rig: { source: "admission", observedAtMs: 0, profileId: "dgx-spark", memoryArchitecture: "unified", gpuName: "GB10",
      deviceTotalBytes: 131000, hostTotalBytes: 131000, swapTotalBytes: 16000,
      comfyArgs: ["--gpu-only"], memoryPolicy: "studio", comfyuiVersion: "fixture", pythonVersion: null, pytorchVersion: null, driverVersion: null },
    workload: { source: "receipt-bindings", packageId: "fixture", revisionId: `fixture@sha256:${graph}`, modelManifestSha256: "b".repeat(64),
      requested: { width: 1920, height: 1088, fps: 24, durationSeconds: 5 },
      bound: { width: null, height: null, fps: null, frameCount: null, durationSeconds: null } },
    ...overrides };
}
const make = (overrides = {}) => createExecutionMemoryWatch({ provenance: provenance(overrides), createdAtMs: 0 });
function sample(requestedAtMs, observedAtMs = requestedAtMs, { used = 20, available = 80, free = 30, swap = 10, stats, error = null, promptId = "prompt-1" } = {}) {
  return normalizeExecutionMemoryObservation(promptId, { requestedAtMs, observedAtMs, error,
    hostMemory: { memAvailableBytes: available, memFreeBytes: free, swapFreeBytes: swap },
    stats: stats === undefined ? { system: { ram_total: 100, ram_free: 100 - used }, devices: [{ vram_total: 100, vram_free: 100 - used, torch_vram_total: 40, torch_vram_free: 10 }] } : stats });
}
const end = (overrides = {}) => ({ window: { source: "comfy-history", startMs: 100, endMs: 500 }, terminalObservedAtMs: 600, outcome: "succeeded", executedGraphSha256: graph, ...overrides });
const resume = (checkpoint, resumedAtMs) => restoreExecutionMemoryWatch(checkpoint, { runId: "run-1", promptId: "prompt-1", submittedGraphSha256: graph, resumedAtMs });

test("known execution bounds exclude queue, crossing requests and late replies; baseline is separate", () => {
  const watch = make();
  assert.equal(watch.recordBaseline({ atMs: 10, hostMemory: { memAvailableBytes: 1, memFreeBytes: 0, swapFreeBytes: 0 } }), true);
  watch.observe(sample(50, 60, { used: 99, available: 1 }));
  watch.observe(sample(90, 110, { used: 98, available: 2 }));
  watch.observe(sample(100, 120, { used: 40, available: 70 }));
  watch.observe(sample(300, 330, { used: 50, available: 60 }));
  watch.observe(sample(480, 510, { used: 97, available: 3 }));
  watch.observe(sample(550, 580, { used: 96, available: 4 }));
  const result = watch.finalize(end());
  assert.equal(result.metrics.deviceMemoryUsedPeak.valueBytes, 50);
  assert.equal(result.metrics.hostMemAvailableMin.valueBytes, 60);
  assert.equal(result.baseline.hostMemAvailableBytes, 1);
  assert.equal(result.coverage.retainedSamples, 2);
  assert.equal(result.coverage.excludedSamples, 4);
  assert.equal(result.coverage.attribution, "execution-window");
  assert.equal(result.metrics.deviceMemoryUsedPeak.firstSampleMs, 120);
  assert.equal(result.metrics.hostMemAvailableMin.firstSampleMs, 100);
  assert.equal(result.metrics.deviceMemoryUsedPeak.maxGapMs, 210);
  assert.equal(result.metrics.hostMemAvailableMin.maxGapMs, 200);
});

test("missing and malformed counters are null, while measured zero is preserved per metric", () => {
  const watch = make();
  const normalized = sample(200, 220, { stats: { system: { ram_total: 10, ram_free: 11 }, devices: [{ vram_total: "100", vram_free: 50, torch_vram_total: 40, torch_vram_free: 40 }] }, available: null, free: 0, swap: null });
  watch.observe(normalized);
  const result = watch.finalize(end());
  assert.equal(result.metrics.deviceMemoryUsedPeak.valueBytes, null);
  assert.equal(result.metrics.deviceMemoryUsedPeak.samples, 0);
  assert.equal(result.metrics.deviceMemoryUsedPeak.firstSampleMs, null);
  assert.equal(result.metrics.deviceMemoryUsedPeak.maxGapMs, null);
  assert.ok(result.metrics.deviceMemoryUsedPeak.reason);
  assert.equal(result.metrics.hostMemoryUsedPeak.valueBytes, null);
  assert.equal(result.metrics.torchReservedPeak.valueBytes, 40);
  assert.equal(result.metrics.torchActivePeak.valueBytes, 0);
  assert.equal(result.metrics.hostMemFreeMin.valueBytes, 0);
  assert.equal(result.metrics.hostMemFreeMin.rounding, "none");
  assert.equal(result.metrics.hostMemFreeMin.maxGapMs, null);
  assert.equal(result.metrics.swapFreeMin.valueBytes, null);
  assert.equal(normalizeExecutionMemoryObservation("prompt-1", { requestedAtMs: 30, observedAtMs: 20, stats: null, hostMemory: null, error: null }), null);
  const missing = make().finalize(end());
  for (const metric of Object.values(missing.metrics)) assert.equal(metric.valueBytes, null);
  assert.equal(missing.coverage.continuity, "unknown");
});

test("stats transport failure retains its earlier host reading without inventing a device peak", () => {
  const watch = make();
  watch.observe(sample(200, 220, { stats: null, error: "timeout", available: 12, free: 2, swap: 0 }));
  const result = watch.finalize(end({ outcome: "failed", executedGraphSha256: null }));
  assert.equal(result.outcome, "failed");
  assert.equal(result.metrics.deviceMemoryUsedPeak.valueBytes, null);
  assert.equal(result.metrics.hostMemAvailableMin.valueBytes, 12);
  assert.equal(result.metrics.hostMemAvailableMin.firstSampleMs, 200);
  assert.equal(result.metrics.swapFreeMin.valueBytes, 0);
  assert.equal(result.coverage.failedSamples, 1);
  assert.equal(result.coverage.continuity, "interrupted");
});

test("unknown or inverted history stays prompt-watch; a known partial boundary still filters", () => {
  const watch = make();
  watch.observe(sample(200, 220, { used: 40 }));
  watch.observe(sample(490, 550, { used: 90 }));
  const result = watch.finalize(end({ window: { source: "comfy-history", startMs: null, endMs: 500 } }));
  assert.equal(result.window.startMs, null);
  assert.equal(result.coverage.attribution, "prompt-watch");
  assert.equal(result.metrics.deviceMemoryUsedPeak.valueBytes, 40);
  const inverted = make();
  inverted.observe(sample(200));
  assert.deepEqual(inverted.finalize(end({ window: { source: "comfy-history", startMs: 500, endMs: 100 } })).window, { source: "unavailable", startMs: null, endMs: null });
  const unaligned = make({ clockAlignment: "unknown" });
  unaligned.observe(sample(200, 220, { used: 40 }));
  unaligned.observe(sample(490, 650, { used: 90 }));
  const otherClock = unaligned.finalize(end({ window: { source: "comfy-history", startMs: 10000, endMs: 20000 } }));
  assert.equal(otherClock.coverage.attribution, "prompt-watch");
  assert.equal(otherClock.metrics.deviceMemoryUsedPeak.valueBytes, 40, "only cockpit terminal bound applies across unknown clocks");
});

test("checkpoint survives JSON roundtrip, records a restore gap, deduplicates retries and preserves provenance/baseline", () => {
  const originalProvenance = provenance();
  const watch = createExecutionMemoryWatch({ provenance: originalProvenance, createdAtMs: 0 });
  watch.recordBaseline({ atMs: 5, hostMemory: { memAvailableBytes: 100, memFreeBytes: 20, swapFreeBytes: 10 } });
  const first = sample(110, 120, { used: 45 });
  watch.observe(first);
  originalProvenance.rig.comfyArgs.push("--mutated");
  const checkpoint = JSON.parse(JSON.stringify(watch.checkpoint(150)));
  const restored = resume(checkpoint, 300);
  assert.equal(restored.observe(first), false);
  assert.equal(restored.observe(sample(310, 320, { used: 55, promptId: "other-prompt" })), false);
  assert.equal(restored.recordBaseline({ atMs: 300, hostMemory: { memAvailableBytes: 1, memFreeBytes: 1, swapFreeBytes: 1 } }), false);
  restored.observe(sample(310, 320, { used: 55 }));
  const durable = restored.checkpoint(330);
  assert.deepEqual(durable.gaps, [{ fromMs: 120, toMs: 300 }]);
  const result = restored.finalize(end());
  assert.equal(result.metrics.deviceMemoryUsedPeak.valueBytes, 55);
  assert.equal(result.metrics.deviceMemoryUsedPeak.samples, 2);
  assert.equal(result.metrics.deviceMemoryUsedPeak.maxGapMs, 200);
  assert.equal(result.coverage.restartGaps, 1);
  assert.equal(result.coverage.continuity, "interrupted");
  assert.equal(result.baseline.hostMemAvailableBytes, 100);
  assert.deepEqual(result.rig.comfyArgs, ["--gpu-only"]);
  assert.equal(result.workload.requested.width, 1920);
  assert.equal(result.workload.bound.width, null, "requested raster is not called actual/bound raster");
  assert.throws(() => restoreExecutionMemoryWatch(checkpoint, { runId: "run-1", promptId: "wrong", submittedGraphSha256: graph, resumedAtMs: 300 }), /another/);
  assert.throws(() => resume({ ...checkpoint, attemptedSamples: 123 }, 300), /counts/);
});

test("raw retention is bounded and explicitly loses old peaks rather than leaking them across history bounds", () => {
  const watch = make();
  for (let index = 0; index <= EXECUTION_MEMORY_MAX_OBSERVATIONS; index++) watch.observe(sample(index + 100, index + 100, { used: index === 0 ? 99 : 10 }));
  const checkpoint = watch.checkpoint(5000);
  assert.equal(checkpoint.observations.length, EXECUTION_MEMORY_MAX_OBSERVATIONS);
  assert.equal(checkpoint.truncatedSamples, 1);
  const result = watch.finalize(end({ window: { source: "comfy-history", startMs: 0, endMs: 5000 }, terminalObservedAtMs: 5000 }));
  assert.equal(result.metrics.deviceMemoryUsedPeak.valueBytes, 10);
  assert.equal(result.coverage.truncatedSamples, 1);
  assert.equal(result.coverage.attemptedSamples, EXECUTION_MEMORY_MAX_OBSERVATIONS + 1);
  assert.equal(result.coverage.continuity, "interrupted");
  assert.equal(result.limits.missedPeaksPossible, true);
});

test("finalization and restored finalization are immutable despite late callbacks or changed settle arguments", () => {
  const watch = make();
  watch.recordBaseline({ atMs: 1, hostMemory: null });
  assert.equal(watch.recordBaseline({ atMs: 2, hostMemory: { memAvailableBytes: 100, memFreeBytes: 10, swapFreeBytes: 1 } }), false);
  watch.observe(sample(200));
  const first = watch.finalize(end());
  assert.equal(watch.observe(sample(300, 310, { used: 90 })), false);
  assert.equal(watch.recordBaseline({ atMs: 300, hostMemory: null }), false);
  assert.deepEqual(watch.finalize(end({ outcome: "failed" })), first);
  assert.throws(() => watch.checkpoint(500), /terminal boundary/);
  assert.throws(() => { first.rig.comfyArgs.push("--late"); }, TypeError);
  const checkpoint = JSON.parse(JSON.stringify(watch.checkpoint(700)));
  assert.deepEqual(resume(checkpoint, 800).finalize(end({ outcome: "unknown" })), first);
});


test("finalized restore rejects valid-shaped evidence swapped from different observations or coverage", () => {
  const watch = make();
  watch.observe(sample(200, 210, { used: 20 }));
  watch.finalize(end());
  const original = JSON.parse(JSON.stringify(watch.checkpoint(700)));
  assert.deepEqual(original.finalization, end());
  const different = make();
  different.observe(sample(200, 210, { used: 80 }));
  const differentFinal = different.finalize(end());
  assert.throws(() => resume({ ...original, finalized: differentFinal }, 800), /disagrees/);
  const badCoverage = structuredClone(original);
  badCoverage.finalized.coverage.continuity = "unknown";
  assert.throws(() => resume(badCoverage, 800), /disagrees/);
  const badArguments = structuredClone(original);
  badArguments.finalization.outcome = "failed";
  assert.throws(() => resume(badArguments, 800), /disagrees/);
  assert.throws(() => resume({ ...original, finalization: null }, 800), /settle arguments/);
  const futureTerminal = structuredClone(original);
  futureTerminal.finalization.terminalObservedAtMs = 701;
  assert.throws(() => resume(futureTerminal, 800), /exceeds/);
});

test("restore rejects impossible failure counts, baseline capture flags and bounded gap counts", () => {
  const watch = make();
  watch.recordBaseline({ atMs: 1, hostMemory: { memAvailableBytes: 100, memFreeBytes: 10, swapFreeBytes: 1 } });
  watch.observe(sample(200));
  const checkpoint = JSON.parse(JSON.stringify(watch.checkpoint(300)));
  assert.throws(() => resume({ ...checkpoint, failedSamples: 1 }, 400), /counts/);
  assert.throws(() => resume({ ...checkpoint, baselineCaptured: false }, 400), /uncaptured baseline/);
  assert.throws(() => resume({ ...checkpoint, restartGaps: 1 }, 400), /counts/);
  const gap = JSON.parse(JSON.stringify(resume(checkpoint, 400).checkpoint(400)));
  assert.throws(() => resume({ ...gap, restartGaps: 5 }, 500), /counts/);
  assert.throws(() => resume({ ...checkpoint, finalization: end() }, 400), /settle arguments/);
});
