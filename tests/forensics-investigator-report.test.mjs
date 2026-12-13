import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { canonicalForensicJson,forensicHash,forensicByteHash } from "@/lib/forensics/canonical";
import { listCaseAudit,getCaseDetail } from "@/lib/forensics/store";
import { forensicRoots } from "@/lib/forensics/storage";
import { readCaseReportExport } from "@/lib/forensics/case-report-export";
import { listCaseReportOptions } from "@/lib/forensics/case-report-server";
import { createInvestigatorReportExport,readInvestigatorReportExport,investigatorReportDto } from "@/lib/forensics/investigator-report-export";
import { parseInvestigatorReportSnapshot,parseInvestigatorReportSelection } from "@/lib/forensics/investigator-report-contracts";
import { listInvestigatorReportOptions,buildInvestigatorReportFigures } from "@/lib/forensics/investigator-report-server";
import { renderInvestigatorAudioSvg } from "@/lib/forensics/investigator-report-render";
import { investigatorReportFixture,investigatorAudioReportFixture,investigatorVideoReportFixture,investigatorVideoWindowReportFixture,investigatorAdverseReportFixture } from "./fixtures/investigator-report.mjs";
import { caseArchiveMembers,rewriteCaseArchive } from "./fixtures/case-report-export.mjs";
import { readAudioNavigation } from "@/lib/forensics/audio-navigation-read-server";
import { readVideoNavigation } from "@/lib/forensics/video-navigation-read-server";
import { assertInvestigatorVideoCoverage } from "@/lib/forensics/investigator-contracts";
import { componentRuntime,renderedNodes,renderedText,renderedButton,clickRendered } from "./component-runtime.mjs";
const archive=id=>path.join(forensicRoots().exports,id+".tar");

test("M3 human finding with no measurement citation reuses an exact real provenance package, creates one export, and preserves old report bytes/readback",async()=>{
 const f=await investigatorReportFixture(),oldBytes=await fs.readFile(archive(f.legacy.record.id)),oldHtml=f.legacy.html,oldDetail=getCaseDetail(f.c.id),before=listCaseAudit(f.c.id),result=await createInvestigatorReportExport(f.c.id,f.selection);
 assert.equal(result.report.findings[0].record.citations.length,0);assert.deepEqual(result.report.receipts[0].roles,["ANCHOR_PROVENANCE"]);assert.equal(result.report.figures[0].kind,"IMAGE_REGION");assert.equal(result.report.figures[0].sha256,f.byName["frame-000.png"].sha256);assert.ok(result.html.includes('x="4" y="5" width="10" height="11"'));assert.ok(result.html.includes("Human observation only. No analyzer measurement is cited as support."));assert.ok(result.html.includes("&lt;script&gt;unsafe&lt;/script&gt;"));assert.equal(result.html.includes("<script>"),false);
 const added=listCaseAudit(f.c.id).filter(x=>!before.some(y=>y.id===x.id));assert.equal(added.length,1);assert.equal(added[0].details.schema,"forensic-investigator-export/v1");assert.deepEqual(added[0].details.reusedExportIds,[f.selection.supportingExports[0].exportId]);
 const detail=getCaseDetail(f.c.id);for(const k of ["evidence","experiments","attempts","receipts","derivations"])assert.deepEqual(detail[k],oldDetail[k]);
 assert.deepEqual(await readInvestigatorReportExport(result.record.id,f.c.id),result);assert.deepEqual(await createInvestigatorReportExport(f.c.id,f.selection),result);assert.equal(listCaseAudit(f.c.id).length,before.length+1);
 assert.deepEqual(await fs.readFile(archive(f.legacy.record.id)),oldBytes);assert.equal((await readCaseReportExport(f.legacy.record.id,f.c.id)).html,oldHtml);assert.equal(listCaseReportOptions(f.c.id).notes.length,0,"structured M3 records are not offered as ordinary legacy notes");
 const verify=spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",archive(result.record.id),"--expected-sha256",result.record.sha256],{encoding:"utf8",timeout:30000});assert.equal(verify.status,0,verify.stderr);assert.equal(JSON.parse(verify.stdout).schema,"forensic-investigator-export/v1");
 const falseNarrative=await rewriteCaseArchive(archive(result.record.id),(docs,members)=>{const html=members.get("report.html");html.bytes=Buffer.from(html.bytes.toString("utf8").replace("Human observation &lt;script&gt;unsafe&lt;/script&gt;","Fabricated unrecorded narrative"));docs["manifest.json"].htmlSha256=forensicByteHash(html.bytes);});const tampered=spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",falseNarrative],{encoding:"utf8",timeout:30000});assert.equal(tampered.status,1,tampered.stdout);assert.match(tampered.stderr,/HTML rendering differs/);

});

