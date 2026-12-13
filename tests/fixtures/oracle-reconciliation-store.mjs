/** Modeled byte payloads, actual acquisition/adoption/receipt/store owners; no scientific execution. */
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { cockpitDb, cockpitDbPath } from '@/lib/server/sqlite';
import { canonicalForensicJson, forensicHash } from '@/lib/forensics/canonical';
import { FORENSIC_GPU_PROFILE } from '@/lib/forensics/gpu-profile';
import { acquireEvidence, createExperimentSpec, createExperimentAttempt, transitionAttempt, adoptDerivedArtifact, sealForensicReceipt, listCaseDerivations } from '@/lib/forensics/store';
import { createAttemptScratch } from '@/lib/forensics/storage';
import { createForensicAnalysisJob, updateJob } from '@/lib/projects/gpu-job-store';
import * as contracts from '@/lib/forensics/oracle-reconciliation-contracts';
import { openIsolatedOracleReconciliationStore } from '@/lib/forensics/oracle-reconciliation-store';
import { authorityMaterial, scope, time, sha } from './oracle-reconciliation.mjs';

export function observations(a){return {sourceClosure:structuredClone(a.interpretation.controlPlaneSupplement.currentSources),policy:structuredClone(a.policy),serviceHistory:{fixture:'history'}};}
export function storageFixtureCapability(raw){return {...raw,commitAuthority(a,options){return raw.commitAuthority(a,{observeCurrent:()=>observations(a),...options});}};}
export async function storedSubject() {
  const isolated = storageFixtureCapability(openIsolatedOracleReconciliationStore(path.dirname(cockpitDbPath())));
  const db = cockpitDb(), caseId = scope.caseId;
  if (!db.prepare('SELECT id FROM forensic_cases WHERE id=?').get(caseId)) {
    const c = { schema:'forensic-case/v1',id:caseId,title:'Isolated modeled oracle store case',description:'No computation or actual publication',status:'open',createdAt:time };
    db.prepare('INSERT INTO forensic_cases VALUES(?,?,?,?,?)').run(c.id,c.id,c.createdAt,canonicalForensicJson(c),forensicHash(c));
  }
  const inputs=[];
  for (let i=0;i<7;i++) {
    const e=await acquireEvidence({caseId,originalFilename:`modeled-${i}.txt`,declaredMime:'text/plain',sourceMethod:'upload',buildSha:forensicHash({modeled:true}),buildIdentity:{modeled:true},hostQualification:{modeled:true}},(async function*(){yield Buffer.from(`modeled TRAIN storage input ${i}`);})());
    inputs.push({evidenceId:e.id,artifact:e.original,role:'spatial-train-image',ordinal:i});
  }
  const attemptId=randomUUID(),jobId=randomUUID(),specId=randomUUID();
  const parameters={oracleInit:{experimentId:scope.scientificExperimentId,freezeSha256:scope.freezeSha256,stage:'train',arm:'oracle',repeatIndex:0},policy:{iterations:1000}};
  const material={schema:'forensic-experiment/v2',id:specId,caseId,inputs,analyzer:{id:'gaussian-train',version:'modeled-store/v1',implementationSha256:contracts.ORACLE_RECONCILIATION_SCOPE.implementationSha256,environmentSha256:sha('environment')},parameters,parametersSha256:forensicHash(parameters),resources:{gpu:true,gpuProfile:FORENSIC_GPU_PROFILE,ramBytes:16*1024**3,scratchBytes:256*1024**2,threads:2,timeoutSeconds:1800},createdAt:time};
  const spec={...material,specSha256:forensicHash(material)};
  createForensicAnalysisJob({id:jobId,attemptId,payload:{version:1,experimentId:specId,attemptId,specSha256:spec.specSha256},initialize(){createExperimentSpec(spec);createExperimentAttempt({schema:'forensic-attempt/v1',id:attemptId,caseId,experimentId:specId,jobId,status:'queued',createdAt:time,updatedAt:time,details:{}});}});
  transitionAttempt(attemptId,'queued','running');
  const scratch=await createAttemptScratch(attemptId),outputs=[];
  for(let i=0;i<46;i++) {
    const names={1:"oracle-init-arrays.npz",2:"checkpoint-001000.json",3:"state-001000.json",4:"gaussians-001000.npz",5:"optimizer-001000.npz",6:"rng-001000.npz",7:"initial.npz",8:"training-history.json"};
    const name=names[i]??`output-${String(i).padStart(2,'0')}.bin`;
    await fs.writeFile(path.join(scratch.outputs,name),Buffer.from(`modeled output ${i%41}`),{mode:0o600});
    outputs.push(await adoptDerivedArtifact({caseId,evidenceId:inputs[0].evidenceId,experimentId:specId,attemptId,analyzer:spec.analyzer,parametersSha256:spec.parametersSha256,parents:inputs.map(i=>i.artifact),role:'other'},name));
  }
  const receipt=await sealForensicReceipt({schema:'forensic-receipt/v1',id:attemptId,caseId,experimentId:specId,attemptId,specSha256:spec.specSha256,inputs:inputs.map(i=>i.artifact),analyzer:spec.analyzer,environmentSha256:spec.analyzer.environmentSha256,execution:{reason:'modeled post-compute consumer failure'},outputs,findings:[],limitations:['Synthetic storage fixture, no scientific execution.'],completion:'failed',sealedAt:time},undefined,{status:'failed',details:{reason:'modeled'}});
  updateJob(jobId,{status:'failed',lastError:'modeled post-compute consumer failure',finishedAt:time});
  const a=authorityMaterial(contracts);
  Object.assign(a.subject,{trainingSpecId:specId,specSha256:spec.specSha256,originalAttemptId:attemptId,originalJobId:jobId,originalReceiptId:attemptId,receiptSha256:receipt.receiptSha256});
  a.id=randomUUID();a.approval.subjectAttemptId=attemptId;a.originalOutcome.receipt={id:attemptId,sha256:receipt.receiptSha256};
  a.originalOutcome.sealedAt=receipt.sealedAt;
  const ds=listCaseDerivations(caseId).filter(d=>d.attemptId===attemptId);
  a.outputs.inventory=ds.sort((x,y)=>x.outputName.localeCompare(y.outputName)).map(d=>({basename:d.outputName,role:d.output.role,artifact:d.output,derivationId:d.id,derivationSha256:forensicHash(d),evidenceId:d.evidenceId,experimentId:specId,attemptId,parentsSha256:forensicHash(d.parents)}));
  a.outputs.closureSha256=forensicHash(a.outputs.inventory);
  a.verifiedComputation.initializationArrays=outputs[1];
  a.verifiedComputation.checkpointArtifacts=Object.fromEntries(contracts.ORACLE_CHECKPOINT_KEYS.map((k,n)=>[k,outputs[n+2]]));
  const proofMap=new Map();
  async function installAll(value) {
    if (!value||typeof value!=='object') return;
    if(value.namespace==='oracle-reconciliation-proofs/v1') {
      const key=value.sha256;
      if(!proofMap.has(key)) proofMap.set(key,await isolated.installProof(Buffer.from(JSON.stringify({modeledStorageProof:key})),value.format));
      Object.assign(value,proofMap.get(key));return;
    }
    for(const child of Object.values(value))await installAll(child);
  }
  await installAll(a);
  const supplement=a.interpretation.controlPlaneSupplement;delete supplement.supplementSha256;
  a.interpretation.controlPlaneSupplement=contracts.sealOracleControlPlaneSupplement(supplement);
  return {isolated,authority:contracts.sealOracleReconciliationAuthority(a),spec,receipt,outputs,attemptId,jobId};
}

