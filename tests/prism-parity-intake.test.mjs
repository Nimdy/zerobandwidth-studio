import test from 'node:test';
import assert from 'node:assert/strict';
import { stableJsonSha256, sha256Hex } from '../lib/comfy/template-parity.ts';
import { LAB_PRISM_GATES } from '../lib/comfy/ltx25-lab-prism-packages.ts';
import { assertWorkflowModelManifestMatchesGraph, assertWorkflowModelDependencyVerificationMatchesManifest } from '../lib/comfy/workflow-model-dependencies.ts';
import { ingestPrismParityVerdict, readPrismParityTakeAuthority } from '../lib/lab/prism-parity-intake-server.ts';
import { verdicts } from './fixtures/prism-exact-verdicts.mjs';
import { receiptFixtures } from './fixtures/prism-exact-receipts.mjs';
const gate=LAB_PRISM_GATES.find(g=>g.lane==='t2v-adapter');
const roles=['twin','observe','arm','breaktest','repeat'];
import { setup } from './prism-parity-intake-fixtures.mjs';
const event=(s,role,link,key)=>s.rows[s.verdict.runs[role].runId].receipt.history.find(e=>e.state==='present'&&e.link===link&&(!key||e.eventKey===key));
test('intake uses all five real-shaped authorities and existing model validators, exact original bytes, then ledger idempotency',async()=>{
 const s=setup(),raw=s.bytes(),r=await ingestPrismParityVerdict(s.runId,raw,s.d);assert.equal(r.inserted,true);assert.equal(r.candidateState,'pass');
 assert.equal(s.calls.filter(c=>c==='output').length,5);assert.equal(s.calls.filter(c=>c==='models').length,10);assert.ok(s.calls.filter(c=>c==='tap').length>50);
 assert.deepEqual(s.calls.slice(-2),['append','unlock']);assert.ok(s.calls.indexOf('lock')>s.calls.lastIndexOf('tap'));
 const value=s.writes[0].payload.measurements[0].value;assert.equal(value.source.content,new TextDecoder().decode(raw));assert.equal(value.source.sha256,sha256Hex(raw));assert.equal(value.source.byteLength,raw.byteLength);
 assert.equal(value.receipts.length,5);assert.equal(JSON.stringify(r).includes('kettle'),false);
 const second=await ingestPrismParityVerdict(s.runId,raw,s.d);assert.equal(second.inserted,false);assert.equal(second.sequence,r.sequence);assert.equal(s.saved.size,1);
});
test('actual original tiny CPU fixture cannot certify requested full-resolution geometry',async()=>{
 const s=setup({coherent:false});await assert.rejects(ingestPrismParityVerdict(s.runId,s.bytes(),s.d),/Decoded output geometry/);assert.equal(s.writes.length,0);
});
for(const [name,mutate] of [
 ['foreign route',s=>s.runId=s.verdict.runs.arm.runId],
 ['unfinished Run',s=>s.rows[s.runId].run.status='running'],
 ['wrong receipt identity',s=>s.rows[s.runId].receipt.runId='different'],
 ['executed prompt',s=>event(s,'observe','executed-graph').payload.promptId='different'],
 ['executed graph SHA',s=>event(s,'observe','executed-graph').payload.graphSha256='a'.repeat(64)],
 ['slot expected',s=>event(s,'observe','declared-bindings').payload.slots.find(x=>x.name==='adapterStrength').expected=0.8],
 ['verification',s=>event(s,'observe','submitted-graph').payload.modelVerification.artifacts[0].sha256='a'.repeat(64)],
 ['manifest bytes',s=>event(s,'observe','workflow-package').payload.modelManifest.artifacts[0].sha256='a'.repeat(64)],
 ['claimed original seed',s=>s.verdict.runs.observe.seeds[0]=77],
 ['claimed policy',s=>{for(const r of Object.values(s.verdict.runs))r.memoryPolicy='different';}],
 ['source lineage',s=>{const p=event(s,'repeat','workflow-package').payload;p.resource.sourceSnapshot.parentRunId=s.runId;}],
 ['bench other output',s=>event(s,'observe','measurements','measurements:lab-bench:v1').payload.artifactSha256='a'.repeat(64)],
 ['output receipt',s=>event(s,'observe','output-artifact').payload.sha256='a'.repeat(64)],
 ['tap other output',s=>event(s,'arm','measurements','measurements:cockpit-taps:v1').payload.artifactSha256='a'.repeat(64)],
 ['tap session',s=>event(s,'arm','measurements','measurements:cockpit-taps:v1').payload.measurements[0].value.session=s.runId],
 ['output drift',s=>s.d.identify=async()=>({sha256:'a'.repeat(64),byteLength:12})],
 ['missing tap',s=>s.d.readTap=async()=>({ok:false,status:410,error:'pruned'})],
 ['authority changes at commit',s=>s.d.commit=fn=>{s.rows[s.runId].receipt.memoryObservations[0].rig.memoryPolicy='changed';return fn();}],
 ['no receipt policy',s=>s.rows[s.runId].receipt.memoryObservations=[]],
])test(`intake refuses ${name} before any append`,async()=>{const s=setup();mutate(s);await assert.rejects(ingestPrismParityVerdict(s.runId,s.bytes(),s.d));assert.equal(s.writes.length,0);});
test('verified failure is retained as evidence and cannot be rewritten into PASS',async()=>{
 const s=setup();s.verdict.verdict='FAIL';s.verdict.certifies=[];
 s.verdict.runs.arm.video='b'.repeat(64);const e=event(s,'arm','measurements','measurements:lab-bench:v1');e.payload.measurements[0].value.sha256='b'.repeat(64);e.payloadSha256=stableJsonSha256(e.payload);
 const r=await ingestPrismParityVerdict(s.runId,s.bytes(),s.d);assert.equal(r.candidateState,'not-pass');
 s.verdict.verdict='PASS';s.verdict.certifies=[gate.prism];await assert.rejects(ingestPrismParityVerdict(s.runId,s.bytes(),s.d));assert.equal(s.writes.length,1);
});
test('bounded malformed input cannot reach an authority owner',async()=>{
 for(const bytes of [new Uint8Array(),new Uint8Array(262145),new Uint8Array([255]),new TextEncoder().encode('{')]){const s=setup();await assert.rejects(ingestPrismParityVerdict(s.runId,bytes,s.d));assert.deepEqual(s.calls,[]);}
});

