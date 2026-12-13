import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sha256Hex,stableJsonSha256} from '@/lib/comfy/template-parity';
import {parsePrismAttentionRaw,bindPrismAttentionRaw,verifyAttentionCaptureBytes,parseAttentionJsonBytes} from '@/lib/receipts/prism-attention';
import {prismAttentionAuthorityFromReceipt} from '@/lib/receipts/prism-attention-authority';
import {parsePictureTextWitness} from '@/lib/lab/prism-picture-text-witness';
import { attentionReceiptFixture } from './prism-attention-receipt-fixtures.mjs';
import { parseAttentionSelection } from '@/lib/receipts/prism-attention-authority';
import { assertWorkflowModelManifestMatchesGraph, assertWorkflowModelDependencyVerificationMatchesManifest } from '@/lib/comfy/workflow-model-dependencies';
const clone=structuredClone,bytes=x=>new TextEncoder().encode(JSON.stringify(x));
const exact=b=>({utf8:Buffer.from(b).toString('utf8'),sha256:sha256Hex(b),byteLength:b.length});
function setup(stage='stage1'){
 // Exact final d73 CPU output bytes; this injected low-level graph declaration is a test authority,
 // not a registered revision or GPU execution. The separate receipt suite uses the static owner.
 const f=attentionReceiptFixture(),index=f.file(`${stage}/picture-text-v1/index.json`);
 const d=JSON.parse(index.toString()),runtime=clone(f.declaration.runtime);
 const tensor=f.file(`${stage}/picture-text-v1/picture-text-000.safetensors`),graph=clone(f.graph);
 const packageId='fixture-attention-research',rawSourceSha256=sha256Hex(JSON.stringify(graph)),revisionId=`${packageId}@sha256:${rawSourceSha256}`;
 const declaration={version:1,packageId,revisionId,rawSourceSha256,sourceGraph:clone(graph),outputRole:f.declaration.outputRole,slotPaths:[],runtime};
 const run=clone(f.run),source=clone(f.source);Object.assign(source,{packageId,expectedRevision:revisionId});
 const originalPackage=f.history.find(e=>e.link==='workflow-package').payload;
 const modelManifest=clone(originalPackage.modelManifest),modelVerification=clone(f.history.find(e=>e.link==='submitted-graph').payload.modelVerification);
 const output=f.history.find(e=>e.link==='output-artifact');
 const entries=[['workflow-package','initial:workflow-package',{contractVersion:1,packageId,revisionId,rawSourceSha256,sourceGraphSha256:stableJsonSha256(graph),resource:{type:'lab-run',id:run.id,sourceSnapshot:source,sourceSha256:stableJsonSha256(source)},modelManifest}],['declared-bindings','initial:declared-bindings',{contractVersion:1,slots:[]}],['submitted-graph','submitted-graph:accepted',{contractVersion:1,promptId:run.id,graph:clone(graph),graphSha256:stableJsonSha256(graph),modelVerification}],['executed-graph','executed-graph:terminal',{contractVersion:1,promptId:run.id,graph:clone(graph),graphSha256:stableJsonSha256(graph)}],['output-artifact',output.eventKey,clone(output.payload)]];
 const history=entries.map(([link,eventKey,payload])=>({runId:run.id,link,eventKey,state:'present',eventId:sha256Hex(eventKey),payload,payloadSha256:stableJsonSha256(payload)}));
 let modelCalls=0;
 const models={assertModels(manifest,g,verification){modelCalls++;assertWorkflowModelManifestMatchesGraph(manifest,g);assertWorkflowModelDependencyVerificationMatchesManifest(verification,manifest);},assertSourceBindings(value,slots){assert.deepEqual(value,source);assert.deepEqual(slots,[]);}};
 const authorities=()=>prismAttentionAuthorityFromReceipt(history,run,declaration,models);
 const tapProof=clone(f.observations().find(o=>o.authority.stage===stage).tapProof);
 function changedTapProof(descriptor){
  const proof=clone(tapProof),manifest=JSON.parse(proof.manifest.utf8),{files,...summary}=descriptor;
  manifest.streams=manifest.streams.map(s=>s.label===stage&&s.stream==='picture-text-v1'?{...summary,fileCount:files.length}:s);
  manifest.files=manifest.files.filter(f=>!(f.label===stage&&f.stream==='picture-text-v1')).concat(files.map(f=>({...f,label:stage,stream:'picture-text-v1',verified:true})));
  proof.manifest=exact(bytes(manifest));return proof;
 }
 return{d,runtime,index,tensor,graph,declaration,run,history,models,authorities,tapProof,changedTapProof,modelCalls:()=>modelCalls};
}
const rehash=e=>{e.payloadSha256=stableJsonSha256(e.payload);};
function repack(original,capture){
 const n=Number(original.readBigUInt64LE(0)),header=JSON.parse(original.subarray(8,8+n).toString());
 header.__metadata__.attentionCapture=JSON.stringify({...capture,artifact:null});
 const text=Buffer.from(JSON.stringify(header)),prefix=Buffer.alloc(8);prefix.writeBigUInt64LE(BigInt(text.length));
 const result=Buffer.concat([prefix,text,original.subarray(8+n)]);capture.artifact.bytes=result.length;capture.artifact.sha256=sha256Hex(result);return result;
}
test('actual private index bytes stay null-bound while detached projection binds each stage',()=>{
 for(const stage of ['stage1','stage2']){const f=setup(stage),before=Buffer.from(f.index),raw=parsePrismAttentionRaw(f.index,f.runtime),authority=f.authorities()[stage];
  assert.equal(f.modelCalls(),1);verifyAttentionCaptureBytes(raw.descriptor.attentionWitness.witness.capture,f.tensor);
  const observation=bindPrismAttentionRaw(raw,authority,f.tensor,f.tapProof);
  assert.equal(observation.projection.witness.identity.runId,f.run.id);assert.equal(observation.projection.witness.capture.identity.runId,f.run.id);
  assert.equal(raw.descriptor.identity.runId,null);assert.equal(raw.descriptor.attentionWitness.witness.identity.runId,null);assert.deepEqual(f.index,before);
  assert.equal(observation.raw.utf8,before.toString());assert.equal(observation.raw.sha256,sha256Hex(before));assert.ok(observation.raw.utf8.includes('25.0'));
  assert.throws(()=>parsePictureTextWitness(raw.descriptor.attentionWitness),/authority/);
  assert.deepEqual(parsePictureTextWitness(observation.projection),observation.projection);
 }
});
test('unknown cached origin remains an explicit unresolved observation and invents no tensor',()=>{
 const f=setup();Object.assign(f.d,{attentionWitness:{status:'unresolved',reason:'encoder did not execute in this prompt',witness:null},encoderOrigin:null,files:[]});delete f.d.conditioningBinding;
 const raw=parsePrismAttentionRaw(bytes(f.d),f.runtime),bound=bindPrismAttentionRaw(raw,f.authorities().stage1,null,f.changedTapProof(f.d));
 assert.deepEqual(bound.projection,f.d.attentionWitness);assert.equal(raw.descriptor.identity.runId,null);
 const foreign=f.authorities().stage1;foreign.runId=foreign.promptId='19000000-0000-4000-8000-000000000002';assert.throws(()=>bindPrismAttentionRaw(raw,foreign,null,f.changedTapProof(f.d)),/execution/);
});
test('raw JSON rejects duplicate keys, invalid UTF-8, size overflow and caller-bound Run IDs',()=>{
 assert.throws(()=>parseAttentionJsonBytes(new TextEncoder().encode('{"a":1,"a":2}')),/duplicate/);
 assert.throws(()=>parseAttentionJsonBytes(Uint8Array.of(0xff)));assert.throws(()=>parseAttentionJsonBytes(Uint8Array.of(32),0),/bound/);
 const f=setup();f.d.identity.runId=f.run.id;assert.throws(()=>parsePrismAttentionRaw(bytes(f.d),f.runtime),/unbound/);
});
test('new raw reader closes all witness/conditioning fields without changing historical bound reader',()=>{
 for(const mutate of [d=>d.attentionWitness.witness.encoder.extra='invented',d=>d.attentionWitness.witness.mapping.groups[0].other=1,d=>d.attentionWitness.witness.capture.actual.claim=0,d=>d.conditioningBinding.input.metadata.extra={bool:true},d=>d.files[0].verified=true]){
  const f=setup();mutate(f.d);assert.throws(()=>parsePrismAttentionRaw(bytes(f.d),f.runtime));
 }
});
test('raw runtime files, source pins and file table are exact authority',()=>{
 for(const mutate of [d=>d.sidecar.files['bridge.py']='0'.repeat(64),d=>d.conditioningBinding.sources['node_helpers.py']='0'.repeat(64),d=>d.files=[],d=>d.complete=false,d=>d.files[0].path='../outside']){
  const f=setup();mutate(f.d);assert.throws(()=>parsePrismAttentionRaw(bytes(f.d),f.runtime));
 }
});
test('bind rejects a different Run, FPS, selected occurrence, callback or conditioner tensor',()=>{
 for(const mutate of [a=>a.runId='another',a=>a.promptId='another',a=>a.fps=24,a=>a.selection.spans.reverse(),a=>a.selection.callbackIndex=1,a=>a.selection.queryRows=[0],a=>a.conditionerNode='other']){
  const f=setup(),raw=parsePrismAttentionRaw(f.index,f.runtime),authority=f.authorities().stage1;mutate(authority);assert.throws(()=>bindPrismAttentionRaw(raw,authority,f.tensor,f.tapProof));
 }
 const f=setup();for(const k of ['input','positiveOutput'])f.d.conditioningBinding[k].embedding.sha256='c'.repeat(64);
 const raw=parsePrismAttentionRaw(bytes(f.d),f.runtime);assert.throws(()=>bindPrismAttentionRaw(raw,f.authorities().stage1,f.tensor,f.changedTapProof(f.d)),/encoded tensor/);
});
test('capture verifies exact file/hash/header/ranges and conservative allocation budget',()=>{
 const f=setup(),raw=parsePrismAttentionRaw(f.index,f.runtime),c=raw.descriptor.attentionWitness.witness.capture;
 const corrupt=Buffer.from(f.tensor);corrupt[corrupt.length-1]^=1;assert.throws(()=>verifyAttentionCaptureBytes(c,corrupt),/identity/);
 const wrong=clone(c);wrong.actual.budgetBytes--;const altered=repack(f.tensor,wrong);assert.throws(()=>verifyAttentionCaptureBytes(wrong,altered),/budget/);
 const header=clone(c);header.artifact.tensors.selected_queries.shape[1]++;assert.throws(()=>verifyAttentionCaptureBytes(header,f.tensor));
});
test('immutable graph authority rejects absent/duplicate/moved execution and self-attested model verification',()=>{
 for(const mutate of [f=>f.history.pop(),f=>f.history.push(clone(f.history[2])),f=>{f.history[3].payload.graph['1006'].inputs.positive=['1008',0];rehash(f.history[3]);},f=>{f.history[2].payload.modelVerification={fixture:false};rehash(f.history[2]);},f=>f.run.promptId='other',f=>{f.history[0].payload.resource.sourceSnapshot.version='1';f.history[0].payload.resource.sourceSha256=stableJsonSha256(f.history[0].payload.resource.sourceSnapshot);rehash(f.history[0]);}]){
  const f=setup();mutate(f);assert.throws(f.authorities);
 }
});
test('trusted revision still rejects invalid topology after all graph/receipt/template hashes are recomputed',()=>{
 for(const [mutate,expected] of [[g=>g['1110'].inputs.positive=['1007',0],/guider\/sampler\/ticket/],[g=>g['1006'].inputs.ticket=['1008',1],/conditioner graph edge/],[g=>g['1230'].inputs.expected_sidecar_sha256='0'.repeat(64),/manifest declaration/],[g=>g['1022'].inputs.query_rows_json='[0,0]',/distinct integer rows/],[g=>g['1014'].inputs.value=24,/FPS binding/]]){
  const f=setup();mutate(f.graph);f.declaration.sourceGraph=clone(f.graph);f.declaration.rawSourceSha256=sha256Hex(JSON.stringify(f.graph));f.declaration.revisionId=`${f.declaration.packageId}@sha256:${f.declaration.rawSourceSha256}`;
  const p=f.history[0].payload;p.revisionId=f.declaration.revisionId;p.rawSourceSha256=f.declaration.rawSourceSha256;p.sourceGraphSha256=stableJsonSha256(f.graph);p.resource.sourceSnapshot.expectedRevision=p.revisionId;p.resource.sourceSha256=stableJsonSha256(p.resource.sourceSnapshot);rehash(f.history[0]);
  for(const e of f.history.slice(2,4)){e.payload.graph=clone(f.graph);e.payload.graphSha256=stableJsonSha256(f.graph);rehash(e);}
  assert.throws(f.authorities,expected);
 }
});

