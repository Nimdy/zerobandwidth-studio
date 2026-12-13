import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "./contracts";
import type { AudioWindowReport } from "./audio-window-types";
/** The latest complete navigation of the same source and stream, compared on decoded extent and whole-stream PCM SHA-256. */
export interface AudioWindowNavigationAgreement { receiptId: string; receiptSha256: string; decodedSampleFrames: number; pcmSha256: string; decodedSampleFramesAgree: boolean; pcmSha256Agrees: boolean }
export interface AudioWindowView {
  schema: "forensic-audio-window-view/v1";
  evidence: EvidenceItem; specification: ExperimentSpec; receipt: ForensicReceipt;
  report: AudioWindowReport | null; reportArtifact: (ArtifactRef & { url: string }) | null;
  nativeArtifacts: { covering: ArtifactRef; selected: ArtifactRef } | null;
  preview: { artifact: ArtifactRef; url: string } | null;
  /** Null when no complete navigation of this source and stream exists. */
  navigation: AudioWindowNavigationAgreement | null;
}
