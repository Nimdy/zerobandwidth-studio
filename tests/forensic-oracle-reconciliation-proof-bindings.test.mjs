import test from 'node:test';
import assert from 'node:assert/strict';
import { forensicByteHash } from '@/lib/forensics/canonical';
import { verifyOracleCapturedValue, verifyOracleScientificInventory, verifyOracleOriginalControlPlanePins, verifyOracleFailureInterval, OracleEvidenceUnavailable } from '@/lib/forensics/oracle-reconciliation-verifier';
import { ORACLE_RECONCILIATION_SCOPE } from '@/lib/forensics/oracle-reconciliation-contracts';

test('a valid capture hash cannot authenticate a substituted decoded history or failure claim', () => {
  const original = { conflicts: ['retained retry'], originalException: null }, bytes = Buffer.from(JSON.stringify(original));
  const ref = { namespace: 'oracle-reconciliation-proofs/v1', sha256: forensicByteHash(bytes), byteLength: bytes.length, format: 'json' };
  assert.doesNotThrow(() => verifyOracleCapturedValue(bytes, ref, original));
  assert.throws(() => verifyOracleCapturedValue(bytes, ref, { ...original, conflicts: [] }));
  assert.throws(() => verifyOracleCapturedValue(bytes, ref, { ...original, originalException: { name: 'Error' } }));
  assert.throws(() => verifyOracleCapturedValue(Buffer.from('{}'), ref, original));
});

test('a separate supplement cannot replace or omit the original frozen Cockpit identities', () => {
  const old = [{ path: '/original/reader.ts', sha256: 'a'.repeat(64), byteLength: 20 }];
  assert.doesNotThrow(() => verifyOracleOriginalControlPlanePins(old, old));
  assert.throws(() => verifyOracleOriginalControlPlanePins(old, []));
  assert.throws(() => verifyOracleOriginalControlPlanePins(old, [{ ...old[0], sha256: 'b'.repeat(64) }]));
  assert.throws(() => verifyOracleOriginalControlPlanePins(old, [...old, ...old]));
});

test('internally ordered failure times must also join the retained completion, all adoptions, and failed seal', () => {
  const id = '00000000-0000-4000-8000-000000000001', exit = Date.parse('2026-10-04T00:00:01.000Z') / 1000;
  const rows = Array.from({ length: 46 }, () => ({ attemptId: id, createdAt: '2026-10-04T00:00:02.000Z' }));
  const observation = { computeCompletedAt: '2026-10-04T00:00:01.000Z', lastAdoptionAt: '2026-10-04T00:00:02.000Z', recordedAt: '2026-10-04T00:00:03.000Z' };
  const sealed = '2026-10-04T00:00:04.000Z';
  assert.doesNotThrow(() => verifyOracleFailureInterval(observation, exit, rows, id, sealed));
  assert.throws(() => verifyOracleFailureInterval({ ...observation, computeCompletedAt: '2026-10-04T00:00:00.000Z' }, exit, rows, id, sealed));
  assert.throws(() => verifyOracleFailureInterval({ ...observation, lastAdoptionAt: '2026-10-04T00:00:02.500Z' }, exit, rows, id, sealed));
  assert.throws(() => verifyOracleFailureInterval({ ...observation, recordedAt: '2026-10-04T00:00:05.000Z' }, exit, rows, id, sealed));
  assert.throws(() => verifyOracleFailureInterval(observation, undefined, rows, id, sealed), OracleEvidenceUnavailable);
  assert.throws(() => verifyOracleFailureInterval(observation, exit, rows.slice(1), id, sealed));
});

test('source closure requires every frozen runtime and science member, including duplicate byte aliases', () => {
  const hash = 'a'.repeat(64), inventory = { implementationSha256: ORACLE_RECONCILIATION_SCOPE.implementationSha256,
    files: { 'science.py': { sha256: hash, byteLength: 10 }, 'service.py': { sha256: 'b'.repeat(64), byteLength: 20 } } };
  const freeze = { sourcePins: { 'science.py': hash } };
  const sources = [
    { path: 'original-runtime/science.py', sha256: hash, byteLength: 10 },
    { path: 'original-runtime/service.py', sha256: 'b'.repeat(64), byteLength: 20 },
    { path: 'frozen-science/science.py', sha256: hash, byteLength: 10 },
  ];
  assert.doesNotThrow(() => verifyOracleScientificInventory(freeze, inventory, sources));
  for (let i = 0; i < sources.length; i++) assert.throws(() => verifyOracleScientificInventory(freeze, inventory, sources.filter((_, n) => n !== i)));
  assert.throws(() => verifyOracleScientificInventory(freeze, inventory, [...sources, sources[0]]));
  assert.throws(() => verifyOracleScientificInventory(freeze, inventory, [...sources, { ...sources[0], path: 'unfrozen.py' }]));
});
