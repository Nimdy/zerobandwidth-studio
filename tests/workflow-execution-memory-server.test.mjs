import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createWorkflowExecutionMemorySession, executionMemoryRig, executionMemoryWorkload, executionMemoryTerminal, executionMemoryClockAlignment, referenceExecutionMemoryWorkload, referenceExecutionMemorySettlement,
} from "@/lib/projects/workflow-execution-memory-server";
import { assertExecutionMemoryPayload, executionMemoryEventKey } from "@/lib/receipts/execution-memory";

const RUN = "execution-memory-runtime-test";
const GRAPH = "a".repeat(64), EXECUTED = "b".repeat(64), MANIFEST = "c".repeat(64);
const REVISION = "test-package@sha256:" + "d".repeat(64);
const HOST = { memAvailableBytes: 900001, memFreeBytes: 700003, swapFreeBytes: 300007 };
const STATS = {
  system: { ram_total: 1000001, ram_free: 500003, argv: ["main.py", "--gpu-only"],
    comfyui_version: "0.34.0", python_version: "3.12.7", pytorch_version: "2.8.0" },
  devices: [{ name: "NVIDIA GB10", vram_total: 800001, vram_free: 200001,
    torch_vram_total: 400001, torch_vram_free: 100001 }],
};
const PAYLOAD = {
  intent: { slotValues: { width: 1024, height: 768, fps: 24, durationSeconds: 5 } },
  bindings: [{ slotId: "width", value: 896 }, { slotId: "height", value: 512 },
    { slotId: "fps", value: 24 }, { slotId: "durationSeconds", value: 5 }],
};
const COMPILATION = {
  artifactId: "test-package", revisionId: REVISION,
  modelManifest: { manifestSha256: MANIFEST }, receipt: { submittedGraphSha256: GRAPH,
    slots: [{ name: "width", path: ["1", "inputs", "width"], expected: 768 },
      { name: "height", path: ["1", "inputs", "height"], expected: 512 },
      { name: "fps", path: ["1", "inputs", "fps"], expected: 24 },
      { name: "durationSeconds", path: ["1", "inputs", "duration"], expected: 5 }] },
};
function history(type = "execution_success", promptId = RUN, { start = 1100, end = 5000 } = {}) {
  return { [RUN]: { status: { messages: [
    ["execution_start", { prompt_id: promptId, timestamp: start }],
    [type, { prompt_id: promptId, timestamp: end }],
  ] } } };
}
function receipt() {
  return {
    status: "available", evidenceEpoch: "test-epoch", run: { promptId: RUN },
    history: [
      { link: "submitted-graph", state: "present", payload: { promptId: RUN, graphSha256: GRAPH } },
      { link: "executed-graph", state: "present", payload: { promptId: RUN, graphSha256: EXECUTED } },
      { link: "workflow-package", state: "present", payload: {
        packageId: "test-package", revisionId: REVISION, modelManifest: { manifestSha256: MANIFEST },
      } },
    ],
  };
}
function harness({ checkpoint, time = 1000, overrides = {} } = {}) {
  let at = time, live = true, observer, persisted = checkpoint;
  const writes = [], appends = [], log = [];
  const owner = {
    runId: RUN, evidenceEpoch: "test-epoch", checkpoint,
    now: () => at,
    assertLive() { if (!live) throw new Error("worker fenced"); },
    persist(value) { persisted = structuredClone(value); writes.push(persisted); log.push(value.watch.finalized ? "sealed" : "checkpoint"); },
  };
  const deps = {
    clockAlignment: "same-host",
    async readStats() { log.push("probe"); return { observedAtMs: at, stats: STATS }; },
    register(promptId, sink) {
      assert.equal(promptId, RUN); observer = sink; log.push("register");
      return { async drain() { log.push("drain"); }, dispose() { log.push("dispose"); } };
    },
    readReceipt: receipt,
    append(value) {
      assertExecutionMemoryPayload(value.payload, RUN);
      assert.equal(value.eventKey, executionMemoryEventKey(value.payload));
      assert.deepEqual(persisted.watch.finalized, value.payload, "immutable payload must be durable before append");
      log.push("append"); appends.push(structuredClone(value));
      return { event: { eventKey: value.eventKey }, inserted: true };
    },
    ...overrides,
  };
  const register = deps.register;
  deps.register = (promptId, sink) => { observer = sink; return register(promptId, sink); };
  const session = createWorkflowExecutionMemorySession(owner, deps);
  return { session, owner, deps, writes, appends, log,
    get checkpoint() { return persisted; }, get observer() { return observer; },
    clock(value) { at = value; }, fence() { live = false; },
    sample(observedAtMs, stats = STATS, hostMemory = HOST) {
      at = Math.max(at, observedAtMs);
      observer.onSample({ promptId: RUN, requestedAtMs: observedAtMs - 1, observedAtMs, stats, hostMemory, error: null });
    },
    async start(profileId = "dgx-spark") { await session.start({ profileId, payload: PAYLOAD, compilation: COMPILATION }); },
  };
}

