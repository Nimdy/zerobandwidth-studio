import { readVideoNavigation } from "@/lib/forensics/video-navigation-read-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";
export const dynamic = "force-dynamic";
/**
 * Returns the view of one sealed video navigation receipt: its evidence, frozen specification and receipt and,
 * unless it failed, the verified report with its source and display frame indexes and the source-bound MP4 display
 * artifact.
 * Query: `caseId` (required). 404 when the receipt is not this case's `video-navigation` receipt; 409 when the
 * receipt, its settled attempt, its source or its retained outputs no longer verify.
 * Re-verifies retained bytes; writes nothing and runs no analyzer.
 */
export async function GET(request: Request, { params }: { params: Promise<{ receiptId: string }> }) {
  try { return forensicJson(await readVideoNavigation(forensicId((await params).receiptId), forensicId(new URL(request.url).searchParams.get("caseId")))); }
  catch (error) { return forensicError(error); }
}
