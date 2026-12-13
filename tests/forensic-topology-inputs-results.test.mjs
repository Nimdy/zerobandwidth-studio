import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
// NumPy-dependent Python runs on the science interpreter (FORENSICS_TEST_PYTHON, #51); system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || 'python3';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { forensicHash } from '@/lib/forensics/canonical';
import { parseSpatialRender, parseSpatialEvaluation, parseSceneConsistency } from '@/lib/forensics/spatial-types';
import { parseTopologyBinding, revalidateTopologyInputs, resolveTopologyInputs, topologySourceReceiptIds } from '@/lib/forensics/topology-inputs';
import { parseTopologyRender, parseTopologyEvaluation, parseTopologyConsistency, validateTopologyOutputs } from '@/lib/forensics/topology-results';
import { createTopologyFixture, modeledTraining, modeledRender, sha, uuid } from './fixtures/topology.mjs';

const validate = (f,s) => validateTopologyOutputs(s,s.attemptId,f.outputs(s),f.context,f.deps);
function executeCpu(f,s) {
  const files = Object.fromEntries(s.inputs.map(i=>[i.artifact.sha256,f.bytes.get(i.artifact.id).toString('base64')]));
  const result = spawnSync(python,['-c',`import base64,importlib.util,json,pathlib,shutil,sys,tempfile
root=pathlib.Path('forensics-server').resolve();sys.path.insert(0,str(root))
request=json.load(sys.stdin)
with tempfile.TemporaryDirectory(prefix='topology-cpu-contract-') as directory:
 d=pathlib.Path(directory);out=d/'outputs';out.mkdir()
 shutil.copyfile(root/'topology/service/spatial_topology_cpu.py',d/'spatial_topology_cpu.py')
 (d/'adapters').symlink_to(root/'adapters',target_is_directory=True)
 spec=importlib.util.spec_from_file_location('isolated_topology_cpu',d/'spatial_topology_cpu.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
 paths={}
 for key,value in request['files'].items():
  p=d/key;p.write_bytes(base64.b64decode(value));paths[key]=str(p)
 envelope={'action':request['action'],'parameters':request['parameters'],'topologyFreeze':request['freeze']}
 for name in module.output_adapter.output_types(envelope,paths,module.child.io):
  leaf=out/name;leaf.touch(mode=0o600)
 module.run(envelope,paths,out)
 print(json.dumps({p.name:base64.b64encode(p.read_bytes()).decode() for p in out.iterdir()}))
`],{input:JSON.stringify({action:s.analyzer.id,parameters:s.parameters,freeze:f.context.freeze,files}),encoding:'utf8',maxBuffer:64*1024*1024});
  assert.equal(result.status,0,result.stderr);
  for(const [name,data] of Object.entries(JSON.parse(result.stdout))) f.put(s,name,Buffer.from(data,'base64'),name.endsWith('.png')?'display-proxy':'analysis-report');
  return f.seal(s);
}

