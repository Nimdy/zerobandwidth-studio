import "server-only";
import {stableJsonSha256} from "@/lib/comfy/template-parity";
import {LAB_PRISM_GATES,LAB_PRISM_ARMS} from "@/lib/comfy/ltx25-lab-prism-packages";
import {readExistingCockpitDb} from "@/lib/server/sqlite-read-only";
import {readGenerationReceipt} from "@/lib/receipts/read";
import {readLabRun} from "@/lib/lab/lab-store";
import {assertWorkflowModelManifestMatchesGraph,assertWorkflowModelDependencyVerificationMatchesManifest} from "@/lib/comfy/workflow-model-dependencies";
import {readCompletedPrismVerdictFields,type LabPrismParityRecord} from "@/lib/lab/prism-parity-history";
import {EARLY_FACE_PRISM_ROLES,EARLY_FACE_PRISM_INTAKE_PREFIX,assertEarlyFacePrismMeasurement,parseEarlyFacePrismCandidate,completedEarlyFaceWorkload,earlyFacePrismScope,earlyFacePrismScopeSummary} from "@/lib/lab/prism-early-face-parity";
import {readEarlyFacePrismRoleAuthority} from "@/lib/lab/prism-early-face-parity-authority";
import type {PrismParityIntakeDependencies} from "@/lib/lab/prism-parity-intake-server";
const object=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null;
function need(v:unknown,reason:string):asserts v {if(!v)throw new Error(reason);}
const same=(a:unknown,b:unknown)=>stableJsonSha256(a)===stableJsonSha256(b);
interface AdoptedRow {run_id:string;event_id:string;sequence:number}
export interface EarlyFacePrismReaderDependencies extends Pick<PrismParityIntakeDependencies,"readReceipt"|"readRun"|"assertModels">{list:(scopeSha256:string)=>readonly AdoptedRow[]|null}
const defaults:EarlyFacePrismReaderDependencies={
 readReceipt:readGenerationReceipt,readRun:readLabRun,
 assertModels(manifest,graph,verification){assertWorkflowModelManifestMatchesGraph(manifest,graph);assertWorkflowModelDependencyVerificationMatchesManifest(verification,manifest);},
 list(sha){return readExistingCockpitDb(db=>db.prepare("SELECT run_id,event_id,sequence FROM generation_receipt_events WHERE link='measurements' AND state='present' AND event_key LIKE ? AND json_extract(payload_json,'$.measurements[0].value.scope.sha256')=? ORDER BY sequence DESC LIMIT 101").all(EARLY_FACE_PRISM_INTAKE_PREFIX+'%',sha)) as AdoptedRow[]|null;},
};
function freeze<T>(value:T):T { if(value&&typeof value==="object"){Object.freeze(value);for(const child of Object.values(value))freeze(child);}return value; }
const verifiedTargets=new WeakSet<object>(),verifiedRecords=new WeakSet<object>();
const certificationBySummary=new WeakMap<object,LabPrismParityRecord>();
export interface CompletedEarlyFacePrismTarget {
 readonly runId:string;readonly packageId:string;readonly revisionId:string;readonly tapsPackSha256:string;readonly memoryPolicy:string;
 readonly decoder:string;readonly frames:number;readonly pixelFormat:string;readonly arms:readonly string[];
 readonly scope:ReturnType<typeof earlyFacePrismScope>;readonly evidenceSha256:string;readonly decodedPlanesSha256:string;
}
export function isVerifiedCompletedPrismTarget(value:unknown):value is CompletedEarlyFacePrismTarget {return Boolean(value&&typeof value==="object"&&verifiedTargets.has(value));}
export function isVerifiedCompletedPrismRecord(value:unknown):value is LabPrismParityRecord {return Boolean(value&&typeof value==="object"&&verifiedRecords.has(value));}
/** Successful output and both measured callbacks are reconstructed from this target's receipts. */
export function currentCompletedEarlyFacePrismTake(runId:string,overrides:Partial<EarlyFacePrismReaderDependencies>={}):CompletedEarlyFacePrismTarget|null {
 const d={...defaults,...overrides},run=d.readRun(runId),gate=LAB_PRISM_GATES.find(g=>g.prism===run?.packageId&&["t2v","t2v-adapter"].includes(g.lane));
 if(!run||!gate)return null;
 try{
  const a=readEarlyFacePrismRoleAuthority("observe",runId,gate,d),f=a.facts,w=completedEarlyFaceWorkload(f.workload,{runId,packageId:gate.prism,revisionId:f.expectedRevision as string,manifestSha256:f.configuration.manifestSha256});
  need(same(Object.keys(f.arms).sort(),LAB_PRISM_ARMS.map(a=>a.slotId).sort())&&Object.values(f.arms).every(v=>v===0||v===1),"Target arm bindings are incomplete");
  const arms=LAB_PRISM_ARMS.filter(a=>f.arms[a.slotId]===1).map(a=>a.arm);
  need(f.taps?.verified===true&&f.taps.packVerified===true&&f.taps.comfyuiSourcesMatch===true&&same(f.taps.stages,["stage1","stage2"])&&same([...(f.taps.arms as string[])].sort(),[...arms].sort()),"Target tap authority differs");
  const target=freeze({runId,packageId:gate.prism,revisionId:f.expectedRevision as string,tapsPackSha256:f.taps.pack as string,memoryPolicy:f.memoryPolicy,decoder:f.decoder as string,frames:f.frames as number,pixelFormat:f.pixelFormat as string,arms,scope:earlyFacePrismScope(f.configuration,w,gate.lane),evidenceSha256:stableJsonSha256({fence:a.fence,epoch:a.receiptEpoch}),decodedPlanesSha256:f.video as string});
  verifiedTargets.add(target);return target;
 }catch{return null;}
}

