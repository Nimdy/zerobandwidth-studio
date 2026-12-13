import { verifiedRunReport } from "@/lib/riemann/experiment-server";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * An experiment or computation run's report `{report, reportSha256, artifactId, trialCount}`, served only after its
 * stored bytes re-hash to their record and it verifies: a dataset-arms benchmark report is recomputed (verifyReport)
 * against the frozen manifest and the run's recorded trials; a frozen-protocol report (riemann-arith-report/v1,
 * riemann-spectral-report/v1, riemann-conseq-report/v1) or a computation report (zeta, atlas or Lean) is checked
 * structurally against
 * its frozen configuration, every recorded trial or zero (count and SHA-256), its summary counts, the held-out ledger
 * (`heldOutAccessedMoreThanOnce`) and `claims.performance` = "none" unless the frozen promotion rule is met.
 * Unverifiable is 409 SOURCE_CHANGED with `details.reason = "report_unverifiable"`; a stored report of a schema this
 * version does not read is 422 FORMAT_UNSUPPORTED; a run without a report (still running, or failed before one) is
 * 404.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { return riemannJson(await verifiedRunReport((await params).id)); }
  catch (error) { return riemannErrorResponse(error); }
}
