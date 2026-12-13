// Isolated modeled authority and outputs. These bytes are never runtime evidence.
import { deflateSync, crc32 } from 'node:zlib';
import { forensicByteHash, forensicHash, canonicalForensicJson } from '@/lib/forensics/canonical';
import { admissionMaterial, uuid, sha } from './generator-camera.mjs';
import { sealGeneratorCameraAdmission, buildGeneratorSpatialDataset, GENERATOR_SPATIAL_SCOPE } from '@/lib/forensics/generator-camera-contracts';
import { SPATIAL_COORDINATES } from '@/lib/forensics/spatial-types';
import { resolveTopologyInputs, topologyWireInputs, TOPOLOGY_TRAINING_ATTEMPTS, topologyTrainingPolicy } from '@/lib/forensics/topology-inputs';
import { topologyAuthorityFixture } from './topology-authority.mjs';
import { TOPOLOGY_OBSERVATION_STEPS, TOPOLOGY_HISTORICAL_OBSERVATION_STEPS } from '@/lib/forensics/topology-results';

export { uuid, sha };
export function png(width = 512, height = 384, mark = 0) {
  const chunk = (name, data) => { const kind = Buffer.from(name), out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length); kind.copy(out, 4); data.copy(out, 8); out.writeUInt32BE(crc32(Buffer.concat([kind, data])), data.length + 8); return out; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const pixels = Buffer.alloc(height * (width * 3 + 1)); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels.fill(typeof mark === 'number' ? mark : (x + y) % 2 ? mark.high : mark.low, y * (width * 3 + 1) + 1 + x * 3, y * (width * 3 + 1) + 4 + x * 3);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
export function npz(columns) {
  const local = [], central = []; let offset = 0;
  for (const [key, { shape, values }] of Object.entries(columns)) {
    const header = Buffer.from(`{'descr': '<f4', 'fortran_order': False, 'shape': (${shape.join(', ')}${shape.length === 1 ? ',' : ''}), }\n`), data = Buffer.alloc(10 + header.length + values.length * 4);
    Buffer.from([147,78,85,77,80,89,1,0]).copy(data); data.writeUInt16LE(header.length, 8); header.copy(data, 10); values.forEach((v, i) => data.writeFloatLE(v, 10 + header.length + i * 4));
    const name = Buffer.from(`${key}.npy`), compressed = deflateSync(data).subarray(2, -4), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50); l.writeUInt16LE(8, 8); l.writeUInt32LE(crc32(data), 14); l.writeUInt32LE(compressed.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(name.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(data), 16); c.writeUInt32LE(compressed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    local.push(l, name, compressed); central.push(c, name); offset += l.length + name.length + compressed.length;
  }
  const cbytes = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(columns).length, 8); end.writeUInt16LE(Object.keys(columns).length, 10); end.writeUInt32LE(cbytes.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cbytes, end]);
}
export function createTopologyFixture(arm = 'fixed') {
  const gaussianCount=4096, live=topologyAuthorityFixture();
  let next = 10000; const bytes = new Map(), derivations = [], specs = [], receipts = [];
  const material = admissionMaterial({caseId:live.spec.caseId});
  for (const frame of material.frames) {
    const data = png(512, 384, frame.fixtureOrdinal), hash = forensicByteHash(data);
    frame.display = { ...frame.display, sha256: hash, byteLength: data.length, objectKey: hash }; frame.sourceIdentity.displaySha256 = hash; bytes.set(frame.display.id, data);
    derivations.push({ caseId: material.caseId, evidenceId: frame.original.id, output: frame.display, outputName: 'display.png' });
  }
  const admission = sealGeneratorCameraAdmission(material), dataset = buildGeneratorSpatialDataset(admission);
  Object.assign(admission,{id:live.registry.freeze.cameraAuthority.admissionId,admissionSha256:live.registry.freeze.cameraAuthority.admissionSha256});
  Object.assign(dataset,{id:live.registry.freeze.cameraAuthority.datasetId,datasetSha256:live.registry.freeze.cameraAuthority.datasetSha256});
  const authority = { authorityType: 'GENERATOR_GROUND_TRUTH', admissionId: admission.id, admissionSha256: admission.admissionSha256, datasetId: dataset.id, datasetSha256: dataset.datasetSha256 };
  const camera = { authorityType: authority.authorityType, authority: { admissionId: authority.admissionId, admissionSha256: authority.admissionSha256, datasetId: authority.datasetId, datasetSha256: authority.datasetSha256 }, admission, dataset };
  const trainPolicy = { version: 'gaussian-train-policy/v1', seed: 7, iterations: 1000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: .005, shDegree: 0, densification: 'disabled-v1' };
  const trainInputs = dataset.frames.filter(f => f.split === 'train').map((f, ordinal) => ({ artifact: admission.frames.find(a => a.sourceIdentity.id === f.frameId).display, evidenceId: f.sourceIdentity.sourceEvidenceId, role: 'spatial-train-image', ordinal }));
  const renderPolicies = ['held-out', 'validation'].map(mode => ({ version: 'spatial-render-policy/v1', mode, frameIds: dataset.frames.filter(f => f.split === mode).map(f => f.frameId), camera: null, background: [0,0,0] }));
  const projection = { path: '/isolated/training.json', sha256: sha('isolated-training'), byteLength: 100 };
  const context = { admission:structuredClone(live.registry.admission), descriptor: { ...structuredClone(live.registry.descriptor), trainingProjection: projection, oracle:{path:'/isolated/oracle.py',sha256:sha('oracle'),byteLength:100},diagnosticExtension:{path:'/isolated/native.so',sha256:sha('diagnostic'),byteLength:100}, freeze: { path: '/isolated/freeze.json', sha256: sha('isolated-freeze'), byteLength: 100 } }, freeze: { schema: 'forensic-spatial-topology-freeze/v1', experimentId: live.registry.freeze.experimentId, caseId: dataset.caseId, cameraAuthority: authority, design:live.registry.freeze.design, trainingAttempts: TOPOLOGY_TRAINING_ATTEMPTS, training: { inputs: topologyWireInputs(trainInputs), parameters: { policy: trainPolicy, trainingSha256: projection.sha256, datasetSha256: dataset.datasetSha256 } }, renderPolicies,
    renderViews: Object.fromEntries(renderPolicies.map(p => [p.mode, dataset.frames.filter(f => f.split === p.mode).map(f => ({ frameId: f.frameId, width: 512, height: 384, camera: f.camera, split: f.split }))])),
    evaluationTargets: Object.fromEntries(renderPolicies.map(p => [p.mode, dataset.frames.filter(f => f.split === p.mode).map(f => ({ frameId: f.frameId, targetSha256: f.sourceIdentity.displaySha256, masks: [] }))])),
    evaluationPolicy: { version: 'spatial-evaluation-policy/v1', metrics: 'rgb-unit-range-v1', regionGrid: 4 }, consistencyPolicy: { version: 'scene-consistency-policy/v1', thresholds: 'descriptive-v1' },criteria:{modeled:true},sourcePins:{modeled:sha('source')},science:{topologyDiagnosticSha256:sha('diagnostic'),sourcePins:{'spatial_gpu_child.py':sha('child')}},buildManifest:{productionExtensionSha256:sha('native'),diagnosticExtension:{sha256:sha('diagnostic')}} } };
  const readBytes = async (a, limit = Infinity) => { const b = bytes.get(a.id); if (!b || b.length > limit || forensicByteHash(b) !== a.sha256 || b.length !== a.byteLength) throw Error('Modeled artifact byte identity failed'); return b; };
  const deps = {
    cameraInputs: async () => camera, derivations: id => derivations.filter(d => d.caseId === id), receipts: id => receipts.filter(r => r.caseId === id),
    receipt: (id, caseId, analyzer) => { const receipt = receipts.find(r => r.id === id); if (!receipt || receipt.completion !== 'complete' || caseId && receipt.caseId !== caseId || analyzer && receipt.analyzer.id !== analyzer) throw Error('Modeled completed receipt required'); const spec = specs.find(s => s.id === receipt.experimentId); return { receipt, spec }; },
    output: (spec, attemptId, outputs, name) => { const rows = derivations.filter(d => d.attemptId === attemptId && d.outputName === name); if (rows.length !== 1 || rows[0].experimentId !== spec.id || !outputs.some(a => canonicalForensicJson(a) === canonicalForensicJson(rows[0].output))) throw Error('Modeled exact adopted output required: ' + name); return rows[0]; },
    readBytes, readJson: async (a, limit) => JSON.parse((await readBytes(a, limit)).toString()), verify: async a => readBytes(a),
  };
  deps.report = async (receipt, name) => { const { spec } = deps.receipt(receipt.id), d = deps.output(spec, receipt.attemptId, receipt.outputs, name); return { ...d, value: await deps.readJson(d.output) }; };
  const binding = (stage, checkpoint = 1000, repeatIndex = 0, selectedArm=arm) => ({ experimentId: context.freeze.experimentId, freezeSha256: context.descriptor.freeze.sha256, stage, arm:selectedArm, repeatIndex, controlPrefixSha256:selectedArm==='fixed'?null:(()=>{const d=derivations.find(d=>d.outputName==='topology-training.json'&&specs.find(s=>s.id===d.experimentId)?.parameters.topology.arm==='fixed');return d?JSON.parse(bytes.get(d.output.id)).controlPrefixSha256:sha('missing-control');})(), ...(stage === 'train' ? {} : { checkpoint }) });
  const outputs = s => derivations.filter(d => d.attemptId === s.attemptId).map(d => d.output);
  const spec = (id, resolved) => { const s = { id: uuid(next++), caseId: dataset.caseId, attemptId: uuid(next++), analyzer: { id, version: 'modeled', implementationSha256: context.admission.implementationSha256, environmentSha256: context.admission[['gaussian-train','spatial-render'].includes(id)?'environmentSha256':'cpuEnvironmentSha256'] }, ...resolved, specSha256: sha(`spec-${next}`), resources: { gpu: ['gaussian-train','spatial-render'].includes(id) } }; specs.push(s); return s; };
  const put = (s, name, value, role = 'analysis-report') => { const data = Buffer.isBuffer(value) ? value : Buffer.from(canonicalForensicJson(value)), hash = forensicByteHash(data), a = { id: uuid(next++), sha256: hash, byteLength: data.length, role, storage: 'derived', objectKey: hash }; bytes.set(a.id, data); derivations.push({ id: uuid(next++), caseId: dataset.caseId, experimentId: s.id, attemptId: s.attemptId, evidenceId: s.inputs[0].evidenceId, outputName: name, output: a }); return a; };
  const seal = s => { const receipt = { id: uuid(next++), caseId: dataset.caseId, experimentId: s.id, attemptId: s.attemptId, specSha256: s.specSha256, analyzer: s.analyzer, environmentSha256: s.analyzer.environmentSha256, completion: 'complete', execution:{serviceStatus:'succeeded',service:{topologyDescriptor:context.descriptor,topologyFreeze:context.freeze,topologyAdmission:context.admission,topologyBinding:s.parameters.topology,...(s.resources.gpu?{gpuHost:context.admission.host}:{})}}, outputs: outputs(s) }; receipts.push(receipt); return receipt; };
  const replace = (s, name, value) => { const d = derivations.find(d => d.attemptId === s.attemptId && d.outputName === name), old = d.output, data = Buffer.isBuffer(value) ? value : Buffer.from(canonicalForensicJson(value)), hash = forensicByteHash(data); d.output = { ...old, sha256: hash, byteLength: data.length, objectKey: hash }; bytes.set(old.id, data); for (const receipt of receipts.filter(r => r.attemptId === s.attemptId)) receipt.outputs = outputs(s); return d.output; };
  const blob = (a, basename, mediaType = 'application/json') => ({ basename, sha256: a.sha256, byteLength: a.byteLength, mediaType });
  const record=(a,basename)=>({basename,sha256:a.sha256,byteLength:a.byteLength});
  const resolve = (stage, sourceIds = [], checkpoint = 1000, mode = 'held-out', repeatIndex = 0, selectedArm=arm) => resolveTopologyInputs({ caseId: dataset.caseId, analyzerId: { train:'gaussian-train',render:'spatial-render',evaluate:'spatial-evaluate',consistency:'scene-consistency' }[stage], sourceReceiptIds: sourceIds, policy: stage === 'train' ? topologyTrainingPolicy() : stage === 'render' ? renderPolicies.find(p => p.mode === mode) : stage === 'evaluate' ? context.freeze.evaluationPolicy : context.freeze.consistencyPolicy, binding: binding(stage, checkpoint, repeatIndex, selectedArm), context }, deps);
  const reference = { name: 'gsplat', version: 'modeled', implementationSha256: sha('native') };
  context.freeze.science.reference=reference;
  context.freeze.science.pairedViewRngState={modeled:true};context.freeze.science.pairedViewSequence=Array.from({length:1000},(_,i)=>dataset.frames.filter(f=>f.split==='train')[i%7].frameId);
  const commonReport = s => { const request = { action: s.analyzer.id, gpuBudgetBytes: 8589934592, parameters: s.parameters }; return { success: true, scientificQualification: false, scope: GENERATOR_SPATIAL_SCOPE, request, requestCanonicalSha256: forensicHash(request), cameraAuthority: authority, criteriaCanonicalSha256: forensicHash(context.freeze.science), buildManifestCanonicalSha256: forensicHash(context.freeze.buildManifest), reference, sourcePins: { ...context.freeze.science.sourcePins,oracle:sha('oracle'),diagnosticExtension:sha('diagnostic'),productionExtension:sha('native') }, numericalFunctionSourceSha256: { train: sha('function') }, limitations: ['Modeled output only'] }; };
  context.descriptor.freeze.sha256=forensicHash(context.freeze);context.admission.freezeSha256=context.descriptor.freeze.sha256;
  return { arm, gaussianCount, context, camera, admission, dataset, authority, trainPolicy, renderPolicies, deps, bytes, derivations, specs, receipts, spec, put, seal, replace, outputs, blob, record, resolve, binding, reference, commonReport };
}
export async function modeledTraining(f, repeatIndex = 0, arm=f.arm) {
  const s = f.spec('gaussian-train', await f.resolve('train', [], 1000, 'held-out', repeatIndex, arm));
  const count = f.gaussianCount, policy = s.parameters.policy, columns = { positions: { shape: [count,3], values: Array(count*3).fill(1) }, scales: { shape: [count,3], values: Array(count*3).fill(.125) }, rotations: { shape: [count,4], values: Array.from({length:count*4}, (_,i) => i%4===0 ? 1 : 0) }, opacities: { shape: [count], values: Array(count).fill(.5) }, colors: { shape: [count,3], values: Array(count*3).fill(.5) } };
  const initial = f.put(s, 'initial.npz', npz(columns)), checkpoints = [], states = {}; let previous = null;
  for (const iteration of [500,1000]) {
    const suffix = String(iteration).padStart(6,'0'), tensors = f.put(s, `gaussians-${suffix}.npz`, npz(columns));
    const stride = Math.ceil(count / 4096), indices = Array.from({length:Math.ceil(count/stride)},(_,i)=>i*stride);
    const preview = { schema: 'forensic-gaussian-preview/v1', label: 'Modeled diagnostic centers', totalCount: count, stride, indices };
    for (const [key, c] of Object.entries(columns)) preview[key] = indices.map(i=>c.shape.length === 1 ? c.values[i] : c.values.slice(i*c.shape[1], (i+1)*c.shape[1]));
    const previewArtifact = f.put(s, `preview-${suffix}.json`, preview);
    const state = { schema: 'forensic-gaussian-state/v1', datasetSha256: f.dataset.datasetSha256, trainingSha256: s.parameters.trainingSha256, iteration, coordinateSystem: SPATIAL_COORDINATES, count, shDegree: 0, covariance: 'R diag(scales^2) R^T', quaternionOrder: 'wxyz', colorDomain: 'display-rgb-unit-range', tensors: f.blob(tensors, `gaussians-${suffix}.npz`, 'application/x-npz'), preview: f.blob(previewArtifact, `preview-${suffix}.json`), localizationCellSize: .1, arrays: Object.entries(columns).map(([key,c])=>({key,dtype:'float32',shape:c.shape})), limitations: ['Modeled state'] };
    const stateArtifact = f.put(s, `state-${suffix}.json`, state); states[iteration] = {state,stateArtifact}; if (iteration === 1000) f.put(s, 'state.json', state);
    const optimizer = f.put(s, `optimizer-${suffix}.npz`, npz(columns)), rng = f.put(s, `rng-${suffix}.npz`, npz(columns));
    const checkpoint = { schema: 'forensic-gaussian-checkpoint/v1', datasetSha256: state.datasetSha256, trainingSha256: state.trainingSha256, iteration, stateSha256: stateArtifact.sha256, optimizer: 'Adam', optimizerState: f.blob(optimizer, `optimizer-${suffix}.npz`, 'application/x-npz'), rngState: f.blob(rng, `rng-${suffix}.npz`, 'application/x-npz'), parentCheckpointSha256: previous, policy, limitations: [] };
    const a = f.put(s, `checkpoint-${suffix}.json`, checkpoint); checkpoints.push(f.blob(a, `checkpoint-${suffix}.json`)); previous = a.sha256;
  }
  const frameOrder = f.dataset.frames.filter(f=>f.split==='train').map(f=>f.frameId), iterations = Array.from({length:1000},(_,i)=>({iteration:i+1,frameId:frameOrder[i%7],loss:.25,gaussianCount:count,elapsedSeconds:(i+1)/100}));
  const history = { schema:'forensic-spatial-topology-history/v1',cameraAuthority:f.authority,topology:s.parameters.topology,datasetSha256:f.dataset.datasetSha256,trainingSha256:s.parameters.trainingSha256,policy,reference:f.reference,initialization:{method:'train-camera-frustum-v1',seed:7,initialStateSha256:initial.sha256,frameOrder,depthPolicy:'Modeled train only',depthBoundsByFrame:[],maskedPixelsExcluded:0},optimizer:{},loss:{},iterations,densityHistory:[{iteration:0,count,cloned:0,split:0,pruned:0,reason:'initial-fixed4096'},{iteration:500,count,cloned:0,split:arm==='adaptive'?128:0,pruned:arm==='adaptive'?128:0,reason:arm==='adaptive'?'frozen-one128-event500':'fixed-observation-control'}],checkpoints,finalStateSha256:states[1000].stateArtifact.sha256,determinism:{},resources:{},limitations:[] };
  const h = f.put(s,'training-history.json',history), groups = ['positions','logScales','rotations','opacityLogits','colorLogits'];
  const measurement=g=>({sha256:sha(g),dtype:'<f4',shape:[count],l2:1,maxAbs:1,finite:true});
  const rows = TOPOLOGY_OBSERVATION_STEPS.map(step=>({...iterations[step-1],gradients:Object.fromEntries(groups.map(g=>[g,measurement(g)])),afterConstraints:Object.fromEntries(groups.map(g=>[g,measurement(g)])),rngAfterViewSelection:{numpy:sha('rng')},rngAfter:{numpy:sha('rng')},nativeBackward:[{op:'rasterize_to_pixels_3dgs_bwd'},{op:'projection_ewa_3dgs_fused_bwd'}]}));
  const observations=Array.from({length:10},(_,i)=>{const name=`topology-observations-${String(i).padStart(2,'0')}.json`;return f.record(f.put(s,name,rows.slice(i*100,(i+1)*100)),name);});
  const windows=Array.from({length:10},(_,i)=>{const name=`topology-window-${String(i).padStart(2,'0')}.npz`;return f.record(f.put(s,name,npz({gradients:{shape:[25,4096,3],values:Array(25*4096*3).fill(0)}})),name,'application/x-npz');});
  const probes=Array.from({length:7},(_,i)=>{const name=`topology-probe-${i}.npz`;return f.record(f.put(s,name,npz(Object.fromEntries(['before','after'].map(k=>[k,{shape:[384,512,3],values:Array(384*512*3).fill(.5)}])))),name,'application/x-npz');});
  const probeMetadata=['before','after'].flatMap(phase=>frameOrder.map((frameId,viewIndex)=>({phase,frameId,viewIndex,loss:.25,prediction:{...measurement('probe'),sha256:forensicByteHash(Buffer.from(new Float32Array(384*512*3).fill(.5).buffer)),shape:[384,512,3]},alpha:measurement('alpha')})));
  const before=f.record(f.put(s,'topology-event-before.npz',npz(columns)),'topology-event-before.npz','application/x-npz'),after=f.record(f.put(s,'topology-event-after.npz',npz(columns)),'topology-event-after.npz','application/x-npz');
  const controlPrefixMaterial={schema:'forensic-spatial-topology-control-prefix/v1',iteration:500,observationsSha256:forensicHash(rows.slice(0,500)),modeled:true};
  const controlPrefixSha256=forensicHash(controlPrefixMaterial);
  const proposal={pairs:128,mapping:Array.from({length:128},(_,rank)=>({rank,minusSlot:rank,plusSlot:rank+128,minusId:4096+2*rank,plusId:4097+2*rank}))};
  const event={schema:'forensic-spatial-topology-event/v1',design:f.context.freeze.design,iteration:500,checkpointSemantics:'PRE_TOPOLOGY_EVENT',arm,applied:arm==='adaptive',countBefore:4096,countAfter:4096,pairs:128,proposal,proposalSha256:forensicHash(proposal),controlPrefixMaterial,controlPrefixSha256,before,after,probes,probeMetadata,replayCount:10,pureReplays:Array(10).fill(sha('proposal-replay')),identityPreserved:true,survivorsExact:true,momentInheritanceExact:true,rngUnchanged:true};
  const eventArtifact=f.put(s,'topology-event.json',event);
  const report={...f.commonReport(s),schema:'forensic-spatial-topology-training/v1',trainingPerformed:true,policy,completeIterations:1000,checkpointSteps:[500,1000],observationSteps:TOPOLOGY_OBSERVATION_STEPS,historicalObservationSteps:TOPOLOGY_HISTORICAL_OBSERVATION_STEPS,design:f.context.freeze.design,observations,windows,probes,controlPrefixSha256,event:{report:f.record(eventArtifact,'topology-event.json'),before,after},checkpoints:[500,1000].map(iteration=>({iteration})),viewSequenceCanonicalSha256:forensicHash(iterations.map(r=>r.frameId)),originalHistory:f.blob(h,'training-history.json'),initialArtifact:f.blob(initial,'initial.npz','application/x-npz'),finalState:f.blob(f.outputs(s).find(a=>a.sha256===states[1000].stateArtifact.sha256),'state.json')};
  report.pairedViewRngApplied=false;report.numpyRngAfterInitialization=f.context.freeze.science.pairedViewRngState;report.naturalNumpyRngAfterInitialization=f.context.freeze.science.pairedViewRngState;
  report.nativeGates=[1,501].map(iteration=>({iteration,gaussianCount:count,collectorCalls:2,collectorRepeatExact:true,reducerRepeatExact:true,cpuSerialExact:true,inputBytesUnchanged:true,partials:measurement('partials'),writes:measurement('writes'),reduced:measurement('reduced'),cpuSerial:measurement('reduced')}));
  report.nativeBackwardCounts={rasterize_to_pixels_3dgs_bwd:1000,projection_ewa_3dgs_fused_bwd:1000};
  f.put(s,'topology-training.json',report); return {s,receipt:f.seal(s),states,history,columns,rows,report,event};
}
export async function modeledRender(f, training, checkpoint=1000, mode='held-out') {
  const s=f.spec('spatial-render',await f.resolve('render',[training.receipt.id],checkpoint,mode,training.s.parameters.topology.repeatIndex,training.s.parameters.topology.arm));
  const views=s.parameters.views.map((v,i)=>{const rgb=f.put(s,`view-${String(i).padStart(3,'0')}.png`,png(512,384,{low:80,high:255}),'display-proxy'), layers=f.put(s,`view-${String(i).padStart(3,'0')}-layers.npz`,npz({alpha:{shape:[384,512],values:Array(512*384).fill(1)},depth:{shape:[384,512],values:Array(512*384).fill(3)}}));return {...v,rgb:f.blob(rgb,`view-${String(i).padStart(3,'0')}.png`,'image/png'),layers:f.blob(layers,`view-${String(i).padStart(3,'0')}-layers.npz`,'application/x-npz')};});
  const render={schema:'forensic-spatial-topology-render/v1',datasetSha256:f.dataset.datasetSha256,stateSha256:s.parameters.stateSha256,scope:GENERATOR_SPATIAL_SCOPE,cameraAuthority:f.authority,topology:s.parameters.topology,label:'reconstructed-synthesized-view',policy:s.parameters.policy,renderer:f.reference,gaussianCount:f.gaussianCount,localizationCellSize:.1,views,limitations:['Modeled Topology render']};
  const a=f.put(s,'render.json',render), report={...f.commonReport(s),schema:'forensic-spatial-topology-render-report/v1',trainingPerformed:false,checkpoint,render:f.blob(a,'render.json')};f.put(s,'topology-render.json',report);return {s,receipt:f.seal(s),render,report};
}
