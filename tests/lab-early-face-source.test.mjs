/** Closed intent/admission migration only: no worker, HTTP, ComfyUI or GPU. */
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
const sandbox=mkdtempSync(path.join(os.tmpdir(),'early-face-source-test-'));
for(const [key,name]of Object.entries({COCKPIT_DB_PATH:'cockpit.db',ZB_TEST_PROJECT_DATA_DIR:'projects',ZB_TEST_INGREDIENTS_DATA_DIR:'ingredients',COMFY_INPUT_DIR:'input',COMFY_OUTPUT_DIR:'output',COMFY_MODELS_DIR:'models',COCKPIT_TRAINERS_DIR:'trainers'})){
 process.env[key]=path.join(sandbox,name);if(key!=='COCKPIT_DB_PATH')mkdirSync(process.env[key],{recursive:true});
}
process.env.COMFY_URL='http://127.0.0.1:9';process.env.COCKPIT_HARDWARE_PROFILE='dgx-spark';
const oldFetch=globalThis.fetch;globalThis.fetch=async()=>{throw new Error('No network in source migration tests');};
after(()=>{globalThis.fetch=oldFetch;rmSync(sandbox,{recursive:true,force:true});});
const {cockpitDbPath}=await import('../lib/server/sqlite.ts');
assert.equal(cockpitDbPath(),path.join(sandbox,'cockpit.db'),'effective DB path must be disposable before initialization');
const p=await import('../lib/lab/lab-early-face-policy.ts');
const c=await import('../lib/lab/lab-run-contract.ts');
const lab=await import('../lib/lab/lab-run-server.ts');
const jobs=await import('../lib/projects/gpu-job-store.ts');
const store=await import('../lib/lab/lab-store.ts');
const {readGenerationReceipt}=await import('../lib/receipts/read.ts');
const {WORKFLOW_CATALOG_MANIFEST}=await import('../lib/comfy/workflow-catalog-manifest.ts');
const {stableJsonSha256}=await import('../lib/comfy/template-parity.ts');
const offered=p.OFFERED_EARLY_FACE_OBSERVATION_POLICY;
const historical=()=>({...structuredClone(offered),tiny:{manifestSha256:'a'.repeat(64),weightsSha256:'b'.repeat(64)},face:{codeSha256:'c'.repeat(64),models:{'det_10g.onnx':'d'.repeat(64),'1k3d68.onnx':'f'.repeat(64)}},process:{launcherSha256:'e'.repeat(64)}});
const revision=id=>{const pkg=WORKFLOW_CATALOG_MANIFEST.find(x=>x.id===id);assert.ok(pkg);return `${id}@sha256:${pkg.expectedRawSha256}`;};
const request=(extras={})=>({mode:'image',packageId:'z-image-turbo',expectedRevision:revision('z-image-turbo'),prompt:'  A cup of tea.\n',inputs:[],slotValues:{width:1024,height:576},seeds:[424242],...extras});
const noKick={ensureWorker:()=>undefined,hardwareProfileId:()=> 'dgx-spark'};
const admit=async extras=>(await lab.admitLabRuns(c.parseLabRunRequest(request(extras)),noKick))[0];
const source=id=>c.labRunSourceOf(jobs.getJob(id).payload);

test('closed policy retains historical instrument identities and freezes every nested value',()=>{
 const h=historical(),read=p.parseEarlyFaceObservationPolicy(h);assert.deepEqual(read,h);assert.notEqual(read.process.launcherSha256,offered.process.launcherSha256);
 for(const v of [read,read.tiny,read.face,read.face.models,read.process,read.frames,read.callbackIndices,read.decodedShape,read.latentShape])assert.ok(Object.isFrozen(v));
 h.process.launcherSha256='d'.repeat(64);assert.equal(read.process.launcherSha256,'e'.repeat(64));
});
for(const [name,change]of [
 ['Stop',x=>x.mode='stop'],['path',x=>x.face.path='/tmp/model'],['command',x=>x.process.command='python'],['threshold',x=>x.face.threshold=0.5],['timeout',x=>x.process.timeout=1],
 ['version',x=>x.version=2],['callback budget',x=>x.callbackIndices=[1,2,3]],['frame budget',x=>x.frames=[0,1,2]],['geometry',x=>x.latentShape[4]=31],['hash',x=>x.tiny.weightsSha256='no'],
 ['missing pin',x=>delete x.face.models['det_10g.onnx']],['sparse array',x=>delete x.frames[1]],['spoofed array',x=>x.frames={toJSON:()=>[0,60,120]}],['array metadata',x=>x.frames.extra=1],
])test(`policy refuses ${name}`,()=>{const x=structuredClone(offered);change(x);assert.throws(()=>p.parseEarlyFaceObservationPolicy(x));});

