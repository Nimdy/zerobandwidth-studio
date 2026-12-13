/**
 * THE FLIGHT RECORDER (Visualize plan, step 0; every prompt since v2, 2026-09-27).
 *
 * A prompt's execution messages are frozen in `lab_run_flight_events` by a
 * second subscriber on the one ComfyUI socket, because the trace table keeps
 * no sampler step at all and prunes everything else after 48 hours. Through
 * real Lab admissions and receipts, the real socket fan-out (a fake ComfyUI
 * that delivers only to the submitting client id, as the real one does), the
 * real trace writer, the real flight route and the isolated database:
 *
 *   1. eight `progress` events 50 ms apart are ALL kept;
 *   2. every prompt the cockpit submits is recorded, a Lab Run's and any
 *      other's alike (a shot clip loses its node timings with the trace
 *      otherwise); an id that is not a prompt id the cockpit submits is not;
 *   3. the backfill from the trace table is idempotent across two boots, and
 *      copies every prompt's rows;
 *   4. pruning the trace table still leaves the spans served (and a GET,
 *      before the backfill, projects from the trace rows as provisional and
 *      writes nothing);
 *   5. the sum of the spans matches the receipt's ComfyUI window to within
 *      a second;
 *   6. a Run's record stops at 5,000 rows, keeping its last few for the
 *      messages that end the prompt.
 *
 * Break-tested 2026-09-26, each mutation made and reverted by hand:
 *   - routing the recorder's `progress` through the trace throttle fails
 *     test 1: a copy of the bridge's 180 ms throttle in the recorder keeps 2
 *     of the 8 steps (1 and 5); gating on the bridge's own
 *     `recordComfyMessage` keeps none, because the bridge has just heard the
 *     same step and reset its clock;
 *   - dropping the `isLabPrompt` check recorded all six of the stranger's
 *     messages and failed the old test 2 (Lab Runs only). Since 2026-09-27
 *     that is the behaviour: restoring a Lab-only gate (a `lab_runs` lookup
 *     before the write) fails the new test 2, and the backfill's old JOIN on
 *     lab_runs fails test 3;
 *   - making the (run_id, source, source_ref) index non-unique doubles the
 *     backfill on the second boot and fails test 3;
 *   - reading only the trace table in `readLabFlight` serves "none" after the
 *     prune and fails test 4 (and tests 1 and 5 read "provisional");
 *   - leaving the last span open at `execution_success` fails test 5, and with
 *     its exact-sum assertions removed the within-a-second check alone still
 *     fails it (the SaveVideo span's 2.4 s is missing from the sum);
 *   - lifting the HAVING bound writes all 5,010 steps and fails test 6, and
 *     holding no rows back for the end writes 4,998 steps and fails it too.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const sharp = (await import("sharp")).default;
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const packages = await import("@/lib/comfy/ltx25-lab-packages");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { COCKPIT_CLIENT_ID } = await import("@/lib/comfy/config");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
const trace = await import("@/lib/trace/runtime");
const recorder = await import("@/lib/lab/lab-flight-recorder-server");
const route = await import("@/app/api/lab/runs/[id]/flight/route");
const { projectLabFlightSpans, flightCoverage, flightGaps } = await import("@/lib/lab/viz/flight-spans");
const { mergeLabFlightSources } = await import("@/lib/lab/viz/flight-events");

const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const FORK = packages.LTX25_LAB_I2V_PACKAGE_ID;
const GEOMETRY = { width: 1920, height: 1088, durationSeconds: 5, fps: 24 };
const T0 = Date.parse("2026-09-26T22:34:46.984Z");
const revision = (id) => { const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === id); return `${entry.id}@sha256:${entry.expectedRawSha256}`; };
const turn = () => new Promise((resolve) => setImmediate(resolve));

/** A real Lab Run with a real receipt (a placeholder prompt: no owner words in Git). */
async function admit(seed) {
  const bytes = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 10, g: 20, b: seed % 255 } } }).png().toBuffer();
  const start = await inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
  const [run] = await lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "i2v", packageId: FORK, expectedRevision: revision(FORK), prompt: "a placeholder prompt for a flight-record fixture", inputs: [start.sha256], slotValues: GEOMETRY, seeds: [seed],
  }), NO_KICK);
  return run.runId;
}

