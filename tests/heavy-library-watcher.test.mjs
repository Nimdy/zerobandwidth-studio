import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// A temp DB so the durable heavy-job registry (in cockpit_kv) is isolated per run. Set BEFORE
// importing anything that opens the db, exactly like gpu-job-store.test.mjs.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-heavylib-test-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "heavy.db");

const reg = await import("@/lib/projects/heavy-library-registry");
const { cockpitDb } = await import("@/lib/server/sqlite");

test("putHeavyJob persists a durable record, keyed by kind:id", () => {
  reg.putHeavyJob({
    kind: "char",
    id: "nova",
    label: "Character views · Nova",
    promptIds: ["p1", "p2"],
    startedAt: "2026-07-10T00:00:00.000Z",
  });
  const jobs = reg.readHeavyJobs();
  const key = reg.heavyJobKey("char", "nova");
  assert.equal(key, "library:char:nova");
  assert.ok(jobs[key], "record is present");
  assert.deepEqual(jobs[key].promptIds, ["p1", "p2"]);
  assert.equal(jobs[key].label, "Character views · Nova");
});

test("takeHeavyJob is exactly-once — the second take returns null (no double free)", () => {
  reg.putHeavyJob({
    kind: "char",
    id: "once",
    label: "L",
    promptIds: ["x"],
    startedAt: "2026-07-10T00:00:00.000Z",
  });
  const key = reg.heavyJobKey("char", "once");
  const first = reg.takeHeavyJob(key);
  assert.ok(first, "first take returns the record");
  assert.equal(first.id, "once");
  const second = reg.takeHeavyJob(key);
  assert.equal(second, null, "second take is a no-op → the free happens exactly once");
  assert.equal(reg.readHeavyJobs()[key], undefined, "record is gone after the take");
});

test("takeHeavyJob on an unknown key is a harmless no-op (non-heavy render → stays warm)", () => {
  assert.equal(reg.takeHeavyJob(reg.heavyJobKey("char", "never-registered")), null);
});

test("the record is persisted to disk (cockpit_kv) — survives a restart, unlike the old in-memory flag", () => {
  reg.putHeavyJob({
    kind: "char",
    id: "durable",
    label: "L",
    promptIds: ["d1"],
    startedAt: "2026-07-10T00:00:00.000Z",
  });
  // Read the raw KV row the way a restarted process would: straight from sqlite, no in-memory
  // state. If it's here, reconcileHeavyLibrary can recover the free after a crash/restart.
  const row = cockpitDb()
    .prepare("SELECT value FROM cockpit_kv WHERE key = 'heavy-library-jobs'")
    .get();
  assert.ok(row?.value, "the heavy-jobs blob is on disk");
  const parsed = JSON.parse(row.value);
  assert.ok(parsed[reg.heavyJobKey("char", "durable")], "the durable record is in the persisted blob");
  reg.takeHeavyJob(reg.heavyJobKey("char", "durable")); // cleanup
});

test("multiple heavy jobs coexist and settle independently", () => {
  reg.putHeavyJob({ kind: "char", id: "a", label: "A", promptIds: ["a1"], startedAt: "2026-07-10T00:00:00.000Z" });
  reg.putHeavyJob({ kind: "loc", id: "b", label: "B", promptIds: ["b1"], startedAt: "2026-07-10T00:00:00.000Z" });
  assert.ok(reg.readHeavyJobs()[reg.heavyJobKey("char", "a")]);
  assert.ok(reg.readHeavyJobs()[reg.heavyJobKey("loc", "b")]);
  reg.takeHeavyJob(reg.heavyJobKey("char", "a"));
  assert.equal(reg.readHeavyJobs()[reg.heavyJobKey("char", "a")], undefined, "a settled");
  assert.ok(reg.readHeavyJobs()[reg.heavyJobKey("loc", "b")], "b still owes its free");
});
