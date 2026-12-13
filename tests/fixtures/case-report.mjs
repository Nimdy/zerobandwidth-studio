/** Real isolated custody/receipt/audit fixtures. No decoder or native job is
 * represented as having run; these are report/export contract controls. */
import { randomUUID } from "node:crypto";
import { forensicHash } from "@/lib/forensics/canonical";
import { appendForensicAudit, createExperimentSpec, createExperimentAttempt, transitionAttempt, sealForensicReceipt } from "@/lib/forensics/store";
import { acquireKnownLineageFixture } from "./known-lineage.mjs";

export const FIXED_REPORT_ID = "00000000-0000-4000-8000-000000000001";
export const FIXED_REPORT_AT = "2026-10-27T20:00:00.000Z";
export function reportNote(caseId,note,supersedes=null,at=new Date().toISOString()) {
  return appendForensicAudit({id:randomUUID(),caseId,kind:supersedes===null?"human-note":"supersession",actor:"local-analyst",at,subjectId:supersedes??caseId,details:{note,supersedes}});
}
export async function caseReportFixture(options={}) {
  const f=await acquireKnownLineageFixture({withManifest:true,...options});
  const createdAt=new Date().toISOString(),parameters={requestedStart:17,requestedCount:3,fraction:1e-7};
  const analyzer={id:"fixture-case-report",version:"1",implementationSha256:"a".repeat(64),environmentSha256:"b".repeat(64)};
  const material={schema:"forensic-experiment/v1",id:randomUUID(),caseId:f.caseRecord.id,inputs:[{evidenceId:f.source.id,artifact:f.source.original,role:"source",ordinal:0}],analyzer,parameters,parametersSha256:forensicHash(parameters),resources:{ramBytes:1073741824,scratchBytes:1048576,threads:1,timeoutSeconds:30,gpu:false},createdAt};
  const spec=createExperimentSpec({...material,specSha256:forensicHash(material)}),attempt=createExperimentAttempt({schema:"forensic-attempt/v1",id:randomUUID(),caseId:spec.caseId,experimentId:spec.id,jobId:randomUUID(),status:"queued",createdAt,updatedAt:createdAt,details:{fixture:true}});
  transitionAttempt(attempt.id,"queued","running");
  const finding=(id,kind,value,scope={})=>({id,kind,name:"Recorded "+id,value,unit:kind==="measurement"?"count":null,method:"owned-report-contract-fixture/v1",scope:{actualStart:17,actualCount:2,...scope},supportingEvidence:[f.source.id],contradictingEvidence:[],limitations:["Bounded numerical report fixture; no native analysis or physical acquisition claim."]});
  const findings=options.completion==="failed"?[]:[finding("selected-count","measurement",2),finding("exact-description","observation",{"😀":1e-7,"\ue000":0.125}),finding("capture-time","unknown","Capture time UNKNOWN"),finding("conditional-context","inference","UNKNOWN",{assumptions:["No physical reference cohort"]}),finding("unqualified-hypothesis","hypothesis","Unqualified hypothetical cause",{assumptions:["Not established by these measurements"]})];
  if(options.duplicateFindings)findings.push(structuredClone(findings[0]));
  const completion=options.completion??"complete";
  const receipt=await sealForensicReceipt({schema:"forensic-receipt/v1",id:attempt.id,caseId:spec.caseId,experimentId:spec.id,attemptId:attempt.id,specSha256:spec.specSha256,inputs:[f.source.original],analyzer,environmentSha256:analyzer.environmentSha256,execution:{fixture:true,error:completion==="failed"?{code:"owned-controlled-refusal",message:"No measured values available"}:null},outputs:[],findings,limitations:["Selected samples only; whole-source verification UNKNOWN.","Contract fixture, not an executed native measurement."],completion,sealedAt:createdAt},undefined,{status:completion==="complete"?"succeeded":"failed",details:{fixture:true}});
  const first=reportNote(f.caseRecord.id,options.note??"Initial analyst statement; independent cause UNKNOWN.",null,createdAt);
  const correction=reportNote(f.caseRecord.id,"Corrected analyst statement, preserving the original.",first.id,createdAt);
  const selection={schema:"forensic-case-report-selection/v1",caseId:f.caseRecord.id,title:options.title??"Bounded selected investigator report",receipts:[{receiptId:receipt.id,receiptSha256:receipt.receiptSha256,findingIds:completion==="failed"?[]:["exact-description","selected-count"]}],notes:[{eventId:correction.id,eventSha256:forensicHash(correction)}],knownTransformations:[{eventId:f.view.event.id,eventSha256:f.view.eventSha256}],includeOriginals:true};
  return {...f,spec,attempt,receipt,first,correction,selection};
}
