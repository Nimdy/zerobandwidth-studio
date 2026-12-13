import { forensicHash } from "./canonical";
import {
  type AnyGeneratorCameraAdmission, type AnyGeneratorSpatialDataset,
} from "./generator-camera-contracts";
import type { SpatialDatasetPolicy } from "./spatial-parameters";
import {
  GENERATOR_SPATIAL_SCOPE, SPATIAL_COORDINATES, type SpatialCamera, type SpatialCoverageV2, type SpatialDataset, type SpatialTraining,
} from "./spatial-types";

export const GENERATOR_LIMITATIONS = [
  "Generator cameras are sealed ground-truth poses for a controlled synthetic qualification fixture, not F4-solved production cameras.",
  "No full-view sparse coordinates, feature tracks, image statistics or held-out pixels are permitted training inputs.",
  "A good appearance fit does not establish correct geometry, authenticity or absence of synthesis.",
  "Masks are analyst declarations, not automatic detection of motion, reflections, transparency or lighting changes.",
  "Validation is report-only; the final iteration is fixed before training. Held-out results must not select a checkpoint.",
  "trainingAuthorized remains false on the generator dataset; qualification trains through the closed generator-scope path.",
] as const;
export const GENERATOR_CAMERA_SUPPORT = {
  connectedComponents: 1, rotationOnly: false, staticSceneSupport: "supported" as const,
  intrinsicsStable: true, degeneracies: [] as const, medianTriangulationAngleDegrees: null,
};
const GENERATOR_DATASET_SCHEMAS = {
  "forensic-spatial-generator-dataset/v1": "forensic-generator-camera-admission/v1",
  "forensic-spatial-q2-generator-dataset/v1": "forensic-q2-generator-camera-admission/v1",
} as const;
const NEAR_HULL_LIMIT = 0.10;
const ANGULAR_EXTRA_DEG = 25;

function fail(message: string): never { throw new Error(message); }
function slimCamera(camera: SpatialCamera): SpatialCamera {
  return { model: camera.model, params: camera.params, worldToCameraR: camera.worldToCameraR, worldToCameraT: camera.worldToCameraT, center: camera.center };
}
function generatorCamera(camera: SpatialCamera) {
  return {
    ...slimCamera(camera),
    intrinsicsSource: { status: "known", source: "generator-pinhole-v1", uncertainty: "exact generator parameters" },
    trackCount: 0, reprojectionRmsPx: null,
  };
}
function masksFor(policy: SpatialDatasetPolicy, frameId: string) {
  return policy.masks.filter(mask => mask.frameId === frameId).map(({ frameId: _frameId, ...mask }) => structuredClone(mask));
}

