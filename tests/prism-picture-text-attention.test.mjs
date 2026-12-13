import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePictureTextCapture, parsePictureTextMapping, pictureTextCaptureSummary } from '../lib/lab/prism-picture-text-attention.ts';
import { cpuCapture } from './fixtures/prism-picture-text-cpu.mjs';
const fresh=()=>structuredClone(cpuCapture);
test('actual tiny-CPU observer record round trips with explicit unqualified meaning and private rows',()=>{
 const record=parsePictureTextCapture(fresh());assert.equal(record.status,'captured');assert.equal(record.mapping.tokenizerClass,'Gemma4UnifiedTokenizer');assert.equal(record.mapping.connectorWitness,'cpu-fixture');assert.equal(record.actual.heads,2);assert.deepEqual(record.actual.massShape,[1,2,3,4]);assert.equal(record.actualCallbackIndex,2);
 const summary=pictureTextCaptureSummary(record);assert.equal(JSON.stringify(summary).includes('hzero'),false);assert.equal('mapping' in summary,false);assert.match(summary.qualification,/unqualified/);
});
test('unresolved records preserve unknown runtime facts without inventing an artifact, mask, head count or callback',()=>{
 const v=fresh();v.status='unresolved';v.reason='Runtime token rows not witnessed';v.actual=null;v.actualCallbackIndex=null;v.artifact=null;v.mapping={status:'unresolved',reason:'Connector alignment missing'};
 const parsed=parsePictureTextCapture(v);assert.equal(parsed.actual,null);assert.equal(parsed.artifact,null);assert.equal(parsed.actualCallbackIndex,null);assert.equal(parsed.mapping.status,'unresolved');
 const falseCapture={...v,status:'captured',reason:null};assert.throws(()=>parsePictureTextCapture(falseCapture));
});
for(const [name,change]of [
 ['foreign prompt artifact',v=>v.artifact.path=v.artifact.path.replace('cpu-fixture-prompt','foreign')],
 ['wrong source pin',v=>v.sources[Object.keys(v.sources)[0]]='f'.repeat(64)],
 ['missing observer bytes',v=>delete v.observerSha256],
 ['wrong attention module',v=>v.target.modulePath='transformer_blocks.0.audio_attn2'],
 ['shape inference',v=>v.target.queryGrid=null],
 ['unwitnessed flattening order',v=>v.target.gridWitness=null],
 ['missing callback witness',v=>v.actualCallbackIndex=null],
 ['guessed heads',v=>v.actual.heads=32],
 ['mask omitted',v=>v.actual.mask=null],
 ['claimed unknown scale',v=>v.actual.scale=null],
 ['foreign backend',v=>v.actual.backend='attention_sage'],
 ['budget overflow',v=>v.actual.budgetBytes=v.limits.maxBytes+1],
 ['underdeclared bytes',v=>v.actual.copiedBytes=1],
 ['extra full scores',v=>v.artifact.tensors.all_scores={shape:[1,32,32640,1024],dtype:'float32'}],
 ['masked zero claim',v=>v.actual.allMaskedRows=-1],
 ['Gemma3 assumptions',v=>v.mapping.tokenizerClass='Gemma3Tokenizer'],
 ['wrong tokenizer bytes',v=>v.mapping.tokenizerSha256='f'.repeat(64)],
 ['actual token ID drift',v=>v.mapping.tokens[0].id+=1],
 ['first occurrence reused',v=>v.mapping.groups[1].columns=v.mapping.groups[0].columns],
 ['register rows treated as words',v=>v.mapping.groups[0].columns=[v.mapping.registerColumns[0]]],
 ['invented connector alignment',v=>v.mapping.connectorWitness='inferred-from-shape'],
 ['raw text changed',v=>v.mapping.prompt+=' altered'],
 ['missing register partition',v=>v.mapping.registerColumns.pop()],
])test(`private contract rejects ${name}`,()=>{const v=fresh();change(v);assert.throws(()=>parsePictureTextCapture(v));});
test('offset-based occurrences remain distinct even when tokenizer IDs repeat',()=>{
 const m=parsePictureTextMapping(fresh().mapping);assert.equal(m.groups.length,2);assert.equal(m.groups[0].text,m.groups[1].text);assert.ok(m.groups[0].startUtf16<m.groups[1].startUtf16);assert.ok(m.groups[0].columns.every(c=>!m.groups[1].columns.includes(c)));
});

test('mask contracts carry exact selected geometry, encoding and byte accounting',()=>{
 for(const [kind,dtype,bytesPerValue]of [['boolean-allow','bool',1],['additive-bias','float64',8]]){
  const v=fresh(),shape=[1,2,3,1024],extra=shape.reduce((a,b)=>a*b,1)*bytesPerValue;
  v.actual.mask={kind,shape,sha256:'b'.repeat(64)};v.actual.copiedBytes+=extra;v.artifact.bytes+=extra;v.artifact.tensors.mask={shape,dtype};v.actual.allMaskedRows=2;
  assert.equal(parsePictureTextCapture(v).actual.mask.kind,kind);
  v.artifact.tensors.mask.dtype='float32';assert.throws(()=>parsePictureTextCapture(v));
 }
});
