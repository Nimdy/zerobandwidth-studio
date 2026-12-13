import "server-only";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { MIB, parseMeminfoBytes } from "@/lib/system/hardware/facts";

const QUERY = [
  "name",
  "utilization.gpu",
  "utilization.memory",
  "memory.used",
  "memory.total",
  "temperature.gpu",
  "power.draw",
  "power.limit",
  "fan.speed",
].join(",");

export type GpuMemoryKind = "discrete" | "unified";

export interface GpuStats {
  available: boolean;
  name?: string;
  utilGpu?: number | null;
  utilMem?: number | null;
  memUsedMB?: number | null;
  memTotalMB?: number | null;
  memUsedPct?: number | null;
  memoryKind?: GpuMemoryKind;
  tempC?: number | null;
  powerW?: number | null;
  powerLimitW?: number | null;
  fanPct?: number | null;
  detail?: string;
}

function num(v: string): number | null {
  const s = v.trim();
  if (!s || s === "[N/A]" || s.toLowerCase() === "n/a") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function readMeminfo(): string | null {
  try {
    return readFileSync("/proc/meminfo", "utf8");
  } catch {
    return null;
  }
}

/** GB10 reports nvidia-smi memory.total as [N/A]; host MemTotal is the pool. */
export function attachUnifiedHostMemory(stats: GpuStats, meminfo: string | null): GpuStats {
  if (!stats.available) return stats;
  if (stats.memUsedMB != null && stats.memTotalMB != null) {
    return { ...stats, memoryKind: stats.memoryKind ?? "discrete" };
  }
  if (!meminfo) return stats;
  const mem = parseMeminfoBytes(meminfo);
  if (mem.hostMemTotalBytes == null || mem.hostMemAvailableBytes == null) return stats;
  const totalMB = mem.hostMemTotalBytes / MIB;
  const usedMB = (mem.hostMemTotalBytes - mem.hostMemAvailableBytes) / MIB;
  if (!(totalMB > 0)) return stats;
  return {
    ...stats,
    memUsedMB: usedMB,
    memTotalMB: totalMB,
    memUsedPct: Math.round((usedMB / totalMB) * 100),
    memoryKind: "unified",
  };
}

/** Pure: first CSV row from nvidia-smi --query-gpu. */
export function gpuStatsFromSmiCsv(stdout: string): GpuStats {
  const cols = stdout.split("\n")[0].split(",");
  if (cols.length < 9) {
    return { available: false, detail: "nvidia-smi output incomplete" };
  }
  const [
    name,
    utilGpu,
    utilMem,
    memUsed,
    memTotal,
    temp,
    powerDraw,
    powerLimit,
    fan,
  ] = cols;
  const used = num(memUsed);
  const total = num(memTotal);
  return {
    available: true,
    name: (name ?? "GPU").trim(),
    utilGpu: num(utilGpu),
    utilMem: num(utilMem),
    memUsedMB: used,
    memTotalMB: total,
    memUsedPct: used != null && total ? Math.round((used / total) * 100) : null,
    memoryKind: used != null && total != null ? "discrete" : undefined,
    tempC: num(temp),
    powerW: num(powerDraw),
    powerLimitW: num(powerLimit),
    fanPct: num(fan),
  };
}

/** Live GPU stats via nvidia-smi. Unified hosts fill memory from /proc/meminfo. */
export async function readGpuStats(timeoutMs = 4000): Promise<GpuStats> {
  const stdout = await new Promise<string | null>((resolve) => {
    execFile(
      "nvidia-smi",
      [`--query-gpu=${QUERY}`, "--format=csv,noheader,nounits"],
      { timeout: timeoutMs },
      (err, out) => resolve(err ? null : out),
    );
  });

  if (stdout == null) return { available: false };
  return attachUnifiedHostMemory(gpuStatsFromSmiCsv(stdout), readMeminfo());
}
