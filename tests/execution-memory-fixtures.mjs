/** Synthetic observations only: no live hardware, network or GPU is consulted. */
export function executionMemoryFixture(runId, promptId, submittedGraphSha256) {
  const GiB = 1024 ** 3;
  const metric = (source, scope, valueBytes) => ({ source, scope, valueBytes, rounding: "none", samples: 3, firstSampleMs: 1500, lastSampleMs: 3500, maxGapMs: 1000, reason: null });
  return {
    contractVersion: 2, scope: "execution", runId, promptId,
    submittedGraphSha256, executedGraphSha256: null, outcome: "succeeded",
    window: { startMs: 1000, endMs: 5000, source: "comfy-history" },
    rig: {
      source: "sample", observedAtMs: 2500, profileId: "dgx-spark", memoryArchitecture: "unified",
      gpuName: "NVIDIA GB10", deviceTotalBytes: 128 * GiB, hostTotalBytes: 128 * GiB, swapTotalBytes: 16 * GiB,
      comfyArgs: ["--gpu-only", "--reserve-vram", "3"], memoryPolicy: "studio",
      comfyuiVersion: "fixture-comfy", pythonVersion: "3.fixture", pytorchVersion: "fixture-torch", driverVersion: null,
    },
    workload: {
      source: "unavailable", packageId: null, revisionId: null, modelManifestSha256: null,
      requested: { width: null, height: null, fps: null, durationSeconds: null },
      bound: { width: null, height: null, fps: null, frameCount: null, durationSeconds: null },
    },
    baseline: { source: "proc-meminfo", observedAtMs: 500, hostMemAvailableBytes: 90 * GiB, hostMemFreeBytes: 70 * GiB, swapFreeBytes: 8 * GiB, rounding: "none" },
    coverage: {
      collectorId: "fixture-memory-watch", collectorVersion: "1", sampleClock: "cockpit", clockAlignment: "same-host",
      attribution: "execution-window", continuity: "interrupted", expectedIntervalMs: 1000,
      attemptedSamples: 4, failedSamples: 1, retainedSamples: 3, excludedSamples: 0, truncatedSamples: 0, restartGaps: 0,
    },
    metrics: {
      deviceMemoryUsedPeak: metric("comfy-system-stats", "device-wide", 100 * GiB),
      hostMemoryUsedPeak: metric("comfy-system-stats", "host-wide", 100 * GiB),
      torchReservedPeak: metric("comfy-system-stats", "comfy-process-allocator", 64 * GiB),
      torchActivePeak: metric("comfy-system-stats", "comfy-process-allocator", 48 * GiB),
      hostMemAvailableMin: metric("proc-meminfo", "host-wide", 20 * GiB),
      hostMemFreeMin: metric("proc-meminfo", "host-wide", 5 * GiB),
      swapFreeMin: metric("proc-meminfo", "host-wide", 0),
    },
    limits: { sampledExtrema: true, missedPeaksPossible: true, otherConsumersIncluded: true, allocationAttribution: "not-measured" },
  };
}

export function unavailableMetric(metric) {
  return { ...metric, valueBytes: null, rounding: "unknown", samples: 0, firstSampleMs: null, lastSampleMs: null, maxGapMs: null, reason: "No sample was retained." };
}