test("runtime facts preserve bytes and separate requested geometry from submitted bindings", () => {
  const rig = executionMemoryRig({ observedAtMs: 1000, stats: STATS }, "dgx-spark");
  assert.equal(rig.deviceTotalBytes, 800001);
  assert.equal(rig.hostTotalBytes, 1000001);
  assert.equal(rig.memoryPolicy, "studio");
  assert.equal(rig.comfyuiVersion, "0.34.0");
  assert.equal(rig.driverVersion, null);
  assert.equal(rig.swapTotalBytes, null);
  const workload = executionMemoryWorkload(PAYLOAD, COMPILATION);
  assert.equal(workload.requested.width, 1024);
  assert.equal(workload.bound.width, 768);
  assert.equal(workload.bound.frameCount, null, "duration × fps is not an explicitly bound frame count");
  assert.equal(workload.modelManifestSha256, MANIFEST);
  const unknown = executionMemoryRig(null, "dgx-spark");
  assert.equal(unknown.source, "unavailable");
  assert.equal(unknown.gpuName, null);
  assert.equal(unknown.deviceTotalBytes, null);
});

test("engine history supplies prompt-specific outcome and bounds; job success is never inferred", () => {
  assert.deepEqual(executionMemoryTerminal(history("execution_interrupted"), RUN, 6000), {
    outcome: "interrupted", executedGraphSha256: null, terminalObservedAtMs: 6000,
    window: { source: "comfy-history", startMs: 1100, endMs: 5000 },
  });
  for (const foreign of [history("execution_success", "another-prompt"), { [RUN]: { status: { completed: true, status_str: "success" } } }, null]) {
    const terminal = executionMemoryTerminal(foreign, RUN, 6000);
    assert.equal(terminal.outcome, "unknown");
    assert.deepEqual(terminal.window, { source: "unavailable", startMs: null, endMs: null });
  }
  assert.equal(executionMemoryTerminal(history("execution_error"), RUN, 6000).outcome, "failed");
  const badClock = executionMemoryTerminal(history("execution_success", RUN, { start: 7000, end: 5000 }), RUN, 8000);
  assert.equal(badClock.outcome, "succeeded");
  assert.equal(badClock.window.source, "unavailable");
});

test("no checkpoint stays absent on historical terminal replay, and non-DGX capture does not probe", async () => {
  const h = harness();
  await h.session.seal();
  await h.start("rtx5090");
  assert.deepEqual(h.log, []);
  assert.equal(h.checkpoint, undefined);
  h.session.dispose();
});