test('v1 source exact bytes and hash stay unchanged; only explicit policy makes v2',()=>{
 const old={version:1,kind:'lab-run',runId:'11111111-1111-4111-8111-111111111111',mode:'image',packageId:'z-image-turbo',expectedRevision:'z-image-turbo@sha256:'+'a'.repeat(64),prompt:'  cup\n',negativePrompt:null,inputs:[],slotValues:{width:1024,height:576},seed:424242,parentRunId:null,relation:null,variedKnob:null};
 const parsed=c.parseLabRunSourceSnapshot(old);assert.equal(JSON.stringify(parsed),JSON.stringify(old));assert.equal(c.labRunSourceSha256(parsed),'0408d73eccc941e55be61fe40585e4bccabaac6cf18ac5a4edec6928cc3ced90');
 assert.equal(Object.hasOwn(parsed,'earlyFaceObservation'),false);assert.equal(Object.hasOwn(c.parseLabRunRequest(request()),'earlyFaceObservation'),false);
 const next=c.parseLabRunSourceSnapshot({...old,version:2,earlyFaceObservation:historical()});assert.equal(next.version,2);assert.deepEqual(next.earlyFaceObservation,historical());assert.notEqual(c.labRunSourceSha256(next),c.labRunSourceSha256(parsed));
 for(const value of [{...old,earlyFaceObservation:offered},{...old,version:2},{...old,version:2,earlyFaceObservation:null},{...old,version:2,earlyFaceObservation:undefined}])assert.throws(()=>c.parseLabRunSourceSnapshot(value));
 for(const policy of [null,undefined,{}])assert.throws(()=>c.parseLabRunRequest(request({earlyFaceObservation:policy})));
});

test('admission and Reproduce retain v1 bytes or exact v2 policy in the receipt, intent and fenced payload',async()=>{
 for(const policy of [undefined,historical(),p.OFFERED_EARLY_FACE_STOP_POLICY]){
  const r=await admit(policy===undefined?{}:{earlyFaceObservation:policy}),s=source(r.runId),job=jobs.getJob(r.runId);
  assert.equal(s.version,policy===undefined?1:2);assert.deepEqual(s.earlyFaceObservation,policy);
  assert.deepEqual(store.readLabRunIntent(r.runId).earlyFaceObservation,policy);
  const {readLabPrismTake}=await import('../lib/lab/lab-prism-derive-server.ts');assert.equal(readLabPrismTake(r.runId).earlyFaceObservationRequested,policy!==undefined);
  const pkg=readGenerationReceipt(r.runId).links['workflow-package'].latestEvent.payload;assert.deepEqual(pkg.resource.sourceSnapshot,s);assert.equal(pkg.resource.sourceSha256,c.labRunSourceSha256(s));
  assert.doesNotThrow(()=>c.assertLabRunPayload(job.payload));
  const child=await lab.reproduceLabRun(r.runId,noKick),cs=source(child.runId);assert.equal(cs.version,s.version);assert.deepEqual(cs.earlyFaceObservation,policy);assert.equal(cs.relation,'retry-of');assert.equal(cs.parentRunId,r.runId);
  if(policy){const stripped=structuredClone(job.payload);delete stripped.intent.earlyFaceObservation;assert.throws(()=>c.assertLabRunPayload(stripped));}
 }
});

