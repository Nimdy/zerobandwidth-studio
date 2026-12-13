import { RiemannContractError, isUuid } from "@/lib/riemann/contracts";
import { uploadView } from "@/lib/riemann/job-server";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { getUpload } from "@/lib/riemann/store-server";

export const dynamic = "force-dynamic";

/** One upload's state (reserved, receiving, complete, failed or expired) and, only when complete, its artifact. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = (await params).id;
    if (!isUuid(id)) throw new RiemannContractError("INVALID_ID", "Upload ID must be a canonical UUID v4.");
    const upload = getUpload(id);
    if (!upload) throw new RiemannContractError("NOT_FOUND", "No Riemann upload has that ID.");
    return riemannJson({ upload: uploadView(upload) });
  } catch (error) { return riemannErrorResponse(error); }
}
