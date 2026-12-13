import "server-only";
import { ForensicError, forensicId, forensicRecord, type ExperimentSpec, type ForensicReceipt } from "./contracts";
import { parseGeometryArtifact, type GeometryArtifact } from "./geometry-types";
import { validateGeometryOutputs } from "./geometry-read-server";
import { spatialReceipt, spatialReport, spatialLineageError } from "./spatial-read-server";
import { requireSpatialCameraSupport, spatialCameraFromGeometry, type SpatialCamera } from "./spatial-types";
import { validateDatasetAdmissionJoin, validateQ2DatasetAdmissionJoin, type AnyGeneratorCameraAdmission, type AnyGeneratorSpatialDataset } from "./generator-camera-contracts";

export type F5CameraSource =
  | { readonly authorityType: "F4_SOLVED"; readonly sourceReceiptId: string }
  | { readonly authorityType: "GENERATOR_GROUND_TRUTH"; readonly cameraAdmissionId: string; readonly datasetId: string };
export interface F5CameraFrame {
  readonly frameId: string; readonly sourceEvidenceId: string;
  readonly nativeSha256: string; readonly displaySha256: string;
  readonly width: number; readonly height: number; readonly camera: SpatialCamera;
}
export interface F4CameraInputs {
  readonly authorityType: "F4_SOLVED";
  readonly authority: { readonly receiptId: string; readonly receiptSha256: string; readonly geometrySha256: string };
  readonly frames: readonly F5CameraFrame[];
  readonly receipt: ForensicReceipt; readonly spec: ExperimentSpec;
  readonly source: Awaited<ReturnType<typeof spatialReport>>; readonly geometry: GeometryArtifact;
}
export interface GeneratorCameraInputs {
  readonly authorityType: "GENERATOR_GROUND_TRUTH";
  readonly authority: { readonly admissionId: string; readonly admissionSha256: string; readonly datasetId: string; readonly datasetSha256: string };
  readonly frames: readonly F5CameraFrame[];
  readonly admission: AnyGeneratorCameraAdmission; readonly dataset: AnyGeneratorSpatialDataset;
}
export type F5CameraInputs = F4CameraInputs | GeneratorCameraInputs;

function source(value: unknown): F5CameraSource {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ForensicError("An explicit camera authority is required.");
  const kind = (value as Record<string, unknown>).authorityType;
  if (kind === "F4_SOLVED") {
    const r = forensicRecord(value, ["authorityType", "sourceReceiptId"], "F4 camera source"); forensicId(r.sourceReceiptId);
    return { authorityType: kind, sourceReceiptId: r.sourceReceiptId as string };
  }
  if (kind === "GENERATOR_GROUND_TRUTH") {
    const r = forensicRecord(value, ["authorityType", "cameraAdmissionId", "datasetId"], "Generator camera source");
    forensicId(r.cameraAdmissionId); forensicId(r.datasetId);
    return { authorityType: kind, cameraAdmissionId: r.cameraAdmissionId as string, datasetId: r.datasetId as string };
  }
  throw new ForensicError("This camera authority has no implemented admission path.");
}

export function resolveF5CameraInputs(caseId: string, input: Extract<F5CameraSource, { authorityType: "F4_SOLVED" }>): Promise<F4CameraInputs>;
export function resolveF5CameraInputs(caseId: string, input: Extract<F5CameraSource, { authorityType: "GENERATOR_GROUND_TRUTH" }>): Promise<GeneratorCameraInputs>;
export function resolveF5CameraInputs(caseId: string, input: unknown): Promise<F5CameraInputs>;
/** Camera authority survives normalization. Resolving cameras grants no training
 * permission and creates no F4 receipt or scientific execution. */
export async function resolveF5CameraInputs(caseId: string, input: unknown): Promise<F5CameraInputs> {
  forensicId(caseId); const selected = source(input);
  if (selected.authorityType === "F4_SOLVED") {
    const { receipt, spec } = spatialReceipt(selected.sourceReceiptId, caseId, "scene-geometry");
    await validateGeometryOutputs(spec, receipt.attemptId, receipt.outputs);
    const report = await spatialReport(receipt, "geometry.json"), geometry = parseGeometryArtifact(report.value);
    requireSpatialCameraSupport(geometry.support);
    const frames = geometry.frames.filter(frame => frame.state === "registered" && frame.camera).map(frame => {
      if (frame.width < 16 || frame.height < 16 || frame.width > 1024 || frame.height > 1024) spatialLineageError("Spatial V1 requires native display dimensions within 16..1024; no implicit resizing.");
      return { frameId: frame.id, sourceEvidenceId: frame.sourceEvidenceId, nativeSha256: frame.nativeSha256,
        displaySha256: frame.displayProxySha256, width: frame.width, height: frame.height, camera: spatialCameraFromGeometry(frame.camera!) };
    });
    return { authorityType: selected.authorityType, authority: { receiptId: receipt.id, receiptSha256: receipt.receiptSha256, geometrySha256: report.output.sha256 },
      frames, receipt, spec, source: report, geometry };
  }
  // The generator branch revalidates stored source artifacts and qualification.
  // Loading it only here leaves the established F4 reader independent of the
  // new metadata writer and avoids giving provenance filesystem grants.
  const { revalidateGeneratorCameraAdmission } = await import("./generator-camera-admission-server");
  const { admission, dataset } = await revalidateGeneratorCameraAdmission(selected.cameraAdmissionId);
  if (admission.schema === "forensic-q2-generator-camera-admission/v1") validateQ2DatasetAdmissionJoin(dataset, admission);
  else validateDatasetAdmissionJoin(dataset, admission);
  if (admission.id !== selected.cameraAdmissionId || admission.caseId !== caseId || dataset.caseId !== caseId || dataset.id !== selected.datasetId) {
    spatialLineageError("Generator cameras must name their exact admitted dataset in this case.");
  }
  return { authorityType: selected.authorityType,
    authority: { admissionId: admission.id, admissionSha256: admission.admissionSha256, datasetId: dataset.id, datasetSha256: dataset.datasetSha256 },
    frames: dataset.frames.map(frame => ({ frameId: frame.frameId, sourceEvidenceId: frame.sourceIdentity.sourceEvidenceId,
      nativeSha256: frame.sourceIdentity.nativeSha256, displaySha256: frame.sourceIdentity.displaySha256,
      width: frame.sourceIdentity.width, height: frame.sourceIdentity.height, camera: frame.camera })), admission, dataset };
}
