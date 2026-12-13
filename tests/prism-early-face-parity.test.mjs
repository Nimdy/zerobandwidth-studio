import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'early-face-parity-contract-'));
process.env.COCKPIT_DB_PATH=path.join(tmp,'cockpit.db');
for(const [key,name]of Object.entries({ZB_TEST_PROJECT_DATA_DIR:'projects',ZB_TEST_INGREDIENTS_DATA_DIR:'ingredients',COMFY_INPUT_DIR:'input',COMFY_OUTPUT_DIR:'output',COMFY_MODELS_DIR:'models'})){process.env[key]=path.join(tmp,name);fs.mkdirSync(process.env[key]);}
after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
const {cockpitDbPath}=await import('../lib/server/sqlite.ts');assert.equal(cockpitDbPath(),path.join(tmp,'cockpit.db'));
const {stableJsonSha256}=await import('../lib/comfy/template-parity.ts');
const {EARLY_FACE_PRISM_ROLES,validateEarlyFacePrismVerdict,parseExactPrismWorkloadScope,earlyFacePrismScopeSummary,earlyFacePrismScope,completedEarlyFaceWorkload}=await import('../lib/lab/prism-early-face-parity.ts');
const {readEarlyFacePrismRoleAuthority}=await import('../lib/lab/prism-early-face-parity-authority.ts');
const {readPrismParityTakeAuthority}=await import('../lib/lab/prism-parity-intake-server.ts');
const {parseExactPrismConfiguration,parseExactPrismCandidate}=await import('../lib/lab/prism-exact-configuration.ts');
const {earlyFaceParityFixture,eventFor}=await import('./prism-early-face-parity-fixtures.mjs');
const frozen=await earlyFaceParityFixture();
const fresh=()=>structuredClone(frozen.verdict);
const refreshReport=ref=>{const {bundle,...record}=ref.observation;const manifest={version:1,recordSha256:stableJsonSha256(record),images:record.tiny.frames};ref.observation.bundle={manifestSha256:stableJsonSha256(manifest),manifest};ref.payloadSha256=stableJsonSha256(ref.observation);};
test('six actual-shaped role authorities form a completed-workload candidate without a concurrency claim',()=>{
 const v=fresh(),scope=validateEarlyFacePrismVerdict(v,frozen.gate);
 assert.equal(scope.version,2);assert.equal(scope.sha256,v.workloadScope.sha256);
 assert.deepEqual(EARLY_FACE_PRISM_ROLES,['twin','tapControl','observe','arm','breaktest','repeat']);
 assert.equal(earlyFacePrismScopeSummary(scope).claim,'completed-observation-workload');
 assert.equal(earlyFacePrismScopeSummary(scope).concurrency,'not-established');
 assert.equal(JSON.stringify(earlyFacePrismScopeSummary(scope)).includes('kettle'),false);
 assert.throws(()=>parseExactPrismConfiguration(scope,frozen.gate.lane));
 assert.equal(parseExactPrismCandidate(v,frozen.gate).state,'invalid');
 assert.equal(fs.existsSync(path.join(tmp,'cockpit.db')),false,'extraction must not initialize a DB');
});
test('all six roles use immutable authorities; v1 entry point keeps refusing opted Runs',()=>{
 for(const role of EARLY_FACE_PRISM_ROLES){const id=frozen.verdict.runs[role].runId,a=readEarlyFacePrismRoleAuthority(role,id,frozen.gate,frozen.d);
  assert.equal(a.facts.workload.sourceVersion,['observe','arm'].includes(role)?2:1);
  assert.deepEqual(a.facts,frozen.verdict.runs[role]);
  if(['observe','arm'].includes(role)){assert.throws(()=>readPrismParityTakeAuthority(id,frozen.gate.prism,frozen.gate,frozen.d),/early face/);assert.equal(a.used.filter(e=>a.facts.workload.events.some(f=>f.eventId===e.eventId)).length,2);}
 }
});
for(const [name,mutate]of [
 ['missing control',v=>delete v.runs.tapControl],['duplicate role',v=>v.runs.tapControl.runId=v.runs.twin.runId],
 ['control video',v=>v.runs.tapControl.video='0'.repeat(64)],['control arm',v=>v.runs.tapControl.arms.prismArmNegative=1],
 ['control audio',v=>v.runs.tapControl.audio='0'.repeat(64)],['control seed',v=>v.runs.tapControl.seeds[0]=77],
 ['control source version',v=>v.runs.tapControl.workload.sourceVersion=2],['breaktest opt-in',v=>v.runs.breaktest.workload=v.runs.observe.workload],
 ['missing callback',v=>v.runs.observe.workload.events.pop()],['callback alias',v=>v.runs.arm.workload.events[1]=v.runs.arm.workload.events[0]],
 ['callback unavailable',v=>v.runs.arm.workload.events[0].observation.status='unavailable'],
 ['missing bundle',v=>v.runs.observe.workload.events[1].observation.bundle=null],
 ['foreign event digest',v=>v.runs.observe.workload.events[1].payloadSha256='0'.repeat(64)],
 ['unknown workload',v=>v.runs.observe.workload.extra='ignored'],['wrong scope',v=>v.workloadScope.sha256='0'.repeat(64)],
 ['control configuration',v=>v.runs.tapControl.configuration.slots.saveCrf=12],
 ['other manifest',v=>v.runs.arm.configuration.manifestSha256='0'.repeat(64)],
 ['other adapter',v=>v.runs.arm.configuration.slots.adapter='cockpit/'+ '0'.repeat(64)+'.safetensors'],
 ['other strength',v=>v.runs.arm.configuration.slots.adapterStrength=0],
 ['other text',v=>v.runs.arm.configuration.slots.prompt+='x'],['other geometry',v=>v.runs.observe.configuration.slots.width=960],
 ['one stage2 seed',v=>v.runs.arm.configuration.slots.stage2Seed=123],
])test(`v4 refuses ${name}`,()=>{const v=fresh();mutate(v);assert.throws(()=>validateEarlyFacePrismVerdict(v,frozen.gate));});
for(const [name,mutate]of [
 ['tiny Torch',p=>p.tiny.runtime.torch='other'],['face Pillow',p=>p.faces.runtime.pillow='other'],
 ['ORT version',p=>p.faces.instrument.runtime.onnxruntimeVersion='other'],['missing niceness',p=>p.tiny.runtime.observedNiceness=null],
 ['attempt alias',(p,v)=>p.attempt.token=v.runs.observe.workload.events[0].observation.attempt.token],
])test(`self-consistent report cannot hide ${name}`,()=>{
 const v=fresh(),ref=v.runs.observe.workload.events[1];mutate(ref.observation,v);
 // Keep embedded source runtime and cryptographic identities coherent to reach
 // the cross-callback runtime/attempt comparison rather than a stale SHA guard.
 ref.observation.faces.source.tinyRuntime=structuredClone(ref.observation.tiny.runtime);refreshReport(ref);
 assert.throws(()=>validateEarlyFacePrismVerdict(v,frozen.gate));
});
test('recorded times need not overlap Comfy or another callback; no cross-clock gate',()=>{
 const v=fresh();for(const role of ['observe','arm'])for(const ref of v.runs[role].workload.events){ref.observation.attempt.startedAt='2099-01-01T01:00:00.000Z';ref.observation.attempt.completedAt='2099-01-01T01:00:01.000Z';refreshReport(ref);}
 assert.doesNotThrow(()=>validateEarlyFacePrismVerdict(v,frozen.gate));
});
test('zero detected faces, equal callback content and nullable poses are not visual guards',()=>{
 const v=fresh();for(const role of ['observe','arm'])for(const ref of v.runs[role].workload.events){for(const frame of ref.observation.faces.frames)frame.faces=[];refreshReport(ref);}
 assert.doesNotThrow(()=>validateEarlyFacePrismVerdict(v,frozen.gate));
});
for(const [name,mutate]of [
 ['missing callback',s=>{const h=s.rows[s.runId].receipt.history;h.splice(h.findIndex(e=>e.eventKey.endsWith(':stage1:2')),1);}],
 ['forged accepted source',s=>eventFor(s,'observe','workflow-package').payload.resource.sourceSnapshot.prompt+='wrong'],
 ['final tap tensor SHA',s=>eventFor(s,'observe','measurements','measurements:cockpit-taps:v1').payload.measurements[0].value.files.find(f=>f.label==='stage1'&&f.stream==='tap'&&f.step===1).sha256='0'.repeat(64)],
 ['duplicate final callback',s=>{const files=eventFor(s,'observe','measurements','measurements:cockpit-taps:v1').payload.measurements[0].value.files;files.push(structuredClone(files.find(f=>f.label==='stage1'&&f.stream==='tap'&&f.step===1)));}],
 ['batched real pass',s=>{for(const link of ['submitted-graph','executed-graph'])eventFor(s,'observe',link).payload.graph['1022'].inputs.real_pass='batch-text-arm-with-real';s.refresh('observe');}],
 ['failed Run',s=>s.rows[s.runId].run.status='stopped'],
])test(`receipt role refuses ${name}`,async()=>{const s=await earlyFaceParityFixture();mutate(s);assert.throws(()=>readEarlyFacePrismRoleAuthority('observe',s.runId,s.gate,s.d));});
test('live index snapshot SHA is retained, not rewritten to a later index hash',()=>{
 const a=readEarlyFacePrismRoleAuthority('observe',frozen.runId,frozen.gate,frozen.d);
 for(const ref of a.facts.workload.events)assert.equal(ref.observation.tap.indexSha256,'f'.repeat(64));
});

