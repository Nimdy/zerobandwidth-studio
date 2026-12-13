/**
 * Hardware FACTS. Detected, not chosen.
 *
 * A fact is something a probe can read from the host. Policy (floors, Comfy
 * flags, qualified recipes) lives in `profiles.ts`. Do not resolve "what should
 * we run" here, and do not read `nvidia-smi memory.total` as capacity on GB10:
 * unified memory reports `[N/A]`.
 */

export const KIB = 1024;
export const MIB = 1024 * 1024;
export const GIB = 1024 * 1024 * 1024;

export type CpuArch = "x86_64" | "aarch64" | "other";
export type HostTopology = "wsl2" | "native-linux" | "other";
export type MemoryModel = "discrete" | "unified" | "unknown";

export interface HardwareSnapshot {
  readonly arch: string;
  readonly kernelRelease: string;
  readonly meminfo: string;
  /** `nvidia-smi --query-gpu=name,driver_version,memory.total,compute_cap --format=csv,noheader,nounits` */
  readonly nvidiaSmiCsv: string | null;
  /** Optional full `nvidia-smi` header text (CUDA Version lives there, not in the CSV). */
  readonly nvidiaSmiBanner: string | null;
}

export interface GpuFact {
  readonly name: string;
  readonly driverVersion: string | null;
  readonly computeCapability: string | null;
  readonly sm: string | null;
  /** Discrete VRAM in MiB when nvidia-smi reports a number. Null on `[N/A]`. */
  readonly memoryTotalMiB: number | null;
  readonly memoryReported: boolean;
}

export interface HardwareFacts {
  readonly arch: CpuArch;
  readonly topology: HostTopology;
  readonly gpuCount: number;
  readonly gpus: readonly GpuFact[];
  readonly memoryModel: MemoryModel;
  /**
   * Usable pool in bytes: discrete VRAM when reported, otherwise host MemTotal
   * for unified memory. Null when neither can be read.
   */
  readonly physicalCapacityBytes: number | null;
  readonly driverVersion: string | null;
  readonly cudaVersion: string | null;
  readonly hostMemTotalBytes: number | null;
  readonly hostMemAvailableBytes: number | null;
  readonly swapTotalBytes: number | null;
  readonly swapUsedBytes: number | null;
}

export function classifyArch(unameMachine: string): CpuArch {
  const m = unameMachine.trim().toLowerCase();
  if (m === "x86_64" || m === "amd64" || m === "x64") return "x86_64";
  if (m === "aarch64" || m === "arm64") return "aarch64";
  return "other";
}

export function classifyTopology(kernelRelease: string): HostTopology {
  const k = kernelRelease.toLowerCase();
  if (k.includes("microsoft") && k.includes("wsl2")) return "wsl2";
  if (k.includes("microsoft")) return "other";
  if (k.length > 0) return "native-linux";
  return "other";
}

function meminfoKb(meminfo: string, key: string): number | null {
  const match = new RegExp(`^${key}:\\s+(\\d+)\\s+kB$`, "m").exec(meminfo);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : null;
}

export function parseMeminfoBytes(meminfo: string): {
  hostMemTotalBytes: number | null;
  hostMemAvailableBytes: number | null;
  swapTotalBytes: number | null;
  swapUsedBytes: number | null;
} {
  const total = meminfoKb(meminfo, "MemTotal");
  const available = meminfoKb(meminfo, "MemAvailable");
  const swapTotal = meminfoKb(meminfo, "SwapTotal");
  const swapFree = meminfoKb(meminfo, "SwapFree");
  return {
    hostMemTotalBytes: total == null ? null : total * KIB,
    hostMemAvailableBytes: available == null ? null : available * KIB,
    swapTotalBytes: swapTotal == null ? null : swapTotal * KIB,
    swapUsedBytes:
      swapTotal == null || swapFree == null ? null : Math.max(0, swapTotal - swapFree) * KIB,
  };
}

function parseMiB(raw: string): number | null {
  const s = raw.trim();
  if (!s || s === "[N/A]" || s.toLowerCase() === "n/a") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function smFromComputeCap(cap: string | null): string | null {
  if (!cap) return null;
  const m = /^(\d+)\.(\d+)$/.exec(cap.trim());
  if (!m) return null;
  return `sm_${m[1]}${m[2]}`;
}

export function parseNvidiaSmiCsv(csv: string | null): GpuFact[] {
  if (csv == null || !csv.trim()) return [];
  const gpus: GpuFact[] = [];
  for (const line of csv.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cols = trimmed.split(",").map((c) => c.trim());
    if (cols.length < 4) continue;
    const [name, driver, memory, cap] = cols;
    if (!name) continue;
    const memoryTotalMiB = parseMiB(memory ?? "");
    const computeCapability = cap && cap !== "[N/A]" && cap.toLowerCase() !== "n/a" ? cap : null;
    gpus.push({
      name,
      driverVersion: driver && driver !== "[N/A]" ? driver : null,
      computeCapability,
      sm: smFromComputeCap(computeCapability),
      memoryTotalMiB,
      memoryReported: memoryTotalMiB != null,
    });
  }
  return gpus;
}

export function parseCudaVersionFromBanner(banner: string | null): string | null {
  if (!banner) return null;
  const m = /CUDA Version:\s*([0-9.]+)/.exec(banner);
  return m ? m[1] : null;
}

export function classifyMemoryModel(gpu: GpuFact | null, arch: CpuArch): MemoryModel {
  if (!gpu) return "unknown";
  if (gpu.memoryReported) return "discrete";
  const n = gpu.name.toLowerCase();
  if (n.includes("gb10") || n.includes("dgx spark")) return "unified";
  if (!gpu.memoryReported && arch === "aarch64" && n.includes("nvidia")) return "unified";
  return "unknown";
}

export function interpretHardwareSnapshot(snapshot: HardwareSnapshot): HardwareFacts {
  const arch = classifyArch(snapshot.arch);
  const topology = classifyTopology(snapshot.kernelRelease);
  const mem = parseMeminfoBytes(snapshot.meminfo);
  const gpus = parseNvidiaSmiCsv(snapshot.nvidiaSmiCsv);
  const primary = gpus[0] ?? null;
  const memoryModel = classifyMemoryModel(primary, arch);
  const discreteBytes =
    primary?.memoryTotalMiB != null ? Math.round(primary.memoryTotalMiB * MIB) : null;
  const physicalCapacityBytes =
    memoryModel === "unified"
      ? mem.hostMemTotalBytes
      : memoryModel === "discrete"
        ? discreteBytes
        : discreteBytes ?? mem.hostMemTotalBytes;
  return {
    arch,
    topology,
    gpuCount: gpus.length,
    gpus,
    memoryModel,
    physicalCapacityBytes,
    driverVersion: primary?.driverVersion ?? null,
    cudaVersion: parseCudaVersionFromBanner(snapshot.nvidiaSmiBanner),
    hostMemTotalBytes: mem.hostMemTotalBytes,
    hostMemAvailableBytes: mem.hostMemAvailableBytes,
    swapTotalBytes: mem.swapTotalBytes,
    swapUsedBytes: mem.swapUsedBytes,
  };
}
