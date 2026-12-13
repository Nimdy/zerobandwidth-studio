import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { forensicHash } from "@/lib/forensics/canonical";
import { getCaseDetail,createForensicCase,listCaseAudit,appendForensicAudit } from "@/lib/forensics/store";
import { buildCaseReport,assertCaseReportCurrent,listCaseReportOptions } from "@/lib/forensics/case-report-server";
import { caseReportFixture,reportNote,FIXED_REPORT_ID,FIXED_REPORT_AT } from "./fixtures/case-report.mjs";
const identity={id:FIXED_REPORT_ID,createdAt:FIXED_REPORT_AT};

test("F14-B snapshot freezes exact ordered selected records and preserves source, failures and old rows without writes",async()=>{
  const f=await caseReportFixture(),before=getCaseDetail(f.caseRecord.id),report=await buildCaseReport(f.caseRecord.id,f.selection,identity);
  assert.deepEqual(getCaseDetail(f.caseRecord.id),before);assert.deepEqual(await buildCaseReport(f.caseRecord.id,f.selection,identity),report);assert.doesNotThrow(()=>assertCaseReportCurrent(report));
  assert.deepEqual(report.receipts[0].selectedFindingIds,["exact-description","selected-count"]);assert.deepEqual(report.receipts[0].contextFindingIds,["capture-time","conditional-context","unqualified-hypothesis"]);
  assert.equal(report.sources.length,3);assert.deepEqual(report.sources[0].roles,["RECEIPT_SOURCE","DECLARED_REFERENCE"]);assert.equal(report.knownTransformations[0].verification,"SELECTED_ARTIFACTS_REVERIFIED");assert.equal(report.relatedAudit[0].event.id,f.first.id);
  for(const completion of ["failed","partial"]){const bad=await caseReportFixture({completion}),view=await buildCaseReport(bad.caseRecord.id,bad.selection,{...identity,id:randomUUID()});assert.equal(view.receipts[0].receipt.completion,completion);if(completion==="failed")assert.deepEqual(view.receipts[0].selectedFindingIds,[]);}
});
test("F14-B wrong case/hash/finding/note authority and unrelated supplied lineage refuse without publishing records",async()=>{
  const f=await caseReportFixture(),other=await caseReportFixture(),before=getCaseDetail(f.caseRecord.id);
  for(const change of [s=>{s.caseId=other.caseRecord.id;},s=>{s.receipts[0].receiptSha256="0".repeat(64);},s=>{s.receipts[0].receiptId=other.receipt.id;s.receipts[0].receiptSha256=other.receipt.receiptSha256;},s=>{s.receipts[0].findingIds=["not-in-receipt"];},s=>{s.notes=[{eventId:f.view.event.id,eventSha256:f.view.eventSha256}];s.knownTransformations=[];},s=>{s.notes[0].eventSha256="0".repeat(64);},s=>{s.knownTransformations=[{eventId:other.view.event.id,eventSha256:other.view.eventSha256}];}]){const selected=structuredClone(f.selection);change(selected);await assert.rejects(buildCaseReport(f.caseRecord.id,selected,identity));assert.deepEqual(getCaseDetail(f.caseRecord.id),before);}
  const duplicate=await caseReportFixture({duplicateFindings:true});await assert.rejects(buildCaseReport(duplicate.caseRecord.id,duplicate.selection,identity),/duplicate finding/i);
  const unrelated=await caseReportFixture({caseRecord:f.caseRecord}),selected=structuredClone(f.selection);selected.knownTransformations=[{eventId:unrelated.view.event.id,eventSha256:unrelated.view.eventSha256}];await assert.rejects(buildCaseReport(f.caseRecord.id,selected,identity),/no endpoint/);
});
test("F14-B equal-millisecond note correction graph retains ancestors/superseders and final fence refuses new context",async()=>{
  const f=await caseReportFixture(),at=f.correction.at,report=await buildCaseReport(f.caseRecord.id,f.selection,identity);
  const next=reportNote(f.caseRecord.id,"Later immutable correction, same recorded millisecond.",f.correction.id,at);
  assert.throws(()=>assertCaseReportCurrent(report),/context changed/);const current=await buildCaseReport(f.caseRecord.id,f.selection,identity);
  assert.equal(current.notes[0].status,"SUPERSEDED");assert.deepEqual(current.notes[0].supersededBy,[next.id]);assert.ok(current.relatedAudit.some(row=>row.event.id===f.first.id));assert.ok(current.relatedAudit.some(row=>row.event.id===next.id));
  const options=listCaseReportOptions(f.caseRecord.id);assert.ok(options.notes.every(row=>row.event.id!==f.view.event.id));assert.equal(options.knownTransformations[0].verification,"METADATA_ONLY");assert.deepEqual(listCaseAudit(f.caseRecord.id).filter(row=>row.kind==="human-note"||row.kind==="supersession").map(row=>row.id),[f.view.event.id,f.first.id,f.correction.id,next.id]);
});
test("F14-B typed context stays visibly typed and bounded note ancestry never truncates",async()=>{
  const f=await caseReportFixture();const generic=reportNote(f.caseRecord.id,"History correction of a typed supplied statement.",f.view.event.id);
  const selected={...f.selection,notes:[{eventId:generic.id,eventSha256:forensicHash(generic)}],knownTransformations:[]};
  const report=await buildCaseReport(f.caseRecord.id,selected,identity);assert.equal(report.relatedAudit.find(row=>row.event.id===f.view.event.id).category,"TYPED_DECLARATION");
  let previous=f.correction;for(let i=0;i<64;i++)previous=reportNote(f.caseRecord.id,"Bounded ancestry "+i,previous.id,previous.at);
  await assert.rejects(buildCaseReport(f.caseRecord.id,{...f.selection,notes:[{eventId:previous.id,eventSha256:forensicHash(previous)}]},identity),/context|ancestry/);
});
test("F14-B historical malformed note cycles refuse instead of acquiring a UUID-based ordering",async()=>{
  const f=await caseReportFixture(),a=randomUUID(),b=randomUUID(),at=f.correction.at;
  const first=appendForensicAudit({id:a,caseId:f.caseRecord.id,kind:"supersession",actor:"local-analyst",at,subjectId:b,details:{note:"Private malformed-history cycle control A",supersedes:b}});
  appendForensicAudit({id:b,caseId:f.caseRecord.id,kind:"supersession",actor:"local-analyst",at,subjectId:a,details:{note:"Private malformed-history cycle control B",supersedes:a}});
  await assert.rejects(buildCaseReport(f.caseRecord.id,{...f.selection,notes:[{eventId:first.id,eventSha256:forensicHash(first)}]},identity),/cycle/);
});
