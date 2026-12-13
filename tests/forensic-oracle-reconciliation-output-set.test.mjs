import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyOracleReconciliationOutputSet, ORACLE_RECONCILIATION_OUTPUTS } from '@/lib/forensics/oracle-reconciliation-assessment';
import { reconciliationEvidenceFixture } from './fixtures/oracle-reconciliation-evidence.mjs';
import { forensicHash } from '@/lib/forensics/canonical';

test('complete failed-receipt output set joins exact identities and bytes without treating shared bytes as duplicate adoption', async () => {
  const f = reconciliationEvidenceFixture(ORACLE_RECONCILIATION_OUTPUTS), before = structuredClone(f.receipt);
  const verified = await verifyOracleReconciliationOutputSet(f, f.readers);
  assert.equal(verified.inventory.length, 46);
  assert.equal(verified.distinctContentHashes, 41);
  assert.deepEqual(f.receipt, before);
  assert.equal(f.receipt.completion, 'failed');
});

for (const [name, mutate] of [
  ['missing raw artifact', f => { f.manifest.outputs.pop(); }],
  ['extra raw artifact', f => { f.manifest.outputs.push({ ...f.manifest.outputs[0], basename: 'foreign.json' }); }],
  ['duplicate basename', f => { f.manifest.outputs[1].basename = f.manifest.outputs[0].basename; }],
  ['foreign artifact ownership', f => { f.derivations[0].experimentId = '00000000-0000-4000-8000-000000009999'; }],
  ['competing adoption', f => { f.derivations.push({ ...f.derivations[0], id: '00000000-0000-4000-8000-000000009999', attemptId: '00000000-0000-4000-8000-000000008888' }); }],
  ['raw-only output without adoption', f => { f.derivations.pop(); }],
  ['corrupt raw bytes', f => { f.readers.readRaw = async () => Buffer.from('corrupt'); }],
  ['corrupt adopted bytes', f => { f.readers.readAdopted = async () => Buffer.from('corrupt'); }],
  ['partial compute', f => { f.manifest.completion = 'partial'; }],
  ['wrong raw execution', f => { f.manifest.attemptId = '00000000-0000-4000-8000-000000009999'; }],
  ['foreign input lineage', f => { f.derivations[0].parents = [f.receipt.outputs[0]]; }],
  ['changed configuration', f => { f.derivations[0].parametersSha256 = 'a'.repeat(64); }],
  ['late adoption', f => { f.derivations[0].createdAt = '2026-10-04T00:00:04.000Z'; }],
  ['duplicate receipt identity', f => {
    f.receipt.outputs[1] = f.receipt.outputs[0];
    const { receiptSha256: _old, ...material } = f.receipt; f.receipt.receiptSha256 = forensicHash(material);
  }],
]) test(`output verification rejects ${name} before it can supply authority`, async () => {
  const f = reconciliationEvidenceFixture(ORACLE_RECONCILIATION_OUTPUTS);
  mutate(f);
  await assert.rejects(verifyOracleReconciliationOutputSet(f, f.readers));
  assert.equal(f.receipt.completion, 'failed');
});
