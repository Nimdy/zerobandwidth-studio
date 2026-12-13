import type { ArtifactRef } from "./contracts";
import type { VideoInspectionReport, ExactVideoRational } from "./video-inspection-types";
import { parseVideoInspectionReport } from "./video-inspection-types";

export const VISUAL_CONTINUITY_POLICY = Object.freeze({ version: "visual-continuity/v1" as const });
/** Shown wherever the prerequisite is absent: in the instrument list and at the admission boundary. */
export const VISUAL_CONTINUITY_PREREQUISITE = "Visual Continuity requires a completed Video Inspection result for this source. Run Video Inspection first, then select its retained receipt.";
export const VISUAL_CONTINUITY_LIMITS = Object.freeze({ maxSelectedFrames: 16, maxPairs: 15, maxPixels: 4194304, minDimension: 16, maxDimension: 4096, maxNativeBytes: 134217728, maxReportBytes: 1048576, maxParentMaterialBytes: 131072, maxParameterBytes: 196608 });
export const VISUAL_CONTINUITY_INFERENCES = Object.freeze({ editing: "UNKNOWN", deletedFrames: "UNKNOWN", insertedFrames: "UNKNOWN", aiGeneration: "UNKNOWN", cameraMotionReconstruction: "UNKNOWN", authenticity: "UNKNOWN", tampering: "UNKNOWN", captureTime: "UNKNOWN", decodeOrder: "UNKNOWN" } as const);
export const VISUAL_CONTINUITY_COMPONENTS = ["gray", "R", "G", "B", "A", "Y", "U", "V"] as const;
export type VisualContinuityComponent = typeof VISUAL_CONTINUITY_COMPONENTS[number];
export interface VisualContinuityParent {
  receiptId: string; receiptSha256: string; receiptMaterialJson: string;
  specId: string; specSha256: string; specMaterialJson: string;
  evidenceId: string; reportArtifact: ArtifactRef;
  nativeArtifacts: ArtifactRef[]; displayArtifacts: ArtifactRef[]; supportArtifacts: ArtifactRef[];
}
export interface VisualContinuityParameters { policy: typeof VISUAL_CONTINUITY_POLICY; parent: VisualContinuityParent }
export interface VisualContinuityComponentMeasurement {
  component: VisualContinuityComponent; width: number; height: number;
  sampleCount: number; changedSampleCount: number; sumAbsoluteDifference: string; maximumAbsoluteDifference: number;
  changedSampleFraction: ExactVideoRational; meanAbsoluteDifference: ExactVideoRational;
}
export interface VisualContinuityPair {
  fromOrdinal: number; toOrdinal: number; fromNativeSha256: string; toNativeSha256: string;
  sameNativeBytes: boolean; components: VisualContinuityComponentMeasurement[];
}
export interface VisualContinuityReport {
  schema: "forensic-visual-continuity/v1"; method: "visual-continuity/v1"; methodSourceSha256: string;
  applicability: "APPLICABLE" | "NOT_APPLICABLE"; reason: string | null;
  parent: { caseId: string; receiptId: string; receiptSha256: string; specId: string; specSha256: string; evidenceId: string; sourceArtifact: ArtifactRef; reportArtifact: ArtifactRef };
  inspection: VideoInspectionReport;
  pairCoverage: { selectedFrameCount: number; adjacentPairCount: number; measuredPairCount: number; outsideInterval: "uninspected"; bridging: "none" };
  pairs: VisualContinuityPair[];
  inferences: typeof VISUAL_CONTINUITY_INFERENCES; limits: typeof VISUAL_CONTINUITY_LIMITS; limitations: string[];
}

