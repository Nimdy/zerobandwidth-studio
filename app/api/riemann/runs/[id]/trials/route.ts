import { RiemannContractError } from "@/lib/riemann/contracts";
import { runTrialsPage } from "@/lib/riemann/experiment-server";
import { eventPageLimit, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * A benchmark run's trial records in trial order, every planned cell including failed, timed-out and cancelled ones:
 * `?after=<trialIndex>&limit=` (after is exclusive; omit it to start at the first) as `{items, nextAfter, trialCount}`
 * with nextAfter null on the last page. `limit` is 1 to 200 (default 200); above 200 is refused 422 `SPEC_INVALID`.
 * A frozen-protocol run pages its verified trials, and a computation its records (zeros, grid rows, samples, points or checks), the same way (`after` is then the record's
 * position). Writes nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const url = new URL(request.url);
    const after = url.searchParams.get("after");
    if (after !== null && !/^(0|[1-9][0-9]{0,9})$/.test(after)) throw new RiemannContractError("SPEC_INVALID", "after must be a trial index.");
    const limit = eventPageLimit(url);
    return riemannJson(runTrialsPage((await params).id, after === null ? -1 : Number(after), limit));
  } catch (error) { return riemannErrorResponse(error); }
}
