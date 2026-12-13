import { test } from "node:test";
import assert from "node:assert/strict";
import { GIB, interpretHardwareSnapshot } from "@/lib/system/hardware/facts";

const WSL_KERNEL = "6.6.87.2-microsoft-standard-WSL2";
const NATIVE_KERNEL = "7.0.0-1019-nvidia";

function meminfo({ totalKb, availableKb = totalKb, swapTotalKb = 0, swapFreeKb = 0 }) {
  return [
    `MemTotal:       ${totalKb} kB`,
    `MemAvailable:   ${availableKb} kB`,
    `SwapTotal:      ${swapTotalKb} kB`,
    `SwapFree:       ${swapFreeKb} kB`,
    "",
  ].join("\n");
}

test("RTX 5090 WSL facts: discrete 32GB-class VRAM, sm_120, x86_64", () => {
  const facts = interpretHardwareSnapshot({
    arch: "x86_64",
    kernelRelease: WSL_KERNEL,
    meminfo: meminfo({ totalKb: 49176704, availableKb: 47407656, swapTotalKb: 32768000, swapFreeKb: 32768000 }),
    nvidiaSmiCsv: "NVIDIA GeForce RTX 5090, 616.92, 32607, 12.0",
    nvidiaSmiBanner: "CUDA Version: 13.0",
  });
  assert.equal(facts.arch, "x86_64");
  assert.equal(facts.topology, "wsl2");
  assert.equal(facts.memoryModel, "discrete");
  assert.equal(facts.gpuCount, 1);
  assert.equal(facts.gpus[0].name, "NVIDIA GeForce RTX 5090");
  assert.equal(facts.gpus[0].computeCapability, "12.0");
  assert.equal(facts.gpus[0].sm, "sm_120");
  assert.equal(facts.gpus[0].memoryTotalMiB, 32607);
  assert.equal(facts.gpus[0].memoryReported, true);
  assert.equal(facts.physicalCapacityBytes, Math.round(32607 * 1024 * 1024));
  assert.equal(facts.driverVersion, "616.92");
  assert.equal(facts.cudaVersion, "13.0");
});

test("DGX Spark / GB10 facts: aarch64, unified, sm_121, host MemTotal is capacity", () => {
  const totalKb = 121 * 1024 * 1024;
  const facts = interpretHardwareSnapshot({
    arch: "aarch64",
    kernelRelease: NATIVE_KERNEL,
    meminfo: meminfo({ totalKb, availableKb: 16 * 1024 * 1024, swapTotalKb: 15 * 1024 * 1024, swapFreeKb: 15 * 1024 * 1024 }),
    nvidiaSmiCsv: "NVIDIA GB10, 580.173.02, [N/A], 12.1",
    nvidiaSmiBanner: "CUDA Version: 13.0",
  });
  assert.equal(facts.arch, "aarch64");
  assert.equal(facts.topology, "native-linux");
  assert.equal(facts.memoryModel, "unified");
  assert.equal(facts.gpus[0].name, "NVIDIA GB10");
  assert.equal(facts.gpus[0].sm, "sm_121");
  assert.equal(facts.gpus[0].memoryReported, false);
  assert.equal(facts.gpus[0].memoryTotalMiB, null);
  assert.equal(facts.physicalCapacityBytes, totalKb * 1024);
  assert.equal(facts.physicalCapacityBytes, 121 * GIB);
  assert.equal(facts.driverVersion, "580.173.02");
});

test("unknown NVIDIA with reported VRAM stays discrete and does not inherit Spark unified", () => {
  const facts = interpretHardwareSnapshot({
    arch: "x86_64",
    kernelRelease: NATIVE_KERNEL,
    meminfo: meminfo({ totalKb: 64 * 1024 * 1024 }),
    nvidiaSmiCsv: "NVIDIA GeForce RTX 4090, 550.54, 24564, 8.9",
    nvidiaSmiBanner: null,
  });
  assert.equal(facts.memoryModel, "discrete");
  assert.equal(facts.gpus[0].sm, "sm_89");
  assert.equal(facts.physicalCapacityBytes, Math.round(24564 * 1024 * 1024));
});

test("no NVIDIA device yields unknown memory model and host RAM only", () => {
  const facts = interpretHardwareSnapshot({
    arch: "x86_64",
    kernelRelease: WSL_KERNEL,
    meminfo: meminfo({ totalKb: 16 * 1024 * 1024 }),
    nvidiaSmiCsv: null,
    nvidiaSmiBanner: null,
  });
  assert.equal(facts.gpuCount, 0);
  assert.equal(facts.memoryModel, "unknown");
  assert.equal(facts.physicalCapacityBytes, 16 * GIB);
  assert.equal(facts.driverVersion, null);
});

test("Node os.arch() aliases still classify", () => {
  assert.equal(
    interpretHardwareSnapshot({
      arch: "x64",
      kernelRelease: WSL_KERNEL,
      meminfo: meminfo({ totalKb: 1024 }),
      nvidiaSmiCsv: null,
      nvidiaSmiBanner: null,
    }).arch,
    "x86_64",
  );
  assert.equal(
    interpretHardwareSnapshot({
      arch: "arm64",
      kernelRelease: NATIVE_KERNEL,
      meminfo: meminfo({ totalKb: 1024 }),
      nvidiaSmiCsv: null,
      nvidiaSmiBanner: null,
    }).arch,
    "aarch64",
  );
});
