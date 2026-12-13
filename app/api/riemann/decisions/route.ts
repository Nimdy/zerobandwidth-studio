import { browserMarked } from "@/lib/server/browser-origin";
import { RiemannContractError } from "@/lib/riemann/contracts";
import { readRiemannJson, requireIdempotencyKey, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { ADAPTIVE_PCM_PROFILE_ID } from "@/lib/riemann/profiles/adaptive-pcm";
import { DECISION_FIELDS, listProfileDecisions, profileDecisionView, recordProfileDecision } from "@/lib/riemann/profiles-server";

export const dynamic = "force-dynamic";

/**
 * An OPERATOR PROFILE DECISION (docs/riemann/06 §5; format docs/riemann/11): `admit_profile` or `retire_profile` for
 * the installed profile `adaptive-pcm/v1`, with an Idempotency-Key.
 *
 *  admit:  {apiVersion, decision: "admit_profile", profileId, dataClass: "pcm-wav", evidenceRunId, scope: {maxInputBytes},
 *           acknowledgedCaveats: [every caveat id], operator, rationale, expectedCurrentDecisionId}
 *  retire: {apiVersion, decision: "retire_profile", profileId, admissionId, operator, rationale, expectedCurrentDecisionId}
 *
 * 201 `{decision}` (200 when the same key replays it). An admission is refused unless the cited run is a completed
 * H-CMP-2 v1 qualification whose report verifies now and whose frozen rule says supported (SPEC_INVALID with a named
 * reason); a stale expectedCurrentDecisionId is 409 STALE_REVISION. This is an OPERATOR action from the serving host
 * (scripts/riemann/profile-decision.mjs): a request carrying browser headers (Origin or Sec-Fetch-Site) is refused 403
 * ORIGIN_REFUSED / operator_only, so no page can admit a profile.
 */
export async function POST(request: Request) {
  try {
    if (browserMarked(request)) {
      throw new RiemannContractError("ORIGIN_REFUSED", "Profile decisions are made by the operator on the serving host (scripts/riemann/profile-decision.mjs), never from a page.", { reason: "operator_only" });
    }
    const key = requireIdempotencyKey(request);
    const body = await readRiemannJson(request, DECISION_FIELDS);
    const { decision, replayed } = await recordProfileDecision(body, key);
    return riemannJson({ decision: profileDecisionView(decision) }, replayed ? 200 : 201);
  } catch (error) { return riemannErrorResponse(error); }
}

/** Every decision for the profile, newest first, as `{items}`. Writes nothing. */
export async function GET() {
  try { return riemannJson({ items: listProfileDecisions(ADAPTIVE_PCM_PROFILE_ID).map(profileDecisionView) }); }
  catch (error) { return riemannErrorResponse(error); }
}