test('Topology binding is closed and admits descendants for all three frozen arm/repeat pairs',()=>{
  for(const [arm,repeat] of [['fixed',0],['adaptive',0],['adaptive',1]]) { const f=createTopologyFixture(arm); for(const stage of ['train','render','evaluate','consistency']) assert.deepEqual(parseTopologyBinding(f.binding(stage,1000,repeat)),f.binding(stage,1000,repeat)); }
  const f=createTopologyFixture();
  for(const mutate of [b=>{delete b.freezeSha256;},b=>{b.repeatIndex=2;},b=>{b.repeatIndex=-0;},b=>{b.schema='invented';},b=>{b.gaussianCount=8192;},b=>{b.stage='unknown';},b=>{delete b.controlPrefixSha256;},b=>{b.controlPrefixSha256=sha('invented');},b=>{b.repeatIndex=1;}]){const b=f.binding('train');mutate(b);assert.throws(()=>parseTopologyBinding(b));}
  for(const b of [{...f.binding('train'),checkpoint:1000},{...f.binding('render'),checkpoint:500},((b)=>{delete b.checkpoint;return b;})(f.binding('consistency'))])assert.throws(()=>parseTopologyBinding(b));
});
test('Topology optimizer receives only seven admitted TRAIN images and capsule projection SHA',async()=>{
  const f=createTopologyFixture(),resolved=await f.resolve('train');assert.equal(resolved.inputs.length,7);assert.ok(resolved.inputs.every(i=>i.role==='spatial-train-image'));
  assert.equal(resolved.parameters.trainingSha256,f.context.descriptor.trainingProjection.sha256);assert.equal(f.dataset.trainingAuthorized,false);
  const withheld=new Set(f.dataset.frames.filter(r=>r.split!=='train').map(r=>r.sourceIdentity.displayArtifactId));assert.ok(resolved.inputs.every(i=>!withheld.has(i.artifact.id)));
  const s=f.spec('gaussian-train',resolved);await revalidateTopologyInputs(s,f.context,f.deps);
  s.qualification={};await assert.rejects(()=>revalidateTopologyInputs(s,f.context,f.deps),/historical qualification/);delete s.qualification;
  s.inputs.push({...s.inputs[0],ordinal:7});await assert.rejects(()=>revalidateTopologyInputs(s,f.context,f.deps),/sealed inputs/);
});
test('stale authority, changed recipe/projection and held-out grants refuse before execution',async()=>{
  for(const mutate of [f=>{f.context.freeze.cameraAuthority.authorityType='F4_SOLVED';},f=>{f.context.freeze.cameraAuthority.admissionSha256=sha('stale');},f=>{f.context.freeze.training.inputs[0].artifactId=f.admission.frames[2].display.id;},f=>{f.context.freeze.training.parameters.policy.iterations=2000;},f=>{f.context.descriptor.trainingProjection.sha256=sha('other');}]){const f=createTopologyFixture();mutate(f);await assert.rejects(()=>f.resolve('train'));}
  const f=createTopologyFixture(),request={caseId:f.dataset.caseId,analyzerId:'gaussian-train',sourceReceiptIds:[],policy:f.trainPolicy,binding:{...f.binding('train'),freezeSha256:sha('stale')},context:f.context};await assert.rejects(()=>resolveTopologyInputs(request,f.deps),/freeze/);
});
test('complete modeled control and adaptive repeats retain all1000 updates, 46 scientific outputs and pre-event checkpoint500',async()=>{
  const f=createTopologyFixture('adaptive');
  for(const [arm,repeat] of [['fixed',0],['adaptive',0],['adaptive',1]]) { const t=await modeledTraining(f,repeat,arm);await validate(f,t.s);assert.equal(t.history.iterations.length,1000);assert.equal(f.outputs(t.s).length,46);assert.deepEqual(t.history.checkpoints.map(c=>c.basename),['checkpoint-000500.json','checkpoint-001000.json']); }
});
test('adaptive prefix must come from one exact complete adopted fixed-control authority',async()=>{
  const f=createTopologyFixture('adaptive');await assert.rejects(()=>f.resolve('train'),/adopted fixed control/);
  const control=await modeledTraining(f,0,'fixed');await assert.doesNotReject(()=>f.resolve('train'));
  const binding={...f.binding('train'),controlPrefixSha256:sha('caller-invented')};await assert.rejects(()=>resolveTopologyInputs({caseId:f.dataset.caseId,analyzerId:'gaussian-train',sourceReceiptIds:[],policy:f.trainPolicy,binding,context:f.context},f.deps),/adopted fixed-control report/);
  control.receipt.execution.service.topologyAdmission={...f.context.admission,environmentSha256:sha('other')};await assert.rejects(()=>f.resolve('train'),/environment|authority/);control.receipt.execution.service.topologyAdmission=f.context.admission;
  control.receipt.execution.serviceStatus='failed';await assert.rejects(()=>f.resolve('train'),/service did not succeed/);control.receipt.execution.serviceStatus='succeeded';
  control.receipt.completion='failed';await assert.rejects(()=>f.resolve('train'),/adopted fixed control/);control.receipt.completion='complete';
  await modeledTraining(f,0,'fixed');await assert.rejects(()=>f.resolve('train'),/one complete/);
});
test('checkpoint descendants preserve adaptive repeat identity even when state bytes are identical',async()=>{
  const f=createTopologyFixture('adaptive');await modeledTraining(f,0,'fixed');const t=await modeledTraining(f,0),other=await modeledTraining(f,1);
  assert.equal(t.states[1000].stateArtifact.sha256,other.states[1000].stateArtifact.sha256);assert.notEqual(t.states[1000].stateArtifact.id,other.states[1000].stateArtifact.id);
  const a=await f.resolve('render',[t.receipt.id]);assert.equal(a.inputs[0].artifact.id,t.states[1000].stateArtifact.id);
  const b=await f.resolve('render',[other.receipt.id],1000,'held-out',1);assert.equal(b.inputs[0].artifact.id,other.states[1000].stateArtifact.id);
  await assert.rejects(()=>f.resolve('render',[other.receipt.id]),/arm, repeat or checkpoint/);
  const s=f.spec('spatial-render',a);s.inputs[0]={...s.inputs[0],artifact:other.states[1000].stateArtifact};assert.deepEqual(topologySourceReceiptIds(s,f.deps),[other.receipt.id]);await assert.rejects(()=>revalidateTopologyInputs(s,f.context,f.deps),/repeat or checkpoint/);
});
test('real Topology CPU evaluator and consistency retain frozen numerical formats and truthful authority',async()=>{
  const f=createTopologyFixture(),t=await modeledTraining(f),r=await modeledRender(f,t);await validate(f,r.s);assert.throws(()=>parseSpatialRender(r.render));
  const e=f.spec('spatial-evaluate',await f.resolve('evaluate',[r.receipt.id])),er=executeCpu(f,e);await validate(f,e);
  const report=(await f.deps.report(er,'evaluation.json')).value;assert.deepEqual(parseTopologyEvaluation(report,f.authority),report);assert.throws(()=>parseSpatialEvaluation(report));assert.equal(report.views.length,4);assert.ok(report.views.every(v=>v.regions.length===16&&v.metrics.included.pixelCount===512*384));
  const c=f.spec('scene-consistency',await f.resolve('consistency',[er.id])),cr=executeCpu(f,c);await validate(f,c);
  const scene=(await f.deps.report(cr,'consistency.json')).value;assert.deepEqual(parseTopologyConsistency(scene,f.authority),scene);assert.throws(()=>parseSceneConsistency(scene));assert.equal(scene.observations.heldOutViewCount,4);
  const persistent=(await f.deps.report(cr,'persistent-residuals.json')).value;assert.equal(persistent.schema,'forensic-spatial-topology-persistent-residuals/v1');
  const invalid=structuredClone(report);invalid.views[0].targetSha256=sha('other-target');f.replace(e,'evaluation.json',invalid);await assert.rejects(()=>validate(f,e),/target bytes/);
});
test('validation evaluation cannot be repurposed as held-out consistency',async()=>{
  const f=createTopologyFixture(),t=await modeledTraining(f),r=await modeledRender(f,t,1000,'validation');await validate(f,r.s);
  const e=f.spec('spatial-evaluate',await f.resolve('evaluate',[r.receipt.id])),receipt=executeCpu(f,e);await validate(f,e);assert.equal((await f.deps.report(receipt,'evaluation.json')).value.views.length,1);
  await assert.rejects(()=>f.resolve('consistency',[receipt.id]),/four held-out/);await assert.rejects(()=>f.resolve('evaluate',[r.receipt.id],2000),/checkpoint/);
});
test('schema, authority, binding and dimensions fail within the primary result contract',async()=>{
  const f=createTopologyFixture(),t=await modeledTraining(f),r=await modeledRender(f,t);
  for(const mutate of [v=>{delete v.cameraAuthority;},v=>{v.cameraAuthority.authorityType='F4_SOLVED';},v=>{v.scope='fixed-F4-camera-conditional-appearance-holdout';},v=>{v.schema='forensic-spatial-render/v1';},v=>{v.topology.stage='evaluate';},v=>{v.views.pop();},v=>{v.sourceGeometryReceiptId=uuid(999);}]){const value=structuredClone(r.render);mutate(value);assert.throws(()=>parseTopologyRender(value,f.authority));}
  const changed=structuredClone(r.render);changed.views[0].width=511;f.replace(r.s,'render.json',changed);await assert.rejects(()=>validate(f,r.s),/camera projection/);
});
test('hash-consistent coverage and non-finite scientific claims refuse adoption',async()=>{
  const f=createTopologyFixture(),t=await modeledTraining(f);const changed=structuredClone(t.report);changed.completeIterations=2000;f.replace(t.s,'topology-training.json',changed);await assert.rejects(()=>validate(f,t.s),/trajectory coverage/);
  for(const mutate of [rows=>rows.pop(),rows=>{rows[0].gradients.positions.finite=false;}]) { const rows=structuredClone(t.rows.slice(0,100));mutate(rows);const a=f.replace(t.s,'topology-observations-00.json',rows);const report=structuredClone(t.report);report.observations[0]=f.record(a,'topology-observations-00.json');f.replace(t.s,'topology-training.json',report);await assert.rejects(()=>validate(f,t.s),/observation shard|non-finite/); }
});
test('event application, prefix and exact source claims cannot be transplanted',async()=>{
  const f=createTopologyFixture(),t=await modeledTraining(f);const bad=structuredClone(t.report);bad.sourcePins.oracle=sha('substituted');f.replace(t.s,'topology-training.json',bad);await assert.rejects(()=>validate(f,t.s),/pins differ/);
  for(const mutate of [e=>{e.applied=true;},e=>{e.controlPrefixMaterial.observationsSha256=sha('other');e.controlPrefixSha256=forensicHash(e.controlPrefixMaterial);},e=>{e.proposal.mapping[1].minusSlot=e.proposal.mapping[0].minusSlot;e.proposalSha256=forensicHash(e.proposal);},e=>{e.replayCount=9;}]){const event=structuredClone(t.event);mutate(event);const a=f.replace(t.s,'topology-event.json',event);const report=structuredClone(t.report);report.event.report=f.record(a,'topology-event.json');report.controlPrefixSha256=event.controlPrefixSha256;f.replace(t.s,'topology-training.json',report);await assert.rejects(()=>validate(f,t.s),/event|prefix|proposal/);}
});
async function mutant(guard,replacement) {
 const original=await readFile(new URL('../lib/forensics/topology-inputs.ts',import.meta.url),'utf8'),changed=original.replace(guard,replacement);assert.notEqual(changed,original);
 const dependencies={'server-only':{}};for(const name of ['contracts','camera-inputs','store','storage','spatial-parameters','spatial-types','spatial-read-server'])dependencies[`./${name}`]=await import(`@/lib/forensics/${name}`);
 const compiled=ts.transpileModule(changed,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}),out={};new Function('require','exports',compiled.outputText)(name=>dependencies[name],out);return out;
}
test('removing prefix provenance admits an adaptive run without an adopted fixed control',async()=>{
  const out=await mutant('await verifyTopologyControlPrefix(caseId, binding, context, deps);','');const f=createTopologyFixture('adaptive'),request={caseId:f.dataset.caseId,analyzerId:'gaussian-train',sourceReceiptIds:[],policy:f.trainPolicy,binding:f.binding('train'),context:f.context};await assert.rejects(()=>resolveTopologyInputs(request,f.deps),/adopted fixed control/);await assert.doesNotReject(()=>out.resolveTopologyInputs(request,f.deps));
});
test('removing revalidation equality admits an actual eighth held-out optimizer grant',async()=>{
  const out=await mutant('!spatialSame(resolved.inputs, spec.inputs) || !spatialSame(resolved.parameters, spec.parameters)','false');const f=createTopologyFixture(),s=f.spec('gaussian-train',await f.resolve('train')),held=f.admission.frames[2];s.inputs.push({artifact:held.display,evidenceId:held.sourceIdentity.sourceEvidenceId,role:'spatial-train-image',ordinal:7});await assert.rejects(()=>revalidateTopologyInputs(s,f.context,f.deps),/sealed inputs/);await out.revalidateTopologyInputs(s,f.context,f.deps);
});
test('both first and post-event native gates and paired-view evidence are mandatory',async()=>{
  const f=createTopologyFixture(),t=await modeledTraining(f);
  for(const mutate of [r=>{r.nativeGates[1].cpuSerialExact=false;},r=>{r.nativeGates[1].cpuSerial.sha256=sha('different');},r=>{r.nativeGates[1].inputBytesUnchanged=false;},r=>{r.nativeGates.pop();},r=>{r.pairedViewRngApplied=true;},r=>{r.numpyRngAfterInitialization={wrong:true};}]){const value=structuredClone(t.report);mutate(value);f.replace(t.s,'topology-training.json',value);await assert.rejects(()=>validate(f,t.s),/native|shared view/);}
});

