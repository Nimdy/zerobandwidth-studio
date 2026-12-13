/**
 * SCHEMA REVISION 2026120201: the additive hybrid post-quantum recipient table (riemann_pq_recipients), approved by the
 * owner 2026-12-03. Isolated database (tests/setup.mjs) and the sandbox's identity registry.
 *
 * Held here:
 *  - a FRESH database has the table, its three triggers and its index at revision 2026120201, empty;
 *  - an EXISTING database built at the previous revision (2026120106), holding rows in riemann_recipients, the archive
 *    tables (specs, artifacts including a .zre.age, runs, attempts, admissions, events, request keys) and identity
 *    records in the registry, migrates with EVERY pre-existing row byte-identical — compared table by table with a
 *    content digest of every table in the database before and after — every pre-existing schema object unchanged,
 *    the identity files unchanged, and the new table present and empty.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const { cockpitDb } = await import("@/lib/server/sqlite");
const store = await import("@/lib/riemann/store-server");
const jobs = await import("@/lib/projects/gpu-job-store");
const identities = await import("@/lib/riemann/crypto/identities-server");
const { recipientFingerprint, recipientFromPublicKey } = await import("@/lib/riemann/crypto/recipients");

const NEW_OBJECTS = [
  ["table", "riemann_pq_recipients"], ["trigger", "riemann_pq_recipients_insert_guard"], ["trigger", "riemann_pq_recipients_guard"],
  ["trigger", "riemann_pq_recipients_no_delete"], ["index", "idx_riemann_pq_recipients_created"],
];
const sha = (text) => createHash("sha256").update(text).digest("hex");
const schemaObjects = () => cockpitDb().prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all().map((o) => ({ ...o }));
const tables = () => cockpitDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
/** Every row of a table, in rowid order (or the whole row as order for WITHOUT ROWID tables), as canonical JSON. */
function tableDigest(name) {
  let rows;
  try { rows = cockpitDb().prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all(); }
  catch { rows = cockpitDb().prepare(`SELECT * FROM "${name}"`).all().map((r) => ({ ...r })).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)); }
  const text = JSON.stringify(rows.map((row) => Object.entries(row).map(([k, v]) => [k, typeof v === "bigint" ? `${v}n` : v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v])));
  return { rows: rows.length, sha256: sha(text) };
}
const allDigests = () => Object.fromEntries(tables().map((name) => [name, tableDigest(name)]));
function identityFiles() {
  const root = process.env.RIEMANN_IDENTITY_ROOT;
  let names = [];
  try { names = readdirSync(root).sort(); } catch { names = []; }
  return Object.fromEntries(names.map((name) => [name, sha(readFileSync(path.join(root, name)))]));
}

test("a fresh database has riemann_pq_recipients, its triggers and index, at revision 2026120201, empty", () => {
  const objects = schemaObjects();
  for (const [type, name] of NEW_OBJECTS) assert.ok(objects.some((o) => o.type === type && o.name === name), `${type} ${name}`);
  assert.equal(globalThis.__zerobandwidthCockpitSqliteSchemaRevision, 2026120201);
  assert.equal(cockpitDb().prepare("SELECT COUNT(*) AS n FROM riemann_pq_recipients").get().n, 0);
});

function spec() {
  return {
    schema: "riemann-run-spec/v1", operation: "pack",
    input: { artifactId: randomUUID(), sha256: "a".repeat(64), byteLength: "3", kind: "opaque-source", owner: "riemann" },
    datasetRevisionId: null, experimentRevisionId: null,
    codec: { codecId: "raw/v1", level: null, chunkRawBytes: "4194304", transformId: "identity/v1" },
    envelope: { profileId: "age-x25519/v1", recipientIds: [randomUUID()] }, decryptionIdentityId: randomUUID(),
    budget: { profileId: "baseline-cpu/v1", maxExpandedBytes: "4294967296", maxRssBytes: "536870912", maxScratchBytes: "1049000", maxElapsedSeconds: 1800, threads: 4 },
    providers: [], executionClass: "cpu", implementationCommit: randomUUID(), implementationTreeSha: "unrecorded", sourceManifestSha256: "b".repeat(64),
  };
}

