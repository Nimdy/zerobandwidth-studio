import { test } from "node:test";
import assert from "node:assert/strict";
import { attachUnifiedHostMemory, gpuStatsFromSmiCsv } from "@/lib/system/gpu";

const SPARK_CSV =
  "NVIDIA GB10, 0, 0, [N/A], [N/A], 42, 10.26, [N/A], [N/A]";
const RTX_CSV =
  "NVIDIA GeForce RTX 5090, 1, 12, 2101, 32607, 54, 37.33, 575.00, 0";
const MEMINFO = `MemTotal:       127598544 kB
MemAvailable:   120178716 kB
SwapTotal:      16777212 kB
SwapFree:       16349268 kB
`;

test("5090 nvidia-smi memory stays discrete and is not replaced by host RAM", () => {
  const stats = attachUnifiedHostMemory(gpuStatsFromSmiCsv(RTX_CSV), MEMINFO);
  assert.equal(stats.available, true);
  assert.equal(stats.name, "NVIDIA GeForce RTX 5090");
  assert.equal(stats.memUsedMB, 2101);
  assert.equal(stats.memTotalMB, 32607);
  assert.equal(stats.memoryKind, "discrete");
  assert.equal(stats.powerLimitW, 575);
});

test("GB10 [N/A] memory is filled from MemTotal/MemAvailable as unified host pool", () => {
  const stats = attachUnifiedHostMemory(gpuStatsFromSmiCsv(SPARK_CSV), MEMINFO);
  assert.equal(stats.available, true);
  assert.equal(stats.name, "NVIDIA GB10");
  assert.equal(stats.tempC, 42);
  assert.equal(stats.powerW, 10.26);
  assert.equal(stats.powerLimitW, null);
  assert.equal(stats.fanPct, null);
  assert.equal(stats.memoryKind, "unified");
  assert.ok(stats.memTotalMB != null && stats.memTotalMB > 120_000);
  assert.ok(stats.memUsedMB != null && stats.memUsedMB > 0);
  assert.ok(stats.memUsedMB < stats.memTotalMB);
  const usedGiB = stats.memUsedMB / 1024;
  const totalGiB = stats.memTotalMB / 1024;
  assert.ok(totalGiB > 120 && totalGiB < 128, `total GiB ${totalGiB}`);
  assert.ok(usedGiB > 5 && usedGiB < 20, `used GiB ${usedGiB}`);
});

test("GB10 without meminfo keeps stats online but does not invent a VRAM total", () => {
  const stats = attachUnifiedHostMemory(gpuStatsFromSmiCsv(SPARK_CSV), null);
  assert.equal(stats.available, true);
  assert.equal(stats.memTotalMB, null);
  assert.equal(stats.memUsedMB, null);
  assert.equal(stats.memoryKind, undefined);
});
