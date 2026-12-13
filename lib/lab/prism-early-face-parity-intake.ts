import "server-only";
import {sha256Hex,stableJsonSha256} from "@/lib/comfy/template-parity";
import type {LabPrismGate} from "@/lib/comfy/ltx25-lab-prism-packages";
import {EARLY_FACE_PRISM_ROLES,EARLY_FACE_PRISM_INTAKE_PREFIX,parseEarlyFacePrismCandidate,earlyFacePrismScopeSummary,assertEarlyFacePrismMeasurement} from "@/lib/lab/prism-early-face-parity";
import {readEarlyFacePrismRoleAuthority} from "@/lib/lab/prism-early-face-parity-authority";
import {PrismParityIntakeError,PRISM_PARITY_TAP_LIMITS,type PrismParityIntakeDependencies} from "@/lib/lab/prism-parity-intake-server";
import type {JsonValue} from "@/lib/receipts/types";
const object=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null;
function need(v:unknown,reason:string):asserts v {if(!v)throw new PrismParityIntakeError(reason);}
const same=(a:unknown,b:unknown)=>stableJsonSha256(a)===stableJsonSha256(b);
/** Called only inside the existing private intake's single active reservation. */
export async function performEarlyFacePrismIntake(observeRunId:string,sourceBytes:Uint8Array,sourceText:string,original:Record<string,unknown>,gate:LabPrismGate,d:PrismParityIntakeDependencies){
 const candidate=parseEarlyFacePrismCandidate(original,gate);
 need(candidate.state!=="invalid"&&candidate.scope,"Malformed exact six-take completed-workload candidate");
 const suppliedRuns=object(original.runs)!;need(object(suppliedRuns.observe)?.runId===observeRunId,"Route Run differs from completed-workload observed take");
 const authorities=EARLY_FACE_PRISM_ROLES.map(role=>{
  const supplied=object(suppliedRuns[role]);need(supplied&&typeof supplied.runId==="string","Missing completed-workload role Run");
  const authority=readEarlyFacePrismRoleAuthority(role,supplied.runId,gate,d);
  need(same(authority.facts,supplied),`Supplied ${role} facts differ from its immutable receipt`);return authority;
 });
 // Budget every final tensor before allocating any output/tensor/bundle buffer.
 let count=0,total=0;
 for(const authority of authorities)if(authority.tapValue){
  const paths=new Set<string>();for(const entry of authority.tapValue.files as JsonValue[]){
   const file=object(entry),path=file?.path,size=file?.bytes;
   need(typeof path==="string"&&!paths.has(path),"Duplicate or malformed final tap path");paths.add(path);
   need(++count<=PRISM_PARITY_TAP_LIMITS.files&&Number.isSafeInteger(size)&&Number(size)>=0&&Number(size)<=PRISM_PARITY_TAP_LIMITS.perFileBytes,"Final tap exceeds bounded intake limit");
   total+=Number(size);need(total<=PRISM_PARITY_TAP_LIMITS.totalBytes,"Final tap aggregate exceeds bounded intake limit");
  }
 }
 for(const authority of authorities){
  const actual=await d.identify(authority.output.ref);need(actual.sha256===authority.output.sha256&&actual.byteLength===authority.output.byteLength,`${authority.role} output artifact changed`);
  if(authority.tapValue)for(const entry of authority.tapValue.files as JsonValue[]){
   const file=object(entry)!;
   const read=await d.readTap(authority.tapValue,authority.facts.runId,file.path as string,undefined,{maxBytes:PRISM_PARITY_TAP_LIMITS.perFileBytes});
   need(read.ok&&read.sha256===file.sha256&&read.bytes.byteLength===file.bytes,`${authority.role} final tap bytes changed`);
  }
  // Four bounded bundles total; verified by their original PNG/RGB owner, one at a time.
  for(const ref of authority.facts.workload.events){
   const report=ref.observation,bundle=await d.readFaceBundle(report.bundle!.manifestSha256);
   need(bundle&&same(bundle.observation,report),`${authority.role} measured callback bundle is unavailable or changed`);
  }
 }
 const derived={...original,runs:Object.fromEntries(authorities.map(a=>[a.role,a.facts]))},verified=parseEarlyFacePrismCandidate(derived,gate);
 need(verified.state!=="invalid"&&verified.scope?.sha256===candidate.scope.sha256,"Receipt-derived completed-workload facts differ");
 const sourceSha256=sha256Hex(sourceBytes),eventKey=EARLY_FACE_PRISM_INTAKE_PREFIX+sourceSha256,observe=authorities.find(a=>a.role==="observe")!;
 const payload={contractVersion:1,artifactSha256:observe.output.sha256,measurements:[{instrument:{id:"prism-parity-receipt-verifier",version:"2"},name:"exactPrismCompletedWorkloadParity",value:{version:2,source:{sha256:sourceSha256,byteLength:sourceBytes.byteLength,encoding:"utf8",content:sourceText},lane:gate.lane,scope:earlyFacePrismScopeSummary(candidate.scope),receipts:authorities.map(a=>({role:a.role,runId:a.facts.runId,events:a.used,output:{sha256:a.output.sha256,byteLength:a.output.byteLength}}))},visibilityLimits:{claim:"completed-observation-workload",concurrency:"not-established",privacy:"Original verdict remains private receipt evidence",retention:"Bytes verified at intake; later pruning retains this historical fact"}}]};
 assertEarlyFacePrismMeasurement(payload,observeRunId,eventKey);
 return d.commit(()=>{
  for(const a of authorities)need(readEarlyFacePrismRoleAuthority(a.role,a.facts.runId,gate,d).fence===a.fence,"Completed-workload authority changed before append");
  const result=d.append({runId:observeRunId,evidenceEpoch:observe.receiptEpoch,eventKey,link:"measurements",state:"present",payload:payload as unknown as JsonValue});
  return {inserted:result.inserted,eventId:result.event.eventId,sequence:result.event.sequence,sourceSha256,candidateState:verified.state,scope:earlyFacePrismScopeSummary(candidate.scope!)};
 });
}
