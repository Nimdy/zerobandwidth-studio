import { readVideoTimingInspection } from "@/lib/forensics/video-timing-read-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Returns the view of one sealed video timing inspection receipt: its evidence, frozen specification and receipt
 * and, unless it failed, the verified timing report.
 * Query: `caseId` (required). 404 when the receipt is not this case's `video-timing` receipt; 409 when the
 * receipt, its settled attempt, its source or its retained outputs no longer verify.
 * Re-verifies retained bytes; writes nothing and runs no analyzer.
 */
export async function GET(request: Request, { params }: { params: Promise<{ receiptId: string }> }) {
  try {
    const receiptId = forensicId((await params).receiptId), caseId = forensicId(new URL(request.url).searchParams.get("caseId"));
    return forensicJson(await readVideoTimingInspection(receiptId, caseId));
  } catch (error) { return forensicError(error); }
}
