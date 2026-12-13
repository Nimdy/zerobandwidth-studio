import { pageLimit, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { resultsPage } from "@/lib/riemann/results-server";

export const dynamic = "force-dynamic";

/**
 * Every run as what it found, newest first, `?limit=&cursor=`, as `{items: [{runId, kind, lane, hypothesisId,
 * purpose, executionState, hypothesisResult, hypothesisResultBasis, reportVerified, headline: [{label, value, unit}],
 * completedAt, reason, userDefined, userCriterion}], nextCursor}`. userDefined is true for a run of an operator's own
 * (`U-`) hypothesis, whose outcome is userCriterion, the user-defined criterion re-derived from its verified report
 * (never a qualification; null otherwise). hypothesisResult is read from the run's verified report (null when the report
 * states no verdict, is absent or does not verify; "not_applicable" for a run that tests no hypothesis) and never
 * inferred from execution success; headline is at most four numbers from that report. A run refused at preflight is
 * listed as "refused" with its reason. `?lane=` (optional) keeps only runs of that research lane (a hypothesis or a
 * computation kind such as lean-export-check); a malformed lane is 422 SPEC_INVALID. Writes nothing.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    return riemannJson({ ...(await resultsPage({ cursor: url.searchParams.get("cursor"), limit: pageLimit(url), lane: url.searchParams.get("lane") })) });
  } catch (error) { return riemannErrorResponse(error); }
}