test("M3 report refuses substituted source/revision/package, missing provenance and unsupported figure claims before publishing",async()=>{
 const f=await investigatorReportFixture(),before=listCaseAudit(f.c.id);
 for(const mutate of [x=>x.caseId=randomUUID(),x=>x.findings[0].eventSha256="f".repeat(64),x=>x.supportingExports[0].sha256="f".repeat(64),x=>x.supportingExports[0].receiptId=randomUUID(),x=>x.supportingExports=[],x=>x.questions.push(x.questions[0])]){const selection=structuredClone(f.selection);selection.requestId=randomUUID();mutate(selection);await assert.rejects(createInvestigatorReportExport(f.c.id,selection));assert.deepEqual(listCaseAudit(f.c.id),before);}
 const result=await createInvestigatorReportExport(f.c.id,f.selection);for(const mutate of [x=>x.sources[0].original.sha256="f".repeat(64),x=>x.findings[0].record.observation="Substitution",x=>x.figures[0].annotation.rectangle.x=64,x=>x.figures[0].recipe="generic-derived-artifact",x=>x.technicalReport.receipts[0].selectedFindingIds=["invented"]]){const r=structuredClone(result.report);mutate(r);assert.throws(()=>parseInvestigatorReportSnapshot(r));}
 assert.throws(()=>parseInvestigatorReportSelection({...f.selection,automaticAnalyze:true}));
});

test("M3 waveform figure uses retained bins with independent integer display coordinates and exact occupied-sample annotation",()=>{
 const stats=(minQ,maxQ)=>[{channelIndex:0,minQ,maxQ}],envelope={sampleFrames:8,sampleRate:8,channelCount:1,scaleDenominator:"16",binCount:2,bins:[{startSample:0,endSampleExclusive:4,channels:stats("-10","5")},{startSample:4,endSampleExclusive:8,channels:stats("-8","8")}]},anchor={startSample:4,sampleCount:2,sampleRate:8};
 const svg=renderInvestigatorAudioSvg(envelope,anchor);assert.ok(svg.includes('x="600" y="30" width="300"'));assert.ok(svg.includes('d="M0 145V85"'));assert.ok(svg.includes('d="M600 137V73"'));assert.ok(svg.includes("[4, 6) at 8 Hz"));assert.ok(svg.includes("not a new measurement"));assert.equal(svg.includes("<script"),false);
});

test("M3 report public UI selects exact questions/findings/packages and creates no work until explicit report publication",async()=>{
 const f=await investigatorReportFixture(),detail=getCaseDetail(f.c.id),options=listInvestigatorReportOptions(f.c.id),calls=[],reopened=[],previous=globalThis.fetch;let publication;
 globalThis.fetch=async(url,init={})=>{calls.push({url:String(url),init});if(init.method==="POST"){publication=createInvestigatorReportExport(f.c.id,JSON.parse(init.body));return Response.json(investigatorReportDto(await publication),{status:201});}return Response.json({options});};
 const name="@/components/rnd/forensics/investigator-report-workbench",runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:[name]});
 try{const {InvestigatorReportWorkbench}=await runtime.load(name),draw=()=>runtime.render(InvestigatorReportWorkbench,{detail,onViewReceipt:()=>{},onReopenFinding:x=>reopened.push(x)}),flush=async()=>{for(let i=0;i<3;i++){draw();await runtime.flushEffects();}return draw();};let tree=await flush();assert.equal(calls.filter(x=>x.init.method==="POST").length,0);const labelled=label=>{const nodes=renderedNodes(draw(),n=>n.props["aria-label"]===label);assert.equal(nodes.length,1);return nodes[0];};
  labelled(`Report question ${f.question.event.id}`).props.onChange({target:{checked:true}});labelled(`Report finding ${f.finding.event.id}`).props.onChange({target:{checked:true}});labelled(`Supporting package ${f.receipt.id}`).props.onChange({target:{value:f.selection.supportingExports[0].exportId}});tree=draw();const create=renderedButton(tree,"Create investigator report");assert.equal(create.props.disabled,false);await clickRendered(create);await publication;tree=await flush();assert.equal(calls.filter(x=>x.init.method==="POST").length,1);assert.match(renderedText(tree),/Human statements stay separate/);assert.ok(renderedNodes(tree,n=>n.type==="a"&&n.props.href.includes("format=html")).length);const print=renderedNodes(tree,n=>n.type==="a"&&n.props.href.includes("format=print-v1"));assert.equal(print.length,1);assert.ok(print[0].props.href.includes(`exportId=${(await publication).record.id}`));assert.match(renderedText(tree),/creates no report or analysis/);assert.equal(calls.filter(x=>x.init.method==="POST").length,1);await clickRendered(renderedButton(tree,`Return to finding ${f.finding.event.id.slice(0,8)}`));assert.equal(reopened[0].event.id,f.finding.event.id);assert.deepEqual(reopened[0].record.anchor.rectangle,{x:4,y:5,width:10,height:11});
 }finally{runtime.dispose();globalThis.fetch=previous;}
});