/** A ComfyUI stand-in: one clientId map, delivery only to the mapped socket (tests/comfy-event-transport.test.mjs). */
function comfy(t) {
  const sockets = [];
  const clients = new Map();
  class Socket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = Socket.CONNECTING;
    constructor(url) { this.clientId = new URL(url).searchParams.get("clientId"); sockets.push(this); }
    open() { this.readyState = Socket.OPEN; clients.set(this.clientId, this); this.onopen?.({}); }
    close() { this.readyState = Socket.CLOSING; }
    finishClose() { this.readyState = Socket.CLOSED; clients.delete(this.clientId); this.onclose?.({}); }
  }
  const originalSocket = globalThis.WebSocket;
  globalThis.WebSocket = Socket;
  t.after(() => {
    const transport = globalThis.__zerobandwidthComfyEvents;
    if (transport?.retry) clearTimeout(transport.retry);
    for (const socket of sockets) { socket.onclose = null; socket.finishClose(); }
    globalThis.WebSocket = originalSocket;
    delete globalThis.__zerobandwidthTraceRuntime;
    delete globalThis.__zerobandwidthComfyEvents;
    delete globalThis.__zerobandwidthLabFlightRecorder;
  });
  return {
    openPending() { for (const socket of sockets) if (socket.readyState === Socket.CONNECTING) socket.open(); },
    send(message) { clients.get(COCKPIT_CLIENT_ID)?.onmessage?.({ data: JSON.stringify(message) }); },
  };
}

/** The worker's start: the trace bridge, then the Lab flight recorder beside it (lib/projects/render-job-server.ts). */
function boot(upstream) {
  trace.ensureTraceComfyBridge();
  recorder.ensureLabFlightRecorder();
  upstream.openPending();
}

const flightRows = (runId) => cockpitDb().prepare("SELECT * FROM lab_run_flight_events WHERE run_id = ? ORDER BY seq").all(runId);
const getFlight = async (runId) => {
  const response = await route.GET(new Request(`http://cockpit.test/api/lab/runs/${runId}/flight`), { params: Promise.resolve({ id: runId }) });
  return { status: response.status, body: await response.json() };
};

test("every progress step of a Lab Run is written through, eight 50 ms apart, where the trace keeps none", async (t) => {
  const runId = await admit(101);
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  const upstream = comfy(t);
  boot(upstream);
  const at = (ms, message) => { t.mock.timers.setTime(T0 + ms); upstream.send(message); };
  at(20, { type: "execution_start", data: { prompt_id: runId, timestamp: T0 + 19 } });
  at(25, { type: "executing", data: { prompt_id: runId, node: "1023", display_node: "1023" } });
  for (let step = 1; step <= 8; step += 1) {
    at(1_000 + step * 50, { type: "progress", data: { prompt_id: runId, node: "1023", value: step, max: 8 } });
  }
  at(1_500, { type: "execution_success", data: { prompt_id: runId, timestamp: T0 + 1_499 } });
  await turn();

  const steps = flightRows(runId).filter((row) => row.type === "progress");
  assert.deepEqual(steps.map((row) => row.value), [1, 2, 3, 4, 5, 6, 7, 8], "all eight steps, in order");
  assert.deepEqual(steps.slice(1).map((row, index) => row.t_ms - steps[index].t_ms), [50, 50, 50, 50, 50, 50, 50], "each stamped when it arrived");
  assert.ok(steps.every((row) => row.source === "live" && row.clock === "cockpit" && row.node_id === "1023" && row.max === 8));
  const traced = cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_trace_events WHERE prompt_id = ? AND kind LIKE '%progress%'").get(runId).n;
  assert.equal(traced, 0, "the trace table holds no step at all: only this record does");

  const { status, body } = await getFlight(runId);
  assert.equal(status, 200);
  assert.equal(body.record, "incomplete", "one node of a two-stage graph ran in this fixture, and the record says it is not whole");
  assert.equal(body.coverage.missing.length, body.coverage.expected - 1);
  assert.equal(body.source, "live");
  assert.equal(body.projection.stepTimestamps, "recorded");
  const sampler = body.projection.spans.find((span) => span.nodeId === "1023");
  assert.equal(sampler.classType, "SamplerCustomAdvanced", "the class type the Run's own receipt names");
  assert.deepEqual(sampler.steps.map((step) => step.tMs), [1030, 1080, 1130, 1180, 1230, 1280, 1330, 1380]);
});

