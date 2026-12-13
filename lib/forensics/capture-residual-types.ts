import type { ArtifactRef } from "./contracts";
import { parseJpegStructureReport, type JpegStructureReport } from "./jpeg-types";
import { parsePixelDomainReport, PIXEL_DOMAIN_COORDINATES, type PixelDomainReport } from "./pixel-types";

export const CAPTURE_RESIDUAL_POLICY = Object.freeze({ version: "capture-residual-repeatability/v1" as const, inputKind: "CONTROLLED_DEMONSTRATION" as const });
export const CAPTURE_RESIDUAL_SCIENTIFIC_STATUS = "NOT_DEMONSTRATED — PHYSICAL REFERENCE COHORT MISSING";
export const CAPTURE_RESIDUAL_LIMITS = Object.freeze({ maxSources: 2, maxPixels: 4194304, minDimension: 16, maxDimension: 4096,
  maxNativeBytes: 67108864, maxReportBytes: 8388608, maxParentMaterialBytes: 131072, maxParameterBytes: 196608, maxInputClosureBytes: 201326592 });
export const CAPTURE_RESIDUAL_INFERENCES = Object.freeze({ sensorContribution: "UNKNOWN", prnuIdentification: "UNKNOWN", deviceAttribution: "UNKNOWN", authenticity: "UNKNOWN", manipulation: "UNKNOWN" } as const);
export interface CaptureResidualParent {
  receiptId: string; receiptSha256: string; receiptMaterialJson: string;
  specId: string; specSha256: string; specMaterialJson: string;
  reportArtifact: ArtifactRef; supportArtifacts: ArtifactRef[];
}
export interface CaptureResidualSource { evidenceId: string; jpeg: CaptureResidualParent; pixel: CaptureResidualParent; nativeArtifact: ArtifactRef }
export interface CaptureResidualParameters { policy: typeof CAPTURE_RESIDUAL_POLICY; sources: [CaptureResidualSource, CaptureResidualSource] }
export interface CaptureResidualRational { numerator: string; denominator: string }
export interface CaptureResidualSourceReport {
  evidenceId: string; sourceArtifact: ArtifactRef;
  jpeg: Pick<CaptureResidualParent, "receiptId" | "receiptSha256" | "specId" | "specSha256" | "reportArtifact">;
  pixel: Pick<CaptureResidualParent, "receiptId" | "receiptSha256" | "specId" | "specSha256" | "reportArtifact">;
  jpegReport: JpegStructureReport; pixelReport: PixelDomainReport; nativeArtifact: ArtifactRef;
}
export interface CaptureResidualReport {
  schema: "forensic-capture-residual/v1"; method: "capture-residual-repeatability/v1"; methodSourceSha256: string;
  applicability: "APPLICABLE"; reason: null; scientificStatus: typeof CAPTURE_RESIDUAL_SCIENTIFIC_STATUS; inputKind: "CONTROLLED_DEMONSTRATION";
  sources: [CaptureResidualSourceReport, CaptureResidualSourceReport];
  domain: { nativePixelFormat: string; component: "gray" | "Y"; width: number; height: number; bitDepth: 8; coordinates: typeof PIXEL_DOMAIN_COORDINATES;
    decoderBuild: string; colorDeclarations: PixelDomainReport["nativeFrame"]["streamColorDeclarations"]; orientation: PixelDomainReport["nativeFrame"]["orientation"] };
  coverage: { fullSampleCount: number; measuredSampleCount: number; unavailableBorderSampleCount: number; border: "unavailable-one-pixel;no-padding"; outsideRaster: "uninspected" };
  measurements: { N: number; SA: string; SB: string; QA: string; QB: string; QAB: string; QD: string;
    varianceA: CaptureResidualRational; varianceB: CaptureResidualRational; covariance: CaptureResidualRational; halfDifferenceEnergy: CaptureResidualRational;
    endpointCountsA: { zero: number; max: number }; endpointCountsB: { zero: number; max: number };
    repeatabilityInterpretation: "UNAVAILABLE — PHYSICAL REFERENCE COHORT MISSING" | "UNAVAILABLE — ZERO RESIDUAL VARIANCE" };
  inferences: typeof CAPTURE_RESIDUAL_INFERENCES; limits: typeof CAPTURE_RESIDUAL_LIMITS; limitations: string[];
}
const invalid = (message: string): never => { throw new Error(`Recorded capture residual report: ${message}`); };
export function sameCaptureResidualValue(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameCaptureResidualValue(v, b[i]));
  const keys = Object.keys(a).sort(); return sameCaptureResidualValue(keys, Object.keys(b).sort()) && keys.every(k => sameCaptureResidualValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0")) return invalid("Missing or unknown fields.");
  return value as Record<string, unknown>;
}
function integer(v: unknown, minimum: number, maximum: number): number { if (!Number.isSafeInteger(v) || Object.is(v, -0) || (v as number) < minimum || (v as number) > maximum) return invalid("Integer exceeds fixed bounds."); return v as number; }
function sha(v: unknown): string { if (typeof v !== "string" || !/^[a-f0-9]{64}$/.test(v)) return invalid("Missing SHA-256 identity."); return v; }
function uuid(v: unknown): string { if (typeof v !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)) return invalid("Missing canonical UUID."); return v; }
function decimal(v: unknown, signed = false): bigint { if (typeof v !== "string" || v.length > 80 || !(signed ? /^(?:0|-?[1-9][0-9]*)$/ : /^(?:0|[1-9][0-9]*)$/).test(v)) return invalid("Missing exact decimal integer."); return BigInt(v); }
export function captureResidualRational(n: bigint, d: bigint): CaptureResidualRational {
  if (d <= BigInt(0)) return invalid("Invalid rational denominator."); let a = n < BigInt(0) ? -n : n, b = d;
  while (b !== BigInt(0)) [a, b] = [b, a % b]; return { numerator: String(n / a), denominator: String(d / a) };
}
function artifact(value: unknown): ArtifactRef {
  const a = record(value, ["id", "sha256", "byteLength", "role", "storage", "objectKey"]); uuid(a.id); sha(a.sha256); integer(a.byteLength, 0, 1073741824);
  if (a.objectKey !== a.sha256 || !["encoded-original", "native-decoded", "display-proxy", "analysis-report", "other"].includes(String(a.role)) || !["originals", "derived"].includes(String(a.storage)) || (a.storage === "originals") !== (a.role === "encoded-original")) return invalid("Artifact role/storage identity differs.");
  return a as unknown as ArtifactRef;
}
export function parseCaptureResidualPolicy(value: unknown): typeof CAPTURE_RESIDUAL_POLICY {
  const p = record(value, ["version", "inputKind"]); if (!sameCaptureResidualValue(p, CAPTURE_RESIDUAL_POLICY)) return invalid("Only the fixed controlled demonstration policy is admitted while the physical cohort is missing."); return { ...CAPTURE_RESIDUAL_POLICY };
}
/** Validate only the frozen report algebra and exact existing native domains.
 * Neither browser display bytes nor metadata declarations become measurements. */
