import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
// The pinned geometry environment supplies NumPy; system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || 'python3';
import { deflateSync, crc32 } from 'node:zlib';

let active;
mock.module('@/lib/forensics/storage', { namedExports: {
  readArtifactBytes: async (artifact, limit) => { const bytes = active.bytes.get(artifact.id); assert.ok(bytes); assert.ok(bytes.length <= limit); assert.equal(hash(bytes), artifact.sha256); return bytes; },
  verifyArtifact: async artifact => { assert.equal(hash(active.bytes.get(artifact.id)), artifact.sha256); },
} });
mock.module('@/lib/forensics/store', { namedExports: {
  listCaseDerivations: id => active.derivations.filter(d => d.caseId === id), listCaseReceipts: id => active.receipts.filter(r => r.caseId === id),
  getForensicReceipt: id => active.receipts.find(r => r.id === id) ?? null, readExperimentSpec: id => active.specs.find(s => s.id === id) ?? null,
} });
mock.module('@/lib/forensics/geometry-read-server', { namedExports: { validateGeometryOutputs: async () => {}, readGeometryView: async id => ({ receiptId: id }) } });
mock.module('@/lib/forensics/generator-camera-store', { namedExports: {
  readGeneratorCameraAdmission: () => null, readGeneratorSpatialDataset: () => null, findGeneratorCameraAdmission: () => null,
} });
const types = await import('@/lib/forensics/spatial-types');
const { parseSpatialParameters, spatialDefaultParameters } = await import('@/lib/forensics/spatial-parameters');
const { resolveSpatialInputs } = await import('@/lib/forensics/spatial-inputs');
const { validateSpatialOutputs, readSpatialView } = await import('@/lib/forensics/spatial-read-server');
const uuid = i => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sha = c => c.repeat(64), R = [[1,0,0],[0,1,0],[0,0,1]], caseId = uuid(1), evidenceId = uuid(2);
function png(width=16,height=16,mark=0) {
  const crc=bytes=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
  const chunk=(name,bytes)=>{const type=Buffer.from(name),out=Buffer.alloc(12+bytes.length);out.writeUInt32BE(bytes.length);type.copy(out,4);bytes.copy(out,8);out.writeUInt32BE(crc(Buffer.concat([type,bytes])),8+bytes.length);return out;};
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2;const pixels=Buffer.alloc(height*(width*3+1));for(let y=0;y<height;y++)pixels.fill(mark,y*(width*3+1)+1,(y+1)*(width*3+1));
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
function put(name, value, spec, role='analysis-report') {
  const bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value)), artifact={id:uuid(active.counter++),sha256:hash(bytes),byteLength:bytes.length,role,storage:'derived',objectKey:sha('f')};active.bytes.set(artifact.id,bytes);
  if(spec) active.derivations.push({id:uuid(active.counter++),caseId,evidenceId,experimentId:spec.id,attemptId:spec.attemptId,outputName:name,output:artifact,parents:spec.inputs.map(i=>i.artifact)});
  return artifact;
}
function spec(analyzer,parameters,inputs=[]) { const s={id:uuid(active.counter++),caseId,attemptId:uuid(active.counter++),analyzer:{id:analyzer,version:'1',implementationSha256:sha('a'),environmentSha256:sha('b')},parameters,inputs:inputs.map((i,ordinal)=>({...i,ordinal}))};active.specs.push(s);return s; }
function seal(s) { const r={id:uuid(active.counter++),caseId,experimentId:s.id,attemptId:s.attemptId,analyzer:s.analyzer,completion:'complete',outputs:active.derivations.filter(d=>d.attemptId===s.attemptId).map(d=>d.output)};active.receipts.push(r);return r; }
function outputs(s) { return active.derivations.filter(d=>d.attemptId===s.attemptId).map(d=>d.output); }
function validate(s) { return validateSpatialOutputs(s,s.attemptId,outputs(s)); }
function blob(artifact,name,type='application/json') { return {basename:name,sha256:artifact.sha256,byteLength:artifact.byteLength,mediaType:type}; }
function replace(s,name,value) { const d=active.derivations.find(d=>d.attemptId===s.attemptId&&d.outputName===name), old=d.output, bytes=Buffer.from(JSON.stringify(value));d.output={...old,sha256:hash(bytes),byteLength:bytes.length};active.bytes.set(old.id,bytes);for(const r of active.receipts) if(r.attemptId===s.attemptId) r.outputs=r.outputs.map(a=>a.id===old.id?d.output:a);return d.output; }
function setup() {
  active={bytes:new Map(),specs:[],receipts:[],derivations:[],counter:100};
  const nativeSpec=spec('image-measurements',{}), frames=[];
  for(let i=0;i<4;i++) {
    const native=put(`native-${i}`,Buffer.from(`native${i}`),nativeSpec,'native-decoded'),display=put(`proxy-${i}.png`,png(16,16,i),nativeSpec,'display-proxy'),id=`${uuid(10)}:${i}`;
    const camera={model:'PINHOLE',params:[10,10,8,8],worldToCameraR:R,worldToCameraT:[i?-i:0,0,0],center:[i,0,0],intrinsicsSource:{status:'known',source:'synthetic calibration',uncertainty:'test only'},trackCount:20,reprojectionRmsPx:.1};
    const sourceIdentity={id,sourceEvidenceId:evidenceId,receiptId:uuid(10),streamIndex:0,decodedOrdinal:i,pts:String(i),timeBaseNumerator:'1',timeBaseDenominator:'24',nativeSha256:native.sha256,displaySha256:display.sha256,nativeArtifactId:native.id,displayArtifactId:display.id,width:16,height:16,bitDepth:8,nativePixelFormat:'rgb24',decoderBuild:sha('d'),conversionPath:[],displayConversion:[],statistics:{sensitiveHeldOutMean:i*20},inputOrder:i};
    frames.push({id,sourceEvidenceId:evidenceId,streamIndex:0,decodedOrdinal:i,pts:String(i),timeBaseNumerator:'1',timeBaseDenominator:'24',nativeSha256:native.sha256,displayProxySha256:display.sha256,width:16,height:16,ordering:i,state:'registered',reasons:[],camera,features:[],sourceIdentity});
  }
  const nativeReceipt=seal(nativeSpec), geometry={schema:'forensic-geometry/v1',coordinateSystem:types.SPATIAL_COORDINATES,chronology:'timed',support:{connectedComponents:1,medianTriangulationAngleDegrees:2,rotationOnly:false,staticSceneSupport:'supported',intrinsicsStable:null,degeneracies:[]},frames,points:[],pairs:[],diagnostics:[],limitations:['Synthetic fixture only']};
  const gspec=spec('scene-geometry',{},nativeReceipt.outputs.map(artifact=>({artifact,evidenceId,role:'geometry-display-input'}))),gartifact=put('geometry.json',geometry,gspec),greceipt=seal(gspec);
  const policy={version:'spatial-dataset-policy/v1',trainFrameIds:frames.slice(0,3).map(f=>f.id),validationFrameIds:[],heldOutFrameIds:[frames[3].id],seed:7,masks:[]},dspec=spec('spatial-dataset',{policy,geometrySha256:gartifact.sha256,geometryReceiptId:greceipt.id},[{artifact:gartifact,evidenceId,role:'spatial-geometry'}]);
  const dataset={schema:'forensic-spatial-dataset/v1',sourceGeometrySha256:gartifact.sha256,sourceGeometryReceiptId:greceipt.id,coordinateSystem:types.SPATIAL_COORDINATES,scope:types.SPATIAL_SCOPE,policy,frames:frames.map((f,i)=>({frameId:f.id,sourceIdentity:f.sourceIdentity,camera:f.camera,split:i<3?'train':'held-out',masks:[]})),excluded:[],cameraSupport:geometry.support,limitations:['Conditional all-view F4 cameras']},dartifact=put('dataset.json',dataset,dspec);
  const training={schema:'forensic-spatial-training/v1',datasetSha256:dartifact.sha256,sourceGeometrySha256:gartifact.sha256,scope:types.SPATIAL_SCOPE,coordinateSystem:types.SPATIAL_COORDINATES,seed:7,initialization:'train-camera-frustum-v1',frames:frames.slice(0,3).map(f=>({frameId:f.id,sourceEvidenceId:evidenceId,nativeSha256:f.nativeSha256,displaySha256:f.displayProxySha256,width:16,height:16,pts:f.pts,timeBaseNumerator:f.timeBaseNumerator,timeBaseDenominator:f.timeBaseDenominator,camera:types.spatialCameraFromGeometry(f.camera),masks:[]})),limitations:['Conditional all-view F4 cameras']};put('training.json',training,dspec);const dreceipt=seal(dspec);
  return {geometry,gspec,greceipt,policy,dataset,training,dspec,dreceipt};
}
function npz(columns) {
  const local=[],central=[];let offset=0;
  for(const [name,{shape,values}] of Object.entries(columns)) {
    const header=Buffer.from(`{'descr': '<f4', 'fortran_order': False, 'shape': (${shape.join(', ')}${shape.length===1?',':''}), }\n`),npy=Buffer.alloc(10+header.length+values.length*4);Buffer.from([147,78,85,77,80,89,1,0]).copy(npy);npy.writeUInt16LE(header.length,8);header.copy(npy,10);values.forEach((x,i)=>npy.writeFloatLE(x,10+header.length+i*4));
    const filename=Buffer.from(`${name}.npy`),l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50);l.writeUInt32LE(crc32(npy),14);l.writeUInt32LE(npy.length,18);l.writeUInt32LE(npy.length,22);l.writeUInt16LE(filename.length,26);local.push(l,filename,npy);
    const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50);c.writeUInt32LE(crc32(npy),16);c.writeUInt32LE(npy.length,20);c.writeUInt32LE(npy.length,24);c.writeUInt16LE(filename.length,28);c.writeUInt32LE(offset,42);central.push(c,filename);offset+=l.length+filename.length+npy.length;
  }
  const cbytes=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(Object.keys(columns).length,8);end.writeUInt16LE(Object.keys(columns).length,10);end.writeUInt32LE(cbytes.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,cbytes,end]);
}
async function trained(f, mutateColumns = () => {}) {
  const policy={...spatialDefaultParameters('gaussian-train'),iterations:1,checkpointEvery:1,initialGaussians:16,maxGaussians:16},resolved=await resolveSpatialInputs(caseId,'gaussian-train',[f.dreceipt.id],policy),s=spec('gaussian-train',resolved.parameters,resolved.inputs);
  const columns={positions:{shape:[16,3],values:Array(48).fill(1)},scales:{shape:[16,3],values:Array(48).fill(.125)},rotations:{shape:[16,4],values:Array.from({length:64},(_,i)=>i%4===0?1:0)},opacities:{shape:[16],values:Array(16).fill(.5)},colors:{shape:[16,3],values:Array(48).fill(.5)}};
  mutateColumns(columns);
  const tensors=put('gaussians-000001.npz',npz(columns),s),preview={schema:'forensic-gaussian-preview/v1',label:'Diagnostic centers, not a source image',totalCount:16,stride:1,indices:Array.from({length:16},(_,i)=>i)};
  for(const [key,{shape,values}] of Object.entries(columns))preview[key]=shape.length===1?values:Array.from({length:16},(_,i)=>values.slice(i*shape[1],(i+1)*shape[1]));
  const previewArtifact=put('preview-000001.json',preview,s),state={schema:'forensic-gaussian-state/v1',datasetSha256:resolved.parameters.datasetSha256,trainingSha256:resolved.parameters.trainingSha256,iteration:1,coordinateSystem:types.SPATIAL_COORDINATES,count:16,shDegree:0,covariance:'R diag(scales^2) R^T',quaternionOrder:'wxyz',colorDomain:'display-rgb-unit-range',tensors:blob(tensors,'gaussians-000001.npz','application/x-npz'),preview:blob(previewArtifact,'preview-000001.json'),localizationCellSize:.1,arrays:Object.entries(columns).map(([key,v])=>({key,dtype:'float32',shape:v.shape})),limitations:['Fixture only']};
  const stateArtifact=put('state.json',state,s);put('state-000001.json',state,s);
  const optimizer=put('optimizer-000001.npz',Buffer.from('opaque reference optimizer fixture'),s),rng=put('rng-000001.npz',Buffer.from('opaque reference RNG fixture'),s),checkpoint={schema:'forensic-gaussian-checkpoint/v1',datasetSha256:state.datasetSha256,trainingSha256:state.trainingSha256,iteration:1,stateSha256:stateArtifact.sha256,optimizer:'Adam',optimizerState:blob(optimizer,'optimizer-000001.npz','application/x-npz'),rngState:blob(rng,'rng-000001.npz','application/x-npz'),parentCheckpointSha256:null,policy,limitations:[]},checkpointArtifact=put('checkpoint-000001.json',checkpoint,s),initial=put('initial.npz',npz(columns),s);
  const history={schema:'forensic-spatial-history/v1',datasetSha256:state.datasetSha256,trainingSha256:state.trainingSha256,policy,reference:{name:'gsplat',version:'fixture',implementationSha256:sha('e')},initialization:{method:'train-camera-frustum-v1',seed:7,initialStateSha256:initial.sha256,frameOrder:f.training.frames.map(f=>f.frameId),depthPolicy:'train-only test',depthBoundsByFrame:[],maskedPixelsExcluded:0},optimizer:{},loss:{},iterations:[{iteration:1,frameId:f.training.frames[0].frameId,loss:.5,gaussianCount:16,elapsedSeconds:.1}],densityHistory:[{iteration:0,count:16,cloned:0,split:0,pruned:0,reason:'disabled-v1'}],checkpoints:[blob(checkpointArtifact,'checkpoint-000001.json')],finalStateSha256:stateArtifact.sha256,determinism:{},resources:{},limitations:[]};put('training-history.json',history,s);const receipt=seal(s);return {s,receipt,state,stateArtifact,columns,history,preview};
}

