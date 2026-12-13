import { spawnSync } from 'node:child_process';
// NumPy-dependent Python runs on the science interpreter (FORENSICS_TEST_PYTHON, #51); system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || 'python3';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOracleInitFixture } from './fixtures/oracle-init.mjs';
test('CPU initializer preflight resolves exactly seven admitted TRAIN images and the fixed recipe without an F4 ancestor',async()=>{
  const f=createOracleInitFixture('oracle'), resolved=await f.resolve('preflight');
  assert.equal(resolved.inputs.length,7);assert.ok(resolved.inputs.every(x=>x.role==='spatial-train-image'));
  assert.equal(resolved.parameters.oracleInit.stage,'preflight');assert.equal(resolved.parameters.policy.iterations,1000);
  assert.equal(resolved.parameters.trainingSha256,f.context.descriptor.trainingProjection.sha256);
  assert.equal(f.dataset.trainingAuthorized,false);assert.equal(f.receipts.length,0);
  await assert.rejects(()=>f.resolve('preflight',[],1000,'held-out',0,'baseline'));
  f.camera.admission.sourceKind='real-media';await assert.rejects(()=>f.resolve('preflight'));
});
test('ordinary analyses cannot promote privileged initializer artifacts through direct or transitive parents',async()=>{
  const {assertNoOracleInitParents}=await import('@/lib/forensics/oracle-init-inputs');
  const privileged={id:'p',caseId:'case',execution:{service:{oracleInitAdmission:{oracleAuthority:'ORACLE_SYNTHETIC_DIAGNOSTIC'}}},outputs:[{id:'artifact-p'}]};
  const inherited={id:'c',caseId:'case',execution:{},inputs:[{id:'artifact-p'}],outputs:[{id:'artifact-c'}]};
  const specs={p:{parameters:{oracleInit:{}},inputs:[]},c:{parameters:{},inputs:[{artifact:{id:'artifact-p'}}]}};
  const deps={receipts:()=>[privileged,inherited],receipt:id=>({receipt:id==='p'?privileged:inherited,spec:specs[id]})};
  assert.throws(()=>assertNoOracleInitParents('case',['p'],[],deps),/privileged/);
  assert.throws(()=>assertNoOracleInitParents('case',['c'],[],deps),/privileged/);
  assert.throws(()=>assertNoOracleInitParents('case',[],[{artifact:{id:'artifact-c'}}],deps),/privileged/);
  assert.doesNotThrow(()=>assertNoOracleInitParents('case',[],[],deps));
});
test('CPU preflights and all three training outputs retain complete privileged initializer arrays',async()=>{
 const {modeledPreflight,modeledTraining}=await import('./fixtures/oracle-init.mjs');const {validateOracleInitOutputs}=await import('@/lib/forensics/oracle-init-results');
 const f=createOracleInitFixture('oracle');for(const repeat of [0,1]){const p=await modeledPreflight(f,repeat);await validateOracleInitOutputs(p.s,p.s.attemptId,f.outputs(p.s),f.context,f.deps);assert.equal(f.outputs(p.s).length,3);}
 for(const [arm,repeat] of [['baseline',0],['oracle',0],['oracle',1]]){const t=await modeledTraining(f,repeat,arm);await validateOracleInitOutputs(t.s,t.s.attemptId,f.outputs(t.s),f.context,f.deps);assert.equal(f.outputs(t.s).length,28);}
});

function executeCpu(f,s) {
  const files = Object.fromEntries(s.inputs.map(i=>[i.artifact.sha256,f.bytes.get(i.artifact.id).toString('base64')]));
  const result = spawnSync(python,['-c',`import base64,importlib.util,json,pathlib,shutil,sys,tempfile
root=pathlib.Path('forensics-server').resolve();sys.path.insert(0,str(root))
request=json.load(sys.stdin)
with tempfile.TemporaryDirectory(prefix='oracle_init-cpu-contract-') as directory:
 d=pathlib.Path(directory);out=d/'outputs';out.mkdir()
 shutil.copyfile(root/'oracle_init/service/spatial_oracle_init_cpu.py',d/'spatial_oracle_init_cpu.py')
 (d/'adapters').symlink_to(root/'adapters',target_is_directory=True)
 spec=importlib.util.spec_from_file_location('isolated_oracle_init_cpu',d/'spatial_oracle_init_cpu.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
 paths={}
 for key,value in request['files'].items():
  p=d/key;p.write_bytes(base64.b64decode(value));paths[key]=str(p)
 envelope={'action':request['action'],'parameters':request['parameters'],'oracleInitContext':request['freeze']}
 for name in module.output_adapter.output_types(envelope,paths,module.child.io):
  leaf=out/name;leaf.touch(mode=0o600)
 module.run(envelope,paths,out)
 print(json.dumps({p.name:base64.b64encode(p.read_bytes()).decode() for p in out.iterdir()}))
`],{input:JSON.stringify({action:s.analyzer.id,parameters:s.parameters,freeze:f.context.freeze,files}),encoding:'utf8',maxBuffer:64*1024*1024});
  assert.equal(result.status,0,result.stderr);
  for(const [name,data] of Object.entries(JSON.parse(result.stdout))) f.put(s,name,Buffer.from(data,'base64'),name.endsWith('.png')?'display-proxy':'analysis-report');
  return f.seal(s);
}

