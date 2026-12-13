import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "./contracts";
import type { VideoNavigationIndex, VideoNavigationReport } from "./video-navigation-types";
export interface VideoNavigationView {
  schema: "forensic-video-navigation-view/v1"; evidence: EvidenceItem; specification: ExperimentSpec; receipt: ForensicReceipt;
  report: VideoNavigationReport | null; reportArtifact: (ArtifactRef & { url: string }) | null;
  sourceIndex: VideoNavigationIndex | null; displayIndex: VideoNavigationIndex | null;
  display: { artifact: ArtifactRef; url: string } | null;
}
