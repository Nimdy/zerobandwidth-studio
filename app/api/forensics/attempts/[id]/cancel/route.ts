import { cancelForensicAttempt } from "@/lib/forensics/execution-server";
import { assertForensicKeys, forensicError, forensicId, forensicJson, readForensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Requests cancellation of one forensic ExperimentAttempt through its durable job owner.
 * Body: `{}`; any field is refused (400).
 * Same-origin JSON only (403, 415; 413 past 32 KiB).
 * 404 for an unknown attempt; 409 when the attempt has no matching queued job.
 * A settled attempt answers `requested: false`; otherwise the job is asked to stop and the worker is woken.
 * Returns `{ requested, attempt }`; the attempt settles only once the worker confirms the analyzer stopped.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readForensicJson(request); assertForensicKeys(body, []);
    return forensicJson(await cancelForensicAttempt(forensicId((await params).id)));
  } catch (error) { return forensicError(error); }
}
