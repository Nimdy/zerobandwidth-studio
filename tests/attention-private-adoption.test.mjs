import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs,rmSync} from 'node:fs';
import path from 'node:path';
import runtimeFixture from './fixtures/prism-attention-runtime-v1.json' with {type:'json'};
import {attentionReceiptFixture,rehash} from './prism-attention-receipt-fixtures.mjs';
import {seedAttentionReceipt} from './prism-attention-ledger-fixtures.mjs';
import {cockpitDb} from '@/lib/server/sqlite';
import {sha256Hex,stableJsonSha256} from '@/lib/comfy/template-parity';
import {readGenerationReceipt} from '@/lib/receipts/read';
import {generationReceiptEventContent} from '@/lib/receipts/types';
import {readLabPrismTaps,readLabPrismMetadataBytes} from '@/lib/lab/lab-prism-taps-server';
import {recordLabPrismAttention,labPrismAttentionResponse} from '@/lib/lab/lab-prism-attention-server';
import {recordLabSettleEvidence} from '@/lib/lab/lab-settle-evidence-server';
import {GET} from '@/app/api/lab/runs/[id]/prism/attention/route';
assert.ok(process.env.NODE_TEST_CONTEXT&&process.env.COCKPIT_DB_PATH&&process.env.ZB_TEST_PROJECT_DATA_DIR&&process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
const oldFetch=globalThis.fetch;globalThis.fetch=()=>{throw Error('Attention adoption must not invoke network or inference');};after(()=>{globalThis.fetch=oldFetch;});
const outputDir=process.env.COMFY_OUTPUT_DIR,dbPath=process.env.COCKPIT_DB_PATH;
let db;
const rows=id=>db.prepare('SELECT * FROM generation_receipt_events WHERE run_id=? ORDER BY sequence').all(id);
async function within(work,prepare=null){
 const f=attentionReceiptFixture(),folder=path.join(outputDir,'cockpit-taps',f.run.id);
 try{
  for(const [name,b64] of Object.entries(runtimeFixture.filesBase64)){const file=path.join(folder,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,Buffer.from(b64,'base64'));}
  const output=Buffer.from('isolated synthetic output bytes; no real video claim');
  const out=f.history.find(e=>e.link==='output-artifact');out.payload.sha256=sha256Hex(output);out.payload.artifactId=`sha256:${out.payload.sha256}`;out.payload.byteLength=output.length;rehash(out);
  const file=path.join(outputDir,out.payload.locator.subfolder,out.payload.locator.filename);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,output);
  if(prepare)await prepare(f,folder);
  const taps=await readLabPrismTaps(f.run.id,outputDir);assert.equal(taps.cockpitVerified,true,taps.problems.join(';'));
  const event=f.history.find(e=>e.eventKey==='measurements:cockpit-taps:v1');event.payload.artifactSha256=out.payload.sha256;event.payload.measurements[0].value=taps.value;rehash(event);
  db=cockpitDb();const seeded=seedAttentionReceipt(db,f);await work({...seeded,folder,outputFile:file,output,taps});
 }finally{
  if(db){db.close();db=null;}delete globalThis.__zerobandwidthCockpitSqlite;delete globalThis.__zerobandwidthCockpitSqliteSchemaRevision;
  for(const tail of ['', '-wal','-shm'])rmSync(dbPath+tail,{force:true});await fs.rm(folder,{recursive:true,force:true});await fs.rm(path.join(outputDir,'fixture'),{recursive:true,force:true});
 }
}
const keys=r=>r.recorded.map(k=>k.split(':').at(-1));
test('private adoption uses real bounded file/ledger/runtime owners and records original null-ID bytes once',()=>within(async f=>{
 const before=rows(f.run.id),result=await recordLabPrismAttention(f.run.id);assert.deepEqual(keys(result),['stage1','stage2']);assert.deepEqual(result.skipped,[]);
 const receipt=readGenerationReceipt(f.run.id);assert.equal(receipt.status,'available',receipt.message);assert.equal(receipt.attentionObservations.length,2);
 for(const p of receipt.attentionObservations){assert.equal(p.raw.utf8,f.file(`${p.authority.stage}/picture-text-v1/index.json`).toString('utf8'));assert.equal(JSON.parse(p.raw.utf8).identity.runId,null);assert.equal(p.projection.witness.identity.runId,f.run.id);assert.equal(p.authority.outputSha256,sha256Hex(f.output));}
 const afterRows=rows(f.run.id);assert.deepEqual(afterRows.slice(0,before.length),before);
 await fs.rm(f.folder,{recursive:true,force:true});assert.deepEqual(keys(await recordLabPrismAttention(f.run.id)),['stage1','stage2']);assert.deepEqual(rows(f.run.id),afterRows,'retry uses immutable history even after pruning');
}));
test('GET reads immutable observations without file reads, inference or ledger changes',()=>within(async f=>{
 const empty=await GET({nextUrl:new URL('http://fixture/attention')},{params:Promise.resolve({id:f.run.id})});assert.equal(empty.status,200);assert.equal((await empty.json()).availability,'not-recorded');
 await recordLabPrismAttention(f.run.id);await fs.rm(f.folder,{recursive:true,force:true});const before=rows(f.run.id);
 const response=await GET({nextUrl:new URL('http://fixture/attention')},{params:Promise.resolve({id:f.run.id})});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');const body=await response.json();assert.equal(body.observations.length,2);assert.equal(body.availability,'recorded');assert.deepEqual(rows(f.run.id),before);
 assert.equal((await GET({nextUrl:new URL('http://fixture/attention?infer=1')},{params:Promise.resolve({id:f.run.id})})).status,400);
 assert.equal(labPrismAttentionResponse('../no').status,400);assert.equal(labPrismAttentionResponse('19000000-0000-4000-8000-000000000002').status,404);
}));
for(const [label,mutate]of[
 ['descriptor text',async f=>{const file=path.join(f.folder,'stage1/picture-text-v1/index.json');const d=JSON.parse(await fs.readFile(file,'utf8'));d.identity.nodeId='foreign';await fs.writeFile(file,JSON.stringify(d));}],
 ['capture bytes',async f=>{const file=path.join(f.folder,'stage1/picture-text-v1/picture-text-000.safetensors');const b=await fs.readFile(file);b[b.length-1]^=1;await fs.writeFile(file,b);}],
 ['capture pruning',async f=>fs.unlink(path.join(f.folder,'stage1/picture-text-v1/picture-text-000.safetensors'))],
 ['index pruning',async f=>fs.unlink(path.join(f.folder,'stage1/picture-text-v1/index.json'))],
])test(`stage evidence ${label} refuses that observation while preserving valid other stage`,()=>within(async f=>{
 await mutate(f);const result=await recordLabPrismAttention(f.run.id);assert.deepEqual(keys(result),['stage2']);assert.equal(result.skipped.length,1);assert.match(result.skipped[0],/^stage1:/);assert.equal(readGenerationReceipt(f.run.id).attentionObservations.length,1);
}));
for(const [label,mutate]of[
 ['manifest bytes',async f=>fs.appendFile(path.join(f.folder,'manifest.json'),' ')],
 ['loaded declaration',async f=>{const file=path.join(f.folder,'instrumentation/attention-declaration-v1/index.json');const d=JSON.parse(await fs.readFile(file,'utf8'));d.attentionDeclaration.observed.sidecar.sha256='0'.repeat(64);await fs.writeFile(file,JSON.stringify(d));}],
 ['output bytes',async f=>fs.writeFile(f.outputFile,Buffer.alloc(f.output.length,0))],
])test(`changed ${label} cannot acquire either observation`,()=>within(async f=>{const before=rows(f.run.id);await mutate(f);const result=await recordLabPrismAttention(f.run.id);assert.deepEqual(result.recorded,[]);assert.equal(result.skipped.length,2);assert.deepEqual(rows(f.run.id),before);}));
test('file replacement after its first read refuses before ledger append',()=>within(async f=>{
 let first=true;const before=rows(f.run.id);
 const result=await recordLabPrismAttention(f.run.id,{readMetadata:async(...args)=>{const r=await readLabPrismMetadataBytes(...args);if(first&&r.ok){first=false;await fs.appendFile(path.join(outputDir,'cockpit-taps',args[1]),' ');}return r;}});
 assert.equal(first,false);assert.deepEqual(result.recorded,[]);assert.equal(result.skipped.length,2);assert.deepEqual(rows(f.run.id),before);
}));
test('output replacement after first identity read refuses before append',()=>within(async f=>{
 const {identifyLocalArtifact}=await import('@/lib/projects/local-artifact-identity');let calls=0;const before=rows(f.run.id);
 const result=await recordLabPrismAttention(f.run.id,{identify:async ref=>{const r=await identifyLocalArtifact(ref);if(++calls===1)await fs.writeFile(f.outputFile,Buffer.alloc(f.output.length,1));return r;}});
 assert.ok(calls>=2);assert.deepEqual(result.recorded,[]);assert.deepEqual(rows(f.run.id),before);
}));
test('receipt authority drift between file reads and append refuses, with no permissive injected validator',()=>within(async f=>{
 const original=readGenerationReceipt(f.run.id);let calls=0;
 const changed=structuredClone(original),packageEvent=changed.history.find(e=>e.link==='workflow-package');packageEvent.payload.resource.sourceSnapshot.seed++;packageEvent.payload.resource.sourceSha256=stableJsonSha256(packageEvent.payload.resource.sourceSnapshot);rehash(packageEvent);
 const seed=packageEvent.payload.resource.sourceSnapshot.seed,bindings=changed.history.find(e=>e.link==='declared-bindings'),slot=bindings.payload.slots.find(s=>s.name==='seed');slot.expected=seed;rehash(bindings);
 for(const key of ['submitted-graph:accepted','executed-graph:terminal']){const e=changed.history.find(e=>e.eventKey===key);let node=e.payload.graph;for(const segment of slot.path.slice(0,-1))node=node[segment];node[slot.path.at(-1)]=seed;e.payload.graphSha256=stableJsonSha256(e.payload.graph);rehash(e);}
 // Both immutable snapshots independently satisfy the shared real authority.
 const {prismAttentionAuthoritiesFromHistory}=await import('@/lib/receipts/prism-attention-fold');prismAttentionAuthoritiesFromHistory(changed.history,f.run);
 const {readWorkflowPackageRuntimeCheckpoint}=await import('@/lib/receipts/workflow-package-runtime');
 const result=await recordLabPrismAttention(f.run.id,{readReceipt:()=>++calls%2===1?original:changed,checkpoint:input=>{const checkpoint=readWorkflowPackageRuntimeCheckpoint(input);if(calls%2===0){for(const [slot,key]of[['submitted','submitted-graph:accepted'],['executed','executed-graph:terminal']]){const e=changed.history.find(e=>e.eventKey===key);checkpoint[slot]={...checkpoint[slot],graph:e.payload.graph,graphSha256:e.payload.graphSha256};}checkpoint.slots=bindings.payload.slots;}return checkpoint;}});
 assert.ok(calls>1);assert.deepEqual(result.recorded,[]);assert.ok(result.skipped.some(s=>s.includes('authority changed')));assert.equal(readGenerationReceipt(f.run.id).attentionObservations.length,0);
}));
test('a real complete unresolved descriptor is recorded honestly without a fabricated capture',()=>within(async f=>{
 const result=await recordLabPrismAttention(f.run.id);assert.deepEqual(keys(result),['stage1','stage2']);const p=readGenerationReceipt(f.run.id).attentionObservations[0];assert.equal(p.projection.status,'unresolved');assert.equal(p.projection.witness,null);assert.equal(JSON.parse(p.raw.utf8).files.length,0);
},async(f,folder)=>{
 const indexFile=path.join(folder,'stage1/picture-text-v1/index.json'),d=JSON.parse(await fs.readFile(indexFile,'utf8'));
 d.attentionWitness={status:'unresolved',reason:'Synthetic cache-origin control: encoder did not execute in this prompt.',witness:null};d.encoderOrigin=null;delete d.conditioningBinding;d.files=[];await fs.writeFile(indexFile,JSON.stringify(d));
 const file=path.join(folder,'manifest.json'),m=JSON.parse(await fs.readFile(file,'utf8'));m.streams=m.streams.map(s=>s.label==='stage1'&&s.stream==='picture-text-v1'?{...Object.fromEntries(Object.entries(d).filter(([k])=>k!=='files')),fileCount:0}:s);m.files=m.files.filter(f=>f.label!=='stage1');await fs.writeFile(file,JSON.stringify(m));
}));
test('settle invokes the private writer after tap append only for the exact supported revision; evidence failure never fails output adoption',()=>within(async f=>{
 const events=[],calls=[];const input={runId:f.run.id,output:f.history.find(e=>e.link==='output-artifact').payload.locator,payload:{intent:{mode:'t2v'},package:{artifactId:f.declaration.packageId,expectedRevisionId:f.declaration.revisionId},output:{mediaKind:'video'},evidenceEpoch:f.epoch}};
 const deps={receiptOutputSha256:()=>sha256Hex(f.output),identify:async()=>({sha256:sha256Hex(f.output),byteLength:f.output.length}),digest:async()=>({video:{sha256:'c'.repeat(64)},audio:null,decoder:'synthetic'}),readTaps:async()=>f.taps,append:input=>{events.push(input.eventKey);return{inserted:true,event:{}};},attention:async id=>{calls.push(id);assert.ok(events.includes('measurements:cockpit-taps:v1'));return{recorded:['attention-fixture'],skipped:[]};}};
 const good=await recordLabSettleEvidence(input,deps);assert.deepEqual(calls,[f.run.id]);assert.ok(good.recorded.includes('attention-fixture'));
 calls.length=0;await recordLabSettleEvidence({...input,payload:{...input.payload,package:{...input.payload.package,expectedRevisionId:'foreign'}}},deps);assert.deepEqual(calls,[]);
 const failed=await recordLabSettleEvidence(input,{...deps,attention:async()=>{throw Error('retention fixture');}});assert.ok(failed.skipped.some(s=>s.includes('retention fixture')));assert.ok(failed.recorded.includes('measurements:cockpit-taps:v1'));
}));

