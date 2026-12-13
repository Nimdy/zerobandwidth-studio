import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '@/lib/forensics/oracle-reconciliation-contracts';
import * as child from '@/lib/forensics/oracle-reconciliation-child';
import {authorityMaterial,bindingMaterial,sha} from './fixtures/oracle-reconciliation.mjs';

test('all eleven child tuples retain typed roles; only O0 renders use reconciled artifact parent',()=>{
 const a=c.sealOracleReconciliationAuthority(authorityMaterial(c));
 for(let i=0;i<11;i++){
  const b=c.sealOracleStageAuthorityBinding(bindingMaterial(c,a,i));const citation=child.oracleStageAuthorityCitation(b,a);
  assert.equal(citation.binding.sha256,b.bindingSha256);
  assert.equal(citation.reconciliationArtifactAncestors.length,i<5?1:0);
  assert.equal(citation.campaignOrderPrerequisite.sha256,a.authoritySha256);
  assert.equal(b.directArtifactParent.kind,i===5?'none':i===0||i===2?'reconciled-oracle-training':'completed-receipt');
 }
 const bad=bindingMaterial(c,a,5);bad.reconciliationArtifactAncestors=[bad.campaignOrderPrerequisite];assert.throws(()=>c.sealOracleStageAuthorityBinding(bad));
 const mixed=bindingMaterial(c,a,0);mixed.directArtifactParent.authority={...mixed.directArtifactParent.authority,sha256:sha('other')};assert.throws(()=>c.sealOracleStageAuthorityBinding(mixed));
});

import {randomUUID} from 'node:crypto';
import {forensicHash,canonicalForensicJson} from '@/lib/forensics/canonical';
import {FORENSIC_GPU_PROFILE} from '@/lib/forensics/gpu-profile';
import {cockpitDb} from '@/lib/server/sqlite';
import {acquireEvidence,createExperimentSpec,createExperimentAttempt,transitionAttempt,sealForensicReceipt,getForensicReceipt} from '@/lib/forensics/store';
import {scope,time,uuid} from './fixtures/oracle-reconciliation.mjs';

async function actualChild(a,completion){
 const db=cockpitDb();if(!db.prepare('SELECT id FROM forensic_cases WHERE id=?').get(scope.caseId)){
  const row={schema:'forensic-case/v1',id:scope.caseId,title:'Isolated reconciliation lineage fixture',description:'No runtime execution.',status:'open',createdAt:time};
  db.prepare('INSERT INTO forensic_cases(id,case_id,created_at,payload_json,payload_sha256) VALUES(?,?,?,?,?)').run(row.id,row.id,time,canonicalForensicJson(row),forensicHash(row));
 }
 const payload=Buffer.from(`isolated source ${randomUUID()}`),e=await acquireEvidence({caseId:scope.caseId,originalFilename:'train-source.bin',declaredMime:'application/octet-stream',sourceMethod:'upload',buildSha:forensicHash({modeled:true}),buildIdentity:{modeled:true},hostQualification:{modeled:true}},new ReadableStream({start(x){x.enqueue(payload);x.close();}}));
 const b=bindingMaterial(c,a,5),binding=b.stage;
 const parameters={oracleInit:{experimentId:scope.scientificExperimentId,freezeSha256:scope.freezeSha256,stage:'train',arm:'oracle',repeatIndex:1}};
 const m={schema:'forensic-experiment/v2',id:randomUUID(),caseId:scope.caseId,inputs:[{evidenceId:e.id,artifact:e.original,role:'spatial-train-image',ordinal:0}],analyzer:{id:'gaussian-train',version:'1',implementationSha256:a.subject.implementationSha256,environmentSha256:a.subject.environmentSha256},parameters,parametersSha256:forensicHash(parameters),resources:{ramBytes:17179869184,scratchBytes:268435456,threads:2,timeoutSeconds:1800,gpu:true,gpuProfile:FORENSIC_GPU_PROFILE},createdAt:time};
 const spec=createExperimentSpec({...m,specSha256:forensicHash(m)}),attempt=createExperimentAttempt({schema:'forensic-attempt/v1',id:randomUUID(),caseId:scope.caseId,experimentId:spec.id,jobId:randomUUID(),status:'queued',createdAt:time,updatedAt:time,details:{modeled:true}});
 transitionAttempt(attempt.id,'queued','running',{modeled:true});
 Object.assign(b,{id:randomUUID(),child:{specId:spec.id,specSha256:spec.specSha256,attemptId:attempt.id,jobId:attempt.jobId},resolvedInputsSha256:forensicHash(spec.inputs)});
 const sealedBinding=c.sealOracleStageAuthorityBinding(b),validated=child.validateOracleReconciliationChild({binding:sealedBinding,authority:a,spec,attempt});
 assert.equal(validated.parent.kind,'none');assert.equal(validated.citation.reconciliationArtifactAncestors.length,0);
 const execution={service:{originalEnvelope:'unchanged-modeled'},oracleStageAuthority:validated.citation};
 const material={schema:'forensic-receipt/v1',id:attempt.id,caseId:scope.caseId,experimentId:spec.id,attemptId:attempt.id,specSha256:spec.specSha256,inputs:spec.inputs.map(i=>i.artifact),analyzer:spec.analyzer,environmentSha256:spec.analyzer.environmentSha256,execution,outputs:[],findings:[],limitations:['Modeled seal lifecycle; no training performed.'],completion,sealedAt:time};
 const receipt=await sealForensicReceipt(material,undefined,{status:completion==='complete'?'succeeded':'failed',details:{modeled:true}});
 return {binding:sealedBinding,receipt,spec,attempt};
}
test('real receipt seal preserves child citation for both success and failed settlement',async()=>{
 const a=c.sealOracleReconciliationAuthority(authorityMaterial(c));
 for(const completion of ['complete','failed']){
  const x=await actualChild(a,completion),before=structuredClone(x.receipt);
  assert.deepEqual(child.validateOracleStageReceiptCitation(x.binding,a,getForensicReceipt(x.attempt.id)),x.receipt);
  assert.equal(x.receipt.completion,completion);assert.deepEqual(x.receipt.execution.service,{originalEnvelope:'unchanged-modeled'});
  const bad=structuredClone(x.receipt);delete bad.execution.oracleStageAuthority;const {receiptSha256,...mat}=bad;bad.receiptSha256=forensicHash(mat);
  assert.throws(()=>child.validateOracleStageReceiptCitation(x.binding,a,bad));assert.deepEqual(getForensicReceipt(x.attempt.id),before);
  const changed=structuredClone(x.spec);changed.parameters.oracleInit.repeatIndex=0;changed.parametersSha256=forensicHash(changed.parameters);const {specSha256,...sm}=changed;changed.specSha256=forensicHash(sm);
  assert.throws(()=>child.validateOracleReconciliationChild({binding:x.binding,authority:a,spec:changed,attempt:x.attempt}));
 }
});

