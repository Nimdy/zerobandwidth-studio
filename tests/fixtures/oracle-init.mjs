// Isolated modeled authority and outputs. These bytes are never runtime evidence.
import { deflateSync, crc32 } from 'node:zlib';
import { forensicByteHash, forensicHash, canonicalForensicJson } from '@/lib/forensics/canonical';
import { admissionMaterial, uuid, sha } from './generator-camera.mjs';
import { sealGeneratorCameraAdmission, buildGeneratorSpatialDataset, GENERATOR_SPATIAL_SCOPE } from '@/lib/forensics/generator-camera-contracts';
import { SPATIAL_COORDINATES } from '@/lib/forensics/spatial-types';
import { resolveOracleInitInputs, oracleInitWireInputs, ORACLE_INIT_TRAINING_ATTEMPTS, oracleInitTrainingPolicy } from '@/lib/forensics/oracle-init-inputs';
import { ORACLE_INIT_OBSERVATION_STEPS, ORACLE_INIT_HISTORICAL_OBSERVATION_STEPS } from '@/lib/forensics/oracle-init-results';
import { oracleInitAuthorityFixture } from './oracle-init-authority.mjs';

export { uuid, sha };
export function png(width = 512, height = 384, mark = 0) {
  const chunk = (name, data) => { const kind = Buffer.from(name), out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length); kind.copy(out, 4); data.copy(out, 8); out.writeUInt32BE(crc32(Buffer.concat([kind, data])), data.length + 8); return out; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const pixels = Buffer.alloc(height * (width * 3 + 1)); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels.fill(typeof mark === 'number' ? mark : (x + y) % 2 ? mark.high : mark.low, y * (width * 3 + 1) + 1 + x * 3, y * (width * 3 + 1) + 4 + x * 3);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
export function npz(columns) {
  const local = [], central = []; let offset = 0;
  for (const [key, { shape, values, dtype = '<f4' }] of Object.entries(columns)) {
    const header = Buffer.from(`{'descr': '${dtype}', 'fortran_order': False, 'shape': (${shape.join(', ')}${shape.length === 1 ? ',' : ''}), }\n`), data = Buffer.alloc(10 + header.length + values.length * (dtype === '<f4' ? 4 : 8));
    Buffer.from([147,78,85,77,80,89,1,0]).copy(data); data.writeUInt16LE(header.length, 8); header.copy(data, 10); values.forEach((v, i) => { const offset=10+header.length+i*(dtype==='<f4'?4:8);if(dtype==='<f4')data.writeFloatLE(v,offset);else if(dtype==='<f8')data.writeDoubleLE(v,offset);else data.writeBigInt64LE(BigInt(v),offset);});
    const name = Buffer.from(`${key}.npy`), compressed = deflateSync(data).subarray(2, -4), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50); l.writeUInt16LE(8, 8); l.writeUInt32LE(crc32(data), 14); l.writeUInt32LE(compressed.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(name.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(data), 16); c.writeUInt32LE(compressed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    local.push(l, name, compressed); central.push(c, name); offset += l.length + name.length + compressed.length;
  }
  const cbytes = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(columns).length, 8); end.writeUInt16LE(Object.keys(columns).length, 10); end.writeUInt32LE(cbytes.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cbytes, end]);
}
export function createOracleInitFixture(arm = 'baseline') {
  const gaussianCount=4096, live=oracleInitAuthorityFixture();
  let next = 10000; const bytes = new Map(), derivations = [], specs = [], receipts = [];
  const material = admissionMaterial({caseId:live.spec.caseId});
  for (const frame of material.frames) {
    const data = png(512, 384, frame.fixtureOrdinal), hash = forensicByteHash(data);
    frame.display = { ...frame.display, sha256: hash, byteLength: data.length, objectKey: hash }; frame.sourceIdentity.displaySha256 = hash; bytes.set(frame.display.id, data);
    derivations.push({ caseId: material.caseId, evidenceId: frame.original.id, output: frame.display, outputName: 'display.png' });
  }
  material.sourceKind='controlled-synthetic';material.qualificationId='controlled-arc-d2/20261002';material.fixtureId='7e3f93e3-c0e2-4dae-8f8f-c4ce6379a118';material.evidence.scene.sha256='6b33247993e587ce8b439173eab2f2a20693e7cbc900fffc4b1096dea16c9de5';material.evidence.scene.objectKey=material.evidence.scene.sha256;
  const admission = sealGeneratorCameraAdmission(material), dataset = buildGeneratorSpatialDataset(admission);
  Object.assign(admission,{id:live.registry.freeze.cameraAuthority.admissionId,admissionSha256:live.registry.freeze.cameraAuthority.admissionSha256});
  Object.assign(dataset,{id:live.registry.freeze.cameraAuthority.datasetId,datasetSha256:live.registry.freeze.cameraAuthority.datasetSha256});
  const authority = { authorityType: 'GENERATOR_GROUND_TRUTH', admissionId: admission.id, admissionSha256: admission.admissionSha256, datasetId: dataset.id, datasetSha256: dataset.datasetSha256 };
  const camera = { authorityType: authority.authorityType, authority: { admissionId: authority.admissionId, admissionSha256: authority.admissionSha256, datasetId: authority.datasetId, datasetSha256: authority.datasetSha256 }, admission, dataset };
  const trainPolicy = { version: 'gaussian-train-policy/v1', seed: 7, iterations: 1000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: .005, shDegree: 0, densification: 'disabled-v1' };
  const trainInputs = dataset.frames.filter(f => f.split === 'train').map((f, ordinal) => ({ artifact: admission.frames.find(a => a.sourceIdentity.id === f.frameId).display, evidenceId: f.sourceIdentity.sourceEvidenceId, role: 'spatial-train-image', ordinal }));
  const renderPolicies = ['held-out', 'validation'].map(mode => ({ version: 'spatial-render-policy/v1', mode, frameIds: dataset.frames.filter(f => f.split === mode).map(f => f.frameId), camera: null, background: [0,0,0] }));
  const projection = { path: '/isolated/training.json', sha256: sha('isolated-training'), byteLength: 100 };
  const context = { admission:structuredClone(live.registry.admission), descriptor: { ...structuredClone(live.registry.descriptor), trainingProjection: projection, oracle:{path:'/isolated/oracle.py',sha256:sha('oracle'),byteLength:100},diagnosticExtension:structuredClone(live.registry.descriptor.diagnosticExtension), freeze: { path: '/isolated/freeze.json', sha256: sha('isolated-freeze'), byteLength: 100 } }, freeze: { schema: 'forensic-spatial-oracle-init-freeze/v1', experimentId: live.registry.freeze.experimentId, executionGenerationId:live.registry.freeze.executionGenerationId,caseId: dataset.caseId, geometryAuthority:live.registry.freeze.geometryAuthority,preflightAttempts:live.registry.freeze.preflightAttempts,cameraAuthority: authority, design:live.registry.freeze.design, trainingAttempts: ORACLE_INIT_TRAINING_ATTEMPTS, training: { inputs: oracleInitWireInputs(trainInputs), parameters: { policy: trainPolicy, trainingSha256: projection.sha256, datasetSha256: dataset.datasetSha256 } }, renderPolicies,
    renderViews: Object.fromEntries(renderPolicies.map(p => [p.mode, dataset.frames.filter(f => f.split === p.mode).map(f => ({ frameId: f.frameId, width: 512, height: 384, camera: f.camera, split: f.split }))])),
    evaluationTargets: Object.fromEntries(renderPolicies.map(p => [p.mode, dataset.frames.filter(f => f.split === p.mode).map(f => ({ frameId: f.frameId, targetSha256: f.sourceIdentity.displaySha256, masks: [] }))])),
    evaluationPolicy: { version: 'spatial-evaluation-policy/v1', metrics: 'rgb-unit-range-v1', regionGrid: 4 }, consistencyPolicy: { version: 'scene-consistency-policy/v1', thresholds: 'descriptive-v1' },criteria:structuredClone(live.registry.freeze.criteria),sourcePins:{modeled:sha('source')},science:{geometryImplementationSha256:sha('geometry-code'),oracleInitDiagnosticSha256:live.registry.descriptor.diagnosticExtension.sha256,sourcePins:{'spatial_gpu_child.py':sha('child')}},buildManifest:{executionBinding:structuredClone(live.registry.freeze.buildManifest.executionBinding),productionExtensionSha256:sha('native'),diagnosticExtension:{sha256:live.registry.descriptor.diagnosticExtension.sha256}} } };
  const readBytes = async (a, limit = Infinity) => { const b = bytes.get(a.id); if (!b || b.length > limit || forensicByteHash(b) !== a.sha256 || b.length !== a.byteLength) throw Error('Modeled artifact byte identity failed'); return b; };
  const deps = {
    cameraInputs: async () => camera, derivations: id => derivations.filter(d => d.caseId === id), receipts: id => receipts.filter(r => r.caseId === id),
    receipt: (id, caseId, analyzer) => { const receipt = receipts.find(r => r.id === id); if (!receipt || receipt.completion !== 'complete' || caseId && receipt.caseId !== caseId || analyzer && receipt.analyzer.id !== analyzer) throw Error('Modeled completed receipt required'); const spec = specs.find(s => s.id === receipt.experimentId); return { receipt, spec }; },
    output: (spec, attemptId, outputs, name) => { const rows = derivations.filter(d => d.attemptId === attemptId && d.outputName === name); if (rows.length !== 1 || rows[0].experimentId !== spec.id || !outputs.some(a => canonicalForensicJson(a) === canonicalForensicJson(rows[0].output))) throw Error('Modeled exact adopted output required: ' + name); return rows[0]; },
    readBytes, readJson: async (a, limit) => JSON.parse((await readBytes(a, limit)).toString()), verify: async a => readBytes(a),
  };
  deps.report = async (receipt, name) => { const { spec } = deps.receipt(receipt.id), d = deps.output(spec, receipt.attemptId, receipt.outputs, name); return { ...d, value: await deps.readJson(d.output) }; };
  const binding = (stage, checkpoint = 1000, repeatIndex = 0, selectedArm=arm) => ({ experimentId: context.freeze.experimentId, freezeSha256: context.descriptor.freeze.sha256, stage, arm:selectedArm, repeatIndex, ...(['train','preflight'].includes(stage) ? {} : { checkpoint }) });
  const outputs = s => derivations.filter(d => d.attemptId === s.attemptId).map(d => d.output);
  const spec = (id, resolved) => { const s = { id: uuid(next++), caseId: dataset.caseId, attemptId: uuid(next++), analyzer: { id, version: 'modeled', implementationSha256: context.admission.implementationSha256, environmentSha256: context.admission[['gaussian-train','spatial-render'].includes(id)?'environmentSha256':'cpuEnvironmentSha256'] }, ...resolved, specSha256: sha(`spec-${next}`), resources: { gpu: ['gaussian-train','spatial-render'].includes(id) } }; specs.push(s); return s; };
  const put = (s, name, value, role = 'analysis-report') => { const data = Buffer.isBuffer(value) ? value : Buffer.from(canonicalForensicJson(value)), hash = forensicByteHash(data), a = { id: uuid(next++), sha256: hash, byteLength: data.length, role, storage: 'derived', objectKey: hash }; bytes.set(a.id, data); derivations.push({ id: uuid(next++), caseId: dataset.caseId, experimentId: s.id, attemptId: s.attemptId, evidenceId: s.inputs[0].evidenceId, outputName: name, output: a }); return a; };
  const seal = s => { const receipt = { id: uuid(next++), caseId: dataset.caseId, experimentId: s.id, attemptId: s.attemptId, specSha256: s.specSha256, analyzer: s.analyzer, environmentSha256: s.analyzer.environmentSha256, completion: 'complete', execution:{serviceStatus:'succeeded',service:{oracleInitDescriptor:context.descriptor,oracleInitFreeze:context.freeze,oracleInitAdmission:context.admission,oracleInitBinding:s.parameters.oracleInit,...(s.resources.gpu?{gpuHost:context.admission.host}:{})}}, outputs: outputs(s) }; receipts.push(receipt); return receipt; };
  const replace = (s, name, value) => { const d = derivations.find(d => d.attemptId === s.attemptId && d.outputName === name), old = d.output, data = Buffer.isBuffer(value) ? value : Buffer.from(canonicalForensicJson(value)), hash = forensicByteHash(data); d.output = { ...old, sha256: hash, byteLength: data.length, objectKey: hash }; bytes.set(old.id, data); for (const receipt of receipts.filter(r => r.attemptId === s.attemptId)) receipt.outputs = outputs(s); return d.output; };
  const blob = (a, basename, mediaType = 'application/json') => ({ basename, sha256: a.sha256, byteLength: a.byteLength, mediaType });
  const record=(a,basename)=>({basename,sha256:a.sha256,byteLength:a.byteLength});
  const resolve = (stage, sourceIds = [], checkpoint = 1000, mode = 'held-out', repeatIndex = 0, selectedArm=arm) => resolveOracleInitInputs({ caseId: dataset.caseId, analyzerId: { preflight:'oracle-init-validate',train:'gaussian-train',render:'spatial-render',evaluate:'spatial-evaluate',consistency:'scene-consistency' }[stage], sourceReceiptIds: sourceIds, policy: ['train','preflight'].includes(stage) ? oracleInitTrainingPolicy() : stage === 'render' ? renderPolicies.find(p => p.mode === mode) : stage === 'evaluate' ? context.freeze.evaluationPolicy : context.freeze.consistencyPolicy, binding: binding(stage, checkpoint, repeatIndex, selectedArm), context }, deps);
  const reference = { name: 'gsplat', version: 'modeled', implementationSha256: sha('native') };
  context.freeze.science.reference=reference;
  context.freeze.science.pairedViewRngState={modeled:true};context.freeze.science.pairedViewSequence=Array.from({length:1000},(_,i)=>dataset.frames.filter(f=>f.split==='train')[i%7].frameId);
  const commonReport = s => { const request = { action: s.analyzer.id, ...(s.analyzer.id==='oracle-init-validate'?{}:{gpuBudgetBytes:8589934592}), parameters: s.parameters }; return { success: true, scientificQualification: false, productionInitializationEligible:false, design:context.freeze.design, oracleAuthority:'ORACLE_SYNTHETIC_DIAGNOSTIC',diagnosticLabel:'ORACLE / PRIVILEGED DIAGNOSTIC',privilegedGeometryUsed:s.parameters.oracleInit.arm==='oracle',geometryReadThisStage:['preflight','train'].includes(s.parameters.oracleInit.stage)&&s.parameters.oracleInit.arm==='oracle',scope: GENERATOR_SPATIAL_SCOPE, request, requestCanonicalSha256: forensicHash(request), cameraAuthority: authority, criteriaCanonicalSha256: forensicHash(s.analyzer.id==='spatial-render'?{...context.freeze.science,allowedViews:s.parameters.views}:context.freeze.science), buildManifestCanonicalSha256: forensicHash(context.freeze.buildManifest), reference, sourcePins: { ...context.freeze.science.sourcePins,oracle:sha('oracle'),geometryImplementation:sha('geometry-code'),diagnosticExtension:context.descriptor.diagnosticExtension.sha256,productionExtension:sha('native') }, numericalFunctionSourceSha256: { train: sha('function') }, limitations: ['Modeled output only'] }; };
  context.descriptor.freeze.sha256=forensicHash(context.freeze);context.admission.freezeSha256=context.descriptor.freeze.sha256;
  return { arm, gaussianCount, context, camera, admission, dataset, authority, trainPolicy, renderPolicies, deps, bytes, derivations, specs, receipts, spec, put, seal, replace, outputs, blob, record, resolve, binding, reference, commonReport };
}