test("baseline is exact, periodic checkpoints persist, and terminal drain includes an in-flight sample before sealing", async () => {
  let releaseDrain;
  const drain = new Promise((resolve) => { releaseDrain = resolve; });
  let sink;
  const h = harness({ overrides: {
    register(_id, observer) {
      sink = observer;
      return { drain: () => drain, dispose() {} };
    },
  } });
  await h.start();
  h.clock(1050);
  sink.onBaseline({ atMs: 1050, hostMemory: HOST });
  assert.deepEqual(h.checkpoint.watch.baseline.hostMemAvailableBytes, HOST.memAvailableBytes);
  h.sample(2000);
  h.clock(17000);
  h.sample(17000);
  assert.equal(h.checkpoint.watch.observations.length, 2, "existing samples checkpoint after 15 seconds");
  h.clock(18000);
  h.session.noteHistory(history("execution_success", RUN, { start: 1100, end: 18000 }), EXECUTED);
  const sealing = h.session.seal();
  await Promise.resolve();
  assert.equal(h.appends.length, 0);
  h.sample(17500, { ...STATS, devices: [{ ...STATS.devices[0], vram_free: 1 }] });
  releaseDrain();
  await sealing;
  const final = h.appends[0].payload;
  assert.equal(final.metrics.deviceMemoryUsedPeak.valueBytes, 800000);
  assert.equal(final.metrics.deviceMemoryUsedPeak.samples, 3);
  assert.equal(final.executedGraphSha256, EXECUTED);
  assert.equal(final.outcome, "succeeded");
  assert.equal(final.coverage.attribution, "execution-window");
  assert.equal(h.checkpoint.recordedEventKey, h.appends[0].eventKey);
});

test("reclaim restores frozen rig, workload and baseline, reports the gap, and never probes the current rig", async () => {
  const first = harness();
  await first.start();
  first.clock(1050); first.observer.onBaseline({ atMs: 1050, hostMemory: HOST });
  first.sample(17000);
  first.session.dispose();
  const recovered = harness({ checkpoint: first.checkpoint, time: 18000,
    overrides: { async readStats() { assert.fail("reclaim must not probe"); } } });
  await recovered.start();
  recovered.observer.onBaseline({ atMs: 18100, hostMemory: { ...HOST, memAvailableBytes: 1 } });
  recovered.sample(19000);
  recovered.clock(20000); recovered.session.noteHistory(history("execution_success", RUN, { start: 1100, end: 19500 }), EXECUTED);
  await recovered.session.seal();
  const final = recovered.appends[0].payload;
  assert.deepEqual(final.rig, first.checkpoint.watch.provenance.rig);
  assert.deepEqual(final.baseline, first.checkpoint.watch.baseline);
  assert.equal(final.coverage.restartGaps, 1);
  assert.equal(final.coverage.continuity, "interrupted");
  assert.equal(recovered.log.includes("probe"), false);
});

test("append failure retains sealed bytes and missing-receipt evidence; explicit helper retry keeps the same semantic key", async () => {
  let attempts = 0;
  const first = harness({ overrides: { append() { attempts += 1; throw new Error("receipt writer unavailable"); } } });
  await first.start(); first.sample(2000); first.clock(6000);
  first.session.noteHistory(history("execution_interrupted"), EXECUTED);
  await first.session.seal();
  assert.equal(attempts, 1);
  assert.equal(first.checkpoint.recordedEventKey, null);
  assert.match(first.checkpoint.appendError, /not recorded.*receipt writer unavailable/);
  const frozen = structuredClone(first.checkpoint.watch.finalized);
  const recovered = harness({ checkpoint: first.checkpoint, time: 9000,
    overrides: { async readStats() { assert.fail("finalized replay must not probe"); },
      register() { assert.fail("finalized replay must not resume sampling"); } } });
  await recovered.session.seal();
  assert.deepEqual(recovered.appends[0].payload, frozen);
  assert.equal(recovered.appends[0].eventKey, executionMemoryEventKey(frozen));
  assert.equal(recovered.checkpoint.appendError, null);
  assert.equal(recovered.checkpoint.watch.finalized.coverage.restartGaps, frozen.coverage.restartGaps);
  // This is an explicit helper retry, not an automatic repair of a terminal ledger row.
});

