import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "./contracts";
import type { JpegStructureReport } from "./jpeg-types";

export interface JpegInspectionView {
  schema: "forensic-jpeg-inspection-view/v1";
  evidence: EvidenceItem;
  specification: ExperimentSpec;
  receipt: ForensicReceipt;
  report: JpegStructureReport | null;
  reportArtifact: (ArtifactRef & { url: string }) | null;
}
