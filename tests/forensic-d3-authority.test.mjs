import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { d3AuthorityFixture, id } from './fixtures/d3-authority.mjs';
const { parseD3Registry, assertD3ExecutionScope, assertD3AdmissionAvailable, validateD3ExecutionAuthority }=await import('@/lib/forensics/d3-admission-server');
const { parseForensicResultManifest }=await import('@/lib/forensics/execution-server');
const scope=f=>({caseId:f.spec.caseId,analyzerId:f.spec.analyzer.id,inputs:f.request.inputs,parameters:f.request.parameters,environmentSha256:f.spec.analyzer.environmentSha256,implementationSha256:f.spec.analyzer.implementationSha256});
test('D3 authority binds the duration-only recipe, corrected camera admission and separate CPU/GPU environments',()=>{
  for(const stage of ['train','render','evaluate','consistency']) {
    const f=d3AuthorityFixture(stage);assert.doesNotThrow(()=>parseD3Registry(f.registry));assert.doesNotThrow(()=>assertD3ExecutionScope(f.registry,scope(f)));
    assert.throws(()=>assertD3ExecutionScope(f.registry,{...scope(f),environmentSha256:'f'.repeat(64)}),/environment/);
    assert.throws(()=>assertD3ExecutionScope(f.registry,{...scope(f),qualification:{historical:true}}),/mixed/);
  }
  for(const key of ['iterations','maxGaussians','initialGaussians','learningRate','seed']) {
    const f=d3AuthorityFixture('train');f.request.parameters.policy={...f.request.parameters.policy,[key]:123};assert.throws(()=>assertD3ExecutionScope(f.registry,scope(f)),/recipe|training/);
  }
});
test('D3 refuses extra or changed TRAIN pixel grants and freezes one attempt per stage',()=>{
  const f=d3AuthorityFixture('train');assert.throws(()=>assertD3ExecutionScope(f.registry,{...scope(f),inputs:[...f.request.inputs,f.request.inputs[0]]}),/inputs/);
  const existing={...f.spec,id:id(99)};
  assert.throws(()=>assertD3AdmissionAvailable(f.spec.caseId,f.spec.parameters,undefined,[existing]),/already/);
  assert.doesNotThrow(()=>assertD3AdmissionAvailable(f.spec.caseId,f.spec.parameters,existing.id,[existing]));
  const second=structuredClone(f.spec.parameters);second.d3.repeatIndex=1;assert.doesNotThrow(()=>assertD3AdmissionAvailable(f.spec.caseId,second,undefined,[existing]));
});
test('D3 manifest authority rejects missing, mixed, transplanted and extra authority fields',()=>{
  const f=d3AuthorityFixture();assert.doesNotThrow(()=>validateD3ExecutionAuthority(f.context,f.spec,f.request.inputs));
  for(const mutate of [x=>{delete x.d3Admission;},x=>{x.sceneExecutionAdmission={historical:true};},x=>{x.d1cAdmission={historical:true};},x=>{x.d3Binding.repeatIndex=1;},x=>{x.d3Unknown=true;}]) {
    const execution=structuredClone(f.context);mutate(execution);assert.throws(()=>validateD3ExecutionAuthority(execution,f.spec,f.request.inputs));
  }
});
test('removing the mixed-authority guard admits the forbidden historical/D3 composition',async()=>{
  const source=await readFile(new URL('../lib/forensics/d3-admission-server.ts',import.meta.url),'utf8');
  const guard='Object.keys(execution).some(k => k.startsWith("d1c") || k === "sceneExecutionAdmission")';
  assert.ok(source.includes(guard));
  const dependencies={'server-only':{}};
  for(const match of source.matchAll(/from "([^"]+)";/g)){const n=match[1];dependencies[n]=await import(n.startsWith('./')?'@/lib/forensics/'+n.slice(2):n);}
  const mutated=ts.transpileModule(source.replace(guard,'false'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}),exports={};
  new Function('require','exports',mutated.outputText)(n=>dependencies[n],exports);
  const f=d3AuthorityFixture(),mixed={...f.context,sceneExecutionAdmission:f.historicalAdmission};
  assert.throws(()=>validateD3ExecutionAuthority(mixed,f.spec,f.request.inputs),/mixed/);
  assert.doesNotThrow(()=>exports.validateD3ExecutionAuthority(mixed,f.spec,f.request.inputs));
});
test('actual isolated D3 Service writer emits one authority accepted by the actual Cockpit parser',()=>{
  const temp=mkdtempSync(path.join(tmpdir(),'d3-real-boundary-'));
  try {
    // Assemble from current historical source files in a temporary copy. The
    // fixture creates its own baseline inventory; no runtime data is touched.
    const assembled=spawnSync('python3',['-B','forensics-server/d3/service/tests/assemble_fixture.py',temp],{encoding:'utf8',timeout:10000});
    assert.equal(assembled.status,0,assembled.stderr);
    const tree=JSON.parse(assembled.stdout).output;
    for(const analyzerFailure of [false,true]) {
      const f=d3AuthorityFixture();f.analyzerFailure=analyzerFailure;
      const result=spawnSync('python3',['-B','forensics-server/d3/service/tests/service_fixture.py',tree],{input:JSON.stringify(f),encoding:'utf8',timeout:10000,maxBuffer:2**20});
      assert.equal(result.status,0,result.stderr);
      const produced=JSON.parse(result.stdout);assert.equal(produced.durablyRetained,true);assert.equal(produced.historicalAuthorityUnchanged,true);
      assert.equal(Object.hasOwn(produced.manifest.execution,'sceneExecutionAdmission'),false);
      assert.equal(produced.manifest.completion,analyzerFailure?'failed':'complete');
      assert.doesNotThrow(()=>parseForensicResultManifest(produced.manifest,f.spec,f.request.attemptId));
      for(const mutation of ['mixed','missing']) {
        const bad=structuredClone(produced.manifest);
        if(mutation==='mixed')bad.execution.sceneExecutionAdmission=f.historicalAdmission;else delete bad.execution.d3Admission;
        assert.throws(()=>parseForensicResultManifest(bad,f.spec,f.request.attemptId),/authority/);
      }
    }
  } finally {rmSync(temp,{recursive:true,force:true});}
});
