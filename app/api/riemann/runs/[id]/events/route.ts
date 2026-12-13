import { RiemannContractError, TERMINAL_RUN_STATES, isUuid } from "@/lib/riemann/contracts";
import { eventPageLimit, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { getRun, listEvents } from "@/lib/riemann/store-server";

export const dynamic = "force-dynamic";

/**
 * A run's events after `?after=N`, as `{events, nextSequence, terminal}`: `limit` is 1 to 200 (default 200) and a
 * page also stops at 256 KiB; above 200 is refused 422 `SPEC_INVALID`.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = (await params).id;
    if (!isUuid(id)) throw new RiemannContractError("INVALID_ID", "Run ID must be a canonical UUID v4.");
    const run = getRun(id);
    if (!run) throw new RiemannContractError("NOT_FOUND", "No Riemann run has that ID.");
    const url = new URL(request.url);
    const after = url.searchParams.get("after") ?? "0";
    if (!/^(0|[1-9][0-9]{0,9})$/.test(after)) throw new RiemannContractError("SPEC_INVALID", "after must be a small nonnegative integer.");
    const page = listEvents(id, Number(after), eventPageLimit(url));
    return riemannJson({ ...page, terminal: TERMINAL_RUN_STATES.has(run.state) });
  } catch (error) { return riemannErrorResponse(error); }
}
