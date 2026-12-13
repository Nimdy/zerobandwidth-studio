import { readJpegInspection } from "@/lib/forensics/jpeg-read-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Returns the view of one sealed JPEG structure inspection receipt: its evidence, frozen specification and receipt
 * and, unless it failed, the verified structure report.
 * Query: `caseId` (required). 404 when the receipt is not this case's `jpeg-structure` receipt; 409 when the
 * receipt, its settled attempt, its source or its retained outputs no longer verify.
 * Re-verifies retained bytes; writes nothing and runs no analyzer.
 */
export async function GET(request: Request, { params }: { params: Promise<{ receiptId: string }> }) {
  try {
    const receiptId = forensicId((await params).receiptId), caseId = forensicId(new URL(request.url).searchParams.get("caseId"));
    return forensicJson(await readJpegInspection(receiptId, caseId));
  } catch (error) { return forensicError(error); }
}
