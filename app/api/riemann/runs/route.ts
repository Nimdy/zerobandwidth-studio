import { RiemannContractError, OPERATIONS, isRunState, type Operation } from "@/lib/riemann/contracts";
import { RUN_REQUEST_FIELDS, admitRiemannRun } from "@/lib/riemann/job-server";
import { pageLimit, readRiemannJson, requireIdempotencyKey, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { listRuns } from "@/lib/riemann/store-server";

export const dynamic = "force-dynamic";

/**
 * Admit one Riemann run: JSON `{apiVersion, operation, input: {artifactId, expectedSha256}, codec?: {codecId, level,
 * chunkRawBytes?}, envelope?: {profileId: "age-x25519/v1" | "age-mlkem768x25519/v1", recipientIds},
 * decryptionIdentityId?}` with an Idempotency-Key. The server freezes the spec (providers and implementation identity are never client-supplied) and
 * creates the run, attempt and shared-worker job in one transaction. 202 `{run}` with a Location; the same key and
 * request return the original run, a different request 409. An early refusal creates nothing.
 *
 * Encrypted export (pack + envelope): 1–32 registered, active recipient IDs that INCLUDE the recovery identity's own
 * recipient (none is added; otherwise 422 RECIPIENT_INVALID), and `decryptionIdentityId` naming that registered
 * identity. Under age-mlkem768x25519/v1 every recipient and the recovery identity must be hybrid post-quantum
 * (age1pq1…); a classical one is 422 RECIPIENT_INVALID before age runs, and the reverse under age-x25519/v1. Any other
 * profileId is 422 SPEC_INVALID envelope_profile_unsupported. Restoring a `.zre.age` names the identity that opens it. For both, the server issues a fresh 30-minute
 * authorization bound to the identity, the operation and the input's exact SHA-256, and keeps it in server memory only:
 * it is not in this response, the spec, the job, an event or a receipt. A restart loses it (the run fails
 * KEY_UNAVAILABLE; submit a new request); a replay of this key never renews it. Unverifiable age provider: 503
 * PROVIDER_UNAVAILABLE / 409 PROVIDER_DRIFT; unknown identity: 422 KEY_UNAVAILABLE.
 */
export async function POST(request: Request) {
  try {
    const key = requireIdempotencyKey(request);
    const body = await readRiemannJson(request, RUN_REQUEST_FIELDS);
    const { run } = await admitRiemannRun(body, key);
    return riemannJson({ run }, 202, { location: `/api/riemann/runs/${run.runId}` });
  } catch (error) { return riemannErrorResponse(error); }
}

/**
 * Runs newest first, `?cursor=&limit=&operation=&state=`, as `{items, nextCursor}`. `limit` is 1 to 100 (default 25);
 * above 100 is refused 422 `SPEC_INVALID`, as on every other list route. Writes nothing.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const limit = pageLimit(url);
    const operation = url.searchParams.get("operation");
    if (operation !== null && !(OPERATIONS as readonly string[]).includes(operation)) throw new RiemannContractError("SPEC_INVALID", "Unknown operation filter.");
    const state = url.searchParams.get("state");
    if (state !== null && !isRunState(state)) throw new RiemannContractError("SPEC_INVALID", "Unknown state filter.");
    const page = listRuns({
      cursor: url.searchParams.get("cursor"), limit,
      filter: { ...(operation ? { operation: operation as Operation } : {}), ...(state && isRunState(state) ? { state } : {}) },
    });
    return riemannJson(page);
  } catch (error) { return riemannErrorResponse(error); }
}
