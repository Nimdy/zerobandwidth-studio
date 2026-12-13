import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './prism-parity-intake-fixtures.mjs';
import { LAB_PRISM_GATES } from '../lib/comfy/ltx25-lab-prism-packages.ts';
import { stableJsonSha256 } from '../lib/comfy/template-parity.ts';
import { ingestPrismParityVerdict, readPrismParityTakeAuthority } from '../lib/lab/prism-parity-intake-server.ts';
import { readExactPrismRuntimeRecords } from '../lib/lab/prism-parity-reader-server.ts';
import { labPrismCertification } from '../lib/lab/prism-parity-verdicts.ts';
import { parseExactPrismConfiguration, exactPrismScopeSummary } from '../lib/lab/prism-exact-configuration.ts';
async function reading(){
 const s=setup(),gate=LAB_PRISM_GATES.find(g=>g.lane==='t2v-adapter'),listed=[];
 const target={gate,...readPrismParityTakeAuthority(s.runId,gate.prism,gate,s.d)};
 const d={...s.d,currentTake:id=>id===s.runId?target:null,list:sha=>{assert.equal(sha,stableJsonSha256(target.facts.configuration));return listed;}};
 async function adopt(sequence=55){
  await ingestPrismParityVerdict(s.runId,s.bytes(),s.d);
  const input=s.writes.at(-1),event={...structuredClone(input),eventId:String(sequence).padStart(64,'0'),sequence,payloadSha256:stableJsonSha256(input.payload)};
  s.rows[s.runId].receipt.history.push(event);listed.unshift({run_id:s.runId,event_id:event.eventId,sequence});return event;
 }
 const facts={exactDecodedScope:{decoder:target.facts.decoder,frames:target.facts.frames,pixelFormat:target.facts.pixelFormat},packageId:gate.prism,revisionId:target.facts.expectedRevision,tapsPackSha256:target.facts.taps.pack,tapsVerified:true,arms:['deaf'],memoryPolicy:target.facts.memoryPolicy,decodedPlanesSha256:target.facts.video,exactConfiguration:parseExactPrismConfiguration(target.facts.configuration,gate.lane)};
 return {...s,gate,d,adopt,facts,listed,target};
}
test('runtime reader reconstructs adopted private source and five receipt authorities without artifact IO',async()=>{
 const s=await reading();await s.adopt();s.calls.length=0;
 const records=readExactPrismRuntimeRecords(s.runId,s.d);assert.equal(records.length,1);assert.equal(records[0].state,'pass',records[0].problems.join(';'));
 assert.equal(records[0].receiptEvidence.sequence,55);assert.equal(labPrismCertification(s.facts,records).video.standing,'observational');
 assert.deepEqual(s.calls,Array(5).fill('models'));assert.equal(JSON.stringify(exactPrismScopeSummary(records[0].exactConfiguration)).includes(s.verdict.runs.observe.configuration.slots.prompt),false);
});
test('legacy/unavailable target returns absent before any list or receipt read',()=>{
 const d={currentTake:()=>null,list:()=>{throw Error('must not query');},readReceipt:()=>{throw Error('must not read');}};
 assert.deepEqual(readExactPrismRuntimeRecords('old-run',d),[]);
});
test('newer server sequence FAIL cannot fall back to a previous PASS or use client timestamps',async()=>{
 const s=await reading();await s.adopt(55);s.verdict.verdict='FAIL';s.verdict.certifies=[];s.verdict.finishedAt='2000-01-01T00:00:00Z';await s.adopt(56);
 const records=readExactPrismRuntimeRecords(s.runId,s.d);assert.equal(records.length,2);assert.equal(labPrismCertification(s.facts,records).video.standing,'unverified-observation');
});
for(const [name,change,pattern]of [
 ['original bytes',e=>e.payload.measurements[0].value.source.content+=' ',/content address/],
 ['scope hash',e=>e.payload.measurements[0].value.scope.sha256='f'.repeat(64),/scope/],
 ['receipt event authority',e=>e.payload.measurements[0].value.receipts[2].events[0].payloadSha256='f'.repeat(64),/references/],
 ['original output hash',e=>e.payload.artifactSha256='f'.repeat(64),/another original output/],
 ['role identity',e=>e.payload.measurements[0].value.receipts[2].role='twin',/role\/Run/],
])test(`reader refuses changed ${name} rather than returning older proof`,async()=>{
 const s=await reading();await s.adopt(55);const e=await s.adopt(56);change(e);
 assert.throws(()=>readExactPrismRuntimeRecords(s.runId,s.d),pattern);
});
test('changed receipt-owned output authority and purged proof refuse readback',async()=>{
 const s=await reading();await s.adopt();const row=s.rows[s.verdict.runs.twin.runId];row.run.output.sha256='f'.repeat(64);
 assert.throws(()=>readExactPrismRuntimeRecords(s.runId,s.d),/output differs/);
 row.run.purgedAt='2026-09-30T01:00:00Z';assert.throws(()=>readExactPrismRuntimeRecords(s.runId,s.d),/completed Lab Run/);
});
test('reader refuses ambiguous unbounded adoption history rather than truncating into a PASS',async()=>{
 const s=await reading();await s.adopt();const one=s.listed[0];s.listed.push(...Array(100).fill(one));assert.throws(()=>readExactPrismRuntimeRecords(s.runId,s.d),/bounded reader/);
});
