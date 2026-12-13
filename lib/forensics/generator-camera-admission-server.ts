import "server-only";
import { randomUUID } from "node:crypto";
import { canonicalForensicJson } from "./canonical";
import { ForensicError, forensicId } from "./contracts";
import { buildGeneratorSpatialDataset, sealGeneratorCameraAdmission, validateDatasetAdmissionJoin, validateQ2DatasetAdmissionJoin } from "./generator-camera-contracts";
import { commitGeneratorCameraAdmission, readGeneratorCameraAdmission, readGeneratorSpatialDataset } from "./generator-camera-store";
import { validateGeneratorCameraRequest, type GeneratorCameraRequest } from "./generator-camera-validation";

/** This metadata promotion creates no analyzer execution, worker job or GPU
 * reservation. One execution authority must never be invented to describe it. */
export async function admitGeneratorCameras(input: unknown) {
  const material = await validateGeneratorCameraRequest(input);
  const admission = sealGeneratorCameraAdmission({ ...material, id: randomUUID(), datasetId: randomUUID(), createdAt: new Date().toISOString() });
  return commitGeneratorCameraAdmission(admission, buildGeneratorSpatialDataset(admission));
}

/** Stored self-consistency is insufficient: consumers also rejoin the reviewed
 * generator source and current bytes, including all native observation receipts. */
export async function revalidateQ2GeneratorCameraAdmission(id: string) {
  forensicId(id);
  const admission = readGeneratorCameraAdmission(id);
  if (!admission) throw new ForensicError("Generator camera admission not found.", 404, "camera-admission-missing");
  if (admission.schema !== "forensic-q2-generator-camera-admission/v1") throw new ForensicError("Stored camera admission is not the Q2 qualification schema.", 409, "camera-admission-lineage");
  const dataset = readGeneratorSpatialDataset(admission.datasetId);
  if (!dataset) throw new ForensicError("Generator camera dataset not found.", 409, "camera-dataset-missing");
  if (dataset.schema !== "forensic-spatial-q2-generator-dataset/v1") throw new ForensicError("Stored camera dataset is not the Q2 qualification schema.", 409, "camera-admission-lineage");
  validateQ2DatasetAdmissionJoin(dataset, admission);
  return { admission, dataset };
}

export async function revalidateGeneratorCameraAdmission(id: string) {
  forensicId(id);
  const stored = readGeneratorCameraAdmission(id);
  if (stored?.schema === "forensic-q2-generator-camera-admission/v1") return revalidateQ2GeneratorCameraAdmission(id);
  const admission = stored;
  if (!admission) throw new ForensicError("Generator camera admission not found.", 404, "camera-admission-missing");
  if (admission.schema !== "forensic-generator-camera-admission/v1") throw new ForensicError("Stored camera admission is not the D2 generator schema.", 409, "camera-admission-lineage");
  const dataset = readGeneratorSpatialDataset(admission.datasetId);
  if (!dataset) throw new ForensicError("Generator camera dataset not found.", 409, "camera-dataset-missing");
  if (dataset.schema !== "forensic-spatial-generator-dataset/v1") throw new ForensicError("Stored camera dataset is not the D2 generator schema.", 409, "camera-admission-lineage");
  const request: GeneratorCameraRequest = {
    caseId: admission.caseId, qualificationId: admission.qualificationId, authorityType: admission.authorityType,
    fixtureId: admission.fixtureId, preparedDatasetId: admission.preparedDatasetId, cameraManifestSha256: admission.evidence.cameras.sha256,
    sourceReceiptIds: admission.frames.map(frame => frame.sourceIdentity.receiptId),
  };
  const material = await validateGeneratorCameraRequest(request);
  const rebuilt = sealGeneratorCameraAdmission({ ...material, id: admission.id, datasetId: admission.datasetId, createdAt: admission.createdAt });
  if (canonicalForensicJson(rebuilt) !== canonicalForensicJson(admission)) throw new ForensicError("Stored camera admission differs from its qualified source lineage.", 409, "camera-admission-lineage");
  validateDatasetAdmissionJoin(dataset, admission);
  return { admission, dataset };
}
