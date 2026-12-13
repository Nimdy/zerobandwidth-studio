/**
 * Trainer-view evidence, never a training gate (#185).
 * Pose is an estimate; no detection never means back. No learning floor is asserted.
 */
import { TRAINING_ITEM_KINDS, TRAINING_ROLES, type TrainingItemKind, type TrainingRole } from "@/lib/training/training-contract";

export const TRAINING_AUDIT_TRANSFORM = Object.freeze({
  id: "aitk-ecee894-bucket-v1",
  trainerCommit: "ecee894ed2b1f3716d9d7326693061ec1a3105bb",
  bucketScriptSha256: "0c690491050606fd0c3692f8b1bdb3cf20aba2f53de747358afdb656c185372f",
  resolution: 723,
  divisibility: 32,
} as const);

export const TRAINING_AUDIT_MODELS = Object.freeze({
  "det_10g.onnx": "5838f7fe053675b1c7a08b633df49e7af5495cee0493c7dcf6697200b85b5b91",
  "1k3d68.onnx": "df5c06b8a0c12e422b2ed8947b8869faa4105387f199c477af038aa01f9a45cc",
});

export type TrainingAuditItemStatus = "measured" | "no-face" | "transformed" | "source-conflict" | "unreadable" | "measurement-unavailable" | "unsupported-kind";
export interface TrainingAuditFace {
  readonly box: readonly [number, number, number, number];
  readonly widthPx: number;
  readonly heightPx: number;
  readonly confidence: number;
  readonly poseDeg: { readonly pitch: number; readonly yaw: number; readonly roll: number } | null;
}
export interface TrainingSetAuditItem {
  readonly itemId: string;
  readonly position: number;
  readonly kind: TrainingItemKind;
  readonly role: TrainingRole;
  readonly bytesSha256: string;
  readonly status: TrainingAuditItemStatus;
  readonly sourceSize: readonly [number, number] | null;
  readonly bucket: readonly [number, number] | null;
  readonly resize: readonly [number, number] | null;
  readonly crop: readonly [number, number] | null;
  readonly artifact: {
    readonly file: string;
    readonly sha256: string;
    readonly rgbSha256: string;
    readonly bytes: number;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly faces: readonly TrainingAuditFace[];
  readonly reason: string | null;
}
export interface TrainingSetAuditBatch {
  readonly version: 1;
  readonly status: "complete" | "partial";
  readonly transform: typeof TRAINING_AUDIT_TRANSFORM & { readonly pillowVersion: string };
  readonly instrument: {
    readonly status: "available" | "unavailable" | "not-requested";
    readonly name: "buffalo_l";
    /** Absent in historical reports; names the exact neutral helper bytes executed. */
    readonly codeSha256?: string;
    readonly models: Readonly<Record<string, string>>;
    readonly reason: string | null;
    readonly runtime?: {
      readonly insightfaceVersion: string;
      readonly onnxruntimeVersion: string;
      /** Absent in historical reports whose preprocessing thread count was not recorded. */
      readonly opencvVersion?: string;
      readonly opencvThreads?: 2;
      readonly intraOpThreads: 2;
      readonly interOpThreads: 1;
      readonly providers: readonly ["CPUExecutionProvider"];
    };
  };
  readonly items: readonly TrainingSetAuditItem[];
}
export interface TrainingSetAudit extends TrainingSetAuditBatch {
  readonly setId: string;
  readonly setDigest: string;
  readonly recipeId: string;
  readonly recipeDigest: string;
  readonly createdAt: string;
  readonly workerSha256: string;
}
export interface TrainingSetAuditEnvelope {
  readonly audit: TrainingSetAudit | null;
  readonly auditSha256: string | null;
  /** Current catalog metadata, never part of the immutable stored report. */
  readonly currentRecipeDigest?: string | null;
}

const SHA = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES: readonly TrainingAuditItemStatus[] = ["measured", "no-face", "transformed", "source-conflict", "unreadable", "measurement-unavailable", "unsupported-kind"];
const TRANSFORMED = new Set<TrainingAuditItemStatus>(["measured", "no-face", "transformed", "measurement-unavailable"]);

function invalid(message: string): never { throw new Error(`Invalid training set audit: ${message}`); }
function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(label);
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.length) invalid(label);
  return value;
}
function digest(value: unknown, label: string): string {
  const result = text(value, label);
  if (!SHA.test(result)) invalid(label);
  return result;
}
function uuid(value: unknown, label: string): string {
  const result = text(value, label);
  if (!UUID.test(result)) invalid(label);
  return result;
}
function number(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) invalid(label);
  return value;
}
function integer(value: unknown, label: string, minimum = 1): number {
  const result = number(value, label);
  if (!Number.isSafeInteger(result) || result < minimum) invalid(label);
  return result;
}
function nullableText(value: unknown, label: string): string | null {
  return value === null ? null : text(value, label);
}
function pair(value: unknown, label: string, minimum = 1): readonly [number, number] | null {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length !== 2) invalid(label);
  return Object.freeze([integer(value[0], label, minimum), integer(value[1], label, minimum)] as const);
}
function face(value: unknown): TrainingAuditFace {
  const row = object(value, "face");
  if (!Array.isArray(row.box) || row.box.length !== 4) invalid("face box");
  const box = Object.freeze(row.box.map((v) => number(v, "face box")) as [number, number, number, number]);
  const widthPx = number(row.widthPx, "face width");
  const heightPx = number(row.heightPx, "face height");
  const confidence = number(row.confidence, "confidence");
  if (widthPx <= 0 || heightPx <= 0 || confidence < 0 || confidence > 1
    || Math.abs(box[2] - box[0] - widthPx) > 0.001 || Math.abs(box[3] - box[1] - heightPx) > 0.001) invalid("face dimensions or confidence");
  const pose = row.poseDeg === null ? null : object(row.poseDeg, "pose");
  return Object.freeze({
    box, widthPx, heightPx, confidence,
    poseDeg: pose ? Object.freeze({ pitch: number(pose.pitch, "pitch"), yaw: number(pose.yaw, "yaw"), roll: number(pose.roll, "roll") }) : null,
  });
}
function item(value: unknown): TrainingSetAuditItem {
  const row = object(value, "item");
  const position = integer(row.position, "position");
  const bytesSha256 = digest(row.bytesSha256, "source digest");
  const kind = row.kind as TrainingItemKind;
  const role = row.role as TrainingRole;
  const status = row.status as TrainingAuditItemStatus;
  if (!TRAINING_ITEM_KINDS.includes(kind) || !TRAINING_ROLES.includes(role) || !STATUSES.includes(status)) invalid("kind, role or status");
  const sourceSize = pair(row.sourceSize, "source size");
  const bucket = pair(row.bucket, "bucket");
  const resize = pair(row.resize, "resize");
  const crop = pair(row.crop, "crop", 0);
  const artifactRow = row.artifact === null ? null : object(row.artifact, "artifact");
  const artifact = artifactRow ? Object.freeze({
    file: text(artifactRow.file, "artifact file"),
    sha256: digest(artifactRow.sha256, "artifact SHA"),
    rgbSha256: digest(artifactRow.rgbSha256, "RGB SHA"),
    bytes: integer(artifactRow.bytes, "artifact bytes"),
    width: integer(artifactRow.width, "artifact width"),
    height: integer(artifactRow.height, "artifact height"),
  }) : null;
  if (artifact && artifact.file !== `${String(position).padStart(4, "0")}-${bytesSha256.slice(0, 12)}.png`) invalid("artifact basename");
  if (TRANSFORMED.has(status)) {
    if (!artifact || !sourceSize || !bucket || !resize || !crop) invalid("transformed item lacks pixels or geometry");
    if (artifact.width !== bucket[0] || artifact.height !== bucket[1]
      || bucket.some((v) => v % 32 !== 0)
      || crop[0] + bucket[0] > resize[0] || crop[1] + bucket[1] > resize[1]) invalid("transformed geometry");
  } else if (artifact || sourceSize || bucket || resize || crop) invalid("untransformed item carries pixels");
  if (!Array.isArray(row.faces)) invalid("faces");
  const faces = Object.freeze(row.faces.map(face));
  if (status === "measured" ? faces.length === 0 : faces.length !== 0) invalid("faces disagree with status");
  if (kind === "take-clip" ? !["unsupported-kind", "source-conflict", "unreadable"].includes(status) : status === "unsupported-kind") invalid("clip scope");
  return Object.freeze({
    itemId: uuid(row.itemId, "item ID"), position, kind, role, bytesSha256, status,
    sourceSize, bucket, resize, crop, artifact, faces, reason: nullableText(row.reason, "item reason"),
  });
}

