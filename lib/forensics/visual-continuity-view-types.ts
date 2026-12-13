import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "./contracts";
import type { VideoInspectionView } from "./video-inspection-view-types";
import type { VisualContinuityReport } from "./visual-continuity-types";

export interface VisualContinuityView {
  schema: "forensic-visual-continuity-view/v1";
  evidence: EvidenceItem; specification: ExperimentSpec; receipt: ForensicReceipt;
  report: VisualContinuityReport | null; reportArtifact: (ArtifactRef & { url: string }) | null;
  parent: VideoInspectionView;
}
