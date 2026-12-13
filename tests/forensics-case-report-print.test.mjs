import test from "node:test";
import assert from "node:assert/strict";
import { forensicHash, forensicByteHash, canonicalForensicJson } from "@/lib/forensics/canonical";
import { randomUUID } from "node:crypto";
import * as store from "@/lib/forensics/store";
import { forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";
import { resolveVisualContinuityInputs } from "@/lib/forensics/visual-continuity-inputs";
import { adoptedContinuityParent } from "./fixtures/visual-continuity-adopted.mjs";
import { buildCaseReport } from "@/lib/forensics/case-report-server";
import { renderCaseReport } from "@/lib/forensics/case-report-render";
import { buildCaseReportPrint } from "@/lib/forensics/case-report-print-server";
import { parseCaseReportPrint } from "@/lib/forensics/case-report-print-contracts";
import { renderCaseReportPrint, formatCasePrintJson } from "@/lib/forensics/case-report-print-render";
import { CASE_REPORT_PRINT_LIMITS } from "@/lib/forensics/case-report-print-types";
import { caseReportFixture, FIXED_REPORT_ID, FIXED_REPORT_AT } from "./fixtures/case-report.mjs";
import { adoptedPhoto } from "./fixtures/photo-preview-adopted.mjs";
import { printVideoFixture } from "./fixtures/case-report-print.mjs";

const snapshot = f => buildCaseReport(f.caseRecord.id, f.selection, {id:FIXED_REPORT_ID,createdAt:FIXED_REPORT_AT});
async function photoReport(options={}) {
  const f=await adoptedPhoto(options),selection={schema:"forensic-case-report-selection/v1",caseId:f.caseRecord.id,title:"Synthetic selected photo print contract",receipts:[{receiptId:f.receipt.id,receiptSha256:f.receipt.receiptSha256,findingIds:[]}],notes:[],knownTransformations:[],includeOriginals:true};
  return {...f,selection,report:await buildCaseReport(f.caseRecord.id,selection,{id:FIXED_REPORT_ID,createdAt:FIXED_REPORT_AT})};
}
function resealBytes(records,presentation) { return records.map((record,i)=>({...presentation.visuals[i],bytes:record.bytes})); }

test("print-v1 is a separate deterministic concise presentation and preserves archival v1 bytes and required context",async()=>{
  const f=await caseReportFixture(),report=await snapshot(f),identity=forensicHash(report),archival=renderCaseReport(report),built=await buildCaseReportPrint(report);
  assert.equal(built.html,renderCaseReportPrint(report,built.presentation,built.visuals));
  assert.equal(forensicHash(report),identity);assert.equal(renderCaseReport(report),archival);
  assert.equal(built.presentation.schema,"forensic-case-print/v1");assert.equal(built.presentation.reportSha256,identity);
  assert.equal(built.presentation.omissions.photo,"NO_ELIGIBLE_SELECTED_RECEIPT");assert.equal(built.presentation.omissions.video,"NO_ELIGIBLE_SELECTED_RECEIPT");
  assert.ok(built.html.includes("Recorded selected-count"));assert.ok(built.html.includes("actualCount: 2"));assert.ok(built.html.includes("requestedCount: 3"));assert.ok(built.html.includes("Unit: count"));
  for(const text of ["Capture time UNKNOWN","No physical reference cohort","Unqualified hypothetical cause","Shared origin UNKNOWN","ANALYST_NOTE","DOCUMENTED_DECLARATION"])assert.ok(built.html.includes(text),text);
  assert.ok(built.html.includes("Consolidated exact recorded limitations"));assert.ok(built.html.includes("Immutable identity appendix"));
  assert.ok(built.html.includes(f.receipt.receiptSha256));assert.ok(built.html.includes(f.source.original.sha256));
  assert.ok(built.html.includes("1e-7"));assert.ok(built.html.includes("0.125"));assert.ok(built.html.includes("😀"));
  const receiptSection=built.html.split('<section class="receipt">')[1].split('</section>')[0];assert.ok(receiptSection.includes("Recorded method for this receipt’s findings: owned-report-contract-fixture/v1"));assert.equal((receiptSection.match(/<span class="sub">Method:/g)??[]).length,0,"A uniform sealed method is printed once at its receipt, not repeated per finding");
  assert.ok(!built.html.includes(canonicalForensicJson(report)));assert.ok(!built.html.includes(report.receipts[0].specMaterialJson));assert.ok(!built.html.includes(report.receipts[0].receiptMaterialJson));
  assert.doesNotMatch(built.html,/<script|<iframe|<form|https?:\/\/|<details/i);
});

test("print-v1 numeric formatting preserves exact lexical values, rationals and explicit array remainder",()=>{
  assert.equal(formatCasePrintJson('{"denominator":"8589934592","numerator":"2415853571"}'),"2415853571/8589934592");
  assert.equal(formatCasePrintJson('{"fraction":1e-7,"small":0.125,"flag":true,"absent":null}'),"fraction: 1e-7; small: 0.125; flag: true; absent: not recorded (null)");
  assert.equal(formatCasePrintJson('[0,1,2,3,4,5]'),"0 | 5 additional recorded entries in archival report");
  assert.equal(formatCasePrintJson('[0,1,2,3,4,5]',new Map(),Number.MAX_SAFE_INTEGER),"0 | 1 | 2 | 3 | 4 | 5");
  assert.equal(formatCasePrintJson('"sealed-source"',new Map([["sealed-source","S1 source SHA-256 (reference appendix)"]])) ,"S1 source SHA-256 (reference appendix)");
  assert.throws(()=>formatCasePrintJson('0 true'),/trailing/);
});

test("print-v1 references actual frozen parent JSON request materials instead of expanding sealed execution records, while retaining exact parent and specification pins",async()=>{
  const f=await adoptedContinuityParent(),{parameters}=await resolveVisualContinuityInputs(f.caseRecord.id,[f.receipt.id],{version:"visual-continuity/v1"});
  const analyzer={id:"fixture-continuity-print",version:"1",implementationSha256:"a".repeat(64),environmentSha256:"b".repeat(64)},createdAt=new Date().toISOString();
  const material={schema:"forensic-experiment/v1",id:randomUUID(),caseId:f.caseRecord.id,inputs:[{evidenceId:f.evidence.id,artifact:f.evidence.original,role:"source",ordinal:0}],analyzer,parameters,parametersSha256:forensicHash(parameters),resources:forensicAnalyzerResources("visual-continuity"),createdAt};
  const spec=store.createExperimentSpec({...material,specSha256:forensicHash(material)}),attempt=store.createExperimentAttempt({schema:"forensic-attempt/v1",id:randomUUID(),caseId:spec.caseId,experimentId:spec.id,jobId:randomUUID(),status:"queued",createdAt,updatedAt:createdAt,details:{fixture:true}});store.transitionAttempt(attempt.id,"queued","running");
  const base={unit:null,method:"synthetic parent-presentation control/v1",scope:{scopeLabel:"shared scope sentinel",frameOrdinals:[0,1],assumptions:["Synthetic presentation fixture only; no scientific inference is established."]},supportingEvidence:[f.evidence.id],contradictingEvidence:[],limitations:["Presentation fixture only; no native execution."]};
  const findings=[{...base,id:"sealed-parent-material",kind:"observation",name:"Sealed parent reference",value:parameters.parent.receiptMaterialJson},...['first-required-unknown','second-required-unknown'].map((id,i)=>({...base,id,kind:"unknown",name:id,method:i===0?base.method:"synthetic distinct context method/v1",value:"UNKNOWN — no scientific conclusion is available from this synthetic presentation control."})),{...base,id:"required-inference-array",kind:"inference",name:"Full recorded conditional context",value:['UNKNOWN','context-entry-2','context-entry-3','context-entry-4','context-entry-5','context-entry-6']}];
  const receipt=await store.sealForensicReceipt({schema:"forensic-receipt/v1",id:attempt.id,caseId:spec.caseId,experimentId:spec.id,attemptId:attempt.id,specSha256:spec.specSha256,inputs:[f.evidence.original],analyzer,environmentSha256:analyzer.environmentSha256,execution:{fixture:"source-bound print control; no native execution"},outputs:[],findings,limitations:["Synthetic presentation control, not a continuity execution."],completion:"complete",sealedAt:createdAt},undefined,{status:"succeeded",details:{fixture:true}});
  const selection={schema:"forensic-case-report-selection/v1",caseId:f.caseRecord.id,title:"Frozen-parent print regression",receipts:[{receiptId:receipt.id,receiptSha256:receipt.receiptSha256,findingIds:['sealed-parent-material']}],notes:[],knownTransformations:[],includeOriginals:false},report=await buildCaseReport(f.caseRecord.id,selection,{id:FIXED_REPORT_ID,createdAt:FIXED_REPORT_AT}),before=canonicalForensicJson(report),built=await buildCaseReportPrint(report);
  assert.ok(parameters.parent.receiptMaterialJson.length>1000);assert.ok(built.html.includes("Full original parameters and serialized parent materials"));assert.ok(built.html.includes(f.receipt.id));assert.ok(built.html.includes(f.receipt.receiptSha256));assert.ok(built.html.includes(f.specification.specSha256));assert.ok(built.html.includes(spec.specSha256));
  assert.equal(built.html.includes("executableSha256"),false);assert.equal(built.html.includes("versionOutput"),false);assert.equal(built.html.includes("receiptMaterialJson"),false);assert.ok(built.html.length<18000);assert.equal(canonicalForensicJson(report),before);
  assert.equal(built.html.split("scopeLabel: shared scope sentinel").length-1,1,"One exact shared scope replaces repeated scope copies");for(const name of ['first-required-unknown','second-required-unknown','context-entry-6'])assert.ok(built.html.includes(name));assert.equal(report.receipts[0].receipt.findings[0].value,parameters.parent.receiptMaterialJson);assert.ok(built.html.includes('Scope Q1'));
  assert.ok(built.html.includes("Method: synthetic parent-presentation control/v1"));assert.ok(built.html.includes("Method: synthetic distinct context method/v1"));assert.equal(built.html.includes("Recorded method for this receipt’s findings:"),false,"Mixed sealed methods remain attached to their findings");
  const serialized=parameters.parent.receiptMaterialJson,summary=formatCasePrintJson(JSON.stringify(serialized));assert.ok(summary.includes(forensicByteHash(serialized)));assert.ok(summary.includes(f.receipt.id));assert.ok(summary.includes("Full value retained in archival report"));assert.equal(summary.includes("executableSha256"),false);
  assert.equal(formatCasePrintJson(JSON.stringify(serialized),new Map(),Number.MAX_SAFE_INTEGER),serialized,"Full UNKNOWN/inference values never use selected-value abbreviation");
});

test("print-v1 renders hostile analyst text inert without an original media decoder or executable content",async()=>{
  const hostile='</p><script>alert("x")</script><img src="https://invalid.invalid/x" onerror="bad()">&\'text',f=await caseReportFixture({title:hostile,note:hostile}),built=await buildCaseReportPrint(await snapshot(f));
  assert.ok(built.html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'));assert.ok(built.html.includes("&amp;&#39;text"));
  assert.doesNotMatch(built.html,/<script|<img\s|<iframe|<form|<a\s/i);assert.ok(built.html.includes("default-src 'none'; img-src data:"));
});

test("print-v1 shows actual failure information without inventing measurements or dumping execution JSON",async()=>{
  const f=await caseReportFixture({completion:"failed"}),report=await snapshot(f),built=await buildCaseReportPrint(report);
  assert.ok(built.html.includes("owned-controlled-refusal"));assert.ok(built.html.includes("No measured values available"));
  assert.ok(built.html.includes("No observation or measurement selected"));assert.ok(built.html.includes("failed"));
  assert.ok(!built.html.includes(report.receipts[0].receiptMaterialJson));assert.doesNotMatch(built.html,/Recorded selected-count/);
});

test("print-v1 embeds only a selected governed photo PNG and preserves separate-decode source ancestry",async()=>{
  const f=await photoReport(),built=await buildCaseReportPrint(f.report),v=built.presentation.visuals[0];
  assert.equal(built.visuals.length,1);assert.equal(v.kind,"PHOTO");assert.equal(v.path,`visuals/${f.byName["frame-000.png"].sha256}.png`);
  assert.equal(v.ancestry,"SAME_SOURCE_STREAM_ORDINAL_SEPARATE_DECODE");
  assert.deepEqual(v.nativeDerivation.parents,[f.evidence.original]);assert.deepEqual(v.displayDerivation.parents,[f.evidence.original]);
  assert.equal(v.nativeArtifact.sha256,f.byName["frame-000.raw"].sha256);assert.equal(v.receiptSha256,f.receipt.receiptSha256);
  assert.equal(built.presentation.omissions.photo,"NONE");assert.equal(v.frameMaterialJson,canonicalForensicJson(f.frame));
  assert.ok(built.html.includes('src="data:image/png;base64,'));assert.ok(built.html.includes("separate decodes of the same original"));
  assert.ok(built.html.includes(v.nativeArtifact.sha256));assert.ok(built.html.includes(v.displayArtifact.sha256));
  assert.equal((built.html.match(/<img /g)??[]).length,1);
});

test("print-v1 historical parser refuses wrong receipt, source, PNG, dimensions, path and fabricated photo raw-parent lineage",async()=>{
  const f=await photoReport(),built=await buildCaseReportPrint(f.report);
  const changes=[
    p=>p.reportSha256="f".repeat(64),p=>p.visuals[0].receiptId="00000000-0000-4000-8000-999999999999",
    p=>p.visuals[0].sourceArtifact={...p.visuals[0].nativeArtifact},p=>p.visuals[0].width++,
    p=>p.visuals[0].path="visuals/unbound.png",p=>p.visuals[0].displayDerivation.parents=[p.visuals[0].nativeArtifact],
    p=>p.visuals[0].ancestry="EXACT_RETAINED_NATIVE_FRAME_PARENT",p=>p.visuals[0].outputOrdinal=1,
    p=>p.visuals[0].frameMaterialJson=p.visuals[0].frameMaterialJson+" ",p=>p.omissions.photo="NO_ELIGIBLE_SELECTED_RECEIPT",
  ];
  for(const change of changes){const changed=structuredClone(built.presentation);change(changed);assert.throws(()=>parseCaseReportPrint(changed,f.report,resealBytes(built.visuals,changed)),undefined,change.toString());}
  const bytes=Buffer.from(built.visuals[0].bytes);bytes[bytes.length-1]^=1;
  assert.throws(()=>parseCaseReportPrint(built.presentation,f.report,[{...built.visuals[0],bytes}]),/PNG bytes/);
  assert.throws(()=>parseCaseReportPrint({...built.presentation,arbitraryGrant:true},f.report,built.visuals),/unknown fields/);
});

test("print-v1 does not widen generic artifact permissions and propagates selected eligible-photo integrity failure",async()=>{
  const f=await photoReport({executionChange:e=>e.commands[2].arguments.push("-autorotate")});
  await assert.rejects(buildCaseReportPrint(f.report),error=>error.code==="photo-preview-integrity");
  const unsupported=await photoReport({sourceBytes:Buffer.from("not a JPEG")}),built=await buildCaseReportPrint(unsupported.report);
  assert.equal(built.visuals.length,0);assert.equal(built.presentation.omissions.photo,"NO_ELIGIBLE_SELECTED_RECEIPT");
});

test("print-v1 explicitly omits an oversized governed PNG instead of converting it or silently expanding print bounds",async()=>{
  const f=await photoReport({blobChange:blobs=>{
    // A valid inert ancillary PNG chunk increases file size without replacing
    // display pixels. It is a contract fixture, not a decoder result.
    const data=Buffer.alloc(CASE_REPORT_PRINT_LIMITS.maxPngBytes,65);Buffer.from("fixture\0").copy(data);const type=Buffer.from("tEXt"),body=Buffer.concat([type,data]);let crc=0xffffffff;
    for(const v of body){crc^=v;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
    const chunk=Buffer.alloc(data.length+12);chunk.writeUInt32BE(data.length,0);type.copy(chunk,4);data.copy(chunk,8);chunk.writeUInt32BE((crc^0xffffffff)>>>0,chunk.length-4);
    const png=blobs["frame-000.png"];blobs["frame-000.png"]=Buffer.concat([png.subarray(0,-12),chunk,png.subarray(-12)]);
  }}),built=await buildCaseReportPrint(f.report);
  assert.equal(built.visuals.length,0);assert.equal(built.presentation.omissions.photo,"SELECTED_VISUAL_EXCEEDS_PRINT_BOUND");
  assert.ok(built.html.includes("SELECTED_VISUAL_EXCEEDS_PRINT_BOUND"));
});

test("print-v1 retains the selected video pair identities, native-parent ancestry and source timing without decoding originals",async()=>{
  const f=await printVideoFixture(),report=await snapshot(f),built=await buildCaseReportPrint(report);
  assert.equal(built.visuals.length,2);assert.equal(built.presentation.omissions.video,"NONE");assert.equal(built.presentation.omissions.photo,"NO_ELIGIBLE_SELECTED_RECEIPT");
  for(const [i,v]of built.visuals.entries()){
    assert.equal(v.kind,"VIDEO_FRAME");assert.equal(v.outputOrdinal,i);assert.equal(v.ancestry,"EXACT_RETAINED_NATIVE_FRAME_PARENT");
    assert.deepEqual(v.displayDerivation.parents,[v.nativeArtifact]);assert.deepEqual(v.nativeDerivation.parents,[f.evidence.original]);
    assert.equal(v.frameMaterialJson,canonicalForensicJson(f.report.frames[i]));assert.equal(v.path,`visuals/${f.byName[`preview-00${i}.png`].sha256}.png`);
  }
  assert.ok(built.html.includes("source-relative seconds 1/25"));assert.ok(built.html.includes("capture time UNKNOWN"));
  assert.ok(built.html.includes("Only the selected interval was inspected"));assert.equal((built.html.match(/<img /g)??[]).length,2);
  assert.equal(renderCaseReportPrint(report,built.presentation,built.visuals),built.html);
});

test("print-v1 refuses reordered, nonadjacent or cross-frame video/native substitutions even with coherent metadata records",async()=>{
  const f=await printVideoFixture(),report=await snapshot(f),built=await buildCaseReportPrint(report);
  for(const change of [p=>p.visuals.reverse(),p=>p.visuals[1].outputOrdinal=3,p=>p.visuals[0].displayDerivation.parents=[p.visuals[1].nativeArtifact],p=>p.visuals[0].nativeArtifact=p.visuals[1].nativeArtifact,p=>p.visuals.pop(),p=>p.visuals[0].ancestry="SAME_SOURCE_STREAM_ORDINAL_SEPARATE_DECODE"]){
    const changed=structuredClone(built.presentation);change(changed);assert.throws(()=>parseCaseReportPrint(changed,report,changed.visuals.map((v,i)=>({...v,bytes:built.visuals[i]?.bytes??new Uint8Array()}))));
  }
  const omitted=structuredClone(built.presentation);omitted.visuals=[];omitted.omissions.video="NO_ELIGIBLE_SELECTED_RECEIPT";
  assert.throws(()=>parseCaseReportPrint(omitted,report,[]),/silently omitted/);
});