import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
test('deliberately removing receipt citation guard admits the same forged child receipt',async()=>{
 const a=c.sealOracleReconciliationAuthority(authorityMaterial(c)),x=await actualChild(a,'failed');
 const broken=structuredClone(x.receipt);delete broken.execution.oracleStageAuthority;const {receiptSha256,...m}=broken;broken.receiptSha256=forensicHash(m);
 assert.throws(()=>child.validateOracleStageReceiptCitation(x.binding,a,broken));
 const location=path.resolve('lib/forensics/oracle-reconciliation-child.ts'),text=await readFile(location,'utf8');
 const guard="need(equal(r.execution.oracleStageAuthority,citation),'derived receipt lost or changed authority roles');";
 assert.equal(text.split(guard).length,2,'mutation must remove exactly the exercised guard');
 const dir=await mkdtemp(path.join(tmpdir(),'oracle-child-mutation-'));
 try{
  const mutated=text.replace(guard,'/* Deliberate isolated guard mutation. */').replace(/from '\.\/([^']+)'/g,(_,name)=>`from '${pathToFileURL(path.resolve('lib/forensics',`${name}.ts`)).href}'`);
  const file=path.join(dir,'mutant.ts');await writeFile(file,mutated,{flag:'wx'});const mutant=await import(pathToFileURL(file).href);
  assert.doesNotThrow(()=>mutant.validateOracleStageReceiptCitation(x.binding,a,broken));
 }finally{await rm(dir,{recursive:true,force:true});}
});

function modeledSpec(a,index,inputs,id=randomUUID()){
 const t=c.ORACLE_RECONCILIATION_SUFFIX[index],gpu=['train','render'].includes(t.stage),oracleInit={experimentId:scope.scientificExperimentId,freezeSha256:scope.freezeSha256,stage:t.stage,arm:'oracle',repeatIndex:t.repeatIndex,...(t.stage==='train'?{}:{checkpoint:1000})};
 const parameters={oracleInit,policy:t.stage==='render'?{mode:t.mode}:{version:'modeled'}};
 const m={schema:gpu?'forensic-experiment/v2':'forensic-experiment/v1',id,caseId:scope.caseId,inputs:inputs.map((artifact,ordinal)=>({artifact,evidenceId:uuid(997),role:'modeled-scientific-input',ordinal})),analyzer:{id:{train:'gaussian-train',render:'spatial-render',evaluate:'spatial-evaluate',consistency:'scene-consistency'}[t.stage],version:'1',implementationSha256:a.subject.implementationSha256,environmentSha256:a.subject.environmentSha256},parameters,parametersSha256:forensicHash(parameters),resources:gpu?{ramBytes:17179869184,scratchBytes:268435456,threads:2,timeoutSeconds:t.stage==='train'?1800:300,gpu:true,gpuProfile:FORENSIC_GPU_PROFILE}:{ramBytes:2147483648,scratchBytes:268435456,threads:1,timeoutSeconds:120,gpu:false},createdAt:time};return{...m,specSha256:forensicHash(m)};
}
function modeledReceipt(spec,attempt,outputs,completion,execution={}){const m={schema:'forensic-receipt/v1',id:attempt.id,caseId:spec.caseId,experimentId:spec.id,attemptId:attempt.id,specSha256:spec.specSha256,inputs:spec.inputs.map(i=>i.artifact),analyzer:spec.analyzer,environmentSha256:spec.analyzer.environmentSha256,execution,outputs,findings:[],limitations:['Explicitly modeled structural lineage fixture.'],completion,sealedAt:time};return{...m,receiptSha256:forensicHash(m)};}
function modeledAttempt(spec,id=randomUUID(),jobId=randomUUID()){return{schema:'forensic-attempt/v1',id,caseId:spec.caseId,experimentId:spec.id,jobId,status:'running',createdAt:time,updatedAt:time,details:{modeled:true}};}
function bound(c,a,index,s,attempt){const b=bindingMaterial(c,a,index);b.child={specId:s.id,specSha256:s.specSha256,attemptId:attempt.id,jobId:attempt.jobId};b.resolvedInputsSha256=forensicHash(s.inputs);return b;}