for(const [name,mutate]of [
 ['control package',v=>v.runs.tapControl.packageId=v.runs.twin.packageId],
 ['control revision',v=>v.runs.tapControl.expectedRevision=v.runs.twin.expectedRevision],
 ['control pack',v=>v.runs.tapControl.taps.pack='0'.repeat(64)],
 ['control source pin',v=>v.runs.tapControl.taps.comfyuiSourcesMatch=false],
 ['control arm',v=>v.runs.tapControl.arms.prismArmNegative=1],
 ['control fractional arm',v=>v.runs.tapControl.arms.prismArmNegative=0.5],
 ['control seed facts',v=>v.runs.tapControl.seeds[0]=77],
 ['breaktest real pass',v=>v.runs.breaktest.taps.breakTestBatches=[[[1]]]],
 ['repeat lineage',v=>v.runs.repeat.lineage.parentRunId=v.runs.observe.runId],
])test(`failed v4 candidate still refuses ${name}`,()=>{const v=fresh();v.verdict='FAIL';v.certifies=[];mutate(v);assert.throws(()=>validateEarlyFacePrismVerdict(v,frozen.gate));});
test('valid failed candidate retains six-role scope without requiring equal video',()=>{const v=fresh();v.verdict='FAIL';v.certifies=[];v.runs.arm.video='0'.repeat(64);assert.equal(validateEarlyFacePrismVerdict(v,frozen.gate).sha256,v.workloadScope.sha256);});

