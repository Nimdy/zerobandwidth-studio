import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "./contracts";
import type { AudioInspectionReport, AudioPreview } from "./audio-types";
import type { AudioEncodingEndpointsReport } from "./audio-encoding-endpoints-types";
export interface AudioInspectionView {
  schema: "forensic-audio-inspection-view/v1";
  evidence: EvidenceItem; specification: ExperimentSpec; receipt: ForensicReceipt;
  report: AudioInspectionReport | null; reportArtifact: (ArtifactRef & { url: string }) | null;
  nativeArtifacts: { prefix: ArtifactRef; selected: ArtifactRef } | null;
  preview: (AudioPreview & { artifact: ArtifactRef; url: string }) | null;
  /** Only prospective analyzer revision2 includes this separately sealed observation. */
  encodingEndpoints?: { report: AudioEncodingEndpointsReport; artifact: ArtifactRef & { url: string } };
}
