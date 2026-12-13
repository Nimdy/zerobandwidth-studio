import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createEarlyFaceSession} from '@/lib/lab/prism-face-session';
import {prismFaceFixture} from './prism-face-fixtures.mjs';
const copy=x=>structuredClone(x);
const turn=()=>new Promise(resolve=>setImmediate(resolve));
async function until(fn){for(let i=0;i<150;i++){if(fn())return;await turn();}assert.fail('bounded observation did not settle');}
async function setup(options={}){
 const f=await prismFaceFixture();let state=options.checkpoint??null,live=true;const calls={decode:[],measure:[],publish:[],receipt:[],errors:[],persist:[]};
 const input={authority:f.authority,generation:2,checkpoint:state,assertLive(){if(!live)throw Error('lease lost');},persist(v){state=copy(v);calls.persist.push(copy(v));},publishReceipt(v,next){calls.receipt.push(copy(v));state=copy(next);},unavailable(v){calls.errors.push(v);},...options.input};
 const deps={readTap:async()=>f.tap,decode:async v=>{calls.decode.push(v.callbackIndex);return{status:'available',preview:f.tiny(v.callbackIndex)};},measure:async v=>{calls.measure.push(v.callbackIndex);return{status:'available',measurement:f.measurement(v.callbackIndex)};},publish:async(record,images,assertLive)=>{assertLive();calls.publish.push(copy(record));return{...record,bundle:null};},recover:async()=>null,token:randomUUID,now:()=>new Date('2026-09-30T10:00:02.000Z'),...options.deps};
 const session=createEarlyFaceSession(input,deps);return{f,session,calls,state:()=>state,lose(){live=false;},deps};
}
test('worker ticks are nonblocking and two equal tensors get unique callback attempts and raw facts',async()=>{
 const s=await setup();s.session.tick();await until(()=>s.state().slots[0].state==='appended');s.session.tick();await until(()=>s.state().slots[1].state==='appended');await s.session.seal('execution completed');
 assert.deepEqual(s.calls.decode,[1,2]);assert.deepEqual(s.calls.measure,[1,2]);assert.equal(s.calls.receipt.length,2);assert.notEqual(s.calls.receipt[0].attempt.token,s.calls.receipt[1].attempt.token);assert.equal(s.calls.receipt[0].tap.sha256,s.calls.receipt[1].tap.sha256);
 assert.deepEqual(s.calls.receipt.map(x=>x.samplerStep),[2,3]);assert.equal(s.calls.receipt[0].faces.frames[0].faces[0].confidence,0);assert.equal(s.calls.receipt[0].faces.frames[0].faces[0].poseDeg,null);assert.deepEqual(s.calls.receipt[0].faces.frames[1].faces,[]);assert.equal(s.state().sealed,true);s.session.tick();await turn();assert.equal(s.calls.decode.length,2);
});
test('manual Stop is immediate, aborts bounded CPU, and never publishes its late pixels',async()=>{
 let finish,signal;const s=await setup({deps:{decode:async(_,{signal:sig})=>{signal=sig;return new Promise(resolve=>finish=resolve);}}});
 s.session.tick();await until(()=>finish);s.session.stop('artist Stop requested');assert.equal(signal.aborted,true);const sealed=s.session.seal('execution interrupted');finish({status:'available',preview:s.f.tiny()});await sealed;
 assert.equal(s.calls.measure.length,0);assert.equal(s.calls.publish.length,0);assert.deepEqual(s.calls.receipt.map(r=>r.status),['cancelled','cancelled']);assert.ok(s.calls.receipt.every(r=>r.reason==='artist Stop requested'));
});
test('lease loss and disposed generations cannot publish late child results',async()=>{
 for(const ending of ['lease','dispose']){let finish;const s=await setup({deps:{decode:async()=>new Promise(resolve=>finish=resolve)}});s.session.tick();await until(()=>finish);const count=s.calls.persist.length;if(ending==='lease')s.lose();else s.session.dispose();finish({status:'available',preview:s.f.tiny()});await turn();await turn();assert.equal(s.calls.persist.length,count);assert.equal(s.calls.receipt.length,0);assert.equal(s.calls.publish.length,0);}
});
test('unsupported historical pins remain frozen and unavailable before any inference',async()=>{
 const s=await setup({input:{}});s.session.dispose();const authority=copy(s.f.authority);authority.policy.face.codeSha256='a'.repeat(64);const {stableJsonSha256}=await import('@/lib/comfy/template-parity');authority.policySha256=stableJsonSha256(authority.policy);
 const next=await setup({input:{authority}});next.session.tick();await until(()=>next.state().slots[0].state==='appended');assert.equal(next.calls.decode.length,0);assert.equal(next.calls.measure.length,0);assert.match(next.calls.receipt[0].reason,/differs from the installed instrument/);assert.equal(next.calls.receipt[0].authority.policy.face.codeSha256,'a'.repeat(64));next.session.dispose();
});
test('persisted running attempt replays its exact complete bundle without new inference',async()=>{
 const f=await prismFaceFixture(),record=f.record(),observation={...record,bundle:null};let state={version:1,authority:f.authority,revision:3,sealed:false,slots:[{callbackIndex:1,state:'running',token:record.attempt.token,startedAt:record.attempt.startedAt,tap:record.tap,observation:null,appendError:null},{callbackIndex:2,state:'waiting',token:null,startedAt:null,tap:null,observation:null,appendError:null}]};
 const appended=[],errors=[];let probes=0;const session=createEarlyFaceSession({authority:f.authority,generation:4,checkpoint:state,assertLive(){},persist(v){state=copy(v)},publishReceipt(v,next){appended.push(copy(v));state=copy(next)},unavailable:x=>errors.push(x)},{recover:async(runId,token)=>{assert.equal(runId,f.runId);assert.equal(token,record.attempt.token);return{observation,images:[]};},readTap:async()=>null,decode:async()=>{probes++;throw Error('must not rerun')}});
 session.tick();await until(()=>appended.length===1);assert.deepEqual(appended[0],observation);assert.equal(appended[0].attempt.workerGeneration,1);assert.equal(probes,0);assert.deepEqual(errors,[]);session.dispose();
});
test('interrupted attempt with no cursor records explicit unavailable and never reruns it',async()=>{
 const f=await prismFaceFixture(),r=f.record();let state={version:1,authority:f.authority,revision:1,sealed:false,slots:[{callbackIndex:1,state:'running',token:r.attempt.token,startedAt:r.attempt.startedAt,tap:r.tap,observation:null,appendError:null},{callbackIndex:2,state:'waiting',token:null,startedAt:null,tap:null,observation:null,appendError:null}]},reads=0;const reports=[];
 const session=createEarlyFaceSession({authority:f.authority,generation:9,checkpoint:state,assertLive(){},persist:x=>state=copy(x),publishReceipt:(v,next)=>{reports.push(v);state=copy(next)},unavailable(){}},{now:()=>new Date("2026-09-30T10:00:02.000Z"),recover:async()=>null,readTap:async()=>{reads++;return null;},decode:async()=>{throw Error('must not rerun')}});session.tick();await until(()=>reports.length===1);assert.equal(reports[0].status,'unavailable');assert.match(reports[0].reason,/no inference was repeated/);assert.equal(reports[0].callbackIndex,1);assert.equal(reads,1);session.dispose();
});
test('an append refusal preserves exact sealed facts for crash replay',async()=>{
 let fail=true;const s=await setup({input:{publishReceipt(v,next){if(fail)throw Error('ledger temporarily unavailable');}}});s.session.tick();await until(()=>s.state().slots[0].appendError);const sealed=copy(s.state());assert.equal(sealed.slots[0].state,'sealed');assert.match(sealed.slots[0].appendError,/ledger temporarily unavailable/);s.session.dispose();
 const replay=[];let state=sealed;const next=createEarlyFaceSession({authority:s.f.authority,generation:3,checkpoint:sealed,assertLive(){},persist:v=>state=copy(v),publishReceipt:(v,n)=>{replay.push(copy(v));state=copy(n)},unavailable(){}},{readTap:async()=>null,recover:async()=>{throw Error('sealed needs no picture read')},decode:async()=>{throw Error('sealed needs no decode')}});next.tick();await until(()=>replay.length===1);assert.deepEqual(replay[0],sealed.slots[0].observation);assert.equal(state.slots[0].state,'appended');next.dispose();
});
test('missing tap is not a zero-face measurement; terminal closure makes both callbacks explicit',async()=>{
 const s=await setup({deps:{readTap:async()=>null}});s.session.tick();await turn();assert.equal(s.calls.receipt.length,0);await s.session.seal('render failed before callbacks');assert.deepEqual(s.calls.receipt.map(x=>[x.status,x.tap,x.faces]),[['cancelled',null,null],['cancelled',null,null]]);assert.equal(s.calls.decode.length,0);
});
test('invalid checkpoint is preserved and no child starts',async()=>{
 const f=await prismFaceFixture(),bad={version:1,authority:f.authority,revision:0,sealed:false,slots:[]};let writes=0,reads=0;const errors=[];const s=createEarlyFaceSession({authority:f.authority,generation:1,checkpoint:bad,assertLive(){},persist(){writes++},publishReceipt(){writes++},unavailable:e=>errors.push(e)},{readTap:async()=>{reads++;return null}});s.tick();await s.seal('done');assert.equal(writes,0);assert.equal(reads,0);assert.match(errors[0],/Malformed/);
});

