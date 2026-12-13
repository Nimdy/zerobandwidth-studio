/**
 * WHAT THE RUN'S TELEMETRY RECORDED ABOUT MEMORY AND THE ENGINE (pure,
 * client-safe).
 *
 * `telemetry_render_attempts.context_json` keeps, per Run, `gpu` (the
 * Spark's MemAvailable before submit and its lowest reading during the Run,
 * SwapFree's lowest, and two box-wide peaks that saturate near the pool and
 * say nothing about one package; lib/comfy/host-memory-watch.ts) and `engine`
 * (ComfyUI's version, torch, the device and ComfyUI's argv).
 *
 * The Cockpit already has a reader for `gpu` in lib/qa/gpu-memory-telemetry.ts,
 * and the Lab may not import lib/qa (tests/lab-purity.test.mjs keeps the QA
 * gates, which re-roll seeds, out of every Lab path). This is the same rule
 * restated for the one shape the Visualize tab reads: every key optional, and
 * an absent or malformed value is null, never zero, because zero free swap is
 * a real and alarming reading.
 */

export interface BenchMemoryTelemetry {
  readonly preSubmitMemAvailableMb: number | null;
  readonly minMemAvailableMb: number | null;
  readonly minMemFreeMb: number | null;
  readonly minSwapFreeMb: number | null;
  readonly memorySamples: number | null;
  /** Box-wide peaks in use (the unified pool read twice); they saturate and are not one Run's cost. */
  readonly peakInUseMb: number | null;
  readonly peaksAreBoxWide: boolean;
  /** MemAvailable the Run drew at its worst: before submit minus the lowest reading. */
  readonly drawdownMb: number | null;
}

export interface BenchEngineTelemetry {
  readonly comfyuiVersion: string | null;
  readonly pytorchVersion: string | null;
  readonly pythonVersion: string | null;
  readonly device: string | null;
  readonly argv: string | null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function benchMemoryTelemetry(context: unknown): BenchMemoryTelemetry | null {
  const gpu = record(record(context)?.gpu);
  if (!gpu) return null;
  const pre = numberOrNull(gpu.preSubmitMemAvailableMb);
  const min = numberOrNull(gpu.minMemAvailableMb);
  const vram = numberOrNull(gpu.vramPeakMb);
  const host = numberOrNull(gpu.hostPeakMb);
  return {
    preSubmitMemAvailableMb: pre,
    minMemAvailableMb: min,
    minMemFreeMb: numberOrNull(gpu.minMemFreeMb),
    minSwapFreeMb: numberOrNull(gpu.minSwapFreeMb),
    memorySamples: numberOrNull(gpu.memorySamples),
    peakInUseMb: vram ?? host,
    peaksAreBoxWide: gpu.peakScope === "box-wide",
    drawdownMb: pre !== null && min !== null ? pre - min : null,
  };
}

export function benchEngineTelemetry(context: unknown): BenchEngineTelemetry | null {
  const engine = record(record(context)?.engine);
  if (!engine) return null;
  return {
    comfyuiVersion: stringOrNull(engine.comfyuiVersion),
    pytorchVersion: stringOrNull(engine.pytorchVersion),
    pythonVersion: stringOrNull(engine.pythonVersion),
    device: stringOrNull(engine.device),
    argv: stringOrNull(engine.argv),
  };
}

export const MIB_PER_GIB = 1024;

/** MiB as GiB to one decimal, the way the plan quotes the drawdown (120,682 - 45,168 MiB = 73.7 GiB). */
export function gibText(mib: number): string {
  return `${(mib / MIB_PER_GIB).toFixed(1)} GiB`;
}
