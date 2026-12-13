/**
 * THE GPU WORKER HOST (#83): one process-wide state, a supersede on hot reload,
 * and the pair of traces that make "did my change take effect" answerable.
 *
 * Every dependency is a fake, so the protocol is exercised without sqlite, a
 * queue or a GPU. The loop is driven by a scripted `iterate` that resolves on
 * demand, so ordering is asserted rather than assumed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { createGpuWorkerHost, blankGpuWorkerHostState } = await import("@/lib/projects/gpu-worker-host");

function harness({ production = false } = {}) {
  let authoritative = 0;
  const traces = [];
  const deadLetters = [];
  let starts = 0;
  /* A queue of pending iterations: the test resolves each one explicitly. */
  const pending = [];
  const state = blankGpuWorkerHostState();
  const deps = {
    boot: () => (authoritative += 1),
    current: () => authoritative,
    iterate: (generation) => new Promise((resolve) => pending.push({ generation, resolve })),
    onStart: () => { starts += 1; },
    trace: (event) => traces.push(event),
    deadLetter: (site, error) => deadLetters.push([site, error]),
    now: () => "2026-09-01T00:00:00.000Z",
    isProduction: () => production,
    owner: "copy-a",
    revision: `v1:100:${"a".repeat(64)}`,
  };
  const host = createGpuWorkerHost(state, deps);
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  return {
    host, state, deps, traces, deadLetters, pending,
    get starts() { return starts; },
    get authoritative() { return authoritative; },
    /** Let the loop reach its next iterate() call. */
    tick,
    /** Resolve the oldest pending iteration with an outcome and let the loop advance. */
    async step(outcome) { const next = pending.shift(); next.resolve(outcome); await tick(); await tick(); },
    /** Simulate a foreign bump (another process, a script). */
    foreignBump() { authoritative += 1; },
  };
}

test("an unchanged worker loaded through a cold route preserves the running owner and generation", async () => {
  const h = harness();
  h.host.register();
  h.host.ensure();
  await h.tick();
  let replacementCalls = 0;
  const copy = createGpuWorkerHost(h.state, { ...h.deps, owner: "cold-route",
    iterate() { replacementCalls += 1; return Promise.resolve("idle"); },
  });
  assert.deepEqual(copy.register(), { superseded: false, generation: 1 });
  copy.ensure();
  assert.equal(h.authoritative, 1);
  assert.equal(h.state.supersedes, 0);
  assert.equal(h.pending.length, 1, "the in-flight iteration keeps its owner");
  await h.step("idle");
  copy.ensure();
  assert.equal(replacementCalls, 0, "cold route ensure still delegates to the established owner");
  assert.equal(h.pending.length, 1);
});

test("late obsolete bundles cannot replace newer code, but a freshly compiled revert can", async () => {
  const h = harness(); h.host.register(); h.host.ensure(); await h.tick();
  const next = createGpuWorkerHost(h.state, { ...h.deps, owner: "new", revision: `v1:200:${"b".repeat(64)}` });
  next.register();
  const old = createGpuWorkerHost(h.state, { ...h.deps, owner: "obsolete" });
  assert.deepEqual(old.register(), { superseded: false, generation: 2 });
  assert.equal(h.authoritative, 2);
  const revert = createGpuWorkerHost(h.state, { ...h.deps, owner: "revert", revision: `v1:300:${"a".repeat(64)}` });
  assert.deepEqual(revert.register(), { superseded: true, generation: 3 });
  assert.equal(h.state.revision, `v1:300:${"a".repeat(64)}`);
});

test("a newer equal-code compilation advances the watermark without changing the owner", async () => {
  const h = harness(); h.host.register(); h.host.ensure(); await h.tick();
  const equal = createGpuWorkerHost(h.state, { ...h.deps, revision: `v1:300:${"a".repeat(64)}` });
  assert.deepEqual(equal.register(), { superseded: false, generation: 1 });
  const obsolete = createGpuWorkerHost(h.state, { ...h.deps, revision: `v1:200:${"b".repeat(64)}` });
  assert.deepEqual(obsolete.register(), { superseded: false, generation: 1 });
  assert.equal(h.state.revision, `v1:300:${"a".repeat(64)}`);
});

test("missing or uninjected compilation identity keeps conservative dev supersession", () => {
  for (const revision of [undefined, "__ZB_GPU_WORKER_COMPILED_REVISION__", "v1:1:not-a-digest"]) {
    const h = harness(); h.host.register();
    const copy = createGpuWorkerHost(h.state, { ...h.deps, revision });
    assert.equal(copy.register().superseded, true);
    assert.equal(h.state.revision, null);
  }
});

test("the first ensure boots the generation and starts one loop; a second ensure while running starts nothing", async () => {
  const h = harness();
  h.host.ensure();
  await h.tick();
  assert.equal(h.authoritative, 1, "boot bumps the authoritative generation");
  assert.equal(h.state.generation, 1);
  assert.equal(h.state.runningGeneration, 1);
  assert.equal(h.starts, 1);
  assert.deepEqual(h.traces.map((t) => t.kind), ["gpu-worker.boot"]);
  assert.equal(h.pending.length, 1, "the loop is waiting on its first iteration");

  h.host.ensure();
  h.host.ensure();
  await h.tick();
  assert.equal(h.starts, 1, "ensure while running must not start a second loop");
  assert.equal(h.pending.length, 1);
});

