import {stableJsonSha256} from "@/lib/comfy/template-parity";
import {parseEarlyFaceObservationPolicy} from "@/lib/lab/lab-early-face-policy";
import {foldPrismFaceObservations,prismFaceAuthorityFromReceipt,prismFaceEventKey,type PrismFaceAuthority} from "@/lib/receipts/prism-face-observation";
export const PRISM_FACE_STOP_PREFIX="measurements:prism-face-stop:v1:";
type History=Parameters<typeof prismFaceAuthorityFromReceipt>[0];
type Run=Parameters<typeof prismFaceAuthorityFromReceipt>[1];
export interface PrismFaceStopDecision {
 contractVersion:1;scope:"prism-face-stop";action:"request-stop";criterion:"six-measured-zero-face-frames";
 authority:PrismFaceAuthority;decidedAt:string;decisionWorkerGeneration:number;
 reports:readonly {callbackIndex:1|2;eventId:string;payloadSha256:string;attemptToken:string;bundleManifestSha256:string}[];
 counts:readonly [readonly [0,0,0],readonly [0,0,0]];
}
export interface PrismFaceStopCheckpoint {version:1;decision:PrismFaceStopDecision;eventId:string;request:{state:"pending"|"set-by-policy"|"already-requested"|"terminal-before-request";at:string|null;workerGeneration:number|null}}
const object=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null;
const sha=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const uuid=(v:unknown)=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const date=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
function need(v:unknown,reason:string):asserts v{if(!v)throw Error(reason);}
function keys(v:Record<string,unknown>|null,names:string[]):asserts v is Record<string,unknown>{need(v&&Object.keys(v).sort().join("|")===names.sort().join("|"),"Malformed early face Stop shape");}
const same=(a:unknown,b:unknown)=>stableJsonSha256(a)===stableJsonSha256(b);
export function prismFaceStopEventKey(value:PrismFaceStopDecision){return PRISM_FACE_STOP_PREFIX+value.authority.policySha256;}
export function assertPrismFaceStopDecision(value:unknown,runId:string):asserts value is PrismFaceStopDecision {
 const d=object(value);keys(d,["contractVersion","scope","action","criterion","authority","decidedAt","decisionWorkerGeneration","reports","counts"]);
 const a=object(d.authority);keys(a,["runId","sourceSha256","policySha256","policy","acceptedEventId","acceptedPayloadSha256","promptId","submittedGraphSha256","packageId","revisionId","modelManifestSha256"]);
 const policy=parseEarlyFaceObservationPolicy(a.policy);
 need(d.contractVersion===1&&d.scope==="prism-face-stop"&&d.action==="request-stop"&&d.criterion==="six-measured-zero-face-frames"&&uuid(runId)&&a.runId===runId&&a.promptId===runId&&date(d.decidedAt)&&Number.isSafeInteger(d.decisionWorkerGeneration)&&Number(d.decisionWorkerGeneration)>=0,"Invalid early face Stop identity");
 need(policy.version===2&&policy.mode==="stop-if-six-zero"&&same(a.policy,policy)&&a.policySha256===stableJsonSha256(policy),"Stop requires its exact explicit policy");
 need([a.sourceSha256,a.policySha256,a.acceptedEventId,a.acceptedPayloadSha256,a.submittedGraphSha256,a.modelManifestSha256].every(sha)&&typeof a.packageId==="string"&&/^[a-z][a-z0-9-]+$/.test(a.packageId)&&typeof a.revisionId==="string"&&a.revisionId.startsWith(a.packageId+"@sha256:")&&sha(a.revisionId.slice((a.packageId+"@sha256:").length)),"Stop authority is malformed");
 need(Array.isArray(d.reports)&&d.reports.length===2&&same(d.counts,[[0,0,0],[0,0,0]]),"Stop requires six measured zero-face counts");
 const reports=Array.from(d.reports).map((v,i)=>{const r=object(v);keys(r,["callbackIndex","eventId","payloadSha256","attemptToken","bundleManifestSha256"]);need(r.callbackIndex===i+1&&[r.eventId,r.payloadSha256,r.bundleManifestSha256].every(sha)&&uuid(r.attemptToken),"Stop report reference differs");return r;});
 need(reports[0].eventId!==reports[1].eventId&&reports[0].attemptToken!==reports[1].attemptToken,"Stop reports must be distinct attempts");
}
export type PrismFaceStopAssessment={state:"not-requested"|"pending"|"unavailable"|"continue";reason:string}|{state:"eligible";authority:PrismFaceAuthority;reports:PrismFaceStopDecision["reports"];counts:PrismFaceStopDecision["counts"]};
/** Pure assessment only; it cannot request cancellation. Invalid evidence throws, never counts as zero. */
export function assessPrismFaceStop(history:History,run:Run):PrismFaceStopAssessment {
 const authority=prismFaceAuthorityFromReceipt(history,run);
 if(authority.policy.version!==2||authority.policy.mode!=="stop-if-six-zero")return{state:"not-requested",reason:"This Run did not opt into Stop."};
 const facts=foldPrismFaceObservations(history,run).sort((a,b)=>a.callbackIndex-b.callbackIndex);
 if(facts.length!==2)return{state:"pending",reason:"Both callbacks must be recorded."};
 if(facts.some(f=>f.status!=="measured"||!f.faces||!f.tiny||!f.bundle||f.faces.instrument.status!=="available"||f.faces.frames.some(frame=>frame.status!=="measured")))return{state:"unavailable",reason:"Unavailable measurements or pictures never count as zero faces."};
 need(same(facts[0].tiny!.runtime,facts[1].tiny!.runtime)&&same(facts[0].faces!.runtime,facts[1].faces!.runtime)&&same(facts[0].faces!.instrument.runtime,facts[1].faces!.instrument.runtime),"Stop callback CPU runtimes differ");
 const reports=facts.map(f=>{const matches=history.filter(e=>e.eventKey===prismFaceEventKey(f));need(matches.length===1&&sha(matches[0].eventId)&&sha(matches[0].payloadSha256)&&stableJsonSha256(matches[0].payload)===matches[0].payloadSha256,"Stop report is not an exact immutable event");return{callbackIndex:f.callbackIndex,eventId:matches[0].eventId!,payloadSha256:matches[0].payloadSha256!,attemptToken:f.attempt.token,bundleManifestSha256:f.bundle!.manifestSha256};});
 if(facts.some(f=>f.faces!.frames.some(frame=>frame.faces.length!==0)))return{state:"continue",reason:"At least one approximate frame has a detected face."};
 return{state:"eligible",authority,reports,counts:[[0,0,0],[0,0,0]]};
}
export function isPrismFaceStopEvent(event:{link:string;state:string;eventKey:string;runId:string;payload:unknown}):boolean {
 if(event.link!=="measurements"||!event.eventKey.startsWith("measurements:prism-face-stop:"))return false;
 assertPrismFaceStopDecision(event.payload,event.runId);need(event.state==="present"&&event.eventKey===prismFaceStopEventKey(event.payload),"Stop event namespace or state differs");return true;
}
export function foldPrismFaceStops(history:History,run:Run):PrismFaceStopDecision[]{
 const found=history.filter(isPrismFaceStopEvent);need(found.length<=1,"Conflicting early face Stop decisions");
 return found.map(e=>{assertPrismFaceStopDecision(e.payload,run.id);const a=assessPrismFaceStop(history,run);need(a.state==="eligible"&&same(e.payload.authority,a.authority)&&same(e.payload.reports,a.reports)&&same(e.payload.counts,a.counts),"Stop decision lacks exact six-zero receipt authority");return e.payload;});
}
export function parsePrismFaceStopCheckpoint(value:unknown,runId:string):PrismFaceStopCheckpoint {
 const c=object(value);keys(c,["version","decision","eventId","request"]);assertPrismFaceStopDecision(c.decision,runId);const r=object(c.request);keys(r,["state","at","workerGeneration"]);
 need(c.version===1&&sha(c.eventId)&&["pending","set-by-policy","already-requested","terminal-before-request"].includes(String(r.state)),"Stop checkpoint identity differs");
 need(r.state==="pending"?r.at===null&&r.workerGeneration===null:date(r.at)&&Number.isSafeInteger(r.workerGeneration)&&Number(r.workerGeneration)>=0,"Stop request checkpoint timing differs");return structuredClone(c) as unknown as PrismFaceStopCheckpoint;
}
