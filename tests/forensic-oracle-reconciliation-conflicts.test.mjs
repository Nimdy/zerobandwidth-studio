import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectOracleReconciliationConflicts } from '@/lib/forensics/oracle-reconciliation-assessment';
import { reconciliationEvidenceFixture } from './fixtures/oracle-reconciliation-evidence.mjs';
import { forensicHash } from '@/lib/forensics/canonical';

test('a cancelled cross-generation retry remains a conflict; O1 is a distinct repeat', () => {
  const { spec, receipt } = reconciliationEvidenceFixture([]);
  const subject = { caseId: spec.caseId, scientificExperimentId: spec.parameters.oracleInit.experimentId,
    originalAttemptId: receipt.attemptId, trainingSpecId: spec.id };
  const attempt = { id: receipt.attemptId, experimentId: spec.id, jobId: '00000000-0000-4000-8000-000000000004' };
  const state = { experiments: [spec], attempts: [attempt], serviceRows: [{ attemptId: receipt.attemptId, request: { parameters: spec.parameters } }], jobs: [{ id: attempt.jobId, resourceId: receipt.attemptId, payload: { experimentId: spec.id, attemptId: receipt.attemptId } }] };
  assert.equal(inspectOracleReconciliationConflicts(subject, state).status, 'PASS');
  const retry = structuredClone(spec); retry.id = '00000000-0000-4000-8000-000000000009';
  retry.parameters.oracleInit.freezeSha256 = 'a'.repeat(64);
  const { specSha256: _old, ...material } = retry;
  retry.parametersSha256 = forensicHash(retry.parameters);
  retry.specSha256 = forensicHash({ ...material, parametersSha256: retry.parametersSha256 });
  state.experiments.push(retry);
  assert.equal(inspectOracleReconciliationConflicts(subject, state).status, 'CONFLICT');
  retry.parameters.oracleInit.repeatIndex = 1;
  assert.equal(inspectOracleReconciliationConflicts(subject, state).status, 'PASS');
});

function conflictFixture(){
 const {spec,receipt}=reconciliationEvidenceFixture([]),subject={caseId:spec.caseId,scientificExperimentId:spec.parameters.oracleInit.experimentId,originalAttemptId:receipt.attemptId,trainingSpecId:spec.id};
 const attempt={id:receipt.attemptId,experimentId:spec.id,jobId:'00000000-0000-4000-8000-000000000004'};
 return{subject,state:{experiments:[spec],attempts:[attempt],serviceRows:[{attemptId:receipt.attemptId,request:{parameters:spec.parameters}}],jobs:[{id:attempt.jobId,resourceId:receipt.attemptId,payload:{experimentId:spec.id,attemptId:receipt.attemptId}}]}};
}
test('malformed oracle binding cannot disappear from conflict inspection',()=>{
 for(const mutate of [
  x=>x.serviceRows[0].request.parameters.oracleInit.repeatIndex='0',
  x=>x.serviceRows[0].request.parameters.oracleInit.extra=true,
  x=>x.serviceRows[0].request.parameters.oracleInit=null,
  x=>x.serviceRows[0].request.parameters.oracleInit.freezeSha256='unknown',
  x=>x.experiments[0].parameters.oracleInit.stage='future',
  x=>x.experiments[0].parameters.oracleInit.arm='oracle-typo',
  x=>x.experiments[0].parameters.oracleInit.checkpoint=1000,
 ]){const f=conflictFixture();mutate(f.state);assert.throws(()=>inspectOracleReconciliationConflicts(f.subject,f.state));}
});
test('duplicate history IDs and malformed collection rows reject before conflict classification',()=>{
 for(const kind of ['experiments','attempts','serviceRows','jobs']){
  const f=conflictFixture();f.state[kind].push(structuredClone(f.state[kind][0]));assert.throws(()=>inspectOracleReconciliationConflicts(f.subject,f.state));
 }
 for(const mutate of [x=>x.jobs=null,x=>x.attempts[0].jobId='not-id',x=>x.serviceRows[0].request=[],x=>x.experiments[0].parameters=[]]){
  const f=conflictFixture();mutate(f.state);assert.throws(()=>inspectOracleReconciliationConflicts(f.subject,f.state));
 }
});