test('actual unchanged CPU evaluation math is wrapped with explicit privileged scope and cannot pass old readers',async()=>{
 const {modeledTraining,modeledRender}=await import('./fixtures/oracle-init.mjs');const results=await import('@/lib/forensics/oracle-init-results');const old=await import('@/lib/forensics/spatial-types');
 const f=createOracleInitFixture('oracle'),t=await modeledTraining(f),r=await modeledRender(f,t);
 await results.validateOracleInitOutputs(r.s,r.s.attemptId,f.outputs(r.s),f.context,f.deps);assert.throws(()=>old.parseSpatialRender(r.render));
 const e=f.spec('spatial-evaluate',await f.resolve('evaluate',[r.receipt.id])),er=executeCpu(f,e);await results.validateOracleInitOutputs(e,e.attemptId,f.outputs(e),f.context,f.deps);
 const ev=(await f.deps.report(er,'evaluation.json')).value;assert.throws(()=>old.parseSpatialEvaluation(ev));assert.equal(ev.privilegedGeometryUsed,true);assert.equal(ev.geometryReadThisStage,false);
 const c=f.spec('scene-consistency',await f.resolve('consistency',[er.id])),cr=executeCpu(f,c);await results.validateOracleInitOutputs(c,c.attemptId,f.outputs(c),f.context,f.deps);const scene=(await f.deps.report(cr,'consistency.json')).value;assert.throws(()=>old.parseSceneConsistency(scene));
 for(const mutate of [v=>{delete v.oracleAuthority;},v=>{v.productionInitializationEligible=true;},v=>{v.geometryReadThisStage=true;},v=>{v.oracleInit.arm='baseline';},v=>{v.schema='forensic-spatial-render/v1';}]) {const bad=structuredClone(r.render);mutate(bad);assert.throws(()=>results.parseOracleInitRender(bad,f.authority));}
});
test('hash-consistent initializer row substitutions and incomplete trajectory fail at scientific coverage guards',async()=>{
 const {modeledPreflight,modeledTraining}=await import('./fixtures/oracle-init.mjs'),{validateOracleInitOutputs}=await import('@/lib/forensics/oracle-init-results');
 for(const mutate of [w=>{w.rows[3].rowId=4;},w=>{w.rows[0].frameId='00000000-0000-4000-8000-000000000999';},w=>{w.checks.rngExact=false;},w=>{w.summary.moved=0;},w=>{w.baselineInitial.logScales.sha256='b'.repeat(64);}]){
  const f=createOracleInitFixture('oracle'),p=await modeledPreflight(f),w=(await f.deps.report(p.receipt,'oracle-init-witness.json')).value;mutate(w);const a=f.replace(p.s,'oracle-init-witness.json',w),r=structuredClone(p.report);r.initialization.witness=f.record(a,'oracle-init-witness.json');r.initialization.scientificSha256=r.initializationScientificSha256=a.sha256;f.replace(p.s,'oracle-init-preflight.json',r);await assert.rejects(()=>validateOracleInitOutputs(p.s,p.s.attemptId,f.outputs(p.s),f.context,f.deps),/Initializer|initialization/);
 }
 const f=createOracleInitFixture(),t=await modeledTraining(f);t.report.completeIterations=999;f.replace(t.s,'oracle-init-training.json',t.report);await assert.rejects(()=>validateOracleInitOutputs(t.s,t.s.attemptId,f.outputs(t.s),f.context,f.deps),/coverage/);
});
test('oracle GPU workload dependency names exactly the two adopted CPU witnesses and both must agree',async()=>{
 const {modeledPreflight}=await import('./fixtures/oracle-init.mjs'),{oracleInitPreflightEvidence}=await import('@/lib/forensics/oracle-init-inputs');const f=createOracleInitFixture('oracle');
 await assert.rejects(()=>oracleInitPreflightEvidence(f.dataset.caseId,f.context,f.deps),/two complete/);const p0=await modeledPreflight(f),p1=await modeledPreflight(f,1);const proof=await oracleInitPreflightEvidence(f.dataset.caseId,f.context,f.deps);assert.equal(proof.reports.length,2);assert.equal(proof.scientificSha256,p0.report.initializationScientificSha256);
 p1.report.initialization.scientificSha256='b'.repeat(64);f.replace(p1.s,'oracle-init-preflight.json',p1.report);await assert.rejects(()=>oracleInitPreflightEvidence(f.dataset.caseId,f.context,f.deps),/witnesses differ|identity fields/);
});
