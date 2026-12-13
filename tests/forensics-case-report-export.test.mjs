import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { constants, promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { canonicalForensicJson, forensicByteHash, forensicHash } from "@/lib/forensics/canonical";
import { createCaseReportExport, readCaseReportExport } from "@/lib/forensics/case-report-export";
import { exportForensicReceipt, getForensicExport } from "@/lib/forensics/export";
import { escapeCaseReportText, renderCaseReport } from "@/lib/forensics/case-report-render";
import { getForensicReceipt, listCaseAudit, listCaseDerivations, appendForensicAudit } from "@/lib/forensics/store";
import { forensicRoots } from "@/lib/forensics/storage";
import { caseReportFixture, caseArchivePath, caseArchiveMembers, rewriteCaseArchive } from "./fixtures/case-report-export.mjs";
const verify=(file,expected)=>spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",file,...(expected?["--expected-sha256",expected]:[])],{encoding:"utf8",timeout:30000});

test("F14 selected case exports verify both original modes with exact native numeric/Unicode literals, failed records and scoped coverage",async()=>{
  const f=await caseReportFixture(),old=canonicalForensicJson(getForensicReceipt(f.observed.receipt.id)),parents=listCaseDerivations(f.caseRecord.id);
  for(const includeOriginals of [true,false]){
    const result=await createCaseReportExport(f.caseRecord.id,{...f.selection,includeOriginals}),verified=verify(caseArchivePath(result.record),result.record.sha256);assert.equal(verified.status,0,verified.stderr);const evidence=JSON.parse(verified.stdout);
    assert.equal(evidence.schema,"forensic-case-export/v1");assert.equal(evidence.statusScope,"EXPORTED_CONTEXT_ONLY");assert.equal(evidence.nestedReceipts.length,2);assert.equal(evidence.nestedReceipts[0].originalsOmitted.length,includeOriginals?0:3);
    assert.deepEqual(result.report.receipts[0].contextFindingIds,["retained-unknown"]);assert.equal(result.report.receipts[1].receipt.completion,"failed");assert.deepEqual(result.report.receipts[1].selectedFindingIds,[]);assert.equal(result.report.receipts[0].coverage.independentlyVerifiedWholeSourceCoverage,"UNKNOWN");
    assert.ok(result.html.includes("&lt;script&gt;"));assert.equal(result.html.includes("<script>"),false);assert.ok(result.html.includes("0.000001"));assert.ok(result.html.includes("100000000000000000000"));
    const read=await readCaseReportExport(result.record.id,f.caseRecord.id);assert.deepEqual(read,result);assert.equal(read.reportSha256,forensicHash(result.report));
  }
  assert.equal(canonicalForensicJson(getForensicReceipt(f.observed.receipt.id)),old);assert.deepEqual(listCaseDerivations(f.caseRecord.id),parents);
});
test("F14 outer publication preserves genuine nested export audit records and creates no scientific receipt or derivation",async()=>{
  const f=await caseReportFixture(),before=listCaseAudit(f.caseRecord.id),result=await createCaseReportExport(f.caseRecord.id,f.selection),added=listCaseAudit(f.caseRecord.id).filter(row=>!before.some(old=>old.id===row.id));
  assert.equal(added.length,3);assert.ok(added.every(row=>row.kind==="export-created"));assert.equal(added.filter(row=>row.details.schema==="forensic-case-export/v1").length,1);assert.deepEqual(added.find(row=>row.details.schema).details.nestedExportIds,result.nestedExports.map(row=>row.exportId));assert.equal(listCaseDerivations(f.caseRecord.id).length,0);
  appendForensicAudit({id:randomUUID(),caseId:f.caseRecord.id,kind:"supersession",actor:"local-analyst",at:new Date().toISOString(),subjectId:f.note.id,details:{note:"Later immutable correction; the old report retains its exported context.",supersedes:f.note.id}});
  const reopened=await readCaseReportExport(result.record.id,f.caseRecord.id);assert.deepEqual(reopened.report,result.report);assert.equal(reopened.report.notes[0].status,"CURRENT");assert.equal(reopened.report.statusScope,"EXPORTED_CONTEXT_ONLY");
});
test("F14 bounded metadata preflight refuses before creating any expensive nested export",async(t)=>{
  const f=await caseReportFixture(),before=listCaseAudit(f.caseRecord.id),original=fs.stat.bind(fs);
  const patch=t.mock.method(fs,"stat",async(file,...rest)=>String(file).endsWith("scripts/verify-forensic-bundle.py")?{size:512*1024**2}:original(file,...rest));
  await assert.rejects(createCaseReportExport(f.caseRecord.id,f.selection),/before export generation/);patch.mock.restore();assert.deepEqual(listCaseAudit(f.caseRecord.id),before);
});
test("F14 a correction after outer bytes are written removes only the unpublished outer file and retains both genuine nested exports",async(t)=>{
  const f=await caseReportFixture(),before=listCaseAudit(f.caseRecord.id),realOpen=fs.open.bind(fs);let outerFile=null,injected=false;
  const patch=t.mock.method(fs,"open",async(file,flags,...rest)=>{
    const handle=await realOpen(file,flags,...rest),added=listCaseAudit(f.caseRecord.id).filter(row=>!before.some(old=>old.id===row.id)&&row.kind==="export-created");
    if(String(file).endsWith(".tar")&&typeof flags==="number"&&(flags&constants.O_CREAT)!==0&&added.length===2){
      outerFile=String(file);const close=handle.close.bind(handle);
      t.mock.method(handle,"close",async()=>{await close();if(!injected){injected=true;appendForensicAudit({id:randomUUID(),caseId:f.caseRecord.id,kind:"supersession",actor:"local-analyst",at:new Date().toISOString(),subjectId:f.note.id,details:{note:"Controlled concurrent correction after outer write, before publication.",supersedes:f.note.id}});}});
    }
    return handle;
  });
  await assert.rejects(createCaseReportExport(f.caseRecord.id,f.selection),/context changed before outer publication|correction context changed before publication/);patch.mock.restore();assert.equal(injected,true);assert.ok(outerFile);
  await assert.rejects(fs.stat(outerFile),error=>error.code==="ENOENT");assert.equal(getForensicExport(path.basename(outerFile,".tar")),null);
  const exports=listCaseAudit(f.caseRecord.id).filter(row=>!before.some(old=>old.id===row.id)&&row.kind==="export-created");assert.equal(exports.length,2);assert.ok(exports.every(row=>row.details.schema===undefined));
  for(const row of exports){const record=getForensicExport(row.subjectId);assert.ok(record);assert.ok((await fs.stat(caseArchivePath(record))).isFile());}
  assert.equal(getForensicReceipt(f.observed.receipt.id).receiptSha256,f.observed.receipt.receiptSha256);
});
test("F14 coherent outer resealing cannot substitute exact receipts, selected findings, UNKNOWN context, coverage, source identities or HTML",async()=>{
  const f=await caseReportFixture(),result=await createCaseReportExport(f.caseRecord.id,f.selection);
  for(const mutate of [
    d=>{d["report.json"].receipts[0].receipt.findings[0].value.fraction=99;},
    d=>{d["report.json"].receipts[0].contextFindingIds=[];},
    d=>{d["report.json"].receipts[0].coverage.independentlyVerifiedWholeSourceCoverage="VERIFIED";},
    d=>{d["report.json"].sources[0].evidence.original.sha256="0".repeat(64);},
    d=>{d["report.json"].knownTransformations[0].declaration.inferences.sharedOrigin="PROVEN";},
    d=>{d["report.json"].selection.receipts[0].findingIds=["foreign-finding"];d["report.json"].selectionSha256=forensicHash(d["report.json"].selection);d["manifest.json"].selectionSha256=d["report.json"].selectionSha256;},
    (d,m)=>{m.get("report.html").bytes=Buffer.from("<script>coherently rehashed hostile HTML</script>");},
  ]){const file=await rewriteCaseArchive(caseArchivePath(result.record),mutate),checked=verify(file);assert.equal(checked.status,1,checked.stdout);assert.match(checked.stderr,/case report integrity/);}
});
test("F14 note corrections retain exact exported context and coherent status/history substitutions are refused",async()=>{
  const f=await caseReportFixture(),correction=appendForensicAudit({id:randomUUID(),caseId:f.caseRecord.id,kind:"supersession",actor:"local-analyst",at:f.note.at,subjectId:f.note.id,details:{note:"Same-millisecond retained correction; not a measurement.",supersedes:f.note.id}}),result=await createCaseReportExport(f.caseRecord.id,f.selection);
  assert.equal(result.report.notes[0].status,"SUPERSEDED");assert.deepEqual(result.report.notes[0].supersededBy,[correction.id]);assert.equal(verify(caseArchivePath(result.record)).status,0);
  for(const mutate of [d=>{d["report.json"].relatedAudit=[];},d=>{d["report.json"].notes[0].eventSha256="0".repeat(64);},d=>{d["report.json"].notes[0].status="CURRENT";}]){
    const file=await rewriteCaseArchive(caseArchivePath(result.record),mutate),checked=verify(file);assert.equal(checked.status,1,checked.stdout);assert.match(checked.stderr,/case report integrity/);
  }
});
test("F14 readback refuses foreign-case and ordinary receipt archives while historical receipt verifier behavior remains unchanged",async()=>{
  const f=await caseReportFixture(),result=await createCaseReportExport(f.caseRecord.id,f.selection);await assert.rejects(readCaseReportExport(result.record.id,randomUUID()));
  const old=await exportForensicReceipt(f.observed.receipt.id,{includeOriginals:false});await assert.rejects(readCaseReportExport(old.id,f.caseRecord.id));const verified=verify(caseArchivePath(old),old.sha256);assert.equal(verified.status,0,verified.stderr);assert.equal(Object.hasOwn(JSON.parse(verified.stdout),"schema"),false);
});
test("F14 nested wrapper refuses trailing bytes, unsupported headers and case-report recursion without extraction",async()=>{
  const f=await caseReportFixture(),result=await createCaseReportExport(f.caseRecord.id,f.selection);
  for(const mutate of [
    (d,m)=>{const nested=d["manifest.json"].nestedExports[0],row=m.get(nested.path);row.bytes=Buffer.concat([row.bytes,Buffer.alloc(512)]);nested.byteLength=row.bytes.length;nested.sha256=forensicByteHash(row.bytes);},
    (d,m)=>{const nested=d["manifest.json"].nestedExports[0],row=m.get(nested.path);row.bytes[156]=120;nested.sha256=forensicByteHash(row.bytes);},
    async(d,m)=>{const nested=d["manifest.json"].nestedExports[0],row=m.get(nested.path);row.bytes=await fs.readFile(caseArchivePath(result.record));nested.byteLength=row.bytes.length;nested.sha256=forensicByteHash(row.bytes);},
  ]){const file=await rewriteCaseArchive(caseArchivePath(result.record),mutate),checked=verify(file);assert.equal(checked.status,1,checked.stdout);}
  const members=await caseArchiveMembers(caseArchivePath(result.record));assert.ok(members.has("report.html"));assert.equal(renderCaseReport(result.report),result.html);
});
test("F14 fixed-HTML guard rejects coherently resealed active markup and removing only that guard admits the same attack",async()=>{
  const f=await caseReportFixture(),result=await createCaseReportExport(f.caseRecord.id,f.selection),file=await rewriteCaseArchive(caseArchivePath(result.record),(d,m)=>{m.get("report.html").bytes=Buffer.from("<script>this inert attack string is never executed</script>");});
  const protectedResult=verify(file);assert.equal(protectedResult.status,1);assert.match(protectedResult.stderr,/fixed escaped HTML differs/);
  const source=await fs.readFile("scripts/verify-forensic-bundle.py","utf8"),needle="len(html)<=8388608 and html==render_case_report(report,report_raw)";assert.equal(source.split(needle).length-1,1,"Mutation probe must reach exactly the reviewed HTML binding guard");
  const mutant=path.join(forensicRoots().scratch,"case-html-binding-removed-"+randomUUID()+".py");await fs.writeFile(mutant,source.replace(needle,"len(html)<=8388608"),{flag:"wx"});
  const exposed=spawnSync("python3",["-I","-B",mutant,file],{encoding:"utf8",timeout:30000});assert.equal(exposed.status,0,exposed.stderr);assert.equal(JSON.parse(exposed.stdout).status,"verified");
});
test("F14 outer JSON joins distinguish native numeric samples from booleans after coherent report/provenance resealing",async()=>{
  const f=await caseReportFixture({integerControl:true}),result=await createCaseReportExport(f.caseRecord.id,f.selection);
  const file=await rewriteCaseArchive(caseArchivePath(result.record),(docs,members)=>{
    const report=docs["report.json"],oldWire=canonicalForensicJson(report),snapshot=report.receipts[0],finding=snapshot.receipt.findings[0];
    assert.equal(finding.value.integerControl,1);assert.equal(typeof finding.value.integerControl,"number");
    const sealedLiteral=snapshot.receiptMaterialJson,findingLiteral=snapshot.findingMaterials[0].valueJson;
    finding.value.integerControl=true;assert.equal(typeof finding.value.integerControl,"boolean");
    assert.equal(snapshot.receiptMaterialJson,sealedLiteral);assert.equal(snapshot.findingMaterials[0].valueJson,findingLiteral);
    // A package author can regenerate the raw provenance pre without invoking
    // the trusted TS parser. Keep all native literals, nested bytes and seals.
    const html=members.get("report.html").bytes.toString("utf8"),oldEscaped=escapeCaseReportText(oldWire);assert.equal(html.split(oldEscaped).length-1,1);
    members.get("report.html").bytes=Buffer.from(html.replace(oldEscaped,escapeCaseReportText(canonicalForensicJson(report))));
  });
  const protectedResult=verify(file);assert.equal(protectedResult.status,1,protectedResult.stdout);assert.match(protectedResult.stderr,/case report integrity: retained receipt\/spec snapshot substituted/);
  const source=await fs.readFile("scripts/verify-forensic-bundle.py","utf8"),start=source.indexOf("def case_json_equal(left, right, depth=0):"),end=source.indexOf("\ndef case_json_children(raw):",start);
  assert.ok(start>=0&&end>start,"Mutation probe must isolate only the new outer JSON equality helper");
  const mutant=path.join(forensicRoots().scratch,"case-python-coercive-equality-"+randomUUID()+".py");await fs.writeFile(mutant,source.slice(0,start)+"def case_json_equal(left, right, depth=0):\n    return left == right\n\n"+source.slice(end),{flag:"wx"});
  const exposed=spawnSync("python3",["-I","-B",mutant,file],{encoding:"utf8",timeout:30000});assert.equal(exposed.status,0,exposed.stderr);assert.equal(JSON.parse(exposed.stdout).status,"verified");
});