test('actual Python scientific digest lexemes survive the Cockpit adoption boundary',async()=>{
  const f=createTopologyFixture(),t=await modeledTraining(f);
  const produced=spawnSync('python3',['-c',`import hashlib,json,sys
x=json.load(sys.stdin)
def enc(v):return json.dumps(v,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def sha(v):return hashlib.sha256(v).hexdigest()
for row in x['rows']:
 row['gradients']['positions']['l2']=1.0
 row['gradients']['positions']['maxAbs']=1e-8
shards=[enc(x['rows'][i*100:(i+1)*100]).decode() for i in range(10)]
e=x['event'];e['proposal']['parentCutoff']=1e-8
e['proposalSha256']=sha(enc(e['proposal']))
e['controlPrefixMaterial'].update(observationsSha256=sha(enc(x['rows'][:500])),proposalSha256=e['proposalSha256'],floatingZero=0.0)
e['controlPrefixSha256']=sha(enc(e['controlPrefixMaterial']))
print(json.dumps({'shards':shards,'event':enc(e).decode()}))`],{input:JSON.stringify({rows:t.rows,event:t.event}),encoding:'utf8',maxBuffer:16*1024**2});
  assert.equal(produced.status,0,produced.stderr);const encoded=JSON.parse(produced.stdout),event=JSON.parse(encoded.event),report=structuredClone(t.report);
  assert.notEqual(forensicHash(event.controlPrefixMaterial),event.controlPrefixSha256);
  report.observations=encoded.shards.map((value,i)=>{const name=`topology-observations-${String(i).padStart(2,'0')}.json`;return f.record(f.replace(t.s,name,Buffer.from(value)),name);});
  report.event.report=f.record(f.replace(t.s,'topology-event.json',Buffer.from(encoded.event)),'topology-event.json');report.controlPrefixSha256=event.controlPrefixSha256;
  f.replace(t.s,'topology-training.json',report);await validate(f,t.s);
  const bad=encoded.event.replace('"floatingZero":0.0','"floatingZero":0');report.event.report=f.record(f.replace(t.s,'topology-event.json',Buffer.from(bad)),'topology-event.json');f.replace(t.s,'topology-training.json',report);await assert.rejects(()=>validate(f,t.s),/prefix/);
});
