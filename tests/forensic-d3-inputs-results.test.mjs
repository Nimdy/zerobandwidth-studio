import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
// NumPy-dependent Python runs on the science interpreter (FORENSICS_TEST_PYTHON, #51); system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || 'python3';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { forensicHash } from '@/lib/forensics/canonical';
import { parseSpatialRender, parseSpatialEvaluation, parseSceneConsistency } from '@/lib/forensics/spatial-types';
import { parseD3Binding, revalidateD3Inputs, resolveD3Inputs, d3SourceReceiptIds } from '@/lib/forensics/d3-inputs';
import { parseD3Render, parseD3Evaluation, parseD3Consistency, validateD3Outputs } from '@/lib/forensics/d3-results';
import { createD3Fixture, modeledTraining, modeledRender, sha, uuid } from './fixtures/d3.mjs';

const validate = (f,s) => validateD3Outputs(s,s.attemptId,f.outputs(s),f.context,f.deps);
function executeCpu(f,s) {
  const files = Object.fromEntries(s.inputs.map(i=>[i.artifact.sha256,f.bytes.get(i.artifact.id).toString('base64')]));
  const result = spawnSync(python,['-c',`import base64,importlib.util,json,pathlib,shutil,sys,tempfile
root=pathlib.Path('forensics-server').resolve();sys.path.insert(0,str(root))
request=json.load(sys.stdin)
with tempfile.TemporaryDirectory(prefix='d3-cpu-contract-') as directory:
 d=pathlib.Path(directory);out=d/'outputs';out.mkdir()
 shutil.copyfile(root/'d3/service/spatial_d3_cpu.py',d/'spatial_d3_cpu.py')
 (d/'adapters').symlink_to(root/'adapters',target_is_directory=True)
 spec=importlib.util.spec_from_file_location('isolated_d3_cpu',d/'spatial_d3_cpu.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
 paths={}
 for key,value in request['files'].items():
  p=d/key;p.write_bytes(base64.b64decode(value));paths[key]=str(p)
 envelope={'action':request['action'],'parameters':request['parameters'],'d3Freeze':request['freeze']}
 for name in module.output_adapter.output_types(envelope,paths,module.child.io):
  leaf=out/name;leaf.touch(mode=0o600)
 module.run(envelope,paths,out)
 print(json.dumps({p.name:base64.b64encode(p.read_bytes()).decode() for p in out.iterdir()}))
`],{input:JSON.stringify({action:s.analyzer.id,parameters:s.parameters,freeze:f.context.freeze,files}),encoding:'utf8',maxBuffer:64*1024*1024});
  assert.equal(result.status,0,result.stderr);
  for(const [name,data] of Object.entries(JSON.parse(result.stdout))) f.put(s,name,Buffer.from(data,'base64'),name.endsWith('.png')?'display-proxy':'analysis-report');
  return f.seal(s);
}

