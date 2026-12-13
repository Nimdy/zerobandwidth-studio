import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { cockpitDb, cockpitDbPath } from '@/lib/server/sqlite';
import { canonicalForensicJson, forensicHash } from '@/lib/forensics/canonical';
import { createForensicCase, listCaseAudit } from '@/lib/forensics/store';
import { buildGeneratorSpatialDataset, sealGeneratorCameraAdmission, sealGeneratorSpatialDataset } from '@/lib/forensics/generator-camera-contracts';
import { commitGeneratorCameraAdmission, findGeneratorCameraAdmission, readGeneratorCameraAdmission, readGeneratorSpatialDataset } from '@/lib/forensics/generator-camera-store';
import { admissionMaterial } from './fixtures/generator-camera.mjs';
import { admitForensicExperiment } from '@/lib/forensics/execution-server';
import { spatialDefaultParameters } from '@/lib/forensics/spatial-parameters';
import { SPATIAL_REPEATABILITY_ID, SPATIAL_REPEATABILITY_POLICY, spatialQualificationHash } from '@/lib/forensics/spatial-repeatability';
import { INDEX_CANONICAL_VERSION } from '@/lib/forensics/index-canonical';

function fixture(caseId = createForensicCase({ title: 'Isolated generator-camera storage fixture' }).id) {
  const admission = sealGeneratorCameraAdmission(admissionMaterial({ caseId, id: randomUUID(), datasetId: randomUUID() }));
  return { admission, dataset: buildGeneratorSpatialDataset(admission) };
}
function reseal(admission, changes) {
  const { admissionSha256: _seal, ...material } = admission;
  return sealGeneratorCameraAdmission({ ...material, ...changes });
}
function insert(table, value, columns = {}) {
  cockpitDb().prepare(`INSERT INTO ${table}(id,case_id,created_at,payload_json,payload_sha256) VALUES(?,?,?,?,?)`).run(
    columns.id ?? value.id, columns.caseId ?? value.caseId, columns.createdAt ?? value.createdAt,
    canonicalForensicJson(value), columns.digest ?? forensicHash(value));
}
function count(table, caseId) { return cockpitDb().prepare(`SELECT count(*) AS n FROM ${table} WHERE case_id=?`).get(caseId).n; }

test('camera GET projections leave an absent database absent', () => {
  assert.equal(existsSync(cockpitDbPath()), false);
  assert.equal(readGeneratorCameraAdmission(randomUUID()), null);
  assert.equal(readGeneratorSpatialDataset(randomUUID()), null);
  assert.equal(findGeneratorCameraAdmission(randomUUID(), 'a'.repeat(64)), null);
  assert.equal(existsSync(cockpitDbPath()), false);
});

test('cached schema adds camera tables without rewriting historical records; old reads do not migrate', () => {
  const c = createForensicCase({ title: 'Historical case before camera tables' }), db = cockpitDb();
  const before = db.prepare('SELECT * FROM forensic_cases WHERE id=?').get(c.id);
  db.exec('DROP TABLE forensic_camera_datasets; DROP TABLE forensic_camera_admissions;');
  assert.equal(readGeneratorCameraAdmission(randomUUID()), null);
  assert.equal(findGeneratorCameraAdmission(c.id, 'a'.repeat(64)), null);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('forensic_camera_admissions','forensic_camera_datasets')").get().n, 0);
  globalThis.__zerobandwidthCockpitSqliteSchemaRevision = 2026093008;
  cockpitDb();
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('forensic_camera_admissions','forensic_camera_datasets')").get().n, 2);
  assert.deepEqual(db.prepare('SELECT * FROM forensic_cases WHERE id=?').get(c.id), before);
});

test('admission, exact normalized dataset and audit event commit once and replay the same identity', () => {
  const f = fixture(), first = commitGeneratorCameraAdmission(f.admission, f.dataset);
  assert.deepEqual(first, { ...f, replayed: false });
  assert.deepEqual(readGeneratorCameraAdmission(f.admission.id), f.admission);
  assert.deepEqual(readGeneratorSpatialDataset(f.dataset.id), f.dataset);
  assert.deepEqual(findGeneratorCameraAdmission(f.admission.caseId, f.admission.requestSha256), f.admission);
  assert.deepEqual(commitGeneratorCameraAdmission(f.admission, f.dataset), { ...f, replayed: true });
  const fresh = reseal(f.admission, { id: randomUUID(), datasetId: randomUUID(), createdAt: '2026-10-03T03:00:00.000Z' });
  assert.deepEqual(commitGeneratorCameraAdmission(fresh, buildGeneratorSpatialDataset(fresh)), { ...f, replayed: true });
  const audit = listCaseAudit(f.admission.caseId).filter(e => e.kind === 'camera-admitted');
  assert.equal(audit.length, 1);
  assert.deepEqual(audit[0].details, { authorityType: 'GENERATOR_GROUND_TRUTH', admissionSha256: f.admission.admissionSha256,
    datasetId: f.dataset.id, datasetSha256: f.dataset.datasetSha256, requestSha256: f.admission.requestSha256 });
  assert.equal(count('forensic_camera_admissions', f.admission.caseId), 1);
  assert.equal(count('forensic_camera_datasets', f.admission.caseId), 1);
});

