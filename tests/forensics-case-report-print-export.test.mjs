import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { canonicalForensicJson, forensicByteHash } from "@/lib/forensics/canonical";
import { createCaseReportExport, createPrintableCaseReportExport, readCaseReportExport } from "@/lib/forensics/case-report-export";
import { renderCaseReportPrint } from "@/lib/forensics/case-report-print-render";
import { getCaseDetail } from "@/lib/forensics/store";
import { forensicRoots } from "@/lib/forensics/storage";
import { caseReportFixture, caseArchivePath, caseArchiveMembers, rewriteCaseArchive } from "./fixtures/case-report-export.mjs";
import { adoptedPhoto } from "./fixtures/photo-preview-adopted.mjs";
import { printVideoFixture } from "./fixtures/case-report-print.mjs";
const verify=(file,pin)=>spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",file,...(pin?["--expected-sha256",pin]:[])],{encoding:"utf8",timeout:30000});
const photoSelection=f=>({schema:"forensic-case-report-selection/v1",caseId:f.caseRecord.id,title:"Governed photo print contract; no native execution",receipts:[{receiptId:f.receipt.id,receiptSha256:f.receipt.receiptSha256,findingIds:[]}],notes:[],knownTransformations:[],includeOriginals:true});
function rerender(docs,members){const report=docs["report.json"],presentation=docs["print-v1.json"],bytes=presentation.visuals.map(v=>({...v,bytes:members.get(v.path).bytes}));members.get("print-v1.html").bytes=Buffer.from(renderCaseReportPrint(report,presentation,bytes));}

