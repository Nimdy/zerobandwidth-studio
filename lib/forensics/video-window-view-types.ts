import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "./contracts";
import type { VideoWindowPreview, VideoWindowReport } from "./video-window-types";
/** The latest complete navigation of the same source and stream: its provisional FFprobe enumeration compared, at each measured
 * ordinal, with the exact native frame (raw PTS, picture type, key flag). Null fields mean the comparison is unavailable. */
export interface VideoWindowNavigationAgreement {
  receiptId: string; receiptSha256: string; indexedFrameCount: number; sourceOriginPts: string; originAgrees: boolean; timeBaseAgrees: boolean;
  frames: { outputOrdinal: number; indexed: boolean; rawPtsAgrees: boolean | null; pictureTypeAgrees: boolean | null; keyFrameAgrees: boolean | null }[];
}
export interface VideoWindowView {
  schema: "forensic-video-window-view/v1";
  evidence: EvidenceItem; specification: ExperimentSpec; receipt: ForensicReceipt;
  report: VideoWindowReport | null; reportArtifact: (ArtifactRef & { url: string }) | null;
  natives: ArtifactRef[];
  previews: (VideoWindowPreview & { artifact: ArtifactRef; url: string })[];
  /** Null when no complete navigation of this source and stream exists. */
  navigation: VideoWindowNavigationAgreement | null;
}
