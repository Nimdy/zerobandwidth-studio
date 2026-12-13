import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readPackageExecutionMemory, scanPackageExecutionMemoryCandidates, validatePackageExecutionMemoryQuery } from "@/lib/receipts/execution-memory-observations-server";
import { EXECUTION_MEMORY_EVENT_PREFIX } from "@/lib/receipts/execution-memory";
import { MEMORY_PACKAGE, memoryRow, memoryCandidate, memoryReceipt, resealMemoryRow } from "./execution-memory-observation-fixtures.mjs";

const now = () => new Date("2026-09-30T12:00:00.000Z");
test("discovery admits only verified receipt facts, reports unreadable Runs, and caches success and failure once per Run", () => {
  const first = memoryRow(10), second = memoryRow(11, first.runId), bad = memoryRow(12, "bad-run");
  const foreign = memoryRow(14); foreign.observation.workload.packageId = "foreign"; resealMemoryRow(foreign);
  const calls = [];
  const report = readPackageExecutionMemory({ packageId: MEMORY_PACKAGE, limit: 5 }, {
    now, scan: () => ({ asOfSequence: 20, hasMore: true,
      candidates: [foreign, bad, { ...bad, sequence: 13 }, second, first].map(memoryCandidate) }),
    readReceipt: runId => { calls.push(runId); if (runId === bad.runId) throw new Error("hash verification failed");
      return runId === foreign.runId ? memoryReceipt([foreign]) : memoryReceipt([first, second]); },
  });
  assert.equal(report.status, "available");
  assert.equal(report.scan.verifiedObservations, 2);
  assert.equal(report.scan.excludedEvents, 1);
  assert.equal(report.scan.unreadableEvents, 2);
  assert.deepEqual(report.scan.unreadableRuns, [{ runId: "bad-run", reason: "hash verification failed" }]);
  assert.equal(report.scan.nextBeforeSequence, 10);
  assert.equal(report.scan.asOfSequence, 20);
  assert.equal(report.scan.distinctRunsRead, 3);
  assert.equal(calls.filter(id => id === first.runId).length, 1);
  assert.equal(calls.filter(id => id === bad.runId).length, 1);
  assert.deepEqual(report.groups.flatMap(group => group.rows).map(row => row.sequence), [11, 10]);
});

test("historical Runs without memory remain empty, while an unavailable database or receipt is explicit", () => {
  const neverRead = () => assert.fail("no candidate means no per-Run reader call");
  const empty = readPackageExecutionMemory({ packageId: MEMORY_PACKAGE }, { now,
    scan: () => ({ asOfSequence: 123, hasMore: false, candidates: [] }), readReceipt: neverRead });
  assert.equal(empty.status, "available"); assert.deepEqual(empty.groups, []);
  assert.equal(empty.scan.verifiedObservations, 0); assert.equal(empty.scan.nextBeforeSequence, null);
  for (const scan of [() => null, () => { throw new Error("old schema cannot be read"); }]) {
    const report = readPackageExecutionMemory({ packageId: MEMORY_PACKAGE }, { now, scan, readReceipt: neverRead });
    assert.equal(report.status, "unavailable"); assert.ok(report.reason); assert.deepEqual(report.groups, []);
  }
  const row = memoryRow();
  const unreadable = readPackageExecutionMemory({ packageId: MEMORY_PACKAGE }, { now,
    scan: () => ({ asOfSequence: 20, hasMore: false, candidates: [memoryCandidate(row)] }),
    readReceipt: () => ({ status: "unavailable", message: "invalid receipt chain" }) });
  assert.equal(unreadable.scan.unreadableRuns.length, 1); assert.equal(unreadable.scan.unreadableEvents, 1);
  assert.deepEqual(unreadable.groups, []);
});