test('zero-strength adapter configuration retains exact scope and is not rejected as an absent adapter',()=>{
 const v=fresh();for(const r of Object.values(v.runs))r.configuration.slots.adapterStrength=0;v.request.adapterStrength=0;
 const r=v.runs.observe,w=completedEarlyFaceWorkload(r.workload,{runId:r.runId,packageId:r.packageId,revisionId:r.expectedRevision,manifestSha256:r.configuration.manifestSha256});
 v.workloadScope=earlyFacePrismScope(r.configuration,w,frozen.gate.lane);assert.doesNotThrow(()=>validateEarlyFacePrismVerdict(v,frozen.gate));assert.notEqual(v.workloadScope.sha256,frozen.verdict.workloadScope.sha256);
});
test('plain configuration and changed historical explicit policy/runtime form distinct scopes without upgrading old v1 scope',()=>{
 const v=fresh(),r=v.runs.observe,w=completedEarlyFaceWorkload(r.workload,{runId:r.runId,packageId:r.packageId,revisionId:r.expectedRevision,manifestSha256:r.configuration.manifestSha256});
 const configuration=structuredClone(r.configuration);delete configuration.slots.adapter;delete configuration.slots.adapterStrength;
 const plain=earlyFacePrismScope(configuration,w,'t2v');assert.equal(plain.configuration.slots.adapter,undefined);assert.notEqual(plain.sha256,v.workloadScope.sha256);
 const changed=structuredClone(plain);changed.cpuRuntime.tiny.torch='another-recorded-version';const {sha256,...content}=changed;changed.sha256=stableJsonSha256(content);assert.notEqual(parseExactPrismWorkloadScope(changed,'t2v').sha256,plain.sha256);
 assert.throws(()=>parseExactPrismConfiguration(plain,'t2v'));
});