export function parseTrainingSetAuditBatch(value: unknown): TrainingSetAuditBatch {
  const row = object(value, "batch");
  if (row.version !== 1 || !["complete", "partial"].includes(row.status as string)) invalid("batch version or status");
  const transform = object(row.transform, "transform");
  for (const [key, expected] of Object.entries(TRAINING_AUDIT_TRANSFORM)) if (transform[key] !== expected) invalid(`transform ${key}`);
  const instrument = object(row.instrument, "instrument");
  if (instrument.name !== "buffalo_l" || !["available", "unavailable", "not-requested"].includes(instrument.status as string)) invalid("instrument identity");
  const models = object(instrument.models, "models");
  const modelHashes: Record<string, string> = {};
  for (const [name, sha] of Object.entries(models)) {
    if (!["det_10g.onnx", "1k3d68.onnx"].includes(name)) invalid("unexpected model");
    modelHashes[name] = digest(sha, "model digest");
  }
  if (instrument.status === "available") for (const [name, sha] of Object.entries(TRAINING_AUDIT_MODELS)) if (modelHashes[name] !== sha) invalid("available instrument model identity");
  let runtime: TrainingSetAuditBatch["instrument"]["runtime"];
  if (instrument.runtime !== undefined) {
    const source = object(instrument.runtime, "instrument runtime");
    if (source.intraOpThreads !== 2 || source.interOpThreads !== 1
      || !Array.isArray(source.providers) || source.providers.length !== 1
      || source.providers[0] !== "CPUExecutionProvider") invalid("instrument CPU session");
    const hasOpenCv = source.opencvVersion !== undefined || source.opencvThreads !== undefined;
    if (hasOpenCv && source.opencvThreads !== 2) invalid("instrument OpenCV session");
    runtime = Object.freeze({
      insightfaceVersion: text(source.insightfaceVersion, "InsightFace version"),
      onnxruntimeVersion: text(source.onnxruntimeVersion, "ONNX Runtime version"),
      ...(hasOpenCv ? { opencvVersion: text(source.opencvVersion, "OpenCV version"), opencvThreads: 2 as const } : {}),
      intraOpThreads: 2, interOpThreads: 1,
      providers: Object.freeze(["CPUExecutionProvider"] as const),
    });
  }
  if (!Array.isArray(row.items)) invalid("items");
  const items = Object.freeze(row.items.map(item));
  if (new Set(items.map((entry) => entry.itemId)).size !== items.length
    || new Set(items.map((entry) => entry.position)).size !== items.length) invalid("duplicate item");
  const partial = items.some((entry) => !["measured", "no-face", "transformed"].includes(entry.status));
  if (row.status !== (partial ? "partial" : "complete")) invalid("batch completeness");
  if (items.some((entry) => ["measured", "no-face"].includes(entry.status)) && instrument.status !== "available") invalid("measurement without an instrument");
  if (items.some((entry) => entry.status === "transformed") && instrument.status !== "not-requested") invalid("transform-only instrument");
  return Object.freeze({
    version: 1, status: row.status as "complete" | "partial",
    transform: Object.freeze({ ...TRAINING_AUDIT_TRANSFORM, pillowVersion: text(transform.pillowVersion, "Pillow version") }),
    instrument: Object.freeze({
      status: instrument.status as TrainingSetAuditBatch["instrument"]["status"], name: "buffalo_l",
      models: Object.freeze(modelHashes), reason: nullableText(instrument.reason, "instrument reason"),
      ...(instrument.codeSha256 === undefined ? {} : { codeSha256: digest(instrument.codeSha256, "face instrument code digest") }),
      ...(runtime ? { runtime } : {}),
    }),
    items,
  });
}

