import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createOracleInitFixture } from './fixtures/oracle-init.mjs';
import { oracleInitAuthorityFixture } from './fixtures/oracle-init-authority.mjs';
import { topologyAuthorityFixture } from './fixtures/topology-authority.mjs';
import { capacityAuthorityFixture } from './fixtures/capacity-authority.mjs';
import { d3AuthorityFixture } from './fixtures/d3-authority.mjs';
import { legacyQualificationFixture } from './fixtures/forensic-worker-legacy-authority.mjs';
import { forensicHash } from '@/lib/forensics/canonical';
import { forensicAnalyzerResources } from '@/lib/forensics/analyzer-registry';
import { ForensicResourceRefusal } from '@/lib/projects/model-residency';

// Actual exported worker and guards; only ledger/storage/guardian/service IO is
// modeled. Output-route tests model numerical validation explicitly, while the
// topology prelaunch tests execute the real input resolver on hash-checked bytes.
let active;
const original = {};
for (const name of ['store','storage','spatial-qualification-server','oracle-init-admission-server','oracle-init-inputs','oracle-init-results','topology-admission-server','topology-inputs','topology-results','capacity-admission-server','capacity-inputs','capacity-results','d3-admission-server','d3-inputs','d3-results','spatial-read-server']) original[name] = await import('@/lib/forensics/'+name);
original.jobs = await import('@/lib/projects/gpu-job-store');
const record = (name, value = {}) => active.calls.push({name,...value});
mock.module('@/lib/forensics/store',{namedExports:{...original.store,
  readExperimentAttempt:id=>id===active.attempt.id?active.attempt:null,
  readExperimentSpec:id=>id===active.spec.id?active.spec:null,
  getForensicReceipt:id=>active.sealed?.id===id?active.sealed:null,
  listCaseDerivations:()=>[],
  withForensicWriteFence:(guard,fn)=>{guard();return fn();},
  transitionAttempt:(id,from,to,details)=>{assert.equal(id,active.attempt.id);assert.equal(from,active.attempt.status);record('transition',{from,to});Object.assign(active.attempt,{status:to,details});},
  sealForensicReceipt:async value=>{record('seal',{completion:value.completion});assert.equal(active.sealed,null,'must not replace historical receipt');active.sealed={...structuredClone(value),receiptSha256:forensicHash(value)};return active.sealed;},
  adoptDerivedArtifact:async(input,name)=>{record('adopt',{basename:name});return {id:randomUUID(),storage:'derived',objectKey:input.expected.sha256,role:input.role,...input.expected};},
}});
mock.module('@/lib/projects/gpu-job-store',{namedExports:{...original.jobs,
  getJob:()=>active.job, ownsActiveJobLease:()=>true, heartbeatJob:()=>true,
  updateJobStrict:(_id,patch)=>{Object.assign(active.job,patch);return true;},
  mergeJobResultStrict:(_id,patch)=>{Object.assign(active.job.result,patch);return true;},
}});
mock.module('@/lib/forensics/storage',{namedExports:{...original.storage,
  verifyArtifact:async artifact=>{record('verify');if(active.oracleInit)await active.oracleInit.deps.verify(artifact);},
  createAttemptScratch:async()=>{record('scratch');return {outputs:'/isolated-modeled-outputs'};},
}});
mock.module('@/lib/forensics/spatial-qualification-server',{namedExports:{...original['spatial-qualification-server'],
  assertSpatialQualification:async spec=>{record('legacy-prelaunch');try{await original['spatial-qualification-server'].assertSpatialQualification(spec,active.legacy?.deps??{receipts:()=>[]});}catch(e){record('legacy-rejected',{message:e.message});throw e;}},
}});
for(const family of ['oracle-init','topology','capacity','d3']) {
  const admission=original[family+'-admission-server'], inputs=original[family+'-inputs'], results=original[family+'-results'];
  const title=family==='oracle-init'?'OracleInit':family==='d3'?'D3':family[0].toUpperCase()+family.slice(1);
  mock.module('@/lib/forensics/'+family+'-admission-server',{namedExports:{...admission,
    ['assert'+title+'ExecutionScope']:(...args)=>{admission['assert'+title+'ExecutionScope'](...args);if(args[0])record(family+'-scope');},
    ['assert'+title+'AdmissionAvailable']:(caseId,parameters,id)=>{admission['assert'+title+'AdmissionAvailable'](caseId,parameters,id,active.experiments);record(family+'-available');},
  }});
  mock.module('@/lib/forensics/'+family+'-inputs',{namedExports:{...inputs,
    ['revalidate'+title+'Inputs']:async(spec,context)=>{
      if(family==='oracle-init'&&active.oracleInit)await inputs.revalidateOracleInitInputs(spec,context,active.oracleInit.deps);
      else assert.equal(active.outputRouteOnly,true,'only output-routing fixtures may model input revalidation');
      record(family+'-inputs');
    },
  }});
  mock.module('@/lib/forensics/'+family+'-results',{namedExports:{...results,
    ['validate'+title+'Outputs']:async()=>{assert.equal(active.outputRouteOnly,true);record(family+'-outputs');},
  }});
}
mock.module('@/lib/forensics/spatial-read-server',{namedExports:{...original['spatial-read-server'],
  validateSpatialOutputs:async()=>{record('legacy-outputs');assert.equal(active.expectedOutput,'legacy','current authority must never enter legacy output validation');},
}});
const {runForensicAnalysisJob}=await import('@/lib/forensics/execution-server');
function harness(spec,registry={},options={}) {
  const attempt={id:randomUUID(),experimentId:spec.id,jobId:randomUUID(),caseId:spec.caseId,status:'queued',details:{}};
  const job={id:attempt.jobId,kind:'forensic-analysis',resourceId:attempt.id,payload:{specSha256:spec.specSha256,experimentId:spec.id,attemptId:attempt.id,application:{modeled:true}},status:'queued',result:{},stopRequested:false};
  active={spec,attempt,job,registry:{...registry,service:{available:true},analyzers:[{id:spec.analyzer.id,available:true,revision:spec.analyzer}]},experiments:[spec],calls:[],sealed:null,...options};
  return active;
}
async function oracleHarness(stage='preflight') {
  const f=createOracleInitFixture('oracle'), spec=f.spec(stage==='preflight'?'oracle-init-validate':'gaussian-train',await f.resolve(stage));
  spec.resources=forensicAnalyzerResources(spec.analyzer.id);
  return harness(spec,{oracleInit:f.context},{oracleInit:f});
}
const names = h=>h.calls.map(c=>c.name);
async function run(h) {
  active=h;
  const prepare=async()=>{record(h.spec.resources.gpu?'prepareGpu':'prepareCpu');if(!h.outputRouteOnly)throw new ForensicResourceRefusal('host','Intentional CPU test boundary: no GPU preparation performed');return {modeled:true};};
  await runForensicAnalysisJob(h.job,{workerName:'authority-dispatch-test',owner:'modeled',generation:1,leaseMs:60000,heartbeatMs:60000},{
    registry:async()=>h.registry,
    reserve:()=>{record('reserve');return {admitted:true,lease:{renew:()=>true,release:()=>record('release')}};},
    prepare,prepareGpu:prepare,pollMs:1,sleep:async()=>{throw Error('unexpected polling');},
    service:async request=>{record('service-'+request.action);assert.equal(h.outputRouteOnly,true,'preparation boundary must stop service');return {attemptId:h.attempt.id,leaseToken:request.leaseToken,specSha256:h.spec.specSha256,status:request.action==='execute'?'running':'succeeded',manifest:request.action==='execute'?null:h.manifest};},
  });
  return h;
}
function noPreparation(h) {
  assert.equal(names(h).includes('scratch'),false);assert.equal(names(h).includes('prepareGpu'),false);assert.equal(names(h).some(n=>n.startsWith('service-')),false);assert.equal(h.job.status,'failed');
}

