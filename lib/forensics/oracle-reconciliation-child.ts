/** Pure lineage checks. This module does not admit, launch, publish, adopt, or change a receipt. */
import { forensicHash, canonicalForensicJson } from './canonical';
import { parseExperimentSpec, parseExperimentAttempt, parseForensicReceipt, type ArtifactRef, type ExperimentSpec, type ExperimentAttempt, type ForensicReceipt } from './contracts';
import { parseOracleStageAuthorityBinding, parseOracleReconciliationAuthority, oracleReconciliationError, type OracleStageAuthorityBinding, type OracleReconciliationAuthority, type OracleRecordRef } from './oracle-reconciliation-contracts';
const equal=(a:unknown,b:unknown)=>canonicalForensicJson(a)===canonicalForensicJson(b);
const need=(ok:unknown,why:string)=>{if(!ok)oracleReconciliationError(why);};
const ref=(id:string,sha256:string):OracleRecordRef=>({id,sha256});
export interface OracleStageAuthorityCitation {schema:'forensic-oracle-stage-authority-citation/v1';binding:OracleRecordRef;directArtifactParent:OracleStageAuthorityBinding['directArtifactParent'];reconciliationArtifactAncestors:OracleRecordRef[];campaignOrderPrerequisite:OracleRecordRef;controlPlaneInterpretationRef:OracleRecordRef}
export function oracleStageAuthorityCitation(binding:unknown,authority:unknown):OracleStageAuthorityCitation {
 const b=parseOracleStageAuthorityBinding(binding),a=parseOracleReconciliationAuthority(authority),ar=ref(a.id,a.authoritySha256),supp=a.interpretation.controlPlaneSupplement;
 need(equal(b.campaignOrderPrerequisite,ar)&&equal(b.controlPlaneInterpretationRef,ref(supp.id,supp.supplementSha256)),'child selected another authority or interpretation');
 if(b.directArtifactParent.kind==='reconciled-oracle-training'){
  const p=b.directArtifactParent,s=a.subject;
  need(equal(p.authority,ar)&&equal(p.originalReceipt,ref(s.originalReceiptId,s.receiptSha256))&&equal(p.spec,ref(s.trainingSpecId,s.specSha256))&&p.attemptId===s.originalAttemptId,'reconciled parent subject mismatch');
  need(equal(p.state,a.verifiedComputation.checkpointArtifacts.state)&&equal(p.tensors,a.verifiedComputation.checkpointArtifacts.gaussians),'reconciled parent must use named final state/tensors');
 }
 return {schema:'forensic-oracle-stage-authority-citation/v1',binding:ref(b.id,b.bindingSha256),directArtifactParent:b.directArtifactParent,reconciliationArtifactAncestors:b.reconciliationArtifactAncestors,campaignOrderPrerequisite:b.campaignOrderPrerequisite,controlPlaneInterpretationRef:b.controlPlaneInterpretationRef};
}
function childIdentity(b:OracleStageAuthorityBinding,s:ExperimentSpec,attempt:ExperimentAttempt):void {
 need(b.child.specId===s.id&&b.child.specSha256===s.specSha256&&b.caseId===s.caseId&&b.child.attemptId===attempt.id&&b.child.jobId===attempt.jobId&&attempt.experimentId===s.id&&attempt.caseId===s.caseId,'child spec/attempt/job mismatch');
 need(b.resolvedInputsSha256===forensicHash(s.inputs),'resolved child scientific inputs differ');
 const wire=s.parameters.oracleInit;need(wire&&typeof wire==='object'&&!Array.isArray(wire),'original oracle binding missing');const w=wire as Record<string,unknown>;
 const t=b.stage;const expected={experimentId:b.scientificExperimentId,freezeSha256:b.freezeSha256,stage:t.stage,arm:t.arm,repeatIndex:t.repeatIndex,...(t.stage==='train'?{}:{checkpoint:t.checkpoint})};need(equal(w,expected),'numerical oracle binding was changed');
 need(s.analyzer.id===({train:'gaussian-train',render:'spatial-render',evaluate:'spatial-evaluate',consistency:'scene-consistency'}[t.stage]),'child analyzer mismatch');
 if(t.stage==='render')need((s.parameters.policy as Record<string,unknown>)?.mode===t.mode,'render mode mismatch');
}
export type VerifiedOracleArtifactParent={kind:'none'}|{kind:'completed-receipt';receipt:ForensicReceipt}|{kind:'reconciled-oracle-training';authority:OracleReconciliationAuthority;originalFailedReceipt:ForensicReceipt;state:ArtifactRef;tensors:ArtifactRef};
/** Inputs are already read by an owner; this validates their exact joins without ambient IO. */
export function validateOracleReconciliationChild(input:{binding:unknown;authority:unknown;spec:unknown;attempt:unknown;parentReceipt?:unknown;parentSpec?:unknown;parentBinding?:unknown}):{binding:OracleStageAuthorityBinding;citation:OracleStageAuthorityCitation;parent:VerifiedOracleArtifactParent} {
 const b=parseOracleStageAuthorityBinding(input.binding),a=parseOracleReconciliationAuthority(input.authority),s=parseExperimentSpec(input.spec),attempt=parseExperimentAttempt(input.attempt),citation=oracleStageAuthorityCitation(b,a);childIdentity(b,s,attempt);
 need(s.analyzer.implementationSha256===a.subject.implementationSha256,'child changed runtime implementation');
 const p=b.directArtifactParent;
 if(p.kind==='none'){need(input.parentReceipt===undefined&&input.parentSpec===undefined&&input.parentBinding===undefined,'O1 training cannot inherit O0 artifacts');need(!s.inputs.some(i=>a.outputs.inventory.some(o=>o.artifact.id===i.artifact.id)),'O0 numerical outputs cannot enter O1 training');return{binding:b,citation,parent:{kind:'none'}};}
 const receipt=parseForensicReceipt(input.parentReceipt),parentSpec=parseExperimentSpec(input.parentSpec);
 const expected=p.kind==='completed-receipt'?p.receipt:p.originalReceipt;
 need(equal(ref(receipt.id,receipt.receiptSha256),expected)&&receipt.caseId===b.caseId&&receipt.attemptId===p.attemptId&&receipt.experimentId===p.spec.id&&receipt.specSha256===p.spec.sha256&&parentSpec.id===p.spec.id&&parentSpec.specSha256===p.spec.sha256&&parentSpec.caseId===b.caseId,'direct parent record mismatch');
 need(equal(receipt.analyzer,parentSpec.analyzer)&&equal(receipt.inputs,parentSpec.inputs.map(i=>i.artifact))&&receipt.environmentSha256===parentSpec.analyzer.environmentSha256,'parent receipt/spec authority mismatch');
 if(p.kind==='reconciled-oracle-training'){
  need(receipt.completion==='failed'&&input.parentBinding===undefined,'reconciled parent remains the original failed receipt');need(equal(receipt.outputs.map(x=>x.id).sort(),a.outputs.inventory.map(x=>x.artifact.id).sort())&&receipt.outputs.every(x=>a.outputs.inventory.some(o=>equal(o.artifact,x))),'failed parent output inventory differs');
  need([p.state,p.tensors].every(x=>s.inputs.some(i=>equal(i.artifact,x))),'render did not bind exact reconciled state/tensors');
  return{binding:b,citation,parent:{kind:p.kind,authority:a,originalFailedReceipt:receipt,state:p.state,tensors:p.tensors}};
 }
 need(receipt.completion==='complete','ordinary parent requires COMPLETE receipt');
 const pb=parseOracleStageAuthorityBinding(input.parentBinding);validateOracleStageReceiptCitation(pb,a,receipt);need(pb.child.specId===parentSpec.id&&pb.child.specSha256===parentSpec.specSha256,'parent binding/spec mismatch');
 const predecessor=b.stage.stage==='render'?'train':b.stage.stage==='evaluate'?'render':'evaluate';
 need(pb.stage.stage===predecessor&&pb.stage.arm===b.stage.arm&&pb.stage.repeatIndex===b.stage.repeatIndex,'foreign-arm/stage parent');
 if(b.stage.stage==='evaluate')need(pb.stage.mode===b.stage.mode,'evaluation selected wrong render mode');if(b.stage.stage==='consistency')need(pb.stage.mode==='held-out','consistency must use held-out evaluation');
 need(equal(pb.reconciliationArtifactAncestors,b.reconciliationArtifactAncestors),'intermediate receipt cannot erase reconciled lineage');
 need(s.inputs.some(i=>receipt.outputs.some(o=>equal(i.artifact,o))),'child has no exact direct-parent output input');
 return{binding:b,citation,parent:{kind:p.kind,receipt}};
}
/** Works identically for success and failure. Citation never alters completion or service authority. */
export function validateOracleStageReceiptCitation(binding:unknown,authority:unknown,receiptValue:unknown):ForensicReceipt {
 const b=parseOracleStageAuthorityBinding(binding),r=parseForensicReceipt(receiptValue),citation=oracleStageAuthorityCitation(b,authority);
 need(r.caseId===b.caseId&&r.experimentId===b.child.specId&&r.specSha256===b.child.specSha256&&r.attemptId===b.child.attemptId&&r.id===b.child.attemptId,'derived receipt identity mismatch');
 need(equal(r.execution.oracleStageAuthority,citation),'derived receipt lost or changed authority roles');
 const service=r.execution.service;if(service&&typeof service==='object'&&!Array.isArray(service))need(!Object.prototype.hasOwnProperty.call(service,'oracleStageAuthority'),'Cockpit citation must remain outside original service envelope');return r;
}
