import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { comfyVramFree } from "@/lib/comfy/client";
import {
  conservativeFreeVramBytes,
  heavyVramAllowsLoad,
  PHYSICAL_VRAM_BYTES,
} from "@/lib/comfy/vram-headroom";
import { GIB, interpretHardwareSnapshot } from "@/lib/system/hardware/facts";
import {
  currentRuntimePolicy,
  currentRuntimePolicySource,
  resetRuntimePolicyCache,
  RTX5090_COMFY_LAUNCH_FLAGS,
  RTX5090_HEAVY_LIBRARY_MIN_FREE_BYTES,
  RTX5090_LTX_MIN_FREE_BYTES,
  RTX5090_ZIMAGE_MIN_FREE_BYTES,
  hostLabelForProfileId,
  resolveProfileId,
  SPARK_COMFY_LAUNCH_FLAGS,
  SPARK_LTX_MIN_FREE_BYTES,
  resolveRuntimePolicy,
  runtimePolicyForProfileId,
} from "@/lib/system/hardware/profiles";

const GB = 1_073_741_824;

function factsFor({ csv, arch, kernel, totalKb }) {
  return interpretHardwareSnapshot({
    arch,
    kernelRelease: kernel,
    meminfo: `MemTotal:       ${totalKb} kB\nMemAvailable:   ${totalKb} kB\nSwapTotal:      0 kB\nSwapFree:       0 kB\n`,
    nvidiaSmiCsv: csv,
    nvidiaSmiBanner: "CUDA Version: 13.0",
  });
}

test("5090 facts resolve to the rtx5090 policy with today's guardian floors and flags", () => {
  const facts = factsFor({
    csv: "NVIDIA GeForce RTX 5090, 616.92, 32607, 12.0",
    arch: "x86_64",
    kernel: "6.6.87.2-microsoft-standard-WSL2",
    totalKb: 49176704,
  });
  assert.equal(resolveProfileId(facts), "rtx5090");
  const policy = resolveRuntimePolicy(facts);
  assert.equal(policy.id, "rtx5090");
  assert.equal(policy.physicalVramBytes, PHYSICAL_VRAM_BYTES);
  assert.equal(policy.physicalVramBytes, 32 * GB);
  assert.equal(policy.zImageMinFreeBytes, 22 * GB);
  assert.equal(policy.ltxMinFreeBytes, 29 * GB);
  assert.equal(policy.heavyLibraryMinFreeBytes, 29 * GB);
  assert.equal(policy.zImageMinFreeBytes, RTX5090_ZIMAGE_MIN_FREE_BYTES);
  assert.equal(policy.ltxMinFreeBytes, RTX5090_LTX_MIN_FREE_BYTES);
  assert.equal(policy.heavyLibraryMinFreeBytes, RTX5090_HEAVY_LIBRARY_MIN_FREE_BYTES);
  assert.equal(policy.generationQualified, true);
  assert.equal(policy.keepModelsResident, false);
  assert.equal(policy.vramHeadroom, "comfy-conservative");
  assert.deepEqual(policy.comfyLaunchFlags, RTX5090_COMFY_LAUNCH_FLAGS);
});

test("GB10 facts resolve to dgx-spark and qualify after measured Z-Image and D0 LTX", () => {
  const facts = factsFor({
    csv: "NVIDIA GB10, 580.173.02, [N/A], 12.1",
    arch: "aarch64",
    kernel: "7.0.0-1019-nvidia",
    totalKb: 121 * 1024 * 1024,
  });
  assert.equal(resolveProfileId(facts), "dgx-spark");
  const policy = resolveRuntimePolicy(facts);
  assert.equal(policy.id, "dgx-spark");
  assert.equal(policy.generationQualified, true);
  assert.equal(policy.physicalVramBytes, 121 * GIB);
  assert.equal(policy.keepModelsResident, true);
  assert.equal(policy.vramHeadroom, "host-meminfo");
  assert.equal(policy.ltxMinFreeBytes, SPARK_LTX_MIN_FREE_BYTES);
  assert.equal(policy.ltxMinFreeBytes, 24 * GB);
  assert.ok(policy.comfyLaunchFlags.includes("--gpu-only"));
  assert.ok(!policy.comfyLaunchFlags.includes("--lowvram"));
  assert.ok(!policy.comfyLaunchFlags.includes("--disable-dynamic-vram"));
  /* ComfyUI's own cross-site check stays on (owner's security decision, 2026-11-23). */
  assert.ok(!policy.comfyLaunchFlags.includes("--enable-cors-header"));
  assert.deepEqual(policy.comfyLaunchFlags, SPARK_COMFY_LAUNCH_FLAGS);
});

