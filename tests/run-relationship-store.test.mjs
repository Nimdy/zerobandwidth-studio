import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  createRunRelationship,
} from "@/lib/receipts/run-relationship";
import {
  appendRunRelationship,
  insertRunRelationshipWithinTransaction,
  listRunRelationshipsForRun,
  listRunRelationshipsForRunFromDb,
  readRunRelationship,
  readRunRelationshipFromDb,
  RunRelationshipStoreError,
} from "@/lib/receipts/run-relationship-store";
import { cockpitDb } from "@/lib/server/sqlite";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const D = "44444444-4444-4444-8444-444444444444";
const E = "55555555-5555-4555-8555-555555555555";
const F = "66666666-6666-4666-8666-666666666666";
const G = "77777777-7777-4777-8777-777777777777";
const MISSING = "99999999-9999-4999-8999-999999999999";
const at = "2026-07-15T18:00:00.000Z";

const sandboxes = [];
after(() => {
  for (const sandbox of sandboxes) {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

function seedRun(db, id) {
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, payload_json, result_json,
       created_at, updated_at, started_at, finished_at
     ) VALUES (?, 'render-batch', 'gpu', 'succeeded', 'lineage-fixture',
       '{}', '{}', ?, ?, ?, ?)`,
  ).run(id, at, at, at, at);
}

function insertRawRelationship(db, relationship, overrides = {}) {
  const row = {
    schemaVersion: relationship.version,
    relationshipSha256: relationship.relationshipSha256,
    parentRunId: relationship.parentRunId,
    childRunId: relationship.childRunId,
    relation: relationship.relation,
    relationshipJson: JSON.stringify(relationship),
    ...overrides,
  };
  return db.prepare(
    `INSERT INTO run_relationships (
       schema_version, relationship_sha256, parent_run_id,
       child_run_id, relation, relationship_json
     ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    row.schemaVersion,
    row.relationshipSha256,
    row.parentRunId,
    row.childRunId,
    row.relation,
    row.relationshipJson,
  );
}

function openCockpitInChild(dbPath, cachedRevision = null) {
  return spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--disable-warning=ExperimentalWarning",
      "--conditions=react-server",
      "--import",
      "./tests/setup.mjs",
      "--input-type=module",
      "--eval",
      [
        "import assert from 'node:assert/strict';",
        "import { DatabaseSync } from 'node:sqlite';",
        `const cachedRevision = ${JSON.stringify(cachedRevision)};`,
        "const cached = cachedRevision === null ? null : new DatabaseSync(process.env.COCKPIT_DB_PATH);",
        "if (cached) {",
        "  cached.exec('PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;');",
        "  globalThis.__zerobandwidthCockpitSqlite = cached;",
        "  globalThis.__zerobandwidthCockpitSqliteSchemaRevision = cachedRevision;",
        "}",
        "const { cockpitDb } = await import('@/lib/server/sqlite');",
        "const db = cockpitDb();",
        "if (cached) assert.equal(db, cached, 'migration must retain the cached connection');",
        "process.stdout.write(JSON.stringify({ revision: globalThis.__zerobandwidthCockpitSqliteSchemaRevision }));",
      ].join("\n"),
    ],
    {
      cwd: process.cwd(),
      env: { ...process.env, COCKPIT_DB_PATH: dbPath },
      encoding: "utf8",
    },
  );
}

test("append command persists exact content-addressed Run Relationships idempotently", () => {
  const db = cockpitDb();
  for (const id of [A, B, C, D, E, F, G]) seedRun(db, id);

  const member = createRunRelationship({
    parentRunId: A,
    childRunId: B,
    relation: "member-of",
  });
  assert.deepEqual(appendRunRelationship(member), member);
  assert.deepEqual(appendRunRelationship(member), member);
  assert.deepEqual(readRunRelationshipFromDb(db, member.relationshipSha256), member);
  assert.deepEqual(readRunRelationship(member.relationshipSha256), member);
  assert.deepEqual(listRunRelationshipsForRunFromDb(db, A), [member]);
  assert.deepEqual(listRunRelationshipsForRun(B), [member]);
  assert.ok(Object.isFrozen(listRunRelationshipsForRun(B)));
  assert.equal(
    db.prepare(
      "SELECT COUNT(*) AS count FROM run_relationships WHERE relationship_sha256 = ?",
    ).get(member.relationshipSha256).count,
    1,
  );

  assert.deepEqual(
    insertRunRelationshipWithinTransaction(db, member),
    member,
  );
});