test("F14 print v2 adds a separate bounded presentation while the normative v1 creator, readback and offline identities remain exact",async()=>{
  const f=await caseReportFixture();
  const legacy=await createCaseReportExport(f.caseRecord.id,f.selection),legacyMembers=await caseArchiveMembers(caseArchivePath(legacy.record)),legacyBytes=await fs.readFile(caseArchivePath(legacy.record));
  assert.equal(Object.hasOwn(legacy,"archiveSchema"),false);assert.equal(verify(caseArchivePath(legacy.record)).status,0);
  const printed=await createPrintableCaseReportExport(f.caseRecord.id,f.selection),members=await caseArchiveMembers(caseArchivePath(printed.record));
  assert.equal(printed.archiveSchema,"forensic-case-export/v2");assert.equal(printed.printPresentation.visuals.length,0);assert.equal(members.has("print-v1.json"),true);assert.equal(members.has("print-v1.html"),true);
  const checked=verify(caseArchivePath(printed.record),printed.record.sha256);assert.equal(checked.status,0,checked.stderr);assert.equal(JSON.parse(checked.stdout).schema,"forensic-case-export/v2");
  assert.deepEqual(await readCaseReportExport(printed.record.id,f.caseRecord.id),printed);
  assert.deepEqual(await readCaseReportExport(legacy.record.id,f.caseRecord.id),legacy);assert.deepEqual(await fs.readFile(caseArchivePath(legacy.record)),legacyBytes);assert.equal(legacyMembers.has("print-v1.html"),false);
  assert.ok(printed.printHtml.includes("1e-7"));assert.ok(printed.printHtml.includes("fraction: 1.23456789012345"));assert.equal(printed.printHtml.includes("<script>"),false);assert.ok(printed.printHtml.includes("&lt;script&gt;"));
});
test("F14 print photo remains a same-original sibling decode and verifies exact PNG/native/report identities in included and omitted packages",async()=>{
  const f=await adoptedPhoto(),before=getCaseDetail(f.caseRecord.id);
  for(const includeOriginals of [true,false]){
    const result=await createPrintableCaseReportExport(f.caseRecord.id,{...photoSelection(f),includeOriginals}),v=result.printPresentation.visuals[0],members=await caseArchiveMembers(caseArchivePath(result.record));
    assert.equal(v.kind,"PHOTO");assert.equal(v.path,`visuals/${f.byName["frame-000.png"].sha256}.png`);assert.equal(v.ancestry,"SAME_SOURCE_STREAM_ORDINAL_SEPARATE_DECODE");assert.deepEqual(v.nativeDerivation.parents,[f.evidence.original]);assert.deepEqual(v.displayDerivation.parents,[f.evidence.original]);assert.deepEqual(members.get(v.path).bytes,f.blobs["frame-000.png"]);assert.deepEqual(v.timeBase,{numerator:"1",denominator:"25"});
    const checked=verify(caseArchivePath(result.record),result.record.sha256);assert.equal(checked.status,0,checked.stderr);assert.equal(JSON.parse(checked.stdout).printPresentation.visualsVerified,1);assert.deepEqual(await readCaseReportExport(result.record.id,f.caseRecord.id),result);
  }
  const after=getCaseDetail(f.caseRecord.id);for(const key of ["evidence","experiments","attempts","receipts","derivations"])assert.deepEqual(after[key],before[key]);
});
test("F14 print video pair uses the first exact retained adjacent frames and cannot promote display pixels into native measurements",async()=>{
  const f=await printVideoFixture();
  for(const includeOriginals of [true,false]){
    const result=await createPrintableCaseReportExport(f.caseRecord.id,{...f.selection,includeOriginals});assert.equal(result.printPresentation.visuals.length,2);
    for(const [i,v]of result.printPresentation.visuals.entries()){assert.equal(v.kind,"VIDEO_FRAME");assert.equal(v.outputOrdinal,i);assert.deepEqual(v.displayDerivation.parents,[f.byName[`frame-00${i}.raw`]]);assert.equal(v.decoderSha256,f.report.decoder.ffmpegSha256);assert.deepEqual(v.timeBase,f.report.sourceEncoding.timeBase);}
    const checked=verify(caseArchivePath(result.record),result.record.sha256);assert.equal(checked.status,0,checked.stderr);assert.equal(JSON.parse(checked.stdout).printPresentation.visualsVerified,2);assert.deepEqual(await readCaseReportExport(result.record.id,f.caseRecord.id),result);
  }
});
test("F14 print rejects coherently rehashed photo PTS, observed clock and decoder substitutions against the actual sealed report",async()=>{
  const f=await adoptedPhoto(),result=await createPrintableCaseReportExport(f.caseRecord.id,photoSelection(f));
  for(const change of [
    (v,frame)=>{frame.pts="123";frame.presentationTime.numerator="123";},
    (v,frame)=>{v.timeBase.denominator="50";frame.timeBaseDenominator="50";frame.presentationTime.denominator="50";},
    (v,frame)=>{v.decoderSha256="e".repeat(64);frame.decoderBuild=v.decoderSha256;},
  ]){
    const file=await rewriteCaseArchive(caseArchivePath(result.record),(docs,members)=>{const v=docs["print-v1.json"].visuals[0],frame=JSON.parse(v.frameMaterialJson);change(v,frame);v.frameMaterialJson=canonicalForensicJson(frame);rerender(docs,members);});
    const checked=verify(file);assert.equal(checked.status,1,checked.stdout);assert.match(checked.stderr,/case print integrity: (visual frame\/timing|photo native layout)/);
  }
});
test("F14 print rejects video frame, clock, decoder and PNG substitutions after presentation and HTML resealing",async()=>{
  const f=await printVideoFixture(),result=await createPrintableCaseReportExport(f.caseRecord.id,f.selection);
  for(const change of [
    (v,frame)=>{frame.rawPts="9999";},
    v=>{v.timeBase.denominator="50";},
    v=>{v.decoderSha256="e".repeat(64);},
  ]){
    const file=await rewriteCaseArchive(caseArchivePath(result.record),(docs,members)=>{const v=docs["print-v1.json"].visuals[0],frame=JSON.parse(v.frameMaterialJson);change(v,frame);v.frameMaterialJson=canonicalForensicJson(frame);rerender(docs,members);});
    const checked=verify(file);assert.equal(checked.status,1,checked.stdout);assert.match(checked.stderr,/case print integrity: (visual frame\/timing|video retained layout)/);
  }
  const changedPNG=await rewriteCaseArchive(caseArchivePath(result.record),(docs,members)=>{members.get(docs["print-v1.json"].visuals[0].path).bytes[40]^=1;});assert.equal(verify(changedPNG).status,1);
});
test("F14 print native-frame join is an effective guard: removing that exact join admits the coherently resealed video PTS attack",async()=>{
  const f=await printVideoFixture(),result=await createPrintableCaseReportExport(f.caseRecord.id,f.selection),file=await rewriteCaseArchive(caseArchivePath(result.record),(docs,members)=>{const v=docs["print-v1.json"].visuals[0],frame=JSON.parse(v.frameMaterialJson);frame.rawPts="9999";v.frameMaterialJson=canonicalForensicJson(frame);rerender(docs,members);});
  const checked=verify(file);assert.equal(checked.status,1);assert.match(checked.stderr,/visual frame\/timing differs/);
  const source=await fs.readFile("scripts/verify-forensic-bundle.py","utf8"),needle="and same(frame,native_report['frames'][index])";assert.equal(source.split(needle).length-1,1);
  const mutant=path.join(forensicRoots().scratch,"print-native-frame-join-removed-"+randomUUID()+".py");await fs.writeFile(mutant,source.replace(needle,""),{flag:"wx"});
  const exposed=spawnSync("python3",["-I","-B",mutant,file],{encoding:"utf8",timeout:30000});assert.equal(exposed.status,0,exposed.stderr);assert.equal(JSON.parse(exposed.stdout).schema,"forensic-case-export/v2");
});
test("F14 print trusted verifier refuses rehashed active HTML, suppressed eligible video coverage and arbitrary outer permissions",async()=>{
  const f=await printVideoFixture(),result=await createPrintableCaseReportExport(f.caseRecord.id,f.selection);
  for(const mutate of [
    (docs,members)=>{members.get("print-v1.html").bytes=Buffer.from("<script>inert controlled attack; never executed</script>");},
    docs=>{docs["print-v1.json"].visuals=[];docs["print-v1.json"].omissions.video="NO_ELIGIBLE_SELECTED_RECEIPT";},
    docs=>{docs["manifest.json"].authority="generic-derived-artifact-access";},
  ]){const file=await rewriteCaseArchive(caseArchivePath(result.record),mutate),checked=verify(file);assert.equal(checked.status,1,checked.stdout);}
});
