import { createHash } from 'node:crypto';
import { forensicHash } from '@/lib/forensics/canonical';
import { FORENSIC_GPU_PROFILE } from '@/lib/forensics/gpu-profile';
import { ORACLE_SCALE_PREFLIGHT_ATTEMPTS, ORACLE_SCALE_TRAINING_ATTEMPTS, oracleScaleTrainingPolicy } from '@/lib/forensics/oracle-scale-inputs';
import { ORACLE_SCALE_EXPERIMENT_ID, ORACLE_SCALE_CASE_ID, ORACLE_SCALE_DESIGN } from '@/lib/forensics/oracle-scale-admission-server';
export const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
export const sha = value => createHash('sha256').update(value).digest('hex');
export const oracleScaleCriteria = {
  checkpoint: 1000,
  decisionOrder: [
    { if: "invalid/missing/confounded/zero intervention/control or repeat mismatch/authority/resource/source failure", reason: "INVALID_OR_INSUFFICIENT_EVIDENCE", verdict: "UNRESOLVED" },
    { if: "valid and Frame11 P95 decreases at least 5% versus fresh C0 and major appearance benefit versus sealed B0 is retained and every original per-view guard versus B0 passes and the same per-view guards versus fresh C0 pass", verdict: "INITIAL-SCALE COMPENSATION SUPPORTED ON THIS PRIVILEGED INITIALIZATION" },
    { if: "valid and Frame11 P95 criterion passes but any benefit or guard condition fails", verdict: "MIXED / REPAIR NOT SUPPORTED" },
    { if: "valid and Frame11 P95 criterion fails", reason: "CRITERION_1_FAILED", verdict: "INITIAL-SCALE COMPENSATION NOT SUPPORTED UNDER THIS RULE" }
  ],
  criterion1Frame11P95: {
    relativeDecreaseVersusFreshC0AtLeast: 0.05,
    atC0ParityUpperBound: 0.4333986928104575
  },
  frame11RoisNonGating: true,
  frame11WholeViewParticipates: true,
  historicalRepeatabilityPolicyChanged: false,
  intermediateClassification: "Validity first. Then Frame11 P95, retained B0 appearance benefit, B0 per-view guards, and C0 per-view guards. No reply does not authorize a different experiment.",
  materialPerViewRegression: {
    edgeMaeRelativeIncreaseGreaterThan: 0.05,
    nmaeRelativeIncreaseGreaterThan: 0.05,
    p95RelativeIncreaseGreaterThan: 0.05,
    psnrLossDbGreaterThan: 0.25,
    ssimLossGreaterThan: 0.005
  },
  mean: "equal weight exactly four held-out views",
  numericRepeatability: "exact scientific arrays/pixels/metrics within S0/S1 and fresh C0/completed O0/O1 available evidence, same pinned environment",
  ordinaryMaterialBenefitAnyMeanOrView: {
    edgeMaeRelativeReductionAtLeast: 0.05,
    nmaeRelativeReductionAtLeast: 0.05,
    p95RelativeReductionAtLeast: 0.05,
    psnrGainDbAtLeast: 0.25,
    ssimGainAtLeast: 0.005
  },
  perfectPsnrConvention: "retain raw null/perfect fields; compare perfect as positive infinity; both perfect gain0; newly perfect gain+infinity; lost perfection gain-infinity",
  relativeErrorConvention: "(baseline-oracle)/baseline when baseline>0; both0=0; baseline0 oracle>0 => infinite regression, no positive improvement; no denominator epsilon",
  residual: {
    cellSize: 0.22061055062161064,
    components: "all six-face components including tiny",
    crossPolicyIoU: "descriptive, model-depth-conditional; no added pass threshold",
    persistenceMinimumViews: 2,
    threshold: 0.1
  },
  residualPolicyChanged: false,
  roi: {
    correctedPixelMaskSha256: "0cb8a648f1d041ebd3855d9a4835b4855eb8512d3c2527041c5e13950fdae432",
    correctedPixels: 22180,
    frameOrdinal: 11,
    fullFloorDefinition: "surfaceId==1",
    fullFloorLayerSha256: "983aa932247eed90fa879a0a9ef11af9dd7ecbec694cf6b57f3b02d2f5808fb1",
    fullFloorPixels: 22189,
    includeComplement: true,
    optimizerExclusionMask: false
  },
  status: "FROZEN_PROSPECTIVE_SCALE_STUDY",
  strong: {
    corroborationAny: { meanPsnrGainDbAtLeast: 1.0, meanSsimGainAtLeast: 0.02 },
    meanNmaeAtMostVersusSealedB0Derived: 0.1675912734885621,
    meanNmaeRelativeReductionAtLeast: 0.2,
    noMaterialPerViewRegression: true,
    viewsWithStrictlyLowerNmaeAtLeast: 3
  },
  trainFit: {
    statistic: "equal-weight mean of seven per-view pre-update sampled RGB L1 losses; all seven views required; descriptive corroboration only",
    windowInclusive: [751, 1000]
  },
  trainOrValidationSelectsWinner: false,
  unavailableMetric: "UNRESOLVED",
  visualRepairAutomaticallyClaimed: false,
  visualReviewRequired: true
};
const file = name => ({path:'/modeled/'+name,sha256:sha(name),byteLength:64});
export function oracleScaleAuthorityFixture(stage='evaluate', arm='control', repeatIndex=0) {
  const cameraAuthority={authorityType:'GENERATOR_GROUND_TRUTH',admissionId:'543f5fff-0f88-4cee-a19d-52333e1272b3',admissionSha256:'88a1c8dc255920ceec00580a2d162cc4d3ca415551c63980071f92a900726bde',datasetId:'3f7e6c25-f007-4dec-a0b4-9f8e5139c32b',datasetSha256:'cfeb330b5f4bc1abe28625e877d689e628f104544f3a026b8ca31b3057b56e0d'};
  const inputBytes=Array.from({length:7},(_,i)=>Buffer.from('modeled TRAIN '+i));
  const inputs=inputBytes.map((raw,ordinal)=>({evidenceId:id(10+ordinal),artifactId:id(20+ordinal),sha256:sha(raw),byteLength:raw.length,role:'spatial-train-image',ordinal,storage:'derived'}));
  const policy={version:'gaussian-train-policy/v1',seed:7,iterations:1000,initialGaussians:4096,maxGaussians:4096,checkpointEvery:500,learningRate:.005,shDegree:0,densification:'disabled-v1'};
  const camera={model:'PINHOLE',params:[430,430,256,192],worldToCameraR:[[1,0,0],[0,1,0],[0,0,1]],worldToCameraT:[0,0,0],center:[0,0,0]};
  const renderViews=Object.fromEntries([['held-out',[2,5,8,11]],['validation',[10]]].map(([split,ordinals])=>[split,ordinals.map(n=>({frameId:id(50+n)+':0',width:512,height:384,camera,split}))]));
  const renderPolicies=Object.entries(renderViews).map(([mode,views])=>({version:'spatial-render-policy/v1',mode,frameIds:views.map(v=>v.frameId),camera:null,background:[0,0,0]}));
  const evaluationTargets=Object.fromEntries(Object.entries(renderViews).map(([mode,views])=>[mode,views.map(v=>({frameId:v.frameId,targetSha256:sha(v.frameId),masks:[]}))]));
  const descriptor={schema:'forensic-spatial-oracle-scale-capsule/v1',oracle:file('spatial_oracle_scale.py'),bootstrap:{...file('spatial_gpu_child.py'),sha256:'d5ac04234f8ed11d5d944d71b9fe0cec5d984a523fbaaaf400172aaf812a83e5'},freeze:file('freeze.json'),stageProjection:file('stage-projection.json'),geometryProjection:{...file('geometry.json'),sha256:'04fd5607007c0d239dfb3410cb474615bff501cf7bd9985b2a5ec2a983b15f7e',byteLength:1495},trainingProjection:file('training.json'),diagnosticExtension:{...file('spatial_capacity_native.so'),sha256:'46aba6ecbbf45dcea4aea119bde48b11036f9438bb348f4e39dfe4c84fec3629'},inputs:[]};
  const freeze={schema:'forensic-spatial-oracle-scale-freeze/v1',experimentId:ORACLE_SCALE_EXPERIMENT_ID,executionGenerationId:'7f8dd5f9-9792-47b6-8dc5-bb45a8fbedb3',caseId:ORACLE_SCALE_CASE_ID,cameraAuthority,geometryAuthority:{authorityType:'ORACLE_SYNTHETIC_DIAGNOSTIC',qualificationId:'controlled-arc-d2/20261002',fixtureId:'7e3f93e3-c0e2-4dae-8f8f-c4ce6379a118',sceneSha256:'6b33247993e587ce8b439173eab2f2a20693e7cbc900fffc4b1096dea16c9de5',projectionSha256:descriptor.geometryProjection.sha256,projectionByteLength:descriptor.geometryProjection.byteLength},preflightAttempts:ORACLE_SCALE_PREFLIGHT_ATTEMPTS,design:ORACLE_SCALE_DESIGN,trainingAttempts:ORACLE_SCALE_TRAINING_ATTEMPTS,training:{inputs,parameters:{policy,trainingSha256:descriptor.trainingProjection.sha256,datasetSha256:cameraAuthority.datasetSha256}},renderPolicies,renderViews,evaluationTargets,evaluationPolicy:{version:'spatial-evaluation-policy/v1',metrics:'rgb-unit-range-v1',regionGrid:4},consistencyPolicy:{version:'scene-consistency-policy/v1',thresholds:'descriptive-v1'},criteria:structuredClone(oracleScaleCriteria),science:{modeled:true,oracleScaleDiagnosticSha256:descriptor.diagnosticExtension.sha256},buildManifest:{modeled:true,diagnosticExtension:descriptor.diagnosticExtension,executionBinding:{schema:'forensic-spatial-oracle-scale-execution-binding/v1',scientificExperimentId:ORACLE_SCALE_EXPERIMENT_ID,executionGenerationId:'7f8dd5f9-9792-47b6-8dc5-bb45a8fbedb3',implementationSha256:sha('implementation')}},sourcePins:{modeled:sha('source')}};
  descriptor.freeze.sha256=forensicHash(freeze);
  const host={kernel:'modeled-kernel',driverVersionSha256:sha('driver'),devices:['/dev/nvidia0','/dev/nvidiactl','/dev/nvidia-uvm'].map((path,minor)=>({path,major:195,minor})),controllerToolsSha256:Object.fromEntries(['busctl','systemctl','nvidia-smi'].map(n=>[n,sha(n)]))};
  const admission={schema:'forensic-spatial-oracle-scale-admission/v1',experimentId:ORACLE_SCALE_EXPERIMENT_ID,executionGenerationId:'7f8dd5f9-9792-47b6-8dc5-bb45a8fbedb3',freezeSha256:descriptor.freeze.sha256,implementationSha256:sha('implementation'),environmentSha256:sha('gpu-environment'),cpuEnvironmentSha256:sha('cpu-environment'),host,profile:FORENSIC_GPU_PROFILE,oracleAuthority:'ORACLE_SYNTHETIC_DIAGNOSTIC',diagnosticLabel:'ORACLE / PRIVILEGED DIAGNOSTIC',scientificQualification:false,productionInitializationEligible:false};
  const binding={experimentId:ORACLE_SCALE_EXPERIMENT_ID,freezeSha256:descriptor.freeze.sha256,stage,arm,repeatIndex,...(['train','preflight'].includes(stage)?{}:{checkpoint:1000})};
  const gpu=stage==='train'||stage==='render';
  const analyzer={id:({preflight:'oracle-scale-validate',train:'gaussian-train',render:'spatial-render',evaluate:'spatial-evaluate',consistency:'scene-consistency'})[stage],version:'1',implementationSha256:admission.implementationSha256,environmentSha256:gpu?admission.environmentSha256:admission.cpuEnvironmentSha256};
  const parameters=['train','preflight'].includes(stage)?{...freeze.training.parameters,policy:oracleScaleTrainingPolicy(),oracleScale:binding}:stage==='render'?{policy:renderPolicies[0],stateSha256:sha('state'),datasetSha256:cameraAuthority.datasetSha256,views:renderViews['held-out'],oracleScale:binding}:{policy:stage==='evaluate'?freeze.evaluationPolicy:freeze.consistencyPolicy,datasetSha256:cameraAuthority.datasetSha256,targets:evaluationTargets['held-out'],oracleScale:binding};
  const resources=gpu?{ramBytes:17179869184,scratchBytes:268435456,threads:2,timeoutSeconds:stage==='train'?1800:300,gpu:true,gpuProfile:FORENSIC_GPU_PROFILE}:{ramBytes:2147483648,scratchBytes:268435456,threads:1,timeoutSeconds:120,gpu:false};
  const request={version:1,action:'execute',attemptId:id(1),leaseToken:id(2),specSha256:sha('spec'),analyzer,inputs,parameters,resources};
  const spec={schema:gpu?'forensic-experiment/v2':'forensic-experiment/v1',id:id(3),caseId:ORACLE_SCALE_CASE_ID,inputs:inputs.map(({artifactId,storage,sha256,byteLength,...i})=>({...i,artifact:{id:artifactId,storage,sha256,byteLength,role:'display-proxy',objectKey:'modeled'}})),analyzer,parameters,parametersSha256:forensicHash(parameters),resources,createdAt:'2026-10-03T00:00:00.000Z',specSha256:request.specSha256};
  const context={oracleScaleDescriptor:descriptor,oracleScaleFreeze:freeze,oracleScaleAdmission:admission,oracleScaleBinding:binding};
  const historicalAdmission={schema:'forensic-scene-execution-admission/v1',purpose:'spatial-workload/v1',actions:['gaussian-train','spatial-render'],scientificQualification:false,compatibilitySha256:sha('compatibility'),implementationSha256:admission.implementationSha256,environmentSha256:admission.environmentSha256,profile:FORENSIC_GPU_PROFILE,host,basis:{attemptId:id(98),receiptSha256:sha('old-receipt'),resultManifestSha256:sha('old-manifest'),reconciliationEventId:id(97)},reconciliationSha256:sha('reconciliation')};
  return {registry:{descriptor,freeze,admission},context,request,spec,inputBytes:inputBytes.map(v=>v.toString('base64')),tool:{probePurpose:'spatial-oracle-scale-scene/v1'},host,commands:[],outputs:[{basename:'modeled.json',role:'analysis-report',sha256:sha('{}'),byteLength:2}],historicalAdmission};
}
