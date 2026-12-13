/** Closed reconciliation evidence contracts. Parsing never grants publication or execution. */
import { canonicalForensicJson, forensicHash } from './canonical';
import { ForensicError, forensicId, forensicSha, forensicRecord, forensicJsonObject, parseArtifactRef, type ArtifactRef } from './contracts';

export const ORACLE_RECONCILIATION_SCOPE = Object.freeze({
  caseId: '44b2922e-0c56-4b26-b0d5-0c3ad09c5d84',
  scientificExperimentId: 'f3267cb4-740b-4190-bd7c-922ffd1bf7f2',
  executionGenerationId: '2ce86922-8fbf-431d-83ef-14138d9b08da',
  freezeSha256: 'a8bd29f3c3fd7820c1fb458f3fa8666b807851a34472ee8ab43e26b8c7b78791',
  implementationSha256: '4249d93bd984ed2468508a3fbbde97a77dfa2a27d36e919cfb080a590cf26a6a',
});
export const ORACLE_RECONCILIATION_PROOF_MAX_BYTES = 16*1024**2;
export interface OracleProofRef { namespace:'oracle-reconciliation-proofs/v1'; sha256:string; byteLength:number; format:'json'|'text'|'binary' }
export interface OracleSourceRef { path:string; sha256:string; byteLength:number }
export interface OracleRecordRef { id:string; sha256:string }
export interface OracleControlPlaneSupplement {
  schema:'forensic-oracle-control-plane-supplement/v1'; id:string; supplementSha256:string; createdAt:string;
  caseId:string; scientificExperimentId:string; executionGenerationId:string; freezeSha256:string;
  originalImplementationSha256:string; originalSourcePins:OracleSourceRef[];
  sourceChanges:{path:string;beforeSha256:string|null;afterSha256:string;reason:string}[];
  currentSources:OracleSourceRef[]; verifierSources:OracleSourceRef[]; harnessSources:OracleSourceRef[];
  preservationProof:OracleProofRef; authorization:OracleProofRef;
  permissions:{assessment:true;isolatedTests:true;publication:false;downstreamExecution:false};
  unchanged:{science:true;service:true;native:true;resources:true;inputs:true};
}
export type OracleControlPlaneSupplementMaterial = Omit<OracleControlPlaneSupplement,'supplementSha256'>;
export function oracleReconciliationError(message:string):never { throw new ForensicError(`Oracle reconciliation: ${message}`,409,'oracle-reconciliation-contract'); }
const need=(ok:unknown,message:string):void=>{if(!ok)oracleReconciliationError(message);};
const same=(a:unknown,b:unknown)=>canonicalForensicJson(a)===canonicalForensicJson(b);
function obj(value:unknown,keys:readonly string[],name:string) { forensicJsonObject(value);return forensicRecord(value,keys,name); }
function text(value:unknown,max=4096):asserts value is string { need(typeof value==='string'&&value.length>0&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value),'invalid bounded text'); }
function date(value:unknown):void { text(value,40);need(/^\d{4}-\d\d-\d\dT.*Z$/.test(value)&&Number.isFinite(Date.parse(value)),'invalid UTC time'); }
function list(value:unknown,min=0,max=4096):asserts value is unknown[] { need(Array.isArray(value)&&value.length>=min&&value.length<=max,'invalid bounded list'); }
function strings(value:unknown,min=0):void { list(value,min);value.forEach(v=>text(v)); }
function unique(values:unknown[],name:string):void { need(new Set(values).size===values.length,`duplicate ${name}`); }
function integer(value:unknown,min=0,max=Number.MAX_SAFE_INTEGER):void { need(Number.isSafeInteger(value)&&(value as number)>=min&&(value as number)<=max,'invalid bounded integer'); }
function scope(r:Record<string,unknown>):void { for(const k of ['caseId','scientificExperimentId','executionGenerationId','freezeSha256'] as const)need(r[k]===ORACLE_RECONCILIATION_SCOPE[k],`unsupported ${k}`); }
function sealed(r:Record<string,unknown>,key:string):void { forensicSha(r[key]);const {[key]:_hash,...material}=r;need(forensicHash(material)===r[key],`${key} differs from material`); }
export function parseOracleReconciliationProofRef(value:unknown):OracleProofRef {
  const r=obj(value,['namespace','sha256','byteLength','format'],'Oracle proof reference');
  need(r.namespace==='oracle-reconciliation-proofs/v1'&&['json','text','binary'].includes(String(r.format)),'unsupported proof namespace/format');
  forensicSha(r.sha256);integer(r.byteLength,1,ORACLE_RECONCILIATION_PROOF_MAX_BYTES);return structuredClone(r) as unknown as OracleProofRef;
}
function recordRef(value:unknown):OracleRecordRef {const r=obj(value,['id','sha256'],'Oracle record reference');forensicId(r.id);forensicSha(r.sha256);return structuredClone(r) as unknown as OracleRecordRef;}
function source(value:unknown):OracleSourceRef {
  const r=obj(value,['path','sha256','byteLength'],'Oracle source');text(r.path,4096);forensicSha(r.sha256);integer(r.byteLength,1,16*1024**2);
  need(!r.path.split('/').some(s=>s==='.'||s==='..')&&!r.path.includes('\\'),'noncanonical source path');return structuredClone(r) as unknown as OracleSourceRef;
}
function sources(value:unknown):OracleSourceRef[] {list(value,1,4096);const rows=value.map(source);unique(rows.map(r=>r.path),'source path');return rows;}
export function parseOracleControlPlaneSupplement(value:unknown):OracleControlPlaneSupplement {
  const r=obj(value,['schema','id','supplementSha256','createdAt','caseId','scientificExperimentId','executionGenerationId','freezeSha256','originalImplementationSha256','originalSourcePins','sourceChanges','currentSources','verifierSources','harnessSources','preservationProof','authorization','permissions','unchanged'],'Oracle control-plane supplement');
  need(r.schema==='forensic-oracle-control-plane-supplement/v1','unsupported supplement');forensicId(r.id);date(r.createdAt);scope(r);
  need(r.originalImplementationSha256===ORACLE_RECONCILIATION_SCOPE.implementationSha256,'original runtime implementation changed');
  need(same(r.permissions,{assessment:true,isolatedTests:true,publication:false,downstreamExecution:false}),'this milestone permits assessment/tests only');
  need(same(r.unchanged,{science:true,service:true,native:true,resources:true,inputs:true}),'scientific/runtime change is outside supplement');
  const old=sources(r.originalSourcePins),current=sources(r.currentSources);sources(r.verifierSources);sources(r.harnessSources);
  parseOracleReconciliationProofRef(r.preservationProof);parseOracleReconciliationProofRef(r.authorization);
  list(r.sourceChanges,1,256);const changes=r.sourceChanges.map(v=>{
    const c=obj(v,['path','beforeSha256','afterSha256','reason'],'Oracle source delta');text(c.path,4096);text(c.reason,1024);forensicSha(c.afterSha256);if(c.beforeSha256!==null)forensicSha(c.beforeSha256);
    need(!/(^|\/)forensics-server\/|\.(?:cu|cuh|so)$|(?:spatial-repeatability|gpu-profile|spatial-policy)\./.test(c.path),'supplement cannot change numerical/service/resource sources');
    const prior=old.find(s=>s.path===c.path),next=current.find(s=>s.path===c.path);
    need((prior?.sha256??null)===c.beforeSha256&&next?.sha256===c.afterSha256&&c.beforeSha256!==c.afterSha256,'source delta lacks exact old/new closure');return c;
  });unique(changes.map(c=>c.path),'source delta');
  for(const row of old){const next=current.find(s=>s.path===row.path);need(next&& (same(row,next)||changes.some(c=>c.path===row.path)),'original source omitted or silently changed');}
  for(const row of current)need(old.some(s=>s.path===row.path)||changes.some(c=>c.path===row.path&&c.beforeSha256===null),'unregistered new control-plane source');
  sealed(r,'supplementSha256');return structuredClone(r) as unknown as OracleControlPlaneSupplement;
}
export function sealOracleControlPlaneSupplement(material:OracleControlPlaneSupplementMaterial):OracleControlPlaneSupplement {return parseOracleControlPlaneSupplement({...material,supplementSha256:forensicHash(material)});}

