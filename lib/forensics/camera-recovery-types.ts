/** Browser-safe view of the synthetic camera-recovery experiments (SYN-1, SYN-1b): cameras F4 recovered from synthetic
 * images alone, beside the generator cameras used afterwards as an oracle. Everything here is produced by the server from
 * hash-verified sealed receipts and the existing qualification comparator; the browser only draws and labels it. Each
 * experiment is its own record over its own photographs; they are compared side by side, never merged. */

export const CAMERA_RECOVERY_ENDPOINT = "/api/forensics/research-scenes/lego-30k/camera-recovery";
export const CAMERA_RECOVERY_SCHEMA = "forensic-camera-recovery-view/v1";
export const SYN1_EXPERIMENT_ID = "syn1-lego-30k-image-only/v1";
export const SYN1B_EXPERIMENT_ID = "syn1b-lego-30k-dense-arc/v1";
/** Registry order is display order. */
export const RECOVERY_EXPERIMENTS = [
  { id: SYN1_EXPERIMENT_ID, short: "SYN-1", label: "SYN-1 · ring" },
  { id: SYN1B_EXPERIMENT_ID, short: "SYN-1b", label: "SYN-1b · dense arc" },
] as const;
export type RecoveryExperimentId = typeof RECOVERY_EXPERIMENTS[number]["id"];
export const experimentShort = (id: string) => RECOVERY_EXPERIMENTS.find(e => e.id === id)?.short ?? id;

export type Vec3 = [number, number, number];
export type RecoveryCameraState = "registered" | "unregistered" | "rejected";

export interface RecoveryCamera {
  cameraId: string; imageSha256: string; frameId: string; f3ReceiptId: string;
  state: RecoveryCameraState; reasons: string[];
  /** Generator camera centre: oracle, never an analyzer input. */
  oracleCenter: Vec3;
  /** F4's camera, carried into oracle coordinates by the one fitted Sim(3). Null when F4 recovered no centre. */
  alignedCenter: Vec3 | null; alignedCorners: Vec3[] | null;
  /** Synthetic scene units, and as a share of the oracle centre RMS radius. */
  centreError: number | null; centreErrorNormalized: number | null; orientationErrorDegrees: number | null;
  focalPx: number | null; oracleFocalPx: number; trackCount: number | null; reprojectionRmsPx: number | null;
  /** From F4's own pair records (image-only): supplied photographs this one shares at least 15 geometric inliers with. */
  matchedWith: { cameraId: string; inliers: number }[];
}

export interface RecoveryMetrics {
  normalizedCentreRms: number | null; centreRms: number | null; centreMedian: number | null; centreMax: number | null;
  orientationRmsDegrees: number | null; orientationMaxDegrees: number | null;
  relativeRotationRmsDegrees: number | null; translationDirectionRmsDegrees: number | null;
  alignmentScale: number | null; oracleRadius: number | null;
}

export interface RecoveryArm {
  id: string; label: string; intrinsicsMode: "assumed" | "estimated"; completion: string;
  receiptId: string; experimentId: string; geometrySha256: string | null;
  selected: number; registered: number; components: number | null; aligned: boolean;
  /** How many cameras the one Sim(3) was fitted to. Seven parameters; three cameras leave two redundant constraints. */
  alignmentCameras: number;
  /** Where those cameras stand: RMS distance of their oracle centres from their centroid, and their widest angular separation. */
  alignmentSpread: { rmsRadius: number | null; maxSeparationDegrees: number | null };
  metrics: RecoveryMetrics; cameras: RecoveryCamera[];
  points: { count: number; positions: number[] } | null;
  diagnostics: string[]; failure: string[];
}

/** What part of the scene an experiment's photographs cover, from the oracle after the run. */
export interface RecoveryCoverage {
  kind: "ring" | "arc"; split: "train" | "test";
  /** Neighbour separations in degrees: around the ring in azimuth order, or along the arc in supply order. */
  adjacentSeparationsDegrees: number[]; arcLengthDegrees: number; endpointSeparationDegrees: number | null;
  elevationRangeDegrees: [number, number]; description: string;
}

export interface ArcAdjacency {
  position: number; from: string; to: string; separationDegrees: number; candidate: number; accepted: number; inliers: number;
  supported: boolean; bothRegistered: boolean; relativeRotationErrorDegrees: number | null; translationDirectionErrorDegrees: number | null;
}
export interface ArcArmMeasures {
  id: string; completion: string; category?: string;
  distribution?: { registeredPositions: number[]; registered: number; of: number; registeredSpanDegrees: number; arcLengthDegrees: number;
    startRegionRegistered: boolean; endRegionRegistered: boolean; longestUnregisteredRun: number; distributed: boolean };
  adjacency?: ArcAdjacency[];
  adjacencySummary?: { supported: number; of: number; longestSupportedChain: number; supportedWithUnregisteredCamera: number; unsupported: number };
  featureSupport?: { pairsWith15Inliers: number; pairs: number };
  performance: { wallSeconds: number; cpuUserSeconds: number; maxResidentBytes: number };
}
/** SYN-1b's preregistered measures, bound with its record. */
export interface ArcMeasures { label: string; sha256: string; order: string[]; decision: { category: string | null; readFrom: string; standing: string }; arms: ArcArmMeasures[] }

