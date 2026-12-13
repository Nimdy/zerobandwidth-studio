import { test } from "node:test";
import assert from "node:assert/strict";
import { executionMemoryEventKey, foldExecutionMemoryObservations } from "@/lib/receipts/execution-memory";
import { executionMemoryFixture } from "./execution-memory-fixtures.mjs";

const runId = "memory-bound-fixture", promptId = "memory-bound-prompt", graphSha = "a".repeat(64);
const geometry = { width: 1920, height: 1088, fps: 24, frameCount: 121, durationSeconds: 5 };
function fixture() {
  const payload = executionMemoryFixture(runId, promptId, graphSha);
  payload.workload = { source: "receipt-bindings", packageId: "fixture", revisionId: `fixture@sha256:${"b".repeat(64)}`,
    modelManifestSha256: null, requested: { width: 640, height: 360, fps: 30, durationSeconds: 4 }, bound: { ...geometry } };
  const event = (link, value) => ({ link, state: "present", runId, eventKey: `fixture:${link}`, payload: value });
  return { payload, history: [
    event("submitted-graph", { promptId, graphSha256: graphSha }),
    event("workflow-package", { packageId: payload.workload.packageId, revisionId: payload.workload.revisionId }),
    event("declared-bindings", { slots: Object.entries(geometry).map(([name, expected]) => ({ name, expected, path: ["1", "inputs", name] })) }),
  ] };
}
function fold(subject) {
  return foldExecutionMemoryObservations([...subject.history,
    { link: "measurements", state: "present", runId, eventKey: executionMemoryEventKey(subject.payload), payload: subject.payload }],
    { id: runId, promptId });
}

test("each populated geometry field must match its same-named declared slot, even when request values differ", () => {
  assert.deepEqual(fold(fixture()).map(p => p.workload.bound), [geometry]);
  for (const name of Object.keys(geometry)) {
    const changed = fixture(); changed.payload.workload.bound[name] += 1;
    assert.throws(() => fold(changed), /bound geometry.*declared slot/, name);
  }
  const requestedOnly = fixture(); requestedOnly.history = requestedOnly.history.filter(e => e.link !== "declared-bindings");
  assert.throws(() => fold(requestedOnly), /bound geometry.*declared slot/);
});

test("one declared snapshot must support the whole geometry; duplicate, renamed or text-valued slots cannot stand in", () => {
  for (const mutate of [
    slots => { slots[0].name = "outputWidth"; }, slots => { slots[0].expected = "1920"; },
    slots => { slots.push({ ...slots[0] }); },
  ]) {
    const changed = fixture(); mutate(changed.history[2].payload.slots);
    assert.throws(() => fold(changed), /bound geometry.*declared slot/);
  }
  const split = fixture(), bindings = split.history.pop();
  split.history.push({ ...bindings, payload: { slots: bindings.payload.slots.slice(0, 2) } },
    { ...bindings, eventKey: "another-snapshot", payload: { slots: bindings.payload.slots.slice(2) } });
  assert.throws(() => fold(split), /bound geometry.*declared slot/);
});

test("null geometry stays unrecorded without deriving frame count, and old non-memory receipts need no new slots", () => {
  const missing = fixture(); missing.payload.workload.bound = Object.fromEntries(Object.keys(geometry).map(key => [key, null]));
  missing.history = missing.history.filter(e => e.link !== "declared-bindings");
  const observed = fold(missing)[0];
  assert.deepEqual(observed.workload.bound, missing.payload.workload.bound);
  const partial = fixture(); partial.payload.workload.bound.frameCount = null;
  partial.history[2].payload.slots = partial.history[2].payload.slots.filter(s => s.name !== "frameCount");
  assert.equal(fold(partial)[0].workload.bound.frameCount, null);
  assert.deepEqual(foldExecutionMemoryObservations(missing.history, { id: runId, promptId }), []);
});
