/** photo-normalization/v1 (forensics-server/photo_normalization.py): browser-safe policy and record readers.
 * The derivative is a declared, reoriented, resampled rendering of an acquired still; the original stays the evidence. */
export const PHOTO_NORMALIZATION_METHOD = "photo-normalization/v1";
export const PHOTO_NORMALIZATION_SCHEMA = "forensic-photo-normalization/v1";
/** 1024 px is the compatibility default (F4 frame selection refuses larger frames); 2048 is the largest declared bound. */
export const PHOTO_NORMALIZATION_MAX_LONG_SIDE = 2048;
export const PHOTO_NORMALIZATION_POLICY = Object.freeze({ version: "photo-normalization-policy/v1", maxLongSide: 1024, kernel: "area", applyOrientation: true });
export const PHOTO_NORMALIZATION_LIMITS = Object.freeze({ maxInputBytes: 128 * 1024 ** 2, maxPixels: 50331648 });
export const PHOTO_PRIOR_LABEL = "declared metadata prior, not a calibration";
export const PHOTO_NORMALIZATION_OUTPUTS = Object.freeze({ png: "normalized.png", planes: "normalized-rgb24.raw", record: "normalization.json" });

type Bytes = { readonly sha256: string; readonly byteLength: number };
const stable = (v: unknown): string => Array.isArray(v) ? `[${v.map(stable).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v);
/** The hash chain a sealed normalization record must close: acquired original -> record -> adopted PNG and planes.
 * Returns the first break in plain words, or null. Pure, so the adoption path and its test share it. */
export function photoNormalizationChainProblem(value: unknown, expected: { readonly source: Bytes & { readonly evidenceId: string }; readonly policy: unknown; readonly png: Bytes; readonly planes: Bytes }): string | null {
  const o = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
  const r = o(value);
  if (!r || r.schema !== PHOTO_NORMALIZATION_SCHEMA || r.method !== PHOTO_NORMALIZATION_METHOD) return "The normalization record has an unsupported schema or method.";
  if (stable(r.policy) !== stable(expected.policy)) return "The normalization record's policy differs from the frozen specification.";
  const source = o(r.source), check = o(source?.unchangedCheck);
  if (!source || source.evidenceId !== expected.source.evidenceId || source.sha256 !== expected.source.sha256 || source.byteLength !== expected.source.byteLength) return "The normalization record names a different original than the acquired evidence.";
  if (!check || check.equalToAcquired !== true || check.sha256BeforeDecode !== expected.source.sha256 || check.sha256AfterOutputs !== expected.source.sha256) return "The normalization record does not show the original unchanged before and after decoding.";
  const outputs = o(r.outputs), png = o(outputs?.png), planes = o(outputs?.planes), frame = o(r.frame), operations = Array.isArray(r.operations) ? r.operations.map(o) : [];
  if (!png || png.basename !== PHOTO_NORMALIZATION_OUTPUTS.png || png.sha256 !== expected.png.sha256 || png.byteLength !== expected.png.byteLength) return "The recorded PNG differs from the adopted derivative.";
  if (!planes || planes.basename !== PHOTO_NORMALIZATION_OUTPUTS.planes || planes.sha256 !== expected.planes.sha256 || planes.byteLength !== expected.planes.byteLength) return "The recorded rgb24 planes differ from the adopted derivative.";
  if (!frame || frame.outputSha256 !== expected.planes.sha256 || frame.sourceEvidenceId !== expected.source.evidenceId || o(frame.displayProxy)?.sha256 !== expected.png.sha256) return "The recorded frame differs from the adopted derivatives.";
  const encode = operations.find(op => op?.operation === "encode"), decode = operations.find(op => op?.operation === "png-decode");
  if (!encode || o(encode.output)?.sha256 !== expected.png.sha256 || !decode || o(decode.input)?.sha256 !== expected.png.sha256 || o(decode.output)?.sha256 !== expected.planes.sha256) return "The recorded operations do not chain the original to the adopted outputs.";
  const prior = o(r.intrinsicsPrior);
  if (!prior || (prior.status === "declared-metadata-prior" ? prior.label !== PHOTO_PRIOR_LABEL : prior.status !== "unknown" || typeof prior.reason !== "string")) return "The focal prior is neither labelled as a declared metadata prior nor recorded as unknown.";
  return null;
}

export class PhotoPolicyError extends Error { readonly status = 400; readonly code = "invalid-photo-normalization-policy"; }

export function parsePhotoNormalizationParameters(value: unknown): { version: string; maxLongSide: number; kernel: string; applyOrientation: boolean } {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== "applyOrientation,kernel,maxLongSide,version") throw new PhotoPolicyError("Photo normalization policy has missing or unknown fields.");
  const r = value as Record<string, unknown>;
  if (r.version !== PHOTO_NORMALIZATION_POLICY.version) throw new PhotoPolicyError("Unknown photo normalization policy version.");
  if (typeof r.maxLongSide !== "number" || !Number.isSafeInteger(r.maxLongSide) || r.maxLongSide < 32 || r.maxLongSide > PHOTO_NORMALIZATION_MAX_LONG_SIDE) throw new PhotoPolicyError(`The declared long-side bound must be an integer from 32 to ${PHOTO_NORMALIZATION_MAX_LONG_SIDE} pixels.`);
  if (r.kernel !== "area") throw new PhotoPolicyError("Only the declared area resampling kernel is supported.");
  if (r.applyOrientation !== true) throw new PhotoPolicyError("EXIF orientation is always applied and recorded.");
  return { version: r.version, maxLongSide: r.maxLongSide, kernel: "area", applyOrientation: true };
}