test("failed durable seal and missing receipt authority both prevent append without becoming render errors", async () => {
  const h = harness();
  await h.start(); h.sample(2000); h.clock(6000); h.session.noteHistory(history());
  h.owner.persist = () => { throw new Error("checkpoint storage unavailable"); };
  await h.session.seal();
  assert.equal(h.appends.length, 0);

  for (const absentLink of ["submitted-graph", "executed-graph", "workflow-package"]) {
    const missing = harness({ overrides: { readReceipt() {
      const value = receipt(); value.history = value.history.filter((event) => event.link !== absentLink); return value;
    } } });
    await missing.start(); missing.clock(6000); missing.session.noteHistory(history(), EXECUTED);
    await missing.session.seal();
    assert.equal(missing.appends.length, 0, absentLink);
    assert.ok(missing.checkpoint.watch.finalized);
    assert.equal(missing.checkpoint.recordedEventKey, null);
    assert.match(missing.checkpoint.appendError, /not recorded/);
  }
});

test("lost worker cannot append or persist after a pending drain completes", async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const h = harness({ overrides: { register() { return { drain: () => pending, dispose() {} }; } } });
  await h.start(); h.clock(6000); h.session.noteHistory(history());
  const count = h.writes.length;
  const sealing = h.session.seal();
  await Promise.resolve(); h.fence(); release();
  await assert.rejects(sealing, /worker fenced/);
  assert.equal(h.writes.length, count);
  assert.equal(h.appends.length, 0);
});

test("unknown clock alignment keeps remote stats but never labels local meminfo as that rig", async () => {
  const h = harness({ overrides: { clockAlignment: "unknown" } });
  await h.start(); h.clock(1050); h.observer.onBaseline({ atMs: 1050, hostMemory: HOST });
  h.sample(2000); h.clock(6000); h.session.noteHistory(history()); await h.session.seal();
  const final = h.appends[0].payload;
  assert.equal(final.baseline.source, "unavailable");
  assert.equal(final.metrics.hostMemAvailableMin.valueBytes, null);
  assert.equal(final.metrics.deviceMemoryUsedPeak.valueBytes, 600000);
  assert.equal(final.coverage.attribution, "prompt-watch");
});

test("missing history and missing memory counters stay unknown even when a terminal owner seals", async () => {
  const h = harness({ overrides: { async readStats() { return null; } } });
  await h.start(); h.sample(2000, { system: {}, devices: [{}] }, null);
  h.clock(6000); h.session.noteHistory(null); await h.session.seal();
  const final = h.appends[0].payload;
  assert.equal(final.outcome, "unknown");
  assert.equal(final.executedGraphSha256, null);
  assert.equal(final.window.source, "unavailable");
  assert.equal(final.rig.source, "unavailable");
  for (const metric of Object.values(final.metrics)) {
    assert.equal(metric.valueBytes, null);
    assert.equal(metric.samples, 0);
    assert.ok(metric.reason);
  }
});

test("same-host readings require both explicit deployment assertion and loopback endpoint", () => {
  assert.equal(executionMemoryClockAlignment("http://127.0.0.1:8188", ""), "unknown");
  assert.equal(executionMemoryClockAlignment("http://127.0.0.1:8188", "0"), "unknown");
  assert.equal(executionMemoryClockAlignment("http://gpu-host:8188", "1"), "unknown");
  assert.equal(executionMemoryClockAlignment("http://127.0.0.1:8188", "1"), "same-host");
});

test("disposed capture ignores already-held callbacks even while the worker lease remains live", async () => {
  const h = harness();
  await h.start();
  const sink = h.observer, writes = h.writes.length;
  h.session.dispose();
  sink.onBaseline({ atMs: 1100, hostMemory: HOST });
  sink.onSample({ promptId: RUN, requestedAtMs: 1900, observedAtMs: 2000, stats: STATS, hostMemory: HOST, error: null });
  assert.equal(h.writes.length, writes);
  assert.equal(h.checkpoint.watch.baselineCaptured, false);
});

