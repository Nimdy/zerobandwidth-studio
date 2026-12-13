import { test } from "node:test";
import assert from "node:assert/strict";
import { declareWorkflowCapability, evaluateWorkflowCapability } from "@/lib/system/hardware/capability-requirements";
import { executionMemoryRig, executionMemoryWorkload } from "@/lib/projects/workflow-execution-memory-server";
import { assertExecutionMemoryPayload } from "@/lib/receipts/execution-memory";
import { memoryRow } from "./execution-memory-observation-fixtures.mjs";

const GiB = 2 ** 30;
function fixture() {
  const row = memoryRow();
  row.observation.coverage.continuity = "uninterrupted";
  row.observation.coverage.failedSamples = 0;
  const p = row.observation;
  const artifact = { role: "transformer", locator: "diffusion_models/fixture.safetensors", sha256: "f".repeat(64), byteLength: 1024, uses: [] };
  const pkg = { id: p.workload.packageId, revisionId: p.workload.revisionId, modelManifest: { version: 1, manifestSha256: p.workload.modelManifestSha256, artifacts: [artifact] },
    artifactRole: "execution", operationalStatus: "sovereign", revisionVerified: true };
  const { source: _source, observedAtMs: _time, deviceTotalBytes: _device, hostTotalBytes: _host, swapTotalBytes: _swap, ...rig } = structuredClone(p.rig);
  const capacity = { revisionId: pkg.revisionId, modelManifestSha256: pkg.modelManifest.manifestSha256, geometry: structuredClone(p.workload.bound),
    rig, deviceCapacityBytes: 120 * GiB, hostCapacityBytes: 120 * GiB,
    evidenceRef: "fixture:reviewed-capacity-only-not-a-production-floor" };
  return { requirements: declareWorkflowCapability(pkg, capacity), rig: structuredClone(p.rig), geometry: structuredClone(p.workload.bound),
    policy: { packageAllowed: true, generationAllowed: true, reason: null },
    runtime: { state: "verified", revisionId: pkg.revisionId, reason: null },
    files: [{ locator: artifact.locator, state: "verified", sha256: artifact.sha256, byteLength: artifact.byteLength }], evidence: [row],
    installHints: [{ source: "spark-models-tsv", locator: artifact.locator, sha256: artifact.sha256, byteLength: artifact.byteLength, group: "fixture-group" }] };
}
const codes = result => result.reasons.map(reason => reason.code);

test("declarations reuse exact catalog dependencies and default capacity to unknown", () => {
  const f = fixture(), d = declareWorkflowCapability(f.requirements.package);
  assert.equal(d.files, f.requirements.package.modelManifest.artifacts);
  assert.equal(d.capacity, null);
  f.requirements = d;
  const result = evaluateWorkflowCapability(f);
  assert.equal(result.status, "measured"); assert.equal(result.requirementsMet, false);
  assert.ok(codes(result).includes("requirements-unknown"));
  assert.equal(result.evidence.succeeded.length, 1, "historical measurement is retained even when readiness is unknown");
});

test("exact measured configuration keeps evidence links and never grants admission", () => {
  const f = fixture(), result = evaluateWorkflowCapability(f);
  assert.equal(result.status, "measured"); assert.equal(result.requirementsMet, true);
  assert.equal(result.changesAdmission, false); assert.equal(result.optInRequired, false);
  assert.deepEqual(result.evidence.succeeded, [f.evidence[0].eventId]);
  assert.equal(result.evidence.witnesses[0].row.runId, f.evidence[0].runId);
});

test("known met requirements without a matching success remain untested and off by default", () => {
  const f = fixture(); f.evidence = [];
  const result = evaluateWorkflowCapability(f);
  assert.equal(result.status, "allowed-untested"); assert.equal(result.optInRequired, true);
  assert.equal(result.changesAdmission, false);
});