test('same-ID and same-request changed material refuse rather than replacing original authority', () => {
  const f = fixture(); commitGeneratorCameraAdmission(f.admission, f.dataset);
  for (const changes of [{ rendererSha256: 'e'.repeat(64) }, { id: randomUUID(), datasetId: randomUUID(), rendererSha256: 'e'.repeat(64) }]) {
    const changed = reseal(f.admission, changes);
    assert.throws(() => commitGeneratorCameraAdmission(changed, buildGeneratorSpatialDataset(changed)), /different content/);
  }
  assert.deepEqual(readGeneratorCameraAdmission(f.admission.id), f.admission);
  assert.deepEqual(readGeneratorSpatialDataset(f.dataset.id), f.dataset);
  assert.equal(listCaseAudit(f.admission.caseId).filter(e => e.kind === 'camera-admitted').length, 1);
});

test('commit requires an existing case and exact admission-dataset join', () => {
  const missing = fixture(randomUUID());
  assert.throws(() => commitGeneratorCameraAdmission(missing.admission, missing.dataset), /case not found/);
  const f = fixture(), other = createForensicCase({ title: 'Other camera case' });
  const { datasetSha256: _seal, ...material } = f.dataset;
  const crossCase = sealGeneratorSpatialDataset({ ...material, caseId: other.id });
  assert.throws(() => commitGeneratorCameraAdmission(f.admission, crossCase), /exact projection/);
  assert.equal(count('forensic_camera_admissions', f.admission.caseId), 0);
  assert.equal(count('forensic_camera_datasets', f.admission.caseId), 0);
});

test('actual SQL guards block update, delete and replace with recursive triggers disabled', () => {
  const f = fixture(); commitGeneratorCameraAdmission(f.admission, f.dataset); const db = cockpitDb();
  db.exec('PRAGMA recursive_triggers=OFF;');
  try {
    for (const [table, value] of [['forensic_camera_admissions', f.admission], ['forensic_camera_datasets', f.dataset]]) {
      assert.throws(() => db.prepare(`UPDATE ${table} SET payload_sha256=? WHERE id=?`).run('f'.repeat(64), value.id), /immutable/);
      assert.throws(() => db.prepare(`DELETE FROM ${table} WHERE id=?`).run(value.id), /append-only/);
      assert.throws(() => db.prepare(`INSERT OR REPLACE INTO ${table} SELECT * FROM ${table} WHERE id=?`).run(value.id), /replacement refused/);
    }
    const fresh = reseal(f.admission, { id: randomUUID(), datasetId: randomUUID() });
    const sql = 'INSERT OR REPLACE INTO forensic_camera_admissions(id,case_id,created_at,payload_json,payload_sha256) VALUES(?,?,?,?,?)';
    const args = [fresh.id, fresh.caseId, fresh.createdAt, canonicalForensicJson(fresh), forensicHash(fresh)];
    assert.throws(() => db.prepare(sql).run(...args), /replacement refused/);
    // Mutation proof: without the collision guard, SQLite's implicit REPLACE
    // deletion bypasses DELETE triggers when recursive_triggers is OFF.
    db.exec('SAVEPOINT demonstrate_camera_replace_guard; DROP TRIGGER forensic_camera_admissions_no_identity_replace;');
    try { db.prepare(sql).run(...args); assert.equal(db.prepare('SELECT id FROM forensic_camera_admissions WHERE case_id=?').get(f.admission.caseId).id, fresh.id); }
    finally { db.exec('ROLLBACK TO SAVEPOINT demonstrate_camera_replace_guard; RELEASE SAVEPOINT demonstrate_camera_replace_guard;'); }
    assert.deepEqual(readGeneratorCameraAdmission(f.admission.id), f.admission);
  } finally { db.exec('PRAGMA recursive_triggers=ON;'); }
});

test('SQL insertion checks parsed seals, digest columns, case identity and timestamp', () => {
  const f = fixture();
  assert.throws(() => insert('forensic_camera_admissions', f.admission, { digest: 'a'.repeat(64) }), /invalid forensic record/);
  assert.throws(() => insert('forensic_camera_admissions', f.admission, { id: randomUUID() }), /invalid forensic record/);
  assert.throws(() => insert('forensic_camera_admissions', f.admission, { createdAt: '2026-01-01T00:00:00.000Z' }), /existing case/);
  assert.throws(() => insert('forensic_camera_admissions', { ...f.admission, authorityType: 'IMPORTED_EXTERNAL' }), /invalid forensic record/);
  assert.equal(count('forensic_camera_admissions', f.admission.caseId), 0);
});