export function queuedChild(fixture,index=0,options={}) {
  const {authority:a,isolated}=fixture,t=contracts.ORACLE_RECONCILIATION_SUFFIX[index];
  const attemptId=randomUUID(),jobId=randomUUID(),id=randomUUID();
  const artifacts=options.parent?options.parent.receipt.outputs:t.stage==='render'?[a.verifiedComputation.checkpointArtifacts.state,a.verifiedComputation.checkpointArtifacts.gaussians]:fixture.spec.inputs.map(i=>i.artifact);
  const parameters={oracleInit:{experimentId:scope.scientificExperimentId,freezeSha256:scope.freezeSha256,stage:t.stage,arm:'oracle',repeatIndex:t.repeatIndex,...(t.stage==='train'?{}:{checkpoint:1000})},policy:{mode:t.mode},...(t.stage==='evaluate'?{targets:Array(t.mode==='held-out'?4:1).fill({modeled:true})}:{})};
  const gpu=['train','render'].includes(t.stage);
  const m={schema:gpu?'forensic-experiment/v2':'forensic-experiment/v1',id,caseId:scope.caseId,inputs:artifacts.map((artifact,ordinal)=>({evidenceId:fixture.spec.inputs[0].evidenceId,artifact,role:'modeled-child-input',ordinal})),analyzer:{...fixture.spec.analyzer,id:{train:'gaussian-train',render:'spatial-render',evaluate:'spatial-evaluate',consistency:'scene-consistency'}[t.stage]},parameters,parametersSha256:forensicHash(parameters),resources:gpu?{...fixture.spec.resources,timeoutSeconds:t.stage==='train'?1800:300}:{gpu:false,ramBytes:2*1024**3,scratchBytes:256*1024**2,threads:1,timeoutSeconds:120},createdAt:time};
  const spec={...m,specSha256:forensicHash(m)};
  const b={schema:'forensic-oracle-stage-authority-binding/v1',id:randomUUID(),caseId:a.subject.caseId,createdAt:time,child:{specId:id,specSha256:spec.specSha256,attemptId,jobId},scientificExperimentId:scope.scientificExperimentId,executionGenerationId:scope.executionGenerationId,freezeSha256:scope.freezeSha256,stage:t,directArtifactParent:t.stage==='train'?{kind:'none'}:{kind:'reconciled-oracle-training',authority:{id:a.id,sha256:a.authoritySha256},originalReceipt:{id:a.subject.originalReceiptId,sha256:a.subject.receiptSha256},spec:{id:fixture.spec.id,sha256:fixture.spec.specSha256},attemptId:a.subject.originalAttemptId,checkpoint:1000,state:a.verifiedComputation.checkpointArtifacts.state,tensors:a.verifiedComputation.checkpointArtifacts.gaussians},reconciliationArtifactAncestors:t.repeatIndex===0?[{id:a.id,sha256:a.authoritySha256}]:[],campaignOrderPrerequisite:{id:a.id,sha256:a.authoritySha256},controlPlaneInterpretationRef:{id:a.interpretation.controlPlaneSupplement.id,sha256:a.interpretation.controlPlaneSupplement.supplementSha256},resolvedInputsSha256:forensicHash(spec.inputs)};
  if(options.parent)b.directArtifactParent={kind:'completed-receipt',receipt:{id:options.parent.receipt.id,sha256:options.parent.receipt.receiptSha256},spec:{id:options.parent.spec.id,sha256:options.parent.spec.specSha256},attemptId:options.parent.attemptId};
  options.change?.(b);
  const binding=contracts.sealOracleStageAuthorityBinding(b);
  const execute=()=>createForensicAnalysisJob({id:jobId,attemptId,payload:{version:1,experimentId:id,attemptId,specSha256:spec.specSha256},initialize(){createExperimentSpec(spec);createExperimentAttempt({schema:'forensic-attempt/v1',id:attemptId,caseId:scope.caseId,experimentId:id,jobId,status:'queued',createdAt:time,updatedAt:time,details:{modeled:true}});if(options.bind!==false)isolated.commitStageBinding(binding,options.assertCurrent);options.after?.();}});
  return {execute,binding,spec,attemptId,jobId};
}