test("an idle loop ends without a retirement trace, and the next ensure restarts it under the same generation", async () => {
  const h = harness();
  h.host.ensure();
  await h.tick();
  await h.step("worked");
  await h.step("idle");
  assert.equal(h.state.runningGeneration, null, "idle clears the running flag");
  assert.equal(h.state.generation, 1, "the generation is kept; the queue merely drained");
  assert.ok(!h.traces.some((t) => t.kind === "gpu-worker.retired"), "going idle is not a retirement");

  h.host.ensure();
  await h.tick();
  assert.equal(h.authoritative, 1, "restarting an idle loop does not bump the generation");
  assert.equal(h.state.runningGeneration, 1);
  assert.equal(h.starts, 2);
});

test("a hot reload supersedes: the new copy bumps, starts, and the old loop retires with its own trace", async () => {
  const h = harness();
  /* Every module copy registers at evaluation before anything calls ensure. */
  assert.deepEqual(h.host.register(), { superseded: false, generation: null });
  h.host.ensure();
  await h.tick();
  assert.equal(h.state.runningGeneration, 1);

  /* A second module copy evaluates in the same process: register() finds the previous ensure. */
  const copyB = createGpuWorkerHost(h.state, { ...h.deps, owner: "copy-b", revision: `v1:200:${"b".repeat(64)}` });
  const registration = copyB.register();
  await h.tick();
  assert.deepEqual(registration, { superseded: true, generation: 2 });
  assert.equal(h.authoritative, 2);
  assert.equal(h.state.runningGeneration, 2, "the new loop owns the running flag");
  assert.equal(h.state.supersedes, 1);
  assert.equal(h.state.lastSupersedeAt, "2026-09-01T00:00:00.000Z");
  const supersede = h.traces.find((t) => t.kind === "gpu-worker.supersede");
  assert.ok(supersede);
  assert.deepEqual(supersede.meta, { from: 1, to: 2, reason: "module-evaluated", owner: "copy-b" });

  /* Both loops have a pending iteration: the old one (gen 1) and the new one (gen 2). */
  assert.deepEqual(h.pending.map((p) => p.generation), [1, 2]);
  /* The old loop finishes its iteration, checks the generation, and retires. */
  await h.step("worked");
  const retired = h.traces.find((t) => t.kind === "gpu-worker.retired");
  assert.ok(retired, "the old loop must announce its own retirement");
  assert.deepEqual(retired.meta, { generation: 1, current: 2, owner: "copy-a" });
  assert.equal(h.state.runningGeneration, 2, "the old loop's exit must not clear the successor's flag");
  assert.equal(h.state.lastRetiredAt, "2026-09-01T00:00:00.000Z");
  assert.deepEqual(h.pending.map((p) => p.generation), [2], "only the new loop keeps iterating");
});

test("an old copy's ensure delegates to the latest copy, so captured references never run stale code", async () => {
  const h = harness();
  const copyA = h.host;
  copyA.register();
  copyA.ensure();
  await h.tick();
  await h.step("idle");
  assert.equal(h.state.runningGeneration, null);

  let latestRan = 0;
  const copyB = createGpuWorkerHost(h.state, {
    ...h.deps, owner: "copy-b", revision: `v1:200:${"b".repeat(64)}`,
    iterate: (generation) => { latestRan += 1; return h.deps.iterate(generation); },
  });
  copyB.register();
  await h.tick();
  await h.step("idle");
  assert.equal(h.state.runningGeneration, null);

  /* A dependency table somewhere still holds copy A's ensure. */
  copyA.ensure();
  await h.tick();
  assert.equal(h.state.runningGeneration, 2);
  assert.equal(latestRan, 2, "the loop copy A started must be copy B's, the latest");
});

test("in production a re-evaluation registers but never supersedes", async () => {
  const h = harness({ production: true });
  h.host.register();
  h.host.ensure();
  await h.tick();
  const copyB = createGpuWorkerHost(h.state, { ...h.deps, owner: "copy-b", revision: `v1:200:${"b".repeat(64)}` });
  assert.deepEqual(copyB.register(), { superseded: false, generation: 1 });
  await h.tick();
  assert.equal(h.authoritative, 1, "production bumps only on boot");
  assert.equal(h.state.runningGeneration, 1);
  assert.ok(!h.traces.some((t) => t.kind === "gpu-worker.supersede"));
});

test("when the authoritative generation moves under this process, ensure takes over rather than stalling", async () => {
  const h = harness();
  h.host.ensure();
  await h.tick();
  await h.step("idle");
  h.foreignBump();
  assert.equal(h.authoritative, 2);

  h.host.ensure();
  await h.tick();
  assert.equal(h.authoritative, 3, "this process bumps past the foreign generation");
  assert.equal(h.state.generation, 3);
  assert.equal(h.state.runningGeneration, 3, "a loop is running -- this is the stall the old module state produced");
  const supersede = h.traces.find((t) => t.kind === "gpu-worker.supersede" && t.meta.reason === "generation-moved");
  assert.ok(supersede);
  assert.deepEqual([supersede.meta.from, supersede.meta.to], [1, 3]);
});

test("a loop that throws is dead-lettered and its running flag is released", async () => {
  const h = harness();
  h.host.ensure();
  await h.tick();
  h.pending.shift().resolve(Promise.reject(new Error("iteration exploded")));
  await h.tick(); await h.tick();
  assert.deepEqual(h.deadLetters.map(([site, error]) => [site, error.message]), [["gpu-worker.loop", "iteration exploded"]]);
  assert.equal(h.state.runningGeneration, null);
});