test('unknown mass cannot be reported as measured zero after all byte hashes are refreshed',()=>{
 const f=setup(),c=parsePrismAttentionRaw(f.index,f.runtime).descriptor.attentionWitness.witness.capture;
 c.actual.allMaskedRows=1;const changed=repack(f.tensor,c);
 assert.throws(()=>verifyAttentionCaptureBytes(c,changed),/unknown attention rows/);
});

test('a witnessed index cannot create a bound observation without actual captured bytes',()=>{
 const f=setup(),raw=parsePrismAttentionRaw(f.index,f.runtime),a=f.authorities().stage1;
 assert.throws(()=>bindPrismAttentionRaw(raw,a,null,f.tapProof),/captured bytes/);
});

test('raw snapshot cannot be relabeled after parsing even when its JSON remains valid',()=>{
 const f=setup(),raw=parsePrismAttentionRaw(f.index,f.runtime),authority=f.authorities().stage1;
 raw.sha256='0'.repeat(64);assert.throws(()=>bindPrismAttentionRaw(raw,authority,f.tensor,f.tapProof),/raw bytes/);
});


test('authority export uses the shared exact selection rules for duplicate keys and invalid Unicode',()=>{
 const guider={block_index:0,callback_index:0,query_rows_json:'[0]'};
 assert.throws(()=>parseAttentionSelection('hzero','[{"text":"wrong","text":"hzero","startUtf16":0,"endUtf16":5}]',guider),/duplicate/);
 for(const prompt of ['hzero\ud800','\udc00hzero','hze\ud800ro'])assert.throws(()=>parseAttentionSelection(prompt,JSON.stringify([{text:prompt,startUtf16:0,endUtf16:prompt.length}]),guider),/unpaired/);
 const prompt='🌟hzero\r\n';
 assert.deepEqual(parseAttentionSelection(prompt,JSON.stringify([{text:'hzero',startUtf16:2,endUtf16:7}]),guider),{spans:[{text:'hzero',startUtf16:2,endUtf16:7}],blockIndex:0,callbackIndex:0,queryRows:[0]});
});
