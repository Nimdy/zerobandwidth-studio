import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { executionMemoryFixture, unavailableMetric } from "./execution-memory-fixtures.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-execution-memory-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { initializeGenerationReceipt, appendGenerationReceiptEvidence } = await import("@/lib/receipts/ledger");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { executionMemoryEventKey, EXECUTION_MEMORY_EVENT_PREFIX } = await import("@/lib/receipts/execution-memory");
const { GENERATION_RECEIPT_LINKS } = await import("@/lib/receipts/types");
const db = cockpitDb();
const epoch = "execution-memory-fixture-v1";
const at = "2026-09-30T00:00:00.000Z";
const declaredGeometry = { width: 1920, height: 1088, fps: 24, durationSeconds: 5, frameCount: 121 };
const graph = { "1": { class_type: "FixtureSampler", inputs: { seed: 42, ...declaredGeometry } } };
const graphSha = stableJsonSha256(graph);
const packageId = "fixture-package";
const revisionId = `${packageId}@sha256:${"a".repeat(64)}`;

after(() => { delete process.env.COCKPIT_DB_PATH; fs.rmSync(tmp, { recursive: true, force: true }); });

function run(status = "failed", initialized = true) {
  const runId = randomUUID();
  const promptId = randomUUID();
  db.prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, prompt_id, payload_json, result_json, created_at, updated_at, finished_at)
    VALUES (?, 'render-stage', 'gpu', ?, 'fixture', 'shot', 'clip', ?, '{}', '{}', ?, ?, ?)`)
    .run(runId, status, promptId, at, at, at);
  if (initialized) initializeGenerationReceipt({ runId, evidenceEpoch: epoch, evidence: {
    "workflow-package": { state: "present", payload: { contractVersion: 1, packageId, revisionId, rawSourceSha256: "a".repeat(64), sourceGraphSha256: "b".repeat(64), modelManifest: { manifestSha256: "c".repeat(64) } } },
    "submitted-graph": { state: "present", payload: { contractVersion: 1, promptId, graph, graphSha256: graphSha } },
    "declared-bindings": { state: "present", payload: { contractVersion: 1,
      slots: Object.entries(declaredGeometry).map(([name, expected]) => ({ name, path: ["1", "inputs", name], expected })) } },
  } });
  return { runId, promptId, payload: executionMemoryFixture(runId, promptId, graphSha) };
}
function append(payload, extra = {}) {
  return appendGenerationReceiptEvidence({ runId: payload.runId, evidenceEpoch: epoch, eventKey: executionMemoryEventKey(payload), link: "measurements", state: "present", payload, ...extra });
}
const count = (runId) => db.prepare("SELECT COUNT(*) AS n FROM generation_receipt_events WHERE run_id = ?").get(runId).n;

test("failed and interrupted executions keep memory observations without an output artifact or a success claim", () => {
  for (const [status, outcome] of [["failed", "failed"], ["stopped", "interrupted"]]) {
    const fixture = run(status);
    fixture.payload.outcome = outcome;
    append(fixture.payload);
    const receipt = readGenerationReceipt(fixture.runId);
    assert.equal(receipt.status, "available", receipt.message);
    assert.equal(receipt.run.status, status);
    assert.deepEqual(Object.keys(receipt.links), GENERATION_RECEIPT_LINKS, "no tenth receipt link");
    assert.equal(receipt.links["output-artifact"].state, "not-run");
    assert.equal(receipt.links.measurements.state, "present", "present means the observation exists, not that execution succeeded");
    assert.deepEqual(receipt.memoryObservations, [fixture.payload]);
    assert.equal(Object.hasOwn(receipt.memoryObservations[0], "artifactSha256"), false);
    assert.equal(receipt.memoryObservations[0].executedGraphSha256, null, "submission is not execution parity proof");
  }
});

test("measured zero, missing samples, uncertain boundaries and restart gaps remain distinct", () => {
  const { runId, payload } = run();
  payload.window = { startMs: null, endMs: null, source: "unavailable" };
  Object.assign(payload.coverage, { attribution: "prompt-watch", clockAlignment: "unknown", continuity: "interrupted", attemptedSamples: null, failedSamples: null, restartGaps: 1, truncatedSamples: 9 });
  payload.metrics.deviceMemoryUsedPeak = unavailableMetric(payload.metrics.deviceMemoryUsedPeak);
  payload.metrics.hostMemAvailableMin.maxGapMs = null;
  append(payload);
  const observed = readGenerationReceipt(runId).memoryObservations[0];
  assert.equal(observed.metrics.deviceMemoryUsedPeak.valueBytes, null);
  assert.equal(observed.metrics.deviceMemoryUsedPeak.samples, 0);
  assert.equal(observed.metrics.swapFreeMin.valueBytes, 0, "a sampled empty swap pool is not missing evidence");
  assert.equal(observed.metrics.swapFreeMin.samples, 3);
  assert.equal(observed.metrics.hostMemAvailableMin.maxGapMs, null, "unknown gaps are not filled with a cadence guess");
  assert.deepEqual(observed.window, payload.window);
  assert.equal(observed.coverage.truncatedSamples, 9);
  assert.equal(observed.coverage.restartGaps, 1);
  assert.equal(observed.limits.otherConsumersIncluded, true, "unified device and host observations cannot be added or attributed to one package");
});

test("all-missing observations carry no invented rig, baseline, dimensions or peaks", () => {
  const { runId, payload } = run();
  for (const name of Object.keys(payload.metrics)) payload.metrics[name] = unavailableMetric(payload.metrics[name]);
  payload.rig = { source: "unavailable", observedAtMs: null, profileId: null, memoryArchitecture: "unknown", gpuName: null, deviceTotalBytes: null, hostTotalBytes: null, swapTotalBytes: null, comfyArgs: null, memoryPolicy: null, comfyuiVersion: null, pythonVersion: null, pytorchVersion: null, driverVersion: null };
  payload.baseline = { source: "unavailable", observedAtMs: null, hostMemAvailableBytes: null, hostMemFreeBytes: null, swapFreeBytes: null, rounding: "unknown" };
  payload.window = { startMs: null, endMs: null, source: "unavailable" };
  Object.assign(payload.coverage, { attribution: "prompt-watch", clockAlignment: "unknown", continuity: "unknown", attemptedSamples: null, failedSamples: null, retainedSamples: 0 });
  append(payload);
  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.status, "available", receipt.message);
  assert.deepEqual(receipt.memoryObservations, [payload], "the reader does not fill old/unknown facts from current hardware or pool telemetry");
});

test("identical crash retries are idempotent, while a fuller observation appends without replacing earlier evidence", () => {
  const { runId, payload } = run();
  const first = append(payload, { recordedAt: at });
  assert.equal(append(structuredClone(payload)).inserted, false);
  assert.equal(count(runId), GENERATION_RECEIPT_LINKS.length + 1);
  const fuller = structuredClone(payload);
  fuller.metrics.hostMemAvailableMin.valueBytes -= 1024;
  assert.throws(() => append(fuller, { eventKey: first.event.eventKey }), /eventKey must bind/);
  const second = append(fuller);
  assert.notEqual(second.event.eventId, first.event.eventId);
  const before = db.prepare("SELECT * FROM generation_receipt_events WHERE run_id = ? ORDER BY sequence").all(runId);
  const receipt = readGenerationReceipt(runId);
  assert.deepEqual(receipt.memoryObservations, [payload, fuller]);
  assert.deepEqual(db.prepare("SELECT * FROM generation_receipt_events WHERE run_id = ? ORDER BY sequence").all(runId), before, "the reader is not a backfill writer");
});

test("malformed coverage and unsupported attribution are refused before any event is inserted", () => {
  const { runId, payload } = run();
  const mutations = [
    (p) => { p.runId = "another-run"; },
    (p) => { p.metrics.deviceMemoryUsedPeak.samples = 0; },
    (p) => { p.metrics.deviceMemoryUsedPeak.valueBytes = null; },
    (p) => { p.metrics.deviceMemoryUsedPeak.valueBytes = -1; },
    (p) => { p.metrics.deviceMemoryUsedPeak.firstSampleMs = 999; },
    (p) => { p.metrics.deviceMemoryUsedPeak.lastSampleMs = 5001; },
    (p) => { p.metrics.deviceMemoryUsedPeak.maxGapMs = 999; },
    (p) => { p.metrics.deviceMemoryUsedPeak.scope = "package-owned"; },
    (p) => { p.coverage.retainedSamples = 2; },
    (p) => { p.coverage.failedSamples = 5; },
    (p) => { p.coverage.truncatedSamples = 5; },
    (p) => { p.coverage.continuity = "uninterrupted"; },
    (p) => { p.coverage.failedSamples = 0; p.coverage.restartGaps = 1; p.coverage.continuity = "uninterrupted"; },
    (p) => { p.coverage.failedSamples = 0; p.coverage.truncatedSamples = 1; p.coverage.continuity = "uninterrupted"; },
    (p) => { p.coverage.clockAlignment = "unknown"; },
    (p) => { p.window.endMs = null; },
    (p) => { p.baseline.observedAtMs = 1001; },
    (p) => { p.rig.source = "unavailable"; },
    (p) => { p.workload.bound.width = 1920; },
    (p) => { p.limits.allocationAttribution = "package-required"; },
    (p) => { p.artifactSha256 = "d".repeat(64); },
  ];
  const before = count(runId);
  for (const mutate of mutations) {
    const candidate = structuredClone(payload);
    mutate(candidate);
    assert.throws(() => append(candidate, { runId }), /execution memory contract|Execution memory/);
    assert.equal(count(runId), before);
  }
  assert.throws(() => append(payload, { state: "failed" }), /needs a present observation/);
  assert.throws(() => appendGenerationReceiptEvidence({ runId, evidenceEpoch: epoch, eventKey: `${EXECUTION_MEMORY_EVENT_PREFIX}${"0".repeat(64)}`, link: "measurements", state: "present", payload: { contractVersion: 1, artifactSha256: "a".repeat(64), measurements: [] } }), /execution memory contract/);
});

test("receipt readers refuse foreign prompts, submitted graphs, executed claims and package/model identities", () => {
  for (const mutate of [
    (p) => { p.promptId = randomUUID(); },
    (p) => { p.submittedGraphSha256 = "f".repeat(64); },
    (p) => { p.executedGraphSha256 = graphSha; },
    (p) => { p.workload = { ...p.workload, source: "receipt-bindings", packageId: "foreign", revisionId: `foreign@sha256:${"a".repeat(64)}` }; },
    (p) => { p.workload = { ...p.workload, source: "receipt-bindings", packageId, revisionId, modelManifestSha256: "f".repeat(64) }; },
  ]) {
    const { runId, payload } = run();
    mutate(payload);
    append(payload); // generic append validates one fact; the receipt reader also checks cross-link authority.
    const receipt = readGenerationReceipt(runId);
    assert.equal(receipt.status, "unavailable");
    assert.equal(receipt.unavailableReason, "receipt-corrupt");
    assert.deepEqual(receipt.memoryObservations, []);
  }
});

test("receipt-bound requested and submitted geometry remain separate; execution SHA requires its own graph event", () => {
  const { runId, promptId, payload } = run("succeeded");
  appendGenerationReceiptEvidence({ runId, evidenceEpoch: epoch, eventKey: "executed-graph:fixture", link: "executed-graph", state: "present", payload: { contractVersion: 1, promptId, graph, graphSha256: graphSha } });
  payload.executedGraphSha256 = graphSha;
  payload.workload = { source: "receipt-bindings", packageId, revisionId, modelManifestSha256: "c".repeat(64), requested: { width: 640, height: 360, fps: 24, durationSeconds: 5 }, bound: { width: 1920, height: 1088, fps: 24, durationSeconds: null, frameCount: 121 } };
  append(payload);
  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.status, "available", receipt.message);
  assert.deepEqual(receipt.memoryObservations[0].workload, payload.workload);
  assert.equal(receipt.memoryObservations[0].executedGraphSha256, graphSha);
  assert.equal(receipt.memoryObservations[0].workload.bound.durationSeconds, null, "frame count is not converted into an asserted output duration");
});

test("legacy artifact measurements and unreceipted Runs remain readable without invented memory evidence", () => {
  const { runId } = run("succeeded");
  const legacy = { contractVersion: 1, artifactSha256: "d".repeat(64), measurements: [{ instrument: { id: "ffprobe", version: "1" }, name: "durationSeconds", value: 5.04, visibilityLimits: null }] };
  appendGenerationReceiptEvidence({ runId, evidenceEpoch: epoch, eventKey: "measurements:media-probe", link: "measurements", state: "present", payload: legacy });
  const receipt = readGenerationReceipt(runId);
  assert.equal(receipt.status, "available", receipt.message);
  assert.deepEqual(receipt.memoryObservations, []);
  assert.deepEqual(receipt.links.measurements.latestEvent.payload, legacy);
  const old = run("failed", false);
  const before = count(old.runId);
  assert.equal(readGenerationReceipt(old.runId).status, "legacy-unreceipted");
  assert.deepEqual(readGenerationReceipt(old.runId).memoryObservations, []);
  assert.equal(count(old.runId), before);
});


test("otherwise valid memory facts with a different bound geometry make the receipt unreadable", () => {
  for (const name of Object.keys(declaredGeometry)) {
    const { runId, payload } = run("succeeded");
    payload.workload = { source: "receipt-bindings", packageId, revisionId, modelManifestSha256: "c".repeat(64),
      requested: { width: 640, height: 360, fps: 24, durationSeconds: 5 }, bound: { ...declaredGeometry } };
    append(payload);
    assert.equal(readGenerationReceipt(runId).status, "available", "control with exact declared values is readable");
    const changed = structuredClone(payload);
    changed.workload.bound[name] += 1;
    append(changed); // New valid event identity: rejection must come from the cross-link, not a bad hash.
    const rejected = readGenerationReceipt(runId);
    assert.equal(rejected.status, "unavailable", name);
    assert.equal(rejected.unavailableReason, "receipt-corrupt", name);
    assert.match(rejected.message, /bound geometry.*declared slot/, name);
    assert.deepEqual(rejected.memoryObservations, []);
  }
});