const invalid = (message: string): never => { throw new Error(`Recorded visual continuity report: ${message}`); };
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join("\0") !== [...keys].sort().join("\0")) return invalid("Missing or unknown fields.");
  return value as Record<string, unknown>;
}
function integer(value: unknown, low: number, high: number): number {
  if (!Number.isSafeInteger(value) || Object.is(value, -0) || (value as number) < low || (value as number) > high) return invalid("Integer exceeds the fixed domain.");
  return value as number;
}
function sha(value: unknown): string { if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) return invalid("Missing SHA-256 identity."); return value; }
function uuid(value: unknown): string { if (typeof value !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)) return invalid("Missing canonical UUID."); return value; }
function exact(value: unknown): bigint { if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,19})$/.test(value)) return invalid("Missing exact unsigned integer."); return BigInt(value); }
export function sameContinuityValue(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameContinuityValue(v, b[i]));
  const keys = Object.keys(a).sort(); return sameContinuityValue(keys, Object.keys(b).sort()) && keys.every(k => sameContinuityValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
export function continuityRational(n: bigint, d: bigint): ExactVideoRational {
  if (n < BigInt(0) || d <= BigInt(0)) return invalid("Invalid unsigned ratio.");
  let a = n, b = d; while (b !== BigInt(0)) [a, b] = [b, a % b];
  return { numerator: String(n / a), denominator: String(d / a) };
}
export function parseVisualContinuityPolicy(value: unknown): { version: "visual-continuity/v1" } {
  const p = record(value, ["version"]); if (p.version !== VISUAL_CONTINUITY_POLICY.version) return invalid("Unknown method policy."); return { version: "visual-continuity/v1" };
}
export function visualContinuityComponentLayout(format: string, width: number, height: number): { component: VisualContinuityComponent; width: number; height: number }[] {
  if (format === "gray") return [{ component: "gray", width, height }];
  if (format === "rgb24" || format === "rgba") return (format === "rgba" ? ["R", "G", "B", "A"] : ["R", "G", "B"]).map(component => ({ component: component as VisualContinuityComponent, width, height }));
  const m = /^yuvj?(420|422|444)p$/.exec(format); if (!m) return [];
  const cw = m[1] === "444" ? width : Math.ceil(width / 2), ch = m[1] === "420" ? Math.ceil(height / 2) : height;
  return [{ component: "Y", width, height }, { component: "U", width: cw, height: ch }, { component: "V", width: cw, height: ch }];
}
export function parseContinuityArtifact(value: unknown): ArtifactRef {
  const a = record(value, ["id", "sha256", "byteLength", "role", "storage", "objectKey"]); uuid(a.id); sha(a.sha256); integer(a.byteLength, 0, 1073741824);
  if (a.objectKey !== a.sha256 || !["encoded-original", "native-decoded", "display-proxy", "analysis-report", "other"].includes(String(a.role)) || !["originals", "derived"].includes(String(a.storage)) || (a.storage === "originals") !== (a.role === "encoded-original")) return invalid("Artifact role/storage differs.");
  return a as unknown as ArtifactRef;
}
/** Validate exact arithmetic and existing F7.2 observations. Never decode or
 * calculate native measurements from the browser's display derivatives. */
export function parseVisualContinuityReport(value: unknown): VisualContinuityReport {
  if (new TextEncoder().encode(JSON.stringify(value) ?? "").byteLength > VISUAL_CONTINUITY_LIMITS.maxReportBytes) return invalid("Report exceeds one MiB.");
  const r = record(value, ["schema", "method", "methodSourceSha256", "applicability", "reason", "parent", "inspection", "pairCoverage", "pairs", "inferences", "limits", "limitations"]);
  if (r.schema !== "forensic-visual-continuity/v1" || r.method !== VISUAL_CONTINUITY_POLICY.version || !sameContinuityValue(r.limits, VISUAL_CONTINUITY_LIMITS) || !sameContinuityValue(r.inferences, VISUAL_CONTINUITY_INFERENCES)) return invalid("Method, limits or UNKNOWN inferences differ.");
  sha(r.methodSourceSha256);
  const inspection = parseVideoInspectionReport(r.inspection), count = inspection.frames.length;
  const p = record(r.parent, ["caseId", "receiptId", "receiptSha256", "specId", "specSha256", "evidenceId", "sourceArtifact", "reportArtifact"]);
  for (const k of ["caseId", "receiptId", "specId", "evidenceId"]) uuid(p[k]); for (const k of ["receiptSha256", "specSha256"]) sha(p[k]);
  const source = parseContinuityArtifact(p.sourceArtifact), report = parseContinuityArtifact(p.reportArtifact);
  if (source.storage !== "originals" || report.storage !== "derived" || report.role !== "analysis-report" || inspection.input.evidenceId !== p.evidenceId || inspection.input.sha256 !== source.sha256 || inspection.input.byteLength !== source.byteLength) return invalid("Parent source/report identity differs.");
  const layout = visualContinuityComponentLayout(inspection.nativeLayout.nativePixelFormat, inspection.nativeLayout.width, inspection.nativeLayout.height);
  const applicable = inspection.nativeLayout.bitDepth === 8 && layout.length > 0;
  const coverage = record(r.pairCoverage, ["selectedFrameCount", "adjacentPairCount", "measuredPairCount", "outsideInterval", "bridging"]);
  if (!sameContinuityValue(coverage, { selectedFrameCount: count, adjacentPairCount: count - 1, measuredPairCount: applicable ? count - 1 : 0, outsideInterval: "uninspected", bridging: "none" })) return invalid("Pair coverage differs from the parent interval.");
  if (!Array.isArray(r.pairs) || r.pairs.length !== (applicable ? count - 1 : 0)) return invalid("Adjacent pair count differs.");
  if (applicable ? r.applicability !== "APPLICABLE" || r.reason !== null : r.applicability !== "NOT_APPLICABLE" || typeof r.reason !== "string" || !r.reason.trim()) return invalid("Applicability is not explicit.");
  for (const [index, raw] of r.pairs.entries()) {
    const pair = record(raw, ["fromOrdinal", "toOrdinal", "fromNativeSha256", "toNativeSha256", "sameNativeBytes", "components"]), a = inspection.frames[index], b = inspection.frames[index + 1];
    if (pair.fromOrdinal !== a.outputOrdinal || pair.toOrdinal !== b.outputOrdinal || b.outputOrdinal !== a.outputOrdinal + 1 || pair.fromNativeSha256 !== a.outputSha256 || pair.toNativeSha256 !== b.outputSha256 || pair.sameNativeBytes !== inspection.adjacentIntervals[index].sameNativeBytes) return invalid("Pair ordering or native identities differ.");
    if (!Array.isArray(pair.components) || pair.components.length !== layout.length) return invalid("Native component coverage differs.");
    let anyChanged = false;
    for (const [componentIndex, rawComponent] of pair.components.entries()) {
      const c = record(rawComponent, ["component", "width", "height", "sampleCount", "changedSampleCount", "sumAbsoluteDifference", "maximumAbsoluteDifference", "changedSampleFraction", "meanAbsoluteDifference"]), expected = layout[componentIndex];
      if (c.component !== expected.component || c.width !== expected.width || c.height !== expected.height || c.sampleCount !== expected.width * expected.height) return invalid("Component identity, dimensions or sample count differ.");
      const n = BigInt(integer(c.sampleCount, 1, VISUAL_CONTINUITY_LIMITS.maxPixels)), changed = BigInt(integer(c.changedSampleCount, 0, Number(n))), sum = exact(c.sumAbsoluteDifference), maximum = integer(c.maximumAbsoluteDifference, 0, 255);
      if (sum < changed || sum > changed * BigInt(255) || sum < BigInt(maximum) || sum > changed * BigInt(maximum) || (changed === BigInt(0)) !== (maximum === 0) || (changed === BigInt(0)) !== (sum === BigInt(0))) return invalid("Component integer totals are inconsistent.");
      if (!sameContinuityValue(c.changedSampleFraction, continuityRational(changed, n)) || !sameContinuityValue(c.meanAbsoluteDifference, continuityRational(sum, n))) return invalid("Component rational does not equal its exact counts/sum.");
      if (changed > BigInt(0)) anyChanged = true;
    }
    if (pair.sameNativeBytes !== !anyChanged) return invalid("Full-native equality contradicts component differences.");
  }
  if (!Array.isArray(r.limitations) || !r.limitations.length || r.limitations.length > 64 || r.limitations.some(s => typeof s !== "string" || !s.trim() || s.length > 4096)) return invalid("Missing bounded scientific limitations.");
  return r as unknown as VisualContinuityReport;
}
