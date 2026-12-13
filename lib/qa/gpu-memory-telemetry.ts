/**
 * READ an attempt's `context_json.gpu`, whichever era wrote it. Client-safe.
 *
 * Three shapes exist and all of them parse:
 *  - no `gpu` at all (nothing was sampled, or the row predates sampling);
 *  - `{ vramPeakMb, hostPeakMb, samples }`, every profile before 2026-09-26 and
 *    every non-Spark Run since;
 *  - the Spark's, which labels those two peaks `peakScope: "box-wide"` and adds
 *    `preSubmitMemAvailableMb`, `minMemAvailableMb`, `minMemFreeMb`,
 *    `minSwapFreeMb` and `memorySamples` (`lib/comfy/host-memory-watch.ts`).
 *
 * Every added key is optional: an absent or malformed value reads as null, never
 * as zero, because zero free swap is a real and alarming reading.
 */

export interface GpuMemoryTelemetry {
  readonly vramPeakMb: number | null;
  readonly hostPeakMb: number | null;
  readonly samples: number | null;
  /** The peaks are the whole unified pool (DGX Spark), not one card and one host. */
  readonly peaksAreBoxWide: boolean;
  readonly preSubmitMemAvailableMb: number | null;
  readonly minMemAvailableMb: number | null;
  readonly minMemFreeMb: number | null;
  readonly minSwapFreeMb: number | null;
  readonly memorySamples: number | null;
  /** MemAvailable the Run cost at its worst: the pre-submit reading minus the minimum. */
  readonly memAvailableDropMb: number | null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function readGpuMemoryTelemetry(context: unknown): GpuMemoryTelemetry | null {
  if (!context || typeof context !== "object" || Array.isArray(context)) return null;
  const gpu = (context as { gpu?: unknown }).gpu;
  if (!gpu || typeof gpu !== "object" || Array.isArray(gpu)) return null;
  const record = gpu as Record<string, unknown>;
  const preSubmit = numberOrNull(record.preSubmitMemAvailableMb);
  const minimum = numberOrNull(record.minMemAvailableMb);
  return {
    vramPeakMb: numberOrNull(record.vramPeakMb),
    hostPeakMb: numberOrNull(record.hostPeakMb),
    samples: numberOrNull(record.samples),
    peaksAreBoxWide: record.peakScope === "box-wide",
    preSubmitMemAvailableMb: preSubmit,
    minMemAvailableMb: minimum,
    minMemFreeMb: numberOrNull(record.minMemFreeMb),
    minSwapFreeMb: numberOrNull(record.minSwapFreeMb),
    memorySamples: numberOrNull(record.memorySamples),
    memAvailableDropMb: preSubmit !== null && minimum !== null ? preSubmit - minimum : null,
  };
}
