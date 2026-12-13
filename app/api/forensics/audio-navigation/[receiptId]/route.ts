import { readAudioNavigation } from "@/lib/forensics/audio-navigation-read-server";
import { forensicError, forensicId, forensicJson } from "@/lib/forensics/http";
export const dynamic = "force-dynamic";
/**
 * Returns the view of one sealed audio navigation receipt: its evidence, frozen specification and receipt and,
 * when complete, the verified navigation report with its governed WAV and spectrogram artifacts.
 * Query: `caseId` (required). 404 when the receipt is not this case's `audio-navigation` receipt; 409 when the
 * receipt, its settled attempt, its source or its retained outputs no longer verify.
 * An unknown case is 404 too.
 * Re-verifies retained bytes; writes nothing and runs no analyzer.
 */
export async function GET(request: Request, { params }: { params: Promise<{ receiptId: string }> }) {
  try { return forensicJson(await readAudioNavigation(forensicId((await params).receiptId), forensicId(new URL(request.url).searchParams.get("caseId")))); }
  catch (error) { return forensicError(error); }
}