test("every prompt the cockpit submits is recorded, a Lab Run's and a stranger's alike; an id that is not a prompt id is not", async (t) => {
  const runId = await admit(102);
  const stranger = randomUUID();
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  const upstream = comfy(t);
  boot(upstream);
  const total = () => cockpitDb().prepare("SELECT COUNT(*) AS n FROM lab_run_flight_events").get().n;
  const before = total();
  for (const promptId of [stranger, runId, "not-a-prompt-id"]) {
    upstream.send({ type: "execution_start", data: { prompt_id: promptId, timestamp: T0 } });
    upstream.send({ type: "executing", data: { prompt_id: promptId, node: "1023" } });
    for (let step = 1; step <= 3; step += 1) upstream.send({ type: "progress", data: { prompt_id: promptId, node: "1023", value: step, max: 3 } });
    upstream.send({ type: "execution_success", data: { prompt_id: promptId, timestamp: T0 } });
  }
  await turn();
  assert.equal(flightRows(stranger).length, 6, "a prompt that is not a Lab Run (a shot clip, a still) is recorded too");
  assert.deepEqual(flightRows(stranger).filter((row) => row.type === "progress").map((row) => row.value), [1, 2, 3], "every step of it");
  assert.equal(flightRows(runId).length, 6, "and the Lab Run in the same stream");
  assert.equal(flightRows("not-a-prompt-id").length, 0, "an id that is not a prompt id is never written");
  assert.equal(total() - before, 12);
});

/** The trace path writes the rows exactly as production does (lib/trace/runtime.ts). */
function traceRun(t, runId, offsets) {
  const at = (ms, message) => { t.mock.timers.setTime(T0 + ms); trace.recordComfyMessage(message); };
  at(offsets.start, { type: "execution_start", data: { prompt_id: runId } });
  at(offsets.start + 5, { type: "execution_cached", data: { prompt_id: runId, nodes: ["1009", "1011"] } });
  let clock = offsets.start + 10;
  for (const [node, ms] of offsets.nodes) {
    at(clock, { type: "executing", data: { prompt_id: runId, node } });
    /* Steps reach the trace too, and it keeps none of them. */
    at(clock + 1, { type: "progress", data: { prompt_id: runId, node, value: 1, max: 1 } });
    clock += ms;
  }
  at(clock, { type: "execution_success", data: { prompt_id: runId } });
}

const NODES = [["1002", 21_000], ["1005", 14_000], ["1023", 72_000], ["1111", 61_000], ["1030", 9_000], ["1001", 2_000]];

test("the backfill from the trace table is idempotent across two boots, and copies every prompt's rows", async (t) => {
  const runId = await admit(103);
  const stranger = randomUUID();
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  traceRun(t, runId, { start: 0, nodes: NODES });
  traceRun(t, stranger, { start: 0, nodes: NODES });
  const traceRows = cockpitDb().prepare("SELECT COUNT(*) AS n FROM cockpit_trace_events WHERE prompt_id = ? AND kind LIKE 'comfy.%'").get(runId).n;
  assert.equal(traceRows, 1 + 1 + NODES.length + 1, "start, cached, one executing a node and the success: no progress row");

  const first = comfy(t);
  boot(first);
  const once = flightRows(runId);
  assert.equal(once.length, traceRows);
  assert.ok(once.every((row) => row.source === "trace-backfill" && typeof row.source_ref === "string"));
  assert.equal(once.filter((row) => row.type === "progress").length, 0, "node spans only: the trace never stored a step");

  /* A second boot, as after a restart: the recorder's memory is gone, the table is not. */
  delete globalThis.__zerobandwidthLabFlightRecorder;
  recorder.ensureLabFlightRecorder();
  recorder.backfillLabFlightFromTrace();
  assert.deepEqual(flightRows(runId), once, "the same rows, not one more");
  assert.equal(flightRows(stranger).length, traceRows, "a prompt that is not a Lab Run keeps its node spans past the trace table's 48 hours too");
  assert.ok(flightRows(stranger).every((row) => row.source === "trace-backfill"));
});