test("unknown NVIDIA is generic-nvidia, conservative, unqualified", () => {
  const facts = factsFor({
    csv: "NVIDIA GeForce RTX 4070, 550.54, 12282, 8.9",
    arch: "x86_64",
    kernel: "6.8.0-generic",
    totalKb: 32 * 1024 * 1024,
  });
  assert.equal(resolveProfileId(facts), "generic-nvidia");
  const policy = resolveRuntimePolicy(facts);
  assert.equal(policy.generationQualified, false);
  assert.deepEqual(policy.comfyLaunchFlags, RTX5090_COMFY_LAUNCH_FLAGS);
});

/*
 * NO NVIDIA-SMI ON THE 5090 WSL BOX. Without nvidia-smi (missing, failing, or
 * `[N/A]` memory) `physicalCapacityBytes` is host MemTotal (~47 GiB here), and
 * the generic-nvidia fallback used it as the card. A 47 GiB "card" with 17 GiB
 * of Qwen still resident reads 30 GiB honest free and passes the 29 GiB LTX
 * floor: the 2026-09-06 WSL freeze. The fallback must stay at the 32 GiB
 * reference card unless a discrete GPU positively reports its own memory.
 */
const WSL_5090_HOST_MEM_KB = 49176704;
const QWEN_RESIDENT_WDDM_DEVICE = Object.freeze({ vram_total: 48 * GB, vram_free: 31 * GB });

test("without nvidia-smi the conservative fallback never takes host RAM as the card, and refuses LTX over resident Qwen", () => {
  // Missing binary, empty output, and a device whose memory reads `[N/A]`.
  for (const csv of [null, "", "NVIDIA Graphics Device, 616.92, [N/A], 12.0"]) {
    const facts = factsFor({
      csv,
      arch: "x86_64",
      kernel: "6.6.87.2-microsoft-standard-WSL2",
      totalKb: WSL_5090_HOST_MEM_KB,
    });
    assert.notEqual(facts.memoryModel, "discrete");
    assert.equal(facts.physicalCapacityBytes, WSL_5090_HOST_MEM_KB * 1024, "the fact itself is still host RAM");
    const policy = resolveRuntimePolicy(facts);
    assert.equal(policy.id, "generic-nvidia");
    assert.equal(policy.physicalVramBytes, PHYSICAL_VRAM_BYTES, `csv=${JSON.stringify(csv)} must not assume a ${facts.physicalCapacityBytes}-byte card`);
    assert.equal(runtimePolicyForProfileId("generic-nvidia", facts).physicalVramBytes, PHYSICAL_VRAM_BYTES);
    const free = conservativeFreeVramBytes(QWEN_RESIDENT_WDDM_DEVICE, policy.physicalVramBytes);
    assert.equal(free, 15 * GB);
    assert.equal(heavyVramAllowsLoad(free, policy.ltxMinFreeBytes), "refuse");
    assert.equal(heavyVramAllowsLoad(free, policy.heavyLibraryMinFreeBytes), "refuse");
  }
});

