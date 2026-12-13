/** Analyst-authored records. Hashes preserve records; they do not verify a human interpretation. */
import type { ArtifactRef, ForensicAuditEvent } from "./contracts";
export const INVESTIGATOR_SCHEMA = "forensic-investigator-record/v1" as const;
export const INVESTIGATOR_LIMITS = Object.freeze({ maxNoteCharacters:8000,maxRequestBytes:32768,maxEntities:128,maxRevisions:512,maxEvidence:8,maxCitations:4,maxFindingIds:8,maxLimitations:8,maxText:1200,maxTitle:200 });
export interface InvestigatorSourceRef { evidenceId:string; artifact:ArtifactRef }
export interface InvestigatorRevisionRef { entityId:string; eventId:string; eventSha256:string }
export interface InvestigatorReceiptRef { receiptId:string; receiptSha256:string }
export interface InvestigatorRational { numerator:string; denominator:string }
export interface InvestigatorImageAnchor {
 kind:"image-region"; receipt:InvestigatorReceiptRef; streamIndex:0; nativeOrdinal:0;
 nativeArtifact:ArtifactRef; displayArtifact:ArtifactRef; nativeWidth:number; nativeHeight:number;
 coordinate:"native-stored-raster-pixel-edges;half-open"; rectangle:{x:number;y:number;width:number;height:number};
}
export interface InvestigatorVideoAnchor {
 kind:"video-interval"; receipt:InvestigatorReceiptRef; streamIndex:number; displayArtifact:ArtifactRef;
 sourceIndexSha256:string; displayIndexSha256:string; basis:"display-relative-only";
 start:InvestigatorRational; endExclusive:InvestigatorRational;
 /** Optional exact selected provisional rows, never independently verified native ordinals. */
 startIndexOrdinal:number|null; endIndexOrdinal:number|null;
}
export interface InvestigatorAudioAnchor {
 kind:"audio-interval"; receipt:InvestigatorReceiptRef; streamIndex:number; waveArtifact:ArtifactRef;
 basis:"occupied-decoder-output-sample-frames"; sampleRate:number; startSample:number; sampleCount:number;
}
export type InvestigatorMediaAnchor=InvestigatorImageAnchor|InvestigatorVideoAnchor|InvestigatorAudioAnchor;
export interface InvestigatorCitation extends InvestigatorReceiptRef {
 findingIds:string[]; relation:"supports"|"contradicts"|"context";
 /** Recorded scope cites the actual result only; it does not claim coverage of the anchor. */
 coverage:{kind:"recorded-scope"}|{kind:"anchor"}|{kind:"native-frames";ordinals:number[]};
}
export interface InvestigatorQuestion {
 kind:"question"; entityId:string; title:string; description:string; evidence:InvestigatorSourceRef[];
 status:"open"|"unresolved"|"closed";
}
export interface InvestigatorFinding {
 kind:"finding"; entityId:string; source:InvestigatorSourceRef; question:InvestigatorRevisionRef;
 anchor:InvestigatorMediaAnchor|null; observation:string; interpretation:string|null; hypothesis:string|null;
 limitations:string[]; review:{status:"draft"|"reviewed";note:string}; citations:InvestigatorCitation[];
}
export type InvestigatorRecord=InvestigatorQuestion|InvestigatorFinding;
export interface InvestigatorMutation { requestId:string; previous:InvestigatorRevisionRef|null; record:InvestigatorRecord }
export interface InvestigatorPayload extends InvestigatorMutation { schema:typeof INVESTIGATOR_SCHEMA; requestSha256:string }
export interface InvestigatorRecordView<T extends InvestigatorRecord=InvestigatorRecord> {
 event:ForensicAuditEvent; eventSha256:string; record:T; payload:InvestigatorPayload;
 status:"CURRENT"|"SUPERSEDED"; supersededBy:string[];
}
export interface CaseInvestigation {
 schema:"forensic-case-investigation-view/v1"; caseId:string;
 questions:InvestigatorRecordView<InvestigatorQuestion>[]; findings:InvestigatorRecordView<InvestigatorFinding>[];
 limitations:readonly string[];
}
export const INVESTIGATOR_LIMITATIONS = Object.freeze([
 "Questions, observations, hypotheses, interpretations and review states are analyst-authored. Stored hashes do not independently verify their truth.",
 "Anchor provenance and measurement citations are separate. A display region or interval is an annotation, not a new native measurement.",
 "Only explicitly cited actual scopes are supported. Unselected media, capture time, authenticity and causation remain UNKNOWN.",
 "CURRENT and SUPERSEDED describe this case's retained record history; exported status is limited to its explicit frozen context.",
] as const);
