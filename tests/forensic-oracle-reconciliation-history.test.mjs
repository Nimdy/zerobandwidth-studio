import test from 'node:test';
import assert from 'node:assert/strict';
import {forensicHash,canonicalForensicJson} from '@/lib/forensics/canonical';
import {FORENSIC_GPU_PROFILE} from '@/lib/forensics/gpu-profile';
import {parseExperimentSpec,parseExperimentAttempt,parseForensicReceipt} from '@/lib/forensics/contracts';
import {oracleInitWireInputs} from '@/lib/forensics/oracle-init-inputs';
import * as c from '@/lib/forensics/oracle-reconciliation-contracts';
import {oracleStageAuthorityCitation} from '@/lib/forensics/oracle-reconciliation-child';
import {validateOracleReconciliationHistoryPhase as check} from '@/lib/forensics/oracle-reconciliation-history';
import {authorityMaterial,bindingMaterial,artifact,uuid,scope,sha} from './fixtures/oracle-reconciliation.mjs';

// Canonically sealed, explicitly modeled records. These are not service outputs,
// SQLite publication, real execution, or a substitute for a worker integration.
function fixture(){
 let authority=c.sealOracleReconciliationAuthority(authorityMaterial(c));
 const specFor=(stage,arm,repeatIndex,mode,inputs,id,time)=>{
  const gpu=['train','render'].includes(stage),parameters={oracleInit:{experimentId:scope.scientificExperimentId,freezeSha256:scope.freezeSha256,stage,arm,repeatIndex,...(stage==='train'?{}:{checkpoint:1000})},policy:stage==='render'?{mode}:{version:'modeled'}};
  const m={schema:gpu?'forensic-experiment/v2':'forensic-experiment/v1',id,caseId:scope.caseId,inputs:inputs.map((a,n)=>({artifact:a,evidenceId:uuid(990),role:'modeled',ordinal:n})),analyzer:{id:{train:'gaussian-train',render:'spatial-render',evaluate:'spatial-evaluate',consistency:'scene-consistency'}[stage],version:'1',implementationSha256:authority.subject.implementationSha256,environmentSha256:authority.subject.environmentSha256},parameters,parametersSha256:forensicHash(parameters),resources:gpu?{ramBytes:17179869184,scratchBytes:268435456,threads:2,timeoutSeconds:stage==='train'?1800:300,gpu:true,gpuProfile:FORENSIC_GPU_PROFILE}:{ramBytes:2147483648,scratchBytes:268435456,threads:1,timeoutSeconds:120,gpu:false},createdAt:time};return parseExperimentSpec({...m,specSha256:forensicHash(m)});
 };
 const atFor=(spec,id,jobId,status)=>parseExperimentAttempt({schema:'forensic-attempt/v1',id,caseId:scope.caseId,experimentId:spec.id,jobId,status,createdAt:spec.createdAt,updatedAt:spec.createdAt,details:{modeled:true}});
 const receiptFor=(spec,attempt,outputs,completion,execution)=>{const m={schema:'forensic-receipt/v1',id:attempt.id,caseId:spec.caseId,experimentId:spec.id,attemptId:attempt.id,specSha256:spec.specSha256,inputs:spec.inputs.map(x=>x.artifact),analyzer:spec.analyzer,environmentSha256:spec.analyzer.environmentSha256,execution,outputs,findings:[],limitations:['Modeled identity/phase fixture only.'],completion,sealedAt:spec.createdAt};return parseForensicReceipt(JSON.parse(canonicalForensicJson({...m,receiptSha256:forensicHash(m)})));};
 const rawFor=(spec,attempt,execution)=>({attemptId:attempt.id,specSha256:spec.specSha256,status:'succeeded',launchedAt:Date.parse(spec.createdAt)/1000,request:{attemptId:attempt.id,specSha256:spec.specSha256,analyzer:spec.analyzer,inputs:oracleInitWireInputs(spec.inputs),parameters:spec.parameters,resources:spec.resources},manifest:{attemptId:attempt.id,specSha256:spec.specSha256,analyzer:spec.analyzer,inputs:oracleInitWireInputs(spec.inputs),completion:'complete',execution}});
 const trainingInput={...artifact(990),storage:'originals',role:'encoded-original'};
 const originalSpec=specFor('train','oracle',0,null,[trainingInput],authority.subject.trainingSpecId,'2026-10-04T03:00:00.000Z'),originalAttempt=atFor(originalSpec,authority.subject.originalAttemptId,authority.subject.originalJobId,'failed'),originalReceipt=receiptFor(originalSpec,originalAttempt,authority.outputs.inventory.map(x=>x.artifact),'failed',{detail:'Modeled original failed consumer'}),originalRaw=rawFor(originalSpec,originalAttempt,{modeled:true});
 const oldRows=Array.from({length:8},(_,i)=>({...structuredClone(originalRaw),attemptId:uuid(900+i),specSha256:sha(`old-${i}`),request:{...structuredClone(originalRaw.request),attemptId:uuid(900+i),parameters:{...structuredClone(originalSpec.parameters),oracleInit:{...originalSpec.parameters.oracleInit,stage:'preflight',repeatIndex:i%2}}}}));oldRows.push(originalRaw);
 const originalHistory={experiments:[originalSpec],attempts:[originalAttempt],serviceRows:oldRows,jobs:[]};
 const material=authorityMaterial(c);material.subject.specSha256=originalSpec.specSha256;material.subject.receiptSha256=originalReceipt.receiptSha256;material.originalOutcome.receipt.sha256=originalReceipt.receiptSha256;material.verification.serviceHistoryBeforeSha256=forensicHash(originalHistory);material.verification.serviceHistoryAfterSha256=forensicHash(originalHistory);authority=c.sealOracleReconciliationAuthority(material);
 const children=[],rows=[];
 for(let i=0;i<11;i++){
  const t=c.ORACLE_RECONCILIATION_SUFFIX[i],parentIndex={1:0,4:1,6:5,7:6,8:5,9:8,10:7}[i]??(i===3?2:undefined),parent=parentIndex===undefined?null:children[parentIndex];
  const inputs=i===0||i===2?[authority.verifiedComputation.checkpointArtifacts.state,authority.verifiedComputation.checkpointArtifacts.gaussians]:i===5?[trainingInput]:parent.receipt.outputs;
  const spec=specFor(t.stage,'oracle',t.repeatIndex,t.mode,inputs,uuid(1000+i),`2026-10-04T04:${String(i).padStart(2,'0')}:00.000Z`),attempt=atFor(spec,uuid(1100+i),uuid(1200+i),'succeeded');
  const bm=bindingMaterial(c,authority,i);bm.child={specId:spec.id,specSha256:spec.specSha256,attemptId:attempt.id,jobId:attempt.jobId};bm.resolvedInputsSha256=forensicHash(spec.inputs);
  if(parent)bm.directArtifactParent={kind:'completed-receipt',receipt:{id:parent.receipt.id,sha256:parent.receipt.receiptSha256},spec:{id:parent.spec.id,sha256:parent.spec.specSha256},attemptId:parent.attempt.id};
  const binding=c.sealOracleStageAuthorityBinding(bm),execution={service:{modeled:true,ordinal:i},oracleStageAuthority:oracleStageAuthorityCitation(binding,authority)},receipt=receiptFor(spec,attempt,[artifact(2000+i)],'complete',execution);
  children.push({binding,spec,attempt,receipt});rows.push(rawFor(spec,attempt,execution.service));
 }
 const make=(index,phase='launch')=>({phase,authority,originalHistory,originalRecords:{spec:originalSpec,attempt:originalAttempt,receipt:originalReceipt},rawServiceRows:[...oldRows,...rows.slice(0,index)],completedChildren:children.slice(0,index),currentChild:{binding:children[index].binding,spec:children[index].spec,attempt:{...children[index].attempt,status:'running'}},disqualifications:[]});
 return{make,authority,children,rows,oldRows};
}