test("pruning the trace table still leaves the spans served; before the backfill a GET projects from it, provisionally, and writes nothing", async (t) => {
  const runId = await admit(104);
  t.after(() => { delete globalThis.__zerobandwidthTraceRuntime; });
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  traceRun(t, runId, { start: 0, nodes: NODES });

  const provisional = await getFlight(runId);
  assert.equal(provisional.status, 200);
  assert.equal(provisional.body.record, "provisional");
  assert.equal(provisional.body.source, "trace");
  assert.equal(provisional.body.expiresAt, new Date(T0 + 48 * 3_600_000).toISOString(), "48 hours after the oldest trace row");
  assert.equal(provisional.body.label, `provisional · expires ${provisional.body.expiresAt} · incomplete`, "six nodes of a two-stage graph: it says when it expires, and that it is not whole");
  assert.equal(provisional.body.projection.stepTimestamps, "not recorded");
  assert.equal(flightRows(runId).length, 0, "the GET wrote nothing, not even the backfill");

  recorder.backfillLabFlightFromTrace();
  cockpitDb().prepare("DELETE FROM cockpit_trace_events").run();
  const sealed = await getFlight(runId);
  assert.equal(sealed.body.record, "incomplete", "frozen, but eight of the graph's nodes are not the graph: the record says so");
  assert.ok(sealed.body.gaps.some((gap) => /nodes the graph had to run never appear/.test(gap)));
  assert.equal(sealed.body.source, "trace-backfill");
  assert.equal(sealed.body.expiresAt, null);
  const spans = (body) => body.projection.spans.map((span) => [span.nodeId, span.cached, span.durationMs]);
  assert.deepEqual(spans(sealed.body), spans(provisional.body), "the same spans, served after the trace rows are gone");
  assert.deepEqual(spans(sealed.body), [["1009", true, 0], ["1011", true, 0], ...NODES.map(([node, ms]) => [node, false, ms])]);

  assert.equal((await getFlight(randomUUID())).status, 404, "a Run the cockpit does not know has no flight record");
});