export function queuedRetry(fixture,after=()=>{},bindingChanges={}) {
 const m=structuredClone(fixture.spec);delete m.specSha256;m.id=randomUUID();Object.assign(m.parameters.oracleInit,bindingChanges);m.parametersSha256=forensicHash(m.parameters);
 const spec={...m,specSha256:forensicHash(m)},attemptId=randomUUID(),jobId=randomUUID();
 const execute=()=>createForensicAnalysisJob({id:jobId,attemptId,payload:{version:1,experimentId:spec.id,attemptId,specSha256:spec.specSha256},initialize(){createExperimentSpec(spec);createExperimentAttempt({schema:'forensic-attempt/v1',id:attemptId,caseId:spec.caseId,experimentId:spec.id,jobId,status:'queued',createdAt:time,updatedAt:time,details:{modeled:true}});after();}});
 return{spec,attemptId,jobId,execute};
}

export async function completeModeledChild(fixture,child) {
 const {oracleStageAuthorityCitation}=await import('@/lib/forensics/oracle-reconciliation-child');
 const {spec,attemptId,jobId,binding}=child;
 transitionAttempt(attemptId,'queued','running');
 fixture.isolated.assertUse(binding,'resume',()=>{});
 const scratch=await createAttemptScratch(attemptId),name='modeled-result.bin';await fs.writeFile(path.join(scratch.outputs,name),'modeled adopted child evidence',{mode:0o600});
 const output=await adoptDerivedArtifact({caseId:spec.caseId,evidenceId:spec.inputs[0].evidenceId,experimentId:spec.id,attemptId,analyzer:spec.analyzer,parametersSha256:spec.parametersSha256,parents:spec.inputs.map(i=>i.artifact),role:'other'},name);
 // This is a modeled post-Service/pre-seal cursor, not a Service execution.
 fixture.isolated.assertUse(binding,'seal',()=>{});
 const receipt=await sealForensicReceipt({schema:'forensic-receipt/v1',id:attemptId,caseId:spec.caseId,experimentId:spec.id,attemptId,specSha256:spec.specSha256,inputs:spec.inputs.map(i=>i.artifact),analyzer:spec.analyzer,environmentSha256:spec.analyzer.environmentSha256,execution:{oracleStageAuthority:oracleStageAuthorityCitation(binding,fixture.authority)},outputs:[output],findings:[],limitations:['Modeled store-only child; no scientific or Service execution.'],completion:'complete',sealedAt:time},undefined,{status:'succeeded',details:{modeled:true}});
 updateJob(jobId,{status:'succeeded',finishedAt:time});return {...child,receipt};
}
