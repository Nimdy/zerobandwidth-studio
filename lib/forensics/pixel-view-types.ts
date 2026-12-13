import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "./contracts";
import type { PixelDomainReport } from "./pixel-types";

export interface PixelInspectionView {
  schema: "forensic-pixel-inspection-view/v1";
  evidence: EvidenceItem;
  specification: ExperimentSpec;
  receipt: ForensicReceipt;
  report: PixelDomainReport | null;
  reportArtifact: (ArtifactRef & { url: string }) | null;
}