export const ORACLE_COMPUTATION_CONTRACT_KEYS=['design','recipe','parameters','resources','criteria','repeatability','cameraAdmission','dataset','membership','native','numericalSources','inputs'] as const;
export const ORACLE_CHECKPOINT_KEYS=['checkpoint','state','gaussians','optimizer','rng','initial','history'] as const;
export const ORACLE_RECONCILIATION_CHECKS=['computation-complete','exact-inputs','exact-outputs','finite-state','resource-compliance','original-authority','candidate-runtime','failure-boundary','source-closure','no-conflict','preflight-dependencies'] as const;
export const ORACLE_RECONCILIATION_LIMITATIONS=['ORIGINAL_RECEIPT_FAILED','RETROSPECTIVE_VERIFICATION','O1_REPEATABILITY_NOT_TESTED','ORACLE_HELD_OUT_NOT_AVAILABLE','LOCAL_TRUST_BOUNDARY_NO_EXTERNAL_ATTESTATION'] as const;
export interface OracleStageTuple {stage:'train'|'render'|'evaluate'|'consistency';arm:'oracle';repeatIndex:0|1;checkpoint:1000|null;mode:'held-out'|'validation'|null}
export const ORACLE_RECONCILIATION_SUFFIX:readonly OracleStageTuple[]=Object.freeze(([0,1] as const).flatMap(repeatIndex=>[
  ...(repeatIndex===1?[{stage:'train' as const,arm:'oracle' as const,repeatIndex,checkpoint:null,mode:null}]:[]),
  {stage:'render' as const,arm:'oracle' as const,repeatIndex,checkpoint:1000 as const,mode:'held-out' as const},
  {stage:'evaluate' as const,arm:'oracle' as const,repeatIndex,checkpoint:1000 as const,mode:'held-out' as const},
  {stage:'render' as const,arm:'oracle' as const,repeatIndex,checkpoint:1000 as const,mode:'validation' as const},
  {stage:'evaluate' as const,arm:'oracle' as const,repeatIndex,checkpoint:1000 as const,mode:'validation' as const},
  {stage:'consistency' as const,arm:'oracle' as const,repeatIndex,checkpoint:1000 as const,mode:null},
]));
export type OracleFailureProofMode='recorded-exception'|'reconstructed-bounded-post-compute-boundary';
export interface OracleReconciliationSubject {
  caseId:string;scientificExperimentId:string;trainingSpecId:string;specSha256:string;originalAttemptId:string;originalJobId:string;originalReceiptId:string;receiptSha256:string;
  executionGenerationId:string;freeze:{sha256:string;canonicalSha256:string;byteLength:number};arm:'oracle';repeatIndex:0;stage:'train';
  admissionSha256:string;descriptorSha256:string;requestSha256:string;launchSha256:string;implementationSha256:string;environmentSha256:string;
}
export interface OracleReconciliationOutput {basename:string;role:ArtifactRef['role'];artifact:ArtifactRef;derivationId:string;derivationSha256:string;evidenceId:string;experimentId:string;attemptId:string;parentsSha256:string}
export interface OracleReconciliationAuthority {
  schema:'forensic-oracle-execution-reconciliation/v1';id:string;authoritySha256:string;createdAt:string;subject:OracleReconciliationSubject;
  originalOutcome:{receiptCompletion:'failed';originalAttemptStatus:'failed';sealedAt:string;recordedReason:string;receipt:OracleRecordRef};
  verifiedComputation:{claim:'completed-under-original-contract';completeIterations:1000;gaussianCount:4096;checkpoint:1000;scientificQualification:false;productionInitializationEligible:false;oracleAuthority:'ORACLE_SYNTHETIC_DIAGNOSTIC';diagnosticLabel:string;contractSha256s:Record<typeof ORACLE_COMPUTATION_CONTRACT_KEYS[number],string>;initializationWitness:OracleProofRef;initializationArrays:ArtifactRef;preflightReceipts:OracleRecordRef[];checkpointArtifacts:Record<typeof ORACLE_CHECKPOINT_KEYS[number],ArtifactRef>;originalServiceManifest:OracleProofRef;progressEvidence:OracleProofRef[];observations:OracleProofRef};
  outputs:{expectedInventoryPolicy:{id:string;version:string;sha256:string};expectedCount:46;observedCount:46;closureSha256:string;inventory:OracleReconciliationOutput[]};
  failureCharacterization:{classification:'bounded-post-compute-reader-contract';policyVersion:'1';proofMode:OracleFailureProofMode;recordedReason:OracleProofRef;originalExceptionPresent:boolean;originalException:OracleProofRef|null;orderEvidence:OracleProofRef[];oldConsumer:OracleSourceRef;oldReaderRejection:OracleProofRef;correctedReaderAcceptance:OracleProofRef;minimalDiff:OracleProofRef;possibleAlternativeCauses:string[];exclusions:string[];limitations:string[]};
  interpretation:{controlPlaneSupplement:OracleControlPlaneSupplement;writerSources:OracleSourceRef[];originalConsumerSources:OracleSourceRef[];correctedReader:OracleSourceRef;genericLegacyParser:OracleSourceRef;contractMatrix:OracleProofRef;parserVersion:string;verifierSources:OracleSourceRef[];runtime:OracleProofRef};
  verification:{verifier:{service:string;uid:number;buildSha256:string;sourceSha256:string};runId:string;startedAt:string;finishedAt:string;inputEvidence:OracleProofRef[];checks:{name:typeof ORACLE_RECONCILIATION_CHECKS[number];status:'PASS';evidence:OracleProofRef[];reason:string}[];proofCapsule:OracleProofRef;hostIdentity:OracleProofRef;conflictsBeforeSha256:string;conflictsAfterSha256:string;serviceHistoryBeforeSha256:string;serviceHistoryAfterSha256:string;deferredRepeatability:'NOT_TESTED';coverageLimitations:string[]};
  continuation:{originalGenerationOnly:true;crossGenerationReuse:false;freezeSha256:string;admissionSha256:string;implementationSha256:string;environmentSha256:string;hostIdentity:OracleProofRef;requestProjectionSha256:string;stages:OracleStageTuple[];preexistingCompletedReceipts:OracleRecordRef[];retryAllowed:false;automaticEnqueue:false};
  policy:{id:'oracle-execution-reconciliation-assessment/v1';version:'1';sha256:string;assessmentOnly:true;failureProofMode:OracleFailureProofMode;requiredProof:OracleProofRef};
  approval:{authorization:OracleProofRef;subjectAttemptId:string;actor:string;approvedAt:string;scope:'assessment-and-isolated-tests-only';publication:false;downstreamExecution:false};limitations:string[];
}
export type OracleReconciliationAuthorityMaterial=Omit<OracleReconciliationAuthority,'authoritySha256'>;
const proofList=(value:unknown,min=1)=>{list(value,min,4096);return value.map(parseOracleReconciliationProofRef);};
function refs(value:unknown,count:number):OracleRecordRef[]{list(value,count,count);const rows=value.map(recordRef);unique(rows.map(r=>r.id),'record ID');return rows;}
function hashFields(value:unknown,keys:readonly string[],name:string){const r=obj(value,keys,name);keys.forEach(k=>forensicSha(r[k]));return r;}
export function parseOracleReconciliationAuthority(value:unknown):OracleReconciliationAuthority {
  const r=obj(value,['schema','id','authoritySha256','createdAt','subject','originalOutcome','verifiedComputation','outputs','failureCharacterization','interpretation','verification','continuation','policy','approval','limitations'],'Oracle reconciliation');
  need(r.schema==='forensic-oracle-execution-reconciliation/v1','unsupported authority schema');forensicId(r.id);date(r.createdAt);
  const s=obj(r.subject,['caseId','scientificExperimentId','trainingSpecId','specSha256','originalAttemptId','originalJobId','originalReceiptId','receiptSha256','executionGenerationId','freeze','arm','repeatIndex','stage','admissionSha256','descriptorSha256','requestSha256','launchSha256','implementationSha256','environmentSha256'],'Oracle subject');
  const f=obj(s.freeze,['sha256','canonicalSha256','byteLength'],'Original freeze');forensicSha(f.sha256);forensicSha(f.canonicalSha256);integer(f.byteLength,1,16*1024**2);scope({...s,freezeSha256:f.sha256});
  for(const k of ['trainingSpecId','originalAttemptId','originalJobId','originalReceiptId'])forensicId(s[k]);for(const k of ['specSha256','receiptSha256','admissionSha256','descriptorSha256','requestSha256','launchSha256','implementationSha256','environmentSha256'])forensicSha(s[k]);
  need(s.originalReceiptId===s.originalAttemptId&&s.arm==='oracle'&&s.repeatIndex===0&&s.stage==='train'&&s.implementationSha256===ORACLE_RECONCILIATION_SCOPE.implementationSha256,'unsupported subject execution');
  const o=obj(r.originalOutcome,['receiptCompletion','originalAttemptStatus','sealedAt','recordedReason','receipt'],'Original failed outcome');need(o.receiptCompletion==='failed'&&o.originalAttemptStatus==='failed','original failure cannot become complete');date(o.sealedAt);text(o.recordedReason);need(same(recordRef(o.receipt),{id:s.originalReceiptId,sha256:s.receiptSha256}),'original receipt reference mismatch');
  const c=obj(r.verifiedComputation,['claim','completeIterations','gaussianCount','checkpoint','scientificQualification','productionInitializationEligible','oracleAuthority','diagnosticLabel','contractSha256s','initializationWitness','initializationArrays','preflightReceipts','checkpointArtifacts','originalServiceManifest','progressEvidence','observations'],'Verified computation');
  need(c.claim==='completed-under-original-contract'&&c.completeIterations===1000&&c.gaussianCount===4096&&c.checkpoint===1000&&c.scientificQualification===false&&c.productionInitializationEligible===false&&c.oracleAuthority==='ORACLE_SYNTHETIC_DIAGNOSTIC','unsupported computation claim');text(c.diagnosticLabel);hashFields(c.contractSha256s,ORACLE_COMPUTATION_CONTRACT_KEYS,'Computation contracts');parseOracleReconciliationProofRef(c.initializationWitness);parseArtifactRef(c.initializationArrays);const preflight=refs(c.preflightReceipts,2);
  const checkpoints=obj(c.checkpointArtifacts,ORACLE_CHECKPOINT_KEYS,'Checkpoint artifacts');Object.values(checkpoints).forEach(parseArtifactRef);parseOracleReconciliationProofRef(c.originalServiceManifest);proofList(c.progressEvidence);parseOracleReconciliationProofRef(c.observations);
  const outputs=obj(r.outputs,['expectedInventoryPolicy','expectedCount','observedCount','closureSha256','inventory'],'Outputs');const inventoryPolicy=obj(outputs.expectedInventoryPolicy,['id','version','sha256'],'Inventory policy');need(inventoryPolicy.id==='oracle-o0-46/v1'&&inventoryPolicy.version==='1','unsupported inventory policy');forensicSha(inventoryPolicy.sha256);need(outputs.expectedCount===46&&outputs.observedCount===46,'46 outputs required');list(outputs.inventory,46,46);
  const inventory=outputs.inventory.map(v=>{const x=obj(v,['basename','role','artifact','derivationId','derivationSha256','evidenceId','experimentId','attemptId','parentsSha256'],'Output inventory row');text(x.basename,256);need(/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(x.basename),'invalid output basename');const a=parseArtifactRef(x.artifact);need(a.storage==='derived'&&a.role===x.role,'derived artifact role mismatch');for(const k of ['derivationId','evidenceId','experimentId','attemptId'])forensicId(x[k]);forensicSha(x.derivationSha256);forensicSha(x.parentsSha256);need(x.experimentId===s.trainingSpecId&&x.attemptId===s.originalAttemptId,'foreign output owner');return x as unknown as OracleReconciliationOutput;});
  for(const [name,values] of [['basename',inventory.map(x=>x.basename)],['artifact ID',inventory.map(x=>x.artifact.id)],['derivation ID',inventory.map(x=>x.derivationId)]] as const)unique([...values],name);
  need(same(inventory.map(x=>x.basename),inventory.map(x=>x.basename).sort())&&outputs.closureSha256===forensicHash(inventory),'inventory order/hash mismatch');for(const a of [c.initializationArrays,...Object.values(checkpoints)])need(inventory.some(x=>same(x.artifact,a)),'checkpoint/initial artifact missing from complete inventory');
  const checkpointNames={checkpoint:'checkpoint-001000.json',state:'state-001000.json',gaussians:'gaussians-001000.npz',optimizer:'optimizer-001000.npz',rng:'rng-001000.npz',initial:'initial.npz',history:'training-history.json'};for(const k of ORACLE_CHECKPOINT_KEYS)need(inventory.some(x=>x.basename===checkpointNames[k]&&same(x.artifact,checkpoints[k])),'named checkpoint artifact differs from inventory');need(inventory.some(x=>x.basename==='oracle-init-arrays.npz'&&same(x.artifact,c.initializationArrays)),'initializer arrays differ from named inventory');
  const failure=obj(r.failureCharacterization,['classification','policyVersion','proofMode','recordedReason','originalExceptionPresent','originalException','orderEvidence','oldConsumer','oldReaderRejection','correctedReaderAcceptance','minimalDiff','possibleAlternativeCauses','exclusions','limitations'],'Failure characterization');
  need(failure.classification==='bounded-post-compute-reader-contract'&&failure.policyVersion==='1','unsupported failure classification');need(['recorded-exception','reconstructed-bounded-post-compute-boundary'].includes(String(failure.proofMode)),'unsupported failure proof mode');need(typeof failure.originalExceptionPresent==='boolean','invalid original exception presence');
  if(failure.proofMode==='recorded-exception'){need(failure.originalExceptionPresent===true,'recorded mode requires original exception');parseOracleReconciliationProofRef(failure.originalException);}else need(failure.originalExceptionPresent===false&&failure.originalException===null,'reconstruction must retain absent original exception');
  for(const k of ['recordedReason','oldReaderRejection','correctedReaderAcceptance','minimalDiff'])parseOracleReconciliationProofRef(failure[k]);proofList(failure.orderEvidence);source(failure.oldConsumer);strings(failure.possibleAlternativeCauses,1);strings(failure.exclusions,1);strings(failure.limitations,1);
  const i=obj(r.interpretation,['controlPlaneSupplement','writerSources','originalConsumerSources','correctedReader','genericLegacyParser','contractMatrix','parserVersion','verifierSources','runtime'],'Interpretation');const supplement=parseOracleControlPlaneSupplement(i.controlPlaneSupplement);sources(i.writerSources);const consumers=sources(i.originalConsumerSources);source(i.correctedReader);source(i.genericLegacyParser);sources(i.verifierSources);text(i.parserVersion);parseOracleReconciliationProofRef(i.contractMatrix);parseOracleReconciliationProofRef(i.runtime);need(consumers.some(x=>same(x,failure.oldConsumer)),'old-reader source is not in consumer closure');
  const v=obj(r.verification,['verifier','runId','startedAt','finishedAt','inputEvidence','checks','proofCapsule','hostIdentity','conflictsBeforeSha256','conflictsAfterSha256','serviceHistoryBeforeSha256','serviceHistoryAfterSha256','deferredRepeatability','coverageLimitations'],'Verification');const verifier=obj(v.verifier,['service','uid','buildSha256','sourceSha256'],'Verifier');text(verifier.service);integer(verifier.uid);forensicSha(verifier.buildSha256);forensicSha(verifier.sourceSha256);forensicId(v.runId);date(v.startedAt);date(v.finishedAt);need(Date.parse(String(v.finishedAt))>=Date.parse(String(v.startedAt)),'reversed verification time');proofList(v.inputEvidence);parseOracleReconciliationProofRef(v.proofCapsule);parseOracleReconciliationProofRef(v.hostIdentity);
  for(const k of ['conflictsBeforeSha256','conflictsAfterSha256','serviceHistoryBeforeSha256','serviceHistoryAfterSha256'])forensicSha(v[k]);need(v.conflictsBeforeSha256===v.conflictsAfterSha256&&v.serviceHistoryBeforeSha256===v.serviceHistoryAfterSha256,'verification snapshot changed');need(v.deferredRepeatability==='NOT_TESTED','O1 comparison cannot be invented');strings(v.coverageLimitations,1);list(v.checks,ORACLE_RECONCILIATION_CHECKS.length,ORACLE_RECONCILIATION_CHECKS.length);
  const checks=v.checks.map(x=>{const row=obj(x,['name','status','evidence','reason'],'Verification check');need(ORACLE_RECONCILIATION_CHECKS.includes(row.name as typeof ORACLE_RECONCILIATION_CHECKS[number])&&row.status==='PASS','authority requires every supported check with evidence');proofList(row.evidence);text(row.reason);return row;});unique(checks.map(x=>x.name),'verification check');
  const ct=obj(r.continuation,['originalGenerationOnly','crossGenerationReuse','freezeSha256','admissionSha256','implementationSha256','environmentSha256','hostIdentity','requestProjectionSha256','stages','preexistingCompletedReceipts','retryAllowed','automaticEnqueue'],'Continuation');need(ct.originalGenerationOnly===true&&ct.crossGenerationReuse===false&&ct.retryAllowed===false&&ct.automaticEnqueue===false,'no retry/cross-generation/automatic execution');for(const k of ['admissionSha256','implementationSha256','environmentSha256'])need(ct[k]===s[k],`continuation ${k} mismatch`);need(ct.freezeSha256===f.sha256&&ct.requestProjectionSha256===s.requestSha256&&same(ct.hostIdentity,v.hostIdentity),'continuation runtime mismatch');need(same(ct.stages,ORACLE_RECONCILIATION_SUFFIX),'only exact unstarted suffix supported');const priorReceipts=refs(ct.preexistingCompletedReceipts,8);need(same(priorReceipts.slice(0,2),preflight),'continuation must preserve both exact accepted preflight receipts');
  const p=obj(r.policy,['id','version','sha256','assessmentOnly','failureProofMode','requiredProof'],'Reconciliation policy');need(p.id==='oracle-execution-reconciliation-assessment/v1'&&p.version==='1'&&p.assessmentOnly===true&&p.failureProofMode===failure.proofMode,'unsupported assessment policy');forensicSha(p.sha256);parseOracleReconciliationProofRef(p.requiredProof);
  const ap=obj(r.approval,['authorization','subjectAttemptId','actor','approvedAt','scope','publication','downstreamExecution'],'Approval');need(ap.subjectAttemptId===s.originalAttemptId&&ap.scope==='assessment-and-isolated-tests-only'&&ap.publication===false&&ap.downstreamExecution===false,'no publication/execution approval in this milestone');date(ap.approvedAt);text(ap.actor);need(same(parseOracleReconciliationProofRef(ap.authorization),supplement.authorization),'approval and supplement differ');strings(r.limitations,ORACLE_RECONCILIATION_LIMITATIONS.length);need(ORACLE_RECONCILIATION_LIMITATIONS.every(x=>(r.limitations as unknown[]).includes(x)),'required limitation missing');
  // Preflight records remain separately authoritative; their presence is not a claim of O1 repeatability.
  need(preflight.every(x=>x.id!==s.originalReceiptId),'training receipt cannot masquerade as preflight');sealed(r,'authoritySha256');return structuredClone(r) as unknown as OracleReconciliationAuthority;
}
export function sealOracleReconciliationAuthority(material:OracleReconciliationAuthorityMaterial):OracleReconciliationAuthority {return parseOracleReconciliationAuthority({...material,authoritySha256:forensicHash(material)});}
/** Immutable evidence intent, independent of a competing verifier's generated observation capsule. */
export function semanticOracleReconciliationCandidateSha256(value:OracleReconciliationAuthority|OracleReconciliationAuthorityMaterial):string {
  const a='authoritySha256' in value?parseOracleReconciliationAuthority(value):sealOracleReconciliationAuthority(value);
  return forensicHash({schema:'forensic-oracle-reconciliation-candidate/v1',subject:a.subject,originalOutcome:a.originalOutcome,verifiedComputation:a.verifiedComputation,outputs:a.outputs,failureCharacterization:a.failureCharacterization,interpretation:a.interpretation,inputEvidence:a.verification.inputEvidence,continuation:a.continuation,policy:a.policy,approval:a.approval,limitations:a.limitations});
}