test('draft defaults are visible but empty dataset/render policies cannot admit work',()=>{
  assert.equal(spatialDefaultParameters('spatial-dataset').seed,7);assert.throws(()=>parseSpatialParameters('spatial-dataset',undefined));assert.throws(()=>parseSpatialParameters('spatial-render',undefined));
  assert.throws(()=>parseSpatialParameters('gaussian-train',{...spatialDefaultParameters('gaussian-train'),shDegree:1}));assert.throws(()=>parseSpatialParameters('gaussian-train',{...spatialDefaultParameters('gaussian-train'),checkpointEvery:1}));
});
test('dataset and sanitized training retain exact camera and rational identities without withheld statistics',async()=>{
  const f=setup();await validate(f.dspec);const resolved=await resolveSpatialInputs(caseId,'gaussian-train',[f.dreceipt.id],spatialDefaultParameters('gaussian-train'));
  assert.equal(resolved.inputs.length,4);assert.ok(resolved.inputs.every(i=>['spatial-training','spatial-train-image'].includes(i.role)));
  assert.ok(!resolved.inputs.some(i=>i.artifact.sha256===f.geometry.frames[3].displayProxySha256));assert.ok(!JSON.stringify(f.training).includes('sensitiveHeldOutMean'));
  const view=await readSpatialView(f.dreceipt.id);assert.equal(Object.keys(view.sourceArtifactUrls).length,4);assert.deepEqual(view.synthesizedArtifactUrls,{});
});
test('same bytes cannot cross splits under distinct frame IDs and invalid F4 support refuses before execution',async()=>{
  const f=setup();const changed=structuredClone(f.dataset);changed.frames[3].sourceIdentity.displaySha256=changed.frames[0].sourceIdentity.displaySha256;assert.throws(()=>types.parseSpatialDataset(changed),/identical observation bytes/);
  const g=structuredClone(f.geometry);g.support.degeneracies=['calibration-homography-ambiguity'];const artifact=replace(f.gspec,'geometry.json',g);f.dspec.inputs[0].artifact=artifact;f.dspec.parameters.geometrySha256=artifact.sha256;
  await assert.rejects(()=>resolveSpatialInputs(caseId,'spatial-dataset',[f.greceipt.id],f.policy),/insufficient or ambiguous/);
});
test('changed split, source camera, omitted frame and statistics injection refuse adoption',async()=>{
  for(const mutate of [d=>d.dataset.frames[0].camera.center[0]=30,d=>d.dataset.frames.pop(),d=>d.training.frames[0].statistics={heldOut:99},d=>d.training.frames.push({...d.training.frames[0],frameId:d.geometry.frames[3].id})]){
    const f=setup();mutate(f);replace(f.dspec,'dataset.json',f.dataset);replace(f.dspec,'training.json',f.training);await assert.rejects(()=>validate(f.dspec));
  }
});
test('training adopts complete normalized finite tensors and refuses held-out grants, stale state and NaN',async()=>{
  const f=setup(),t=await trained(f);await validate(t.s);
  const held=active.derivations.find(d=>d.output.id===f.geometry.frames[3].sourceIdentity.displayArtifactId).output;t.s.inputs.push({artifact:held,evidenceId,role:'spatial-train-image',ordinal:4});await assert.rejects(()=>validate(t.s),/train-only/);t.s.inputs.pop();
  const changed=structuredClone(t.state);changed.datasetSha256=sha('f');replace(t.s,'state.json',changed);await assert.rejects(()=>validate(t.s),/fixed training/);
  const fresh=setup(),bad=await trained(fresh);bad.columns.scales.values[0]=NaN;const artifact=active.derivations.find(d=>d.attemptId===bad.s.attemptId&&d.outputName==='gaussians-000001.npz').output,bytes=npz(bad.columns);active.bytes.set(artifact.id,bytes);artifact.sha256=hash(bytes);artifact.byteLength=bytes.length;bad.state.tensors=blob(artifact,'gaussians-000001.npz','application/x-npz');replace(bad.s,'state.json',bad.state);await assert.rejects(()=>validate(bad.s),/non-finite/);
});
test('signed-zero float32 tensors match normalized JSON previews without rewriting authoritative bytes',async()=>{
  const f=setup(),t=await trained(f,columns=>{for(const [key,index] of [['positions',0],['rotations',1],['opacities',0],['colors',0]])columns[key].values[index]=-0;});
  const tensor=active.derivations.find(d=>d.attemptId===t.s.attemptId&&d.outputName==='gaussians-000001.npz').output,bytes=Buffer.from(active.bytes.get(tensor.id));
  const positive=structuredClone(t.columns);for(const column of Object.values(positive))column.values=column.values.map(v=>v===0?0:v);
  assert.notEqual(hash(bytes),hash(npz(positive)),'The fixture retains signed-zero bits in the actual NPZ');
  await validate(t.s);
  assert.deepEqual(active.bytes.get(tensor.id),bytes);assert.equal(t.state.tensors.sha256,hash(bytes));
  const {canonicalForensicJson}=await import('@/lib/forensics/canonical');assert.throws(()=>canonicalForensicJson([-0]),/negative zero|non-canonical/i);
  t.preview.positions[0][0]=.25;const changed=replace(t.s,'preview-000001.json',t.preview);t.state.preview=blob(changed,'preview-000001.json');replace(t.s,'state.json',t.state);
  await assert.rejects(()=>validate(t.s),/preview differs/);
});
test('render computational grant contains scene only and exact withheld camera; target bytes first enter evaluation',async()=>{
  const f=setup(),t=await trained(f),policy={...spatialDefaultParameters('spatial-render'),frameIds:[f.geometry.frames[3].id]},resolved=await resolveSpatialInputs(caseId,'spatial-render',[t.receipt.id],policy);
  assert.deepEqual(resolved.inputs.map(i=>i.role),['spatial-gaussian-state','spatial-gaussian-tensors']);assert.ok(!resolved.inputs.some(i=>i.artifact.role==='display-proxy'));assert.deepEqual(resolved.parameters.views[0].camera,types.spatialCameraFromGeometry(f.geometry.frames[3].camera));
  const s=spec('spatial-render',resolved.parameters,resolved.inputs),rgb=put('view-000.png',png(),s,'display-proxy'),layers=put('view-000-layers.npz',npz({alpha:{shape:[16,16],values:Array(256).fill(1)},depth:{shape:[16,16],values:Array(256).fill(3)}}),s),render={schema:'forensic-spatial-render/v1',datasetSha256:t.state.datasetSha256,stateSha256:t.stateArtifact.sha256,scope:types.SPATIAL_SCOPE,label:'reconstructed-synthesized-view',policy,renderer:{name:'gsplat',version:'fixture',implementationSha256:sha('e')},gaussianCount:16,localizationCellSize:.1,views:[{...resolved.parameters.views[0],rgb:blob(rgb,'view-000.png','image/png'),layers:blob(layers,'view-000-layers.npz','application/x-npz')}],limitations:[]};put('render.json',render,s);const receipt=seal(s);await validate(s);
  const evalInputs=await resolveSpatialInputs(caseId,'spatial-evaluate',[receipt.id],spatialDefaultParameters('spatial-evaluate'));assert.ok(evalInputs.inputs.some(i=>i.role==='spatial-eval-target'&&i.artifact.sha256===f.geometry.frames[3].displayProxySha256));
  render.views[0].camera.center=[0,0,0];replace(s,'render.json',render);await assert.rejects(()=>validate(s),/center disagrees|camera/i);
});
test('train-only input guard is exercised: removing it admits the deliberately leaking extra input',async()=>{
  const {readFile}=await import('node:fs/promises'),ts=(await import('typescript')).default,source=await readFile(new URL('../lib/forensics/spatial-read-server.ts',import.meta.url),'utf8');
  const expression='images.length !== expectedIds.size || images.some(i => !expectedIds.has(i.artifact.id)) || context.training.frames.some(f => !images.some(i => i.artifact.sha256 === f.displaySha256 && i.evidenceId === f.sourceEvidenceId))',changed=source.replace(expression,'false');assert.notEqual(changed,source);
  const dependencies={'server-only':{},'node:zlib':await import('node:zlib')};for(const name of ['contracts','canonical','store','storage','geometry-types','geometry-read-server','spatial-parameters','spatial-types','generator-camera-contracts'])dependencies[`./${name}`]=await import(`@/lib/forensics/${name}`);
  const compiled=ts.transpileModule(changed,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}),out={};new Function('require','exports',compiled.outputText)(name=>dependencies[name],out);
  const f=setup(),t=await trained(f),held=active.derivations.find(d=>d.output.id===f.geometry.frames[3].sourceIdentity.displayArtifactId).output;t.s.inputs.push({artifact:held,evidenceId,role:'spatial-train-image',ordinal:4});await assert.rejects(()=>validate(t.s),/train-only/);await out.validateSpatialOutputs(t.s,t.s.attemptId,outputs(t.s));
});
test('Python closed stage policies accept the exact TS resolver DTO and reject unsafe or unsupported alternatives',async()=>{
  const f=setup(),t=await trained(f),render=await resolveSpatialInputs(caseId,'spatial-render',[t.receipt.id],{...spatialDefaultParameters('spatial-render'),frameIds:[f.geometry.frames[3].id]});
  const cases=[['spatial-dataset',f.dspec.parameters],['gaussian-train',t.s.parameters],['spatial-render',render.parameters]];
  const result=spawnSync(python,['-c',`import json,sys\nsys.path.insert(0,'forensics-server')\nfrom spatial_policy import parameters,policy,input_roles\nfrom protocol import Refusal\nfor name,value in json.load(sys.stdin):\n parameters(name,value)\n changed=dict(value);changed['path']='/tmp/leak'\n try:parameters(name,changed)\n except Refusal:pass\n else:raise AssertionError('unknown field admitted')\n assert input_roles(name)\nprint('policy branches executed')`],{input:JSON.stringify(cases),encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/executed/);
});

async function rendered(f,t) {
  const policy={...spatialDefaultParameters('spatial-render'),frameIds:[f.geometry.frames[3].id]},resolved=await resolveSpatialInputs(caseId,'spatial-render',[t.receipt.id],policy),s=spec('spatial-render',resolved.parameters,resolved.inputs);
  const rgb=put('view-000.png',png(16,16,60),s,'display-proxy'),layers=put('view-000-layers.npz',npz({alpha:{shape:[16,16],values:Array(256).fill(1)},depth:{shape:[16,16],values:Array(256).fill(3)}}),s),render={schema:'forensic-spatial-render/v1',datasetSha256:t.state.datasetSha256,stateSha256:t.stateArtifact.sha256,scope:types.SPATIAL_SCOPE,label:'reconstructed-synthesized-view',policy,renderer:{name:'gsplat',version:'fixture',implementationSha256:sha('e')},gaussianCount:16,localizationCellSize:.1,views:[{...resolved.parameters.views[0],rgb:blob(rgb,'view-000.png','image/png'),layers:blob(layers,'view-000-layers.npz','application/x-npz')}],limitations:[]};put('render.json',render,s);return {s,receipt:seal(s),render};
}
function executeCpu(action,s) {
  const files=Object.fromEntries(s.inputs.map(i=>[i.artifact.sha256,active.bytes.get(i.artifact.id).toString('base64')]));
  const result=spawnSync(python,['-c',`import base64,json,pathlib,sys,tempfile
sys.path.insert(0,'forensics-server')
import spatial_child
request=json.load(sys.stdin)
with tempfile.TemporaryDirectory(prefix='forensics-spatial-test-') as root:
 root=pathlib.Path(root);out=root/'outputs';out.mkdir();paths={}
 for sha,data in request['files'].items():
  path=root/sha;path.write_bytes(base64.b64decode(data));paths[sha]=str(path)
 getattr(spatial_child,request['action'])({'parameters':request['parameters']},paths,out)
 print(json.dumps({p.name:base64.b64encode(p.read_bytes()).decode() for p in out.iterdir()}))`],{input:JSON.stringify({action,parameters:s.parameters,files}),encoding:'utf8',maxBuffer:16*1024*1024});
  assert.equal(result.status,0,result.stderr);const outputs=JSON.parse(result.stdout);for(const [name,base64] of Object.entries(outputs))put(name,Buffer.from(base64,'base64'),s,name.endsWith('.png')?'display-proxy':'analysis-report');return outputs;
}
test('real CPU evaluation retains masked/unmasked coverage, 16 regions and finite NumPy outputs through sealed adoption',async()=>{
  const f=setup(),t=await trained(f),r=await rendered(f,t),resolved=await resolveSpatialInputs(caseId,'spatial-evaluate',[r.receipt.id],spatialDefaultParameters('spatial-evaluate')),s=spec('spatial-evaluate',resolved.parameters,resolved.inputs);executeCpu('evaluate',s);const receipt=seal(s);await validate(s);
  const evaluation=JSON.parse(active.bytes.get(outputs(s).find(a=>active.derivations.some(d=>d.output.id===a.id&&d.outputName==='evaluation.json')).id));assert.equal(evaluation.views[0].metrics.included.pixelCount,256);assert.equal(evaluation.views[0].regions.length,16);assert.equal(evaluation.views[0].metrics.excluded.status,'unavailable');
  const view=await readSpatialView(receipt.id);assert.equal(view.evaluation.views[0].targetSha256,f.geometry.frames[3].displayProxySha256);assert.ok(view.synthesizedArtifactUrls[view.evaluation.views[0].residual.sha256]);
  const sceneInputs=await resolveSpatialInputs(caseId,'scene-consistency',[receipt.id],spatialDefaultParameters('scene-consistency')),scene=spec('scene-consistency',sceneInputs.parameters,sceneInputs.inputs);assert.deepEqual(scene.inputs.map(i=>i.role),['spatial-evaluation','spatial-localization']);executeCpu('consistency',scene);const sceneReceipt=seal(scene);await validate(scene);
  const sceneView=await readSpatialView(sceneReceipt.id);assert.deepEqual(sceneView.state,view.state);assert.deepEqual(sceneView.history,view.history);assert.deepEqual(sceneView.render,view.render);assert.deepEqual(sceneView.evaluation,view.evaluation);assert.deepEqual(sceneView.sourceArtifactUrls,view.sourceArtifactUrls);assert.deepEqual(sceneView.synthesizedArtifactUrls,view.synthesizedArtifactUrls);assert.ok(sceneView.consistency);
  evaluation.views[0].targetSha256=sha('f');replace(s,'evaluation.json',evaluation);await assert.rejects(()=>validate(s),/source pixels/);
});
test('real CPU empty included mask remains unavailable; forged perfect support is rejected by the metric parser',async()=>{
  const f=setup();f.policy.masks=[{frameId:f.geometry.frames[3].id,x:0,y:0,width:1,height:1,reason:'Deliberate full exclusion test'}];f.dataset.frames[3].masks=f.policy.masks.map(({frameId,...mask})=>mask);const d=replace(f.dspec,'dataset.json',f.dataset);f.training.datasetSha256=d.sha256;replace(f.dspec,'training.json',f.training);
  const t=await trained(f),r=await rendered(f,t),resolved=await resolveSpatialInputs(caseId,'spatial-evaluate',[r.receipt.id],spatialDefaultParameters('spatial-evaluate')),s=spec('spatial-evaluate',resolved.parameters,resolved.inputs);const raw=executeCpu('evaluate',s),evaluation=JSON.parse(Buffer.from(raw['evaluation.json'],'base64'));await validate(s);assert.equal(evaluation.views[0].metrics.included.status,'unavailable');assert.equal(evaluation.views[0].metrics.included.psnrDb,null);evaluation.views[0].metrics.included.status='measured';evaluation.views[0].metrics.included.perfect=true;assert.throws(()=>types.parseSpatialEvaluation(evaluation),/empty metric region/);
});