test("host and generic-generation refusals outrank files, RAM, evidence and opt-in", () => {
  for (const field of ["packageAllowed", "generationAllowed"]) {
    const f = fixture(); f.policy[field] = false; f.policy.reason = "Owner-disabled here.";
    f.rig.hostTotalBytes *= 2; f.files[0].state = "missing";
    const result = evaluateWorkflowCapability(f);
    assert.equal(result.status, "disabled"); assert.equal(result.reasons[0].message, "Owner-disabled here.");
    assert.equal(result.optInRequired, false); assert.equal(result.requirementsMet, false);
    assert.equal(result.missingFiles.length, 1); assert.equal(result.missingFiles[0].installCommand, null);
  }
});

test("retired, quarantined, unverified and nonexecution catalog entries stay disabled", () => {
  for (const mutate of [f => f.requirements.package.operationalStatus = "retired", f => f.requirements.package.operationalStatus = "quarantined",
    f => f.requirements.package.revisionVerified = false, f => f.requirements.package.artifactRole = "supporting-evidence"]) {
    const f = fixture(); mutate(f); assert.equal(evaluateWorkflowCapability(f).status, "disabled");
  }
});

test("missing files use only exact matching Spark installer locks; no off-host or conflict install claim", () => {
  const f = fixture(); f.files[0].state = "missing";
  let result = evaluateWorkflowCapability(f);
  assert.equal(result.status, "missing-files"); assert.equal(result.requirementsMet, false);
  assert.deepEqual(result.missingFiles[0].installCommand, ["./scripts/spark/fetch-models.sh", "fixture-group"]);
  f.installHints[0].sha256 = "e".repeat(64);
  assert.equal(evaluateWorkflowCapability(f).missingFiles[0].installCommand, null);
  f.installHints[0].sha256 = f.files[0].sha256; f.rig.profileId = "rtx5090";
  assert.equal(evaluateWorkflowCapability(f).missingFiles[0].installCommand, null);
  f.files[0].state = "conflict"; result = evaluateWorkflowCapability(f);
  assert.equal(result.status, "disabled"); assert.equal(result.missingFiles.length, 0);
  assert.ok(codes(result).includes("file-conflict"));
});

test("filename presence, duplicate observations, missing manifest and wrong bytes never mean requirements met", () => {
  for (const mutate of [f => f.files[0].state = "unknown", f => f.files.push({ ...f.files[0] }), f => f.requirements.files = null,
    f => f.files[0].sha256 = "a".repeat(64), f => f.files[0].byteLength += 1]) {
    const f = fixture(); mutate(f); f.evidence = []; const result = evaluateWorkflowCapability(f);
    assert.equal(result.status, codes(result).includes("file-conflict") ? "disabled" : null); assert.equal(result.requirementsMet, false);
  }
});

test("dynamic adapter slots are per-Run requirements, never missing static placeholder files", () => {
  const f = fixture(); f.requirements.package.adapterSlots = [{ locatorSlotId: "adapter" }];
  f.requirements = declareWorkflowCapability(f.requirements.package, f.requirements.capacity);
  const result = evaluateWorkflowCapability(f);
  assert.equal(result.requirementsMet, false); assert.ok(codes(result).includes("adapter-unbound"));
  assert.equal(result.missingFiles.length, 0); assert.equal(f.requirements.files.length, 1);
});

test("unknown or stale graph/node/runtime verification remains a separate blocker", () => {
  for (const mutate of [f => f.runtime.state = "unknown", f => f.runtime.state = "missing", f => f.runtime.revisionId += "-old"]) {
    const f = fixture(); mutate(f); f.evidence = []; const result = evaluateWorkflowCapability(f);
    assert.equal(result.status, f.runtime.state === "missing" ? "disabled" : null); assert.ok(codes(result).includes("runtime"));
  }
});

