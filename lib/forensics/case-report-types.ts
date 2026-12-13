/** Browser-safe selected-case documentation; no new measurement authority. */
import type { EvidenceItem, ExperimentSpec, ForensicAuditEvent, ForensicCase, ForensicReceipt } from "./contracts";
import type { KnownLineageView } from "./known-lineage-types";

export const CASE_REPORT_SELECTION_SCHEMA = "forensic-case-report-selection/v1" as const;
export const CASE_REPORT_SCHEMA = "forensic-case-report/v1" as const;
export const CASE_REPORT_SCOPE = "EXPLICIT_SELECTED_RECORDS_ONLY" as const;
export const CASE_REPORT_LIMITS = Object.freeze({ maxReceipts: 8, maxSelectedFindings: 64, maxNotes: 16,
  maxKnownTransformations: 8, maxContextEvents: 64, maxRequestBytes: 32768, maxMetadataBytes: 2097152,
  maxHtmlBytes: 8388608, maxPackageBytes: 536870912, maxPackageMembers: 20000, maxTitleCharacters: 200,
  maxOptionNotes: 128 });
export const CASE_REPORT_LIMITATIONS = Object.freeze([
  "This report contains explicit selected records only. It is not whole-case, whole-video or whole-recording verification.",
  "Recorded observations, measurement scopes, requested parameters, failures and UNKNOWN are preserved. Selection and formatting do not create a new forensic measurement or qualification.",
  "Analyst notes and supplied transformation declarations are separate from measurements. Documentation, byte equality and matching metadata do not establish shared origin, transformation execution or authenticity.",
  "Hashes establish integrity relative to retained records and the exported package. Acquisition authenticity, trusted capture time and legal chain of custody remain unestablished.",
] as const);
export interface CaseReportReceiptSelection { readonly receiptId: string; readonly receiptSha256: string; readonly findingIds: readonly string[] }
export interface CaseReportEventSelection { readonly eventId: string; readonly eventSha256: string }
export interface CaseReportSelection { readonly schema: typeof CASE_REPORT_SELECTION_SCHEMA; readonly caseId: string; readonly title: string;
  readonly receipts: readonly CaseReportReceiptSelection[]; readonly notes: readonly CaseReportEventSelection[];
  readonly knownTransformations: readonly CaseReportEventSelection[]; readonly includeOriginals: boolean }
export interface CaseReportNoteView { readonly event: ForensicAuditEvent; readonly eventSha256: string;
  readonly status: "CURRENT" | "SUPERSEDED"; readonly supersededBy: readonly string[] }
export interface CaseReportAuditContext { readonly event: ForensicAuditEvent; readonly eventSha256: string;
  readonly category: "ANALYST_NOTE" | "TYPED_DECLARATION" }
export interface CaseReportReceiptSnapshot { readonly receipt: ForensicReceipt; readonly specification: ExperimentSpec;
  readonly receiptMaterialJson: string; readonly specMaterialJson: string;
  readonly findingMaterials: readonly { readonly findingId: string; readonly materialJson: string; readonly valueJson: string; readonly scopeJson: string }[];
  readonly sourceEvidenceIds: readonly string[]; readonly selectedFindingIds: readonly string[]; readonly contextFindingIds: readonly string[];
  readonly coverage: { readonly status: "RECORDED_FINDING_SCOPES_ONLY"; readonly requestedParameters: ExperimentSpec["parameters"];
    readonly selectedFindingScopes: readonly { readonly findingId: string; readonly scope: ForensicReceipt["findings"][number]["scope"] }[];
    readonly independentlyVerifiedWholeSourceCoverage: "UNKNOWN" } }
export interface CaseReportSource { readonly evidence: EvidenceItem;
  readonly acquisition: { readonly id: string; readonly caseId: string; readonly receivedAt: string; readonly state: "available";
    readonly complete: true; readonly identity: { readonly sha256: string; readonly byteLength: number }; readonly error: null };
  readonly roles: readonly ("RECEIPT_SOURCE" | "DECLARED_REFERENCE")[] }
export interface CaseReportSnapshot { readonly schema: typeof CASE_REPORT_SCHEMA; readonly id: string; readonly createdAt: string;
  readonly case: ForensicCase; readonly scope: typeof CASE_REPORT_SCOPE; readonly statusScope: "EXPORTED_CONTEXT_ONLY"; readonly selection: CaseReportSelection; readonly selectionSha256: string;
  readonly receipts: readonly CaseReportReceiptSnapshot[]; readonly sources: readonly CaseReportSource[];
  readonly notes: readonly CaseReportNoteView[]; readonly knownTransformations: readonly KnownLineageView[];
  readonly relatedAudit: readonly CaseReportAuditContext[]; readonly limitations: readonly string[] }
/** Options are metadata only; the explicit POST revalidates every selected identity. */
export interface CaseReportOptions { readonly caseId: string; readonly notes: readonly CaseReportNoteView[];
  readonly knownTransformations: readonly KnownLineageView[] }
export interface CaseReportCreated { readonly exportId: string; readonly record: { readonly id: string; readonly caseId: string;
  readonly receiptId: string; readonly createdAt: string; readonly sha256: string; readonly byteLength: number; readonly includeOriginals: boolean };
  readonly report: CaseReportSnapshot; readonly reportSha256: string; readonly selectionSha256: string;
  readonly nestedExports: readonly unknown[]; readonly htmlUrl: string; readonly jsonUrl: string; readonly downloadUrl: string;
  /** A versioned display derivation; archived v1 report HTML stays separate. */
  readonly archiveSchema?: "forensic-case-export/v2";
  readonly printUrl?: string;
  readonly printSummary?: { readonly schema: "forensic-case-print/v1"; readonly reportSha256: string;
    readonly htmlSha256: string; readonly visuals: readonly { readonly path: string; readonly sha256: string; readonly byteLength: number }[] } }
