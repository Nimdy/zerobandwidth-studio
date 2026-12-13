import { createHash } from "node:crypto";
import { PIXEL_DOMAIN_LIMITS, PIXEL_DOMAIN_COORDINATES, PIXEL_DOMAIN_NORMALIZATION, PIXEL_DOMAIN_ACF_NORMALIZATION } from "@/lib/forensics/pixel-types";
import { jpegId, jpegSha, jpegView } from "./jpeg-structure-contract.mjs";
export const pixelId = jpegId, pixelSha = jpegSha;
export const pixelRaw = () => Buffer.from(Array.from({ length: 16 * 16 }, (_, i) => ((i % 16 + Math.floor(i / 16)) % 2) * 255));
export function pixelReport() {
  const hash = createHash("sha256").update(pixelRaw()).digest("hex");
  const energy = { pairCount: 240, sumSquaredDifference: String(240 * 255 ** 2), meanSquaredDifference: 255 ** 2, normalizedMeanSquaredDifference: 1 };
  return { schema: "forensic-pixel-domain/v1", method: "pixel-domain/v1", applicability: "APPLICABLE", reason: null,
    input: { evidenceId: pixelId(1), sha256: pixelSha("a"), byteLength: 1000 }, methodSourceSha256: pixelSha("b"),
    sourceEncoding: { formatName: "pgm_pipe", codecName: "pgm", codecLongName: "PGM (Portable GrayMap) image", pixelFormatDeclaration: "gray", bitsPerRawSampleDeclaration: "8" },
    nativeFrame: { sourceEvidenceId: pixelId(1), streamIndex: 0, decodedOrdinal: 0, pts: "0", timeBaseNumerator: "1", timeBaseDenominator: "25", presentationTime: { numerator: "0", denominator: "25" }, nativePixelFormat: "gray", bitDepth: 8, width: 16, height: 16, streamColorDeclarations: { color_range: null, color_space: null, color_transfer: null, color_primaries: null, chroma_location: null }, orientation: { autoRotation: false, streamSideDataDeclarations: [], perFrameOrientation: "unmeasured" }, decoderBuild: pixelSha("c"), conversionPath: ["software decode", "native gray raw planes; no autorotation/no resize"], outputSha256: hash, rawByteLength: 256, basename: "frame-000.raw" },
    analysisPlane: { component: "gray", bitDepth: 8, width: 16, height: 16, sampleCount: 256, sha256: hash, byteLength: 256, sourceNativeSha256: hash, conversion: "native-component-extraction/v1", normalization: PIXEL_DOMAIN_NORMALIZATION, coordinates: PIXEL_DOMAIN_COORDINATES },
    metrics: { summary: { minimum: 0, maximum: 255, mean: 127.5, variance: 255 ** 2 / 4 }, energy: { horizontal: { ...energy }, vertical: { ...energy } }, autocorrelation: { status: "MEASUREMENT", reason: null, normalization: PIXEL_DOMAIN_ACF_NORMALIZATION, lags: [1, 2, 4, 8].map(lag => ({ lag, horizontal: { pairCount: 16 * (16 - lag), value: (-1) ** lag * (16 - lag) / 16 }, vertical: { pairCount: 16 * (16 - lag), value: (-1) ** lag * (16 - lag) / 16 } })) } },
    inference: { resampling: "UNKNOWN", interpolationKernel: "UNKNOWN", manipulation: "UNKNOWN" }, limits: { ...PIXEL_DOMAIN_LIMITS }, limitations: ["Synthetic mathematical checkerboard. No resampling history or authenticity inference."] };
}
export function pixelView() {
  const base = jpegView(), report = pixelReport();
  base.schema = "forensic-pixel-inspection-view/v1"; base.report = report;
  base.specification.analyzer.id = "pixel-domain"; base.receipt.analyzer.id = "pixel-domain";
  base.specification.parameters = { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] };
  base.evidence.originalFilename = "checkerboard.pgm"; base.evidence.declaredMime = "image/x-portable-graymap";
  const raw = { ...base.reportArtifact, id: pixelId(8), sha256: report.nativeFrame.outputSha256, byteLength: 256, role: "native-decoded", mediaType: "application/octet-stream" }; delete raw.url;
  base.receipt.outputs = [base.reportArtifact, raw]; return base;
}