test("M3 complete adopted audio report retains exact occupied interval and envelope, reuses its package and verifies offline without new native work",async()=>{
 const f=await investigatorAudioReportFixture(),before=getCaseDetail(f.c.id),audit=listCaseAudit(f.c.id),view=await readAudioNavigation(f.receipt.id,f.c.id),result=await createInvestigatorReportExport(f.c.id,f.selection),figure=result.report.figures[0];
 assert.equal(result.report.figures.length,1);assert.equal(figure.kind,"AUDIO_ENVELOPE");assert.equal(figure.artifact,null);assert.equal(canonicalForensicJson(figure.supportArtifacts),canonicalForensicJson([f.byName["audio-envelope.json"]]));assert.equal(canonicalForensicJson(figure.annotation),canonicalForensicJson(f.finding.record.anchor));const members=await caseArchiveMembers(archive(result.record.id));assert.equal(members.get(figure.path).bytes.toString(),renderInvestigatorAudioSvg(view.envelope,f.finding.record.anchor));assert.ok(result.html.includes("Full envelope coverage does not imply selected native inspection"));assert.ok(result.html.includes("Occupied native sample-frame interval"));assert.deepEqual(await readInvestigatorReportExport(result.record.id,f.c.id),result);
 const after=getCaseDetail(f.c.id);for(const key of ["evidence","experiments","attempts","receipts","derivations"])assert.deepEqual(after[key],before[key]);assert.equal(listCaseAudit(f.c.id).length,audit.length+1);const verified=spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",archive(result.record.id),"--expected-sha256",result.record.sha256],{encoding:"utf8",timeout:30000});assert.equal(verified.status,0,verified.stderr);assert.equal(JSON.parse(verified.stdout).figuresVerified,1);
});

test("an F7.4 native-frames citation becomes retained-f74-png figures that verify offline, and the recipe stays bound to its analyzer",async()=>{
 const f=await investigatorVideoWindowReportFixture(),before=getCaseDetail(f.c.id),result=await createInvestigatorReportExport(f.c.id,f.selection),figures=result.report.figures;
 assert.deepEqual(figures.map(x=>[x.kind,x.recipe,x.receiptId]),[0,1].map(()=>["VIDEO_NATIVE_FRAME","retained-f74-png/v1",f.window.receipt.id]));
 assert.deepEqual(figures.map(x=>x.artifact.id),[f.window.outputByName["preview-000.png"].id,f.window.outputByName["preview-001.png"].id]);
 assert.ok(figures[0].caption.startsWith("Existing F7.4 governed PNG for independently decoded ordinal 0; primary PTS 1000"));assert.ok(figures[1].caption.startsWith("Existing F7.4 governed PNG for independently decoded ordinal 1; primary PTS 1040"));
 assert.deepEqual(await readInvestigatorReportExport(result.record.id,f.c.id),result);
 const verified=spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",archive(result.record.id),"--expected-sha256",result.record.sha256],{encoding:"utf8",timeout:30000});assert.equal(verified.status,0,verified.stderr);assert.equal(JSON.parse(verified.stdout).figuresVerified,2);
 const after=getCaseDetail(f.c.id);for(const key of ["evidence","experiments","attempts","receipts","derivations"])assert.deepEqual(after[key],before[key]);
 for(const mutate of [r=>r.figures[0].recipe="retained-f72-png/v1",r=>r.figures[1].receiptId=f.receipt.id]){const report=structuredClone(result.report);mutate(report);assert.throws(()=>parseInvestigatorReportSnapshot(report));}
});