export interface CameraRecoveryView {
  schema: typeof CAMERA_RECOVERY_SCHEMA; experimentId: RecoveryExperimentId; label: string;
  standing: { source: "SYNTHETIC_SOURCE"; reconstruction: "F4_IMAGE_ONLY"; oracle: "GENERATOR_CAMERAS_EVALUATION_ONLY"; qualification: "UNQUALIFIED" };
  caseId: string; bindingSha256: string; preregistrationSha256: string; evaluationSha256: string; oracleSha256: string;
  comparatorSha256: string; analyzer: { implementationSha256: string; environmentSha256: string };
  selection: { rule: string; receiptId: string; supplied: string[]; orderRule: string };
  coverage: RecoveryCoverage;
  /** What the split names mean, when an experiment borrows photographs from another split's role. */
  roles: Record<string, string> | null;
  arms: RecoveryArm[];
  repeat: { available: boolean; byteIdentical: boolean | null; sameRegisteredSet: boolean | null; normalizedCentreDiscrepancyMax: number | null; orientationDiscrepancyMaxDegrees: number | null };
  referenceBounds: { registeredShare: number; normalizedCentreRms: number; relativeRotationRmsDegrees: number; translationDirectionRmsDegrees: number; note: string };
  /** Computed after the preregistered evaluation, from the oracle: not a preregistered metric. */
  posthoc: { label: string; sha256: string; bands: { band: string; pairs: number; with15Inliers: number; medianInliers: number | null }[]; findings: string[];
    /** The default arm's alignment refitted to its contiguous registered run, and where every registered camera then lands. Post-hoc. */
    refit: { run: string[]; placed: Record<string, { inRun: boolean; centreError: number; orientationErrorDegrees: number; nearestTrueCamera: string }> } | null } | null;
  arc: ArcMeasures | null;
  limitations: string[];
}

export type CameraRecoveryResponse = { experimentId: string; label: string } & ({ available: true; view: CameraRecoveryView } | { available: false; reason: string });
export type CameraRecoveryList = { experiments: CameraRecoveryResponse[] };

/** The arms an investigator can draw. The repeat is consistency evidence, shown as such, not a third picture. */
export const DRAWN_ARMS = ["A-default", "B-estimated"] as const;

function parseOne(value: CameraRecoveryResponse): CameraRecoveryResponse {
  const known = RECOVERY_EXPERIMENTS.find(e => e.id === value?.experimentId);
  if (!known) throw new Error("Camera recovery record names an unknown experiment.");
  if (value.available === false && typeof value.reason === "string") return value;
  const view = (value as { view?: CameraRecoveryView }).view;
  if (value.available !== true || !view || view.schema !== CAMERA_RECOVERY_SCHEMA || view.experimentId !== known.id
    || view.standing?.reconstruction !== "F4_IMAGE_ONLY" || view.standing.oracle !== "GENERATOR_CAMERAS_EVALUATION_ONLY" || view.standing.qualification !== "UNQUALIFIED"
    || !Array.isArray(view.arms) || !Array.isArray(view.selection?.supplied) || !view.coverage || !["ring", "arc"].includes(view.coverage.kind))
    throw new Error(`Camera recovery record differs from the ${known.short} contract.`);
  return value;
}

/** Each experiment is checked on its own; a malformed one is reported as unavailable with the reason, never dropped silently. */
export function parseCameraRecoveries(data: unknown): CameraRecoveryResponse[] {
  const list = (data as CameraRecoveryList)?.experiments;
  if (!Array.isArray(list)) throw new Error("Camera recovery response is not an experiment list.");
  return list.map(item => {
    try { return parseOne(item); }
    catch (error) { return { experimentId: String(item?.experimentId ?? "unknown"), label: String(item?.label ?? "unknown"), available: false as const, reason: error instanceof Error ? error.message : String(error) }; }
  });
}

/** Per supplied camera, the arm's record; null for cameras the experiment never supplied. */
export function recoveryFor(arm: RecoveryArm | null, cameraId: string): RecoveryCamera | null {
  return arm?.cameras.find(c => c.cameraId === cameraId) ?? null;
}