test("store and parser-backed SQLite Seam reject foreign Runs, self-links, and cross-links", () => {
  const db = cockpitDb();
  for (const id of [A, B, C, D, E]) {
    if (!db.prepare("SELECT 1 FROM cockpit_jobs WHERE id = ?").get(id)) seedRun(db, id);
  }
  const foreign = createRunRelationship({
    parentRunId: A,
    childRunId: MISSING,
    relation: "variant-of",
  });
  assert.throws(
    () => appendRunRelationship(foreign),
    (error) => error instanceof RunRelationshipStoreError
      && /not an existing Run/i.test(error.message),
  );
  assert.throws(
    () => insertRawRelationship(db, foreign),
    /requires two existing Runs/i,
  );

  const selfMaterial = {
    version: 1,
    parentRunId: C,
    childRunId: C,
    relation: "retry-of",
  };
  const self = {
    ...selfMaterial,
    relationshipSha256: stableJsonSha256(selfMaterial),
  };
  assert.throws(
    () => insertRawRelationship(db, self),
    /lineage cycle|malformed/i,
  );

  const hashValid = createRunRelationship({
    parentRunId: A,
    childRunId: C,
    relation: "retry-of",
  });
  const hashDrift = {
    ...hashValid,
    relationshipSha256: "f".repeat(64),
  };
  assert.throws(
    () => insertRawRelationship(db, hashDrift),
    /malformed/i,
  );

  const valid = createRunRelationship({
    parentRunId: C,
    childRunId: D,
    relation: "variant-of",
  });
  assert.throws(
    () => insertRawRelationship(db, valid, { parentRunId: E }),
    /cross-linked/i,
  );
});

test("durable existing edges reject transitive mixed-kind cycles and parent replacement", () => {
  const db = cockpitDb();
  for (const id of [C, D, E, F, G]) {
    if (!db.prepare("SELECT 1 FROM cockpit_jobs WHERE id = ?").get(id)) seedRun(db, id);
  }
  const cToD = createRunRelationship({
    parentRunId: C,
    childRunId: D,
    relation: "member-of",
  });
  const dToE = createRunRelationship({
    parentRunId: D,
    childRunId: E,
    relation: "retry-of",
  });
  appendRunRelationship(cToD);
  appendRunRelationship(dToE);

  const eToC = createRunRelationship({
    parentRunId: E,
    childRunId: C,
    relation: "variant-of",
  });
  assert.throws(
    () => appendRunRelationship(eToC),
    /durable lineage graph/i,
  );
  assert.throws(
    () => insertRawRelationship(db, eToC),
    /lineage cycle/i,
  );

  const fToG = createRunRelationship({
    parentRunId: F,
    childRunId: G,
    relation: "member-of",
  });
  appendRunRelationship(fToG);
  const eToG = createRunRelationship({
    parentRunId: E,
    childRunId: G,
    relation: "member-of",
  });
  assert.throws(
    () => appendRunRelationship(eToG),
    /durable lineage graph/i,
  );
  assert.throws(
    () => insertRawRelationship(db, eToG),
    /replacement rejected/i,
  );
});

test("Run Relationship rows and referenced Run identities are immutable", () => {
  const db = cockpitDb();
  for (const id of [E, F]) {
    if (!db.prepare("SELECT 1 FROM cockpit_jobs WHERE id = ?").get(id)) seedRun(db, id);
  }
  const relationship = createRunRelationship({
    parentRunId: F,
    childRunId: E,
    relation: "variant-of",
  });
  appendRunRelationship(relationship);

  assert.throws(
    () => db.prepare(
      "UPDATE run_relationships SET relation = 'retry-of' WHERE relationship_sha256 = ?",
    ).run(relationship.relationshipSha256),
    /immutable/i,
  );
  assert.throws(
    () => db.prepare(
      "DELETE FROM run_relationships WHERE relationship_sha256 = ?",
    ).run(relationship.relationshipSha256),
    /immutable/i,
  );
  assert.throws(
    () => db.prepare(
      `INSERT OR REPLACE INTO run_relationships (
         schema_version, relationship_sha256, parent_run_id,
         child_run_id, relation, relationship_json
       ) SELECT schema_version, relationship_sha256, parent_run_id,
                child_run_id, relation, relationship_json
           FROM run_relationships WHERE relationship_sha256 = ?`,
    ).run(relationship.relationshipSha256),
    /replacement rejected/i,
  );
  assert.throws(
    () => db.prepare("DELETE FROM cockpit_jobs WHERE id = ?").run(F),
    /Run Relationship evidence is immutable/i,
  );
});

