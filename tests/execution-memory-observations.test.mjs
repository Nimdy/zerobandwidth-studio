import { test } from "node:test";
import assert from "node:assert/strict";
import { groupExecutionMemoryObservations, executionMemoryGib } from "@/lib/receipts/execution-memory-observations";
import { memoryRow } from "./execution-memory-observation-fixtures.mjs";

test("matching recorded configurations keep failed, interrupted and successful facts without selecting or aggregating their memory", () => {
  const success = memoryRow(10), failed = memoryRow(11), interrupted = memoryRow(12, success.runId);
  failed.observation.outcome = "failed";
  failed.observation.submittedGraphSha256 = failed.observation.executedGraphSha256 = "d".repeat(64);
  failed.observation.rig.observedAtMs = 3000;
  failed.observation.metrics.deviceMemoryUsedPeak.valueBytes = 0;
  interrupted.observation.outcome = "interrupted";
  interrupted.observation.baseline.hostMemAvailableBytes = 1;
  const groups = groupExecutionMemoryObservations([success, failed, interrupted, success]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].completeRecordedConfiguration, true);
  assert.equal(groups[0].distinctRuns, 2);
  assert.deepEqual(groups[0].outcomes, { succeeded: 1, failed: 1, interrupted: 1, unknown: 0 });
  assert.deepEqual(groups[0].rows, [interrupted, failed, success]);
  assert.equal(groups[0].rows[1].observation.metrics.deviceMemoryUsedPeak.valueBytes, 0);
  assert.equal(groups[0].rows[0].observation.baseline.hostMemAvailableBytes, 1);
});

test("a recorded change of package, model, rig, engine, args, precision or actual bound geometry never shares a configuration group", () => {
  const changes = [
    p => { p.workload.revisionId += "-other"; }, p => { p.workload.modelManifestSha256 = "d".repeat(64); },
    p => { p.rig.memoryArchitecture = "dedicated-vram"; }, p => { p.rig.profileId = "other-rig"; },
    p => { p.rig.gpuName = "other-gpu"; }, p => { p.rig.comfyArgs.reverse(); }, p => { p.rig.memoryPolicy = "d0"; },
    ...["comfyuiVersion", "pythonVersion", "pytorchVersion", "driverVersion"].map(key => p => { p.rig[key] += "-other"; }),
    ...["deviceTotalBytes", "hostTotalBytes", "swapTotalBytes"].map(key => p => { p.rig[key] += 1; }),
    ...["width", "height", "fps", "frameCount", "durationSeconds"].map(key => p => { p.workload.bound[key] += 1; }),
    p => { p.coverage.collectorVersion = "2"; }, p => { p.metrics.hostMemoryUsedPeak.rounding = "nearest-MiB"; },
  ];
  for (const change of changes) {
    const first = memoryRow(10), changed = memoryRow(11); change(changed.observation);
    assert.equal(groupExecutionMemoryObservations([first, changed]).length, 2, change.toString());
  }
});

test("equal null provenance never makes two observations comparable and requested geometry cannot fill bound geometry", () => {
  for (const change of [
    p => { p.rig.driverVersion = null; }, p => { p.rig.comfyArgs = null; },
    p => { p.workload.bound.frameCount = null; }, p => { p.executedGraphSha256 = null; },
    p => { p.coverage.attribution = "prompt-watch"; }, p => { p.workload.modelManifestSha256 = null; },
  ]) {
    const rows = [memoryRow(10), memoryRow(11)]; rows.forEach(row => change(row.observation));
    const groups = groupExecutionMemoryObservations(rows);
    assert.equal(groups.length, 2);
    assert.ok(groups.every(group => !group.completeRecordedConfiguration && group.unknownFields.length));
    assert.ok(groups.every(group => group.rows.length === 1));
  }
});

test("GiB uses 2^30 and preserves measured zero versus missing values", () => {
  assert.equal(executionMemoryGib(2 ** 30), "1.000 GiB");
  assert.equal(executionMemoryGib(0), "0.000 GiB");
  assert.equal(executionMemoryGib(null), "unrecorded");
});
