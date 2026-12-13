import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "./contracts";
import type { VideoInspectionReport, VideoInspectionPreview } from "./video-inspection-types";
export interface VideoInspectionView {
  schema: "forensic-video-inspection-view/v1";
  evidence: EvidenceItem; specification: ExperimentSpec; receipt: ForensicReceipt;
  report: VideoInspectionReport | null; reportArtifact: (ArtifactRef & { url: string }) | null;
  previews: (VideoInspectionPreview & { artifact: ArtifactRef; url: string })[];
}
