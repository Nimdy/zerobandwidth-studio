import { readVisualContinuity } from "@/lib/forensics/visual-continuity-read-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Returns the view of one sealed visual continuity receipt: its evidence, frozen specification, receipt and
 * re-validated parent inputs and, unless it failed, the verified continuity report.
 * Query: `caseId` (required). 404 when the receipt is not this case's `visual-continuity` receipt; 409 when the
 * receipt, its settled attempt, its source or its retained outputs no longer verify.
 * A partial receipt is refused (409).
 * Re-verifies retained bytes; writes nothing and runs no analyzer.
 */
export async function GET(request: Request, { params }: { params: Promise<{ receiptId: string }> }) {
  try {
    const receiptId = forensicId((await params).receiptId), caseId = forensicId(new URL(request.url).searchParams.get("caseId"));
    return forensicJson(await readVisualContinuity(receiptId, caseId));
  } catch (error) { return forensicError(error); }
}
