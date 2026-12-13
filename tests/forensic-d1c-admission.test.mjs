import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const lane = await import('@/lib/forensics/d1c-admission-server');
const source = await readFile(new URL('../lib/forensics/d1c-admission-server.ts', import.meta.url),'utf8');
const dependencies = {'server-only':{}};
for(const match of source.matchAll(/from "([^"]+)";/g)){const name=match[1];dependencies[name]=await import(name.startsWith('./')?'@/lib/forensics/'+name.slice(2):name);}
function fixture(){
 const caseId=randomUUID(),campaignId=randomUUID(),receipts=[],experiments=[];
 const bindings=[0,1,2].map(repeatIndex=>({campaignId,repeatIndex,repeatCount:3,policySha256:'f'.repeat(64)}));
 // All six artifacts deliberately have identical bytes within their families.
 const inputs=bindings.map(()=>['spatial-gaussian-state','spatial-gaussian-tensors'].map((role,ordinal)=>({artifactId:randomUUID(),evidenceId:randomUUID(),role,ordinal,sha256:(ordinal?'b':'a').repeat(64),byteLength:64,storage:'derived'})));
 bindings.forEach((qualification,i)=>receipts.push({id:randomUUID(),caseId,analyzer:{id:'gaussian-train'},completion:'complete',execution:{qualification},outputs:inputs[i].map(v=>({id:v.artifactId,sha256:v.sha256,byteLength:v.byteLength}))}));
 return {caseId,bindings,inputs,receipts,experiments,deps:{receipts:()=>receipts,experiments:()=>experiments},input:i=>({caseId,inputs:inputs[i],qualification:bindings[i],sourceReceiptIds:[receipts[i].id]})};
}
test('D1c accepts three identical state byte pairs only through their distinct ordered training receipt identities',()=>{
 const f=fixture();f.receipts.push({id:randomUUID(),caseId:f.caseId,analyzer:{id:'gaussian-train'},completion:'complete',execution:{},outputs:[]});
 for(let i=0;i<3;i++){
  const input=f.input(i);lane.assertD1cRenderLineage(input,f.deps);
  const experiment={id:randomUUID(),analyzer:{id:'spatial-render'},qualification:f.bindings[i],inputs:f.inputs[i].map(v=>({artifact:{id:v.artifactId}}))};f.experiments.push(experiment);
  lane.assertD1cRenderLineage({...input,experimentId:experiment.id},f.deps);
  assert.throws(()=>lane.assertD1cRenderLineage(input,f.deps),/already admitted/);
 }
});
test('D1c refuses parent substitution, mixed-parent tensors and repeat drift despite identical state hashes',()=>{
 for(const mutate of [f=>{f.inputValue.sourceReceiptIds=[f.receipts[1].id];},f=>{f.inputValue.inputs=[f.inputs[0][0],f.inputs[1][1]];},f=>{f.inputValue.qualification=f.bindings[1];},f=>{f.inputValue.inputs[0]={...f.inputValue.inputs[0],artifactId:randomUUID()};}]){
  const f=fixture();f.inputValue=f.input(0);mutate(f);assert.throws(()=>lane.assertD1cRenderLineage(f.inputValue,f.deps),/source receipt/);
 }
});
test('deliberately removing the D1c parent qualification join admits a wrong repetition',()=>{
 assert.ok(source.includes('same(r.execution.qualification, qualification)'));
 const text=source.replace('same(r.execution.qualification, qualification)','true'),exported={};
 const compiled=ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});new Function('require','exports',compiled.outputText)(n=>dependencies[n],exported);
 const f=fixture();f.receipts[0].execution.qualification=f.bindings[1];
 assert.throws(()=>lane.assertD1cRenderLineage(f.input(0),f.deps),/source receipt/);
 assert.doesNotThrow(()=>exported.assertD1cRenderLineage(f.input(0),f.deps));
});
