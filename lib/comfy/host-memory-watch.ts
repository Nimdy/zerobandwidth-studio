import "server-only";
import { readFileSync } from "node:fs";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";

/**
 * THE SPARK'S MEMORY, PER RUN (DGX unlock audit, 2026-09-26).
 *
 * `trackGpuSample` records `vramPeakMb` and `hostPeakMb` from ComfyUI's
 * `/system_stats`. On the 5090 those are the card and the WSL host, two pools.
 * On the GB10 they are the SAME pool read twice, box-wide, including the
 * helper brains: they saturate near 122 GB and cannot say what one package
 * costs. Every Spark OOM on record (2026-09-14, 09-25, 09-26) passed its
 * pre-load floor, and afterwards nothing recorded how low memory went.
 *
 * So on `dgx-spark` each Run also carries, in `context_json.gpu`:
 *   preSubmitMemAvailableMb   MemAvailable read just before POST /prompt
 *   minMemAvailableMb         the lowest MemAvailable any status poll saw
 *   minMemFreeMb              the lowest MemFree (what ComfyUI sizes loads by)
 *   minSwapFreeMb             the lowest SwapFree (0 means the next spike OOMs)
 *   memorySamples             how many polls read /proc/meminfo
 *   peakScope: "box-wide"     so nobody reads the two peaks as a package's own
 *
 * The per-Run cost is `preSubmit - min`. It is sampled at the status-poll
 * cadence (one reading per 1.5 s across all pollers), so a dip shorter than
 * that can be missed; it is a floor on how bad it got, never a ceiling.
 *
 * Nothing here runs on any other profile: no reading, no key. The 5090's
 * `context_json.gpu` is byte-identical to before, which
 * tests/spark-memory-telemetry.test.mjs holds against a stored key set.
 * Every key is optional on read (`lib/qa/gpu-memory-telemetry.ts`).
 */

export interface HostMemoryReading {
  readonly memAvailableMb: number | null;
  readonly memFreeMb: number | null;
  readonly swapFreeMb: number | null;
}

export interface HostMemoryWatchRecord {
  readonly peakScope: "box-wide";
  readonly preSubmitMemAvailableMb: number | null;
  readonly minMemAvailableMb: number | null;
  readonly minMemFreeMb: number | null;
  readonly minSwapFreeMb: number | null;
  readonly memorySamples: number;
}

/** Raw byte counters for immutable receipts; the legacy telemetry projection stays in MiB. */
export interface HostMemoryBytes {
  readonly memAvailableBytes: number | null;
  readonly memFreeBytes: number | null;
  readonly swapFreeBytes: number | null;
}
export interface HostMemorySample {
  readonly reading: HostMemoryReading;
  readonly bytes: HostMemoryBytes;
}

type MeminfoReader = () => string;

const procMeminfo: MeminfoReader = () => readFileSync("/proc/meminfo", "utf8");
let meminfoReader: MeminfoReader = procMeminfo;

/**
 * Replace how /proc/meminfo is read; null restores the real file. The seam a
 * test drives the Spark path through without a Spark. Nothing in the product
 * calls it.
 */
export function setMeminfoReader(reader: MeminfoReader | null): void {
  meminfoReader = reader ?? procMeminfo;
}

/** MemAvailable, MemFree and SwapFree in MiB, each null when its line is absent. */
export function parseHostMemoryBytes(meminfo: string): HostMemoryBytes {
  const bytes = (key: string): number | null => {
    const match = new RegExp(`^${key}:\\s+(\\d+) kB$`, "m").exec(meminfo);
    if (!match) return null;
    const value = Number(match[1]) * 1024;
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  };
  return { memAvailableBytes: bytes("MemAvailable"), memFreeBytes: bytes("MemFree"), swapFreeBytes: bytes("SwapFree") };
}

