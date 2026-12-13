/**
 * Runtime POLICY derived from facts.
 *
 * A profile is not qualification evidence. `generationQualified` is true only
 * for first-party hosts with measured receipts: the 5090 path, and Spark after
 * the 2026-09-13 Z-Image still plus D0 LTX. Generic NVIDIA stays conservative.
 */

import { PHYSICAL_VRAM_BYTES } from "@/lib/comfy/vram-headroom";
import {
  interpretHardwareSnapshot,
  type HardwareFacts,
  GIB,
} from "./facts";
import { collectHardwareSnapshot } from "./snapshot";

export const FIRST_PARTY_PROFILE_IDS = ["rtx5090", "dgx-spark", "generic-nvidia"] as const;
export type FirstPartyProfileId = (typeof FIRST_PARTY_PROFILE_IDS)[number];

export const RTX5090_ZIMAGE_MIN_FREE_BYTES = 22 * GIB;
/** Empty-card proof on the 32GB 5090. Do not lower without a measured peak. */
export const RTX5090_LTX_MIN_FREE_BYTES = 29 * GIB;
export const RTX5090_HEAVY_LIBRARY_MIN_FREE_BYTES = 29 * GIB;

/**
 * Spark Studio admits against MemAvailable, not 5090 empty-card VRAM.
 * D2 still had ~37 GiB MemAvailable under BF16; 24 GiB remaining is the floor.
 */
export const SPARK_ZIMAGE_MIN_FREE_BYTES = 16 * GIB;
export const SPARK_LTX_MIN_FREE_BYTES = 24 * GIB;
/** BF16 distilled + Gemma is ~65 GiB of weights; admit only with more headroom than INT8. */
export const SPARK_LTX_BF16_MIN_FREE_BYTES = 32 * GIB;
export const SPARK_HEAVY_LIBRARY_MIN_FREE_BYTES = 24 * GIB;

export type VramHeadroomSource = "comfy-conservative" | "host-meminfo";

/**
 * Flags `~/ComfyUI/start.sh` actually execs on the 5090. Spark D0 copies these
 * until a measured D1 says otherwise. Do not "optimize" them here.
 */
export const RTX5090_COMFY_LAUNCH_FLAGS = Object.freeze([
  "--listen",
  "127.0.0.1",
  "--port",
  "8188",
  "--disable-cuda-malloc",
  "--lowvram",
  "--disable-pinned-memory",
  "--disable-dynamic-vram",
  "--reserve-vram",
  "3",
  "--enable-cors-header",
  "http://localhost:3000",
]) as readonly string[];

/**
 * Spark STUDIO Comfy. `--gpu-only` keeps the still engines (Z-Image, FLUX.2
 * klein) and LTX on GB10; Qwen is refused on this profile by
 * workflow-hosts.json (2026-09-23). Do not copy 5090 `--lowvram` /
 * `--disable-dynamic-vram` / `--reserve-vram 3`: those made Comfy estimate
 * ~14 GiB usable on unified memory and offload LTX to CPU (10m57s clip vs D0
 * ~5.6 min). The cost of `--gpu-only` is the BF16 pair: it OOM-killed ComfyUI
 * at load on 2026-09-14 and again 2026-09-26, and completed only under the D0
 * flags (MEASURED_REFERENCE §8c).
 *
 * No `--enable-cors-header` (owner's security decision, 2026-11-23): it
 * replaces ComfyUI's own cross-site check, so a page in a browser on the Spark
 * could queue workflows. The 5090's flags above keep it; that lane is frozen.
 * The guardian never compares this list with the running ComfyUI: it reads the
 * memory policy from the live argv's memory flags alone
 * (`comfyMemoryPolicyFromArgv`), so a ComfyUI started by the old launcher still
 * reads as `studio` until it is restarted.
 *
 * `--disable-partner-nodes` (2026-11-23): no shipped template or Lab package
 * uses a partner (paid API) node. The launcher passes it only to a ComfyUI
 * that declares it (v0.45 on); the v0.34 rollback install would refuse it.
 */