test("M3 complete adopted video report keeps two explicit adjacent native identities, deduplicates equal PNG bytes, and refuses unsupported frame presentation",async()=>{
 for(const identicalFrames of [false,true]){const f=await investigatorVideoReportFixture({identicalFrames}),before=getCaseDetail(f.c.id),result=await createInvestigatorReportExport(f.c.id,f.selection),figures=result.report.figures;assert.equal(figures.length,2);assert.deepEqual(figures.map(x=>x.kind),["VIDEO_NATIVE_FRAME","VIDEO_NATIVE_FRAME"]);assert.notEqual(figures[0].artifact.id,figures[1].artifact.id);assert.equal(figures[0].sha256===figures[1].sha256,identicalFrames);assert.deepEqual(figures.map(x=>x.artifact),[f.inspection.byName["preview-000.png"],f.inspection.byName["preview-001.png"]]);assert.ok(figures[0].caption.includes("ordinal 0;"));assert.ok(figures[1].caption.includes("ordinal 1;"));const members=await caseArchiveMembers(archive(result.record.id));assert.equal([...members.keys()].filter(x=>x.startsWith("figures/")).length,identicalFrames?1:2);assert.deepEqual(await readInvestigatorReportExport(result.record.id,f.c.id),result);const verified=spawnSync("python3",["-I","-B","scripts/verify-forensic-bundle.py",archive(result.record.id),"--expected-sha256",result.record.sha256],{encoding:"utf8",timeout:30000});assert.equal(verified.status,0,verified.stderr);assert.equal(JSON.parse(verified.stdout).figuresVerified,2);const after=getCaseDetail(f.c.id);for(const key of ["evidence","experiments","attempts","receipts","derivations"])assert.deepEqual(after[key],before[key]);
  const outside=structuredClone(f.finding);outside.record.anchor.start={numerator:"1",denominator:"20"};outside.record.anchor.startIndexOrdinal=null;outside.record.citations[0].coverage={kind:"recorded-scope"};const unavailable=await buildInvestigatorReportFigures(f.c.id,[outside]);assert.equal(unavailable.figures.length,0);assert.equal(unavailable.unavailable.length,1);assert.match(unavailable.unavailable[0].reason,/No explicitly cited retained F7.2 or F7.4 PNG/);
  for(const mutate of [r=>r.figures.push(r.figures[0]),r=>r.figures[1].artifact=r.figures[0].artifact,r=>r.findings[0].record.citations[0].coverage={kind:"recorded-scope"}]){const report=structuredClone(result.report);mutate(report);assert.throws(()=>parseInvestigatorReportSnapshot(report));}
  const nav=await readVideoNavigation(f.receipt.id,f.c.id),duplicateIndex=structuredClone(nav.sourceIndex);duplicateIndex.frames.push({...duplicateIndex.frames[0]});assert.throws(()=>assertInvestigatorVideoCoverage(f.finding.record.anchor,f.inspection.report,{report:nav.report,sourceIndex:duplicateIndex},[0,1],false),/ambiguous/);
 }
});

test("M3 report picker keeps superseded revisions in a labelled historical group and discloses an explicit historical selection",async()=>{
 const f=await investigatorAdverseReportFixture(),detail=getCaseDetail(f.c.id),options=listInvestigatorReportOptions(f.c.id),calls=[],previous=globalThis.fetch;
 globalThis.fetch=async(url,init={})=>{calls.push({url:String(url),init});assert.equal(init.method??"GET","GET");return Response.json({options});};
 const name="@/components/rnd/forensics/investigator-report-workbench",runtime=await componentRuntime({mountEffects:true,memoizeHooks:true,clientModules:[name]});
 try{const {InvestigatorReportWorkbench}=await runtime.load(name),draw=()=>runtime.render(InvestigatorReportWorkbench,{detail,onViewReceipt:()=>{},onReopenFinding:()=>{}});for(let i=0;i<3;i++){draw();await runtime.flushEffects();}
  const label=(tree,id)=>renderedNodes(tree,n=>n.type==="label"&&renderedNodes(n,c=>c.props["aria-label"]===`Report finding ${id}`).length===1);
  const historical=renderedNodes(draw(),n=>n.type==="details"&&renderedText(n).includes("Historical finding revisions"));
  assert.equal(historical.length,1,"superseded finding revisions are grouped");
  assert.equal(label(historical[0],f.f1.event.id).length,1,"the superseded revision is offered only inside the historical group");
  assert.match(renderedText(label(historical[0],f.f1.event.id)[0]).replace(/\s+/g," ").trim(),/^Historical · superseded by [0-9a-f]{8} — Original wording/);
  assert.equal(label(historical[0],f.f1b.event.id).length,0,"the current correction is not historical");
  assert.equal(label(draw(),f.f1b.event.id).length,1);
  const box=renderedNodes(draw(),n=>n.props["aria-label"]===`Report finding ${f.f1.event.id}`)[0];assert.equal(box.props.checked,false,"nothing historical is preselected");
  box.props.onChange({target:{checked:true}});
  assert.match(renderedText(draw()),/Historical revision selected: the report labels it superseded and shows its current correction/);
  assert.equal(calls.filter(x=>x.init.method&&x.init.method!=="GET").length,0);
 }finally{runtime.dispose();globalThis.fetch=previous;}
});
