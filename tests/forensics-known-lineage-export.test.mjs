import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { canonicalForensicJson, forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { exportForensicReceipt } from "@/lib/forensics/export";
import { appendForensicAudit, getForensicReceipt, listCaseDerivations } from "@/lib/forensics/store";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch, forensicRoots } from "@/lib/forensics/storage";
import { createKnownLineage } from "@/lib/forensics/known-lineage-server";
import { POST as exportPost } from "@/app/api/forensics/exports/route";
import { acquireKnownLineageFixture } from "./fixtures/known-lineage.mjs";
import { knownExportFixture, knownArchivePath, knownArchiveMembers, rewriteKnownArchive, resealKnownRow } from "./fixtures/known-lineage-export.mjs";
const verify=(file,expected)=>spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",file,...(expected?["--expected-sha256",expected]:[])],{encoding:"utf8",timeout:30000});
const selected=f=>({includeOriginals:true,knownTransformationIds:[f.view.event.id]});
const section=members=>JSON.parse(members.get("known-transformations.json").bytes);

test("F13 selected declarations add acquired references without changing receipt inputs or derivation authority",async()=>{
  const f=await knownExportFixture({withManifest:true}),before=canonicalForensicJson(getForensicReceipt(f.receipt.id)),parents=listCaseDerivations(f.caseRecord.id);
  const exported=await exportForensicReceipt(f.receipt.id,selected(f)),members=await knownArchiveMembers(knownArchivePath(exported)),doc=section(members),result=verify(knownArchivePath(exported),exported.sha256);
  assert.equal(result.status,0,result.stderr);const record=JSON.parse(result.stdout),observation=record.knownTransformations.declarations[0];
  assert.equal(doc.statusScope,"EXPORTED_CONTEXT_ONLY");assert.equal(doc.declarations[0].declaration.support,"DOCUMENTED_DECLARATION");assert.equal(doc.declarations[0].referenceRole,"DECLARED_REFERENCE");
  assert.equal(observation.recordedByteIdentity,"DIFFERENT_SHA256_OR_LENGTH");assert.equal(observation.offlineByteIdentity,"DIFFERENT_SHA256_OR_LENGTH");assert.equal(observation.offlineVerification,"VERIFIED_PACKAGE_BYTES");assert.equal(observation.manifestVerification,"VERIFIED_PACKAGE_BYTES");
  assert.equal(JSON.parse(members.get("acquisitions.json").bytes).length,3);assert.equal(JSON.parse(members.get("receipt.json").bytes).inputs.length,1);assert.deepEqual(JSON.parse(members.get("derivations.json").bytes),[]);
  assert.equal(canonicalForensicJson(getForensicReceipt(f.receipt.id)),before);assert.deepEqual(listCaseDerivations(f.caseRecord.id),parents);assert.ok(Object.values(doc.declarations[0].declaration.inferences).every(v=>v==="UNKNOWN"));
});
test("F13 equal-byte observations remain separate from declared origin and omitted originals are offline unavailable",async()=>{
  const f=await knownExportFixture({equalBytes:true,withManifest:true});
  for(const includeOriginals of [true,false]){const exported=await exportForensicReceipt(f.receipt.id,{...selected(f),includeOriginals}),result=verify(knownArchivePath(exported),exported.sha256);assert.equal(result.status,0,result.stderr);const record=JSON.parse(result.stdout),row=record.knownTransformations.declarations[0];assert.equal(row.recordedByteIdentity,"SAME_SHA256_AND_LENGTH");assert.equal(row.offlineByteIdentity,includeOriginals?"SAME_SHA256_AND_LENGTH":null);assert.equal(row.offlineVerification,includeOriginals?"VERIFIED_PACKAGE_BYTES":"UNAVAILABLE_ORIGINALS_OMITTED");assert.equal(row.manifestVerification,includeOriginals?"VERIFIED_PACKAGE_BYTES":"UNAVAILABLE_ORIGINALS_OMITTED");assert.equal(record.originalsOmitted.length,includeOriginals?0:3);}
});
test("F13 legacy export options preserve absent optional member and historical verifier output",async()=>{
  const f=await knownExportFixture();
  for(const options of [{includeOriginals:true},{includeOriginals:false},{includeOriginals:true,knownTransformationIds:[]}]){const exported=await exportForensicReceipt(f.receipt.id,options),members=await knownArchiveMembers(knownArchivePath(exported)),result=verify(knownArchivePath(exported),exported.sha256);assert.equal(result.status,0,result.stderr);assert.equal(members.has("known-transformations.json"),false);assert.equal(Object.hasOwn(JSON.parse(result.stdout),"knownTransformations"),false);assert.equal(JSON.parse(members.get("acquisitions.json").bytes).length,1);}
});
test("F13 selection refuses missing/foreign/unanchored events, duplicate IDs and malformed export requests",async()=>{
  const f=await knownExportFixture(),foreign=await acquireKnownLineageFixture(),unrelated=await acquireKnownLineageFixture({caseRecord:f.caseRecord});
  for(const id of [randomUUID(),foreign.view.event.id,unrelated.view.event.id])await assert.rejects(exportForensicReceipt(f.receipt.id,{includeOriginals:true,knownTransformationIds:[id]}));
  for(const ids of [null,undefined,"not-array",[f.view.event.id,f.view.event.id],Array.from({length:9},()=>randomUUID()),["NOT-A-UUID"]])await assert.rejects(exportForensicReceipt(f.receipt.id,{includeOriginals:true,knownTransformationIds:ids}));
  for(const knownTransformationIds of [[f.view.event.id,f.view.event.id],Array.from({length:9},()=>randomUUID()),["NOT-A-UUID"]]){const response=await exportPost(new Request("http://isolated/api/forensics/exports",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({receiptId:f.receipt.id,includeOriginals:true,knownTransformationIds})}));assert.equal(response.status,400);}
});
test("F13 exact typed/generic supersession context permits equal timestamps without claiming case-history completeness",async()=>{
  const f=await knownExportFixture(),correction=await createKnownLineage(f.caseRecord.id,{...f.input,note:"Corrected declaration text",supersedes:f.view.event.id});
  const generic=appendForensicAudit({id:randomUUID(),caseId:f.caseRecord.id,kind:"supersession",actor:"local-analyst",at:correction.event.at,subjectId:correction.event.id,details:{note:"Ordinary accepted History correction, not a new typed authority.",supersedes:correction.event.id}});
  const exported=await exportForensicReceipt(f.receipt.id,{includeOriginals:true,knownTransformationIds:[correction.event.id]}),members=await knownArchiveMembers(knownArchivePath(exported)),doc=section(members),result=verify(knownArchivePath(exported),exported.sha256);
  assert.equal(result.status,0,result.stderr);assert.equal(doc.declarations[0].status,"SUPERSEDED");assert.deepEqual(doc.declarations[0].supersededBy,[generic.id]);assert.deepEqual(new Set(doc.relatedAudit.map(r=>r.event.id)),new Set([f.view.event.id,generic.id]));assert.equal(JSON.parse(result.stdout).knownTransformations.statusScope,"EXPORTED_CONTEXT_ONLY");
  for(const mutate of [d=>{d.relatedAudit=[];},d=>{d.relatedAudit.push(structuredClone(d.relatedAudit[0]));},d=>{d.relatedAudit[0].event.caseId=randomUUID();d.relatedAudit[0].eventSha256=forensicHash(d.relatedAudit[0].event);},d=>{d.declarations[0].declaration.supersedes=d.declarations[0].event.id;resealKnownRow(d.declarations[0]);}]){const changed=await rewriteKnownArchive(knownArchivePath(exported),docs=>mutate(docs["known-transformations.json"])),check=verify(changed);assert.equal(check.status,1,check.stdout);assert.match(check.stderr,/known transformation integrity/);}
});
test("F13 offline semantic guards reject coherently rehashed event, source, manifest and receipt-anchor substitutions",async()=>{
  const f=await knownExportFixture({withManifest:true}),exported=await exportForensicReceipt(f.receipt.id,selected(f));
  for(const mutate of [
    d=>{d.caseId=randomUUID();},
    d=>{d.declarations[0].eventSha256="0".repeat(64);},
    d=>{const r=d.declarations[0];r.declaration.source.artifact.sha256="0".repeat(64);r.declaration.source.artifact.objectKey="0".repeat(64);r.declaration.manifest.material.source.sha256="0".repeat(64);resealKnownRow(r);},
    d=>{const r=d.declarations[0];r.declaration.operation.description="Coherently substituted operation";r.declaration.manifest.material.operation.description=r.declaration.operation.description;resealKnownRow(r);},
    d=>{const r=d.declarations[0];r.declaration.inferences.sharedOrigin="PROVEN";resealKnownRow(r);},
    d=>{const r=d.declarations[0];r.declaration.source=structuredClone(r.declaration.manifest.endpoint);r.declaration.manifest=null;r.declaration.support="ANALYST_DECLARATION";resealKnownRow(r);},
    d=>{d.unreviewed=true;},
  ]){const changed=await rewriteKnownArchive(knownArchivePath(exported),docs=>mutate(docs["known-transformations.json"])),result=verify(changed);assert.equal(result.status,1,result.stdout);assert.match(result.stderr,/known transformation integrity/);}
});
test("F13 standalone manifest parser refuses duplicate keys, invalid UTF-8, deep/oversized/unknown data after coherent artifact resealing",async()=>{
  const f=await knownExportFixture({withManifest:true}),exported=await exportForensicReceipt(f.receipt.id,selected(f));
  const valid=JSON.stringify(f.manifestMaterial),unsafe=[Buffer.from(valid.replace('"schema":','"schema":"duplicate","schema":')),Buffer.from([0xff,0xfe]),Buffer.from('{"schema":'+"[".repeat(9)+'0'+"]".repeat(9)+'}'),Buffer.from(" ".repeat(16385)),Buffer.from(JSON.stringify({...f.manifestMaterial,unreviewed:true}))];
  for(const bytes of unsafe){const changed=await rewriteKnownArchive(knownArchivePath(exported),(docs,members)=>{
    const row=docs["known-transformations.json"].declarations[0],artifact=row.declaration.manifest.endpoint.artifact,oldFile=`artifacts/${artifact.sha256}`,digest=forensicByteHash(bytes),oldId=artifact.id;
    artifact.sha256=digest;artifact.objectKey=digest;artifact.byteLength=bytes.length;resealKnownRow(row);
    const listed=docs["artifacts.json"].find(r=>r.artifact.id===oldId);listed.artifact=structuredClone(artifact);listed.file=`artifacts/${digest}`;docs["acquisitions.json"].find(r=>r.original.id===oldId).original=structuredClone(artifact);
    const member=members.get(oldFile);members.delete(oldFile);members.set(listed.file,{...member,bytes});
  }),result=verify(changed);assert.equal(result.status,1,result.stdout);assert.match(result.stderr,/known transformation integrity/);}
});

