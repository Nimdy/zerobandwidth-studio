/** Pure prospective continuation-history checks. No admission, job, Service call,
 * proof write, receipt seal, or execution permission is provided by this module. */
import { canonicalForensicJson, forensicHash } from './canonical';
import { parseExperimentSpec, parseExperimentAttempt, parseForensicReceipt, type ExperimentSpec, type ExperimentAttempt, type ForensicReceipt } from './contracts';
import { oracleInitWireInputs } from './oracle-init-inputs';
import { parseOracleReconciliationAuthority, parseOracleStageAuthorityBinding, parseOracleReconciliationDisqualification, ORACLE_RECONCILIATION_SUFFIX, oracleReconciliationError, type OracleStageAuthorityBinding } from './oracle-reconciliation-contracts';
import { validateOracleReconciliationChild, validateOracleStageReceiptCitation } from './oracle-reconciliation-child';
export type OracleHistoryPhase='admission'|'launch'|'resume'|'seal'|'terminal-replay';
export interface OracleHistoryChild {binding:unknown;spec:unknown;attempt:unknown;receipt?:unknown}
export interface OracleHistoryPhaseInput {
 phase:OracleHistoryPhase;authority:unknown;originalHistory:unknown;
 originalRecords:{spec:unknown;attempt:unknown;receipt:unknown};
 rawServiceRows:readonly unknown[];completedChildren:readonly OracleHistoryChild[];
 currentChild:OracleHistoryChild;disqualifications:readonly unknown[];
}
const equal=(a:unknown,b:unknown)=>canonicalForensicJson(a)===canonicalForensicJson(b);
const need=(ok:unknown,why:string):void=>{if(!ok)oracleReconciliationError(why);};
function obj(value:unknown):Record<string,unknown>{need(!!value&&typeof value==='object'&&!Array.isArray(value),'missing history record');return value as Record<string,unknown>;}
function array(value:unknown):unknown[]{need(Array.isArray(value),'missing history array');return value as unknown[];}
type Child={binding:OracleStageAuthorityBinding;spec:ExperimentSpec;attempt:ExperimentAttempt;receipt?:ForensicReceipt};
function child(value:OracleHistoryChild):Child{return{binding:parseOracleStageAuthorityBinding(value.binding),spec:parseExperimentSpec(value.spec),attempt:parseExperimentAttempt(value.attempt),...(value.receipt===undefined?{}:{receipt:parseForensicReceipt(value.receipt)})};}
function rawIdentity(row:Record<string,unknown>,c:Child,complete:boolean):void{
 const request=obj(row.request),s=c.spec,a=c.attempt;
 need(row.attemptId===a.id&&row.specSha256===s.specSha256&&request.attemptId===a.id&&request.specSha256===s.specSha256,'raw child execution identity differs');
 need(equal(request.parameters,s.parameters)&&equal(request.analyzer,s.analyzer)&&equal(request.inputs,oracleInitWireInputs(s.inputs))&&equal(request.resources,s.resources),'raw child numerical request differs');
 if(complete||row.status==='succeeded'){
  const m=obj(row.manifest);need(row.status==='succeeded'&&m.completion==='complete'&&m.attemptId===a.id&&m.specSha256===s.specSha256&&equal(m.analyzer,s.analyzer)&&equal(m.inputs,oracleInitWireInputs(s.inputs)),'raw child complete manifest differs');
  if(c.receipt?.completion==='complete')need(equal(c.receipt.execution.service,m.execution),'completed child receipt lost original Service envelope');
 }
}
export function validateOracleReconciliationHistoryPhase(input:OracleHistoryPhaseInput){
 need(['admission','launch','resume','seal','terminal-replay'].includes(input.phase),'unknown history phase');
 const authority=parseOracleReconciliationAuthority(input.authority),original=obj(input.originalHistory),historicalRows=array(original.serviceRows).map(obj);
 need(forensicHash(original)===authority.verification.serviceHistoryBeforeSha256&&authority.verification.serviceHistoryBeforeSha256===authority.verification.serviceHistoryAfterSha256,'original history pin cannot be refreshed');
 const originalSpec=parseExperimentSpec(input.originalRecords.spec),originalAttempt=parseExperimentAttempt(input.originalRecords.attempt),originalReceipt=parseForensicReceipt(input.originalRecords.receipt),subject=authority.subject;
 need(originalSpec.id===subject.trainingSpecId&&originalSpec.specSha256===subject.specSha256&&originalAttempt.id===subject.originalAttemptId&&originalAttempt.experimentId===originalSpec.id&&originalAttempt.caseId===subject.caseId&&originalAttempt.jobId===subject.originalJobId&&originalAttempt.status==='failed'&&originalReceipt.id===subject.originalReceiptId&&originalReceipt.receiptSha256===subject.receiptSha256&&originalReceipt.completion==='failed','original failed records differ');
 const selected=historicalRows.filter(r=>{const b=obj(obj(r.request).parameters).oracleInit;if(!b)return false;const v=obj(b);return v.experimentId===subject.scientificExperimentId&&v.freezeSha256===subject.freeze.sha256;});
 need(selected.length===9&&selected.filter(r=>r.attemptId===subject.originalAttemptId).length===1,'immutable original nine-stage prefix missing');
 const currentRows=array(input.rawServiceRows).map(obj),oldIds=historicalRows.map(r=>r.attemptId),ids=currentRows.map(r=>r.attemptId);
 need(new Set(oldIds).size===oldIds.length&&new Set(ids).size===ids.length,'duplicate raw history identity');
 for(const old of historicalRows){const now=currentRows.find(r=>r.attemptId===old.attemptId);need(now&&equal(now,old),'historical raw execution changed or disappeared');}
 const dispositions=array(input.disqualifications).map(parseOracleReconciliationDisqualification);const denied=dispositions.some(d=>d.authority.id===authority.id&&d.authority.sha256===authority.authoritySha256);
 for(const d of dispositions)need(d.authority.id!==authority.id||d.authority.sha256===authority.authoritySha256,'disqualification authority SHA differs');
 if(input.phase!=='terminal-replay')need(!denied,'reconciliation is terminally disqualified');
 const completed=input.completedChildren.map(child),current=child(input.currentChild),count=completed.length;
 need(count<ORACLE_RECONCILIATION_SUFFIX.length&&equal(current.binding.stage,ORACLE_RECONCILIATION_SUFFIX[count]),'current child is not next claimed tuple');
 const children=[...completed,current];
 for(const key of ['id','specId','attemptId','jobId'] as const){const values=children.map(c=>key==='id'?c.binding.id:c.binding.child[key]);need(new Set(values).size===values.length,'duplicate child claim identity');}
 const validate=(c:Child,prior:Child[])=>{
  const p=c.binding.directArtifactParent;
  let parent:{}={};
  if(p.kind==='reconciled-oracle-training')parent={parentSpec:originalSpec,parentReceipt:originalReceipt};
  else if(p.kind==='completed-receipt'){
   const matches=prior.filter(v=>v.receipt?.id===p.receipt.id);need(matches.length===1,'completed direct parent is outside claimed prefix');const found=matches[0];parent={parentSpec:found.spec,parentReceipt:found.receipt,parentBinding:found.binding};
  }
  validateOracleReconciliationChild({binding:c.binding,authority,spec:c.spec,attempt:c.attempt,...parent});
 };
 const allowed=new Set(oldIds);let previousSeal=Date.parse(originalReceipt.sealedAt);
 for(const [i,c]of completed.entries()){
  need(equal(c.binding.stage,ORACLE_RECONCILIATION_SUFFIX[i]),'claimed completed suffix has a gap or reordered tuple');validate(c,completed.slice(0,i));
  need(c.receipt?.completion==='complete'&&c.attempt.status==='succeeded','only actual completed children extend the prefix');validateOracleStageReceiptCitation(c.binding,authority,c.receipt);
  const rows=currentRows.filter(r=>r.attemptId===c.attempt.id);need(rows.length===1,'completed claim has no unique Service row');rawIdentity(rows[0],c,true);
  need(previousSeal<=Date.parse(c.attempt.createdAt),'recorded child order changed');previousSeal=Date.parse(c.receipt!.sealedAt);allowed.add(c.attempt.id);
 }
 validate(current,completed);need(previousSeal<=Date.parse(current.attempt.createdAt),'current child predates completed predecessor');
 const own=currentRows.filter(r=>r.attemptId===current.attempt.id);
 if(input.phase==='admission'||input.phase==='launch'){
  need(own.length===0&&current.receipt===undefined,'new launch cannot replay a consumed Service tuple');need(['queued','running'].includes(current.attempt.status),'terminal attempt cannot launch');
 }else if(input.phase==='terminal-replay'){
  need(current.receipt!==undefined&&!['queued','running'].includes(current.attempt.status),'terminal replay requires existing terminal records');need(current.receipt!.completion!=='complete'||current.attempt.status==='succeeded','complete terminal receipt has no succeeded attempt');validateOracleStageReceiptCitation(current.binding,authority,current.receipt);
  if(own.length){rawIdentity(own[0],current,current.receipt!.completion==='complete');allowed.add(current.attempt.id);}
  else need(current.receipt!.completion==='failed'&&current.receipt!.outputs.length===0&&!current.receipt!.execution.launch&&!current.receipt!.execution.service,'only proven prelaunch failed receipt may lack raw execution');
 }else{
  need(own.length===1&&current.receipt===undefined&&current.attempt.status==='running','resume/seal requires own unique active execution, without a second seal');
  need(input.phase==='seal'?own[0].status==='succeeded':['running','succeeded'].includes(String(own[0].status)),'own raw execution failed or has unknown phase');rawIdentity(own[0],current,input.phase==='seal');allowed.add(current.attempt.id);
 }
 need(currentRows.every(r=>allowed.has(r.attemptId)),'Service-only progress or unexplained execution is forbidden');
 return{schema:'forensic-oracle-history-phase-check/v1' as const,phase:input.phase,bindingSha256:current.binding.bindingSha256,completedChildren:count,ownRawObserved:own.length===1,disqualified:denied,eligibility:denied?'DISQUALIFIED':'STRUCTURAL_CHECKS_ONLY',executionAuthorized:false as const,receipt:input.phase==='terminal-replay'?current.receipt:null,limitations:['Pure supplied-record checks; caller must read immutable claims and fresh history through existing owners.','No publication, launch, resume, or seal authority is granted.']};
}