test("the spans add up to the receipt's ComfyUI window within a second: the last ends at execution_success, a cached node at zero", async (t) => {
  const runId = await admit(105);
  const receipt = readGenerationReceipt(runId);
  const initial = receipt.links["submitted-graph"].latestEvent.payload;
  const graph = initial.candidateGraph;
  const append = (eventKey, link, recordedAt) => appendGenerationReceiptEvidence({
    runId, evidenceEpoch: receipt.evidenceEpoch, eventKey, link, state: "present", recordedAt,
    payload: { contractVersion: 1, promptId: runId, graphSha256: initial.candidateGraphSha256, graph },
  });
  /* The order a two-stage i2v graph runs in, with every node the graph holds; primitives come from the cache. */
  const primitives = Object.keys(graph).filter((id) => /^Primitive|ComfyMathExpression/.test(graph[id].class_type));
  const executed = Object.keys(graph).filter((id) => !primitives.includes(id)).sort((a, b) => Number(a) - Number(b));
  const saveVideo = executed.find((id) => graph[id].class_type === "SaveVideo");
  const samplers = executed.filter((id) => graph[id].class_type === "SamplerCustomAdvanced");
  assert.equal(samplers.length, 2, "the fixture is a two-stage graph");
  const order = [...executed.filter((id) => id !== saveVideo), saveVideo];
  const duration = (id) => id === samplers[0] ? 8 * 9_000 : id === samplers[1] ? 3 * 21_000 : graph[id].class_type.endsWith("Loader") ? 17_000 : id === saveVideo ? 2_400 : 350;

  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  const upstream = comfy(t);
  boot(upstream);
  const at = (ms, message) => { t.mock.timers.setTime(T0 + ms); upstream.send(message); };
  append("submitted-graph:accepted", "submitted-graph", new Date(T0).toISOString());
  at(38, { type: "execution_start", data: { prompt_id: runId, timestamp: T0 + 37 } });
  at(44, { type: "execution_cached", data: { prompt_id: runId, nodes: primitives, timestamp: T0 + 43 } });
  /* ComfyUI sends EVERY non-pending node's state in each progress_state (comfy_execution/progress.py). */
  const states = {};
  const progressState = (ms, id, value, max, state) => {
    states[id] = { value, max, state, node_id: id, prompt_id: runId, display_node_id: id, parent_node_id: null, real_node_id: id };
    at(ms, { type: "progress_state", data: { prompt_id: runId, nodes: structuredClone(states) } });
  };
  let clock = 51;
  for (const id of order) {
    at(clock, { type: "executing", data: { prompt_id: runId, node: id, display_node: id } });
    progressState(clock, id, 0, 1, "running");
    const steps = id === samplers[0] ? 8 : id === samplers[1] ? 3 : 0;
    for (let step = 1; step <= steps; step += 1) {
      at(clock + Math.floor((duration(id) * step) / (steps + 0.2)), { type: "progress", data: { prompt_id: runId, node: id, value: step, max: steps } });
    }
    progressState(clock + duration(id) - 30, id, 1, 1, "finished");
    if (id === saveVideo) at(clock + duration(id) - 20, { type: "executed", data: { prompt_id: runId, node: id, display_node: id, output: { images: [{ filename: "placeholder_00001_.mp4", subfolder: "video/lab", type: "output" }], animated: [true] } } });
    clock += duration(id);
  }
  at(clock, { type: "execution_success", data: { prompt_id: runId, timestamp: T0 + clock - 1 } });
  at(clock + 2, { type: "executing", data: { prompt_id: runId, node: null } });
  append("executed-graph:terminal", "executed-graph", new Date(T0 + clock + 740).toISOString());
  await turn();

  const { body } = await getFlight(runId);
  assert.equal(body.record, "sealed");
  assert.deepEqual(body.gaps, [], "its start, every node the graph had to run, and its end");
  assert.deepEqual({ checked: body.coverage.checked, basis: body.coverage.basis, missing: body.coverage.missing }, { checked: true, basis: "outputs", missing: [] });
  assert.equal(body.coverage.accounted, Object.keys(graph).length, "every node of the graph, executed or cached");
  assert.equal(body.projection.outcome, "success");
  const spans = body.projection.spans;
  const cached = spans.filter((span) => span.cached);
  assert.deepEqual(cached.map((span) => span.nodeId).sort(), [...primitives].sort());
  assert.ok(cached.every((span) => span.durationMs === 0), "a cached node never executed: zero length");
  const last = spans.at(-1);
  assert.equal(last.nodeId, saveVideo);
  assert.equal(last.endMs, body.projection.endMs, "the last span ends at execution_success");
  assert.equal(last.durationMs, 2_400);
  assert.equal(body.projection.spanSumMs, clock - 51, "the spans tile first executing to success, nothing lost or counted twice");
  assert.ok(spans.filter((span) => !span.cached).every((span) => span.finishedMs === span.endMs - 30), "ComfyUI's own finish, 30 ms before the next start");
  assert.equal(spans.find((span) => span.nodeId === samplers[0]).steps.length, 8);
  assert.equal(spans.find((span) => span.nodeId === samplers[1]).steps.length, 3);
  assert.equal(last.outputMs, last.endMs - 20);
  const stateRows = flightRows(runId).filter((row) => row.type === "progress_state").map((row) => JSON.parse(row.payload_json));
  assert.equal(stateRows.length, order.length * 2);
  assert.equal(stateRows[0].full, true);
  assert.ok(stateRows.slice(1).every((payload) => payload.full === false && Object.keys(payload.nodes).length === 1),
    "each progress_state keeps only the node that changed, not ComfyUI's whole growing map");

  assert.deepEqual(body.receiptWindow, { acceptedAt: new Date(T0).toISOString(), terminalAt: new Date(T0 + clock + 740).toISOString(), ms: clock + 740 });
  assert.equal(body.check.receiptWindowMs, clock + 740);
  assert.equal(body.check.spanSumMs, clock - 51);
  assert.ok(Math.abs(body.check.deltaMs) <= 1_000, `the receipt's window and the spans agree within a second (${body.check.deltaMs} ms)`);
  assert.equal(body.check.agrees, true);
});

/*
 * A LOST MESSAGE IS VISIBLE (review, 2026-09-27). A span runs from one
 * `executing` to the next, so a record that lost one still sums to the same
 * total and the ENDS check agrees; only the COVERAGE check (every node the
 * graph had to run, executed or cached) can see it. Likely in life when the
 * socket reconnects as a prompt begins: ComfyUI drops a message sent to an
 * absent client, and the `executing` it resends on reconnect has no prompt id.
 * Break-tested 2026-09-27: `flightGaps` ignoring the coverage result serves
 * this record as "sealed" with no gap, and fails here.
 */
