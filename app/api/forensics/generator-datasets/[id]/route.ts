import { resolveF5CameraInputs } from "@/lib/forensics/camera-inputs";
import { readGeneratorSpatialDataset } from "@/lib/forensics/generator-camera-store";
import { ForensicError } from "@/lib/forensics/contracts";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Returns one generator spatial dataset and the cameras it resolves to, as `{ dataset, resolved }`.
 * Resolution goes through its GENERATOR_GROUND_TRUTH camera admission, which is re-validated against the current
 * source bytes. 404 for an unknown dataset; 409 when its admission or lineage no longer verifies.
 * Writes nothing and grants no training permission.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const dataset = readGeneratorSpatialDataset(forensicId((await params).id));
    if (!dataset) throw new ForensicError("Generator spatial dataset not found.", 404);
    const resolved = await resolveF5CameraInputs(dataset.caseId, { authorityType: "GENERATOR_GROUND_TRUTH", cameraAdmissionId: dataset.cameraAuthority.admissionId, datasetId: dataset.id });
    return forensicJson({ dataset, resolved });
  } catch (error) { return forensicError(error); }
}
