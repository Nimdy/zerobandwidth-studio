import { admitD1cExecution } from "@/lib/forensics/d1c-admission-server";
import { ForensicHttpError, assertForensicKeys, forensicError, forensicId, forensicJson, readForensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Activates D1c execution by presenting the complete set of sealed D1c generalization-gate receipts to the
 * forensic service.
 * Body: `{ receiptIds }`, exactly 23 distinct completed gate receipts.
 * Same-origin JSON only (403, 415; 413 past 32 KiB).
 * Verifies each receipt, its retained outputs and its gate proof against the service's frozen capsule, then asks
 * the service to admit; 409 when anything differs. Returns the service's admission acknowledgement.
 * The admission is recorded by the forensic service; this launches no job and rewrites no receipt.
 */
export async function POST(request: Request) {
  try {
    const body = await readForensicJson(request);
    assertForensicKeys(body, ["receiptIds"]);
    if (!Array.isArray(body.receiptIds)) throw new ForensicHttpError("Select the complete D1c gate receipt set.");
    return forensicJson(await admitD1cExecution({ receiptIds: body.receiptIds.map(forensicId) }));
  } catch (error) { return forensicError(error); }
}
