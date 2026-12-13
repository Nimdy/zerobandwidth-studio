import { readAudioWindowInspection } from "@/lib/forensics/audio-window-read-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";
export const dynamic = "force-dynamic";
/**
 * Returns the view of one sealed audio window inspection receipt: its evidence, frozen specification and receipt
 * and, when complete, the verified late-window report and whether it agrees with a same-case audio navigation
 * receipt of the stream.
 * Query: `caseId` (required). 404 when the receipt is not this case's `audio-window-inspection` receipt; 409 when
 * the receipt, its settled attempt, its source or its retained outputs no longer verify.
 * Re-verifies retained bytes; writes nothing and runs no analyzer.
 */
export async function GET(request: Request, { params }: { params: Promise<{ receiptId: string }> }) {
  try { const receiptId = forensicId((await params).receiptId), caseId = forensicId(new URL(request.url).searchParams.get("caseId")); return forensicJson(await readAudioWindowInspection(receiptId, caseId)); }
  catch (error) { return forensicError(error); }
}
