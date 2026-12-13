import { readOracleReconciliationRequest, refuseOracleReconciliationPublication } from "@/lib/forensics/oracle-reconciliation-server";
import { forensicError } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Refuses every oracle reconciliation publication: this milestone authorizes assessment only.
 * The request is validated first: same-origin JSON up to 32 KiB with exactly `{ caseId, originalAttemptId,
 * originalReceiptSha256, policyId, policySha256, idempotencyKey }` (403, 415, 413 or 400 when it fails).
 * Every valid request is then answered 403 with `{ error }` saying publication is not authorized. Writes nothing.
 */
export async function POST(request: Request) {
  try { await readOracleReconciliationRequest(request); return refuseOracleReconciliationPublication(); }
  catch (error) { return forensicError(error); }
}
