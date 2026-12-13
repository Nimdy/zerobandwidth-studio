// Riemann Engine persistence: the additive migration (fresh and upgraded), append-only and transition triggers,
// keyset pagination, and old readers meeting the new kind. Isolated database (tests/setup.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const { cockpitDb } = await import("@/lib/server/sqlite");
const store = await import("@/lib/riemann/store-server");
const jobs = await import("@/lib/projects/gpu-job-store");
const { traceJobTitle, traceJobRunner } = await import("@/lib/trace/topology");

const TABLES = ["riemann_specs", "riemann_artifacts", "riemann_uploads", "riemann_runs", "riemann_attempts", "riemann_admissions", "riemann_events", "riemann_receipts",
  "riemann_artifact_provenance", "riemann_request_keys", "riemann_datasets", "riemann_dataset_revisions", "riemann_experiment_revisions", "riemann_experiment_runs",
  "riemann_trials", "riemann_benchmark_reports", "riemann_split_access_events", "riemann_recipients",
  // Revision 2026120104 (the governed P08/P09 lanes and upload labels); dropped first in the upgrade test (children last).
  "riemann_protocol_experiments", "riemann_research_runs", "riemann_research_records", "riemann_research_reports", "riemann_protocol_access_events", "riemann_upload_labels",
  // Revision 2026120105 (operator profile decisions and profile artifacts).
  "riemann_profile_decisions", "riemann_profile_artifacts",
  // Revision 2026120106 (operator cleanup records of settled attempt directories, P15-T06).
  "riemann_attempt_cleanups",
  // Revision 2026120201 (hybrid post-quantum public recipients, age-mlkem768x25519/v1).
  "riemann_pq_recipients"];
const INDEXES = ["idx_riemann_runs_created", "idx_riemann_runs_state_created", "idx_riemann_events_run_sequence", "idx_riemann_one_active_spec", "idx_cockpit_jobs_one_active_riemann",
  "idx_riemann_trials_experiment_arm", "idx_riemann_dataset_revisions_linear", "idx_riemann_protocol_experiments_created", "idx_riemann_research_runs_lane",
  "idx_riemann_protocol_access_hypothesis", "idx_riemann_profile_decisions_linear", "idx_riemann_attempt_cleanups_run"];

function schemaNames(type) {
  return cockpitDb().prepare("SELECT name FROM sqlite_master WHERE type = ?").all(type).map((r) => r.name);
}

function spec(n = randomUUID()) {
  return {
    schema: "riemann-run-spec/v1", operation: "pack",
    input: { artifactId: randomUUID(), sha256: "a".repeat(64), byteLength: "3", kind: "opaque-source", owner: "riemann" },
    datasetRevisionId: null, experimentRevisionId: null,
    codec: { codecId: "raw/v1", level: null, chunkRawBytes: "4194304", transformId: "identity/v1" },
    envelope: null, decryptionIdentityId: null,
    budget: { profileId: "baseline-cpu/v1", maxExpandedBytes: "4294967296", maxRssBytes: "536870912", maxScratchBytes: "1049000", maxElapsedSeconds: 1800, threads: 4 },
    providers: [], executionClass: "cpu", implementationCommit: n, implementationTreeSha: "unrecorded", sourceManifestSha256: "b".repeat(64),
  };
}

/** A run admitted exactly as job-server does it: job, run, attempt and admission in one savepoint. */
function admit(specValue = spec(), key = `key-${randomUUID()}`) {
  return store.riemannWrite(() => {
    const record = store.ensureSpec(specValue);
    const runId = randomUUID(), attemptId = randomUUID(), jobId = randomUUID();
    jobs.createRiemannTaskJob({ id: jobId, runId, attemptId, specSha256: record.sha256, initialize: () => store.insertAdmittedRun({
      runId, jobId, attemptId, specId: record.id, operation: "pack", totalBytes: 3, scope: "test", idempotencyKey: key, requestSha256: "c".repeat(64),
    }) });
    return store.getRun(runId);
  });
}

function settleJob(run) {
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'failed', finished_at = ? WHERE id = ?").run(new Date().toISOString(), run.jobId);
}

