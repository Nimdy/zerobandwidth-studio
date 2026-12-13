import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { arch as osArch } from "node:os";
import type { HardwareSnapshot } from "./facts";

export interface HardwareProbe {
  readonly arch: () => string;
  readonly kernelRelease: () => string;
  readonly meminfo: () => string;
  readonly nvidiaSmiCsv: () => string | null;
  readonly nvidiaSmiBanner: () => string | null;
}

function readText(path: string): string {
  return readFileSync(path, "utf8");
}

function run(bin: string, args: string[] = [], timeoutMs = 4000): string | null {
  try {
    return execFileSync(bin, args, {
      encoding: "utf8",
      timeout: timeoutMs,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
}

export const LIVE_HARDWARE_PROBE: HardwareProbe = {
  arch: () => run("uname", ["-m"])?.trim() || osArch(),
  kernelRelease: () => {
    try {
      return readText("/proc/sys/kernel/osrelease").trim();
    } catch {
      return "";
    }
  },
  meminfo: () => {
    try {
      return readText("/proc/meminfo");
    } catch {
      return "";
    }
  },
  nvidiaSmiCsv: () =>
    run("nvidia-smi", [
      "--query-gpu=name,driver_version,memory.total,compute_cap",
      "--format=csv,noheader,nounits",
    ]),
  nvidiaSmiBanner: () => run("nvidia-smi"),
};

export function collectHardwareSnapshot(
  probe: HardwareProbe = LIVE_HARDWARE_PROBE,
): HardwareSnapshot {
  return {
    arch: probe.arch(),
    kernelRelease: probe.kernelRelease(),
    meminfo: probe.meminfo(),
    nvidiaSmiCsv: probe.nvidiaSmiCsv(),
    nvidiaSmiBanner: probe.nvidiaSmiBanner(),
  };
}
