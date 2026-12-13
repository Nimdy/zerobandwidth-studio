import { stableJsonSha256 } from '../lib/comfy/template-parity.ts';
import { assertWorkflowModelManifestMatchesGraph, assertWorkflowModelDependencyVerificationMatchesManifest } from '../lib/comfy/workflow-model-dependencies.ts';
import { verdicts } from './fixtures/prism-exact-verdicts.mjs';
import { receiptFixtures } from './fixtures/prism-exact-receipts.mjs';
import assert from 'node:assert/strict';
export function setup({coherent=true}={}){
 const verdict=structuredClone(verdicts['t2v-adapter']), rows=structuredClone(receiptFixtures),calls=[],writes=[],saved=new Map();
 // The original HTTP fixture's CPU video is 256x144. The success case below is explicitly
 // synthetic receipt metadata at the requested geometry; no GPU/decoder measurement is claimed.
 if(coherent)for(const r of Object.values(verdict.runs))r.frames=121;
 if(coherent)for(const row of Object.values(rows))for(const e of row.receipt.history)if(e.eventKey==='measurements:lab-bench:v1'){
  const v=e.payload.measurements[0].value;v.width=1920;v.height=1088;v.frames=121;v.frameBytes=1920*1088*1.5;v.bytes=v.frameBytes*v.frames;
  e.payloadSha256=stableJsonSha256(e.payload);
 }
 if(coherent)for(const row of Object.values(rows)){
  for(const o of row.receipt.memoryObservations)o.rig.memoryPolicy='studio';
  for(const e of row.receipt.history)if(e.eventKey.startsWith('measurements:execution-memory:v1:')){e.payload.rig.memoryPolicy='studio';e.payloadSha256=stableJsonSha256(e.payload);e.eventKey='measurements:execution-memory:v1:'+e.payloadSha256;}
 }
 const d={
  readReceipt:id=>structuredClone(rows[id].receipt), readRun:id=>structuredClone(rows[id].run),
  assertModels:(m,g,v)=>{calls.push('models');assertWorkflowModelManifestMatchesGraph(m,g);assertWorkflowModelDependencyVerificationMatchesManifest(v,m);},
  identify:async ref=>{calls.push('output');return Object.values(rows).find(r=>JSON.stringify(r.run.output.ref)===JSON.stringify(ref)).run.output;},
  readTap:async(value,id,path)=>{calls.push('tap');const f=value.files.find(f=>f.path===path);return {ok:true,path,sha256:f.sha256,bytes:{byteLength:f.bytes},stamp:{}};},
  commit:fn=>{calls.push('lock');try{return fn();}finally{calls.push('unlock');}},
  append:input=>{calls.push('append');writes.push(input);const previous=saved.get(input.eventKey);if(previous){assert.deepEqual(previous.payload,input.payload);return {inserted:false,event:{eventId:'a'.repeat(64),sequence:55}};}saved.set(input.eventKey,structuredClone(input));return {inserted:true,event:{eventId:'a'.repeat(64),sequence:55}};},
 };
 const bytes=()=>new TextEncoder().encode(JSON.stringify(verdict,null,2)+'\n');
 const runId=verdict.runs.observe.runId;
 return {verdict,rows,calls,writes,saved,d,bytes,runId};
}
