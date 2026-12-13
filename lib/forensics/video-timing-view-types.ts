import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "./contracts";
import type { VideoTimingReport } from "./video-timing-types";
export interface VideoTimingInspectionView {
  schema: "forensic-video-timing-inspection-view/v1";
  evidence: EvidenceItem; specification: ExperimentSpec; receipt: ForensicReceipt;
  report: VideoTimingReport | null; reportArtifact: (ArtifactRef & { url: string }) | null;
}