test('all eleven exact claimed-prefix positions preserve O0 lineage and O1 order-only independence',()=>{
 const f=fixture();
 for(let i=0;i<11;i++){const input=f.make(i),before=structuredClone(input),r=check(input);assert.equal(r.completedChildren,i);assert.equal(r.executionAuthorized,false);assert.deepEqual(input,before);assert.equal(input.currentChild.binding.reconciliationArtifactAncestors.length,i<5?1:0);}
});
test('launch refuses own consumed tuple while resume and seal accept its exact succeeded raw row',()=>{
 const f=fixture(),i=2,input=f.make(i);input.rawServiceRows.push(f.rows[i]);assert.throws(()=>check(input));
 for(const phase of ['resume','seal']){assert.throws(()=>check({...input,phase,currentChild:{...input.currentChild,attempt:{...input.currentChild.attempt,status:'succeeded'}}}));const r=check({...input,phase});assert.equal(r.ownRawObserved,true);assert.equal(r.executionAuthorized,false);}
 const running=structuredClone(input);running.phase='resume';running.rawServiceRows.at(-1).status='running';running.rawServiceRows.at(-1).manifest=null;assert.equal(check(running).ownRawObserved,true);assert.throws(()=>check({...running,phase:'seal'}));
});
test('history changes, gaps, reordered children, extra service-only progress and wrong digests fail closed',()=>{
 const mutators=[x=>x.originalHistory.serviceRows[0].status='failed',x=>x.rawServiceRows.shift(),x=>x.rawServiceRows[0].status='failed',x=>x.completedChildren.reverse(),x=>x.completedChildren.shift(),x=>x.currentChild.binding.bindingSha256='0'.repeat(64),x=>x.rawServiceRows.push(structuredClone(x.rawServiceRows[0]))];
 for(const mutate of mutators){const input=structuredClone(fixture().make(3));mutate(input);assert.throws(()=>check(input));}
 const f=fixture(),input=f.make(2);input.rawServiceRows.push(f.rows[5]);assert.throws(()=>check(input));
});
test('typed disqualification blocks use but terminal success/failure receipt replay is preserved without a grant',()=>{
 const f=fixture(),disqualification=c.sealOracleReconciliationDisqualification({schema:'forensic-oracle-reconciliation-disqualification/v1',id:uuid(9999),caseId:f.authority.subject.caseId,createdAt:'2026-10-04T05:00:00.000Z',authority:{id:f.authority.id,sha256:f.authority.authoritySha256},reason:'Modeled later conflict',evidence:[{namespace:'oracle-reconciliation-proofs/v1',sha256:sha('new-conflict'),byteLength:1,format:'json'}]});
 const input=f.make(2);input.disqualifications=[disqualification];assert.throws(()=>check(input));
 for(const completion of ['complete','failed']){
  const receipt=structuredClone(f.children[2].receipt);receipt.completion=completion;const {receiptSha256,...material}=receipt;receipt.receiptSha256=forensicHash(material);
  const terminal={...input,phase:'terminal-replay',rawServiceRows:[...input.rawServiceRows,f.rows[2]],currentChild:{...f.children[2],attempt:{...f.children[2].attempt,status:completion==='complete'?'succeeded':'failed'},receipt}},before=structuredClone(receipt),r=check(terminal);
  assert.equal(r.disqualified,true);assert.equal(r.executionAuthorized,false);assert.deepEqual(r.receipt,before);assert.equal(r.receipt.completion,completion);
 }
});

import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
test('isolated removal of binding digest guard admits the exact altered binding rejected in production',async()=>{
 const f=fixture(),forged=structuredClone(f.children[0].binding);forged.bindingSha256='0'.repeat(64);assert.throws(()=>c.parseOracleStageAuthorityBinding(forged));
 const source=await readFile(path.resolve('lib/forensics/oracle-reconciliation-contracts.ts'),'utf8'),guard="sealed(r,'bindingSha256');";assert.equal(source.split(guard).length,2);
 const dir=await mkdtemp(path.join(tmpdir(),'oracle-binding-guard-'));
 try{
  const mutant=source.replace(guard,'/* isolated deliberate mutation */').replace(/from '\.\/([^']+)'/g,(_,n)=>`from '${pathToFileURL(path.resolve('lib/forensics',n+'.ts')).href}'`),file=path.join(dir,'mutant.ts');await writeFile(file,mutant,{flag:'wx'});
  const module=await import(pathToFileURL(file).href);assert.doesNotThrow(()=>module.parseOracleStageAuthorityBinding(forged));
 }finally{await rm(dir,{recursive:true,force:true});}
});
