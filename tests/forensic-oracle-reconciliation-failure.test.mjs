import test from 'node:test';
import assert from 'node:assert/strict';
import { forensicByteHash, forensicHash } from '@/lib/forensics/canonical';
import { assessOracleFailureEvidence } from '@/lib/forensics/oracle-reconciliation-assessment';

test('a reproduced parser rejection is retrospective evidence, not the discarded original exception', () => {
  const oldPayload = Buffer.from('{"initialization":{"method":"oracle-train-ray-first-hit-centers-only/v1"}}');
  const result = assessOracleFailureEvidence({
    originalReason: 'Forensic validation or execution failed; no unverified output was sealed.',
    originalException: null, contemporaneousBoundary: null,
    replay: { payloadSha256: forensicByteHash(oldPayload), oldReaderRejected: true, correctedReaderAccepted: true },
    historicalSourceMapping: null,
  });
  assert.equal(result.status, 'UNKNOWN');
  assert.equal(result.classification, 'RECONSTRUCTED_FAILURE_INCOMPLETE');
  assert.equal(result.originalExceptionPresent, false);
  assert.equal(result.publicationAuthorized, false);
  assert.ok(result.missing.includes('contemporaneous-failure-boundary-or-complete-independent-boundary-proof'));
});

const sha = c => c.repeat(64);
function directEvidence() {
  const source = { buildSha256: sha('a'), writerSha256: sha('b'), originalReaderSha256: sha('c'), correctedReaderSha256: sha('d'), mappingEvidenceSha256: sha('e') };
  const event = {
    schema: 'forensic-consumer-failure-observation/v1',
    attemptId: '00000000-0000-4000-8000-000000000001',
    phase: 'post-compute-consumer', operation: 'history-reader',
    consumerSha256: source.originalReaderSha256, payloadSha256: sha('f'),
    computeCompletedAt: '2026-10-04T00:00:01.000Z',
    lastAdoptionAt: '2026-10-04T00:00:02.000Z', recordedAt: '2026-10-04T00:00:03.000Z',
    exception: { name: 'ForensicError', message: 'Unsupported initializer contract' },
  };
  return { originalReason: 'Validation failed', originalException: event,
    contemporaneousBoundary: null, historicalSourceMapping: source,
    replay: { payloadSha256: sha('f'), oldReaderRejected: true, correctedReaderAccepted: true } };
}

test('direct post-compute failure evidence can satisfy the candidate rule without granting authority', () => {
  const input = directEvidence(), original = structuredClone(input);
  const result = assessOracleFailureEvidence(input);
  assert.equal(result.status, 'PASS');
  assert.equal(result.classification, 'DIRECT_POST_COMPUTE_FAILURE');
  assert.equal(result.publicationAuthorized, false);
  assert.deepEqual(input, original);
  assert.equal(result.evidenceSha256, forensicHash(input));
});

test('a separately retained boundary observation may support reconstruction while the exception stays absent', () => {
  const input = directEvidence(), { exception: _discarded, ...boundary } = input.originalException;
  input.originalException = null;
  input.contemporaneousBoundary = { ...boundary, schema: 'forensic-consumer-boundary-observation/v1' };
  const result = assessOracleFailureEvidence(input);
  assert.equal(result.status, 'PASS');
  assert.equal(result.classification, 'RECONSTRUCTED_BOUNDED_POST_COMPUTE_FAILURE');
  assert.equal(result.originalExceptionPresent, false);
  assert.equal(result.publicationAuthorized, false);
});

for (const [name, mutate] of [
  ['before computation', f => { f.originalException.recordedAt = '2026-10-04T00:00:00.000Z'; }],
  ['during training', f => { f.originalException.phase = 'training'; }],
  ['wrong consumer', f => { f.originalException.consumerSha256 = sha('9'); }],
  ['wrong payload', f => { f.originalException.payloadSha256 = sha('9'); }],
  ['unsupported observation version', f => { f.originalException.schema = 'forensic-consumer-failure-observation/v2'; }],
  ['forged pass flag', f => { f.originalException.verified = true; }],
]) test(`original failure evidence rejects ${name}`, () => {
  const f = directEvidence(); mutate(f);
  assert.equal(assessOracleFailureEvidence(f).status, 'FAIL');
});
