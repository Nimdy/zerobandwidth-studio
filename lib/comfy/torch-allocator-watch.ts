/**
 * WHAT ONE PACKAGE HOLDS: THE TORCH ALLOCATOR, PER PROMPT (Visualize v2 T2-02).
 *
 * `trackGpuSample` (lib/comfy/client.ts) already fetches ComfyUI's
 * `/system_stats` once every 1.5 s across all pollers, and kept only the two
 * box-wide peaks. The same reply carries, for the first device,
 * `torch_vram_total` and `torch_vram_free`, which ComfyUI sets on CUDA to the
 * caching allocator's `reserved_bytes.all.current` and to reserved minus
 * `active_bytes.all.current` (comfy/model_management.py get_total_memory and
 * get_free_memory). So:
 *
 *   reserved = torch_vram_total           what torch's allocator holds
 *   active   = torch_vram_total - torch_vram_free   what live tensors use
 *
 * That answers what host-memory-watch.ts says its box-wide numbers cannot:
 * what ONE package holds. Kept here as a SERIES per prompt, not a peak,
 * bounded to TORCH_SERIES_MAX_BUCKETS buckets: when a series outgrows the
 * bound, neighbouring buckets are merged in pairs, each keeping the MINIMUM
 * and the MAXIMUM of both, so a one-sample dip or spike survives any number
 * of halvings (a stride would drop it). What it is, said with it everywhere:
 * the torch allocator's CURRENT values at 1.5 s samples (not its own peak
 * counters), excluding every allocation made outside torch.
 *
 * The flight seal (lib/lab/lab-flight-seal-server.ts) takes a prompt's series
 * when it seals the prompt. Nothing here reads or writes the database, and it
 * changes nothing the cockpit already recorded: `context_json.gpu` is not
 * touched. In memory only, bounded like the peak map (200 prompts).
 */

export const TORCH_SERIES_MAX_BUCKETS = 1_200;
export const TORCH_SERIES_PROMPT_CAP = 200;
export const TORCH_SERIES_SCOPE =
  "torch allocator (ComfyUI /system_stats torch_vram_total and torch_vram_free, first device): current values sampled at most every 1.5 s across all pollers, not the allocator's own peaks; excludes every allocation made outside torch";

/** One bucket of the series: one sample, or several merged with their extremes kept. */
export interface TorchAllocatorBucket {
  /** Epoch ms (cockpit clock) of the first and last sample in the bucket. */
  readonly t0Ms: number;
  readonly t1Ms: number;
  readonly samples: number;
  readonly reservedMinMb: number;
  readonly reservedMaxMb: number;
  readonly activeMinMb: number;
  readonly activeMaxMb: number;
}

export interface TorchAllocatorSeries {
  readonly scope: string;
  readonly clock: "cockpit";
  readonly device: string | null;
  readonly samples: number;
  /** How many times the series was halved to stay within its bound. */
  readonly halvings: number;
  readonly buckets: readonly TorchAllocatorBucket[];
}

interface MutableSeries {
  device: string | null;
  samples: number;
  halvings: number;
  buckets: TorchAllocatorBucket[];
}

const MB = 1_048_576;

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Reserved and active MiB from one `/system_stats` device, or null when the reply has no torch fields. */
export function torchAllocatorReading(device: unknown): { reservedMb: number; activeMb: number; device: string | null } | null {
  if (!device || typeof device !== "object") return null;
  const record = device as Record<string, unknown>;
  const total = finite(record.torch_vram_total);
  const free = finite(record.torch_vram_free);
  if (total === null || free === null || total < 0 || free < 0 || free > total) return null;
  return {
    reservedMb: Math.round(total / MB),
    activeMb: Math.round((total - free) / MB),
    device: typeof record.name === "string" ? record.name : null,
  };
}

function merge(left: TorchAllocatorBucket, right: TorchAllocatorBucket): TorchAllocatorBucket {
  return {
    t0Ms: Math.min(left.t0Ms, right.t0Ms),
    t1Ms: Math.max(left.t1Ms, right.t1Ms),
    samples: left.samples + right.samples,
    reservedMinMb: Math.min(left.reservedMinMb, right.reservedMinMb),
    reservedMaxMb: Math.max(left.reservedMaxMb, right.reservedMaxMb),
    activeMinMb: Math.min(left.activeMinMb, right.activeMinMb),
    activeMaxMb: Math.max(left.activeMaxMb, right.activeMaxMb),
  };
}

/**
 * Halve a series: neighbours merged in pairs, extremes kept (an odd last
 * bucket stays as it is). Pure; exported for the test that holds the dip.
 */
export function halveTorchBuckets(buckets: readonly TorchAllocatorBucket[]): TorchAllocatorBucket[] {
  const out: TorchAllocatorBucket[] = [];
  for (let index = 0; index < buckets.length; index += 2) {
    out.push(index + 1 < buckets.length ? merge(buckets[index], buckets[index + 1]) : buckets[index]);
  }
  return out;
}

/** Append one reading to a series, halving it when it outgrows `max`. Pure. */
export function appendTorchSample(
  series: { buckets: TorchAllocatorBucket[]; halvings: number; samples: number },
  tMs: number,
  reservedMb: number,
  activeMb: number,
  max: number = TORCH_SERIES_MAX_BUCKETS,
): void {
  series.buckets.push({ t0Ms: tMs, t1Ms: tMs, samples: 1, reservedMinMb: reservedMb, reservedMaxMb: reservedMb, activeMinMb: activeMb, activeMaxMb: activeMb });
  series.samples += 1;
  if (series.buckets.length > max) {
    series.buckets = halveTorchBuckets(series.buckets);
    series.halvings += 1;
  }
}

const STATE_KEY = "__zerobandwidthTorchAllocatorWatch";

function watches(): Map<string, MutableSeries> {
  const global = globalThis as typeof globalThis & { [STATE_KEY]?: Map<string, MutableSeries> };
  return global[STATE_KEY] ??= new Map();
}

/** One reading while a prompt is watched. Never throws: sampling is best-effort. */
export function recordTorchAllocatorSample(promptId: string, device: unknown, tMs: number = Date.now()): void {
  try {
    const reading = torchAllocatorReading(device);
    if (!reading) return;
    const map = watches();
    let series = map.get(promptId);
    if (!series) {
      series = { device: reading.device, samples: 0, halvings: 0, buckets: [] };
      map.set(promptId, series);
      if (map.size > TORCH_SERIES_PROMPT_CAP) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
    }
    appendTorchSample(series, tMs, reading.reservedMb, reading.activeMb);
  } catch {
    /* never touch the poll path */
  }
}

function frozen(series: MutableSeries): TorchAllocatorSeries {
  return {
    scope: TORCH_SERIES_SCOPE,
    clock: "cockpit",
    device: series.device,
    samples: series.samples,
    halvings: series.halvings,
    buckets: Object.freeze([...series.buckets]),
  };
}

/** A prompt's series so far, without clearing it. */
export function peekTorchAllocatorSeries(promptId: string): TorchAllocatorSeries | null {
  const series = watches().get(promptId);
  return series ? frozen(series) : null;
}

/** Collect (and clear) a prompt's series; null when nothing was sampled for it. */
export function takeTorchAllocatorSeries(promptId: string): TorchAllocatorSeries | null {
  const map = watches();
  const series = map.get(promptId) ?? null;
  map.delete(promptId);
  return series ? frozen(series) : null;
}