test("an existing database at revision 2026120106 migrates with every pre-existing row byte-identical, table by table, and the new table empty", async () => {
  const db = cockpitDb();
  // Rebuild the previous revision's schema: the new table (and with it its triggers and index) removed. The
  // connection's revision is set back to 2026120106 only once the old rows are in, so nothing migrates early.
  db.exec("DROP TABLE IF EXISTS riemann_pq_recipients");
  assert.ok(!tables().includes("riemann_pq_recipients"));

  // Rows a 2026120106 installation holds: public recipients (one retired), archive records (spec, artifacts, a run
  // with its job, attempt, admission and events) and identity records in the registry.
  const at = new Date().toISOString();
  for (let i = 0; i < 3; i += 1) {
    const recipient = recipientFromPublicKey(Uint8Array.from({ length: 32 }, (_, j) => (i * 37 + j) & 0xff));
    db.prepare("INSERT INTO riemann_recipients (id, recipient, fingerprint, label, retired_at, revision, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, 0, ?, ?)")
      .run(randomUUID(), recipient, recipientFingerprint(recipient), `existing ${i}`, at, at);
  }
  const retiring = db.prepare("SELECT id FROM riemann_recipients ORDER BY created_at, id LIMIT 1").get().id;
  db.prepare("UPDATE riemann_recipients SET retired_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(at, at, retiring);
  const source = store.insertArtifact({ sha256: "c".repeat(64), byteLength: 3n, kind: "opaque-source", locator: "objects/cc/source" });
  store.insertArtifact({ sha256: "d".repeat(64), byteLength: 2346n, kind: "zre-age", locator: "objects/dd/archive", parents: [source.artifactId] });
  store.insertArtifact({ sha256: "e".repeat(64), byteLength: 887n, kind: "zre", locator: "objects/ee/container", parents: [source.artifactId] });
  store.riemannWrite(() => {
    const record = store.ensureSpec(spec());
    const runId = randomUUID(), attemptId = randomUUID(), jobId = randomUUID();
    jobs.createRiemannTaskJob({ id: jobId, runId, attemptId, specSha256: record.sha256, initialize: () => store.insertAdmittedRun({
      runId, jobId, attemptId, specId: record.id, operation: "pack", totalBytes: 3, scope: "test", idempotencyKey: `migration-${randomUUID()}`, requestSha256: "f".repeat(64),
    }) });
  });
  await identities.createSyntheticIdentityForTests({ label: "existing classical identity" });

  const before = allDigests();
  const objectsBefore = schemaObjects();
  const identitiesBefore = identityFiles();
  assert.ok(before.riemann_recipients.rows >= 3 && before.riemann_artifacts.rows >= 3 && before.riemann_runs.rows >= 1 && before.riemann_specs.rows >= 1);
  assert.ok(Object.keys(identitiesBefore).length >= 2, "an identity's key and record files");

  assert.ok(!tables().includes("riemann_pq_recipients"), "the database is at the previous revision's schema");
  // A connection at the previous revision: its next use migrates to 2026120201.
  globalThis.__zerobandwidthCockpitSqliteSchemaRevision = 2026120106;
  cockpitDb();
  assert.equal(globalThis.__zerobandwidthCockpitSqliteSchemaRevision, 2026120201);
  const after = allDigests();
  for (const [name, digest] of Object.entries(before)) assert.deepEqual(after[name], digest, `${name}: every pre-existing row byte-identical`);
  assert.deepEqual(Object.keys(after).filter((name) => !(name in before)), ["riemann_pq_recipients"], "the only new table");
  assert.equal(after.riemann_pq_recipients.rows, 0, "the new table is empty");
  const objectsAfter = schemaObjects();
  for (const o of objectsBefore) assert.ok(objectsAfter.some((n) => n.type === o.type && n.name === o.name && n.sql === o.sql), `${o.type} ${o.name} unchanged`);
  assert.deepEqual(objectsAfter.filter((o) => !objectsBefore.some((b) => b.type === o.type && b.name === o.name)).map((o) => [o.type, o.name]).sort(), [...NEW_OBJECTS].sort(), "exactly the new objects were added");
  assert.deepEqual(identityFiles(), identitiesBefore, "the identity registry is untouched");
});
