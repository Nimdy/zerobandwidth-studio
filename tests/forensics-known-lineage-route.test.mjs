import test from "node:test";
import assert from "node:assert/strict";
import { listCaseAudit, createForensicCase } from "@/lib/forensics/store";
import { acquireKnownLineageFixture } from "./fixtures/known-lineage.mjs";
import * as route from "@/app/api/forensics/cases/[id]/lineage/route";
const context=id=>({params:Promise.resolve({id})});
const request=(body,headers={})=>new Request("http://localhost/api/forensics/cases/test/lineage",{method:"POST",headers:{"content-type":"application/json",...headers},body:typeof body==="string"?body:JSON.stringify(body)});

test("F13.1 actual route appends a closed declaration and distinguishes list from selected artifact verification",async()=>{
  const f=await acquireKnownLineageFixture({record:false});const posted=await route.POST(request(f.input),context(f.caseRecord.id));assert.equal(posted.status,201);const view=(await posted.json()).lineage;
  assert.equal(view.verification,"SELECTED_ARTIFACTS_REVERIFIED");assert.equal(view.declaration.support,"ANALYST_DECLARATION");
  const listed=await route.GET(new Request("http://localhost/lineage"),context(f.caseRecord.id));assert.equal(listed.status,200);assert.equal((await listed.json()).lineages[0].verification,"METADATA_ONLY");
  const selected=await route.GET(new Request("http://localhost/lineage?declarationId="+view.event.id),context(f.caseRecord.id));assert.equal(selected.status,200);assert.equal((await selected.json()).lineage.eventSha256,view.eventSha256);
});
test("F13.1 origin, size, duplicate keys, extra authority and selected-case guards fail without a new audit record",async()=>{
  const f=await acquireKnownLineageFixture({record:false}),before=listCaseAudit(f.caseRecord.id);
  const cases=[request(f.input,{origin:"https://cross.invalid"}),request(f.input,{"sec-fetch-site":"cross-site"}),request(f.input,{"content-type":"text/plain"}),request(f.input,{"content-length":"32769"}),request(JSON.stringify(f.input).replace('"source":','"source":{},"source":')),request({...f.input,command:"/bin/sh"})];
  for(const attempt of cases){const response=await route.POST(attempt,context(f.caseRecord.id));assert.ok(response.status>=400);assert.deepEqual(listCaseAudit(f.caseRecord.id),before);}
  const posted=await route.POST(request(f.input),context(f.caseRecord.id));const view=(await posted.json()).lineage;const other=createForensicCase({title:"Other route scope"});
  assert.equal((await route.GET(new Request("http://localhost/lineage?declarationId="+view.event.id),context(other.id))).status,404);
  for(const query of ["?declarationId="+view.event.id+"&declarationId="+view.event.id,"?path=/etc/passwd"]){assert.ok((await route.GET(new Request("http://localhost/lineage"+query),context(f.caseRecord.id))).status>=400);}
});
