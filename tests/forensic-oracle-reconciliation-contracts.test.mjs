import test from 'node:test';
import assert from 'node:assert/strict';
import { forensicHash } from '@/lib/forensics/canonical';
import { parseOracleControlPlaneSupplement, sealOracleControlPlaneSupplement } from '@/lib/forensics/oracle-reconciliation-contracts';
import { supplementMaterial } from './fixtures/oracle-reconciliation.mjs';

test('assessment supplement has its own identity and cannot grant publication or execution',()=>{
  const material=supplementMaterial(),s=sealOracleControlPlaneSupplement(material);
  assert.equal(s.supplementSha256,forensicHash(material));
  assert.deepEqual(parseOracleControlPlaneSupplement(s),s);
  assert.deepEqual(s.permissions,{assessment:true,isolatedTests:true,publication:false,downstreamExecution:false});
  assert.deepEqual(material,supplementMaterial());
  for(const key of ['publication','downstreamExecution']){
    const bad=structuredClone(material);bad.permissions[key]=true;
    assert.throws(()=>sealOracleControlPlaneSupplement(bad));
  }
});

import * as c from '@/lib/forensics/oracle-reconciliation-contracts';
import { authorityMaterial,uuid,proof } from './fixtures/oracle-reconciliation.mjs';
test('authority preserves failed outcome and semantic identity ignores only new verification observations',()=>{
  const material=authorityMaterial(c),a=c.sealOracleReconciliationAuthority(material);
  assert.equal(a.originalOutcome.receiptCompletion,'failed');
  assert.deepEqual(c.parseOracleReconciliationAuthority(a),a);
  const later=structuredClone(material);later.id=uuid(80);later.createdAt='2026-10-04T04:00:00.000Z';later.verification.runId=uuid(81);later.verification.startedAt=later.createdAt;later.verification.finishedAt=later.createdAt;later.verification.proofCapsule=proof('second-capsule');
  assert.equal(c.semanticOracleReconciliationCandidateSha256(a),c.semanticOracleReconciliationCandidateSha256(c.sealOracleReconciliationAuthority(later)));
  later.verification.inputEvidence=[proof('different-inputs')];
  assert.notEqual(c.semanticOracleReconciliationCandidateSha256(a),c.semanticOracleReconciliationCandidateSha256(c.sealOracleReconciliationAuthority(later)));
  const bad=structuredClone(material);bad.originalOutcome.receiptCompletion='complete';assert.throws(()=>c.sealOracleReconciliationAuthority(bad));
});

test('raw authority JSON refuses duplicate decoded keys rather than overwriting one',()=>{
  assert.deepEqual(c.parseOracleReconciliationJson(Buffer.from('{"a":[1,{"b":true}]}')),{a:[1,{b:true}]});
  for(const raw of ['{"a":1,"a":2}','{"a":1,"\\u0061":2}','{"a":{"x":1,"x":2}}','{"a":1} trailing','1e999','{"x":-0}'])assert.throws(()=>c.parseOracleReconciliationJson(Buffer.from(raw)));
  assert.throws(()=>c.parseOracleReconciliationJson(Buffer.from('{}'),1));
});

test('closed evidence contracts reject forged closure, changed scope, absent checks and invented exception',()=>{
 const base=authorityMaterial(c);
 const mutations=[
  x=>x.subject.executionGenerationId=uuid(99),
  x=>x.subject.freeze.sha256='0'.repeat(64),
  x=>x.subject.extra='unknown',
  x=>x.outputs.inventory.pop(),
  x=>{x.outputs.inventory[1].artifact=x.outputs.inventory[0].artifact;x.outputs.closureSha256=forensicHash(x.outputs.inventory);},
  x=>{x.outputs.inventory[0].attemptId=uuid(99);x.outputs.closureSha256=forensicHash(x.outputs.inventory);},
  x=>{x.outputs.inventory.reverse();x.outputs.closureSha256=forensicHash(x.outputs.inventory);},
  x=>x.verifiedComputation.checkpointArtifacts.state=x.outputs.inventory[45].artifact,
  x=>x.verification.checks[0].status='UNKNOWN',
  x=>x.verification.checks[0].evidence=[],
  x=>x.verification.checks[1].name=x.verification.checks[0].name,
  x=>x.verification.conflictsAfterSha256='0'.repeat(64),
  x=>x.failureCharacterization.originalExceptionPresent=true,
  x=>x.failureCharacterization.originalException=proof('invented'),
  x=>x.continuation.stages.reverse(),
  x=>x.continuation.crossGenerationReuse=true,
  x=>x.approval.publication=true,
  x=>x.policy.assessmentOnly=false,
  x=>x.limitations=[],
 ];
 for(const mutate of mutations){const bad=structuredClone(base);mutate(bad);assert.throws(()=>c.sealOracleReconciliationAuthority(bad));}
 const aliased=structuredClone(base);aliased.outputs.inventory[30].artifact={...aliased.outputs.inventory[30].artifact,sha256:aliased.outputs.inventory[29].artifact.sha256,objectKey:aliased.outputs.inventory[29].artifact.objectKey};aliased.outputs.closureSha256=forensicHash(aliased.outputs.inventory);assert.doesNotThrow(()=>c.sealOracleReconciliationAuthority(aliased));
 const s=supplementMaterial();s.sourceChanges[0].path='/forensics-server/science.py';assert.throws(()=>c.sealOracleControlPlaneSupplement(s));
 const a=c.sealOracleReconciliationAuthority(base);const tampered=structuredClone(a);tampered.createdAt='2026-10-04T04:00:00.000Z';assert.throws(()=>c.parseOracleReconciliationAuthority(tampered));
});

test('disqualification is separately sealed and terminal disposition cannot rewrite authority',()=>{
 const a=c.sealOracleReconciliationAuthority(authorityMaterial(c)),before=structuredClone(a);
 const record=c.sealOracleReconciliationDisqualification({schema:'forensic-oracle-reconciliation-disqualification/v1',id:uuid(95),caseId:a.subject.caseId,createdAt:a.createdAt,authority:{id:a.id,sha256:a.authoritySha256},reason:'New conflicting stage observed.',evidence:[proof('conflict')]});
 assert.deepEqual(c.parseOracleReconciliationDisqualification(record),record);assert.deepEqual(a,before);
 assert.throws(()=>c.parseOracleReconciliationDisqualification({...record,reactivate:true}));
});
