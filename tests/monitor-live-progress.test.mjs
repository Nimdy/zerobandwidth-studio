import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedText } from "./component-runtime.mjs";

async function monitor(t, work = {}) {
  const timers = [], streams = [], requests = [];
  let queue = () => Response.json({ items: [], comfyReachable: true });
  t.mock.method(globalThis, "setInterval", (fn, ms) => { timers.push({ fn, ms }); return timers.length; });
  t.mock.method(globalThis, "clearInterval", () => {});
  const prior = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class {
    constructor(url) { this.url = url; this.closed = false; streams.push(this); }
    close() { this.closed = true; }
    emit(type, data) { if (!this.closed) this.onmessage?.({ data: JSON.stringify({ type, data }) }); }
  } });
  t.after(() => prior ? Object.defineProperty(globalThis, "EventSource", prior) : delete globalThis.EventSource);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url, init });
    if (url === "/api/gpu") return Response.json({ available: true, utilGpu: 0, memUsedMB: 23000, memTotalMB: 32768 });
    if (url === "/api/status") return Response.json({ batch: null, separation: null, gpuJob: null, ...work });
    assert.equal(url, "/api/queue");
    assert.equal(init?.method ?? "GET", "GET");
    return queue();
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/monitor"] });
  t.after(() => runtime.dispose());
  const { Monitor } = await runtime.load("@/components/monitor");
  const draw = () => renderedText(runtime.render(Monitor, {}));
  draw(); await runtime.flushEffects(); draw(); await runtime.flushEffects();
  return {
    draw, requests, streams,
    leave() { runtime.render(() => null); },
    async mount() { draw(); await runtime.flushEffects(); draw(); },
    emit(type, data = {}) { streams[0].onmessage({ data: JSON.stringify({ type, data }) }); },
    start() { this.emit("execution_start", { prompt_id: "run-a" }); this.emit("executing", { node: "13" }); assert.match(draw(), /rendering.*node #13/); },
    queue(answer) { queue = answer; },
    async poll() { await Promise.all(timers.filter(({ ms }) => ms === 4000).map(({ fn }) => fn())); draw(); await runtime.flushEffects(); },
  };
}

test("Monitor labels the coarse image residency family without promising Z-Image or instant stills", async t => {
  const page = await monitor(t, { warm: "z-image" });
  assert.match(page.draw(), /Image engine warm/);
  assert.doesNotMatch(page.draw(), /Z-Image warm|instant keyframes/);
});

test("Monitor explicit null node ends execution but absent node preserves progress", async (t) => {
  const page = await monitor(t); page.start();
  page.emit("executing", {}); assert.match(page.draw(), /rendering.*node #13/);
  page.emit("executing", { node: null }); assert.doesNotMatch(page.draw(), /rendering|node #13/);
});

test("Monitor reconciles missed completion only from a readable empty Comfy queue", async (t) => {
  const page = await monitor(t); page.start();
  await page.poll(); assert.doesNotMatch(page.draw(), /rendering|node #13/);
  assert.ok(page.requests.some(({ url }) => url === "/api/queue"));
  assert.doesNotMatch(page.draw(), /GPU is free/);
});

test("Monitor preserves external work and unread queue uncertainty despite an idle ledger", async (parent) => {
  const cases = [
    ["external work", () => Response.json({ items: [{ promptId: "external", status: "running", jobClass: "gpu" }], comfyReachable: true })],
    ["unreachable Comfy", () => Response.json({ items: [], comfyReachable: false })],
    ["missing reachability", () => Response.json({ items: [] })],
    ["missing items", () => Response.json({ comfyReachable: true })],
    ["HTTP refusal", () => Response.json({ items: [], comfyReachable: true }, { status: 503 })],
    ["transport error", () => { throw new Error("offline"); }],
  ];
  for (const [name, answer] of cases) await parent.test(name, async (t) => {
    const page = await monitor(t); page.start(); page.queue(answer);
    await page.poll(); assert.match(page.draw(), /rendering.*node #13/);
    assert.doesNotMatch(page.draw(), /GPU is free/);
  });
});

test("Monitor treats a Director planning pass as no render: it neither holds a missed completion nor counts as queue", async (t) => {
  /* /api/queue lists planning passes (CPU, hours long, card free) beside renders. */
  const planning = { jobId: "plan-1", kind: "planning pass", status: "running", jobClass: "cpu", stage: "song.notes" };
  const page = await monitor(t); page.start();
  page.queue(() => Response.json({ items: [planning], comfyReachable: true }));
  await page.poll(); assert.doesNotMatch(page.draw(), /rendering|node #13/, "a planning pass alone is an idle render queue");
  page.start();
  page.queue(() => Response.json({ items: [planning, { promptId: "external", status: "running", jobClass: "gpu" }], comfyReachable: true }));
  await page.poll(); assert.match(page.draw(), /rendering.*node #13/, "a real render beside it still holds the progress");
});

test("Monitor ignores an older empty queue response after new execution evidence", async (parent) => {
  for (const [type, data] of [["execution_start", { prompt_id: "run-b" }], ["progress", { value: 2, max: 10 }], ["executing", { node: "27" }], ["status", { status: { exec_info: { queue_remaining: 1 } } }]]) {
    await parent.test(type, async (t) => {
      const page = await monitor(t); page.start();
      let finish; page.queue(() => new Promise(resolve => { finish = resolve; }));
      const pending = page.poll(); assert.equal(typeof finish, "function");
      page.emit(type, data);
      finish(Response.json({ items: [], comfyReachable: true })); await pending;
      assert.match(page.draw(), /rendering/);
    });
  }
});

test("Monitor terminal success and zero queue still clear progress without polling", async (t) => {
  const page = await monitor(t);
  for (const type of ["execution_success", "execution_error", "execution_interrupted", "status"]) {
    page.start(); page.emit(type, { status: { exec_info: { queue_remaining: 0 } } });
    assert.doesNotMatch(page.draw(), /rendering|node #13/);
  }
});

test("Monitor uses the versioned shared relay and closes its previous subscription before remount", async (t) => {
  const page = await monitor(t);
  assert.equal(page.streams[0].url, "/api/comfy/events?transport=2");
  page.start();
  page.leave();
  assert.equal(page.streams[0].closed, true);
  await page.mount();
  assert.equal(page.streams.length, 2);
  assert.equal(page.streams.filter((stream) => !stream.closed).length, 1, "one effect owns one current browser subscription");
  page.streams[0].emit("executing", { node: "stale-old-node" });
  assert.doesNotMatch(page.draw(), /stale-old-node/);
  page.streams[1].emit("progress", { prompt_id: "current", value: 4, max: 8 });
  assert.match(page.draw(), /rendering/);
});