test('picture capacity failure preserves valid facts; provenance/pixel failure cannot become measured facts',async()=>{
 const {PrismFaceBundleValidationError}=await import('@/lib/lab/prism-face-bundle-server');
 for(const invalid of [false,true]){const s=await setup({deps:{publish:async()=>{throw invalid?new PrismFaceBundleValidationError('RGB identity differs'):new Error('cache is full');}}});s.session.tick();await until(()=>s.state().slots[0].state==='appended');const fact=s.calls.receipt[0];assert.equal(fact.bundle,null);assert.equal(fact.status,invalid?'unavailable':'measured');assert.equal(fact.faces===null,invalid);assert.equal(fact.tiny===null,invalid);s.session.dispose();}
});

test('restoration refuses malformed frozen inputs, duplicate attempts and pending work marked sealed',async()=>{
 const f=await prismFaceFixture(),r=f.record(),original={version:1,authority:f.authority,revision:1,sealed:false,slots:[{callbackIndex:1,state:'running',token:r.attempt.token,startedAt:r.attempt.startedAt,tap:r.tap,observation:null,appendError:null},{callbackIndex:2,state:'waiting',token:null,startedAt:null,tap:null,observation:null,appendError:null}]};
 for(const change of [x=>x.slots[0].tap.sha256='invalid',x=>x.slots[0].startedAt='not-a-date',x=>x.sealed=true,x=>x.slots[1]={...copy(x.slots[0]),callbackIndex:2},x=>x.extra='unrecognized']){const checkpoint=copy(original);change(checkpoint);const errors=[];let writes=0;const session=createEarlyFaceSession({authority:f.authority,generation:1,checkpoint,assertLive(){},persist(){writes++},publishReceipt(){writes++},unavailable:x=>errors.push(x)},{readTap:async()=>assert.fail('invalid checkpoint must never read a tap')});session.tick();await session.seal('done');assert.equal(writes,0);assert.equal(errors.length,1);}
});
test('recovered bundle must match the exact frozen start timestamp, not just callback and token',async()=>{
 const f=await prismFaceFixture(),r=f.record();let state={version:1,authority:f.authority,revision:1,sealed:false,slots:[{callbackIndex:1,state:'running',token:r.attempt.token,startedAt:r.attempt.startedAt,tap:r.tap,observation:null,appendError:null},{callbackIndex:2,state:'waiting',token:null,startedAt:null,tap:null,observation:null,appendError:null}]};const wrong={...r,attempt:{...r.attempt,startedAt:'2026-09-30T09:00:00.000Z'},bundle:null},reports=[];
 const session=createEarlyFaceSession({authority:f.authority,generation:2,checkpoint:state,assertLive(){},persist:v=>state=copy(v),publishReceipt:(v,next)=>{reports.push(v);state=copy(next)},unavailable(){}},{recover:async()=>({observation:wrong,images:[]}),readTap:async()=>null,now:()=>new Date('2026-09-30T10:00:02.000Z')});session.tick();await until(()=>reports.length);assert.equal(reports[0].status,'unavailable');assert.equal(reports[0].faces,null);assert.equal(reports[0].attempt.startedAt,r.attempt.startedAt);session.dispose();
});
