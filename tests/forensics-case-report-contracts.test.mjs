import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { forensicHash } from "@/lib/forensics/canonical";
import { parseCaseReportSelection,parseCaseReportSelectionJson,parseCaseReportSnapshot } from "@/lib/forensics/case-report-contracts";
import { buildCaseReport } from "@/lib/forensics/case-report-server";
import { caseReportFixture,FIXED_REPORT_ID,FIXED_REPORT_AT } from "./fixtures/case-report.mjs";

function selection(){return {schema:"forensic-case-report-selection/v1",caseId:randomUUID(),title:"Ordered selection",receipts:[{receiptId:randomUUID(),receiptSha256:"a".repeat(64),findingIds:["later","first"]}],notes:[],knownTransformations:[],includeOriginals:false};}
test("F14-B selection keeps ordered receipt/finding choices and explicit originals, with fixed closed limits",()=>{
  const value=selection();assert.deepEqual(parseCaseReportSelection(value),value);
  const mutations=[v=>{v.receipts=[];},v=>{v.receipts.push(structuredClone(v.receipts[0]));},v=>{v.receipts[0].findingIds=["same","same"];},v=>{v.receipts[0].findingIds=Array.from({length:65},(_,i)=>String(i));},v=>{v.notes=Array.from({length:17},()=>({eventId:randomUUID(),eventSha256:"a".repeat(64)}));},v=>{v.knownTransformations=Array.from({length:9},()=>({eventId:randomUUID(),eventSha256:"a".repeat(64)}));},v=>{delete v.includeOriginals;},v=>{v.measurement=999;},v=>{v.title="x".repeat(201);},v=>{v.receipts[0].receiptSha256="bad";}];
  for(const mutate of mutations){const changed=selection();mutate(changed);assert.throws(()=>parseCaseReportSelection(changed));}
  const repeated=selection(),event={eventId:randomUUID(),eventSha256:"b".repeat(64)};repeated.notes=[event];repeated.knownTransformations=[structuredClone(event)];assert.throws(()=>parseCaseReportSelection(repeated));
});
test("F14-B strict request JSON refuses duplicate escaped keys, malformed UTF8 and executable extras",()=>{
  const wire=JSON.stringify(selection());assert.deepEqual(parseCaseReportSelectionJson(Buffer.from(wire)),JSON.parse(wire));
  for(const raw of [wire.replace('"title":','"title":"substitute","title":'),wire.replace('"title":','"\\u0074itle":"substitute","title":'),wire+' {}','{"value":NaN}',"[".repeat(10)+"0"+"]".repeat(10)])assert.throws(()=>parseCaseReportSelectionJson(Buffer.from(raw)));
  assert.throws(()=>parseCaseReportSelectionJson(Uint8Array.of(0xff)));assert.throws(()=>parseCaseReportSelectionJson(Buffer.alloc(32769,32)));
});
test("F14-B frozen snapshot binds literal original seals, actual finding scopes, and mandatory unknown context",async()=>{
  const f=await caseReportFixture(),report=await buildCaseReport(f.caseRecord.id,f.selection,{id:FIXED_REPORT_ID,createdAt:FIXED_REPORT_AT});
  assert.deepEqual(parseCaseReportSnapshot(report),report);assert.equal(report.selectionSha256,forensicHash(f.selection));
  assert.equal(report.receipts[0].receiptMaterialJson.includes('"fraction"'),false);assert.equal(report.receipts[0].specMaterialJson.includes('1e-7'),true);
  for(const mutate of [r=>{r.receipts[0].selectedFindingIds.reverse();},r=>{r.receipts[0].contextFindingIds=[];},r=>{r.receipts[0].coverage.requestedParameters.requestedCount=2;},r=>{r.receipts[0].coverage.selectedFindingScopes[0].scope.actualCount=3;},r=>{r.receipts[0].coverage.independentlyVerifiedWholeSourceCoverage="VERIFIED";},r=>{r.sources[0].evidence.original.sha256="0".repeat(64);},r=>{r.receipts[0].findingMaterials[0].valueJson="999";},r=>{r.receipts[0].receiptMaterialJson+=" ";},r=>{r.statusScope="WHOLE_CASE";},r=>{r.limitations=[];}]){const changed=structuredClone(report);mutate(changed);assert.throws(()=>parseCaseReportSnapshot(changed));}
});