/** JSON.parse alone loses duplicate keys. Inspect decoded keys before returning any value. */
export function parseOracleReconciliationJson(bytes:Uint8Array,maxBytes=4*1024**2):unknown {
  integer(maxBytes,1,ORACLE_RECONCILIATION_PROOF_MAX_BYTES);need(bytes instanceof Uint8Array&&bytes.byteLength>0&&bytes.byteLength<=maxBytes,'JSON byte limit');
  let raw:string;try{raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{oracleReconciliationError('invalid UTF-8');}
  let at=0;const ws=()=>{while(/[\x20\t\r\n]/.test(raw[at]??'!'))at++;};
  const tokenString=():string=>{need(raw[at]==='"','expected JSON string');const start=at++;let escaped=false;while(at<raw.length){const ch=raw[at++];if(ch==='"'&&!escaped){try{return JSON.parse(raw.slice(start,at));}catch{oracleReconciliationError('invalid JSON string');}}if(ch==='\\'&&!escaped)escaped=true;else escaped=false;}return oracleReconciliationError('unterminated JSON string');};
  const visit=(depth:number):void=>{need(depth<=64,'JSON nesting limit');ws();const ch=raw[at];if(ch==='{'){at++;ws();const keys=new Set<string>();if(raw[at]==='}'){at++;return;}for(;;){ws();const key=tokenString();need(!keys.has(key),'duplicate decoded JSON key');keys.add(key);ws();need(raw[at++]===':','expected JSON colon');visit(depth+1);ws();const end=raw[at++];if(end==='}')return;need(end===',','expected JSON object delimiter');}}
    else if(ch==='['){at++;ws();if(raw[at]===']'){at++;return;}for(;;){visit(depth+1);ws();const end=raw[at++];if(end===']')return;need(end===',','expected JSON array delimiter');}}
    else if(ch==='"')tokenString();else {const token=/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(raw.slice(at));need(token,'invalid JSON value');at+=token![0].length;}};
  visit(0);ws();need(at===raw.length,'trailing JSON data');let result:unknown;try{result=JSON.parse(raw);}catch{oracleReconciliationError('invalid JSON');}canonicalForensicJson(result);return result;
}
export interface OracleReconciliationDisqualification {schema:'forensic-oracle-reconciliation-disqualification/v1';id:string;caseId:string;createdAt:string;authority:OracleRecordRef;reason:string;evidence:OracleProofRef[];disqualificationSha256:string}
export function parseOracleReconciliationDisqualification(value:unknown):OracleReconciliationDisqualification {
  const r=obj(value,['schema','id','caseId','createdAt','authority','reason','evidence','disqualificationSha256'],'Oracle disqualification');need(r.schema==='forensic-oracle-reconciliation-disqualification/v1'&&r.caseId===ORACLE_RECONCILIATION_SCOPE.caseId,'unsupported disqualification');forensicId(r.id);date(r.createdAt);recordRef(r.authority);text(r.reason);proofList(r.evidence);sealed(r,'disqualificationSha256');return structuredClone(r) as unknown as OracleReconciliationDisqualification;
}
export function sealOracleReconciliationDisqualification(material:Omit<OracleReconciliationDisqualification,'disqualificationSha256'>):OracleReconciliationDisqualification{return parseOracleReconciliationDisqualification({...material,disqualificationSha256:forensicHash(material)});}
export type OracleDirectArtifactParent = {kind:'none'}|{kind:'completed-receipt';receipt:OracleRecordRef;spec:OracleRecordRef;attemptId:string}|{kind:'reconciled-oracle-training';authority:OracleRecordRef;originalReceipt:OracleRecordRef;spec:OracleRecordRef;attemptId:string;checkpoint:1000;state:ArtifactRef;tensors:ArtifactRef};
export interface OracleStageAuthorityBinding {
  schema:'forensic-oracle-stage-authority-binding/v1';id:string;bindingSha256:string;caseId:string;createdAt:string;
  child:{specId:string;specSha256:string;attemptId:string;jobId:string};scientificExperimentId:string;executionGenerationId:string;freezeSha256:string;stage:OracleStageTuple;
  directArtifactParent:OracleDirectArtifactParent;reconciliationArtifactAncestors:OracleRecordRef[];campaignOrderPrerequisite:OracleRecordRef;controlPlaneInterpretationRef:OracleRecordRef;resolvedInputsSha256:string;
}
function tuple(value:unknown):OracleStageTuple {const r=obj(value,['stage','arm','repeatIndex','checkpoint','mode'],'Oracle stage tuple');need(ORACLE_RECONCILIATION_SUFFIX.some(x=>same(x,r)),'stage is not in original unstarted suffix');return r as unknown as OracleStageTuple;}
export function oracleReconciliationStageKey(value:{scientificExperimentId:string;executionGenerationId:string;freezeSha256:string;stage:OracleStageTuple}):string {need(value.scientificExperimentId===ORACLE_RECONCILIATION_SCOPE.scientificExperimentId&&value.executionGenerationId===ORACLE_RECONCILIATION_SCOPE.executionGenerationId&&value.freezeSha256===ORACLE_RECONCILIATION_SCOPE.freezeSha256,'stage scope mismatch');return forensicHash({schema:'forensic-oracle-stage-claim/v1',scientificExperimentId:value.scientificExperimentId,executionGenerationId:value.executionGenerationId,freezeSha256:value.freezeSha256,stage:tuple(value.stage)});}
/** Retry conflicts intentionally cross generations; they remain scoped to one scientific experiment. */
export function oracleReconciliationLogicalStageKey(value:{scientificExperimentId:string;stage:{stage:string;arm:string;repeatIndex:number;checkpoint:number|null;mode:string|null}}):string {need(value.scientificExperimentId===ORACLE_RECONCILIATION_SCOPE.scientificExperimentId,'logical stage experiment mismatch');const t=obj(value.stage,['stage','arm','repeatIndex','checkpoint','mode'],'Logical stage');need((t.stage==='train'&&t.arm==='oracle'&&t.repeatIndex===0&&t.checkpoint===null&&t.mode===null)||ORACLE_RECONCILIATION_SUFFIX.some(x=>same(x,t)),'unsupported logical stage');return forensicHash({schema:'forensic-oracle-logical-stage/v1',scientificExperimentId:value.scientificExperimentId,stage:t});}
export function parseOracleStageAuthorityBinding(value:unknown):OracleStageAuthorityBinding {
  const r=obj(value,['schema','id','bindingSha256','caseId','createdAt','child','scientificExperimentId','executionGenerationId','freezeSha256','stage','directArtifactParent','reconciliationArtifactAncestors','campaignOrderPrerequisite','controlPlaneInterpretationRef','resolvedInputsSha256'],'Oracle child authority binding');need(r.schema==='forensic-oracle-stage-authority-binding/v1','unsupported child binding');forensicId(r.id);date(r.createdAt);scope(r);const child=obj(r.child,['specId','specSha256','attemptId','jobId'],'Bound child');for(const k of ['specId','attemptId','jobId'])forensicId(child[k]);forensicSha(child.specSha256);forensicSha(r.resolvedInputsSha256);const stage=tuple(r.stage);const order=recordRef(r.campaignOrderPrerequisite);recordRef(r.controlPlaneInterpretationRef);const ancestors=refs(r.reconciliationArtifactAncestors,stage.repeatIndex===0?1:0);if(stage.repeatIndex===0)need(same(ancestors[0],order),'O0 ancestry and campaign prerequisite differ');
  forensicJsonObject(r.directArtifactParent);const parent=r.directArtifactParent as Record<string,unknown>;
  if(stage.stage==='train'){obj(parent,['kind'],'No artifact parent');need(parent.kind==='none'&&stage.repeatIndex===1,'only O1 training has no artifact parent');}
  else if(stage.stage==='render'&&stage.repeatIndex===0){obj(parent,['kind','authority','originalReceipt','spec','attemptId','checkpoint','state','tensors'],'Reconciled artifact parent');need(parent.kind==='reconciled-oracle-training'&&parent.checkpoint===1000&&same(recordRef(parent.authority),order),'O0 render must explicitly select reconciliation');recordRef(parent.originalReceipt);recordRef(parent.spec);forensicId(parent.attemptId);need((parent.originalReceipt as OracleRecordRef).id===parent.attemptId,'parent receipt/attempt mismatch');const state=parseArtifactRef(parent.state),tensor=parseArtifactRef(parent.tensors);need(state.storage==='derived'&&tensor.storage==='derived'&&state.id!==tensor.id,'distinct derived checkpoint artifacts required');}
  else {obj(parent,['kind','receipt','spec','attemptId'],'Completed artifact parent');need(parent.kind==='completed-receipt','ordinary descendants keep completed receipt parent');const receipt=recordRef(parent.receipt);recordRef(parent.spec);forensicId(parent.attemptId);need(receipt.id===parent.attemptId,'completed receipt/attempt mismatch');}
  sealed(r,'bindingSha256');return structuredClone(r) as unknown as OracleStageAuthorityBinding;
}
export function sealOracleStageAuthorityBinding(material:Omit<OracleStageAuthorityBinding,'bindingSha256'>):OracleStageAuthorityBinding{return parseOracleStageAuthorityBinding({...material,bindingSha256:forensicHash(material)});}
