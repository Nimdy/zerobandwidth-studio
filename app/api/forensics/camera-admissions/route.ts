import { admitGeneratorCameras } from "@/lib/forensics/generator-camera-admission-server";
import { forensicError, forensicJson, readForensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Admits the cameras of one server-qualified controlled generator fixture: an append-only camera admission and its
 * normalized spatial dataset.
 * Body: `{ caseId, qualificationId, authorityType: "GENERATOR_GROUND_TRUTH", fixtureId, preparedDatasetId,
 * cameraManifestSha256, sourceReceiptIds }`, with exactly twelve distinct native measurement receipts.
 * Same-origin JSON only (403, 415; 413 past 32 KiB). 409 when the request matches no reviewed fixture or its
 * source bytes differ.
 * Returns the committed admission (201), or the recorded one for a replayed request (200).
 * Accepts no camera matrices; creates no analyzer job and claims no GPU.
 */
export async function POST(request: Request) {
  try {
    const result = await admitGeneratorCameras(await readForensicJson(request));
    return forensicJson(result, result.replayed ? 200 : 201);
  } catch (error) { return forensicError(error); }
}