test('policy is a separate knob; dropping or repinning it cannot masquerade as a seed-only variant',async()=>{
 const policy=historical(),base=await admit({earlyFaceObservation:policy});
 const common={parentRunId:base.runId,variedKnob:'seed',seeds:[77]};
 const before=jobs.listActiveWorkflowPackageJobs().length;
 for(const extras of [common,{...common,earlyFaceObservation:offered}])await assert.rejects(admit(extras),/one|knob|earlyFaceObservation/i);
 assert.equal(jobs.listActiveWorkflowPackageJobs().length,before);
 const variant=await admit({...common,earlyFaceObservation:policy});assert.deepEqual(source(variant.runId).earlyFaceObservation,policy);
 const unopted=await admit({});const enabled=await admit({parentRunId:unopted.runId,variedKnob:'earlyFaceObservation',earlyFaceObservation:policy});
 assert.deepEqual(c.labRunKnobDifferences(source(unopted.runId),source(enabled.runId)),['earlyFaceObservation']);
 assert.deepEqual(jobs.getJob(unopted.runId).payload.bindings.filter(x=>x.slotId!=='outputPrefix'),jobs.getJob(enabled.runId).payload.bindings.filter(x=>x.slotId!=='outputPrefix'),'observation is not hidden render conditioning');
});

test('all actual ladder admission constructors preserve policy at both seeds and a changed slot',async()=>{
 const ladderServer=await import('../lib/lab/lab-ladder-server.ts'),ladderStore=await import('../lib/lab/lab-ladder-store.ts'),plan=await import('../lib/lab/lab-ladder-plan.ts');
 const policy=historical(),base=await admit({earlyFaceObservation:policy}),s=source(base.runId);
 const bases=[{runId:base.runId,seed:s.seed,label:'fixture'}],arms=[{index:0,knob:'control',value:null,packageId:s.packageId,expectedRevision:s.expectedRevision,label:'control'},{index:1,knob:'slot:width',value:896,packageId:s.packageId,expectedRevision:s.expectedRevision,label:'width'}];
 const spec={version:1,mode:s.mode,packageId:s.packageId,expectedRevision:s.expectedRevision,templateId:null,bases,arms,extraSeeds:[77],cells:plan.labLadderCells(bases,arms.length,[77]),verification:[]};
 const ladderId=randomUUID(),at=new Date().toISOString();ladderStore.insertLabLadder({ladderId,name:'constructor fixture',spec,createdAt:at});
 for(const cell of spec.cells){const id=await ladderServer.labLadderAdmitCell({ladderId,spec},cell,1,noKick),value=source(id);assert.equal(value.version,2);assert.deepEqual(value.earlyFaceObservation,policy);assert.equal(value.seed,cell.seed);assert.equal(value.slotValues.width,cell.arm?896:1024);assert.equal(ladderStore.advanceLabLadder(ladderId,{cursor:cell.ordinal,attempt:1},at),true);}
});

test('actual New seed and Change one thing constructors retain exact policy and absent v1 fields',async()=>{
 const {componentRuntime}=await import('./component-runtime.mjs');
 const ui=await componentRuntime({clientModules:['@/components/rnd/lab/change-one-thing']});
 const {labNewSeedBody}=await ui.load('@/components/rnd/lab/use-lab-run-actions');
 const {labChangeOneThingRequest}=await ui.load('@/components/rnd/lab/change-one-thing');
 for(const policy of [undefined,historical(),p.OFFERED_EARLY_FACE_STOP_POLICY]){
  const intent={...request(),seed:424242,negativePrompt:null,...(policy?{earlyFaceObservation:policy}:{})};delete intent.seeds;
  for(const body of [labNewSeedBody(intent,'base',77),labChangeOneThingRequest('base',intent,'seed',{seed:77}),labChangeOneThingRequest('base',intent,'prompt',{prompt:'changed'}),labChangeOneThingRequest('base',intent,'slot:width',{slot:{id:'width',value:896}})]){assert.deepEqual(body.earlyFaceObservation,policy);assert.equal(Object.hasOwn(body,'earlyFaceObservation'),policy!==undefined);}
  for(const malformed of [null,undefined,{}]){const bad={...intent,earlyFaceObservation:malformed};assert.throws(()=>labNewSeedBody(bad,'base',77));assert.throws(()=>labChangeOneThingRequest('base',bad,'seed',{seed:77}));}
 }
});
