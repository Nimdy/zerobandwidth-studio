import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicReceipt } from "./contracts";
import type { AudioNavigationReport, AudioNavigationFrameIndex, AudioNavigationEnvelope } from "./audio-navigation-types";
export interface AudioNavigationView {
 schema: "forensic-audio-navigation-view/v1"; evidence: EvidenceItem; specification: ExperimentSpec; receipt: ForensicReceipt;
 report: AudioNavigationReport | null; reportArtifact: (ArtifactRef & { url: string }) | null;
 frameIndex: AudioNavigationFrameIndex | null; envelope: AudioNavigationEnvelope | null;
 whole: { artifact: ArtifactRef; url: string } | null; selection: { artifact: ArtifactRef; url: string } | null; spectrogram: { artifact: ArtifactRef; url: string } | null;
}