test("a record that lost one node's start is served as incomplete, naming the node, though its ends still agree", async (t) => {
  const runId = await admit(107);
  const receipt = readGenerationReceipt(runId);
  const initial = receipt.links["submitted-graph"].latestEvent.payload;
  const graph = initial.candidateGraph;
  const append = (eventKey, link, recordedAt) => appendGenerationReceiptEvidence({
    runId, evidenceEpoch: receipt.evidenceEpoch, eventKey, link, state: "present", recordedAt,
    payload: { contractVersion: 1, promptId: runId, graphSha256: initial.candidateGraphSha256, graph },
  });
  const upsampler = Object.keys(graph).find((id) => graph[id].class_type === "LTXVLatentUpsampler");
  assert.ok(upsampler, "the fixture graph has a latent upsampler");
  const order = Object.keys(graph).sort((a, b) => Number(a) - Number(b));
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  const upstream = comfy(t);
  boot(upstream);
  const at = (ms, message) => { t.mock.timers.setTime(T0 + ms); upstream.send(message); };
  append("submitted-graph:accepted", "submitted-graph", new Date(T0).toISOString());
  at(20, { type: "execution_start", data: { prompt_id: runId } });
  let clock = 30;
  for (const id of order) {
    /* The upsampler ran for its 700 ms, but its announcement never reached the cockpit. */
    if (id !== upsampler) at(clock, { type: "executing", data: { prompt_id: runId, node: id } });
    clock += 700;
  }
  at(clock, { type: "execution_success", data: { prompt_id: runId } });
  append("executed-graph:terminal", "executed-graph", new Date(T0 + clock + 30).toISOString());
  await turn();

  const { body } = await getFlight(runId);
  assert.equal(body.projection.outcome, "success");
  assert.equal(body.check.agrees, true, "the ends check still agrees: the upsampler's time went into its neighbour's span");
  assert.equal(body.projection.spanSumMs, clock - 30, "and the sum is unchanged");
  assert.deepEqual(body.coverage.missing, [upsampler], "the coverage check names the node that never appears");
  assert.equal(body.coverage.accounted, order.length - 1);
  assert.equal(body.record, "incomplete");
  assert.match(body.label, /incomplete/);
  assert.ok(body.gaps.some((gap) => gap.includes(upsampler)), `a gap names ${upsampler}: ${JSON.stringify(body.gaps)}`);
  assert.doesNotMatch(body.provenance, /every node the graph had to run/, "the provenance no longer claims the record is whole");
});

test("a record that never heard execution_start is served as incomplete", () => {
  const event = (tMs, type, nodeId = null) => ({ tMs, type, nodeId, value: null, max: null, payload: {} });
  const graph = { 1: { class_type: "LoadImage", inputs: {} }, 2: { class_type: "SaveImage", inputs: { images: ["1", 0] } } };
  const whole = projectLabFlightSpans([event(0, "execution_start"), event(5, "executing", "1"), event(60, "executing", "2"), event(90, "execution_success")]);
  assert.deepEqual(flightGaps(whole, flightCoverage(whole, graph), false), [], "start, both nodes and the end: whole");
  const late = projectLabFlightSpans([event(5, "executing", "1"), event(60, "executing", "2"), event(90, "execution_success")]);
  const gaps = flightGaps(late, flightCoverage(late, graph), false);
  assert.equal(gaps.length, 1);
  assert.match(gaps[0], /execution_start was not recorded/);
  assert.match(flightGaps(whole, flightCoverage(whole, graph), true)[0], /row cap/, "a capped record says so");
  const failed = projectLabFlightSpans([event(0, "execution_start"), event(5, "executing", "1"), event(30, "execution_error", "1")]);
  assert.equal(flightCoverage(failed, graph).checked, false, "after a failure the nodes that never ran are not missing");
  assert.deepEqual(flightGaps(failed, flightCoverage(failed, graph), false), []);
  const dangling = { ...graph, 3: { class_type: "LoadImage", inputs: {} } };
  assert.deepEqual(flightCoverage(whole, dangling).missing, [], "a node no output needs is never run by ComfyUI, so it is not expected");
});

test("a Run's record stops at 5,000 rows, and still records how the prompt ended", async (t) => {
  const runId = await admit(106);
  t.after(() => { delete globalThis.__zerobandwidthLabFlightRecorder; });
  const write = (tMs, type, data) => recorder.recordLabFlightMessage({ type, data: { prompt_id: runId, ...data } }, T0 + tMs);
  write(0, "execution_start", {});
  write(1, "executing", { node: "1023" });
  let written = 0;
  for (let step = 1; step <= 5_010; step += 1) if (write(1 + step, "progress", { node: "1023", value: step, max: 5_010 })) written += 1;
  assert.equal(written, 5_000 - 4 - 2, "the steps stop where the cap, less the rows kept for the end, is reached");
  assert.equal(write(6_000, "execution_success", {}), true, "the end is still written");
  assert.equal(write(6_001, "executing", { node: null }), true);
  assert.equal(flightRows(runId).length, 4_998);
  for (let extra = 0; extra < 10; extra += 1) write(7_000 + extra, "execution_success", {});
  assert.equal(flightRows(runId).length, 5_000, "never past the cap, whatever arrives");

  const { body } = await getFlight(runId);
  assert.equal(body.capped, true);
  assert.equal(body.projection.outcome, "success");
  assert.equal(body.projection.spans[0].endMs, 6_000, "the last span still ends at the success");
});

