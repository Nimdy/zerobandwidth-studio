/**
 * EVERY SPARK RUN RECORDS WHAT IT DID TO MEMORY; THE 5090'S RECORD IS UNCHANGED
 * (DGX unlock audit, step "Record Spark memory in every receipt", 2026-09-26).
 *
 * Every Spark OOM on record passed a floor read BEFORE its load, and the two
 * peaks each Run did record are the unified pool read twice, box-wide, helper
 * brains included (they saturate near 122 GB). So on `dgx-spark` the Run's
 * `context_json.gpu` now carries MemAvailable just before submission and the
 * lowest MemAvailable / MemFree / SwapFree its status polls saw, and labels the
 * peaks box-wide.
 *
 * Driven through the real client and the real telemetry writer: a prompt is
 * submitted and polled against a stubbed ComfyUI, /proc/meminfo is replaced by
 * readings the test chooses, and the row the finalizer writes is read back
 * from the isolated database tests/setup.mjs gives every file.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.COMFY_URL = "http://comfy.telemetry.test";

const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const client = await import("@/lib/comfy/client");
const { setMeminfoReader } = await import("@/lib/comfy/host-memory-watch");
const { recordLibraryRenderAttempt, finalizeLibraryRenderAttempt } = await import("@/lib/qa/intelligence");
const { readGpuMemoryTelemetry } = await import("@/lib/qa/gpu-memory-telemetry");
const { cockpitDb } = await import("@/lib/server/sqlite");

const GIB_KB = 1024 * 1024;
const meminfo = ({ availableGb, freeGb, swapFreeKb }) => [
  `MemTotal:       ${122 * GIB_KB} kB`,
  `MemFree:        ${Math.round(freeGb * GIB_KB)} kB`,
  `MemAvailable:   ${Math.round(availableGb * GIB_KB)} kB`,
  `SwapTotal:      ${16 * GIB_KB} kB`,
  `SwapFree:       ${swapFreeKb} kB`,
  "",
].join("\n");

/* ComfyUI, as far as a submission and its polls can see it. */
const realFetch = globalThis.fetch;
let running = null;
let vramFreeBytes = 20 * 1024 ** 3;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  if (url.pathname === "/prompt" && init.method === "POST") {
    const body = JSON.parse(String(init.body));
    running = body.prompt_id;
    return json({ prompt_id: body.prompt_id, number: 1, node_errors: {} });
  }
  if (url.pathname === "/system_stats") {
    return json({
      system: { ram_total: 124 * 1024 ** 3, ram_free: 30 * 1024 ** 3, comfyui_version: "0.34.0", argv: ["main.py", "--gpu-only"] },
      devices: [{ name: "cuda:0 NVIDIA GB10", vram_total: 124 * 1024 ** 3, vram_free: vramFreeBytes }],
    });
  }
  if (url.pathname === "/queue") return json({ queue_running: running ? [[1, running]] : [], queue_pending: [] });
  if (url.pathname.startsWith("/history/")) return json({});
  throw new TypeError(`fetch failed: this test does not answer ${url}`);
};

/* The client throttles samples to one per 1.5 s; the test moves the clock instead of waiting. */
const realNow = Date.now;
let clock = realNow();
Date.now = () => clock;

after(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
  setMeminfoReader(null);
});

function withProfile(id) {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = id;
  resetRuntimePolicyCache();
  return () => {
    process.env.COCKPIT_HARDWARE_PROFILE = previous;
    resetRuntimePolicyCache();
  };
}

/** Submit one prompt, poll it once per reading, finalize it, and return its stored `context_json.gpu`. */
async function runWithReadings(readings) {
  const promptId = randomUUID();
  let read = 0;
  setMeminfoReader(() => {
    const next = readings[Math.min(read, readings.length - 1)];
    read += 1;
    return meminfo(next);
  });
  recordLibraryRenderAttempt({ kind: "memory-telemetry-test", promptId, prompt: "a still" });
  await client.queuePromptWithId({ 1: { class_type: "Noop", inputs: {} } }, promptId);
  for (let poll = 1; poll < readings.length; poll += 1) {
    clock += 2_000;
    vramFreeBytes = (20 - poll) * 1024 ** 3;
    await client.observePromptForSafeStop(promptId);
    await new Promise((resolve) => setImmediate(resolve));
  }
  running = null;
  finalizeLibraryRenderAttempt(promptId, "succeeded");
  const row = cockpitDb().prepare("SELECT context_json FROM telemetry_render_attempts WHERE id = ?").get(promptId);
  setMeminfoReader(null);
  return { gpu: JSON.parse(row.context_json).gpu, reads: read, context: JSON.parse(row.context_json) };
}