for(const [name,mutate]of [
 ['negative size',files=>files[0].bytes=-1],['fractional size',files=>files[0].bytes=0.5],['unsafe integer',files=>files[0].bytes=Number.MAX_SAFE_INTEGER+1],['per-file cap',files=>files[0].bytes=256*1024*1024+1],
 ['count cap',files=>{while(files.length<513)files.push({...files[0],path:'extra-'+files.length});}],
 ['aggregate cap',files=>{while(files.length<33)files.push({...files[0],path:'extra-'+files.length});for(const file of files)file.bytes=256*1024*1024;}],
])test(`hostile tap ${name} is refused before any artifact read`,async()=>{
 const s=setup(),e=event(s,'observe','measurements','measurements:cockpit-taps:v1');mutate(e.payload.measurements[0].value.files);
 // Keep the supplied summary aligned so the test reaches the specific budget guard.
 s.verdict.runs.observe.taps.files=e.payload.measurements[0].value.files.length;
 await assert.rejects(ingestPrismParityVerdict(s.runId,s.bytes(),s.d),/bounded intake/);
 assert.equal(s.calls.includes('output'),false);assert.equal(s.calls.includes('tap'),false);assert.equal(s.calls.includes('append'),false);
});
test('identical concurrent intake shares one bounded read; another source is refused until settled',async()=>{
 const s=setup(),identify=s.d.identify;let release;const barrier=new Promise(resolve=>{release=resolve;});let entered=0;
 s.d.identify=async ref=>{entered++;if(entered===1)await barrier;return identify(ref);};
 const first=ingestPrismParityVerdict(s.runId,s.bytes(),s.d),second=ingestPrismParityVerdict(s.runId,s.bytes(),s.d);assert.equal(first,second);
 const other=new TextEncoder().encode(new TextDecoder().decode(s.bytes())+' ');
 await assert.rejects(ingestPrismParityVerdict(s.runId,other,s.d),e=>e.status===503);release();
 const [a,b]=await Promise.all([first,second]);assert.equal(a,b);assert.equal(entered,5);assert.equal(s.writes.length,1);
 assert.equal((await ingestPrismParityVerdict(s.runId,s.bytes(),s.d)).inserted,false);
});
test('tap reads are sequential and their buffers are not retained in the result or checkpoint',async()=>{
 const s=setup();let active=0,peak=0,count=0;const previous=s.d.readTap;
 s.d.readTap=async(...args)=>{active++;peak=Math.max(peak,active);count++;await Promise.resolve();const result=await previous(...args);active--;return result;};
 const result=await ingestPrismParityVerdict(s.runId,s.bytes(),s.d);assert.ok(count>50);assert.equal(peak,1);assert.equal(active,0);assert.ok(JSON.stringify(result).length<2000);assert.ok(s.bytes().length<256*1024);
});


for(const version of [1,2])test(`receipt-owned early observation workload v${version} refuses old intake before artifact reads`,async()=>{
 const s=setup(),e=event(s,'observe','workflow-package'),snapshot=e.payload.resource.sourceSnapshot;
 snapshot.version=version;snapshot.earlyFaceObservation={version:1,mode:'measure-only'};
 e.payload.resource.sourceSha256=stableJsonSha256(snapshot);s.rows[s.runId].run.sourceSha256=e.payload.resource.sourceSha256;e.payloadSha256=stableJsonSha256(e.payload);
 await assert.rejects(ingestPrismParityVerdict(s.runId,s.bytes(),s.d),/early face observation workload/);
 assert.equal(s.writes.length,0);assert.equal(s.calls.includes('output'),false);assert.equal(s.calls.includes('tap'),false);
});