test("the projection says what it does not know: an open prompt, an error, and a recorder that joined mid-Run", () => {
  const event = (tMs, type, nodeId = null, extra = {}) => ({ tMs, type, nodeId, value: null, max: null, payload: {}, ...extra });
  const open = projectLabFlightSpans([event(0, "execution_start"), event(10, "executing", "1"), event(900, "executing", "2")]);
  assert.equal(open.outcome, "open");
  assert.equal(open.spans.at(-1).endMs, null, "the running node has no end yet");
  assert.equal(open.spanSumMs, 890);

  const failed = projectLabFlightSpans([event(0, "execution_start"), event(5, "executing", "1"), event(700, "execution_error", "1")]);
  assert.equal(failed.outcome, "error");
  assert.equal(failed.errorNodeId, "1");
  assert.equal(failed.spans[0].durationMs, 695);

  const ended = projectLabFlightSpans([event(0, "executing", "1"), event(50, "executing", null)]);
  assert.equal(ended.outcome, "ended", "ComfyUI went idle, and the record does not say whether it succeeded");
  assert.equal(ended.startRecorded, false);
  assert.equal(ended.setupMs, null);

  const row = (seq, tMs, type, nodeId, source) => ({ seq, tMs, clock: "cockpit", type, nodeId, value: null, max: null, payload: {}, source });
  const joined = mergeLabFlightSources([
    row(0, 1_000, "executing", "7", "live"),
    row(1, 1_900, "executing", "8", "live"),
    row(2, 0, "execution_start", null, "trace-backfill"),
    row(3, 10, "executing", "6", "trace-backfill"),
    row(4, 999, "executing", "7", "trace-backfill"),
    row(5, 1_900, "executing", "8", "trace-backfill"),
  ]);
  assert.equal(joined.source, "live+trace-backfill");
  assert.deepEqual(joined.events.map((e) => [e.source, e.type, e.nodeId]), [
    ["trace-backfill", "execution_start", null],
    ["trace-backfill", "executing", "6"],
    ["live", "executing", "7"],
    ["live", "executing", "8"],
  ], "the trace fills in only what came before the recorder joined, less the twin of its first message");
  const complete = mergeLabFlightSources([row(0, 0, "execution_start", null, "live"), row(1, 0, "execution_start", null, "trace-backfill")]);
  assert.equal(complete.source, "live");
  assert.equal(complete.events.length, 1);
});

/*
 * The one thing no behaviour above can see is WHERE the recorder starts: every
 * test calls ensureLabFlightRecorder itself. Starting the real GPU worker here
 * would claim and submit the queued Run, so this reads the worker's own start
 * instead (the style of tests/public-read-route-purity.test.mjs).
 * Break-tested 2026-09-26: deleting the call from `onStart` fails it.
 */
test("the GPU worker's start runs the Lab flight recorder beside the trace bridge", async () => {
  const { readFile } = await import("node:fs/promises");
  const ts = (await import("typescript")).default;
  const file = "lib/projects/render-job-server.ts";
  const source = ts.createSourceFile(file, await readFile(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let onStart = null;
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "createGpuWorkerHost") {
      const deps = node.arguments[1];
      onStart = deps && ts.isObjectLiteralExpression(deps)
        ? deps.properties.find((property) => property.name && ts.isIdentifier(property.name) && property.name.text === "onStart")
        : null;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(onStart, "createGpuWorkerHost is called with an onStart");
  const called = new Set();
  const calls = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) called.add(node.expression.text);
    ts.forEachChild(node, calls);
  };
  calls(onStart);
  assert.ok(called.has("ensureTraceComfyBridge"), "the trace bridge still starts");
  assert.ok(called.has("ensureLabFlightRecorder"), "and the Lab flight recorder starts beside it");
});
