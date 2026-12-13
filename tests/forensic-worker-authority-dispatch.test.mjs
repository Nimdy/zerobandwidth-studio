import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createTopologyFixture } from './fixtures/topology.mjs';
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
for (const name of ['store','storage','spatial-qualification-server','topology-admission-server','topology-inputs','topology-results','capacity-admission-server','capacity-inputs','capacity-results','d3-admission-server','d3-inputs','d3-results','spatial-read-server']) original[name] = await import('@/lib/forensics/'+name);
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
  verifyArtifact:async artifact=>{record('verify');if(active.topology)await active.topology.deps.verify(artifact);},
  createAttemptScratch:async()=>{record('scratch');return {outputs:'/isolated-modeled-outputs'};},
}});
mock.module('@/lib/forensics/spatial-qualification-server',{namedExports:{...original['spatial-qualification-server'],
  assertSpatialQualification:async spec=>{record('legacy-prelaunch');try{await original['spatial-qualification-server'].assertSpatialQualification(spec,active.legacy?.deps??{receipts:()=>[]});}catch(e){record('legacy-rejected',{message:e.message});throw e;}},
}});
for(const family of ['topology','capacity','d3']) {
  const admission=original[family+'-admission-server'], inputs=original[family+'-inputs'], results=original[family+'-results'];
  const title=family==='d3'?'D3':family[0].toUpperCase()+family.slice(1);
  mock.module('@/lib/forensics/'+family+'-admission-server',{namedExports:{...admission,
    ['assert'+title+'ExecutionScope']:(...args)=>{admission['assert'+title+'ExecutionScope'](...args);if(args[0])record(family+'-scope');},
    ['assert'+title+'AdmissionAvailable']:(caseId,parameters,id)=>{admission['assert'+title+'AdmissionAvailable'](caseId,parameters,id,active.experiments);record(family+'-available');},
  }});
  mock.module('@/lib/forensics/'+family+'-inputs',{namedExports:{...inputs,
    ['revalidate'+title+'Inputs']:async(spec,context)=>{
      if(family==='topology'&&active.topology)await inputs.revalidateTopologyInputs(spec,context,active.topology.deps);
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
async function topologyHarness() {
  const f=createTopologyFixture(), spec=f.spec('gaussian-train',await f.resolve('train'));
  spec.resources=forensicAnalyzerResources(spec.analyzer.id);
  return harness(spec,{topology:f.context},{topology:f});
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

test('A: actual topology worker passes exact prelaunch guards and reaches only its preparation boundary',async()=>{
  const h=await run(await topologyHarness());
  assert.ok(names(h).includes('topology-scope'));assert.ok(names(h).includes('topology-available'));assert.ok(names(h).includes('topology-inputs'));
  assert.equal(names(h).includes('legacy-prelaunch'),false);assert.ok(names(h).includes('prepareGpu'));assert.equal(names(h).some(n=>n.startsWith('service-')),false);
  assert.equal(h.attempt.status,'refused','test stops at modeled preparation, not science');
  assert.equal(h.job.status,'failed','the existing job ledger represents refusals as failed');
});
test('B: actual legacy qualification guard validates its prospective campaign and rejects changed authority',async()=>{
  for(const invalid of [false,true]) {
    const f=legacyQualificationFixture(),spec={...f.input,id:randomUUID(),inputs:[{artifact:f.context.trainingArtifact,evidenceId:f.records.evidence.id,role:'spatial-training',ordinal:0}],resources:forensicAnalyzerResources('gaussian-train'),specSha256:forensicHash({fixture:'legacy',invalid})};
    if(invalid)spec.qualification={...spec.qualification,planSha256:'f'.repeat(64)};
    f.records.specs.push(spec);const h=harness(spec,{}, {legacy:f});f.records.attempts.push(h.attempt);await run(h);
    assert.ok(names(h).includes('legacy-prelaunch'));assert.equal(names(h).includes('topology-inputs'),false);
    if(invalid){noPreparation(h);assert.ok(names(h).includes('legacy-rejected'));}else {assert.ok(names(h).includes('prepareGpu'));assert.equal(names(h).includes('legacy-rejected'),false);}
  }
});
test('C–G: wrong path, unknown, mixed and absent authority all fail before preparation',async()=>{
  const mutations=[
    ['topology without installed authority',h=>{delete h.registry.topology;}],
    ['legacy submitted to topology scope',h=>{delete h.spec.parameters.topology;h.spec.qualification=legacyQualificationFixture().binding;}],
    ['unknown topology stage',h=>{h.spec.parameters.topology.stage='unknown';}],
    ['unknown execution authority tag',h=>{delete h.registry.topology;delete h.spec.parameters.topology;h.spec.parameters.authority={type:'unregistered-execution-authority'};}],
    ['mixed legacy and topology',h=>{h.spec.qualification=legacyQualificationFixture().binding;}],
    ['mixed D3 and topology',h=>{h.spec.parameters.d3=d3AuthorityFixture('train').spec.parameters.d3;}],
    ['missing authority',h=>{delete h.registry.topology;delete h.spec.parameters.topology;}],
    ['generator metadata cannot authorize training',h=>{delete h.registry.topology;delete h.spec.parameters.topology;h.spec.parameters.cameraAuthority=h.topology.authority;}],
  ];
  for(const [label,mutate] of mutations){const h=await topologyHarness();mutate(h);await run(h);noPreparation(h);assert.equal(h.sealed.outputs.length,0,label);}
});
test('H: a prior failed attempt reconciles immutably and cannot execute or be resealed',async()=>{
  const h=await topologyHarness();h.sealed={id:h.attempt.id,attemptId:h.attempt.id,specSha256:h.spec.specSha256,completion:'failed',receiptSha256:'e'.repeat(64),outputs:[]};
  h.attempt.status='failed';const before=JSON.stringify(h.sealed);await run(h);
  assert.equal(JSON.stringify(h.sealed),before);assert.equal(h.job.status,'failed');assert.deepEqual(names(h),[]);assert.equal(h.job.result.outcome,'failed');
});
test('H/I: a new stage cannot reuse a failed freeze, but an explicitly new execution freeze retains the science',async()=>{
  const prior=await topologyHarness(),failed={...prior.spec,id:randomUUID()};
  prior.experiments.unshift(failed);await run(prior);noPreparation(prior);
  const h=await topologyHarness(),science=structuredClone(h.topology.context.freeze.science),design=structuredClone(h.topology.context.freeze.design),recipe=structuredClone(h.spec.parameters.policy);
  const freeze=h.topology.context.freeze;freeze.buildManifest={...freeze.buildManifest,executionBinding:{executionId:randomUUID(),parentFreezeSha256:h.topology.context.descriptor.freeze.sha256,failedExperimentId:failed.id}};
  const hash=forensicHash(freeze);h.topology.context.descriptor.freeze.sha256=hash;h.topology.context.admission.freezeSha256=hash;h.spec.parameters.topology.freezeSha256=hash;h.experiments.unshift(failed);
  await run(h);assert.ok(names(h).includes('prepareGpu'));assert.equal(names(h).includes('legacy-prelaunch'),false);
  assert.deepEqual(freeze.science,science);assert.deepEqual(freeze.design,design);assert.deepEqual(h.spec.parameters.policy,recipe);assert.notEqual(h.spec.id,failed.id);
});
test('failed fixed-control receipt cannot supply adaptive prefix authority',async()=>{
  const h=await topologyHarness();h.topology.receipts.push({id:randomUUID(),completion:'failed',analyzer:{id:'gaussian-train'},outputs:[]});
  h.spec.parameters.topology={...h.spec.parameters.topology,arm:'adaptive',controlPrefixSha256:'b'.repeat(64)};
  await run(h);noPreparation(h);assert.equal(names(h).includes('legacy-prelaunch'),false);
});
test('D3, capacity and topology complete through exactly one output validator in the actual worker',async()=>{
  for(const [family,make] of [['d3',d3AuthorityFixture],['capacity',capacityAuthorityFixture],['topology',topologyAuthorityFixture]]) {
    const f=make('evaluate'),h=harness(f.spec,{[family]:f.registry},{outputRouteOnly:true,expectedOutput:family});
    h.manifest={schema:'forensics-result/v1',attemptId:h.attempt.id,specSha256:h.spec.specSha256,analyzer:h.spec.analyzer,inputs:f.request.inputs,outputs:[{basename:'modeled.json',role:'analysis-report',sha256:forensicHash({}),byteLength:2}],findings:[],limitations:['Modeled worker routing; no numerical result claimed'],execution:{...f.context,error:null},completion:'complete'};
    await run(h);
    assert.equal(h.job.status,'succeeded',JSON.stringify(h.calls));assert.deepEqual(names(h).filter(n=>n.endsWith('-outputs')),[family+'-outputs']);assert.equal(names(h).includes('legacy-prelaunch'),false);
    assert.deepEqual(names(h).filter(n=>n.startsWith('service-')),['service-execute','service-status']);assert.equal(h.sealed.completion,'complete');
  }
});
test('ordinary CPU instruments and runtime probe keep their existing prelaunch route',async()=>{
  for(const analyzerId of ['media-metadata','spatial-runtime-probe']) {
    const spec={id:randomUUID(),caseId:randomUUID(),analyzer:{id:analyzerId,version:'1',implementationSha256:'a'.repeat(64),environmentSha256:'b'.repeat(64)},parameters:{},inputs:[],resources:{...forensicAnalyzerResources(analyzerId)},specSha256:'c'.repeat(64)};
    const h=await run(harness(spec));assert.ok(names(h).includes('legacy-prelaunch'));assert.ok(names(h).includes(spec.resources.gpu?'prepareGpu':'prepareCpu'));assert.equal(names(h).includes('topology-inputs'),false);
  }
});
