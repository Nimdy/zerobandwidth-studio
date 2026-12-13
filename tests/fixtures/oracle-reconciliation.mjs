import { forensicHash } from '@/lib/forensics/canonical';

export const uuid = n => `10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
export const sha = n => forensicHash({fixture:n});
export const time = '2026-10-04T03:00:00.000Z';
export const proof = n => ({namespace:'oracle-reconciliation-proofs/v1',sha256:sha(n),byteLength:100,format:'json'});
export const source = n => ({path:`/modeled-control/${n}.ts`,sha256:sha(n),byteLength:100});
export const scope = {
  caseId:'44b2922e-0c56-4b26-b0d5-0c3ad09c5d84',
  scientificExperimentId:'f3267cb4-740b-4190-bd7c-922ffd1bf7f2',
  executionGenerationId:'2ce86922-8fbf-431d-83ef-14138d9b08da',
  freezeSha256:'a8bd29f3c3fd7820c1fb458f3fa8666b807851a34472ee8ab43e26b8c7b78791',
};
export function supplementMaterial() {
  return {schema:'forensic-oracle-control-plane-supplement/v1',id:uuid(10),createdAt:time,...scope,
    originalImplementationSha256:'4249d93bd984ed2468508a3fbbde97a77dfa2a27d36e919cfb080a590cf26a6a',
    originalSourcePins:[source('old-reader')],
    sourceChanges:[{path:'/modeled-control/old-reader.ts',beforeSha256:sha('old-reader'),afterSha256:sha('new-reader'),reason:'strict-oracle-contract'}],
    currentSources:[{...source('old-reader'),sha256:sha('new-reader')}],
    verifierSources:[source('verifier')],harnessSources:[source('harness')],
    preservationProof:proof('preservation'),authorization:proof('approval'),
    permissions:{assessment:true,isolatedTests:true,publication:false,downstreamExecution:false},
    unchanged:{science:true,service:true,native:true,resources:true,inputs:true},
  };
}

export const artifact = n => ({id:uuid(100+n),sha256:sha(`artifact-${n}`),byteLength:100,role:'other',storage:'derived',objectKey:sha(`artifact-${n}`)});
export function authorityMaterial(c) {
  const inventory=Array.from({length:46},(_,n)=>({basename:`output-${String(n).padStart(2,'0')}.bin`,role:'other',artifact:artifact(n),derivationId:uuid(200+n),derivationSha256:sha(`derivation-${n}`),evidenceId:uuid(300+n),experimentId:uuid(20),attemptId:uuid(21),parentsSha256:sha('parents')}));
  const names={1:'oracle-init-arrays.npz',2:'checkpoint-001000.json',3:'state-001000.json',4:'gaussians-001000.npz',5:'optimizer-001000.npz',6:'rng-001000.npz',7:'initial.npz',8:'training-history.json'};
  inventory.forEach((r,n)=>{if(names[n])r.basename=names[n];});inventory.sort((a,b)=>a.basename.localeCompare(b.basename,'en'));
  const supplement=c.sealOracleControlPlaneSupplement(supplementMaterial());
  const contractSha256s=Object.fromEntries(c.ORACLE_COMPUTATION_CONTRACT_KEYS.map(k=>[k,sha(k)]));
  return {schema:'forensic-oracle-execution-reconciliation/v1',id:uuid(11),createdAt:time,
    subject:{caseId:scope.caseId,scientificExperimentId:scope.scientificExperimentId,executionGenerationId:scope.executionGenerationId,
      trainingSpecId:uuid(20),specSha256:sha('spec'),originalAttemptId:uuid(21),originalJobId:uuid(22),originalReceiptId:uuid(21),receiptSha256:sha('receipt'),
      freeze:{sha256:scope.freezeSha256,canonicalSha256:sha('freeze-canonical'),byteLength:200},arm:'oracle',repeatIndex:0,stage:'train',
      admissionSha256:sha('admission'),descriptorSha256:sha('descriptor'),requestSha256:sha('request'),launchSha256:sha('launch'),
      implementationSha256:supplement.originalImplementationSha256,environmentSha256:sha('environment')},
    originalOutcome:{receiptCompletion:'failed',originalAttemptStatus:'failed',sealedAt:time,recordedReason:'retained generic failure',receipt:{id:uuid(21),sha256:sha('receipt')}},
    verifiedComputation:{claim:'completed-under-original-contract',completeIterations:1000,gaussianCount:4096,checkpoint:1000,scientificQualification:false,productionInitializationEligible:false,oracleAuthority:'ORACLE_SYNTHETIC_DIAGNOSTIC',diagnosticLabel:'PRIVILEGED ORACLE INITIALIZATION — NOT A RECONSTRUCTION RESULT',contractSha256s,initializationWitness:proof('witness'),initializationArrays:artifact(1),preflightReceipts:[{id:uuid(30),sha256:sha('p0')},{id:uuid(31),sha256:sha('p1')}],checkpointArtifacts:Object.fromEntries(c.ORACLE_CHECKPOINT_KEYS.map((k,n)=>[k,artifact(n+2)])),originalServiceManifest:proof('service'),progressEvidence:[proof('progress')],observations:proof('observations')},
    outputs:{expectedInventoryPolicy:{id:'oracle-o0-46/v1',version:'1',sha256:sha('inventory-policy')},expectedCount:46,observedCount:46,closureSha256:forensicHash(inventory),inventory},
    failureCharacterization:{classification:'bounded-post-compute-reader-contract',policyVersion:'1',proofMode:'reconstructed-bounded-post-compute-boundary',recordedReason:proof('reason'),originalExceptionPresent:false,originalException:null,orderEvidence:[proof('order')],oldConsumer:source('old-reader'),oldReaderRejection:proof('old-reject'),correctedReaderAcceptance:proof('new-accept'),minimalDiff:proof('diff'),possibleAlternativeCauses:['Original detailed exception was not retained.'],exclusions:['No numerical failure inferred from a reader rejection.'],limitations:['Retrospective reconstruction is not a contemporaneous log.']},
    interpretation:{controlPlaneSupplement:supplement,writerSources:[source('writer')],originalConsumerSources:[source('old-reader')],correctedReader:source('new-reader'),genericLegacyParser:source('generic-parser'),contractMatrix:proof('matrix'),parserVersion:'1',verifierSources:[source('verifier')],runtime:proof('runtime')},
    verification:{verifier:{service:'isolated-assessment',uid:1000,buildSha256:sha('build'),sourceSha256:sha('verifier')},runId:uuid(40),startedAt:time,finishedAt:time,inputEvidence:[proof('immutable-inputs')],checks:c.ORACLE_RECONCILIATION_CHECKS.map(name=>({name,status:'PASS',evidence:[proof(name)],reason:'Verified retained fixture bytes.'})),proofCapsule:proof('capsule'),hostIdentity:proof('host'),conflictsBeforeSha256:sha('conflicts'),conflictsAfterSha256:sha('conflicts'),serviceHistoryBeforeSha256:sha('history'),serviceHistoryAfterSha256:sha('history'),deferredRepeatability:'NOT_TESTED',coverageLimitations:['Local controller trust only.']},
    continuation:{originalGenerationOnly:true,crossGenerationReuse:false,freezeSha256:scope.freezeSha256,admissionSha256:sha('admission'),implementationSha256:supplement.originalImplementationSha256,environmentSha256:sha('environment'),hostIdentity:proof('host'),requestProjectionSha256:sha('request'),stages:structuredClone(c.ORACLE_RECONCILIATION_SUFFIX),preexistingCompletedReceipts:[{id:uuid(30),sha256:sha('p0')},{id:uuid(31),sha256:sha('p1')},...Array.from({length:6},(_,n)=>({id:uuid(50+n),sha256:sha(`prior-${n}`)}))],retryAllowed:false,automaticEnqueue:false},
    policy:{id:'oracle-execution-reconciliation-assessment/v1',version:'1',sha256:sha('policy'),assessmentOnly:true,failureProofMode:'reconstructed-bounded-post-compute-boundary',requiredProof:proof('policy-proof')},
    approval:{authorization:proof('approval'),subjectAttemptId:uuid(21),actor:'isolated-fixture',approvedAt:time,scope:'assessment-and-isolated-tests-only',publication:false,downstreamExecution:false},
    limitations:structuredClone(c.ORACLE_RECONCILIATION_LIMITATIONS)};
}

export function bindingMaterial(c,a,index=0){const stage=structuredClone(c.ORACLE_RECONCILIATION_SUFFIX[index]),ref={id:a.id,sha256:a.authoritySha256};return{schema:'forensic-oracle-stage-authority-binding/v1',id:uuid(90+index),caseId:scope.caseId,createdAt:time,child:{specId:uuid(500+index),specSha256:sha(`child-${index}`),attemptId:uuid(600+index),jobId:uuid(700+index)},scientificExperimentId:scope.scientificExperimentId,executionGenerationId:scope.executionGenerationId,freezeSha256:scope.freezeSha256,stage,directArtifactParent:stage.stage==='train'?{kind:'none'}:stage.stage==='render'&&stage.repeatIndex===0?{kind:'reconciled-oracle-training',authority:ref,originalReceipt:{id:a.subject.originalReceiptId,sha256:a.subject.receiptSha256},spec:{id:a.subject.trainingSpecId,sha256:a.subject.specSha256},attemptId:a.subject.originalAttemptId,checkpoint:1000,state:a.verifiedComputation.checkpointArtifacts.state,tensors:a.verifiedComputation.checkpointArtifacts.gaussians}:{kind:'completed-receipt',receipt:{id:uuid(800+index),sha256:sha(`parent-receipt-${index}`)},spec:{id:uuid(900+index),sha256:sha(`parent-spec-${index}`)},attemptId:uuid(800+index)},reconciliationArtifactAncestors:stage.repeatIndex===0?[ref]:[],campaignOrderPrerequisite:ref,controlPlaneInterpretationRef:{id:a.interpretation.controlPlaneSupplement.id,sha256:a.interpretation.controlPlaneSupplement.supplementSha256},resolvedInputsSha256:sha(`inputs-${index}`)};}