export function parseCaptureResidualReport(value: unknown): CaptureResidualReport {
  if (new TextEncoder().encode(JSON.stringify(value) ?? "").byteLength > CAPTURE_RESIDUAL_LIMITS.maxReportBytes) return invalid("Report exceeds its byte bound.");
  const r = record(value, ["schema", "method", "methodSourceSha256", "applicability", "reason", "scientificStatus", "inputKind", "sources", "domain", "coverage", "measurements", "inferences", "limits", "limitations"]);
  if (r.schema !== "forensic-capture-residual/v1" || r.method !== CAPTURE_RESIDUAL_POLICY.version || r.applicability !== "APPLICABLE" || r.reason !== null || r.scientificStatus !== CAPTURE_RESIDUAL_SCIENTIFIC_STATUS || r.inputKind !== CAPTURE_RESIDUAL_POLICY.inputKind || !sameCaptureResidualValue(r.inferences, CAPTURE_RESIDUAL_INFERENCES) || !sameCaptureResidualValue(r.limits, CAPTURE_RESIDUAL_LIMITS)) return invalid("Frozen method, scientific status, inference or limits differ.");
  sha(r.methodSourceSha256);
  if (!Array.isArray(r.sources) || r.sources.length !== 2) return invalid("Exactly two source records are required.");
  const sources = r.sources.map(raw => {
    const s = record(raw, ["evidenceId", "sourceArtifact", "jpeg", "pixel", "jpegReport", "pixelReport", "nativeArtifact"]); uuid(s.evidenceId);
    const source = artifact(s.sourceArtifact), native = artifact(s.nativeArtifact), jpeg = parseJpegStructureReport(s.jpegReport), pixel = parsePixelDomainReport(s.pixelReport);
    if (source.role !== "encoded-original" || native.role !== "native-decoded" || !sameCaptureResidualValue(jpeg.input, pixel.input) || jpeg.input.evidenceId !== s.evidenceId || jpeg.input.sha256 !== source.sha256 || jpeg.input.byteLength !== source.byteLength || jpeg.applicability !== "APPLICABLE" || !jpeg.parseComplete || jpeg.trailingBytes !== 0 || !jpeg.frame || !["SOF0", "SOF2"].includes(jpeg.frame.marker) || jpeg.frame.precision !== 8 || pixel.applicability !== "APPLICABLE" || !pixel.analysisPlane || !["gray", "Y"].includes(pixel.analysisPlane.component) || pixel.nativeFrame.bitDepth !== 8 || pixel.nativeFrame.streamIndex !== 0 || pixel.nativeFrame.decodedOrdinal !== 0 || jpeg.frame.width !== pixel.nativeFrame.width || jpeg.frame.height !== pixel.nativeFrame.height || native.sha256 !== pixel.nativeFrame.outputSha256 || native.byteLength !== pixel.nativeFrame.rawByteLength) return invalid("Source JPEG/native component domain or exact bytes differ.");
    for (const key of ["jpeg", "pixel"]) {
      const p = record(s[key], ["receiptId", "receiptSha256", "specId", "specSha256", "reportArtifact"]); uuid(p.receiptId); uuid(p.specId); sha(p.receiptSha256); sha(p.specSha256);
      if (artifact(p.reportArtifact).role !== "analysis-report") return invalid("Parent report artifact role differs.");
    }
    return s as unknown as CaptureResidualSourceReport;
  });
  if (sources[0].evidenceId === sources[1].evidenceId) return invalid("Sources must be distinct acquired evidence records.");
  const domainFor = (s: CaptureResidualSourceReport) => { const f = s.pixelReport.nativeFrame; return { nativePixelFormat: f.nativePixelFormat, component: s.pixelReport.analysisPlane!.component, width: f.width, height: f.height, bitDepth: 8, coordinates: PIXEL_DOMAIN_COORDINATES, decoderBuild: f.decoderBuild, colorDeclarations: f.streamColorDeclarations, orientation: f.orientation }; };
  if (!sameCaptureResidualValue(r.domain, domainFor(sources[0])) || !sameCaptureResidualValue(r.domain, domainFor(sources[1])) || sources[0].pixelReport.methodSourceSha256 !== sources[1].pixelReport.methodSourceSha256 || sources[0].jpegReport.parserSourceSha256 !== sources[1].jpegReport.parserSourceSha256) return invalid("Native grid, component, decoder, declarations or parent methods do not match.");
  const w = sources[0].pixelReport.nativeFrame.width, h = sources[0].pixelReport.nativeFrame.height, full = w * h, n = (w - 2) * (h - 2);
  if (!sameCaptureResidualValue(r.coverage, { fullSampleCount: full, measuredSampleCount: n, unavailableBorderSampleCount: full - n, border: "unavailable-one-pixel;no-padding", outsideRaster: "uninspected" })) return invalid("Interior/border coverage differs.");
  const m = record(r.measurements, ["N", "SA", "SB", "QA", "QB", "QAB", "QD", "varianceA", "varianceB", "covariance", "halfDifferenceEnergy", "endpointCountsA", "endpointCountsB", "repeatabilityInterpretation"]);
  if (m.N !== n) return invalid("Sample count differs from available interior.");
  const N = BigInt(n), SA = decimal(m.SA, true), SB = decimal(m.SB, true), QA = decimal(m.QA), QB = decimal(m.QB), QAB = decimal(m.QAB, true), QD = decimal(m.QD);
  const va = N * QA - SA * SA, vb = N * QB - SB * SB, covariance = N * QAB - SA * SB, difference = N * QD - (SA - SB) * (SA - SB), bound = BigInt(2040);
  if (SA < -bound * N || SA > bound * N || SB < -bound * N || SB > bound * N || QA > bound * bound * N || QB > bound * bound * N || va < BigInt(0) || vb < BigInt(0) || covariance * covariance > va * vb || QD !== QA + QB - BigInt(2) * QAB || difference < BigInt(0)) return invalid("Residual accumulators violate exact bounded algebra.");
  for (const [key, numerator, denominator] of [["varianceA", va, BigInt(81) * N * N], ["varianceB", vb, BigInt(81) * N * N], ["covariance", covariance, BigInt(81) * N * N], ["halfDifferenceEnergy", difference, BigInt(162) * N * N]] as const)
    if (!sameCaptureResidualValue(m[key], captureResidualRational(numerator, denominator))) return invalid("Rational does not equal the exact residual sums.");
  for (const key of ["endpointCountsA", "endpointCountsB"]) { const counts = record(m[key], ["zero", "max"]); if (integer(counts.zero, 0, full) + integer(counts.max, 0, full) > full) return invalid("Endpoint counts exceed the full component."); }
  if (m.repeatabilityInterpretation !== (va === BigInt(0) || vb === BigInt(0) ? "UNAVAILABLE — ZERO RESIDUAL VARIANCE" : "UNAVAILABLE — PHYSICAL REFERENCE COHORT MISSING")) return invalid("Unavailable interpretation must remain explicit.");
  if (!Array.isArray(r.limitations) || !r.limitations.length || r.limitations.length > 64 || r.limitations.some(s => typeof s !== "string" || !s.trim() || s.length > 4096)) return invalid("Bounded scientific limitations are required.");
  return r as unknown as CaptureResidualReport;
}
