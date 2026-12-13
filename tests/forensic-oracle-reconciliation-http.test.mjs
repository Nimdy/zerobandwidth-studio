import test from 'node:test';
import assert from 'node:assert/strict';
import { POST } from '../app/api/forensics/oracle-execution-reconciliations/route.ts';
import { cockpitDbPath } from '@/lib/server/sqlite';
import { existsSync } from 'node:fs';

const body = { caseId: '44b2922e-0c56-4b26-b0d5-0c3ad09c5d84', originalAttemptId: '719055f2-952f-420a-aca0-29b238cfc834',
  originalReceiptSha256: '65518429f32458e798f55c4fb42e6a3c48752df5541ad59efd158198dcae481d',
  policyId: 'oracle-reconciliation-assessment-only/v1', policySha256: 'a'.repeat(64), idempotencyKey: '00000000-0000-4000-8000-000000000001' };
const request = raw => new Request('http://localhost/api/forensics/oracle-execution-reconciliations', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost' }, body: raw });

test('real publication HTTP boundary rejects the current assessment-only approval before any store is initialized', async () => {
  assert.equal(existsSync(cockpitDbPath()), false);
  const response = await POST(request(JSON.stringify(body)));
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /publication.*not authorized/i);
  assert.equal(existsSync(cockpitDbPath()), false);
});

for (const [name, raw] of [
  ['duplicate key', JSON.stringify(body).replace('{', '{"caseId":"44b2922e-0c56-4b26-b0d5-0c3ad09c5d84",')],
  ['caller-supplied authority', JSON.stringify({ ...body, authority: { completion: 'complete' } })],
  ['arbitrary source path', JSON.stringify({ ...body, path: '/tmp/proof' })],
  ['forged verifier', JSON.stringify({ ...body, verified: true })],
  ['missing subject', JSON.stringify({ policyId: body.policyId })],
  ['oversized body', ' '.repeat(32769)],
]) test(`real publication route refuses ${name} with no data initialization`, async () => {
  const response = await POST(request(raw));
  assert.ok(response.status >= 400 && response.status < 500);
  assert.equal(existsSync(cockpitDbPath()), false);
});

test('real publication route preserves same-origin policy', async () => {
  const foreign = new Request('http://localhost/api/forensics/oracle-execution-reconciliations', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://foreign.invalid' }, body: JSON.stringify(body) });
  assert.equal((await POST(foreign)).status, 403);
  assert.equal(existsSync(cockpitDbPath()), false);
});
