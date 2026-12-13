import test from "node:test";
import assert from "node:assert/strict";
import { createForensicCase,getCaseDetail } from "@/lib/forensics/store";
import { forensicByteHash } from "@/lib/forensics/canonical";
import { createCaseReportExport } from "@/lib/forensics/case-report-export";
import * as route from "@/app/api/forensics/cases/[id]/reports/route";
import { caseReportFixture } from "./fixtures/case-report.mjs";
const context=id=>({params:Promise.resolve({id})});
const request=(body,headers={})=>new Request("http://localhost/api/forensics/cases/test/reports",{method:"POST",headers:{"content-type":"application/json",...headers},body:typeof body==="string"?body:JSON.stringify(body)});

test("F14-B real route explicitly creates one immutable report package and reopens inline sandboxed HTML/full JSON without mutations",async()=>{
  const f=await caseReportFixture(),before=getCaseDetail(f.caseRecord.id);
  const options=await route.GET(new Request('http://localhost/reports'),context(f.caseRecord.id));assert.equal(options.status,200);const choices=(await options.json()).options;
  assert.equal(choices.caseId,f.caseRecord.id);assert.ok(choices.notes.every(row=>row.event.id!==f.view.event.id));assert.deepEqual(getCaseDetail(f.caseRecord.id),before);
  const created=await route.POST(request(f.selection),context(f.caseRecord.id));assert.equal(created.status,201);const value=await created.json();
  assert.equal(value.record.receiptId,f.receipt.id);assert.equal(value.report.id,value.exportId);assert.equal(value.nestedExports.length,1);assert.equal(value.report.selection.includeOriginals,true);
  assert.equal(value.archiveSchema,"forensic-case-export/v2");assert.match(value.printUrl,/&format=print-v1$/);assert.equal(value.printSummary.schema,"forensic-case-print/v1");assert.equal(value.printSummary.reportSha256,value.reportSha256);
  const after=getCaseDetail(f.caseRecord.id);
  const html=await route.GET(new Request('http://localhost'+value.htmlUrl),context(f.caseRecord.id));assert.equal(html.status,200);assert.match(html.headers.get('content-type'),/^text\/html/);assert.match(html.headers.get('content-disposition'),/^inline;/);
  assert.match(html.headers.get('content-security-policy'),/default-src 'none'/);assert.match(html.headers.get('content-security-policy'),/sandbox/);assert.equal(html.headers.get('x-content-type-options'),'nosniff');
  const text=await html.text();assert.equal(html.headers.get('x-content-sha256'),forensicByteHash(text));assert.ok(text.includes('Bounded selected investigator report'));
  const reopened=await route.GET(new Request('http://localhost'+value.jsonUrl),context(f.caseRecord.id));assert.equal(reopened.status,200);assert.deepEqual(await reopened.json(),value);
  const printed=await route.GET(new Request('http://localhost'+value.printUrl),context(f.caseRecord.id));assert.equal(printed.status,200);assert.match(printed.headers.get('content-security-policy'),/img-src data:/);assert.equal(forensicByteHash(await printed.text()),value.printSummary.htmlSha256);
  assert.deepEqual(getCaseDetail(f.caseRecord.id),after);assert.equal(after.receipts.length,before.receipts.length);assert.equal(after.experiments.length,before.experiments.length);
  const other=createForensicCase({title:"Wrong report route case"});assert.equal((await route.GET(new Request('http://localhost'+value.jsonUrl),context(other.id))).status,404);
});
test("F14-B historical v1 route DTO/archival HTML remain exact and never fabricate a print representation",async()=>{
  const f=await caseReportFixture(),old=await createCaseReportExport(f.caseRecord.id,f.selection),base=`http://localhost/reports?exportId=${old.record.id}`;
  const response=await route.GET(new Request(base+'&format=json'),context(f.caseRecord.id));assert.equal(response.status,200);const value=await response.json();assert.equal(Object.hasOwn(value,'archiveSchema'),false);assert.equal(Object.hasOwn(value,'printUrl'),false);assert.equal(Object.hasOwn(value,'printSummary'),false);
  const html=await route.GET(new Request(base+'&format=html'),context(f.caseRecord.id));assert.equal(await html.text(),old.html);assert.doesNotMatch(html.headers.get('content-security-policy'),/img-src/);
  assert.equal((await route.GET(new Request(base+'&format=print-v1'),context(f.caseRecord.id))).status,404);
});
test("F14-B route refuses origin/body/selection/query authority before creating an export",async()=>{
  const f=await caseReportFixture(),before=getCaseDetail(f.caseRecord.id),wire=JSON.stringify(f.selection);
  for(const bad of [request(f.selection,{origin:'https://cross.invalid'}),request(f.selection,{'sec-fetch-site':'cross-site'}),request(f.selection,{'content-type':'text/plain'}),request(f.selection,{'content-length':'32769'}),request(wire.replace('"title":','"title":"substitute","title":')),request({...f.selection,command:'/bin/sh'}),request({...f.selection,caseId:createForensicCase({title:"Foreign selection"}).id})]){
    const response=await route.POST(bad,context(f.caseRecord.id));assert.ok(response.status>=400);assert.deepEqual(getCaseDetail(f.caseRecord.id),before);
  }
  for(const query of ['?format=html','?path=/etc/passwd','?exportId=bad&format=json','?exportId=bad&exportId=bad&format=json','?exportId=bad&format=html&format=json'])assert.ok((await route.GET(new Request('http://localhost/reports'+query),context(f.caseRecord.id))).status>=400);
  assert.deepEqual(getCaseDetail(f.caseRecord.id),before);
});