test('reconciled O0 parent stays FAILED and ordinary O0 descendants cannot drop ancestry or accept failed parents',()=>{
 const material=authorityMaterial(c);let a=c.sealOracleReconciliationAuthority(material);
 const original=modeledSpec(a,5,[a.outputs.inventory[0].artifact],a.subject.trainingSpecId);original.parameters.oracleInit.repeatIndex=0;original.parametersSha256=forensicHash(original.parameters);const {specSha256,...sm}=original;original.specSha256=forensicHash(sm);
 const originalAttempt=modeledAttempt(original,a.subject.originalAttemptId,a.subject.originalJobId),failed=modeledReceipt(original,originalAttempt,a.outputs.inventory.map(x=>x.artifact),'failed');
 material.subject.specSha256=original.specSha256;material.subject.receiptSha256=failed.receiptSha256;material.originalOutcome.receipt.sha256=failed.receiptSha256;a=c.sealOracleReconciliationAuthority(material);
 const rendered=modeledSpec(a,0,[a.verifiedComputation.checkpointArtifacts.state,a.verifiedComputation.checkpointArtifacts.gaussians]),ra=modeledAttempt(rendered),rb=c.sealOracleStageAuthorityBinding(bound(c,a,0,rendered,ra));
 const got=child.validateOracleReconciliationChild({binding:rb,authority:a,spec:rendered,attempt:ra,parentSpec:original,parentReceipt:failed});assert.equal(got.parent.kind,'reconciled-oracle-training');assert.equal(got.parent.originalFailedReceipt.completion,'failed');assert.equal(failed.completion,'failed');
 const renderReceipt=modeledReceipt(rendered,ra,[a.outputs.inventory[20].artifact],'complete',{oracleStageAuthority:got.citation});
 const evaluated=modeledSpec(a,1,renderReceipt.outputs),ea=modeledAttempt(evaluated),ebm=bound(c,a,1,evaluated,ea);ebm.directArtifactParent={kind:'completed-receipt',receipt:{id:renderReceipt.id,sha256:renderReceipt.receiptSha256},spec:{id:rendered.id,sha256:rendered.specSha256},attemptId:ra.id};const eb=c.sealOracleStageAuthorityBinding(ebm);
 assert.equal(child.validateOracleReconciliationChild({binding:eb,authority:a,spec:evaluated,attempt:ea,parentSpec:rendered,parentReceipt:renderReceipt,parentBinding:rb}).parent.kind,'completed-receipt');
 const failedIntermediate=modeledReceipt(rendered,ra,renderReceipt.outputs,'failed',{oracleStageAuthority:got.citation});const bm=structuredClone(ebm);bm.directArtifactParent.receipt.sha256=failedIntermediate.receiptSha256;const bf=c.sealOracleStageAuthorityBinding(bm);
 assert.throws(()=>child.validateOracleReconciliationChild({binding:bf,authority:a,spec:evaluated,attempt:ea,parentSpec:rendered,parentReceipt:failedIntermediate,parentBinding:rb}),/requires COMPLETE/);
 const noLineage=modeledReceipt(rendered,ra,renderReceipt.outputs,'complete',{}),lm=structuredClone(ebm);lm.directArtifactParent.receipt.sha256=noLineage.receiptSha256;
 assert.throws(()=>child.validateOracleReconciliationChild({binding:c.sealOracleStageAuthorityBinding(lm),authority:a,spec:evaluated,attempt:ea,parentSpec:rendered,parentReceipt:noLineage,parentBinding:rb}));
 const foreign=structuredClone(rb);foreign.reconciliationArtifactAncestors=[];assert.throws(()=>c.parseOracleStageAuthorityBinding(foreign));
});