test("a fresh database has every Riemann table, index and trigger at the bumped revision", () => {
  const tables = schemaNames("table");
  for (const t of TABLES) assert.ok(tables.includes(t), `${t} missing`);
  const indexes = schemaNames("index");
  for (const i of INDEXES) assert.ok(indexes.includes(i), `${i} missing`);
  const triggers = schemaNames("trigger");
  for (const t of ["riemann_runs_guard", "riemann_receipts_no_update", "riemann_events_no_delete", "riemann_specs_no_replace", "riemann_artifacts_no_update", "riemann_admissions_no_delete",
    "riemann_trials_no_update", "riemann_trials_no_delete", "riemann_dataset_revisions_no_update", "riemann_experiment_revisions_no_update", "riemann_split_access_events_no_delete",
    "riemann_artifact_provenance_no_update", "riemann_benchmark_reports_no_delete", "riemann_recipients_guard", "riemann_recipients_no_delete",
    "riemann_protocol_experiments_no_update", "riemann_research_runs_no_delete", "riemann_research_records_no_update", "riemann_research_reports_no_replace",
    "riemann_protocol_access_events_no_delete", "riemann_upload_labels_no_update", "riemann_profile_decisions_no_update", "riemann_profile_artifacts_no_delete",
    "riemann_attempt_cleanups_no_update", "riemann_attempt_cleanups_no_delete",
    "riemann_pq_recipients_insert_guard", "riemann_pq_recipients_guard", "riemann_pq_recipients_no_delete"]) {
    assert.ok(triggers.includes(t), `${t} missing`);
  }
  assert.equal(globalThis.__zerobandwidthCockpitSqliteSchemaRevision, 2026120201);
});