/** Separate versioned read projection; it does not unlock existing product certification. */
export function readCompletedEarlyFacePrismRuntimeRecords(runId:string,overrides:Partial<EarlyFacePrismReaderDependencies>={}){
 const d={...defaults,...overrides},run=d.readRun(runId),gate=LAB_PRISM_GATES.find(g=>g.prism===run?.packageId&&["t2v","t2v-adapter"].includes(g.lane));
 if(!run||!gate)return [];
 let target:ReturnType<typeof readEarlyFacePrismRoleAuthority>;
 try{target=readEarlyFacePrismRoleAuthority("observe",runId,gate,d);}catch{return [];}
 const workload=completedEarlyFaceWorkload(target.facts.workload,{runId,packageId:gate.prism,revisionId:target.facts.expectedRevision as string,manifestSha256:target.facts.configuration.manifestSha256});
 const scope=earlyFacePrismScope(target.facts.configuration,workload,gate.lane),rows=d.list(scope.sha256);
 need(!rows||rows.length<=100,"Completed-workload parity history exceeds the bounded reader limit");
 const records=(rows??[]).map(row=>{
  need(Number.isSafeInteger(row.sequence)&&row.sequence>0,"Adopted completed-workload sequence is missing");
  const receipt=d.readReceipt(row.run_id);need(receipt.status==="available","Completed-workload receipt is unavailable");
  const matches=receipt.history.filter(e=>e.eventId===row.event_id&&e.sequence===row.sequence);need(matches.length===1,"Adopted completed-workload event is ambiguous");
  const event=matches[0];need(event.runId===row.run_id&&event.link==="measurements"&&event.state==="present","Adopted completed-workload event identity differs");
  assertEarlyFacePrismMeasurement(event.payload,row.run_id,event.eventKey);
  const payload=object(event.payload)!,measurement=object((payload.measurements as unknown[])[0])!,value=object(measurement.value)!,source=object(value.source)!;
  const original=object(JSON.parse(source.content as string))!,candidate=parseEarlyFacePrismCandidate(original,gate);
  need(candidate.state!=="invalid"&&candidate.scope?.sha256===scope.sha256,"Adopted completed-workload scope differs");
  const runs=object(original.runs)!;
  for(const [i,role]of EARLY_FACE_PRISM_ROLES.entries()){
   const supplied=object(runs[role])!,saved=object((value.receipts as unknown[])[i])!;
   const authority=readEarlyFacePrismRoleAuthority(role,supplied.runId as string,gate,d);
   need(same(supplied,authority.facts)&&same(saved.events,authority.used)&&same(saved.output,{sha256:authority.output.sha256,byteLength:authority.output.byteLength}),"Adopted completed-workload facts differ from immutable receipts");
   if(role==="observe")need(payload.artifactSha256===authority.output.sha256,"Completed-workload adoption names another output");
  }
  const observed=object(runs.observe)!;
  const execution={revisionId:observed.expectedRevision,tapsPackSha256:object(observed.taps)?.pack,memoryPolicy:observed.memoryPolicy,decoder:observed.decoder,frames:observed.frames,pixelFormat:observed.pixelFormat,arm:object(original.request)?.arm};
  const matchesTargetExecution=observed.expectedRevision===target.facts.expectedRevision&&object(observed.taps)?.pack===target.facts.taps?.pack&&observed.memoryPolicy===target.facts.memoryPolicy&&observed.decoder===target.facts.decoder&&observed.frames===target.facts.frames&&observed.pixelFormat===target.facts.pixelFormat;
  const display=readCompletedPrismVerdictFields({lane:gate.lane,path:`receipt:${row.run_id}/${event.eventId}`,sha256:source.sha256 as string,bytes:source.byteLength as number,sparkPath:"private receipt ledger",json:original});
  const state=candidate.state==="pass"?"pass":original.verdict==="FAIL"?"fail":original.verdict==="ERROR"?"error":"inconclusive";
  const record:LabPrismParityRecord=freeze({ ...display, state, problems:[], schema:"prism-parity/v4", completedWorkloadScope:candidate.scope,
    exactConfiguration:candidate.scope!.configuration,exactDecodedScope:{decoder:observed.decoder as string,frames:observed.frames as number,pixelFormat:observed.pixelFormat as string},
    audioStatement:original.scope==="video+audio"?"Reproducible audio passed the six-take comparison.":"This six-take case makes no audio claim.",reason:state==="pass"?null:`Latest same-workload parity case is ${original.verdict}; no older PASS is substituted.`,startedAt:typeof original.startedAt==="string"&&/^\d{4}-\d\d-\d\dT/.test(original.startedAt)&&Number.isFinite(Date.parse(original.startedAt))?original.startedAt:null,
    receiptEvidence:{eventId:event.eventId,sequence:event.sequence},streams:state==="pass"?(original.scope==="video+audio"?["video","audio"]:["video"]):[],exercisedArms:state==="pass"?[object(original.request)!.arm as string]:[] });
  verifiedRecords.add(record);
  const summary={schema:"prism-parity/v4" as const,state:candidate.state,verdict:candidate.verdict,scope:earlyFacePrismScopeSummary(candidate.scope!),execution,matchesTargetExecution,sourceSha256:source.sha256 as string,eventId:event.eventId,sequence:event.sequence,finishedAt:original.finishedAt as string,
   certifies:false as const,authority:"private-receipt-intake" as const,availability:"historical-bytes-verified-at-intake" as const};
  certificationBySummary.set(summary,record);return summary;
 });
 records.sort((a,b)=>b.sequence-a.sequence);
 need(new Set(records.map(r=>r.sequence)).size===records.length,"Conflicting completed-workload receipt sequences");
 return records;
}