test("capacity reports exact bytes and never adds unified pools or invents offload", () => {
  const f = fixture(); f.rig.deviceTotalBytes = 32 * GiB; f.rig.hostTotalBytes = 256 * GiB;
  const result = evaluateWorkflowCapability(f);
  assert.equal(result.status, "disabled"); assert.ok(codes(result).includes("capacity-shortfall"));
  assert.ok(result.reasons.some(reason => reason.message.includes(String(32 * GiB)) && reason.message.includes(String(120 * GiB))));
  for (const value of [null, NaN, -1, Infinity]) {
    const unknown = fixture(); unknown.requirements.capacity.hostCapacityBytes = value;
    assert.equal(evaluateWorkflowCapability(unknown).requirementsMet, false);
  }
});

test("known capacity shortfalls outrank a missing-file summary", () => {
  const f = fixture(); f.files[0].state = "missing"; f.rig.hostTotalBytes = 64 * GiB;
  const result = evaluateWorkflowCapability(f);
  assert.equal(result.status, "disabled"); assert.equal(result.missingFiles.length, 1);
  assert.ok(codes(result).includes("capacity-shortfall"));
});

test("requirements are applicable only to their cited exact workload and runtime configuration", () => {
  for (const mutate of [f => f.requirements.capacity.geometry.width += 1, f => f.requirements.capacity.revisionId += "-old",
    f => f.requirements.capacity.modelManifestSha256 = "a".repeat(64), f => f.requirements.capacity.rig.memoryPolicy = "d0",
    f => f.requirements.capacity.rig.memoryArchitecture = "dedicated-vram", f => f.requirements.capacity.rig.gpuName = "other-gpu",
    f => f.requirements.capacity.rig.comfyArgs.reverse(), f => f.requirements.capacity.rig.pytorchVersion += "-other",
    f => f.requirements.capacity.evidenceRef = ""]) {
    const f = fixture(); mutate(f); assert.ok(codes(evaluateWorkflowCapability(f)).includes("requirements-unknown"));
  }
});

test("different revision, models, class facts, policy, versions and bound geometry cannot transfer a measurement", () => {
  const mutations = [p => p.workload.revisionId += "-old", p => p.workload.modelManifestSha256 = "d".repeat(64),
    ...["width", "height", "fps", "frameCount", "durationSeconds"].map(key => p => p.workload.bound[key] += 1),
    ...["gpuName", "memoryArchitecture", "memoryPolicy", "profileId", "driverVersion", "comfyuiVersion", "pythonVersion", "pytorchVersion"].map(key => p => p.rig[key] += "-other"),
    ...["deviceTotalBytes", "hostTotalBytes", "swapTotalBytes"].map(key => p => p.rig[key] += 1), p => p.rig.comfyArgs.reverse()];
  for (const mutate of mutations) {
    const f = fixture(); mutate(f.evidence[0].observation); const result = evaluateWorkflowCapability(f);
    assert.equal(result.status, "allowed-untested", mutate.toString()); assert.equal(result.evidence.witnesses.length, 0);
  }
});

test("known target facts cannot be supplied by unknown receipt facts or requested geometry", () => {
  for (const mutate of [p => p.rig.driverVersion = null, p => p.rig.source = "admission", p => p.workload.bound.frameCount = null, p => p.executedGraphSha256 = null]) {
    const f = fixture(); mutate(f.evidence[0].observation); const result = evaluateWorkflowCapability(f);
    assert.notEqual(result.status, "measured"); assert.equal(result.evidence.succeeded.length, 0);
    assert.deepEqual(result.evidence.notComparable, f.evidence);
  }
});

test("failed-only evidence is unresolved without disabling current permission; partial counters stay explicit", () => {
  const f = fixture(); f.evidence[0].observation.outcome = "failed";
  let result = evaluateWorkflowCapability(f);
  assert.equal(result.status, null); assert.equal(result.assessment, "unresolved");
  assert.equal(result.permission.packageAllowed, true); assert.equal(result.requirementsMet, true);
  f.evidence[0].observation.coverage.continuity = "interrupted";
  f.evidence[0].observation.metrics.hostMemAvailableMin.valueBytes = null;
  result = evaluateWorkflowCapability(f);
  assert.equal(result.status, null); assert.equal(result.evidence.witnesses[0].memoryCoverage, "partial");
  assert.deepEqual(result.evidence.witnesses[0].unavailableMetrics, ["hostMemAvailableMin"]);
});

