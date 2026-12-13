import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { topologyAuthorityFixture, id } from './fixtures/topology-authority.mjs';
import { capacityAuthorityFixture } from './fixtures/capacity-authority.mjs';
import { d3AuthorityFixture } from './fixtures/d3-authority.mjs';
const { parseTopologyRegistry, assertTopologyExecutionScope, assertTopologyAdmissionAvailable, validateTopologyExecutionAuthority }=await import('@/lib/forensics/topology-admission-server');
const { parseForensicResultManifest }=await import('@/lib/forensics/execution-server');
const scope=f=>({caseId:f.spec.caseId,analyzerId:f.spec.analyzer.id,inputs:f.request.inputs,parameters:f.request.parameters,environmentSha256:f.spec.analyzer.environmentSha256,implementationSha256:f.spec.analyzer.implementationSha256});
test('Topology authority binds the topology-only recipe, corrected camera admission and separate CPU/GPU environments',()=>{
  for(const stage of ['train','render','evaluate','consistency']) for(const [arm,repeat] of [['fixed',0],['adaptive',0],['adaptive',1]]) {
    const f=topologyAuthorityFixture(stage,arm,repeat);assert.doesNotThrow(()=>parseTopologyRegistry(f.registry));assert.doesNotThrow(()=>assertTopologyExecutionScope(f.registry,scope(f)));
    assert.throws(()=>assertTopologyExecutionScope(f.registry,{...scope(f),environmentSha256:'f'.repeat(64)}),/environment/);
    assert.throws(()=>assertTopologyExecutionScope(f.registry,{...scope(f),qualification:{historical:true}}),/mixed/);
  }
  for(const key of ['iterations','maxGaussians','initialGaussians','learningRate','seed']) {
    const f=topologyAuthorityFixture('train');f.request.parameters.policy={...f.request.parameters.policy,[key]:123};assert.throws(()=>assertTopologyExecutionScope(f.registry,scope(f)),/recipe|training/);
  }
});
test('Topology refuses extra or changed TRAIN pixel grants and freezes one attempt per stage',()=>{
  const f=topologyAuthorityFixture('train','adaptive');assert.throws(()=>assertTopologyExecutionScope(f.registry,{...scope(f),inputs:[...f.request.inputs,f.request.inputs[0]]}),/inputs/);
  const existing={...f.spec,id:id(99)};
  assert.throws(()=>assertTopologyAdmissionAvailable(f.spec.caseId,f.spec.parameters,undefined,[existing]),/already/);
  assert.doesNotThrow(()=>assertTopologyAdmissionAvailable(f.spec.caseId,f.spec.parameters,existing.id,[existing]));
  const second=structuredClone(f.spec.parameters);second.topology.repeatIndex=1;assert.doesNotThrow(()=>assertTopologyAdmissionAvailable(f.spec.caseId,second,undefined,[existing]));
});
test('Topology manifest authority rejects missing, mixed, transplanted and extra authority fields',()=>{
  const f=topologyAuthorityFixture();assert.doesNotThrow(()=>validateTopologyExecutionAuthority(f.context,f.spec,f.request.inputs));
  for(const mutate of [x=>{delete x.topologyAdmission;},x=>{x.sceneExecutionAdmission={historical:true};},x=>{x.d1cAdmission={historical:true};},x=>{x.topologyBinding.repeatIndex=1;},x=>{x.topologyUnknown=true;},x=>{x.d3Admission={closed:true};},x=>{x.topologyBinding.arm="adaptive";}]) {
    const execution=structuredClone(f.context);mutate(execution);assert.throws(()=>validateTopologyExecutionAuthority(execution,f.spec,f.request.inputs));
  }
});
test('removing the mixed-authority guard admits the forbidden historical/Topology composition',async()=>{
  const source=await readFile(new URL('../lib/forensics/topology-admission-server.ts',import.meta.url),'utf8');
  const guard='Object.keys(execution).some(k => k.startsWith("d1c") || k.startsWith("d3") || k.startsWith("capacity") || k === "sceneExecutionAdmission")';
  assert.ok(source.includes(guard));
  const dependencies={'server-only':{}};
  for(const match of source.matchAll(/from "([^"]+)";/g)){const n=match[1];dependencies[n]=await import(n.startsWith('./')?'@/lib/forensics/'+n.slice(2):n);}
  const mutated=ts.transpileModule(source.replace(guard,'false'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}),exports={};
  new Function('require','exports',mutated.outputText)(n=>dependencies[n],exports);
  const f=topologyAuthorityFixture(),mixed={...f.context,sceneExecutionAdmission:f.historicalAdmission};
  assert.throws(()=>validateTopologyExecutionAuthority(mixed,f.spec,f.request.inputs),/mixed/);
  assert.doesNotThrow(()=>exports.validateTopologyExecutionAuthority(mixed,f.spec,f.request.inputs));
});
test('actual isolated Topology Service writer emits one authority accepted by the actual Cockpit parser',()=>{
  const temp=mkdtempSync(path.join(tmpdir(),'topology-real-boundary-'));
  try {
    // Assemble from current historical source files in a temporary copy. The
    // fixture creates its own baseline inventory; no runtime data is touched.
    const assembled=spawnSync('python3',['-B','forensics-server/topology/service/tests/assemble_fixture.py',temp],{encoding:'utf8',timeout:10000});
    assert.equal(assembled.status,0,assembled.stderr);
    const tree=JSON.parse(assembled.stdout).output;
    for(const authority of ['topology','capacity','d3']) for(const analyzerFailure of [false,true]) {
      const f=authority==='topology'?topologyAuthorityFixture('evaluate','adaptive'):authority==='capacity'?capacityAuthorityFixture():d3AuthorityFixture();f.analyzerFailure=analyzerFailure;
      const result=spawnSync('python3',['-B','forensics-server/topology/service/tests/service_fixture.py',tree],{input:JSON.stringify(f),encoding:'utf8',timeout:10000,maxBuffer:2**20});
      assert.equal(result.status,0,result.stderr);
      const produced=JSON.parse(result.stdout);assert.equal(produced.durablyRetained,true);assert.equal(produced.historicalAuthorityUnchanged,true);
      assert.equal(Object.hasOwn(produced.manifest.execution,'sceneExecutionAdmission'),false);
      assert.equal(produced.manifest.completion,analyzerFailure?'failed':'complete');
      assert.doesNotThrow(()=>parseForensicResultManifest(produced.manifest,f.spec,f.request.attemptId));
      for(const mutation of ['mixed','missing','cross-topology','other-authority']) {
        const bad=structuredClone(produced.manifest);
        if(mutation==='mixed') bad.execution.sceneExecutionAdmission=f.historicalAdmission;
        else if(mutation==='missing') delete bad.execution[authority+'Admission'];
        else if(mutation==='cross-topology') { if(authority==='topology') bad.execution.topologyBinding.arm="fixed"; else bad.execution.topologyBinding=topologyAuthorityFixture().context.topologyBinding; }
        else bad.execution[authority==='topology'?'d3Admission':'topologyAdmission']=authority==='topology'?d3AuthorityFixture().context.d3Admission:topologyAuthorityFixture().context.topologyAdmission;
        assert.throws(()=>parseForensicResultManifest(bad,f.spec,f.request.attemptId),/authority|binding/);
      }
    }
  } finally {rmSync(temp,{recursive:true,force:true});}
});

test('all three arm/repeat stages are distinct; cross-topology and mixed request authority refuse',()=>{
  const existing=[];
  for(const [arm,repeat] of [['fixed',0],['adaptive',0],['adaptive',1]]) {
    const f=topologyAuthorityFixture('train',arm,repeat);
    assert.doesNotThrow(()=>assertTopologyExecutionScope(f.registry,scope(f)));
    assert.doesNotThrow(()=>assertTopologyAdmissionAvailable(f.spec.caseId,f.spec.parameters,undefined,existing));
    existing.push({...f.spec,id:id(100+existing.length)});
    assert.throws(()=>assertTopologyAdmissionAvailable(f.spec.caseId,f.spec.parameters,undefined,existing),/already/);
    assert.throws(()=>assertTopologyExecutionScope(f.registry,{...scope(f),parameters:{...f.request.parameters,d3:{closed:true}}}),/mixed/);
  }
  for(const [arm,repeat] of [['fixed',1],['adaptive',2],['unknown',0]]) { const f=topologyAuthorityFixture('train',arm,repeat); assert.throws(()=>assertTopologyExecutionScope(f.registry,scope(f))); }
});