/** Latest same-workload receipt sequence is decisive, including unavailable evidence. */
export function readCompletedEarlyFacePrismCertificationRecords(runId:string,overrides:Partial<EarlyFacePrismReaderDependencies>={}):readonly LabPrismParityRecord[]{
 const d={...defaults,...overrides},target=currentCompletedEarlyFacePrismTake(runId,d);if(!target)return [];
 const gate=LAB_PRISM_GATES.find(g=>g.prism===target.packageId)!;
 let rows:readonly AdoptedRow[]|null=null;
 try{
  rows=d.list(target.scope.sha256);need(!rows||rows.length<=100,"Completed-workload history is unbounded");
  if(!rows?.length)return [];
  need(rows.every(r=>Number.isSafeInteger(r.sequence)&&r.sequence>0),"Missing receipt order");
  const sequence=Math.max(...rows.map(r=>r.sequence)),latest=rows.filter(r=>r.sequence===sequence);
  need(latest.length===1,"Conflicting latest receipt evidence");
  return readCompletedEarlyFacePrismRuntimeRecords(runId,{...d,list:()=>latest}).map(r=>{const record=certificationBySummary.get(r);need(record,"Verified certification record is unavailable");return record;});
 }catch{
  const latest=rows?.slice().sort((a,b)=>b.sequence-a.sequence)[0];
  const record:LabPrismParityRecord=freeze({schema:"prism-parity/v4",completedWorkloadScope:target.scope,exactConfiguration:target.scope.configuration,
   lane:gate.lane,state:"invalid",verdict:null,scope:null,streams:[],audioStatement:null,audioReproducible:null,reason:"Latest same-workload receipt evidence is unavailable or conflicting; no older PASS is substituted.",certifies:[],gate,certifiedRevision:null,cockpitTapsSha256:null,runs:[],request:null,memoryPolicy:null,exercisedArms:[],startedAt:null,finishedAt:null,verdictFile:null,pending:null,problems:["Latest same-workload evidence could not be verified."],
   ...(latest?{receiptEvidence:{eventId:latest.event_id,sequence:latest.sequence}}:{})});
  verifiedRecords.add(record);return [record];
 }
}
