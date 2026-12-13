import "server-only";
import { forensicByteHash, forensicHash } from "./canonical";
import { getEvidence, getExperimentSpec, getForensicCase, getForensicReceipt, listCaseAudit, readCaseAcquisitions } from "./store";
import { getForensicExport } from "./export";
import { readArtifactBytes } from "./storage";
import { readCaseInvestigation, readInvestigatorRevision } from "./investigator-server";
import { investigatorRevisionRef, assertInvestigatorVideoCoverage, nativeVideoCoverage } from "./investigator-contracts";
import { readPhotoPreview } from "./photo-preview-read-server";
import { readVideoInspection } from "./video-inspection-read-server";
import { readVideoWindowInspection } from "./video-window-read-server";
import { readVideoNavigation } from "./video-navigation-read-server";
import { readAudioNavigation } from "./audio-navigation-read-server";
import { buildCaseReport } from "./case-report-server";
import { renderInvestigatorAudioSvg } from "./investigator-report-render";
import { investigatorReportInvalid as bad, parseInvestigatorReportSelection, parseInvestigatorReportSnapshot, sameInvestigatorReport as same } from "./investigator-report-contracts";
import { INVESTIGATOR_REPORT_SCHEMA, INVESTIGATOR_REPORT_LIMITATIONS, INVESTIGATOR_REPORT_LIMITS as L, type InvestigatorReportFigure, type InvestigatorReportOptions, type InvestigatorReportReceipt, type InvestigatorReportSelection, type InvestigatorReportSnapshot } from "./investigator-report-types";
import type { ArtifactRef } from "./contracts";
import type { InvestigatorFinding, InvestigatorQuestion, InvestigatorRecordView, InvestigatorRevisionRef } from "./investigator-types";
export function listInvestigatorReportOptions(caseId:string):InvestigatorReportOptions {
 const investigation=readCaseInvestigation(caseId),audit=listCaseAudit(caseId).filter(e=>e.kind==="export-created"&&e.details.schema===undefined&&e.details.reportId===undefined);
 if(audit.length>256)return bad("Existing receipt-package options exceed256; nothing was truncated.",413);
 const supportingExports=audit.map(e=>getForensicExport(e.subjectId)).filter((x):x is NonNullable<typeof x>=>x!==null&&x.caseId===caseId).map(x=>{const receipt=getForensicReceipt(x.receiptId);if(!receipt||receipt.caseId!==caseId)return bad("Existing export lost its exact sealed receipt.");return {exportId:x.id,receiptId:x.receiptId,receiptSha256:receipt.receiptSha256,sha256:x.sha256,byteLength:x.byteLength,includeOriginals:x.includeOriginals};});
 return {caseId,investigation,supportingExports};
}
function collect(caseId:string,selection:InvestigatorReportSelection){
 const investigation=readCaseInvestigation(caseId),all=[...investigation.questions,...investigation.findings];
 const exact=(ref:InvestigatorRevisionRef)=>{const v=all.find(x=>x.event.id===ref.eventId);if(!v||!same(investigatorRevisionRef(v),ref))return bad("Selected analyst revision is missing or substituted.");return v;};
 const findings=selection.findings.map(exact);if(findings.some(x=>x.record.kind!=="finding"))return bad("Select finding revisions as findings.");
 const refs=[...selection.questions];for(const f of findings){const record=f.record;if(record.kind!=="finding")return bad("Wrong finding kind.");if(!refs.some(x=>same(x,record.question)))refs.push(record.question);}
 const questions=refs.map(exact);if(questions.some(x=>x.record.kind!=="question"))return bad("Finding-linked question revision differs.");
 const entities=new Set([...questions,...findings].map(x=>x.record.entityId)),chosen=new Set([...questions,...findings].map(x=>x.event.id)),context=all.filter(x=>entities.has(x.record.entityId)&&!chosen.has(x.event.id));
 if(questions.length+findings.length+context.length>L.maxContext)return bad("Selected complete correction history exceeds64 events.",413);
 return {questions:questions as InvestigatorRecordView<InvestigatorQuestion>[],findings:findings as InvestigatorRecordView<InvestigatorFinding>[],context};
}
export function assertInvestigatorReportCurrent(report:InvestigatorReportSnapshot):void {
 const c=getForensicCase(report.case.id);if(!c||c.status!=="open"||!same(c,report.case))return bad("Case changed before report publication.");const selected=collect(c.id,report.selection);
 if(!same(selected.questions,report.questions)||!same(selected.findings,report.findings)||!same(selected.context,report.context)||report.sources.some(s=>!same(getEvidence(s.id),s)))return bad("Selected analyst revisions/source or correction context changed before publication.");
 for(const r of report.receipts)if(!same(getForensicReceipt(r.receipt.id),r.receipt)||!same(getExperimentSpec(r.specification.id),r.specification))return bad("Selected immutable receipt/specification changed.");
}
export interface InvestigatorReportFigureBytes {figure:InvestigatorReportFigure;bytes:Buffer}
export async function buildInvestigatorReportFigures(caseId:string,findings:readonly InvestigatorRecordView<InvestigatorFinding>[]):Promise<{figures:InvestigatorReportFigureBytes[];unavailable:InvestigatorReportSnapshot["figureUnavailable"]}> {
 const figures:InvestigatorReportFigureBytes[]=[],unavailable:InvestigatorReportSnapshot["figureUnavailable"]=[];
 const add=(view:InvestigatorRecordView<InvestigatorFinding>,f:Omit<InvestigatorReportFigure,"findingEventId"|"path"|"sha256"|"byteLength"|"annotation">,bytes:Buffer)=>{if(bytes.length>L.maxPngBytes)return bad("A retained figure exceeds the explicit64MiB limit; it was not omitted.",413);const sha=forensicByteHash(bytes);figures.push({figure:{...f,findingEventId:view.event.id,path:`figures/${sha}.${f.mime==="image/png"?"png":"svg"}`,sha256:sha,byteLength:bytes.length,annotation:view.record.anchor},bytes});};
 for(const view of findings){const f=view.record,a=f.anchor;if(!a){unavailable.push({findingEventId:view.event.id,reason:"Source-level human observation: no media anchor or governed visual was selected."});continue;}
  if(a.kind==="image-region"){
   const photo=await readPhotoPreview(a.receipt.receiptId,caseId);if(photo.receipt.receiptSha256!==a.receipt.receiptSha256||photo.evidence.id!==f.source.evidenceId||!same(photo.evidence.original,f.source.artifact)||!same(photo.nativeArtifact,a.nativeArtifact)||!same(photo.preview.artifact,a.displayArtifact)||photo.frame.width!==a.nativeWidth||photo.frame.height!==a.nativeHeight)return bad("Image annotation lost its exact governed/native reference.");
   add(view,{kind:"IMAGE_REGION",mime:"image/png",receiptId:photo.receipt.id,receiptSha256:photo.receipt.receiptSha256,artifact:a.displayArtifact,supportArtifacts:[a.nativeArtifact],recipe:"retained-png-native-rectangle-overlay/v1",width:a.nativeWidth,height:a.nativeHeight,caption:`Exact retained governed PNG in stored native-raster orientation, ${a.nativeWidth}×${a.nativeHeight}. Orange rectangle is the analyst's native-coordinate annotation; no crop, resampling or new pixel measurement. EXIF display rotation is not applied in this report.`},await readArtifactBytes(a.displayArtifact,L.maxPngBytes));continue;
  }
  if(a.kind==="audio-interval"){
   const audio=await readAudioNavigation(a.receipt.receiptId,caseId);if(!audio.report||!audio.envelope||!audio.whole||audio.receipt.receiptSha256!==a.receipt.receiptSha256||audio.evidence.id!==f.source.evidenceId||!same(audio.whole.artifact,a.waveArtifact)||audio.report.native.sampleRate!==a.sampleRate||audio.report.policy.streamIndex!==a.streamIndex||a.startSample+a.sampleCount>audio.report.coverage.decodedSampleFrames)return bad("Audio annotation lost its occupied sample domain.");
   const d=audio.report.artifacts.envelope,artifact=audio.receipt.outputs.find(x=>x.sha256===d.sha256&&x.byteLength===d.byteLength&&x.role==="analysis-report");if(!artifact)return bad("Exact retained envelope artifact unavailable.");
   const bytes=Buffer.from(renderInvestigatorAudioSvg(audio.envelope,a));add(view,{kind:"AUDIO_ENVELOPE",mime:"image/svg+xml",receiptId:audio.receipt.id,receiptSha256:audio.receipt.receiptSha256,artifact:null,supportArtifacts:[artifact],recipe:"retained-audio-envelope-svg/v1",width:1200,height:60+160*audio.report.native.channelCount,caption:`Display-only SVG from the existing ${audio.envelope.binCount} native-order envelope bins (artifact ${artifact.sha256}); annotated occupied interval [${a.startSample}, ${a.startSample+a.sampleCount}) at ${a.sampleRate}Hz. No new audio decoding, measurement or finer waveform interpolation. Full envelope coverage does not imply selected native inspection of this whole recording.`},bytes);continue;
  }
  const navigation=await readVideoNavigation(a.receipt.receiptId,caseId);if(!navigation.report||!navigation.sourceIndex||navigation.receipt.receiptSha256!==a.receipt.receiptSha256||navigation.evidence.id!==f.source.evidenceId)return bad("Video navigation provenance differs.");let retained=false;
  // Only explicitly cited adjacent native ordinals can supply this bounded pair.
  // Other cited frames remain intact in the technical receipt package.
  for(const cite of f.citations){if(cite.coverage.kind!=="native-frames")continue;const receipt=getForensicReceipt(cite.receiptId);if((receipt?.analyzer.id!=="video-inspection"&&receipt?.analyzer.id!=="video-window-inspection")||receipt.completion!=="complete"||receipt.receiptSha256!==cite.receiptSha256)continue;
   // F7.2 and F7.4 previews are the same governed PNG conversion of an exact retained native frame; each keeps its own recipe.
   const late=receipt.analyzer.id==="video-window-inspection",windowView=late?await readVideoWindowInspection(receipt.id,caseId):null,inspection=late?null:await readVideoInspection(receipt.id,caseId);
   const native=windowView?.report?{coverage:nativeVideoCoverage(windowView.report),previews:windowView.previews,recipe:"retained-f74-png/v1" as const,label:"F7.4"}:inspection?.report?{coverage:inspection.report,previews:inspection.previews,recipe:"retained-f72-png/v1" as const,label:"F7.2"}:null;if(!native)continue;
   const selected=native.coverage.frames.filter(frame=>cite.coverage.kind==="native-frames"&&cite.coverage.ordinals.includes(frame.outputOrdinal));let firstOrdinal:number|null=null,count=0;
   for(const frame of selected){if(count===2)break;if(firstOrdinal!==null&&frame.outputOrdinal!==firstOrdinal+1)break;try{assertInvestigatorVideoCoverage(a,native.coverage,{report:navigation.report,sourceIndex:navigation.sourceIndex},[frame.outputOrdinal],false);}catch{continue;}
    const preview=native.previews.find(x=>x.outputOrdinal===frame.outputOrdinal);if(!preview)continue;
    add(view,{kind:"VIDEO_NATIVE_FRAME",mime:"image/png",receiptId:receipt.id,receiptSha256:receipt.receiptSha256,artifact:preview.artifact,supportArtifacts:[],recipe:native.recipe,width:preview.width,height:preview.height,caption:`Existing ${native.label} governed PNG for independently decoded ordinal ${frame.outputOrdinal}; primary PTS ${frame.rawPts}, source-relative time ${frame.sourceRelativeTime!.numerator}/${frame.sourceRelativeTime!.denominator}s. Unique primary-PTS correspondence places this frame within the analyst's display-relative interval. The annotation is not a new video measurement; provisional navigation rows remain distinct.`},await readArtifactBytes(preview.artifact,L.maxPngBytes));if(firstOrdinal===null)firstOrdinal=frame.outputOrdinal;count++;retained=true;
   }if(retained)break;
  }
  if(!retained)unavailable.push({findingEventId:view.event.id,reason:"No explicitly cited retained F7.2 or F7.4 PNG has an unambiguous primary-PTS association inside this display-relative interval. No video frame was decoded or manufactured for the report."});
 }
 if(figures.reduce((n,x)=>n+x.bytes.length,0)>L.maxFigureBytes)return bad("Retained report figures exceed128MiB; nothing was silently dropped.",413);return {figures,unavailable};
}
export async function buildInvestigatorReport(caseId:string,input:unknown,identity:{id:string;createdAt:string}):Promise<{report:InvestigatorReportSnapshot;figures:InvestigatorReportFigureBytes[]}> {
 const selection=parseInvestigatorReportSelection(input);if(caseId!==selection.caseId||identity.id!==selection.requestId)return bad("Request/route/report identities differ.");const c=getForensicCase(caseId);if(!c||c.status!=="open")return bad("Create reports only in an open existing case.");const chosen=collect(caseId,selection);
 for(const row of [...chosen.questions,...chosen.findings])await readInvestigatorRevision(caseId,row.event.id,row.eventSha256);
 const sources=new Map<string,NonNullable<ReturnType<typeof getEvidence>>>();for(const row of [...chosen.questions,...chosen.findings])for(const source of row.record.kind==="question"?row.record.evidence:[row.record.source]){const e=getEvidence(source.evidenceId),acquisition=readCaseAcquisitions(caseId).find(x=>x.id===source.evidenceId);if(!e||e.caseId!==caseId||!same(e.original,source.artifact)||!acquisition?.complete||acquisition.state!=="available"||acquisition.error!==null||!same(acquisition.identity,{sha256:e.original.sha256,byteLength:e.original.byteLength}))return bad("Selected original lacks its exact completed acquisition.");sources.set(e.id,e);}
 const receipts=new Map<string,InvestigatorReportReceipt>(),ids=new Map<string,string[]>();const include=(id:string,sha:string,role:InvestigatorReportReceipt["roles"][number],findingIds:readonly string[])=>{const r=getForensicReceipt(id),s=r&&getExperimentSpec(r.experimentId);if(!r||!s||r.caseId!==caseId||r.receiptSha256!==sha||r.specSha256!==s.specSha256)return bad("Actual anchor/citation receipt or specification differs.");const old=receipts.get(id)??{receipt:r,specification:s,roles:[]};if(!old.roles.includes(role))old.roles.push(role);receipts.set(id,old);const chosenIds=ids.get(id)??[];for(const value of findingIds)if(!chosenIds.includes(value))chosenIds.push(value);ids.set(id,chosenIds);};
 for(const f of chosen.findings){if(f.record.anchor)include(f.record.anchor.receipt.receiptId,f.record.anchor.receipt.receiptSha256,"ANCHOR_PROVENANCE",[]);for(const cite of f.record.citations)include(cite.receiptId,cite.receiptSha256,"MEASUREMENT_CITATION",cite.findingIds);}
 if(!receipts.size)return bad("This bounded archive requires a real retained anchor/citation receipt. A receipt is never fabricated for a human-only source record.");
 const technical=await buildCaseReport(caseId,{schema:"forensic-case-report-selection/v1",caseId,title:selection.title,receipts:[...receipts.values()].map(x=>({receiptId:x.receipt.id,receiptSha256:x.receipt.receiptSha256,findingIds:ids.get(x.receipt.id)!})),notes:[],knownTransformations:[],includeOriginals:selection.includeOriginals},identity);
 const visuals=await buildInvestigatorReportFigures(caseId,chosen.findings),report=parseInvestigatorReportSnapshot({schema:INVESTIGATOR_REPORT_SCHEMA,...identity,case:c,selection,selectionSha256:forensicHash(selection),statusScope:"EXPORTED_CONTEXT_ONLY",...chosen,sources:[...sources.values()],receipts:[...receipts.values()],technicalReport:technical,figures:visuals.figures.map(x=>x.figure),figureUnavailable:visuals.unavailable,limitations:[...INVESTIGATOR_REPORT_LIMITATIONS]});assertInvestigatorReportCurrent(report);return {report,figures:visuals.figures};
}