test('D3 binding is closed and independently identifies both training repeats and only explicit repeat-zero descendants',()=>{
  const f=createD3Fixture();assert.deepEqual(parseD3Binding(f.binding('train',1000,1)),f.binding('train',1000,1));
  for(const mutate of [b=>{delete b.freezeSha256;},b=>{b.repeatIndex=2;},b=>{b.repeatIndex=-0;},b=>{b.schema='invented';},b=>{b.authorityType='F4_SOLVED';},b=>{b.stage='unknown';}]){const b=f.binding('train');mutate(b);assert.throws(()=>parseD3Binding(b));}
  for(const b of [{...f.binding('train'),checkpoint:1000},{...f.binding('render'),checkpoint:500},{...f.binding('evaluate'),repeatIndex:1},((b)=>{delete b.checkpoint;return b;})(f.binding('consistency'))])assert.throws(()=>parseD3Binding(b));
});
test('D3 optimizer receives only seven admitted TRAIN images and capsule projection SHA, without old qualification or F4 receipt',async()=>{
  const f=createD3Fixture(),resolved=await f.resolve('train');assert.equal(resolved.inputs.length,7);assert.ok(resolved.inputs.every(i=>i.role==='spatial-train-image'));
  assert.equal(resolved.parameters.trainingSha256,f.context.descriptor.trainingProjection.sha256);assert.equal(f.dataset.trainingAuthorized,false);
  const withheld=new Set(f.dataset.frames.filter(r=>r.split!=='train').map(r=>r.sourceIdentity.displayArtifactId));assert.ok(resolved.inputs.every(i=>!withheld.has(i.artifact.id)));
  const s=f.spec('gaussian-train',resolved);await revalidateD3Inputs(s,f.context,f.deps);
  s.qualification={};await assert.rejects(()=>revalidateD3Inputs(s,f.context,f.deps),/historical qualification/);delete s.qualification;
  s.inputs.push({...s.inputs[0],ordinal:7});await assert.rejects(()=>revalidateD3Inputs(s,f.context,f.deps),/sealed inputs/);
});
test('mixed authority, stale admission, changed freeze and held-out grants refuse before execution',async()=>{
  for(const mutate of [f=>{f.context.freeze.cameraAuthority.authorityType='F4_SOLVED';},f=>{f.context.freeze.cameraAuthority.admissionSha256=sha('stale');},f=>{f.context.freeze.training.inputs[0].artifactId=f.admission.frames[2].display.id;},f=>{f.context.freeze.training.parameters.policy.iterations=1000;},f=>{f.context.descriptor.trainingProjection.sha256=sha('other');}]){
    const f=createD3Fixture();mutate(f);await assert.rejects(()=>f.resolve('train'));
  }
  const f=createD3Fixture(),request={caseId:f.dataset.caseId,analyzerId:'gaussian-train',sourceReceiptIds:[],policy:f.trainPolicy,binding:{...f.binding('train'),freezeSha256:sha('stale')},context:f.context};await assert.rejects(()=>resolveD3Inputs(request,f.deps),/freeze/);
});
test('complete modeled 2000-step training validates all original states, four checkpoints and scientific observations',async()=>{
  const f=createD3Fixture(),t=await modeledTraining(f);await validate(f,t.s);assert.equal(t.history.iterations.length,2000);assert.deepEqual(t.history.checkpoints.map(c=>c.basename),[500,1000,1500,2000].map(n=>`checkpoint-${String(n).padStart(6,'0')}.json`));
  const history=structuredClone(t.history);history.iterations[999].frameId=f.dataset.policy.heldOutFrameIds[0];f.replace(t.s,'training-history.json',history);await assert.rejects(()=>validate(f,t.s),/train-only trajectory/);
});
test('checkpoint render selects named 1000 or 2000 state from repeat-zero receipt, never same-hash artifact from another repeat',async()=>{
  const f=createD3Fixture(),t=await modeledTraining(f),a=await f.resolve('render',[t.receipt.id],1000),b=await f.resolve('render',[t.receipt.id],2000);
  assert.equal(a.inputs[0].artifact.id,t.states[1000].stateArtifact.id);assert.equal(b.inputs[0].artifact.id,t.states[2000].stateArtifact.id);assert.notEqual(a.inputs[0].artifact.id,b.inputs[0].artifact.id);
  assert.deepEqual(a.inputs.map(i=>i.role),['spatial-gaussian-state','spatial-gaussian-tensors']);
  const other=await modeledTraining(f,1);assert.equal(other.states[1000].stateArtifact.sha256,t.states[1000].stateArtifact.sha256);assert.notEqual(other.states[1000].stateArtifact.id,t.states[1000].stateArtifact.id);
  await assert.rejects(()=>f.resolve('render',[other.receipt.id],1000),/different authority, repeat or checkpoint/);
  const s=f.spec('spatial-render',a);s.inputs[0]={...s.inputs[0],artifact:other.states[1000].stateArtifact};assert.deepEqual(d3SourceReceiptIds(s,f.deps),[other.receipt.id]);await assert.rejects(()=>revalidateD3Inputs(s,f.context,f.deps),/repeat or checkpoint/);
});
test('real D3 CPU evaluator and consistency retain frozen numerical formats and truthful authority through exact output joins',async()=>{
  const f=createD3Fixture(),t=await modeledTraining(f),r=await modeledRender(f,t,1000);await validate(f,r.s);assert.throws(()=>parseSpatialRender(r.render));
  const e=f.spec('spatial-evaluate',await f.resolve('evaluate',[r.receipt.id],1000)),er=executeCpu(f,e);await validate(f,e);
  const report=(await f.deps.report(er,'evaluation.json')).value;assert.deepEqual(parseD3Evaluation(report,f.authority),report);assert.throws(()=>parseSpatialEvaluation(report));assert.equal(report.views.length,4);assert.ok(report.views.every(v=>v.regions.length===16&&v.metrics.included.pixelCount===512*384));
  const c=f.spec('scene-consistency',await f.resolve('consistency',[er.id],1000)),cr=executeCpu(f,c);await validate(f,c);
  const scene=(await f.deps.report(cr,'consistency.json')).value;assert.deepEqual(parseD3Consistency(scene,f.authority),scene);assert.throws(()=>parseSceneConsistency(scene));assert.equal(scene.observations.heldOutViewCount,4);
  const persistent=(await f.deps.report(cr,'persistent-residuals.json')).value;assert.equal(persistent.schema,'forensic-spatial-d3-persistent-residuals/v1');assert.equal(persistent.minimumDistinctHeldOutViews,2);
  const invalid=structuredClone(report);invalid.views[0].targetSha256=sha('other-target');f.replace(e,'evaluation.json',invalid);await assert.rejects(()=>validate(f,e),/target bytes/);
});
test('validation evaluation has one view and cannot be repurposed as four-view held-out consistency',async()=>{
  const f=createD3Fixture(),t=await modeledTraining(f),r=await modeledRender(f,t,2000,'validation');await validate(f,r.s);
  const e=f.spec('spatial-evaluate',await f.resolve('evaluate',[r.receipt.id],2000)),receipt=executeCpu(f,e);await validate(f,e);const report=(await f.deps.report(receipt,'evaluation.json')).value;assert.equal(report.views.length,1);assert.equal(report.views[0].split,'validation');
  await assert.rejects(()=>f.resolve('consistency',[receipt.id],2000),/four held-out/);await assert.rejects(()=>f.resolve('evaluate',[r.receipt.id],1000),/checkpoint/);
});
test('schema, camera authority, binding, metrics and dimensions fail within the D3 primary result contract',async()=>{
  const f=createD3Fixture(),t=await modeledTraining(f),r=await modeledRender(f,t);
  for(const mutate of [v=>{delete v.cameraAuthority;},v=>{v.cameraAuthority.authorityType='F4_SOLVED';},v=>{v.scope='fixed-F4-camera-conditional-appearance-holdout';},v=>{v.schema='forensic-spatial-render/v1';},v=>{v.d3.stage='evaluate';},v=>{v.views.pop();},v=>{v.sourceGeometryReceiptId=uuid(999);}]){const value=structuredClone(r.render);mutate(value);assert.throws(()=>parseD3Render(value,f.authority));}
  const changed=structuredClone(r.render);changed.views[0].width=511;f.replace(r.s,'render.json',changed);await assert.rejects(()=>validate(f,r.s),/camera projection/);
});
test('sealed output substitutions and hash-consistent scientific coverage mutations refuse adoption',async()=>{
  const f=createD3Fixture(),t=await modeledTraining(f);const changed=structuredClone(t.report);changed.completeIterations=1000;f.replace(t.s,'d3-training.json',changed);await assert.rejects(()=>validate(f,t.s),/trajectory coverage/);
  f.replace(t.s,'d3-training.json',t.report);const row=structuredClone(t.rows);row.pop();const a=f.replace(t.s,'d3-observations.json',row);const report={...t.report,observations:{basename:'d3-observations.json',sha256:a.sha256,byteLength:a.byteLength}};f.replace(t.s,'d3-training.json',report);await assert.rejects(()=>validate(f,t.s),/observation.*coverage/);
});
test('hash-consistent non-finite scientific claims and substituted source pins fail their actual result joins',async()=>{
  const f=createD3Fixture(),t=await modeledTraining(f),bad=structuredClone(t.report);bad.sourcePins.oracle=sha('substituted-oracle');f.replace(t.s,'d3-training.json',bad);await assert.rejects(()=>validate(f,t.s),/pins differ/);
  const rows=structuredClone(t.rows);rows[0].gradients.positions.finite=false;const a=f.replace(t.s,'d3-observations.json',rows);f.replace(t.s,'d3-training.json',{...t.report,observations:{basename:'d3-observations.json',sha256:a.sha256,byteLength:a.byteLength}});await assert.rejects(()=>validate(f,t.s),/non-finite/);
});
test('deliberately removing descendant repeat guard admits a forbidden repeat-one binding',async()=>{
  const original=await readFile(new URL('../lib/forensics/d3-inputs.ts',import.meta.url),'utf8'),guard='r.repeatIndex !== 0 || ![1000, 2000].includes(r.checkpoint as number)',changed=original.replace(guard,'![1000, 2000].includes(r.checkpoint as number)');assert.notEqual(changed,original);
  const dependencies={'server-only':{}};for(const name of ['contracts','camera-inputs','store','storage','spatial-parameters','spatial-types','spatial-read-server'])dependencies[`./${name}`]=await import(`@/lib/forensics/${name}`);
  const compiled=ts.transpileModule(changed,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}),out={};new Function('require','exports',compiled.outputText)(name=>dependencies[name],out);
  const f=createD3Fixture(),binding={...f.binding('render'),repeatIndex:1};assert.throws(()=>parseD3Binding(binding),/repeat zero/);assert.deepEqual(out.parseD3Binding(binding),binding);
});
test('deliberately removing revalidation equality admits an actual eighth held-out optimizer grant',async()=>{
  const original=await readFile(new URL('../lib/forensics/d3-inputs.ts',import.meta.url),'utf8'),guard='!spatialSame(resolved.inputs, spec.inputs) || !spatialSame(resolved.parameters, spec.parameters)',changed=original.replace(guard,'false');assert.notEqual(changed,original);
  const dependencies={'server-only':{}};for(const name of ['contracts','camera-inputs','store','storage','spatial-parameters','spatial-types','spatial-read-server'])dependencies[`./${name}`]=await import(`@/lib/forensics/${name}`);
  const compiled=ts.transpileModule(changed,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}),out={};new Function('require','exports',compiled.outputText)(name=>dependencies[name],out);
  const f=createD3Fixture(),s=f.spec('gaussian-train',await f.resolve('train')),held=f.admission.frames[2];s.inputs.push({artifact:held.display,evidenceId:held.sourceIdentity.sourceEvidenceId,role:'spatial-train-image',ordinal:7});
  await assert.rejects(()=>revalidateD3Inputs(s,f.context,f.deps),/sealed inputs/);await out.revalidateD3Inputs(s,f.context,f.deps);
});