test("an upgraded (pre-Riemann) database gains the tables on the next connection use, and no existing row is rewritten", () => {
  const db = cockpitDb();
  const legacy = randomUUID();
  const ts = new Date().toISOString();
  db.prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, payload_json, result_json, created_at, updated_at)
    VALUES (?, 'training', 'gpu', 'succeeded', '__library__', '{"x":1}', '{}', ?, ?)`).run(legacy, ts, ts);
  const before = db.prepare("SELECT * FROM cockpit_jobs WHERE id = ?").get(legacy);
  db.exec("DROP INDEX IF EXISTS idx_cockpit_jobs_one_active_riemann");
  for (const t of [...TABLES].reverse()) db.exec(`DROP TABLE IF EXISTS ${t}`);
  assert.ok(!schemaNames("table").includes("riemann_runs"));
  globalThis.__zerobandwidthCockpitSqliteSchemaRevision = 2026112501;
  cockpitDb();
  for (const t of TABLES) assert.ok(schemaNames("table").includes(t), `${t} not recreated`);
  assert.ok(schemaNames("index").includes("idx_cockpit_jobs_one_active_riemann"));
  assert.deepEqual(db.prepare("SELECT * FROM cockpit_jobs WHERE id = ?").get(legacy), before);
  assert.equal(globalThis.__zerobandwidthCockpitSqliteSchemaRevision, 2026120201);
  // Idempotent: a second migration of the same revision changes nothing.
  globalThis.__zerobandwidthCockpitSqliteSchemaRevision = 2026112501;
  cockpitDb();
  assert.deepEqual(db.prepare("SELECT * FROM cockpit_jobs WHERE id = ?").get(legacy), before);
});

test("append-only records refuse UPDATE, DELETE and replacement", () => {
  const run = admit();
  const db = cockpitDb();
  const receipt = store.insertReceipt(run.id, run.attemptId, { schema: "riemann-receipt/v1", outcome: "failed" });
  assert.throws(() => db.prepare("UPDATE riemann_receipts SET schema = 'x' WHERE id = ?").run(receipt.id), /append-only/);
  assert.throws(() => db.prepare("DELETE FROM riemann_receipts WHERE id = ?").run(receipt.id), /append-only/);
  assert.throws(() => store.insertReceipt(run.id, run.attemptId, { schema: "riemann-receipt/v1", outcome: "again" }), /replacement refused|UNIQUE/);
  assert.throws(() => db.prepare("UPDATE riemann_events SET kind = 'x' WHERE run_id = ?").run(run.id), /append-only/);
  assert.throws(() => db.prepare("DELETE FROM riemann_admissions WHERE run_id = ?").run(run.id), /append-only/);
  assert.throws(() => db.prepare("UPDATE riemann_specs SET schema = 'x' WHERE id = ?").run(run.specId), /append-only/);
  assert.throws(() => db.prepare("DELETE FROM riemann_runs WHERE id = ?").run(run.id), /retained/);
  settleJob(run);
});

test("a run moves only along legal transitions with a +1 revision, and a terminal row can never be rewritten", () => {
  const run = admit();
  const db = cockpitDb();
  // Direct SQL that skips the module is refused by the trigger too.
  assert.throws(() => db.prepare("UPDATE riemann_runs SET state = 'completed', revision = revision + 1 WHERE id = ?").run(run.id), /transition refused/);
  assert.throws(() => db.prepare("UPDATE riemann_runs SET stage = 'preflight', revision = revision + 2 WHERE id = ?").run(run.id), /transition refused/);
  assert.throws(() => store.updateRun(run.id, run.revision, { state: "running" }), /cannot move from queued to running/);
  assert.equal(store.updateRun(run.id, run.revision + 5, { stage: "preflight" }), null, "a stale revision writes nothing");
  const claimed = store.updateRun(run.id, run.revision, { state: "claimed" });
  assert.equal(claimed.revision, run.revision + 1);
  const failed = store.updateRun(claimed.id, claimed.revision, { state: "failed", reason: { code: "INTERRUPTED", message: "m", retryable: false, retryAfterMs: null, stage: null, details: {} } });
  assert.equal(failed.state, "failed");
  assert.equal(store.updateRun(failed.id, failed.revision, { stage: "verifying" }), null, "the module refuses a terminal write");
  assert.throws(() => db.prepare("UPDATE riemann_runs SET stage = 'verifying', revision = revision + 1 WHERE id = ?").run(run.id), /transition refused/);
  assert.throws(() => db.prepare("UPDATE riemann_runs SET reason_json = NULL, revision = revision + 1 WHERE id = ?").run(run.id), /transition refused/);
  settleJob(run);
});

test("one active run per frozen spec; a terminal one frees the spec for an intentional rerun", () => {
  const s = spec();
  const first = admit(s);
  assert.throws(() => admit(s), /UNIQUE|riemann/);
  const claimed = store.updateRun(first.id, first.revision, { state: "claimed" });
  store.updateRun(claimed.id, claimed.revision, { state: "cancelled" });
  settleJob(first);
  const second = admit(s);
  assert.notEqual(second.id, first.id);
  assert.equal(second.specId, first.specId, "the same immutable spec row");
  settleJob(second);
});

test("keyset pagination is stable under newer inserts, and a cursor for another filter is refused", async () => {
  const made = [];
  for (let i = 0; i < 5; i += 1) {
    const r = admit();
    made.push(r);
    settleJob(r);
  }
  const first = store.listRuns({ limit: 2 });
  assert.equal(first.items.length, 2);
  assert.ok(first.nextCursor);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const late = admit();
  settleJob(late);
  const second = store.listRuns({ limit: 2, cursor: first.nextCursor });
  const ids = [...first.items, ...second.items].map((r) => r.runId);
  assert.equal(new Set(ids).size, 4, "no duplicate across pages");
  assert.ok(!second.items.some((r) => r.runId === late.id), "an insert after asOf never appears on a later page");
  assert.throws(() => store.listRuns({ limit: 2, cursor: first.nextCursor, filter: { state: "failed" } }), /different filter/);
  assert.throws(() => store.listRuns({ cursor: "not-a-cursor" }), /malformed/);
});

test("old readers meet a riemann-task row: active GPU job, queue labels and trace topology", () => {
  const run = admit();
  const job = jobs.getJob(run.jobId);
  assert.equal(job.kind, "riemann-task");
  assert.equal(job.jobClass, "gpu");
  assert.equal(job.projectId, "__library__");
  assert.ok(jobs.listActiveGpuJobs().some((j) => j.id === job.id));
  assert.equal(traceJobTitle({ kind: "riemann-task", stage: null, resourceType: "riemann-run" }), "Riemann Lab task");
  assert.equal(traceJobRunner({ kind: "riemann-task", stage: null }), "gpu-worker");
  assert.equal(store.riemannQueueKind(job), "Riemann CPU task");
  assert.match(store.riemannQueueLabel(job), /planner is not started/);
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'claimed', lease_expires_at = ? WHERE id = ?").run(new Date(Date.now() + 60_000).toISOString(), job.id);
  assert.equal(jobs.activeGpuJob()?.id, job.id, "activeGpuJob names a claimed riemann task");
  settleJob(run);
});