const READINGS = [
  { availableGb: 60, freeGb: 4, swapFreeKb: 15 * GIB_KB },  // just before submission
  { availableGb: 38, freeGb: 3, swapFreeKb: 9 * GIB_KB },
  { availableGb: 1.25, freeGb: 0.5, swapFreeKb: 20 },        // the dip that kills ComfyUI
  { availableGb: 45, freeGb: 6, swapFreeKb: 2 * GIB_KB },
];

test("a Spark Run records MemAvailable at submission and the lowest MemAvailable, MemFree and SwapFree its polls saw", async () => {
  const restore = withProfile("dgx-spark");
  try {
    const { gpu, reads } = await runWithReadings(READINGS);
    assert.equal(reads, 4, "one reading before submission and one per poll");
    assert.equal(gpu.preSubmitMemAvailableMb, 60 * 1024);
    assert.equal(gpu.minMemAvailableMb, 1280, "the lowest reading, not the last");
    assert.equal(gpu.minMemFreeMb, 512);
    assert.equal(gpu.minSwapFreeMb, 0, "20 kB of swap left is none");
    assert.equal(gpu.memorySamples, 3);
    assert.equal(gpu.peakScope, "box-wide", "the two peaks are labelled as the whole pool");
    assert.equal(gpu.samples, 3, "the /system_stats peaks are still recorded beside it");
    assert.equal(gpu.vramPeakMb, Math.round((124 - 17) * 1024));
    const read = readGpuMemoryTelemetry({ gpu });
    assert.equal(read.memAvailableDropMb, 60 * 1024 - 1280, "what the Run drew down at its worst");
    assert.equal(read.peaksAreBoxWide, true);
  } finally {
    restore();
  }
});

test("a Spark Run whose ComfyUI stops answering still keeps the memory reading that explains it", async () => {
  const restore = withProfile("dgx-spark");
  const answering = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (new URL(String(input)).pathname === "/system_stats") throw new TypeError("fetch failed: ComfyUI was OOM-killed");
    return answering(input, init);
  };
  try {
    const { gpu } = await runWithReadings(READINGS);
    assert.equal(gpu.minMemAvailableMb, 1280);
    assert.equal(gpu.preSubmitMemAvailableMb, 60 * 1024);
    assert.equal(gpu.vramPeakMb, undefined, "no /system_stats sample, so no peak is invented");
    assert.equal(gpu.peakScope, "box-wide");
  } finally {
    globalThis.fetch = answering;
    restore();
  }
});

test("the 5090 never reads /proc/meminfo for this and writes exactly the three keys it always wrote", async () => {
  const restore = withProfile("rtx5090");
  try {
    const { gpu, reads } = await runWithReadings(READINGS);
    assert.equal(reads, 0, "no meminfo read on the 5090 lane");
    assert.deepEqual(Object.keys(gpu), ["vramPeakMb", "hostPeakMb", "samples"], "the stored key set, in its stored order");
    assert.equal(gpu.samples, 3);
    const read = readGpuMemoryTelemetry({ gpu });
    assert.equal(read.peaksAreBoxWide, false);
    assert.equal(read.minMemAvailableMb, null);
  } finally {
    restore();
  }
});

test("receipts written before the Spark fields, and rows with no gpu at all, still read", () => {
  const old = readGpuMemoryTelemetry({ schemaVersion: "telemetry-intelligence-v1", gpu: { vramPeakMb: 24885, hostPeakMb: 40960, samples: 49 } });
  assert.deepEqual(old, {
    vramPeakMb: 24885,
    hostPeakMb: 40960,
    samples: 49,
    peaksAreBoxWide: false,
    preSubmitMemAvailableMb: null,
    minMemAvailableMb: null,
    minMemFreeMb: null,
    minSwapFreeMb: null,
    memorySamples: null,
    memAvailableDropMb: null,
  });
  assert.equal(readGpuMemoryTelemetry({ schemaVersion: "telemetry-intelligence-v1" }), null);
  assert.equal(readGpuMemoryTelemetry(null), null);
  assert.equal(readGpuMemoryTelemetry({ gpu: [1, 2] }), null);
  const malformed = readGpuMemoryTelemetry({ gpu: { minSwapFreeMb: "0", minMemAvailableMb: Number.NaN } });
  assert.equal(malformed.minSwapFreeMb, null, "a string is not a reading");
  assert.equal(malformed.minMemAvailableMb, null);
});
