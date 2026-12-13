import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { cockpitDb } from '@/lib/server/sqlite';
import { forensicHash, canonicalForensicJson } from '@/lib/forensics/canonical';
import { forensicAnalyzerResources } from '@/lib/forensics/analyzer-registry';
import * as store from '@/lib/forensics/store';

async function running(gpu = true) {
  const c = store.createForensicCase({ title: 'Isolated attempt transition fixture' });
  const identity = { fixture: true };
  const e = await store.acquireEvidence({ caseId: c.id, originalFilename: 'opaque', declaredMime: null, sourceMethod: 'upload', buildSha: forensicHash(identity), buildIdentity: identity, hostQualification: {} }, (async function* () { yield Buffer.from(randomUUID()); })());
  const now = new Date().toISOString();
  const analyzer = { id: gpu ? 'spatial-runtime-probe' : 'fixture-observer', version: '1', implementationSha256: 'a'.repeat(64), environmentSha256: 'b'.repeat(64) };
  const material = { schema: gpu ? 'forensic-experiment/v2' : 'forensic-experiment/v1', id: randomUUID(), caseId: c.id, inputs: [{ evidenceId: e.id, artifact: e.original, role: 'source', ordinal: 0 }], analyzer, parameters: {}, parametersSha256: forensicHash({}), resources: gpu ? forensicAnalyzerResources(analyzer.id) : { gpu: false, ramBytes: 1024 ** 3, scratchBytes: 1024 ** 2, threads: 1, timeoutSeconds: 30 }, createdAt: now };
  const spec = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) });
  const attempt = store.createExperimentAttempt({ schema: 'forensic-attempt/v1', id: randomUUID(), experimentId: spec.id, caseId: c.id, jobId: randomUUID(), status: 'queued', createdAt: now, updatedAt: now, details: {} });
  store.transitionAttempt(attempt.id, 'queued', 'running', {});
  return { spec, attempt: store.getAttempt(attempt.id) };
}
function directUpdate(attempt, status, details) {
  const changed = { ...attempt, status, details, updatedAt: new Date().toISOString() };
  cockpitDb().prepare('UPDATE forensic_attempts SET payload_json=?, payload_sha256=? WHERE id=?').run(canonicalForensicJson(changed), forensicHash(changed), attempt.id);
}

test('direct SQL admits only the exact GPU runtime refusal and preserves terminal immutability', async () => {
  const gpu = await running(), cpu = await running(false);
  for (const details of [{}, { guardianRefusal: 'host-memory' }, { guardianRefusal: 'gpu-memory-refused-extra' }]) {
    assert.throws(() => directUpdate(gpu.attempt, 'refused', details), /invalid forensic attempt transition/);
  }
  assert.throws(() => directUpdate(cpu.attempt, 'refused', { guardianRefusal: 'gpu-memory-refused' }), /invalid forensic attempt transition/);
  directUpdate(gpu.attempt, 'refused', { completion: 'failed', guardianRefusal: 'gpu-memory-refused' });
  assert.equal(store.getAttempt(gpu.attempt.id).status, 'refused');
  assert.throws(() => directUpdate(store.getAttempt(gpu.attempt.id), 'running', {}), /invalid forensic attempt transition/);
  directUpdate(cpu.attempt, 'failed', { reason: 'CPU failure remains allowed' });
  assert.equal(store.getAttempt(cpu.attempt.id).status, 'failed');
});

test('cached pre-GPU schema migrates the trigger without rewriting historical receipts', async () => {
  const old = await running(false), gpu = await running();
  const receipt = await store.sealForensicReceipt({ schema: 'forensic-receipt/v1', id: old.attempt.id, caseId: old.spec.caseId, experimentId: old.spec.id, attemptId: old.attempt.id, specSha256: old.spec.specSha256, inputs: old.spec.inputs.map(i => i.artifact), analyzer: old.spec.analyzer, environmentSha256: old.spec.analyzer.environmentSha256, execution: { fixture: true }, outputs: [], findings: [], limitations: ['Isolated historical fixture'], completion: 'failed', sealedAt: new Date().toISOString() }, undefined, { status: 'failed', details: {} });
  const db = cockpitDb(), before = db.prepare('SELECT * FROM forensic_receipts WHERE id=?').get(receipt.id);
  db.exec("DROP TRIGGER forensic_attempts_transition; CREATE TRIGGER forensic_attempts_transition BEFORE UPDATE ON forensic_attempts WHEN json_extract(OLD.payload_json,'$.status')='running' AND json_extract(NEW.payload_json,'$.status')='refused' BEGIN SELECT RAISE(ABORT,'old runtime refusal guard'); END;");
  assert.throws(() => directUpdate(gpu.attempt, 'refused', { guardianRefusal: 'gpu-memory-refused' }), /old runtime refusal guard/);
  globalThis.__zerobandwidthCockpitSqliteSchemaRevision = 2026093007;
  cockpitDb();
  directUpdate(gpu.attempt, 'refused', { completion: 'failed', guardianRefusal: 'gpu-memory-refused' });
  assert.deepEqual(db.prepare('SELECT * FROM forensic_receipts WHERE id=?').get(receipt.id), before);
  assert.deepEqual(store.getForensicReceipt(receipt.id), receipt);
  assert.throws(() => directUpdate(store.getAttempt(gpu.attempt.id), 'succeeded', {}), /invalid forensic attempt transition/);
});
