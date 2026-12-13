import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmod, writeFile } from "node:fs/promises";
import { canonicalForensicJson, forensicHash } from "@/lib/forensics/canonical";
import { cockpitDb } from "@/lib/server/sqlite";
import { appendForensicAudit, createForensicCase, listCaseAudit, listCaseDerivations, listCaseExperiments, listCaseReceipts } from "@/lib/forensics/store";
import { verifyArtifact } from "@/lib/forensics/storage";
import { createKnownLineage, listKnownLineages, readKnownLineage, knownLineageContextEvents } from "@/lib/forensics/known-lineage-server";
import { acquireKnownLineageFixture, acquireLineageEvidence, lineageEndpoint } from "./fixtures/known-lineage.mjs";

test("F13.1 actual acquired equal bytes stay UNKNOWN without a supplied operation and create no derivation or job",async()=>{
  const f=await acquireKnownLineageFixture({equalBytes:true,operation:null});assert.notEqual(f.source.id,f.target.id);assert.equal(f.source.original.sha256,f.target.original.sha256);
  assert.equal(f.view.declaration.support,"UNKNOWN");assert.equal(f.view.declaration.byteIdentity,"SAME_SHA256_AND_LENGTH");assert.deepEqual(f.view.declaration.inferences,{sharedOrigin:"UNKNOWN",transformationExecuted:"UNKNOWN",authenticity:"UNKNOWN"});
  assert.equal(listCaseDerivations(f.caseRecord.id).length,0);assert.equal(listCaseExperiments(f.caseRecord.id).length,0);assert.equal(listCaseReceipts(f.caseRecord.id).length,0);
  const selected=await readKnownLineage(f.caseRecord.id,f.view.event.id);assert.equal(selected.verification,"SELECTED_ARTIFACTS_REVERIFIED");assert.equal(listKnownLineages(f.caseRecord.id)[0].verification,"METADATA_ONLY");
});
test("F13.1 manifest-backed and analyst declarations rejoin actual retained originals without promoting execution",async()=>{
  for(const withManifest of [false,true]){const f=await acquireKnownLineageFixture({withManifest});assert.equal(f.view.declaration.support,withManifest?"DOCUMENTED_DECLARATION":"ANALYST_DECLARATION");const selected=await readKnownLineage(f.caseRecord.id,f.view.event.id);assert.equal(selected.eventSha256,forensicHash(selected.event));assert.equal(selected.declaration.inferences.transformationExecuted,"UNKNOWN");if(withManifest)assert.deepEqual(selected.declaration.manifest.material,f.manifestMaterial);}
});
test("F13.1 wrong case, original identity and reversed-parent substitutions refuse without a new note",async()=>{
  const f=await acquireKnownLineageFixture({record:false}),other=createForensicCase({title:"Other isolated lineage case"});
  const foreign=await acquireLineageEvidence(other.id,Buffer.from("foreign"));
  const mutations=[i=>{i.source=lineageEndpoint(foreign);},i=>{i.source.artifact.id=randomUUID();},i=>{i.source.artifact.sha256="0".repeat(64);i.source.artifact.objectKey=i.source.artifact.sha256;},i=>{i.target.artifact.byteLength++;},i=>{i.target.artifact.objectKey="0".repeat(64);},i=>{i.target.evidenceId=i.source.evidenceId;}];
  const before=listCaseAudit(f.caseRecord.id);
  for(const mutate of mutations){const input=structuredClone(f.input);mutate(input);await assert.rejects(createKnownLineage(f.caseRecord.id,input));assert.deepEqual(listCaseAudit(f.caseRecord.id),before);}
  const first=await createKnownLineage(f.caseRecord.id,f.input),reversed={...f.input,source:f.input.target,target:f.input.source,supersedes:first.event.id};await assert.rejects(createKnownLineage(f.caseRecord.id,reversed),/same ordered endpoints/);
  await assert.rejects(readKnownLineage(other.id,first.event.id),/not found/);
});
test("F13.1 supplied malformed or mismatched manifests never append a documented claim",async()=>{
  const f=await acquireKnownLineageFixture({record:false});const before=listCaseAudit(f.caseRecord.id).filter(e=>["human-note","supersession"].includes(e.kind)).length;
  const good={...f.manifestMaterial,operation:f.input.operation};
  for(const bytes of [Buffer.from("not JSON"),Buffer.from([0xff]),Buffer.from(JSON.stringify({...good,source:{...good.source,sha256:"0".repeat(64)}})),Buffer.from(JSON.stringify({...good,operation:{...good.operation,name:"Different asserted operation"}})),Buffer.from(JSON.stringify(good).replace('"source":','"source":{},"source":')),Buffer.alloc(16385,32)]){
    const document=await acquireLineageEvidence(f.caseRecord.id,bytes,"untrusted-supplied.json","application/json");await assert.rejects(createKnownLineage(f.caseRecord.id,{...f.input,manifest:lineageEndpoint(document)}));assert.equal(listCaseAudit(f.caseRecord.id).filter(e=>["human-note","supersession"].includes(e.kind)).length,before);
  }
});
test("F13.1 corrections append at the same millisecond, preserve original notes and remain acyclic",async()=>{
  const f=await acquireKnownLineageFixture({record:false});const RealDate=globalThis.Date,frozen="2030-10-27T01:02:03.004Z";
  globalThis.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[frozen]));}static now(){return RealDate.parse(frozen);}};
  try{
    const a=await createKnownLineage(f.caseRecord.id,f.input),b=await createKnownLineage(f.caseRecord.id,{...f.input,note:"First correction",supersedes:a.event.id}),c=await createKnownLineage(f.caseRecord.id,{...f.input,note:"Second correction",supersedes:b.event.id});
    assert.equal(a.event.at,b.event.at);assert.equal(b.event.at,c.event.at);assert.equal(a.eventSha256,forensicHash(a.event));
    const views=listKnownLineages(f.caseRecord.id);assert.equal(views.find(v=>v.event.id===a.event.id).status,"SUPERSEDED");assert.equal(views.find(v=>v.event.id===b.event.id).status,"SUPERSEDED");assert.equal(views.find(v=>v.event.id===c.event.id).status,"CURRENT");
    assert.deepEqual(knownLineageContextEvents(f.caseRecord.id,c.event.id).map(e=>e.id),[a.event.id,b.event.id,c.event.id]);
    await assert.rejects(createKnownLineage(f.caseRecord.id,{...f.input,supersedes:a.event.id}),/current declaration/);
  }finally{globalThis.Date=RealDate;}
});
test("F13.1 typed cycle and generic-note forged endpoint claims refuse typed read authority",async()=>{
  const f=await acquireKnownLineageFixture(),ids=[randomUUID(),randomUUID()];
  for(let i=0;i<2;i++){const d={...structuredClone(f.view.declaration),supersedes:ids[1-i]};appendForensicAudit({id:ids[i],caseId:f.caseRecord.id,kind:"supersession",actor:"local-analyst",at:"2031-01-01T00:00:00.000Z",subjectId:d.supersedes,details:{note:canonicalForensicJson(d),supersedes:d.supersedes}});}
  assert.throws(()=>listKnownLineages(f.caseRecord.id),/cycle/);
  const g=await acquireKnownLineageFixture();const d=structuredClone(g.view.declaration);d.source.artifact.byteLength++;
  appendForensicAudit({id:randomUUID(),caseId:g.caseRecord.id,kind:"human-note",actor:"local-analyst",at:new Date().toISOString(),subjectId:g.caseRecord.id,details:{note:canonicalForensicJson(d),supersedes:null}});
  assert.throws(()=>listKnownLineages(g.caseRecord.id),/exact available acquired original/);
});
test("F13.1 generic History supersession retires a declaration and is preserved in exact export context",async()=>{
  const f=await acquireKnownLineageFixture(),oldHash=f.view.eventSha256;
  const generic=appendForensicAudit({id:randomUUID(),caseId:f.caseRecord.id,kind:"supersession",actor:"local-analyst",at:new Date().toISOString(),subjectId:f.view.event.id,details:{note:"Withdraw the supplied interpretation; actual transformation remains unknown.",supersedes:f.view.event.id}});
  const view=await readKnownLineage(f.caseRecord.id,f.view.event.id);assert.equal(view.status,"SUPERSEDED");assert.deepEqual(view.supersededBy,[generic.id]);assert.equal(view.eventSha256,oldHash);assert.deepEqual(knownLineageContextEvents(f.caseRecord.id,view.event.id),[view.event,generic]);
  await assert.rejects(createKnownLineage(f.caseRecord.id,{...f.input,supersedes:view.event.id}),/current declaration/);
});
test("F13.1 audit mutation reaches real SQL immutability and preserves both historical payload and hash",async()=>{
  const f=await acquireKnownLineageFixture(),db=cockpitDb(),row=db.prepare("SELECT * FROM forensic_audit WHERE id=?").get(f.view.event.id);
  assert.throws(()=>db.prepare("UPDATE forensic_audit SET payload_json=payload_json WHERE id=?").run(row.id),/immutable/);
  assert.throws(()=>db.prepare("DELETE FROM forensic_audit WHERE id=?").run(row.id),/append-only/);
  assert.throws(()=>db.prepare("INSERT OR REPLACE INTO forensic_audit(id,case_id,created_at,payload_json,payload_sha256) VALUES(?,?,?,?,?)").run(row.id,row.case_id,row.created_at,row.payload_json,row.payload_sha256),/refused/);
  assert.deepEqual(db.prepare("SELECT * FROM forensic_audit WHERE id=?").get(row.id),row);assert.equal((await readKnownLineage(f.caseRecord.id,row.id)).eventSha256,f.view.eventSha256);
});
test("F13.1 metadata listing does not rehash all media; selected changed original refuses verification",async()=>{
  const f=await acquireKnownLineageFixture({sourceBytes:Buffer.from("unique tamper control "+randomUUID())});const file=await verifyArtifact(f.source.original);
  await chmod(file,0o600);await writeFile(file,Buffer.from("substituted bytes"));
  assert.equal(listKnownLineages(f.caseRecord.id)[0].verification,"METADATA_ONLY");await assert.rejects(readKnownLineage(f.caseRecord.id,f.view.event.id),/artifact|bytes|identity/i);
});
