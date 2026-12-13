import { readOracleReconciliationView } from "@/lib/forensics/oracle-reconciliation-server";
import { forensicError, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Returns one stored oracle execution reconciliation record, always marked ineligible downstream: `{ record,
 * currentEligibility: "DOWNSTREAM_NOT_AUTHORIZED", publicationPermission: false, downstreamExecutionPermission:
 * false }`. 400 for a malformed id; 404 for an unknown record. Writes nothing.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try { return forensicJson(readOracleReconciliationView((await context.params).id)); }
  catch (error) { return forensicError(error); }
}