test('actual oracle preflight worker reaches only CPU preparation after exact TRAIN source revalidation',async()=>{
 const h=await run(await oracleHarness());assert.ok(names(h).includes('oracle-init-inputs'),JSON.stringify(h.calls));assert.ok(names(h).includes('prepareCpu'));assert.equal(names(h).includes('prepareGpu'),false);assert.equal(names(h).includes('legacy-prelaunch'),false);assert.equal(h.attempt.status,'refused');
});
test('missing/mixed/or wrong recipe oracle preflight authority stops before scratch or preparation',async()=>{
 for(const mutate of [h=>{delete h.registry.oracleInit;},h=>{delete h.spec.parameters.oracleInit;},h=>{h.spec.parameters.topology={};},h=>{h.spec.parameters.policy={...h.spec.parameters.policy,iterations:2000};},h=>{h.spec.parameters.oracleInit.arm='baseline';},h=>{h.spec.inputs[0].role='source';}]){const h=await oracleHarness();mutate(h);await run(h);noPreparation(h);assert.equal(names(h).includes('prepareCpu'),false);}
});
test('a previously sealed failed preflight cannot execute or be resealed',async()=>{
 const h=await oracleHarness();h.sealed={id:h.attempt.id,attemptId:h.attempt.id,specSha256:h.spec.specSha256,completion:'failed',receiptSha256:'e'.repeat(64),outputs:[]};h.attempt.status='failed';const before=JSON.stringify(h.sealed);await run(h);assert.equal(JSON.stringify(h.sealed),before);assert.deepEqual(names(h),[]);
});
test('actual CPU preflight worker dispatches one oracle output reader and never legacy spatial output validation',async()=>{
 const f=oracleInitAuthorityFixture('preflight','oracle',0),h=harness(f.spec,{oracleInit:f.registry},{outputRouteOnly:true});
 h.manifest={schema:'forensics-result/v1',attemptId:h.attempt.id,specSha256:h.spec.specSha256,analyzer:h.spec.analyzer,inputs:f.request.inputs,outputs:[{basename:'modeled.json',role:'analysis-report',sha256:forensicHash({}),byteLength:2}],findings:[],limitations:['Modeled output dispatch; no scientific initializer result'],execution:{...f.context,error:null},completion:'complete'};
 await run(h);assert.equal(h.job.status,'succeeded',JSON.stringify(h.calls));assert.deepEqual(names(h).filter(n=>n.endsWith('-outputs')),['oracle-init-outputs']);assert.deepEqual(names(h).filter(n=>n.startsWith('service-')),['service-execute','service-status']);assert.equal(h.sealed.completion,'complete');
});