test("reclaim across a topology assertion change retains original samples without importing new counters or clock bounds", async () => {
  for (const original of ["same-host", "unknown"]) {
    const first = harness({ overrides: { clockAlignment: original } });
    await first.start(); first.sample(17000); first.session.dispose();
    const recovered = harness({ checkpoint: first.checkpoint, time: 18000, overrides: {
      clockAlignment: original === "same-host" ? "unknown" : "same-host",
      register() { assert.fail("changed topology must not import new samples under the frozen rig"); },
      async readStats() { assert.fail("reclaim must not refresh the rig"); },
    } });
    await recovered.start();
    recovered.clock(20000);
    recovered.session.noteHistory(history("execution_success", RUN, { start: 1100, end: 19500 }), EXECUTED);
    await recovered.session.seal();
    const final = recovered.appends[0].payload;
    assert.equal(final.coverage.clockAlignment, original);
    assert.equal(final.coverage.restartGaps, 1);
    assert.equal(final.coverage.attribution, "prompt-watch");
    assert.equal(final.window.source, "unavailable");
    assert.equal(final.metrics.deviceMemoryUsedPeak.samples, 1);
    assert.equal(final.metrics.deviceMemoryUsedPeak.valueBytes, 600000);
    assert.equal(final.outcome, "succeeded");
  }
});

test("reference workload uses admitted canvas and exact compiled bindings; derived frame count stays absent", () => {
  const workload = referenceExecutionMemoryWorkload({
    timeline: { width: 1920, height: 1080, fps: 30, requestedDurationSeconds: 5.5 },
    receipt: COMPILATION.receipt, packageId: "test-package", revisionId: REVISION, modelManifestSha256: MANIFEST,
  });
  assert.deepEqual(workload.requested, { width: 1920, height: 1080, fps: 30, durationSeconds: 5.5 });
  assert.deepEqual(workload.bound, { width: 768, height: 512, fps: 24, durationSeconds: 5, frameCount: null });
});

test("different accepted prompt starts a distinct durable capture without relabeling requested samples or baseline", async () => {
  const accepted = "accepted-comfy-prompt", sinks = new Map(), registrations = [];
  let resolveDrain;
  const pending = new Promise((resolve) => { resolveDrain = resolve; });
  const h = harness({ overrides: {
    register(promptId, sink) {
      sinks.set(promptId, sink); registrations.push(promptId);
      return { drain: () => promptId === RUN ? pending : Promise.resolve(), dispose() {} };
    },
    readReceipt() {
      const value = receipt(); value.run.promptId = accepted;
      for (const event of value.history) if (event.payload.promptId) event.payload.promptId = accepted;
      return value;
    },
  } });
  await h.start();
  h.clock(1050); sinks.get(RUN).onBaseline({ atMs: 1050, hostMemory: HOST });
  h.sample(2000);
  h.clock(3000);
  const adopting = h.session.acceptPrompt(accepted);
  await Promise.resolve();
  assert.deepEqual(registrations, [RUN], "new observer waits for the old in-flight sampling boundary");
  h.sample(2500);
  resolveDrain(); await adopting;
  assert.deepEqual(registrations, [RUN, accepted]);
  assert.equal(h.checkpoint.watch.provenance.promptId, accepted);
  assert.equal(h.checkpoint.watch.provenance.runId, RUN);
  assert.equal(h.checkpoint.watch.baseline.source, "unavailable");
  assert.equal(h.checkpoint.watch.observations.length, 0);
  assert.deepEqual(h.checkpoint.supersededPromptCaptures[0].observations.map((sample) => sample.promptId), [RUN, RUN]);
  assert.equal(h.checkpoint.supersededPromptCaptures[0].baseline.hostMemAvailableBytes, HOST.memAvailableBytes);
  const superseded = structuredClone(h.checkpoint.supersededPromptCaptures);
  sinks.get(RUN).onSample({ promptId: RUN, requestedAtMs: 3001, observedAtMs: 3002, stats: STATS, hostMemory: HOST, error: null });
  h.clock(4000);
  sinks.get(accepted).onSample({ promptId: accepted, requestedAtMs: 3999, observedAtMs: 4000, stats: STATS, hostMemory: HOST, error: null });
  h.clock(6000);
  h.session.noteHistory({ [accepted]: history("execution_success", accepted, { start: 1100, end: 5000 })[RUN] }, EXECUTED);
  await h.session.seal();
  assert.equal(h.appends.length, 1);
  assert.equal(h.appends[0].payload.promptId, accepted);
  assert.equal(h.appends[0].payload.runId, RUN);
  assert.equal(h.appends[0].payload.metrics.deviceMemoryUsedPeak.samples, 1);
  assert.equal(h.appends[0].payload.baseline.source, "unavailable");
  assert.deepEqual(h.checkpoint.supersededPromptCaptures, superseded);
  assert.ok(h.checkpoint.supersededPromptCaptures[0].observations.every((sample) => sample.promptId === RUN));
  h.session.dispose();

  const resumed = harness({ checkpoint: h.checkpoint, time: 7000, overrides: {
    readStats() { assert.fail("sealed replay never probes"); },
    register() { assert.fail("sealed replay never registers"); },
    readReceipt: h.deps.readReceipt,
  } });
  await resumed.session.acceptPrompt(accepted);
  await resumed.session.seal();
  assert.deepEqual(resumed.appends[0].payload, h.appends[0].payload);
  assert.equal(resumed.appends[0].eventKey, h.appends[0].eventKey);
  resumed.session.dispose();
});

