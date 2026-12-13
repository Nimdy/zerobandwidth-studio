import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Temp DB before importing anything that opens sqlite (enrichReceiptOwner is pure, but the
// module pulls in the trace runtime which touches cockpitDb on import paths).
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-trace-corr-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "trace.db");

const { enrichReceiptOwner } = await import("@/lib/trace/runtime");

const owners = new Map([
  ["seg-1", { projectId: "proj-A", shotId: "shot-1" }],
  ["clip-9", { projectId: "proj-B", shotId: "shot-9" }],
]);
const base = { id: "e", ts: "t", source: "comfy", kind: "comfy.executing", level: "info", message: "x", jobId: null, parentId: null, segmentIndex: null, nodeId: null, path: [], meta: {} };

test("a comfy node event with only a promptId gets its project+shot backfilled", () => {
  const r = enrichReceiptOwner({ ...base, promptId: "seg-1", projectId: null, shotId: null }, owners);
  assert.equal(r.projectId, "proj-A");
  assert.equal(r.shotId, "shot-1");
});

test("a chain SEGMENT promptId correlates to its owning shot", () => {
  const r = enrichReceiptOwner({ ...base, promptId: "clip-9", projectId: null, shotId: null }, owners);
  assert.equal(r.projectId, "proj-B");
  assert.equal(r.shotId, "shot-9");
});

test("an already-correlated receipt is returned unchanged (no clobber)", () => {
  const already = { ...base, promptId: "seg-1", projectId: "proj-REAL", shotId: "shot-REAL" };
  const r = enrichReceiptOwner(already, owners);
  assert.equal(r.projectId, "proj-REAL");
  assert.equal(r.shotId, "shot-REAL");
});

test("a receipt with no promptId (e.g. a global model.free) is left as-is", () => {
  const r = enrichReceiptOwner({ ...base, promptId: null, projectId: null, shotId: null }, owners);
  assert.equal(r.projectId, null);
  assert.equal(r.shotId, null);
});

test("an unknown promptId (no matching job) is left uncorrelated, not errored", () => {
  const r = enrichReceiptOwner({ ...base, promptId: "ghost", projectId: null, shotId: null }, owners);
  assert.equal(r.projectId, null);
  assert.equal(r.shotId, null);
});