export const SPARK_COMFY_LAUNCH_FLAGS = Object.freeze([
  "--listen",
  "127.0.0.1",
  "--port",
  "8188",
  "--disable-cuda-malloc",
  "--gpu-only",
  "--disable-partner-nodes",
]) as readonly string[];

export interface RuntimePolicy {
  readonly id: FirstPartyProfileId;
  readonly physicalVramBytes: number;
  readonly zImageMinFreeBytes: number;
  readonly ltxMinFreeBytes: number;
  readonly heavyLibraryMinFreeBytes: number;
  readonly comfyLaunchFlags: readonly string[];
  /** First-party measured generation exists for this profile. */
  readonly generationQualified: boolean;
  /** Skip /free on engine switch. Spark can hold still + clip weights together. */
  readonly keepModelsResident: boolean;
  readonly vramHeadroom: VramHeadroomSource;
}

export function isFirstPartyProfileId(value: unknown): value is FirstPartyProfileId {
  return (
    typeof value === "string"
    && (FIRST_PARTY_PROFILE_IDS as readonly string[]).includes(value)
  );
}

/**
 * WHICH HOSTS MAY ANSWER A DIRECTOR TURN WITH THE PLANNER MODEL (wave 2 U6, owner decision 2026-11-24: "DGX Spark
 * ONLY. The RTX 5090 and generic profiles keep today's 4B pipeline unchanged"). Only the Spark runs the 35B planner as
 * a service. On every other profile the Director's model routing reads nothing about a planner and every turn is
 * answered exactly as before (`lib/director/model-routing.ts`); the 5090's is pinned in tests/rtx5090-lane-frozen.
 * Not a field of `RuntimePolicy`, which the frozen lane pins whole.
 */
export const DIRECTOR_PLANNER_ROUTING_PROFILES: readonly FirstPartyProfileId[] = Object.freeze(["dgx-spark"]);

export function directorPlannerRoutingAllowed(id: FirstPartyProfileId): boolean {
  return DIRECTOR_PLANNER_ROUTING_PROFILES.includes(id);
}

/** Header-facing name. Loopback Comfy URLs are identical on every box. */
export function hostLabelForProfileId(id: FirstPartyProfileId): string {
  if (id === "rtx5090") return "RTX 5090";
  if (id === "dgx-spark") return "DGX Spark";
  return "NVIDIA";
}

export function resolveProfileId(facts: HardwareFacts): FirstPartyProfileId {
  const name = facts.gpus[0]?.name ?? "";
  if (/GeForce RTX 5090/i.test(name)) return "rtx5090";
  if (/GB10|DGX Spark/i.test(name)) return "dgx-spark";
  return "generic-nvidia";
}

function rtx5090Policy(): RuntimePolicy {
  return {
    id: "rtx5090",
    physicalVramBytes: PHYSICAL_VRAM_BYTES,
    zImageMinFreeBytes: RTX5090_ZIMAGE_MIN_FREE_BYTES,
    ltxMinFreeBytes: RTX5090_LTX_MIN_FREE_BYTES,
    heavyLibraryMinFreeBytes: RTX5090_HEAVY_LIBRARY_MIN_FREE_BYTES,
    comfyLaunchFlags: RTX5090_COMFY_LAUNCH_FLAGS,
    generationQualified: true,
    keepModelsResident: false,
    vramHeadroom: "comfy-conservative",
  };
}

function sparkPolicy(facts: HardwareFacts | null): RuntimePolicy {
  const capacity = facts?.physicalCapacityBytes;
  return {
    id: "dgx-spark",
    physicalVramBytes:
      typeof capacity === "number" && capacity > 0 ? capacity : PHYSICAL_VRAM_BYTES,
    zImageMinFreeBytes: SPARK_ZIMAGE_MIN_FREE_BYTES,
    ltxMinFreeBytes: SPARK_LTX_MIN_FREE_BYTES,
    heavyLibraryMinFreeBytes: SPARK_HEAVY_LIBRARY_MIN_FREE_BYTES,
    comfyLaunchFlags: SPARK_COMFY_LAUNCH_FLAGS,
    generationQualified: true,
    keepModelsResident: true,
    vramHeadroom: "host-meminfo",
  };
}

