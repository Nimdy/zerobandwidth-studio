import { admitExperimentRun } from "@/lib/riemann/experiment-server";
import { readRiemannJson, requireIdempotencyKey, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * Run one frozen experiment revision: JSON `{apiVersion}` with an Idempotency-Key. Admitted like every Riemann run (one
 * transaction with its shared-worker job) as operation "benchmark", executed by the same worker under the same scope and
 * limits with its lane's provider as the owned child: the benchmark provider for a dataset-arms revision (every
 * in-scope artifact re-hashed first; a changed or missing one is 409 SOURCE_CHANGED naming the entry), the arithmetic
 * or spectral provider for a frozen-protocol revision (a qualification run's held-out access is recorded on the
 * protocol's ledger before the provider starts). 202 `{run}` with a Location; the same key replays the original run,
 * the key on a different experiment is 409 IDEMPOTENCY_CONFLICT, and a second active run of it is RUN_ACTIVE.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const key = requireIdempotencyKey(request);
    await readRiemannJson(request, []);
    const { run } = await admitExperimentRun((await params).id, key);
    return riemannJson({ run }, 202, { location: `/api/riemann/runs/${run.runId}` });
  } catch (error) { return riemannErrorResponse(error); }
}