test("actual collector rig and workload outputs retain null driver/swap/frameCount without fabricating a capacity floor", () => {
  const f = fixture(), row = f.evidence[0], p = row.observation;
  const snapshot = { observedAtMs: 2500, stats: { system: { ram_total: 128 * GiB, argv: ["main.py", "--gpu-only"],
    comfyui_version: "fixture-comfy", python_version: "3.fixture", pytorch_version: "fixture-torch" },
    devices: [{ name: "NVIDIA GB10", vram_total: 128 * GiB }] } };
  p.rig = executionMemoryRig(snapshot, "dgx-spark");
  const values = { width: 1280, height: 720, fps: 24, durationSeconds: 5 };
  p.workload = executionMemoryWorkload({ intent: { slotValues: values } }, {
    artifactId: f.requirements.package.id, revisionId: f.requirements.package.revisionId,
    modelManifest: f.requirements.package.modelManifest,
    receipt: { slots: Object.entries(values).map(([name, expected]) => ({ name, expected })) },
  });
  assertExecutionMemoryPayload(p, row.runId);
  assert.equal(p.rig.driverVersion, null); assert.equal(p.rig.swapTotalBytes, null);
  assert.equal(p.workload.bound.frameCount, null);
  f.rig = structuredClone(p.rig); f.geometry = structuredClone(p.workload.bound); f.requirements.capacity = null;
  let result = evaluateWorkflowCapability(f);
  assert.equal(result.status, "measured"); assert.equal(result.requirementsMet, false);
  assert.equal(result.changesAdmission, false);
  assert.deepEqual(result.evidence.witnesses[0].unknownFields, ["bound.frameCount", "rig.swapTotalBytes", "rig.driverVersion"]);
  assert.equal(result.evidence.witnesses[0].scope, "recorded-fields-only");
  const second = structuredClone(row); second.eventId = "second"; second.runId = second.observation.runId = "second-run";
  f.evidence.push(second); result = evaluateWorkflowCapability(f);
  assert.equal(result.evidence.witnesses.length, 2, "each incomplete-scope witness remains an individual record");
  f.geometry.frameCount = 121;
  assert.notEqual(evaluateWorkflowCapability(f).status, "measured", "a known target frameCount cannot borrow a missing recorded frameCount");
});

test("absent requirements and observations are unresolved, never a new disable decision", () => {
  const f = fixture(); f.evidence = []; f.requirements.capacity = null;
  const result = evaluateWorkflowCapability(f);
  assert.equal(result.status, null); assert.equal(result.assessment, "unresolved");
  assert.equal(result.requirementsMet, false); assert.equal(result.permission.packageAllowed, true);
  assert.equal(result.changesAdmission, false); assert.equal(result.optInRequired, false);
});

test("mixed outcomes and duplicate rows remain visible without counting adoption status as execution failure", () => {
  const f = fixture(), failed = structuredClone(f.evidence[0]); failed.eventId = "failed"; failed.observation.outcome = "failed";
  f.evidence[0].runStatus = "failed"; f.evidence.push(failed, f.evidence[0]);
  const result = evaluateWorkflowCapability(f);
  assert.equal(result.status, "measured"); assert.equal(result.evidence.witnesses.length, 2);
  assert.deepEqual(result.evidence.otherOutcomes, ["failed"]); assert.ok(codes(result).includes("other-outcomes"));
});

test("a stale missing-runtime observation is unknown, never a current disable decision", () => {
  const f = fixture(); f.runtime.state = "missing"; f.runtime.revisionId += "-old";
  assert.equal(evaluateWorkflowCapability(f).status, "measured");
  f.evidence = [];
  const result = evaluateWorkflowCapability(f);
  assert.equal(result.status, null); assert.equal(result.permission.packageAllowed, true);
  assert.match(result.reasons.find(reason => reason.code === "runtime").message, /another or unknown revision/);
});
