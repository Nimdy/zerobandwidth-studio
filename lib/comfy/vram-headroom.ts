/**
 * Honest free-VRAM for the 32GB card.
 *
 * ComfyUI's `devices[0].vram_free` is `torch.cuda.mem_get_info()` plus unused
 * torch cache. On this WSL/WDDM box that number can read as "enough for LTX"
 * while twenty gigabytes of Qwen are still resident — measured 2026-09-06:
 * Comfy logged "Unloaded partially… 19889 MB remains loaded", then LTXAV
 * loaded 20487 MB on top, and the 32GB card oversubscribed until WSL froze
 * and the owner had to reboot.
 *
 * The dedicated card is 32GB. WDDM can report a larger shared budget, so
 * reported-free of 24–28GB with ~20GB used is a lie we already paid for.
 * Free for the guardian is the smaller of what Comfy reported and what is
 * left of the physical card after (vram_total - vram_free).
 *
 * `torch_vram_free` is unused allocator cache, not remaining GPU memory, and
 * is ~0 on an empty card — it must not be the floor.
 */

export const GB = 1_073_741_824;

/** Dedicated VRAM of the reference 5090. Not the WDDM shared budget. */
export const PHYSICAL_VRAM_BYTES = 32 * GB;

/**
 * Consecutive honest-free readings required before a heavy load proceeds.
 * A single spike is how a 24GB LTX floor believed the card was empty.
 */
export const HEADROOM_CONFIRM_READINGS = 3;

export interface ComfyDeviceVram {
  readonly vram_total?: number;
  readonly vram_free?: number;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Honest free bytes from one `/system_stats` device, or null when unreadable.
 *
 * Pure: the guardian calls exactly this. A WDDM-inflated total with 20GB used
 * must come back under 24GB so LTX cannot load on top of leftover Qwen.
 */
export function conservativeFreeVramBytes(
  device: ComfyDeviceVram | null | undefined,
  physicalBytes: number = PHYSICAL_VRAM_BYTES,
): number | null {
  if (device == null) return null;
  const reportedFree = finiteNumber(device.vram_free);
  if (reportedFree == null) return null;
  const total = finiteNumber(device.vram_total);
  if (total == null || total <= 0) return reportedFree;
  const used = Math.max(0, total - reportedFree);
  const physicalFree = physicalBytes - used;
  return Math.min(reportedFree, physicalFree);
}

export type HeavyVramDecision = "proceed" | "refuse";

/**
 * May a heavy engine (Qwen, LTX) load given this honest free reading?
 *
 * Unreadable is a refusal. Proceeding on null is how LTX loaded on top of
 * Qwen when `/system_stats` blipped. z-image does not use this: it still
 * warns-and-proceeds on a tight card because it fits in the slack.
 */
export function heavyVramAllowsLoad(
  freeBytes: number | null,
  minFreeBytes: number,
): HeavyVramDecision {
  if (freeBytes == null || freeBytes < minFreeBytes) return "refuse";
  return "proceed";
}

/** Reset the confirm-streak on a miss; increment on a hit. */
export function nextHeadroomStreak(
  previousStreak: number,
  freeBytes: number | null,
  minFreeBytes: number,
): number {
  if (freeBytes != null && freeBytes >= minFreeBytes) return previousStreak + 1;
  return 0;
}