test('SQL dataset insertion rejects an orphan and changed camera-admission projection', () => {
  const f = fixture();
  assert.throws(() => insert('forensic_camera_datasets', f.dataset), /differs from its admission/);
  insert('forensic_camera_admissions', f.admission);
  assert.throws(() => readGeneratorCameraAdmission(f.admission.id), /no committed dataset/);
  const { datasetSha256: _seal, ...material } = f.dataset;
  const changed = sealGeneratorSpatialDataset({ ...material, limitations: [...material.limitations, 'Changed metadata'] });
  assert.throws(() => insert('forensic_camera_datasets', changed), /differs from its admission/);
  insert('forensic_camera_datasets', f.dataset);
  assert.deepEqual(readGeneratorSpatialDataset(f.dataset.id), f.dataset);
});

test('audit-write failure rolls back both new records and permits one later successful commit', () => {
  const f = fixture(), db = cockpitDb();
  db.exec("CREATE TRIGGER test_camera_audit_failure BEFORE INSERT ON forensic_audit WHEN json_extract(NEW.payload_json,'$.kind')='camera-admitted' BEGIN SELECT RAISE(ABORT,'injected camera audit failure'); END;");
  try { assert.throws(() => commitGeneratorCameraAdmission(f.admission, f.dataset), /injected camera audit failure/); }
  finally { db.exec('DROP TRIGGER test_camera_audit_failure;'); }
  assert.equal(count('forensic_camera_admissions', f.admission.caseId), 0);
  assert.equal(count('forensic_camera_datasets', f.admission.caseId), 0);
  assert.equal(listCaseAudit(f.admission.caseId).filter(e => e.kind === 'camera-admitted').length, 0);
  assert.equal(commitGeneratorCameraAdmission(f.admission, f.dataset).replayed, false);
});

test('readers reject persisted hash corruption even after a writer bypasses the SQL update guard', () => {
  const f = fixture(); commitGeneratorCameraAdmission(f.admission, f.dataset); const db = cockpitDb();
  for (const [table, value] of [['forensic_camera_admissions', f.admission], ['forensic_camera_datasets', f.dataset]]) {
    const trigger = db.prepare('SELECT sql FROM sqlite_master WHERE type=? AND name=?').get('trigger', `${table}_no_update`).sql;
    db.exec(`DROP TRIGGER ${table}_no_update;`);
    try {
      db.prepare(`UPDATE ${table} SET payload_sha256=? WHERE id=?`).run('0'.repeat(64), value.id);
      assert.throws(() => readGeneratorCameraAdmission(f.admission.id), /integrity failed/);
      assert.throws(() => readGeneratorSpatialDataset(f.dataset.id), /integrity failed/);
      assert.throws(() => findGeneratorCameraAdmission(f.admission.caseId, f.admission.requestSha256), /integrity failed/);
    } finally {
      db.prepare(`UPDATE ${table} SET payload_sha256=? WHERE id=?`).run(forensicHash(value), value.id);
      db.exec(trigger);
    }
  }
});

test('real training admission refuses generator metadata IDs before any execution or queue write', async () => {
  const f = fixture(); commitGeneratorCameraAdmission(f.admission, f.dataset); const db = cockpitDb();
  const tables = ['cockpit_jobs', 'forensic_experiments', 'forensic_attempts', 'forensic_admissions', 'forensic_audit'];
  const counts = () => Object.fromEntries(tables.map(table => [table, db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n]));
  const before = counts(); let registryCalls = 0, identityCalls = 0, wakes = 0;
  // A syntactically valid prospective binding reaches the actual receipt
  // boundary instead of stopping at the separate qualification-required guard.
  const qualification = { schema: 'forensic-spatial-qualification-binding/v1', policyId: SPATIAL_REPEATABILITY_ID,
    policySha256: spatialQualificationHash(SPATIAL_REPEATABILITY_POLICY), freezeEventId: randomUUID(), planSha256: 'b'.repeat(64),
    planEventId: randomUUID(), campaignId: randomUUID(), repeatIndex: 0, repeatCount: 3, canonicalizationVersion: INDEX_CANONICAL_VERSION };
  for (const id of [f.admission.id, f.dataset.id]) {
    await assert.rejects(admitForensicExperiment({ caseId: f.admission.caseId, analyzerId: 'gaussian-train', sourceReceiptIds: [id],
      parameters: spatialDefaultParameters('gaussian-train'), qualification, idempotencyKey: randomUUID() }, {
      registry: async () => { registryCalls++; throw Error('metadata must fail before registry execution lookup'); },
      identity: async () => { identityCalls++; throw Error('metadata must fail before acquisition identity'); },
      wake: () => { wakes++; },
    }), /Select a completed spatial-dataset receipt in this case/);
    assert.deepEqual(counts(), before);
  }
  assert.deepEqual({ registryCalls, identityCalls, wakes }, { registryCalls: 0, identityCalls: 0, wakes: 0 });
  assert.deepEqual(readGeneratorCameraAdmission(f.admission.id), f.admission);
  assert.deepEqual(readGeneratorSpatialDataset(f.dataset.id), f.dataset);
});
