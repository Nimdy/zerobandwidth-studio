/** Browser-safe custody/display metadata. No original-image decoder or measurement. */
import type { ArtifactRef, EvidenceItem, ExperimentSpec, ForensicJson, ForensicReceipt } from "./contracts";
export const PHOTO_PREVIEW_POLICY = Object.freeze({ streamIndex: 0, frameOrdinals: [0] as readonly number[] });
export const PHOTO_PREVIEW_CONVERSION = ["native decode", "FFmpeg conversion to rgb24", "PNG encoding"] as const;
export const PHOTO_PREVIEW_ANCESTRY = "SAME_SOURCE_STREAM_ORDINAL_SEPARATE_DECODE" as const;
/** maxPngBytes equals the native-frames display bound (width × height × 4 at maxPixels): a
 * full-resolution RGB24 PNG of an ordinary 12 MP photo routinely exceeds 16 MiB. */
export const PHOTO_PREVIEW_LIMITS = Object.freeze({ maxSourceBytes: 33554432, maxReportBytes: 4194304, maxNativeBytes: 268435456, maxPngBytes: 67108864, maxPixels: 16777216 });
export interface PhotoNativeFrame {
  sourceEvidenceId: string; streamIndex: 0; decodedOrdinal: 0; pts: string; timeBaseNumerator: string; timeBaseDenominator: string;
  presentationTime: { numerator: string; denominator: string }; nativePixelFormat: string; bitDepth: number; width: number; height: number;
  streamColorDeclarations: { color_range: ForensicJson; color_space: ForensicJson; color_transfer: ForensicJson; color_primaries: ForensicJson; chroma_location: ForensicJson };
  orientation: { autoRotation: false; streamSideDataDeclarations: ForensicJson[]; perFrameOrientation: "unmeasured" };
  decoderBuild: string; conversionPath: string[]; outputSha256: string; basename: "frame-000.raw";
  displayProxy: { basename: "frame-000.png"; conversion: readonly ["native decode", "FFmpeg conversion to rgb24", "PNG encoding"]; analysisSource: false };
}
export interface PhotoPreviewView {
  schema: "forensic-photo-preview-view/v1"; evidence: EvidenceItem; specification: ExperimentSpec; receipt: ForensicReceipt;
  reportArtifact: ArtifactRef & { url: string }; frame: PhotoNativeFrame; nativeArtifact: ArtifactRef;
  preview: { artifact: ArtifactRef; url: string; width: number; height: number; sourceNativeSha256: string;
    conversion: typeof PHOTO_PREVIEW_CONVERSION; displayOnly: true; ancestry: typeof PHOTO_PREVIEW_ANCESTRY };
}
/** Eligibility is metadata-only; the server must verify actual JPEG bytes and retained outputs. */
export function isPhotoPreviewSpec(spec: ExperimentSpec | undefined): boolean {
  if (!spec || spec.analyzer.id !== "native-frames" || spec.analyzer.version !== "1" || spec.resources.gpu !== false || spec.inputs.length !== 1) return false;
  const p = spec.parameters, input = spec.inputs[0];
  return Object.keys(p).sort().join(",") === "frameOrdinals,streamIndex" && p.streamIndex === 0 && Array.isArray(p.frameOrdinals) && p.frameOrdinals.length === 1 && p.frameOrdinals[0] === 0
    && input.ordinal === 0 && input.role === "source" && input.artifact.role === "encoded-original" && input.artifact.storage === "originals";
}