test("pure relationship projections neither create nor migrate a missing relationship schema", () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "run-relationship-read-"));
  sandboxes.push(sandbox);
  const dbPath = path.join(sandbox, "cockpit.db");
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE legacy_sentinel (value TEXT NOT NULL);");
  db.prepare("INSERT INTO legacy_sentinel (value) VALUES ('preserve')").run();
  db.close();

  const read = spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--disable-warning=ExperimentalWarning",
      "--conditions=react-server",
      "--import",
      "./tests/setup.mjs",
      "--input-type=module",
      "--eval",
      `const store = await import('@/lib/receipts/run-relationship-store');
       if (store.readRunRelationship('${"a".repeat(64)}') !== null) process.exit(2);
       if (store.listRunRelationshipsForRun('${A}').length !== 0) process.exit(3);`,
    ],
    {
      cwd: process.cwd(),
      env: { ...process.env, COCKPIT_DB_PATH: dbPath },
      encoding: "utf8",
    },
  );
  assert.equal(read.status, 0, read.stderr || read.stdout);

  const verify = new DatabaseSync(dbPath, { readOnly: true });
  assert.equal(
    verify.prepare(
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'run_relationships'",
    ).get().count,
    0,
  );
  assert.equal(
    verify.prepare("SELECT value FROM legacy_sentinel").get().value,
    "preserve",
  );
  verify.close();
});

test("current schema preserves 2026071505 lineage without rewriting legacy Runs or Phase 10 qualification schema", () => {
  // A cached connection with missing legacy lineage tables must migrate without
  // rewriting old Runs or qualification tables, regardless of later revisions.
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "run-relationship-migrate-"));
  sandboxes.push(sandbox);
  const dbPath = path.join(sandbox, "cockpit.db");

  const initialized = openCockpitInChild(dbPath);
  assert.equal(initialized.status, 0, initialized.stderr || initialized.stdout);
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;");
  db.exec("CREATE TABLE legacy_phase10_evidence (id TEXT PRIMARY KEY, bytes TEXT NOT NULL);");
  db.prepare(
    "INSERT INTO legacy_phase10_evidence (id, bytes) VALUES ('existing', 'unchanged')",
  ).run();
  seedRun(db, "88888888-8888-4888-8888-888888888888");
  const legacyRun = db.prepare(
    "SELECT * FROM cockpit_jobs WHERE id = '88888888-8888-4888-8888-888888888888'",
  ).get();
  const qualificationIdentity = db.prepare(
    "SELECT rootpage, sql FROM sqlite_master WHERE type = 'table' AND name = 'recipe_qualification_records'",
  ).get();
  for (const trigger of [
    "run_relationships_reject_run_id_update",
    "run_relationships_reject_run_delete",
    "run_relationships_reject_run_replacement",
  ]) db.exec(`DROP TRIGGER ${trigger};`);
  db.exec("DROP TABLE run_relationships;");
  db.close();

  const legacyRevision = 2026092901;
  const migrated = openCockpitInChild(dbPath, legacyRevision);
  assert.equal(migrated.status, 0, migrated.stderr || migrated.stdout);
  const { revision } = JSON.parse(migrated.stdout);
  assert.ok(Number.isSafeInteger(revision) && revision > legacyRevision,
    "the cached connection must advance beyond its legacy schema revision");
  const verify = new DatabaseSync(dbPath, { readOnly: true });
  assert.deepEqual(
    verify.prepare(
      "SELECT * FROM cockpit_jobs WHERE id = '88888888-8888-4888-8888-888888888888'",
    ).get(),
    legacyRun,
  );
  assert.equal(
    verify.prepare("SELECT bytes FROM legacy_phase10_evidence WHERE id = 'existing'").get().bytes,
    "unchanged",
  );
  assert.deepEqual(
    verify.prepare(
      "SELECT rootpage, sql FROM sqlite_master WHERE type = 'table' AND name = 'recipe_qualification_records'",
    ).get(),
    qualificationIdentity,
  );
  assert.equal(
    verify.prepare(
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'run_relationships'",
    ).get().count,
    1,
  );
  assert.equal(
    verify.prepare(
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'run_relationships_%'",
    ).get().count,
    9,
  );
  assert.deepEqual(verify.prepare("PRAGMA foreign_key_check").all(), []);
  verify.close();

  const replay = openCockpitInChild(dbPath);
  assert.equal(replay.status, 0, replay.stderr || replay.stdout);
  const replayed = new DatabaseSync(dbPath, { readOnly: true });
  assert.deepEqual(
    replayed.prepare(
      "SELECT * FROM cockpit_jobs WHERE id = '88888888-8888-4888-8888-888888888888'",
    ).get(),
    legacyRun,
  );
  assert.deepEqual(
    replayed.prepare(
      "SELECT rootpage, sql FROM sqlite_master WHERE type = 'table' AND name = 'recipe_qualification_records'",
    ).get(),
    qualificationIdentity,
  );
  replayed.close();
});
