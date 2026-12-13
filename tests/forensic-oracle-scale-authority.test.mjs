import test from 'node:test';
import assert from 'node:assert/strict';
const { parseOracleScaleBinding } = await import('@/lib/forensics/oracle-scale-inputs');
const binding=(stage,arm,repeatIndex)=>({experimentId:'c990118c-7698-4a13-892b-63b90e55b21a',freezeSha256:'a'.repeat(64),stage,arm,repeatIndex,...(['preflight','train'].includes(stage)?{}:{checkpoint:1000})});
test('oracle scale preflight and campaign bindings preserve two CPU attempts and exactly three fixed recipe trajectories',()=>{
  for(const repeat of [0,1]) assert.deepEqual(parseOracleScaleBinding(binding('preflight','scale',repeat)),binding('preflight','scale',repeat));
  for(const stage of ['train','render','evaluate','consistency']) for(const [arm,repeat] of [['control',0],['scale',0],['scale',1]]) assert.deepEqual(parseOracleScaleBinding(binding(stage,arm,repeat)),binding(stage,arm,repeat));
  for(const invalid of [binding('preflight','control',0),binding('train','control',1),binding('train','scale',2),{...binding('train','scale',0),checkpoint:1000},{...binding('render','scale',0),checkpoint:500},{...binding('train','scale',0),controlPrefixSha256:'b'.repeat(64)},binding('unknown','scale',0)]) assert.throws(()=>parseOracleScaleBinding(invalid));
});
test('oracle scale authority seals the synthetic geometry and CPU preflight without granting ordinary production qualification',async()=>{
  const { oracleScaleAuthorityFixture } = await import('./fixtures/oracle-scale-authority.mjs');
  const { parseOracleScaleRegistry, assertOracleScaleExecutionScope, validateOracleScaleExecutionAuthority } = await import('@/lib/forensics/oracle-scale-admission-server');
  const f=oracleScaleAuthorityFixture('preflight','scale',0);
  const scope={caseId:f.spec.caseId,analyzerId:f.spec.analyzer.id,inputs:f.request.inputs,parameters:f.request.parameters,environmentSha256:f.spec.analyzer.environmentSha256,implementationSha256:f.spec.analyzer.implementationSha256};
  assert.equal(f.spec.resources.gpu,false);assert.doesNotThrow(()=>parseOracleScaleRegistry(f.registry));
  assert.doesNotThrow(()=>assertOracleScaleExecutionScope(f.registry,scope));
  assert.doesNotThrow(()=>validateOracleScaleExecutionAuthority(f.context,f.spec,f.request.inputs));
  for(const mutate of [x=>{x.oracleScaleAdmission.productionInitializationEligible=true;},x=>{x.oracleScaleAdmission.oracleAuthority='GENERATOR_GROUND_TRUTH';},x=>{x.oracleScaleFreeze.geometryAuthority.sceneSha256='f'.repeat(64);},x=>{x.sceneExecutionAdmission=f.historicalAdmission;},x=>{delete x.oracleScaleAdmission;},x=>{x.oracleScaleBinding.arm='control';}]) {
    const bad=structuredClone(f.context);mutate(bad);assert.throws(()=>validateOracleScaleExecutionAuthority(bad,f.spec,f.request.inputs));
  }
  assert.throws(()=>assertOracleScaleExecutionScope(f.registry,{...scope,environmentSha256:f.registry.admission.environmentSha256}));
  assert.throws(()=>assertOracleScaleExecutionScope(f.registry,{...scope,qualification:{old:true}}));
});
test('oracle scale initializer validation is CPU-only and leaves historical analyzer discovery membership intact',async()=>{
  const registry=await import('@/lib/forensics/analyzer-registry');
  const {oracleScaleTrainingPolicy}=await import('@/lib/forensics/oracle-scale-inputs');
  assert.equal(registry.forensicAnalyzerId('oracle-scale-validate'),'oracle-scale-validate');
  assert.equal(registry.FORENSIC_ANALYZER_IDS.includes('oracle-scale-validate'),false);
  assert.deepEqual(registry.forensicAnalyzerResources('oracle-scale-validate'),{ramBytes:2147483648,scratchBytes:268435456,threads:1,timeoutSeconds:120,gpu:false});
  assert.deepEqual(registry.parseForensicAnalyzerParameters('oracle-scale-validate',oracleScaleTrainingPolicy()),oracleScaleTrainingPolicy());
  assert.throws(()=>registry.parseForensicAnalyzerParameters('oracle-scale-validate',{...oracleScaleTrainingPolicy(),initialGaussians:8192}));
});
test('resealing a forged geometry projection or retuned criterion cannot create oracle scale authority',async()=>{
  const {oracleScaleAuthorityFixture}=await import('./fixtures/oracle-scale-authority.mjs');
  const {parseOracleScaleRegistry}=await import('@/lib/forensics/oracle-scale-admission-server');
  const {forensicHash}=await import('@/lib/forensics/canonical');
  for(const mutate of [f=>{f.freeze.geometryAuthority.projectionSha256='b'.repeat(64);f.descriptor.geometryProjection.sha256='b'.repeat(64);},f=>{f.freeze.criteria.strong.meanNmaeRelativeReductionAtLeast=.05;}]) {
    const f=oracleScaleAuthorityFixture('preflight','scale').registry;mutate(f);
    f.descriptor.freeze.sha256=forensicHash(f.freeze);f.admission.freezeSha256=f.descriptor.freeze.sha256;
    assert.throws(()=>parseOracleScaleRegistry(f));
  }
});
test('real isolated Service writer and Cockpit reader agree on CPU preflight and historical authority, and refuse mixed or missing oracle scale authority',async()=>{
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),path=await import('node:path'),{spawnSync}=await import('node:child_process');
 const {oracleScaleAuthorityFixture}=await import('./fixtures/oracle-scale-authority.mjs');const {capacityAuthorityFixture}=await import('./fixtures/capacity-authority.mjs');const {topologyAuthorityFixture}=await import('./fixtures/topology-authority.mjs');const {d3AuthorityFixture}=await import('./fixtures/d3-authority.mjs');const {parseForensicResultManifest}=await import('@/lib/forensics/execution-server');
 const temp=mkdtempSync(path.join(tmpdir(),'oracle-scale-real-boundary-'));
 try{
  const a=spawnSync('python3',['-B','forensics-server/oracle_scale/service/tests/assemble_fixture.py',temp],{encoding:'utf8',timeout:20000});assert.equal(a.status,0,a.stderr);const tree=JSON.parse(a.stdout).output;
  for(const kind of ['oracle-preflight','oracle-evaluate','topology','capacity','d3'])for(const analyzerFailure of [false,true]){
   const f=kind.startsWith('oracle')?oracleScaleAuthorityFixture(kind==='oracle-preflight'?'preflight':'evaluate','scale',0):kind==='topology'?topologyAuthorityFixture():kind==='capacity'?capacityAuthorityFixture():d3AuthorityFixture();f.analyzerFailure=analyzerFailure;
   const p=spawnSync('python3',['-B','forensics-server/oracle_scale/service/tests/service_fixture.py',tree],{input:JSON.stringify(f),encoding:'utf8',timeout:20000,maxBuffer:4*1024**2});assert.equal(p.status,0,p.stderr);const produced=JSON.parse(p.stdout),spec=produced.spec??f.spec,request=produced.request??f.request;
   assert.equal(produced.durablyRetained,true);assert.equal(produced.historicalAuthorityUnchanged,true);assert.equal(produced.manifest.completion,analyzerFailure?'failed':'complete');assert.doesNotThrow(()=>parseForensicResultManifest(produced.manifest,spec,request.attemptId));
   if(kind.startsWith('oracle'))for(const mutate of [m=>{m.execution.sceneExecutionAdmission=f.historicalAdmission;},m=>{delete m.execution.oracleScaleAdmission;},m=>{m.execution.oracleScaleAdmission.productionInitializationEligible=true;},m=>{m.execution.oracleScaleBinding.repeatIndex=1;}]){const bad=structuredClone(produced.manifest);mutate(bad);assert.throws(()=>parseForensicResultManifest(bad,spec,request.attemptId));}
  }
 }finally{rmSync(temp,{recursive:true,force:true});}
});
test('removing the sole-authority guard admits a forbidden mixed oracle scale and historical envelope',async()=>{
 const {readFile}=await import('node:fs/promises'),{default:ts}=await import('typescript');const {oracleScaleAuthorityFixture}=await import('./fixtures/oracle-scale-authority.mjs');const {validateOracleScaleExecutionAuthority}=await import('@/lib/forensics/oracle-scale-admission-server');
 const source=await readFile(new URL('../lib/forensics/oracle-scale-admission-server.ts',import.meta.url),'utf8'),guard='Object.keys(execution).some(k => k.startsWith("d1c") || k.startsWith("d3") || k.startsWith("capacity") || k.startsWith("topology") || k.startsWith("oracleInit") || k === "sceneExecutionAdmission")';assert.ok(source.includes(guard));
 const dependencies={'server-only':{}};for(const match of source.matchAll(/from "([^"]+)";/g)){const n=match[1];dependencies[n]=await import(n.startsWith('./')?'@/lib/forensics/'+n.slice(2):n);}
 const exports={};new Function('require','exports',ts.transpileModule(source.replace(guard,'false'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(n=>dependencies[n],exports);
 const f=oracleScaleAuthorityFixture('preflight','scale'),mixed={...f.context,sceneExecutionAdmission:f.historicalAdmission};assert.throws(()=>validateOracleScaleExecutionAuthority(mixed,f.spec,f.request.inputs));assert.doesNotThrow(()=>exports.validateOracleScaleExecutionAuthority(mixed,f.spec,f.request.inputs));
});
test('reduced control train workload includes geometry and excludes the scale preflight dependency',async()=>{
 const {oracleScaleAuthorityFixture}=await import('./fixtures/oracle-scale-authority.mjs');const {validateOracleScaleWorkload}=await import('@/lib/forensics/oracle-scale-admission-server');const {forensicHash}=await import('@/lib/forensics/canonical');
 const f=oracleScaleAuthorityFixture('train','control'),{schema,freeze,geometryProjection,...shared}=f.registry.descriptor;
 const w={descriptor:{...shared,schema:'forensic-spatial-oracle-scale-candidate/v1',freezeSha256:freeze.sha256,geometryProjection},admission:f.registry.admission,binding:f.spec.parameters.oracleScale,controllerDescriptorSha256:forensicHash(f.registry.descriptor),preflight:null};await validateOracleScaleWorkload(w,f.context,f.spec);
 const modeledPreflight={scientificSha256:'a'.repeat(64),reports:[]};
 for(const mutate of [x=>{x.descriptor.freeze=freeze;},x=>{x.descriptor.geometryProjection=null;},x=>{x.preflight=modeledPreflight;},x=>{x.controllerDescriptorSha256='b'.repeat(64);},x=>{x.admission.productionInitializationEligible=true;}]){const bad=structuredClone(w);mutate(bad);await assert.rejects(()=>validateOracleScaleWorkload(bad,f.context,f.spec));}
});
test('reduced render workload excludes controller freeze, geometry and preflight privileges',async()=>{
 const {oracleScaleAuthorityFixture}=await import('./fixtures/oracle-scale-authority.mjs');const {validateOracleScaleWorkload}=await import('@/lib/forensics/oracle-scale-admission-server');const {forensicHash}=await import('@/lib/forensics/canonical');
 const f=oracleScaleAuthorityFixture('render','scale'),{schema,freeze,geometryProjection,...shared}=f.registry.descriptor;
 const w={descriptor:{...shared,schema:'forensic-spatial-oracle-scale-candidate/v1',freezeSha256:freeze.sha256,geometryProjection:null},admission:f.registry.admission,binding:f.spec.parameters.oracleScale,controllerDescriptorSha256:forensicHash(f.registry.descriptor),preflight:null};await validateOracleScaleWorkload(w,f.context,f.spec);
 const modeledPreflight={scientificSha256:'a'.repeat(64),reports:[]};
 for(const mutate of [x=>{x.descriptor.freeze=freeze;},x=>{x.descriptor.geometryProjection=geometryProjection;},x=>{x.preflight=modeledPreflight;},x=>{x.controllerDescriptorSha256='b'.repeat(64);},x=>{x.admission.productionInitializationEligible=true;}]){const bad=structuredClone(w);mutate(bad);await assert.rejects(()=>validateOracleScaleWorkload(bad,f.context,f.spec));}
});
const SCENE_SKIP='if (validateOracleScaleExecutionAuthority(execution, spec, wireInputs(spec))) return;';
async function sceneAdmissionExports(text){
 const {readFile}=await import('node:fs/promises'),{default:ts}=await import('typescript');
 const source=text??await readFile(new URL('../lib/forensics/execution-server.ts',import.meta.url),'utf8');
 const dependencies={'server-only':{}};
 for(const match of source.matchAll(/from "([^"]+)";/g)){const n=match[1];dependencies[n]=await import(n.startsWith('./')?'@/lib/forensics/'+n.slice(2):n);}
 const exports={};new Function('require','exports',ts.transpileModule(source+'\nexport { validateSceneAdmission };',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(n=>dependencies[n],exports);
 return {source,exports};
}
test('oracle scale gaussian-train and spatial-render executions skip sceneExecutionAdmission and still refuse mixed historical envelopes',async()=>{
 const {oracleScaleAuthorityFixture}=await import('./fixtures/oracle-scale-authority.mjs');
 const {source,exports}=await sceneAdmissionExports();
 assert.ok(source.includes(SCENE_SKIP));
 for(const [stage,arm] of [['train','control'],['render','scale']]){
  const f=oracleScaleAuthorityFixture(stage,arm);
  const execution={...f.context,workloadPurpose:'spatial-workload/v1',gpuHost:f.host};
  assert.equal(f.spec.resources.gpu,true);
  assert.doesNotThrow(()=>exports.validateSceneAdmission(execution,f.spec));
  const mixed={...execution,sceneExecutionAdmission:f.historicalAdmission};
  assert.throws(()=>exports.validateSceneAdmission(mixed,f.spec));
 }
});
test('removing the oracleScale scene-admission skip reproduces Scene execution admission must be an object',async()=>{
 const {oracleScaleAuthorityFixture}=await import('./fixtures/oracle-scale-authority.mjs');
 const {source}=await sceneAdmissionExports();
 assert.equal(source.split(SCENE_SKIP).length,2);
 const {exports}=await sceneAdmissionExports(source.replace(SCENE_SKIP,''));
 const f=oracleScaleAuthorityFixture('train','control');
 const execution={...f.context,workloadPurpose:'spatial-workload/v1',gpuHost:f.host};
 assert.throws(()=>exports.validateSceneAdmission(execution,f.spec),/Scene execution admission must be an object/);
});
test('failed oracle-scale occupancy does not block a sibling freeze generation',async()=>{
 const {oracleScaleAuthorityFixture}=await import('./fixtures/oracle-scale-authority.mjs');
 const {ORACLE_SCALE_GENERATION_ID,ORACLE_SCALE_GENERATION_IDS,parseOracleScaleFreeze,assertOracleScaleAdmissionAvailable}=await import('@/lib/forensics/oracle-scale-admission-server');
 const {forensicHash}=await import('@/lib/forensics/canonical');
 const OLD='7f8dd5f9-9792-47b6-8dc5-bb45a8fbedb3',FRESH='9633a19d-d155-4d10-8e11-cda79fcd83ae',THIRD='e1ae2fcb-0a6c-49e5-8e58-79196e4e874a';
 assert.equal(ORACLE_SCALE_GENERATION_ID,OLD);
 assert.deepEqual([...ORACLE_SCALE_GENERATION_IDS],[OLD,FRESH,THIRD]);
 const old=oracleScaleAuthorityFixture('train','control');
 assert.doesNotThrow(()=>parseOracleScaleFreeze(old.registry.freeze));
 const occupied=[{id:'e63186e0-659c-43df-8eb0-ede137a4ad80',parameters:old.spec.parameters}];
 assert.throws(()=>assertOracleScaleAdmissionAvailable(old.spec.caseId,old.spec.parameters,undefined,occupied),/already has an admitted attempt/);
 const fresh=oracleScaleAuthorityFixture('train','control');
 fresh.registry.freeze.executionGenerationId=FRESH;
 fresh.registry.freeze.buildManifest.executionBinding.executionGenerationId=FRESH;
 fresh.registry.admission.executionGenerationId=FRESH;
 fresh.registry.descriptor.freeze.sha256=forensicHash(fresh.registry.freeze);
 fresh.registry.admission.freezeSha256=fresh.registry.descriptor.freeze.sha256;
 assert.doesNotThrow(()=>parseOracleScaleFreeze(fresh.registry.freeze));
 fresh.spec.parameters.oracleScale.freezeSha256=fresh.registry.admission.freezeSha256;
 assert.doesNotThrow(()=>assertOracleScaleAdmissionAvailable(fresh.spec.caseId,fresh.spec.parameters,undefined,occupied));
});
