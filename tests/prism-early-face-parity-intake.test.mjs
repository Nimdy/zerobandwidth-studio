import test,{after} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'early-face-parity-intake-'));process.env.COCKPIT_DB_PATH=path.join(tmp,'cockpit.db');after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
const {cockpitDbPath}=await import('../lib/server/sqlite.ts');assert.equal(cockpitDbPath(),path.join(tmp,'cockpit.db'));
const {earlyFaceParityFixture,eventFor}=await import('./prism-early-face-parity-fixtures.mjs');
const {ingestPrismParityVerdict}=await import('../lib/lab/prism-parity-intake-server.ts');
const {readCompletedEarlyFacePrismRuntimeRecords}=await import('../lib/lab/prism-early-face-parity-reader.ts');
const {readPrismFaceBundle}=await import('../lib/lab/prism-face-bundle-server.ts');
const {assertGenerationReceiptPayloadContract}=await import('../lib/receipts/contracts.ts');
const {stableJsonSha256,sha256Hex}=await import('../lib/comfy/template-parity.ts');
const {parseEarlyFacePrismCandidate}=await import('../lib/lab/prism-early-face-parity.ts');
const adopt=(s,result)=>{const write=s.writes.at(-1),event={...structuredClone(write),eventId:result.eventId,sequence:result.sequence,payloadSha256:stableJsonSha256(write.payload)};s.rows[s.runId].receipt.history.push(event);return event;};
test('same intake owner verifies six outputs/four bundles/final taps, exact bytes and original live index hashes',async()=>{
 const s=await earlyFaceParityFixture(),bytes=s.bytes(),r=await ingestPrismParityVerdict(s.runId,bytes,s.d);
 assert.equal(r.candidateState,'pass');assert.equal(r.scope.concurrency,'not-established');assert.equal(s.calls.filter(c=>c==='output').length,6);assert.equal(s.calls.filter(c=>c==='bundle').length,4);assert.ok(s.calls.filter(c=>c==='tap').length>50);
 const w=s.writes[0],v=w.payload.measurements[0].value;assert.ok(w.eventKey.startsWith('measurements:prism-parity:v2:'));assert.equal(v.source.content,new TextDecoder().decode(bytes));assert.equal(v.source.sha256,sha256Hex(bytes));assert.equal(v.receipts.length,6);assert.equal(v.scope.claim,'completed-observation-workload');
 assert.doesNotThrow(()=>assertGenerationReceiptPayloadContract('measurements','present',w.payload,{runId:s.runId,eventKey:w.eventKey}));assert.equal(JSON.stringify(r).includes('kettle'),false);
 const second=await ingestPrismParityVerdict(s.runId,bytes,s.d);assert.equal(second.inserted,false);assert.equal(second.eventId,r.eventId);
 assert.equal(fs.existsSync(path.join(tmp,'cockpit.db')),false);
});
for(const [name,change]of [
 ['bundle missing',s=>s.d.readFaceBundle=async()=>null],['bundle foreign',s=>{const b=[...s.bundles.values()][0];s.d.readFaceBundle=async()=>b;}],
 ['final tap SHA',s=>{const read=s.d.readTap;s.d.readTap=async(...a)=>({...await read(...a),sha256:'0'.repeat(64)});}],
 ['final tap length',s=>{const read=s.d.readTap;s.d.readTap=async(...a)=>({...await read(...a),bytes:{byteLength:1}});}],
 ['completed callback changed at commit',s=>s.d.commit=fn=>{s.rows[s.runId].receipt.history=s.rows[s.runId].receipt.history.filter(e=>!e.eventKey.endsWith(':stage1:2'));return fn();}],
 ['claimed successful text',s=>s.verdict.runs.tapControl.configuration.slots.prompt+='modified'],
])test(`v4 intake refuses ${name} without append`,async()=>{const s=await earlyFaceParityFixture();change(s);await assert.rejects(ingestPrismParityVerdict(s.runId,s.bytes(),s.d));assert.equal(s.writes.length,0);});
for(const [name,change]of [
 ['per-file',files=>files[0].bytes=256*1024*1024+1],['count',files=>{while(files.length<513)files.push({...files[0],path:'x'+files.length});}],['aggregate',files=>{while(files.length<33)files.push({...files[0],path:'x'+files.length});for(const f of files)f.bytes=256*1024*1024;}],
])test(`v4 ${name} budget refuses before byte reads`,async()=>{const s=await earlyFaceParityFixture(),e=eventFor(s,'tapControl','measurements','measurements:cockpit-taps:v1');change(e.payload.measurements[0].value.files);s.derive();await assert.rejects(ingestPrismParityVerdict(s.runId,s.bytes(),s.d),/bounded intake/);assert.equal(s.calls.includes('output'),false);assert.equal(s.calls.includes('bundle'),false);assert.equal(s.writes.length,0);});
test('bundle owner checks real synthetic PNG bytes and refuses later corruption',async()=>{
 const s=await earlyFaceParityFixture(),dir=path.join(tmp,'bundles');fs.mkdirSync(dir);
 for(const [sha,b]of s.bundles)fs.writeFileSync(path.join(dir,`${b.observation.authority.runId}-${sha}.bundle.json`),JSON.stringify(b));
 s.d.readFaceBundle=sha=>readPrismFaceBundle(sha,dir);await ingestPrismParityVerdict(s.runId,s.bytes(),s.d);
 const [sha,b]=[...s.bundles][0],bad=structuredClone(b);bad.images[0].png=Buffer.from('wrong').toString('base64');fs.writeFileSync(path.join(dir,`${b.observation.authority.runId}-${sha}.bundle.json`),JSON.stringify(bad));
 await assert.rejects(ingestPrismParityVerdict(s.runId,s.bytes(),s.d));assert.equal(s.writes.length,1);
});
test('v4 and historical v3 share one bounded intake reservation, identical retry shares work',async()=>{
 const s=await earlyFaceParityFixture(),identify=s.d.identify;let release;const barrier=new Promise(r=>release=r);s.d.identify=async ref=>{await barrier;return identify(ref);};
 const first=ingestPrismParityVerdict(s.runId,s.bytes(),s.d),second=ingestPrismParityVerdict(s.runId,s.bytes(),s.d);assert.equal(first,second);
 const old=(await import('./prism-parity-intake-fixtures.mjs')).setup();await assert.rejects(ingestPrismParityVerdict(old.runId,old.bytes(),old.d),e=>e.status===503);release();await first;assert.equal(s.writes.length,1);
});
test('receipt-backed v4 reader orders separate immutable candidates by server sequence, never caller time',async()=>{
 const passed=await earlyFaceParityFixture(),failed=await earlyFaceParityFixture();
 passed.verdict.finishedAt='2099-01-01T00:00:00Z';const first=await ingestPrismParityVerdict(passed.runId,passed.bytes(),passed.d),e1=adopt(passed,first);
 failed.verdict.verdict='FAIL';failed.verdict.certifies=[];failed.verdict.finishedAt='2000-01-01T00:00:00Z';const bench=eventFor(failed,'arm','measurements','measurements:lab-bench:v1');bench.payload.measurements[0].value.sha256='0'.repeat(64);failed.refresh('arm');failed.derive();
 const result=await ingestPrismParityVerdict(failed.runId,failed.bytes(),failed.d),e2=adopt(failed,{...result,eventId:'b'.repeat(64),sequence:56});
 const rows={...passed.rows,...failed.rows},d={...passed.d,readRun:id=>structuredClone(rows[id].run),readReceipt:id=>structuredClone(rows[id].receipt),list:()=>[{run_id:passed.runId,event_id:e1.eventId,sequence:e1.sequence},{run_id:failed.runId,event_id:e2.eventId,sequence:e2.sequence}]};
 const before=passed.calls.length,records=readCompletedEarlyFacePrismRuntimeRecords(passed.runId,d);assert.deepEqual(records.map(r=>r.state),['not-pass','pass']);assert.equal(records[0].sequence,56);assert.equal(records[0].certifies,false);assert.equal(records[0].scope.concurrency,'not-established');assert.equal(JSON.stringify(records).includes('kettle'),false);assert.ok(passed.calls.slice(before).every(c=>c==='models'));
 const unknown=structuredClone(records);assert.equal(unknown[0].finishedAt,'2000-01-01T00:00:00Z');
});
test('v4 reader rejects forged facts and foreign scope, while old or purged targets remain absent without list IO',async()=>{
 const s=await earlyFaceParityFixture(),r=await ingestPrismParityVerdict(s.runId,s.bytes(),s.d),event=adopt(s,r),d={...s.d,list:()=>[{run_id:s.runId,event_id:event.eventId,sequence:event.sequence}]};
 assert.equal(readCompletedEarlyFacePrismRuntimeRecords(s.runId,d).length,1);
 const original=event.payload.measurements[0].value.receipts[1].events[0].eventId;event.payload.measurements[0].value.receipts[1].events[0].eventId='0'.repeat(64);assert.throws(()=>readCompletedEarlyFacePrismRuntimeRecords(s.runId,d));event.payload.measurements[0].value.receipts[1].events[0].eventId=original;
 for(const id of [s.verdict.runs.twin.runId,s.verdict.runs.tapControl.runId])assert.deepEqual(readCompletedEarlyFacePrismRuntimeRecords(id,{...d,list:()=>{throw Error('must not query');}}),[]);
 s.rows[s.runId].run.purgedAt='2026-09-30T12:00:00Z';assert.deepEqual(readCompletedEarlyFacePrismRuntimeRecords(s.runId,{...d,list:()=>{throw Error('must not query');}}),[]);
});
test('v4 parser handles arbitrary non-JSON candidate cleanly',async()=>{const s=await earlyFaceParityFixture();for(const value of [undefined,NaN,()=>{},1n])assert.equal(parseEarlyFacePrismCandidate(value,s.gate).state,'invalid');});