test('GET rejects malformed reserved history without repairing immutable rows',()=>within(async f=>{
 const eventKey='measurements:prism-attention:v99:stage1',payload={contractVersion:1},payloadSha256=stableJsonSha256(payload),content=generationReceiptEventContent({runId:f.run.id,evidenceEpoch:f.epoch,eventKey,link:'measurements',state:'present',payloadSha256});
 db.prepare('INSERT INTO generation_receipt_events(schema_version,event_id,event_key,run_id,evidence_epoch,link,state,payload_sha256,payload_json,recorded_at) VALUES(1,?,?,?,?,?,?,?,?,?)').run(stableJsonSha256(content),eventKey,f.run.id,f.epoch,'measurements','present',payloadSha256,JSON.stringify(payload),'2026-09-30T00:00:00.000Z');
 const before=rows(f.run.id),response=await GET({nextUrl:new URL('http://fixture/attention')},{params:Promise.resolve({id:f.run.id})});assert.equal(response.status,409);assert.equal(response.headers.get('cache-control'),'no-store');assert.deepEqual(rows(f.run.id),before);
}));

test('receipt projection cannot disagree with the existing runtime checkpoint owner',()=>within(async f=>{
 const {readWorkflowPackageRuntimeCheckpoint}=await import('@/lib/receipts/workflow-package-runtime');const before=rows(f.run.id);
 const result=await recordLabPrismAttention(f.run.id,{checkpoint:input=>{const c=readWorkflowPackageRuntimeCheckpoint(input);c.executed.graphSha256='0'.repeat(64);return c;}});
 assert.deepEqual(result.recorded,[]);assert.ok(result.skipped.every(s=>s.includes('runtime checkpoint authority differs')));assert.deepEqual(rows(f.run.id),before);
}));

// A byte recheck must refuse changed content even when a filesystem coalesces
// two writes into one metadata timestamp tick; no timing/sleep assumption.
test('same-size descriptor replacement after snapshot fails final byte verification',()=>within(async f=>{
 let changed=false;const result=await recordLabPrismAttention(f.run.id,{readMetadata:async(...args)=>{const r=await readLabPrismMetadataBytes(...args);if(!changed&&r.ok&&args[1].endsWith('/stage1/picture-text-v1/index.json')){changed=true;await fs.writeFile(path.join(outputDir,'cockpit-taps',args[1]),Buffer.alloc(r.bytes.length,32));}return r;}});
 assert.equal(changed,true);assert.deepEqual(keys(result),['stage2']);assert.equal(readGenerationReceipt(f.run.id).attentionObservations.length,1);
}));
