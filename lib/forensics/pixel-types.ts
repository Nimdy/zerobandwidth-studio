import { ForensicRecordError } from "./record-error";
/** Recorded native-component measurements only; no original media is decoded here. */
export const PIXEL_DOMAIN_POLICY = Object.freeze({ version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] });
export const PIXEL_DOMAIN_LIMITS = Object.freeze({ maxInputBytes: 33554432, maxPixels: 4194304, minDimension: 16, maxDimension: 4096, maxSelectedFrames: 1, maxDecodedOrdinal: 255, maxNativeBytes: 33554432, maxReportBytes: 1048576 });
export const PIXEL_DOMAIN_LAGS = [1, 2, 4, 8] as const;
export const PIXEL_DOMAIN_COORDINATES = "top-left-index(0,0);x-right;y-down;row-major;no-wrap;no-padding";
export const PIXEL_DOMAIN_NORMALIZATION = "unsigned-code-value/255";
export const PIXEL_DOMAIN_ACF_NORMALIZATION = "global-mean/full-plane-centered-sum/v1";
export interface PixelDomainParameters { version: "pixel-domain/v1"; streamIndex: number; frameOrdinals: number[] }
const invalid = (message: string): never => { throw new ForensicRecordError(`Recorded pixel report: ${message}`); };
function record(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0")) return invalid(`${label} has missing or unknown fields.`);
  return value as Record<string, unknown>;
}
function integer(value: unknown, maximum: number, minimum = 0): number {
  if (!Number.isSafeInteger(value) || Object.is(value, -0) || (value as number) < minimum || (value as number) > maximum) return invalid("An integer exceeds the recorded bounds.");
  return value as number;
}
function finite(value: unknown, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Object.is(value, -0) || value < minimum || value > maximum) return invalid("A measurement is outside its finite domain."); return value;
}
function text(value: unknown, maximum = 2048): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return invalid("Invalid recorded text."); return value;
}
function sha(value: unknown): string { if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) return invalid("Missing SHA-256 identity."); return value; }
function uuid(value: unknown): string { if (typeof value !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)) return invalid("Invalid evidence identity."); return value; }
function list(value: unknown, max: number): unknown[] { if (!Array.isArray(value) || value.length > max) return invalid("A list exceeds its bound."); return value; }
export function parsePixelDomainParameters(value: unknown): { [key: string]: string | number | number[] } {
  const p = record(value, ["version", "streamIndex", "frameOrdinals"], "Pixel policy");
  if (p.version !== PIXEL_DOMAIN_POLICY.version) invalid("Unknown pixel policy.");
  integer(p.streamIndex, 31); const ordinals = list(p.frameOrdinals, 1);
  if (ordinals.length !== 1) invalid("Select exactly one decoded ordinal."); integer(ordinals[0], 255);
  return { version: "pixel-domain/v1", streamIndex: p.streamIndex as number, frameOrdinals: [...ordinals] as number[] };
}
export interface PixelNativeFrame {
  sourceEvidenceId: string; streamIndex: number; decodedOrdinal: number; pts: string;
  timeBaseNumerator: string; timeBaseDenominator: string; presentationTime: { numerator: string; denominator: string };
  nativePixelFormat: string; bitDepth: number; width: number; height: number;
  streamColorDeclarations: { color_range: string | null; color_space: string | null; color_transfer: string | null; color_primaries: string | null; chroma_location: string | null };
  orientation: { autoRotation: false; streamSideDataDeclarations: unknown[]; perFrameOrientation: "unmeasured" };
  decoderBuild: string; conversionPath: string[]; outputSha256: string; rawByteLength: number; basename: "frame-000.raw";
}
export interface PixelAnalysisPlane {
  component: "gray" | "Y" | "red"; bitDepth: 8; width: number; height: number; sampleCount: number;
  sha256: string; byteLength: number; sourceNativeSha256: string; conversion: "native-component-extraction/v1";
  normalization: typeof PIXEL_DOMAIN_NORMALIZATION; coordinates: typeof PIXEL_DOMAIN_COORDINATES;
}
export interface PixelEnergy { pairCount: number; sumSquaredDifference: string; meanSquaredDifference: number; normalizedMeanSquaredDifference: number }
export interface PixelCorrelation { pairCount: number; value: number | null }
export interface PixelDomainMetrics {
  summary: { minimum: number; maximum: number; mean: number; variance: number };
  energy: { horizontal: PixelEnergy; vertical: PixelEnergy };
  autocorrelation: { status: "MEASUREMENT" | "NOT_APPLICABLE"; reason: string | null; normalization: typeof PIXEL_DOMAIN_ACF_NORMALIZATION;
    lags: { lag: number; horizontal: PixelCorrelation; vertical: PixelCorrelation }[] };
}
export interface PixelDomainReport {
  schema: "forensic-pixel-domain/v1"; method: "pixel-domain/v1"; applicability: "APPLICABLE" | "NOT_APPLICABLE"; reason: string | null;
  input: { evidenceId: string; sha256: string; byteLength: number }; methodSourceSha256: string;
  sourceEncoding: { formatName: string | null; codecName: string | null; codecLongName: string | null; pixelFormatDeclaration: string | null; bitsPerRawSampleDeclaration: string | null };
  nativeFrame: PixelNativeFrame; analysisPlane: PixelAnalysisPlane | null; metrics: PixelDomainMetrics | null;
  inference: { resampling: "UNKNOWN"; interpolationKernel: "UNKNOWN"; manipulation: "UNKNOWN" };
  limits: typeof PIXEL_DOMAIN_LIMITS; limitations: string[];
}
/** Native layout table is an explicit measurement domain, not a conversion request. */
const layouts: Record<string, { bits: number; channels: number; bytes: number; chroma: 0 | 2 | 3 | 4 }> = {
  gray: { bits: 8, channels: 1, bytes: 1, chroma: 0 }, gray16le: { bits: 16, channels: 1, bytes: 2, chroma: 0 }, gray16be: { bits: 16, channels: 1, bytes: 2, chroma: 0 },
  rgb24: { bits: 8, channels: 3, bytes: 1, chroma: 0 }, rgba: { bits: 8, channels: 4, bytes: 1, chroma: 0 },
  rgb48le: { bits: 16, channels: 3, bytes: 2, chroma: 0 }, rgb48be: { bits: 16, channels: 3, bytes: 2, chroma: 0 }, rgba64le: { bits: 16, channels: 4, bytes: 2, chroma: 0 }, rgba64be: { bits: 16, channels: 4, bytes: 2, chroma: 0 },
};
for (const [suffix, chroma] of [["420", 2], ["422", 3], ["444", 4]] as const) {
  for (const prefix of ["yuv", "yuvj"]) layouts[`${prefix}${suffix}p`] = { bits: 8, channels: 1, bytes: 1, chroma };
  layouts[`yuv${suffix}p10le`] = { bits: 10, channels: 1, bytes: 2, chroma };
}
function decimal(value: unknown, signed = false, positive = false): bigint {
  if (typeof value !== "string" || value.length > 80 || !(signed ? /^(?:0|-?[1-9][0-9]*)$/ : /^(?:0|[1-9][0-9]*)$/).test(value)) return invalid("Invalid exact decimal integer.");
  const n = BigInt(value); if (positive && n <= BigInt(0)) invalid("A rational denominator must be positive."); return n;
}
function close(actual: number, expected: number): void { if (Math.abs(actual - expected) > 1e-10 * Math.max(1, Math.abs(expected))) invalid("Recorded arithmetic is inconsistent."); }
export function parsePixelDomainReport(value: unknown): PixelDomainReport {
  try { if (JSON.stringify(value).length > PIXEL_DOMAIN_LIMITS.maxReportBytes) invalid("JSON exceeds the report size bound."); } catch { return invalid("Report is not bounded JSON."); }
  const r = record(value, ["schema", "method", "applicability", "reason", "input", "methodSourceSha256", "sourceEncoding", "nativeFrame", "analysisPlane", "metrics", "inference", "limits", "limitations"], "Report");
  if (r.schema !== "forensic-pixel-domain/v1" || r.method !== PIXEL_DOMAIN_POLICY.version || !["APPLICABLE", "NOT_APPLICABLE"].includes(String(r.applicability))) invalid("Unsupported report version or applicability.");
  const input = record(r.input, ["evidenceId", "sha256", "byteLength"], "Source identity"); uuid(input.evidenceId); sha(input.sha256); integer(input.byteLength, PIXEL_DOMAIN_LIMITS.maxInputBytes); sha(r.methodSourceSha256);
  const limits = record(r.limits, Object.keys(PIXEL_DOMAIN_LIMITS), "Limits"); for (const key of Object.keys(PIXEL_DOMAIN_LIMITS) as (keyof typeof PIXEL_DOMAIN_LIMITS)[]) if (limits[key] !== PIXEL_DOMAIN_LIMITS[key]) invalid("Limits differ from version one.");
  const inference = record(r.inference, ["resampling", "interpolationKernel", "manipulation"], "Inference"); if (Object.values(inference).some(v => v !== "UNKNOWN")) invalid("This descriptive instrument cannot establish an inference.");
  const limitations = list(r.limitations, 64); if (!limitations.length) invalid("Measurement limitations are missing."); limitations.forEach(v => text(v));
  const encoding = record(r.sourceEncoding, ["formatName", "codecName", "codecLongName", "pixelFormatDeclaration", "bitsPerRawSampleDeclaration"], "Encoding declarations"); Object.values(encoding).forEach(v => { if (v !== null) text(v); });
  const f = record(r.nativeFrame, ["sourceEvidenceId", "streamIndex", "decodedOrdinal", "pts", "timeBaseNumerator", "timeBaseDenominator", "presentationTime", "nativePixelFormat", "bitDepth", "width", "height", "streamColorDeclarations", "orientation", "decoderBuild", "conversionPath", "outputSha256", "rawByteLength", "basename"], "Native frame");
  if (uuid(f.sourceEvidenceId) !== input.evidenceId) invalid("Native frame belongs to another source."); integer(f.streamIndex, 31); integer(f.decodedOrdinal, 255);
  const pts = decimal(f.pts, true), tbN = decimal(f.timeBaseNumerator, false, true), tbD = decimal(f.timeBaseDenominator, false, true);
  const time = record(f.presentationTime, ["numerator", "denominator"], "Presentation time"); if (decimal(time.numerator, true) !== pts * tbN || decimal(time.denominator, false, true) !== tbD) invalid("Presentation time differs from exact PTS/timebase.");
  const w = integer(f.width, 4096, 16), h = integer(f.height, 4096, 16), count = w * h; if (count > PIXEL_DOMAIN_LIMITS.maxPixels) invalid("Pixel count exceeds the supported domain.");
  const layout = layouts[text(f.nativePixelFormat, 64)]; if (!layout || f.bitDepth !== layout.bits) invalid("Unsupported native layout or bit depth.");
  const chroma = layout.chroma === 2 ? Math.ceil(w / 2) * Math.ceil(h / 2) : layout.chroma === 3 ? Math.ceil(w / 2) * h : layout.chroma === 4 ? count : 0;
  const rawSize = (chroma ? count + 2 * chroma : count * layout.channels) * layout.bytes;
  if (integer(f.rawByteLength, PIXEL_DOMAIN_LIMITS.maxNativeBytes, 1) !== rawSize || f.basename !== "frame-000.raw") invalid("Native raw byte layout differs.");
  sha(f.decoderBuild); sha(f.outputSha256);
  const colors = record(f.streamColorDeclarations, ["color_range", "color_space", "color_transfer", "color_primaries", "chroma_location"], "Color declarations"); Object.values(colors).forEach(v => { if (v !== null) text(v); });
  const orientation = record(f.orientation, ["autoRotation", "streamSideDataDeclarations", "perFrameOrientation"], "Orientation");
  if (orientation.autoRotation !== false || orientation.perFrameOrientation !== "unmeasured") invalid("Orientation policy differs."); list(orientation.streamSideDataDeclarations, 256);
  if (JSON.stringify(f.conversionPath) !== JSON.stringify(["software decode", `native ${f.nativePixelFormat} raw planes; no autorotation/no resize`])) invalid("Native decode conversion policy differs.");
  if (r.applicability === "NOT_APPLICABLE") {
    text(r.reason); if (layout.bits === 8 || r.analysisPlane !== null || r.metrics !== null) invalid("Unsupported domain contains fabricated measurements.");
  } else {
    if (r.reason !== null || layout.bits !== 8) invalid("Supported report contradicts its domain.");
    const p = record(r.analysisPlane, ["component", "bitDepth", "width", "height", "sampleCount", "sha256", "byteLength", "sourceNativeSha256", "conversion", "normalization", "coordinates"], "Analysis plane");
    const component = layout.channels > 1 ? "red" : layout.chroma ? "Y" : "gray";
    if (p.component !== component || p.bitDepth !== 8 || p.width !== w || p.height !== h || p.sampleCount !== count || p.byteLength !== count || p.sourceNativeSha256 !== f.outputSha256 || p.conversion !== "native-component-extraction/v1" || p.normalization !== PIXEL_DOMAIN_NORMALIZATION || p.coordinates !== PIXEL_DOMAIN_COORDINATES) invalid("Analysis plane differs from fixed native extraction."); sha(p.sha256);
    const m = record(r.metrics, ["summary", "energy", "autocorrelation"], "Metrics"), summary = record(m.summary, ["minimum", "maximum", "mean", "variance"], "Summary");
    const minimum = integer(summary.minimum, 255), maximum = integer(summary.maximum, 255); if (minimum > maximum) invalid("Extrema are reversed."); finite(summary.mean, minimum, maximum); const variance = finite(summary.variance, 0, 255 ** 2 / 4);
    if ((minimum === maximum) !== (variance === 0)) invalid("Variance contradicts the recorded extrema.");
    const energy = record(m.energy, ["horizontal", "vertical"], "Difference energy");
    for (const [axis, pairCount] of [["horizontal", h * (w - 1)], ["vertical", w * (h - 1)]] as const) {
      const e = record(energy[axis], ["pairCount", "sumSquaredDifference", "meanSquaredDifference", "normalizedMeanSquaredDifference"], "Directional energy");
      const exact = decimal(e.sumSquaredDifference); if (e.pairCount !== pairCount || exact > BigInt(pairCount * 255 ** 2)) invalid("Energy sum or support exceeds its domain.");
      close(finite(e.meanSquaredDifference, 0, 255 ** 2), Number(exact) / pairCount); close(finite(e.normalizedMeanSquaredDifference, 0, 1), Number(exact) / (pairCount * 255 ** 2));
      if (variance === 0 && exact !== BigInt(0)) invalid("Constant plane has nonzero difference energy.");
    }
    const acf = record(m.autocorrelation, ["status", "reason", "normalization", "lags"], "Autocorrelation");
    if (acf.normalization !== PIXEL_DOMAIN_ACF_NORMALIZATION || acf.status !== (variance === 0 ? "NOT_APPLICABLE" : "MEASUREMENT") || acf.reason !== (variance === 0 ? "Selected component has zero variance." : null)) invalid("Autocorrelation support or normalization differs.");
    const lags = list(acf.lags, 4); if (lags.length !== 4) invalid("Fixed lag support differs.");
    lags.forEach((raw, i) => { const lag = PIXEL_DOMAIN_LAGS[i], l = record(raw, ["lag", "horizontal", "vertical"], "Lag"); if (l.lag !== lag) invalid("Fixed lag order differs.");
      for (const [axis, pairCount] of [["horizontal", h * (w - lag)], ["vertical", w * (h - lag)]] as const) { const c = record(l[axis], ["pairCount", "value"], "Correlation"); if (c.pairCount !== pairCount) invalid("Autocorrelation pair support differs."); if (variance === 0) { if (c.value !== null) invalid("Undefined autocorrelation must remain null."); } else finite(c.value, -1, 1); }
    });
  }
  return structuredClone(r) as unknown as PixelDomainReport;
}
export interface PixelComparisonRow { field: string; a: unknown; b: unknown; equal: boolean }
export interface PixelComparison { comparable: boolean; reason: string | null; sameInputBytes: boolean; sameDimensions: boolean; rows: PixelComparisonRow[]; limitations: string[] }
export function comparePixelDomainReports(a: PixelDomainReport, b: PixelDomainReport): PixelComparison {
  // Compare recorded observations only. Color declarations and code-value domains
  // are compatibility requirements; matching them does not establish causation.
  const domain = (r: PixelDomainReport) => [r.method, r.methodSourceSha256, r.nativeFrame.decoderBuild, r.analysisPlane?.component, r.analysisPlane?.bitDepth, r.analysisPlane?.normalization, r.analysisPlane?.coordinates, ...(["color_range", "color_space", "color_transfer", "color_primaries", "chroma_location"] as const).map(key => r.nativeFrame.streamColorDeclarations[key]) ];
  const comparable = !!a.analysisPlane && !!b.analysisPlane && JSON.stringify(domain(a)) === JSON.stringify(domain(b));
  const fields: [string, unknown, unknown][] = [["Native dimensions", [a.nativeFrame.width, a.nativeFrame.height], [b.nativeFrame.width, b.nativeFrame.height]], ["Selected native component", a.analysisPlane?.component ?? null, b.analysisPlane?.component ?? null], ["Mean code value", a.metrics?.summary.mean ?? null, b.metrics?.summary.mean ?? null], ["Population variance", a.metrics?.summary.variance ?? null, b.metrics?.summary.variance ?? null], ["Horizontal difference energy", a.metrics?.energy.horizontal.normalizedMeanSquaredDifference ?? null, b.metrics?.energy.horizontal.normalizedMeanSquaredDifference ?? null], ["Vertical difference energy", a.metrics?.energy.vertical.normalizedMeanSquaredDifference ?? null, b.metrics?.energy.vertical.normalizedMeanSquaredDifference ?? null]];
  for (const k of PIXEL_DOMAIN_LAGS) for (const axis of ["horizontal", "vertical"] as const) fields.push([`${axis} autocorrelation · lag ${k} px`, a.metrics?.autocorrelation.lags.find(l => l.lag === k)?.[axis].value ?? null, b.metrics?.autocorrelation.lags.find(l => l.lag === k)?.[axis].value ?? null]);
  return { comparable, reason: comparable ? null : "Measurements have unsupported or different method, decoder, component, range/transfer/color or normalization domains.", sameInputBytes: a.input.sha256 === b.input.sha256 && a.input.byteLength === b.input.byteLength, sameDimensions: a.nativeFrame.width === b.nativeFrame.width && a.nativeFrame.height === b.nativeFrame.height,
    rows: fields.map(([field, av, bv]) => ({ field, a: av, b: bv, equal: JSON.stringify(av) === JSON.stringify(bv) })), limitations: ["These are code-value measurements of selected native components, not a resampling or manipulation detector.", "Dimensions, crops and finite borders change the observations. No registration, matched-content assumption or causal attribution is made.", "Differences may reflect content, legitimate processing or encoding. Similarity does not establish authenticity.", "Unknown color/range/transfer declarations remain unknown; identical declarations do not prove physical comparability."] };
}
