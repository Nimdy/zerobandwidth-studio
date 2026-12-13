/** Browser-safe identity contract for an optional, concise presentation.
 * The sealed report and archival HTML remain forensic-case-report/v1. */
import type { ArtifactRef, Derivation } from "./contracts";

export const CASE_REPORT_PRINT_SCHEMA = "forensic-case-print/v1" as const;
export const CASE_REPORT_PRINT_POLICY = "first-supported-photo-and-first-complete-video-pair/v1" as const;
export const CASE_REPORT_PRINT_DETAIL = "recorded-values-and-scopes-arrays-first-one-full-detail-in-archive/v1" as const;
export const CASE_REPORT_PRINT_LIMITS = Object.freeze({ maxVisuals: 3, maxPhotoVisuals: 1, maxVideoVisuals: 2,
  maxPngBytes: 1048576, maxTotalPngBytes: 3145728, maxMetadataBytes: 262144, maxHtmlBytes: 8388608,
  maxDisplayDimension: 16384, maxDisplayPixels: 16777216 });
export type CaseReportPrintOmission = "NONE" | "NO_ELIGIBLE_SELECTED_RECEIPT" | "SELECTED_VISUAL_EXCEEDS_PRINT_BOUND";
export interface CaseReportPrintVisual {
  readonly kind: "PHOTO" | "VIDEO_FRAME";
  readonly path: string;
  readonly receiptId: string; readonly receiptSha256: string; readonly evidenceId: string;
  readonly sourceArtifact: ArtifactRef; readonly nativeArtifact: ArtifactRef; readonly displayArtifact: ArtifactRef;
  readonly reportArtifact: ArtifactRef; readonly frameMaterialJson: string;
  readonly nativeDerivation: Derivation; readonly displayDerivation: Derivation;
  readonly streamIndex: number; readonly outputOrdinal: number;
  readonly timeBase: { readonly numerator: string; readonly denominator: string }; readonly decoderSha256: string;
  readonly nativeWidth: number; readonly nativeHeight: number; readonly nativePixelFormat: string;
  readonly width: number; readonly height: number;
  readonly conversion: readonly string[];
  readonly displayOnly: true;
  readonly ancestry: "SAME_SOURCE_STREAM_ORDINAL_SEPARATE_DECODE" | "EXACT_RETAINED_NATIVE_FRAME_PARENT";
}
export interface CaseReportPrintPresentation {
  readonly schema: typeof CASE_REPORT_PRINT_SCHEMA;
  readonly policy: typeof CASE_REPORT_PRINT_POLICY;
  readonly detailPolicy: typeof CASE_REPORT_PRINT_DETAIL;
  readonly caseId: string; readonly reportId: string; readonly reportSha256: string; readonly selectionSha256: string;
  readonly scope: "EXPLICIT_SELECTED_RECORDS_ONLY"; readonly statusScope: "EXPORTED_CONTEXT_ONLY";
  readonly receiptRefs: readonly { readonly receiptId: string; readonly receiptSha256: string }[];
  readonly sourceRefs: readonly { readonly evidenceId: string; readonly artifact: ArtifactRef }[];
  readonly visuals: readonly CaseReportPrintVisual[];
  readonly omissions: { readonly photo: CaseReportPrintOmission; readonly video: CaseReportPrintOmission };
}
/** Bytes are not metadata and never enter print-v1.json. Duplicate content paths
 * represent separate frame identities but one identical archive member. */
export interface CaseReportPrintVisualBytes extends CaseReportPrintVisual { readonly bytes: Uint8Array }