test("accepted package membership can list incomplete old facts without filling their absent bindings or admitting newer candidates", () => {
  const old = memoryRow(10), newer = memoryRow(30);
  old.observation.workload = { source: "unavailable", packageId: null, revisionId: null, modelManifestSha256: null,
    requested: { width: null, height: null, fps: null, durationSeconds: null },
    bound: { width: null, height: null, fps: null, frameCount: null, durationSeconds: null } }; resealMemoryRow(old);
  const report = readPackageExecutionMemory({ packageId: MEMORY_PACKAGE, asOfSequence: 20, beforeSequence: 19 }, {
    now, scan: () => ({ asOfSequence: 20, hasMore: false, candidates: [newer, old].map(memoryCandidate) }),
    readReceipt: id => memoryReceipt([id === old.runId ? old : newer]),
  });
  assert.equal(report.scan.verifiedObservations, 1); assert.equal(report.scan.excludedEvents, 1);
  assert.equal(report.groups[0].completeRecordedConfiguration, false);
  assert.deepEqual(report.groups[0].rows[0].observation.workload, old.observation.workload);
});

test("real candidate SQL caps each page, excludes Trash, preserves failed Runs, and pins pagination against new appends without writing", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE cockpit_jobs (id TEXT PRIMARY KEY, status TEXT);
      CREATE TABLE generation_receipt_events (sequence INTEGER PRIMARY KEY, run_id TEXT, event_key TEXT, link TEXT, state TEXT, payload_json TEXT);
      CREATE TABLE lab_runs (run_id TEXT, trashed_at TEXT, purged_at TEXT);`);
    const insert = db.prepare("INSERT INTO generation_receipt_events VALUES (?,?,?,?,?,?)");
    const add = (sequence, run, packageId = MEMORY_PACKAGE) => {
      db.prepare("INSERT OR IGNORE INTO cockpit_jobs VALUES (?, 'failed')").run(run);
      insert.run(sequence, run, `package-${run}`, "workflow-package", "present", JSON.stringify({ packageId }));
      insert.run(sequence + 1, run, EXECUTION_MEMORY_EVENT_PREFIX + String(sequence).padStart(64, "0"), "measurements", "present", "{}");
    };
    add(1, "old"); add(3, "middle"); add(5, "latest"); add(7, "foreign", "other-package"); add(9, "trashed");
    db.prepare("INSERT INTO lab_runs VALUES ('trashed', '2026-09-30', NULL)").run();
    insert.run(11, "latest", "measurements:lab-bench:v1", "measurements", "present", "{}");
    const changes = () => db.prepare("SELECT total_changes() AS value").get().value;
    const beforeRead = changes();
    const first = scanPackageExecutionMemoryCandidates(db, { packageId: MEMORY_PACKAGE, limit: 2 });
    assert.equal(changes(), beforeRead, "query must not migrate, rewrite, or repair");
    assert.deepEqual(first.candidates.map(row => row.runId), ["latest", "middle"]);
    assert.equal(first.hasMore, true); assert.equal(first.asOfSequence, 11);
    add(12, "new-after-first-page");
    const second = scanPackageExecutionMemoryCandidates(db, { packageId: MEMORY_PACKAGE, limit: 2,
      asOfSequence: first.asOfSequence, beforeSequence: first.candidates.at(-1).sequence });
    assert.deepEqual(second.candidates.map(row => row.runId), ["old"]);
    assert.equal(second.hasMore, false); assert.equal(second.asOfSequence, 11);
    assert.throws(() => scanPackageExecutionMemoryCandidates(db, { packageId: MEMORY_PACKAGE, limit: 51 }), /Limit/);
  } finally { db.close(); }
});

test("query refuses unbounded or malformed pagination before reading", () => {
  for (const bad of [{ limit: 0 }, { limit: 51 }, { limit: 1.5 }, { asOfSequence: 20 },
    { asOfSequence: 20, beforeSequence: 21 }, { asOfSequence: 20, beforeSequence: -1 }, { packageId: " fixture " }]) {
    assert.throws(() => validatePackageExecutionMemoryQuery({ packageId: MEMORY_PACKAGE, ...bad }));
  }
  validatePackageExecutionMemoryQuery({ packageId: MEMORY_PACKAGE, asOfSequence: 20, beforeSequence: 10, limit: 50 });
});
