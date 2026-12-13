/** Prospective investigator documentation; historical F14 report/print remain v1. */
import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicCase, ForensicReceipt } from "./contracts";
import type { CaseInvestigation, InvestigatorFinding, InvestigatorQuestion, InvestigatorRecordView, InvestigatorRevisionRef } from "./investigator-types";
import type { CaseReportSnapshot } from "./case-report-types";
export const INVESTIGATOR_REPORT_SELECTION_SCHEMA="forensic-investigator-report-selection/v1" as const;
export const INVESTIGATOR_REPORT_SCHEMA="forensic-investigator-report/v1" as const;
export const INVESTIGATOR_EXPORT_SCHEMA="forensic-investigator-export/v1" as const;
export const INVESTIGATOR_REPORT_LIMITS=Object.freeze({maxQuestions:8,maxFindings:8,maxContext:64,maxSources:16,maxReceipts:8,maxFigures:16,maxRequestBytes:32768,maxMetadataBytes:4194304,maxPngBytes:67108864,maxFigureBytes:134217728,maxHtmlBytes:201326592,maxPackageBytes:536870912,maxMembers:20000});
export const INVESTIGATOR_REPORT_LIMITATIONS=Object.freeze([
 "This is analyst-authored documentation of explicitly selected questions and findings. Hashes preserve records, not the truth of an observation or interpretation.",
 "Anchor provenance identifies a governed visual or audio reference. It is separate from measurement citations and does not establish support for an analyst conclusion.",
 "Rectangles and intervals are analyst annotations, not new forensic measurements. Display time, provisional frame indexes, independently inspected native frames and occupied audio samples remain distinct.",
 "Coverage is limited to each exact cited receipt and finding scope. Uninspected media, acquisition authenticity, capture time, causation and whole-recording verification remain UNKNOWN.",
 "Review is an explicit analyst record, not independent scientific qualification. Correction history and exported status are limited to the frozen context retained here.",
] as const);
export interface InvestigatorSupportingExport {exportId:string;receiptId:string;receiptSha256:string;sha256:string;byteLength:number;includeOriginals:boolean}
export interface InvestigatorReportSelection {schema:typeof INVESTIGATOR_REPORT_SELECTION_SCHEMA;requestId:string;caseId:string;title:string;questions:InvestigatorRevisionRef[];findings:InvestigatorRevisionRef[];includeOriginals:boolean;supportingExports:InvestigatorSupportingExport[]}
export interface InvestigatorReportReceipt {receipt:ForensicReceipt;specification:ExperimentSpec;roles:("ANCHOR_PROVENANCE"|"MEASUREMENT_CITATION")[]}
export interface InvestigatorReportFigure {findingEventId:string;kind:"IMAGE_REGION"|"VIDEO_NATIVE_FRAME"|"AUDIO_ENVELOPE";path:string;sha256:string;byteLength:number;mime:"image/png"|"image/svg+xml";receiptId:string;receiptSha256:string;artifact:ArtifactRef|null;supportArtifacts:ArtifactRef[];recipe:"retained-png-native-rectangle-overlay/v1"|"retained-f72-png/v1"|"retained-f74-png/v1"|"retained-audio-envelope-svg/v1";width:number;height:number;caption:string;annotation:InvestigatorFinding["anchor"]}
export interface InvestigatorReportSnapshot {schema:typeof INVESTIGATOR_REPORT_SCHEMA;id:string;createdAt:string;case:ForensicCase;selection:InvestigatorReportSelection;selectionSha256:string;statusScope:"EXPORTED_CONTEXT_ONLY";questions:InvestigatorRecordView<InvestigatorQuestion>[];findings:InvestigatorRecordView<InvestigatorFinding>[];context:InvestigatorRecordView[];sources:EvidenceItem[];receipts:InvestigatorReportReceipt[];technicalReport:CaseReportSnapshot;figures:InvestigatorReportFigure[];figureUnavailable:{findingEventId:string;reason:string}[];limitations:readonly string[]}
export interface InvestigatorReportOptions {caseId:string;investigation:CaseInvestigation;supportingExports:InvestigatorSupportingExport[]}
export interface InvestigatorReportCreated {archiveSchema:typeof INVESTIGATOR_EXPORT_SCHEMA;exportId:string;record:{id:string;caseId:string;receiptId:string;createdAt:string;sha256:string;byteLength:number;includeOriginals:boolean};report:InvestigatorReportSnapshot;reportSha256:string;htmlSha256:string;htmlUrl:string;jsonUrl:string;downloadUrl:string}