test("F13 adversarial synthetic shared lineage DAG verifies in bounded time and removing anchor memoization times out",{timeout:30000},async()=>{
  // This is package-integrity metadata, not a claim that frame-selection ran
  // or that its outputs are qualified native/scientific measurements. Every
  // synthetic node still passes the existing spec/adoption/receipt owners:
  // exact ordered parents, same case/evidence, canonical seals and CPU profile.
  const f=await knownExportFixture(),nodes=[],analyzer={id:"frame-selection",version:"1",implementationSha256:"c".repeat(64),environmentSha256:"d".repeat(64)};
  let receipt;
  for(let index=0;index<40;index++){
    // Two DISTINCT parent artifacts share earlier subgraphs. This avoids
    // depending on acceptance of duplicate input entries to provoke the work.
    const parents=nodes.length>=2?nodes.slice(-2):nodes.length?[nodes[0]]:[f.source.original];
    const createdAt=new Date().toISOString(),parameters={fixture:"adversarial synthetic package DAG; no native execution",node:index};
    const material={schema:"forensic-experiment/v1",id:randomUUID(),caseId:f.caseRecord.id,
      inputs:parents.map((artifact,ordinal)=>({evidenceId:f.source.id,artifact,role:artifact.storage==="originals"?"camera-calibration":"frame-selection",ordinal})),
      analyzer,parameters,parametersSha256:forensicHash(parameters),resources:{ramBytes:2147483648,scratchBytes:268435456,threads:1,timeoutSeconds:120,gpu:false},createdAt};
    const spec=store.createExperimentSpec({...material,specSha256:forensicHash(material)}),attempt=store.createExperimentAttempt({schema:"forensic-attempt/v1",id:randomUUID(),caseId:spec.caseId,experimentId:spec.id,jobId:randomUUID(),status:"queued",createdAt,updatedAt:createdAt,details:{fixture:true}});
    store.transitionAttempt(attempt.id,"queued","running");
    const scratch=await createAttemptScratch(attempt.id),name=`synthetic-dag-${String(index).padStart(2,"0")}.json`,bytes=Buffer.from(JSON.stringify({syntheticNode:index,nativeExecution:false}));
    await fs.writeFile(path.join(scratch.outputs,name),bytes);
    const output=await store.adoptDerivedArtifact({caseId:spec.caseId,evidenceId:f.source.id,experimentId:spec.id,attemptId:attempt.id,analyzer,parametersSha256:spec.parametersSha256,parents,role:"analysis-report",expected:{sha256:forensicByteHash(bytes),byteLength:bytes.length}},name);
    receipt=await store.sealForensicReceipt({schema:"forensic-receipt/v1",id:attempt.id,caseId:spec.caseId,experimentId:spec.id,attemptId:attempt.id,specSha256:spec.specSha256,inputs:parents,analyzer,environmentSha256:analyzer.environmentSha256,
      execution:{fixture:true,nativeExecution:false},outputs:[output],findings:[],limitations:["Adversarial synthetic lineage metadata; no native execution or scientific qualification."],completion:"complete",sealedAt:createdAt},undefined,{status:"succeeded",details:{fixture:true}});
    nodes.push(output);
  }
  const exported=await exportForensicReceipt(receipt.id,selected(f));
  const adversarial=await rewriteKnownArchive(knownArchivePath(exported),docs=>{
    assert.equal(docs["derivations.json"].length,40);
    assert.equal(docs["lineage-experiments.json"].length,40);
    // A coherently resealed, order-independent DAG must pass all existing
    // authority joins before reaching the known-transformation anchor walk.
    docs["derivations.json"].reverse();docs["lineage-experiments.json"].reverse();docs["artifacts.json"].reverse();
  });
  const checked=spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",adversarial],{encoding:"utf8",timeout:3000});
  assert.equal(checked.error,undefined,checked.error?.message);assert.equal(checked.status,0,checked.stderr);
  assert.equal(JSON.parse(checked.stdout).knownTransformations.declarations[0].offlineVerification,"VERIFIED_PACKAGE_BYTES");
  // Deliberately remove ONLY the new resource guard in a disposable trusted
  // verifier copy. No lineage, case, hash, receipt or sandbox check is changed.
  const source=await fs.readFile("scripts/verify-forensic-bundle.py","utf8"),changes=[
    ["    anchor=set();visiting=set();anchored=set()","    anchor=set();visiting=set()"],
    ["        if artifact['id']in anchored:return\n",""],
    ["        anchored.add(artifact['id'])\n",""],
  ];
  let mutant=source;
  for(const [needle,replacement]of changes){assert.equal(mutant.split(needle).length-1,1,"Mutation probe must find exactly the reviewed guard");mutant=mutant.replace(needle,replacement);}
  const mutationPath=path.join(forensicRoots().scratch,`no-anchor-memo-${randomUUID()}.py`);await fs.writeFile(mutationPath,mutant,{flag:"wx"});
  const unbounded=spawnSync("python3",["-I","-B",mutationPath,adversarial],{encoding:"utf8",timeout:3000});
  assert.equal(unbounded.error?.code,"ETIMEDOUT","Without the memo guard, this shared 40-node DAG must exhaust the bounded verifier child timeout");
  assert.equal(unbounded.status,null);assert.equal(unbounded.signal,"SIGTERM");
});