test("different prompt capture remains unrecorded without matching actual submitted evidence", async () => {
  const h = harness({ overrides: { register() { return { async drain() {}, dispose() {} }; } } });
  await h.start(); h.clock(2000); await h.session.acceptPrompt("unmatched-actual");
  h.clock(3000); await h.session.seal();
  assert.equal(h.appends.length, 0);
  assert.equal(h.checkpoint.recordedEventKey, null);
  assert.match(h.checkpoint.appendError, /Matching accepted submitted-graph evidence/);
  assert.equal(h.checkpoint.watch.finalized.promptId, "unmatched-actual");
  h.session.dispose();
});

test("reference settlement drains before free and preserves successful engine history through later adoption failure", async () => {
  let releaseDrain;
  const pending = new Promise((resolve) => { releaseDrain = resolve; });
  const h = harness({ overrides: { register() { return { drain: () => pending, dispose() {} }; } } });
  await h.start(); h.clock(6000);
  const order = [];
  const hooks = referenceExecutionMemorySettlement(h.session, {
    assertLive: h.owner.assertLive, readTerminalHistory: async () => history(),
    readExecutedGraphSha256: () => EXECUTED,
    freeIfHeavyResident: async () => { order.push("free"); assert.ok(h.checkpoint.watch.finalized); },
    advisory: (error) => assert.fail(String(error)),
  });
  await hooks.readTerminalHistory(RUN);
  const freeing = hooks.freeIfHeavyResident();
  await Promise.resolve();
  assert.deepEqual(order, []);
  releaseDrain(); await freeing;
  assert.deepEqual(order, ["free"]);
  assert.equal(h.appends[0].payload.outcome, "succeeded", "the resource owner may fail adoption without rewriting engine history");
  assert.equal(h.appends[0].payload.executedGraphSha256, EXECUTED);
  h.session.dispose();
});

test("reference settlement absence stays unknown and advisory append errors still release residency", async () => {
  const h = harness({ overrides: { append() { throw new Error("receipt unavailable"); } } });
  await h.start(); h.clock(6000);
  let freed = 0;
  const hooks = referenceExecutionMemorySettlement(h.session, {
    assertLive: h.owner.assertLive, readTerminalHistory: async () => null,
    readExecutedGraphSha256: () => null,
    freeIfHeavyResident: async () => { freed++; }, advisory: () => {},
  });
  await hooks.readTerminalHistory(RUN);
  await hooks.freeIfHeavyResident();
  assert.equal(freed, 1);
  assert.equal(h.checkpoint.watch.finalized.outcome, "unknown");
  assert.equal(h.checkpoint.watch.finalized.window.source, "unavailable");
  assert.match(h.checkpoint.appendError, /receipt unavailable/);
  h.session.dispose();
});