export async function modeledTraining(f, repeatIndex = 0, arm=f.arm) {
  if(!f.receipts.some(r=>r.analyzer.id==='oracle-init-validate')){await modeledPreflight(f,0);await modeledPreflight(f,1);}
  const s = f.spec('gaussian-train', await f.resolve('train', [], 1000, 'held-out', repeatIndex, arm));
  const count = f.gaussianCount, policy = s.parameters.policy, columns = { positions: { shape: [count,3], values: Array(count*3).fill(1) }, scales: { shape: [count,3], values: Array(count*3).fill(.125) }, rotations: { shape: [count,4], values: Array.from({length:count*4}, (_,i) => i%4===0 ? 1 : 0) }, opacities: { shape: [count], values: Array(count).fill(.5) }, colors: { shape: [count,3], values: Array(count*3).fill(.5) } };
  const rawInitial=Object.fromEntries(['positions','logScales','rotations','opacityLogits','colorLogits'].map(g=>{const shape=g==='opacityLogits'?[count]:[count,g==='rotations'?4:3];return[g,{shape,values:Array(shape.reduce((a,b)=>a*b,1)).fill(g==='positions'&&arm==='oracle'?1:0)}];}));
  const initial = f.put(s, 'initial.npz', npz(rawInitial)), checkpoints = [], states = {}; let previous = null;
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
  const history = { schema:'forensic-spatial-oracle-init-history/v1',oracleAuthority:'ORACLE_SYNTHETIC_DIAGNOSTIC',diagnosticLabel:'ORACLE / PRIVILEGED DIAGNOSTIC',productionInitializationEligible:false,scientificQualification:false,geometryReadThisStage:s.parameters.oracleInit.arm==='oracle',privilegedGeometryUsed:s.parameters.oracleInit.arm==='oracle',cameraAuthority:f.authority,oracleInit:s.parameters.oracleInit,datasetSha256:f.dataset.datasetSha256,trainingSha256:s.parameters.trainingSha256,policy,reference:f.reference,initialization:{method:'train-camera-frustum-v1',seed:7,initialStateSha256:initial.sha256,frameOrder,depthPolicy:'Modeled train only',depthBoundsByFrame:[],maskedPixelsExcluded:0},optimizer:{},loss:{},iterations,densityHistory:[{iteration:0,count,cloned:0,split:0,pruned:0,reason:'disabled-v1'}],checkpoints,finalStateSha256:states[1000].stateArtifact.sha256,determinism:{},resources:{},limitations:[] };
  // Match the frozen scientific writer's nested initializer contract, including
  // the oracle arm's truthful method and privileged diagnostic metadata.
  if (arm === 'oracle') Object.assign(history.initialization, {
    method:'oracle-train-ray-first-hit-centers-only/v1',baselineMethod:'train-camera-frustum-v1',
    oracleAuthority:'ORACLE_SYNTHETIC_DIAGNOSTIC',diagnosticLabel:'ORACLE / PRIVILEGED DIAGNOSTIC',
    privilegedGeometryUsed:true,productionInitializationEligible:false,
    depthBoundsByFrame:frameOrder.map(frameId=>({frameId,nearCameraZ:.5,farCameraZ:1.5})),
    maskedPixelsExcluded:frameOrder.map(frameId=>({frameId,excludedPixels:0})),
  });
  const h = f.put(s,'training-history.json',history), groups = ['positions','logScales','rotations','opacityLogits','colorLogits'];
  const measurement=g=>({sha256:sha(g),dtype:'<f4',shape:[count],l2:1,maxAbs:1,finite:true});
  const rows = ORACLE_INIT_OBSERVATION_STEPS.map(step=>({...iterations[step-1],gradients:Object.fromEntries(groups.map(g=>[g,measurement(g)])),afterConstraints:Object.fromEntries(groups.map(g=>[g,measurement(g)])),rngAfterViewSelection:{numpy:sha('rng')},rngAfter:{numpy:sha('rng')},nativeBackward:[{op:'rasterize_to_pixels_3dgs_bwd'},{op:'projection_ewa_3dgs_fused_bwd'}]}));
  const observations=Array.from({length:10},(_,i)=>{const name=`oracle-init-observations-${String(i).padStart(2,'0')}.json`;return f.record(f.put(s,name,rows.slice(i*100,(i+1)*100)),name);});
  const report={...f.commonReport(s),schema:'forensic-spatial-oracle-init-training/v1',trainingPerformed:true,policy,completeIterations:1000,checkpointSteps:[500,1000],observationSteps:ORACLE_INIT_OBSERVATION_STEPS,historicalObservationSteps:ORACLE_INIT_HISTORICAL_OBSERVATION_STEPS,design:f.context.freeze.design,observations,checkpoints:[500,1000].map(iteration=>({iteration})),viewSequenceCanonicalSha256:forensicHash(iterations.map(r=>r.frameId)),originalHistory:f.blob(h,'training-history.json'),initialArtifact:f.blob(initial,'initial.npz','application/x-npz'),finalState:f.blob(f.outputs(s).find(a=>a.sha256===states[1000].stateArtifact.sha256),'state.json')};
  report.pairedViewRngApplied=false;report.numpyRngAfterInitialization=f.context.freeze.science.pairedViewRngState;report.naturalNumpyRngAfterInitialization=f.context.freeze.science.pairedViewRngState;
  report.nativeGates=[1,501].map(iteration=>({iteration,gaussianCount:count,collectorCalls:2,collectorRepeatExact:true,reducerRepeatExact:true,cpuSerialExact:true,inputBytesUnchanged:true,partials:measurement('partials'),writes:measurement('writes'),reduced:measurement('reduced'),cpuSerial:measurement('reduced')}));
  report.nativeBackwardCounts={rasterize_to_pixels_3dgs_bwd:1000,projection_ewa_3dgs_fused_bwd:1000};
  Object.assign(report,modeledInitialization(f,s));report.preflightScientificSha256=arm==='oracle'?report.initializationScientificSha256:null;
  f.put(s,'oracle-init-training.json',report); return {s,receipt:f.seal(s),states,history,columns,rows,report};
}
export async function modeledRender(f, training, checkpoint=1000, mode='held-out') {
  const s=f.spec('spatial-render',await f.resolve('render',[training.receipt.id],checkpoint,mode,training.s.parameters.oracleInit.repeatIndex,training.s.parameters.oracleInit.arm));
  const views=s.parameters.views.map((v,i)=>{const rgb=f.put(s,`view-${String(i).padStart(3,'0')}.png`,png(512,384,{low:80,high:255}),'display-proxy'), layers=f.put(s,`view-${String(i).padStart(3,'0')}-layers.npz`,npz({alpha:{shape:[384,512],values:Array(512*384).fill(1)},depth:{shape:[384,512],values:Array(512*384).fill(3)}}));return {...v,rgb:f.blob(rgb,`view-${String(i).padStart(3,'0')}.png`,'image/png'),layers:f.blob(layers,`view-${String(i).padStart(3,'0')}-layers.npz`,'application/x-npz')};});
  const render={schema:'forensic-spatial-oracle-init-render/v1',datasetSha256:f.dataset.datasetSha256,stateSha256:s.parameters.stateSha256,scope:GENERATOR_SPATIAL_SCOPE,oracleAuthority:'ORACLE_SYNTHETIC_DIAGNOSTIC',diagnosticLabel:'ORACLE / PRIVILEGED DIAGNOSTIC',productionInitializationEligible:false,scientificQualification:false,geometryReadThisStage:false,privilegedGeometryUsed:s.parameters.oracleInit.arm==='oracle',cameraAuthority:f.authority,oracleInit:s.parameters.oracleInit,label:'reconstructed-synthesized-view',policy:s.parameters.policy,renderer:f.reference,gaussianCount:f.gaussianCount,localizationCellSize:.1,views,limitations:['Modeled OracleInit render']};
  const a=f.put(s,'render.json',render), report={...f.commonReport(s),schema:'forensic-spatial-oracle-init-render-report/v1',trainingPerformed:false,checkpoint,render:f.blob(a,'render.json')};f.put(s,'oracle-init-render.json',report);return {s,receipt:f.seal(s),render,report};
}
export function modeledInitialization(f,s) {
  const n=4096,privileged=s.parameters.oracleInit.arm==='oracle',frames=f.dataset.frames.filter(r=>r.split==='train'),columns={};
  const put=(name,shape,values,dtype='<f8')=>{columns[name]={shape,values,dtype};};
  put('rowIds',[n],Array.from({length:n},(_,i)=>i),'<i8');put('viewIndices',[n],Array.from({length:n},(_,i)=>i%7),'<i8');put('surfaceIds',[n],Array(n).fill(privileged?0:-1),'<i8');
  put('pixels',[n,2],Array(n*2).fill(1));for(const k of ['originalDepths','emissionDepths','displacementMagnitudes'])put(k,[n],Array(n).fill(k==='displacementMagnitudes'?(privileged?Math.sqrt(3):0):1));
  for(const k of ['rayOrigins','rayDirections','roundingDisplacement','displacements'])put(k,[n,3],Array(n*3).fill(k==='displacements'&&privileged?1:0));
  const groups=['positions','logScales','rotations','opacityLogits','colorLogits'];
  for(const prefix of ['baseline_','actual_'])for(const group of groups){const shape=group==='opacityLogits'?[n]:[n,group==='rotations'?4:3];put(prefix+group,shape,Array(shape.reduce((a,b)=>a*b,1)).fill(prefix==='actual_'&&group==='positions'&&privileged?1:0),'<f4');}
  const descriptor=c=>{const raw=Buffer.alloc(c.values.length*(c.dtype==='<f4'?4:8));c.values.forEach((v,i)=>{const o=i*(c.dtype==='<f4'?4:8);if(c.dtype==='<f4')raw.writeFloatLE(v,o);else if(c.dtype==='<f8')raw.writeDoubleLE(v,o);else raw.writeBigInt64LE(BigInt(v),o);});return{dtype:c.dtype,shape:c.shape,sha256:forensicByteHash(raw),finite:true,l2:Math.hypot(...c.values),maxAbs:Math.max(...c.values.map(Math.abs))};};
  const descriptors=Object.fromEntries(Object.entries(columns).map(([k,c])=>[k,descriptor(c)]));
  const baselineInitial=Object.fromEntries(groups.map(g=>[g,descriptors['baseline_'+g]])),actualInitial=Object.fromEntries(groups.map(g=>[g,descriptors['actual_'+g]]));
  const rows=Array.from({length:n},(_,i)=>({rowId:i,viewIndex:i%7,frameId:frames[i%7].frameId,pixel:[1,1],queryPerformed:privileged,surfaceId:privileged?0:null,originalCenter:[0,0,0],actualCenter:Array(3).fill(privileged?1:0),originalCenterFloat32Hex:Buffer.alloc(12).toString('hex'),actualCenterFloat32Hex:Buffer.from(new Float32Array(3).fill(privileged?1:0).buffer).toString('hex'),rayOriginFloat64Hex:Buffer.alloc(24).toString('hex'),rayDirectionFloat64Hex:Buffer.alloc(24).toString('hex'),moved:privileged}));
  const witness={schema:'forensic-spatial-oracle-init-witness/v1',label:'ORACLE / PRIVILEGED DIAGNOSTIC',oracleAuthority:'ORACLE_SYNTHETIC_DIAGNOSTIC',privilegedGeometryUsed:privileged,productionInitializationEligible:false,geometrySha256:privileged?f.context.descriptor.geometryProjection.sha256:null,count:n,rows,checks:{shadowInitializationExact:true,independentHitExact:privileged?true:null,emissionExact:true,nonPositionExact:true,missPositionsExact:true,rngExact:true,rowIdentityExact:true},baselineInitial,actualInitial,numpyRngAfterInitialization:f.context.freeze.science.pairedViewRngState,summary:{rows:n,moved:privileged?n:0,hits:privileged?n:null,misses:privileged?0:null},arrays:descriptors};
  const w=f.put(s,'oracle-init-witness.json',witness),a=f.put(s,'oracle-init-arrays.npz',npz(columns));
  return{initialization:{witness:f.record(w,'oracle-init-witness.json'),arrays:f.record(a,'oracle-init-arrays.npz'),scientificSha256:w.sha256},initializationScientificSha256:w.sha256,initial:actualInitial,baselineInitial,nonPositionExact:true,numpyRngAfterInitialization:f.context.freeze.science.pairedViewRngState};
}
export async function modeledPreflight(f,repeatIndex=0){
 const s=f.spec('oracle-init-validate',await f.resolve('preflight',[],1000,'held-out',repeatIndex,'oracle'));
 const report={...f.commonReport(s),schema:'forensic-spatial-oracle-init-preflight/v1',trainingPerformed:false,completeIterations:0,...modeledInitialization(f,s),geometrySha256:f.context.descriptor.geometryProjection.sha256,viewSequenceCanonicalSha256:forensicHash(f.context.freeze.science.pairedViewSequence)};
 f.put(s,'oracle-init-preflight.json',report);return{s,receipt:f.seal(s),report};
}
