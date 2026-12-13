/**
 * #188 transport regression: exercise the real Comfy client with an intercepted
 * HTTP boundary and the existing /proc/meminfo seam. No GPU or external network.
 * These tests own only observer delivery; the collector owns receipt arithmetic.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.COMFY_URL = "http://comfy.memory-observer.test";
const client = await import("@/lib/comfy/client");
const host = await import("@/lib/comfy/host-memory-watch");
const torch = await import("@/lib/comfy/torch-allocator-watch");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");

const flush = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setImmediate(resolve));
};
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const meminfo = (available = 1_234_567, free = 654_321, swap = 17) =>
  `MemAvailable: ${available} kB\nMemFree: ${free} kB\nSwapFree: ${swap} kB\n`;
const stats = (marker = "first") => ({
  system: { ram_total: 12_345_678_901, ram_free: 4_321_098_765, comfyui_version: marker },
  devices: [{ name: "cuda:0 NVIDIA GB10", vram_total: 12_345_678_901, vram_free: 4_321_098_765,
    torch_vram_total: 7_654_321_098, torch_vram_free: 1_234_567_890 }],
});
let fixtureNumber = 0;

function fixture(t) {
  // The global 1.5-second throttle persists in the module, so fixtures advance monotonically.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-09-30T05:00:00Z") + ++fixtureNumber * 60_000 });
  const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  resetRuntimePolicyCache();
  const previousFetch = globalThis.fetch;
  const requests = [], events = [], registrations = [], promptIds = new Set();
  const control = {
    running: [], queued: [], hostText: meminfo(), hostError: false,
    statsReply: () => Response.json(stats()),
    history: {},
    hostReads: 0,
  };
  host.setMeminfoReader(() => {
    control.hostReads += 1;
    events.push("host");
    if (control.hostError) throw new Error("host counter unavailable");
    return control.hostText;
  });
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "http://comfy.memory-observer.test", "all transport stays inside this fixture");
    const request = { path: url.pathname, method: init.method ?? "GET",
      body: init.body ? JSON.parse(String(init.body)) : null };
    requests.push(request);
    if (url.pathname === "/prompt" && init.method === "POST") {
      events.push("post");
      return Response.json({ prompt_id: request.body.prompt_id, number: 1 });
    }
    if (url.pathname === "/queue") return Response.json({
      queue_running: control.running.map((id) => [1, id, {}]),
      queue_pending: control.queued.map((id) => [2, id, {}]),
    });
    if (url.pathname === "/system_stats") return control.statsReply();
    if (url.pathname.startsWith("/history/")) return Response.json(control.history);
    throw new Error(`Unexpected HTTP request ${request.method} ${request.path}`);
  };
  function register(promptId = randomUUID(), callbacks = {}) {
    promptIds.add(promptId);
    const baselines = [], samples = [];
    const handle = client.registerComfyMemoryObserver(promptId, {
      onBaseline(value) { events.push("baseline"); baselines.push(value); callbacks.onBaseline?.(value); },
      onSample(value) { samples.push(value); callbacks.onSample?.(value); },
    });
    registrations.push(handle);
    return { promptId, baselines, samples, handle };
  }
  t.after(async () => {
    for (const registration of registrations) registration.dispose();
    await flush();
    for (const promptId of promptIds) {
      host.takeHostMemoryWatch(promptId);
      client.takeGpuPeak(promptId);
      torch.takeTorchAllocatorSeries(promptId);
    }
    host.setMeminfoReader(null);
    globalThis.fetch = previousFetch;
    if (previousProfile === undefined) delete process.env.COCKPIT_HARDWARE_PROFILE;
    else process.env.COCKPIT_HARDWARE_PROFILE = previousProfile;
    resetRuntimePolicyCache();
  });
  return {
    control, requests, events, register, promptIds,
    advance() { t.mock.timers.tick(2_000); },
    statsRequests() { return requests.filter((request) => request.path === "/system_stats"); },
  };
}

test("the baseline preserves exact host bytes immediately before the unchanged explicit-id POST", async (t) => {
  const f = fixture(t);
  const a = f.register(), b = f.register();
  const graph = { "1": { class_type: "Noop", inputs: { seed: 424242, text: "the artist's exact words" } } };
  const atMs = Date.now();
  assert.deepEqual(await client.queuePromptWithId(graph, a.promptId, "client-fixture"), { promptId: a.promptId, number: 1 });
  assert.deepEqual(f.events, ["host", "baseline", "post"]);
  assert.equal(f.control.hostReads, 1, "legacy and raw-byte baselines share one host read");
  assert.deepEqual(a.baselines, [{
    atMs, hostMemory: { memAvailableBytes: 1_234_567 * 1024, memFreeBytes: 654_321 * 1024, swapFreeBytes: 17 * 1024 },
  }]);
  assert.deepEqual(b.baselines, [], "another exact prompt cannot receive this baseline");
  assert.deepEqual(f.requests, [{
    path: "/prompt", method: "POST",
    body: { prompt: graph, client_id: "client-fixture", prompt_id: a.promptId },
  }]);
  assert.equal(f.statsRequests().length, 0);
  assert.equal(host.peekHostMemoryWatch(a.promptId).preSubmitMemAvailableMb, Math.round(1_234_567 / 1024),
    "legacy MiB telemetry keeps its projection while the receipt receives raw bytes");
});

test("a failing advisory baseline sink neither prevents POST nor alters prompt bytes or identity", async (t) => {
  const f = fixture(t);
  const a = f.register(undefined, { onBaseline() { throw new Error("advisory checkpoint unavailable"); } });
  const graph = { "7": { class_type: "Noop", inputs: { seed: 70707 } } };
  const accepted = await client.queuePromptWithId(graph, a.promptId, "same-client");
  assert.equal(accepted.promptId, a.promptId);
  assert.deepEqual(f.requests.find((request) => request.path === "/prompt").body,
    { prompt: graph, client_id: "same-client", prompt_id: a.promptId });
  assert.equal(a.baselines.length, 1);
  assert.equal(f.requests.filter((request) => request.path === "/prompt").length, 1);
});

test("registered queued prompts attribute nothing; running prompts reuse one existing stats fetch", async (t) => {
  const f = fixture(t);
  const a = f.register(), b = f.register();
  f.control.queued = [a.promptId];
  f.control.running = [b.promptId];
  assert.deepEqual(await client.observePromptForSafeStop(a.promptId), { state: "active", phase: "queued" });
  assert.equal((await client.getRenderStatus(a.promptId)).phase, "queued");
  await flush();
  assert.equal(f.statsRequests().length, 0, "polling a queued registered prompt cannot sample another execution");
  assert.equal(f.control.hostReads, 0);
  assert.equal(host.peekHostMemoryWatch(a.promptId), null);
  assert.deepEqual(a.samples, []);

  const requestedAtMs = Date.now();
  assert.deepEqual(await client.observePromptForSafeStop(b.promptId), { state: "active", phase: "rendering" });
  await flush();
  assert.equal(f.statsRequests().length, 1);
  assert.equal(f.control.hostReads, 1);
  assert.equal(b.samples.length, 1);
  assert.deepEqual(b.samples[0], {
    promptId: b.promptId, requestedAtMs, observedAtMs: requestedAtMs,
    hostMemory: { memAvailableBytes: 1_234_567 * 1024, memFreeBytes: 654_321 * 1024, swapFreeBytes: 17 * 1024 },
    stats: stats(), error: null,
  });
  assert.deepEqual(a.samples, []);
  assert.equal((await client.getRenderStatus(b.promptId)).phase, "rendering");
  await flush();
  assert.equal(f.statsRequests().length, 1, "the observer introduces no second sampler or extra HTTP poll");
  assert.equal(host.peekHostMemoryWatch(b.promptId).memorySamples, 1);
  assert.equal(client.takeGpuPeak(b.promptId).samples, 1, "the legacy peak consumer uses the same fetched response");
});

test("missing counters stay unknown and failed stats reads still deliver the available host evidence", async (t) => {
  const f = fixture(t);
  const a = f.register();
  f.control.running = [a.promptId];
  f.control.hostText = "MemTotal: 999999 kB\n";
  f.control.statsReply = () => Response.json({ system: {}, devices: [{ name: "unreported" }] });
  await client.observePromptForSafeStop(a.promptId);
  await flush();
  assert.deepEqual(a.samples[0].hostMemory, { memAvailableBytes: null, memFreeBytes: null, swapFreeBytes: null });
  assert.deepEqual(a.samples[0].stats, { system: {}, devices: [{ name: "unreported" }] });
  assert.equal(a.samples[0].error, null);
  assert.equal(client.takeGpuPeak(a.promptId), null, "missing hardware counters do not become zero peaks");

  f.advance();
  f.control.hostText = meminfo(76543, 12345, 0);
  f.control.statsReply = () => Response.json({ error: "unavailable" }, { status: 503 });
  await client.observePromptForSafeStop(a.promptId);
  await flush();
  assert.equal(a.samples.length, 2);
  assert.equal(a.samples[1].stats, null);
  assert.match(a.samples[1].error, /503/);
  assert.deepEqual(a.samples[1].hostMemory, { memAvailableBytes: 76543 * 1024, memFreeBytes: 12345 * 1024, swapFreeBytes: 0 });

  f.advance();
  f.control.hostError = true;
  f.control.statsReply = () => { throw new Error("transport unavailable"); };
  await client.observePromptForSafeStop(a.promptId);
  await flush();
  assert.equal(a.samples.length, 3);
  assert.equal(a.samples[2].hostMemory, null);
  assert.equal(a.samples[2].stats, null);
  assert.match(a.samples[2].error, /could not be read/);
});

test("drain awaits a pending response and permanently closes collection before an immutable seal", async (t) => {
  const f = fixture(t);
  const a = f.register();
  const response = deferred();
  t.after(() => response.resolve(Response.json(stats("cleanup"))));
  f.control.running = [a.promptId];
  f.control.statsReply = () => response.promise;
  const requestedAtMs = Date.now();
  await client.observePromptForSafeStop(a.promptId);
  assert.equal(f.statsRequests().length, 1);
  let drained = false;
  const finishing = a.handle.drain().then(() => { drained = true; });
  await flush();
  assert.equal(drained, false, "the sink cannot be sealed while its response is pending");
  assert.deepEqual(a.samples, []);

  f.advance();
  await client.observePromptForSafeStop(a.promptId);
  await flush();
  assert.equal(f.statsRequests().length, 1, "a late running observation cannot restart a closing observer");
  response.resolve(Response.json(stats("late-but-owned")));
  await finishing;
  assert.equal(a.samples.length, 1, "the already-owned response is delivered before drain resolves");
  assert.equal(a.samples[0].requestedAtMs, requestedAtMs);
  assert.equal(a.samples[0].observedAtMs, Date.now());
  const sealed = structuredClone(a.samples);
  f.advance();
  await client.observePromptForSafeStop(a.promptId);
  await client.getRenderStatus(a.promptId);
  await flush();
  assert.equal(f.statsRequests().length, 1, "drain remains closed after the pending promise is removed");
  assert.deepEqual(a.samples, sealed, "no post-seal evidence arrives");
});

test("reclaiming the same prompt ignores the predecessor's late response and stale disposal", async (t) => {
  const f = fixture(t);
  const old = f.register();
  const response = deferred();
  t.after(() => response.resolve(Response.json(stats("cleanup"))));
  f.control.running = [old.promptId];
  f.control.statsReply = () => response.promise;
  await client.observePromptForSafeStop(old.promptId);
  assert.equal(f.statsRequests().length, 1);
  const current = f.register(old.promptId);
  old.handle.dispose(); // must not remove the replacement map entry
  const oldDrain = old.handle.drain();
  await client.observePromptForSafeStop(current.promptId);
  response.resolve(Response.json(stats("obsolete-claim")));
  await oldDrain;
  await flush();
  assert.deepEqual(old.samples, []);
  assert.deepEqual(current.samples, [], "old in-flight data cannot enter the replacement claim");
  f.advance();
  f.control.statsReply = () => Response.json(stats("current-claim"));
  await client.observePromptForSafeStop(current.promptId);
  await flush();
  assert.equal(f.statsRequests().length, 2);
  assert.equal(current.samples.length, 1, "the replacement remains registered after stale dispose/drain");
  assert.equal(current.samples[0].stats.system.comfyui_version, "current-claim");
  assert.deepEqual(old.samples, []);
});

test("unregistered legacy polling still samples at its existing cadence", async (t) => {
  const f = fixture(t);
  const promptId = randomUUID();
  f.promptIds.add(promptId);
  f.control.queued = [promptId];
  assert.equal((await client.getRenderStatus(promptId)).phase, "queued");
  await flush();
  assert.equal(f.statsRequests().length, 1);
  assert.equal(f.control.hostReads, 1);
  assert.equal(host.peekHostMemoryWatch(promptId).memorySamples, 1);
  assert.equal(client.takeGpuPeak(promptId).samples, 1);
});
