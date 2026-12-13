/**
 * WHAT ONE PACKAGE HOLDS: THE TORCH ALLOCATOR SERIES (Visualize v2 T2-02).
 *
 * The cockpit already fetches ComfyUI's /system_stats every 1.5 s during a
 * render and kept only two box-wide peaks; the same reply carries the torch
 * caching allocator's reserved bytes (`torch_vram_total`) and reserved minus
 * active (`torch_vram_free`). They are now kept per prompt as a series of at
 * most 1,200 buckets, and halving it keeps each bucket's MINIMUM and MAXIMUM,
 * so one short dip or spike survives any length of render. Through the real
 * client poll and the real series:
 *
 *   1. 5,000 samples with a reserved spike (sample 1,234) and dip (2,500) and
 *      an active dip (3,777) and spike (4,321) fit in the bound, and all four
 *      extremes survive, each in the bucket whose time covers it (review,
 *      2026-09-27: only two were pinned, so a halving that averaged
 *      reservedMinMb passed);
 *   2. the real status poll records reserved and active MiB from the reply
 *      (active = reserved - torch_vram_free), and a reply without the torch
 *      fields records nothing rather than a zero;
 *   3. taking a series clears it.
 *
 * Break-tested 2026-09-27 (scratch harness: one mutation, run, restore):
 *   - halving by stride (keeping every other bucket) loses the dip and fails
 *     test 1; averaging reservedMinMb (or activeMaxMb) when halving fails it;
 *   - active read as torch_vram_free fails test 2.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.COMFY_URL = "http://comfy.torch.test";
const client = await import("@/lib/comfy/client");
const series = await import("@/lib/comfy/torch-allocator-watch");

const MB = 1_048_576;
const device = (reservedMb, activeMb) => ({ name: "cuda:0 NVIDIA GB10", vram_total: 124 * 1024 * MB, vram_free: 60 * 1024 * MB, torch_vram_total: reservedMb * MB, torch_vram_free: (reservedMb - activeMb) * MB });

test("5,000 samples fit in 1,200 buckets and keep every one-sample dip and spike, reserved and active, each in the bucket that covers its time", () => {
  const promptId = randomUUID();
  const T0 = Date.parse("2026-09-27T12:00:00Z");
  for (let index = 0; index < 5_000; index += 1) {
    const reserved = index === 1_234 ? 99_999 : index === 2_500 ? 25_000 : 30_000 + (index % 7);
    const active = index === 3_777 ? 1 : index === 4_321 ? 29_999 : 20_000 + (index % 5);
    series.recordTorchAllocatorSample(promptId, device(reserved, active), T0 + index * 1_500);
  }
  const taken = series.takeTorchAllocatorSeries(promptId);
  assert.ok(taken.buckets.length <= series.TORCH_SERIES_MAX_BUCKETS, `${taken.buckets.length} buckets`);
  assert.ok(taken.halvings >= 2);
  assert.equal(taken.samples, 5_000);
  assert.equal(taken.buckets.reduce((sum, bucket) => sum + bucket.samples, 0), 5_000, "every sample is in exactly one bucket");
  assert.equal(Math.min(...taken.buckets.map((bucket) => bucket.activeMinMb)), 1, "the one-sample dip survives");
  assert.equal(Math.max(...taken.buckets.map((bucket) => bucket.reservedMaxMb)), 99_999, "the one-sample spike survives");
  const dipAt = T0 + 3_777 * 1_500;
  const dip = taken.buckets.find((bucket) => bucket.t0Ms <= dipAt && dipAt <= bucket.t1Ms);
  assert.equal(dip.activeMinMb, 1, "in the bucket whose time covers it");
  const spikeAt = T0 + 1_234 * 1_500;
  assert.equal(taken.buckets.find((bucket) => bucket.t0Ms <= spikeAt && spikeAt <= bucket.t1Ms).reservedMaxMb, 99_999);
  assert.equal(Math.min(...taken.buckets.map((bucket) => bucket.reservedMinMb)), 25_000, "the one-sample reserved dip survives");
  const reservedDipAt = T0 + 2_500 * 1_500;
  assert.equal(taken.buckets.find((bucket) => bucket.t0Ms <= reservedDipAt && reservedDipAt <= bucket.t1Ms).reservedMinMb, 25_000);
  assert.equal(Math.max(...taken.buckets.map((bucket) => bucket.activeMaxMb)), 29_999, "the one-sample active spike survives");
  const activeSpikeAt = T0 + 4_321 * 1_500;
  assert.equal(taken.buckets.find((bucket) => bucket.t0Ms <= activeSpikeAt && activeSpikeAt <= bucket.t1Ms).activeMaxMb, 29_999);
  assert.ok(taken.buckets.every((bucket, index) => index === 0 || bucket.t0Ms > taken.buckets[index - 1].t1Ms), "buckets stay in time order, without overlap");
  assert.match(taken.scope, /current values sampled at most every 1\.5 s/);
  assert.match(taken.scope, /excludes every allocation made outside torch/);
  assert.equal(series.takeTorchAllocatorSeries(promptId), null, "taking a series clears it");
});

test("the real status poll records reserved and active MiB from /system_stats, and nothing from a reply without them", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-09-27T12:00:00Z") });
  let reply = { system: { ram_total: 124 * 1024 * MB, ram_free: 30 * 1024 * MB }, devices: [device(36_500, 29_750)] };
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    if (url.pathname === "/system_stats") return json(reply);
    if (url.pathname === "/queue") return json({ queue_running: [], queue_pending: [] });
    if (url.pathname.startsWith("/history/")) return json({});
    throw new TypeError(`fetch failed: ${url.pathname}`);
  };
  const promptId = randomUUID();
  await client.observePromptForSafeStop(promptId);
  await new Promise((resolve) => setImmediate(resolve));
  const first = series.peekTorchAllocatorSeries(promptId);
  assert.equal(first.samples, 1);
  assert.deepEqual([first.buckets[0].reservedMaxMb, first.buckets[0].activeMaxMb], [36_500, 29_750], "active = torch_vram_total - torch_vram_free");
  assert.equal(first.device, "cuda:0 NVIDIA GB10");

  const other = randomUUID();
  reply = { system: { ram_total: 1, ram_free: 1 }, devices: [{ name: "cpu", vram_total: 1, vram_free: 1 }] };
  t.mock.timers.tick(2_000);
  await client.observePromptForSafeStop(other);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(series.peekTorchAllocatorSeries(other), null, "no torch fields, no sample: never a zero");
  series.takeTorchAllocatorSeries(promptId);
});