export function parseTrainingSetAudit(value: unknown): TrainingSetAudit {
  const row = object(value, "report");
  const createdAt = text(row.createdAt, "createdAt");
  if (!Number.isFinite(Date.parse(createdAt))) invalid("createdAt");
  return Object.freeze({
    ...parseTrainingSetAuditBatch(value),
    setId: uuid(row.setId, "set ID"), setDigest: digest(row.setDigest, "set digest"),
    recipeId: text(row.recipeId, "recipe ID"), recipeDigest: digest(row.recipeDigest, "recipe digest"),
    createdAt, workerSha256: digest(row.workerSha256, "worker digest"),
  });
}

/** Train items only. Multiple people do not silently become one subject. */
export function summarizeTrainingSetAudit(items: readonly TrainingSetAuditItem[]) {
  const train = items.filter((entry) => entry.role === "train");
  const measured = train.filter((entry) => entry.status === "measured" || entry.status === "no-face");
  const widths = measured.filter((entry) => entry.faces.length === 1).map((entry) => entry.faces[0].widthPx).sort((a, b) => a - b);
  const middle = Math.floor(widths.length / 2);
  return Object.freeze({
    trainItems: train.length,
    measuredItems: measured.length,
    noFaceItems: measured.filter((entry) => entry.faces.length === 0).length,
    multipleFaceItems: measured.filter((entry) => entry.faces.length > 1).length,
    unmeasuredItems: train.length - measured.length,
    poseEstimatedItems: measured.filter((entry) => entry.faces.some((entryFace) => entryFace.poseDeg !== null)).length,
    faceWidthsPx: widths.length ? Object.freeze({
      count: widths.length, min: widths[0],
      median: widths.length % 2 ? widths[middle] : (widths[middle - 1] + widths[middle]) / 2,
      max: widths[widths.length - 1],
    }) : null,
  });
}

/** Display bins only, not face-view labels or a learning threshold. Unknowns
 * include missing/ambiguous subjects; a failed face detection never means back.
 * Projection of immutable measured values: no report bytes are rewritten.
 */
export function trainingAuditPoseHistogram(items: readonly TrainingSetAuditItem[]) {
  const train = items.filter(item => item.role === "train");
  const upperBounds = [15, 45, 75, 90] as const;
  const axes = (["yaw", "pitch"] as const).map(axis => {
    const bins = upperBounds.map(upperAbsDegrees => ({ upperAbsDegrees, count: 0 }));
    let unknown = 0;
    for (const item of train) {
      const value = item.status === "measured" && item.faces.length === 1 ? item.faces[0].poseDeg?.[axis] : undefined;
      if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 90) { unknown++; continue; }
      bins.find(bin => Math.abs(value) <= bin.upperAbsDegrees)!.count++;
    }
    return Object.freeze({ axis, bins: Object.freeze(bins.map(bin => Object.freeze(bin))), unknown });
  });
  return Object.freeze({ trainItems: train.length, axes: Object.freeze(axes) });
}
