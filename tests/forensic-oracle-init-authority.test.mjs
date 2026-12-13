import test from 'node:test';
import assert from 'node:assert/strict';
const { parseOracleInitBinding } = await import('@/lib/forensics/oracle-init-inputs');
const binding=(stage,arm,repeatIndex)=>({experimentId:'f3267cb4-740b-4190-bd7c-922ffd1bf7f2',freezeSha256:'a'.repeat(64),stage,arm,repeatIndex,...(['preflight','train'].includes(stage)?{}:{checkpoint:1000})});
test('oracle preflight and campaign bindings preserve two CPU attempts and exactly three fixed recipe trajectories',()=>{
  for(const repeat of [0,1]) assert.deepEqual(parseOracleInitBinding(binding('preflight','oracle',repeat)),binding('preflight','oracle',repeat));
  for(const stage of ['train','render','evaluate','consistency']) for(const [arm,repeat] of [['baseline',0],['oracle',0],['oracle',1]]) assert.deepEqual(parseOracleInitBinding(binding(stage,arm,repeat)),binding(stage,arm,repeat));
  for(const invalid of [binding('preflight','baseline',0),binding('train','baseline',1),binding('train','oracle',2),{...binding('train','oracle',0),checkpoint:1000},{...binding('render','oracle',0),checkpoint:500},{...binding('train','oracle',0),controlPrefixSha256:'b'.repeat(64)},binding('unknown','oracle',0)]) assert.throws(()=>parseOracleInitBinding(invalid));
});
test('oracle authority seals the synthetic geometry and CPU preflight without granting ordinary production qualification',async()=>{
  const { oracleInitAuthorityFixture } = await import('./fixtures/oracle-init-authority.mjs');
  const { parseOracleInitRegistry, assertOracleInitExecutionScope, validateOracleInitExecutionAuthority } = await import('@/lib/forensics/oracle-init-admission-server');
  const f=oracleInitAuthorityFixture('preflight','oracle',0);
  const scope={caseId:f.spec.caseId,analyzerId:f.spec.analyzer.id,inputs:f.request.inputs,parameters:f.request.parameters,environmentSha256:f.spec.analyzer.environmentSha256,implementationSha256:f.spec.analyzer.implementationSha256};
  assert.equal(f.spec.resources.gpu,false);assert.doesNotThrow(()=>parseOracleInitRegistry(f.registry));
  assert.doesNotThrow(()=>assertOracleInitExecutionScope(f.registry,scope));
  assert.doesNotThrow(()=>validateOracleInitExecutionAuthority(f.context,f.spec,f.request.inputs));
  for(const mutate of [x=>{x.oracleInitAdmission.productionInitializationEligible=true;},x=>{x.oracleInitAdmission.oracleAuthority='GENERATOR_GROUND_TRUTH';},x=>{x.oracleInitFreeze.geometryAuthority.sceneSha256='f'.repeat(64);},x=>{x.sceneExecutionAdmission=f.historicalAdmission;},x=>{delete x.oracleInitAdmission;},x=>{x.oracleInitBinding.arm='baseline';}]) {
    const bad=structuredClone(f.context);mutate(bad);assert.throws(()=>validateOracleInitExecutionAuthority(bad,f.spec,f.request.inputs));
  }
  assert.throws(()=>assertOracleInitExecutionScope(f.registry,{...scope,environmentSha256:f.registry.admission.environmentSha256}));
  assert.throws(()=>assertOracleInitExecutionScope(f.registry,{...scope,qualification:{old:true}}));
});
test('oracle initializer validation is CPU-only and leaves historical analyzer discovery membership intact',async()=>{
  const registry=await import('@/lib/forensics/analyzer-registry');
  const {oracleInitTrainingPolicy}=await import('@/lib/forensics/oracle-init-inputs');
  assert.equal(registry.forensicAnalyzerId('oracle-init-validate'),'oracle-init-validate');
  assert.equal(registry.FORENSIC_ANALYZER_IDS.includes('oracle-init-validate'),false);
  assert.deepEqual(registry.forensicAnalyzerResources('oracle-init-validate'),{ramBytes:2147483648,scratchBytes:268435456,threads:1,timeoutSeconds:120,gpu:false});
  assert.deepEqual(registry.parseForensicAnalyzerParameters('oracle-init-validate',oracleInitTrainingPolicy()),oracleInitTrainingPolicy());
  assert.throws(()=>registry.parseForensicAnalyzerParameters('oracle-init-validate',{...oracleInitTrainingPolicy(),initialGaussians:8192}));
});
test('resealing a forged geometry projection or retuned criterion cannot create oracle authority',async()=>{
  const {oracleInitAuthorityFixture}=await import('./fixtures/oracle-init-authority.mjs');
  const {parseOracleInitRegistry}=await import('@/lib/forensics/oracle-init-admission-server');
  const {forensicHash}=await import('@/lib/forensics/canonical');
  for(const mutate of [f=>{f.freeze.geometryAuthority.projectionSha256='b'.repeat(64);f.descriptor.geometryProjection.sha256='b'.repeat(64);},f=>{f.freeze.criteria.strong.meanNmaeRelativeReductionAtLeast=.05;}]) {
    const f=oracleInitAuthorityFixture('preflight','oracle').registry;mutate(f);
    f.descriptor.freeze.sha256=forensicHash(f.freeze);f.admission.freezeSha256=f.descriptor.freeze.sha256;
    assert.throws(()=>parseOracleInitRegistry(f));
  }
});
test('real isolated Service writer and Cockpit reader agree on CPU preflight and historical authority, and refuse mixed or missing oracle authority',async()=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),path=await import('node:path'),{spawnSync}=await import('node:child_process');
 const {oracleInitAuthorityFixture}=await import('./fixtures/oracle-init-authority.mjs');const {capacityAuthorityFixture}=await import('./fixtures/capacity-authority.mjs');const {topologyAuthorityFixture}=await import('./fixtures/topology-authority.mjs');const {d3AuthorityFixture}=await import('./fixtures/d3-authority.mjs');const {parseForensicResultManifest}=await import('@/lib/forensics/execution-server');
 const temp=mkdtempSync(path.join(tmpdir(),'oracle-init-real-boundary-'));
 try{
  const a=spawnSync('python3',['-B','forensics-server/oracle_init/service/tests/assemble_fixture.py',temp],{encoding:'utf8',timeout:20000});assert.equal(a.status,0,a.stderr);const tree=JSON.parse(a.stdout).output;
  for(const kind of ['oracle-preflight','oracle-evaluate','topology','capacity','d3'])for(const analyzerFailure of [false,true]){
   const f=kind.startsWith('oracle')?oracleInitAuthorityFixture(kind==='oracle-preflight'?'preflight':'evaluate','oracle',0):kind==='topology'?topologyAuthorityFixture():kind==='capacity'?capacityAuthorityFixture():d3AuthorityFixture();f.analyzerFailure=analyzerFailure;
   const p=spawnSync('python3',['-B','forensics-server/oracle_init/service/tests/service_fixture.py',tree],{input:JSON.stringify(f),encoding:'utf8',timeout:20000,maxBuffer:4*1024**2});assert.equal(p.status,0,p.stderr);const produced=JSON.parse(p.stdout),spec=produced.spec??f.spec,request=produced.request??f.request;
   assert.equal(produced.durablyRetained,true);assert.equal(produced.historicalAuthorityUnchanged,true);assert.equal(produced.manifest.completion,analyzerFailure?'failed':'complete');assert.doesNotThrow(()=>parseForensicResultManifest(produced.manifest,spec,request.attemptId));
   if(kind.startsWith('oracle'))for(const mutate of [m=>{m.execution.sceneExecutionAdmission=f.historicalAdmission;},m=>{delete m.execution.oracleInitAdmission;},m=>{m.execution.oracleInitAdmission.productionInitializationEligible=true;},m=>{m.execution.oracleInitBinding.repeatIndex=1;}]){const bad=structuredClone(produced.manifest);mutate(bad);assert.throws(()=>parseForensicResultManifest(bad,spec,request.attemptId));}
  }
 }finally{rmSync(temp,{recursive:true,force:true});}
});
test('removing the sole-authority guard admits a forbidden mixed oracle and historical envelope',async()=>{
 const {readFile}=await import('node:fs/promises'),{default:ts}=await import('typescript');const {oracleInitAuthorityFixture}=await import('./fixtures/oracle-init-authority.mjs');const {validateOracleInitExecutionAuthority}=await import('@/lib/forensics/oracle-init-admission-server');
 const source=await readFile(new URL('../lib/forensics/oracle-init-admission-server.ts',import.meta.url),'utf8'),guard='Object.keys(execution).some(k => k.startsWith("d1c") || k.startsWith("d3") || k.startsWith("capacity") || k.startsWith("topology") || k === "sceneExecutionAdmission")';assert.ok(source.includes(guard));
 const dependencies={'server-only':{}};for(const match of source.matchAll(/from "([^"]+)";/g)){const n=match[1];dependencies[n]=await import(n.startsWith('./')?'@/lib/forensics/'+n.slice(2):n);}
 const exports={};new Function('require','exports',ts.transpileModule(source.replace(guard,'false'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(n=>dependencies[n],exports);
 const f=oracleInitAuthorityFixture('preflight','oracle'),mixed={...f.context,sceneExecutionAdmission:f.historicalAdmission};assert.throws(()=>validateOracleInitExecutionAuthority(mixed,f.spec,f.request.inputs));assert.doesNotThrow(()=>exports.validateOracleInitExecutionAuthority(mixed,f.spec,f.request.inputs));
});
test('reduced baseline workload excludes controller freeze, geometry and preflight privileges',async()=>{
 const {oracleInitAuthorityFixture}=await import('./fixtures/oracle-init-authority.mjs');const {validateOracleInitWorkload}=await import('@/lib/forensics/oracle-init-admission-server');const {forensicHash}=await import('@/lib/forensics/canonical');
 const f=oracleInitAuthorityFixture('train','baseline'),{schema,freeze,geometryProjection,...shared}=f.registry.descriptor;
 const w={descriptor:{...shared,schema:'forensic-spatial-oracle-init-candidate/v1',freezeSha256:freeze.sha256,geometryProjection:null},admission:f.registry.admission,binding:f.spec.parameters.oracleInit,controllerDescriptorSha256:forensicHash(f.registry.descriptor),preflight:null};await validateOracleInitWorkload(w,f.context,f.spec);
 for(const mutate of [x=>{x.descriptor.freeze=freeze;},x=>{x.descriptor.geometryProjection=geometryProjection;},x=>{x.preflight={scientificSha256:'a'.repeat(64),reports:[]};},x=>{x.controllerDescriptorSha256='b'.repeat(64);},x=>{x.admission.productionInitializationEligible=true;}]){const bad=structuredClone(w);mutate(bad);await assert.rejects(()=>validateOracleInitWorkload(bad,f.context,f.spec));}
});