test("a discrete GPU's own reported memory still sets the conservative card size", () => {
  const small = resolveRuntimePolicy(factsFor({
    csv: "NVIDIA GeForce RTX 4070, 550.54, 12282, 8.9",
    arch: "x86_64",
    kernel: "6.8.0-generic",
    totalKb: 64 * 1024 * 1024,
  }));
  assert.equal(small.id, "generic-nvidia");
  assert.equal(small.physicalVramBytes, Math.round(12282 * 1024 * 1024));
  const large = resolveRuntimePolicy(factsFor({
    csv: "NVIDIA RTX 6000 Ada Generation, 550.54, 49140, 8.9",
    arch: "x86_64",
    kernel: "6.8.0-generic",
    totalKb: 128 * 1024 * 1024,
  }));
  assert.equal(large.id, "generic-nvidia");
  assert.equal(large.physicalVramBytes, Math.round(49140 * 1024 * 1024), "positively reported discrete memory");
});

test("admission through the live probe with nvidia-smi absent refuses the 48 GB-total / 17 GB-used reading", async () => {
  const emptyBin = mkdtempSync(path.join(os.tmpdir(), "zb-no-nvidia-smi-"));
  const previousPath = process.env.PATH;
  const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
  const originalFetch = globalThis.fetch;
  const requests = [];
  process.env.PATH = emptyBin;
  delete process.env.COCKPIT_HARDWARE_PROFILE;
  resetRuntimePolicyCache();
  globalThis.fetch = async (input) => {
    requests.push(String(input));
    return new Response(JSON.stringify({ devices: [QWEN_RESIDENT_WDDM_DEVICE] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const policy = currentRuntimePolicy();
    assert.equal(currentRuntimePolicySource(), "facts", "the real probe ran, not the env pin");
    assert.equal(policy.id, "generic-nvidia");
    assert.equal(policy.vramHeadroom, "comfy-conservative");
    assert.equal(policy.physicalVramBytes, PHYSICAL_VRAM_BYTES);
    const free = await comfyVramFree();
    assert.deepEqual(requests.map((url) => new URL(url).pathname), ["/system_stats"]);
    assert.equal(free, 15 * GB);
    assert.equal(heavyVramAllowsLoad(free, policy.ltxMinFreeBytes), "refuse");
  } finally {
    globalThis.fetch = originalFetch;
    process.env.PATH = previousPath;
    if (previousProfile === undefined) delete process.env.COCKPIT_HARDWARE_PROFILE;
    else process.env.COCKPIT_HARDWARE_PROFILE = previousProfile;
    resetRuntimePolicyCache();
    rmSync(emptyBin, { recursive: true, force: true });
  }
  assert.equal(currentRuntimePolicy().id, "rtx5090", "the CPU suite pin is restored");
});

test("named profile lookup does not require a live GPU", () => {
  const policy = runtimePolicyForProfileId("rtx5090");
  assert.equal(policy.id, "rtx5090");
  assert.equal(policy.physicalVramBytes, 32 * GB);
});

test("header host labels distinguish the 5090 from Spark when both Comfy URLs are loopback", () => {
  assert.equal(hostLabelForProfileId("rtx5090"), "RTX 5090");
  assert.equal(hostLabelForProfileId("dgx-spark"), "DGX Spark");
  assert.equal(hostLabelForProfileId("generic-nvidia"), "NVIDIA");
});

test("the 5090 profile flags match the live start.sh on this workstation", () => {
  const joined = RTX5090_COMFY_LAUNCH_FLAGS.join(" ");
  assert.equal(
    joined,
    "--listen 127.0.0.1 --port 8188 --disable-cuda-malloc --lowvram --disable-pinned-memory --disable-dynamic-vram --reserve-vram 3 --enable-cors-header http://localhost:3000",
  );
  const launcher = readFileSync("ComfyUI/comfyui-server.sh", "utf8");
  assert.match(launcher, /127\.0\.0\.1:8188/);
  let start;
  try {
    start = readFileSync(`${process.env.HOME}/ComfyUI/start.sh`, "utf8");
  } catch {
    start = "";
  }
  if (start) {
    for (const flag of [
      "--listen 127.0.0.1",
      "--port 8188",
      "--disable-cuda-malloc",
      "--lowvram",
      "--disable-pinned-memory",
      "--disable-dynamic-vram",
      "--reserve-vram 3",
    ]) {
      assert.match(start, new RegExp(flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
  }
});
