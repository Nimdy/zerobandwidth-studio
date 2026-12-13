import { RiemannContractError, isUuid } from "@/lib/riemann/contracts";
import { artifactDownload } from "@/lib/riemann/artifact-server";
import { riemannErrorResponse } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * The bytes of one PUBLISHED artifact as an attachment, with one optional byte range (206; 416 when unsatisfiable).
 * Nothing staged or partial has an artifact record, so nothing staged can be downloaded. A Forensics export is a
 * reference whose bytes stay with its owner (404). Writes nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = (await params).id;
    if (!isUuid(id)) throw new RiemannContractError("INVALID_ID", "Artifact ID must be a canonical UUID v4.");
    return await artifactDownload(id, request.headers.get("range"));
  } catch (error) { return riemannErrorResponse(error); }
}