/**
 * The card size the conservative guardian may assume on an unrecognized host.
 *
 * `physicalCapacityBytes` is host MemTotal whenever nvidia-smi is missing,
 * fails, or reports `[N/A]` (memory model `unified` or `unknown`). Host RAM is
 * not a card: on the 5090 WSL box it reads ~47 GiB, and a 47 GiB "card" with
 * 17 GiB of Qwen still resident passes the 29 GiB LTX floor, which is the
 * 2026-09-06 freeze. Only a discrete GPU's own reported memory may raise the
 * assumption above the 32 GiB reference card.
 */
function conservativePhysicalVramBytes(facts: HardwareFacts | null): number {
  const capacity = facts?.physicalCapacityBytes;
  if (
    facts?.memoryModel === "discrete"
    && facts.gpus[0]?.memoryReported === true
    && typeof capacity === "number"
    && capacity > 0
  ) {
    return capacity;
  }
  return PHYSICAL_VRAM_BYTES;
}

function conservativePolicy(
  id: Exclude<FirstPartyProfileId, "rtx5090" | "dgx-spark">,
  facts: HardwareFacts | null,
): RuntimePolicy {
  return {
    id,
    physicalVramBytes: conservativePhysicalVramBytes(facts),
    zImageMinFreeBytes: RTX5090_ZIMAGE_MIN_FREE_BYTES,
    ltxMinFreeBytes: RTX5090_LTX_MIN_FREE_BYTES,
    heavyLibraryMinFreeBytes: RTX5090_HEAVY_LIBRARY_MIN_FREE_BYTES,
    comfyLaunchFlags: RTX5090_COMFY_LAUNCH_FLAGS,
    generationQualified: false,
    keepModelsResident: false,
    vramHeadroom: "comfy-conservative",
  };
}

export function resolveRuntimePolicy(facts: HardwareFacts): RuntimePolicy {
  const id = resolveProfileId(facts);
  if (id === "rtx5090") return rtx5090Policy();
  if (id === "dgx-spark") return sparkPolicy(facts);
  return conservativePolicy(id, facts);
}

export function runtimePolicyForProfileId(
  id: FirstPartyProfileId,
  facts: HardwareFacts | null = null,
): RuntimePolicy {
  if (id === "rtx5090") return rtx5090Policy();
  if (id === "dgx-spark") return sparkPolicy(facts);
  return conservativePolicy(id, facts);
}

let cachedPolicy: RuntimePolicy | null = null;
let cachedPolicySource: "env" | "facts" | "fallback" | null = null;

export function resetRuntimePolicyCache(): void {
  cachedPolicy = null;
  cachedPolicySource = null;
}

export function currentRuntimePolicySource(): "env" | "facts" | "fallback" {
  currentRuntimePolicy();
  return cachedPolicySource ?? "facts";
}

/**
 * Process-wide policy. Tests and each machine's `.env.local` pin
 * `COCKPIT_HARDWARE_PROFILE` so 5090 floors cannot drift onto Spark or back.
 * Unpinned live hosts interpret facts. Probe failure is conservative
 * generic-nvidia, never a throw into the guardian.
 */
export function currentRuntimePolicy(): RuntimePolicy {
  if (cachedPolicy) return cachedPolicy;
  const override = process.env.COCKPIT_HARDWARE_PROFILE;
  if (isFirstPartyProfileId(override)) {
    cachedPolicy = runtimePolicyForProfileId(override, null);
    cachedPolicySource = "env";
    return cachedPolicy;
  }
  try {
    cachedPolicy = resolveRuntimePolicy(interpretHardwareSnapshot(collectHardwareSnapshot()));
    cachedPolicySource = "facts";
    return cachedPolicy;
  } catch {
    cachedPolicy = runtimePolicyForProfileId("generic-nvidia", null);
    cachedPolicySource = "fallback";
    return cachedPolicy;
  }
}