export function freezeGeneratorDataset(
  admission: Pick<AnyGeneratorCameraAdmission, "id"> & { readonly schema?: string },
  generatorDataset: AnyGeneratorSpatialDataset,
  policy: SpatialDatasetPolicy,
  sourceGeometrySha256?: string,
): { dataset: SpatialDataset; training: SpatialTraining } {
  const expectedAdmission = GENERATOR_DATASET_SCHEMAS[generatorDataset.schema];
  if (!expectedAdmission) fail("Unsupported generator dataset schema");
  if (admission.schema !== undefined && admission.schema !== expectedAdmission) fail("Generator admission schema does not match dataset");
  if (generatorDataset.cameraAuthority.admissionId !== admission.id) fail("Generator freeze admission identity differs");
  if (generatorDataset.scope !== GENERATOR_SPATIAL_SCOPE) fail("Unsupported generator spatial coordinate contract");
  if (generatorDataset.trainingAuthorized !== false) fail("Generator dataset trainingAuthorized must remain false");
  if (generatorDataset.frames.length !== 12) fail("Generator freeze requires the sealed twelve-view fixture");
  if (forensicHash(policy) !== forensicHash(generatorDataset.policy)) fail("Generator freeze policy differs from the sealed dataset policy");
  const split = new Map<string, "train" | "validation" | "held-out">();
  for (const id of policy.trainFrameIds) split.set(id, "train");
  for (const id of policy.validationFrameIds) split.set(id, "validation");
  for (const id of policy.heldOutFrameIds) split.set(id, "held-out");
  if (split.size !== 12 || generatorDataset.frames.some(frame => !split.has(frame.frameId))) fail("Every generator frame must belong to exactly one frozen split");
  const rows = generatorDataset.frames.map(frame => {
    const group = split.get(frame.frameId)!;
    if (frame.split !== group) fail("Generator frame split differs from policy");
    if (frame.sourceIdentity.id !== frame.frameId) fail("Generator frame differs from its source identity");
    return {
      frameId: frame.frameId, sourceIdentity: structuredClone(frame.sourceIdentity),
      camera: generatorCamera(frame.camera), split: group, masks: masksFor(policy, frame.frameId),
    };
  });
  const sourceSha = sourceGeometrySha256 ?? forensicHash(generatorDataset);
  const dataset = {
    schema: "forensic-spatial-dataset/v1" as const, sourceGeometrySha256: sourceSha, sourceGeometryReceiptId: admission.id,
    coordinateSystem: structuredClone(SPATIAL_COORDINATES), scope: GENERATOR_SPATIAL_SCOPE, policy: structuredClone(policy),
    frames: rows, excluded: [] as const, cameraSupport: structuredClone(GENERATOR_CAMERA_SUPPORT), limitations: [...GENERATOR_LIMITATIONS],
  };
  const training = {
    schema: "forensic-spatial-training/v1" as const, datasetSha256: forensicHash(dataset), sourceGeometrySha256: sourceSha,
    scope: GENERATOR_SPATIAL_SCOPE, coordinateSystem: structuredClone(SPATIAL_COORDINATES), seed: policy.seed,
    initialization: "train-camera-frustum-v1" as const,
    frames: rows.filter(row => row.split === "train").map(row => {
      const identity = row.sourceIdentity;
      return {
        frameId: row.frameId, sourceEvidenceId: identity.sourceEvidenceId as string, nativeSha256: identity.nativeSha256 as string,
        displaySha256: identity.displaySha256 as string, width: identity.width as number, height: identity.height as number,
        pts: identity.pts as string | null, timeBaseNumerator: identity.timeBaseNumerator as string | null,
        timeBaseDenominator: identity.timeBaseDenominator as string | null, camera: slimCamera(row.camera), masks: row.masks,
      };
    }),
    limitations: [...GENERATOR_LIMITATIONS],
  };
  return { dataset: dataset as unknown as SpatialDataset, training: training as unknown as SpatialTraining };
}

export function coverageContractMessage(coverage: SpatialCoverageV2, dataset: SpatialDataset): string | null {
  if (coverage.perFrame.length !== dataset.frames.length) return "Coverage omitted or rewrote frames.";
  const train = dataset.frames.filter(frame => frame.split === "train");
  if (train.length < 3) return "Coverage requires at least three TRAIN cameras.";
  let baseline = 0;
  for (let i = 0; i < train.length; i++) {
    const a = train[i]!.camera.center;
    for (let j = i + 1; j < train.length; j++) {
      const b = train[j]!.camera.center;
      if (!a || !b) return "Coverage TRAIN camera center is missing.";
      baseline = Math.max(baseline, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
  }
  if (!(Math.abs(coverage.baseline - baseline) <= 1e-6)) return "Coverage baseline differs from TRAIN camera centers.";
  const insufficient = coverage.perFrame.some(row => row.coverageClass === "insufficient");
  if (insufficient && coverage.perFrame.some(row => row.coverageClass !== "insufficient")) return "Insufficient parallax must apply to every view.";
  for (let i = 0; i < dataset.frames.length; i++) {
    const frame = dataset.frames[i]!, row = coverage.perFrame[i]!;
    if (row.frameId !== frame.frameId || row.split !== frame.split) return "Coverage frame identity differs from the frozen dataset.";
    if (insufficient) continue;
    const hullClass = row.dHullOverB === 0 ? "in-hull" : row.dHullOverB <= NEAR_HULL_LIMIT ? "near-hull" : "extra-arc";
    const promoted = hullClass !== "extra-arc" && row.minAngleDegToTrain > ANGULAR_EXTRA_DEG ? "extra-arc" : hullClass;
    if (row.coverageClass !== promoted) return "Coverage class disagrees with d_hull/B and angular promotion.";
    if (frame.split === "train" && row.coverageClass !== "in-hull") return "TRAIN cameras must remain in-hull.";
  }
  return null;
}