test('a queued or cancelled retry cannot disappear when its captured specification is missing',()=>{
 for(const status of ['queued','cancelled']){
  const {subject,state}=conflictFixture();
  const retry={id:'00000000-0000-4000-8000-000000000011',experimentId:'00000000-0000-4000-8000-000000000012',jobId:'00000000-0000-4000-8000-000000000013',status};
  state.attempts.push(retry);
  state.jobs.push({id:retry.jobId,resourceId:retry.id,status,payload:{experimentId:retry.experimentId,attemptId:retry.id,parameters:structuredClone(state.experiments[0].parameters)}});
  const result=inspectOracleReconciliationConflicts(subject,state);
  assert.equal(result.status,'UNKNOWN');
  assert.ok(result.missing.includes('attempt-spec-not-in-history:'+retry.id));
  assert.ok(result.missing.includes('job-spec-not-in-history:'+retry.jobId));
 }
});

test('missing attempt or job joins remain unknown even when an available spec is another repeat',()=>{
 for(const absent of ['attempt','job']){
  const {subject,state}=conflictFixture(),other=structuredClone(state.experiments[0]);
  other.id='00000000-0000-4000-8000-000000000021';other.parameters.oracleInit.repeatIndex=1;
  state.experiments.push(other);
  const attempt={id:'00000000-0000-4000-8000-000000000022',experimentId:other.id,jobId:'00000000-0000-4000-8000-000000000023'};
  const job={id:attempt.jobId,resourceId:attempt.id,status:'cancelled',payload:{experimentId:other.id,attemptId:attempt.id}};
  if(absent!=='attempt')state.attempts.push(attempt);
  if(absent!=='job')state.jobs.push(job);
  const result=inspectOracleReconciliationConflicts(subject,state);
  assert.equal(result.status,'UNKNOWN');
  assert.ok(result.missing.includes(absent==='attempt'?'job-attempt-not-in-history:'+job.id:'attempt-job-not-in-history:'+attempt.id));
  if(absent==='attempt')state.attempts.push(attempt);else state.jobs.push(job);
  assert.equal(inspectOracleReconciliationConflicts(subject,state).status,'PASS');
 }
});

test('available job, attempt and specification rows must join rather than hide behind another repeat',()=>{
 for(const mutate of [
  (s,a,j,first)=>{a.jobId=first.jobId;},
  (s,a,j,first)=>{j.resourceId=first.id;},
  (s,a,j,first)=>{a.experimentId=first.experimentId;},
  (s,a,j)=>{j.payload.parameters={...s.parameters,oracleInit:{...s.parameters.oracleInit,repeatIndex:0}};},
  (s,a,j)=>{a.caseId='00000000-0000-4000-8000-000000000099';},
  (s,a,j)=>{j.payload.caseId='00000000-0000-4000-8000-000000000099';},
 ]){
  const {subject,state}=conflictFixture(),other=structuredClone(state.experiments[0]);
  other.id='00000000-0000-4000-8000-000000000031';other.parameters.oracleInit.repeatIndex=1;
  const attempt={id:'00000000-0000-4000-8000-000000000032',experimentId:other.id,jobId:'00000000-0000-4000-8000-000000000033'};
  const job={id:attempt.jobId,resourceId:attempt.id,status:'cancelled',payload:{experimentId:other.id,attemptId:attempt.id}};
  state.experiments.push(other);state.attempts.push(attempt);state.jobs.push(job);
  assert.equal(inspectOracleReconciliationConflicts(subject,state).status,'PASS');
  mutate(other,attempt,job,state.attempts[0]);
  assert.throws(()=>inspectOracleReconciliationConflicts(subject,state));
 }
});
