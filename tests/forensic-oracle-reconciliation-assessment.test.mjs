import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyOracleReconciliationChecks } from '@/lib/forensics/oracle-reconciliation-assessment';
import { ORACLE_RECONCILIATION_CHECKS } from '@/lib/forensics/oracle-reconciliation-contracts';

test('assessment requires every sealed obligation and never turns an unknown failure into eligibility', () => {
  const checks = ORACLE_RECONCILIATION_CHECKS.map(name => ({ name, status: 'PASS', reason: 'isolated evidence' }));
  assert.equal(classifyOracleReconciliationChecks(checks), 'ELIGIBLE IN PRINCIPLE');
  checks.find(c => c.name === 'failure-boundary').status = 'UNKNOWN';
  assert.equal(classifyOracleReconciliationChecks(checks), 'INSUFFICIENT EVIDENCE');
  checks.find(c => c.name === 'exact-outputs').status = 'FAIL';
  assert.equal(classifyOracleReconciliationChecks(checks), 'NOT ELIGIBLE');
  checks.find(c => c.name === 'no-conflict').status = 'CONFLICT';
  assert.equal(classifyOracleReconciliationChecks(checks), 'CONFLICTED');
  assert.equal(classifyOracleReconciliationChecks([]), 'INSUFFICIENT EVIDENCE');
});
