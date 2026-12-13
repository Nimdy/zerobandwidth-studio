import { RiemannContractError } from "@/lib/riemann/contracts";
import { cancelRiemannRun } from "@/lib/riemann/job-server";
import { readRiemannJson, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * Request cancellation: JSON `{apiVersion, reason?}` (reason at most 500 characters). Inherently idempotent, so no
 * Idempotency-Key. A queued run settles cancelled without launching; an active one records the stop and the worker
 * settles it only after the provider's termination is confirmed (202). A terminal run keeps its outcome (200).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readRiemannJson(request, ["reason"]);
    if (body.reason !== undefined && body.reason !== null && (typeof body.reason !== "string" || body.reason.length > 500)) {
      throw new RiemannContractError("SPEC_INVALID", "reason must be text of at most 500 characters.");
    }
    const { run, accepted } = cancelRiemannRun((await params).id, typeof body.reason === "string" ? body.reason : null);
    return riemannJson({ run }, accepted && run.state !== "cancelled" ? 202 : 200);
  } catch (error) { return riemannErrorResponse(error); }
}