test("reference settlement never frees from a fenced owner and an absent historical session records nothing", async () => {
  const h = harness(); await h.start(); h.clock(6000);
  let freed = 0;
  const hooks = referenceExecutionMemorySettlement(h.session, {
    assertLive: h.owner.assertLive, readTerminalHistory: async () => history(),
    readExecutedGraphSha256: () => EXECUTED,
    freeIfHeavyResident: async () => { freed++; }, advisory: () => {},
  });
  h.fence();
  await assert.rejects(hooks.freeIfHeavyResident(), /fenced/);
  assert.equal(freed, 0); assert.equal(h.appends.length, 0);
  h.session.dispose();
  const historical = referenceExecutionMemorySettlement(null, {
    assertLive() {}, readTerminalHistory: async () => null,
    readExecutedGraphSha256() { assert.fail("no retroactive capture"); },
    freeIfHeavyResident: async () => { freed++; }, advisory() {},
  });
  await historical.freeIfHeavyResident();
  assert.equal(freed, 1);
});

test("a held missing-history read does not freeze the observation boundary before a later terminal history", async () => {
  const h = harness(); await h.start();
  h.clock(2000); h.session.noteHistory(null);
  h.sample(4000); h.clock(6000); h.session.noteHistory(history(), EXECUTED);
  await h.session.seal();
  assert.equal(h.checkpoint.watch.finalization.terminalObservedAtMs, 6000);
  assert.equal(h.appends[0].payload.metrics.deviceMemoryUsedPeak.samples, 1);
  assert.equal(h.appends[0].payload.outcome, "succeeded");
  h.session.dispose();
});

test("safe Stop's existing history observation retains interruption and success clocks if a later history read disappears", async () => {
  for (const [type, outcome] of [["execution_interrupted", "interrupted"], ["execution_success", "succeeded"]]) {
    const h = harness(); await h.start(); h.clock(6000);
    const hooks = referenceExecutionMemorySettlement(h.session, {
      assertLive: h.owner.assertLive,
      async observePrompt(promptId, onHistory) {
        assert.equal(promptId, RUN); onHistory(history(type));
        return { state: "terminal", status: { phase: type === "execution_success" ? "completed" : "failed", output: null, error: null, queuePosition: -1 } };
      },
      readTerminalHistory: async () => null, readExecutedGraphSha256: () => null,
      freeIfHeavyResident: async () => {}, advisory: (error) => assert.fail(String(error)),
    });
    assert.equal((await hooks.observePrompt(RUN)).state, "terminal");
    await hooks.readTerminalHistory(RUN);
    await hooks.freeIfHeavyResident();
    assert.equal(h.appends[0].payload.outcome, outcome);
    assert.deepEqual(h.appends[0].payload.window, { source: "comfy-history", startMs: 1100, endMs: 5000 });
    h.session.dispose();
  }
});

test("null reference session returns original lifecycle functions and never installs a history observer or fence", async () => {
  const readTerminalHistory = async () => null, freeIfHeavyResident = async () => {};
  const hooks = referenceExecutionMemorySettlement(null, {
    assertLive() { assert.fail("absent capture adds no fence"); },
    readTerminalHistory, freeIfHeavyResident,
    observePrompt() { assert.fail("absent capture adds no observation"); },
    readExecutedGraphSha256() { assert.fail("absent capture reads no receipts"); },
    advisory() { assert.fail("absent capture has no diagnostic side effects"); },
  });
  assert.equal(hooks.readTerminalHistory, readTerminalHistory);
  assert.equal(hooks.freeIfHeavyResident, freeIfHeavyResident);
  assert.equal(hooks.observePrompt, undefined);
  await hooks.readTerminalHistory(RUN); await hooks.freeIfHeavyResident();
});
