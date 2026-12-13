import { RiemannContractError, isUuid } from "@/lib/riemann/contracts";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { getRun, runView } from "@/lib/riemann/store-server";

export const dynamic = "force-dynamic";

/** One run's current view `{run}` (state, stage, stop request, revision, progress, output, receipt link). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = (await params).id;
    if (!isUuid(id)) throw new RiemannContractError("INVALID_ID", "Run ID must be a canonical UUID v4.");
    const run = getRun(id);
    if (!run) throw new RiemannContractError("NOT_FOUND", "No Riemann run has that ID.");
    return riemannJson({ run: runView(run) });
  } catch (error) { return riemannErrorResponse(error); }
}