export function parseHostMemoryReading(meminfo: string): HostMemoryReading {
  const bytes = parseHostMemoryBytes(meminfo);
  const mb = (value: number | null) => value === null ? null : Math.round(value / 1_048_576);
  return { memAvailableMb: mb(bytes.memAvailableBytes), memFreeMb: mb(bytes.memFreeBytes), swapFreeMb: mb(bytes.swapFreeBytes) };
}

/** Only the unified-memory profile watches: everywhere else the two peaks already mean what they say. */
function watching(): boolean {
  return currentRuntimePolicy().id === "dgx-spark";
}

function readSample(): HostMemorySample | null {
  try {
    const text = meminfoReader();
    return { reading: parseHostMemoryReading(text), bytes: parseHostMemoryBytes(text) };
  } catch {
    return null;
  }
}

interface Watch {
  preSubmitMemAvailableMb: number | null;
  minMemAvailableMb: number | null;
  minMemFreeMb: number | null;
  minSwapFreeMb: number | null;
  memorySamples: number;
}

const watches = new Map<string, Watch>();

function watchFor(promptId: string): Watch {
  let watch = watches.get(promptId);
  if (!watch) {
    watch = { preSubmitMemAvailableMb: null, minMemAvailableMb: null, minMemFreeMb: null, minSwapFreeMb: null, memorySamples: 0 };
    watches.set(promptId, watch);
    // Bounded like the peak map: a Run nobody finalized ages out.
    if (watches.size > 200) {
      const first = watches.keys().next().value;
      if (first) watches.delete(first);
    }
  }
  return watch;
}

function lower(current: number | null, next: number | null): number | null {
  if (next === null) return current;
  return current === null ? next : Math.min(current, next);
}

/** The same single host read, retaining exact counters for an execution receipt. */
export function readHostMemorySampleBeforeSubmit(): HostMemorySample | null {
  return watching() ? readSample() : null;
}

/** Bind the pre-submit reading to the prompt ComfyUI accepted. */
export function recordHostMemorySubmitted(promptId: string, reading: HostMemoryReading | null): void {
  if (!reading) return;
  watchFor(promptId).preSubmitMemAvailableMb = reading.memAvailableMb;
}

/**
 * One reading while the prompt is in flight. Called from the same throttled
 * sample as the peaks, BEFORE ComfyUI is asked anything, so a ComfyUI that is
 * dying of memory still leaves the reading that explains it.
 */
export function sampleHostMemory(promptId: string): HostMemoryBytes | null {
  if (!watching()) return null;
  const sample = readSample();
  if (!sample) return null;
  const { reading } = sample;
  const watch = watchFor(promptId);
  watch.minMemAvailableMb = lower(watch.minMemAvailableMb, reading.memAvailableMb);
  watch.minMemFreeMb = lower(watch.minMemFreeMb, reading.memFreeMb);
  watch.minSwapFreeMb = lower(watch.minSwapFreeMb, reading.swapFreeMb);
  watch.memorySamples += 1;
  return sample.bytes;
}

/**
 * What has been watched for a prompt so far, WITHOUT clearing it: the finalizer
 * still collects it into the Run's telemetry. The shot clip lane quotes it when
 * it settles a prompt ComfyUI lost, because a ComfyUI killed for memory is the
 * usual reason and these are the numbers that say so. Null when nothing was.
 */
export function peekHostMemoryWatch(promptId: string): HostMemoryWatchRecord | null {
  const watch = watches.get(promptId);
  return watch ? { peakScope: "box-wide", ...watch } : null;
}

/** Collect (and clear) what was watched for a prompt; null when nothing was. */
export function takeHostMemoryWatch(promptId: string): HostMemoryWatchRecord | null {
  const watch = watches.get(promptId) ?? null;
  watches.delete(promptId);
  if (!watch) return null;
  return { peakScope: "box-wide", ...watch };
}

/** Whether a run recorded on this host carries box-wide peaks rather than a card's own. */
export function gpuPeaksAreBoxWide(): boolean {
  return watching();
}
