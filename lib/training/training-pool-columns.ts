/**
 * A TRAINING RUN'S POOL (Training Studio §5.6, B18; issue #181). Client-safe
 * and pure: the supervisor's memory.jsonl and nvsmi.jsonl points, as the
 * columns the Train tab's Pool draws in Machine mode's language.
 *
 * One column per memory sample. Stacked up from 0: the TRAINER'S CUDA memory
 * (nvidia-smi's used memory, summed over the trainer's own process group, the
 * nearest sample within `matchMs`), then UNATTRIBUTED: MemTotal minus
 * MemAvailable minus that, everything used that no counter here names (the
 * kernel, ComfyUI, the page cache the kernel will not give back, the trainer's
 * host-side memory). MemAvailable HANGS DOWN from MemTotal, as in Machine
 * mode, so the watchdog's floor (measured down from MemTotal) is read against
 * its lower edge. The trainer's resident memory (RSS) is a LINE, never a band:
 * on the GB10's unified memory G0's RSS passed its pool drop, so a band would
 * count memory twice. Swap used is a thin line.
 *
 * When the trainer's CUDA memory passes what the kernel says is used (MemTotal
 * minus MemAvailable), the counters overlap and the second is ACCOUNTING OPEN,
 * drawn as Machine mode draws it: the stretch both claim, hatched. Nothing is
 * clamped, averaged or invented; a counter not read at a second is null there.
 */

import type { TrainingMemoryPoint, TrainingNvsmiPoint } from "@/lib/training/training-live";

export type TrainingPoolState = "closed" | "open" | "no-total" | "not-read";

export interface TrainingPoolColumn {
  readonly tMs: number;
  readonly launchId: string | null;
  readonly memTotalMiB: number | null;
  readonly memAvailableMiB: number | null;
  readonly trainerCudaMiB: number | null;
  readonly rssMiB: number | null;
  readonly swapUsedMiB: number | null;
  /** MemTotal minus MemAvailable minus the trainer's CUDA memory, when every one was read and it is not negative. */
  readonly unattributedMiB: number | null;
  /** How far the trainer's CUDA memory passes MemTotal minus MemAvailable (an open second), else null. */
  readonly overlapMiB: number | null;
  readonly state: TrainingPoolState;
  /** More than one sample merged into this point (older than the live window): least available, most used. */
  readonly samples: number;
}

/** The nvidia-smi point nearest `tMs` within `matchMs`, or null. Both lists are in time order. */
function nearest(points: readonly { readonly ms: number; readonly point: TrainingNvsmiPoint }[], tMs: number, matchMs: number): TrainingNvsmiPoint | null {
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (points[mid].ms < tMs) low = mid + 1;
    else high = mid;
  }
  let best: { ms: number; point: TrainingNvsmiPoint } | null = null;
  for (const candidate of [points[low - 1], points[low], points[low + 1]]) {
    if (!candidate) continue;
    if (Math.abs(candidate.ms - tMs) > matchMs) continue;
    if (!best || Math.abs(candidate.ms - tMs) < Math.abs(best.ms - tMs)) best = candidate;
  }
  return best?.point ?? null;
}

export function trainingPoolColumns(memory: readonly TrainingMemoryPoint[], nvsmi: readonly TrainingNvsmiPoint[], matchMs = 5_000): readonly TrainingPoolColumn[] {
  const nv = nvsmi
    .map((point) => ({ ms: Date.parse(point.at), point }))
    .filter((entry) => Number.isFinite(entry.ms))
    .sort((a, b) => a.ms - b.ms);
  const out: TrainingPoolColumn[] = [];
  for (const point of memory) {
    const tMs = Date.parse(point.at);
    if (!Number.isFinite(tMs)) continue;
    const gpu = nearest(nv, tMs, matchMs);
    const cuda = gpu && gpu.error === null ? gpu.trainerUsedMiB : null;
    const total = point.memTotalMiB;
    const available = point.memAvailableMiB;
    const swapUsed = point.swapTotalMiB !== null && point.swapFreeMiB !== null ? Math.max(0, point.swapTotalMiB - point.swapFreeMiB) : null;
    let state: TrainingPoolState;
    let unattributed: number | null = null;
    let overlap: number | null = null;
    if (total === null) state = "no-total";
    else if (available === null) state = "not-read";
    else {
      const used = total - available;
      if (cuda !== null && cuda > used) {
        state = "open";
        overlap = cuda - used;
      } else {
        state = "closed";
        unattributed = used - (cuda ?? 0);
      }
    }
    out.push(Object.freeze({
      tMs,
      launchId: point.launchId,
      memTotalMiB: total,
      memAvailableMiB: available,
      trainerCudaMiB: cuda,
      rssMiB: point.rssMiB,
      swapUsedMiB: swapUsed,
      unattributedMiB: unattributed,
      overlapMiB: overlap,
      state,
      samples: point.samples,
    }));
  }
  return Object.freeze(out);
}

/** The least MemAvailable the run has recorded, and when: the number the watchdog's floor is read against. */
export function leastAvailable(columns: readonly TrainingPoolColumn[]): { readonly mib: number; readonly tMs: number } | null {
  let best: { mib: number; tMs: number } | null = null;
  for (const column of columns) {
    if (column.memAvailableMiB === null) continue;
    if (!best || column.memAvailableMiB < best.mib) best = { mib: column.memAvailableMiB, tMs: column.tMs };
  }
  return best;
}
