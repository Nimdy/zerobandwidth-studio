import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "./contracts";
import type { JpegInspectionView } from "./jpeg-view-types";
import type { PixelInspectionView } from "./pixel-view-types";
import type { CaptureResidualReport } from "./capture-residual-types";

export interface CaptureResidualPreview {
  artifact: ArtifactRef; url: string; sourceNativeSha256: string; width: number; height: number;
  conversion: "ffmpeg-native-to-rgb24-png/v1"; displayOnly: true;
}
export interface CaptureResidualView {
  schema: "forensic-capture-residual-view/v1";
  evidence: [EvidenceItem, EvidenceItem]; specification: ExperimentSpec; receipt: ForensicReceipt;
  sources: [{ jpeg: JpegInspectionView; pixel: PixelInspectionView }, { jpeg: JpegInspectionView; pixel: PixelInspectionView }];
  report: CaptureResidualReport | null; reportArtifact: (ArtifactRef & { url: string }) | null;
  previews: CaptureResidualPreview[];
}
